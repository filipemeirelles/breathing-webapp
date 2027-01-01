import { title, type Method } from '../methods';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type {
  ExerciseConfig,
  ExerciseState,
  MindfulnessCue,
  NapAudioMode,
  Phase,
  SessionResult,
  Soundscape,
} from '../types';
import { UNLIMITED_MEDITATION } from '../types';
import BreathingCircle from '../components/BreathingCircle';
import { formatClock, formatDuration } from '../format';
import { BreathEngine, type EngineEvent } from '../engine/breathEngine';
import {
  audioTime,
  interruptGuide,
  getAudioSink,
  onAudioStateChange,
  setAmbienceVolume,
  setBreathGuide,
  setMindfulnessVolume,
  setMuted,
  startBackground,
  stopBackground,
  stopMindfulnessAudio,
} from '../audio';
import { acquireWakeLock, releaseWakeLock } from '../wakeLock';
import { vibrateForPhase } from '../haptics';
import { saveConfig } from '../storage';
import {
  IconClock,
  IconClockOff,
  IconExitFullscreen,
  IconFullscreen,
  IconMuted,
  IconPause,
  IconPlay,
  IconSound,
  IconUndo,
} from '../components/Icons';
import {
  finalModeLabel,
  getMindfulnessCuesUi,
  getWimFourCycles,
  hydrateConfig,
  resolveActiveCue,
} from '../components/mindfulnessUi';
import './Exercise.css';

interface LocalExerciseState extends ExerciseState {
  segmentMethod?: Method;
}

type Action =
  | {
      type: 'SEGMENT';
      phase: Phase;
      round: number;
      breath: number;
      seconds: number;
      start: number;
      duration: number;
      method?: Method;
    }
  | { type: 'TICK'; seconds: number }
  | { type: 'SET_PAUSED'; paused: boolean };

function reducer(state: LocalExerciseState, action: Action): LocalExerciseState {
  if (action.type === 'SEGMENT') {
    return {
      ...state,
      phase: action.phase,
      currentRound: action.round,
      currentBreath: action.breath,
      seconds: action.seconds,
      segmentStart: action.start,
      segmentDuration: action.duration,
      segmentMethod: action.method,
    };
  }
  if (action.type === 'TICK') {
    return { ...state, seconds: action.seconds };
  }
  if (action.type === 'SET_PAUSED') {
    return { ...state, paused: action.paused };
  }
  return state;
}

function makeInitialState(config: ExerciseConfig): LocalExerciseState {
  return {
    config,
    currentRound: 0,
    // Sem preparo, a primeira inspiração já é a respiração 1 (evita um "0").
    currentBreath: config.prepSeconds > 0 ? 0 : 1,
    phase: config.prepSeconds > 0 ? 'PREPARE' : config.method === 'none' ? 'MEDITATION' : 'BREATHING_INHALE',
    seconds: config.prepSeconds > 0 ? config.prepSeconds : config.meditationSeconds > 0 ? config.meditationSeconds : 0,
    segmentStart: 0,
    segmentDuration:
      config.prepSeconds > 0
        ? config.prepSeconds
        : config.method === 'none' && config.meditationSeconds > 0
          ? config.meditationSeconds
          : 0,
    paused: false,
    segmentMethod: config.method,
  };
}

const PHASE_BADGES: Record<Phase, string> = {
  PREPARE: 'Prepare-se',
  BREATHING_INHALE: 'Respiração',
  BREATHING_EXHALE: 'Respiração',
  HOLD_FULL: 'Pausa',
  HOLD_EMPTY: 'Pausa',
  TOP_UP: 'Inspiração',
  APNEA: 'Retenção',
  RECOVERY_HOLD: 'Recuperação',
  RECOVERY_RELEASE: 'Recuperação',
  MEDITATION: 'Meditação livre',
  ALL_COMPLETE: '',
};

const SOUNDSCAPE_LABELS: Record<Soundscape, string> = {
  breeze: 'Brisa',
  ocean: 'Oceano',
  rain: 'Chuva',
  drone: 'Ressonância',
  cocoon: 'Casulo',
  pink: 'Ruído rosa',
  brown: 'Ruído marrom',
  none: 'Silêncio',
};

const NAP_AUDIO_LABELS: Record<NapAudioMode, string> = {
  none: '',
  binaural_nap: 'Binaural Cochilo',
  bilateral: 'Bilateral (EMDR)',
  binaural_bilateral: 'Binaural + Bilateral',
  isochronic: 'Isocrônico',
};

/** Tom de cor do fundo/orbe por fase (ver :root[data-tone] em index.css). */
const PHASE_TONES: Record<Phase, string> = {
  PREPARE: 'breath',
  BREATHING_INHALE: 'breath',
  BREATHING_EXHALE: 'breath',
  HOLD_FULL: 'hold',
  HOLD_EMPTY: 'hold',
  TOP_UP: 'breath',
  APNEA: 'hold',
  RECOVERY_HOLD: 'recover',
  RECOVERY_RELEASE: 'recover',
  MEDITATION: 'meditate',
  ALL_COMPLETE: 'meditate',
};

/** Texto do botão "Voltar": na recuperação ele desfaz o fim da apneia. */
const RESTART_LABELS: Partial<Record<Phase, string>> = {
  PREPARE: 'Recomeçar o preparo',
  BREATHING_INHALE: 'Recomeçar as respirações',
  BREATHING_EXHALE: 'Recomeçar as respirações',
  HOLD_FULL: 'Recomeçar os ciclos',
  HOLD_EMPTY: 'Recomeçar os ciclos',
  TOP_UP: 'Recomeçar os ciclos',
  APNEA: 'Recomeçar a retenção',
  RECOVERY_HOLD: 'Voltar para a retenção',
  RECOVERY_RELEASE: 'Recomeçar a recuperação',
  MEDITATION: 'Recomeçar a meditação',
};
const RESTART_LABEL_DEFAULT = 'Voltar ao início desta etapa';

interface Props {
  config: ExerciseConfig;
  onComplete: (result: SessionResult) => void;
}

export default function Exercise({ config: rawConfig, onComplete }: Props) {
  const config = useMemo(() => hydrateConfig(rawConfig), [rawConfig]);
  const sessionConfigRef = useRef<ExerciseConfig>({ ...config });
  const [state, dispatch] = useReducer(reducer, config, makeInitialState);
  const [immersive, setImmersive] = useState(false);
  const [hideClock, setHideClock] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement),
  );
  const [muted, setMutedState] = useState(false);
  const [volume, setVolume] = useState(config.ambienceVolume);
  const [mindfulnessVoice, setMindfulnessVoiceState] = useState(config.mindfulnessVoice);
  const [mindfulnessText, setMindfulnessTextState] = useState(config.mindfulnessText);
  const [mindfulnessVolume, setMindfulnessVolumeState] = useState(config.mindfulnessVolume);
  const [mindfulnessBell, setMindfulnessBellState] = useState(config.mindfulnessBell);
  const [elapsed, setElapsed] = useState(0);
  const [phaseElapsed, setPhaseElapsed] = useState(0);
  const [engineCueState, setEngineCueState] = useState<{
    cue: MindfulnessCue | null;
    audioFallback: boolean;
    received: boolean;
  }>({ cue: null, audioFallback: false, received: false });
  const [confirm, setConfirm] = useState<'session' | 'end' | null>(null);
  const engineRef = useRef<BreathEngine | null>(null);
  const onCompleteRef = useRef(onComplete);
  const segmentMetaRef = useRef({
    phase: state.phase,
    start: state.segmentStart,
    duration: state.segmentDuration,
  });

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const { phase, currentRound, currentBreath, seconds, segmentDuration, paused } = state;

  const fullscreenSupported =
    typeof document !== 'undefined' &&
    Boolean(document.fullscreenEnabled) &&
    typeof document.documentElement?.requestFullscreen === 'function';

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onFullscreenChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  useEffect(() => {
    const engine = new BreathEngine(getAudioSink(), sessionConfigRef.current);
    engineRef.current = engine;

    const syncPhaseElapsed = (stageElapsedFromEngine?: number, fallbackSeconds?: number) => {
      const meta = segmentMetaRef.current;
      if (meta.phase !== 'MEDITATION') return;
      if (meta.start > 0) {
        const raw = Math.max(0, audioTime() - meta.start);
        const clamped = Number.isFinite(meta.duration) ? Math.min(meta.duration, raw) : raw;
        setPhaseElapsed(clamped);
      } else if (stageElapsedFromEngine !== undefined) {
        setPhaseElapsed(Math.max(0, stageElapsedFromEngine));
      } else if (fallbackSeconds !== undefined && Number.isFinite(meta.duration)) {
        setPhaseElapsed(Math.max(0, meta.duration - fallbackSeconds));
      }
    };

    engine.onEvent((e: EngineEvent) => {
      if (e.type === 'complete') {
        const snapshot: ExerciseConfig = hydrateConfig({ ...sessionConfigRef.current });
        onCompleteRef.current({
          rounds: e.roundsCompleted,
          method: snapshot.method ?? 'wim',
          finalMode: snapshot.finalMode,
          config: snapshot,
          totalSeconds: e.elapsedSeconds,
          retentionSeconds: e.retentionSeconds,
          meditationSeconds: e.meditationSeconds,
          enteredFourPhase: e.enteredFourPhase,
          enteredFinalPhase: e.enteredFinalPhase,
          date: new Date().toISOString(),
        });
      } else if (e.type === 'segment') {
        if (sessionConfigRef.current.haptics) vibrateForPhase(e.phase);
        segmentMetaRef.current = { phase: e.phase, start: e.start, duration: e.duration };
        if (e.phase === 'MEDITATION') {
          setPhaseElapsed(0);
        } else {
          setEngineCueState({ cue: null, audioFallback: false, received: false });
        }
        dispatch({
          type: 'SEGMENT',
          phase: e.phase,
          round: e.round,
          breath: e.breath,
          seconds: e.seconds,
          start: e.start,
          duration: e.duration,
          method: e.method,
        });
      } else if (e.type === 'mindfulness') {
        setEngineCueState({
          cue: e.cue,
          audioFallback: e.audioFallback,
          received: e.cue !== null,
        });
      } else if (e.type === 'tick') {
        syncPhaseElapsed(e.stageElapsedSeconds, e.seconds);
        dispatch({ type: 'TICK', seconds: e.seconds });
      }
    });

    const unsubscribe = onAudioStateChange((audioState) => {
      if ((audioState === 'suspended' || audioState === 'interrupted') && !engine.isPaused()) {
        void engine.pause();
        dispatch({ type: 'SET_PAUSED', paused: true });
      }
    });

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !engine.isPaused()) {
        setElapsed(engine.elapsedSeconds());
        syncPhaseElapsed();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    setMuted(false);
    setBreathGuide(sessionConfigRef.current.breathGuide);
    setMindfulnessVolume(sessionConfigRef.current.mindfulnessVolume);
    startBackground(
      sessionConfigRef.current.method === 'none' ? 'none' : sessionConfigRef.current.soundscape,
      sessionConfigRef.current.method !== 'none' && sessionConfigRef.current.binaural,
      sessionConfigRef.current.ambienceVolume,
    );
    engine.start();
    const clock = window.setInterval(() => {
      setElapsed(engine.elapsedSeconds());
      if (!engine.isPaused()) syncPhaseElapsed();
    }, 150);
    void acquireWakeLock();

    return () => {
      clearInterval(clock);
      document.removeEventListener('visibilitychange', onVisibility);
      unsubscribe();
      engine.stop();
      stopBackground();
      releaseWakeLock();
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
    };
  }, []);

  // Cor do fundo acompanha a fase
  useEffect(() => {
    document.documentElement.dataset.tone = PHASE_TONES[phase];
  }, [phase]);
  useEffect(
    () => () => {
      delete document.documentElement.dataset.tone;
    },
    [],
  );

  const isPowerNap = phase === 'MEDITATION' && config.finalMode === 'powernap';
  const isMindfulness = phase === 'MEDITATION' && config.finalMode === 'mindfulness';
  const isWaking = isPowerNap && Number.isFinite(segmentDuration) && segmentDuration >= 30 && seconds <= 28;
  const dimForNap = isPowerNap && !isWaking && !paused;

  const mindfulnessCues = useMemo(
    () =>
      isMindfulness && Number.isFinite(segmentDuration) && segmentDuration > 0
        ? getMindfulnessCuesUi(segmentDuration, config.mindfulnessFrequency)
        : [],
    [isMindfulness, segmentDuration, config.mindfulnessFrequency],
  );

  const activeMindfulnessCue = useMemo(() => {
    if (!isMindfulness) return null;
    if (engineCueState.received && engineCueState.cue) return engineCueState.cue;
    return resolveActiveCue(mindfulnessCues, phaseElapsed);
  }, [isMindfulness, engineCueState, mindfulnessCues, phaseElapsed]);

  const bothMindfulnessGuidesOff = isMindfulness && !mindfulnessVoice && !mindfulnessText;
  const mindfulnessFallbackNotice =
    isMindfulness && !mindfulnessText && mindfulnessVoice && engineCueState.audioFallback;
  const showMindfulnessText = isMindfulness && (mindfulnessText || mindfulnessFallbackNotice);

  const wimFourCycles = getWimFourCycles(config);
  const final = phase === 'MEDITATION';
  const activeMethod: Method | undefined = final ? undefined : (state.segmentMethod ?? config.method);
  const isIntermediateFour =
    !final && phase !== 'PREPARE' && activeMethod === 'four' && (!config.method || config.method === 'wim');
  const activeWim = !final && (!activeMethod || activeMethod === 'wim');

  const showBreatheButton = phase === 'APNEA' && activeWim;
  const showFinishMeditation = phase === 'MEDITATION' && config.meditationSeconds === UNLIMITED_MEDITATION;
  const hasAnyAmbience =
    config.soundscape !== 'none' ||
    config.binaural ||
    (config.meditationSeconds !== 0 &&
      (config.finalSoundscape !== 'none' || (config.finalMode !== 'mindfulness' && config.napAudio !== 'none')));
  const phaseBadge = isPowerNap
    ? 'Power Nap'
    : isMindfulness
      ? (activeMindfulnessCue?.stage ?? 'Mindfulness guiado')
      : PHASE_BADGES[phase];
  const restartLabel = isPowerNap
    ? 'Recomeçar o power nap'
    : isMindfulness
      ? 'Recomeçar o mindfulness'
      : isIntermediateFour
        ? 'Recomeçar o 4-7-8'
        : (RESTART_LABELS[phase] ?? RESTART_LABEL_DEFAULT);

  function persistLiveConfig(patch: Partial<ExerciseConfig>) {
    Object.assign(sessionConfigRef.current, patch);
    saveConfig(hydrateConfig({ ...sessionConfigRef.current }));
  }

  function toggleMute() {
    const next = !muted;
    setMutedState(next);
    setMuted(next);
  }

  function toggleFullscreen() {
    if (!fullscreenSupported) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void document.documentElement.requestFullscreen().catch(() => undefined);
    }
  }

  const finalName = finalModeLabel(config.finalMode);
  const methodName = final || config.method === 'none' ? finalName : title(activeMethod);
  const canSkip = !final && config.method !== 'none' && config.meditationSeconds !== 0;
  const showRoundStat = !final && !isIntermediateFour && (activeWim || config.rounds > 1);
  const stageTotalBreaths = isIntermediateFour
    ? Math.max(wimFourCycles, currentBreath, 1)
    : config.breathsPerRound;
  const showCount = currentBreath > 0 && !final && phase !== 'PREPARE';
  const counter = showCount ? currentBreath + ' / ' + stageTotalBreaths : formatClock(seconds);
  const counterTitle =
    phase === 'APNEA'
      ? 'Retenção'
      : phase === 'RECOVERY_HOLD'
        ? 'Recuperação'
        : phase === 'RECOVERY_RELEASE'
          ? 'Soltar'
          : showCount
            ? activeWim
              ? 'Respiração'
              : 'Ciclo'
            : phase === 'PREPARE'
              ? 'Preparo'
              : Number.isFinite(segmentDuration)
                ? 'Restante'
                : 'Tempo livre';

  function navigate(target: 'session' | 'round' | 'final' | 'phase') {
    const engine = engineRef.current;
    if (!engine) return;
    interruptGuide();
    if (target === 'session') {
      stopBackground();
      startBackground(
        config.method === 'none' ? 'none' : config.soundscape,
        config.method !== 'none' && config.binaural,
        volume,
      );
      setElapsed(0);
    }
    if (target === 'phase' || target === 'final' || target === 'session') {
      setPhaseElapsed(0);
      setEngineCueState({ cue: null, audioFallback: false, received: false });
    }
    if (target === 'phase') engine.restartCurrentPhase();
    else engine.navigate(target);
    handlePauseToggle();
  }

  function handlePauseToggle() {
    setConfirm(null);
    const engine = engineRef.current;
    if (!engine) return;
    if (paused) {
      void engine.resume();
      dispatch({ type: 'SET_PAUSED', paused: false });
    } else {
      void engine.pause();
      dispatch({ type: 'SET_PAUSED', paused: true });
    }
  }

  function handleFinishEarly() {
    const engine = engineRef.current;
    if (!engine) return;
    interruptGuide();
    void engine.resume();
    engine.finishEarly();
  }

  function handleBreathe() {
    engineRef.current?.endRetentionNow();
  }

  function handleVolume(v: number) {
    setVolume(v);
    setAmbienceVolume(v);
    persistLiveConfig({ ambienceVolume: v });
  }

  function handleMindfulnessVolume(v: number) {
    setMindfulnessVolumeState(v);
    setMindfulnessVolume(v);
    persistLiveConfig({ mindfulnessVolume: v });
  }

  function handleMindfulnessVoiceToggle(next: boolean) {
    setMindfulnessVoiceState(next);
    if (!next) {
      stopMindfulnessAudio();
      setMindfulnessVolume(0);
    } else {
      setMindfulnessVolume(mindfulnessVolume);
    }
    persistLiveConfig({ mindfulnessVoice: next });
  }

  function handleMindfulnessTextToggle(next: boolean) {
    setMindfulnessTextState(next);
    persistLiveConfig({ mindfulnessText: next });
  }

  function handleMindfulnessBellToggle(next: boolean) {
    setMindfulnessBellState(next);
    persistLiveConfig({ mindfulnessBell: next });
    engineRef.current?.setMindfulnessBell(next);
  }

  // Teclado: Espaço/Enter respira na retenção livre; Espaço pausa; M silencia; F tela cheia; R relógio.
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    keyHandlerRef.current = (e: KeyboardEvent) => {
      if (e.repeat || e.target instanceof HTMLInputElement) return;
      if (e.key === ' ' || e.key === 'Enter') {
        if (e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        if (showBreatheButton && !paused) handleBreathe();
        else if (e.key === ' ') handlePauseToggle();
      } else if (e.key === 'Escape') {
        if (confirm) setConfirm(null);
        else handlePauseToggle();
      } else if (e.key === 'm' || e.key === 'M') {
        toggleMute();
      } else if ((e.key === 'f' || e.key === 'F') && fullscreenSupported && !paused) {
        e.preventDefault();
        toggleFullscreen();
      } else if ((e.key === 'r' || e.key === 'R') && final && !paused) {
        e.preventDefault();
        setHideClock((v) => !v);
      }
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Contexto discreto no rodapé para orientar o praticante sem poluir
  const isBreathing = phase === 'BREATHING_INHALE' || phase === 'BREATHING_EXHALE';
  let upNext = '';
  if (isIntermediateFour) {
    if (phase === 'HOLD_FULL' || phase === 'HOLD_EMPTY') {
      upNext = `Segure · ${formatClock(seconds)} · Depois: ${finalName}`;
    } else {
      upNext =
        config.meditationSeconds > 0
          ? `4-7-8 · Depois: ${finalName} de ${formatDuration(config.meditationSeconds)}`
          : `4-7-8 · Depois: ${finalName}`;
    }
  } else if (activeMethod && activeMethod !== 'wim' && phase !== 'MEDITATION') {
    upNext = phase === 'HOLD_FULL' || phase === 'HOLD_EMPTY' ? 'Pausa · ' + formatClock(seconds) : '';
  } else if (isBreathing) {
    const apnea =
      config.apneaTimesSeconds[currentRound] ?? config.apneaTimesSeconds[config.apneaTimesSeconds.length - 1];
    upNext =
      config.retentionMode === 'countup'
        ? 'Depois: retenção livre'
        : `Depois: retenção de ${formatDuration(apnea ?? 60)}`;
  } else if (phase === 'APNEA') {
    upNext = `Depois: recuperação de ${config.recoveryHoldSeconds}s`;
  } else if (phase === 'RECOVERY_HOLD' || phase === 'RECOVERY_RELEASE') {
    if (currentRound + 1 < config.rounds) {
      upNext = `Próximo: Round ${currentRound + 2} de ${config.rounds}`;
    } else if (wimFourCycles > 0) {
      upNext = `Depois: 4-7-8 (${wimFourCycles} ${wimFourCycles === 1 ? 'ciclo' : 'ciclos'})`;
    } else if (config.meditationSeconds !== 0) {
      const nextFinalLabel = finalModeLabel(config.finalMode);
      upNext =
        config.meditationSeconds === UNLIMITED_MEDITATION
          ? `Depois: ${nextFinalLabel} livre`
          : `Depois: ${nextFinalLabel} de ${formatDuration(config.meditationSeconds)}`;
    } else {
      upNext = 'Última etapa da sessão';
    }
  } else if (phase === 'MEDITATION') {
    const activeSc = config.finalSoundscape === 'same' ? config.soundscape : config.finalSoundscape;
    const parts: string[] = [];
    if (activeSc !== 'none') parts.push(SOUNDSCAPE_LABELS[activeSc]);
    if (!isMindfulness && config.napAudio !== 'none') parts.push(NAP_AUDIO_LABELS[config.napAudio]);
    if (isMindfulness && mindfulnessBell) parts.push('Sino final');
    upNext = parts.join(' · ');
  }

  return (
    <div
      className={`exercise-page${dimForNap ? ' nap-dim' : ''}${immersive ? ' immersive' : ''}${isMindfulness ? ' is-mindfulness' : ''}${hideClock ? ' clock-hidden' : ''}`}
      data-phase={phase}
      onClick={(event) => {
        if (paused || !(event.target instanceof Element)) return;
        if (event.target.closest('button, input, label, [role="dialog"]')) return;
        setImmersive((active) => !active);
      }}
    >
      <button
        type="button"
        className="immersion-toggle"
        disabled={paused}
        aria-pressed={immersive}
        onClick={() => setImmersive((active) => !active)}
      >
        {immersive ? 'Mostrar controles' : 'Ocultar controles'}
      </button>
      <header className="exercise-header" inert={paused}>
        <div className="practice-title">
          <img src={import.meta.env.BASE_URL + 'favicon.svg'} alt="" width="38" />
          <strong>{methodName}</strong>
        </div>
        <div className="header-right">
          {final && (
            <button
              type="button"
              className={`icon-btn${hideClock ? ' is-active-control' : ''}`}
              onClick={() => setHideClock((v) => !v)}
              title={hideClock ? 'Mostrar relógio (R)' : 'Ocultar relógio (R)'}
              aria-label={hideClock ? 'Mostrar relógio' : 'Ocultar relógio'}
              aria-pressed={hideClock}
            >
              {hideClock ? <IconClockOff /> : <IconClock />}
            </button>
          )}
          {fullscreenSupported && (
            <button
              type="button"
              className={`icon-btn${isFullscreen ? ' is-active-control' : ''}`}
              onClick={toggleFullscreen}
              title={isFullscreen ? 'Sair da tela cheia (F)' : 'Tela cheia (F)'}
              aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
              aria-pressed={isFullscreen}
            >
              {isFullscreen ? <IconExitFullscreen /> : <IconFullscreen />}
            </button>
          )}
          <button
            type="button"
            className={`icon-btn mute-btn${muted ? ' is-muted' : ''}`}
            onClick={toggleMute}
            title={muted ? 'Ativar som (M)' : 'Silenciar (M)'}
            aria-label={muted ? 'Ativar som' : 'Silenciar'}
            aria-pressed={muted}
          >
            {muted ? <IconMuted /> : <IconSound />}
          </button>
          <button
            type="button"
            className="icon-btn mute-btn"
            onClick={handlePauseToggle}
            title={paused ? 'Continuar (Espaço)' : 'Pausar (Espaço)'}
            aria-label={paused ? 'Continuar' : 'Pausar'}
          >
            {paused ? <IconPlay /> : <IconPause />}
          </button>
        </div>
      </header>

      <main className="exercise-main" inert={paused} aria-hidden={paused}>
        <div className="practice-stats" aria-hidden={immersive || hideClock}>
          {showRoundStat && (
            <div>
              <span>Round</span>
              <strong>
                {currentRound + 1} / {config.rounds}
              </strong>
            </div>
          )}
          <div>
            <span>{counterTitle}</span>
            <strong>{counter}</strong>
          </div>
          <div>
            <span>Sessão</span>
            <strong>{formatClock(elapsed)}</strong>
          </div>
        </div>
        <BreathingCircle
          phase={phase}
          seconds={seconds}
          segmentDuration={segmentDuration}
          segmentStart={state.segmentStart}
          method={activeMethod ?? config.method}
          medPace={isMindfulness ? 0 : config.medPace}
          finalMode={config.finalMode}
          paused={paused}
          onTap={showBreatheButton ? handleBreathe : undefined}
          mindfulnessCue={activeMindfulnessCue}
          showMindfulnessText={showMindfulnessText}
          mindfulnessFallbackNotice={mindfulnessFallbackNotice}
          bothGuidesOff={bothMindfulnessGuidesOff}
          hideClock={hideClock}
        />
        {/* Altura reservada: o conteúdo troca sem deslocar o orbe */}
        <div className="action-slot">
          {showBreatheButton ? (
            <button type="button" className="btn-primary breathe-btn" onClick={handleBreathe}>
              Respirar agora
            </button>
          ) : showFinishMeditation && !paused ? (
            <button type="button" className="btn-primary breathe-btn" onClick={handleFinishEarly}>
              Concluir
            </button>
          ) : isMindfulness && !paused ? (
            <div className="mindfulness-action-bar">
              {upNext && <span className="up-next">{upNext}</span>}
              <button
                type="button"
                className="btn-ghost mindfulness-finish-btn"
                onClick={handleFinishEarly}
              >
                Concluir
              </button>
            </div>
          ) : (
            upNext && <span className="up-next">{upNext}</span>
          )}
        </div>
      </main>

      {paused && (
        <div className="pause-overlay" role="dialog" aria-modal="true" aria-labelledby="pause-title">
          <div className="pause-card">
            <h2 className="pause-title" id="pause-title">
              {confirm === 'session'
                ? 'Reiniciar do zero?'
                : confirm === 'end'
                  ? 'Encerrar a sessão?'
                  : 'Sessão pausada'}
            </h2>
            <p className="pause-sub">
              {methodName} · {formatClock(elapsed)}
              <br />
              {showRoundStat && 'Round ' + (currentRound + 1) + ' de ' + config.rounds + ' · '}
              {showCount ? counterTitle + ' ' + counter : phaseBadge + (hideClock ? '' : ' · ' + counter)}
            </p>
            {confirm ? (
              <>
                <p className="pause-note">
                  {confirm === 'session'
                    ? 'O progresso desta sessão será descartado. As sessões anteriores serão mantidas.'
                    : 'O tempo praticado até aqui será salvo no histórico.'}
                </p>
                <button
                  type="button"
                  className="btn-primary breathe-btn"
                  onClick={() => (confirm === 'session' ? navigate('session') : handleFinishEarly())}
                >
                  {confirm === 'session' ? 'Reiniciar agora' : 'Encerrar e salvar'}
                </button>
                <button type="button" className="btn-ghost" autoFocus onClick={() => setConfirm(null)}>
                  Voltar à pausa
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn-primary breathe-btn" onClick={handlePauseToggle} autoFocus>
                  <IconPlay /> Continuar
                </button>
                {phase !== 'PREPARE' && (
                  <>
                    {(final ||
                      isIntermediateFour ||
                      phase === 'APNEA' ||
                      phase === 'RECOVERY_HOLD' ||
                      phase === 'RECOVERY_RELEASE') && (
                      <button type="button" className="btn-ghost" onClick={() => navigate('phase')}>
                        {phase === 'RECOVERY_RELEASE' ? 'Repetir a expiração' : restartLabel}
                      </button>
                    )}
                    {!final && !isIntermediateFour && (
                      <button type="button" className="btn-ghost" onClick={() => navigate('round')}>
                        <IconUndo />
                        {activeWim || config.rounds > 1
                          ? 'Recomeçar o round ' + (currentRound + 1)
                          : 'Recomeçar os ciclos'}
                      </button>
                    )}
                  </>
                )}
                {canSkip && (
                  <button type="button" className="btn-ghost jump" onClick={() => navigate('final')}>
                    Ir para{' '}
                    {config.finalMode === 'powernap'
                      ? 'o Power Nap'
                      : config.finalMode === 'mindfulness'
                        ? 'o mindfulness guiado'
                        : 'a meditação'}{' '}
                    <span aria-hidden="true">→</span>
                  </button>
                )}
                <button type="button" className="btn-ghost" onClick={() => setConfirm('session')}>
                  Reiniciar a sessão
                </button>

                {isMindfulness && (
                  <div className="pause-mindfulness-controls">
                    <div className="pause-toggle-grid" role="group" aria-label="Controles do mindfulness">
                      <button
                        type="button"
                        className={`pause-chip${mindfulnessVoice ? ' active' : ''}`}
                        aria-pressed={mindfulnessVoice}
                        onClick={() => handleMindfulnessVoiceToggle(!mindfulnessVoice)}
                      >
                        Voz {mindfulnessVoice ? 'ligada' : 'desligada'}
                      </button>
                      <button
                        type="button"
                        className={`pause-chip${mindfulnessText ? ' active' : ''}`}
                        aria-pressed={mindfulnessText}
                        onClick={() => handleMindfulnessTextToggle(!mindfulnessText)}
                      >
                        Texto {mindfulnessText ? 'ligado' : 'desligado'}
                      </button>
                      <button
                        type="button"
                        className={`pause-chip${mindfulnessBell ? ' active' : ''}`}
                        aria-pressed={mindfulnessBell}
                        onClick={() => handleMindfulnessBellToggle(!mindfulnessBell)}
                      >
                        Sino final {mindfulnessBell ? 'sim' : 'não'}
                      </button>
                      <button
                        type="button"
                        className={`pause-chip${!hideClock ? ' active' : ''}`}
                        aria-pressed={!hideClock}
                        onClick={() => setHideClock((v) => !v)}
                      >
                        Relógio {hideClock ? 'oculto' : 'visível'}
                      </button>
                    </div>
                    {!mindfulnessVoice && !mindfulnessText && (
                      <p className="pause-warning" role="status">
                        Voz e texto estão desligados. A prática seguirá em silêncio guiado pelo ponto de atenção.
                      </p>
                    )}
                    {mindfulnessVoice && (
                      <label className="pause-volume">
                        <span className="pause-volume-head">
                          <span>Volume da voz</span>
                          <span className="pause-volume-val">{Math.round(mindfulnessVolume * 100)}%</span>
                        </span>
                        <input
                          type="range"
                          className="slider"
                          min={0}
                          max={1}
                          step={0.05}
                          value={mindfulnessVolume}
                          style={{ '--fill': `${mindfulnessVolume * 100}%` } as CSSProperties}
                          onChange={(e) => handleMindfulnessVolume(Number(e.target.value))}
                          aria-label="Volume da voz do mindfulness"
                        />
                      </label>
                    )}
                  </div>
                )}

                {hasAnyAmbience && (
                  <label className="pause-volume">
                    <span className="pause-volume-head">
                      <span>Som de fundo</span>
                      <span className="pause-volume-val">{Math.round(volume * 100)}%</span>
                    </span>
                    <input
                      type="range"
                      className="slider"
                      min={0}
                      max={1}
                      step={0.05}
                      value={volume}
                      style={{ '--fill': `${volume * 100}%` } as CSSProperties}
                      onChange={(e) => handleVolume(Number(e.target.value))}
                      aria-label="Volume do som de fundo"
                    />
                  </label>
                )}
                <button type="button" className="finish-btn" onClick={() => setConfirm('end')}>
                  Encerrar sessão
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
