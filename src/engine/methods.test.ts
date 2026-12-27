import { expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../types';
import { buildTimeline } from './timeline';
import { methodKeys, methods } from '../methods';
it.each(methodKeys)('monta %s sem deslocar o encerramento', (method) => {
  const [, i, h, e, z, n] = methods[method];
  const segments = buildTimeline(
    {
      ...DEFAULT_CONFIG,
      prepSeconds: 0,
      rounds: 1,
      method,
      breathsPerRound: n,
      breathPaceMs: i * 1000,
      exhaleMs: e * 1000,
      fullSeconds: h,
      emptySeconds: z,
      meditationSeconds: 60,
    },
    0,
  );
  expect(segments.at(-1)?.start).toBeCloseTo(
    60 + n * (i + h + e + z + (method === 'sigh' ? 1 : 0)) + (method === 'wim' ? 77 + n * 0.4 : 0),
  );
  expect(segments.filter((s) => s.phase === 'APNEA')).toHaveLength(method === 'wim' ? 1 : 0);
  expect(segments.filter((s) => s.phase === 'HOLD_FULL')).toHaveLength(h ? n : 0);
  expect(segments.filter((s) => s.phase === 'HOLD_EMPTY')).toHaveLength(z ? n : 0);
});
it('preserva 6-4-6-4 e ritmos assimétricos', () => {
  const c = {
    ...DEFAULT_CONFIG,
    method: 'box' as const,
    prepSeconds: 0,
    rounds: 1,
    breathsPerRound: 1,
    breathPaceMs: 6000,
    fullSeconds: 4,
    emptySeconds: 4,
  };
  expect(buildTimeline(c, 0).map((s) => s.start)).toEqual([0, 6, 10, 16, 20]);
  expect(buildTimeline({ ...c, exhaleMs: 8000 }, 0).map((s) => s.start)).toEqual([0, 6, 10, 18, 22]);
});

it.each([1, 2, 3, 4])('mantém o ritmo de %i s sem acumular atraso nas trocas', (seconds) => {
  const c = {
    ...DEFAULT_CONFIG,
    method: 'wim' as const,
    prepSeconds: 5,
    rounds: 6,
    breathsPerRound: 60,
    breathPaceMs: seconds * 1000,
    exhaleMs: seconds * 1000,
  };
  const timeline = buildTimeline(c, 0);
  const breaths = timeline.filter((s) => s.phase.startsWith('BREATHING_'));
  expect(breaths).toHaveLength(720);
  expect(breaths[0].start).toBe(5);
  for (const s of breaths) expect(s.end - s.start).toBeCloseTo(seconds + 0.2, 8);
  expect(timeline.find((s) => s.phase === 'APNEA')?.start).toBeCloseTo(5 + 120 * (seconds + 0.2), 8);
});
