import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ExerciseConfig,
  MilestoneStyle,
  MindfulnessAudioFailureReason,
  MindfulnessCue,
} from '../types';
import { DEFAULT_CONFIG } from '../types';
import {
  BreathEngine,
  type AudioSink,
  type EngineEvent,
  type FinalPhaseAudioOptions,
  type VoiceCue,
} from './breathEngine';

interface SinkCall {
  kind: string;
  at: number;
  duration?: number;
  final?: boolean;
  cue?: VoiceCue;
  second?: number;
  cueId?: string;
  volume?: number;
  closing?: boolean;
  breath?: number;
  style?: MilestoneStyle;
  stage?: 1 | 2 | 3;
  finalOpts?: FinalPhaseAudioOptions;
}

interface SinkOverrides {
  onMindfulnessCue?: (
    id: string,
    atTime: number,
    volume: number,
    onFailure?: (reason: MindfulnessAudioFailureReason) => void,
  ) => void;
  omitMindfulnessCue?: boolean;
}

/** Relógio de áudio falso: o teste avança `t` e chama o agendador à mão. */
function makeSink(overrides: SinkOverrides = {}) {
  const calls: SinkCall[] = [];
  let t = 0;
  let stopMindfulnessCount = 0;
  const preloaded: string[][] = [];
  const sink: AudioSink = {
    now: () => t,
    scheduleBreath: (type, at, duration) => calls.push({ kind: type, at, duration }),
    scheduleVoice: (cue, at) => calls.push({ kind: 'voice', at, cue }),
    schedulePhaseSecond: (second, at) => calls.push({ kind: 'phaseSecond', at, second }),
    scheduleMilestone: (breath, style, at) => calls.push({ kind: 'milestone', at, breath, style }),
    scheduleLastBreaths: (at) => calls.push({ kind: 'lastBreaths', at }),
    scheduleApneaStart: (at) => calls.push({ kind: 'apneaStart', at }),
    enterFinalPhase: (finalOpts, at) => calls.push({ kind: 'enterFinal', at, finalOpts }),
    scheduleWakeChime: (at, stage) => calls.push({ kind: 'wake', at, stage }),
    ...(overrides.omitMindfulnessCue
      ? {}
      : {
          scheduleMindfulnessCue: (id, at, volume, onFailure) => {
            calls.push({ kind: 'mindfulnessCue', at, cueId: id, volume });
            overrides.onMindfulnessCue?.(id, at, volume, onFailure);
          },
        }),
    stopMindfulness: () => {
      stopMindfulnessCount++;
      calls.push({ kind: 'stopMindfulness', at: t });
    },
    preloadMindfulness: async (ids) => {
      preloaded.push(ids);
    },
    scheduleGong: (at, closing) => calls.push({ kind: 'gong', at, closing }),
    cancelClosingGong: () => calls.push({ kind: 'cancelClosingGong', at: t }),
    scheduleChime: (at) => calls.push({ kind: 'chime', at }),
    scheduleTick: (at, final) => calls.push({ kind: 'tick', at, final }),
    setAmbience: () => undefined,
    cancelScheduled: () => calls.push({ kind: 'cancelScheduled', at: t }),
    suspend: async () => undefined,
    resume: async () => undefined,
  };
  return {
    sink,
    calls,
    preloaded,
    getStopMindfulnessCount: () => stopMindfulnessCount,
    setTime: (v: number) => {
      t = v;
    },
  };
}

const config: ExerciseConfig = {
  ...DEFAULT_CONFIG,
  rounds: 1,
  breathsPerRound: 2,
  breathPaceMs: 1000,
  apneaTimesSeconds: [10],
  recoveryHoldSeconds: 5,
  prepSeconds: 0,
};

let intervalCb: (() => void) | null = null;
let visibilityListeners: (() => void)[] = [];
let visibilityState: 'visible' | 'hidden' = 'visible';

beforeEach(() => {
  visibilityListeners = [];
  visibilityState = 'visible';
  vi.stubGlobal('window', {
    setInterval: (cb: () => void) => {
      intervalCb = cb;
      return 1;
    },
  });
  vi.stubGlobal('document', {
    addEventListener: (event: string, cb: () => void) => {
      if (event === 'visibilitychange') visibilityListeners.push(cb);
    },
    removeEventListener: (event: string, cb: () => void) => {
      if (event === 'visibilitychange') {
        visibilityListeners = visibilityListeners.filter((fn) => fn !== cb);
      }
    },
    get visibilityState() {
      return visibilityState;
    },
  });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal('clearInterval', () => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  intervalCb = null;
  visibilityListeners = [];
});

function setVisibility(state: 'visible' | 'hidden') {
  visibilityState = state;
  for (const cb of visibilityListeners) cb();
}

function runTo(engine: BreathEngine, setTime: (v: number) => void, end: number) {
  for (let t = 0; t <= end; t += 0.05) {
    setTime(t);
    intervalCb?.();
    // advance é privado; o rAF não roda aqui, então chamamos via cast.
    (engine as unknown as { advance(n: number): void }).advance(t);
  }
}

describe('BreathEngine voice guide', () => {
  const voiceConfig: ExerciseConfig = { ...config, breathsPerRound: 8, voice: 'always' };

  function cues(cfg: ExerciseConfig) {
    const { sink, calls, setTime } = makeSink();
    const engine = new BreathEngine(sink, cfg);
    engine.start();
    runTo(engine, setTime, 60);
    return calls.filter((c) => c.kind === 'voice').map((c) => c.cue);
  }

  it("speaks 'inhale'/'exhale' on every breath in always mode", () => {
    const all = cues(voiceConfig);
    expect(all.filter((c) => c === 'inhale')).toHaveLength(8);
    expect(all.filter((c) => c === 'exhale')).toHaveLength(8);
    // Fases de retenção e recuperação também têm locução
    expect(all).toContain('hold');
    expect(all).toContain('deep');
    expect(all).toContain('release');
    // A voz fala no início da fase: inspira, expira, inspira...
    expect(all.slice(0, 4)).toEqual(['inhale', 'exhale', 'inhale', 'exhale']);
  });

  it('speaks only on the first breaths of each round in intro mode', () => {
    const intro = cues({ ...voiceConfig, voice: 'intro' });
    expect(intro.filter((c) => c === 'inhale')).toHaveLength(5);
    expect(intro.filter((c) => c === 'exhale')).toHaveLength(5);
    expect(intro).toContain('hold');
  });

  it('is silent when the voice is off', () => {
    expect(cues({ ...voiceConfig, voice: 'off' })).toHaveLength(0);
  });
});

describe('BreathEngine counting milestones and distinct phase signals', () => {
  it('triggers milestones every 10 breaths (excluding final breath) and separates last-3 from apnea', () => {
    const { sink, calls, setTime } = makeSink();
    const engine = new BreathEngine(sink, {
      ...config,
      breathsPerRound: 30,
      breathPaceMs: 500,
      milestoneInterval: 10,
      milestoneStyle: 'bell',
      voice: 'off',
    });
    engine.start();
    runTo(engine, setTime, 60);

    const milestones = calls.filter((c) => c.kind === 'milestone');
    expect(milestones.map((m) => m.breath)).toEqual([10, 20]);
    expect(milestones.every((m) => m.style === 'bell')).toBe(true);

    // Últimas 3 respirações e entrada da apneia usam sinais distintos
    expect(calls.filter((c) => c.kind === 'lastBreaths')).toHaveLength(1);
    expect(calls.filter((c) => c.kind === 'apneaStart')).toHaveLength(1);
  });

  it('suppresses inhale voice on milestone breaths when milestone uses voice', () => {
    const { sink, calls, setTime } = makeSink();
    const engine = new BreathEngine(sink, {
      ...config,
      breathsPerRound: 15,
      breathPaceMs: 500,
      milestoneInterval: 5,
      milestoneStyle: 'voice',
      voice: 'always',
    });
    engine.start();
    runTo(engine, setTime, 40);

    const milestones = calls.filter((c) => c.kind === 'milestone');
    expect(milestones.map((m) => m.breath)).toEqual([5, 10]);
    // 15 respirações - 2 marcos vocais (5 e 10) = 13 "inhale"
    expect(calls.filter((c) => c.kind === 'voice' && c.cue === 'inhale')).toHaveLength(13);
  });

  it('skips milestones when milestoneInterval is 0', () => {
    const { sink, calls, setTime } = makeSink();
    const engine = new BreathEngine(sink, {
      ...config,
      breathsPerRound: 20,
      breathPaceMs: 500,
      milestoneInterval: 0,
    });
    engine.start();
    runTo(engine, setTime, 40);
    expect(calls.filter((c) => c.kind === 'milestone')).toHaveLength(0);
  });
});

describe('BreathEngine meditation and power nap', () => {
  it('opens with a normal gong and closes with a softer one in meditation mode', () => {
    const { sink, calls, setTime } = makeSink();
    const engine = new BreathEngine(sink, { ...config, meditationSeconds: 5, finalMode: 'meditation' });
    engine.start();
    runTo(engine, setTime, 40);
    const gongs = calls.filter((c) => c.kind === 'gong');
    expect(gongs).toHaveLength(2);
    expect(gongs[0].closing).toBeFalsy();
    expect(gongs[1].closing).toBe(true);
    expect(gongs[1].at - gongs[0].at).toBeCloseTo(5, 1);
  });

  it('uses enterFinalPhase and 3-stage progressive wake chimes in powernap mode without harsh gongs', () => {
    const { sink, calls, setTime } = makeSink();
    const engine = new BreathEngine(sink, {
      ...config,
      meditationSeconds: 120,
      finalMode: 'powernap',
      finalSoundscape: 'cocoon',
      napAudio: 'binaural_bilateral',
    });
    engine.start();
    runTo(engine, setTime, 150);

    expect(calls.filter((c) => c.kind === 'gong')).toHaveLength(0);
    const finalEntries = calls.filter((c) => c.kind === 'enterFinal');
    expect(finalEntries).toHaveLength(1);
    expect(finalEntries[0].finalOpts).toEqual({
      mode: 'powernap',
      soundscape: 'cocoon',
      napAudio: 'binaural_bilateral',
      durationSec: 120,
    });

    const wakes = calls.filter((c) => c.kind === 'wake');
    expect(wakes.map((w) => w.stage)).toEqual([1, 2, 3]);
    // Os 3 toques crescentes acontecem nos últimos 26s, 14s e 3s antes do fim
    expect(wakes[1].at - wakes[0].at).toBeCloseTo(12, 1);
    expect(wakes[2].at - wakes[1].at).toBeCloseTo(11, 1);
  });
});

describe('BreathEngine countdown cues', () => {
  it('schedules 3 ticks before the end of apnea and recovery, last one final', () => {
    const { sink, calls, setTime } = makeSink();
    const engine = new BreathEngine(sink, config);
    engine.start();
    // t0 = 0.1; respiração 4s → apnéia 4.1–14.1 → recuperação 14.1–19.1
    runTo(engine, setTime, 20);
    const ticks = calls.filter((c) => c.kind === 'tick');
    expect(ticks.map((c) => Number(c.at.toFixed(2)))).toEqual([11.1, 12.1, 13.1, 16.1, 17.1, 18.1]);
    expect(ticks.map((c) => c.final)).toEqual([false, false, true, false, false, true]);
  });

  it('emits segment durations, Infinity for free retention', () => {
    const { sink, setTime } = makeSink();
    const engine = new BreathEngine(sink, { ...config, retentionMode: 'countup' });
    const events: EngineEvent[] = [];
    engine.onEvent((e) => events.push(e));
    engine.start();
    runTo(engine, setTime, 6);
    const segs = events.filter((e) => e.type === 'segment');
    expect(segs[0]).toMatchObject({ phase: 'BREATHING_INHALE', duration: 1 });
    const apnea = segs.find((e) => e.phase === 'APNEA');
    expect(apnea?.duration).toBe(Infinity);
  });

  it('skips ticks when countdown cues are off', () => {
    const { sink, calls, setTime } = makeSink();
    const engine = new BreathEngine(sink, { ...config, countdownCues: false });
    engine.start();
    runTo(engine, setTime, 20);
    expect(calls.some((c) => c.kind === 'tick')).toBe(false);
  });
});
it('antecipa uma retenção cronometrada sem duplicar a recuperação', () => {
  const { sink, calls, setTime } = makeSink();
  const engine = new BreathEngine(sink, config);
  engine.start();
  runTo(engine, setTime, 6);
  engine.endRetentionNow();
  expect(calls.filter((c) => c.kind === 'recovery')).toHaveLength(1);
  engine.stop();
});

it('evita sobrepor últimas três e inspira e conclui com uma única fala quando contagem está desligada', () => {
  const { sink, calls, setTime } = makeSink();
  const engine = new BreathEngine(sink, {
    ...config,
    method: 'box',
    breathsPerRound: 4,
    breathPaceMs: 2000,
    fullSeconds: 2,
    emptySeconds: 2,
    phaseSecondCount: false,
  });
  engine.start();
  runTo(engine, setTime, 35);
  const voices = calls.filter((c) => c.kind === 'voice');
  expect(voices.filter((c) => c.cue === 'last3')).toHaveLength(1);
  expect(voices.filter((c) => c.cue === 'done')).toHaveLength(1);
  expect(voices.filter((c) => c.cue === 'hold')).toHaveLength(8);
  expect(new Set(voices.map((c) => c.at)).size).toBe(voices.length);
});

it('não anuncia conclusão ao interromper uma sessão', async () => {
  const { sink, calls, setTime } = makeSink();
  const engine = new BreathEngine(sink, config);
  engine.start();
  runTo(engine, setTime, 1);
  await engine.pause();
  await engine.resume();
  engine.finishEarly();
  expect(calls.some((c) => c.cue === 'done')).toBe(false);
});

it.each(['final', 'round', 'session'] as const)(
  'navega pela pausa sem contar rounds ignorados: %s',
  async (target) => {
    const { sink, setTime } = makeSink();
    const events: EngineEvent[] = [];
    const engine = new BreathEngine(sink, { ...config, rounds: 3, meditationSeconds: 60 });
    engine.onEvent((e) => events.push(e));
    engine.start();
    runTo(engine, setTime, 22);
    await engine.pause();
    engine.navigate(target);
    expect(events.at(-1)).toMatchObject({
      type: 'segment',
      phase: target === 'final' ? 'MEDITATION' : 'BREATHING_INHALE',
      round: target === 'session' ? 0 : target === 'round' ? 1 : 2,
    });
    await engine.resume();
    setTime(25);
    engine.finishEarly();
    expect(events.at(-1)).toMatchObject({
      type: 'complete',
      retentionSeconds: target === 'session' ? [] : [10],
      meditationSeconds: target === 'final' ? 3 : 0,
      elapsedSeconds: target === 'session' ? 3 : 25,
    });
  },
);

describe('BreathEngine mindfulness guided mode', () => {
  const sampleCues: MindfulnessCue[] = [
    { at: 0, id: 'mf-open', text: 'Deixe a respiração seguir seu ritmo natural.', stage: 'Abertura' },
    { at: 10, id: 'mf-body', text: 'Sinta os pontos de apoio do seu corpo.', stage: 'Corpo' },
    { at: 25, id: 'mf-return', text: 'Se a mente se distraiu, volte com gentileza.', stage: 'Presença' },
    { at: 45, id: 'mf-close', text: 'Movimente os dedos devagar.', stage: 'Encerramento' },
  ];

  const mindfulnessConfig: ExerciseConfig = {
    ...DEFAULT_CONFIG,
    method: 'none',
    prepSeconds: 5,
    meditationSeconds: 60,
    finalMode: 'mindfulness',
    finalSoundscape: 'breeze',
    napAudio: 'binaural_nap',
    medPace: 5,
    voice: 'always',
    mindfulnessFrequency: 'moderate',
    mindfulnessVoice: true,
    mindfulnessText: true,
    mindfulnessVolume: 0.75,
    mindfulnessBell: true,
  };

  it('integrates real mindfulness scripts, suppresses breathing/nap cues, and rings only closing bell when enabled', () => {
    const { sink, calls, preloaded, setTime } = makeSink();
    const events: EngineEvent[] = [];
    const engine = new BreathEngine(sink, {
      ...mindfulnessConfig,
      prepSeconds: 5,
      meditationSeconds: 600,
    });
    engine.onEvent((e) => events.push(e));
    engine.start();

    // Avança em passos de 0.5s ao longo dos 605.1s (5s preparo + 600s mindfulness)
    for (let t = 0; t <= 606; t += 0.5) {
      setTime(t);
      intervalCb?.();
      (engine as unknown as { advance(n: number): void }).advance(t);
    }

    // Não dispara falas da respiração (prepare, meditate, natural, done) nem alarme de cochilo
    expect(calls.filter((c) => c.kind === 'voice')).toHaveLength(0);
    expect(calls.filter((c) => c.kind === 'wake')).toHaveLength(0);

    // enterFinalPhase força napAudio: 'none' mesmo preservado na config
    const finalEntry = calls.find((c) => c.kind === 'enterFinal');
    expect(finalEntry?.finalOpts).toEqual({
      mode: 'mindfulness',
      soundscape: 'breeze',
      napAudio: 'none',
      durationSec: 600,
    });

    // Apenas sino final opcional (closing: true), sem gongo de abertura
    const gongs = calls.filter((c) => c.kind === 'gong');
    expect(gongs).toHaveLength(1);
    expect(gongs[0].closing).toBe(true);
    expect(gongs[0].at).toBeCloseTo(605.1, 1);

    // 8 orientações do roteiro padrão de 10 min moderado, agendadas e emitidas na ordem exata
    const cueCalls = calls.filter((c) => c.kind === 'mindfulnessCue');
    const cueEvents = events.filter((e) => e.type === 'mindfulness');
    expect(cueCalls).toHaveLength(8);
    expect(cueEvents).toHaveLength(8);
    expect(cueCalls.every((c) => c.volume === 0.75)).toBe(true);
    expect(cueEvents[0]).toMatchObject({
      type: 'mindfulness',
      index: 0,
      total: 8,
      audioFallback: false,
      cue: { at: 0, id: 'mf-natural-breath', stage: 'Abertura' },
    });
    expect(cueEvents.at(-1)).toMatchObject({
      type: 'mindfulness',
      index: 7,
      total: 8,
      cue: { at: 580, id: 'mf-close-fingers', stage: 'Encerramento' },
    });
    expect(preloaded).toHaveLength(1);
    expect(preloaded[0]).toContain('mf-natural-breath');

    expect(events.at(-1)).toMatchObject({
      type: 'complete',
      meditationSeconds: 600,
      retentionSeconds: [],
    });
  });

  it('omits closing bell when mindfulnessBell is false and skips voice calls when mindfulnessVoice is false', () => {
    const { sink, calls, setTime } = makeSink();
    const events: EngineEvent[] = [];
    const engine = new BreathEngine(
      sink,
      {
        ...mindfulnessConfig,
        prepSeconds: 0,
        mindfulnessVoice: false,
        mindfulnessBell: false,
      },
      { getMindfulnessCues: () => sampleCues },
    );
    engine.onEvent((e) => events.push(e));
    engine.start();
    runTo(engine, setTime, 62);

    expect(calls.filter((c) => c.kind === 'gong')).toHaveLength(0);
    expect(calls.filter((c) => c.kind === 'mindfulnessCue')).toHaveLength(0);

    const cueEvents = events.filter((e) => e.type === 'mindfulness');
    expect(cueEvents).toHaveLength(4);
    expect(cueEvents.every((e) => !e.audioFallback)).toBe(true);
  });

  it('falls back to text on missing or async-failed clip while preserving the session clock', () => {
    let failSecondCueAsync: ((reason: MindfulnessAudioFailureReason) => void) | null = null;
    const { sink, setTime } = makeSink({
      onMindfulnessCue: (id, _at, _vol, onFailure) => {
        if (id === 'mf-open') onFailure?.('missing');
        if (id === 'mf-body') failSecondCueAsync = onFailure ?? null;
      },
    });
    const events: EngineEvent[] = [];
    const engine = new BreathEngine(
      sink,
      {
        ...mindfulnessConfig,
        prepSeconds: 0,
        mindfulnessText: false,
      },
      { getMindfulnessCues: () => sampleCues },
    );
    engine.onEvent((e) => events.push(e));
    engine.start();

    // Falha síncrona na abertura já emite audioFallback: true uma única vez
    const afterStart = events.filter((e) => e.type === 'mindfulness');
    expect(afterStart).toHaveLength(1);
    expect(afterStart[0]).toMatchObject({
      type: 'mindfulness',
      index: 0,
      audioFallback: true,
      audioError: 'missing',
    });

    // Avança até a segunda orientação (at: 10 -> absAt 10.1)
    runTo(engine, setTime, 12);
    const secondBeforeFailure = events.filter((e) => e.type === 'mindfulness').at(-1);
    expect(secondBeforeFailure).toMatchObject({
      type: 'mindfulness',
      index: 1,
      audioFallback: false,
    });

    // Falha assíncrona ativa o fallback para texto sem interromper o relógio
    const triggerAsyncFailure = failSecondCueAsync as ((reason: MindfulnessAudioFailureReason) => void) | null;
    triggerAsyncFailure?.('load_error');
    const secondAfterFailure = events.filter((e) => e.type === 'mindfulness').at(-1);
    expect(secondAfterFailure).toMatchObject({
      type: 'mindfulness',
      index: 1,
      audioFallback: true,
      audioError: 'load_error',
    });

    // Relógio continua normalmente até o fim da etapa
    for (let t = 12.05; t <= 61; t += 0.5) {
      setTime(t);
      intervalCb?.();
      (engine as unknown as { advance(n: number): void }).advance(t);
    }
    expect(events.at(-1)).toMatchObject({
      type: 'complete',
      meditationSeconds: 60,
    });
  });

  it('pauses mid-speech and resumes without duplicating cues, and freezes elapsed clocks', async () => {
    const { sink, calls, getStopMindfulnessCount, setTime } = makeSink();
    const events: EngineEvent[] = [];
    const engine = new BreathEngine(
      sink,
      { ...mindfulnessConfig, prepSeconds: 0 },
      { getMindfulnessCues: () => sampleCues },
    );
    engine.onEvent((e) => events.push(e));
    engine.start();

    runTo(engine, setTime, 12);
    expect(calls.filter((c) => c.kind === 'mindfulnessCue').map((c) => c.cueId)).toEqual([
      'mf-open',
      'mf-body',
    ]);
    const elapsedBeforePause = engine.elapsedSeconds();
    const stageBeforePause = engine.segmentElapsedSeconds();

    // Pausa no meio da fala: não chama stopMindfulness (AudioContext.suspend congela o áudio)
    await engine.pause();
    expect(getStopMindfulnessCount()).toBe(0);
    expect(engine.elapsedSeconds()).toBe(elapsedBeforePause);
    expect(engine.segmentElapsedSeconds()).toBeCloseTo(stageBeforePause, 4);

    // Retoma sem duplicar a fala em andamento nem o evento de UI
    await engine.resume();
    intervalCb?.();
    (engine as unknown as { advance(n: number): void }).advance(12);

    expect(calls.filter((c) => c.kind === 'mindfulnessCue').map((c) => c.cueId)).toEqual([
      'mf-open',
      'mf-body',
    ]);
    expect(events.filter((e) => e.type === 'mindfulness')).toHaveLength(2);
  });

  it('does not stack missed speeches when returning to tab after background jump', () => {
    const { sink, calls, setTime } = makeSink();
    const events: EngineEvent[] = [];
    const engine = new BreathEngine(
      sink,
      { ...mindfulnessConfig, prepSeconds: 0 },
      { getMindfulnessCues: () => sampleCues },
    );
    engine.onEvent((e) => events.push(e));
    engine.start();

    // Apenas a abertura tocou em t=0.1
    runTo(engine, setTime, 2);
    expect(calls.filter((c) => c.kind === 'mindfulnessCue').map((c) => c.cueId)).toEqual(['mf-open']);

    // Aba vai para segundo plano e o relógio salta de 2s para 32s (pulando at=10 e at=25)
    setVisibility('hidden');
    setTime(32);
    setVisibility('visible');
    intervalCb?.();

    // Nenhuma das falas atrasadas (at=10 ou at=25) é empilhada no áudio
    expect(calls.filter((c) => c.kind === 'mindfulnessCue').map((c) => c.cueId)).toEqual(['mf-open']);
    // UI salta direto para a orientação mais recente (at=25) sem rajada intermediária
    const uiCueIds = events.filter((e) => e.type === 'mindfulness').map((e) => e.cue?.id);
    expect(uiCueIds).toEqual(['mf-open', 'mf-return']);

    // Próxima orientação futura (at=45) toca normalmente no horário
    for (let t = 32.5; t <= 46; t += 0.5) {
      setTime(t);
      intervalCb?.();
      (engine as unknown as { advance(n: number): void }).advance(t);
    }
    expect(calls.filter((c) => c.kind === 'mindfulnessCue').map((c) => c.cueId)).toEqual([
      'mf-open',
      'mf-close',
    ]);
  });

  it('handles early transition from breathing, phase restart, session reset, and clean early stop', async () => {
    const { sink, calls, getStopMindfulnessCount, setTime } = makeSink();
    const events: EngineEvent[] = [];
    const engine = new BreathEngine(
      sink,
      {
        ...config,
        rounds: 2,
        meditationSeconds: 60,
        finalMode: 'mindfulness',
        mindfulnessVoice: true,
        mindfulnessBell: true,
      },
      { getMindfulnessCues: () => sampleCues },
    );
    engine.onEvent((e) => events.push(e));
    engine.start();

    // Durante respiração, pausa e pula antecipadamente para mindfulness
    runTo(engine, setTime, 3);
    await engine.pause();
    engine.navigate('final');
    await engine.resume();
    intervalCb?.();
    (engine as unknown as { advance(n: number): void }).advance(3.1);

    expect(calls.filter((c) => c.kind === 'mindfulnessCue').map((c) => c.cueId)).toEqual(['mf-open']);

    // Reinicia a fase de mindfulness do zero em t=15
    setTime(15);
    engine.restartCurrentPhase();
    expect(getStopMindfulnessCount()).toBeGreaterThanOrEqual(1);
    expect(calls.filter((c) => c.kind === 'mindfulnessCue').map((c) => c.cueId)).toEqual([
      'mf-open',
      'mf-open',
    ]);

    // Encerra antecipadamente em t=25 (após ~10s da etapa reiniciada) e limpa áudio sem residual
    setTime(25.1);
    const stopsBeforeFinish = getStopMindfulnessCount();
    engine.finishEarly();
    expect(getStopMindfulnessCount()).toBe(stopsBeforeFinish + 1);
    expect(events.at(-1)).toMatchObject({
      type: 'complete',
      meditationSeconds: 10,
    });
  });

  it('emits elapsedSeconds and stageElapsedSeconds in tick events', () => {
    const { sink, setTime } = makeSink();
    const events: EngineEvent[] = [];
    const engine = new BreathEngine(
      sink,
      { ...mindfulnessConfig, prepSeconds: 5, meditationSeconds: 60 },
      { getMindfulnessCues: () => sampleCues },
    );
    engine.onEvent((e) => events.push(e));
    engine.start();

    runTo(engine, setTime, 15);
    const ticks = events.filter((e) => e.type === 'tick');
    const lastTick = ticks.at(-1);
    expect(lastTick).toMatchObject({
      type: 'tick',
      elapsedSeconds: 14,
      stageElapsedSeconds: 9,
    });
  });

  it('cancels previously scheduled closing bell on resume when toggled off in pause menu', async () => {
    const { sink, calls, setTime } = makeSink();
    const liveConfig: ExerciseConfig = {
      ...mindfulnessConfig,
      prepSeconds: 0,
      meditationSeconds: 60,
      mindfulnessBell: true,
    };
    const engine = new BreathEngine(sink, liveConfig, { getMindfulnessCues: () => sampleCues });
    engine.start();

    runTo(engine, setTime, 12);
    expect(calls.filter((c) => c.kind === 'gong')).toHaveLength(1);
    expect(calls.filter((c) => c.kind === 'cancelClosingGong')).toHaveLength(0);

    await engine.pause();
    engine.setMindfulnessBell(false);
    // Enquanto pausado, nada é disparado ainda; aplica ao retomar
    expect(calls.filter((c) => c.kind === 'cancelClosingGong')).toHaveLength(0);

    await engine.resume();
    expect(calls.filter((c) => c.kind === 'cancelClosingGong')).toHaveLength(1);
    expect(calls.filter((c) => c.kind === 'gong')).toHaveLength(1);

    // Pausar e retomar novamente com o sino desligado não repete cancelamento nem agenda novo gongo
    await engine.pause();
    await engine.resume();
    expect(calls.filter((c) => c.kind === 'cancelClosingGong')).toHaveLength(1);
    expect(calls.filter((c) => c.kind === 'gong')).toHaveLength(1);
    engine.stop();
  });

  it('schedules closing bell exactly once on resume when toggled on mid-session from off', async () => {
    const { sink, calls, setTime } = makeSink();
    const liveConfig: ExerciseConfig = {
      ...mindfulnessConfig,
      prepSeconds: 0,
      meditationSeconds: 60,
      mindfulnessBell: false,
    };
    const engine = new BreathEngine(sink, liveConfig, { getMindfulnessCues: () => sampleCues });
    engine.start();

    runTo(engine, setTime, 12);
    expect(calls.filter((c) => c.kind === 'gong')).toHaveLength(0);

    await engine.pause();
    engine.setMindfulnessBell(true);
    await engine.resume();

    const gongs = calls.filter((c) => c.kind === 'gong');
    expect(gongs).toHaveLength(1);
    expect(gongs[0].closing).toBe(true);
    expect(gongs[0].at).toBeCloseTo(60.1, 1);

    // Múltiplas pausas/retomadas após reativar nunca duplicam o gongo
    await engine.pause();
    await engine.resume();
    await engine.pause();
    await engine.resume();
    expect(calls.filter((c) => c.kind === 'gong')).toHaveLength(1);
    expect(calls.filter((c) => c.kind === 'cancelClosingGong')).toHaveLength(0);
    engine.stop();
  });

  it('supports toggling closing bell off then back on across pauses without duplicating, and handles net-zero toggles in pause', async () => {
    const { sink, calls, setTime } = makeSink();
    const liveConfig: ExerciseConfig = {
      ...mindfulnessConfig,
      prepSeconds: 0,
      meditationSeconds: 60,
      mindfulnessBell: true,
    };
    const engine = new BreathEngine(sink, liveConfig, { getMindfulnessCues: () => sampleCues });
    engine.start();

    runTo(engine, setTime, 5);
    expect(calls.filter((c) => c.kind === 'gong')).toHaveLength(1);

    // Desligar e religar ainda dentro da pausa mantém o único gongo já agendado sem cancelar nem duplicar
    await engine.pause();
    engine.setMindfulnessBell(false);
    engine.setMindfulnessBell(true);
    await engine.resume();
    expect(calls.filter((c) => c.kind === 'cancelClosingGong')).toHaveLength(0);
    expect(calls.filter((c) => c.kind === 'gong')).toHaveLength(1);

    // Pausa 2: desliga e retoma -> cancela o gongo agendado
    await engine.pause();
    engine.setMindfulnessBell(false);
    await engine.resume();
    expect(calls.filter((c) => c.kind === 'cancelClosingGong')).toHaveLength(1);
    expect(calls.filter((c) => c.kind === 'gong')).toHaveLength(1);

    // Pausa 3: reativa e retoma -> agenda novamente uma única vez no fim exato do segmento
    await engine.pause();
    engine.setMindfulnessBell(true);
    await engine.resume();
    const gongs = calls.filter((c) => c.kind === 'gong');
    expect(gongs).toHaveLength(2);
    expect(gongs[1]).toMatchObject({ kind: 'gong', closing: true });
    expect(gongs[1].at).toBeCloseTo(60.1, 1);

    // Pausa 4: retoma sem mexer -> não agenda outro
    await engine.pause();
    await engine.resume();
    expect(calls.filter((c) => c.kind === 'gong')).toHaveLength(2);
    engine.stop();
  });

  it('respects direct live config mutation on resume and preserves classic meditation gongs', async () => {
    // 1) Mutação direta do objeto de config compartilhado (como persistLiveConfig) também funciona ao retomar
    const mf = makeSink();
    const sharedMindfulnessCfg: ExerciseConfig = {
      ...mindfulnessConfig,
      prepSeconds: 0,
      meditationSeconds: 60,
      mindfulnessBell: true,
    };
    const mfEngine = new BreathEngine(mf.sink, sharedMindfulnessCfg, {
      getMindfulnessCues: () => sampleCues,
    });
    mfEngine.start();
    runTo(mfEngine, mf.setTime, 5);
    await mfEngine.pause();
    sharedMindfulnessCfg.mindfulnessBell = false;
    await mfEngine.resume();
    expect(mf.calls.filter((c) => c.kind === 'cancelClosingGong')).toHaveLength(1);
    mfEngine.stop();

    // 2) Meditação clássica continua preservando gongo de abertura e encerramento mesmo com pause/resume
    const med = makeSink();
    const medEngine = new BreathEngine(med.sink, {
      ...config,
      meditationSeconds: 30,
      finalMode: 'meditation',
      mindfulnessBell: false,
    });
    medEngine.start();
    runTo(medEngine, med.setTime, 25);
    await medEngine.pause();
    await medEngine.resume();
    expect(med.calls.filter((c) => c.kind === 'cancelClosingGong')).toHaveLength(0);
    const medGongs = med.calls.filter((c) => c.kind === 'gong');
    expect(medGongs).toHaveLength(2);
    expect(medGongs[0].closing).toBeFalsy();
    expect(medGongs[1].closing).toBe(true);
    medEngine.stop();
  });

  it('marks enteredFinalPhase when jumping from Wim Hof to mindfulness before first retention and finishing in < 0.5s without inflating duration', async () => {
    const { sink, setTime } = makeSink();
    const events: EngineEvent[] = [];
    const engine = new BreathEngine(
      sink,
      {
        ...config,
        method: 'wim',
        rounds: 2,
        meditationSeconds: 60,
        finalMode: 'mindfulness',
      },
      { getMindfulnessCues: () => sampleCues },
    );
    engine.onEvent((e) => events.push(e));
    engine.start();

    // Antes da primeira retenção (t=3s durante a respiração), pausa e salta para mindfulness
    runTo(engine, setTime, 3);
    await engine.pause();
    engine.navigate('final');
    await engine.resume();

    // Conclui em menos de 0,5s após entrar no mindfulness (seg.start = 3.1; 3.4 - 3.1 = 0.3s)
    setTime(3.4);
    engine.finishEarly();

    expect(events.at(-1)).toMatchObject({
      type: 'complete',
      roundsCompleted: 0,
      retentionSeconds: [],
      elapsedSeconds: 3,
      meditationSeconds: 0,
      enteredFinalPhase: true,
    });
  });

  it('keeps enteredFinalPhase false when Wim Hof ends early before first retention and before entering mindfulness', async () => {
    const { sink, setTime } = makeSink();
    const events: EngineEvent[] = [];
    const engine = new BreathEngine(
      sink,
      {
        ...config,
        method: 'wim',
        rounds: 2,
        meditationSeconds: 60,
        finalMode: 'mindfulness',
      },
      { getMindfulnessCues: () => sampleCues },
    );
    engine.onEvent((e) => events.push(e));
    engine.start();

    runTo(engine, setTime, 3);
    await engine.pause();
    await engine.resume();
    engine.finishEarly();

    expect(events.at(-1)).toMatchObject({
      type: 'complete',
      roundsCompleted: 0,
      retentionSeconds: [],
      elapsedSeconds: 3,
      meditationSeconds: 0,
      enteredFinalPhase: false,
    });
  });
});

describe('BreathEngine synchronized phase second counting', () => {
  it('counts Box Breathing 4-4-4-4 using Inspire/Segure/Expire on second 1 and 2..4 after', () => {
    const { sink, calls, setTime } = makeSink();
    const engine = new BreathEngine(sink, {
      ...DEFAULT_CONFIG,
      method: 'box',
      prepSeconds: 0,
      rounds: 1,
      breathsPerRound: 2,
      breathPaceMs: 4000,
      exhaleMs: 4000,
      fullSeconds: 4,
      emptySeconds: 4,
      milestoneInterval: 0,
      voice: 'always',
      phaseSecondCount: true,
    });
    engine.start();
    runTo(engine, setTime, 34);

    // Primeiro ciclo (t0 = 0.1):
    // Inhale 0.1..4.1 -> voice-inhale (0.1), second-2 (1.1), second-3 (2.1), second-4 (3.1)
    // Hold full 4.1..8.1 -> voice-hold (4.1), second-2 (5.1), second-3 (6.1), second-4 (7.1)
    // Exhale 8.1..12.1 -> voice-exhale (8.1), second-2 (9.1), second-3 (10.1), second-4 (11.1)
    // Hold empty 12.1..16.1 -> voice-hold (12.1), second-2 (13.1), second-3 (14.1), second-4 (15.1)
    const spoken = calls
      .filter((c) => c.kind === 'voice' || c.kind === 'phaseSecond')
      .filter((c) => c.at < 16.05)
      .map((c) => ({
        at: Number(c.at.toFixed(1)),
        label: c.kind === 'voice' ? c.cue : c.second,
      }));

    expect(spoken).toEqual([
      { at: 0.1, label: 'inhale' },
      { at: 1.1, label: 2 },
      { at: 2.1, label: 3 },
      { at: 3.1, label: 4 },
      { at: 4.1, label: 'hold' },
      { at: 5.1, label: 2 },
      { at: 6.1, label: 3 },
      { at: 7.1, label: 4 },
      { at: 8.1, label: 'exhale' },
      { at: 9.1, label: 2 },
      { at: 10.1, label: 3 },
      { at: 11.1, label: 4 },
      { at: 12.1, label: 'hold' },
      { at: 13.1, label: 2 },
      { at: 14.1, label: 3 },
      { at: 15.1, label: 4 },
    ]);

    // Nunca agenda segundo 1
    expect(calls.some((c) => c.kind === 'phaseSecond' && c.second === 1)).toBe(false);
    // Fala de conclusão preservada ao final
    expect(calls.filter((c) => c.kind === 'voice' && c.cue === 'done')).toHaveLength(1);
  });

  it('counts 4-7-8 (inhale 2..4, hold 2..7, exhale 2..8) on ALL cycles including cycle 2 last3, preserving non-vocal lastBreaths signal', () => {
    const { sink, calls, setTime } = makeSink();
    const engine = new BreathEngine(sink, {
      ...DEFAULT_CONFIG,
      method: 'four',
      prepSeconds: 0,
      rounds: 1,
      breathsPerRound: 4,
      breathPaceMs: 4000,
      fullSeconds: 7,
      exhaleMs: 8000,
      emptySeconds: 0,
      milestoneInterval: 10,
      milestoneStyle: 'both',
      voice: 'always',
      phaseSecondCount: true,
    });
    engine.start();
    runTo(engine, setTime, 80);

    // Todos os 4 ciclos (inclusive ciclo 2, breath 2 de 4) contam Inhale (2..4), Hold (2..7), Exhale (2..8)
    const perCycle = [2, 3, 4, 2, 3, 4, 5, 6, 7, 2, 3, 4, 5, 6, 7, 8];
    expect(calls.filter((c) => c.kind === 'phaseSecond').map((c) => c.second)).toEqual([
      ...perCycle,
      ...perCycle,
      ...perCycle,
      ...perCycle,
    ]);

    // Ciclo 2 (19.1..23.1): prioriza inhale + 2,3,4 sem falar last3, mas preserva o toque não vocal de últimas 3
    const cycle2Inhale = calls.filter(
      (c) => (c.kind === 'voice' || c.kind === 'phaseSecond') && c.at >= 19.05 && c.at < 23.05,
    );
    expect(cycle2Inhale.map((c) => c.cue ?? c.second)).toEqual(['inhale', 2, 3, 4]);
    expect(calls.filter((c) => c.kind === 'voice' && c.cue === 'last3')).toHaveLength(0);
    expect(calls.filter((c) => c.kind === 'lastBreaths' && Math.abs(c.at - 19.1) < 0.05)).toHaveLength(1);

    // Com contagem desligada, 4-7-8 preserva o comportamento anterior: last3 substitui inhale no ciclo 2
    const off = makeSink();
    const engOff = new BreathEngine(off.sink, {
      ...DEFAULT_CONFIG,
      method: 'four',
      prepSeconds: 0,
      rounds: 1,
      breathsPerRound: 4,
      breathPaceMs: 4000,
      fullSeconds: 7,
      exhaleMs: 8000,
      emptySeconds: 0,
      milestoneInterval: 10,
      milestoneStyle: 'both',
      voice: 'always',
      phaseSecondCount: false,
    });
    engOff.start();
    runTo(engOff, off.setTime, 80);
    expect(off.calls.filter((c) => c.kind === 'phaseSecond')).toHaveLength(0);
    const offCycle2Inhale = off.calls.filter(
      (c) => c.kind === 'voice' && c.at >= 19.05 && c.at < 23.05,
    );
    expect(offCycle2Inhale.map((c) => c.cue)).toEqual(['last3']);
    expect(off.calls.filter((c) => c.kind === 'lastBreaths' && Math.abs(c.at - 19.1) < 0.05)).toHaveLength(1);
  });

  it('supports coherent, long exhale, sigh, and custom (clamped to second-12)', () => {
    const cases: Array<{
      cfg: Partial<ExerciseConfig>;
      expectedSeconds: number[];
      runSec: number;
    }> = [
      {
        cfg: { method: 'coherent', breathPaceMs: 5000, exhaleMs: 5000, fullSeconds: 0, emptySeconds: 0 },
        expectedSeconds: [2, 3, 4, 5, 2, 3, 4, 5],
        runSec: 12,
      },
      {
        cfg: { method: 'long', breathPaceMs: 4000, exhaleMs: 6000, fullSeconds: 0, emptySeconds: 0 },
        expectedSeconds: [2, 3, 4, 2, 3, 4, 5, 6],
        runSec: 12,
      },
      {
        cfg: { method: 'sigh', breathPaceMs: 2000, secondInhale: 1, exhaleMs: 5000, fullSeconds: 0, emptySeconds: 0 },
        expectedSeconds: [2, 2, 3, 4, 5],
        runSec: 10,
      },
      {
        cfg: { method: 'custom', breathPaceMs: 12000, exhaleMs: 15000, fullSeconds: 0, emptySeconds: 0 },
        expectedSeconds: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
        runSec: 30,
      },
    ];

    for (const tc of cases) {
      const { sink, calls, setTime } = makeSink();
      const engine = new BreathEngine(sink, {
        ...DEFAULT_CONFIG,
        prepSeconds: 0,
        rounds: 1,
        breathsPerRound: 1,
        milestoneInterval: 0,
        voice: 'always',
        phaseSecondCount: true,
        ...tc.cfg,
      });
      engine.start();
      runTo(engine, setTime, tc.runSec);
      expect(calls.filter((c) => c.kind === 'phaseSecond').map((c) => c.second)).toEqual(tc.expectedSeconds);
    }
  });

  it('prioritizes inhale + seconds over vocal milestones while preserving non-vocal bells, and keeps prior milestone behavior when counting is off', () => {
    // 1) Marco 'both' no ciclo 5 de 6 (Coerente 5-5) com contagem ativa:
    // suprime voz do marco, preserva apenas o sininho ('bell') e prioriza inhale + 2..5
    const withBoth = makeSink();
    const engBoth = new BreathEngine(withBoth.sink, {
      ...DEFAULT_CONFIG,
      method: 'coherent',
      prepSeconds: 0,
      rounds: 1,
      breathsPerRound: 6,
      breathPaceMs: 5000,
      exhaleMs: 5000,
      milestoneInterval: 5,
      milestoneStyle: 'both',
      voice: 'always',
      phaseSecondCount: true,
    });
    engBoth.start();
    runTo(engBoth, withBoth.setTime, 62);

    // Ciclo 5 começa em t = 40.1 (inhale 40.1..45.1, exhale 45.1..50.1)
    const breath5InhaleBoth = withBoth.calls.filter(
      (c) => (c.kind === 'voice' || c.kind === 'phaseSecond') && c.at >= 40.05 && c.at < 45.05,
    );
    expect(breath5InhaleBoth.map((c) => c.cue ?? c.second)).toEqual(['inhale', 2, 3, 4, 5]);
    const breath5MilestoneBoth = withBoth.calls.filter(
      (c) => c.kind === 'milestone' && c.at >= 40.05 && c.at < 45.05,
    );
    expect(breath5MilestoneBoth).toHaveLength(1);
    expect(breath5MilestoneBoth[0]).toMatchObject({ breath: 5, style: 'bell' });

    const breath5Exhale = withBoth.calls
      .filter((c) => c.kind === 'phaseSecond' && c.at >= 45.05 && c.at < 50.05)
      .map((c) => c.second);
    expect(breath5Exhale).toEqual([2, 3, 4, 5]);

    // 2) Marco somente voz ('voice') com contagem ativa -> sem milestone vocal (sem sino), prioriza inhale + 2..5
    const withVoiceOnly = makeSink();
    const engVoiceOnly = new BreathEngine(withVoiceOnly.sink, {
      ...DEFAULT_CONFIG,
      method: 'coherent',
      prepSeconds: 0,
      rounds: 1,
      breathsPerRound: 6,
      breathPaceMs: 5000,
      exhaleMs: 5000,
      milestoneInterval: 5,
      milestoneStyle: 'voice',
      voice: 'always',
      phaseSecondCount: true,
    });
    engVoiceOnly.start();
    runTo(engVoiceOnly, withVoiceOnly.setTime, 62);

    expect(withVoiceOnly.calls.filter((c) => c.kind === 'milestone')).toHaveLength(0);
    const breath5InhaleVoiceOnly = withVoiceOnly.calls.filter(
      (c) => (c.kind === 'voice' || c.kind === 'phaseSecond') && c.at >= 40.05 && c.at < 45.05,
    );
    expect(breath5InhaleVoiceOnly.map((c) => c.cue ?? c.second)).toEqual(['inhale', 2, 3, 4, 5]);

    // 3) Marco somente sininho ('bell') no ciclo 5 de 10 -> mantém sino + inhale + 2..5
    const withBell = makeSink();
    const engBell = new BreathEngine(withBell.sink, {
      ...DEFAULT_CONFIG,
      method: 'coherent',
      prepSeconds: 0,
      rounds: 1,
      breathsPerRound: 10,
      breathPaceMs: 5000,
      exhaleMs: 5000,
      milestoneInterval: 5,
      milestoneStyle: 'bell',
      voice: 'always',
      phaseSecondCount: true,
    });
    engBell.start();
    runTo(engBell, withBell.setTime, 52);

    const bellBreath5Seconds = withBell.calls
      .filter((c) => c.kind === 'phaseSecond' && c.at >= 40.05 && c.at < 45.05)
      .map((c) => c.second);
    expect(bellBreath5Seconds).toEqual([2, 3, 4, 5]);
    expect(withBell.calls.filter((c) => c.kind === 'milestone' && c.breath === 5 && c.style === 'bell')).toHaveLength(1);

    // 4) Com contagem desligada, marco 'both' mantém estilo 'both' e suprime 'inhale'
    const offBoth = makeSink();
    const engOffBoth = new BreathEngine(offBoth.sink, {
      ...DEFAULT_CONFIG,
      method: 'coherent',
      prepSeconds: 0,
      rounds: 1,
      breathsPerRound: 6,
      breathPaceMs: 5000,
      exhaleMs: 5000,
      milestoneInterval: 5,
      milestoneStyle: 'both',
      voice: 'always',
      phaseSecondCount: false,
    });
    engOffBoth.start();
    runTo(engOffBoth, offBoth.setTime, 62);
    const offBreath5 = offBoth.calls.filter(
      (c) => (c.kind === 'voice' || c.kind === 'phaseSecond' || c.kind === 'milestone') && c.at >= 40.05 && c.at < 45.05,
    );
    expect(offBreath5).toHaveLength(1);
    expect(offBreath5[0]).toMatchObject({ kind: 'milestone', breath: 5, style: 'both' });
  });

  it('never counts phase seconds in Wim Hof (countdown or free apnea), meditation, powernap, or mindfulness', () => {
    // 1) Wim Hof 3 rounds com apneia cronometrada e recuperação (verifica rounds e falas antigas next/last)
    const wimTimed = makeSink();
    const engWimTimed = new BreathEngine(wimTimed.sink, {
      ...DEFAULT_CONFIG,
      method: 'wim',
      prepSeconds: 5,
      rounds: 3,
      breathsPerRound: 4,
      breathPaceMs: 3000,
      exhaleMs: 3000,
      apneaTimesSeconds: [10, 10, 10],
      retentionMode: 'countdown',
      recoveryHoldSeconds: 5,
      meditationSeconds: 20,
      finalMode: 'meditation',
      medPace: 5,
      voice: 'always',
      phaseSecondCount: true,
    });
    engWimTimed.start();
    runTo(engWimTimed, wimTimed.setTime, 200);

    expect(wimTimed.calls.filter((c) => c.kind === 'phaseSecond')).toHaveLength(0);
    const wimVoices = wimTimed.calls.filter((c) => c.kind === 'voice').map((c) => c.cue);
    expect(wimVoices).toContain('prepare');
    expect(wimVoices).toContain('start');
    expect(wimVoices).toContain('inhale');
    expect(wimVoices).toContain('exhale');
    expect(wimVoices).toContain('last3');
    expect(wimVoices).toContain('hold');
    expect(wimVoices).toContain('deep');
    expect(wimVoices).toContain('release');
    expect(wimVoices).toContain('next');
    expect(wimVoices).toContain('last');
    expect(wimVoices).toContain('meditate');
    expect(wimVoices).toContain('done');

    // Wim Hof preserva marcos vocais ('both') e last3 mesmo com phaseSecondCount=true
    const wimMilestones = makeSink();
    const engWimMilestones = new BreathEngine(wimMilestones.sink, {
      ...DEFAULT_CONFIG,
      method: 'wim',
      prepSeconds: 0,
      rounds: 1,
      breathsPerRound: 10,
      breathPaceMs: 2000,
      exhaleMs: 2000,
      apneaTimesSeconds: [5],
      recoveryHoldSeconds: 3,
      milestoneInterval: 5,
      milestoneStyle: 'both',
      voice: 'always',
      phaseSecondCount: true,
    });
    engWimMilestones.start();
    runTo(engWimMilestones, wimMilestones.setTime, 70);
    expect(wimMilestones.calls.filter((c) => c.kind === 'phaseSecond')).toHaveLength(0);
    expect(wimMilestones.calls.filter((c) => c.kind === 'milestone')).toEqual([
      expect.objectContaining({ breath: 5, style: 'both' }),
    ]);
    expect(wimMilestones.calls.filter((c) => c.kind === 'voice' && c.cue === 'last3')).toHaveLength(1);
    // 10 respirações - 1 marco vocal (5) - 1 last3 (8) = 8 'inhale'
    expect(wimMilestones.calls.filter((c) => c.kind === 'voice' && c.cue === 'inhale')).toHaveLength(8);

    // 2) Wim Hof apneia livre (countup)
    const wimFree = makeSink();
    const engWimFree = new BreathEngine(wimFree.sink, {
      ...DEFAULT_CONFIG,
      method: 'wim',
      prepSeconds: 0,
      rounds: 1,
      breathsPerRound: 2,
      breathPaceMs: 3000,
      exhaleMs: 3000,
      retentionMode: 'countup',
      phaseSecondCount: true,
    });
    engWimFree.start();
    runTo(engWimFree, wimFree.setTime, 40);
    expect(wimFree.calls.filter((c) => c.kind === 'phaseSecond')).toHaveLength(0);
    engWimFree.stop();

    // 3) Box + Meditação (com medPace), Power Nap e Mindfulness: conta só nas fases do Box, nunca na fase final
    for (const finalMode of ['meditation', 'powernap', 'mindfulness'] as const) {
      const combo = makeSink();
      const engCombo = new BreathEngine(combo.sink, {
        ...DEFAULT_CONFIG,
        method: 'box',
        prepSeconds: 0,
        rounds: 1,
        breathsPerRound: 1,
        breathPaceMs: 4000,
        exhaleMs: 4000,
        fullSeconds: 4,
        emptySeconds: 4,
        meditationSeconds: 60,
        finalMode,
        medPace: 5,
        phaseSecondCount: true,
      });
      engCombo.start();
      runTo(engCombo, combo.setTime, 80);

      // Box dura 16s (0.1..16.1): nenhum phaseSecond pode ocorrer na etapa final (>= 16.1)
      const seconds = combo.calls.filter((c) => c.kind === 'phaseSecond');
      expect(seconds).toHaveLength(12); // 4 fases * (2, 3, 4)
      expect(seconds.every((c) => c.at < 16.1)).toBe(true);
    }

    // 4) Meditação solo (method: 'none') com medPace
    const soloMed = makeSink();
    const engSolo = new BreathEngine(soloMed.sink, {
      ...DEFAULT_CONFIG,
      method: 'none',
      prepSeconds: 5,
      meditationSeconds: 30,
      finalMode: 'meditation',
      medPace: 5,
      phaseSecondCount: true,
    });
    engSolo.start();
    runTo(engSolo, soloMed.setTime, 40);
    expect(soloMed.calls.filter((c) => c.kind === 'phaseSecond')).toHaveLength(0);
  });

  it('respects phaseSecondCount=false, voice=off, voice=intro across multiple rounds, pause/resume, and navigation', async () => {
    // phaseSecondCount: false -> mantém comandos, zera segundos falados
    const disabled = makeSink();
    const engDisabled = new BreathEngine(disabled.sink, {
      ...DEFAULT_CONFIG,
      method: 'box',
      prepSeconds: 0,
      rounds: 1,
      breathsPerRound: 1,
      breathPaceMs: 4000,
      exhaleMs: 4000,
      fullSeconds: 4,
      emptySeconds: 4,
      voice: 'always',
      phaseSecondCount: false,
    });
    engDisabled.start();
    runTo(engDisabled, disabled.setTime, 18);
    expect(disabled.calls.filter((c) => c.kind === 'phaseSecond')).toHaveLength(0);
    expect(disabled.calls.filter((c) => c.kind === 'voice').map((c) => c.cue)).toEqual([
      'inhale',
      'hold',
      'exhale',
      'hold',
      'done',
    ]);

    // voice: 'off' -> silêncio completo mesmo com phaseSecondCount: true
    const mutedVoice = makeSink();
    const engMuted = new BreathEngine(mutedVoice.sink, {
      ...DEFAULT_CONFIG,
      method: 'box',
      prepSeconds: 0,
      rounds: 1,
      breathsPerRound: 1,
      breathPaceMs: 4000,
      exhaleMs: 4000,
      fullSeconds: 4,
      emptySeconds: 4,
      voice: 'off',
      phaseSecondCount: true,
    });
    engMuted.start();
    runTo(engMuted, mutedVoice.setTime, 18);
    expect(mutedVoice.calls.filter((c) => c.kind === 'voice')).toHaveLength(0);
    expect(mutedVoice.calls.filter((c) => c.kind === 'phaseSecond')).toHaveLength(0);

    // voice: 'intro' com 2 rounds de 7 ciclos (Coerente 3-3): conta nos ciclos 1..5 de CADA round (10 ciclos * 4 segundos = 40)
    const multiRound = makeSink();
    const engRounds = new BreathEngine(multiRound.sink, {
      ...DEFAULT_CONFIG,
      method: 'coherent',
      prepSeconds: 0,
      rounds: 2,
      breathsPerRound: 7,
      breathPaceMs: 3000,
      exhaleMs: 3000,
      milestoneInterval: 0,
      voice: 'intro',
      phaseSecondCount: true,
    });
    engRounds.start();
    runTo(engRounds, multiRound.setTime, 90);
    // Ciclo 5 (breath 5 de 7) agora prioriza inhale + 2,3 mesmo coincidindo com last3 -> 5 ciclos completos * 4 = 20 por round -> 40 total
    expect(multiRound.calls.filter((c) => c.kind === 'phaseSecond')).toHaveLength(40);

    // Pausa no meio de uma fase longa (4-7-8) não duplica segundos ao retomar; navegação cancela agendados
    const nav = makeSink();
    const engNav = new BreathEngine(nav.sink, {
      ...DEFAULT_CONFIG,
      method: 'four',
      prepSeconds: 0,
      rounds: 1,
      breathsPerRound: 2,
      breathPaceMs: 4000,
      fullSeconds: 7,
      exhaleMs: 8000,
      emptySeconds: 0,
      meditationSeconds: 30,
      finalMode: 'meditation',
      voice: 'always',
      phaseSecondCount: true,
    });
    engNav.start();
    runTo(engNav, nav.setTime, 6);
    const secondsBeforePause = nav.calls.filter((c) => c.kind === 'phaseSecond').length;
    await engNav.pause();
    await engNav.resume();
    intervalCb?.();
    expect(nav.calls.filter((c) => c.kind === 'phaseSecond')).toHaveLength(secondsBeforePause);

    // Salta para a etapa final -> cancela agendados e não emite novos phaseSecond na meditação
    await engNav.pause();
    const cancelsBefore = nav.calls.filter((c) => c.kind === 'cancelScheduled').length;
    engNav.navigate('final');
    expect(nav.calls.filter((c) => c.kind === 'cancelScheduled').length).toBeGreaterThan(cancelsBefore);
    await engNav.resume();
    runTo(engNav, nav.setTime, 40);
    expect(nav.calls.filter((c) => c.kind === 'phaseSecond')).toHaveLength(secondsBeforePause);

    // Reiniciar round/fase e retorno tardio da aba não empilham segundos atrasados
    const roundRestart = makeSink();
    const engRestart = new BreathEngine(roundRestart.sink, {
      ...DEFAULT_CONFIG,
      method: 'box',
      prepSeconds: 0,
      rounds: 2,
      breathsPerRound: 2,
      breathPaceMs: 4000,
      exhaleMs: 4000,
      fullSeconds: 4,
      emptySeconds: 4,
      milestoneInterval: 0,
      voice: 'always',
      phaseSecondCount: true,
    });
    engRestart.start();
    runTo(engRestart, roundRestart.setTime, 5);
    await engRestart.pause();
    const cancelsBeforeRound = roundRestart.calls.filter((c) => c.kind === 'cancelScheduled').length;
    engRestart.navigate('round');
    expect(roundRestart.calls.filter((c) => c.kind === 'cancelScheduled').length).toBeGreaterThan(
      cancelsBeforeRound,
    );
    const callsBeforeResume = roundRestart.calls.length;
    await engRestart.resume();
    // Round reiniciado em t = 5.1 -> agenda normalmente 2 (6.1), 3 (7.1), 4 (8.1)
    const afterRestart = roundRestart.calls
      .slice(callsBeforeResume)
      .filter((c) => c.kind === 'phaseSecond');
    expect(afterRestart.map((c) => [Number(c.at.toFixed(1)), c.second])).toEqual([
      [6.1, 2],
      [7.1, 3],
      [8.1, 4],
    ]);

    // Salto súbito no relógio (aba voltando atrasada no meio do HOLD_FULL 9.1..13.1 em t = 11.5)
    const callsBeforeJump = roundRestart.calls.length;
    roundRestart.setTime(11.5);
    intervalCb?.();
    const afterJumpSeconds = roundRestart.calls
      .slice(callsBeforeJump)
      .filter((c) => c.kind === 'phaseSecond')
      .map((c) => [Number(c.at.toFixed(1)), c.second]);
    // Segundo 2 (10.1) e segundo 3 (11.1) já passaram >0.15s; agenda apenas 4 (12.1) sem empilhar
    expect(afterJumpSeconds).toEqual([[12.1, 4]]);
    engRestart.stop();
  });
});

describe('BreathEngine optional Wim Hof -> 4-7-8 -> Mindfulness sequence', () => {
  const sampleCues: MindfulnessCue[] = [
    { at: 0, id: 'mf-open', text: 'Deixe a respiração seguir seu ritmo natural.', stage: 'Abertura' },
    { at: 15, id: 'mf-close', text: 'Movimente os dedos devagar.', stage: 'Encerramento' },
  ];

  const sequenceConfig: ExerciseConfig = {
    ...DEFAULT_CONFIG,
    method: 'wim',
    prepSeconds: 5,
    rounds: 2,
    breathsPerRound: 6,
    breathPaceMs: 2000,
    exhaleMs: 2000,
    apneaTimesSeconds: [10, 12],
    retentionMode: 'countdown',
    recoveryHoldSeconds: 5,
    finalMode: 'mindfulness',
    meditationSeconds: 30,
    wimFourCycles: 4,
    milestoneInterval: 5,
    milestoneStyle: 'both',
    voice: 'always',
    phaseSecondCount: true,
    mindfulnessVoice: true,
    mindfulnessBell: true,
  };

  it('runs full Wim Hof -> 4-7-8 -> Mindfulness sequence with phase seconds only in 4-7-8, no Wim warnings in 4-7-8, and preserved Wim stats', () => {
    const { sink, calls, setTime } = makeSink();
    const events: EngineEvent[] = [];
    const engine = new BreathEngine(sink, sequenceConfig, {
      getMindfulnessCues: () => sampleCues,
    });
    engine.onEvent((e) => events.push(e));
    engine.start();

    // Total aproximado: 5 prep + 2*(6*(2.2+2.2) + 5 rec + 2 rel) + (10+12) apnea + 4*19 four + 30 mf ≈ 200s
    runTo(engine, setTime, 210);

    const segEvents = events.filter((e): e is Extract<EngineEvent, { type: 'segment' }> => e.type === 'segment');
    const fourSegEvents = segEvents.filter((e) => e.method === 'four');
    expect(fourSegEvents).toHaveLength(12); // 4 ciclos * (inhale, hold_full, exhale)
    expect(fourSegEvents.map((e) => [e.phase, e.breath, e.round, Number(e.duration.toFixed(6))])).toEqual([
      ['BREATHING_INHALE', 1, 1, 4],
      ['HOLD_FULL', 1, 1, 7],
      ['BREATHING_EXHALE', 1, 1, 8],
      ['BREATHING_INHALE', 2, 1, 4],
      ['HOLD_FULL', 2, 1, 7],
      ['BREATHING_EXHALE', 2, 1, 8],
      ['BREATHING_INHALE', 3, 1, 4],
      ['HOLD_FULL', 3, 1, 7],
      ['BREATHING_EXHALE', 3, 1, 8],
      ['BREATHING_INHALE', 4, 1, 4],
      ['HOLD_FULL', 4, 1, 7],
      ['BREATHING_EXHALE', 4, 1, 8],
    ]);

    // Sem preparo repetido
    expect(segEvents.filter((e) => e.phase === 'PREPARE')).toHaveLength(1);

    const fourStart = fourSegEvents[0].start;
    const fourEnd = fourSegEvents.at(-1)!.start + fourSegEvents.at(-1)!.duration;
    const mfStart = segEvents.find((e) => e.phase === 'MEDITATION')!.start;
    expect(mfStart).toBeCloseTo(fourEnd, 6);

    // Contagem por segundo ocorre SOMENTE dentro da etapa 4-7-8 (nunca no Wim Hof nem no Mindfulness)
    const phaseSeconds = calls.filter((c) => c.kind === 'phaseSecond');
    const perCycle = [2, 3, 4, 2, 3, 4, 5, 6, 7, 2, 3, 4, 5, 6, 7, 8];
    expect(phaseSeconds.map((c) => c.second)).toEqual([...perCycle, ...perCycle, ...perCycle, ...perCycle]);
    expect(phaseSeconds.every((c) => c.at >= fourStart - 0.01 && c.at < fourEnd)).toBe(true);

    // Sopros guiados no 4-7-8 têm durações exatas 4s e 8s (sem subtrair WIM_TURN)
    const fourBreaths = calls.filter(
      (c) => (c.kind === 'inhale' || c.kind === 'exhale') && c.at >= fourStart - 0.01 && c.at < fourEnd,
    );
    expect(fourBreaths.map((c) => [c.kind, Number((c.duration ?? 0).toFixed(6))])).toEqual([
      ['inhale', 4],
      ['exhale', 8],
      ['inhale', 4],
      ['exhale', 8],
      ['inhale', 4],
      ['exhale', 8],
      ['inhale', 4],
      ['exhale', 8],
    ]);

    // Nenhum aviso Wim (milestone, lastBreaths, last3, apneaStart, tick, next, last) dentro da etapa 4-7-8
    const fourCalls = calls.filter((c) => c.at >= fourStart - 0.01 && c.at < fourEnd);
    expect(fourCalls.filter((c) => c.kind === 'milestone')).toHaveLength(0);
    expect(fourCalls.filter((c) => c.kind === 'lastBreaths')).toHaveLength(0);
    expect(fourCalls.filter((c) => c.kind === 'apneaStart')).toHaveLength(0);
    expect(fourCalls.filter((c) => c.kind === 'tick')).toHaveLength(0);
    expect(
      fourCalls.filter((c) => c.kind === 'voice' && ['last3', 'next', 'last', 'deep', 'release', 'prepare', 'start'].includes(c.cue!)),
    ).toHaveLength(0);

    // Enquanto na etapa Wim Hof, marcos e last3 continuam funcionando normalmente
    const wimCalls = calls.filter((c) => c.at < fourStart - 0.01);
    expect(wimCalls.filter((c) => c.kind === 'milestone')).toHaveLength(2); // breath 5 em cada round
    expect(wimCalls.filter((c) => c.kind === 'lastBreaths')).toHaveLength(2);
    expect(wimCalls.filter((c) => c.kind === 'voice' && c.cue === 'last3')).toHaveLength(2);

    // Mindfulness toca orientações e sino final normalmente após o 4-7-8, sem 'done' vocal
    expect(calls.filter((c) => c.kind === 'mindfulnessCue').map((c) => c.cueId)).toEqual(['mf-open', 'mf-close']);
    expect(calls.filter((c) => c.kind === 'voice' && c.cue === 'done')).toHaveLength(0);

    // Estatísticas Wim Hof preservadas (2 rounds, retenções [10, 12], meditação 30s)
    expect(events.at(-1)).toMatchObject({
      type: 'complete',
      roundsCompleted: 2,
      retentionSeconds: [10, 12],
      meditationSeconds: 30,
      enteredFinalPhase: true,
      enteredFourPhase: true,
    });
  });

  it('respects phaseSecondCount=false and suppresses Wim milestones/last3 even with 12 cycles in 4-7-8', () => {
    const { sink, calls, setTime } = makeSink();
    const events: EngineEvent[] = [];
    const engine = new BreathEngine(
      sink,
      {
        ...sequenceConfig,
        prepSeconds: 0,
        rounds: 1,
        breathsPerRound: 4,
        apneaTimesSeconds: [5],
        recoveryHoldSeconds: 3,
        wimFourCycles: 12,
        milestoneInterval: 5,
        milestoneStyle: 'both',
        phaseSecondCount: false,
      },
      { getMindfulnessCues: () => sampleCues },
    );
    engine.onEvent((e) => events.push(e));
    engine.start();
    runTo(engine, setTime, 300);

    const segEvents = events.filter((e): e is Extract<EngineEvent, { type: 'segment' }> => e.type === 'segment');
    const fourStart = segEvents.find((e) => e.method === 'four')!.start;
    const fourEnd = segEvents.find((e) => e.phase === 'MEDITATION')!.start;

    expect(calls.filter((c) => c.kind === 'phaseSecond')).toHaveLength(0);

    const fourCalls = calls.filter((c) => c.at >= fourStart - 0.01 && c.at < fourEnd);
    expect(fourCalls.filter((c) => c.kind === 'milestone')).toHaveLength(0);
    expect(fourCalls.filter((c) => c.kind === 'lastBreaths')).toHaveLength(0);
    expect(fourCalls.filter((c) => c.kind === 'voice' && c.cue === 'last3')).toHaveLength(0);
    // Todos os 12 ciclos falam inhale, hold, exhale limpos
    expect(fourCalls.filter((c) => c.kind === 'voice' && c.cue === 'inhale')).toHaveLength(12);
    expect(fourCalls.filter((c) => c.kind === 'voice' && c.cue === 'hold')).toHaveLength(12);
    expect(fourCalls.filter((c) => c.kind === 'voice' && c.cue === 'exhale')).toHaveLength(12);
  });

  it('automatically enters 4-7-8 -> Mindfulness after free retention and after early-ended timed retention', () => {
    // 1) Retenção livre (countup)
    const free = makeSink();
    const freeEvents: EngineEvent[] = [];
    const engFree = new BreathEngine(
      free.sink,
      {
        ...sequenceConfig,
        prepSeconds: 0,
        rounds: 1,
        breathsPerRound: 2,
        retentionMode: 'countup',
        recoveryHoldSeconds: 4,
        wimFourCycles: 2,
        meditationSeconds: 20,
      },
      { getMindfulnessCues: () => sampleCues },
    );
    engFree.onEvent((e) => freeEvents.push(e));
    engFree.start();

    // 2 respirações Wim = 8.8s -> entra em APNEA em ~8.9s; encerra retenção em t=20s
    runTo(engFree, free.setTime, 20);
    engFree.endRetentionNow();
    for (let t = 20.05; t <= 95; t += 0.05) {
      free.setTime(t);
      intervalCb?.();
      (engFree as unknown as { advance(n: number): void }).advance(t);
    }

    const freeSegs = freeEvents.filter((e): e is Extract<EngineEvent, { type: 'segment' }> => e.type === 'segment');
    expect(freeSegs.filter((e) => e.method === 'four')).toHaveLength(6); // 2 ciclos
    expect(freeEvents.at(-1)).toMatchObject({
      type: 'complete',
      roundsCompleted: 1,
      retentionSeconds: [11],
      meditationSeconds: 20,
      enteredFourPhase: true,
      enteredFinalPhase: true,
    });

    // 2) Retenção cronometrada antecipada
    const early = makeSink();
    const earlyEvents: EngineEvent[] = [];
    const engEarly = new BreathEngine(
      early.sink,
      {
        ...sequenceConfig,
        prepSeconds: 0,
        rounds: 1,
        breathsPerRound: 2,
        apneaTimesSeconds: [60],
        retentionMode: 'countdown',
        recoveryHoldSeconds: 4,
        wimFourCycles: 2,
        meditationSeconds: 20,
      },
      { getMindfulnessCues: () => sampleCues },
    );
    engEarly.onEvent((e) => earlyEvents.push(e));
    engEarly.start();

    runTo(engEarly, early.setTime, 15);
    engEarly.endRetentionNow();
    for (let t = 15.05; t <= 90; t += 0.05) {
      early.setTime(t);
      intervalCb?.();
      (engEarly as unknown as { advance(n: number): void }).advance(t);
    }

    const earlySegs = earlyEvents.filter((e): e is Extract<EngineEvent, { type: 'segment' }> => e.type === 'segment');
    expect(earlySegs.filter((e) => e.method === 'four')).toHaveLength(6);
    expect(early.calls.filter((c) => c.kind === 'recovery')).toHaveLength(1);
    expect(earlyEvents.at(-1)).toMatchObject({
      type: 'complete',
      roundsCompleted: 1,
      retentionSeconds: [6],
      meditationSeconds: 20,
      enteredFourPhase: true,
      enteredFinalPhase: true,
    });
  });

  it('supports direct skip to mindfulness from Wim Hof (bypassing 4-7-8), pause/resume, restart/navigation in 4-7-8, and early finish in 4-7-8', async () => {
    const lastSegment = (evs: EngineEvent[]) =>
      evs.filter((e): e is Extract<EngineEvent, { type: 'segment' }> => e.type === 'segment').at(-1);

    // 1) Pulo direto de Wim Hof para Mindfulness pula o 4-7-8
    const skip = makeSink();
    const skipEvents: EngineEvent[] = [];
    const engSkip = new BreathEngine(
      skip.sink,
      { ...sequenceConfig, prepSeconds: 0, rounds: 2, wimFourCycles: 4 },
      { getMindfulnessCues: () => sampleCues },
    );
    engSkip.onEvent((e) => skipEvents.push(e));
    engSkip.start();

    runTo(engSkip, skip.setTime, 4);
    await engSkip.pause();
    engSkip.navigate('final');
    await engSkip.resume();
    expect(lastSegment(skipEvents)).toMatchObject({ type: 'segment', phase: 'MEDITATION' });
    expect(skipEvents.at(-1)).toMatchObject({ type: 'mindfulness', index: 0 });
    expect(skipEvents.some((e) => e.type === 'segment' && e.method === 'four')).toBe(false);
    skip.setTime(10.1);
    engSkip.finishEarly();
    expect(skipEvents.at(-1)).toMatchObject({
      type: 'complete',
      roundsCompleted: 0,
      retentionSeconds: [],
      meditationSeconds: 6,
      enteredFourPhase: false,
      enteredFinalPhase: true,
    });

    // 2) Pausa/retomada, reiniciar etapa 4-7-8 (navigate('round') e restartCurrentPhase), pulo para mindfulness e conclusão antecipada
    const nav = makeSink();
    const navEvents: EngineEvent[] = [];
    const engNav = new BreathEngine(
      nav.sink,
      {
        ...sequenceConfig,
        prepSeconds: 0,
        rounds: 1,
        breathsPerRound: 2,
        apneaTimesSeconds: [5],
        recoveryHoldSeconds: 3,
        wimFourCycles: 3,
        meditationSeconds: 20,
      },
      { getMindfulnessCues: () => sampleCues },
    );
    engNav.onEvent((e) => navEvents.push(e));
    engNav.start();

    // Wim Hof termina em 0.1 + 8.8 + 5 + 3 + 2 = 18.9s -> entra em 4-7-8; em t=40s está no ciclo 2 do 4-7-8
    runTo(engNav, nav.setTime, 40);
    const activeBeforePause = lastSegment(navEvents)!;
    expect(activeBeforePause.method).toBe('four');
    expect(activeBeforePause.breath).toBe(2);

    // Pausa e retoma sem duplicar segundos
    const secondsBeforePause = nav.calls.filter((c) => c.kind === 'phaseSecond').length;
    await engNav.pause();
    await engNav.resume();
    intervalCb?.();
    expect(nav.calls.filter((c) => c.kind === 'phaseSecond')).toHaveLength(secondsBeforePause);

    // navigate('round') durante 4-7-8 reinicia 4-7-8 do ciclo 1 preservando retenções Wim Hof
    await engNav.pause();
    engNav.navigate('round');
    expect(lastSegment(navEvents)).toMatchObject({
      type: 'segment',
      phase: 'BREATHING_INHALE',
      method: 'four',
      breath: 1,
      round: 0,
    });
    await engNav.resume();

    // Avança para HOLD_FULL do ciclo 1 e testa restartCurrentPhase()
    for (let t = 40.2; t <= 46; t += 0.1) {
      nav.setTime(t);
      intervalCb?.();
      (engNav as unknown as { advance(n: number): void }).advance(t);
    }
    expect(lastSegment(navEvents)).toMatchObject({ type: 'segment', phase: 'HOLD_FULL', method: 'four', breath: 1 });

    engNav.restartCurrentPhase();
    expect(lastSegment(navEvents)).toMatchObject({
      type: 'segment',
      phase: 'BREATHING_INHALE',
      method: 'four',
      breath: 1,
    });

    // Conclui antecipadamente no meio do 4-7-8 -> preserva retenção Wim [5], enteredFourPhase=true, enteredFinalPhase=false
    engNav.finishEarly();
    expect(navEvents.at(-1)).toMatchObject({
      type: 'complete',
      roundsCompleted: 1,
      retentionSeconds: [5],
      meditationSeconds: 0,
      enteredFourPhase: true,
      enteredFinalPhase: false,
    });

    // 3) Pulo para mindfulness estando dentro do 4-7-8 preserva retenções Wim e enteredFourPhase=true
    const jumpFromFour = makeSink();
    const jumpEvents: EngineEvent[] = [];
    const engJump = new BreathEngine(
      jumpFromFour.sink,
      {
        ...sequenceConfig,
        prepSeconds: 0,
        rounds: 1,
        breathsPerRound: 2,
        apneaTimesSeconds: [5],
        recoveryHoldSeconds: 3,
        wimFourCycles: 3,
        meditationSeconds: 20,
      },
      { getMindfulnessCues: () => sampleCues },
    );
    engJump.onEvent((e) => jumpEvents.push(e));
    engJump.start();
    runTo(engJump, jumpFromFour.setTime, 22);
    await engJump.pause();
    engJump.navigate('final');
    await engJump.resume();
    expect(lastSegment(jumpEvents)).toMatchObject({ type: 'segment', phase: 'MEDITATION' });
    jumpFromFour.setTime(27.1);
    engJump.finishEarly();
    expect(jumpEvents.at(-1)).toMatchObject({
      type: 'complete',
      roundsCompleted: 1,
      retentionSeconds: [5],
      meditationSeconds: 5,
      enteredFourPhase: true,
      enteredFinalPhase: true,
    });
  });
});
