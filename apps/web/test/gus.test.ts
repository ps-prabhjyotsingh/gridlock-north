import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IncidentList } from '../src/editor/IncidentList';
import type { IncidentView } from '../src/editor/incidents';
import { Gus, gusViewBox } from '../src/hud/Gus';
import { GusButton } from '../src/hud/GusButton';
import { t } from '../src/i18n/play';
import { levelMapOf, isLevel } from '../src/level-map';

// Gus, his button and the list it opens (B29).

describe('Gus’s drawing', () => {
  it('is a picture beside words, hidden from screen readers, in each of his poses', () => {
    for (const pose of ['calm', 'alarmed', 'smug'] as const) {
      const markup = renderToStaticMarkup(createElement(Gus, { pose, size: 62 }));
      expect(markup).toContain('aria-hidden="true"');
      expect(markup).toContain(`data-pose="${pose}"`);
      expect(markup).toContain('<path');
      // Nothing left unfilled from the drawing's template.
      expect(markup).not.toMatch(/undefined|NaN|\$\{/);
    }
  });

  it('crops to his head for the button, higher when his neck is up in alarm; all of him is taller than wide', () => {
    expect(gusViewBox('calm', 'head')).toBe('26 20 96 96');
    expect(gusViewBox('alarmed', 'head')).toBe('22 6 100 100');
    expect(gusViewBox('smug', 'full')).toBe('0 -6 220 246');
    const head = renderToStaticMarkup(createElement(Gus, { size: 62 }));
    expect(head).toContain('width="62" height="62"');
    const whole = renderToStaticMarkup(createElement(Gus, { crop: 'full', size: 220 }));
    expect(whole).toContain('width="220" height="246"');
  });
});

describe('Gus’s button', () => {
  const button = (going: number, fresh: number, open = false) =>
    renderToStaticMarkup(
      createElement(GusButton, {
        going,
        fresh,
        open,
        saying: null,
        map: null,
        onToggle: () => undefined,
      }),
    );
  const quoted = (text: string) => text.replace("'", '&#x27;');

  it('is calm with no badge while nothing is going on and nothing is new', () => {
    const markup = button(0, 0);
    expect(markup).toContain(`aria-label="${quoted(t('gus.button'))}"`);
    expect(markup).toContain('data-pose="calm"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).not.toContain('gus-badge');
  });

  it('is alarmed while something is going on, and his badge counts what is new', () => {
    const markup = button(1, 3, true);
    expect(markup).toContain('data-pose="alarmed"');
    expect(markup).toContain('aria-expanded="true"');
    // The count is in his name for a screen reader; the badge itself is for the eye.
    expect(markup).toContain(`aria-label="${quoted(t('gus.buttonNew', { count: 3 }))}"`);
    expect(markup).toMatch(/class="gus-badge" aria-hidden="true">3</);
    expect(markup).not.toMatch(/gus-badge[^>]*role="status"/);
  });

  it('is calm again once nothing is going on, though what was new stays on his badge', () => {
    const markup = button(0, 2);
    expect(markup).toContain('data-pose="calm"');
    expect(markup).toMatch(/class="gus-badge" aria-hidden="true">2</);
  });
});

describe('the incident list', () => {
  const view: IncidentView = {
    id: 4,
    kind: 'crash',
    at: [10, 20],
    place: 'King St & Main St',
    title: 'Crash · King St & Main St · 7:39 AM',
    why: 'A driver ran a red light at King St & Main St.',
    facts: ['2 lanes blocked', 'Someone hurt'],
    rows: [
      { id: 1, time: '7:39 AM', kind: 'Crash', text: '2 lanes blocked · Someone hurt' },
      { id: 2, time: '7:39 AM', kind: 'Call', text: 'Ambulance called' },
    ],
    cleared: false,
  };
  const list = (views: IncidentView[]) =>
    renderToStaticMarkup(createElement(IncidentList, { views, onShow: () => undefined }));

  it('says so when nothing has happened', () => {
    expect(list([])).toContain(t('incident.feed.empty'));
    expect(list([])).not.toContain('<ol');
  });

  it('gives each incident its title, why it happened, what is known, its rows, and a way to the map', () => {
    const markup = list([view]);
    expect(markup).toContain('<h3>Crash · King St &amp; Main St · 7:39 AM</h3>');
    expect(markup).toContain(t('incident.why'));
    expect(markup).toContain('A driver ran a red light at King St &amp; Main St.');
    expect(markup).toContain(t('incident.feed.going'));
    expect(markup).toContain('<span>2 lanes blocked</span>');
    expect(markup).toContain(
      '<time>7:39 AM</time><strong>Call</strong><span>Ambulance called</span>',
    );
    expect(markup).toContain(t('incident.feed.flyTo'));
  });

  it('no longer says an incident is going on once it is cleared', () => {
    const markup = list([{ ...view, cleared: true, facts: [] }]);
    expect(markup).not.toContain(t('incident.feed.going'));
    expect(markup).not.toContain('why-tags');
  });
});

describe('the browser tests’ town with incidents', () => {
  it('is asked for with ?smoke=1&map=chaos, is not a level, and is not on offer outside the tests', () => {
    expect(levelMapOf('?smoke=1&map=chaos')).toBe('test-chaos');
    expect(isLevel('test-chaos')).toBe(false);
    // Outside the tests it is an unknown map: the front page's first level.
    expect(levelMapOf('?map=chaos')).toBe('elmvale');
    expect(levelMapOf('?smoke=1&map=blank')).toBe('blank');
  });
});
