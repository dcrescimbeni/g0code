#!/usr/bin/env node

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";
import { ChildProcess } from "effect/process";

const DEV_STABLE_MODES = ["web", "desktop"] as const;
const DEFAULT_STABLE_PORT = 4773;
const DEFAULT_STABLE_BASE_DIR = "~/.t3/stable";
type DevStableMode = (typeof DEV_STABLE_MODES)[number];
type DevStableStep = "build-web" | "build-desktop" | "run-server" | "run-desktop";

class DevStableProcessError extends Schema.TaggedError<DevStableProcessError>()(
  "DevStableProcessError",
  {
    step: Schema.Literals(["build-web", "build-desktop", "run-server", "run-desktop"]),
    operation: Schema.Literals(["spawn", "wait-for-exit"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `dev:stable ${this.step} failed during ${this.operation}.`;
  }
}

class DevStableProcessExitError extends Schema.TaggedError<DevStableProcessExitError>()(
  "DevStableProcessExitError",
  {
    step: Schema.Literals(["build-web", "build-desktop", "run-server", "run-desktop"]),
    exitCode: Schema.Number,
  },
) {
  override get message(): string {
    return `dev:stable ${this.step} exited with code ${this.exitCode}.`;
  }
}

interface DevStableInput {
  readonly mode: DevStableMode;
  readonly build: boolean;
  readonly port: number | undefined;
  readonly host: string | undefined;
  readonly baseDir: string | undefined;
  readonly browser: boolean;
  readonly lan: boolean;
  readonly serverArgs: ReadonlyArray<string>;
}

const createBuildEnv = (baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    T3CODE_SINGLE_ORIGIN_DEV: "1",
    T3CODE_WEB_SOURCEMAP: baseEnv.T3CODE_WEB_SOURCEMAP ?? "0",
  };
  delete env.T3CODE_BUILT_DEV;
  delete env.T3CODE_DESKTOP_DEV;
  delete env.VITE_HTTP_URL;
  delete env.VITE_WS_URL;
  return env;
};

const stripAmbientServerEnv = (baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    T3CODE_TELEMETRY_ENABLED: baseEnv.T3CODE_TELEMETRY_ENABLED ?? "false",
  };
  // Strip ambient variables inherited from a parent T3 server or dev shell so this
  // instance uses built assets and honors only explicit CLI flags.
  delete env.T3_SERVICE_LAUNCHER_CONTEXT;
  delete env.T3_BOOT_SERVICE_UNIT;
  delete env.VITE_DEV_SERVER_URL;
  delete env.VITE_HTTP_URL;
  delete env.VITE_WS_URL;
  delete env.T3CODE_PORT;
  delete env.T3CODE_HOST;
  delete env.T3CODE_LAN;
  delete env.T3CODE_HOME;
  delete env.T3CODE_DESKTOP_WS_URL;
  return env;
};

const resolveBaseDirPath = Effect.fn("dev-stable.resolveBaseDirPath")(function* (
  rawBaseDir: string,
) {
  const path = yield* Path.Path;
  const trimmed = rawBaseDir.trim();
  if (trimmed === "~") {
    return yield* HostProcess.HomeDirectory;
  }
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(yield* HostProcess.HomeDirectory, trimmed.slice(2));
  }
  return path.resolve(trimmed);
});

const createStableDesktopEnv = Effect.fn("dev-stable.createStableDesktopEnv")(function* (
  baseEnv: NodeJS.ProcessEnv,
  resolved: { readonly port: number; readonly baseDir: string },
) {
  const path = yield* Path.Path;
  const env = stripAmbientServerEnv(baseEnv);
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.T3CODE_DESKTOP_DEV;
  env.T3CODE_DISABLE_AUTO_UPDATE = baseEnv.T3CODE_DISABLE_AUTO_UPDATE ?? "true";
  env.T3CODE_PORT = String(resolved.port);
  env.T3CODE_HOME = resolved.baseDir;
  // Isolate Electron's single-instance profile lock alongside T3CODE_HOME so this instance
  // runs concurrently with both the installed Desktop app (t3code-v2) and `dev:desktop` (t3code-dev).
  env.T3CODE_DESKTOP_USER_DATA_DIR = path.join(resolved.baseDir, "electron-user-data");
  return env;
});

const buildServerArgs = (
  input: DevStableInput,
  resolved: { readonly port: number; readonly baseDir: string },
): ReadonlyArray<string> => [
  "--port",
  String(resolved.port),
  ...(input.host !== undefined ? ["--host", input.host] : []),
  "--base-dir",
  resolved.baseDir,
  ...(!input.browser ? ["--no-browser"] : []),
  ...(input.lan ? ["--lan"] : []),
  ...input.serverArgs,
];

const runChild = Effect.fn("dev-stable.runChild")(function* (options: {
  readonly step: DevStableStep;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly shell: boolean;
}) {
  const platform = yield* HostProcess.Platform;
  const child = yield* ChildProcess.make(options.command, options.args, {
    cwd: options.cwd,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
    env: options.env,
    extendEnv: false,
    shell: options.shell,
    detached: platform !== "win32",
    forceKillAfter: "1500 millis",
  }).pipe(
    Effect.mapError(
      (cause) =>
        new DevStableProcessError({
          step: options.step,
          operation: "spawn",
          cause,
        }),
    ),
  );
  const exitCode = yield* child.exitCode.pipe(
    Effect.mapError(
      (cause) =>
        new DevStableProcessError({
          step: options.step,
          operation: "wait-for-exit",
          cause,
        }),
    ),
  );
  if (exitCode !== 0) {
    return yield* new DevStableProcessExitError({
      step: options.step,
      exitCode,
    });
  }
});

const runDevStable = Effect.fn("dev-stable.run")(function* (input: DevStableInput) {
  const path = yield* Path.Path;
  const repoRoot = yield* path.fromFileUrl(new URL("..", import.meta.url));
  const baseEnv = yield* HostProcess.Environment;
  const nodeBin = yield* HostProcess.ExecutablePath;
  const resolved = {
    port: input.port ?? DEFAULT_STABLE_PORT,
    baseDir: yield* resolveBaseDirPath(input.baseDir ?? DEFAULT_STABLE_BASE_DIR),
  };

  if (input.mode === "desktop") {
    if (input.build) {
      yield* Effect.logInfo("[dev:desktop:stable] Building web, server, and desktop bundles...");
      const buildEnv = createBuildEnv(baseEnv);
      const buildCommand = yield* resolveSpawnCommand(
        "vp",
        ["run", "--filter=@t3tools/desktop", "build"],
        { env: buildEnv },
      );
      yield* runChild({
        step: "build-desktop",
        command: buildCommand.command,
        args: buildCommand.args,
        env: buildEnv,
        cwd: repoRoot,
        shell: buildCommand.shell,
      });
    }

    const startElectron = path.join(repoRoot, "apps", "desktop", "scripts", "start-electron.mjs");
    yield* Effect.logInfo(
      `[dev:desktop:stable] Starting desktop app on port ${String(resolved.port)} (baseDir=${resolved.baseDir}) without file watchers (quit or Ctrl+C to stop)...`,
    );
    yield* runChild({
      step: "run-desktop",
      command: nodeBin,
      args: [startElectron],
      env: yield* createStableDesktopEnv(baseEnv, resolved),
      cwd: path.join(repoRoot, "apps", "desktop"),
      shell: false,
    }).pipe(
      Effect.tapError((error) =>
        error._tag === "DevStableProcessExitError" && error.exitCode === 130
          ? Effect.logError(
              `[dev:desktop:stable] Desktop exited with code 130 because another instance already holds the single-instance lock for ${resolved.baseDir}. Quit it first, or pass a different --base-dir and --port.`,
            )
          : Effect.void,
      ),
    );
    return;
  }

  if (input.build) {
    yield* Effect.logInfo("[dev:stable] Building web frontend into apps/web/dist...");
    const webBuildEnv = createBuildEnv(baseEnv);
    const buildCommand = yield* resolveSpawnCommand(
      "vp",
      ["run", "--filter=@t3tools/web", "build"],
      { env: webBuildEnv },
    );
    yield* runChild({
      step: "build-web",
      command: buildCommand.command,
      args: buildCommand.args,
      env: webBuildEnv,
      cwd: repoRoot,
      shell: buildCommand.shell,
    });
  }

  const serverEntry = path.join(repoRoot, "apps", "server", "src", "bin.ts");
  const serverArgs = [serverEntry, ...buildServerArgs(input, resolved)];
  yield* Effect.logInfo(
    `[dev:stable] Starting server on port ${String(resolved.port)} (baseDir=${resolved.baseDir}) without file watcher (Ctrl+C to stop)...`,
  );
  yield* runChild({
    step: "run-server",
    command: nodeBin,
    args: serverArgs,
    env: stripAmbientServerEnv(baseEnv),
    cwd: repoRoot,
    shell: false,
  });
});

const devStableCli = Command.make("dev-stable", {
  mode: Argument.Literals("mode", DEV_STABLE_MODES).pipe(
    Argument.withDescription("Target surface to run without file watchers (`web` or `desktop`)."),
  ),
  build: Flag.Boolean("build").pipe(
    Flag.withDescription("Build bundles before starting (pass --no-build to skip)."),
    Flag.withDefault(true),
  ),
  port: Flag.Int("port").pipe(
    Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 }))),
    Flag.withDescription("Server port override."),
    Flag.optional,
    Flag.map(Option.getOrUndefined),
  ),
  host: Flag.String("host").pipe(
    Flag.withDescription("Host/interface to bind (web mode only)."),
    Flag.optional,
    Flag.map(Option.getOrUndefined),
  ),
  baseDir: Flag.String("base-dir").pipe(
    Flag.withAlias("home-dir"),
    Flag.withDescription("Explicit T3 Code data directory (maps to T3CODE_HOME in desktop mode)."),
    Flag.optional,
    Flag.map(Option.getOrUndefined),
  ),
  browser: Flag.Boolean("browser").pipe(
    Flag.withDescription(
      "Open a browser automatically in web mode (pass --no-browser to disable).",
    ),
    Flag.withDefault(true),
  ),
  lan: Flag.Boolean("lan").pipe(
    Flag.withDescription("Accept connections from your local network and tailnet (web mode only)."),
    Flag.withDefault(false),
  ),
  serverArgs: Argument.String("server-arg").pipe(
    Argument.withDescription(
      "Additional arguments forwarded to apps/server/src/bin.ts in web mode (after `--`).",
    ),
    Argument.variadic(),
  ),
}).pipe(
  Command.withDescription(
    "Build once and run T3 Code (web or desktop) without file watchers or auto-restart.",
  ),
  Command.withHandler((input) => runDevStable(input)),
);

const cliRuntimeLayer = Layer.mergeAll(Logger.layer([Logger.consolePretty()]), NodeServices.layer);

if (import.meta.main) {
  process.on("SIGHUP", () => process.kill(process.pid, "SIGTERM"));
  Command.run(devStableCli, { version: "0.0.0" }).pipe(
    Effect.scoped,
    Effect.provide(cliRuntimeLayer),
    NodeRuntime.runMain,
  );
}
