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
    throw new Error(`not an image (${contentType || "no content type"}), run "npm run favicon"`);
  }

  return contentType;
}

const Favicon: Component = () => {
  const [favicon] = createResource(fetchFavicon);

  return (
    <p>
      <Switch>
        <Match when={favicon.loading}>Favicon: fetching /favicon.ico...</Match>
        <Match when={favicon.error}>Favicon: ❌ /favicon.ico failed: {favicon.error.message}</Match>
        <Match when={favicon()}>
          <img src="/favicon.ico" alt="Favicon" width="24" height="24" /> Favicon: ✅ /favicon.ico ({favicon()})
        </Match>
      </Switch>
    </p>
  );
};

export default Favicon;
