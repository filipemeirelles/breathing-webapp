import type { MindfulnessCue, MindfulnessFrequency } from '../types';

export type { MindfulnessCue, MindfulnessFrequency };

export type MindfulnessDurationMinutes = 3 | 5 | 10 | 15 | 20;

export const MINDFULNESS_DURATIONS_MINUTES: readonly MindfulnessDurationMinutes[] = [3, 5, 10, 15, 20];
export const MINDFULNESS_DURATIONS_SECONDS: readonly number[] = [180, 300, 600, 900, 1200];
export const MINDFULNESS_FREQUENCIES: readonly MindfulnessFrequency[] = ['low', 'moderate', 'high'];

export type MindfulnessStage =
  | 'Abertura'
  | 'Corpo'
  | 'Respiração'
  | 'Presença'
  | 'Presença aberta'
  | 'Encerramento';

/**
 * Catálogo de frases contemplativas em pt-BR (linguagem secular).
 * Cada chave é um identificador estável reutilizável como nome de clipe local.
 */
export const MINDFULNESS_PHRASES = {
  // Aberturas
  'mf-arrive-pause': 'Faça uma pausa e chegue a este instante.',
  'mf-settle-posture': 'Acomode o corpo e deixe a respiração fluir sem esforço.',
  'mf-natural-breath': 'Deixe a respiração seguir seu ritmo natural.',
  'mf-unhurried-arrival': 'Chegue com calma, sem pressa de ir a lugar algum.',
  'mf-quiet-space': 'Acomode-se com conforto e acolha este tempo de silêncio.',

  // Corpo
  'mf-body-support': 'Sinta os pontos de apoio do seu corpo.',
  'mf-soften-shoulders': 'Solte os ombros e suavize o maxilar.',
  'mf-hands-rest': 'Perceba o peso tranquilo das mãos em repouso.',
  'mf-soften-face': 'Deixe o rosto descansar, sem tensão na testa ou nos olhos.',
  'mf-whole-body': 'Sinta o corpo inteiro presente, da cabeça aos pés.',

  // Respiração (sempre observação do ritmo natural)
  'mf-nose-air': 'Perceba o ar entrando e saindo pelo nariz.',
  'mf-chest-belly': 'Note o movimento suave do peito e do abdômen.',
  'mf-full-breath': 'Observe uma respiração inteira, do início ao fim.',
  'mf-air-temperature': 'Sinta a leve diferença de temperatura do ar que entra e sai.',
  'mf-breath-pause': 'Repare na pequena pausa natural entre cada respiração.',
  'mf-breath-anchor': 'Use a respiração como uma âncora simples para este momento.',

  // Presença
  'mf-gentle-return': 'Se a mente se distraiu, volte com gentileza à respiração.',
  'mf-thoughts-pass': 'Perceba os pensamentos passarem, sem precisar acompanhá-los.',
  'mf-curious-notice': 'Note o que surge agora, com curiosidade e sem julgamento.',
  'mf-sensations-body': 'Observe as sensações no corpo, deixando que estejam como estão.',
  'mf-nothing-to-fix': 'Não há nada para corrigir agora; apenas observe.',
  'mf-steady-presence': 'Quando notar a atenção longe, reconheça isso e retorne com calma.',

  // Presença aberta
  'mf-sounds-around': 'Perceba os sons ao redor, sem precisar identificá-los.',
  'mf-body-sounds-breath': 'Note o corpo, os sons e a respiração juntos.',
  'mf-space-around': 'Amplie a atenção para o espaço ao seu redor.',
  'mf-silence-between': 'Repare também no silêncio entre os sons.',
  'mf-open-awareness': 'Deixe a atenção repousar aberta, acolhendo tudo o que aparece.',
  'mf-rest-in-stillness': 'Permaneça nesse espaço calmo pelo tempo que resta.',

  // Encerramentos
  'mf-close-brief': 'Perceba o ambiente ao redor e retorne ao seu dia com calma.',
  'mf-close-gentle': 'Sinta o corpo novamente e, no seu tempo, abra os olhos.',
  'mf-close-fingers': 'Movimente os dedos devagar. Quando quiser, abra os olhos.',
  'mf-close-stretch': 'Desperte o corpo aos poucos e abra os olhos no seu ritmo.',
  'mf-close-wide': 'Traga a atenção de volta ao ambiente e abra os olhos sem pressa.',
} as const;

export type MindfulnessCueId = keyof typeof MINDFULNESS_PHRASES;

interface CueTemplate {
  readonly at: number;
  readonly id: MindfulnessCueId;
  readonly stage: MindfulnessStage;
}

type DurationSecondsKey = 180 | 300 | 600 | 900 | 1200;

const STANDARD_DURATIONS: readonly DurationSecondsKey[] = [180, 300, 600, 900, 1200];

/**
 * Roteiros próprios por duração (3, 5, 10, 15 e 20 minutos) e frequência
 * (low, moderate, high), com abertura em 0s, espaçamento progressivo até o
 * fechamento e encerramento reservado antes do fim.
 */
const MINDFULNESS_SCRIPTS: Record<DurationSecondsKey, Record<MindfulnessFrequency, readonly CueTemplate[]>> = {
  180: {
    low: [
      { at: 0, id: 'mf-arrive-pause', stage: 'Abertura' },
      { at: 25, id: 'mf-soften-shoulders', stage: 'Corpo' },
      { at: 85, id: 'mf-breath-anchor', stage: 'Respiração' },
      { at: 165, id: 'mf-close-brief', stage: 'Encerramento' },
    ],
    moderate: [
      { at: 0, id: 'mf-arrive-pause', stage: 'Abertura' },
      { at: 20, id: 'mf-soften-shoulders', stage: 'Corpo' },
      { at: 50, id: 'mf-nose-air', stage: 'Respiração' },
      { at: 100, id: 'mf-gentle-return', stage: 'Presença' },
      { at: 165, id: 'mf-close-brief', stage: 'Encerramento' },
    ],
    high: [
      { at: 0, id: 'mf-arrive-pause', stage: 'Abertura' },
      { at: 15, id: 'mf-body-support', stage: 'Corpo' },
      { at: 35, id: 'mf-soften-shoulders', stage: 'Corpo' },
      { at: 65, id: 'mf-nose-air', stage: 'Respiração' },
      { at: 110, id: 'mf-gentle-return', stage: 'Presença' },
      { at: 165, id: 'mf-close-brief', stage: 'Encerramento' },
    ],
  },

  300: {
    low: [
      { at: 0, id: 'mf-settle-posture', stage: 'Abertura' },
      { at: 30, id: 'mf-soften-shoulders', stage: 'Corpo' },
      { at: 90, id: 'mf-chest-belly', stage: 'Respiração' },
      { at: 185, id: 'mf-gentle-return', stage: 'Presença' },
      { at: 280, id: 'mf-close-gentle', stage: 'Encerramento' },
    ],
    moderate: [
      { at: 0, id: 'mf-settle-posture', stage: 'Abertura' },
      { at: 25, id: 'mf-soften-shoulders', stage: 'Corpo' },
      { at: 60, id: 'mf-chest-belly', stage: 'Respiração' },
      { at: 110, id: 'mf-gentle-return', stage: 'Presença' },
      { at: 185, id: 'mf-sounds-around', stage: 'Presença aberta' },
      { at: 280, id: 'mf-close-gentle', stage: 'Encerramento' },
    ],
    high: [
      { at: 0, id: 'mf-settle-posture', stage: 'Abertura' },
      { at: 20, id: 'mf-body-support', stage: 'Corpo' },
      { at: 45, id: 'mf-soften-shoulders', stage: 'Corpo' },
      { at: 75, id: 'mf-chest-belly', stage: 'Respiração' },
      { at: 115, id: 'mf-full-breath', stage: 'Respiração' },
      { at: 165, id: 'mf-gentle-return', stage: 'Presença' },
      { at: 225, id: 'mf-sounds-around', stage: 'Presença aberta' },
      { at: 280, id: 'mf-close-gentle', stage: 'Encerramento' },
    ],
  },

  600: {
    low: [
      { at: 0, id: 'mf-natural-breath', stage: 'Abertura' },
      { at: 40, id: 'mf-body-support', stage: 'Corpo' },
      { at: 115, id: 'mf-full-breath', stage: 'Respiração' },
      { at: 235, id: 'mf-gentle-return', stage: 'Presença' },
      { at: 415, id: 'mf-body-sounds-breath', stage: 'Presença aberta' },
      { at: 580, id: 'mf-close-fingers', stage: 'Encerramento' },
    ],
    // Exemplo de 10 minutos em frequência moderada definido em docs/mindfulness.md
    moderate: [
      { at: 0, id: 'mf-natural-breath', stage: 'Abertura' },
      { at: 30, id: 'mf-body-support', stage: 'Corpo' },
      { at: 75, id: 'mf-nose-air', stage: 'Respiração' },
      { at: 135, id: 'mf-full-breath', stage: 'Respiração' },
      { at: 225, id: 'mf-gentle-return', stage: 'Presença' },
      { at: 345, id: 'mf-sounds-around', stage: 'Presença aberta' },
      { at: 495, id: 'mf-body-sounds-breath', stage: 'Presença aberta' },
      { at: 580, id: 'mf-close-fingers', stage: 'Encerramento' },
    ],
    high: [
      { at: 0, id: 'mf-natural-breath', stage: 'Abertura' },
      { at: 20, id: 'mf-body-support', stage: 'Corpo' },
      { at: 45, id: 'mf-soften-shoulders', stage: 'Corpo' },
      { at: 80, id: 'mf-nose-air', stage: 'Respiração' },
      { at: 125, id: 'mf-chest-belly', stage: 'Respiração' },
      { at: 180, id: 'mf-full-breath', stage: 'Respiração' },
      { at: 245, id: 'mf-gentle-return', stage: 'Presença' },
      { at: 320, id: 'mf-thoughts-pass', stage: 'Presença' },
      { at: 410, id: 'mf-sounds-around', stage: 'Presença aberta' },
      { at: 510, id: 'mf-body-sounds-breath', stage: 'Presença aberta' },
      { at: 580, id: 'mf-close-fingers', stage: 'Encerramento' },
    ],
  },

  900: {
    low: [
      { at: 0, id: 'mf-unhurried-arrival', stage: 'Abertura' },
      { at: 45, id: 'mf-body-support', stage: 'Corpo' },
      { at: 125, id: 'mf-air-temperature', stage: 'Respiração' },
      { at: 250, id: 'mf-thoughts-pass', stage: 'Presença' },
      { at: 430, id: 'mf-sounds-around', stage: 'Presença aberta' },
      { at: 660, id: 'mf-open-awareness', stage: 'Presença aberta' },
      { at: 875, id: 'mf-close-stretch', stage: 'Encerramento' },
    ],
    moderate: [
      { at: 0, id: 'mf-unhurried-arrival', stage: 'Abertura' },
      { at: 30, id: 'mf-body-support', stage: 'Corpo' },
      { at: 75, id: 'mf-hands-rest', stage: 'Corpo' },
      { at: 135, id: 'mf-air-temperature', stage: 'Respiração' },
      { at: 215, id: 'mf-breath-pause', stage: 'Respiração' },
      { at: 315, id: 'mf-gentle-return', stage: 'Presença' },
      { at: 440, id: 'mf-thoughts-pass', stage: 'Presença' },
      { at: 590, id: 'mf-sounds-around', stage: 'Presença aberta' },
      { at: 765, id: 'mf-open-awareness', stage: 'Presença aberta' },
      { at: 875, id: 'mf-close-stretch', stage: 'Encerramento' },
    ],
    high: [
      { at: 0, id: 'mf-unhurried-arrival', stage: 'Abertura' },
      { at: 20, id: 'mf-body-support', stage: 'Corpo' },
      { at: 50, id: 'mf-soften-shoulders', stage: 'Corpo' },
      { at: 90, id: 'mf-hands-rest', stage: 'Corpo' },
      { at: 140, id: 'mf-air-temperature', stage: 'Respiração' },
      { at: 200, id: 'mf-chest-belly', stage: 'Respiração' },
      { at: 270, id: 'mf-breath-pause', stage: 'Respiração' },
      { at: 350, id: 'mf-gentle-return', stage: 'Presença' },
      { at: 445, id: 'mf-thoughts-pass', stage: 'Presença' },
      { at: 555, id: 'mf-sensations-body', stage: 'Presença' },
      { at: 675, id: 'mf-sounds-around', stage: 'Presença aberta' },
      { at: 805, id: 'mf-open-awareness', stage: 'Presença aberta' },
      { at: 875, id: 'mf-close-stretch', stage: 'Encerramento' },
    ],
  },

  1200: {
    low: [
      { at: 0, id: 'mf-quiet-space', stage: 'Abertura' },
      { at: 45, id: 'mf-whole-body', stage: 'Corpo' },
      { at: 125, id: 'mf-full-breath', stage: 'Respiração' },
      { at: 250, id: 'mf-curious-notice', stage: 'Presença' },
      { at: 425, id: 'mf-nothing-to-fix', stage: 'Presença' },
      { at: 655, id: 'mf-silence-between', stage: 'Presença aberta' },
      { at: 945, id: 'mf-rest-in-stillness', stage: 'Presença aberta' },
      { at: 1175, id: 'mf-close-wide', stage: 'Encerramento' },
    ],
    moderate: [
      { at: 0, id: 'mf-quiet-space', stage: 'Abertura' },
      { at: 35, id: 'mf-body-support', stage: 'Corpo' },
      { at: 85, id: 'mf-whole-body', stage: 'Corpo' },
      { at: 155, id: 'mf-nose-air', stage: 'Respiração' },
      { at: 245, id: 'mf-breath-pause', stage: 'Respiração' },
      { at: 360, id: 'mf-curious-notice', stage: 'Presença' },
      { at: 500, id: 'mf-nothing-to-fix', stage: 'Presença' },
      { at: 665, id: 'mf-space-around', stage: 'Presença aberta' },
      { at: 855, id: 'mf-silence-between', stage: 'Presença aberta' },
      { at: 1065, id: 'mf-rest-in-stillness', stage: 'Presença aberta' },
      { at: 1175, id: 'mf-close-wide', stage: 'Encerramento' },
    ],
    high: [
      { at: 0, id: 'mf-quiet-space', stage: 'Abertura' },
      { at: 20, id: 'mf-body-support', stage: 'Corpo' },
      { at: 50, id: 'mf-soften-face', stage: 'Corpo' },
      { at: 90, id: 'mf-whole-body', stage: 'Corpo' },
      { at: 140, id: 'mf-nose-air', stage: 'Respiração' },
      { at: 200, id: 'mf-chest-belly', stage: 'Respiração' },
      { at: 270, id: 'mf-breath-pause', stage: 'Respiração' },
      { at: 355, id: 'mf-steady-presence', stage: 'Presença' },
      { at: 455, id: 'mf-curious-notice', stage: 'Presença' },
      { at: 570, id: 'mf-nothing-to-fix', stage: 'Presença' },
      { at: 700, id: 'mf-space-around', stage: 'Presença aberta' },
      { at: 845, id: 'mf-silence-between', stage: 'Presença aberta' },
      { at: 1005, id: 'mf-rest-in-stillness', stage: 'Presença aberta' },
      { at: 1175, id: 'mf-close-wide', stage: 'Encerramento' },
    ],
  },
};

function materializeCue(template: CueTemplate, at = template.at): MindfulnessCue {
  return {
    at,
    id: template.id,
    text: MINDFULNESS_PHRASES[template.id],
    stage: template.stage,
  };
}

function isStandardDuration(seconds: number): seconds is DurationSecondsKey {
  return (STANDARD_DURATIONS as readonly number[]).includes(seconds);
}

function nearestStandardDuration(seconds: number): DurationSecondsKey {
  let best: DurationSecondsKey = STANDARD_DURATIONS[0];
  let bestDiff = Math.abs(seconds - best);
  for (const candidate of STANDARD_DURATIONS) {
    const diff = Math.abs(seconds - candidate);
    if (diff < bestDiff) {
      best = candidate;
      bestDiff = diff;
    }
  }
  return best;
}

/**
 * Adapta um roteiro-base quando uma duração fora das cinco ofertas padrão
 * (3, 5, 10, 15, 20 min) é solicitada, preservando abertura, fechamento e
 * espaçamento progressivo sem sobreposição.
 */
function adaptCustomDuration(
  seconds: number,
  baseDuration: DurationSecondsKey,
  templates: readonly CueTemplate[],
): MindfulnessCue[] {
  const opening = templates[0];
  const closing = templates[templates.length - 1];
  if (seconds < 30) {
    const cues: MindfulnessCue[] = [materializeCue(opening, 0)];
    if (seconds >= 20) {
      cues.push(materializeCue(closing, Math.floor(seconds - 10)));
    }
    return cues;
  }

  const baseClosingLead = baseDuration - closing.at;
  const closingLead = Math.min(25, Math.max(15, Math.round(baseClosingLead)));
  const closingAt = Math.max(15, Math.floor(seconds - closingLead));
  const scale = closingAt / closing.at;
  const minGap = 15;

  const out: MindfulnessCue[] = [materializeCue(opening, 0)];
  let prevAt = 0;
  let prevGap = 0;

  for (let i = 1; i < templates.length - 1; i++) {
    const scaledAt = Math.round(templates[i].at * scale);
    const minNextAt = prevAt + Math.max(minGap, prevGap + 1);
    const at = Math.max(scaledAt, minNextAt);
    if (at + minGap > closingAt) break;
    out.push(materializeCue(templates[i], at));
    prevGap = at - prevAt;
    prevAt = at;
  }

  out.push(materializeCue(closing, closingAt));
  return out;
}

/**
 * Retorna as orientações de mindfulness guiado para a duração (em segundos) e
 * frequência escolhidas, com tempos relativos ao início da etapa.
 */
export function getMindfulnessCues(
  seconds: number,
  frequency: MindfulnessFrequency,
): MindfulnessCue[] {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return [];
  }

  if (isStandardDuration(seconds)) {
    const byFreq = MINDFULNESS_SCRIPTS[seconds];
    const templates = byFreq[frequency] ?? byFreq.moderate;
    return templates.map((cue) => materializeCue(cue));
  }

  const baseDuration = nearestStandardDuration(seconds);
  const byFreq = MINDFULNESS_SCRIPTS[baseDuration];
  const templates = byFreq[frequency] ?? byFreq.moderate;
  return adaptCustomDuration(seconds, baseDuration, templates);
}
