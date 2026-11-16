import { liveQuery } from "dexie";
import { createEffect, For, from } from "solid-js";
import { getSetting, setSetting, Theme } from "../database/Settings";
import { Example, Examples, Name, Status } from "../Feature";

export default () => {
  // Follows the table: it runs again whenever the setting is written, in this tab or another.
  const theme = from(liveQuery(() => getSetting("theme")));

  createEffect(() => {
    const current = theme();
    if (current) document.documentElement.style.colorScheme = current;
  });

  return (
    <>
      <Name>Dexie</Name>
      <Status state={theme() ? "working" : "pending"} />
      <p>The theme is a row in IndexedDB: it survives a reload, and other tabs follow it.</p>
      <Examples>
        <Example code={'const theme = from(liveQuery(() => getSetting("theme")));\n<code>{theme()}</code>'}>
          <code>{theme() ?? "loading…"}</code>
        </Example>
        <Example code={'<input type="radio" onChange={() => setSetting("theme", option)} />'}>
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
        </Example>
      </Examples>
    </>
  );
};
