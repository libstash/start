import { createSignal, For, onMount, type JSX } from 'solid-js';
import Camera from 'lucide-solid/icons/camera';
import { Check, Checks, Name, Status } from '../Feature';

type Ref = (element: SVGSVGElement) => void;

/** The problem found in the rendered icon, if there is one. */
type Verify = (svg: SVGSVGElement) => string | undefined;

/** Verifies the attributes of the rendered `<svg>`; the problem is the first one that differs. */
const attributes =
  (expected: Record<string, string>): Verify =>
  (svg) => {
    for (const [name, value] of Object.entries(expected)) {
      const actual = svg.getAttribute(name);
      if (actual !== value) return `${name} is ${actual ?? 'missing'}, not ${value}`;
    }
  };

const checks: { label: string; icon: (ref: Ref) => JSX.Element; verify: Verify }[] = [
  {
    label: 'Renders the icon',
    icon: (ref) => <Camera ref={ref} />,
    verify: (svg) => {
      if (!svg.classList.contains('lucide-camera')) return 'Not the camera icon';
      if (svg.childElementCount === 0) return 'Nothing drawn';
      return attributes({ width: '24', height: '24', stroke: 'currentColor', 'stroke-width': '2' })(svg);
    },
  },
  {
    label: 'size',
    icon: (ref) => <Camera ref={ref} size={32} />,
    verify: attributes({ width: '32', height: '32' }),
  },
  {
    label: 'color',
    icon: (ref) => <Camera ref={ref} color="crimson" />,
    verify: attributes({ stroke: 'crimson' }),
  },
  {
    label: 'strokeWidth',
    icon: (ref) => <Camera ref={ref} strokeWidth={1} />,
    verify: attributes({ 'stroke-width': '1' }),
  },
  {
    label: 'class',
    icon: (ref) => <Camera ref={ref} class="custom" />,
    verify: (svg) => (svg.classList.contains('custom') ? undefined : 'Class not applied'),
  },
];

export default () => {
  const icons: (SVGSVGElement | undefined)[] = [];

  /** The problem of each check, once the icons are in the page; until then, they are pending. */
  const [problems, setProblems] = createSignal<(string | undefined)[]>();

  onMount(() => {
    setProblems(
      checks.map(({ verify }, index) => {
        const svg = icons[index];
        return svg instanceof SVGSVGElement ? verify(svg) : 'No <svg> rendered';
      }),
    );
  });

  const state = (index?: number) => {
    const found = problems();
    if (!found) return 'pending';
    const failed = index === undefined ? found.some(Boolean) : found[index];
    return failed ? 'error' : 'working';
  };

  return (
    <>
      <Name>lucide-solid</Name>
      <Status state={state()} />
      <Checks>
        <For each={checks}>
          {(check, index) => (
            <Check state={state(index())} problem={problems()?.[index()]}>
              {check.icon((element) => (icons[index()] = element))}
              {check.label}
            </Check>
          )}
        </For>
      </Checks>
    </>
  );
};
