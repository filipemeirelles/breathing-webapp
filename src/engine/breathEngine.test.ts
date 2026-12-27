import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExerciseConfig, MilestoneStyle } from '../types';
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
  final?: boolean;
  cue?: VoiceCue;
  closing?: boolean;
  breath?: number;
  style?: MilestoneStyle;
  stage?: 1 | 2 | 3;
  finalOpts?: FinalPhaseAudioOptions;
}

/** Relógio de áudio falso: o teste avança `t` e chama o agendador à mão. */
function makeSink() {
  const calls: SinkCall[] = [];
  let t = 0;
  const sink: AudioSink = {
    now: () => t,
    scheduleBreath: (type, at) => calls.push({ kind: type, at }),
    scheduleVoice: (cue, at) => calls.push({ kind: 'voice', at, cue }),
    scheduleMilestone: (breath, style, at) => calls.push({ kind: 'milestone', at, breath, style }),
    scheduleLastBreaths: (at) => calls.push({ kind: 'lastBreaths', at }),
    scheduleApneaStart: (at) => calls.push({ kind: 'apneaStart', at }),
    enterFinalPhase: (finalOpts, at) => calls.push({ kind: 'enterFinal', at, finalOpts }),
    scheduleWakeChime: (at, stage) => calls.push({ kind: 'wake', at, stage }),
    scheduleGong: (at, closing) => calls.push({ kind: 'gong', at, closing }),
    scheduleChime: (at) => calls.push({ kind: 'chime', at }),
    scheduleTick: (at, final) => calls.push({ kind: 'tick', at, final }),
    setAmbience: () => undefined,
    cancelScheduled: () => undefined,
    suspend: async () => undefined,
    resume: async () => undefined,
  };
  return {
    sink,
    calls,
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

beforeEach(() => {
  vi.stubGlobal('window', {
    setInterval: (cb: () => void) => {
      intervalCb = cb;
      return 1;
    },
  });
  vi.stubGlobal('document', {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    visibilityState: 'visible',
  });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal('clearInterval', () => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  intervalCb = null;
});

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

it('evita sobrepor últimas três e inspira e conclui com uma única fala', () => {
  const { sink, calls, setTime } = makeSink();
  const engine = new BreathEngine(sink, {
    ...config,
    method: 'box',
    breathsPerRound: 4,
    breathPaceMs: 2000,
    fullSeconds: 2,
    emptySeconds: 2,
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
