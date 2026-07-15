// frontend/src/components/AlertDetailModal.jsx (replace entire file contents)
import React from 'react';

function timeAgo(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ago`;
}

export default function AlertDetailModal({ alert, cameras, onClose, onLocate }) {
  if (!alert) return null;
  const cam = cameras.find(c => c.id === alert.cameraId);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>🚨 {alert.cameraId} · {alert.cameraName}</h2>
            <p className="modal-sub">
              {new Date(alert.timestamp).toLocaleString()} · {timeAgo(alert.timestamp)}
            </p>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="modal-images">
          <figure>
            <img src={`http://localhost:4000${alert.reference}`} alt="reference frame" />
            <figcaption>T0 · Reference</figcaption>
          </figure>
          <figure>
            <img src={`http://localhost:4000${alert.thumbnail}`} alt="detection frame" />
            <figcaption>T+2s · Drone detected</figcaption>
          </figure>
        </div>

        <div className="modal-grid">
          <div className="modal-stat">
            <span className="modal-stat-label">Confidence</span>
            <div className="conf-bar">
              <div className="conf-fill" style={{ width: `${Math.round(alert.confidence * 100)}%` }} />
            </div>
            <span className="modal-stat-value">{(alert.confidence * 100).toFixed(0)}%</span>
          </div>

          <div className="modal-stat">
            <span className="modal-stat-label">Coordinates</span>
            <span className="modal-stat-value mono">{alert.lat.toFixed(5)}, {alert.lng.toFixed(5)}</span>
          </div>

          <div className="modal-stat">
            <span className="modal-stat-label">Alert ID</span>
            <span className="modal-stat-value mono">{alert.id}</span>
          </div>

          <div className="modal-stat">
            <span className="modal-stat-label">Camera status</span>
            <span className="modal-stat-value">{cam?.active ? '🟢 Active' : '🔴 Offline'}</span>
          </div>

          <div className="modal-stat">
            <span className="modal-stat-label">Last cycle end</span>
            <span className="modal-stat-value">
              {cam?.lastCycleEnd ? new Date(cam.lastCycleEnd).toLocaleTimeString() : '—'}
            </span>
          </div>
        </div>

        <div className="modal-actions">
          
            className="modal-link"
            href={`https://www.google.com/maps?q=${alert.lat},${alert.lng}`}
            target="_blank"
            rel="noreferrer"
          >
            Open in Google Maps ↗

          {onLocate && (
            <button
              className="modal-btn"
              onClick={() => { onLocate(alert.cameraId); onClose(); }}
            >
              Locate camera on map
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
