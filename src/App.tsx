import { For, lazy, Show, Suspense, type Component } from "solid-js";
import { createStore } from "solid-js/store";
import styles from "./App.module.css";
import Feature, { type State } from "./Feature";

const features = Object.entries(import.meta.glob<{ default: Component }>("./features/*.tsx")).map(([path, load]) => ({
  file: path.slice(path.lastIndexOf("/") + 1, -".tsx".length),
  Component: lazy(load),
}));

const summary: { state: State; label: string }[] = [
  { state: "working", label: "working" },
  { state: "error", label: "failed" },
  { state: "pending", label: "checking" },
  { state: "skipped", label: "not checked" },
];

const App: Component = () => {
  const [states, setStates] = createStore<Record<string, State>>({});

  const count = (state: State) => Object.values(states).filter((current) => current === state).length;

  return (
    <main class={styles.app}>
      <header class={styles.header}>
        <h1 class={styles.title}>Hello world!</h1>
        <p class={styles.lead}>
          Each card checks, in this browser, that one layer of the project is installed and working. The code is in{" "}
          <code>src/features/</code>.
        </p>
        <ul class={styles.summary}>
          <For each={summary}>
            {(item) => (
              <Show when={count(item.state)}>
                <li data-state={item.state}>
                  <strong>{count(item.state)}</strong> {item.label}
                </li>
              </Show>
            )}
          </For>
        </ul>
      </header>
      <div class={styles.features}>
        <For each={features}>
          {({ file, Component }) => (
            <Feature file={file} onState={(state) => setStates(file, state)}>
              <Suspense>
                <Component />
              </Suspense>
            </Feature>
          )}
        </For>
      </div>
    </main>
  );
};

export default App;
