import { faGithub } from "@fortawesome/free-brands-svg-icons";
import { faBell } from "@fortawesome/free-regular-svg-icons";
import { faHeart, faSpinner, type IconDefinition } from "@fortawesome/free-solid-svg-icons";
import Fa from "solid-fa";
import { For } from "solid-js";
import { Check, Checks, createCheck, Description, failed, Name, Status, working } from "../Feature";
import customIcon from "../icons/custom";

/** One icon of each package, and the project's own. */
const sets: { label: string; source: string; icon: IconDefinition }[] = [
  { label: "Solid icons", source: "free-solid-svg-icons", icon: faHeart },
  { label: "Regular icons", source: "free-regular-svg-icons", icon: faBell },
  { label: "Brand icons", source: "free-brands-svg-icons", icon: faGithub },
  { label: "Custom icons", source: "src/icons/", icon: customIcon },
];

/** Whether solid-fa drew the icon: an SVG with a path. */
const drawn = (element: HTMLElement | undefined, source: string) =>
  element?.querySelector("svg path")?.getAttribute("d") ? working(source) : failed("Not rendered");

export default () => {
  const icons: HTMLElement[] = [];
  let spinner: HTMLElement | undefined;

  const results = sets.map((set, index) => createCheck(() => drawn(icons[index], set.source)));

  // solid-fa brings the CSS for its animations itself.
  const animations = createCheck(() =>
    spinner?.querySelector("svg")?.getAnimations().length ? working("spin") : failed("Its CSS is missing"),
  );

  return (
    <>
      <Name layer="solid/font-awesome">Font Awesome</Name>
      <Status results={[...results.map((result) => result()), animations()]} />
      <Description>
        Icons from the free packages and <code>src/icons/</code>, drawn as SVG by solid-fa.
      </Description>
      <Checks>
        <For each={sets}>
          {(set, index) => (
            <Check result={results[index()]()}>
              <span ref={(element) => (icons[index()] = element)} style={{ width: "1.25rem" }}>
                <Fa icon={set.icon} />
              </span>
              {set.label}
            </Check>
          )}
        </For>
        <Check result={animations()}>
          <span ref={spinner} style={{ width: "1.25rem" }}>
            <Fa icon={faSpinner} spin />
          </span>
          Animations
        </Check>
      </Checks>
    </>
  );
};
