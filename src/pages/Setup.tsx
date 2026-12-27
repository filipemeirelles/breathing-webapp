import { label, methods, methodKeys, title, type Method } from '../methods';
import { Library } from '../components/Library';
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
  previewVoice,
  previewBreathGuide,
  previewMilestone,
  previewNapAudio,
  previewSoundscape,
  stopPreview,
} from '../audio';
import { loadConfig, loadHistory, saveConfig } from '../storage';
import { buildTimeline, WIM_TURN } from '../engine/timeline';
import { formatDuration } from '../format';
import { IconHeadphones, IconPlayPreview } from '../components/Icons';
import './Setup.css';

interface Props {
  onStart: (config: ExerciseConfig) => void;
}
import './DriftWithin.css';
const MAX_ROUNDS = 6;
const APNEA_STEP = 5;
const APNEA_MIN = 5;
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
  { value: 'pink', label: 'Ruído rosa' },
  { value: 'brown', label: 'Ruído marrom' },
  { value: 'none', label: 'Silêncio' },
];

const FINAL_SOUNDSCAPES: { value: FinalSoundscape; label: string }[] = [
  { value: 'same', label: 'Igual à respiração' },
  ...SOUNDSCAPES,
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
  {
    value: 'intro',
    label: 'Início',
    hint: 'Fala nas 5 primeiras respirações de cada round e depois silencia',
  },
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
    label: 'Bilateral',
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
  values: Pick<
    ExerciseConfig,
    'rounds' | 'breathsPerRound' | 'breathPaceMs' | 'apneaTimesSeconds' | 'retentionMode'
  > &
    Partial<Pick<ExerciseConfig, 'meditationSeconds' | 'finalMode' | 'finalSoundscape' | 'napAudio'>>;
}

const PRESETS: Preset[] = [
  {
    id: 'beginner',
    label: 'Iniciante',
    hint: '3 rounds · retenções curtas',
    values: {
      rounds: 3,
      breathsPerRound: 30,
      breathPaceMs: 3000,
      apneaTimesSeconds: [45, 60, 75],
      retentionMode: 'countdown',
    },
  },
  {
    id: 'classic',
    label: 'Clássico',
    hint: '3 rounds · 1, 1:30 e 2 min',
    values: {
      rounds: 3,
      breathsPerRound: 30,
      breathPaceMs: 2000,
      apneaTimesSeconds: [60, 90, 120],
      retentionMode: 'countdown',
    },
  },
  {
    id: 'advanced',
    label: 'Avançado',
    hint: '4 rounds · 40 respirações',
    values: {
      rounds: 4,
      breathsPerRound: 40,
      breathPaceMs: 2000,
      apneaTimesSeconds: [90, 120, 150, 180],
      retentionMode: 'countdown',
    },
  },
  {
    id: 'free',
    label: 'Livre',
    hint: 'retenção livre',
    values: {
      rounds: 3,
      breathsPerRound: 30,
      breathPaceMs: 2000,
      apneaTimesSeconds: [60, 90, 120],
      retentionMode: 'countup',
    },
  },
];

function presetMatches(p: Preset, c: ExerciseConfig): boolean {
  const v = p.values;
  if (v.rounds !== c.rounds || v.breathsPerRound !== c.breathsPerRound) return false;
  if (v.breathPaceMs !== c.breathPaceMs || v.retentionMode !== c.retentionMode) return false;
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

/** Duração estimada da sessão, a partir da própria timeline do motor. */
function estimateSeconds(c: ExerciseConfig): number {
  const timed: ExerciseConfig = {
    ...c,
    retentionMode: 'countdown',
    apneaTimesSeconds:
      c.retentionMode === 'countup' ? Array(c.rounds).fill(FREE_RETENTION_ESTIMATE) : c.apneaTimesSeconds,
    meditationSeconds: c.meditationSeconds === UNLIMITED_MEDITATION ? 0 : c.meditationSeconds,
  };
  const segs = buildTimeline(timed, 0);
  return segs[segs.length - 1].start;
}

function fillStyle(value: number, min: number, max: number): CSSProperties {
  return { '--fill': `${((value - min) / (max - min)) * 100}%` } as CSSProperties;
}

export default function Setup({ onStart }: Props) {
  const [base, setBase] = useState(() => {
    const c = loadConfig();
    return c.method === 'none' && !c.meditationSeconds ? { ...c, meditationSeconds: 600 } : c;
  });
  const [version, bump] = useState(0);
  return (
    <Editor
      key={version}
      base={base}
      onStart={onStart}
      restore={(c) => {
        stopPreview();
        setBase(c);
        bump((n) => n + 1);
        window.scrollTo(0, 0);
      }}
    />
  );
}
function normalizeSetup(c: ExerciseConfig): ExerciseConfig {
  const step5 = (n: number) => Math.round(n / 5) * 5;
  const pace = (n: number) => Math.max(1, Math.min(4, Math.round(n / 1000))) * 1000;
  const safe = { ...c, breathGuide: c.breathGuide === 'off' ? ('off' as const) : ('breath' as const) };
  if (c.method && c.method !== 'wim') return safe;
  return {
    ...safe,
    rounds: Math.min(MAX_ROUNDS, c.rounds),
    breathsPerRound: Math.max(20, Math.min(60, step5(c.breathsPerRound))),
    breathPaceMs: pace(c.breathPaceMs),
    exhaleMs: pace(c.exhaleMs ?? c.breathPaceMs),
    apneaTimesSeconds: c.apneaTimesSeconds.map((n) => Math.max(APNEA_MIN, Math.min(APNEA_MAX, step5(n)))),
  };
}
function Editor({
  onStart,
  base: initial,
  restore,
}: Props & { base: ExerciseConfig; restore: (c: ExerciseConfig) => void }) {
  const base = normalizeSetup(initial);
  const [medPace, pace] = useState(base.medPace ?? 0);
  const [method, choose] = useState<Method>(base.method ?? 'wim');
  const [exhaleMs, exhale] = useState(base.exhaleMs ?? base.breathPaceMs);
  const [fullSeconds, full] = useState(base.fullSeconds ?? 0);
  const [emptySeconds, empty] = useState(base.emptySeconds ?? 0);
  const [secondInhale, topUp] = useState(base.secondInhale ?? 1);
  const wim = method === 'wim',
    solo = method === 'none';
  const [targetMinutes, setTarget] = useState(base.targetMinutes ?? 0);
  function select(m: Method) {
    setTarget(0);
    const [, i, h, e, z, n] = methods[m];
    choose(m);
    full(h);
    empty(z);
    topUp(1);
    if (m === 'wim') {
      applyPreset(PRESETS[0]);
      return;
    }
    setRetentionMode('countdown');
    setRounds(1);
    setBreathPaceMs(i * 1000);
    exhale(e * 1000);
    setBreathsPerRound(n);
    if (m === 'none') {
      if (!meditationSeconds) setMeditationSeconds(600);
      if (finalSoundscape === 'same') setFinalSoundscape(soundscape);
    }
  }
  const history = useMemo(() => loadHistory(), []);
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

  const cycleSeconds =
    (breathPaceMs + exhaleMs) / 1000 + fullSeconds + emptySeconds + (method === 'sigh' ? secondInhale : 0);
  const cycles =
    targetMinutes && !solo && !wim
      ? Math.max(1, Math.round((60 * targetMinutes) / cycleSeconds))
      : breathsPerRound;
  const config: ExerciseConfig = {
    targetMinutes,
    method,
    medPace,
    exhaleMs,
    fullSeconds,
    emptySeconds,
    secondInhale,
    rounds,
    breathsPerRound: cycles,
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

  const activePreset =
    exhaleMs !== breathPaceMs ? null : (PRESETS.find((p) => presetMatches(p, config))?.id ?? null);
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

  useEffect(
    () => () => {
      stopPreview();
      if (previewUiTimer.current !== null) clearTimeout(previewUiTimer.current);
    },
    [],
  );

  function applyPreset(p: Preset) {
    setRounds(p.values.rounds);
    setBreathsPerRound(p.values.breathsPerRound);
    setBreathPaceMs(p.values.breathPaceMs);
    setRetentionMode(p.values.retentionMode);
    setApneaTimes(fitApnea(p.values.apneaTimesSeconds, p.values.rounds));

    exhale(p.values.breathPaceMs);
    setRecoveryHoldSeconds(15);
  }
  function stepMeditation(delta: 1 | -1) {
    const idx = meditationIndex(meditationSeconds);
    const next = Math.max(
      1,
      Math.min(MEDITATION_STEPS.length - (finalMode === 'powernap' ? 2 : 1), idx + delta),
    );
    setMeditationSeconds(MEDITATION_STEPS[next]);
  }

  function handleFinalModeChange(next: FinalMode) {
    stopPreview();
    clearPreviewUi();
    if (next !== finalMode || !meditationSeconds) {
      setFinalMode(next);
      setMeditationSeconds(next === 'powernap' ? 1200 : 600);
      setFinalSoundscape(next === 'powernap' ? 'cocoon' : solo ? 'breeze' : 'same');
      setNapAudio(next === 'powernap' ? 'binaural_nap' : 'none');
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
  const extrasSummary: string[] = [`Voz: ${VOICE_MODES.find((m) => m.value === voice)?.label ?? 'Sempre'}`];
  if (countdownCues) extrasSummary.push('Bipes');
  if (binaural) extrasSummary.push('Binaural');
  if (canVibrate && haptics) extrasSummary.push('Vibração');

  return (
    <main className="setup-page">
      <header className="mast">
        <h1>
          <img src={import.meta.env.BASE_URL + "favicon.svg"} width="44" alt="" />
          <span>
            DriftWithin<small>Breathe, Meditate &amp; Rest</small>
          </span>
        </h1>
        <nav>
          {['rotinas', 'historico'].map((id, i) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                const d = document.getElementById(id) as HTMLDetailsElement;
                d.open = true;
                d.scrollIntoView({ block: 'center' });
                d.querySelector('summary')?.focus({ preventScroll: true });
              }}
            >
              {i ? 'Histórico' : 'Rotinas'}
            </button>
          ))}
        </nav>
      </header>
      <form className="setup-form" onSubmit={handleSubmit}>
        <div className="editor">
          <Section title="Respiração">
            <div className="methods">
              {methodKeys.map((m) => (
                <button
                  type="button"
                  key={m}
                  aria-pressed={m === method}
                  onClick={() => {
                    if (method !== m) select(m);
                  }}
                >
                  <svg viewBox="0 0 64 24" aria-hidden="true">
                    <path d={paths[m]} />
                  </svg>
                  {title(m)}
                </button>
              ))}
            </div>
          </Section>
          {!solo && (
            <div className="methodTitle">
              <h3>{title(method)}</h3>
              <button type="button" onClick={() => select(method)}>
                Restaurar padrão
              </button>
            </div>
          )}
          {wim && (
            <>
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
                    step={5}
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

                <Range
                  name="Inspiração"
                  value={breathPaceMs / 1000}
                  change={(v) => setBreathPaceMs(v * 1000)}
                  min={1}
                  max={4}
                  step={1}
                />
                <Range
                  name="Expiração"
                  value={exhaleMs / 1000}
                  change={(v) => exhale(v * 1000)}
                  min={1}
                  max={4}
                  step={1}
                />
              </div>
              <p className="form-hint">
                Pausa de 0,2 s a cada troca de inspiração e expiração, já incluída no tempo total.
              </p>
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
                      Segure até sentir vontade de respirar e toque no círculo. Seu tempo é registrado a cada
                      round.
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
            </>
          )}
          {!wim && !solo && (
            <div className="form-card">
              <div className="choices">
                <button
                  type="button"
                  aria-pressed={!targetMinutes}
                  onClick={() => {
                    setBreathsPerRound(cycles);
                    setTarget(0);
                  }}
                >
                  Ciclos
                </button>
                <button
                  type="button"
                  aria-pressed={!!targetMinutes}
                  onClick={() => setTarget(targetMinutes || 5)}
                >
                  Duração
                </button>
              </div>
              {targetMinutes ? (
                <>
                  <Range
                    name="Duração aproximada"
                    value={targetMinutes}
                    change={setTarget}
                    min={1}
                    max={30}
                    step={1}
                    unit=" min"
                  />
                  <p className="form-hint">
                    {cycles} ciclos completos · {formatDuration(cycles * cycleSeconds)}
                  </p>
                </>
              ) : (
                <Range
                  name="Ciclos"
                  value={breathsPerRound}
                  change={setBreathsPerRound}
                  min={1}
                  max={Math.max(100, breathsPerRound)}
                  step={1}
                  unit=""
                />
              )}
              <Range
                name="Inspiração"
                value={breathPaceMs / 1000}
                change={(v) => setBreathPaceMs(v * 1000)}
              />
              {method === 'sigh' && (
                <Range name="Segunda inspiração" min={1} max={3} value={secondInhale} change={topUp} />
              )}
              {['box', 'four', 'custom'].includes(method) && (
                <Range name="Pausa com ar" min={0} value={fullSeconds} change={full} />
              )}
              <Range name="Expiração" value={exhaleMs / 1000} change={(v) => exhale(v * 1000)} />
              {['box', 'custom'].includes(method) && (
                <Range name="Pausa sem ar" min={0} value={emptySeconds} change={empty} />
              )}
            </div>
          )}
          {!solo && (
            <p className="safety">
              Pratique sentado ou deitado, longe da água e nunca ao dirigir. Não force o ritmo nem a retenção.
              Se sentir tontura, pare e respire normalmente.
            </p>
          )}
        </div>
        <aside>
          <Section title={solo ? 'Descanso' : 'Após a respiração'}>
            <div className="choices">
              {!solo && (
                <button
                  type="button"
                  aria-pressed={!hasFinalPhase}
                  onClick={() => {
                    stopPreview();
                    setMeditationSeconds(0);
                  }}
                >
                  Nenhum
                </button>
              )}
              {FINAL_MODES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  aria-pressed={hasFinalPhase && finalMode === m.value}
                  onClick={() => handleFinalModeChange(m.value)}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {hasFinalPhase && (
              <>
                {' '}
                <div className="form-card">
                  <div className="form-card-inner-row">
                    <div>
                      <div className="form-label">Duração</div>
                      <p className="form-hint">
                        {meditationSeconds === UNLIMITED_MEDITATION
                          ? 'Fique o quanto quiser e toque em “Concluir”'
                          : 'Tempo de descanso'}
                      </p>
                    </div>
                    <Stepper
                      small
                      wide
                      value={meditationLabel(meditationSeconds)}
                      onDec={() => stepMeditation(-1)}
                      onInc={() => stepMeditation(1)}
                      decDisabled={meditationSeconds <= 60}
                      incDisabled={
                        meditationSeconds === UNLIMITED_MEDITATION ||
                        (finalMode === 'powernap' && meditationSeconds >= 3600)
                      }
                      label="duração final"
                    />
                  </div>

                  <div className="quick-chips" role="group" aria-label="Atalhos de duração final">
                    {QUICK_FINAL_DURATIONS.filter(
                      (q) => q.seconds !== 0 && (finalMode !== 'powernap' || q.seconds > 0),
                    ).map((q) => (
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

                  <p className="form-hint">{FINAL_MODES.find((m) => m.value === finalMode)?.hint}</p>

                  {finalMode === 'powernap' && (
                    <p className="form-hint">
                      Mantenha a aba aberta. O navegador pode suspender o despertar em segundo plano.
                    </p>
                  )}
                  {finalMode === 'meditation' && (
                    <>
                      <Switch
                        title="Ritmo visual"
                        sub="Acompanhe o círculo ou respire livremente"
                        checked={medPace > 0}
                        onChange={(on) => pace(on ? 5 : 0)}
                      />
                      {medPace > 0 && (
                        <Range
                          name="Inspirar e expirar, cada fase"
                          min={3}
                          max={8}
                          step={1}
                          value={medPace}
                          change={pace}
                        />
                      )}
                    </>
                  )}
                  <details>
                    <summary>Áudio do descanso</summary>
                    <div className="sub-card-group">
                      <div className="form-label form-label-sub">Ambiente do descanso</div>
                      <div className="sound-grid">
                        {FINAL_SOUNDSCAPES.filter((s) => !solo || s.value !== 'same').map((s) => (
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

                      <div className="form-label form-label-sub">Camada sonora</div>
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
                  </details>
                </div>
              </>
            )}
          </Section>
          <details className="audio">
            <summary>Áudio e guia</summary>
            <div className="form-card">
              <div className="form-label">
                Voz guiada
                <button
                  type="button"
                  className="preview-pill"
                  onClick={() => runPreview('voice-preview', 5200, () => void previewVoice())}
                >
                  {playingPreview === 'voice-preview' ? 'Parar' : 'Ouvir guia'}
                </button>
              </div>
              <div className="mode-toggle">
                {VOICE_MODES.map((m) => (
                  <button
                    type="button"
                    key={m.value}
                    aria-pressed={voice === m.value}
                    className={'mode-btn' + (voice === m.value ? ' active' : '')}
                    onClick={() => setVoice(m.value)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <p className="form-hint">Comandos em português. A contagem falada tem controle próprio.</p>
            </div>
            {!solo && (
              <>
                <div className="form-card">
                  <div className="form-label">
                    <span>Sons de inspiração e expiração</span>
                    {breathGuide === 'breath' && (
                      <button
                        type="button"
                        className="preview-pill"
                        onClick={() =>
                          runPreview(
                            'guide',
                            breathPaceMs + exhaleMs + 250,
                            () =>
                              void previewBreathGuide(
                                breathPaceMs / 1000,
                                exhaleMs / 1000,
                                wim ? WIM_TURN : 0,
                              ),
                          )
                        }
                      >
                        {playingPreview === 'guide' ? 'Parar' : 'Ouvir'}
                      </button>
                    )}
                  </div>
                  <div className="mode-toggle" role="group" aria-label="Sopros">
                    {(['breath', 'off'] as const).map((v) => (
                      <button
                        key={v}
                        type="button"
                        className={'mode-btn' + (v === breathGuide ? ' active' : '')}
                        aria-pressed={breathGuide === v}
                        onClick={() => {
                          stopPreview();
                          clearPreviewUi();
                          setBreathGuide(v);
                        }}
                      >
                        {v === 'breath' ? 'Sim' : 'Não'}
                      </button>
                    ))}
                  </div>
                  <div className="card-divider" />

                  <div className="form-label">
                    <span>Marcos de contagem</span>
                    {milestoneInterval !== 0 && (
                      <button
                        type="button"
                        className={`preview-pill${playingPreview?.startsWith('mile-') ? ' playing' : ''}`}
                        onClick={() =>
                          runPreview(`mile-${milestoneStyle}`, 1800, () => previewMilestone(milestoneStyle))
                        }
                      >
                        <IconPlayPreview />
                        {playingPreview?.startsWith('mile-') ? 'Parar' : 'Ouvir (20)'}
                      </button>
                    )}
                  </div>
                  <div
                    className="mode-toggle"
                    role="radiogroup"
                    aria-label="Frequência dos marcos de contagem"
                  >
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
                      <p className="form-hint">
                        {MILESTONE_STYLES.find((s) => s.value === milestoneStyle)?.hint}
                      </p>
                    </>
                  ) : (
                    <p className="form-hint">
                      Sinaliza a contagem para você não se perder de olhos fechados.
                    </p>
                  )}
                </div>
              </>
            )}
            <div className="form-card">
              {!solo && (
                <>
                  {' '}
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
                </>
              )}{' '}
              {(soundscape !== 'none' ||
                (hasFinalPhase && (finalSoundscape !== 'none' || napAudio !== 'none'))) && (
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

            {!solo && (
              <>
                {' '}
                <details className="form-card details-card">
                  <summary className="details-summary">
                    <span className="details-title">Bipes e sensações</span>
                    <span className="details-meta">{extrasSummary.join(' · ')}</span>
                  </summary>
                  <div className="details-body">
                    <div className="switch-list-inner">
                      <Switch
                        checked={countdownCues}
                        onChange={setCountdownCues}
                        title="Contagem sonora"
                        sub="bipes nos 3 últimos segundos de cada fase"
                      />
                      {canVibrate && (
                        <Switch
                          checked={haptics}
                          onChange={setHaptics}
                          title="Vibração"
                          sub="sinaliza as trocas de fase"
                        />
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
              </>
            )}
          </details>
          <Library config={config} history={history} load={restore} />
          {!solo && <Cycle config={config} />}
        </aside>
        <div className="start-bar">
          <div className="overview">
            <small>Sua sessão</small>
            <strong>{label(config)}</strong>
          </div>
          <button type="submit" className="btn-primary start-btn" disabled={loading}>
            {loading ? 'Preparando…' : 'Começar'}
            {!loading && (
              <span className="start-duration">
                {estimateIsApprox && meditationSeconds !== -1 ? '≈ ' : ''}
                {meditationSeconds === -1 ? 'Livre' : formatDuration(estimate)}
              </span>
            )}
          </button>
        </div>
      </form>
    </main>
  );
}
function Cycle({ config: c }: { config: ExerciseConfig }) {
  const phases: [string, number, number][] = [
    ['Inspire', c.breathPaceMs / 1000, c.method === 'sigh' ? 22 : 10],
    ['Complete', c.method === 'sigh' ? (c.secondInhale ?? 1) : 0, 10],
    ['Segure', c.fullSeconds ?? 0, 10],
    ['Expire', (c.exhaleMs ?? c.breathPaceMs) / 1000, 77],
    ['Aguarde', c.emptySeconds ?? 0, 77],
  ];
  const active = phases.filter(([, s]) => s > 0);
  const duration = active.reduce((n, [, s]) => n + s, 0);
  const points = [[0, 77]];
  for (const [, s, y] of active) points.push([points[points.length - 1][0] + (s * 336) / duration, y]);
  const line = points
    .slice(1)
    .map(([x, y], i) => {
      const [a, b] = points[i],
        mid = (a + x) / 2;
      return 'C' + [mid, b, mid, y, x, y].join(' ');
    })
    .join(' ');
  return (
    <section className="cycle">
      <div>
        Um ciclo{' '}
        <strong>{(duration + (c.method === 'wim' ? 2 * WIM_TURN : 0)).toLocaleString('pt-BR')} s</strong>
      </div>
      <svg viewBox="-2 0 340 89" aria-hidden="true">
        <defs>
          <linearGradient id="wash" x2="0" y2="1">
            <stop stopColor="currentColor" stopOpacity=".26" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path fill="url(#wash)" d={'M0 77' + line + 'V88H0Z'} />
        <path stroke="currentColor" strokeWidth="2" fill="none" d={'M0 77' + line} />
        {points.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="2" fill="currentColor" />
        ))}
      </svg>
      <div>
        {active.map(([name, s]) => (
          <span key={name}>
            {name}
            <b>{s.toLocaleString('pt-BR')} s</b>
          </span>
        ))}
      </div>
    </section>
  );
}
const paths: Record<Method, string> = {
  wim: 'M2 20Q9 -12 16 20Q23 -12 30 20Q37 -12 44 20H62',
  box: 'M2 20L16 4H32L46 20H62',
  four: 'M2 20L16 4H37L62 20',
  coherent: 'M2 18C21 18 14 5 32 5S43 18 62 18',
  long: 'M2 20Q12 -6 25 7T62 20',
  sigh: 'M2 20L14 8L20 11L29 3Q39 18 62 20',
  custom: 'M2 17L16 6H25L38 19L50 10L62 17',
  none: 'M4 12H60',
};
function Range({
  name,
  value,
  change,
  min = 1,
  max = 12,
  step = 1,
  unit = ' s',
}: {
  name: string;
  value: number;
  change: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}) {
  return (
    <label className="timing">
      <span>
        {name}
        <b>
          {value.toLocaleString('pt-BR')}
          {unit}
        </b>
      </span>
      <input
        className="slider"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={fillStyle(value, min, max)}
        onChange={(e) => change(+e.target.value)}
      />
    </label>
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
      <button
        type="button"
        className="stepper-btn"
        onClick={onDec}
        disabled={decDisabled}
        aria-label={`Diminuir ${label}`}
      >
        −
      </button>
      <span className={`stepper-value${wide ? ' wide' : ''}`} aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        className="stepper-btn"
        onClick={onInc}
        disabled={incDisabled}
        aria-label={`Aumentar ${label}`}
      >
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
