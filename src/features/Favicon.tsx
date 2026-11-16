import { Example, Examples, Name, Status } from "../Feature";
import { createResource, Match, Switch, type Component } from "solid-js";

/**
 * Fetches /favicon.ico and checks that an image comes back.
 * The content type matters: the dev server answers a missing file with index.html and a 200.
 * @returns The content type of the favicon.
 */
async function fetchFavicon(): Promise<string> {
  const response = await fetch("/favicon.ico");
  const contentType = response.headers.get("content-type") ?? "";

  if (!response.ok) {
    throw new Error(`status ${response.status}`);
  }

  if (!contentType.startsWith("image/")) {
    throw new Error(`not an image (${contentType || "no content type"})`);
  }

  return contentType;
}

const Favicon: Component = () => {
  const [favicon] = createResource(fetchFavicon);

  return (
    <>
      <Name>Favicon</Name>
      <Status state={favicon.loading ? "pending" : favicon.error ? "error" : "working"} />
      <p>
        <Switch>
          <Match when={favicon.loading}>Fetching /favicon.ico...</Match>
          <Match when={favicon.error}>/favicon.ico failed: {favicon.error.message}</Match>
          <Match when={favicon()}>
            <img src="/favicon.ico" alt="Favicon" width="24" height="24" /> /favicon.ico ({favicon()})
          </Match>
        </Switch>
      </p>
      {/* The files in public/ only exist once generated: after a fresh start, and after each change to the SVG. */}
      <Examples>
        <Example code="npm run favicon">
          {favicon.error ? "Generate the favicon" : "After changing src/assets/favicon.svg"}
        </Example>
      </Examples>
    </>
  );
};

export default Favicon;
