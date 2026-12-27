import { title } from '../methods';
import { useEffect, useReducer, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { ExerciseConfig, ExerciseState, NapAudioMode, Phase, SessionResult, Soundscape } from '../types';
import { UNLIMITED_MEDITATION } from '../types';
import BreathingCircle from '../components/BreathingCircle';
import { formatClock } from '../format';
import { BreathEngine, type EngineEvent } from '../engine/breathEngine';
import {
  interruptGuide,
  getAudioSink,
  onAudioStateChange,
  setAmbienceVolume,
  setBreathGuide,
  setMuted,
  startBackground,
  stopBackground,
} from '../audio';
import { acquireWakeLock, releaseWakeLock } from '../wakeLock';
import { vibrateForPhase } from '../haptics';
import { formatDuration } from '../format';
import { saveConfig } from '../storage';
import { IconPause, IconPlay, IconSound, IconMuted, IconUndo } from '../components/Icons';
import './Exercise.css';

type Action =
  | {
      type: 'SEGMENT';
      phase: Phase;
      round: number;
      breath: number;
      seconds: number;
      start: number;
      duration: number;
    }
  | { type: 'TICK'; seconds: number }
  | { type: 'SET_PAUSED'; paused: boolean };

function reducer(state: ExerciseState, action: Action): ExerciseState {
  if (action.type === 'SEGMENT') {
    return {
      ...state,
      phase: action.phase,
      currentRound: action.round,
      currentBreath: action.breath,
      seconds: action.seconds,
      segmentStart: action.start,
      segmentDuration: action.duration,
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

function makeInitialState(config: ExerciseConfig): ExerciseState {
  return {
    config,
    currentRound: 0,
    // Sem preparo, a primeira inspiração já é a respiração 1 (evita um "0").
    currentBreath: config.prepSeconds > 0 ? 0 : 1,
    phase: config.prepSeconds > 0 ? 'PREPARE' : 'BREATHING_INHALE',
    seconds: config.prepSeconds,
    segmentStart: 0,
    segmentDuration: config.prepSeconds,
    paused: false,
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
  MEDITATION: 'Meditação',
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

export default function Exercise({ config, onComplete }: Props) {
  const [state, dispatch] = useReducer(reducer, config, makeInitialState);
  const [immersive, setImmersive] = useState(false);
  const [muted, setMutedState] = useState(false);
  const [volume, setVolume] = useState(config.ambienceVolume);
  const [elapsed, setElapsed] = useState(0);
  const [confirm, setConfirm] = useState<'session' | 'end' | null>(null);
  const engineRef = useRef<BreathEngine | null>(null);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const { phase, currentRound, currentBreath, seconds, segmentDuration, paused } = state;

  useEffect(() => {
    const engine = new BreathEngine(getAudioSink(), config);
    engineRef.current = engine;
    engine.onEvent((e: EngineEvent) => {
      if (e.type === 'complete') {
        onCompleteRef.current({
          rounds: e.roundsCompleted,
          method: config.method ?? 'wim',
          finalMode: config.finalMode,
          config,
          totalSeconds: e.elapsedSeconds,
          retentionSeconds: e.retentionSeconds,
          meditationSeconds: e.meditationSeconds,
          date: new Date().toISOString(),
        });
      } else if (e.type === 'segment') {
        if (config.haptics) vibrateForPhase(e.phase);
        dispatch({
          type: 'SEGMENT',
          phase: e.phase,
          round: e.round,
          breath: e.breath,
          seconds: e.seconds,
          start: e.start,
          duration: e.duration,
        });
      } else {
        dispatch({ type: 'TICK', seconds: e.seconds });
      }
    });
    const unsubscribe = onAudioStateChange((audioState) => {
      if ((audioState === 'suspended' || audioState === 'interrupted') && !engine.isPaused()) {
        void engine.pause();
        dispatch({ type: 'SET_PAUSED', paused: true });
      }
    });
    setMuted(false);
    setBreathGuide(config.breathGuide);
    startBackground(
      config.method === 'none' ? 'none' : config.soundscape,
      config.method !== 'none' && config.binaural,
      config.ambienceVolume,
    );
    engine.start();
    const clock = window.setInterval(() => setElapsed(engine.elapsedSeconds()), 150);
    void acquireWakeLock();

    return () => {
      clearInterval(clock);
      unsubscribe();
      engine.stop();
      stopBackground();
      releaseWakeLock();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
  const isWaking = isPowerNap && Number.isFinite(segmentDuration) && segmentDuration >= 30 && seconds <= 28;
  const dimForNap = isPowerNap && !isWaking && !paused;

  const showBreatheButton = phase === 'APNEA';
  const showFinishMeditation = phase === 'MEDITATION' && config.meditationSeconds === UNLIMITED_MEDITATION;
  const hasAnyAmbience =
    config.soundscape !== 'none' ||
    config.binaural ||
    (config.meditationSeconds !== 0 && (config.finalSoundscape !== 'none' || config.napAudio !== 'none'));
  const phaseBadge = isPowerNap ? 'Power Nap' : PHASE_BADGES[phase];
  const restartLabel = isPowerNap
    ? 'Recomeçar o power nap'
    : (RESTART_LABELS[phase] ?? RESTART_LABEL_DEFAULT);

  function toggleMute() {
    const next = !muted;
    setMutedState(next);
    setMuted(next);
  }

  const wim = !config.method || config.method === 'wim';
  const final = phase === 'MEDITATION';
  const finalName = config.finalMode === 'powernap' ? 'Power Nap' : 'Meditação';
  const methodName = final || config.method === 'none' ? finalName : title(config.method);
  const canSkip = !final && config.method !== 'none' && config.meditationSeconds !== 0;
  const showCount = currentBreath > 0 && !final && phase !== 'PREPARE';
  const counter = showCount ? currentBreath + ' / ' + config.breathsPerRound : formatClock(seconds);
  const counterTitle =
    phase === 'APNEA'
      ? 'Retenção'
      : phase === 'RECOVERY_HOLD'
        ? 'Recuperação'
        : phase === 'RECOVERY_RELEASE'
          ? 'Soltar'
          : showCount
            ? wim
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
    saveConfig({ ...config, ambienceVolume: v });
  }

  // Teclado: Espaço/Enter respira na retenção livre; senão Espaço pausa.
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
  if (config.method && config.method !== 'wim' && phase !== 'MEDITATION') {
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
    } else if (config.meditationSeconds !== 0) {
      const label = config.finalMode === 'powernap' ? 'Power Nap' : 'Meditação';
      upNext =
        config.meditationSeconds === UNLIMITED_MEDITATION
          ? `Depois: ${label} livre`
          : `Depois: ${label} de ${formatDuration(config.meditationSeconds)}`;
    } else {
      upNext = 'Última etapa da sessão';
    }
  } else if (phase === 'MEDITATION') {
    const activeSc = config.finalSoundscape === 'same' ? config.soundscape : config.finalSoundscape;
    const parts: string[] = [];
    if (activeSc !== 'none') parts.push(SOUNDSCAPE_LABELS[activeSc]);
    if (config.napAudio !== 'none') parts.push(NAP_AUDIO_LABELS[config.napAudio]);
    upNext = parts.join(' · ');
  }

  return (
    <div
      className={`exercise-page${dimForNap ? ' nap-dim' : ''}${immersive ? ' immersive' : ''}`}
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
        {immersive ? 'Mostrar informações' : 'Ocultar informações'}
      </button>
      <header className="exercise-header" inert={paused || immersive} aria-hidden={paused || immersive}>
        <div className="practice-title">
          <img src={import.meta.env.BASE_URL + "favicon.svg"} alt="" width="38" />
          <strong>{methodName}</strong>
        </div>
        <div className="header-right">
          <button
            className={`icon-btn mute-btn${muted ? ' is-muted' : ''}`}
            onClick={toggleMute}
            title={muted ? 'Ativar som' : 'Silenciar'}
            aria-pressed={muted}
          >
            {muted ? <IconMuted /> : <IconSound />}
          </button>
          <button
            className="icon-btn mute-btn"
            onClick={handlePauseToggle}
            title={paused ? 'Continuar' : 'Pausar'}
          >
            {paused ? <IconPlay /> : <IconPause />}
          </button>
        </div>
      </header>

      <main className="exercise-main" inert={paused} aria-hidden={paused}>
        <div className="practice-stats" aria-hidden={immersive}>
          {wim && !final && (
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
          method={config.method}
          medPace={config.medPace}
          finalMode={config.finalMode}
          paused={paused}
          onTap={showBreatheButton ? handleBreathe : undefined}
        />
        {/* Altura reservada: o conteúdo troca sem deslocar o orbe */}
        <div className="action-slot" inert={immersive} aria-hidden={immersive}>
          {showBreatheButton ? (
            <button className="btn-primary breathe-btn" onClick={handleBreathe}>
              Respirar agora
            </button>
          ) : showFinishMeditation && !paused ? (
            <button className="btn-primary breathe-btn" onClick={handleFinishEarly}>
              Concluir
            </button>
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
              {wim && !final && 'Round ' + (currentRound + 1) + ' de ' + config.rounds + ' · '}
              {showCount ? counterTitle + ' ' + counter : phaseBadge + ' · ' + counter}
            </p>
            {confirm ? (
              <>
                <p className="pause-note">
                  {confirm === 'session'
                    ? 'O progresso desta sessão será descartado. As sessões anteriores serão mantidas.'
                    : 'O tempo praticado até aqui será salvo no histórico.'}
                </p>
                <button
                  className="btn-primary breathe-btn"
                  onClick={() => (confirm === 'session' ? navigate('session') : handleFinishEarly())}
                >
                  {confirm === 'session' ? 'Reiniciar agora' : 'Encerrar e salvar'}
                </button>
                <button className="btn-ghost" autoFocus onClick={() => setConfirm(null)}>
                  Voltar à pausa
                </button>
              </>
            ) : (
              <>
                <button className="btn-primary breathe-btn" onClick={handlePauseToggle} autoFocus>
                  <IconPlay /> Continuar
                </button>
                {phase !== 'PREPARE' && (
                  <>
                    {(final ||
                      phase === 'APNEA' ||
                      phase === 'RECOVERY_HOLD' ||
                      phase === 'RECOVERY_RELEASE') && (
                      <button className="btn-ghost" onClick={() => navigate('phase')}>
                        {phase === 'RECOVERY_RELEASE' ? 'Repetir a expiração' : restartLabel}
                      </button>
                    )}
                    {!final && (
                      <button className="btn-ghost" onClick={() => navigate('round')}>
                        <IconUndo />
                        {wim ? 'Recomeçar o round ' + (currentRound + 1) : 'Recomeçar os ciclos'}
                      </button>
                    )}
                  </>
                )}
                {canSkip && (
                  <button className="btn-ghost jump" onClick={() => navigate('final')}>
                    Ir para {config.finalMode === 'powernap' ? 'o Power Nap' : 'a meditação'}{' '}
                    <span aria-hidden="true">→</span>
                  </button>
                )}
                <button className="btn-ghost" onClick={() => setConfirm('session')}>
                  Reiniciar a sessão
                </button>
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
                <button className="finish-btn" onClick={() => setConfirm('end')}>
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
