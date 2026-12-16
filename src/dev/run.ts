/**
 * The command line for a Dev command, as the Dev would type it: npm run dev:<command> <args>, with the flags after
 * --, as npm keeps flags before it for itself (npm run dev:remove solid/x -- --force).
 */
export function devRun(command: string, ...args: string[]): string[] {
  const flagAt = args.findIndex((arg) => arg.startsWith("-"));
  if (flagAt === -1) return ["npm", "run", `dev:${command}`, ...args];
  return ["npm", "run", `dev:${command}`, ...args.slice(0, flagAt), "--", ...args.slice(flagAt)];
}
