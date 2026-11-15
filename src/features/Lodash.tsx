import { camelCase, chunk, sum, uniq } from "lodash-es";
import { For } from "solid-js";
import { Name, Status } from "../Feature";

// Each check calls lodash with a fixed input and compares against a known answer.
const checks = [
  { call: "sum([1, 2, 3])", run: () => sum([1, 2, 3]), expected: 6 },
  { call: "uniq([1, 1, 2])", run: () => uniq([1, 1, 2]), expected: [1, 2] },
  { call: "chunk([1, 2, 3], 2)", run: () => chunk([1, 2, 3], 2), expected: [[1, 2], [3]] },
  { call: 'camelCase("hello world")', run: () => camelCase("hello world"), expected: "helloWorld" },
];

const results = checks.map(({ call, run, expected }) => {
  let actual: string;
  try {
    actual = JSON.stringify(run());
  } catch (error) {
    actual = String(error);
  }
  const wanted = JSON.stringify(expected);
  return { call, actual, wanted, passed: actual === wanted };
});

export default () => {
  return (
    <>
      <Name>Lodash</Name>
      <Status state={results.every((result) => result.passed) ? "working" : "error"} />
      <For each={results}>
        {(result) => (
          <p>
            {result.passed ? "✓" : "✗"} <code>{result.call}</code> → <code>{result.actual}</code>
            {!result.passed && <> (expected <code>{result.wanted}</code>)</>}
          </p>
        )}
      </For>
    </>
  );
};
