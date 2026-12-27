import { useState } from 'react';
import type { ExerciseConfig, SessionResult } from '../types';
import { label } from '../methods';
import { formatDuration } from '../format';
import { computeStats } from '../storage';
type Routine = { name: string; config: ExerciseConfig };
const key = 'breathing.routines.v2';
function read(): Routine[] {
  try {
    const list = JSON.parse(localStorage.getItem(key) ?? '[]');
    return list.filter((r: Routine) => r?.name && r.config?.apneaTimesSeconds);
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
                : write([{ name: name.trim(), config }, ...list])
            }
          >
            Salvar
          </button>
        </div>
        <small role="status">{message}</small>
        {list.map((r) => (
          <div className="saved" key={r.name}>
            <button type="button" onClick={() => load(r.config)}>
              {r.name}
              <small>{label(r.config)}</small>
            </button>
            <button
              type="button"
              onClick={() => (remove === r.name ? write(list.filter((item) => item !== r)) : confirm(r.name))}
            >
              {remove === r.name ? 'Confirmar exclusão' : 'Excluir'}
            </button>
          </div>
        ))}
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
            {Array.from(new Set(history.map(label))).map((name) => (
              <div className="saved" key={name}>
                <span>{name}</span>
                {history.filter((s) => label(s) === name).length}×
              </div>
            ))}
            {history.map((s, i) => (
              <div key={i} className="saved">
                <span>
                  {label(s)}
                  <small>
                    {new Date(s.date).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} ·{' '}
                    {formatDuration(s.totalSeconds)}
                    {s.retentionSeconds.length > 0
                      ? ' · Retenções ' + s.retentionSeconds.join(' / ') + ' s'
                      : ''}
                  </small>
                </span>
                {s.config && (
                  <button type="button" onClick={() => load(s.config!)}>
                    Usar
                  </button>
                )}
              </div>
            ))}
          </>
        )}
      </details>
    </div>
  );
}
