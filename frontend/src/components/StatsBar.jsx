import React from 'react';

export default function StatsBar({ stats }) {
  if (!stats) return <div className="stats">Loading…</div>;
  const cards = [
    { label: 'Active Cameras', value: `${stats.activeCameras}/${stats.totalCameras}`, accent: 'green' },
    { label: 'Total Alerts',   value: stats.totalAlerts, accent: 'red' },
    { label: 'Alerts (5 min)', value: stats.last5minAlerts, accent: 'amber' },
    { label: 'Last Alert',     value: stats.lastAlertTs ? new Date(stats.lastAlertTs).toLocaleTimeString() : '—', accent: 'blue' },
  ];
  return (
    <div className="stats">
      {cards.map(c => (
        <div key={c.label} className={`stat-card ${c.accent}`}>
          <span className="stat-value">{c.value}</span>
          <span className="stat-label">{c.label}</span>
        </div>
      ))}
    </div>
  );
}
