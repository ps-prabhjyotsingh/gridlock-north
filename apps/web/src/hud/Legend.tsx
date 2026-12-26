import { t } from '../i18n';

const steps = ['moving', 'slow', 'crawling', 'stopped'] as const;

/**
 * The traffic legend (03-components.md): what the four colours on the roads
 * mean. A press turns the colours off and on (key T); off, the swatches are
 * hollow. Shown on wide screens; phones have the switch in the ⋯ menu. The
 * swatches take their colours from the stylesheet (`--color-congestion-*`),
 * so the map's palette stays out of the first download.
 */
export function Legend({
  traffic,
  disabled,
  onToggle,
}: {
  traffic: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      className="legend"
      aria-pressed={traffic}
      aria-label={t('menu.trafficColours')}
      title={t('legend.toggle')}
      disabled={disabled}
      onClick={onToggle}
    >
      {traffic ? (
        steps.map((step) => (
          <span key={step} className="legend-step">
            <span className="legend-swatch" data-step={step} />
            {t(`legend.${step}`)}
          </span>
        ))
      ) : (
        <span className="legend-step">
          {steps.map((step) => (
            <span key={step} className="legend-swatch" data-step={step} data-hollow />
          ))}
          {t('legend.off')}
        </span>
      )}
    </button>
  );
}
