import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Edit,
  EditRejectedEvent,
  MapChangedEvent,
  Point,
  QuotedEvent,
} from '@gridlock/contracts';
import type { SimulationControls } from '../MapCanvas';
import type { TranslationKey } from '../i18n';
import type { EditorMap, Selection } from './selection';
import { Debounce } from './debounce';
import { mapLookup } from './lookup';
import {
  buildRoadBatch,
  createIdAllocator,
  gridLayout,
  presets,
  removalBatch,
  RoadToolError,
  type BlockSize,
  type RoadMode,
  type RoadPreview,
  type RoadSettings,
  type Stroke,
} from './roads';

export type EditReply = QuotedEvent | EditRejectedEvent | MapChangedEvent;
export interface QuoteState {
  requestId: string;
  edits: Edit[];
  status: 'quoting' | 'quoted' | 'building' | 'rejected';
  cost?: number;
  error?: TranslationKey;
  /** Where on the map a refused edit breaks a rule, when the worker says (C14): the refusal's tag goes there. */
  at?: Point;
}
export function acceptReply(current: QuoteState | null, message: EditReply): QuoteState | null {
  if (!current || current.requestId !== message.requestId) return current;
  if (message.type === 'mapChanged') return null;
  if (message.type === 'editRejected')
    return {
      ...current,
      status: 'rejected',
      error: `edit.rejected.${message.reason}`,
      ...(message.conflictPoint ? { at: message.conflictPoint } : {}),
    };
  if (current.status !== 'quoting') return current;
  return { ...current, status: 'quoted', cost: message.cost };
}

/**
 * The reason for a refusal in a word or two, for its tag on the map; the
 * card gives the sentence. Reasons with no words of their own, and the
 * tools' own refusals, get the plain "Can't build here".
 */
export function refusalTag(error: TranslationKey): TranslationKey {
  switch (error) {
    case 'edit.rejected.road_too_short':
      return 'refused.tag.road_too_short';
    case 'edit.rejected.invalid_network':
      return 'refused.tag.invalid_network';
    case 'edit.rejected.invalid_control':
      return 'refused.tag.invalid_control';
    default:
      return 'refused.tag';
  }
}

/**
 * How long a proposed edit waits before its price is asked for
 * (05-interactions.md: 150 ms after the last change). A stepper pressed five
 * times asks once, for where it ends up.
 */
export const QUOTE_DELAY_MS = 150;

export function useRoads(
  map: EditorMap | null,
  controls: SimulationControls | null,
  selection: Selection | null,
) {
  const [settings, setSettings] = useState<RoadSettings>(presets.local);
  const [mode, setMode] = useState<RoadMode>('road');
  const [block, setBlock] = useState<BlockSize>(180);
  const [stroke, setStroke] = useState<(Stroke & { finished: boolean }) | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [external, setExternal] = useState(false);
  const [quote, setQuote] = useState<QuoteState | null>(null);
  const pending = useRef<QuoteState | null>(null);
  const ids = useRef<ReturnType<typeof createIdAllocator> | null>(null);
  const request = useRef(0);
  // A proposed edit's price is asked for a moment after it was last changed.
  const asking = useRef<Debounce | null>(null);
  asking.current ??= new Debounce(QUOTE_DELAY_MS);
  const publish = useCallback((state: QuoteState | null) => {
    // Whatever was waiting to be asked has been replaced or dropped.
    asking.current?.cancel();
    pending.current = state;
    setQuote(state);
  }, []);
  useEffect(() => () => asking.current?.cancel(), []);
  /** Show the edit as being priced at once; ask the worker once it has stood a moment. */
  const ask = useCallback(
    (state: QuoteState) => {
      publish(state);
      asking.current?.schedule(() =>
        controls?.send({ type: 'quote', requestId: state.requestId, edits: state.edits }),
      );
    },
    [controls, publish],
  );
  const cancel = useCallback(() => {
    if (pending.current?.status === 'building') return;
    publish(null);
    setExternal(false);
    setStroke(null);
    setRemoving(null);
  }, [publish]);
  /**
   * Put everything down at once, even an edit on its way to the sim: the run
   * has ended (C15), so its answer is a refusal, and it is ignored here.
   */
  const drop = useCallback(() => {
    publish(null);
    setExternal(false);
    setStroke(null);
    setRemoving(null);
  }, [publish]);
  const inspect = useCallback(
    (next: Selection | null) => {
      if (pending.current?.status === 'building') return false;
      publish(null);
      setExternal(false);
      setStroke(null);
      setRemoving(next?.kind === 'road' ? next.id : null);
      return true;
    },
    [publish],
  );
  const onStroke = useCallback(
    (next: Stroke | null, finished: boolean) => {
      if (pending.current?.status === 'building') return;
      publish(null);
      setRemoving(null);
      setStroke(next && { ...next, finished });
    },
    [publish],
  );
  const result = useMemo<{ preview: RoadPreview | null; error?: TranslationKey }>(() => {
    if (!map?.network) return { preview: null };
    if (removing)
      return {
        preview: {
          edits: removalBatch(map.network, removing, mapLookup(map).network),
          paths: [],
          markers: [],
        },
      };
    if (!stroke) return { preview: null };
    ids.current ??= createIdAllocator(`roads-${crypto.randomUUID()}`);
    try {
      const lines =
        mode === 'grid'
          ? gridLayout(stroke.start, stroke.end, block, map.network.bounds)
          : [[stroke.start, stroke.end] as [typeof stroke.start, typeof stroke.end]];
      return {
        preview: buildRoadBatch(
          map.network,
          lines,
          settings,
          stroke.tolerance,
          ids.current(map.network),
          mapLookup(map).network,
        ),
      };
    } catch (error) {
      if (!(error instanceof RoadToolError)) throw error;
      return { preview: null, error: `roads.error.${error.reason}` };
    }
  }, [map, removing, stroke, mode, block, settings]);
  useEffect(() => {
    if (pending.current?.status === 'building') return;
    publish(null);
    if (!controls || !result.preview?.edits.length || (!removing && !stroke?.finished)) return;
    ask({
      requestId: `quote-${++request.current}`,
      edits: result.preview.edits,
      status: 'quoting',
    });
  }, [controls, result, removing, stroke, publish, ask]);
  const onReply = useCallback(
    (message: EditReply) => {
      const before = pending.current;
      const next = acceptReply(before, message);
      publish(next);
      if (before && !next) {
        setExternal(false);
        setStroke(null);
        setRemoving(null);
      }
    },
    [publish],
  );
  const confirm = useCallback(() => {
    const state = pending.current;
    if (!controls || state?.status !== 'quoted') return;
    const requestId = `edit-${++request.current}`;
    publish({ ...state, requestId, status: 'building' });
    controls.send({ type: 'edit', requestId, edits: state.edits });
  }, [controls, publish]);
  const remove = useCallback(() => {
    if (selection?.kind !== 'road' || pending.current?.status === 'building') return;
    publish(null);
    setStroke(null);
    setRemoving(selection.id);
  }, [selection, publish]);
  const propose = useCallback(
    (edits: Edit[], valid: boolean, error: TranslationKey = 'edit.rejected.invalid_lanes') => {
      if (!controls || pending.current?.status === 'building') return;
      setExternal(true);
      const state: QuoteState = {
        requestId: `quote-${++request.current}`,
        edits,
        status: valid ? 'quoting' : 'rejected',
        ...(!valid ? { error } : {}),
      };
      if (valid) ask(state);
      else publish(state);
    },
    [controls, publish, ask],
  );
  return {
    propose,
    settings,
    setSettings,
    mode,
    setMode,
    block,
    setBlock,
    onStroke,
    onReply,
    cancel,
    drop,
    confirm,
    remove,
    inspect,
    quote,
    preview: result.preview,
    error: result.error,
    active: !!stroke || !!removing || external,
    removing: !!removing,
    busy: quote?.status === 'building',
  };
}
export type RoadsController = ReturnType<typeof useRoads>;
