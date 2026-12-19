import { hyperlink, style } from "../shared/output.ts";

/**
 * A vscode:// link that opens a folder in a new VS Code window (Ctrl+click it in the terminal).
 * DEV_VSCODE_REMOTE is VS Code's remote authority, e.g. ssh-remote+devbox; without it the link opens a local folder.
 */
export function vscodeLink(path: string): string {
  const remote = process.env.DEV_VSCODE_REMOTE;
  return `vscode://${remote ? `vscode-remote/${remote}` : "file"}${path}?windowId=_blank`;
}

/** `text` (e.g. .worktrees/solid/base), opening the folder in a new VS Code window on Ctrl+click where it can. */
export function folderLink(path: string, text: string): string {
  return hyperlink(vscodeLink(path), text);
}

/** Whether vscodeAnchor() shortens the link it shows; false: the full link, still a hyperlink. */
export const SHORT_LINKS = false;

/**
 * The vscode:// link to a folder, shortened where the terminal takes hyperlinks: vscode://…/.worktrees/solid/base,
 * the part from the last .worktrees or .test on. Ctrl+click opens the full link either way.
 */
export function vscodeAnchor(path: string): string {
  const url = vscodeLink(path);
  if (!SHORT_LINKS) return style.link(url);
  const tail = /.*(\/\.(?:worktrees|test)\/.*)$/.exec(path)?.[1] ?? path;
  return style.link(url, `vscode://…${tail}`);
}
