import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type {
  BreathGuideStyle,
  ExerciseConfig,
  FinalMode,
  FinalSoundscape,
  MilestoneInterval,
  MilestoneStyle,
  NapAudioMode,
  RetentionMode,
  Soundscape,
  VoiceMode,
} from '../types';
import { UNLIMITED_MEDITATION } from '../types';
import {
  initAudio,
  previewBreathGuide,
  previewMilestone,
  previewNapAudio,
  previewSoundscape,
  stopPreview,
} from '../audio';
import { computeStats, loadConfig, loadHistory, saveConfig } from '../storage';
import { buildTimeline } from '../engine/timeline';
import { formatApproxMinutes, formatDuration } from '../format';
import { IconHeadphones, IconPlayPreview } from '../components/Icons';
import './Setup.css';

interface Props {
  onStart: (config: ExerciseConfig) => void;
}

const HISTORY_DISPLAY_LIMIT = 5;
const MAX_ROUNDS = 10;
const APNEA_STEP = 10;
const APNEA_MIN = 10;
const APNEA_MAX = 600;
/** Retenção assumida por round no modo livre, só para estimar a duração. */
const FREE_RETENTION_ESTIMATE = 90;

/** Escada de presets da fase final (em segundos); termina em "Sem limite". */
const MEDITATION_STEPS = [0, 60, 120, 180, 300, 600, 900, 1200, 1800, 2700, 3600, UNLIMITED_MEDITATION];

/** Atalhos de 1 toque para duração da fase final. */
const QUICK_FINAL_DURATIONS: { seconds: number; label: string }[] = [
  { seconds: 0, label: 'Off' },
  { seconds: 300, label: '5m' },
  { seconds: 600, label: '10m' },
  { seconds: 900, label: '15m' },
  { seconds: 1200, label: '20m' },
  { seconds: UNLIMITED_MEDITATION, label: 'Livre' },
];

const SOUNDSCAPES: { value: Soundscape; label: string }[] = [
  { value: 'breeze', label: 'Brisa' },
  { value: 'ocean', label: 'Oceano' },
  { value: 'rain', label: 'Chuva' },
  { value: 'drone', label: 'Ressonância' },
  { value: 'cocoon', label: 'Casulo' },
  { value: 'none', label: 'Silêncio' },
];

const FINAL_SOUNDSCAPES: { value: FinalSoundscape; label: string }[] = [
  { value: 'same', label: 'Igual à respiração' },
  ...SOUNDSCAPES,
];

const BREATH_GUIDES: { value: BreathGuideStyle; label: string; short: string; hint: string }[] = [
  {
    value: 'both',
    label: 'Sopro + Tom',
    short: 'Sopro+Tom',
    hint: 'Inspiração aérea subindo o tom; expiração quente descendo. Inconfundível de olhos fechados.',
  },
  {
    value: 'breath',
    label: 'Só sopro',
    short: 'Sopro',
    hint: 'Contraste espectral claro: inspiração nasal ascendente e expiração quente descendente.',
  },
  {
    value: 'tonal',
    label: 'Só tom',
    short: 'Tom',
    hint: 'Guia melódico suave que sobe na inspiração e desce na expiração, sem som de sopro.',
  },
];

const MILESTONE_INTERVALS: { value: MilestoneInterval; label: string }[] = [
  { value: 0, label: 'Off' },
  { value: 10, label: 'A cada 10' },
  { value: 5, label: 'A cada 5' },
];

const MILESTONE_STYLES: { value: MilestoneStyle; label: string; hint: string }[] = [
  {
    value: 'bell',
    label: 'Sininho',
    hint: '1 toque no 10, 2 no 20, 3 no 30... (e 1 toque suave nas metades de 5).',
  },
  {
    value: 'voice',
    label: 'Voz',
    hint: 'Fala o número ("Dez", "Vinte", "Trinta"...) no lugar do "Inspira".',
  },
  {
    value: 'both',
    label: 'Sino + Voz',
    hint: 'Toque suave de sininho seguido da contagem falada.',
  },
];

const VOICE_MODES: { value: VoiceMode; label: string; hint: string }[] = [
  { value: 'always', label: 'Sempre', hint: 'Diz "Inspira" e "Expira" em toda respiração' },
  { value: 'intro', label: 'Início', hint: 'Fala nas 5 primeiras respirações de cada round e depois silencia' },
  { value: 'off', label: 'Off', hint: 'Sem locução; só os sons de respiração' },
];

const FINAL_MODES: { value: FinalMode; label: string; hint: string }[] = [
  { value: 'meditation', label: 'Meditação', hint: 'Abre e fecha com gongo suave de tigela tibetana.' },
  {
    value: 'powernap',
    label: 'Power Nap',
    hint: 'Entrada sem susto, tela suavizada e despertar progressivo em 3 acordes crescentes.',
  },
];

const NAP_AUDIO_MODES: { value: NapAudioMode; label: string; hint: string; headphones?: boolean }[] = [
  { value: 'none', label: 'Nenhuma', hint: 'Apenas a paisagem sonora escolhida acima.' },
  {
    value: 'binaural_nap',
    label: 'Binaural Cochilo',
    hint: 'Portadora quente (128 Hz): desce de 8 → 3 Hz (Delta/Theta) e sobe para 11 Hz antes de acordar.',
    headphones: true,
  },
  {
    value: 'bilateral',
    label: 'Bilateral (EMDR)',
    hint: 'Pulso aveludado alternando esquerda ↔ direita, desacelerando para acalmar pensamentos.',
    headphones: true,
  },
  {
    value: 'binaural_bilateral',
    label: 'Binaural + Bilateral',
    hint: 'Combina a rampa binaural Delta/Theta com o movimento bilateral lento esquerda ↔ direita.',
    headphones: true,
  },
  {
    value: 'isochronic',
    label: 'Isocrônico',
    hint: 'Pulsação senoidal suave (7 → 3,5 Hz) sobre pad quente. Funciona sem fones.',
  },
];

interface Preset {
  id: string;
  label: string;
  hint: string;
  featured?: boolean;
  values: Pick<ExerciseConfig, 'rounds' | 'breathsPerRound' | 'breathPaceMs' | 'apneaTimesSeconds' | 'retentionMode'> &
    Partial<Pick<ExerciseConfig, 'meditationSeconds' | 'finalMode' | 'finalSoundscape' | 'napAudio'>>;
}

const PRESETS: Preset[] = [
  {
    id: 'beginner',
    label: 'Iniciante',
    hint: '3 rounds · retenções curtas',
    values: { rounds: 3, breathsPerRound: 30, breathPaceMs: 2250, apneaTimesSeconds: [45, 60, 75], retentionMode: 'countdown' },
  },
  {
    id: 'classic',
    label: 'Clássico',
    hint: '3 rounds · 1, 1:30 e 2 min',
    values: { rounds: 3, breathsPerRound: 30, breathPaceMs: 2000, apneaTimesSeconds: [60, 90, 120], retentionMode: 'countdown' },
  },
  {
    id: 'advanced',
    label: 'Avançado',
    hint: '4 rounds · 40 respirações',
    values: { rounds: 4, breathsPerRound: 40, breathPaceMs: 1750, apneaTimesSeconds: [90, 120, 150, 180], retentionMode: 'countdown' },
  },
  {
    id: 'free',
    label: 'Livre',
    hint: 'segure o quanto quiser',
    values: { rounds: 3, breathsPerRound: 30, breathPaceMs: 2000, apneaTimesSeconds: [60, 90, 120], retentionMode: 'countup' },
  },
  {
    id: 'powernap',
    label: 'Respiração + Power Nap',
    hint: '3 rounds clássicos · 15 min cochilo com Casulo + Binaural',
    featured: true,
    values: {
      rounds: 3,
      breathsPerRound: 30,
      breathPaceMs: 2000,
      apneaTimesSeconds: [60, 90, 120],
      retentionMode: 'countdown',
      meditationSeconds: 900,
      finalMode: 'powernap',
      finalSoundscape: 'cocoon',
      napAudio: 'binaural_nap',
    },
  },
];

function presetMatches(p: Preset, c: ExerciseConfig): boolean {
  const v = p.values;
  if (v.rounds !== c.rounds || v.breathsPerRound !== c.breathsPerRound) return false;
  if (v.breathPaceMs !== c.breathPaceMs || v.retentionMode !== c.retentionMode) return false;
  if (v.meditationSeconds !== undefined) {
    if (
      c.meditationSeconds !== v.meditationSeconds ||
      c.finalMode !== v.finalMode ||
      c.finalSoundscape !== v.finalSoundscape ||
      c.napAudio !== v.napAudio
    ) {
      return false;
    }
  } else if (c.finalMode === 'powernap' && c.meditationSeconds === 900 && c.napAudio === 'binaural_nap') {
    return false;
  }
  if (v.retentionMode === 'countup') return true;
  return v.apneaTimesSeconds.every((t, i) => c.apneaTimesSeconds[i] === t);
}

function fitApnea(times: number[], rounds: number): number[] {
  const arr = times.slice(0, rounds);
  while (arr.length < rounds) arr.push(arr[arr.length - 1] ?? 60);
  return arr;
}

function meditationIndex(seconds: number): number {
  const idx = MEDITATION_STEPS.indexOf(seconds);
  if (idx !== -1) return idx;
  const finite = MEDITATION_STEPS.filter((s) => s >= 0);
  let best = 0;
  for (let i = 0; i < finite.length; i++) {
    if (Math.abs(finite[i] - seconds) < Math.abs(finite[best] - seconds)) best = i;
  }
  return best;
}

function meditationLabel(seconds: number): string {
  if (seconds === 0) return 'Desligada';
  if (seconds === UNLIMITED_MEDITATION) return 'Sem limite';
  return `${seconds / 60} min`;
}

function formatPace(ms: number) {
  return `${(ms / 1000).toLocaleString('pt-BR')}s`;
}

/** Duração estimada da sessão, a partir da própria timeline do motor. */
function estimateSeconds(c: ExerciseConfig): number {
  const timed: ExerciseConfig = {
    ...c,
    retentionMode: 'countdown',
    apneaTimesSeconds: c.retentionMode === 'countup'
      ? Array(c.rounds).fill(FREE_RETENTION_ESTIMATE)
      : c.apneaTimesSeconds,
    meditationSeconds: c.meditationSeconds === UNLIMITED_MEDITATION ? 0 : c.meditationSeconds,
  };
  const segs = buildTimeline(timed, 0);
  return segs[segs.length - 1].start;
}

function fillStyle(value: number, min: number, max: number): CSSProperties {
  return { '--fill': `${((value - min) / (max - min)) * 100}%` } as CSSProperties;
}

export default function Setup({ onStart }: Props) {
  const base = useMemo(() => loadConfig(), []);
  const history = useMemo(() => loadHistory(), []);
  const stats = useMemo(() => computeStats(history), [history]);
  const [rounds, setRounds] = useState(base.rounds);
  const [breathsPerRound, setBreathsPerRound] = useState(base.breathsPerRound);
  const [breathPaceMs, setBreathPaceMs] = useState(base.breathPaceMs);
  const [apneaTimes, setApneaTimes] = useState<number[]>(() => fitApnea(base.apneaTimesSeconds, base.rounds));
  const [retentionMode, setRetentionMode] = useState<RetentionMode>(base.retentionMode);
  const [recoveryHoldSeconds, setRecoveryHoldSeconds] = useState(base.recoveryHoldSeconds);
  const [meditationSeconds, setMeditationSeconds] = useState(base.meditationSeconds);
  const [finalMode, setFinalMode] = useState<FinalMode>(base.finalMode);
  const [finalSoundscape, setFinalSoundscape] = useState<FinalSoundscape>(base.finalSoundscape);
  const [napAudio, setNapAudio] = useState<NapAudioMode>(base.napAudio);
  const [soundscape, setSoundscape] = useState<Soundscape>(base.soundscape);
  const [ambienceVolume, setAmbienceVolume] = useState(base.ambienceVolume);
  const [binaural, setBinaural] = useState(base.binaural);
  const [haptics, setHaptics] = useState(base.haptics);
  const [countdownCues, setCountdownCues] = useState(base.countdownCues);
  const [voice, setVoice] = useState<VoiceMode>(base.voice);
  const [breathGuide, setBreathGuide] = useState<BreathGuideStyle>(base.breathGuide);
  const [milestoneInterval, setMilestoneInterval] = useState<MilestoneInterval>(base.milestoneInterval);
  const [milestoneStyle, setMilestoneStyle] = useState<MilestoneStyle>(base.milestoneStyle);
  const [loading, setLoading] = useState(false);

  // Rastreia qual prévia de áudio está tocando para feedback visual e toggle
  const [playingPreview, setPlayingPreview] = useState<string | null>(null);
  const previewUiTimer = useRef<number | null>(null);

  const canVibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';

  const config: ExerciseConfig = {
    rounds,
    breathsPerRound,
    breathPaceMs,
    apneaTimesSeconds: apneaTimes,
    retentionMode,
    recoveryHoldSeconds,
    meditationSeconds,
    finalMode,
    finalSoundscape,
    napAudio,
    prepSeconds: base.prepSeconds,
    soundscape,
    binaural,
    ambienceVolume,
    haptics,
    countdownCues,
    voice,
    breathGuide,
    milestoneInterval,
    milestoneStyle,
  };

  const activePreset = PRESETS.find((p) => presetMatches(p, config))?.id ?? null;
  const estimate = estimateSeconds(config);
  const estimateIsApprox = retentionMode === 'countup' || meditationSeconds === UNLIMITED_MEDITATION;
  const hasFinalPhase = meditationSeconds !== 0;

  function clearPreviewUi() {
    if (previewUiTimer.current !== null) {
      clearTimeout(previewUiTimer.current);
      previewUiTimer.current = null;
    }
    setPlayingPreview(null);
  }

  function runPreview(id: string, durationMs: number, fn: () => void) {
    if (playingPreview === id) {
      stopPreview();
      clearPreviewUi();
      return;
    }
    clearPreviewUi();
    fn();
    setPlayingPreview(id);
    previewUiTimer.current = window.setTimeout(() => {
      previewUiTimer.current = null;
      setPlayingPreview(null);
    }, durationMs);
  }

  useEffect(() => () => {
    stopPreview();
    if (previewUiTimer.current !== null) clearTimeout(previewUiTimer.current);
  }, []);

  function applyPreset(p: Preset) {
    setRounds(p.values.rounds);
    setBreathsPerRound(p.values.breathsPerRound);
    setBreathPaceMs(p.values.breathPaceMs);
    setRetentionMode(p.values.retentionMode);
    setApneaTimes(fitApnea(p.values.apneaTimesSeconds, p.values.rounds));
    if (p.values.meditationSeconds !== undefined) setMeditationSeconds(p.values.meditationSeconds);
    if (p.values.finalMode !== undefined) setFinalMode(p.values.finalMode);
    if (p.values.finalSoundscape !== undefined) setFinalSoundscape(p.values.finalSoundscape);
    if (p.values.napAudio !== undefined) setNapAudio(p.values.napAudio);
  }

  function stepMeditation(delta: 1 | -1) {
    const idx = meditationIndex(meditationSeconds);
    const next = Math.max(0, Math.min(MEDITATION_STEPS.length - 1, idx + delta));
    setMeditationSeconds(MEDITATION_STEPS[next]);
  }

  function handleFinalModeChange(next: FinalMode) {
    setFinalMode(next);
    if (next === 'powernap' && finalSoundscape === 'same' && napAudio === 'none') {
      setFinalSoundscape('cocoon');
      setNapAudio('binaural_nap');
    }
  }

  function handleRoundsChange(n: number) {
    const next = Math.max(1, Math.min(MAX_ROUNDS, n));
    setRounds(next);
    setApneaTimes((prev) => fitApnea(prev, next));
  }

  function handleApneaChange(index: number, value: number) {
    setApneaTimes((prev) => {
      const updated = [...prev];
      updated[index] = Math.max(APNEA_MIN, Math.min(APNEA_MAX, value));
      return updated;
    });
  }

  function handleSoundscape(s: Soundscape) {
    setSoundscape(s);
    if (s === 'none') {
      stopPreview();
      clearPreviewUi();
      return;
    }
    runPreview(`bg-${s}`, 3500, () => previewSoundscape(s, ambienceVolume));
  }

  function handleFinalSoundscape(s: FinalSoundscape) {
    setFinalSoundscape(s);
    const target = s === 'same' ? soundscape : s;
    if (target === 'none') {
      stopPreview();
      clearPreviewUi();
      return;
    }
    runPreview(`final-${s}`, 3500, () => previewSoundscape(target, ambienceVolume));
  }

  function handleNapAudio(mode: NapAudioMode) {
    setNapAudio(mode);
    if (mode === 'none') {
      stopPreview();
      clearPreviewUi();
      return;
    }
    runPreview(`nap-${mode}`, 4500, () => previewNapAudio(mode, ambienceVolume));
  }

  function handleBreathGuide(style: BreathGuideStyle) {
    setBreathGuide(style);
    runPreview(`guide-${style}`, 3800, () => {
      void previewBreathGuide(style);
    });
  }

  function handleMilestoneStyle(style: MilestoneStyle) {
    setMilestoneStyle(style);
    runPreview(`mile-${style}`, 1800, () => previewMilestone(style));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    stopPreview();
    clearPreviewUi();
    saveConfig(config);
    try {
      await initAudio();
    } catch {
      // Sem os sons de respiração o exercício ainda segue com síntese.
    }
    onStart(config);
  }

  // Resumo rápido do que está ativo na sessão
  const summaryItems: string[] = [
    `${rounds}×${breathsPerRound} (${formatPace(breathPaceMs)})`,
    BREATH_GUIDES.find((g) => g.value === breathGuide)?.short ?? 'Sopro',
  ];
  if (milestoneInterval !== 0) summaryItems.push(`Marco ${milestoneInterval}`);
  if (hasFinalPhase) {
    const finalName = finalMode === 'powernap' ? 'Power Nap' : 'Meditação';
    const durStr = meditationSeconds === UNLIMITED_MEDITATION ? 'livre' : `${meditationSeconds / 60}m`;
    summaryItems.push(`${finalName} ${durStr}`);
  }

  const extrasSummary: string[] = [
    `Voz: ${VOICE_MODES.find((m) => m.value === voice)?.label ?? 'Sempre'}`,
  ];
  if (countdownCues) extrasSummary.push('Bipes');
  if (binaural) extrasSummary.push('Binaural');
  if (canVibrate && haptics) extrasSummary.push('Vibração');

  return (
    <div className="setup-page">
      <header className="setup-header">
        <div className="setup-logo" aria-hidden="true">
          <div className="logo-ring" />
          <div className="logo-circle" />
        </div>
        <h1 className="setup-title">Respiração</h1>
        <p className="setup-subtitle">Respiração profunda, retenção e descanso</p>
      </header>

      {history.length > 0 && (
        <section className="stats-strip" aria-label="Seu progresso">
          <Stat value={String(stats.sessions)} label={stats.sessions === 1 ? 'sessão' : 'sessões'} />
          <Stat value={formatDuration(stats.bestRetention)} label="melhor retenção" />
          <Stat value={String(stats.streakDays)} label={stats.streakDays === 1 ? 'dia seguido' : 'dias seguidos'} />
        </section>
      )}

      <form className="setup-form" onSubmit={handleSubmit}>
        <div className="preset-row" role="radiogroup" aria-label="Predefinições">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={activePreset === p.id}
              className={`preset-chip${activePreset === p.id ? ' active' : ''}${p.featured ? ' featured' : ''}`}
              onClick={() => applyPreset(p)}
            >
              <span className="preset-label">{p.label}</span>
              <span className="preset-hint">{p.hint}</span>
            </button>
          ))}
        </div>

        <div className="session-pill-strip" aria-label="Resumo da sessão">
          {summaryItems.map((item) => (
            <span key={item} className="session-pill">{item}</span>
          ))}
        </div>

        <Section title="Respiração">
          <div className="form-card">
            <div className="form-card-inner-row">
              <div className="form-label">Rounds</div>
              <Stepper
                small
                value={String(rounds)}
                onDec={() => handleRoundsChange(rounds - 1)}
                onInc={() => handleRoundsChange(rounds + 1)}
                decDisabled={rounds <= 1}
                incDisabled={rounds >= MAX_ROUNDS}
                label="rounds"
              />
            </div>

            <div className="card-divider" />

            <div>
              <label className="form-label" htmlFor="breaths">
                Respirações por round
                <span className="form-value-badge">{breathsPerRound}</span>
              </label>
              <input
                id="breaths"
                type="range"
                min={20}
                max={60}
                value={breathsPerRound}
                style={fillStyle(breathsPerRound, 20, 60)}
                onChange={(e) => setBreathsPerRound(Number(e.target.value))}
                className="slider"
              />
              <div className="slider-range-labels">
                <span>20</span>
                <span>60</span>
              </div>
            </div>

            <div className="card-divider" />

            <div>
              <label className="form-label" htmlFor="pace">
                Ritmo
                <span className="form-value-badge">{formatPace(breathPaceMs)}</span>
              </label>
              <input
                id="pace"
                type="range"
                min={1500}
                max={4000}
                step={250}
                value={breathPaceMs}
                style={fillStyle(breathPaceMs, 1500, 4000)}
                onChange={(e) => setBreathPaceMs(Number(e.target.value))}
                className="slider"
              />
              <div className="slider-range-labels">
                <span>Rápido</span>
                <span>Lento</span>
              </div>
              <p className="form-hint">Duração de cada inspiração e de cada expiração</p>
            </div>
          </div>
        </Section>

        <Section title="Retenção e recuperação">
          <div className="form-card">
            <div className="form-label">Modo de retenção</div>
            <div className="mode-toggle">
              <button
                type="button"
                className={`mode-btn${retentionMode === 'countdown' ? ' active' : ''}`}
                onClick={() => setRetentionMode('countdown')}
              >
                Cronômetro
              </button>
              <button
                type="button"
                className={`mode-btn${retentionMode === 'countup' ? ' active' : ''}`}
                onClick={() => setRetentionMode('countup')}
              >
                Livre
              </button>
            </div>
            {retentionMode === 'countdown' ? (
              <div className="apnea-inputs">
                {apneaTimes.map((t, i) => (
                  <div key={i} className="apnea-row">
                    <span className="apnea-round-label">Round {i + 1}</span>
                    <Stepper
                      small
                      value={formatDuration(t)}
                      onDec={() => handleApneaChange(i, t - APNEA_STEP)}
                      onInc={() => handleApneaChange(i, t + APNEA_STEP)}
                      decDisabled={t <= APNEA_MIN}
                      incDisabled={t >= APNEA_MAX}
                      label={`retenção do round ${i + 1}`}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <p className="form-hint">
                Segure até sentir vontade de respirar e toque no círculo. Seu tempo é registrado a cada round.
              </p>
            )}

            <div className="card-divider" />

            <div className="form-card-inner-row">
              <div>
                <div className="form-label">Recuperação</div>
                <p className="form-hint">Inspire fundo e segure após cada retenção</p>
              </div>
              <Stepper
                small
                value={`${recoveryHoldSeconds}s`}
                onDec={() => setRecoveryHoldSeconds(Math.max(5, recoveryHoldSeconds - 5))}
                onInc={() => setRecoveryHoldSeconds(Math.min(60, recoveryHoldSeconds + 5))}
                decDisabled={recoveryHoldSeconds <= 5}
                incDisabled={recoveryHoldSeconds >= 60}
                label="recuperação"
              />
            </div>
          </div>
        </Section>

        <Section title="Meditação / Power Nap">
          <div className="form-card">
            <div className="form-card-inner-row">
              <div>
                <div className="form-label">Descanso final</div>
                <p className="form-hint">
                  {meditationSeconds === UNLIMITED_MEDITATION
                    ? 'Fique o quanto quiser e toque em “Concluir”'
                    : 'Após o último round'}
                </p>
              </div>
              <Stepper
                small
                wide
                value={meditationLabel(meditationSeconds)}
                onDec={() => stepMeditation(-1)}
                onInc={() => stepMeditation(1)}
                decDisabled={meditationSeconds === 0}
                incDisabled={meditationSeconds === UNLIMITED_MEDITATION}
                label="duração final"
              />
            </div>

            <div className="quick-chips" role="group" aria-label="Atalhos de duração final">
              {QUICK_FINAL_DURATIONS.map((q) => (
                <button
                  key={q.seconds}
                  type="button"
                  className={`quick-chip${meditationSeconds === q.seconds ? ' active' : ''}`}
                  onClick={() => setMeditationSeconds(q.seconds)}
                >
                  {q.label}
                </button>
              ))}
            </div>

            {hasFinalPhase && (
              <div className="sub-card-group">
                <div className="form-label form-label-sub">Formato</div>
                <div className="mode-toggle" role="radiogroup" aria-label="Formato da fase final">
                  {FINAL_MODES.map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      role="radio"
                      aria-checked={finalMode === m.value}
                      className={`mode-btn${finalMode === m.value ? ' active' : ''}`}
                      onClick={() => handleFinalModeChange(m.value)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <p className="form-hint">{FINAL_MODES.find((m) => m.value === finalMode)?.hint}</p>

                <div className="form-label form-label-sub">Som de fundo do final</div>
                <div className="sound-grid">
                  {FINAL_SOUNDSCAPES.map((s) => (
                    <button
                      key={s.value}
                      type="button"
                      className={`mode-btn sound-btn${finalSoundscape === s.value ? ' active' : ''}${playingPreview === `final-${s.value}` ? ' playing' : ''}`}
                      onClick={() => handleFinalSoundscape(s.value)}
                      aria-pressed={finalSoundscape === s.value}
                    >
                      {s.value !== 'none' && <IconPlayPreview />}
                      {s.label}
                    </button>
                  ))}
                </div>

                <div className="form-label form-label-sub">Indução para cochilar / relaxar</div>
                <div className="sound-grid">
                  {NAP_AUDIO_MODES.map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      className={`mode-btn sound-btn${napAudio === m.value ? ' active' : ''}${playingPreview === `nap-${m.value}` ? ' playing' : ''}`}
                      onClick={() => handleNapAudio(m.value)}
                      aria-pressed={napAudio === m.value}
                    >
                      {m.value !== 'none' && <IconPlayPreview />}
                      <span>{m.label}</span>
                      {m.headphones && <IconHeadphones />}
                    </button>
                  ))}
                </div>
                <p className="form-hint">{NAP_AUDIO_MODES.find((m) => m.value === napAudio)?.hint}</p>
              </div>
            )}
          </div>
        </Section>

        <Section title="Áudio e guia">
          <div className="form-card">
            <div className="form-label">
              <span>Inspiração / expiração</span>
              <button
                type="button"
                className={`preview-pill${playingPreview?.startsWith('guide-') ? ' playing' : ''}`}
                onClick={() =>
                  runPreview(`guide-${breathGuide}`, 3800, () => {
                    void previewBreathGuide(breathGuide);
                  })
                }
              >
                <IconPlayPreview />
                {playingPreview?.startsWith('guide-') ? 'Parar' : 'Ouvir'}
              </button>
            </div>
            <div className="mode-toggle" role="radiogroup" aria-label="Guia de respiração">
              {BREATH_GUIDES.map((g) => (
                <button
                  key={g.value}
                  type="button"
                  role="radio"
                  aria-checked={breathGuide === g.value}
                  className={`mode-btn${breathGuide === g.value ? ' active' : ''}`}
                  onClick={() => handleBreathGuide(g.value)}
                >
                  {g.label}
                </button>
              ))}
            </div>
            <p className="form-hint">{BREATH_GUIDES.find((g) => g.value === breathGuide)?.hint}</p>

            <div className="card-divider" />

            <div className="form-label">
              <span>Marcos de contagem</span>
              {milestoneInterval !== 0 && (
                <button
                  type="button"
                  className={`preview-pill${playingPreview?.startsWith('mile-') ? ' playing' : ''}`}
                  onClick={() => runPreview(`mile-${milestoneStyle}`, 1800, () => previewMilestone(milestoneStyle))}
                >
                  <IconPlayPreview />
                  {playingPreview?.startsWith('mile-') ? 'Parar' : 'Ouvir (20)'}
                </button>
              )}
            </div>
            <div className="mode-toggle" role="radiogroup" aria-label="Frequência dos marcos de contagem">
              {MILESTONE_INTERVALS.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={milestoneInterval === m.value}
                  className={`mode-btn${milestoneInterval === m.value ? ' active' : ''}`}
                  onClick={() => setMilestoneInterval(m.value)}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {milestoneInterval !== 0 ? (
              <>
                <div className="mode-toggle" role="radiogroup" aria-label="Tipo de marco">
                  {MILESTONE_STYLES.map((s) => (
                    <button
                      key={s.value}
                      type="button"
                      role="radio"
                      aria-checked={milestoneStyle === s.value}
                      className={`mode-btn${milestoneStyle === s.value ? ' active' : ''}`}
                      onClick={() => handleMilestoneStyle(s.value)}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
                <p className="form-hint">{MILESTONE_STYLES.find((s) => s.value === milestoneStyle)?.hint}</p>
              </>
            ) : (
              <p className="form-hint">Sinaliza a contagem para você não se perder de olhos fechados.</p>
            )}
          </div>

          <div className="form-card">
            <div className="form-label">Som de fundo (respiração)</div>
            <div className="sound-grid">
              {SOUNDSCAPES.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  className={`mode-btn sound-btn${soundscape === s.value ? ' active' : ''}${playingPreview === `bg-${s.value}` ? ' playing' : ''}`}
                  onClick={() => handleSoundscape(s.value)}
                  aria-pressed={soundscape === s.value}
                >
                  {s.value !== 'none' && <IconPlayPreview />}
                  {s.label}
                </button>
              ))}
            </div>
            {(soundscape !== 'none' || (hasFinalPhase && (finalSoundscape !== 'none' || napAudio !== 'none'))) && (
              <>
                <label className="form-label form-label-sub" htmlFor="volume">
                  Volume do fundo
                  <span className="form-value-badge">{Math.round(ambienceVolume * 100)}%</span>
                </label>
                <input
                  id="volume"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={ambienceVolume}
                  style={fillStyle(ambienceVolume, 0, 1)}
                  onChange={(e) => setAmbienceVolume(Number(e.target.value))}
                  className="slider"
                />
              </>
            )}
          </div>

          <details className="form-card details-card">
            <summary className="details-summary">
              <span className="details-title">Voz, bipes e sensações</span>
              <span className="details-meta">{extrasSummary.join(' · ')}</span>
            </summary>
            <div className="details-body">
              <div className="form-label form-label-sub">Voz guiada</div>
              <div className="mode-toggle" role="radiogroup" aria-label="Voz guiada">
                {VOICE_MODES.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    role="radio"
                    aria-checked={voice === m.value}
                    className={`mode-btn${voice === m.value ? ' active' : ''}`}
                    onClick={() => setVoice(m.value)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <p className="form-hint">{VOICE_MODES.find((m) => m.value === voice)?.hint}</p>

              <div className="card-divider" />

              <div className="switch-list-inner">
                <Switch
                  checked={countdownCues}
                  onChange={setCountdownCues}
                  title="Contagem sonora"
                  sub="bipes nos 3 últimos segundos de cada fase"
                />
                {canVibrate && (
                  <Switch checked={haptics} onChange={setHaptics} title="Vibração" sub="sinaliza as trocas de fase" />
                )}
                <Switch
                  checked={binaural}
                  onChange={setBinaural}
                  title="Batidas binaurais (respiração)"
                  sub="Alpha na respiração, Theta na retenção · use fones"
                  icon={<IconHeadphones />}
                />
              </div>
            </div>
          </details>
        </Section>

        <div className="start-bar">
          <button type="submit" className="btn-primary start-btn" disabled={loading}>
            {loading ? 'Preparando…' : 'Começar'}
            {!loading && (
              <span className="start-duration">
                {estimateIsApprox ? '≈ ' : ''}
                {formatApproxMinutes(estimate)}
              </span>
            )}
          </button>
        </div>
      </form>

      {history.length > 0 && (
        <section className="history-section">
          <h2 className="section-title">Sessões recentes</h2>
          <div className="history-list">
            {history.slice(0, HISTORY_DISPLAY_LIMIT).map((s, i) => {
              const best = Math.max(0, ...s.retentionSeconds);
              return (
                <div key={i} className="history-row">
                  <span className="history-date">{formatHistoryDate(s.date)}</span>
                  <span className="history-bars" aria-hidden="true">
                    {s.retentionSeconds.map((r, j) => (
                      <span
                        key={j}
                        className="history-bar"
                        style={{ height: `${Math.max(12, (r / Math.max(1, stats.bestRetention)) * 100)}%` }}
                      />
                    ))}
                  </span>
                  <span className="history-detail">
                    {s.rounds} {s.rounds === 1 ? 'round' : 'rounds'}
                    {best > 0 && <> · <strong>{formatDuration(best)}</strong></>}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <footer className="setup-footer">
        Pratique sentado ou deitado, nunca na água ou dirigindo.
      </footer>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="form-section">
      <h2 className="section-title">{title}</h2>
      {children}
    </section>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="stat-chip">
      <span className="stat-chip-value">{value}</span>
      <span className="stat-chip-label">{label}</span>
    </div>
  );
}

interface StepperProps {
  value: string;
  label: string;
  onDec: () => void;
  onInc: () => void;
  decDisabled?: boolean;
  incDisabled?: boolean;
  small?: boolean;
  wide?: boolean;
}

function Stepper({ value, label, onDec, onInc, decDisabled, incDisabled, small, wide }: StepperProps) {
  return (
    <div className={`stepper${small ? ' small' : ''}`}>
      <button type="button" className="stepper-btn" onClick={onDec} disabled={decDisabled} aria-label={`Diminuir ${label}`}>
        −
      </button>
      <span className={`stepper-value${wide ? ' wide' : ''}`} aria-live="polite">{value}</span>
      <button type="button" className="stepper-btn" onClick={onInc} disabled={incDisabled} aria-label={`Aumentar ${label}`}>
        +
      </button>
    </div>
  );
}

interface SwitchProps {
  checked: boolean;
  onChange: (v: boolean) => void;
  title: string;
  sub: string;
  icon?: ReactNode;
}

function Switch({ checked, onChange, title, sub, icon }: SwitchProps) {
  return (
    <label className="switch-row">
      <span className="switch-text">
        <span className="switch-title">
          {icon}
          {title}
        </span>
        <span className="switch-sub">{sub}</span>
      </span>
      <input
        type="checkbox"
        className="switch-input"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="switch-track" aria-hidden="true" />
    </label>
  );
}

function formatHistoryDate(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '');
}
