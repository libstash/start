import { createSignal, For, onCleanup, onMount, type JSX } from 'solid-js';
import { Check, Checks, Name, Status } from '../Feature';

type Ref = (element: HTMLElement) => void;

/** The problem found in the styles computed for the sample, if there is one. */
type Verify = (style: CSSStyleDeclaration) => string | undefined;

/** The `sm` breakpoint of the default theme. */
const SM = '(min-width: 40rem)';

const TRANSPARENT = 'rgba(0, 0, 0, 0)';

/** Every sample is a square of `size-4`: one more class to generate, and the labels stay aligned. */
const checks: { label: JSX.Element; sample: (ref: Ref) => JSX.Element; verify: Verify }[] = [
  {
    label: 'Utility classes',
    sample: (ref) => <span ref={ref} class="inline-block size-4 rounded-sm bg-green-600" />,
    verify: (style) => {
      // `size-4` is 4 × the `--spacing` of the theme, 0.25rem: as wide as the root font size.
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);

      if (Math.abs(parseFloat(style.width) - rem) > 0.5) return `Width is ${style.width}, not ${rem}px`;
      if (style.backgroundColor === TRANSPARENT) return 'No background color';
    },
  },
  {
    label: 'Arbitrary values',
    sample: (ref) => <span ref={ref} class="inline-block size-4 rounded-sm bg-[#7c3aed]" />,
    verify: (style) => {
      const expected = 'rgb(124, 58, 237)';

      if (style.backgroundColor !== expected) return `Background is ${style.backgroundColor}, not ${expected}`;
    },
  },
  {
    label: (
      <>
        Variants <code>sm:</code>
      </>
    ),
    sample: (ref) => <span ref={ref} class="inline-block size-4 rounded-none bg-sky-600 sm:rounded-full" />,
    verify: (style) => {
      const wide = matchMedia(SM).matches;
      const rounded = parseFloat(style.borderTopLeftRadius) > 0;

      if (rounded !== wide) return wide ? 'Not applied above the breakpoint' : 'Applied below the breakpoint';
    },
  },
  {
    label: 'Preflight',
    // Without the reset, a button has the border and the background of the browser.
    sample: (ref) => <button ref={ref} type="button" class="size-4 rounded-sm bg-amber-500" tabindex="-1" aria-hidden="true" />,
    verify: (style) => {
      if (style.borderTopWidth !== '0px') return `Button border is ${style.borderTopWidth}, not reset`;
      if (style.boxSizing !== 'border-box') return `box-sizing is ${style.boxSizing}`;
    },
  },
];

export default () => {
  const samples: (HTMLElement | undefined)[] = [];

  /** The problem of each check, once the samples are in the page; until then, they are pending. */
  const [problems, setProblems] = createSignal<(string | undefined)[]>();

  const verify = () => {
    setProblems(
      checks.map(({ verify }, index) => {
        const sample = samples[index];
        return sample ? verify(getComputedStyle(sample)) : 'Nothing rendered';
      }),
    );
  };

  onMount(() => {
    verify();

    // The variant is expected to follow the viewport across the breakpoint.
    const media = matchMedia(SM);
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
      <Name>Tailwind CSS</Name>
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
