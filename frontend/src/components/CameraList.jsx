import React, { useState, useMemo } from 'react';
export default function CameraList({ cameras, selectedCam, onSelect, onRandomTrigger }) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return cameras;
    return cameras.filter(c =>
      c.id.toLowerCase().includes(q) || c.name.toLowerCase().includes(q)
    );
  }, [cameras, query]);
  return (
    <div className="panel">
      <h2>Camera Sources</h2>
      <div className="search-box">
        <span className="search-icon">🔎</span>
        <input
          type="text"
          placeholder="Search by ID or location…"
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
        {query && (
          <button className="search-clear" onClick={() => setQuery('')} aria-label="Clear search">✕</button>
        )}
      </div>
      {filtered.length === 0 && <p className="empty">No cameras match “{query}”.</p>}
      <ul className="cam-list">
        {filtered.map(c => {
          const active = c.active;
          const recent = c.lastDetection && Date.now() - c.lastDetection < 60_000;
          return (
            <li
              key={c.id}
              className={selectedCam === c.id ? 'selected' : ''}
              onClick={() => onSelect(c.id)}
            >
              <span className={`dot ${active ? 'on' : 'off'} ${recent ? 'pulse' : ''}`} />
              <div>
                <strong>{c.id}</strong>
                <small>{c.name}</small>
              </div>
              <span className="cam-ts">
                {c.lastCycleEnd ? new Date(c.lastCycleEnd).toLocaleTimeString() : '—'}
              </span>
            </li>
          );
        })}
        </ul>
        {onRandomTrigger && (
          <button className="trigger-btn" onClick={onRandomTrigger}>
            ⚡ Trigger Random Drone Event
          </button>
        )}
    </div>
  );
}
