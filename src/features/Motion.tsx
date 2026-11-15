import { createSignal, For, onCleanup, onMount, type JSX } from 'solid-js';
import { Check, Checks, Name, Status } from '../Feature';

type Ref = (element: HTMLElement) => void;

/** The problem found in the timing of the running animation, if there is one. */
type Verify = (timing: ComputedEffectTiming) => string | undefined;

/** The plugin declares the keyframes that move an element inside this query: they don't exist for reduced motion. */
const MOTION = 'screen and (prefers-reduced-motion: no-preference)';

/** Every sample is a square of `size-4`, as in the Tailwind CSS feature: the labels stay aligned. */
const checks: {
  label: JSX.Element;
  sample: (ref: Ref) => JSX.Element;
  /** The keyframes the classes of the sample are expected to run. */
  animation: string;
  /** Whether the animation moves the sample, and so is expected to stop for reduced motion. */
  moves?: boolean;
  verify?: Verify;
}[] = [
  {
    label: 'Presets',
    sample: (ref) => <span ref={ref} class="inline-block size-4 rounded-sm bg-green-600 motion-preset-spin" />,
    animation: 'motion-rotate-loop-reset',
    moves: true,
    verify: (timing) => {
      if (timing.iterations !== Infinity) return `Runs ${timing.iterations} times, not forever`;
    },
  },
  {
    label: 'Base animations',
    sample: (ref) => <span ref={ref} class="inline-block size-4 rounded-sm bg-[#7c3aed] motion-scale-loop-50" />,
    animation: 'motion-scale-loop-mirror',
    moves: true,
  },
  {
    label: 'Modifiers',
    // An opacity animation: the one sample that keeps running for reduced motion.
    sample: (ref) => (
      <span
        ref={ref}
        class="inline-block size-4 rounded-sm bg-sky-600 motion-opacity-loop-25 motion-duration-2000 motion-ease-linear"
      />
    ),
    animation: 'motion-opacity-loop-mirror',
    verify: (timing) => {
      if (timing.duration !== 2000) return `Duration is ${timing.duration}ms, not 2000ms`;
      if (timing.easing !== 'linear') return `Easing is ${timing.easing}, not linear`;
    },
  },
];

/**
 * The animation the browser really runs on the element. A class that only sets `animation-name`
 * is not enough: without its keyframes, the browser creates no animation.
 */
const running = (element: HTMLElement, name: string) =>
  element
    .getAnimations()
    .find((animation): animation is CSSAnimation => animation instanceof CSSAnimation && animation.animationName === name);

export default () => {
  const samples: (HTMLElement | undefined)[] = [];

  /** The problem of each check, once the samples are in the page; until then, they are pending. */
  const [problems, setProblems] = createSignal<(string | undefined)[]>();

  const verify = () => {
    const reduced = !matchMedia(MOTION).matches;

    setProblems(
      checks.map((check, index) => {
        const sample = samples[index];
        if (!sample) return 'Nothing rendered';

        const animation = running(sample, check.animation);
        if (check.moves && reduced) return animation ? 'Moves despite reduced motion' : undefined;
        if (!animation) return `No ${check.animation} animation`;
        if (animation.playState !== 'running') return `Animation is ${animation.playState}`;

        const timing = animation.effect?.getComputedTiming();
        return timing && check.verify?.(timing);
      }),
    );
  };

  onMount(() => {
    verify();

    // The samples that move are expected to follow the preference, when it changes.
    const media = matchMedia(MOTION);
    media.addEventListener('change', verify);
    onCleanup(() => media.removeEventListener('change', verify));
  });

  const state = (index?: number) => {
    const found = problems();
    if (!found) return 'pending';
    const failed = index === undefined ? found.some(Boolean) : found[index];
    return failed ? 'error' : 'working';
  };

  return (
    <>
      <Name>Motion</Name>
      <Status state={state()} />
      <Checks>
        <For each={checks}>
          {(check, index) => (
            <Check state={state(index())} problem={problems()?.[index()]}>
              {check.sample((element) => (samples[index()] = element))}
              <span>{check.label}</span>
            </Check>
          )}
        </For>
      </Checks>
    </>
  );
};
