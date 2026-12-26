import type { InspectedAgent } from '@gridlock/contracts';
import { t } from '../i18n/play';
import { agentSentence, agentStopped, tripView } from './agent-card';
import { CardSkeleton } from './CardSkeleton';
import { VehicleTile } from './VehicleTile';

/**
 * A tapped car or walker's card (03-components.md › Vehicle / walker card):
 * what it is doing and why, how long it has stood still, who it is waiting
 * for (with "Show me", which gives that one the card), and its trip so far
 * against the time the same trip takes on empty roads. From the sim's own
 * answer, asked again each second; once the car has left the map the card
 * says so.
 */
export function AgentCard({
  now,
  kind = 0,
  onShow,
  onIncident,
  onClose,
}: {
  /** The sim's answer: "gone" once the car has left the map, null until the first answer is in. */
  now: InspectedAgent | 'gone' | null;
  /** Its kind, from the frame (C6), for its picture; a car if not told. */
  kind?: number;
  onShow: (agentId: number) => void;
  /** "See what happened": open the incident list, for one that is part of an incident. */
  onIncident?: () => void;
  /** Close the card: offered once the car has gone, when there is nothing else to do here. */
  onClose: () => void;
}) {
  // Card states (03-components.md): loading until the first answer; gone, with Close.
  if (now === null) return <CardSkeleton />;
  if (now === 'gone')
    return (
      <div className="card-ended">
        <p role="status">{t('agent.gone')}</p>
        <button onClick={onClose}>{t('editor.close')}</button>
      </div>
    );
  const stopped = agentStopped(now.stoppedS);
  const trip = now.trip && tripView(now.trip);
  const { causeAgentId, chaos, incidentId } = now;
  return (
    <div className="agent-card">
      <div className="agent-head">
        <VehicleTile kind={kind} id={now.agentId} />
        {/* Changes as the car goes: read out when it does, the whole sentence each time. */}
        <p className="agent-doing" role="status" aria-atomic="true">
          {agentSentence(now)}
        </p>
      </div>
      {incidentId !== undefined && onIncident && (
        <p className="card-more">
          {t('agent.incident')}
          <button className="card-link" onClick={onIncident}>
            {t('agent.incidentShow')}
          </button>
        </p>
      )}
      {(stopped || chaos) && (
        <p className="why-tags">
          {stopped && <span>{stopped}</span>}
          {chaos && <span>{t('persona.spotted', { persona: t(`persona.${chaos.type}`) })}</span>}
        </p>
      )}
      {causeAgentId !== undefined && (
        <p className="card-more">
          {t('agent.waitingFor')}
          <button className="card-link" onClick={() => onShow(causeAgentId)}>
            {t('agent.showWho')}
          </button>
        </p>
      )}
      {chaos && (
        <p className="card-note">
          {t('agent.record', {
            reds: chaos.redsRun,
            stops: chaos.stopSignsRolled,
            misses: chaos.nearMisses,
          })}
        </p>
      )}
      {trip && (
        <section className="trip" aria-label={t('agent.trip')}>
          <h3>
            {trip.purpose}
            <span>{t('agent.trip.elapsed', { time: trip.elapsed })}</span>
          </h3>
          <div className="trip-bar" aria-hidden="true">
            <i data-part="empty" style={{ flexGrow: trip.emptyShare }} />
            <i data-part="stuck" style={{ flexGrow: 1 - trip.emptyShare }} />
          </div>
          <p className="card-note">
            {t('agent.trip.empty', { time: trip.empty })}
            {trip.stuck && (
              <>
                {t('editor.subSeparator')}
                <strong>{t('agent.trip.stuck', { time: trip.stuck })}</strong>
              </>
            )}
          </p>
        </section>
      )}
    </div>
  );
}
