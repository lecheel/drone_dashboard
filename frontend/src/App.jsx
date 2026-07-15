import React, { useEffect, useState, useRef } from 'react';
import MapView from './components/MapView';
import StatsBar from './components/StatsBar';
import CameraList from './components/CameraList';
import AlertFeed from './components/AlertFeed';
import AlertDetailModal from './components/AlertDetailModal';
const API = 'http://localhost:4000';
export default function App() {
  const [cameras, setCameras] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [stats, setStats] = useState(null);
  const lastTsRef = useRef(0);
  const [selectedCam, setSelectedCam] = useState(null);
  const [detailAlert, setDetailAlert] = useState(null);

  const handleReset = async () => {
    if (!window.confirm('Clear all drone detections?')) return;
    try {
      await fetch(`${API}/api/reset`, { method: 'POST' });
      setAlerts([]);
      setDetailAlert(null);
      lastTsRef.current = 0;
    } catch (e) { console.error(e); }
  };

  const handleDeleteAlert = async (id) => {
    try {
      await fetch(`${API}/api/alerts/${id}`, { method: 'DELETE' });
      setAlerts(prev => prev.filter(a => a.id !== id));
      if (detailAlert?.id === id) setDetailAlert(null);
    } catch (e) { console.error(e); }
  };

  const handleRandomTrigger = () => {
    if (cameras.length === 0) return;
    const randomCam = cameras[Math.floor(Math.random() * cameras.length)];
    setSelectedCam(randomCam.id);
    // Fire and forget so the UI doesn't wait for the 3s capture cycle
    fetch(`${API}/api/simulate/${randomCam.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ drone: true })
    }).catch(e => console.error(e));
  };

  // Poll cameras + stats
  useEffect(() => {
    const tick = async () => {
      try {
        const [c, s] = await Promise.all([
          fetch(`${API}/api/cameras`).then(r => r.json()),
          fetch(`${API}/api/stats`).then(r => r.json()),
        ]);
        setCameras(c);
        setStats(s);
      } catch (e) { console.error(e); }
    };
    tick();
    const id = setInterval(tick, 2000);
    return () => clearInterval(id);
  }, []);

  // Poll alerts (incremental)
  useEffect(() => {
    const tick = async () => {
      try {
        const a = await fetch(`${API}/api/alerts?since=${lastTsRef.current}`).then(r => r.json());
        if (a.length) {
          setAlerts(prev => [...a, ...prev].slice(0, 60));
          lastTsRef.current = a[0].timestamp;
        }
      } catch (e) { console.error(e); }
    };
    tick();
    const id = setInterval(tick, 2000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">🛰</span>
          <div>
            <h1>SkyWatch SG</h1>
            <p>Drone Detection & Surveillance · OneMap Singapore</p>
          </div>
        </div>
        <div className="topbar-right">
          <StatsBar stats={stats} />
          <button className="reset-btn" onClick={handleReset} title="Clear all drone detections">
            ⟲ Reset
          </button>
        </div>
      </header>

      <main className="grid">
        <section className="map-panel">
          <MapView
            cameras={cameras}
            alerts={alerts}
            selectedCam={selectedCam}
            onSelect={setSelectedCam}
            onOpenDetails={setDetailAlert}
          />
        </section>
        <aside className="side">
          <CameraList
            cameras={cameras}
            selectedCam={selectedCam}
            onSelect={setSelectedCam}
            onRandomTrigger={handleRandomTrigger}
          />
          <AlertFeed alerts={alerts} onOpenDetails={setDetailAlert} onDelete={handleDeleteAlert} />
        </aside>
      </main>
      <AlertDetailModal
        alert={detailAlert}
        cameras={cameras}
        onClose={() => setDetailAlert(null)}
        onLocate={setSelectedCam}
      />
    </div>
  );
}
