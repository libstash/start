import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { Check, Checks, Example, Examples, Name, Status } from '../Feature';

/** A path the Worker answers; Vite serves the app's own files, and passes every other request to the Worker. */
const WORKER_PATH = '/api';

type Answer = { status: number; type: string; body: string };

type Result =
  | { state: 'pending' }
  | { state: 'working'; answer: Answer }
  | { state: 'error'; problem: string; answer?: Answer };

const failed = (problem: string, answer?: Answer): Result => ({ state: 'error', problem, answer });

const askWorker = async (signal: AbortSignal): Promise<Result> => {
  let response: Response;
  try {
    response = await fetch(WORKER_PATH, { signal });
  } catch {
    return failed('Unreachable');
  }
  const answer: Answer = {
    status: response.status,
    type: response.headers.get('content-type') ?? '',
    body: await response.text(),
  };
  if (!response.ok) return failed(`HTTP ${answer.status}`, answer);
  // Without the Worker, the app's own index.html comes back instead.
  if (answer.type.startsWith('text/html')) return failed("The app's HTML", answer);
  return { state: 'working', answer };
};

export default () => {
  const [result, setResult] = createSignal<Result>({ state: 'pending' });

  const answer = () => {
    const current = result();
    return current.state === 'pending' ? undefined : current.answer;
  };
  const problem = () => {
    const current = result();
    return current.state === 'error' ? current.problem : undefined;
  };

  onMount(() => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());

    askWorker(controller.signal).then((next) => {
      if (!controller.signal.aborted) setResult(next);
    });
  });

  return (
    <>
      <Name>Cloudflare Worker</Name>
      <Status state={result().state} />
      <Checks>
        <Check state={result().state} problem={problem()}>
          The Worker answers <code>{WORKER_PATH}</code>
        </Check>
      </Checks>
      <Show when={answer()}>
        {(current) => (
          <Examples>
            <Example code={`await (await fetch('${WORKER_PATH}')).text()`}>
              <code>{current().body}</code>
            </Example>
          </Examples>
        )}
      </Show>
    </>
  );
};
