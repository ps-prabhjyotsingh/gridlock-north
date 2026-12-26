import { AgentKind } from '@gridlock/contracts';
import { agentKind, agentTint } from '../rendering/agent-style';
import { mapTokens } from '../theme/map-tokens';

/**
 * A tapped vehicle's picture for its card (03-components.md › Vehicle /
 * walker card: a 60 × 46 sprite tile): seen from above, nose to the right,
 * in the body colour it has on the map. Every size from the theme
 * (`mapTokens.agents.tile`). Decoration: the card's words say what it is.
 */
export function VehicleTile({ kind, id }: { kind: number; id: number }) {
  const tile = mapTokens.agents.tile;
  const k = agentKind(kind);
  const length = tile.lengths[k]!;
  const width = tile.widths[k]!;
  const x = (tile.width - length) / 2;
  const y = (tile.height - width) / 2;
  const body = agentTint(k, 0, false, id);
  const ink = mapTokens.color.vehicleMark;
  return (
    <svg
      className="vehicle-tile"
      viewBox={`0 0 ${tile.width} ${tile.height}`}
      width={tile.width}
      height={tile.height}
      aria-hidden="true"
    >
      {k === AgentKind.pedestrian ? (
        <circle
          cx={tile.width / 2}
          cy={tile.height / 2}
          r={length / 2}
          fill={body}
          stroke={ink}
          strokeWidth={tile.outline}
        />
      ) : (
        <>
          <rect
            x={x}
            y={y}
            width={length}
            height={width}
            rx={width * tile.bodyRound}
            fill={body}
            stroke={ink}
            strokeWidth={tile.outline}
          />
          {/* The windscreen, a little behind the nose. */}
          <rect
            x={x + length * 0.62}
            y={y + width * 0.18}
            width={length * 0.14}
            height={width * 0.64}
            rx={tile.glassRound}
            fill={mapTokens.color.glass}
          />
        </>
      )}
    </svg>
  );
}
