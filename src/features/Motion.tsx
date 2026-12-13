import { createSignal, For, Show } from "solid-js";
import {
  Button,
  Check,
  Checks,
  createCheck,
  Description,
  failed,
  Name,
  Preview,
  skipped,
  Status,
  working,
} from "../Feature";

/**
 * The samples of the preview. Full class names only: Tailwind finds classes in the source, not ones put
 * together at run time.
 */
const samples = [
  { class: "motion-preset-fade bg-sky-500", title: "motion-preset-fade" },
  { class: "motion-preset-slide-right bg-sky-500", title: "motion-preset-slide-right" },
  { class: "motion-preset-pop bg-sky-500", title: "motion-preset-pop" },
  { class: "motion-preset-bounce bg-sky-500", title: "motion-preset-bounce" },
  { class: "motion-preset-blur-right bg-sky-500", title: "motion-preset-blur-right" },
  { class: "motion-preset-spin bg-amber-500", title: "motion-preset-spin" },
  {
    class: "motion-opacity-loop-25 motion-duration-2000 motion-ease-linear bg-violet-500",
    title: "motion-opacity-loop-25",
  },
];

/** The names of the CSS animations running on an element: only those whose keyframes the plugin generated. */
const running = (element: Element | undefined) =>
  (element?.getAnimations() ?? []).flatMap((animation) =>
    animation instanceof CSSAnimation ? [animation.animationName] : [],
  );

/** A check that an animation whose name starts with one of `prefixes` runs on the element. */
const runs = (element: () => Element | undefined, prefixes: string[]) => () =>
  running(element()).some((name) => prefixes.some((prefix) => name.startsWith(prefix)))
    ? working()
    : failed("No keyframes generated");

export default () => {
  // The OS setting removes every keyframe that moves: only opacity animations run then.
  const media = matchMedia("(prefers-reduced-motion: reduce)");

  const elements: HTMLElement[] = [];
  const fade = () => elements[0];
  const slide = () => elements[1];
  const loop = () => elements[6];

  const entrance = createCheck(runs(fade, ["motion-opacity-in"]));
  const loops = createCheck(runs(loop, ["motion-opacity-loop"]));
  const movement = createCheck(() =>
    media.matches
      ? skipped("Your system asks for reduced motion")
      : runs(slide, ["motion-translate", "motion-scale", "motion-rotate"])(),
  );

  const [round, setRound] = createSignal(0);

  return (
    <>
      <Name layer="solid/motion">Motion</Name>
      <Status results={[entrance(), loops(), movement()]} />
      <Description>The tailwindcss-motion plugin generates the keyframes its classes run.</Description>
      <Checks>
        <Check result={entrance()}>Entrance animations</Check>
        <Check result={loops()}>Loop animations</Check>
        <Check result={movement()}>Movement</Check>
      </Checks>
      <Preview>
        {/* Keyed on the round, so Replay adds the samples again, and their entrance runs again. */}
        <Show when={round() + 1} keyed>
          <For each={samples}>
            {(sample, index) => (
              <span
                ref={(element) => (elements[index()] = element)}
                class={`size-5 rounded ${sample.class}`}
                title={sample.title}
              />
            )}
          </For>
        </Show>
        <span style={{ "margin-left": "auto" }}>
          <Button onClick={() => setRound(round() + 1)}>Replay</Button>
        </span>
      </Preview>
    </>
  );
};
