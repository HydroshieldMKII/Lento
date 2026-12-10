import { api, items, q } from './http';
import type { Cfg, Container, Lyrics, Track } from './types';

export function lyricStream(meta: Container<Track>): { key: string; timed: boolean } | null {
  const all = (items(meta)[0]?.Media ?? []).flatMap((m) => m.Part ?? []).flatMap((p) => p.Stream ?? []);

  const found = all
    .flatMap((s) => (s.streamType === 4 && s.key ? [{ ...s, key: s.key }] : []))
    .map((s) => ({
      key: s.key,
      timed: (Boolean(s.timed) && String(s.timed) !== '0' && s.timed !== 'false') || s.codec === 'lrc' || s.format === 'lrc',
    }));

  return found.find((s) => s.timed) ?? found[0] ?? null;
}

const tags = /^(?:\[(\d+):(\d{2})(?:[.:](\d{1,3}))?\])+/;

export function parseLyrics(body: unknown): Lyrics | null {
  if (typeof body === 'string') {
    if (body.trimStart().startsWith('<')) return null;
    const rows = body.replace(/^\uFEFF/, '').split(/\r?\n/);
    let offset = 0;
    const timed: { at: number; text: string }[] = [];

    for (const row of rows) {
      const head = tags.exec(row.trim());

      if (!head) {
        const o = /^\[offset:\s*([+-]?\d+)\s*\]$/i.exec(row.trim());

        if (o) offset = Number(o[1]) / 1000;
        continue;
      }

      const text = row
        .trim()
        .slice(head[0].length)
        .replace(/<\d+:\d{2}(?:[.:]\d{1,3})?>/g, '')
        .trim();

      for (const [, m, s, f] of head[0].matchAll(/\[(\d+):(\d{2})(?:[.:](\d{1,3}))?\]/g)) {
        timed.push({ at: Number(m) * 60 + Number(s) + (f ? Number(f) / 10 ** f.length : 0), text });
      }
    }

    if (timed.length) return { timed: true, lines: timed.map((l) => ({ at: Math.max(0, l.at - offset), text: l.text })).sort((a, b) => a.at - b.at) };

    const lines = rows
      .filter((r) => !/^\[(?:ar|al|ti|au|by|re|ve|la|lang|length|offset|#):[^\]]*\]$/i.test(r.trim()))
      .map((r) => ({ at: null, text: r.trim() }));

    while (lines.at(-1)?.text === '') lines.pop();

    return lines.length ? { timed: false, lines } : null;
  }

  type Span = { startOffset?: unknown; text?: string } | null;
  const raw = (body as { MediaContainer?: { Lyrics?: { Line?: unknown }[] } } | null)?.MediaContainer?.Lyrics?.[0]?.Line;

  if (!Array.isArray(raw)) return null;

  const lines = raw.map((l: { Span?: unknown } | null) => {
    const spans = (Array.isArray(l?.Span) ? l.Span : []) as Span[];
    const ms = spans[0]?.startOffset;

    return { at: typeof ms === 'number' ? ms / 1000 : null, text: spans.map((s) => s?.text ?? '').join('') };
  });

  return lines.length ? { timed: lines.some((l) => l.at != null), lines } : null;
}

export const GAP = 5;
const BREAK = 10;

export function withBreaks(lyrics: Lyrics | null): Lyrics['lines'] {
  if (!lyrics?.timed) return lyrics?.lines ?? [];
  const { lines } = lyrics;

  const steps = lines.flatMap((l, i) => {
    const prev = lines[i - 1]?.at;

    return l.at != null && prev != null && l.at > prev ? [l.at - prev] : [];
  });

  const sung = Math.min(BREAK - GAP, Math.max(2, steps.sort((a, b) => a - b)[(steps.length - 1) >> 1] ?? 4));
  const first = lines[0]?.at;
  const out: Lyrics['lines'] = first != null && first >= GAP ? [{ at: 0, text: '' }] : [];

  lines.forEach((l, i) => {
    const next = lines[i + 1]?.at;

    out.push(l);
    if (l.text && l.at != null && next != null && next - l.at >= BREAK) out.push({ at: l.at + sung, text: '' });
  });

  return out;
}

export async function loadLyrics(cfg: Cfg, t: Track): Promise<Lyrics | null> {
  const stream = lyricStream(await api<Track>(cfg, `/library/metadata/${q(t.ratingKey)}`));

  if (!stream) return null;

  try {
    return parseLyrics(await api(cfg, stream.key));
  } catch (e) {
    if (String(e).includes('answered 404')) return null;
    throw e;
  }
}
