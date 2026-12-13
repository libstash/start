import {
  createContext,
  createEffect,
  createSignal,
  ErrorBoundary,
  onCleanup,
  onMount,
  Show,
  useContext,
  type Accessor,
  type Component,
  type ParentComponent,
} from "solid-js";
import styles from "./App.module.css";

/** `skipped`: the check cannot run here, e.g. something that only exists in a production build. */
export type State = "pending" | "working" | "error" | "skipped";

/** The outcome of one check: `detail` says what was found, `problem` what went wrong, `reason` why it did not run. */
export type Result =
  | { state: "pending" }
  | { state: "working"; detail?: string }
  | { state: "error"; problem: string }
  | { state: "skipped"; reason: string };

export const working = (detail?: string): Result => ({ state: "working", detail });
export const failed = (problem: string): Result => ({ state: "error", problem });
export const skipped = (reason: string): Result => ({ state: "skipped", reason });

/**
 * Runs a check once the feature is in the page (so refs are set), and holds its result.
 * A thrown error fails the check with its message; unmounting aborts it.
 */
export function createCheck(run: (signal: AbortSignal) => Result | Promise<Result>): Accessor<Result> {
  const [result, setResult] = createSignal<Result>({ state: "pending" });

  onMount(() => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());

    Promise.resolve()
      .then(() => run(controller.signal))
      .catch((error: unknown) => failed(error instanceof Error ? error.message : String(error)))
      .then((next) => {
        if (!controller.signal.aborted) setResult(next);
      });
  });

  return result;
}

/** The state of a feature from those of its checks: any failure fails it, and it works once every check has run. */
export const overall = (results: Result[]): State => {
  const states = results.map((result) => result.state);
  if (states.includes("error")) return "error";
  if (states.includes("pending")) return "pending";
  if (states.length > 0 && states.every((state) => state === "skipped")) return "skipped";
  return "working";
};

const labels: Record<State, string> = {
  pending: "Checking",
  working: "Working",
  error: "Failed",
  skipped: "Not checked",
};

/** Lets each feature tell the page its state, for the summary at the top. */
export const FeatureContext = createContext<(state: State) => void>();

/** The title of the card, with the layer that brings the feature. */
export const Name: Component<{ children: string; layer?: string }> = (props) => {
  return (
    <div class={styles.heading}>
      <h2 class={styles.name}>{props.children}</h2>
      <Show when={props.layer}>
        <span class={styles.layer}>{props.layer}</span>
      </Show>
    </div>
  );
};

/** The state of the whole feature: give it the results of its checks, or a state. */
export const Status: Component<{ results?: Result[]; state?: State }> = (props) => {
  const report = useContext(FeatureContext);
  const state = () => props.state ?? overall(props.results ?? []);

  createEffect(() => report?.(state()));

  return (
    <span class={styles.status} data-state={state()}>
      {labels[state()]}
    </span>
  );
};

/** One sentence on what the card verifies. */
export const Description: ParentComponent = (props) => {
  return <p class={styles.description}>{props.children}</p>;
};

/** A list of `Check`s. */
export const Checks: ParentComponent = (props) => {
  return <ul class={styles.checks}>{props.children}</ul>;
};

/** One verified thing: what it is (the children), then what was found, the problem, or why it did not run. */
export const Check: ParentComponent<{ result: Result }> = (props) => {
  const text = () => {
    const result = props.result;
    switch (result.state) {
      case "working":
        return result.detail;
      case "error":
        return result.problem;
      case "skipped":
        return result.reason;
      case "pending":
        return undefined;
    }
  };

  return (
    <li class={styles.check} data-state={props.result.state}>
      <span class={styles.icon} aria-label={labels[props.result.state]} />
      <span class={styles.subject}>{props.children}</span>
      <Show when={text()}>
        <span class={styles.detail}>{text()}</span>
      </Show>
    </li>
  );
};

/** A strip of live samples of the feature, below its checks. */
export const Preview: ParentComponent = (props) => {
  return <div class={styles.preview}>{props.children}</div>;
};

/** A small button for a preview, styled by the frame, so it needs no CSS from the feature. */
export const Button: ParentComponent<{ onClick: () => void; pressed?: boolean; disabled?: boolean }> = (props) => {
  return (
    <button
      type="button"
      class={styles.button}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onClick={() => props.onClick()}
    >
      {props.children}
    </button>
  );
};

/** What to do about a problem, usually a command to run. */
export const Hint: ParentComponent = (props) => {
  return <p class={styles.hint}>{props.children}</p>;
};

const Feature: ParentComponent<{ file: string; onState: (state: State) => void }> = (props) => {
  return (
    <FeatureContext.Provider value={(state) => props.onState(state)}>
      <section class={styles.feature}>
        <ErrorBoundary
          fallback={(error) => (
            <>
              <Name>{props.file}</Name>
              <Status state="error" />
              <Description>{String(error?.message ?? error)}</Description>
            </>
          )}
        >
          {props.children}
        </ErrorBoundary>
      </section>
    </FeatureContext.Provider>
  );
};

export default Feature;
