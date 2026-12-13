import { createMemo, createSignal } from "solid-js";
import { Check, Checks, createCheck, Description, failed, Name, skipped, Status, working } from "../Feature";

export default () => {
  let output: HTMLOutputElement | undefined;
  const [count, setCount] = createSignal(1);
  const double = createMemo(() => count() * 2);

  // A signal change reaches the DOM at once, through the memo, without the component running again.
  const reactivity = createCheck(() => {
    setCount(21);
    const text = output?.textContent;
    setCount(1);
    return text === "42" ? working() : failed(`Expected 42, got ${text}`);
  });

  const hot = createCheck(() => (import.meta.hot ? working("Active") : skipped("Production build")));

  return (
    <>
      <Name layer="solid/base">Solid</Name>
      <Status results={[reactivity(), hot()]} />
      <Description>The app renders, loads each card as its own lazy module, and updates reactively.</Description>
      <Checks>
        <Check result={reactivity()}>
          Signals update the DOM
          <output ref={output} hidden>
            {double()}
          </output>
        </Check>
        <Check result={hot()}>Hot module replacement</Check>
      </Checks>
    </>
  );
};
