import { faGithub } from '@fortawesome/free-brands-svg-icons';
import { faBell } from '@fortawesome/free-regular-svg-icons';
import { faDotCircle, type IconDefinition } from '@fortawesome/free-solid-svg-icons';
import Fa from 'solid-fa';
import { createSignal, onMount, type Component } from 'solid-js';
import { Check, Checks, Name, Status } from '../Feature';
import customIcon from '../icons/custom';

const icons: { label: string; icon: IconDefinition }[] = [
  { label: 'Solid', icon: faDotCircle },
  { label: 'Regular', icon: faBell },
  { label: 'Brands', icon: faGithub },
  { label: 'Custom', icon: customIcon },
];

/** Compares what was rendered inside `container` to the definition of the icon; returns what is wrong, if anything. */
const check = (container: HTMLElement, { icon }: IconDefinition): string | undefined => {
  const [width, height, , , pathData] = icon;
  const svg = container.querySelector('svg');

  if (!svg) return 'No <svg> rendered';

  if (svg.getAttribute('viewBox') !== `0 0 ${width} ${height}`) {
    return `Unexpected viewBox "${svg.getAttribute('viewBox')}"`;
  }

  const expected = [pathData].flat();
  const rendered = [...svg.querySelectorAll('path')].map((path) => path.getAttribute('d'));

  if (rendered.length !== expected.length || rendered.some((d, i) => d !== expected[i])) {
    return 'Path differs from the icon definition';
  }

  // An invalid path, or one that draws nothing, has an empty bounding box.
  const drawn = svg.getBBox();

  if (!drawn.width || !drawn.height) return 'Path draws nothing';

  // Without the styles of solid-fa, the <svg> is not sized like text.
  const box = svg.getBoundingClientRect();

  if (!box.width || !box.height) return 'Icon has no size on the page';
};

const FontAwesome: Component = () => {
  // One entry per icon, once checked: the problem found, or undefined when there is none.
  const [results, setResults] = createSignal<(string | undefined)[]>();
  const containers: HTMLElement[] = [];

  onMount(() => {
    setResults(
      icons.map(({ icon }, i) => {
        try {
          return check(containers[i], icon);
        } catch (error) {
          return String((error as Error)?.message ?? error);
        }
      }),
    );
  });

  const state = (problems: (string | undefined)[] | undefined) => {
    if (!problems) return 'pending';

    return problems.some(Boolean) ? 'error' : 'working';
  };

  return (
    <>
      <Name>Font Awesome</Name>
      <Status state={state(results())} />
      <Checks>
        {icons.map(({ label, icon }, i) => (
          <Check state={state(results() && [results()![i]])} problem={results()?.[i]}>
            <span ref={(element) => (containers[i] = element)}>
              <Fa icon={icon} fw />
            </span>
            <span>
              {label} <code>{icon.iconName}</code>
            </span>
          </Check>
        ))}
      </Checks>
    </>
  );
};

export default FontAwesome;
