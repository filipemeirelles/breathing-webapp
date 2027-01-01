import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_CONFIG, UNLIMITED_MEDITATION, type ExerciseConfig } from '../types';
import BreathingCircle from './BreathingCircle';
import {
  getResultWimFourCycles,
  getWimFourCycles,
  hydrateConfig,
  isWimFourEligible,
  sessionLabel,
} from './mindfulnessUi';

describe('Wim Hof -> 4-7-8 -> Mindfulness UI helpers', () => {
  it('activates only when method is wim, finalMode is mindfulness and meditationSeconds > 0', () => {
    expect(
      isWimFourEligible({ method: 'wim', finalMode: 'mindfulness', meditationSeconds: 600 }),
    ).toBe(true);
    expect(
      isWimFourEligible({ method: undefined, finalMode: 'mindfulness', meditationSeconds: 180 }),
    ).toBe(true);
    expect(
      isWimFourEligible({ method: 'box', finalMode: 'mindfulness', meditationSeconds: 600 }),
    ).toBe(false);
    expect(
      isWimFourEligible({ method: 'none', finalMode: 'mindfulness', meditationSeconds: 600 }),
    ).toBe(false);
    expect(
      isWimFourEligible({ method: 'wim', finalMode: 'meditation', meditationSeconds: 600 }),
    ).toBe(false);
    expect(
      isWimFourEligible({ method: 'wim', finalMode: 'powernap', meditationSeconds: 1200 }),
    ).toBe(false);
    expect(
      isWimFourEligible({ method: 'wim', finalMode: 'mindfulness', meditationSeconds: 0 }),
    ).toBe(false);
    expect(
      isWimFourEligible({
        method: 'wim',
        finalMode: 'mindfulness',
        meditationSeconds: UNLIMITED_MEDITATION,
      }),
    ).toBe(false);
  });

  it('normalizes wimFourCycles to 1..12 when eligible and clears it to 0 when off or incompatible', () => {
    const valid = hydrateConfig({
      method: 'wim',
      finalMode: 'mindfulness',
      meditationSeconds: 600,
      wimFourCycles: 6,
    });
    expect(valid.wimFourCycles).toBe(6);
    expect(getWimFourCycles(valid)).toBe(6);

    const clampedHigh = hydrateConfig({
      method: 'wim',
      finalMode: 'mindfulness',
      meditationSeconds: 600,
      wimFourCycles: 25,
    });
    expect(clampedHigh.wimFourCycles).toBe(12);

    const off = hydrateConfig({
      method: 'wim',
      finalMode: 'mindfulness',
      meditationSeconds: 600,
      wimFourCycles: 0,
    });
    expect(off.wimFourCycles).toBe(0);
    expect(getWimFourCycles(off)).toBe(0);

    const incompatibleMethod = hydrateConfig({
      method: 'box',
      finalMode: 'mindfulness',
      meditationSeconds: 600,
      wimFourCycles: 4,
    });
    expect(incompatibleMethod.wimFourCycles).toBe(0);

    const incompatibleFinal = hydrateConfig({
      method: 'wim',
      finalMode: 'meditation',
      meditationSeconds: 600,
      wimFourCycles: 4,
    });
    expect(incompatibleFinal.wimFourCycles).toBe(0);
  });

  it('renders coherent label and result cycles respecting enteredFourPhase', () => {
    const seq: ExerciseConfig = {
      ...DEFAULT_CONFIG,
      method: 'wim',
      finalMode: 'mindfulness',
      meditationSeconds: 600,
      wimFourCycles: 4,
    };
    expect(sessionLabel(seq)).toBe('Wim Hof + 4-7-8 + Mindfulness guiado');

    const skippedFour = {
      method: 'wim' as const,
      finalMode: 'mindfulness' as const,
      config: seq,
      rounds: 0,
      totalSeconds: 10,
      retentionSeconds: [],
      meditationSeconds: 8,
      enteredFourPhase: false,
      enteredFinalPhase: true,
      date: '2026-12-31T12:00:00.000Z',
    };
    expect(getResultWimFourCycles(skippedFour)).toBe(0);
    expect(sessionLabel(skippedFour)).toBe('Wim Hof + Mindfulness guiado');

    const endedInFour = {
      method: 'wim' as const,
      finalMode: 'mindfulness' as const,
      config: seq,
      rounds: 1,
      totalSeconds: 120,
      retentionSeconds: [60],
      meditationSeconds: 0,
      enteredFourPhase: true,
      enteredFinalPhase: false,
      date: '2026-12-31T12:00:00.000Z',
    };
    expect(getResultWimFourCycles(endedInFour)).toBe(4);
    expect(sessionLabel(endedInFour)).toBe('Wim Hof + 4-7-8');
  });

  it('renders 4-7-8 instructions in BreathingCircle without apnea prompts', () => {
    const inhaleHtml = renderToStaticMarkup(
      <BreathingCircle
        phase="BREATHING_INHALE"
        seconds={4}
        segmentDuration={4}
        segmentStart={0}
        method="four"
        finalMode="mindfulness"
      />,
    );
    expect(inhaleHtml).toContain('Inspire');
    expect(inhaleHtml).toContain('pelo nariz, suavemente (4 s)');
    expect(inhaleHtml).not.toContain('toque no círculo');

    const holdHtml = renderToStaticMarkup(
      <BreathingCircle
        phase="HOLD_FULL"
        seconds={7}
        segmentDuration={7}
        segmentStart={0}
        method="four"
        finalMode="mindfulness"
      />,
    );
    expect(holdHtml).toContain('Segure');
    expect(holdHtml).toContain('segure o ar com calma (7 s)');
    expect(holdHtml).not.toContain('toque no círculo');

    const exhaleHtml = renderToStaticMarkup(
      <BreathingCircle
        phase="BREATHING_EXHALE"
        seconds={8}
        segmentDuration={8}
        segmentStart={0}
        method="four"
        finalMode="mindfulness"
      />,
    );
    expect(exhaleHtml).toContain('Expire');
    expect(exhaleHtml).toContain('devagar pela boca (8 s)');
  });
});
