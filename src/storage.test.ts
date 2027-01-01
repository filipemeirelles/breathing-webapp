import { afterEach, describe, expect, it, vi } from 'vitest';
import { appendSession, computeStats, loadConfig, loadHistory, sanitizeConfig, saveConfig } from './storage';
import { hydrateConfig } from './components/mindfulnessUi';
import { DEFAULT_CONFIG, type SessionResult } from './types';

function session(date: Date, retention: number[]): SessionResult {
  return { rounds: retention.length, totalSeconds: 600, retentionSeconds: retention, meditationSeconds: 0, date: date.toISOString() };
}

const today = new Date(2026, 9, 15, 20, 0);
const daysAgo = (n: number) => new Date(2026, 9, 15 - n, 9, 0);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('computeStats', () => {
  it('handles an empty history', () => {
    expect(computeStats([], today)).toEqual({ sessions: 0, bestRetention: 0, streakDays: 0 });
  });

  it('finds the best retention across sessions', () => {
    const stats = computeStats([session(daysAgo(0), [60, 95]), session(daysAgo(3), [120])], today);
    expect(stats.bestRetention).toBe(120);
    expect(stats.sessions).toBe(2);
  });

  it('counts consecutive days, still alive if today has no session yet', () => {
    const history = [daysAgo(1), daysAgo(2), daysAgo(2), daysAgo(3), daysAgo(5)].map((d) => session(d, [60]));
    expect(computeStats(history, today).streakDays).toBe(3);
    expect(computeStats([session(daysAgo(0), [60]), ...history], today).streakDays).toBe(4);
    expect(computeStats([session(daysAgo(2), [60])], today).streakDays).toBe(0);
  });
});

describe('loadConfig', () => {
  it('merges legacy configs with new defaults and sanitizes invalid values', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });

    store.set(
      'breathing.config.v1',
      JSON.stringify({
        rounds: 4,
        soundscape: 'cocoon',
        finalMode: 'powernap',
        finalSoundscape: 'invalid_value',
        napAudio: 'binaural_bilateral',
        milestoneInterval: 7,
      }),
    );

    const cfg = loadConfig();
    expect(cfg.rounds).toBe(4);
    expect(cfg.soundscape).toBe('cocoon');
    expect(cfg.finalMode).toBe('powernap');
    expect(cfg.finalSoundscape).toBe(DEFAULT_CONFIG.finalSoundscape);
    expect(cfg.napAudio).toBe('binaural_bilateral');
    expect(cfg.milestoneInterval).toBe(DEFAULT_CONFIG.milestoneInterval);
    expect(cfg.breathGuide).toBe(DEFAULT_CONFIG.breathGuide);

    saveConfig({ ...cfg, milestoneInterval: 5, milestoneStyle: 'both' });
    expect(loadConfig()).toMatchObject({ milestoneInterval: 5, milestoneStyle: 'both' });
  });

  it('preserves legacy configs and applies mindfulness defaults when fields are absent', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });

    store.set(
      'breathing.config.v1',
      JSON.stringify({
        rounds: 3,
        meditationSeconds: 600,
        finalMode: 'meditation',
        soundscape: 'ocean',
        ambienceVolume: 0.55,
      }),
    );

    const cfg = loadConfig();
    expect(cfg.finalMode).toBe('meditation');
    expect(cfg.soundscape).toBe('ocean');
    expect(cfg.ambienceVolume).toBe(0.55);
    expect(cfg.mindfulnessFrequency).toBe('moderate');
    expect(cfg.mindfulnessVoice).toBe(true);
    expect(cfg.mindfulnessText).toBe(true);
    expect(cfg.mindfulnessVolume).toBe(0.8);
    expect(cfg.mindfulnessBell).toBe(true);
  });

  it('persists mindfulness config and sanitizes invalid mindfulness values', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });

    saveConfig({
      ...DEFAULT_CONFIG,
      method: 'none',
      meditationSeconds: 600,
      finalMode: 'mindfulness',
      mindfulnessFrequency: 'low',
      mindfulnessVoice: false,
      mindfulnessText: true,
      mindfulnessVolume: 0.45,
      mindfulnessBell: false,
    });

    expect(loadConfig()).toMatchObject({
      method: 'none',
      meditationSeconds: 600,
      finalMode: 'mindfulness',
      mindfulnessFrequency: 'low',
      mindfulnessVoice: false,
      mindfulnessText: true,
      mindfulnessVolume: 0.45,
      mindfulnessBell: false,
    });

    store.set(
      'breathing.config.v1',
      JSON.stringify({
        finalMode: 'mindfulness',
        mindfulnessFrequency: 'extreme',
        mindfulnessVoice: 'yes',
        mindfulnessText: 1,
        mindfulnessVolume: 2.5,
        mindfulnessBell: null,
      }),
    );

    expect(loadConfig()).toMatchObject({
      finalMode: 'mindfulness',
      mindfulnessFrequency: 'moderate',
      mindfulnessVoice: true,
      mindfulnessText: true,
      mindfulnessVolume: 1,
      mindfulnessBell: true,
    });

    expect(
      sanitizeConfig({
        mindfulnessVolume: -0.4,
      }).mindfulnessVolume,
    ).toBe(0);

    expect(
      sanitizeConfig({
        mindfulnessVolume: Number.NaN,
      }).mindfulnessVolume,
    ).toBe(0.8);
  });

  it('persists mindfulness sessions in history with empty or populated retentions', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });

    appendSession({
      method: 'none',
      finalMode: 'mindfulness',
      rounds: 0,
      totalSeconds: 605,
      retentionSeconds: [],
      meditationSeconds: 600,
      date: today.toISOString(),
    });

    const history = loadHistory();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      method: 'none',
      finalMode: 'mindfulness',
      meditationSeconds: 600,
      retentionSeconds: [],
    });
  });

  it('defaults phaseSecondCount to true for legacy configs, persists toggles, and sanitizes invalid values', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });

    // Config legado sem o campo novo -> ligado por padrão
    store.set('breathing.config.v1', JSON.stringify({ method: 'box', rounds: 1, breathsPerRound: 12 }));
    expect(loadConfig().phaseSecondCount).toBe(true);
    expect(hydrateConfig({ method: 'four' }).phaseSecondCount).toBe(true);

    // Persistência explícita desligado / ligado
    saveConfig({ ...DEFAULT_CONFIG, method: 'box', phaseSecondCount: false });
    expect(loadConfig().phaseSecondCount).toBe(false);
    expect(hydrateConfig({ method: 'box', phaseSecondCount: false }).phaseSecondCount).toBe(false);

    saveConfig({ ...DEFAULT_CONFIG, method: 'four', phaseSecondCount: true });
    expect(loadConfig().phaseSecondCount).toBe(true);

    // Valores inválidos caem no padrão (true)
    expect(sanitizeConfig({ phaseSecondCount: 'yes' as unknown as boolean }).phaseSecondCount).toBe(true);
    expect(sanitizeConfig({ phaseSecondCount: 0 as unknown as boolean }).phaseSecondCount).toBe(true);
    expect(sanitizeConfig({ phaseSecondCount: null as unknown as boolean }).phaseSecondCount).toBe(true);
    expect(hydrateConfig({ phaseSecondCount: 'no' as unknown as boolean }).phaseSecondCount).toBe(true);
  });

  it('defaults wimFourCycles to 0 for legacy configs, persists 0..12, and sanitizes invalid/out-of-range values', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });

    // Config legado sem wimFourCycles -> desligado (0)
    store.set(
      'breathing.config.v1',
      JSON.stringify({ method: 'wim', finalMode: 'mindfulness', meditationSeconds: 300 }),
    );
    expect(loadConfig().wimFourCycles).toBe(0);

    // Persistência explícita dentro da faixa 1..12 e desligado (0)
    saveConfig({
      ...DEFAULT_CONFIG,
      method: 'wim',
      finalMode: 'mindfulness',
      meditationSeconds: 600,
      wimFourCycles: 4,
    });
    expect(loadConfig().wimFourCycles).toBe(4);

    saveConfig({ ...DEFAULT_CONFIG, wimFourCycles: 12 });
    expect(loadConfig().wimFourCycles).toBe(12);

    saveConfig({ ...DEFAULT_CONFIG, wimFourCycles: 0 });
    expect(loadConfig().wimFourCycles).toBe(0);

    // Sanitização de valores inválidos ou fora do intervalo
    expect(sanitizeConfig({ wimFourCycles: -4 }).wimFourCycles).toBe(0);
    expect(sanitizeConfig({ wimFourCycles: 25 }).wimFourCycles).toBe(12);
    expect(sanitizeConfig({ wimFourCycles: 3.6 }).wimFourCycles).toBe(4);
    expect(sanitizeConfig({ wimFourCycles: 0.4 }).wimFourCycles).toBe(0);
    expect(sanitizeConfig({ wimFourCycles: Number.NaN }).wimFourCycles).toBe(0);
    expect(sanitizeConfig({ wimFourCycles: '4' as unknown as number }).wimFourCycles).toBe(0);
    expect(sanitizeConfig({ wimFourCycles: null as unknown as number }).wimFourCycles).toBe(0);
  });
});
