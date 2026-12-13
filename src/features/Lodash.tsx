import { camelCase, chunk, countBy, debounce, maxBy, uniq } from "lodash-es";
import { Check, Checks, createCheck, Description, failed, Name, Status, working, type Result } from "../Feature";

const people = [
  { name: "Ada", team: "core", age: 36 },
  { name: "Grace", team: "core", age: 85 },
  { name: "Linus", team: "kernel", age: 56 },
];

/** Calls with a fixed input, and the result each must give. */
const expect = (calls: [string, unknown, unknown][]): Result => {
  const wrong = calls.find(([, actual, expected]) => JSON.stringify(actual) !== JSON.stringify(expected));
  return wrong
    ? failed(`${wrong[0]} gave ${JSON.stringify(wrong[1])}`)
    : working(calls.map(([name]) => name).join(", "));
};

/** Three calls in quick succession run the function once, with the last arguments, once the wait is over. */
const checkDebounce = (signal: AbortSignal) =>
  new Promise<Result>((resolve) => {
    const calls: number[] = [];
    const save = debounce((value: number) => calls.push(value), 50);
    signal.addEventListener("abort", () => save.cancel());

    save(1);
    save(2);
    save(3);
    if (calls.length) return resolve(failed("Ran before the wait"));

    setTimeout(() => resolve(calls.join() === "3" ? working("debounce") : failed(`Ran with ${calls}`)), 150);
  });

export default () => {
  const arrays = createCheck(() =>
    expect([
      ["chunk", chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]],
      ["uniq", uniq([1, 1, 2, 3, 3]), [1, 2, 3]],
    ]),
  );
  const collections = createCheck(() =>
    expect([
      ["countBy", countBy(people, "team"), { core: 2, kernel: 1 }],
      ["maxBy", maxBy(people, "age")?.name, "Grace"],
    ]),
  );
  const strings = createCheck(() => expect([["camelCase", camelCase("Hello world"), "helloWorld"]]));
  const functions = createCheck(checkDebounce);

  return (
    <>
      <Name layer="solid/lodash">Lodash</Name>
      <Status results={[arrays(), collections(), strings(), functions()]} />
      <Description>
        Functions imported one by one from <code>lodash-es</code> give the expected results.
      </Description>
      <Checks>
        <Check result={arrays()}>Arrays</Check>
        <Check result={collections()}>Collections</Check>
        <Check result={strings()}>Strings</Check>
        <Check result={functions()}>Functions</Check>
      </Checks>
    </>
  );
};
