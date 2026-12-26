import { useEffect, useRef, useState, type Ref } from 'react';
import type { EditorMap } from '../editor/selection';
import { t } from '../i18n/play';
import { Gus, type GusPose } from './Gus';
import { gusWords } from './GusBubble';
import type { GusLine } from './gus-says';

/**
 * Gus's button (03-components.md › Gus): his head, and a badge with how many
 * incidents began since the list was last open. It opens the incident list
 * (key G). He looks alarmed while something is going on, calm otherwise.
 * Loaded with his drawing just after the map, so he arrives a moment later
 * than the rest.
 *
 * A screen reader hears each thing he says once, as he says it, in the plain
 * wording (05-interactions.md › Screen readers), from a status here that is
 * always in the page, even while he steps aside for a card: his bubble is
 * not a live region. The badge is for the eye and is kept out of that.
 */
export function GusButton({
  open,
  going,
  fresh,
  saying,
  map,
  onToggle,
  smug = false,
  ref,
}: {
  /** The incident list is open. */
  open: boolean;
  /** Incidents going on now: his pose. */
  going: number;
  /** The player's edit made things better (the result chip says so): smug, unless something is going on. */
  smug?: boolean;
  /** Incidents that began since the list was last open: his badge. */
  fresh: number;
  /** What he is saying (an incident, or his first-minute pointer), to be heard once. */
  saying: GusLine | null;
  map: EditorMap | null;
  onToggle: () => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  // What a screen reader last heard, with the line it came from: two lines in
  // the same words (two breakdowns on one road) are each heard, as the text
  // is put in afresh for each line (keyed by its id below).
  const [heard, setHeard] = useState<{ id: string; text: string } | null>(null);
  const said = useRef<string | null>(null);
  useEffect(() => {
    if (!saying || said.current === saying.id) return;
    said.current = saying.id;
    const words = gusWords(saying, map);
    if (!words) return;
    // An incident: its title, then the sentence; the pointer is a sentence already.
    setHeard({
      id: saying.id,
      text:
        saying.kind === 'firstMinute'
          ? words.text
          : t('gus.heard', { tag: words.tag, text: words.text }),
    });
  }, [saying, map]);
  // 03-components.md › Gus button: calm, alarmed while something is going on, smug after a fix that worked.
  const pose: GusPose = going > 0 ? 'alarmed' : smug ? 'smug' : 'calm';
  return (
    <>
      <button
        ref={ref}
        className="gus-button"
        aria-label={fresh > 0 ? t('gus.buttonNew', { count: fresh }) : t('gus.button')}
        aria-expanded={open}
        aria-keyshortcuts="G"
        data-pose={pose}
        onClick={onToggle}
      >
        {/* A new pose is a new drawing, so turning alarmed hops once (styles.css). */}
        <Gus key={pose} pose={pose} crop="head" size={62} />
        {fresh > 0 && (
          <span className="gus-badge" aria-hidden="true">
            {fresh}
          </span>
        )}
      </button>
      <span className="sr-only" role="status">
        {heard && <span key={heard.id}>{heard.text}</span>}
      </span>
    </>
  );
}
