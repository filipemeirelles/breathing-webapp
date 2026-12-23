import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeStats, loadConfig, saveConfig } from './storage';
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
});
