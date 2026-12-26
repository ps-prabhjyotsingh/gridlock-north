import { Component, useEffect, useRef, type ReactNode } from 'react';
import { t } from '../i18n';

/**
 * Holds a part of the page that is downloaded when it is first needed. If the
 * download fails (the connection dropped, or the site was updated after the
 * page opened), `failed` is shown in its place and the rest of the game
 * carries on, rather than the whole page going blank.
 *
 * There is no "try again" in place: Chrome, Safari and Firefox all remember a
 * module that failed to download for as long as the page is open, and answer
 * a second `import()` with the same failure without asking the network. Only
 * a reload fetches it again.
 */
export class PartBoundary extends Component<
  { children: ReactNode; failed: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.failed : this.props.children;
  }
}

/**
 * In the panel's place when the panel could not be downloaded: what happened
 * in plain words, a reload to get it back, and a way to put it aside and
 * keep playing without it.
 */
export function PanelFailed({ onClose }: { onClose: () => void }) {
  const reload = useRef<HTMLButtonElement>(null);
  // Whatever was pressed to open the panel had the focus; the way out takes it.
  useEffect(() => {
    reload.current?.focus({ preventScroll: true });
  }, []);
  return (
    <aside className="context-panel panel-failed" role="alert">
      <p>{t('panel.failed')}</p>
      <div className="panel-failed-actions">
        <button ref={reload} onClick={() => window.location.reload()}>
          {t('loading.reload')}
        </button>
        {/* The first screen's own "Close": the card's words may be what failed to download. */}
        <button onClick={onClose}>{t('panel.close')}</button>
      </div>
    </aside>
  );
}
