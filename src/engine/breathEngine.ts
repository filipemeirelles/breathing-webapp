import type { ExerciseConfig, FinalMode, FinalSoundscape, MilestoneStyle, NapAudioMode, Phase } from '../types';
import {
  WIM_TURN, buildTimeline,
  resolveRetention,
  restartApnea,
  restartBreathing,
  restartMeditation,
  restartPrepare,
  restartRelease,
  type Segment,
} from './timeline';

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
  /** `closing` = gongo de encerramento, mais suave que o de abertura. */
  scheduleGong(atTime: number, closing?: boolean): void;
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
      seconds: number;
      /** Duração do segmento em s; Infinity nas fases livres (count-up). */
      start: number; duration: number;
    }
  | { type: 'tick'; seconds: number }
  | {
      type: 'complete';
      roundsCompleted: number;
      elapsedSeconds: number;
      retentionSeconds: number[];
      meditationSeconds: number;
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

  constructor(sink: AudioSink, config: ExerciseConfig) {
    this.sink = sink;
    this.cfg = config;
  }

  onEvent(cb: (e: EngineEvent) => void) {
    this.listener = cb;
  }

  start() {
    const t0 = this.sink.now() + START_DELAY_SEC;
    this.startedAt = t0;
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
    this.sink.cancelScheduled();
    this.done = true;
  }

  elapsedSeconds() {
    return Math.max(0,Math.floor(this.sink.now()-this.startedAt));
  }

  // Um salto substitui a fila inteira. Nenhum round ignorado vira resultado.
  navigate(target:'session'|'round'|'final') {
    const current=this.segments[this.index];
    if(this.done || !current)return;
    const now=this.sink.now()+START_DELAY_SEC;
    if(target==='session'){
      this.startedAt=now;
      this.retention=[];
      this.segments=buildTimeline(this.cfg,now);
    }else if(target==='final'){
      if(!this.cfg.meditationSeconds || current.phase==='MEDITATION')return;
      this.segments=restartMeditation(this.cfg,now);
    }else{
      if(current.round<0 || current.phase==='MEDITATION')return;
      this.retention=this.retention.slice(0,current.round);
      this.segments=restartBreathing(this.cfg,current.round,now);
    }
    this.index=this.scheduleCursor=0;
    this.sink.cancelScheduled();
    this.emitSegment(this.segments[0]);
    this.scheduleAhead();
  }

  async pause() {
    if (this.paused || this.done) return;
    this.paused = true;
    await this.sink.suspend();
  }

  async resume() {
    if (!this.paused) return;
    this.paused = false;
    this.scheduleAhead();
    await this.sink.resume();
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
        rebuilt = restartBreathing(this.cfg, seg.round, now);
        spliceIdx = this.segments.findIndex((s) => s.round === seg.round);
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
    this.segments = [...this.segments.slice(0, spliceIdx), ...rebuilt];
    this.index = spliceIdx;
    this.scheduleCursor = spliceIdx;
    this.sink.cancelScheduled();
    this.emitSegment(this.segments[this.index]);
    this.scheduleAhead();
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
    this.emit({
      type: 'segment',
      phase: seg.phase,
      round: Math.max(0, seg.round),
      breath: seg.breath,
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
      this.emit({ type: 'tick', seconds: secs });
    }
  }

  private finish(now: number, completed=false) {
    if (this.done) return;
    const seg = this.segments[this.index];
    let meditationActual = 0;
    if (seg?.phase === 'MEDITATION') {
      meditationActual = Math.round(Math.min(now, seg.end) - seg.start);
    }
    const elapsed = Math.max(0, Math.round(now - this.startedAt));
    const retention = [...this.retention];
    this.stop();
    if (completed && this.voiceOn()) this.sink.scheduleVoice('done',this.sink.now());
    this.emit({
      type: 'complete',
      roundsCompleted: retention.length,
      elapsedSeconds: elapsed,
      retentionSeconds: retention,
      meditationSeconds: meditationActual,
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

  /** A locução vale para esta fase? `breath` só importa nas respirações ativas. */
  private voiceOn(breath?: number): boolean {
    const mode = this.cfg.voice;
    if (mode === 'off') return false;
    if (mode === 'intro' && breath !== undefined) return breath <= VOICE_INTRO_BREATHS;
    return true;
  }

  private scheduleAudioFor(seg: Segment) {
    const turning=this.cfg.method==='wim'&&seg.phase.startsWith('BREATHING_')
    const dur = seg.end - seg.start - (turning?WIM_TURN:0)
    switch (seg.phase) {
      case 'PREPARE':
        if (this.voiceOn() && dur>=1) {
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
        if(dur>=1 && this.voiceOn(seg.breath)) this.sink.scheduleVoice('hold',seg.start);
        this.sink.scheduleChime(seg.start);
        break;
      case 'BREATHING_INHALE': {
        const isMilestone =
          this.cfg.milestoneInterval > 0 &&
          seg.breath % this.cfg.milestoneInterval === 0 &&
          seg.breath < this.cfg.breathsPerRound;
        const milestoneUsesVoice =
          isMilestone && (this.cfg.milestoneStyle === 'voice' || this.cfg.milestoneStyle === 'both');
        const isLastBreaths =
          this.cfg.breathsPerRound > LAST_BREATHS_WARNING &&
          seg.breath === this.cfg.breathsPerRound - (LAST_BREATHS_WARNING - 1);

        // Evita sobrepor "Inspira" com a locução numérica do marco (ex.: "Dez").
        const announceLast = isLastBreaths && dur >= 1.45 && this.voiceOn(seg.breath) && !milestoneUsesVoice;
        if (!milestoneUsesVoice && !announceLast && this.voiceOn(seg.breath)) {
          this.sink.scheduleVoice('inhale', seg.start);
        }
        this.sink.scheduleBreath('inhale', seg.start, dur);
        if (seg.breath === 1) this.sink.setAmbience('breathing', seg.start);
        if (isMilestone) {
          this.sink.scheduleMilestone?.(seg.breath, this.cfg.milestoneStyle, seg.start, dur);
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
      case 'MEDITATION':
        if (this.voiceOn() && dur>2) this.sink.scheduleVoice(this.cfg.finalMode==='powernap'?'relax':'meditate',seg.start);
        if(this.voiceOn() && dur>=12 && this.cfg.finalMode==='meditation' && !this.cfg.medPace) this.sink.scheduleVoice('natural',seg.start+4);
        this.sink.enterFinalPhase?.(
          {
            mode: this.cfg.finalMode,
            soundscape: this.cfg.finalSoundscape,
            napAudio: this.cfg.napAudio,
            durationSec: dur,
          },
          seg.start,
        );
        this.sink.setAmbience('meditation', seg.start);
        if (this.cfg.finalMode === 'powernap') {
          this.schedulePowerNapWake(seg);
        } else {
          this.sink.scheduleGong(seg.start);
          if (Number.isFinite(seg.end)) this.sink.scheduleGong(seg.end, true);
        }
        break;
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
