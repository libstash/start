import { liveQuery } from "dexie";
import { createEffect, For, from } from "solid-js";
import { getSetting, setSetting, Theme } from "../database/Settings";
import { Name, Status } from "../Feature";

export default () => {
  const theme = from(liveQuery(() => getSetting("theme")));

  createEffect(() => {
    const current = theme();
    if (current) document.documentElement.style.colorScheme = current;
  });

  return (
    <>
      <Name>Dexie</Name>
      <Status state={theme() ? "working" : "pending"} />
      <p>Theme: {theme() ?? "loading…"}</p>
      <For each={Object.values(Theme)}>
        {(option) => (
          <label>
            <input
              type="radio"
              name="theme"
              value={option}
              checked={theme() === option}
              disabled={!theme()}
              onChange={() => setSetting("theme", option)}
            />
            {option}
          </label>
        )}
      </For>
    </>
  );
};
