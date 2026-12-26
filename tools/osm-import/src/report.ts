import type { Point } from '@gridlock/contracts';

/**
 * What an import couldn't settle by itself.
 * - `check`: someone should look at it on the map before players see it.
 * - `note`: handled by a rule; listed so the result is no surprise.
 */
export interface Flag {
  level: 'check' | 'note';
  kind: string;
  message: string;
  /** Where, in game metres. */
  at?: Point;
  /** The OpenStreetMap object it comes from, such as `node/123`. */
  osm?: string;
}

export class Report {
  readonly flags: Flag[] = [];

  add(
    level: Flag['level'],
    kind: string,
    message: string,
    where: { at?: Point; osm?: string } = {},
  ): void {
    const flag: Flag = { level, kind, message };
    if (where.at) flag.at = [Math.round(where.at[0]), Math.round(where.at[1])];
    if (where.osm) flag.osm = where.osm;
    this.flags.push(flag);
  }
}

/** The report as Markdown, things to check first. */
export function reportMarkdown(title: string, summary: string[], flags: readonly Flag[]): string {
  const lines = [`# ${title}`, '', ...summary.map((line) => `- ${line}`), ''];
  for (const [level, heading] of [
    ['check', 'To check by hand'],
    ['note', 'Handled by a rule'],
  ] as const) {
    const listed = flags.filter((flag) => flag.level === level);
    lines.push(`## ${heading} (${listed.length})`, '');
    if (listed.length === 0) lines.push('Nothing.', '');
    for (const kind of [...new Set(listed.map((flag) => flag.kind))]) {
      const same = listed.filter((flag) => flag.kind === kind);
      lines.push(`### ${kind} (${same.length})`, '');
      for (const { message, at, osm } of same) {
        const where = at ? ` At ${at[0]}, ${at[1]} m.` : '';
        const link = osm ? ` [${osm}](https://www.openstreetmap.org/${osm})` : '';
        lines.push(`- ${message}${where}${link}`);
      }
      lines.push('');
    }
  }
  return lines.join('\n');
}
