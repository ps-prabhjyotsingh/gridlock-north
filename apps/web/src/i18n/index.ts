import en from './en.json';

/**
 * The game's words, in two files. `en.json` is what the first screen needs:
 * the chips, the play bar, the brief, the loading veil, toasts. `en-play.json`
 * is what shows only once the map is up (cards, tools, the cars' sentences,
 * Gus), and loads with the map so the first download stays small.
 *
 * This module is the first screen's: its `t` takes only `en.json`'s keys, so
 * a first-screen module that asks for a later string does not compile. The
 * map's side imports `t` from `./play`, which knows both.
 */
export type FirstKey = keyof typeof en;
/** Any string's key, for passing keys about: the module that shows it picks the `t` that knows it. */
export type TranslationKey = FirstKey | keyof typeof import('./en-play.json');
export type TranslationParams = Readonly<Record<string, string | number>>;

/** Unknown runtime keys remain readable; missing parameters keep their placeholder. */
export function fill(
  words: Readonly<Record<string, string>>,
  key: string,
  params: TranslationParams,
): string {
  const template = Object.hasOwn(words, key) ? words[key]! : String(key);
  return template.replace(/\{(\w+)\}/g, (placeholder: string, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : placeholder,
  );
}

/** A first-screen string. */
export function t(key: FirstKey, params: TranslationParams = {}): string {
  return fill(en, key, params);
}
