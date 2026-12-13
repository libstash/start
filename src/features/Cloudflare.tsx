import { Show } from "solid-js";
import { Check, Checks, createCheck, Description, failed, Hint, Name, Status, working, type Result } from "../Feature";

/** A path the Worker answers; Vite serves the app's own files, and passes every other request to the Worker. */
const WORKER_PATH = "/api";

/** The DevTools of the Worker, which the Cloudflare Vite plugin serves in dev: console, sources, breakpoints. */
const DEBUG_PATH = "/__debug";

const askWorker = async (signal: AbortSignal): Promise<Result> => {
  let response: Response;
  try {
    response = await fetch(WORKER_PATH, { signal });
  } catch {
    return failed("Unreachable");
  }

  if (!response.ok) return failed(`HTTP ${response.status}`);
  // Without the Worker, the app's own index.html comes back instead.
  if (response.headers.get("content-type")?.startsWith("text/html")) return failed("Got the app's HTML");

  const body = (await response.text()).trim();
  return working(body.length > 40 ? `${body.slice(0, 40)}…` : body || "Empty answer");
};

export default () => {
  const worker = createCheck(askWorker);

  return (
    <>
      <Name layer="solid/cloudflare">Cloudflare Worker</Name>
      <Status results={[worker()]} />
      <Description>
        The Vite plugin runs the Worker in <code>worker/</code> next to the app, in the workerd runtime.
      </Description>
      <Checks>
        <Check result={worker()}>
          The Worker answers <code>{WORKER_PATH}</code>
        </Check>
      </Checks>
      <Show when={import.meta.env.DEV}>
        <Hint>
          Debug the Worker in its DevTools:{" "}
          <a href={DEBUG_PATH} target="_blank" rel="noopener">
            {DEBUG_PATH}
          </a>
        </Hint>
      </Show>
    </>
  );
};
