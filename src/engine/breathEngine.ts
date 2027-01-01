import type {
  ExerciseConfig,
  FinalMode,
  FinalSoundscape,
  MilestoneStyle,
  MindfulnessAudioFailureReason,
  MindfulnessCue,
  MindfulnessFrequency,
  NapAudioMode,
  Phase,
} from '../types';
import { DEFAULT_CONFIG } from '../types';
import { supportsPhaseSecondCount, type Method } from '../methods';
import { getMindfulnessCues } from './mindfulness';
import {
  WIM_TURN, buildTimeline,
  resolveRetention,
  restartApnea,
  restartBreathing,
  restartMeditation,
  restartPrepare,
  restartRelease,
  restartTransitionFour,
  type Segment,
} from './timeline';

export type MindfulnessCueResolver = (
  seconds: number,
  frequency: MindfulnessFrequency,
) => MindfulnessCue[];

export interface BreathEngineOptions {
  /** Injetável em testes para controlar roteiros de mindfulness sem depender dos dados fixos. */
  getMindfulnessCues?: MindfulnessCueResolver;
}

/**
 * Saída de áudio que o motor agenda no relógio do AudioContext. Injetável
 * para permitir testes com relógio falso.
 */
/** Locuções disponíveis. Arquivos ausentes são ignorados pela saída de áudio. */
export type VoiceCue = 'inhale' | 'exhale' | 'hold' | 'deep' | 'release' | 'prepare' | 'last3' | 'start' | 'more' | 'natural' | 'relax' | 'next' | 'last' | 'meditate' | 'done';

export interface FinalPhaseAudioOptions {
  mode: FinalMode;
  soundscape: FinalSoundscape;
  napAudio: NapAudioMode;
  /** Duração total da fase final em segundos (Infinity se sem limite). */
  durationSec: number;
}

export interface AudioSink {
  /** AudioContext.currentTime, em segundos. */
  now(): number;
  /** 'recovery' = inspiração funda que abre a recuperação. */
  scheduleBreath(type: 'inhale' | 'exhale' | 'recovery', atTime: number, durationSec: number): void;
  /** Locução ("Inspira", "Expira"...) tocando no instante `atTime`. */
  scheduleVoice(cue: VoiceCue, atTime: number): void;
  /** Contagem falada sincronizada de segundo (`2..12`) dentro de uma fase curta compatível. */
  schedulePhaseSecond?(second: number, atTime: number): void;
  /** Marco sonoro de contagem durante as respirações (ex.: 10, 20, 30...). */
  scheduleMilestone?(breath: number, style: MilestoneStyle, atTime: number, available?:number): void;
  /** Aviso sonoro distinto para as últimas 3 respirações do round. */
  scheduleLastBreaths?(atTime: number): void;
  /** Tigela de entrada na apnéia (distinta do aviso de últimas 3 respirações). */
  scheduleApneaStart?(atTime: number): void;
  /** Configura a transição sonora da fase final (Meditação ou Power Nap). */
  enterFinalPhase?(options: FinalPhaseAudioOptions, atTime: number): void;
  /** Toque de despertar progressivo do Power Nap (etapas 1, 2 e 3 crescentes). */
  scheduleWakeChime?(atTime: number, stage: 1 | 2 | 3): void;
  /** Agenda/toca uma orientação de mindfulness local (com fallback via `onFailure`). */
  scheduleMindfulnessCue?(
    id: string,
    atTime: number,
    volume: number,
    onFailure?: (reason: MindfulnessAudioFailureReason) => void,
  ): void;
  /** Interrompe falas de mindfulness em andamento/agendadas e restaura o ambiente. */
  stopMindfulness?(): void;
  /** Pré-carrega clipes locais de mindfulness (erros são absorvidos internamente). */
  preloadMindfulness?(ids: string[]): Promise<void>;
  /** `closing` = gongo de encerramento, mais suave que o de abertura. */
  scheduleGong(atTime: number, closing?: boolean): void;
  /** Cancela apenas gongos de encerramento ainda não iniciados, preservando demais sinos e sons. */
  cancelClosingGong?(): void;
  scheduleChime(atTime: number): void;
  /** Bipe curto de contagem regressiva; `final` marca o último segundo. */
  scheduleTick(atTime: number, final: boolean): void;
  setAmbience(mode: 'breathing' | 'hold' | 'meditation', atTime: number): void;
  /** Cancela apenas fontes ainda não iniciadas. */
  cancelScheduled(): void;
  suspend(): Promise<void>;
  resume(): Promise<void>;
}

export type EngineEvent =
  | {
      type: 'segment';
      phase: Phase;
      round: number;
      breath: number;
      /** Método específico do segmento quando difere do método principal (ex.: 'four' na etapa intermediária). */
      method?: Method;
      seconds: number;
      /** Duração do segmento em s; Infinity nas fases livres (count-up). */
      start: number; duration: number;
    }
  | {
      type: 'tick';
      seconds: number;
      /** Tempo total decorrido na sessão em segundos inteiros (congelado durante a pausa). */
      elapsedSeconds: number;
      /** Tempo decorrido na etapa atual em segundos inteiros (congelado durante a pausa). */
      stageElapsedSeconds: number;
    }
  | {
      type: 'mindfulness';
      /** Orientação ativa ou `null` ao sair/reiniciar a etapa de mindfulness. */
      cue: MindfulnessCue | null;
      /** Índice 0-based da orientação ativa (`-1` quando `cue === null`). */
      index: number;
      /** Total de orientações do roteiro atual (`0` quando inativo). */
      total: number;
      /**
       * True quando a voz estava habilitada mas o clipe de áudio não pôde tocar.
       * A UI deve mostrar `cue.text` como fallback sem interromper o relógio.
       */
      audioFallback: boolean;
      audioError?: MindfulnessAudioFailureReason;
    }
  | {
      type: 'complete';
      roundsCompleted: number;
      elapsedSeconds: number;
      retentionSeconds: number[];
      meditationSeconds: number;
      enteredFinalPhase: boolean;
      enteredFourPhase: boolean;
    };

const LOOKAHEAD_VISIBLE_SEC = 0.2;
const LOOKAHEAD_HIDDEN_SEC = 2.5;
const SCHEDULER_INTERVAL_MS = 25;
const START_DELAY_SEC = 0.1;
/** Aviso quando faltam 3 respirações para o fim do round. */
const LAST_BREATHS_WARNING = 3;
/** Quantos bipes antes do fim de uma fase cronometrada. */
const COUNTDOWN_TICKS = 3;
/** No modo 'intro', a voz fala só nas primeiras respirações de cada round. */
const VOICE_INTRO_BREATHS = 5;
/** Atraso máximo tolerado para tocar uma fala de mindfulness; além disso pula para não empilhar ao voltar à aba. */
const MINDFULNESS_MAX_LATE_SEC = 1.5;
/** Limite de segundos falados (`public/audio/guia/second-2.mp3` até `second-12.mp3`). */
const MAX_PHASE_SECOND_COUNT = 12;
/** Atraso máximo tolerado para agendar um segundo falado sem empilhar. */
const PHASE_SECOND_MAX_LATE_SEC = 0.15;

/**
 * Relógio único da sessão: a timeline inteira vive em tempos absolutos do
 * relógio de áudio. Um setInterval curto agenda o áudio com lookahead
 * ("A Tale of Two Clocks") e um loop de requestAnimationFrame dispara as
 * transições de fase da UI a partir do mesmo relógio — som, animação e
 * contador não podem derivar entre si. Pausar = suspender o AudioContext,
 * que congela tudo atomicamente.
 */
export class BreathEngine {
  private cfg: ExerciseConfig;
  private sink: AudioSink;
  private segments: Segment[] = [];
  private index = 0;
  private scheduleCursor = 0;
  private lookahead = LOOKAHEAD_VISIBLE_SEC;
  private intervalId: number | null = null;
  private rafId: number | null = null;
  private listener: ((e: EngineEvent) => void) | null = null;
  private lastTickSeconds = -1;
  private retention: number[] = [];
  private startedAt = 0;
  private done = false;
  private paused = false;
  private resolveMindfulnessCues: MindfulnessCueResolver;
  private mindfulnessSeg: Segment | null = null;
  private mindfulnessCues: MindfulnessCue[] = [];
  private mindfulnessScheduleCursor = 0;
  private mindfulnessEmittedIndex = -1;
  private mindfulnessFailedReasons = new Map<number, MindfulnessAudioFailureReason>();
  private mindfulnessGeneration = 0;
  private mindfulnessClosingBellScheduled = false;
  private enteredFourPhase = false;

  constructor(sink: AudioSink, config: ExerciseConfig, options?: BreathEngineOptions) {
    this.sink = sink;
    this.cfg = config;
    this.resolveMindfulnessCues = options?.getMindfulnessCues ?? getMindfulnessCues;
  }

  onEvent(cb: (e: EngineEvent) => void) {
    this.listener = cb;
  }

  start() {
    const t0 = this.sink.now() + START_DELAY_SEC;
    this.startedAt = t0;
    this.enteredFourPhase = false;
    this.segments = buildTimeline(this.cfg, t0);
    this.emitSegment(this.segments[0]);
    this.scheduleAhead();
    this.intervalId = window.setInterval(() => this.scheduleAhead(), SCHEDULER_INTERVAL_MS);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.loop();
  }

  stop() {
    if (this.intervalId !== null) clearInterval(this.intervalId);
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.intervalId = null;
    this.rafId = null;
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.mindfulnessGeneration++;
    this.mindfulnessClosingBellScheduled = false;
    this.sink.stopMindfulness?.();
    this.sink.cancelScheduled();
    this.done = true;
  }

  elapsedSeconds() {
    return Math.max(0, Math.floor(this.sink.now() - this.startedAt));
  }

  /** Tempo decorrido na etapa atual, em segundos (congelado durante a pausa). */
  segmentElapsedSeconds() {
    const seg = this.segments[this.index];
    if (!seg) return 0;
    const raw = this.sink.now() - seg.start;
    if (!Number.isFinite(seg.end)) return Math.max(0, raw);
    return Math.max(0, Math.min(seg.end - seg.start, raw));
  }

  // Um salto substitui a fila inteira. Nenhum round ignorado vira resultado.
  navigate(target:'session'|'round'|'final') {
    const current=this.segments[this.index];
    if(this.done || !current)return;
    const now=this.sink.now()+START_DELAY_SEC;
    if(target==='session'){
      this.startedAt=now;
      this.retention=[];
      this.enteredFourPhase=false;
      this.segments=buildTimeline(this.cfg,now);
    }else if(target==='final'){
      if(!this.cfg.meditationSeconds || current.phase==='MEDITATION')return;
      this.segments=restartMeditation(this.cfg,now);
    }else{
      if(current.method==='four'){
        this.segments=restartTransitionFour(this.cfg,now);
      }else{
        if(current.round<0 || current.phase==='MEDITATION')return;
        this.retention=this.retention.slice(0,current.round);
        this.segments=restartBreathing(this.cfg,current.round,now);
      }
    }
    this.resetMindfulnessState(true);
    this.index=this.scheduleCursor=0;
    this.sink.cancelScheduled();
    this.emitSegment(this.segments[0]);
    this.scheduleAhead();
    this.syncMindfulnessUi(this.sink.now());
  }

  async pause() {
    if (this.paused || this.done) return;
    this.paused = true;
    await this.sink.suspend();
  }

  async resume() {
    if (!this.paused) return;
    this.paused = false;
    this.syncMindfulnessClosingBell();
    this.scheduleAhead();
    await this.sink.resume();
  }

  /** Atualiza o sino final do mindfulness na sessão atual (aplicado ao retomar, ou de imediato se ativa). */
  setMindfulnessBell(enabled: boolean) {
    this.cfg.mindfulnessBell = enabled;
    if (!this.paused) {
      this.syncMindfulnessClosingBell();
    }
  }

  isPaused() {
    return this.paused;
  }

  /** Encerra a retenção livre atual ("preciso respirar"). */
  endRetentionNow() {
    const now = this.sink.now();
    const seg = this.segments[this.index];
    if (this.done || seg?.phase !== 'APNEA' || this.paused) return;
    // Ao antecipar uma retenção cronometrada, retire também os bipes pendentes.
    this.sink.cancelScheduled();
    this.scheduleCursor=this.index+1;
    const open=[...this.segments.slice(0,this.index),{...seg,countUp:true,end:Infinity}];
    this.segments = resolveRetention(this.cfg, open, now);
    this.advance(now);
    this.scheduleAhead();
  }

  /**
   * Reinicia a fase atual do zero (ex.: uma ligação interrompeu a
   * respiração — refaz o round inteiro em vez de retomar no meio).
   * Na recuperação, "voltar" significa desfazer a apnéia que acabou de
   * terminar (por exemplo um toque acidental em "Respirar") e refazê-la.
   */
  restartCurrentPhase() {
    if (this.done) return;
    const now = this.sink.now() + START_DELAY_SEC;
    const seg = this.segments[this.index];
    if (!seg) return;

    let rebuilt: Segment[];
    let spliceIdx: number;

    switch (seg.phase) {
      case 'PREPARE':
        rebuilt = restartPrepare(this.cfg, now);
        spliceIdx = 0;
        break;
      case 'HOLD_FULL': case 'HOLD_EMPTY': case 'TOP_UP':
      case 'BREATHING_INHALE':
      case 'BREATHING_EXHALE':
        if (seg.method === 'four') {
          rebuilt = restartTransitionFour(this.cfg, now);
          spliceIdx = this.segments.findIndex((s) => s.method === 'four');
        } else {
          rebuilt = restartBreathing(this.cfg, seg.round, now);
          spliceIdx = this.segments.findIndex((s) => s.round === seg.round && !s.method);
        }
        break;
      case 'APNEA':
        rebuilt = restartApnea(this.cfg, seg.round, now);
        spliceIdx = this.segments.findIndex((s) => s.round === seg.round && s.phase === 'APNEA');
        break;
      case 'RECOVERY_HOLD':
        // Volta para a apneia deste round (desfaz o fim da retenção).
        rebuilt = restartApnea(this.cfg, seg.round, now);
        spliceIdx = this.segments.findIndex((s) => s.round === seg.round && s.phase === 'APNEA');
        this.retention.pop();
        break;
      case 'RECOVERY_RELEASE':
        rebuilt = restartRelease(this.cfg, seg.round, now);
        spliceIdx = this.segments.findIndex((s) => s.round === seg.round && s.phase === 'RECOVERY_RELEASE');
        break;
      case 'MEDITATION':
        rebuilt = restartMeditation(this.cfg, now);
        spliceIdx = this.index;
        break;
      default:
        return;
    }

    if (spliceIdx < 0) spliceIdx = this.index;
    this.resetMindfulnessState(true);
    this.segments = [...this.segments.slice(0, spliceIdx), ...rebuilt];
    this.index = spliceIdx;
    this.scheduleCursor = spliceIdx;
    this.sink.cancelScheduled();
    this.emitSegment(this.segments[this.index]);
    this.scheduleAhead();
    this.syncMindfulnessUi(this.sink.now());
  }

  /** Termina a sessão antecipadamente com resultado parcial. */
  finishEarly() {
    if (this.done) return;
    const now = this.sink.now();
    const seg = this.segments[this.index];
    // Retenções de menos de 1s não dizem nada — não poluem o resumo.
    if (seg?.phase === 'APNEA' && now > seg.start + 1) {
      this.retention.push(Math.round(Math.min(now, seg.end) - seg.start));
    }
    this.finish(now);
  }

  private emit(e: EngineEvent) {
    this.listener?.(e);
  }

  private emitSegment(seg: Segment) {
    this.lastTickSeconds = -1;
    if (seg.method === 'four') this.enteredFourPhase = true;
    this.emit({
      type: 'segment',
      phase: seg.phase,
      round: Math.max(0, seg.round),
      breath: seg.breath,
      ...(seg.method ? { method: seg.method } : {}),
      seconds: this.displaySeconds(seg, seg.start),
      start:seg.start, duration: seg.end - seg.start,
    });
  }

  private displaySeconds(seg: Segment, now: number): number {
    if (seg.countUp) return Math.max(0, Math.floor(now - seg.start));
    if (
      seg.phase === 'APNEA' ||
      seg.phase === 'HOLD_FULL' || seg.phase === 'HOLD_EMPTY' || seg.phase === 'RECOVERY_HOLD' || seg.phase === 'RECOVERY_RELEASE' ||
      seg.phase === 'MEDITATION' ||
      seg.phase === 'PREPARE'
    ) {
      return Math.max(0, Math.ceil(seg.end - Math.max(seg.start, now) - 1e-8));
    }
    return 0;
  }

  private loop = () => {
    if (this.done) return;
    this.rafId = requestAnimationFrame(this.loop);
    this.advance(this.sink.now());
  };

  private advance(now: number) {
    while (!this.done) {
      const seg = this.segments[this.index];
      if (!seg) return;
      if (now < seg.end) break;

      if (seg.phase === 'APNEA') {
        this.retention.push(Math.round(seg.end - seg.start));
      }
      const next = this.segments[this.index + 1];
      if (!next) return; // aguardando resolveRetention
      if (next.phase === 'ALL_COMPLETE') {
        this.finish(next.start,true);
        return;
      }
      this.index++;
      this.emitSegment(next);
    }

    if (this.done) return;
    this.syncMindfulnessUi(now);
    const seg = this.segments[this.index];
    const secs = this.displaySeconds(seg, now);
    const isTimed =
      seg.countUp ||
      seg.phase === 'APNEA' ||
      seg.phase === 'HOLD_FULL' || seg.phase === 'HOLD_EMPTY' || seg.phase === 'RECOVERY_HOLD' || seg.phase === 'RECOVERY_RELEASE' ||
      seg.phase === 'MEDITATION' ||
      seg.phase === 'PREPARE';
    if (isTimed && secs !== this.lastTickSeconds) {
      this.lastTickSeconds = secs;
      this.emit({
        type: 'tick',
        seconds: secs,
        elapsedSeconds: this.elapsedSeconds(),
        stageElapsedSeconds: Math.floor(this.segmentElapsedSeconds()),
      });
    }
  }

  private finish(now: number, completed=false) {
    if (this.done) return;
    const seg = this.segments[this.index];
    const enteredFinalPhase = seg?.phase === 'MEDITATION';
    const enteredFourPhase = this.enteredFourPhase;
    let meditationActual = 0;
    if (enteredFinalPhase) {
      meditationActual = Math.max(0, Math.round(Math.min(now, seg.end) - seg.start));
    }
    const elapsed = Math.max(0, Math.round(now - this.startedAt));
    const retention = [...this.retention];
    const endedInMindfulness = this.isMindfulness() && (enteredFinalPhase || this.cfg.method === 'none');
    this.stop();
    if (completed && this.voiceOn() && !endedInMindfulness) this.sink.scheduleVoice('done',this.sink.now());
    this.emit({
      type: 'complete',
      roundsCompleted: retention.length,
      elapsedSeconds: elapsed,
      retentionSeconds: retention,
      meditationSeconds: meditationActual,
      enteredFinalPhase,
      enteredFourPhase,
    });
  }

  private scheduleAhead() {
    if (this.done || this.paused) return;
    const now = this.sink.now();
    const horizon = now + this.lookahead;
    while (this.scheduleCursor < this.segments.length) {
      const seg = this.segments[this.scheduleCursor];
      if (seg.start > horizon) break;
      if (import.meta.env?.DEV && seg.start < now - 0.05 && seg.phase.startsWith('BREATHING')) {
        console.debug(`[breathEngine] agendamento atrasado ${((now - seg.start) * 1000).toFixed(0)}ms`, seg);
      }
      this.scheduleAudioFor(seg);
      this.scheduleCursor++;
    }
    this.scheduleMindfulnessAhead(now, horizon);
  }

  /** Bipes nos últimos segundos de uma fase com fim conhecido. */
  private scheduleCountdown(seg: Segment) {
    if (!this.cfg.countdownCues || !Number.isFinite(seg.end)) return;
    if (seg.end - seg.start < COUNTDOWN_TICKS + 1) return;
    for (let i = COUNTDOWN_TICKS; i >= 1; i--) {
      this.sink.scheduleTick(seg.end - i, i === 1);
    }
  }

  /** Despertar progressivo em 3 etapas nos últimos instantes do Power Nap. */
  private schedulePowerNapWake(seg: Segment) {
    if (!Number.isFinite(seg.end)) return;
    const dur = seg.end - seg.start;
    if (this.sink.scheduleWakeChime) {
      if (dur >= 60) {
        this.sink.scheduleWakeChime(seg.end - 26, 1);
        this.sink.scheduleWakeChime(seg.end - 14, 2);
        this.sink.scheduleWakeChime(seg.end - 3, 3);
      } else if (dur >= 10) {
        this.sink.scheduleWakeChime(seg.end - dur * 0.35, 1);
        this.sink.scheduleWakeChime(seg.end - dur * 0.2, 2);
        this.sink.scheduleWakeChime(seg.end - Math.max(1, dur * 0.05), 3);
      } else {
        this.sink.scheduleWakeChime(Math.max(seg.start, seg.end - 1), 3);
      }
    } else {
      this.sink.scheduleGong(seg.end, true);
    }
  }

  private isMindfulness(): boolean {
    return this.cfg.finalMode === 'mindfulness';
  }

  private mindfulnessFrequency(): MindfulnessFrequency {
    const f = this.cfg.mindfulnessFrequency;
    return f === 'low' || f === 'moderate' || f === 'high' ? f : DEFAULT_CONFIG.mindfulnessFrequency;
  }

  private mindfulnessVoiceOn(): boolean {
    return typeof this.cfg.mindfulnessVoice === 'boolean'
      ? this.cfg.mindfulnessVoice
      : DEFAULT_CONFIG.mindfulnessVoice;
  }

  private mindfulnessBellOn(): boolean {
    return typeof this.cfg.mindfulnessBell === 'boolean'
      ? this.cfg.mindfulnessBell
      : DEFAULT_CONFIG.mindfulnessBell;
  }

  private mindfulnessVolume(): number {
    const v = this.cfg.mindfulnessVolume;
    return typeof v === 'number' && Number.isFinite(v)
      ? Math.max(0, Math.min(1, v))
      : DEFAULT_CONFIG.mindfulnessVolume;
  }

  private resetMindfulnessState(emitClear: boolean) {
    const hadActive = this.mindfulnessEmittedIndex >= 0;
    this.mindfulnessGeneration++;
    this.sink.stopMindfulness?.();
    this.mindfulnessSeg = null;
    this.mindfulnessCues = [];
    this.mindfulnessScheduleCursor = 0;
    this.mindfulnessEmittedIndex = -1;
    this.mindfulnessFailedReasons.clear();
    this.mindfulnessClosingBellScheduled = false;
    if (emitClear && hadActive) {
      this.emit({
        type: 'mindfulness',
        cue: null,
        index: -1,
        total: 0,
        audioFallback: false,
      });
    }
  }

  private initMindfulnessSegment(seg: Segment) {
    if (this.mindfulnessSeg === seg) return;
    const dur = seg.end - seg.start;
    const raw =
      Number.isFinite(dur) && dur > 0
        ? this.resolveMindfulnessCues(Math.round(dur), this.mindfulnessFrequency())
        : [];
    const cues = raw
      .filter((c) => Number.isFinite(c.at) && c.at >= 0 && c.at < dur)
      .sort((a, b) => a.at - b.at);

    this.mindfulnessSeg = seg;
    this.mindfulnessCues = cues;
    this.mindfulnessScheduleCursor = 0;
    this.mindfulnessEmittedIndex = -1;
    this.mindfulnessFailedReasons.clear();
    this.mindfulnessGeneration++;
    this.mindfulnessClosingBellScheduled = false;

    if (this.mindfulnessVoiceOn() && cues.length > 0 && this.sink.preloadMindfulness) {
      const uniqueIds = Array.from(new Set(cues.map((c) => c.id)));
      void this.sink.preloadMindfulness(uniqueIds).catch(() => undefined);
    }
  }

  private syncMindfulnessClosingBell() {
    if (this.done || !this.isMindfulness()) return;
    const seg = this.mindfulnessSeg;
    if (!seg || !Number.isFinite(seg.end)) return;

    const wantBell = this.mindfulnessBellOn();
    if (wantBell && !this.mindfulnessClosingBellScheduled) {
      if (seg.end > this.sink.now()) {
        this.sink.scheduleGong(seg.end, true);
        this.mindfulnessClosingBellScheduled = true;
      }
    } else if (!wantBell && this.mindfulnessClosingBellScheduled) {
      this.sink.cancelClosingGong?.();
      this.mindfulnessClosingBellScheduled = false;
    }
  }

  private recordMindfulnessFailure(gen: number, idx: number, reason: MindfulnessAudioFailureReason) {
    if (this.done || gen !== this.mindfulnessGeneration) return;
    this.mindfulnessFailedReasons.set(idx, reason);
    if (idx === this.mindfulnessEmittedIndex) {
      const cue = this.mindfulnessCues[idx];
      if (cue) {
        this.emit({
          type: 'mindfulness',
          cue,
          index: idx,
          total: this.mindfulnessCues.length,
          audioFallback: true,
          audioError: reason,
        });
      }
    }
  }

  private scheduleMindfulnessAhead(now: number, horizon: number) {
    const seg = this.mindfulnessSeg;
    if (!seg || this.mindfulnessCues.length === 0) return;
    const voiceEnabled = this.mindfulnessVoiceOn();
    const volume = this.mindfulnessVolume();
    const gen = this.mindfulnessGeneration;

    while (this.mindfulnessScheduleCursor < this.mindfulnessCues.length) {
      const idx = this.mindfulnessScheduleCursor;
      const cue = this.mindfulnessCues[idx];
      const absAt = seg.start + cue.at;
      if (absAt > horizon) break;
      this.mindfulnessScheduleCursor++;

      // Retorno de aba / atraso longo: descarta áudio atrasado para não empilhar falas.
      if (absAt < now - MINDFULNESS_MAX_LATE_SEC) {
        continue;
      }
      if (!voiceEnabled) continue;

      if (!this.sink.scheduleMindfulnessCue) {
        this.recordMindfulnessFailure(gen, idx, 'unsupported');
        continue;
      }
      this.sink.scheduleMindfulnessCue(cue.id, absAt, volume, (reason) => {
        this.recordMindfulnessFailure(gen, idx, reason);
      });
    }
  }

  private syncMindfulnessUi(now: number) {
    if (this.done) return;
    const activeSeg = this.segments[this.index];
    if (!activeSeg || activeSeg.phase !== 'MEDITATION' || !this.isMindfulness()) return;
    if (this.mindfulnessSeg !== activeSeg) {
      this.initMindfulnessSegment(activeSeg);
    }
    if (this.mindfulnessCues.length === 0) return;

    // Avança o cursor de áudio sobre falas já passadas (ex.: retorno de aba) sem empilhar.
    while (
      this.mindfulnessScheduleCursor < this.mindfulnessCues.length &&
      activeSeg.start + this.mindfulnessCues[this.mindfulnessScheduleCursor].at < now - MINDFULNESS_MAX_LATE_SEC
    ) {
      this.mindfulnessScheduleCursor++;
    }

    let target = -1;
    for (let i = 0; i < this.mindfulnessCues.length; i++) {
      const cue = this.mindfulnessCues[i];
      const absAt = activeSeg.start + cue.at;
      if (absAt <= now + 1e-6 || (i === 0 && cue.at === 0)) {
        target = i;
      } else {
        break;
      }
    }

    if (target >= 0 && target !== this.mindfulnessEmittedIndex) {
      this.mindfulnessEmittedIndex = target;
      const cue = this.mindfulnessCues[target];
      const err = this.mindfulnessFailedReasons.get(target);
      this.emit({
        type: 'mindfulness',
        cue,
        index: target,
        total: this.mindfulnessCues.length,
        audioFallback: err !== undefined,
        ...(err ? { audioError: err } : {}),
      });
    }
  }

  /** A locução vale para esta fase? `breath` só importa nas respirações ativas. */
  private voiceOn(breath?: number): boolean {
    const mode = this.cfg.voice;
    if (mode === 'off') return false;
    if (mode === 'intro' && breath !== undefined) return breath <= VOICE_INTRO_BREATHS;
    return true;
  }

  private segmentMethod(seg: Segment): Method | undefined {
    return seg.method ?? this.cfg.method;
  }

  /** A contagem falada dos segundos (2..N) está ativa para o método do segmento? */
  private phaseSecondCountOn(seg?: Segment): boolean {
    const method = seg ? this.segmentMethod(seg) : this.cfg.method;
    if (!supportsPhaseSecondCount(method)) return false;
    return typeof this.cfg.phaseSecondCount === 'boolean'
      ? this.cfg.phaseSecondCount
      : DEFAULT_CONFIG.phaseSecondCount;
  }

  /**
   * Agenda a contagem falada (2, 3, ..., N) nos segundos seguintes de uma fase curta.
   * O 1º segundo é sempre ocupado pelo comando inicial (Inspire / Segure / Expire).
   */
  private schedulePhaseSeconds(seg: Segment, dur: number) {
    if (!this.phaseSecondCountOn(seg) || !this.voiceOn(seg.breath)) return;
    if (!Number.isFinite(dur) || dur < 2) return;
    const countTo = Math.min(MAX_PHASE_SECOND_COUNT, Math.floor(dur + 1e-6));
    const now = this.sink.now();
    for (let s = 2; s <= countTo; s++) {
      const at = seg.start + (s - 1);
      if (at < now - PHASE_SECOND_MAX_LATE_SEC) continue;
      this.sink.schedulePhaseSecond?.(s, at);
    }
  }

  private scheduleAudioFor(seg: Segment) {
    const segMethod = this.segmentMethod(seg);
    const isTransitionFour = seg.method === 'four';
    const turning = segMethod === 'wim' && seg.phase.startsWith('BREATHING_');
    const dur = seg.end - seg.start - (turning ? WIM_TURN : 0);
    switch (seg.phase) {
      case 'PREPARE':
        if (this.voiceOn() && dur>=1 && !(this.cfg.method==='none' && this.isMindfulness())) {
          this.sink.scheduleVoice('prepare', seg.start);
          if (dur>=3 && this.cfg.method!=='none') this.sink.scheduleVoice('start',seg.end-1.45);
        }
        this.scheduleCountdown(seg);
        break;
      case 'TOP_UP':
        if (dur>=1.45 && this.voiceOn(seg.breath)) this.sink.scheduleVoice('more',seg.start);
        this.sink.scheduleBreath('inhale', seg.start, dur);
        break;
      case 'HOLD_FULL':
      case 'HOLD_EMPTY':
        if (dur >= 1 && this.voiceOn(seg.breath)) {
          this.sink.scheduleVoice('hold', seg.start);
          this.schedulePhaseSeconds(seg, dur);
        }
        this.sink.scheduleChime(seg.start);
        break;
      case 'BREATHING_INHALE': {
        const isMilestone =
          !isTransitionFour &&
          this.cfg.milestoneInterval > 0 &&
          seg.breath % this.cfg.milestoneInterval === 0 &&
          seg.breath < this.cfg.breathsPerRound;
        const countingInhaleSeconds =
          this.phaseSecondCountOn(seg) &&
          this.voiceOn(seg.breath) &&
          Number.isFinite(dur) &&
          dur >= 2;
        const milestoneStyle: MilestoneStyle | null = !isMilestone
          ? null
          : countingInhaleSeconds
            ? this.cfg.milestoneStyle === 'voice'
              ? null
              : 'bell'
            : this.cfg.milestoneStyle;
        const milestoneUsesVoice =
          milestoneStyle === 'voice' || milestoneStyle === 'both';
        const isLastBreaths =
          !isTransitionFour &&
          this.cfg.breathsPerRound > LAST_BREATHS_WARNING &&
          seg.breath === this.cfg.breathsPerRound - (LAST_BREATHS_WARNING - 1);

        // Quando a contagem por segundo está ativa e elegível na inspiração, prioriza
        // sempre "Inspira" + segundos (2..N) em todos os ciclos, preservando apenas
        // os sinais não vocais (sino do marco / toque de últimas 3). Nos demais modos,
        // evita sobrepor "Inspira" com marcos vocais ou aviso vocal de últimas 3.
        const announceLast =
          !countingInhaleSeconds &&
          isLastBreaths &&
          dur >= 1.45 &&
          this.voiceOn(seg.breath) &&
          !milestoneUsesVoice;
        const spokeInhale = !milestoneUsesVoice && !announceLast && this.voiceOn(seg.breath);
        if (spokeInhale) {
          this.sink.scheduleVoice('inhale', seg.start);
        }
        this.sink.scheduleBreath('inhale', seg.start, dur);
        if (spokeInhale) {
          this.schedulePhaseSeconds(seg, dur);
        }
        if (seg.breath === 1) this.sink.setAmbience('breathing', seg.start);
        if (milestoneStyle) {
          this.sink.scheduleMilestone?.(seg.breath, milestoneStyle, seg.start, dur);
        }
        if (isLastBreaths) {
          if (this.sink.scheduleLastBreaths) this.sink.scheduleLastBreaths(seg.start);
          else this.sink.scheduleChime(seg.start);
          if (announceLast) {
            this.sink.scheduleVoice('last3', seg.start);
          }
        }
        break;
      }
      case 'BREATHING_EXHALE':
        if (this.voiceOn(seg.breath)) this.sink.scheduleVoice('exhale', seg.start);
        this.sink.scheduleBreath('exhale', seg.start, dur);
        this.schedulePhaseSeconds(seg, dur);
        break;
      case 'APNEA':
        if (this.voiceOn()) this.sink.scheduleVoice('hold', seg.start);
        if (this.sink.scheduleApneaStart) this.sink.scheduleApneaStart(seg.start);
        else this.sink.scheduleChime(seg.start);
        this.sink.setAmbience('hold', seg.start);
        this.scheduleCountdown(seg);
        break;
      case 'RECOVERY_HOLD':
        // A respiração profunda de recuperação do WHM.
        if (this.voiceOn()) this.sink.scheduleVoice('deep', seg.start);
        this.sink.scheduleBreath('recovery', seg.start, Math.min(2.5, dur));
        this.sink.setAmbience('breathing', seg.start);
        this.scheduleCountdown(seg);
        break;
      case 'RECOVERY_RELEASE':
        // Solta o ar retido antes do próximo round.
        if (this.voiceOn()) this.sink.scheduleVoice('release', seg.start);
        this.sink.scheduleBreath('exhale', seg.start, dur);
        if(this.voiceOn() && dur>=2.6 && seg.round+1<this.cfg.rounds){
          this.sink.scheduleVoice(seg.round+2===this.cfg.rounds?'last':'next',seg.end-1.5);
        }
        break;
      case 'MEDITATION': {
        const mindfulness = this.isMindfulness();
        const finalSoundscape: FinalSoundscape =
          this.cfg.method === 'none' && this.cfg.finalSoundscape === 'same'
            ? this.cfg.soundscape
            : this.cfg.finalSoundscape;
        if (!mindfulness) {
          if (this.voiceOn() && dur > 2) {
            this.sink.scheduleVoice(this.cfg.finalMode === 'powernap' ? 'relax' : 'meditate', seg.start);
          }
          if (this.voiceOn() && dur >= 12 && this.cfg.finalMode === 'meditation' && !this.cfg.medPace) {
            this.sink.scheduleVoice('natural', seg.start + 4);
          }
        }
        this.sink.enterFinalPhase?.(
          {
            mode: this.cfg.finalMode,
            soundscape: finalSoundscape,
            napAudio: mindfulness ? 'none' : this.cfg.napAudio,
            durationSec: dur,
          },
          seg.start,
        );
        this.sink.setAmbience('meditation', seg.start);
        if (this.cfg.finalMode === 'powernap') {
          this.schedulePowerNapWake(seg);
        } else if (mindfulness) {
          this.initMindfulnessSegment(seg);
          this.syncMindfulnessClosingBell();
        } else {
          this.sink.scheduleGong(seg.start);
          if (Number.isFinite(seg.end)) this.sink.scheduleGong(seg.end, true);
        }
        break;
      }
      default:
        break;
    }
  }

  private onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      this.lookahead = LOOKAHEAD_HIDDEN_SEC;
      this.scheduleAhead();
    } else {
      this.lookahead = LOOKAHEAD_VISIBLE_SEC;
      // Fast-forward imediato: o rAF não roda em aba oculta.
      this.advance(this.sink.now());
    }
  };
}
