import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n/play';
import type { BenchmarkResult } from './stats';

export function Results({ result }: { result: BenchmarkResult }) {
  const [copied, setCopied] = useState(false);
  const [fallback, setFallback] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const format = (value: number | null) =>
    value === null ? t('bench.unavailable') : value.toFixed(2);
  const lines = [
    t('bench.average', { value: format(result.averageFps) }),
    t('bench.low', { value: format(result.lowFps) }),
    t('bench.ratio', { value: result.pixelRatio }),
    t('bench.agents', { value: result.agentCount }),
    t('bench.stepAverage', { value: format(result.stepAverage) }),
    t('bench.stepMax', { value: format(result.stepMax) }),
    t('bench.ticks', { value: format(result.ticksPerSecond) }),
    t('bench.viewport', { width: result.width, height: result.height }),
    t('bench.userAgent', { value: result.userAgent }),
  ];
  useEffect(() => {
    if (fallback) {
      textarea.current?.focus();
      textarea.current?.select();
    }
  }, [fallback]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setFallback(false);
    } catch {
      setFallback(true);
      textarea.current?.focus();
      textarea.current?.select();
    }
  };
  return (
    <section className="bench-results" aria-label={t('bench.title')}>
      <h2>{t('bench.title')}</h2>
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      <button onClick={() => void copy()}>{t('bench.copy')}</button>
      <button onClick={() => window.location.reload()}>{t('bench.again')}</button>
      <span role="status">{copied ? t('bench.copied') : ''}</span>
      {fallback && (
        <>
          <p>{t('bench.manual')}</p>
          <textarea
            ref={textarea}
            readOnly
            aria-label={t('bench.title')}
            value={lines.join('\n')}
          />
        </>
      )}
    </section>
  );
}
