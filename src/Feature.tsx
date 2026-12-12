import { ErrorBoundary, type Component, type ParentComponent } from "solid-js";
import styles from "./App.module.css";

export const Name: ParentComponent = (props) => {
  return <h2 class={styles.name}>{props.children}</h2>;
};

const statuses = {
  working: { label: "Working", class: styles.working },
  pending: { label: "Checking", class: styles.pending },
  error: { label: "Failed", class: styles.error },
};

export const Status: Component<{ state?: keyof typeof statuses }> = (props) => {
  const status = () => statuses[props.state ?? "working"];

  return <span class={`${styles.status} ${status().class}`}>{status().label}</span>;
};

/** A list of `Check`s, for a feature that verifies several things. */
export const Checks: ParentComponent = (props) => {
  return <ul class={styles.checks}>{props.children}</ul>;
};

/** One verified thing: what it is (the children), then its result — the problem found, if there is one. */
export const Check: ParentComponent<{ state?: keyof typeof statuses; problem?: string }> = (props) => {
  const state = () => props.state ?? "working";

  return (
    <li class={styles.check}>
      <span class={styles.subject}>{props.children}</span>
      <span class={`${styles.result} ${statuses[state()].class}`}>
        {(state() === "error" && props.problem) || statuses[state()].label}
      </span>
    </li>
  );
};

/** A list of `Example`s, for a feature that shows how it is used instead of verifying itself. */
export const Examples: ParentComponent = (props) => {
  return <ul class={styles.examples}>{props.children}</ul>;
};

/** One usage example: the live result (the children), then the code that gives it. */
export const Example: ParentComponent<{ code: string }> = (props) => {
  return (
    <li class={styles.example}>
      <span class={styles.sample}>{props.children}</span>
      <pre class={styles.code}>
        <code>{props.code}</code>
      </pre>
    </li>
  );
};

const Feature: ParentComponent<{ file: string }> = (props) => {
  return (
    <section class={styles.feature}>
      <ErrorBoundary
        fallback={(error) => (
          <>
            <Name>{props.file}</Name>
            <Status state="error" />
            <p>{String(error?.message ?? error)}</p>
          </>
        )}
      >
        {props.children}
      </ErrorBoundary>
    </section>
  );
};

export default Feature;
