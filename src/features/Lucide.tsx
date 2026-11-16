import { For, type JSX } from 'solid-js';
import Camera from 'lucide-solid/icons/camera';
import Heart from 'lucide-solid/icons/heart';
import { Example, Examples, Name, Status } from '../Feature';

/** Each icon is imported from its own path, so only the icons used end up in the bundle. */
const examples: { code: string; icon: () => JSX.Element }[] = [
  { code: "import Camera from 'lucide-solid/icons/camera';\n<Camera />", icon: () => <Camera /> },
  { code: '<Camera size={32} />', icon: () => <Camera size={32} /> },
  { code: '<Camera strokeWidth={1} />', icon: () => <Camera strokeWidth={1} /> },
  { code: '<Camera size={48} nonScalingStroke />', icon: () => <Camera size={48} nonScalingStroke /> },
  { code: '<Heart color="crimson" />', icon: () => <Heart color="crimson" /> },
  { code: '<Heart color="crimson" fill="crimson" />', icon: () => <Heart color="crimson" fill="crimson" /> },
];

export default () => {
  return (
    <>
      <Name>lucide-solid</Name>
      <Status />
      <Examples>
        <For each={examples}>{(example) => <Example code={example.code}>{example.icon()}</Example>}</For>
      </Examples>
    </>
  );
};
