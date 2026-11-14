import Dexie, { type EntityTable } from "dexie";
import SettingsRow from "./SettingsRow";

export class AppDB extends Dexie {
  settings!: EntityTable<SettingsRow, "key">;

  constructor() {
    super("app");

    this.version(1).stores({
      settings: "key",
    });

    this.settings.mapToClass(SettingsRow);
  }
}

export const db = new AppDB();
