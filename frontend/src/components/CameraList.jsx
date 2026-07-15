import React from 'react';

export default function CameraList({ cameras, selectedCam, onSelect }) {
  return (
    <div className="panel">
      <h2>Camera Sources</h2>
      <ul className="cam-list">
        {cameras.map(c => {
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
    </div>
  );
}
