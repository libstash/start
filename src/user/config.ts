/**
 * The repo Users download releases from, unless --repo or START_REPO is given.
 * Change it here when the repo moves; every User command reads it from this one place.
 */
export const DEFAULT_REPO = "libstash/start";

/**
 * How Users run the CLI, as shown in usage and error messages. The package is published as @libstash/start
 * (bin start, src/start.ts); npm create @libstash/start runs the separate package @libstash/create-start
 * (packages/create-start), which only starts src/create.ts of @libstash/start.
 */
export const START = "npx @libstash/start";
export const CREATE = "npm create @libstash/start";
