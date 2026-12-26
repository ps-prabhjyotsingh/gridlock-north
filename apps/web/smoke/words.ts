import first from '../src/i18n/en.json' with { type: 'json' };
import play from '../src/i18n/en-play.json' with { type: 'json' };

/**
 * Every string of the game, for the tests to find things by their words: the
 * first screen's file and the one that loads with the map (src/i18n/index.ts).
 */
export const en = { ...first, ...play };
