import Camera from "lucide-solid/icons/camera";
import Heart from "lucide-solid/icons/heart";
import Rocket from "lucide-solid/icons/rocket";
import Sparkles from "lucide-solid/icons/sparkles";
import { Check, Checks, createCheck, Description, failed, Name, Preview, Status, working } from "../Feature";

export default () => {
  let plain: HTMLElement | undefined;
  let styled: HTMLElement | undefined;

  // Each icon is imported from its own path, so only the icons used end up in the bundle.
  const renders = createCheck(() =>
    plain?.querySelector("svg")?.childElementCount ? working("lucide-solid/icons/camera") : failed("Not rendered"),
  );

  const props = createCheck(() => {
    const svg = styled?.querySelector("svg");
    const applied = svg?.getAttribute("width") === "32" && svg.getAttribute("stroke") === "crimson";
    return applied ? working("size, color") : failed("Ignored");
  });

  return (
    <>
      <Name layer="solid/lucide">Lucide</Name>
      <Status results={[renders(), props()]} />
      <Description>Icons from lucide-solid render as SVG, and take their size and color as props.</Description>
      <Checks>
        <Check result={renders()}>Icons render</Check>
        <Check result={props()}>Props apply</Check>
      </Checks>
      <Preview>
        <span ref={plain}>
          <Camera />
        </span>
        <Rocket />
        <Sparkles strokeWidth={1.5} />
        <span ref={styled}>
          <Heart size={32} color="crimson" />
        </span>
        <Heart size={32} color="crimson" fill="crimson" />
      </Preview>
    </>
  );
};
