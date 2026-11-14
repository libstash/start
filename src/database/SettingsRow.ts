import { Entity } from "dexie";
import type { AppDB } from "./db";
import type { SettingKey, SettingValues } from "./Settings";

/**
 * One key-value row of the settings table.
 *
 * db.ts loads this file to build the database, so it must only import
 * types from ./db and ./Settings, never values.
 */
export default class SettingsRow<K extends SettingKey = SettingKey> extends Entity<AppDB> {
  key!: K;
  value!: SettingValues[K];

  async set(value: SettingValues[K]) {
    await this.db.settings.update(this.key, { value });
  }
}
