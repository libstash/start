import { faGithub } from '@fortawesome/free-brands-svg-icons';
import { faBell } from '@fortawesome/free-regular-svg-icons';
import { faArrowRight, faGear, faHeart, faSpinner } from '@fortawesome/free-solid-svg-icons';
import Fa from 'solid-fa';
import { For, type JSX } from 'solid-js';
import { Example, Examples, Name, Status } from '../Feature';
import customIcon from '../icons/custom';

const examples: { code: string; icon: () => JSX.Element }[] = [
  {
    code: "import { faHeart } from '@fortawesome/free-solid-svg-icons';\n<Fa icon={faHeart} />",
    icon: () => <Fa icon={faHeart} />,
  },
  {
    code: "import { faBell } from '@fortawesome/free-regular-svg-icons';\n<Fa icon={faBell} />",
    icon: () => <Fa icon={faBell} />,
  },
  {
    code: "import { faGithub } from '@fortawesome/free-brands-svg-icons';\n<Fa icon={faGithub} />",
    icon: () => <Fa icon={faGithub} />,
  },
  {
    code: "import customIcon from '../icons/custom';\n<Fa icon={customIcon} />",
    icon: () => <Fa icon={customIcon} />,
  },
  { code: '<Fa icon={faHeart} size="2x" color="crimson" />', icon: () => <Fa icon={faHeart} size="2x" color="crimson" /> },
  { code: '<Fa icon={faSpinner} spin />', icon: () => <Fa icon={faSpinner} spin /> },
  { code: '<Fa icon={faGear} pulse />', icon: () => <Fa icon={faGear} pulse /> },
  { code: '<Fa icon={faArrowRight} rotate={90} />', icon: () => <Fa icon={faArrowRight} rotate={90} /> },
  { code: '<Fa icon={faArrowRight} flip="horizontal" />', icon: () => <Fa icon={faArrowRight} flip="horizontal" /> },
];

export default () => {
  return (
    <>
      <Name>Font Awesome</Name>
      <Status />
      <Examples>
        <For each={examples}>{(example) => <Example code={example.code}>{example.icon()}</Example>}</For>
      </Examples>
    </>
  );
};
