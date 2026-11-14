import { liveQuery } from "dexie";
import { createEffect, from } from "solid-js";
import { getSetting, setSetting, Theme } from "./database/Settings";

export default () => {
  const theme = from(liveQuery(() => getSetting("theme")));

  createEffect(() => {
    const current = theme();
    if (current) document.documentElement.style.colorScheme = current;
  });

  const toggle = () => setSetting("theme", theme() === Theme.Dark ? Theme.Light : Theme.Dark);

  return (
    <section>
      <h2>Dexie</h2>
      <p>Theme: {theme() ?? "loading…"}</p>
      <button onClick={toggle} disabled={!theme()}>
        Switch to {theme() === Theme.Dark ? Theme.Light : Theme.Dark}
      </button>
    </section>
  );
};
