import { useLayoutEffect, useRef } from 'react';
import { audioTime } from '../audio';
import { WIM_TURN } from '../engine/timeline';
import type { Method } from '../methods';
import type { FinalMode, Phase } from '../types';

import './BreathingCircle.css';

interface Props {
  phase: Phase;

  seconds: number;
  /** Duração do segmento atual em s; Infinity = fase livre (count-up). */
  segmentDuration: number;
  segmentStart: number;
  method?: Method;
  finalMode?: FinalMode;
  medPace?: number;
  paused?: boolean;
  /** Quando presente, o orbe vira um alvo grande e tocável (apnéia livre). */
  onTap?: () => void;
}

const LABELS: Record<Phase, string> = {
  PREPARE: 'Prepare-se',
  BREATHING_INHALE: 'Inspire',
  BREATHING_EXHALE: 'Expire',
  HOLD_FULL: 'Segure',
  HOLD_EMPTY: 'Aguarde',
  TOP_UP: 'Inspire mais',
  APNEA: 'Segure',
  RECOVERY_HOLD: 'Inspire fundo e segure',
  RECOVERY_RELEASE: 'Solte o ar',
  MEDITATION: 'Meditação',
  ALL_COMPLETE: '',
};

const SUBLABELS: Record<Phase, string> = {
  PREPARE: 'encontre uma posição confortável',
  BREATHING_INHALE: 'pelo nariz, enchendo a barriga',
  BREATHING_EXHALE: 'pela boca, sem forçar',
  HOLD_FULL: 'com os pulmões cheios',
  HOLD_EMPTY: 'após soltar o ar',
  TOP_UP: 'uma inspiração curta',
  APNEA: 'pulmões vazios, corpo relaxado',
  RECOVERY_HOLD: 'pulmões cheios',
  RECOVERY_RELEASE: 'relaxe e solte',
  MEDITATION: 'relaxe e observe',
  ALL_COMPLETE: '',
};

/** Fases com contagem de tempo no centro do orbe. */
const TIMED: Phase[] = ['HOLD_FULL', 'HOLD_EMPTY', 'PREPARE', 'APNEA', 'RECOVERY_HOLD', 'MEDITATION'];

const RING_LENGTH = 100;

export default function BreathingCircle({
  phase,

  seconds,
  segmentDuration,
  segmentStart,
  method,
  finalMode = 'meditation',
  medPace = 0,
  paused = false,
  onTap,
}: Props) {
  const isFree = !Number.isFinite(segmentDuration);
  const showTimer = TIMED.includes(phase);
  const isPowerNap = phase === 'MEDITATION' && finalMode === 'powernap';
  const isWaking = isPowerNap && !isFree && segmentDuration >= 30 && seconds <= 28;

  const ring = useRef<SVGCircleElement>(null);
  const orb = useRef<HTMLDivElement>(null);
  const paced = phase === 'MEDITATION' && !isPowerNap && medPace > 0;
  const elapsed = isFree ? seconds : segmentDuration - seconds;
  useLayoutEffect(() => {
    let frame = 0;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    function draw() {
      const t = Math.max(0, audioTime() - segmentStart);
      const length = segmentDuration - (method === 'wim' && phase.startsWith('BREATHING_') ? WIM_TURN : 0);
      const fraction = (duration: number) => Math.min(1, t / Math.max(0.001, duration));
      const ease = (v: number) => (1 - Math.cos(Math.PI * v)) / 2;
      const p = ease(fraction(length));
      let fill = 0;
      switch (phase) {
        case 'BREATHING_INHALE':
          fill = p * (method === 'sigh' ? 0.76 : 1);
          break;
        case 'TOP_UP':
          fill = 0.76 + 0.24 * p;
          break;
        case 'HOLD_FULL':
          fill = 1;
          break;
        case 'RECOVERY_HOLD':
          fill = ease(fraction(Math.min(2.5, length)));
          break;
        case 'RECOVERY_RELEASE':
        case 'BREATHING_EXHALE':
          fill = 1 - p;
          break;
        case 'MEDITATION':
          fill = paced ? ease(t / medPace) : 0.42 + 0.12 * ease(t / 5);
          break;
      }
      if (orb.current) orb.current.style.transform = 'scale(' + (reduced ? 0.6 : 0.18 + 0.82 * fill) + ')';
      if (ring.current) ring.current.style.strokeDashoffset = String(RING_LENGTH * (1 - fraction(length)));
      if (!paused) frame = requestAnimationFrame(draw);
    }
    draw();
    return () => cancelAnimationFrame(frame);
  }, [phase, segmentDuration, segmentStart, paused, method, medPace, paced]);
  let label = LABELS[phase];
  let sublabel = onTap ? 'toque no círculo quando precisar respirar' : SUBLABELS[phase];
  if (paced) {
    label = Math.floor(elapsed / medPace) % 2 === 0 ? 'Inspire' : 'Expire';
    sublabel = 'no seu ritmo, sem esforço';
  }
  if (isPowerNap) {
    label = isWaking ? 'Despertando' : 'Power Nap';
    sublabel = isWaking ? 'volte aos poucos, sem pressa' : 'solte o corpo e descanse';
  }

  const stage = (
    <>
      <svg className="orb-ring" viewBox="0 0 100 100" aria-hidden="true">
        <circle className="orb-ring-track" cx="50" cy="50" r="47" />
        {isFree && showTimer ? (
          <circle key="free" className="orb-ring-free" cx="50" cy="50" r="47" pathLength={RING_LENGTH} />
        ) : (
          <circle ref={ring} className="orb-ring-progress" cx="50" cy="50" r="47" pathLength={RING_LENGTH} />
        )}
      </svg>
      <div ref={orb} className="breathing-circle" data-phase={phase} />
    </>
  );

  return (
    <div className="breathing-circle-wrapper" data-phase={phase}>
      {onTap ? (
        <button
          type="button"
          className={`orb-stage tappable breathe-giant-circle${paused ? ' paused' : ''}`}
          onClick={onTap}
          disabled={paused}
          aria-label="Respirar: encerrar a retenção"
        >
          {stage}
        </button>
      ) : (
        <div className={paused ? 'orb-stage paused' : 'orb-stage'}>{stage}</div>
      )}
      <div className="breathing-info">
        <div className="breathing-label">{label}</div>
        <div className="breathing-sublabel">{sublabel}</div>
      </div>
    </div>
  );
}
