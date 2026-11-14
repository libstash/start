import { type Component, createSignal, onMount } from "solid-js";

const COLORS = {
  checking: "#fdba74",
  inactive: "#f87171",
  active: "#16a34a",
};

const ProgressiveWebApp: Component = () => {
  const [status, setStatus] = createSignal<boolean>();

  onMount(async () => {
    if (!("serviceWorker" in navigator)) return setStatus(false);
    try {
      setStatus(!!(await navigator.serviceWorker.getRegistration()));
    } catch {
      setStatus(false);
    }
  });

  const state = () => (status() === undefined ? "checking" : status() ? "active" : "inactive");

  return (
    <div title={`Service worker: ${state()}`}>
      <span style={{ color: COLORS[state()] }}>⬤</span> Progressive Web App
    </div>
  );
};

export default ProgressiveWebApp;
