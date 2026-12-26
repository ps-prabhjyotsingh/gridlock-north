import en from './en.json';
import play from './en-play.json';
import { fill, type TranslationKey, type TranslationParams } from './index';

export type { FirstKey, TranslationKey, TranslationParams } from './index';

/**
 * Every string, the first screen's and the ones that load with the map. Only
 * modules that load with the map import this one: imported from a first-screen
 * module it would pull `en-play.json` into the first download
 * (test/i18n.test.ts walks the imports to check).
 */
export const words = { ...en, ...play };

/** Any string. Unknown runtime keys remain readable; missing parameters keep their placeholder. */
export function t(key: TranslationKey, params: TranslationParams = {}): string {
  return fill(words, key, params);
}
