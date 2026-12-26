import { useId } from 'react';
import { t } from '../i18n';
import { ToolIcon, builtTools, toolLabel, toolNames, type Tool } from '../ToolIcon';
import type { BuildTool } from '../editor/auto-pause';
import { HudIcon } from './icons';

const isBuilt = (tool: Tool): tool is BuildTool => (builtTools as readonly string[]).includes(tool);

/**
 * The Build tray (03-components.md › Build tray): the seven tools as tiles,
 * with their number keys on a desk, and Pin. Unpinned, the tray closes after
 * a build; pinned, it stays for the next one. It sits above the play bar, and
 * the game is paused while it is open. Upright screens give it a heading row;
 * wide ones lay the tiles and Pin out in one row (styles.css).
 */
export function BuildTray({
  id,
  tool,
  pinned,
  busy,
  onTool,
  onPin,
}: {
  /** The play bar's tray has one, for Build's `aria-controls`; the copy inside a panel doesn't. */
  id?: string;
  tool: BuildTool | null;
  pinned: boolean;
  /** An edit is on its way to the worker: tools wait for its answer. */
  busy: boolean;
  onTool: (tool: BuildTool) => void;
  onPin: () => void;
}) {
  const notYet = useId();
  return (
    <nav id={id} className="build-tray" aria-label={t('tools.label')}>
      {/* What the tools not built yet say to a screen reader (they stay focusable, so it is heard). */}
      <span id={notYet} className="sr-only">
        {t('tools.notYet')}
      </span>
      <strong className="tray-title">{t('bar.build')}</strong>
      <span className="tray-hint">{t('tools.trayHint')}</span>
      <button className="tray-pin" aria-pressed={pinned} title={t('tools.pinHint')} onClick={onPin}>
        <HudIcon name="pin" />
        {t(pinned ? 'tools.pinned' : 'tools.pin')}
      </button>
      <div className="tray-tools">
        {toolNames.map((name, index) => (
          <button
            key={name}
            className="tool-tile"
            disabled={busy && isBuilt(name)}
            aria-disabled={isBuilt(name) ? undefined : true}
            aria-describedby={isBuilt(name) ? undefined : notYet}
            aria-pressed={name === tool}
            aria-label={t(toolLabel[name])}
            title={isBuilt(name) ? undefined : t('tools.notYet')}
            onClick={() => {
              if (isBuilt(name)) onTool(name);
            }}
          >
            <ToolIcon tool={name} />
            <span className="tool-name" aria-hidden="true">
              {t(toolLabel[name])}
            </span>
            <kbd className="tool-key" aria-hidden="true">
              {index + 1}
            </kbd>
          </button>
        ))}
      </div>
    </nav>
  );
}
