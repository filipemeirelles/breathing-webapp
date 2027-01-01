import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Complete from './Complete';
import type { SessionResult } from '../types';

function renderComplete(result: SessionResult) {
  return renderToStaticMarkup(
    <Complete
      result={result}
      finalMode={result.finalMode}
      previousBest={0}
      onRepeat={() => undefined}
      onHome={() => undefined}
    />,
  );
}

describe('Complete summary', () => {
  it('shows mindfulness session subtitle instead of pre-retention message when Wim Hof jumped to mindfulness and finished in < 0.5s', () => {
    const html = renderComplete({
      method: 'wim',
      finalMode: 'mindfulness',
      rounds: 0,
      totalSeconds: 3,
      retentionSeconds: [],
      meditationSeconds: 0,
      enteredFinalPhase: true,
      date: '2026-12-29T12:00:00.000Z',
    });

    expect(html).toContain('Wim Hof + Mindfulness guiado');
    expect(html).not.toContain('Encerrada antes da primeira retenção');
    // Preserva duração real da sessão (3s) e não inventa duração artificial de mindfulness
    expect(html).toContain('<span class="stat-value">3s</span><span class="stat-label">duração</span>');
    expect(html).not.toContain('<span class="stat-label">mindfulness</span>');
  });

  it('preserves pre-retention message when Wim Hof ends before entering the final stage', () => {
    const html = renderComplete({
      method: 'wim',
      finalMode: 'mindfulness',
      rounds: 0,
      totalSeconds: 3,
      retentionSeconds: [],
      meditationSeconds: 0,
      enteredFinalPhase: false,
      date: '2026-12-29T12:00:00.000Z',
    });

    expect(html).toContain('Encerrada antes da primeira retenção. Tudo bem — volte quando quiser.');
    expect(html).toContain('<span class="stat-value">3s</span><span class="stat-label">duração</span>');
  });

  it('remains compatible with legacy SessionResult entries without enteredFinalPhase', () => {
    const endedEarly = renderComplete({
      method: 'wim',
      finalMode: 'mindfulness',
      rounds: 0,
      totalSeconds: 4,
      retentionSeconds: [],
      meditationSeconds: 0,
      date: '2026-12-29T12:00:00.000Z',
    });
    expect(endedEarly).toContain('Encerrada antes da primeira retenção');

    const withMindfulness = renderComplete({
      method: 'wim',
      finalMode: 'mindfulness',
      rounds: 0,
      totalSeconds: 12,
      retentionSeconds: [],
      meditationSeconds: 8,
      date: '2026-12-29T12:00:00.000Z',
    });
    expect(withMindfulness).toContain('Wim Hof + Mindfulness guiado');
    expect(withMindfulness).not.toContain('Encerrada antes da primeira retenção');
    expect(withMindfulness).toContain('<span class="stat-value">8s</span><span class="stat-label">mindfulness</span>');
  });

  it('shows coherent Wim Hof + 4-7-8 + Mindfulness summary when wimFourCycles is active', () => {
    const html = renderComplete({
      method: 'wim',
      finalMode: 'mindfulness',
      config: {
        method: 'wim',
        finalMode: 'mindfulness',
        meditationSeconds: 600,
        rounds: 3,
        breathsPerRound: 30,
        breathPaceMs: 2000,
        apneaTimesSeconds: [60, 90, 120],
        retentionMode: 'countdown',
        recoveryHoldSeconds: 15,
        finalSoundscape: 'same',
        napAudio: 'none',
        prepSeconds: 5,
        soundscape: 'breeze',
        binaural: false,
        ambienceVolume: 0.7,
        haptics: true,
        countdownCues: true,
        voice: 'always',
        phaseSecondCount: true,
        breathGuide: 'breath',
        milestoneInterval: 10,
        milestoneStyle: 'both',
        mindfulnessFrequency: 'moderate',
        mindfulnessVoice: true,
        mindfulnessText: true,
        mindfulnessVolume: 0.8,
        mindfulnessBell: true,
        wimFourCycles: 4,
      },
      rounds: 3,
      totalSeconds: 980,
      retentionSeconds: [60, 90, 120],
      meditationSeconds: 600,
      enteredFourPhase: true,
      enteredFinalPhase: true,
      date: '2026-12-31T12:00:00.000Z',
    });

    expect(html).toContain('Wim Hof + 4-7-8 + Mindfulness guiado');
    expect(html).toContain('3 rounds');
    expect(html).toContain('<span class="stat-label">mindfulness</span>');
  });

  it('omits 4-7-8 from summary when enteredFourPhase is false (jumped straight to mindfulness)', () => {
    const html = renderComplete({
      method: 'wim',
      finalMode: 'mindfulness',
      config: {
        method: 'wim',
        finalMode: 'mindfulness',
        meditationSeconds: 600,
        rounds: 3,
        breathsPerRound: 30,
        breathPaceMs: 2000,
        apneaTimesSeconds: [60, 90, 120],
        retentionMode: 'countdown',
        recoveryHoldSeconds: 15,
        finalSoundscape: 'same',
        napAudio: 'none',
        prepSeconds: 5,
        soundscape: 'breeze',
        binaural: false,
        ambienceVolume: 0.7,
        haptics: true,
        countdownCues: true,
        voice: 'always',
        phaseSecondCount: true,
        breathGuide: 'breath',
        milestoneInterval: 10,
        milestoneStyle: 'both',
        mindfulnessFrequency: 'moderate',
        mindfulnessVoice: true,
        mindfulnessText: true,
        mindfulnessVolume: 0.8,
        mindfulnessBell: true,
        wimFourCycles: 4,
      },
      rounds: 0,
      totalSeconds: 12,
      retentionSeconds: [],
      meditationSeconds: 8,
      enteredFourPhase: false,
      enteredFinalPhase: true,
      date: '2026-12-31T12:00:00.000Z',
    });

    expect(html).toContain('Wim Hof + Mindfulness guiado');
    expect(html).not.toContain('4-7-8');
  });
});
