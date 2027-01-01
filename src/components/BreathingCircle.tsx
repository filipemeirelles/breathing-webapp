import { useLayoutEffect, useRef } from 'react';
import { audioTime } from '../audio';
import { WIM_TURN } from '../engine/timeline';
import type { Method } from '../methods';
import type { FinalMode, MindfulnessCue, Phase } from '../types';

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
  /** Orientação ativa no modo Mindfulness guiado. */
  mindfulnessCue?: MindfulnessCue | null;
  /** Exibe a frase do roteiro (texto ligado ou fallback de áudio indisponível). */
  showMindfulnessText?: boolean;
  /** Indica que o texto está ativo como fallback enquanto não há clipes de fala. */
  mindfulnessFallbackNotice?: boolean;
  /** Voz e texto desligados simultaneamente no Mindfulness guiado. */
  bothGuidesOff?: boolean;
  /** Oculta a progressão temporal visual no modo sem relógio. */
  hideClock?: boolean;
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
  MEDITATION: 'Meditação livre',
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
  mindfulnessCue = null,
  showMindfulnessText = true,
  mindfulnessFallbackNotice = false,
  bothGuidesOff = false,
  hideClock = false,
}: Props) {
  const isFree = !Number.isFinite(segmentDuration);
  const showTimer = TIMED.includes(phase);
  const isPowerNap = phase === 'MEDITATION' && finalMode === 'powernap';
  const isMindfulness = phase === 'MEDITATION' && finalMode === 'mindfulness';
  const isWaking = isPowerNap && !isFree && segmentDuration >= 30 && seconds <= 28;

  const ring = useRef<SVGCircleElement>(null);
  const orb = useRef<HTMLDivElement>(null);
  const paced = phase === 'MEDITATION' && !isPowerNap && !isMindfulness && medPace > 0;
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
      if (orb.current && !isMindfulness) {
        orb.current.style.transform = 'scale(' + (reduced ? 0.6 : 0.18 + 0.82 * fill) + ')';
      }
      if (ring.current) {
        ring.current.style.strokeDashoffset = String(RING_LENGTH * (1 - fraction(length)));
      }
      if (!paused) frame = requestAnimationFrame(draw);
    }
    draw();
    return () => cancelAnimationFrame(frame);
  }, [phase, segmentDuration, segmentStart, paused, method, medPace, paced, isMindfulness]);

  let label = LABELS[phase];
  let sublabel = onTap ? 'toque no círculo quando precisar respirar' : SUBLABELS[phase];
  if (method === 'four' && !onTap && !paced && !isPowerNap && !isMindfulness) {
    const sec = Number.isFinite(segmentDuration) && segmentDuration > 0 ? Math.round(segmentDuration) : 0;
    if (phase === 'BREATHING_INHALE') {
      sublabel = sec > 0 ? `pelo nariz, suavemente (${sec} s)` : 'pelo nariz, suavemente';
    } else if (phase === 'HOLD_FULL') {
      sublabel = sec > 0 ? `segure o ar com calma (${sec} s)` : 'segure o ar com calma';
    } else if (phase === 'BREATHING_EXHALE') {
      sublabel = sec > 0 ? `devagar pela boca (${sec} s)` : 'devagar pela boca';
    }
  }
  if (paced) {
    label = Math.floor(elapsed / medPace) % 2 === 0 ? 'Inspire' : 'Expire';
    sublabel = 'no seu ritmo, sem esforço';
  }
  if (isPowerNap) {
    label = isWaking ? 'Despertando' : 'Power Nap';
    sublabel = isWaking ? 'volte aos poucos, sem pressa' : 'solte o corpo e descanse';
  }

  const stage = isMindfulness ? (
    <>
      <svg
        className={`orb-ring mindfulness-ring${hideClock ? ' is-hidden' : ''}`}
        viewBox="0 0 100 100"
        aria-hidden="true"
      >
        <circle className="orb-ring-track" cx="50" cy="50" r="47" />
        <circle ref={ring} className="orb-ring-progress" cx="50" cy="50" r="47" pathLength={RING_LENGTH} />
      </svg>
      <div className="mindfulness-focus" aria-hidden="true">
        <span className="mindfulness-aura" />
        <span className="mindfulness-halo" />
        <span className="mindfulness-point" />
      </div>
    </>
  ) : (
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
    <div
      className={`breathing-circle-wrapper${isMindfulness ? ' is-mindfulness' : ''}`}
      data-phase={phase}
    >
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

      {isMindfulness ? (
        <div className="breathing-info mindfulness-info">
          <div className="mindfulness-stage">{mindfulnessCue?.stage ?? 'Mindfulness guiado'}</div>
          <div className="mindfulness-phrase-slot" aria-live="polite" aria-atomic="true">
            {showMindfulnessText && mindfulnessCue ? (
              <>
                <p key={mindfulnessCue.id} className="mindfulness-phrase">
                  {mindfulnessCue.text}
                </p>
                {mindfulnessFallbackNotice && (
                  <p className="mindfulness-meta-note">
                    Texto exibido como apoio enquanto o áudio da fala não está disponível.
                  </p>
                )}
              </>
            ) : bothGuidesOff ? (
              <p className="mindfulness-meta-note" role="status">
                Voz e texto estão desligados. Siga em silêncio no ponto de atenção.
              </p>
            ) : (
              <p className="mindfulness-meta-note">
                Acompanhe pela voz ou mantenha o olhar suave no ponto central.
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="breathing-info">
          <div className="breathing-label">{label}</div>
          <div className="breathing-sublabel">{sublabel}</div>
        </div>
      )}
    </div>
  );
}
