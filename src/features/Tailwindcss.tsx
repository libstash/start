import { Check, Checks, createCheck, Description, failed, Name, Preview, Status, working } from "../Feature";

const TRANSPARENT = "rgba(0, 0, 0, 0)";

/** Checks the computed style of an element the classes below style; without Tailwind, they are only unstyled. */
const expect = (
  element: () => HTMLElement | undefined,
  actual: (style: CSSStyleDeclaration) => boolean,
  problem: string,
) =>
  createCheck(() => {
    const target = element();
    return target && actual(getComputedStyle(target)) ? working() : failed(problem);
  });

export default () => {
  let badge: HTMLElement | undefined;
  let button: HTMLButtonElement | undefined;
  let arbitrary: HTMLElement | undefined;
  let variant: HTMLElement | undefined;

  // Each check reads its element once the card is in the page, so the refs are set by then.
  const utilities = expect(
    () => badge,
    (style) => style.backgroundColor !== TRANSPARENT,
    "Not generated",
  );
  const preflight = expect(
    () => button,
    (style) => style.borderTopWidth === "0px",
    "Not loaded: the button keeps its border",
  );
  const values = expect(
    () => arbitrary,
    (style) => style.backgroundColor === "rgb(124, 58, 237)",
    "Not generated",
  );
  const variants = expect(
    () => variant,
    (style) => style.backgroundColor === "rgb(22, 163, 74)",
    "Not generated",
  );

  const results = () => [utilities(), preflight(), values(), variants()];

  return (
    <>
      <Name layer="solid/tailwindcss">Tailwind CSS</Name>
      <Status results={results()} />
      <Description>The Vite plugin generates the classes used in the source, and the base styles load.</Description>
      <Checks>
        <Check result={utilities()}>Utility classes</Check>
        <Check result={preflight()}>Preflight base styles</Check>
        <Check result={values()}>
          Arbitrary values <code>bg-[#7c3aed]</code>
        </Check>
        <Check result={variants()}>
          Variants <code>data-on:</code>
        </Check>
      </Checks>
      <Preview>
        <span ref={badge} class="rounded-md bg-sky-600 px-2 py-0.5 text-xs font-medium text-white">
          Badge
        </span>
        <button
          ref={button}
          type="button"
          class="cursor-pointer rounded-md bg-violet-600 px-3 py-1 text-xs font-medium text-white transition hover:bg-violet-500 active:scale-95"
        >
          Button
        </button>
        <span ref={arbitrary} class="size-5 rounded bg-[#7c3aed]" title="bg-[#7c3aed]" />
        <span
          ref={variant}
          data-on
          class="size-5 rounded bg-gray-300 data-on:bg-[#16a34a]"
          title="data-on:bg-[#16a34a]"
        />
        <span class="size-5 rounded-none bg-amber-500 sm:rounded-full" title="sm:rounded-full" />
      </Preview>
    </>
  );
};
