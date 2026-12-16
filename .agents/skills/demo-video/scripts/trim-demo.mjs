#!/usr/bin/env node
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

function usage() {
  console.error(
    "Usage: node trim-demo.mjs <input.mp4> [output.mp4] [--max-hold 0.7] [--lead-hold 0.4] [--tail-hold 0.9] [--freeze-min 1.1] [--noise 0.003] [--max-width 1600]",
  );
  process.exit(1);
}

function parseArgs(argv) {
  const positionals = [];
  const opts = {
    maxHold: 0.7,
    leadHold: 0.4,
    tailHold: 0.9,
    freezeMin: 1.1,
    noise: 0.003,
    maxWidth: 1600,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") usage();
    if (arg.startsWith("--")) {
      const value = Number(argv[++i]);
      if (!Number.isFinite(value) || value < 0) usage();
      switch (arg) {
        case "--max-hold":
          opts.maxHold = value;
          break;
        case "--lead-hold":
          opts.leadHold = value;
          break;
        case "--tail-hold":
          opts.tailHold = value;
          break;
        case "--freeze-min":
          opts.freezeMin = value;
          break;
        case "--noise":
          opts.noise = value;
          break;
        case "--max-width":
          opts.maxWidth = Math.round(value);
          break;
        default:
          usage();
      }
    } else {
      positionals.push(arg);
    }
  }
  if (positionals.length < 1 || positionals.length > 2) usage();
  const input = NodePath.resolve(positionals[0]);
  const parsed = NodePath.parse(input);
  const output = positionals[1]
    ? NodePath.resolve(positionals[1])
    : NodePath.join(parsed.dir, `${parsed.name}-trimmed.mp4`);
  return { input, output, opts };
}

function run(cmd, args) {
  const result = NodeChildProcess.spawnSync(cmd, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    console.error(`${cmd} failed: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`${cmd} exited with ${result.status}:\n${result.stderr}`);
    process.exit(result.status ?? 1);
  }
  return result;
}

function probeVideo(input) {
  const { stdout } = run("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration:stream=codec_type,width,height",
    "-of",
    "json",
    input,
  ]);
  const parsed = JSON.parse(stdout);
  const duration = Number(parsed.format?.duration ?? 0);
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const video = streams.find((s) => s.codec_type === "video");
  const hasAudio = streams.some((s) => s.codec_type === "audio");
  if (!video || !Number.isFinite(duration) || duration <= 0) {
    console.error(`Could not read video metadata from ${input}`);
    process.exit(1);
  }
  return {
    duration,
    width: Number(video.width ?? 0),
    height: Number(video.height ?? 0),
    hasAudio,
  };
}

function detectFreezes(input, duration, { noise, freezeMin }) {
  const { stderr } = run("ffmpeg", [
    "-hide_banner",
    "-i",
    input,
    "-vf",
    `freezedetect=n=${noise}:d=${freezeMin}`,
    "-map",
    "0:v:0",
    "-f",
    "null",
    "-",
  ]);
  const freezes = [];
  let pendingStart = null;
  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = line.match(/freeze_start:\s*([0-9.]+)/);
    if (startMatch) {
      pendingStart = Number(startMatch[1]);
      continue;
    }
    const endMatch = line.match(/freeze_end:\s*([0-9.]+)/);
    if (endMatch && pendingStart !== null) {
      freezes.push({ start: pendingStart, end: Number(endMatch[1]) });
      pendingStart = null;
    }
  }
  if (pendingStart !== null) {
    freezes.push({ start: pendingStart, end: duration });
  }
  return freezes;
}

function buildKeepSegments(duration, freezes, { maxHold, leadHold, tailHold }) {
  const cuts = [];
  for (const freeze of freezes) {
    const start = Math.max(0, freeze.start);
    const end = Math.min(duration, freeze.end);
    const isLeading = start <= 0.15;
    const isTrailing = end >= duration - 0.15;
    let cutStart;
    let cutEnd;
    if (isLeading && isTrailing) {
      cutStart = Math.min(duration, Math.max(leadHold, tailHold));
      cutEnd = duration;
    } else if (isLeading) {
      cutStart = 0;
      cutEnd = Math.max(0, end - leadHold);
    } else if (isTrailing) {
      cutStart = Math.min(duration, start + tailHold);
      cutEnd = duration;
    } else {
      cutStart = start + maxHold;
      cutEnd = end;
    }
    if (cutEnd - cutStart > 0.05) {
      cuts.push({ start: cutStart, end: cutEnd });
    }
  }

  const kept = [];
  let cursor = 0;
  for (const cut of cuts) {
    if (cut.start > cursor + 0.02) {
      kept.push({ start: cursor, end: cut.start });
    }
    cursor = Math.max(cursor, cut.end);
  }
  if (cursor < duration - 0.02) {
    kept.push({ start: cursor, end: duration });
  }
  return kept.length > 0 ? kept : [{ start: 0, end: Math.min(duration, 2) }];
}

function formatBytes(bytes) {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(2)} MB`
    : `${Math.ceil(bytes / 1024)} KB`;
}

const { input, output, opts } = parseArgs(process.argv.slice(2));
if (!NodeFS.existsSync(input)) {
  console.error(`Input file not found: ${input}`);
  process.exit(1);
}

const info = probeVideo(input);
const freezes = detectFreezes(input, info.duration, opts);
const segments = buildKeepSegments(info.duration, freezes, opts);
const needsScale = opts.maxWidth > 0 && info.width > opts.maxWidth;
const scaleFilter = needsScale ? `scale='min(${opts.maxWidth},iw)':-2:flags=lanczos` : null;

const filterParts = [];
const concatInputs = [];
for (let i = 0; i < segments.length; i += 1) {
  const { start, end } = segments[i];
  const vFilters = [`trim=start=${start.toFixed(3)}:end=${end.toFixed(3)}`, "setpts=PTS-STARTPTS"];
  if (scaleFilter) vFilters.push(scaleFilter);
  filterParts.push(`[0:v]${vFilters.join(",")}[v${i}]`);
  if (info.hasAudio) {
    filterParts.push(
      `[0:a]atrim=start=${start.toFixed(3)}:end=${end.toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`,
    );
    concatInputs.push(`[v${i}][a${i}]`);
  } else {
    concatInputs.push(`[v${i}]`);
  }
}

const concatFilter = info.hasAudio
  ? `${concatInputs.join("")}concat=n=${segments.length}:v=1:a=1[outv][outa]`
  : `${concatInputs.join("")}concat=n=${segments.length}:v=1:a=0[outv]`;
filterParts.push(concatFilter);

const tmpOutput =
  output === input
    ? NodePath.join(NodePath.dirname(output), `.${NodePath.basename(output)}.tmp.mp4`)
    : output;

const ffmpegArgs = [
  "-y",
  "-hide_banner",
  "-loglevel",
  "error",
  "-i",
  input,
  "-filter_complex",
  filterParts.join(";"),
  "-map",
  "[outv]",
  ...(info.hasAudio ? ["-map", "[outa]", "-c:a", "aac", "-b:a", "128k"] : ["-an"]),
  "-c:v",
  "libx264",
  "-pix_fmt",
  "yuv420p",
  "-preset",
  "fast",
  "-crf",
  "23",
  "-movflags",
  "+faststart",
  tmpOutput,
];

run("ffmpeg", ffmpegArgs);
if (tmpOutput !== output) {
  NodeFS.renameSync(tmpOutput, output);
}

const inSize = NodeFS.statSync(input).size;
const outSize = NodeFS.statSync(output).size;
const outInfo = probeVideo(output);
console.log(
  JSON.stringify(
    {
      output,
      inputDurationSec: Number(info.duration.toFixed(2)),
      outputDurationSec: Number(outInfo.duration.toFixed(2)),
      inputSize: formatBytes(inSize),
      outputSize: formatBytes(outSize),
      resolution: `${outInfo.width}x${outInfo.height}`,
      freezesCollapsed: freezes.length,
      segmentsKept: segments.length,
    },
    null,
    2,
  ),
);
