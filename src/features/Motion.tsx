import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { Example, Examples, Name, Status } from '../Feature';

/**
 * Entrance animations run once, when the element is added: Replay adds them again.
 * Full class names only: Tailwind finds classes in the source, not ones put together at run time.
 */
const presets = [
  'motion-preset-fade',
  'motion-preset-slide-right',
  'motion-preset-blur-right',
  'motion-preset-pop',
  'motion-preset-bounce',
  'motion-preset-shake',
  'motion-preset-wobble',
  'motion-preset-seesaw',
];

/**
 * Whether the plugin's keyframes reached the page, as nothing else would say so: without them, the
 * examples just stand still. An opacity loop is the one animation that also runs for reduced motion.
 * A class that only sets `animation-name` is not enough: without its keyframes, the browser runs nothing.
 */
const verify = (element: HTMLElement): string | undefined => {
  const running = element
    .getAnimations()
    .some((animation) => animation instanceof CSSAnimation && animation.animationName === 'motion-opacity-loop-mirror');

  if (!running) return 'The plugin generates no animations';
};

export default () => {
  let probe: HTMLElement | undefined;

  /** Undefined until the examples are in the page; then the problem found, or null. */
  const [problem, setProblem] = createSignal<string | null>();

  const [round, setRound] = createSignal(0);

  onMount(() => setProblem(probe ? (verify(probe) ?? null) : 'Nothing rendered'));

  const state = () => (problem() === undefined ? 'pending' : problem() ? 'error' : 'working');

  // The OS setting turns off every animation that moves; worth knowing when nothing below moves.
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  const [reduced, setReduced] = createSignal(media.matches);
  const follow = () => setReduced(media.matches);
  media.addEventListener('change', follow);
  onCleanup(() => media.removeEventListener('change', follow));

  return (
    <>
      <Name>Motion</Name>
      <Status state={state()} />
      <Show when={problem()}>
        <p>{problem()}</p>
      </Show>
      <Show when={reduced()}>
        <p class="text-sm">Your system asks for reduced motion: only the opacity loop below runs.</p>
      </Show>
      <p class="flex items-center justify-between gap-2 text-sm">
        Entrances run once, when the element is added.
        <button
          type="button"
          class="cursor-pointer rounded-md border border-gray-400 px-2 py-0.5 hover:bg-gray-500/10 active:scale-95"
          onClick={() => setRound(round() + 1)}
        >
          Replay
        </button>
      </p>
      <Examples>
        {/* Keyed on the round, so Replay adds the samples again and their entrance runs again. */}
        <Show when={round() + 1} keyed>
          {(_round) => (
            <>
              <For each={presets}>
                {(preset) => (
                  <Example code={`<span class="${preset}">`}>
                    <span class={`inline-block size-4 rounded-sm bg-green-600 ${preset}`} />
                  </Example>
                )}
              </For>
              <Example code={'<span class="motion-translate-x-in-[-200%] motion-delay-500 motion-duration-1000">'}>
                <span class="inline-block size-4 rounded-sm bg-[#7c3aed] motion-translate-x-in-[-200%] motion-delay-500 motion-duration-1000" />
              </Example>
            </>
          )}
        </Show>
      </Examples>
      <p class="text-sm">Loops run until the element is removed.</p>
      <Examples>
        <Example code={'<span class="motion-preset-spin">'}>
          <span class="inline-block size-4 rounded-sm bg-amber-500 motion-preset-spin" />
        </Example>
        <Example code={'<span class="motion-opacity-loop-25 motion-duration-2000 motion-ease-linear">'}>
          <span
            ref={probe}
            class="inline-block size-4 rounded-sm bg-sky-600 motion-opacity-loop-25 motion-duration-2000 motion-ease-linear"
          />
        </Example>
      </Examples>
    </>
  );
};
