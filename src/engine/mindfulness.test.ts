import { describe, expect, it } from 'vitest';
import {
  MINDFULNESS_DURATIONS_SECONDS,
  MINDFULNESS_FREQUENCIES,
  MINDFULNESS_PHRASES,
  getMindfulnessCues,
  type MindfulnessCue,
  type MindfulnessFrequency,
} from './mindfulness';

/**
 * Estimativa conservadora da duração real de leitura de uma orientação em voz
 * feminina calma e contemplativa em pt-BR (cerca de 2 palavras/s + pausas de
 * pontuação + margem de respiração).
 */
function estimateSpeechSeconds(text: string): number {
  const words = text.trim().split(/\s+/).length;
  const pauses = (text.match(/[.,;]/g) ?? []).length;
  return words / 2 + pauses * 0.6 + 1.5;
}

function preClosingGaps(cues: MindfulnessCue[]): number[] {
  const gaps: number[] = [];
  for (let i = 1; i < cues.length - 1; i++) {
    gaps.push(cues[i].at - cues[i - 1].at);
  }
  return gaps;
}

describe('getMindfulnessCues — plano de 10 minutos em frequência moderada', () => {
  it('segue exatamente o roteiro de 10 minutos moderado de docs/mindfulness.md', () => {
    const cues = getMindfulnessCues(600, 'moderate');

    expect(cues).toHaveLength(8);
    expect(cues.map(({ at, text }) => ({ at, text }))).toEqual([
      { at: 0, text: 'Deixe a respiração seguir seu ritmo natural.' },
      { at: 30, text: 'Sinta os pontos de apoio do seu corpo.' },
      { at: 75, text: 'Perceba o ar entrando e saindo pelo nariz.' },
      { at: 135, text: 'Observe uma respiração inteira, do início ao fim.' },
      { at: 225, text: 'Se a mente se distraiu, volte com gentileza à respiração.' },
      { at: 345, text: 'Perceba os sons ao redor, sem precisar identificá-los.' },
      { at: 495, text: 'Note o corpo, os sons e a respiração juntos.' },
      { at: 580, text: 'Movimente os dedos devagar. Quando quiser, abra os olhos.' },
    ]);

    expect(cues[0].stage).toBe('Abertura');
    expect(cues[cues.length - 1].stage).toBe('Encerramento');
    expect(preClosingGaps(cues)).toEqual([30, 45, 60, 90, 120, 150]);
  });
});

describe('getMindfulnessCues — todas as 15 combinações de duração e frequência', () => {
  const combinations: Array<[number, MindfulnessFrequency]> = [];
  for (const seconds of MINDFULNESS_DURATIONS_SECONDS) {
    for (const frequency of MINDFULNESS_FREQUENCIES) {
      combinations.push([seconds, frequency]);
    }
  }

  it('cobre exatamente 15 combinações padrão (5 durações x 3 frequências)', () => {
    expect(MINDFULNESS_DURATIONS_SECONDS).toEqual([180, 300, 600, 900, 1200]);
    expect(MINDFULNESS_FREQUENCIES).toEqual(['low', 'moderate', 'high']);
    expect(combinations).toHaveLength(15);
  });

  it.each(combinations)(
    'mantém ordem, abertura, fechamento, espaçamento progressivo e sem sobreposição (%is, %s)',
    (seconds, frequency) => {
      const cues = getMindfulnessCues(seconds, frequency);

      // Mínimo de abertura + 2 intervenções intermediárias + fechamento
      expect(cues.length).toBeGreaterThanOrEqual(4);

      // Abertura em 0s e encerramento reservado antes do fim
      expect(cues[0].at).toBe(0);
      expect(cues[0].stage).toBe('Abertura');
      const closing = cues[cues.length - 1];
      expect(closing.stage).toBe('Encerramento');
      expect(closing.at).toBeLessThan(seconds);

      // Margem suficiente após o fechamento para a fala concluir antes do fim
      const closingRemaining = seconds - closing.at;
      expect(closingRemaining).toBeGreaterThanOrEqual(15);
      expect(closingRemaining).toBeGreaterThan(estimateSpeechSeconds(closing.text) + 4);

      // Ordem estrita, campos válidos, sem ids duplicados na mesma sessão e sem sobreposição de fala
      const seenIds = new Set<string>();
      for (let i = 0; i < cues.length; i++) {
        const cue = cues[i];
        expect(Number.isInteger(cue.at)).toBe(true);
        expect(cue.id).toMatch(/^mf-[a-z0-9-]+$/);
        expect(cue.text.trim().length).toBeGreaterThan(0);
        expect(cue.stage.trim().length).toBeGreaterThan(0);
        expect(seenIds.has(cue.id)).toBe(false);
        seenIds.add(cue.id);

        if (i > 0) {
          const prev = cues[i - 1];
          const gap = cue.at - prev.at;
          expect(gap).toBeGreaterThanOrEqual(15);
          expect(gap).toBeGreaterThan(estimateSpeechSeconds(prev.text) + 5);
        }
      }

      // Espaçamento estritamente progressivo entre intervenções até o fechamento
      const gaps = preClosingGaps(cues);
      expect(gaps.length).toBeGreaterThanOrEqual(2);
      for (let i = 1; i < gaps.length; i++) {
        expect(gaps[i]).toBeGreaterThan(gaps[i - 1]);
      }

      // Silêncio confortável antes do fechamento
      const gapToClosing = closing.at - cues[cues.length - 2].at;
      expect(gapToClosing).toBeGreaterThanOrEqual(45);
    },
  );

  it('aumenta a quantidade de orientações conforme a frequência (low < moderate < high) em cada duração', () => {
    for (const seconds of MINDFULNESS_DURATIONS_SECONDS) {
      const low = getMindfulnessCues(seconds, 'low');
      const moderate = getMindfulnessCues(seconds, 'moderate');
      const high = getMindfulnessCues(seconds, 'high');

      expect(low.length).toBeLessThan(moderate.length);
      expect(moderate.length).toBeLessThan(high.length);
    }
  });

  it('aumenta a quantidade de orientações conforme a duração em cada frequência', () => {
    for (const frequency of MINDFULNESS_FREQUENCIES) {
      const counts = MINDFULNESS_DURATIONS_SECONDS.map(
        (seconds) => getMindfulnessCues(seconds, frequency).length,
      );
      for (let i = 1; i < counts.length; i++) {
        expect(counts[i]).toBeGreaterThan(counts[i - 1]);
      }
    }
  });

  it('usa roteiros próprios por duração (abertura, fechamento e arco distintos)', () => {
    const openingIds = new Set<string>();
    const closingIds = new Set<string>();
    const scriptSignatures = new Set<string>();

    for (const seconds of MINDFULNESS_DURATIONS_SECONDS) {
      const cues = getMindfulnessCues(seconds, 'moderate');
      openingIds.add(cues[0].id);
      closingIds.add(cues[cues.length - 1].id);
      scriptSignatures.add(cues.map((c) => c.id).join(','));
    }

    expect(openingIds.size).toBe(MINDFULNESS_DURATIONS_SECONDS.length);
    expect(closingIds.size).toBe(MINDFULNESS_DURATIONS_SECONDS.length);
    expect(scriptSignatures.size).toBe(MINDFULNESS_DURATIONS_SECONDS.length);
  });
});

describe('identificadores estáveis por frase e reutilização de clipes', () => {
  it('mantém correspondência exata 1-para-1 entre id e text em todas as 15 combinações', () => {
    const idToText = new Map<string, string>();
    const textToId = new Map<string, string>();

    for (const seconds of MINDFULNESS_DURATIONS_SECONDS) {
      for (const frequency of MINDFULNESS_FREQUENCIES) {
        for (const cue of getMindfulnessCues(seconds, frequency)) {
          if (idToText.has(cue.id)) {
            expect(idToText.get(cue.id)).toBe(cue.text);
          } else {
            idToText.set(cue.id, cue.text);
          }

          if (textToId.has(cue.text)) {
            expect(textToId.get(cue.text)).toBe(cue.id);
          } else {
            textToId.set(cue.text, cue.id);
          }
        }
      }
    }

    // Todas as frases do catálogo são efetivamente utilizadas e únicas
    const catalogIds = Object.keys(MINDFULNESS_PHRASES);
    expect(idToText.size).toBe(catalogIds.length);
    expect(textToId.size).toBe(catalogIds.length);
  });

  it('retorna cópias independentes a cada chamada (sem mutação compartilhada)', () => {
    const first = getMindfulnessCues(600, 'moderate');
    first[0].at = 999;
    first[0].text = 'alterado';
    first.pop();

    const second = getMindfulnessCues(600, 'moderate');
    expect(second).toHaveLength(8);
    expect(second[0].at).toBe(0);
    expect(second[0].text).toBe('Deixe a respiração seguir seu ritmo natural.');
  });
});

describe('casos de borda e durações não padrão', () => {
  it('retorna lista vazia para durações inválidas ou não positivas', () => {
    expect(getMindfulnessCues(0, 'moderate')).toEqual([]);
    expect(getMindfulnessCues(-1, 'moderate')).toEqual([]);
    expect(getMindfulnessCues(Number.NaN, 'low')).toEqual([]);
    expect(getMindfulnessCues(Number.POSITIVE_INFINITY, 'high')).toEqual([]);
  });

  it('adapta durações customizadas mantendo abertura em 0s, ordem e fechamento dentro do limite', () => {
    const cues = getMindfulnessCues(420, 'moderate');
    expect(cues.length).toBeGreaterThanOrEqual(4);
    expect(cues[0].at).toBe(0);
    expect(cues[0].stage).toBe('Abertura');
    expect(cues[cues.length - 1].stage).toBe('Encerramento');
    expect(cues[cues.length - 1].at).toBeLessThan(420);

    const gaps = preClosingGaps(cues);
    for (let i = 1; i < gaps.length; i++) {
      expect(gaps[i]).toBeGreaterThan(gaps[i - 1]);
    }
  });
});
