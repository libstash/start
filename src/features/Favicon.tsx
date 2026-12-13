import { For, Show } from "solid-js";
import { Check, Checks, createCheck, Description, failed, Hint, Name, Status, working, type Result } from "../Feature";

/**
 * Fetches an icon and checks that an image comes back. The content type matters: the dev server answers
 * a missing file with index.html and a 200.
 */
const fetchIcon = async (href: string, signal: AbortSignal): Promise<Result> => {
  const response = await fetch(href, { signal });
  const type = response.headers.get("content-type")?.split(";")[0] ?? "";

  if (!response.ok) return failed(`HTTP ${response.status}`);
  if (!type.startsWith("image/")) return failed("Missing");
  return working(type);
};

export default () => {
  // Every icon index.html links to, as the browser and the OS pick among them.
  const icons = [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel="apple-touch-icon"]')].map(
    (link) => {
      const href = link.getAttribute("href") ?? "";
      return { href, result: createCheck((signal) => fetchIcon(href, signal)) };
    },
  );

  const results = () => icons.map((icon) => icon.result());

  return (
    <>
      <Name layer="solid/favicon">Favicon</Name>
      <Status results={icons.length ? results() : [failed("No icons linked")]} />
      <Description>
        The icons linked in <code>index.html</code> are generated from <code>src/assets/favicon.svg</code>.
      </Description>
      <Checks>
        <For each={icons} fallback={<Check result={failed("Not linked")}>Icons in index.html</Check>}>
          {(icon) => (
            <Check result={icon.result()}>
              <Show when={icon.result().state === "working"} fallback={<span style={{ width: "20px" }} />}>
                <img src={icon.href} alt="" width="20" height="20" />
              </Show>
              <code>{icon.href}</code>
            </Check>
          )}
        </For>
      </Checks>
      <Show when={results().some((result) => result.state === "error")}>
        <Hint>
          Generate the files with <code>npm run favicon</code>, and again after each change to the SVG.
        </Hint>
      </Show>
    </>
  );
};
