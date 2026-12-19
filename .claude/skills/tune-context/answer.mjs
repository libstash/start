// Reads Claude Code's stream-json on stdin and prints one JSON object (valid YAML) for a result file's `answers`:
// answer, commands (the shell commands the reader ran), seconds, input_tokens, output_tokens, model.
import { createInterface } from "node:readline";

const out = { answer: "", commands: [], seconds: null, input_tokens: null, output_tokens: null, model: null };
for await (const line of createInterface({ input: process.stdin })) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    continue;
  }
  if (event.type === "system" && event.subtype === "init" && event.model) out.model = event.model;
  if (event.type === "result") {
    if (typeof event.result === "string") out.answer = event.result;
    if (typeof event.duration_ms === "number") out.seconds = Math.round(event.duration_ms / 1000);
    const usage = event.usage ?? {};
    out.input_tokens =
      (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
    out.output_tokens = usage.output_tokens ?? null;
  }
  for (const part of event.message?.content ?? []) {
    if (part.type === "tool_use" && part.name === "Bash" && part.input?.command) out.commands.push(part.input.command);
  }
}
if (!out.answer) {
  console.error("no answer in the stream");
  process.exit(1);
}
console.log(JSON.stringify(out, null, 2));
