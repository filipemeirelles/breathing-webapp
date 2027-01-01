import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface ParamCall {
  op: 'setValueAtTime' | 'linearRampToValueAtTime' | 'exponentialRampToValueAtTime' | 'setTargetAtTime' | 'cancelScheduledValues';
  value?: number;
  time: number;
  tc?: number;
}

class FakeAudioParam {
  value = 0;
  calls: ParamCall[] = [];
  setValueAtTime(value: number, time: number) {
    this.value = value;
    this.calls.push({ op: 'setValueAtTime', value, time });
  }
  linearRampToValueAtTime(value: number, time: number) {
    this.value = value;
    this.calls.push({ op: 'linearRampToValueAtTime', value, time });
  }
  exponentialRampToValueAtTime(value: number, time: number) {
    this.value = value;
    this.calls.push({ op: 'exponentialRampToValueAtTime', value, time });
  }
  setTargetAtTime(value: number, time: number, tc: number) {
    this.value = value;
    this.calls.push({ op: 'setTargetAtTime', value, time, tc });
  }
  cancelScheduledValues(time: number) {
    this.calls.push({ op: 'cancelScheduledValues', time });
  }
}

class FakeNode {
  connections: FakeNode[] = [];
  disconnected = false;
  connect(target: FakeNode) {
    this.connections.push(target);
    return target;
  }
  disconnect() {
    this.disconnected = true;
  }
}

class FakeGainNode extends FakeNode {
  gain = new FakeAudioParam();
}

class FakeBufferSourceNode extends FakeNode {
  buffer: { duration: number } | null = null;
  loop = false;
  playbackRate = new FakeAudioParam();
  startedAt: number | null = null;
  stoppedAt: number | null | 'now' = null;
  private endedListeners: (() => void)[] = [];
  start(when = 0) {
    this.startedAt = when;
  }
  stop(when?: number) {
    this.stoppedAt = when === undefined ? 'now' : when;
  }
  addEventListener(event: string, cb: () => void) {
    if (event === 'ended') this.endedListeners.push(cb);
  }
  fireEnded() {
    for (const cb of this.endedListeners) cb();
  }
}

class FakeOscillatorNode extends FakeNode {
  type = 'sine';
  frequency = new FakeAudioParam();
  detune = new FakeAudioParam();
  started = false;
  stopped = false;
  startedAt: number | null = null;
  stoppedAt: number | null | 'now' = null;
  start(when = 0) {
    this.started = true;
    this.startedAt = when;
  }
  stop(when?: number) {
    this.stopped = true;
    this.stoppedAt = when === undefined ? 'now' : when;
  }
  addEventListener() {
    // noop
  }
}

class FakeAudioContext {
  currentTime = 0;
  sampleRate = 44100;
  state: 'running' | 'suspended' = 'running';
  destination = new FakeNode();
  gains: FakeGainNode[] = [];
  bufferSources: FakeBufferSourceNode[] = [];
  oscillators: FakeOscillatorNode[] = [];
  suspendCount = 0;
  resumeCount = 0;
  decodeCalls = 0;

  createDynamicsCompressor() {
    const node = new FakeNode() as FakeNode & Record<string, FakeAudioParam>;
    node.threshold = new FakeAudioParam();
    node.knee = new FakeAudioParam();
    node.ratio = new FakeAudioParam();
    node.attack = new FakeAudioParam();
    node.release = new FakeAudioParam();
    return node;
  }
  createGain() {
    const g = new FakeGainNode();
    this.gains.push(g);
    return g;
  }
  createConvolver() {
    return Object.assign(new FakeNode(), { buffer: null });
  }
  createBiquadFilter() {
    const node = new FakeNode() as FakeNode & {
      type: string;
      frequency: FakeAudioParam;
      Q: FakeAudioParam;
      gain: FakeAudioParam;
    };
    node.type = 'lowpass';
    node.frequency = new FakeAudioParam();
    node.Q = new FakeAudioParam();
    node.gain = new FakeAudioParam();
    return node;
  }
  createBuffer(_channels: number, length: number, sampleRate: number) {
    return {
      duration: length / sampleRate,
      getChannelData: () => new Float32Array(length),
    };
  }
  createBufferSource() {
    const src = new FakeBufferSourceNode();
    this.bufferSources.push(src);
    return src;
  }
  createOscillator() {
    const osc = new FakeOscillatorNode();
    this.oscillators.push(osc);
    return osc;
  }
  async decodeAudioData() {
    this.decodeCalls++;
    return { duration: 4 };
  }
  async suspend() {
    this.state = 'suspended';
    this.suspendCount++;
  }
  async resume() {
    this.state = 'running';
    this.resumeCount++;
  }
  addEventListener() {
    // noop
  }
  removeEventListener() {
    // noop
  }
}

let activeCtx: FakeAudioContext;

beforeEach(() => {
  vi.resetModules();
  activeCtx = new FakeAudioContext();
  vi.stubGlobal('AudioContext', function MockAudioContext() {
    return activeCtx;
  });
  vi.stubGlobal('StereoPannerNode', class MockStereoPanner extends FakeNode {
    pan = new FakeAudioParam();
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('audio mindfulness integration', () => {
  it('loads and reuses local mindfulness clips, ducks ambience during speech, and restores afterwards', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => new ArrayBuffer(8),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const audio = await import('./audio');
    const sink = audio.getAudioSink();
    const onFailure = vi.fn();

    // gains[0]=master, [1]=guideBus, [2]=mindfulnessBus, [3]=ambienceDuckGain, [4]=ambienceBus
    const ambienceDuck = activeCtx.gains[3];

    sink.scheduleMindfulnessCue?.('mf-natural-breath', 1, 0.8, onFailure);
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('audio/mindfulness/mf-natural-breath.mp3'));
    expect(onFailure).not.toHaveBeenCalled();
    expect(activeCtx.bufferSources).toHaveLength(1);
    expect(activeCtx.bufferSources[0].startedAt).toBe(1);

    // Ambiente recua para 0.35 durante a fala (4s) e volta para 1 em t=5
    const duckOps = ambienceDuck.gain.calls.filter((c) => c.op === 'setTargetAtTime');
    expect(duckOps.some((c) => c.value === 0.35)).toBe(true);
    expect(duckOps.some((c) => c.value === 1 && c.time === 5)).toBe(true);

    // Reutiliza o buffer em cache sem novo fetch
    activeCtx.currentTime = 10;
    sink.scheduleMindfulnessCue?.('mf-natural-breath', 10.1, 0.8, onFailure);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(activeCtx.bufferSources).toHaveLength(2);
    expect(activeCtx.bufferSources[1].startedAt).toBe(10.1);
  });

  it('invokes fallback callback when clip is missing without throwing or ducking ambience', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 404,
      arrayBuffer: async () => new ArrayBuffer(0),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const audio = await import('./audio');
    const sink = audio.getAudioSink();
    const ambienceDuck = activeCtx.gains[3];

    const firstFailure = vi.fn();
    sink.scheduleMindfulnessCue?.('mf-missing', 0.5, 0.8, firstFailure);
    await flushPromises();

    expect(firstFailure).toHaveBeenCalledWith('load_error');
    expect(activeCtx.bufferSources).toHaveLength(0);
    expect(ambienceDuck.gain.calls).toHaveLength(0);

    // Chamada subsequente para o mesmo ID ausente falha de forma síncrona ('missing') sem novo fetch
    const secondFailure = vi.fn();
    sink.scheduleMindfulnessCue?.('mf-missing', 1, 0.8, secondFailure);
    expect(secondFailure).toHaveBeenCalledWith('missing');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('pauses without killing active mindfulness clip and cleans up completely on stopMindfulnessAudio', async () => {
    let resolveFetch: ((v: unknown) => void) | null = null;
    const fetchMock = vi.fn((url: string) => {
      if (url.includes('mf-pending')) {
        return new Promise((resolve) => {
          resolveFetch = resolve;
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        arrayBuffer: async () => new ArrayBuffer(8),
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const audio = await import('./audio');
    const sink = audio.getAudioSink();
    const ambienceDuck = activeCtx.gains[3];

    // Inicia clipe 1
    sink.scheduleMindfulnessCue?.('mf-open', 0, 0.8);
    await flushPromises();
    const source = activeCtx.bufferSources[0];
    expect(source.startedAt).toBe(0);

    // Pausa congela AudioContext sem parar ou desconectar o clipe ativo
    await sink.suspend();
    expect(activeCtx.suspendCount).toBe(1);
    expect(source.stoppedAt).toBeNull();
    expect(source.disconnected).toBe(false);

    await sink.resume();
    expect(activeCtx.resumeCount).toBe(1);

    // Inicia fetch assíncrono de outro clipe e interrompe antes de concluir
    const pendingFail = vi.fn();
    sink.scheduleMindfulnessCue?.('mf-pending', 1, 0.8, pendingFail);
    audio.stopMindfulnessAudio();

    expect(source.stoppedAt).toBe('now');
    expect(source.disconnected).toBe(true);
    expect(ambienceDuck.gain.calls.at(-1)).toMatchObject({ op: 'setTargetAtTime', value: 1 });

    // Fetch atrasado resolvido após stop não inicia áudio nem dispara fallback
    const finishFetch = resolveFetch as ((v: unknown) => void) | null;
    finishFetch?.({
      ok: true,
      status: 200,
      arrayBuffer: async () => new ArrayBuffer(8),
    });
    await flushPromises();
    expect(activeCtx.bufferSources).toHaveLength(1);
    expect(pendingFail).not.toHaveBeenCalled();
  });

  it('never starts power nap induction or power nap entry chime when entering mindfulness final phase', async () => {
    const audio = await import('./audio');
    const sink = audio.getAudioSink();
    const oscBefore = activeCtx.oscillators.length;

    sink.enterFinalPhase?.(
      {
        mode: 'mindfulness',
        soundscape: 'none',
        napAudio: 'binaural_nap',
        durationSec: 600,
      },
      0,
    );

    expect(activeCtx.oscillators.length).toBe(oscBefore);
  });

  it('silences active and future mindfulness cues without error fallback when setMindfulnessVoice(false) is called', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => new ArrayBuffer(8),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const audio = await import('./audio');
    const sink = audio.getAudioSink();
    const onFailure = vi.fn();

    sink.scheduleMindfulnessCue?.('mf-open', 0, 0.8, onFailure);
    await flushPromises();
    expect(activeCtx.bufferSources).toHaveLength(1);

    audio.setMindfulnessVoice(false);
    expect(activeCtx.bufferSources[0].stoppedAt).toBe('now');

    sink.scheduleMindfulnessCue?.('mf-open', 2, 0.8, onFailure);
    expect(activeCtx.bufferSources).toHaveLength(1);
    expect(onFailure).not.toHaveBeenCalled();

    audio.setMindfulnessVoice(true);
    sink.scheduleMindfulnessCue?.('mf-open', 3, 0.8, onFailure);
    expect(activeCtx.bufferSources).toHaveLength(2);
  });

  it('cancels only future closing gong sources while preserving opening gong, bells, ticks, and mindfulness speech', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => new ArrayBuffer(8),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const audio = await import('./audio');
    const sink = audio.getAudioSink();

    // Agenda sons variados (gongo de abertura, sino, marco, tick e fala de mindfulness)
    sink.scheduleGong(10, false);
    const openingGongOscs = [...activeCtx.oscillators];
    expect(openingGongOscs.length).toBeGreaterThan(0);

    sink.scheduleChime(12);
    sink.scheduleMilestone?.(10, 'bell', 15);
    sink.scheduleTick(18, true);
    const otherOscs = [...activeCtx.oscillators];

    sink.scheduleMindfulnessCue?.('mf-open', 20, 0.8);
    await flushPromises();
    expect(activeCtx.bufferSources).toHaveLength(1);
    const cueSource = activeCtx.bufferSources[0];

    // Agenda o gongo de encerramento em t = 60
    const beforeClosing = activeCtx.oscillators.length;
    sink.scheduleGong(60, true);
    const closingGongOscs = activeCtx.oscillators.slice(beforeClosing);
    expect(closingGongOscs.length).toBeGreaterThan(0);
    expect(closingGongOscs.every((o) => o.startedAt === 60 && typeof o.stoppedAt === 'number')).toBe(true);

    // Cancela apenas o gongo de encerramento em t = 5
    activeCtx.currentTime = 5;
    sink.cancelClosingGong?.();

    expect(closingGongOscs.every((o) => o.stoppedAt === 'now' && o.disconnected)).toBe(true);
    // Demais sinos, gongo de abertura e fala de mindfulness permanecem intactos
    expect(otherOscs.every((o) => o.stoppedAt !== 'now' && !o.disconnected)).toBe(true);
    expect(cueSource.stoppedAt).toBeNull();
    expect(cueSource.disconnected).toBe(false);

    // Reagendar o gongo de encerramento após cancelar cria novas fontes ativas
    const beforeReschedule = activeCtx.oscillators.length;
    sink.scheduleGong(60, true);
    const rescheduledOscs = activeCtx.oscillators.slice(beforeReschedule);
    expect(rescheduledOscs.length).toBe(closingGongOscs.length);
    expect(rescheduledOscs.every((o) => o.startedAt === 60 && typeof o.stoppedAt === 'number' && !o.disconnected)).toBe(true);

    // Um gongo de encerramento já iniciado (startTime <= currentTime) não é cortado abruptamente
    activeCtx.currentTime = 61;
    sink.cancelClosingGong?.();
    expect(rescheduledOscs.every((o) => o.stoppedAt !== 'now' && !o.disconnected)).toBe(true);
  });
});

describe('audio phase second counting', () => {
  it('preloads second-2..12 and voice command clips, schedules synchronized seconds, and respects mute, pause, and cancel', async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      requestedUrls.push(url);
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => new ArrayBuffer(8),
      };
    });
    vi.stubGlobal('fetch', fetchMock);
    activeCtx.decodeAudioData = async () => ({ duration: 0.8 });

    const audio = await import('./audio');
    await audio.initAudio();

    for (let s = 2; s <= 12; s++) {
      expect(requestedUrls.some((u) => u.endsWith(`audio/guia/second-${s}.mp3`))).toBe(true);
    }
    expect(requestedUrls.some((u) => u.endsWith('audio/guia/voice-inhale.mp3'))).toBe(true);
    expect(requestedUrls.some((u) => u.endsWith('audio/guia/voice-exhale.mp3'))).toBe(true);
    expect(requestedUrls.some((u) => u.endsWith('audio/guia/voice-hold.mp3'))).toBe(true);

    const sink = audio.getAudioSink();
    activeCtx.currentTime = 10;

    // 1º segundo = comando; 2..4 = second-2..4 em 11, 12, 13
    sink.scheduleVoice('inhale', 10);
    sink.schedulePhaseSecond?.(2, 11);
    sink.schedulePhaseSecond?.(3, 12);
    sink.schedulePhaseSecond?.(4, 13);

    // Fora do intervalo (1, 13, decimal) ou atrasado (> 0.15s) é ignorado
    sink.schedulePhaseSecond?.(1, 10);
    sink.schedulePhaseSecond?.(13, 22);
    sink.schedulePhaseSecond?.(2.5, 11.5);
    sink.schedulePhaseSecond?.(2, 9.5);

    expect(activeCtx.bufferSources).toHaveLength(4);
    expect(activeCtx.bufferSources.map((src) => src.startedAt)).toEqual([10, 11, 12, 13]);
    expect(activeCtx.bufferSources.slice(1).every((src) => src.playbackRate.value === 1)).toBe(true);

    // Mute atua no masterGain (gains[0])
    const masterGain = activeCtx.gains[0];
    audio.setMuted(true);
    expect(masterGain.gain.calls.at(-1)).toMatchObject({ op: 'setTargetAtTime', value: 0 });
    audio.setMuted(false);
    expect(masterGain.gain.calls.at(-1)).toMatchObject({ op: 'setTargetAtTime', value: 1 });

    // Pausa congela AudioContext sem derrubar os clipes já agendados
    const resumesBefore = activeCtx.resumeCount;
    await sink.suspend();
    expect(activeCtx.suspendCount).toBe(1);
    expect(activeCtx.bufferSources.every((src) => src.stoppedAt !== 'now')).toBe(true);
    await sink.resume();
    expect(activeCtx.resumeCount).toBe(resumesBefore + 1);

    // Navegação / cancelScheduled cancela os segundos futuros (> currentTime)
    activeCtx.currentTime = 11.2;
    sink.cancelScheduled();
    expect(activeCtx.bufferSources[0].stoppedAt).not.toBe('now');
    expect(activeCtx.bufferSources[1].stoppedAt).not.toBe('now');
    expect(activeCtx.bufferSources[2].stoppedAt).toBe('now');
    expect(activeCtx.bufferSources[3].stoppedAt).toBe('now');

    // interruptGuide interrompe inclusive um segundo já em curso
    sink.schedulePhaseSecond?.(5, 11.2);
    const activeSecond = activeCtx.bufferSources.at(-1)!;
    audio.interruptGuide();
    expect(activeSecond.stoppedAt).toBe('now');
  });

  it('gently fits slightly long second clips into 1s slot and silently skips missing files', async () => {
    const fetchMock = vi.fn(async (url: string) => ({
      ok: !url.endsWith('second-9.mp3'),
      status: url.endsWith('second-9.mp3') ? 404 : 200,
      arrayBuffer: async () => new ArrayBuffer(8),
    }));
    vi.stubGlobal('fetch', fetchMock);
    activeCtx.decodeAudioData = async () => ({ duration: 1.1 });

    const audio = await import('./audio');
    await audio.initAudio();
    const sink = audio.getAudioSink();

    sink.schedulePhaseSecond?.(2, 1);
    sink.schedulePhaseSecond?.(9, 2); // ausente -> silencioso, sem erro

    expect(activeCtx.bufferSources).toHaveLength(1);
    expect(activeCtx.bufferSources[0].startedAt).toBe(1);
    expect(activeCtx.bufferSources[0].playbackRate.value).toBeCloseTo(1.1 / 0.94, 4);
  });

  it('spaces previewVoice commands cleanly with 1.6s after prepare and proportional subsequent intervals', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => new ArrayBuffer(8),
    }));
    vi.stubGlobal('fetch', fetchMock);
    activeCtx.decodeAudioData = async () => ({ duration: 1.35 });

    const audio = await import('./audio');
    activeCtx.currentTime = 2;
    await audio.previewVoice();

    const starts = activeCtx.bufferSources.map((src) => Number((src.startedAt ?? -1).toFixed(2)));
    expect(starts).toEqual([2.06, 3.66, 4.96, 6.26]);
  });
});
