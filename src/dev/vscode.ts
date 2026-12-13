/**
 * A vscode:// link that opens a folder in a new VS Code window (Ctrl+click it in the terminal).
 * DEV_VSCODE_REMOTE is VS Code's remote authority, e.g. ssh-remote+devbox; without it the link opens a local folder.
 */
export function vscodeLink(path: string): string {
  const remote = process.env.DEV_VSCODE_REMOTE;
  return `vscode://${remote ? `vscode-remote/${remote}` : "file"}${path}?windowId=_blank`;
}
