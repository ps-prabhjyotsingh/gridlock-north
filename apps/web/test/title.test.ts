import { expect, it } from 'vitest';
import en from '../src/i18n/en.json';
import { translatedTitle } from '../vite.config';

it('fills the static title from the same translation as the runtime title', () => {
  expect(translatedTitle('<head><title></title></head>')).toBe(
    `<head><title>${en['app.title']}</title></head>`,
  );
});

it('escapes translation text as HTML', () => {
  const original = en['app.title'];
  try {
    en['app.title'] = 'Roads & <towns>';
    expect(translatedTitle('<title></title>')).toBe('<title>Roads &amp; &lt;towns&gt;</title>');
  } finally {
    en['app.title'] = original;
  }
});
