import React, { useState } from 'react';

function timeAgo(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m/60)}h ago`;
}

export default function AlertFeed({ alerts, onOpenDetails, onDelete }) {
  const [open, setOpen] = useState(null);

  return (
    <div className="panel alerts">
      <h2>Drone Detections {alerts.length > 0 && <span className="badge">{alerts.length}</span>}</h2>
      {alerts.length === 0 && <p className="empty">No detections yet. Simulator running…</p>}
      <ul className="alert-list">
        {alerts.map(a => (
          <li key={a.id} className="alert-item">
            <img className="thumb" src={`http://localhost:4000${a.thumbnail}`} alt="drone frame" />
            <div className="alert-meta">
              <div className="alert-title">
                🚨 {a.cameraId} · {a.cameraName}
              </div>
              <div className="alert-sub">
                {timeAgo(a.timestamp)} · conf {(a.confidence*100).toFixed(0)}%
              </div>
              <div className="alert-sub mono">
                {a.lat.toFixed(5)}, {a.lng.toFixed(5)}
              </div>
              <div className="alert-btn-row">
                <button className="cmp-btn" onClick={() => setOpen(open === a.id ? null : a.id)}>
                  {open === a.id ? 'Hide reference' : 'Compare frames'}
                </button>
                {onOpenDetails && (
                  <button className="cmp-btn details-btn" onClick={() => onOpenDetails(a)}>
                    Details →
                  </button>
                )}
                {onDelete && (
                  <button className="cmp-btn delete-btn" onClick={() => onDelete(a.id)}>
                    🗑 Delete
                  </button>
                )}
              </div>
            </div>
            {open === a.id && (
              <div className="compare">
                <figure>
                  <img src={`http://localhost:4000${a.reference}`} alt="ref" />
                  <figcaption>T0 (reference)</figcaption>
                </figure>
                <figure>
                  <img src={`http://localhost:4000${a.thumbnail}`} alt="alert" />
                  <figcaption>T+2s (drone)</figcaption>
                </figure>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
