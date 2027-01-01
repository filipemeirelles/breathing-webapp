import type { ExerciseConfig, FinalMode, SessionResult } from './types';
import { WIM_FOUR_CYCLES_MAX, WIM_FOUR_CYCLES_MIN } from './types';
export const methods = {
  wim: ['Wim Hof', 2, 0, 2, 0, 30],
  box: ['Box Breathing', 4, 4, 4, 4, 12],
  four: ['4-7-8', 4, 7, 8, 0, 4],
  coherent: ['Coerente', 5, 0, 5, 0, 30],
  long: ['Expiração longa', 4, 0, 6, 0, 30],
  sigh: ['Suspiro duplo', 2, 0, 5, 0, 5],
  custom: ['Personalizada', 4, 0, 4, 0, 10],
  none: ['Sem respiração guiada', 0, 0, 0, 0, 0],
} as const;
export type Method = keyof typeof methods;
export const methodKeys = Object.keys(methods) as Method[];
/** Duração em segundos de um ciclo de 4-7-8 (4 + 7 + 8 = 19s). */
export const FOUR_CYCLE_SECONDS = methods.four[1] + methods.four[2] + methods.four[3] + methods.four[4];
/** Normaliza a quantidade de ciclos 4-7-8 na transição Wim Hof → 4-7-8 → Mindfulness (0 ou 1..12). */
export function sanitizeWimFourCycles(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const rounded = Math.round(value);
  if (rounded <= 0) return 0;
  return Math.min(WIM_FOUR_CYCLES_MAX, Math.max(WIM_FOUR_CYCLES_MIN, rounded));
}
/**
 * Retorna os ciclos ativos de 4-7-8 na sequência opcional Wim Hof → 4-7-8 → Mindfulness.
 * Só ativa quando método é Wim Hof + fase final é Mindfulness + meditationSeconds positivo.
 */
export function activeWimFourCycles(
  c: Pick<ExerciseConfig, 'method' | 'finalMode' | 'meditationSeconds' | 'wimFourCycles'>,
): number {
  const isWim = !c.method || c.method === 'wim';
  const hasPositiveMindfulness =
    c.finalMode === 'mindfulness' &&
    typeof c.meditationSeconds === 'number' &&
    Number.isFinite(c.meditationSeconds) &&
    c.meditationSeconds > 0;
  if (!isWim || !hasPositiveMindfulness) return 0;
  return sanitizeWimFourCycles(c.wimFourCycles);
}
/** Métodos de respiração com fases curtas compatíveis com contagem falada dos segundos. */
export function supportsPhaseSecondCount(method?: Method): boolean {
  return Boolean(method && method !== 'wim' && method !== 'none');
}
export function title(method: Method = 'wim') {
  return methods[method]?.[0] ?? 'Respiração';
}
export function finalModeLabel(mode?: FinalMode): string {
  if (mode === 'powernap') return 'Power Nap';
  if (mode === 'mindfulness') return 'Mindfulness guiado';
  if (mode === 'meditation') return 'Meditação livre';
  return 'Descanso';
}
export function label(
  c:
    | Pick<ExerciseConfig, 'method' | 'meditationSeconds' | 'finalMode' | 'wimFourCycles'>
    | SessionResult,
) {
  const isResult = 'date' in c;
  const showFinal =
    Boolean(c.meditationSeconds) ||
    Boolean('enteredFinalPhase' in c && c.enteredFinalPhase) ||
    c.method === 'none';

  let showFour = false;
  if (isResult) {
    if (c.enteredFourPhase === true) {
      showFour = true;
    } else if (c.enteredFourPhase === false) {
      showFour = false;
    } else if (c.config) {
      showFour = showFinal && activeWimFourCycles(c.config) > 0;
    }
  } else {
    showFour = activeWimFourCycles(c) > 0;
  }

  return [
    c.method === 'none' ? '' : title(c.method),
    showFour ? title('four') : '',
    showFinal ? finalModeLabel(c.finalMode) : '',
  ]
    .filter(Boolean)
    .join(' + ');
}
