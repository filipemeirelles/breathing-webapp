import { useState } from 'react';
import type { ExerciseConfig, SessionResult } from '../types';
import { formatDuration } from '../format';
import { computeStats } from '../storage';
import {
  finalModeLabel,
  getResultWimFourCycles,
  getWimFourCycles,
  hydrateConfig,
  sessionLabel,
} from './mindfulnessUi';

type Routine = { name: string; config: ExerciseConfig };
const key = 'breathing.routines.v2';

function read(): Routine[] {
  try {
    const list = JSON.parse(localStorage.getItem(key) ?? '[]');
    return list
      .filter((r: Routine) => r?.name && r.config && typeof r.config === 'object')
      .map((r: Routine) => ({ name: r.name, config: hydrateConfig(r.config) }));
  } catch {
    return [];
  }
}

export function Library({
  config,
  history,
  load,
}: {
  config: ExerciseConfig;
  history: SessionResult[];
  load: (c: ExerciseConfig) => void;
}) {
  const [list, set] = useState(read);
  const [name, rename] = useState('');
  const [message, notify] = useState('');
  const [remove, confirm] = useState('');

  function write(next: Routine[]) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      set(next);
      rename('');
      confirm('');
      notify('');
    } catch {
      notify('Não foi possível salvar neste navegador.');
    }
  }

  const stats = computeStats(history);
  const total = history.reduce((n, s) => n + s.totalSeconds, 0);

  return (
    <div className="library">
      <details id="rotinas">
        <summary>
          Minhas rotinas <small>{list.length}</small>
        </summary>
        <div className="saveRow">
          <input
            aria-label="Nome da rotina"
            placeholder="Nome da rotina"
            maxLength={44}
            value={name}
            onChange={(e) => {
              rename(e.target.value);
              notify('');
            }}
          />
          <button
            type="button"
            disabled={!name.trim()}
            onClick={() =>
              list.some((r) => r.name === name.trim())
                ? notify('Esse nome já existe. Escolha outro.')
                : write([{ name: name.trim(), config: hydrateConfig(config) }, ...list])
            }
          >
            Salvar
          </button>
        </div>
        <small role="status">{message}</small>
        {list.map((r) => {
          const routineFourCycles = getWimFourCycles(r.config);
          return (
            <div className="saved" key={r.name}>
              <button type="button" onClick={() => load(hydrateConfig(r.config))}>
                {r.name}
                <small>
                  {sessionLabel(r.config)}
                  {routineFourCycles > 0
                    ? ` · ${routineFourCycles} ${routineFourCycles === 1 ? 'ciclo' : 'ciclos'} 4-7-8`
                    : ''}
                </small>
              </button>
              <button
                type="button"
                onClick={() => (remove === r.name ? write(list.filter((item) => item !== r)) : confirm(r.name))}
              >
                {remove === r.name ? 'Confirmar exclusão' : 'Excluir'}
              </button>
            </div>
          );
        })}
      </details>
      <details id="historico">
        <summary>
          Histórico <small>{stats.sessions}</small>
        </summary>
        {history.length === 0 ? (
          <p>Suas sessões aparecerão aqui.</p>
        ) : (
          <>
            <p>
              {formatDuration(total)} de prática · {stats.streakDays} dia(s) em sequência
            </p>
            {Array.from(new Set(history.map(sessionLabel))).map((practice) => (
              <div className="saved" key={practice}>
                <span>{practice}</span>
                {history.filter((s) => sessionLabel(s) === practice).length}×
              </div>
            ))}
            {history.map((s, i) => {
              const fourCycles = getResultWimFourCycles(s);
              const stageSummary =
                s.meditationSeconds > 0
                  ? s.method !== 'none'
                    ? ` · ${finalModeLabel(s.finalMode)} ${formatDuration(s.meditationSeconds)}`
                    : Math.abs(s.totalSeconds - s.meditationSeconds) >= 2
                      ? ` · Etapa ${formatDuration(s.meditationSeconds)}`
                      : ''
                  : '';
              return (
                <div key={i} className="saved">
                  <span>
                    {sessionLabel(s)}
                    <small>
                      {new Date(s.date).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} ·{' '}
                      {formatDuration(s.totalSeconds)}
                      {s.retentionSeconds.length > 0
                        ? ' · Retenções ' + s.retentionSeconds.join(' / ') + ' s'
                        : ''}
                      {fourCycles > 0
                        ? ` · 4-7-8 (${fourCycles} ${fourCycles === 1 ? 'ciclo' : 'ciclos'})`
                        : ''}
                      {stageSummary}
                    </small>
                  </span>
                  {s.config && (
                    <button type="button" onClick={() => load(hydrateConfig(s.config!))}>
                      Usar
                    </button>
                  )}
                </div>
              );
            })}
          </>
        )}
      </details>
    </div>
  );
}
