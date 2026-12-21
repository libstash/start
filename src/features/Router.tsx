import { A, createMemoryHistory, MemoryRouter, Route, RouterContext, useParams } from "@solidjs/router";
import { useContext } from "solid-js";
import { Check, Checks, createCheck, Description, failed, Name, Preview, Status, working } from "../Feature";

/** Waits until `read` gives a value, for a navigation to render. */
const until = async (read: () => string | undefined, signal: AbortSignal): Promise<string | undefined> => {
  for (let tries = 0; tries < 50 && !signal.aborted; tries++) {
    const value = read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return read();
};

export default () => {
  const router = useContext(RouterContext);
  let probe: HTMLDivElement | undefined;

  // The page itself is rendered by <Router> in src/index.tsx, from the routes in src/routes.ts.
  const routed = createCheck(() => (router ? working(router.location.pathname) : failed("No <Router> around the app")));

  // A router of its own, in memory, so the check navigates without changing the page's URL.
  const history = createMemoryHistory();
  const UserProbe = () => {
    const params = useParams<{ id: string }>();
    return <span data-user={params.id} />;
  };

  const navigates = createCheck(async (signal) => {
    history.set({ value: "/users/42" });
    const id = await until(() => probe?.querySelector("[data-user]")?.getAttribute("data-user") ?? undefined, signal);
    return id === "42" ? working("/users/:id gives id 42") : failed(`Expected id 42, got ${id ?? "nothing"}`);
  });

  return (
    <>
      <Name layer="solid/router">Router</Name>
      <Status results={[routed(), navigates()]} />
      <Description>The app is rendered by @solidjs/router, which navigates and reads params from the URL.</Description>
      <Checks>
        <Check result={routed()}>The app has a router</Check>
        <Check result={navigates()}>Navigation and params</Check>
      </Checks>
      <div ref={probe} hidden>
        <MemoryRouter history={history}>
          <Route path="/" />
          <Route path="/users/:id" component={UserProbe} />
        </MemoryRouter>
      </div>
      <Preview>
        <A href="/about">/about</A>
        <A href="/users/1">/users/1</A>
        <A href="/nowhere">/nowhere</A>
      </Preview>
    </>
  );
};
