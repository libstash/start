/*
 * Release versions (see "Versioning" in docs/versioning.md). Each release is a git tag <base>/<layer>@<x.y.z>:
 *
 *   <base>/base@x.y.0       a release of the base: minor or major only, never a patch
 *   <base>/<feature>@x.y.z  a feature release, built on <base>/base@x.y.0
 *
 * So the base release a feature release was built on, its ancestor, follows from the version alone.
 */
import { StartError } from "./errors.ts";

/** x.y.z, optionally with a prerelease suffix (x.y.z-beta.1). */
export const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

export interface Version {
  major: number;
  minor: number;
  patch: number;
  prerelease?: string;
}

export function parseVersion(text: string): Version | undefined {
  const match = VERSION.exec(text);
  if (!match) return undefined;
  const [, major, minor, patch, prerelease] = match as unknown as [string, string, string, string, string?];
  return {
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
    ...(prerelease !== undefined && { prerelease }),
  };
}

export function formatVersion({ major, minor, patch, prerelease }: Version): string {
  return `${major}.${minor}.${patch}${prerelease === undefined ? "" : `-${prerelease}`}`;
}

/** Parses a version that must be valid; stops with an error otherwise. */
export function requireVersion(text: string): Version {
  const version = parseVersion(text);
  if (version === undefined) throw new StartError(`invalid version "${text}"`);
  return version;
}

/** Orders releases by major, minor, patch. Prereleases are not compared: latestVersion() leaves them out. */
function compareVersions(a: Version, b: Version): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

/**
 * The highest of the versions given as text, prereleases and anything not x.y.z left out; with `within`, only those
 * of its major.minor (1.2.0 → the latest 1.2.z).
 */
export function latestVersion(versions: Iterable<string>, within?: Version): Version | undefined {
  let best: Version | undefined;
  for (const text of versions) {
    const version = parseVersion(text);
    if (version === undefined || version.prerelease !== undefined) continue;
    if (within !== undefined && (version.major !== within.major || version.minor !== within.minor)) continue;
    if (best === undefined || compareVersions(version, best) > 0) best = version;
  }
  return best;
}

/** The base release a feature release was built on: 1.2.3 → 1.2.0. */
export function baseRelease(version: string): string {
  const v = requireVersion(version);
  return `${v.major}.${v.minor}.0`;
}

/** Splits <name>[@<version>], e.g. tailwindcss@1.2.0, and checks the version. The name is left to the caller. */
export function splitVersion(entry: string): { name: string; version?: string } {
  const at = entry.indexOf("@");
  if (at === -1) return { name: entry };
  const version = entry.slice(at + 1);
  if (!VERSION.test(version)) {
    throw new StartError(`invalid version "${version}" in "${entry}": expected x.y.z, e.g. 1.2.0`);
  }
  return { name: entry.slice(0, at), version };
}
