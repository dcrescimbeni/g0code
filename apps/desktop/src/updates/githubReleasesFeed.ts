import type { DesktopUpdateChannel } from "@t3tools/contracts";
import {
  cliReleaseChannelOf,
  DESKTOP_RELEASES_FEED_URL,
  desktopUpdateChannelOf,
} from "@t3tools/shared/cliRelease";
import { compareSemverVersions, parseSemver } from "@t3tools/shared/semver";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

const FEED_TIMEOUT = Duration.seconds(15);
const SEMVER_TAG_PATTERN = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const ENTRY_PATTERN = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
const RELEASE_TAG_LINK_PATTERN = /<link\b[^>]*\bhref="[^"]*\/releases\/tag\/([^"?#]+)"/i;
const TITLE_PATTERN = /<title\b[^>]*>([\s\S]*?)<\/title>/i;
const UPDATED_PATTERN = /<updated\b[^>]*>([\s\S]*?)<\/updated>/i;
const CONTENT_PATTERN = /<content\b[^>]*>([\s\S]*?)<\/content>/i;

export interface GitHubReleaseFeedEntry {
  readonly version: string;
  readonly releaseDate?: string | undefined;
  readonly releaseNotes?: string | undefined;
}

function safeFromCodePoint(codePoint: number, fallback: string): string {
  return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
    ? String.fromCodePoint(codePoint)
    : fallback;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (raw, code: string) => safeFromCodePoint(Number.parseInt(code, 10), raw))
    .replace(/&#x([0-9a-fA-F]+);/g, (raw, code: string) =>
      safeFromCodePoint(Number.parseInt(code, 16), raw),
    )
    .replace(/&amp;/g, "&");
}

function parseReleaseVersion(rawTag: string): string | null {
  let decoded = rawTag.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    return null;
  }
  const match = SEMVER_TAG_PATTERN.exec(decoded);
  const version = match?.[1];
  if (version === undefined || parseSemver(version) === null) return null;
  if (cliReleaseChannelOf(version) === "preview" || /-pr\./.test(version)) return null;
  return version;
}

export function parseGitHubReleasesAtom(xml: string): ReadonlyArray<GitHubReleaseFeedEntry> {
  const entries: GitHubReleaseFeedEntry[] = [];
  for (const match of xml.matchAll(ENTRY_PATTERN)) {
    const body = match[1];
    if (!body) continue;
    const rawTag =
      RELEASE_TAG_LINK_PATTERN.exec(body)?.[1] ??
      decodeXmlEntities(TITLE_PATTERN.exec(body)?.[1] ?? "");
    const version = parseReleaseVersion(rawTag);
    if (version === null) continue;
    const releaseDate = UPDATED_PATTERN.exec(body)?.[1]?.trim() || undefined;
    const rawContent = CONTENT_PATTERN.exec(body)?.[1]?.trim();
    const releaseNotes = rawContent ? decodeXmlEntities(rawContent) : undefined;
    entries.push({
      version,
      ...(releaseDate !== undefined ? { releaseDate } : {}),
      ...(releaseNotes !== undefined ? { releaseNotes } : {}),
    });
  }
  return entries;
}

export function findNewerGitHubRelease(
  entries: ReadonlyArray<GitHubReleaseFeedEntry>,
  input: {
    readonly currentVersion: string;
    readonly channel: DesktopUpdateChannel;
  },
): GitHubReleaseFeedEntry | null {
  let newest: GitHubReleaseFeedEntry | null = null;
  for (const entry of entries) {
    if (desktopUpdateChannelOf(entry.version) !== input.channel) continue;
    if (compareSemverVersions(entry.version, input.currentVersion) <= 0) continue;
    if (newest === null || compareSemverVersions(entry.version, newest.version) > 0) {
      newest = entry;
    }
  }
  return newest;
}

export const fetchGitHubReleasesFeed = Effect.fn("desktop.updates.fetchGitHubReleasesFeed")(
  function* (feedUrl: string = DESKTOP_RELEASES_FEED_URL) {
    const httpClient = yield* HttpClient.HttpClient;
    const request = HttpClientRequest.get(feedUrl).pipe(
      HttpClientRequest.setHeader("Accept", "application/atom+xml, application/xml"),
      HttpClientRequest.setHeader("User-Agent", "g0-desktop"),
    );
    const response = yield* httpClient
      .execute(request)
      .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk), Effect.timeout(FEED_TIMEOUT));
    const xml = yield* response.text;
    return parseGitHubReleasesAtom(xml);
  },
);
