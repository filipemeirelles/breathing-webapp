# DriftWithin — guia em português

Os arquivos em public/audio/guia vêm das três gravações originais. Os WAV originais ficam fora do repositório. Os cortes receberam fades, filtro passa-altas, ajuste de nível e limitação de picos. As inspirações de 1 a 12 s disponíveis foram refeitas com janelas sobrepostas da tomada nasal limpa. O guia de sopro é opcional, sem oscilador tonal. Há fundos independentes de ruído rosa e marrom. No Wim Hof cada movimento tem mais 200 ms de transição. O anel e o disco usam o relógio do AudioContext.

O guia usa os comandos de preparação, início, inspiração, expiração, retenção, recuperação, soltura, transições, meditação e conclusão. Quando a fase é curta o motor omite avisos longos. Os números são acionados a cada 5 ou 10, exceto na última respiração. O app usa as gravações até 60 e tenta fala do sistema acima disso. A contagem é independente do modo de voz. Os demais cortes ficam como reserva local. A prévia Ouvir guia fica na seção Áudio e guia.

Antes de publicar, revisar os arquivos legados na raiz de public/audio e public/inhale.ogg. O guia novo não depende desses arquivos.

## Documentação anterior para referência

# Áudio do app

## Arquitetura em 4 camadas (`src/audio.ts`)

1. **Guia de respiração (diferenciação clara de inspiração vs. expiração):**
   - **Modelagem espectral direcional** aplicada sobre os clipes gravados (e sobre a expiração sintetizada):
     - **Inspiração:** passa-alta em 280 Hz + passa-baixa **abrindo** (`850 → 4200 Hz`) + presença nasal suave em `1900 Hz` e micro-pausa limpa no topo (~100 ms). `breath-inhale-3s.mp3` tem recorte inicial automático de `0,75 s` para remover o piso quase mudo inicial.
     - **Expiração:** corpo grave preservado (HP `95 Hz`) + passa-baixa **fechando** (`1650 → 300 Hz`) + formante quente de boca descendo (`540 → 310 Hz`).
   - **Guia tonal sutil** (`breathGuide`: `'both' | 'breath' | 'tonal'`):
     - Inspiração sobe uma quinta justa (`G3 196 Hz → D4 293,66 Hz`); expiração desce resolvendo de volta à raiz (`D4 → G3`); inspiração de recuperação sobe uma oitava (`G3 → G4`).
2. **Sinais e marcos de contagem (prática de olhos fechados):**
   - **Marcos a cada 10 ou 5 respirações** (`milestoneInterval`, `milestoneStyle`):
     - `bell`: sininho melódico progressivo pentatônico (1 toque no 10, 2 no 20, 3 no 30, 4 no 40, 5 no 50; meias-dezenas 5/15/25 têm 1 toque grave discreto).
     - `voice` / `both`: busca `public/audio/count-{n}.mp3` e, enquanto o arquivo não existir, usa fallback suave via Web Speech API (`pt-BR`). Quando o marco usa voz, o app suprime o `"Inspira"` naquela respiração para evitar sobreposição.
   - **Últimas 3 respirações (`scheduleLastBreaths`):** toque duplo amadeirado/kalimba (`440 → 554 Hz`), distinto do marco e distinto da apneia.
   - **Entrada da apneia (`scheduleApneaStart`):** tigela tibetana grave (`220 Hz`).
3. **Paisagens sonoras de fundo (`soundscape` e `finalSoundscape`):**
   - `breeze` (Brisa), `ocean` (Oceano), `rain` (Chuva), `drone` (Ressonância), `cocoon` (**Casulo** — ruído marrom profundo `< 280 Hz` + corpo quente contínuo para mascarar ruídos e cochilar) e `none` (Silêncio).
   - A fase final pode usar uma paisagem própria (`finalSoundscape`), com crossfade suave ao sair da respiração.
4. **Indução sonora do Power Nap / fase final (`finalMode`, `napAudio`):**
   - `binaural_nap` (fones): portadora quente de `128 Hz`, rampa `8 Hz → 3 Hz` (fronteira Delta/Theta para sono leve N1/N2 com flutuação orgânica ±0,35 Hz) e subida suave para `11 Hz` (Alpha alerta) antes do despertar.
   - `bilateral` (fones): pulso aveludado em `144/216 Hz` + sopro rosa filtrado alternando esquerda ↔ direita (estilo EMDR/BLS), desacelerando de `0,36 Hz` (~2,8 s/ciclo) até `0,18 Hz` (~5,5 s/ciclo).
   - `binaural_bilateral` (fones): combina a rampa binaural de cochilo com o movimento bilateral lento.
   - `isochronic` (sem fones): modulação senoidal suave de amplitude (`7 → 3,5 Hz`, subindo para `10 Hz` no despertar) sobre pad grave.
   - **Despertar progressivo (Power Nap cronometrado):** entrada sem gongo agudo (tigela grave suave) e 3 acordes harmônicos crescentes nos últimos ~26 s, 14 s e 3 s, enquanto a paisagem de sono recua gradualmente.

## Sons gerados (`public/audio/`)

Todos mono, 44,1 kHz, mp3 192 kbps, normalizados a cerca de −20 LUFS (pico ≤ −3 dBTP),
com o silêncio inicial removido para que o app agende o som com precisão de amostra.

| Arquivo | Uso | Origem |
|---|---|---|
| `voice-inhale.mp3` | locução "Inspira" no início da inspiração | Gemini 3.8 Flash TTS (`google/gemini-3.8-flash-tts`, voz Kore) via OpenRouter |
| `voice-exhale.mp3` | locução "Expira" no início da expiração | idem |
| `breath-inhale-{2,3,4}s.mp3` | inspiração nasal; o app escolhe o mais próximo do ritmo e estica de ×0,75 a ×1,4 | Seed Audio 1.0 (`bytedance-seed/seed-audio-1-0`) via OpenRouter |
| `breath-exhale-{2,3}s.mp3` | expiração pela boca (3 s com decaimento de 0,4 s aplicado em pós-processo) | idem |
| `breath-recovery.mp3` | inspiração funda que abre a recuperação | idem |

Locuções opcionais ainda não geradas (o app já as reconhece; ao adicionar, inclua o cue em `SHIPPED_VOICE_CUES` ou `SHIPPED_COUNT_CLIPS` em `src/audio.ts`):
- Fases: `voice-hold.mp3` ("Segura"), `voice-deep.mp3` ("Inspira fundo"), `voice-release.mp3` ("Solta"), `voice-prepare.mp3` ("Prepare-se") e `voice-last3.mp3` ("Últimas três").
- Marcos numéricos: `count-10.mp3`, `count-20.mp3`, `count-30.mp3`, `count-40.mp3`, `count-50.mp3` (e opcionais `count-5.mp3`, `count-15.mp3`, `count-25.mp3`...).

## Como a voz foi gerada

Instrução de estilo enviada no campo `instructions` do endpoint `/api/v1/audio/speech`:

> Fale em português do Brasil, com sotaque neutro. Voz feminina, calma, suave e íntima,
> com tom definido, como numa aula de respiração guiada. Pronuncie só a palavra.

Texto: `Inspira.` e `Expira.`; formato `pcm` (24 kHz), convertido e tratado com ffmpeg
(corte de silêncio inicial, fade-out de 40 ms, `loudnorm=I=-20:TP=-3`).
Vozes testadas e descartadas por sotaque: ElevenLabs (Jessica, Callum), Microsoft MAI
(Harper, Luana, Pedro), Kokoro (pf_dora) e Fish Audio.

## Licença

⚠️ Antes de publicar na Play Store, confirme nos termos do OpenRouter e de cada provedor
(Google, ByteDance) que o áudio gerado pode ser redistribuído comercialmente dentro de um app.
