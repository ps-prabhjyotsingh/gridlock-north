import { t } from '../i18n/play';
import { presets, speedLimits, type BlockSize, type RoadKind } from './roads';
import type { RoadsController } from './use-roads';

/**
 * The Roads tool (03-components.md › Build tray, Preset chip): the kind of
 * road as chips, and Grid, which draws a rectangle of streets. Short, so a
 * phone's card leaves the map room to draw on. Full controls add the number
 * of lanes, one way, and the size of a grid's blocks.
 */
export function RoadsPanel({
  roads,
  full,
  canRemove,
}: {
  roads: RoadsController;
  full: boolean;
  canRemove: boolean;
}) {
  const { settings } = roads;
  const grid = roads.mode === 'grid';
  return (
    <div className="roads-panel">
      <fieldset disabled={roads.busy}>
        <legend className="sr-only">{t('roads.kind')}</legend>
        <div className="chips">
          {(Object.keys(presets) as RoadKind[]).map((kind) => (
            <button
              key={kind}
              className="chip"
              aria-pressed={settings.class === kind}
              onClick={() => roads.setSettings(full ? { ...settings, class: kind } : presets[kind])}
            >
              {t(`editor.class.${kind}`)}
            </button>
          ))}
          <button
            className="chip"
            aria-pressed={grid}
            onClick={() => roads.setMode(grid ? 'road' : 'grid')}
          >
            {t('roads.grid', { size: roads.block })}
          </button>
        </div>
        <p className="card-note">
          {t(
            `roads.detail.${settings.oneWay ? 'oneWay' : 'twoWay'}.${settings.lanes === 1 ? 'one' : 'many'}`,
            { count: settings.lanes, speed: speedLimits[settings.class] },
          )}
        </p>
        {full && (
          <>
            <label>
              {t('editor.lanes')}
              <select
                value={settings.lanes}
                onChange={(event) =>
                  roads.setSettings({ ...settings, lanes: Number(event.target.value) })
                }
              >
                {[1, 2, 3].map((lanes) => (
                  <option key={lanes} value={lanes}>
                    {t('roads.laneCount', { count: lanes })}
                  </option>
                ))}
              </select>
            </label>
            <button
              role="switch"
              aria-checked={settings.oneWay}
              className="control-switch"
              onClick={() => roads.setSettings({ ...settings, oneWay: !settings.oneWay })}
            >
              <span className="switch-track" aria-hidden="true">
                <span />
              </span>
              {t('roads.oneWay')}
            </button>
            <label>
              {t('roads.block')}
              <select
                value={roads.block}
                onChange={(event) => roads.setBlock(Number(event.target.value) as BlockSize)}
              >
                {([120, 180, 240] as const).map((block) => (
                  <option key={block} value={block}>
                    {t('roads.metres', { value: block })}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </fieldset>
      <p className="card-note">{t(grid ? 'roads.hint.grid' : 'roads.hint')}</p>
      {canRemove && !roads.active && (
        <button className="card-remove" onClick={roads.remove}>
          {t('roads.remove')}
        </button>
      )}
    </div>
  );
}
