import React, { useCallback, useEffect, useState } from 'react';
import './V2ControlCenter.css';

const API_BASE = 'http://localhost:3001';

function statusClass(ok) {
  return ok ? 'good' : 'warn';
}

function formatNumber(value) {
  if (value == null || Number.isNaN(Number(value))) {
    return '0';
  }
  return new Intl.NumberFormat('en-US').format(Number(value));
}

function formatBytes(value) {
  const bytes = Number(value || 0);
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / (1024 ** index)).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.success === false) {
    throw new Error(payload.error || payload.message || `Request failed: ${response.status}`);
  }
  return payload;
}

const V2ControlCenter = ({ open, onClose }) => {
  const [diagnostics, setDiagnostics] = useState(null);
  const [plugins, setPlugins] = useState([]);
  const [memoryProfile, setMemoryProfile] = useState(null);
  const [tasks, setTasks] = useState({ recent: [], active: [] });
  const [routines, setRoutines] = useState({ routines: [], suggestions: [] });
  const [settings, setSettings] = useState(null);
  const [modelProfiles, setModelProfiles] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selectedMemoryIds, setSelectedMemoryIds] = useState([]);
  const [editMemory, setEditMemory] = useState(null);
  const [newPreference, setNewPreference] = useState({ key: '', value: '' });
  const [knowledgeForm, setKnowledgeForm] = useState({ path: '', query: 'Sunday V2' });
  const [browserSteps, setBrowserSteps] = useState('[{"action":"summary"}]');
  const [productionChecks, setProductionChecks] = useState(null);
  const [toolResult, setToolResult] = useState('');
  const [resetToken, setResetToken] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [
        diagnosticsPayload,
        pluginsPayload,
        memoryProfilePayload,
        tasksPayload,
        routinesPayload,
        settingsPayload,
        modelProfilesPayload
      ] = await Promise.all([
        fetchJson(`${API_BASE}/api/diagnostics/v2`),
        fetchJson(`${API_BASE}/api/plugins`),
        fetchJson(`${API_BASE}/api/memory/profile`),
        fetchJson(`${API_BASE}/api/tasks?limit=12`),
        fetchJson(`${API_BASE}/api/routines?limit=8`),
        fetchJson(`${API_BASE}/api/settings`),
        fetchJson(`${API_BASE}/api/models/profiles`)
      ]);

      setDiagnostics(diagnosticsPayload);
      setPlugins(Array.isArray(pluginsPayload.plugins) ? pluginsPayload.plugins : diagnosticsPayload.plugins || []);
      setMemoryProfile(memoryProfilePayload.profile || null);
      setTasks({ recent: tasksPayload.recent || [], active: tasksPayload.active || [] });
      setRoutines({ routines: routinesPayload.routines || [], suggestions: routinesPayload.suggestions || [] });
      setSettings(settingsPayload.settings || null);
      setModelProfiles(modelProfilesPayload);
    } catch (err) {
      setError(err?.message || 'Could not load V2 diagnostics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    refresh();
    const timer = setInterval(refresh, 10000);
    return () => clearInterval(timer);
  }, [open, refresh]);

  const runAction = async (fn, successMessage) => {
    setError('');
    setNotice('');
    try {
      const result = await fn();
      setNotice(successMessage || result.message || 'Action completed.');
      await refresh();
      return result;
    } catch (err) {
      setError(err?.message || 'Action failed.');
      return null;
    }
  };

  const togglePlugin = (plugin) => runAction(
    () => fetchJson(`${API_BASE}/api/plugins/${plugin.id}/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !plugin.enabled })
    }),
    `${plugin.name} ${plugin.enabled ? 'disabled' : 'enabled'}.`
  );

  const runMemoryHygiene = () => runAction(
    () => fetchJson(`${API_BASE}/api/memory/hygiene`, { method: 'POST' }),
    'Memory hygiene completed.'
  );

  const pinMemory = (entry) => runAction(
    () => fetchJson(`${API_BASE}/api/memory/entry/${entry.id}/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pinned: !entry.pinned })
    }),
    entry.pinned ? 'Memory unpinned.' : 'Memory pinned.'
  );

  const deleteMemory = (entry) => runAction(
    () => fetchJson(`${API_BASE}/api/memory/entry/${entry.id}`, { method: 'DELETE' }),
    'Memory deleted.'
  );

  const saveMemoryEdit = () => {
    if (!editMemory?.id) {
      return null;
    }

    return runAction(
      () => fetchJson(`${API_BASE}/api/memory/entry/${editMemory.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: editMemory.content,
          category: editMemory.category,
          importance: Number(editMemory.importance || 50),
          confidence: Number(editMemory.confidence || 0.8)
        })
      }),
      'Memory updated.'
    ).then(() => setEditMemory(null));
  };

  const markMemoryStale = (entry) => runAction(
    () => fetchJson(`${API_BASE}/api/memory/entry/${entry.id}/stale`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stale: !entry.stale })
    }),
    entry.stale ? 'Memory restored.' : 'Memory marked stale.'
  );

  const mergeSelectedMemories = () => {
    if (selectedMemoryIds.length < 2) {
      setError('Select at least two memories to merge.');
      return null;
    }

    const [targetId, ...sourceIds] = selectedMemoryIds;
    return runAction(
      () => fetchJson(`${API_BASE}/api/memory/merge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetId, sourceIds })
      }),
      'Selected memories merged.'
    ).then(() => setSelectedMemoryIds([]));
  };

  const resetMemory = () => runAction(
    () => fetchJson(`${API_BASE}/api/memory/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: resetToken, scope: 'personal' })
    }),
    'Personal memory reset.'
  ).then(() => setResetToken(''));

  const savePreference = () => {
    if (!newPreference.key || !newPreference.value) {
      setError('Preference key and value are required.');
      return null;
    }

    return runAction(
      () => fetchJson(`${API_BASE}/api/memory/preference`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newPreference)
      }),
      'Preference saved.'
    ).then(() => setNewPreference({ key: '', value: '' }));
  };

  const clearCache = () => runAction(
    () => fetchJson(`${API_BASE}/api/cache/clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'all' })
    }),
    'All safe caches cleared.'
  );

  const updateGeminiPreference = (enabled) => runAction(
    () => fetchJson(`${API_BASE}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ai: {
          ...(settings?.ai || {}),
          optionalGeminiFallbackRequested: enabled,
          cloudFallbackForCore: false,
          geminiFallbackMode: 'explicit_only'
        }
      })
    }),
    enabled ? 'Gemini fallback preference requested. It still needs env key + policy.' : 'Gemini fallback preference disabled.'
  );

  const runProductionChecks = async () => {
    const result = await runAction(
      () => fetchJson(`${API_BASE}/api/v2/production-checks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checks: ['voice', 'memory', 'knowledge', 'plugins', 'models', 'offline'], dryRun: true })
      }),
      'Production checks completed.'
    );
    if (result) {
      setProductionChecks(result.checks);
    }
  };

  const importKnowledge = () => runAction(
    () => fetchJson(`${API_BASE}/api/knowledge/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(knowledgeForm.path.includes('.') ? { filePath: knowledgeForm.path } : { folderPath: knowledgeForm.path })
    }),
    'Knowledge import completed.'
  );

  const queryKnowledge = async () => {
    const result = await runAction(
      () => fetchJson(`${API_BASE}/api/knowledge/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: knowledgeForm.query, limit: 4 })
      }),
      'Knowledge query completed.'
    );
    if (result) {
      setToolResult(result.answer || 'No answer returned.');
    }
  };

  const validateBrowserFlow = async () => {
    let steps;
    try {
      steps = JSON.parse(browserSteps);
    } catch {
      setError('Browser flow must be valid JSON.');
      return;
    }

    const result = await runAction(
      () => fetchJson(`${API_BASE}/api/browser/flow`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ steps, dryRun: true })
      }),
      'Browser flow dry-run validated.'
    );
    if (result) {
      setToolResult(result.message || result.summary || 'Browser flow validated.');
    }
  };

  const readScreen = async () => {
    const result = await runAction(
      () => fetchJson(`${API_BASE}/api/screen/read`, { method: 'POST' }),
      'Screen read completed.'
    );
    if (result) {
      setToolResult(result.summary || result.error || 'Screen result returned.');
    }
  };

  const recoverTask = (task, action) => runAction(
    () => fetchJson(`${API_BASE}/api/tasks/${task.taskId}/${action}`, { method: 'POST' }),
    `Task ${action} saved.`
  );

  const saveSuggestedRoutine = (suggestion) => runAction(
    () => fetchJson(`${API_BASE}/api/routine/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: suggestion.name, steps: suggestion.suggestedSteps })
    }),
    `Routine ${suggestion.name} saved.`
  );

  const toggleMemorySelection = (entryId) => {
    setSelectedMemoryIds((current) => (
      current.includes(entryId)
        ? current.filter((id) => id !== entryId)
        : [...current, entryId]
    ));
  };

  if (!open) {
    return null;
  }

  const voiceReady = Boolean(diagnostics?.voice?.ready);
  const offlineReady = Boolean(diagnostics?.offlineReadiness?.ready);
  const reliabilityState = diagnostics?.reliability?.state || 'unknown';
  const memory = diagnostics?.memory || {};
  const knowledge = diagnostics?.knowledge || {};
  const cache = diagnostics?.cache || {};
  const modelTier = diagnostics?.models?.profile?.machine?.tier || diagnostics?.models?.profile?.machine?.key || 'unknown';
  const geminiEnabled = Boolean(diagnostics?.localAiPolicy?.optionalGeminiFallback);
  const geminiRequested = Boolean(settings?.ai?.optionalGeminiFallbackRequested);
  const freeMemory = diagnostics?.system?.memory?.free;
  const totalMemory = diagnostics?.system?.memory?.total;
  const profileIdentity = memoryProfile?.identity || {};
  const visibleMemories = (memoryProfile?.memories || []).slice(0, 12);
  const allTasks = [...(tasks.active || []), ...(tasks.recent || [])]
    .filter((task, index, array) => task?.taskId && array.findIndex(item => item.taskId === task.taskId) === index)
    .slice(0, 8);
  const profileFacts = [
    profileIdentity.name ? `Name: ${profileIdentity.name}` : null,
    profileIdentity.creator ? `Creator: ${profileIdentity.creator}` : null,
    profileIdentity.favoriteCodingLanguage ? `Code: ${profileIdentity.favoriteCodingLanguage}` : null
  ].filter(Boolean);

  return (
    <div className="v2-control-backdrop">
      <section className="v2-control-panel" aria-label="SUNDAY V2 Control Center">
        <header className="v2-control-header">
          <div>
            <p className="v2-eyebrow">SUNDAY V2</p>
            <h2>Production Console</h2>
          </div>
          <div className="v2-actions">
            <button type="button" className="v2-ghost-btn" onClick={refresh} disabled={loading}>
              {loading ? 'Scanning...' : 'Refresh'}
            </button>
            <button type="button" className="v2-close-btn" onClick={onClose}>
              Close
            </button>
          </div>
        </header>

        {error && <div className="v2-error">{error}</div>}
        {notice && <div className="v2-notice">{notice}</div>}

        <div className="v2-grid">
          <article className="v2-card v2-card-wide">
            <div className="v2-card-title">Readiness</div>
            <div className="v2-readiness">
              <div className={`v2-orb ${statusClass(offlineReady)}`} />
              <div>
                <div className="v2-readiness-label">{offlineReady ? 'Offline core ready' : 'Needs attention'}</div>
                <div className="v2-muted">
                  Voice {voiceReady ? 'ready' : 'not ready'} · Gemini {geminiEnabled ? 'enabled' : 'off'} · Reliability {reliabilityState}
                </div>
              </div>
            </div>
            <button type="button" className="v2-ghost-btn compact card-action" onClick={runProductionChecks}>
              Run production checks
            </button>
          </article>

          <article className="v2-card">
            <div className="v2-card-title">Voice</div>
            <div className={`v2-status-pill ${statusClass(voiceReady)}`}>{voiceReady ? 'Kokoro ready' : 'Check voice stack'}</div>
            <div className="v2-muted">Kokoro primary · speed {settings?.voice?.speechSpeed || 1} · barge-in {settings?.voice?.bargeInEnabled === false ? 'off' : 'on'}</div>
          </article>

          <article className="v2-card">
            <div className="v2-card-title">Models</div>
            <div className="v2-metric">{modelTier}</div>
            <div className="v2-muted">{diagnostics?.models?.preloader?.preloadedCount || 0} models preloaded · M2 profile visible</div>
          </article>

          <article className="v2-card">
            <div className="v2-card-title">Memory</div>
            <div className="v2-metric">{formatNumber(memory.totalEntries)} entries</div>
            <div className="v2-muted">{formatNumber(memory.conversations)} conversations · {formatNumber(memory.taskRuns)} task runs</div>
          </article>

          <article className="v2-card">
            <div className="v2-card-title">Knowledge</div>
            <div className="v2-metric">{formatNumber(knowledge.documents)} docs</div>
            <div className="v2-muted">{formatNumber(knowledge.totalChars)} indexed chars</div>
          </article>

          <article className="v2-card">
            <div className="v2-card-title">Cache</div>
            <div className="v2-metric">{formatNumber(cache.response?.size)} responses</div>
            <div className="v2-muted">Query {formatNumber(cache.query?.size)} · Context {formatNumber(cache.context?.size)}</div>
            <button type="button" className="v2-ghost-btn compact card-action" onClick={clearCache}>
              Clear cache
            </button>
          </article>

          <article className="v2-card">
            <div className="v2-card-title">System</div>
            <div className="v2-metric">{diagnostics?.system?.arch || 'unknown'}</div>
            <div className="v2-muted">{formatBytes(freeMemory)} free of {formatBytes(totalMemory)}</div>
          </article>
        </div>

        <section className="v2-plugin-section">
          <div className="v2-section-heading">
            <h3>Cloud And Models</h3>
            <span>Gemini requested: {geminiRequested ? 'yes' : 'no'}</span>
          </div>
          <div className="v2-inline-actions">
            <button type="button" className="v2-ghost-btn compact" onClick={() => updateGeminiPreference(!geminiRequested)}>
              {geminiRequested ? 'Disable Gemini request' : 'Request Gemini fallback'}
            </button>
            <span className="v2-muted">Core routing, safety, memory, and local actions remain local-only.</span>
          </div>
          <div className="v2-profile-list">
            {(modelProfiles?.profiles || []).map((profile) => (
              <div className="v2-mini-panel" key={profile.machine.tier}>
                <strong>{profile.machine.tier.toUpperCase()}</strong>
                <span>{Object.entries(profile.selections || {}).map(([role, model]) => `${role}: ${model || 'none'}`).join(' · ')}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="v2-plugin-section">
          <div className="v2-section-heading">
            <h3>Plugins</h3>
            <span>{plugins.length} registered</span>
          </div>
          <div className="v2-plugin-list">
            {plugins.map((plugin) => (
              <div className="v2-plugin-row" key={plugin.id}>
                <div>
                  <div className="v2-plugin-name">{plugin.name} <span className={plugin.valid === false ? 'v2-bad' : 'v2-good'}>{plugin.valid === false ? 'needs fix' : 'valid'}</span></div>
                  <div className="v2-muted">{plugin.issues?.length ? plugin.issues.join(' · ') : plugin.diagnostics || plugin.routes?.join(', ')}</div>
                </div>
                <button type="button" className={`v2-toggle ${plugin.enabled ? 'enabled' : ''}`} onClick={() => togglePlugin(plugin)}>
                  {plugin.enabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
            ))}
          </div>
        </section>

        <section className="v2-memory-section">
          <div className="v2-section-heading">
            <h3>Memory Control</h3>
            <div className="v2-inline-actions">
              <button type="button" className="v2-ghost-btn compact" onClick={runMemoryHygiene}>Clean</button>
              <button type="button" className="v2-ghost-btn compact" onClick={mergeSelectedMemories}>Merge selected</button>
            </div>
          </div>
          <div className="v2-profile-strip">
            {profileFacts.length > 0 ? profileFacts.map((fact) => <span key={fact}>{fact}</span>) : <span>No profile facts saved yet.</span>}
          </div>
          <div className="v2-form-row">
            <input value={newPreference.key} onChange={(event) => setNewPreference({ ...newPreference, key: event.target.value })} placeholder="preference key" />
            <input value={newPreference.value} onChange={(event) => setNewPreference({ ...newPreference, value: event.target.value })} placeholder="value" />
            <button type="button" className="v2-mini-btn" onClick={savePreference}>Save</button>
          </div>
          <div className="v2-memory-list">
            {visibleMemories.map((entry) => (
              <div className="v2-memory-row" key={entry.id}>
                <label className="v2-select-box">
                  <input type="checkbox" checked={selectedMemoryIds.includes(entry.id)} onChange={() => toggleMemorySelection(entry.id)} />
                  <span />
                </label>
                <div>
                  <div className="v2-memory-content">{entry.content}</div>
                  <div className="v2-muted">{entry.category} · importance {entry.importance} · confidence {Math.round((entry.confidence || 0) * 100)}% {entry.stale ? '· stale' : ''}</div>
                </div>
                <div className="v2-memory-actions">
                  <button type="button" className="v2-mini-btn" onClick={() => setEditMemory(entry)}>Edit</button>
                  <button type="button" className={`v2-mini-btn ${entry.pinned ? 'active' : ''}`} onClick={() => pinMemory(entry)}>{entry.pinned ? 'Pinned' : 'Pin'}</button>
                  <button type="button" className="v2-mini-btn" onClick={() => markMemoryStale(entry)}>{entry.stale ? 'Restore' : 'Stale'}</button>
                  <button type="button" className="v2-mini-btn danger" onClick={() => deleteMemory(entry)}>Delete</button>
                </div>
              </div>
            ))}
            {visibleMemories.length === 0 && <div className="v2-muted">No active memory entries yet.</div>}
          </div>
          {editMemory && (
            <div className="v2-editor">
              <textarea value={editMemory.content || ''} onChange={(event) => setEditMemory({ ...editMemory, content: event.target.value })} />
              <div className="v2-form-row">
                <input value={editMemory.category || ''} onChange={(event) => setEditMemory({ ...editMemory, category: event.target.value })} />
                <input type="number" value={editMemory.importance || 50} onChange={(event) => setEditMemory({ ...editMemory, importance: event.target.value })} />
                <input type="number" step="0.05" value={editMemory.confidence || 0.8} onChange={(event) => setEditMemory({ ...editMemory, confidence: event.target.value })} />
              </div>
              <div className="v2-inline-actions">
                <button type="button" className="v2-mini-btn active" onClick={saveMemoryEdit}>Save edit</button>
                <button type="button" className="v2-mini-btn" onClick={() => setEditMemory(null)}>Cancel</button>
              </div>
            </div>
          )}
          <div className="v2-form-row">
            <input value={resetToken} onChange={(event) => setResetToken(event.target.value)} placeholder="type RESET_SUNDAY_MEMORY to reset personal memory" />
            <button type="button" className="v2-mini-btn danger" onClick={resetMemory}>Reset</button>
          </div>
        </section>

        <section className="v2-plugin-section">
          <div className="v2-section-heading">
            <h3>Knowledge, Screen, Browser</h3>
            <span>live validation</span>
          </div>
          <div className="v2-form-row">
            <input value={knowledgeForm.path} onChange={(event) => setKnowledgeForm({ ...knowledgeForm, path: event.target.value })} placeholder="/path/to/file-or-folder" />
            <button type="button" className="v2-mini-btn" onClick={importKnowledge}>Import</button>
          </div>
          <div className="v2-form-row">
            <input value={knowledgeForm.query} onChange={(event) => setKnowledgeForm({ ...knowledgeForm, query: event.target.value })} placeholder="knowledge query" />
            <button type="button" className="v2-mini-btn" onClick={queryKnowledge}>Query KB</button>
            <button type="button" className="v2-mini-btn" onClick={readScreen}>Read screen</button>
          </div>
          <textarea className="v2-code-input" value={browserSteps} onChange={(event) => setBrowserSteps(event.target.value)} />
          <button type="button" className="v2-ghost-btn compact" onClick={validateBrowserFlow}>Validate browser flow</button>
          {toolResult && <div className="v2-tool-result">{toolResult}</div>}
        </section>

        <section className="v2-plugin-section">
          <div className="v2-section-heading">
            <h3>Tasks And Routines</h3>
            <span>{routines.routines.length} routines</span>
          </div>
          <div className="v2-plugin-list">
            {allTasks.map((task) => (
              <div className="v2-plugin-row" key={task.taskId}>
                <div>
                  <div className="v2-plugin-name">{task.description || task.taskId}</div>
                  <div className="v2-muted">{task.agent || 'unknown'} · {task.status} · {task.updatedAt || task.createdAt}</div>
                </div>
                <div className="v2-inline-actions">
                  <button type="button" className="v2-mini-btn" onClick={() => recoverTask(task, 'resume')}>Resume</button>
                  <button type="button" className="v2-mini-btn" onClick={() => recoverTask(task, 'retry')}>Retry</button>
                  <button type="button" className="v2-mini-btn danger" onClick={() => recoverTask(task, 'cancel')}>Cancel</button>
                </div>
              </div>
            ))}
            {allTasks.length === 0 && <div className="v2-muted">No recoverable tasks yet.</div>}
            {routines.suggestions.map((suggestion) => (
              <div className="v2-plugin-row" key={suggestion.name}>
                <div>
                  <div className="v2-plugin-name">Suggested: {suggestion.description}</div>
                  <div className="v2-muted">Repeated {suggestion.count} times · can be saved as {suggestion.name}</div>
                </div>
                <button type="button" className="v2-mini-btn active" onClick={() => saveSuggestedRoutine(suggestion)}>Save routine</button>
              </div>
            ))}
          </div>
        </section>

        <section className="v2-flight-section">
          <div className="v2-section-heading">
            <h3>Voice Flight Recorder</h3>
            <span>{diagnostics?.reliability?.voiceFlightRecorder?.count || 0} events</span>
          </div>
          <div className="v2-flight-list">
            {(diagnostics?.reliability?.voiceFlightRecorder?.recent || []).slice(-5).reverse().map((entry) => (
              <div className="v2-flight-row" key={entry.id}>
                <span>{entry.finalTranscript || entry.transcript || entry.eventType || 'voice event'}</span>
                <span>{entry.error || (entry.firstAudioMs == null ? entry.eventType || 'n/a' : `${entry.firstAudioMs} ms`)}</span>
              </div>
            ))}
            {(diagnostics?.reliability?.voiceFlightRecorder?.recent || []).length === 0 && <div className="v2-muted">No voice events recorded yet.</div>}
          </div>
        </section>

        {productionChecks && (
          <section className="v2-flight-section">
            <div className="v2-section-heading">
              <h3>Latest Production Checks</h3>
              <span>{Object.keys(productionChecks).length} checks</span>
            </div>
            <div className="v2-flight-list">
              {Object.entries(productionChecks).map(([name, check]) => (
                <div className="v2-flight-row" key={name}>
                  <span>{name}</span>
                  <span className={check.success ? 'v2-good' : 'v2-bad'}>{check.success ? `${check.latencyMs} ms` : check.error}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </section>
    </div>
  );
};

export default V2ControlCenter;
