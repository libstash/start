import { camelCase, chunk, countBy, debounce, maxBy, uniq } from "lodash-es";
import { createSignal, For, onCleanup } from "solid-js";
import { Example, Examples, Name, Status } from "../Feature";

const people = [
  { name: "Ada", team: "core", age: 36 },
  { name: "Grace", team: "core", age: 85 },
  { name: "Linus", team: "kernel", age: 56 },
];

/** Calls with a fixed input; each result is computed live, by the code shown next to it. */
const calls = [
  { code: "chunk([1, 2, 3, 4, 5], 2)", result: () => chunk([1, 2, 3, 4, 5], 2) },
  { code: "uniq([1, 1, 2, 3, 3])", result: () => uniq([1, 1, 2, 3, 3]) },
  { code: 'camelCase("Hello world")', result: () => camelCase("Hello world") },
  { code: 'countBy(people, "team")', result: () => countBy(people, "team") },
  { code: 'maxBy(people, "age")?.name', result: () => maxBy(people, "age")?.name },
];

export default () => {
  const [saved, setSaved] = createSignal("");

  // Runs only once typing has paused for 500 ms.
  const save = debounce(setSaved, 500);
  onCleanup(() => save.cancel());

  return (
    <>
      <Name>Lodash</Name>
      <Status />
      <Examples>
        <For each={calls}>
          {(call) => (
            <Example code={call.code}>
              <code>{JSON.stringify(call.result())}</code>
            </Example>
          )}
        </For>
        <Example code={"const save = debounce(setSaved, 500);\n<input onInput={(e) => save(e.currentTarget.value)} />"}>
          {/* The field above its result, so this one example does not widen the column of all of them. */}
          <span style={{ display: "grid", gap: "0.25rem" }}>
            <input placeholder="Type…" size="10" maxLength="12" onInput={(event) => save(event.currentTarget.value)} />
            <code>{JSON.stringify(saved())}</code>
          </span>
        </Example>
      </Examples>
    </>
  );
};
