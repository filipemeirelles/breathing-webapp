import type { ExerciseConfig, SessionResult } from './types';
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
export function title(method: Method = 'wim') {
  return methods[method]?.[0] ?? 'Respiração';
}
export function label(c: ExerciseConfig | SessionResult) {
  return [
    c.method === 'none' ? '' : title(c.method),
    c.meditationSeconds
      ? c.finalMode === 'powernap'
        ? 'Power Nap'
        : c.finalMode
          ? 'Meditação'
          : 'Descanso'
      : '',
  ]
    .filter(Boolean)
    .join(' + ');
}
