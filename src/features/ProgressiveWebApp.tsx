import { Show } from "solid-js";
import {
  Check,
  Checks,
  createCheck,
  Description,
  failed,
  Hint,
  Name,
  skipped,
  Status,
  working,
  type Result,
} from "../Feature";

/** How long to wait for the service worker, which is only registered once the page has loaded. */
const REGISTRATION_TIMEOUT = 3000;

/** vite-plugin-pwa only generates the manifest and the service worker in a build, unless `devOptions` enables them. */
const DEV_ONLY = "Generated in a build only";

const checkManifest = async (signal: AbortSignal): Promise<Result> => {
  const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (!link) return import.meta.env.DEV ? skipped(DEV_ONLY) : failed("Not linked");

  const response = await fetch(link.href, { signal });
  if (!response.ok) return failed(`HTTP ${response.status}`);

  const manifest = await response.json().catch(() => undefined);
  if (!manifest) return failed("Not valid JSON");
  return working(manifest.name ?? manifest.short_name ?? "No name");
};

const checkServiceWorker = async (signal: AbortSignal): Promise<Result> => {
  if (!("serviceWorker" in navigator)) return failed("Unsupported by this browser");

  // `ready` never settles when there is nothing to register, hence the timeout.
  const registration =
    (await navigator.serviceWorker.getRegistration()) ??
    (await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<undefined>((resolve) => {
        const timer = setTimeout(resolve, import.meta.env.DEV ? 0 : REGISTRATION_TIMEOUT);
        signal.addEventListener("abort", () => clearTimeout(timer));
      }),
    ]));

  if (!registration) return import.meta.env.DEV ? skipped(DEV_ONLY) : failed("Not registered");
  return working((registration.active ?? registration.installing ?? registration.waiting)?.state ?? "Registered");
};

export default () => {
  const manifest = createCheck(checkManifest);
  const serviceWorker = createCheck(checkServiceWorker);

  return (
    <>
      <Name layer="solid/pwa">Progressive Web App</Name>
      <Status results={[manifest(), serviceWorker()]} />
      <Description>The app can be installed, and works offline once loaded.</Description>
      <Checks>
        <Check result={manifest()}>Web app manifest</Check>
        <Check result={serviceWorker()}>Service worker</Check>
      </Checks>
      <Show when={import.meta.env.DEV}>
        <Hint>
          To check it, run the build: <code>npm run build && npm run serve</code>
        </Hint>
      </Show>
    </>
  );
};
