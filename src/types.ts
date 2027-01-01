import type { Method } from './methods';
export type RetentionMode = 'countdown' | 'countup';
export type Soundscape = 'breeze' | 'ocean' | 'rain' | 'drone' | 'cocoon' | 'pink' | 'brown' | 'none';
/** Voz guiada: em toda respiração, só nas primeiras de cada round, ou desligada. */
export type VoiceMode = 'always' | 'intro' | 'off';
/** Guia sonoro de inspiração/expiração: sopro opcional. */
export type BreathGuideStyle = 'off' | 'breath';
/** Intervalo de marcos de contagem durante a respiração (0 = desligado). */
export type MilestoneInterval = 0 | 5 | 10;
/** Como sinalizar os marcos de contagem (sininho progressivo, voz ou ambos). */
export type MilestoneStyle = 'bell' | 'voice' | 'both';
/** Propósito da fase final após o último round. */
export type FinalMode = 'meditation' | 'mindfulness' | 'powernap';
/** Frequência de orientações no modo Mindfulness guiado. */
export type MindfulnessFrequency = 'low' | 'moderate' | 'high';
/** Motivo pelo qual o áudio de uma orientação de mindfulness caiu para texto. */
export type MindfulnessAudioFailureReason = 'missing' | 'load_error' | 'late' | 'unsupported';

/** Uma orientação do roteiro de Mindfulness guiado. */
export interface MindfulnessCue {
  /** Instante relativo ao início da etapa de mindfulness, em segundos. */
  at: number;
  /** Identificador do clipe de áudio local correspondente. */
  id: string;
  /** Texto exibido ao praticante. */
  text: string;
  /** Nome da etapa/momento dentro da prática. */
  stage: string;
}
/** Paisagem específica da fase final ('same' mantém o som da respiração). */
export type FinalSoundscape = 'same' | Soundscape;
/** Indução sonora durante a fase final (especialmente para Power Nap). */
export type NapAudioMode = 'none' | 'binaural_nap' | 'bilateral' | 'binaural_bilateral' | 'isochronic';

/** Sentinela de meditationSeconds: medita/cochila até o usuário tocar em "Concluir". */
export const UNLIMITED_MEDITATION = -1;
/** Limites e padrão (UI) de ciclos opcionais de 4-7-8 entre Wim Hof e Mindfulness. */
export const WIM_FOUR_CYCLES_MIN = 1;
export const WIM_FOUR_CYCLES_MAX = 12;
export const WIM_FOUR_CYCLES_DEFAULT = 4;

export interface ExerciseConfig {
  method?: Method;
  exhaleMs?: number;
  fullSeconds?: number;
  emptySeconds?: number;
  targetMinutes?: number;
  medPace?: number;
  secondInhale?: number;
  rounds: number;
  breathsPerRound: number;
  /** Inspiração e valor legado de expiração, em ms. */
  breathPaceMs: number;
  /** Tempos de apnéia por round (modo 'countdown'). */
  apneaTimesSeconds: number[];
  retentionMode: RetentionMode;
  recoveryHoldSeconds: number;
  /** 0 = desativada; UNLIMITED_MEDITATION = sem limite. */
  meditationSeconds: number;
  /** Tipo da fase final: meditação clássica ou power nap (cochilo com despertar gradual). */
  finalMode: FinalMode;
  /** Paisagem sonora usada na fase final ('same' reutiliza `soundscape`). */
  finalSoundscape: FinalSoundscape;
  /** Indução sonora na fase final (rampa binaural de cochilo, bilateral/EMDR, isocrônico). */
  napAudio: NapAudioMode;
  prepSeconds: number;
  soundscape: Soundscape;
  /** Batidas binaurais durante a respiração e retenção (requer fones de ouvido). */
  binaural: boolean;
  /** Volume do som de fundo (0–1). Não afeta a respiração guiada. */
  ambienceVolume: number;
  /** Vibração nas trocas de fase (onde o aparelho suportar). */
  haptics: boolean;
  /** Bipes suaves nos últimos 3s de apnéia, recuperação e preparo. */
  countdownCues: boolean;
  /** Locução "Inspira" / "Expira" e avisos de fase. */
  voice: VoiceMode;
  /** Contagem falada sincronizada dos segundos (2..N) nas fases curtas de métodos compatíveis. */
  phaseSecondCount: boolean;
  /** Estilo do guia de respiração (diferenciação inspiração vs. expiração). */
  breathGuide: BreathGuideStyle;
  /** Aviso de contagem a cada N respirações (0 = desligado, 5 ou 10). */
  milestoneInterval: MilestoneInterval;
  /** Estilo do marco de contagem: sininho progressivo, voz numérica ou ambos. */
  milestoneStyle: MilestoneStyle;
  /** Frequência das orientações no Mindfulness guiado. */
  mindfulnessFrequency: MindfulnessFrequency;
  /** Voz guiada no Mindfulness guiado. */
  mindfulnessVoice: boolean;
  /** Texto das orientações na tela durante o Mindfulness guiado. */
  mindfulnessText: boolean;
  /** Volume da voz guiada no Mindfulness (0–1). */
  mindfulnessVolume: number;
  /** Sino opcional ao final do Mindfulness guiado. */
  mindfulnessBell: boolean;
  /**
   * Ciclos opcionais de 4-7-8 entre o último round de Wim Hof e o Mindfulness guiado.
   * 0 ou ausente = desligado; 1..12 = ligado (UI escolhe 4 por padrão).
   */
  wimFourCycles?: number;
}

export const DEFAULT_CONFIG: ExerciseConfig = {
  rounds: 3,
  breathsPerRound: 30,
  breathPaceMs: 2000,
  apneaTimesSeconds: [60, 90, 120],
  retentionMode: 'countdown',
  recoveryHoldSeconds: 15,
  meditationSeconds: 0,
  finalMode: 'meditation',
  finalSoundscape: 'same',
  napAudio: 'none',
  prepSeconds: 5,
  soundscape: 'breeze',
  binaural: false,
  ambienceVolume: 0.7,
  haptics: true,
  countdownCues: true,
  voice: 'always',
  phaseSecondCount: true,
  breathGuide: 'breath',
  milestoneInterval: 10,
  milestoneStyle: 'both',
  mindfulnessFrequency: 'moderate',
  mindfulnessVoice: true,
  mindfulnessText: true,
  mindfulnessVolume: 0.8,
  mindfulnessBell: true,
  wimFourCycles: 0,
};

export type Phase =
  | 'PREPARE'
  | 'BREATHING_INHALE'
  | 'BREATHING_EXHALE'
  | 'HOLD_FULL' | 'HOLD_EMPTY' | 'TOP_UP'
  | 'APNEA'
  | 'RECOVERY_HOLD'
  | 'RECOVERY_RELEASE'
  | 'MEDITATION'
  | 'ALL_COMPLETE';

export interface ExerciseState {
  config: ExerciseConfig;
  currentRound: number;
  currentBreath: number;
  phase: Phase;
  /** Contagem exibida: regressiva ou progressiva conforme a fase/modo. */
  seconds: number;
  /** Duração total do segmento atual em s (Infinity nas fases livres). */
  segmentDuration: number;
  segmentStart: number;
  paused: boolean;
}

export interface SessionResult {
  method?: Method;
  finalMode?: FinalMode;
  config?: ExerciseConfig;
  rounds: number;
  totalSeconds: number;
  retentionSeconds: number[];
  meditationSeconds: number;
  /** True quando a sessão entrou na etapa intermediária de 4-7-8 (Wim Hof → 4-7-8 → Mindfulness). */
  enteredFourPhase?: boolean;
  /** True quando a sessão entrou na etapa final (mesmo se concluída em < 0,5s). */
  enteredFinalPhase?: boolean;
  date: string;
}
