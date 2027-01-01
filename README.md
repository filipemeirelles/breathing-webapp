# DriftWithin 2.0

Webapp de respiração, meditação e descanso. O projeto mantém a integração com Capacitor para Android. A v2 foi validada no navegador.

Escolha Wim Hof, Box Breathing, 4-7-8, Coerente, Expiração longa, Suspiro duplo ou Personalizada. Em modo Duração o app arredonda para ciclos completos e soma o preparo ao total. A retenção do Wim Hof pode ser encerrada tocando no círculo. Sem respiração guiada inicia diretamente a etapa de descanso após o preparo.

Em Rotinas, dê um nome à configuração e salve. Toque na rotina para carregá-la e confira antes de começar. O histórico preserva até 100 sessões locais. Os dados ficam no navegador, por endereço e porta. Sessões antigas sem método são identificadas como Wim Hof e não permitem recuperar ajustes ausentes. O alarme do Power Nap depende do navegador permanecer ativo.

Uma técnica por sessão com descanso opcional. Ao combinar **Wim Hof** com **Mindfulness guiado**, é possível ativar opcionalmente uma transição intermediária de **4-7-8** (`Wim Hof → 4-7-8 → Mindfulness`, desligada por padrão, com 4 ciclos editáveis de 1 a 12 e contagem falada dos segundos ajustável para o 4-7-8), salva em rotinas e histórico. O [estudo de Balban e colaboradores](https://hubermanlab.stanford.edu/publications/brief-structured-respiration-practices-enhance-mood-and-reduce-physiological-arousal) comparou práticas separadas. Não demonstra vantagem de encadear protocolos. Os tempos iniciais são opções editáveis.

## Rodando

```bash
npm install
npm run dev        # desenvolvimento
npm test           # vitest (timeline, motor, estatísticas)
npm run lint
npm run build      # tsc -b && vite build → dist/
npm run android:sync && npm run android:open   # app Android
```

## Recursos

- **Presets** (Iniciante, Clássico, Avançado, Livre) e ajuste fino de rounds,
  respirações (20–60), ritmo, retenção por round, recuperação e meditação.
- **Duração estimada** da sessão calculada pela própria timeline do motor.
- **Retenção cronometrada ou livre** (toque no orbe, Espaço ou Enter para respirar).
- **Voz guiada** em português do Brasil ("Inspira" / "Expira"): sempre, só no início de cada round, ou desligada.
- **Sopros de respiração gravados** (inspiração de 2, 3 e 4 s, expiração de 2 e 3 s, recuperação), escolhidos pelo ritmo; fora do alcance, cai na expiração sintetizada. Origem e licença em `docs/audio.md`.
- **Paisagens sonoras** sintetizadas: Brisa, Oceano, Chuva, Ressonância
  (tigela tibetana) ou Silêncio, com prévia, volume e batidas binaurais.
- **Contagem sonora** nos 3 últimos segundos e **vibração** nas trocas de fase.
- **Pausa** com "recomeçar etapa" (na recuperação, desfaz um toque acidental)
  e volume do fundo; o SO suspender o áudio vira pausa automática.
- **Progresso**: sessões, melhor retenção, dias seguidos, recorde por sessão.
- Atalhos: `Espaço` pausa / respira, `Esc` pausa, `M` silencia.

## Arquitetura

- `src/engine/timeline.ts` — a sessão inteira como segmentos com início/fim
  absolutos no relógio do `AudioContext` (sem drift).
- `src/engine/breathEngine.ts` — agenda o áudio com lookahead e dispara as
  fases da UI pelo mesmo relógio; pausar = suspender o `AudioContext`.
- `src/audio.ts` — grafo Web Audio: barramentos de guia e de fundo, reverb
  por convolução, limitador, ruídos coloridos com loop sem clique; toca os
  clipes gravados (`src/clips.ts` escolhe o clipe e o `playbackRate`) e a voz,
  que abaixa o sopro em 6 dB enquanto fala.
- `src/pages/*` — Setup, Exercise, Complete. Tema noturno com a cor do
  fundo/orbe acompanhando a fase (`<html data-tone>`).

> Pratique sentado ou deitado, nunca na água ou dirigindo.
