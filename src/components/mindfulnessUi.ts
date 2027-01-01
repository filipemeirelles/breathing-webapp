import { getMindfulnessCues } from '../engine/mindfulness';
import {
  FOUR_CYCLE_SECONDS,
  activeWimFourCycles,
  finalModeLabel,
  label as sessionLabel,
} from '../methods';
import type {
  ExerciseConfig,
  MindfulnessCue,
  MindfulnessFrequency,
  SessionResult,
} from '../types';
import {
  DEFAULT_CONFIG,
  WIM_FOUR_CYCLES_DEFAULT,
  WIM_FOUR_CYCLES_MAX,
  WIM_FOUR_CYCLES_MIN,
} from '../types';

export {
  FOUR_CYCLE_SECONDS as WIM_FOUR_CYCLE_SECONDS,
  WIM_FOUR_CYCLES_DEFAULT as WIM_FOUR_DEFAULT_CYCLES,
  WIM_FOUR_CYCLES_MAX as WIM_FOUR_MAX_CYCLES,
  WIM_FOUR_CYCLES_MIN as WIM_FOUR_MIN_CYCLES,
  finalModeLabel,
  sessionLabel,
};

export function isWimFourEligible(
  raw: Pick<ExerciseConfig, 'method' | 'finalMode' | 'meditationSeconds'>,
): boolean {
  return activeWimFourCycles({ ...raw, wimFourCycles: WIM_FOUR_CYCLES_DEFAULT }) > 0;
}

/**
 * Retorna a quantidade de ciclos de 4-7-8 (1..12) quando Wim Hof + Mindfulness
 * com duração positiva está ativo; caso contrário retorna 0 (desligado).
 */
export function getWimFourCycles(raw?: Partial<ExerciseConfig> | null): number {
  if (!raw || typeof raw !== 'object') return 0;
  return activeWimFourCycles({
    method: raw.method,
    finalMode: raw.finalMode ?? DEFAULT_CONFIG.finalMode,
    meditationSeconds: raw.meditationSeconds ?? DEFAULT_CONFIG.meditationSeconds,
    wimFourCycles: raw.wimFourCycles,
  });
}

export function getResultWimFourCycles(result: SessionResult): number {
  if (result.enteredFourPhase === false) return 0;
  if (result.enteredFourPhase === true) {
    return getWimFourCycles(result.config) || WIM_FOUR_CYCLES_DEFAULT;
  }
  const showFinal = Boolean(result.meditationSeconds) || Boolean(result.enteredFinalPhase);
  return showFinal ? getWimFourCycles(result.config) : 0;
}

export const MINDFULNESS_DURATIONS = [180, 300, 600, 900, 1200] as const;

export const MINDFULNESS_FREQUENCIES: {
  value: MindfulnessFrequency;
  label: string;
  hint: string;
}[] = [
  {
    value: 'low',
    label: 'Baixa',
    hint: 'Menos intervenções e períodos mais longos de silêncio.',
  },
  {
    value: 'moderate',
    label: 'Moderada',
    hint: 'Equilíbrio entre orientações e silêncio, com pausas progressivas.',
  },
  {
    value: 'high',
    label: 'Alta',
    hint: 'Mais lembretes suaves para sustentar a atenção ao longo da prática.',
  },
];

export function getMindfulnessCuesUi(
  seconds: number,
  frequency: MindfulnessFrequency,
): MindfulnessCue[] {
  if (!Number.isFinite(seconds) || seconds <= 0) return [];
  return getMindfulnessCues(seconds, frequency);
}

export function resolveActiveCue(
  cues: MindfulnessCue[],
  phaseElapsedSec: number,
): MindfulnessCue | null {
  if (cues.length === 0) return null;
  const t = Math.max(0, phaseElapsedSec);
  let active: MindfulnessCue | null = null;
  for (const cue of cues) {
    if (cue.at <= t + 0.05) active = cue;
    else break;
  }
  return active ?? cues[0];
}

export function normalizeMindfulnessDuration(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 600;
  if ((MINDFULNESS_DURATIONS as readonly number[]).includes(seconds)) return seconds;
  let best: number = MINDFULNESS_DURATIONS[2];
  for (const d of MINDFULNESS_DURATIONS) {
    if (Math.abs(d - seconds) < Math.abs(best - seconds)) best = d;
  }
  return best;
}

export function hydrateConfig(raw: Partial<ExerciseConfig>): ExerciseConfig {
  const freq = raw.mindfulnessFrequency;
  const validFreq: MindfulnessFrequency =
    freq === 'low' || freq === 'moderate' || freq === 'high'
      ? freq
      : DEFAULT_CONFIG.mindfulnessFrequency;
  const rawVol = raw.mindfulnessVolume;
  const validVol =
    typeof rawVol === 'number' && Number.isFinite(rawVol)
      ? Math.max(0, Math.min(1, rawVol))
      : DEFAULT_CONFIG.mindfulnessVolume;

  const hydrated: ExerciseConfig = {
    ...DEFAULT_CONFIG,
    ...raw,
    phaseSecondCount:
      typeof raw.phaseSecondCount === 'boolean'
        ? raw.phaseSecondCount
        : DEFAULT_CONFIG.phaseSecondCount,
    mindfulnessFrequency: validFreq,
    mindfulnessVoice:
      typeof raw.mindfulnessVoice === 'boolean'
        ? raw.mindfulnessVoice
        : DEFAULT_CONFIG.mindfulnessVoice,
    mindfulnessText:
      typeof raw.mindfulnessText === 'boolean'
        ? raw.mindfulnessText
        : DEFAULT_CONFIG.mindfulnessText,
    mindfulnessVolume: validVol,
    mindfulnessBell:
      typeof raw.mindfulnessBell === 'boolean'
        ? raw.mindfulnessBell
        : DEFAULT_CONFIG.mindfulnessBell,
  };

  hydrated.wimFourCycles = getWimFourCycles(hydrated);

  return hydrated;
}
