import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, UNLIMITED_MEDITATION, type SessionResult } from '../types';
import { buildTimeline } from './timeline';
import {
  FOUR_CYCLE_SECONDS,
  activeWimFourCycles,
  finalModeLabel,
  label,
  methodKeys,
  methods,
  sanitizeWimFourCycles,
  supportsPhaseSecondCount,
} from '../methods';
import { sessionLabel } from '../components/mindfulnessUi';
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

describe('methods label centralization', () => {
  it('identifies solo Mindfulness guiado instead of Meditação and matches sessionLabel', () => {
    const soloMindfulness = {
      ...DEFAULT_CONFIG,
      method: 'none' as const,
      finalMode: 'mindfulness' as const,
      meditationSeconds: 600,
    };
    expect(label(soloMindfulness)).toBe('Mindfulness guiado');
    expect(sessionLabel(soloMindfulness)).toBe('Mindfulness guiado');

    // Mesmo se uma sessão solo encerrar antes de contabilizar meditationSeconds
    const soloMindfulnessEarlyResult: SessionResult = {
      method: 'none',
      finalMode: 'mindfulness',
      rounds: 0,
      totalSeconds: 4,
      retentionSeconds: [],
      meditationSeconds: 0,
      date: '2026-12-29T12:00:00.000Z',
    };
    expect(label(soloMindfulnessEarlyResult)).toBe('Mindfulness guiado');
    expect(sessionLabel(soloMindfulnessEarlyResult)).toBe('Mindfulness guiado');
  });

  it('formats combined breathing + final modes, solo meditation, power nap, and legacy records', () => {
    expect(
      label({
        ...DEFAULT_CONFIG,
        method: 'wim',
        finalMode: 'mindfulness',
        meditationSeconds: 600,
      }),
    ).toBe('Wim Hof + Mindfulness guiado');

    expect(
      label({
        ...DEFAULT_CONFIG,
        method: 'none',
        finalMode: 'meditation',
        meditationSeconds: UNLIMITED_MEDITATION,
      }),
    ).toBe('Meditação livre');

    expect(
      label({
        ...DEFAULT_CONFIG,
        method: 'none',
        finalMode: 'powernap',
        meditationSeconds: 1200,
      }),
    ).toBe('Power Nap');

    expect(
      label({
        ...DEFAULT_CONFIG,
        method: 'box',
        finalMode: 'powernap',
        meditationSeconds: 900,
      }),
    ).toBe('Box Breathing + Power Nap');

    expect(
      label({
        ...DEFAULT_CONFIG,
        method: 'box',
        finalMode: 'mindfulness',
        meditationSeconds: 0,
      }),
    ).toBe('Box Breathing');

    const legacyResult: SessionResult = {
      method: 'wim',
      rounds: 3,
      totalSeconds: 600,
      retentionSeconds: [60, 90, 120],
      meditationSeconds: 180,
      date: '2026-12-29T12:00:00.000Z',
    };
    expect(label(legacyResult)).toBe('Wim Hof + Descanso');
    expect(sessionLabel(legacyResult)).toBe(label(legacyResult));
    expect(finalModeLabel('mindfulness')).toBe('Mindfulness guiado');
    expect(finalModeLabel('meditation')).toBe('Meditação livre');
    expect(finalModeLabel('powernap')).toBe('Power Nap');
    expect(finalModeLabel(undefined)).toBe('Descanso');

    const wimJumpedSubHalfSec: SessionResult = {
      method: 'wim',
      finalMode: 'mindfulness',
      rounds: 0,
      totalSeconds: 3,
      retentionSeconds: [],
      meditationSeconds: 0,
      enteredFinalPhase: true,
      date: '2026-12-29T12:00:00.000Z',
    };
    expect(label(wimJumpedSubHalfSec)).toBe('Wim Hof + Mindfulness guiado');
    expect(sessionLabel(wimJumpedSubHalfSec)).toBe('Wim Hof + Mindfulness guiado');

    const wimEndedBeforeFinal: SessionResult = {
      ...wimJumpedSubHalfSec,
      enteredFinalPhase: false,
    };
    expect(label(wimEndedBeforeFinal)).toBe('Wim Hof');
    expect(sessionLabel(wimEndedBeforeFinal)).toBe('Wim Hof');
  });

  it('enables phase second counting only for compatible short breathing methods (excluding Wim Hof and none)', () => {
    expect(supportsPhaseSecondCount('box')).toBe(true);
    expect(supportsPhaseSecondCount('four')).toBe(true);
    expect(supportsPhaseSecondCount('coherent')).toBe(true);
    expect(supportsPhaseSecondCount('long')).toBe(true);
    expect(supportsPhaseSecondCount('sigh')).toBe(true);
    expect(supportsPhaseSecondCount('custom')).toBe(true);
    expect(supportsPhaseSecondCount('wim')).toBe(false);
    expect(supportsPhaseSecondCount('none')).toBe(false);
    expect(supportsPhaseSecondCount(undefined)).toBe(false);
  });

  it('formats and guards the optional Wim Hof + 4-7-8 + Mindfulness guiado sequence label', () => {
    expect(FOUR_CYCLE_SECONDS).toBe(19);
    expect(sanitizeWimFourCycles(undefined)).toBe(0);
    expect(sanitizeWimFourCycles(0)).toBe(0);
    expect(sanitizeWimFourCycles(-3)).toBe(0);
    expect(sanitizeWimFourCycles(4)).toBe(4);
    expect(sanitizeWimFourCycles(15)).toBe(12);
    expect(sanitizeWimFourCycles(Number.NaN)).toBe(0);

    const sequenceCfg = {
      ...DEFAULT_CONFIG,
      method: 'wim' as const,
      finalMode: 'mindfulness' as const,
      meditationSeconds: 600,
      wimFourCycles: 4,
    };
    expect(activeWimFourCycles(sequenceCfg)).toBe(4);
    expect(label(sequenceCfg)).toBe('Wim Hof + 4-7-8 + Mindfulness guiado');
    expect(sessionLabel(sequenceCfg)).toBe('Wim Hof + 4-7-8 + Mindfulness guiado');

    // Desligado ou fora das condições de elegibilidade -> nunca mostra 4-7-8
    expect(label({ ...sequenceCfg, wimFourCycles: 0 })).toBe('Wim Hof + Mindfulness guiado');
    expect(label({ ...sequenceCfg, wimFourCycles: undefined })).toBe('Wim Hof + Mindfulness guiado');
    expect(label({ ...sequenceCfg, method: 'box' })).toBe('Box Breathing + Mindfulness guiado');
    expect(label({ ...sequenceCfg, finalMode: 'meditation' })).toBe('Wim Hof + Meditação livre');
    expect(label({ ...sequenceCfg, finalMode: 'powernap' })).toBe('Wim Hof + Power Nap');
    expect(label({ ...sequenceCfg, meditationSeconds: 0 })).toBe('Wim Hof');
    expect(label({ ...sequenceCfg, meditationSeconds: UNLIMITED_MEDITATION })).toBe(
      'Wim Hof + Mindfulness guiado',
    );

    // SessionResult: concluída com 4-7-8
    const completedWithFour: SessionResult = {
      method: 'wim',
      finalMode: 'mindfulness',
      config: sequenceCfg,
      rounds: 3,
      totalSeconds: 900,
      retentionSeconds: [60, 90, 120],
      meditationSeconds: 600,
      enteredFourPhase: true,
      enteredFinalPhase: true,
      date: '2026-12-31T12:00:00.000Z',
    };
    expect(label(completedWithFour)).toBe('Wim Hof + 4-7-8 + Mindfulness guiado');

    // SessionResult: pulou direto para mindfulness (sem passar pelo 4-7-8)
    const skippedFour: SessionResult = {
      ...completedWithFour,
      rounds: 0,
      retentionSeconds: [],
      enteredFourPhase: false,
      enteredFinalPhase: true,
    };
    expect(label(skippedFour)).toBe('Wim Hof + Mindfulness guiado');

    // SessionResult: encerrou durante o 4-7-8 (antes do mindfulness)
    const endedInFour: SessionResult = {
      ...completedWithFour,
      meditationSeconds: 0,
      enteredFourPhase: true,
      enteredFinalPhase: false,
    };
    expect(label(endedInFour)).toBe('Wim Hof + 4-7-8');

    // SessionResult sem flag explícita enteredFourPhase: infere pela config quando chegou à etapa final
    const inferredFromConfig: SessionResult = {
      method: 'wim',
      finalMode: 'mindfulness',
      config: sequenceCfg,
      rounds: 3,
      totalSeconds: 900,
      retentionSeconds: [60, 90, 120],
      meditationSeconds: 600,
      enteredFinalPhase: true,
      date: '2026-12-31T12:00:00.000Z',
    };
    expect(label(inferredFromConfig)).toBe('Wim Hof + 4-7-8 + Mindfulness guiado');
    expect(label({ ...inferredFromConfig, meditationSeconds: 0, enteredFinalPhase: false })).toBe('Wim Hof');
  });
});
