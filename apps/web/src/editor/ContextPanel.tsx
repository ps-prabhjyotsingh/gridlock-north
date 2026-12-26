import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import type { Edit, InspectedAgent, InspectedNode } from '@gridlock/contracts';
import { t, type TranslationKey } from '../i18n/play';
import { toolLabel } from '../ToolIcon';
import { HudIcon } from '../hud/icons';
import type { BuildTool } from './auto-pause';
import { AgentCard } from './AgentCard';
import { agentTitle } from './agent-card';
import { CardSkeleton } from './CardSkeleton';
import type { Incident } from './incident-log';
import { IncidentList } from './IncidentList';
import { incidentViews } from './incidents';
import { JunctionWhy } from './JunctionWhy';
import type { EditorMap, Selection } from './selection';
import { mapLookup } from './lookup';
import { RoadsPanel } from './RoadsPanel';
import { LanesPanel } from './LanesPanel';
import { QuoteRow } from './QuoteRow';
import { isJunction } from './intersections';
import type { Ask } from './use-ask';
import type { RoadsController } from './use-roads';
import { presets } from './roads';
import { junctionName } from './why';

// Lazy: its control presets come from the sim package, which stays out of the entry chunk.
const IntersectionsPanel = lazy(() =>
  import('./IntersectionsPanel').then((module) => ({ default: module.IntersectionsPanel })),
);
const SignalsPanel = lazy(() =>
  import('./SignalsPanel').then((module) => ({ default: module.SignalsPanel })),
);
const CornerFixes = lazy(() =>
  import('./CornerFixes').then((module) => ({ default: module.CornerFixes })),
);

/**
 * The card (03-components.md › Cards and panels): what was tapped, or the
 * tool in hand. Its header and its quote row stay put and what is between
 * them scrolls, so "Build it" is always in reach. It is a sheet over the
 * bottom of the map on phones and tablets and a panel beside the map on
 * landscape phones and desks (styles.css).
 */
export function ContextPanel({
  map,
  selection,
  tool: inHand,
  full,
  onFull,
  onClose,
  roads,
  inspected = null,
  pinned = false,
  readOnly = false,
  charged = false,
  moneyLeft,
  tools = null,
  onCover,
  ask,
  onFix,
  onSetUp,
  agent = null,
  agentNow = null,
  onShowAgent,
  onShowIncidents,
  incidents = null,
  onShowPlace,
}: {
  map: EditorMap | null;
  selection: Selection | null;
  tool: BuildTool | null;
  full: boolean;
  onFull: (full: boolean) => void;
  onClose: () => void;
  roads: RoadsController;
  /** What the sim says of the selected junction now; null until it has answered. */
  inspected?: InspectedNode | null;
  /** The sim flags the selected junction for a hint pin. */
  pinned?: boolean;
  /** Details only, no edits: the run has ended (C15 refuses them). */
  readOnly?: boolean;
  /** The level has a budget, so building spends money. */
  charged?: boolean;
  /** The level's money left, where it has a budget: nothing that costs more can be built. */
  moneyLeft?: number;
  /**
   * The Build tray's tools, while Build is open. They show here wherever the
   * card leaves the tray no room over the map: everywhere but on a desk
   * (04-screens.md › Build tray; styles.css).
   */
  tools?: ReactNode;
  /**
   * How much of the map is covered, in CSS pixels: by the chips at its top,
   * and by this card at its bottom (0 where the card is beside the map). Told
   * when the card opens and whenever its height changes; must be a stable
   * callback.
   */
  onCover?: (cover: { top: number; bottom: number }) => void;
  /** Prices asked on the side, for a junction's fix tiles; with `onFix`, the tiles show. */
  ask?: Ask;
  /** A fix tile was picked: price its edits in the quote row (the game pauses meanwhile). */
  onFix?: (edits: Edit[]) => void;
  /** "Full controls ›" on a tapped junction: open its tool, with everything to set. */
  onSetUp?: (nodeId: string) => void;
  /** A tapped car or walker (with nothing else selected and no tool in hand): the card is its. */
  agent?: { id: number; kind: number } | null;
  /** What the sim says of it now: "gone" once it has left the map, null until the first answer. */
  agentNow?: InspectedAgent | 'gone' | null;
  /** "Show me" on the car it is waiting for. */
  onShowAgent?: (agentId: number) => void;
  /** "See what happened" on a car that is part of an incident: the incident list. */
  onShowIncidents?: () => void;
  /**
   * The run's incidents (with nothing selected, no tool in hand and no car on
   * show): the card is their list. Null: it is not.
   */
  incidents?: readonly Incident[] | null;
  /** "Show on map" in the list: bring a place on the map into view. */
  onShowPlace?: (at: readonly [number, number]) => void;
}) {
  // Read-only shows no tool's panel, whatever tool was in hand when the run ended.
  const tool = readOnly ? null : inHand;
  const card = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  // Opening a card moves focus to its title; closing gives it back
  // (05-interactions.md). What had the focus is noted before the browser
  // paints: the card's arrival can hide it (a tool's tile in the tray, where
  // the tools then show in the card), and a hidden element loses the focus.
  const opener = useRef<Element | null>(null);
  useLayoutEffect(() => {
    opener.current = document.activeElement;
  }, []);
  // The same card showing something else (another car tapped, or "Show me"
  // taking away the button that had the focus): its title takes the focus
  // again, as on opening. Where focus goes on closing stays what it was.
  const identity = tool
    ? `tool:${tool}`
    : selection
      ? `${selection.kind}:${selection.id}`
      : agent
        ? `agent:${agent.id}`
        : 'feed';
  const shown = useRef(identity);
  useEffect(() => {
    if (shown.current === identity) return;
    shown.current = identity;
    title.current?.focus({ preventScroll: true });
  }, [identity]);
  useEffect(() => {
    const element = card.current;
    title.current?.focus({ preventScroll: true });
    return () => {
      // Focus goes back only if the card had it (it went with the card, or
      // is still inside): not if the player has since moved it elsewhere,
      // such as a HUD chip when a run ends and the card closes on its own.
      const now = document.activeElement;
      const hadIt = now === null || now === document.body || (element?.contains(now) ?? false);
      const previous = opener.current;
      if (hadIt && previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);
  // Tell the page how tall the card is: where it floats over the map, the
  // toast and the legend sit above it (styles.css, `--card-height`), and the
  // app keeps what was tapped out from under it (`onCover`).
  useEffect(() => {
    const element = card.current;
    const shell = element?.parentElement;
    if (!element || !shell || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      shell.style.setProperty('--card-height', `${element.offsetHeight}px`);
      const map = shell.querySelector('main')?.getBoundingClientRect();
      const hud = shell.querySelector('.hud')?.getBoundingClientRect();
      if (!map) return;
      const box = element.getBoundingClientRect();
      // Beside the map (a desk, a landscape phone) the card covers none of it.
      const over = box.left < map.right && box.top < map.bottom;
      onCover?.({
        top: Math.max(0, Math.round((hud?.bottom ?? map.top) - map.top)),
        bottom: over ? Math.max(0, Math.round(map.bottom - box.top)) : 0,
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      shell.style.removeProperty('--card-height');
    };
  }, [onCover]);

  const network = map?.network;
  const junction =
    !!network && selection?.kind === 'node' && isJunction(network, selection.id)
      ? selection.id
      : null;
  // Presets or Full controls: only where the tool in hand has something to set.
  const modes =
    !readOnly &&
    (tool === 'roads' ||
      (tool === 'lanes' && !!selection) ||
      ((tool === 'intersections' || tool === 'signals') && junction !== null));
  const { busy, settings, setSettings } = roads;
  const setMode = useCallback(
    (next: boolean) => {
      if (busy || next === full) return;
      onFull(next);
      // Back on presets, a road's settings are a preset's again.
      if (!next && tool === 'roads') setSettings(presets[settings.class]);
    },
    [busy, full, onFull, tool, settings.class, setSettings],
  );
  // F swaps Presets and Full controls (05-interactions.md) while the card has
  // the keyboard's focus: a one-letter key that only works inside the card
  // can't fire by accident elsewhere (WCAG 2.1.4).
  useEffect(() => {
    if (!modes) return;
    const keydown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'f' || event.altKey || event.ctrlKey || event.metaKey) return;
      if (!(event.target instanceof Node) || !card.current?.contains(event.target)) return;
      if (card.current.closest('[inert]')) return;
      const typing =
        event.target instanceof HTMLElement &&
        event.target.closest('input, textarea, select, [contenteditable="true"]');
      if (typing) return;
      event.preventDefault();
      setMode(!full);
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [modes, full, setMode]);

  // The incident list has the card when nothing else does.
  const feed = !selection && !tool && !agent ? incidents : null;
  const happened = useMemo(() => (feed ? incidentViews(feed, map) : []), [feed, map]);

  const details: [string, string][] = [];
  let heading = tool
    ? t(toolLabel[tool])
    : agent
      ? agentTitle(agent.kind)
      : feed
        ? t('incident.feed.title')
        : '';
  const sub: string[] = [];
  if (feed) sub.push(t('incident.feed.count', { count: happened.length }));
  if (map && selection?.kind === 'road') {
    const road = mapLookup(map).network?.roads.get(selection.id);
    const rendered = mapLookup(map).roads.get(selection.id);
    heading = road?.name ?? t('editor.road');
    if (road) {
      details.push(
        [t('editor.class'), t(`editor.class.${road.class}`)],
        [
          t('editor.lanes'),
          t('editor.lanesEachWay', {
            forward: road.forward.length,
            backward: road.backward.length,
          }),
        ],
        [t('editor.speed'), t('editor.speedValue', { speed: road.speedLimitKmh })],
      );
    } else if (rendered) {
      details.push(
        [t('editor.class'), t(`editor.class.${rendered.class}`)],
        [t('editor.speed'), t('editor.speedValue', { speed: rendered.speedLimitKmh })],
      );
    }
  } else if (map && selection?.kind === 'node') {
    const node = mapLookup(map).nodes.get(selection.id);
    heading = junctionName(map, selection.id, t('editor.node'));
    if (node) sub.push(t(`editor.control.${node.control}`));
  } else if (map && selection?.kind === 'lane') {
    const lane = mapLookup(map).lanes.get(selection.id);
    const road =
      lane?.roadId === undefined
        ? undefined
        : network?.roads.find((item) => item.id === lane.roadId);
    // In the Lanes tool the card is the road's: the tool shows its lanes, one direction at a time.
    heading = tool === 'lanes' ? (road?.name ?? t('editor.road')) : t('editor.lane');
    if (lane && tool !== 'lanes') {
      const first = lane.points[0]!,
        last = lane.points.at(-1)!;
      const dx = last[0] - first[0],
        dy = last[1] - first[1];
      const direction =
        Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'east' : 'west') : dy >= 0 ? 'south' : 'north';
      const turns = [
        ...new Set(
          lane.successorIds.flatMap((id) => {
            const next = mapLookup(map).lanes.get(id);
            return next?.movement ? [t(`editor.turn.${next.movement}`)] : [];
          }),
        ),
      ];
      details.push(
        [t('editor.direction'), t(`editor.direction.${direction}`)],
        [
          t('editor.turns'),
          turns.length ? turns.join(t('editor.separator')) : t('editor.turnsNone'),
        ],
      );
    }
  }
  // With something tapped, the header names it and says under it which tool is in hand.
  if (selection && tool) sub.push(t(toolLabel[tool]));

  // A junction's fix tiles: on a tapped junction, and as the Junctions tool's presets.
  const fixes = !readOnly && (tool === null || (tool === 'intersections' && !full));
  // The road with the longest queue in, where "Add a lane" would help most. The
  // sim answers anew each second: the first of equals, by id, so the tile doesn't flicker.
  const busiestRoadId = inspected?.approaches
    .filter((approach) => approach.queued > 0)
    .sort((a, b) => b.queued - a.queued || a.roadId.localeCompare(b.roadId))[0]?.roadId;

  // Card states (03-components.md): loading, until the sim's first answer
  // about the junction or the car on show is in. Rows stand in for it.
  const carCard = !!agent && !selection && !tool;
  const waiting =
    (!!map && selection?.kind === 'node' && !inspected) || (carCard && agentNow === null);

  // A roundabout that doesn't fit is refused as a road too short: say what it means here.
  const wording = (error: TranslationKey): TranslationKey =>
    tool === 'intersections' &&
    error === 'edit.rejected.road_too_short' &&
    roads.quote?.edits.some((edit) => edit.op === 'setControl' && edit.control === 'roundabout')
      ? 'intersections.noRoom'
      : error;

  return (
    <aside className="context-panel" ref={card} aria-labelledby="context-title">
      <header className="card-head">
        <div className="card-titles">
          <h2 id="context-title" ref={title} tabIndex={-1}>
            {heading}
          </h2>
          {sub.length > 0 && <p className="card-sub">{sub.join(t('editor.subSeparator'))}</p>}
        </div>
        <button className="card-close" aria-label={t('editor.close')} onClick={onClose}>
          <HudIcon name="close" />
        </button>
      </header>
      {tools}
      {modes && (
        <div className="segment" role="group" aria-label={t('editor.controls')}>
          <button aria-pressed={!full} disabled={busy} onClick={() => setMode(false)}>
            {t('editor.presets')}
          </button>
          <button aria-pressed={full} disabled={busy} onClick={() => setMode(true)}>
            {t('editor.full')}
            <kbd className="tool-key" aria-hidden="true">
              {t('editor.fullKey')}
            </kbd>
          </button>
        </div>
      )}
      <div className="card-body" aria-busy={waiting || undefined}>
        {selection ? (
          details.length > 0 && (
            <dl>
              {details.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )
        ) : tool === 'lanes' ? (
          <p>{t('editor.selectLane')}</p>
        ) : null}
        {map &&
          selection?.kind === 'node' &&
          (inspected ? (
            <JunctionWhy map={map} node={inspected} pinned={pinned} />
          ) : (
            <CardSkeleton />
          ))}
        {carCard && agent && (
          <AgentCard
            now={agentNow}
            kind={agent.kind}
            onShow={(id) => onShowAgent?.(id)}
            {...(onShowIncidents ? { onIncident: onShowIncidents } : {})}
            onClose={onClose}
          />
        )}
        {feed && <IncidentList views={happened} onShow={(view) => onShowPlace?.(view.at)} />}
        {readOnly && !agent && !feed && <p className="run-tip">{t('editor.readOnly')}</p>}
        {/* A junction's fixes, priced: on a tap, and as the Junctions tool's presets. */}
        {fixes && map && junction !== null && ask && onFix && (
          <Suspense fallback={null}>
            <CornerFixes
              map={map}
              nodeId={junction}
              cause={inspected?.cause}
              busiestRoadId={busiestRoadId}
              roads={roads}
              ask={ask}
              onPick={onFix}
              {...(moneyLeft === undefined ? {} : { moneyLeft })}
            />
          </Suspense>
        )}
        {fixes && tool === null && junction !== null && onSetUp && (
          <p className="card-more">
            {t('corner.setUp')}
            <button className="card-link" disabled={busy} onClick={() => onSetUp(junction)}>
              {t('corner.setUp.full')}
            </button>
          </p>
        )}
        {tool === 'roads' && (
          <RoadsPanel
            roads={roads}
            full={full}
            canRemove={selection?.kind === 'road' && !!map?.network}
          />
        )}
        {tool === 'lanes' && map && selection && (
          <LanesPanel
            key={selection.id}
            map={map}
            selection={selection}
            full={full}
            roads={roads}
          />
        )}
        {/* The Junctions tool: a hint until a junction is tapped; then the fixes above, or everything under Full controls. */}
        {tool === 'intersections' && (full || junction === null) && (
          <Suspense fallback={waiting ? null : <CardSkeleton />}>
            <IntersectionsPanel map={map} selection={selection} full={full} roads={roads} />
          </Suspense>
        )}
        {tool === 'signals' && (
          <Suspense fallback={waiting ? null : <CardSkeleton />}>
            <SignalsPanel map={map} selection={selection} full={full} roads={roads} />
          </Suspense>
        )}
        {/* A tapped road, with no tool in hand: it can be removed, for a price shown first. */}
        {tool === null &&
          !readOnly &&
          !roads.active &&
          selection?.kind === 'road' &&
          map?.network && (
            <button className="card-remove" onClick={roads.remove}>
              {t('roads.remove')}
            </button>
          )}
      </div>
      {roads.active && !readOnly && (
        <QuoteRow
          roads={roads}
          charged={charged}
          wording={wording}
          {...(moneyLeft === undefined ? {} : { moneyLeft })}
        />
      )}
    </aside>
  );
}
