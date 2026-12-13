import { liveQuery } from "dexie";
import { createEffect, For, from } from "solid-js";
import { db } from "../database/db";
import { getSetting, setSetting, Theme } from "../database/Settings";
import {
  Button,
  Check,
  Checks,
  createCheck,
  Description,
  failed,
  Name,
  Preview,
  Status,
  working,
  type Result,
} from "../Feature";

const ROLLBACK = new Error("rollback");

/** Writes a row and reads it back in a transaction that is then rolled back, so the check leaves nothing behind. */
const writeAndRead = async (): Promise<Result> => {
  const probe = { key: "check", value: Date.now() };
  let read: unknown;

  try {
    await db.transaction("rw", db.table("settings"), async (transaction) => {
      await transaction.table("settings").put(probe);
      read = (await transaction.table("settings").get(probe.key))?.value;
      throw ROLLBACK;
    });
  } catch (error) {
    if (error !== ROLLBACK) throw error;
  }

  return read === probe.value ? working() : failed("The row read back differs");
};

export default () => {
  // Follows the table: it runs again whenever the setting is written, in this tab or another.
  const theme = from(liveQuery(() => getSetting("theme")));

  createEffect(() => {
    const current = theme();
    if (current) document.documentElement.style.colorScheme = current;
  });

  const open = createCheck(async () => {
    await db.open();
    return working(`${db.name}, version ${db.verno}`);
  });
  const rows = createCheck(writeAndRead);
  const live = (): Result => (theme() ? working(`theme: ${theme()}`) : { state: "pending" });

  return (
    <>
      <Name layer="solid/dexie">Dexie</Name>
      <Status results={[open(), rows(), live()]} />
      <Description>
        The settings live in IndexedDB. Switch the theme, then reload or open a second tab: it follows.
      </Description>
      <Checks>
        <Check result={open()}>Database opens</Check>
        <Check result={rows()}>Rows are written and read</Check>
        <Check result={live()}>Live query follows the table</Check>
      </Checks>
      <Preview>
        <For each={Object.values(Theme)}>
          {(option) => (
            <Button pressed={theme() === option} disabled={!theme()} onClick={() => setSetting("theme", option)}>
              {option === Theme.Light ? "Light" : "Dark"}
            </Button>
          )}
        </For>
      </Preview>
    </>
  );
};
