import { createSignal, onMount, Show } from "solid-js";
import { Example, Examples, Name, Status } from "../Feature";

const TRANSPARENT = "rgba(0, 0, 0, 0)";

/**
 * Whether the stylesheet Tailwind generates reached the page, as nothing else would say so: without it,
 * the examples are only unstyled. The button needs both a utility class and the Preflight reset.
 */
const verify = (button: HTMLButtonElement): string | undefined => {
  const style = getComputedStyle(button);

  if (style.backgroundColor === TRANSPARENT) return "Utility classes are not generated";
  if (style.borderTopWidth !== "0px") return "Preflight is not loaded, the button keeps its border";
};

export default () => {
  let button: HTMLButtonElement | undefined;

  /** Undefined until the examples are in the page; then the problem found, or null. */
  const [problem, setProblem] = createSignal<string | null>();

  onMount(() => setProblem(button ? (verify(button) ?? null) : "Nothing rendered"));

  const state = () => (problem() === undefined ? "pending" : problem() ? "error" : "working");

  return (
    <>
      <Name>Tailwind CSS</Name>
      <Status state={state()} />
      <Show when={problem()}>
        <p>{problem()}</p>
      </Show>
      <Examples>
        <Example code={'<span class="rounded-md bg-sky-600 px-2 py-1 text-sm text-white shadow">'}>
          <span class="rounded-md bg-sky-600 px-2 py-1 text-sm text-white shadow">Badge</span>
        </Example>
        <Example
          code={
            '<button class="cursor-pointer rounded-md bg-violet-600 px-2 py-1 text-sm text-white hover:bg-violet-500 active:scale-95">'
          }
        >
          <button
            ref={button}
            type="button"
            class="cursor-pointer rounded-md bg-violet-600 px-2 py-1 text-sm text-white hover:bg-violet-500 active:scale-95"
          >
            Hover me
          </button>
        </Example>
        <Example code={'<span class="size-4 rounded-none bg-amber-500 sm:rounded-full">'}>
          <span class="inline-block size-4 rounded-none bg-amber-500 sm:rounded-full" />
          <span class="text-sm">Round from sm up</span>
        </Example>
        <Example code={'<span class="bg-white text-black dark:bg-black dark:text-white">'}>
          <span class="rounded-md border border-gray-400 bg-white px-2 py-1 text-sm text-black dark:bg-black dark:text-white">
            Follows the OS theme
          </span>
        </Example>
        <Example code={'<span class="size-4 bg-[#7c3aed]">'}>
          <span class="inline-block size-4 rounded-sm bg-[#7c3aed]" />
        </Example>
      </Examples>
    </>
  );
};
