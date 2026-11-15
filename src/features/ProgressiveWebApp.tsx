import { createSignal, onCleanup, onMount } from 'solid-js';
import { Check, Checks, Name, Status } from '../Feature';

/** How long to wait for the service worker, which is only registered once the page has loaded. */
const REGISTRATION_TIMEOUT = 3000;

type Result = { state: 'pending' | 'working' } | { state: 'error'; problem: string };

const failed = (problem: string): Result => ({ state: 'error', problem });

const checkManifest = (): Result =>
  document.querySelector('link[rel="manifest"]') ? { state: 'working' } : failed('Not linked');

const checkServiceWorker = async (signal: AbortSignal): Promise<Result> => {
  if (!('serviceWorker' in navigator)) return failed('Unsupported');

  try {
    if (await navigator.serviceWorker.getRegistration()) return { state: 'working' };

    // Not registered yet: `ready` never settles when there is nothing to register, hence the timeout.
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<undefined>((resolve) => {
        const timer = setTimeout(resolve, REGISTRATION_TIMEOUT);
        signal.addEventListener('abort', () => clearTimeout(timer));
      }),
    ]);

    return registration ? { state: 'working' } : failed('Not registered');
  } catch {
    return failed('Unavailable');
  }
};

export default () => {
  const [manifest, setManifest] = createSignal<Result>({ state: 'pending' });
  const [serviceWorker, setServiceWorker] = createSignal<Result>({ state: 'pending' });

  const state = () => {
    const states = [manifest().state, serviceWorker().state];
    return states.includes('error') ? 'error' : states.includes('pending') ? 'pending' : 'working';
  };

  const problem = (result: Result) => (result.state === 'error' ? result.problem : undefined);

  onMount(() => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());

    setManifest(checkManifest());
    checkServiceWorker(controller.signal).then((result) => {
      if (!controller.signal.aborted) setServiceWorker(result);
    });
  });

  return (
    <>
      <Name>Progressive Web App</Name>
      <Status state={state()} />
      <Checks>
        <Check state={manifest().state} problem={problem(manifest())}>
          Web app manifest
        </Check>
        <Check state={serviceWorker().state} problem={problem(serviceWorker())}>
          Service worker
        </Check>
      </Checks>
    </>
  );
};
