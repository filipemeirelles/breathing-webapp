import type { AudioSink, FinalPhaseAudioOptions, VoiceCue } from './engine/breathEngine';
import { pickClip } from './clips';
import type {
  BreathGuideStyle,
  MilestoneStyle,
  MindfulnessAudioFailureReason,
  NapAudioMode,
  Soundscape,
} from './types';
import { DEFAULT_CONFIG } from './types';

/**
 * Grafo de áudio em 4 camadas:
 *
 *   respiração (sopro opcional) ─┐
 *   voz / marcos de contagem / sinos / gongo ┼─► guideBus ─┐
 *                                            └─► reverb ───┼─► master (mute) ─► limiter ─► saída
 *   paisagem de fundo + binaural / nap ──► ambienceBus ────┘
 *
 * Sintetizado aqui: paisagens (incluindo Casulo/marrom),
 * sinos progressivos, avisos de fase, despertar de power nap, binaural,
 * estimulação bilateral (EMDR/BLS), tons isocrônicos e expiração de reserva.
 * Gravados (em public/audio): sopros e locuções.
 *
 * Tudo de fundo e indução roda exclusivamente em LFOs, loops e automações
 * de AudioParam: suspender o AudioContext (pausa) congela o áudio inteiro
 * de forma atômica, incluindo rampas de binaural e o pan bilateral.
 */

type AmbienceMode = 'breathing' | 'hold' | 'meditation';

let ctx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let guideBus: GainNode | null = null;
let mindfulnessBus: GainNode | null = null;
let ambienceDuckGain: GainNode | null = null;
let ambienceBus: GainNode | null = null;
let reverbSend: GainNode | null = null;

let inhaleBuffer: AudioBuffer | null = null;
/** Sopros e locuções gravados, por nome de arquivo (sem extensão). */
const clipBuffers = new Map<string, AudioBuffer>();
/** Clipes locais de mindfulness (em public/audio/mindfulness/{id}.mp3), reutilizados por frase. */
const mindfulnessBuffers = new Map<string, AudioBuffer>();
const mindfulnessFailed = new Set<string>();
const mindfulnessLoading = new Map<string, Promise<AudioBuffer | null>>();
const mindfulnessSources = new Map<AudioBufferSourceNode, number>();
let mindfulnessPlaybackToken = 0;
let activeMindfulnessVolume = DEFAULT_CONFIG.mindfulnessVolume;
let activeMindfulnessVoice = DEFAULT_CONFIG.mindfulnessVoice;

const durations = [1,2,3,4,6,9,12];
const INHALE_CLIPS = ['breath-top', ...durations.map(d=>'breath-inhale-'+d+'s')];
const EXHALE_CLIPS = durations.map(d=>'breath-exhale-'+d+'s');
const RECOVERY_CLIP = 'breath-recovery';
const SHIPPED_VOICE_CUES:VoiceCue[] = ['inhale','exhale','hold','deep','release','prepare','last3','natural','meditate','relax','start','next','last','more','done'];
const SHIPPED_COUNT_CLIPS = Array.from({length:12},(_,i)=>'count-'+(i+1)*5);
const PHASE_SECOND_MIN = 2;
const PHASE_SECOND_MAX = 12;
const SHIPPED_SECOND_CLIPS = Array.from(
  { length: PHASE_SECOND_MAX - PHASE_SECOND_MIN + 1 },
  (_, i) => `second-${i + PHASE_SECOND_MIN}`,
);
/** Atraso máximo tolerado para um segundo falado; além disso pula para não empilhar. */
const PHASE_SECOND_MAX_LATE_SEC = 0.15;
const PHASE_SECOND_MAX_RATE = 1.35;

const NUMBER_WORDS_PT: Record<number, string> = {
  5: 'cinco',
  10: 'dez',
  15: 'quinze',
  20: 'vinte',
  25: 'vinte e cinco',
  30: 'trinta',
  35: 'trinta e cinco',
  40: 'quarenta',
  45: 'quarenta e cinco',
  50: 'cinquenta',
  55: 'cinquenta e cinco',
  60: 'sessenta',
};

const noiseCache = new Map<NoiseKind, AudioBuffer>();

// Estilo do guia de respiração configurado para a sessão ativa
let activeBreathGuide: BreathGuideStyle = 'breath';

// Camadas da paisagem ativa (fontes + ganhos controlados por setAmbience)
let bgSources: AudioScheduledSourceNode[] = [];
let bgLayerA: GainNode | null = null;
let bgLayerB: GainNode | null = null;
let activeSoundscape: Soundscape = 'none';

// Binaural da respiração/retenção: dois osciladores pan L/R
let binauralL: OscillatorNode | null = null;
let binauralR: OscillatorNode | null = null;
let binauralGain: GainNode | null = null;

// Camada de indução da fase final (Power Nap: rampa binaural, bilateral/EMDR, isocrônico)
let napSources: AudioScheduledSourceNode[] = [];
let napGain: GainNode | null = null;

/** Fontes agendadas ainda não iniciadas, para cancelamento no stop(). */
const scheduledSources = new Map<AudioScheduledSourceNode, number>();
/** Fontes agendadas especificamente para o gongo de encerramento (closing = true). */
const closingGongSources = new Map<AudioScheduledSourceNode, number>();
/** Timers de fala via Web Speech API (fallback quando não há MP3 de contagem). */
const scheduledSpeechTimers = new Set<number>();

const BREATH_GAIN = 0.85;
/** Os clipes gravados vêm normalizados a −20 LUFS; o sopro fica um pouco abaixo da voz. */
const CLIP_BREATH_GAIN = 0.82;
const VOICE_GAIN = 0.9;
const MINDFULNESS_VOICE_GAIN = 0.95;
/** Redução suave do ambiente durante as falas de mindfulness (−9 dB). */
const MINDFULNESS_DUCK_GAIN = 0.35;
/** Atraso máximo aceito após o carregamento assíncrono de um clipe de mindfulness. */
const MINDFULNESS_MAX_LATE_SEC = 1.5;
/** Enquanto a voz fala junto, o sopro recua (−6 dB) para a palavra não ser encoberta. */
const VOICE_DUCK = 0.5;
/** Instante da última locução agendada: o sopro que começa junto com ela abaixa. */
let lastVoiceTime = -1;
/** playbackRate fora desta faixa soa artificial; além dela o som só termina antes. */
const MIN_RATE = 0.6;
const MAX_RATE = 1.4;

const BINAURAL_CARRIER_HZ = 200;
/** Baixo de propósito: é um tom fixo e contínuo, fica marcante mesmo suave. */
const BINAURAL_GAIN = 0.022;
/** Batida por fase na respiração/retenção/meditação clássica. */
const BINAURAL_BEAT_HZ: Record<AmbienceMode, number> = {
  breathing: 10,
  hold: 6,
  meditation: 4.5,
};

/** Portadora mais quente e confortável para o cochilo no Power Nap. */
const NAP_BINAURAL_CARRIER_HZ = 128;

/**
 * Ganhos das duas camadas de cada paisagem, por fase. Na retenção o fundo
 * recua para o silêncio ficar mais presente; na meditação/cochilo a camada
 * tonal/quente (B) cresce.
 */
const SOUNDSCAPE_LEVELS: Record<Exclude<Soundscape, 'none'>, Record<AmbienceMode, { a: number; b: number }>> = {
  pink: {breathing:{a:.16,b:0},hold:{a:.12,b:0},meditation:{a:.14,b:0}},
  brown: {breathing:{a:.3,b:0},hold:{a:.22,b:0},meditation:{a:.26,b:0}},
  breeze: {
    breathing: { a: 0.32, b: 0.05 },
    hold: { a: 0.18, b: 0.035 },
    meditation: { a: 0.12, b: 0.07 },
  },
  ocean: {
    breathing: { a: 0.5, b: 0.22 },
    hold: { a: 0.32, b: 0.16 },
    meditation: { a: 0.26, b: 0.2 },
  },
  rain: {
    breathing: { a: 0.26, b: 0.3 },
    hold: { a: 0.17, b: 0.21 },
    meditation: { a: 0.13, b: 0.21 },
  },
  // O pad tem 8 osciladores + reverb: ganhos bem menores para soar no
  // mesmo nível percebido das outras paisagens (medido em RMS).
  drone: {
    breathing: { a: 0.035, b: 0.04 },
    hold: { a: 0.025, b: 0.025 },
    meditation: { a: 0.045, b: 0.03 },
  },
  // Casulo: ruído marrom profundo e estável, ideal para mascarar ruídos e cochilar.
  cocoon: {
    breathing: { a: 0.42, b: 0.14 },
    hold: { a: 0.28, b: 0.1 },
    meditation: { a: 0.48, b: 0.22 },
  },
};

function getCtx(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'playback' });
    buildGraph(ctx);
  }
  return ctx;
}

function buildGraph(c: AudioContext) {
  // Limitador suave: protege contra picos quando gongo + fundo + respiração somam.
  const limiter = c.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.25;
  limiter.connect(c.destination);

  masterGain = c.createGain();
  masterGain.gain.value = 1;
  masterGain.connect(limiter);

  guideBus = c.createGain();
  guideBus.connect(masterGain);

  mindfulnessBus = c.createGain();
  mindfulnessBus.gain.value = activeMindfulnessVolume * MINDFULNESS_VOICE_GAIN;
  mindfulnessBus.connect(masterGain);

  ambienceDuckGain = c.createGain();
  ambienceDuckGain.gain.value = 1;
  ambienceDuckGain.connect(masterGain);

  ambienceBus = c.createGain();
  ambienceBus.gain.value = 0.7;
  ambienceBus.connect(ambienceDuckGain);

  const convolver = c.createConvolver();
  convolver.buffer = makeImpulse(c, 3.6, 2.4);
  const reverbReturn = c.createGain();
  reverbReturn.gain.value = 0.55;
  reverbSend = c.createGain();
  reverbSend.connect(convolver);
  convolver.connect(reverbReturn);
  reverbReturn.connect(masterGain);
}

/** Resposta ao impulso de uma sala ampla: ruído estéreo com decaimento exponencial. */
function makeImpulse(c: BaseAudioContext, seconds: number, decay: number): AudioBuffer {
  const rate = c.sampleRate;
  const len = Math.floor(rate * seconds);
  const buf = c.createBuffer(2, len, rate);
  const preDelay = Math.floor(rate * 0.012);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = preDelay; i < len; i++) {
      const t = (i - preDelay) / (len - preDelay);
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay);
    }
  }
  return buf;
}

function getMaster(): GainNode {
  getCtx();
  return masterGain!;
}

function getGuide(): GainNode {
  getCtx();
  return guideBus!;
}

function getMindfulnessBus(): GainNode {
  getCtx();
  return mindfulnessBus!;
}

function getAmbienceDuck(): GainNode {
  getCtx();
  return ambienceDuckGain!;
}

function getAmbience(): GainNode {
  getCtx();
  return ambienceBus!;
}

function getReverb(): GainNode {
  getCtx();
  return reverbSend!;
}

function track(source: AudioScheduledSourceNode, startTime: number) {
  scheduledSources.set(source, startTime);
  source.addEventListener('ended', () => scheduledSources.delete(source));
}

type NoiseKind = 'white' | 'pink' | 'brown';

/** Gera `n` amostras de um ruído colorido, com estado próprio por canal. */
function noiseSamples(kind: NoiseKind, n: number): Float32Array {
  const out = new Float32Array(n);
  if (kind === 'white') {
    for (let i = 0; i < n; i++) out[i] = Math.random() * 2 - 1;
  } else if (kind === 'pink') {
    // Filtro de Paul Kellet: ruído rosa (-3dB/oitava), bem mais natural que o branco.
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
  } else {
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      out[i] = last * 3.5;
    }
  }
  return out;
}

/**
 * Buffer estéreo de ruído que dá a volta sem clique: o fim é misturado
 * (equal-power) com a continuação do sinal, então amostra final e inicial
 * se encaixam.
 */
function getNoise(kind: NoiseKind): AudioBuffer {
  const cached = noiseCache.get(kind);
  if (cached) return cached;
  const c = getCtx();
  const rate = c.sampleRate;
  const len = Math.floor(rate * 10);
  const fade = Math.floor(rate * 0.5);
  const buf = c.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const raw = noiseSamples(kind, len + fade);
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) data[i] = raw[i];
    for (let i = 0; i < fade; i++) {
      const x = i / fade;
      data[i] = raw[i] * Math.sin((x * Math.PI) / 2) + raw[len + i] * Math.cos((x * Math.PI) / 2);
    }
  }
  noiseCache.set(kind, buf);
  return buf;
}

async function loadBuffer(url: string): Promise<AudioBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const arrayBuffer = await response.arrayBuffer();
  return getCtx().decodeAudioData(arrayBuffer);
}

export async function initAudio() {
  const c = getCtx();
  await c.resume();
  const base = import.meta.env.BASE_URL;
  const names = [
    ...INHALE_CLIPS,
    ...EXHALE_CLIPS,
    RECOVERY_CLIP,
    ...SHIPPED_VOICE_CUES.map((cue) => 'voice-'+cue),
    ...SHIPPED_COUNT_CLIPS,
    ...SHIPPED_SECOND_CLIPS,
  ];
  const pending = names.filter((n) => !clipBuffers.has(n));
  // Cada arquivo é opcional: se faltar (ou a rede falhar) o motor cai nos
  // sons sintetizados e a sessão segue.
  await Promise.allSettled(
    pending.map(async (name) => {
      clipBuffers.set(name, await loadBuffer(`${base}audio/guia/${name}.mp3`));
    }),
  );
  inhaleBuffer = clipBuffers.get('breath-inhale-2s') ?? null;

}

export function setBreathGuide(style: BreathGuideStyle) {
  activeBreathGuide = style;
}

export function setMuted(muted: boolean) {
  const c = getCtx();
  getMaster().gain.setTargetAtTime(muted ? 0 : 1, c.currentTime, 0.15);
}

/** Volume do som de fundo (0–1), com curva perceptual. */
export function setAmbienceVolume(volume: number) {
  const c = getCtx();
  const v = Math.max(0, Math.min(1, volume));
  getAmbience().gain.setTargetAtTime(v * v * 1.4, c.currentTime, 0.1);
}

/** Volume independente da voz guiada de mindfulness (0–1). */
export function setMindfulnessVolume(volume: number) {
  const v = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : DEFAULT_CONFIG.mindfulnessVolume));
  activeMindfulnessVolume = v;
  const c = getCtx();
  getMindfulnessBus().gain.setTargetAtTime(v * MINDFULNESS_VOICE_GAIN, c.currentTime, 0.08);
}

/** Ativa ou silencia a voz guiada de mindfulness em tempo real (sem disparar fallback de erro). */
export function setMindfulnessVoice(enabled: boolean) {
  activeMindfulnessVoice = Boolean(enabled);
  if (!activeMindfulnessVoice) {
    stopMindfulnessAudio();
  }
}

/** Caminho local de um clipe de mindfulness por identificador estável de frase. */
export function mindfulnessClipUrl(id: string): string {
  const base = import.meta.env.BASE_URL ?? './';
  const file = /\.(mp3|ogg|wav|m4a|opus)$/i.test(id) ? id : `${id}.mp3`;
  return `${base}audio/mindfulness/${encodeURIComponent(file)}`;
}

async function loadMindfulnessBuffer(id: string): Promise<AudioBuffer | null> {
  const cached = mindfulnessBuffers.get(id);
  if (cached) return cached;
  if (mindfulnessFailed.has(id)) return null;
  const inflight = mindfulnessLoading.get(id);
  if (inflight) return inflight;

  const task = (async (): Promise<AudioBuffer | null> => {
    try {
      const buffer = await loadBuffer(mindfulnessClipUrl(id));
      mindfulnessBuffers.set(id, buffer);
      return buffer;
    } catch {
      mindfulnessFailed.add(id);
      return null;
    } finally {
      mindfulnessLoading.delete(id);
    }
  })();

  mindfulnessLoading.set(id, task);
  return task;
}

/** Pré-carrega clipes locais de mindfulness sem interromper a sessão se algum faltar. */
export async function preloadMindfulnessCues(ids: string[]): Promise<void> {
  const unique = Array.from(new Set(ids)).filter(Boolean);
  await Promise.allSettled(unique.map((id) => loadMindfulnessBuffer(id)));
}

function playMindfulnessBuffer(buffer: AudioBuffer, atTime: number, volume: number) {
  const c = getCtx();
  const t = Math.max(atTime, c.currentTime);
  const v = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : activeMindfulnessVolume));
  activeMindfulnessVolume = v;
  getMindfulnessBus().gain.setTargetAtTime(v * MINDFULNESS_VOICE_GAIN, c.currentTime, 0.05);

  // Garante que nenhuma fala anterior sobreponha a nova orientação.
  for (const [prev, prevStart] of mindfulnessSources) {
    if (prevStart >= t) {
      try { prev.stop(); } catch { /* ignore */ }
      try { prev.disconnect(); } catch { /* ignore */ }
      mindfulnessSources.delete(prev);
    } else {
      try { prev.stop(t); } catch { /* ignore */ }
    }
  }

  const source = c.createBufferSource();
  source.buffer = buffer;
  source.connect(getMindfulnessBus());

  if (v > 0.001) {
    const duck = getAmbienceDuck();
    const duckStart = Math.max(c.currentTime, t - 0.15);
    const speechEnd = t + Math.max(0.1, buffer.duration);
    duck.gain.cancelScheduledValues(duckStart);
    duck.gain.setTargetAtTime(MINDFULNESS_DUCK_GAIN, duckStart, 0.18);
    duck.gain.setTargetAtTime(1, speechEnd, 0.35);
  }

  mindfulnessSources.set(source, t);
  source.addEventListener('ended', () => {
    mindfulnessSources.delete(source);
  });
  source.start(t);
}

/**
 * Agenda uma orientação local de mindfulness. Se o clipe não existir ou falhar,
 * chama `onFailure` para a UI exibir o texto sem afetar o relógio da sessão.
 */
function scheduleMindfulnessCue(
  id: string,
  atTime: number,
  volume: number,
  onFailure?: (reason: MindfulnessAudioFailureReason) => void,
) {
  if (!activeMindfulnessVoice) return;
  const cached = mindfulnessBuffers.get(id);
  if (cached) {
    if (getCtx().currentTime - atTime > MINDFULNESS_MAX_LATE_SEC) {
      onFailure?.('late');
      return;
    }
    playMindfulnessBuffer(cached, atTime, volume);
    return;
  }
  if (mindfulnessFailed.has(id)) {
    onFailure?.('missing');
    return;
  }

  const token = mindfulnessPlaybackToken;
  void loadMindfulnessBuffer(id).then((buffer) => {
    if (token !== mindfulnessPlaybackToken || !activeMindfulnessVoice) return;
    if (!buffer) {
      onFailure?.('load_error');
      return;
    }
    const c = getCtx();
    if (c.currentTime - atTime > MINDFULNESS_MAX_LATE_SEC) {
      onFailure?.('late');
      return;
    }
    playMindfulnessBuffer(buffer, atTime, volume);
  });
}

/** Interrompe imediatamente qualquer fala de mindfulness ativa/agendada e restaura o ambiente. */
export function stopMindfulnessAudio() {
  mindfulnessPlaybackToken++;
  for (const source of mindfulnessSources.keys()) {
    try { source.stop(); } catch { /* já encerrado */ }
    try { source.disconnect(); } catch { /* ignore */ }
  }
  mindfulnessSources.clear();
  if (ctx && ambienceDuckGain) {
    const now = ctx.currentTime;
    ambienceDuckGain.gain.cancelScheduledValues(now);
    ambienceDuckGain.gain.setTargetAtTime(1, now, 0.12);
  }
}

function makeLoop(kind: NoiseKind): AudioBufferSourceNode {
  const c = getCtx();
  const src = c.createBufferSource();
  src.buffer = getNoise(kind);
  src.loop = true;
  return src;
}

function lfo(freq: number, depth: number, target: AudioParam): OscillatorNode {
  const c = getCtx();
  const osc = c.createOscillator();
  osc.frequency.value = freq;
  const g = c.createGain();
  g.gain.value = depth;
  osc.connect(g);
  g.connect(target);
  return osc;
}

function filter(type: BiquadFilterType, freq: number, q = 0.707): BiquadFilterNode {
  const f = getCtx().createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

function chain(...nodes: AudioNode[]) {
  for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
}

function buildBreeze(a: GainNode, b: GainNode): AudioScheduledSourceNode[] {
  const c = getCtx();
  // Vento: ruído marrom num passa-banda que "sopra" com dois LFOs lentos
  const wind = makeLoop('brown');
  const bp = filter('bandpass', 420, 0.6);
  const gust = c.createGain();
  gust.gain.value = 0.75;
  chain(wind, bp, gust, a);
  const sweep1 = lfo(0.05, 160, bp.frequency);
  const sweep2 = lfo(0.13, 70, bp.frequency);
  const swell = lfo(0.07, 0.25, gust.gain);

  // Drone grave original (110Hz) + quinta, com vibrato lento
  const tones: OscillatorNode[] = [];
  for (const [freq, level] of [[110, 1], [165, 0.35]] as const) {
    const osc = c.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const g = c.createGain();
    g.gain.value = level;
    chain(osc, g, b);
    tones.push(osc, lfo(0.11, 1.1, osc.frequency));
  }
  return [wind, sweep1, sweep2, swell, ...tones];
}

function buildOcean(a: GainNode, b: GainNode): AudioScheduledSourceNode[] {
  const c = getCtx();
  // Ondas: dois LFOs de períodos incomensuráveis (≈9s e ≈14s) modulam volume
  // e brilho juntos, então nenhuma onda soa igual à anterior.
  const surf = makeLoop('pink');
  const lp = filter('lowpass', 700, 0.5);
  const swell = c.createGain();
  swell.gain.value = 0.5;
  chain(surf, lp, swell, a);
  const w1 = lfo(0.11, 0.28, swell.gain);
  const w2 = lfo(0.071, 0.2, swell.gain);
  const b1 = lfo(0.11, 380, lp.frequency);
  const b2 = lfo(0.071, 220, lp.frequency);

  // Ronco grave contínuo do mar ao fundo
  const deep = makeLoop('brown');
  const deepLp = filter('lowpass', 180);
  chain(deep, deepLp, b);
  return [surf, w1, w2, b1, b2, deep];
}

function buildRain(a: GainNode, b: GainNode): AudioScheduledSourceNode[] {
  // Chuva: ruído rosa em banda alta (gotas) + corpo médio-grave (telhado)
  const patter = makeLoop('pink');
  const hp = filter('highpass', 1200);
  const shelf = filter('lowpass', 7000);
  chain(patter, hp, shelf, a);

  const body = makeLoop('pink');
  const lp = filter('lowpass', 650);
  const hp2 = filter('highpass', 90);
  chain(body, hp2, lp, b);
  const drift = lfo(0.04, 120, lp.frequency);
  return [patter, body, drift];
}

function buildDrone(a: GainNode, b: GainNode): AudioScheduledSourceNode[] {
  const c = getCtx();
  // Ressonância: pad de tigela tibetana em 136,1Hz ("om"), parciais com
  // leve desafinação para batimento lento, passando pelo reverb.
  const sources: AudioScheduledSourceNode[] = [];
  const pad = c.createGain();
  pad.gain.value = 1;
  pad.connect(a);
  // Reverb próprio, dentro da camada: assim o volume do fundo e as
  // transições de fase também controlam a cauda.
  const room = c.createConvolver();
  room.buffer = makeImpulse(c, 4, 2.2);
  const wet = c.createGain();
  wet.gain.value = 0.6;
  chain(pad, room, wet, a);
  const base = 136.1;
  for (const [ratio, level] of [[1, 1], [1.5, 0.35], [2, 0.4], [3, 0.12]] as const) {
    for (const detune of [-1.5, 1.5]) {
      const osc = c.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = base * ratio;
      osc.detune.value = detune * ratio;
      const g = c.createGain();
      g.gain.value = level * 0.5;
      chain(osc, g, pad);
      sources.push(osc);
    }
  }
  sources.push(lfo(0.05, 0.25, pad.gain));

  // Ar suave por trás
  const air = makeLoop('pink');
  const lp = filter('lowpass', 900);
  chain(air, lp, b);
  sources.push(air);
  return sources;
}

function buildCocoon(a: GainNode, b: GainNode): AudioScheduledSourceNode[] {
  const c = getCtx();
  // Casulo: ruído marrom profundamente filtrado e estável (sem ondas bruscas
  // nem chiado agudo), ideal para mascarar sons externos e induzir cochilo.
  const blanket = makeLoop('brown');
  const lp = filter('lowpass', 280, 0.5);
  chain(blanket, lp, a);
  const breathDrift = lfo(0.025, 35, lp.frequency);

  // Corpo quente sub-grave + harmônico quase subliminar em 98 Hz (G2)
  const warmPink = makeLoop('pink');
  const bp = filter('bandpass', 140, 0.65);
  chain(warmPink, bp, b);

  const hum = c.createOscillator();
  hum.type = 'sine';
  hum.frequency.value = 98;
  const humGain = c.createGain();
  humGain.gain.value = 0.055;
  chain(hum, humGain, b);

  return [blanket, breathDrift, warmPink, hum];
}

const SOUNDSCAPE_BUILDERS: Record<
  Exclude<Soundscape, 'none'>,
  (a: GainNode, b: GainNode) => AudioScheduledSourceNode[]
> = {
  pink: a=>{const source=makeLoop('pink'); chain(source,filter('lowpass',4600),a);return [source]},
  brown: a=>{const source=makeLoop('brown'); chain(source,filter('highpass',45),a);return [source]},
  breeze: buildBreeze,
  ocean: buildOcean,
  rain: buildRain,
  drone: buildDrone,
  cocoon: buildCocoon,
};

function startSoundscapeLayer(soundscape: Soundscape, mode: AmbienceMode, startTime: number, fadeTimeConstant = 0.7) {
  const c = getCtx();
  const bus = getAmbience();
  activeSoundscape = soundscape;
  if (soundscape === 'none') return;

  const levels = SOUNDSCAPE_LEVELS[soundscape][mode];
  bgLayerA = c.createGain();
  bgLayerA.gain.setValueAtTime(0, startTime);
  bgLayerA.gain.setTargetAtTime(levels.a, startTime, fadeTimeConstant);
  bgLayerA.connect(bus);

  bgLayerB = c.createGain();
  bgLayerB.gain.setValueAtTime(0, startTime);
  bgLayerB.gain.setTargetAtTime(levels.b, startTime, fadeTimeConstant);
  bgLayerB.connect(bus);

  bgSources = SOUNDSCAPE_BUILDERS[soundscape](bgLayerA, bgLayerB);
  for (const src of bgSources) src.start(startTime);
}

function fadeOutSoundscapeLayer(atTime: number, fadeTimeConstant = 0.9) {
  const c = getCtx();
  const t = Math.max(atTime, c.currentTime);
  const stopAt = t + fadeTimeConstant * 4;
  bgLayerA?.gain.cancelScheduledValues(t);
  bgLayerB?.gain.cancelScheduledValues(t);
  bgLayerA?.gain.setTargetAtTime(0, t, fadeTimeConstant);
  bgLayerB?.gain.setTargetAtTime(0, t, fadeTimeConstant);
  for (const src of bgSources) {
    try { src.stop(stopAt); } catch { /* already stopped */ }
  }
  bgSources = [];
  bgLayerA = null;
  bgLayerB = null;
  activeSoundscape = 'none';
}

export function startBackground(soundscape: Soundscape = 'breeze', binaural = false, volume = 0.7) {
  const c = getCtx();
  const bus = getAmbience();
  setAmbienceVolume(volume);
  startSoundscapeLayer(soundscape, 'breathing', c.currentTime, 0.7);

  if (binaural) {
    binauralGain = c.createGain();
    binauralGain.gain.value = 0;
    binauralGain.gain.setTargetAtTime(BINAURAL_GAIN, c.currentTime, 2);
    binauralGain.connect(bus);

    const beat = BINAURAL_BEAT_HZ.breathing;
    binauralL = c.createOscillator();
    binauralL.type = 'sine';
    binauralL.frequency.value = BINAURAL_CARRIER_HZ - beat / 2;
    binauralR = c.createOscillator();
    binauralR.type = 'sine';
    binauralR.frequency.value = BINAURAL_CARRIER_HZ + beat / 2;

    const panL = new StereoPannerNode(c, { pan: -1 });
    const panR = new StereoPannerNode(c, { pan: 1 });
    chain(binauralL, panL, binauralGain);
    chain(binauralR, panR, binauralGain);
    binauralL.start();
    binauralR.start();
  }
}

function stopNapAudio(atTime?: number) {
  const c = getCtx();
  const t = atTime !== undefined ? Math.max(atTime, c.currentTime) : c.currentTime;
  const stopAt = t + 0.8;
  if (napGain) {
    napGain.gain.cancelScheduledValues(t);
    napGain.gain.setTargetAtTime(0, t, 0.18);
  }
  for (const src of napSources) {
    try { src.stop(stopAt); } catch { /* already stopped */ }
  }
  napSources = [];
  napGain = null;
}

export function stopBackground() {
  const c = getCtx();
  const stopAt = c.currentTime + 0.6;
  bgLayerA?.gain.setTargetAtTime(0, c.currentTime, 0.15);
  bgLayerB?.gain.setTargetAtTime(0, c.currentTime, 0.15);
  binauralGain?.gain.setTargetAtTime(0, c.currentTime, 0.15);
  for (const src of bgSources) {
    try { src.stop(stopAt); } catch { /* already stopped */ }
  }
  for (const osc of [binauralL, binauralR]) {
    try { osc?.stop(stopAt); } catch { /* already stopped */ }
  }
  bgSources = [];
  bgLayerA = null;
  bgLayerB = null;
  binauralL = null;
  binauralR = null;
  binauralGain = null;
  activeSoundscape = 'none';
  stopNapAudio(c.currentTime);
  stopMindfulnessAudio();
  cancelSpeech();
}

function setAmbience(mode: AmbienceMode, atTime: number) {
  const c = getCtx();
  const t = Math.max(atTime, c.currentTime);
  if (activeSoundscape !== 'none' && bgLayerA && bgLayerB) {
    const levels = SOUNDSCAPE_LEVELS[activeSoundscape][mode];
    bgLayerA.gain.setTargetAtTime(levels.a, t, 1.5);
    bgLayerB.gain.setTargetAtTime(levels.b, t, 1.5);
  }
  if (binauralL && binauralR) {
    const beat = BINAURAL_BEAT_HZ[mode];
    binauralL.frequency.setTargetAtTime(BINAURAL_CARRIER_HZ - beat / 2, t, 3);
    binauralR.frequency.setTargetAtTime(BINAURAL_CARRIER_HZ + beat / 2, t, 3);
  }
}

/**
 * Constroi a camada de indução sonora da fase final (Power Nap / Meditação):
 * - binaural_nap: portadora 128 Hz com rampa 8 Hz -> 3 Hz (Delta/Theta) -> 11 Hz (despertar)
 * - bilateral: pulso aveludado com pan suave L↔R (estilo EMDR/BLS) desacelerando 0,36 -> 0,18 Hz
 * - binaural_bilateral: combina ambos em níveis equilibrados
 * - isochronic: modulação senoidal suave de amplitude (funciona sem fones)
 */
function buildNapInduction(mode: NapAudioMode, atTime: number, durationSec: number, forPowerNap: boolean) {
  if (mode === 'none') return;
  const c = getCtx();
  const t = Math.max(atTime, c.currentTime);
  const finite = Number.isFinite(durationSec);

  const rootGain = c.createGain();
  rootGain.gain.setValueAtTime(0, t);
  rootGain.gain.setTargetAtTime(1, t, 2.2);
  rootGain.connect(getAmbience());
  napGain = rootGain;

  const sources: AudioScheduledSourceNode[] = [];

  // Janelas da rampa (descida para o sono leve e subida gentil de despertar)
  const descentSec = finite ? Math.min(240, Math.max(4, durationSec * 0.25)) : 240;
  const wakeRampSec = finite && durationSec >= 30 ? Math.min(180, durationSec * 0.18) : 0;
  const wakeStart = finite && wakeRampSec > 0 ? t + durationSec - wakeRampSec : null;
  const wakeEnd = finite ? t + Math.max(1, durationSec - 4) : null;

  // 1) Rampa binaural quente de cochilo (128 Hz)
  if (mode === 'binaural_nap' || mode === 'binaural_bilateral') {
    // Se a binaural da respiração (200 Hz) estava ligada, recua para não chocar
    binauralGain?.gain.setTargetAtTime(0, t, 1.2);

    const bGain = c.createGain();
    bGain.gain.value = mode === 'binaural_bilateral' ? 0.022 : 0.028;
    bGain.connect(rootGain);

    const oscL = c.createOscillator();
    const oscR = c.createOscillator();
    oscL.type = 'sine';
    oscR.type = 'sine';

    // Início: 8 Hz (Alpha baixo) -> 3 Hz (fronteira Theta/Delta, ideal para N1/N2)
    oscL.frequency.setValueAtTime(NAP_BINAURAL_CARRIER_HZ - 4, t);
    oscR.frequency.setValueAtTime(NAP_BINAURAL_CARRIER_HZ + 4, t);
    oscL.frequency.linearRampToValueAtTime(NAP_BINAURAL_CARRIER_HZ - 1.5, t + descentSec);
    oscR.frequency.linearRampToValueAtTime(NAP_BINAURAL_CARRIER_HZ + 1.5, t + descentSec);

    // Flutuação orgânica ultra-lenta (±0,35 Hz) para evitar habituação
    const driftL = lfo(0.008, 0.18, oscL.frequency);
    const driftR = lfo(0.008, -0.18, oscR.frequency);

    // Subida de despertar para Alpha alerta (11 Hz) antes do fim do cochilo
    if (wakeStart !== null && wakeEnd !== null && wakeStart > t + descentSec) {
      oscL.frequency.setValueAtTime(NAP_BINAURAL_CARRIER_HZ - 1.5, wakeStart);
      oscR.frequency.setValueAtTime(NAP_BINAURAL_CARRIER_HZ + 1.5, wakeStart);
      oscL.frequency.linearRampToValueAtTime(NAP_BINAURAL_CARRIER_HZ - 5.5, wakeEnd);
      oscR.frequency.linearRampToValueAtTime(NAP_BINAURAL_CARRIER_HZ + 5.5, wakeEnd);
    }

    const panL = new StereoPannerNode(c, { pan: -1 });
    const panR = new StereoPannerNode(c, { pan: 1 });
    chain(oscL, panL, bGain);
    chain(oscR, panR, bGain);
    sources.push(oscL, oscR, driftL, driftR);
  }

  // 2) Estimulação Bilateral Auditiva (BLS / estilo EMDR) desacelerando
  if (mode === 'bilateral' || mode === 'binaural_bilateral') {
    const blsBus = c.createGain();
    blsBus.gain.value = mode === 'binaural_bilateral' ? 0.085 : 0.11;
    const warmLp = filter('lowpass', 460, 0.6);
    const panner = new StereoPannerNode(c, { pan: 0 });
    chain(blsBus, warmLp, panner, rootGain);

    // Textura aveludada: quinta suave (144 Hz + 216 Hz) + sopro rosa filtrado
    for (const [freq, level] of [[144, 0.35], [216, 0.14]] as const) {
      const osc = c.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const g = c.createGain();
      g.gain.value = level;
      chain(osc, g, blsBus);
      sources.push(osc);
    }
    const whisper = makeLoop('pink');
    const bp = filter('bandpass', 250, 0.8);
    const wg = c.createGain();
    wg.gain.value = 0.55;
    chain(whisper, bp, wg, blsBus);
    sources.push(whisper);

    // LFO de pan L↔R: começa em ~0,36 Hz (~2,8s/ciclo) e desacelera para 0,18 Hz (~5,5s/ciclo)
    const panOsc = c.createOscillator();
    panOsc.type = 'sine';
    panOsc.frequency.setValueAtTime(0.36, t);
    const slowEnd = finite ? Math.min(300, Math.max(5, durationSec * 0.35)) : 300;
    panOsc.frequency.exponentialRampToValueAtTime(0.18, t + slowEnd);
    const panDepth = c.createGain();
    panDepth.gain.value = 0.78;
    panOsc.connect(panDepth);
    panDepth.connect(panner.pan);
    sources.push(panOsc);
  }

  // 3) Tons Isocrônicos suaves (funciona sem fones de ouvido)
  if (mode === 'isochronic') {
    const isoPad = c.createGain();
    isoPad.gain.value = 0.065;
    const lp = filter('lowpass', 480, 0.6);
    const modGain = c.createGain();
    modGain.gain.value = 0.65;
    chain(isoPad, lp, modGain, rootGain);

    for (const [freq, level] of [[136.1, 0.55], [204.15, 0.25], [272.2, 0.12]] as const) {
      const osc = c.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const g = c.createGain();
      g.gain.value = level;
      chain(osc, g, isoPad);
      sources.push(osc);
    }

    const pulseOsc = c.createOscillator();
    pulseOsc.type = 'sine';
    pulseOsc.frequency.setValueAtTime(7, t);
    pulseOsc.frequency.linearRampToValueAtTime(3.5, t + descentSec);
    if (wakeStart !== null && wakeEnd !== null && wakeStart > t + descentSec) {
      pulseOsc.frequency.setValueAtTime(3.5, wakeStart);
      pulseOsc.frequency.linearRampToValueAtTime(10, wakeEnd);
    }
    const pulseDepth = c.createGain();
    pulseDepth.gain.value = 0.32;
    pulseOsc.connect(pulseDepth);
    pulseDepth.connect(modGain.gain);
    sources.push(pulseOsc);
  }

  // No Power Nap cronometrado, recua suavemente a indução perto do despertar
  if (forPowerNap && finite && durationSec >= 20) {
    const fadeStart = t + Math.max(1, durationSec - Math.min(24, durationSec * 0.25));
    rootGain.gain.setValueAtTime(1, fadeStart);
    rootGain.gain.setTargetAtTime(0.25, fadeStart, 6);
  }

  for (const src of sources) src.start(t);
  napSources = sources;
}

/** Entrada acolhedora do Power Nap: tigela bem grave sem parciais agudos. */
function schedulePowerNapEntry(atTime: number) {
  const c = getCtx();
  const t = Math.max(atTime, c.currentTime);
  const out = c.createGain();
  out.gain.value = 0.14;
  out.connect(getGuide());
  const send = c.createGain();
  send.gain.value = 0.7;
  out.connect(send);
  send.connect(getReverb());

  for (const [freq, amp, decay] of [[110, 0.65, 5.5], [165, 0.25, 4.0]] as const) {
    for (const detune of [-0.3, 0.3]) {
      const osc = c.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq + detune;
      const g = c.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(amp / 2, t + 0.22);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      chain(osc, g, out);
      osc.start(t);
      osc.stop(t + decay + 0.05);
      track(osc, t);
    }
  }
}

function enterFinalPhase(options: FinalPhaseAudioOptions, atTime: number) {
  const c = getCtx();
  const t = Math.max(atTime, c.currentTime);
  stopNapAudio(t);

  // Troca de paisagem sonora para a fase final se configurada diferente
  if (options.soundscape !== 'same' && options.soundscape !== activeSoundscape) {
    fadeOutSoundscapeLayer(t, 1.2);
    startSoundscapeLayer(options.soundscape, 'meditation', t, 1.5);
  }

  // No Power Nap cronometrado, baixa suavemente a paisagem de sono no despertar
  if (options.mode === 'powernap' && Number.isFinite(options.durationSec) && options.durationSec >= 30) {
    const fadeStart = t + options.durationSec - Math.min(28, options.durationSec * 0.3);
    bgLayerA?.gain.setTargetAtTime(0.04, fadeStart, 8);
    bgLayerB?.gain.setTargetAtTime(0.04, fadeStart, 8);
  }

  if (options.mode === 'powernap') {
    schedulePowerNapEntry(t);
  }

  if (options.mode !== 'mindfulness') {
    buildNapInduction(options.napAudio, t, options.durationSec, options.mode === 'powernap');
  }
}

/**
 * Toca um clipe gravado de respiração com modelagem espectral direcional:
 * - Inspiração: filtros suaves de 170 Hz a 2650 Hz,
 *   sensação aérea/nasal crescente e micro-pausa limpa no topo.
 * - Expiração: corpo grave preservado (HP 95 Hz) + passa-baixa FECHANDO
 *   (1650 -> 980 Hz) + formante quente de boca descendo (540 -> 310 Hz).
 */
function playShapedBreathClip(
  key: string,
  rate: number,
  shape: 'inhale' | 'exhale' | 'recovery',
  atTime: number,
  durationSec: number,
  gainValue: number,
): boolean {
  const buffer = clipBuffers.get(key);
  if (!buffer) return false;
  const c = getCtx();
  const t = Math.max(atTime, c.currentTime);

  const microGap = Math.min(0.035, durationSec * 0.025);
  const end = Math.max(t + 0.15, t + durationSec - microGap);
  const dur = end - t;

  const source = c.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = rate;

  const gain = c.createGain();

  if (shape === 'exhale') {
    const hp = filter('highpass', 95, 0.6);
    const lp = filter('lowpass', 1650, 0.65);
    lp.frequency.setValueAtTime(1650, t);
    lp.frequency.exponentialRampToValueAtTime(980, end);

    const formant = c.createBiquadFilter();
    formant.type = 'peaking';
    formant.Q.value = 1.0;
    formant.gain.value = 4.5;
    formant.frequency.setValueAtTime(540, t);
    formant.frequency.exponentialRampToValueAtTime(310, end);

    const attack = Math.min(0.08, dur * 0.08);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(gainValue * .76, t + attack);
    gain.gain.linearRampToValueAtTime(gainValue * 1.25, Math.max(t + attack, end - 0.14));
    gain.gain.linearRampToValueAtTime(0.0001, end);

    chain(source, hp, lp, formant, gain, getGuide());
  } else {
    const hp=filter('highpass',170,.65)
    const lp=filter('lowpass',2650,.62)
    const attack = Math.min(0.09, dur * 0.09);
    const fadeOut = Math.min(0.12, dur * 0.12);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(gainValue * 1.0, t + attack);
    gain.gain.linearRampToValueAtTime(gainValue * .78, Math.max(t + attack, end - fadeOut));
    gain.gain.linearRampToValueAtTime(0.0001, end);

    chain(source, hp, lp, gain, getGuide());
  }

  source.start(t);
  source.stop(end + 0.04);
  track(source, t);
  return true;
}

/**
 * Inspiração: gravação moldada direcionalmente (ou fallback legado).
 */
function scheduleInhale(atTime: number, durationSec: number, level = 1) {
  const c = getCtx();
  if (scheduleClipBreath(INHALE_CLIPS, 'inhale', atTime, durationSec, level)) return;
  if (!inhaleBuffer) return;

  const t = Math.max(atTime, c.currentTime);
  const end = t + Math.max(0.15, durationSec - Math.min(0.1, durationSec * 0.08));

  const source = c.createBufferSource();
  source.buffer = inhaleBuffer;
  source.playbackRate.value = Math.min(MAX_RATE, Math.max(MIN_RATE, inhaleBuffer.duration / durationSec));

  const hp = filter('highpass', 280, 0.6);
  const lp = filter('lowpass', 950, 0.6);
  lp.frequency.setValueAtTime(950, t);
  lp.frequency.exponentialRampToValueAtTime(4200, end);

  const gain = c.createGain();
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(BREATH_GAIN * level, t + 0.05);
  gain.gain.setValueAtTime(BREATH_GAIN * level, Math.max(t + 0.05, end - 0.14));
  gain.gain.linearRampToValueAtTime(0.0001, end);

  chain(source, hp, lp, gain, getGuide());
  source.start(t);
  source.stop(end + 0.05);
  track(source, t);
}

/**
 * Expiração sintetizada: sopro de ruído rosa estéreo com o filtro descendo
 * ao longo da fase. Escala a qualquer ritmo sem os artefatos de esticar
 * uma gravação.
 */
function scheduleSynthExhale(atTime: number, durationSec: number, level = 1) {
  const c = getCtx();
  const t = Math.max(atTime, c.currentTime);
  const end = t + Math.max(0.15, durationSec - Math.min(0.1, durationSec * 0.08));

  const source = c.createBufferSource();
  source.buffer = getNoise('pink');
  source.loop = true;

  const hp = filter('highpass', 110);

  // O "sopro": passa-baixa caindo de ~1650Hz para ~300Hz durante a fase
  const lp = filter('lowpass', 1650, 0.65);
  lp.frequency.setValueAtTime(1650, t);
  lp.frequency.exponentialRampToValueAtTime(980, end);

  // Corpo "de boca" quente descendo suavemente
  const formant = c.createBiquadFilter();
  formant.type = 'peaking';
  formant.Q.value = 1.1;
  formant.gain.value = 6;
  formant.frequency.setValueAtTime(560, t);
  formant.frequency.exponentialRampToValueAtTime(320, end);

  const gain = c.createGain();
  const peak = 1.05 * level;
  const attack = Math.min(0.24, durationSec * 0.12);
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(peak, t + attack);
  gain.gain.setTargetAtTime(peak * 0.4, t + attack, durationSec * 0.35);
  gain.gain.setValueAtTime(peak * 0.35, Math.max(t + attack, end - 0.18));
  gain.gain.linearRampToValueAtTime(0.0001, end);

  chain(source, hp, lp, formant, gain, getGuide());
  source.start(t, Math.random() * 8);
  source.stop(end + 0.05);
  track(source, t);
}

/** Toca um clipe gravado de fala sem alterar timbre. */
function playClip(key: string, rate: number, atTime: number, gainValue: number): boolean {
  const buffer = clipBuffers.get(key);
  if (!buffer) return false;
  const c = getCtx();
  const t = Math.max(atTime, c.currentTime);
  const source = c.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = rate;
  const gain = c.createGain();
  gain.gain.value = gainValue;
  chain(source, gain, getGuide());
  source.start(t);
  source.stop(t + buffer.duration / rate + 0.05);
  track(source, t);
  return true;
}

/** Escolhe, entre `keys`, o clipe carregado mais próximo da duração pedida. */
function scheduleClipBreath(
  keys: string[],
  shape: 'inhale' | 'exhale' | 'recovery',
  atTime: number,
  durationSec: number,
  level = 1,
): boolean {
  const loaded = keys
    .filter((k) => clipBuffers.has(k))
    .map((k) => ({
      key: k,
      duration: Math.max(0.3, clipBuffers.get(k)!.duration),
    }));
  const choice = pickClip(loaded, durationSec);
  return choice
    ? playShapedBreathClip(choice.key, choice.rate, shape, atTime, durationSec, CLIP_BREATH_GAIN * level)
    : false;
}

function scheduleBreath(type: 'inhale' | 'exhale' | 'recovery', atTime: number, durationSec: number) {
  const level = Math.abs(atTime - lastVoiceTime) < 0.02 ? VOICE_DUCK : 1;

  if (activeBreathGuide === 'off') return;
  // Camada de sopro moldado (em 'both' ou 'breath')
  if (type === 'recovery') {
    const clip = clipBuffers.get(RECOVERY_CLIP);
    const choice = clip ? pickClip([{ key: RECOVERY_CLIP, duration: clip.duration }], durationSec) : null;
    if (choice && playShapedBreathClip(choice.key, choice.rate, 'recovery', atTime, durationSec, CLIP_BREATH_GAIN * level)) {
      return;
    }
    scheduleInhale(atTime, durationSec, level);
  } else if (type === 'inhale') {
    scheduleInhale(atTime, durationSec, level);
  } else if (!scheduleClipBreath(EXHALE_CLIPS, 'exhale', atTime, durationSec, level)) {
    scheduleSynthExhale(atTime, durationSec, level);
  }
}

/** Locução no instante pedido, sem esticar (é fala). Sem arquivo, não toca. */
function scheduleVoice(cue: VoiceCue, atTime: number) {
  if (playClip('voice-'+cue, 1, atTime, VOICE_GAIN)) lastVoiceTime = atTime;
}

/**
 * Contagem falada de segundo (`2..12`) sincronizada no relógio do AudioContext.
 * Usa `public/audio/guia/second-{2..12}.mp3`; ignora segundos atrasados ou sem arquivo.
 */
function schedulePhaseSecond(second: number, atTime: number) {
  if (!Number.isInteger(second) || second < PHASE_SECOND_MIN || second > PHASE_SECOND_MAX) return;
  const c = getCtx();
  if (atTime < c.currentTime - PHASE_SECOND_MAX_LATE_SEC) return;
  const key = `second-${second}`;
  const buffer = clipBuffers.get(key);
  if (!buffer) return;
  const rate = Math.min(PHASE_SECOND_MAX_RATE, Math.max(1, buffer.duration / 0.94));
  playClip(key, rate, atTime, VOICE_GAIN);
}

/** Fallback de fala em pt-BR via Web Speech API para contagem numérica. */
function speakFallbackPt(text: string, atTime: number) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const c = getCtx();
  const delayMs = Math.max(0, (atTime - c.currentTime) * 1000);
  const timerId = window.setTimeout(() => {
    scheduledSpeechTimers.delete(timerId);
    if (ctx?.state !== 'running' || (masterGain && masterGain.gain.value < 0.01)) return;
    try {
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'pt-BR';
      utter.rate = 0.92;
      utter.pitch = 0.95;
      utter.volume = 0.72;
      const voices = window.speechSynthesis.getVoices();
      const ptVoice = voices.find((v) => v.lang.toLowerCase().startsWith('pt-br'))
        ?? voices.find((v) => v.lang.toLowerCase().startsWith('pt'));
      if (ptVoice) utter.voice = ptVoice;
      window.speechSynthesis.speak(utter);
    } catch {
      // Alguns ambientes bloqueiam speechSynthesis — ignora silenciosamente.
    }
  }, delayMs);
  scheduledSpeechTimers.add(timerId);
}

function cancelSpeech() {
  for (const id of scheduledSpeechTimers) clearTimeout(id);
  scheduledSpeechTimers.clear();
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
  }
}

interface BellPartial {
  ratio: number;
  gain: number;
  decay: number;
}

/**
 * Corpo ressonante (sino/tigela): cada parcial em par levemente
 * desafinado (batimento natural), decaimento próprio e envio ao reverb.
 */
function strike(
  atTime: number,
  fundamental: number,
  partials: BellPartial[],
  level: number,
  reverb: number,
  attackSec = 0.008,
): { sources: AudioScheduledSourceNode[]; startTime: number } {
  const c = getCtx();
  const t = Math.max(atTime, c.currentTime);
  const out = c.createGain();
  out.gain.value = level;
  out.connect(getGuide());
  const send = c.createGain();
  send.gain.value = reverb;
  out.connect(send);
  send.connect(getReverb());

  const sources: AudioScheduledSourceNode[] = [];
  for (const p of partials) {
    for (const detune of [-0.4, 0.4]) {
      const osc = c.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = fundamental * p.ratio + detune * p.ratio;
      const g = c.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(p.gain / 2, t + attackSec);
      g.gain.exponentialRampToValueAtTime(0.0001, t + p.decay);
      chain(osc, g, out);
      osc.start(t);
      osc.stop(t + p.decay + 0.05);
      track(osc, t);
      sources.push(osc);
    }
  }
  return { sources, startTime: t };
}

/**
 * Marco de contagem (10, 20, 30... ou 5, 15, 25...):
 * - 'bell': sininho melódico progressivo (1 toque no 10, 2 no 20, 3 no 30...;
 *   meia-dezena 5/15/25 faz 1 toque mais grave e discreto).
 * - 'voice': MP3 `count-{n}.mp3` se existir, senão fala pt-BR suave.
 * - 'both': sininho discreto + voz numérica.
 */
const MILESTONE_NOTES = [523.25, 659.25, 783.99, 880.0, 1046.5]; // C5, E5, G5, A5, C6

function scheduleMilestone(breath: number, style: MilestoneStyle, atTime: number, available = 2) {
  if (style === 'bell' || style === 'both') {
    const bellLevel = style === 'both' ? 0.65 : 0.9;
    if (breath % 10 === 0) {
      const count = Math.min(MILESTONE_NOTES.length, Math.max(1, Math.floor(breath / 10)));
      const step = count >= 4 ? 0.105 : 0.13;
      for (let i = 0; i < count; i++) {
        strike(
          atTime + i * step,
          MILESTONE_NOTES[i],
          [
            { ratio: 1, gain: 0.11, decay: 1.15 },
            { ratio: 2, gain: 0.03, decay: 0.55 },
          ],
          bellLevel,
          0.45,
          0.01,
        );
      }
    } else {
      // Meia-dezena (5, 15, 25...): 1 toque mais grave e mais suave
      strike(
        atTime,
        392.0,
        [
          { ratio: 1, gain: 0.08, decay: 0.9 },
          { ratio: 2, gain: 0.02, decay: 0.4 },
        ],
        bellLevel,
        0.4,
        0.012,
      );
    }
  }

  if (style === 'voice' || style === 'both') {
    const voiceAt = style === 'both' && available >= 1.6 ? atTime + 0.18 : atTime;
    const key = `count-${breath}`;
    const rate = Math.max(1,(clipBuffers.get(key)?.duration ?? 0) / Math.max(.9, available - .04));
    if (playClip(key, rate, voiceAt, VOICE_GAIN)) {
      lastVoiceTime = atTime;
    } else {
      lastVoiceTime = atTime;
      speakFallbackPt(NUMBER_WORDS_PT[breath] ?? String(breath), voiceAt);
    }
  }
}

/**
 * Aviso das últimas 3 respirações: toque duplo de madeira/kalimba quente,
 * inconfundível e totalmente diferente da tigela da apneia.
 */
function scheduleLastBreaths(atTime: number) {
  const c = getCtx();
  const base = Math.max(atTime, c.currentTime);
  for (const [offset, freq] of [[0, 440], [0.14, 554.37]] as const) {
    const t = base + offset;
    const osc = c.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.96, t + 0.12);

    const lp = filter('lowpass', 1400, 0.7);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.14, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);

    const send = c.createGain();
    send.gain.value = 0.35;
    chain(osc, lp, g, getGuide());
    g.connect(send);
    send.connect(getReverb());

    osc.start(t);
    osc.stop(t + 0.46);
    track(osc, t);
  }
}

/**
 * Tigela grave que marca o início da retenção (apnéia):
 * bem mais grave e ressonante que os sinos da respiração.
 */
function scheduleApneaStart(atTime: number) {
  strike(
    atTime,
    220,
    [
      { ratio: 1, gain: 0.42, decay: 4.5 },
      { ratio: 2.756, gain: 0.12, decay: 2.4 },
      { ratio: 5.404, gain: 0.035, decay: 1.1 },
    ],
    0.42,
    0.65,
    0.015,
  );
}

/**
 * Despertar progressivo do Power Nap em 3 etapas crescentes:
 * 1 = quinta bem suave; 2 = tríade média; 3 = acorde maior completo claro.
 */
function scheduleWakeChime(atTime: number, stage: 1 | 2 | 3) {
  const specs: Record<1 | 2 | 3, { notes: number[]; level: number; decay: number; step: number }> = {
    1: { notes: [392.0, 587.33], level: 0.34, decay: 4.2, step: 0.22 },
    2: { notes: [392.0, 493.88, 587.33], level: 0.52, decay: 4.8, step: 0.18 },
    3: { notes: [392.0, 493.88, 587.33, 783.99], level: 0.72, decay: 5.8, step: 0.16 },
  };
  const { notes, level, decay, step } = specs[stage];
  notes.forEach((freq, idx) => {
    strike(
      atTime + idx * step,
      freq,
      [
        { ratio: 1, gain: 0.22, decay },
        { ratio: 2, gain: 0.06, decay: decay * 0.55 },
        { ratio: 3, gain: 0.02, decay: decay * 0.3 },
      ],
      level,
      0.75,
      0.025,
    );
  });
}

/**
 * Nível do gongo. O gongo é um acento, não pode ser o som mais forte do app:
 * medido a −11,8 dB RMS (8 dB acima do resto) com o nível antigo de 0,6.
 * O de encerramento é mais suave, pois toca depois de minutos de silêncio.
 */
const GONG_LEVEL = 0.2;
const GONG_CLOSING_FACTOR = 0.7;

/** Gongo/tigela grave para abrir e fechar a meditação clássica. */
function scheduleGong(atTime: number, closing = false) {
  const { sources, startTime } = strike(atTime, 110, [
    { ratio: 1, gain: 0.55, decay: 9 },
    { ratio: 2.76, gain: 0.22, decay: 6 },
    { ratio: 5.4, gain: 0.09, decay: 3.5 },
    { ratio: 8.93, gain: 0.04, decay: 2 },
  ], closing ? GONG_LEVEL * GONG_CLOSING_FACTOR : GONG_LEVEL, 0.8);
  if (closing) {
    for (const src of sources) {
      closingGongSources.set(src, startTime);
      src.addEventListener('ended', () => closingGongSources.delete(src));
    }
  }
}

/** Cancela apenas gongos de encerramento ainda não iniciados, preservando demais sinos e sons. */
export function cancelClosingGong() {
  if (!ctx) return;
  const now = ctx.currentTime;
  for (const [source, startTime] of closingGongSources) {
    if (startTime > now) {
      try { source.stop(); } catch { /* ignore */ }
      try { source.disconnect(); } catch { /* ignore */ }
      scheduledSources.delete(source);
      closingGongSources.delete(source);
    }
  }
}

/** Sino curto e cristalino para transições genéricas. */
function scheduleChime(atTime: number) {
  strike(atTime, 880, [
    { ratio: 1, gain: 0.16, decay: 2.6 },
    { ratio: 2.32, gain: 0.06, decay: 1.4 },
    { ratio: 4.25, gain: 0.025, decay: 0.7 },
  ], 0.9, 0.6);
}

/** Bipe de contagem regressiva: "toc" suave; o último é um sino mais aberto. */
function scheduleTick(atTime: number, final: boolean) {
  if (final) {
    strike(atTime, 1174.7, [
      { ratio: 1, gain: 0.07, decay: 0.9 },
      { ratio: 2.32, gain: 0.02, decay: 0.4 },
    ], 1, 0.4);
    return;
  }
  const c = getCtx();
  const t = Math.max(atTime, c.currentTime);
  const osc = c.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(820, t);
  osc.frequency.exponentialRampToValueAtTime(620, t + 0.08);
  const g = c.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.07, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
  chain(osc, g, getGuide());
  osc.start(t);
  osc.stop(t + 0.16);
  track(osc, t);
}

/** Cancela apenas fontes ainda não iniciadas; as em curso tocam até o fim. */
export function interruptGuide(){
  cancelSpeech()
  stopMindfulnessAudio()
  for(const source of scheduledSources.keys()){
    try{source.stop()}catch{/* já encerrado */}
  }
  scheduledSources.clear()
  closingGongSources.clear()
}

function cancelScheduled() {
  cancelSpeech();
  const c = getCtx();
  const now = c.currentTime;
  for (const [source, startTime] of scheduledSources) {
    if (startTime > now) {
      try { source.stop(); } catch { /* ignore */ }
      scheduledSources.delete(source);
      closingGongSources.delete(source);
    }
  }
  let cancelledMindfulness = false;
  for (const [source, startTime] of mindfulnessSources) {
    if (startTime > now) {
      try { source.stop(); } catch { /* ignore */ }
      try { source.disconnect(); } catch { /* ignore */ }
      mindfulnessSources.delete(source);
      cancelledMindfulness = true;
    }
  }
  if (cancelledMindfulness && mindfulnessSources.size === 0 && ambienceDuckGain) {
    ambienceDuckGain.gain.cancelScheduledValues(now);
    ambienceDuckGain.gain.setTargetAtTime(1, now, 0.12);
  }
}

/**
 * Observa mudanças de estado do AudioContext (ex.: suspensão pelo SO ao
 * bloquear a tela; "interrupted" no Safari). Retorna a função de unsubscribe.
 */
export function onAudioStateChange(cb: (state: string) => void): () => void {
  const c = getCtx();
  const handler = () => cb(c.state);
  c.addEventListener('statechange', handler);
  return () => c.removeEventListener('statechange', handler);
}

/** Prévia curta de uma paisagem ou indução na tela de configuração. */
let previewTimer: number | null = null;

export function previewSoundscape(soundscape: Soundscape, volume: number) {
  stopPreview();
  if (soundscape === 'none') return;
  void getCtx().resume();
  startBackground(soundscape, false, volume);
  previewTimer = window.setTimeout(() => {
    previewTimer = null;
    stopBackground();
  }, 3500);
}

export function previewNapAudio(mode: NapAudioMode, volume: number) {
  stopPreview();
  if (mode === 'none') return;
  const c = getCtx();
  void c.resume();
  setAmbienceVolume(volume);
  buildNapInduction(mode, c.currentTime, 300, false);
  previewTimer = window.setTimeout(() => {
    previewTimer = null;
    stopNapAudio();
  }, 4500);
}

export async function previewBreathGuide(inhale:number,exhale:number,turn:number) {
 stopPreview()
 const id=previewId
 await initAudio()
 if(id!==previewId)return
 const prev=activeBreathGuide
 activeBreathGuide='breath'
 const t=getCtx().currentTime+.05
 scheduleBreath('inhale',t,inhale)
 scheduleBreath('exhale',t+inhale+turn,exhale)
 activeBreathGuide=prev
}

let previewId = 0;
export async function previewVoice() {
  setMuted(false);
  stopPreview();
  const id = previewId;
  await initAudio();
  if(id !== previewId) return;
  const t = getCtx().currentTime + 0.06;
  scheduleVoice('prepare', t);
  scheduleVoice('inhale', t + 1.6);
  scheduleVoice('exhale', t + 2.9);
  scheduleVoice('relax', t + 4.2);
}
export async function previewMilestone(style: MilestoneStyle) {
  setMuted(false);
  stopPreview();
  const id = previewId;
  await initAudio();
  if(id !== previewId) return;
  const c = getCtx();
  scheduleMilestone(20, style, c.currentTime + 0.05);
}

export async function previewPhaseSecondCount(seconds = 4) {
  setMuted(false);
  stopPreview();
  const id = previewId;
  await initAudio();
  if (id !== previewId) return;
  const t = getCtx().currentTime + 0.06;
  scheduleVoice('inhale', t);
  const max = Math.min(PHASE_SECOND_MAX, Math.max(PHASE_SECOND_MIN, Math.floor(seconds)));
  for (let s = PHASE_SECOND_MIN; s <= max; s++) {
    schedulePhaseSecond(s, t + (s - 1));
  }
}

export function stopPreview() {
  previewId++;
  if (previewTimer !== null) {
    clearTimeout(previewTimer);
    previewTimer = null;
  }
  cancelScheduled();
  stopBackground();
}

export function audioTime(){return getCtx().currentTime}

export function getAudioSink(): AudioSink {
  const c = getCtx();
  return {
    now: () => c.currentTime,
    scheduleBreath,
    scheduleVoice,
    schedulePhaseSecond,
    scheduleMilestone,
    scheduleLastBreaths,
    scheduleApneaStart,
    enterFinalPhase,
    scheduleWakeChime,
    scheduleMindfulnessCue,
    stopMindfulness: stopMindfulnessAudio,
    preloadMindfulness: preloadMindfulnessCues,
    scheduleGong,
    cancelClosingGong,
    scheduleChime,
    scheduleTick,
    setAmbience,
    cancelScheduled,
    suspend: async () => {
      cancelSpeech();
      await c.suspend();
    },
    resume: () => c.resume(),
  };
}
