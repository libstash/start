import { db } from "./db";

export enum Theme {
  Light = "light",
  Dark = "dark",
}

/** Every setting the app knows about, and the type of its value. */
export interface SettingValues {
  theme: Theme;
}

export type SettingKey = keyof SettingValues;

/** Used when a setting has no row in the table. */
export const defaultSettings: SettingValues = {
  theme: Theme.Light,
};

/** Reads a setting, falling back to its default when it has no row. */
export async function getSetting<K extends SettingKey>(key: K): Promise<SettingValues[K]> {
  const row = await db.settings.get(key);
  return (row?.value as SettingValues[K] | undefined) ?? defaultSettings[key];
}

export async function setSetting<K extends SettingKey>(key: K, value: SettingValues[K]) {
  await db.settings.put({ key, value });
}
