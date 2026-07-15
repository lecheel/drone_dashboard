import React, { useEffect, useMemo } from 'react';
import { MapContainer, TileLayer, Marker, Popup, CircleMarker, useMap } from 'react-leaflet';
import L from 'leaflet';

const ONE_MAP_URL = 'https://www.onemap.gov.sg/maps/tiles/Default/{z}/{x}/{y}.png';
const SG_CENTER = [1.3521, 103.8198];

function makeCameraIcon(hasRecentAlert) {
  const color = hasRecentAlert ? '#ef4444' : '#22c55e';
  return L.divIcon({
    className: 'cam-marker',
    html: `
      <div style="
        width:22px;height:22px;border-radius:50%;
        background:${color};border:3px solid #fff;
        box-shadow:0 0 0 2px ${color}55, 0 2px 6px rgba(0,0,0,.4);
        display:flex;align-items:center;justify-content:center;
        font-size:11px;color:#fff;">🎥</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

function RecentAlertPulse({ alert }) {
  return (
    <CircleMarker
      center={[alert.lat, alert.lng]}
      radius={14}
      pathOptions={{ color: '#ef4444', weight: 2, fillColor: '#ef4444', fillOpacity: 0.25 }}
    />
  );
}

function InvalidateOnMount() {
  const map = useMap();
  useEffect(() => {
    const t = setTimeout(() => map.invalidateSize(), 100);
    const onResize = () => map.invalidateSize();
    window.addEventListener('resize', onResize);
    return () => { clearTimeout(t); window.removeEventListener('resize', onResize); };
  }, [map]);
  return null;
}
function latestAlertFor(alerts, camId) {
  return alerts.find(a => a.cameraId === camId) || null;
}
export default function MapView({ cameras, alerts, selectedCam, onSelect, onOpenDetails }) {
  const recentAlertCams = useMemo(() => {
    const now = Date.now();
    const set = new Set();
    alerts.filter(a => now - a.timestamp < 60_000).forEach(a => set.add(a.cameraId));
    return set;
  }, [alerts]);

  return (
    <MapContainer
      center={SG_CENTER}
      zoom={12}
      style={{ height: '100%', width: '100%', background: '#0b1424' }}
      scrollWheelZoom
    >
      <TileLayer
        url={ONE_MAP_URL}
        attribution='&copy; <a href="https://www.onemap.gov.sg/">OneMap</a> & contributors'
        maxZoom={19}
      />

      {alerts.slice(0, 6).map(a => <RecentAlertPulse key={a.id} alert={a} />)}

      {cameras.map(cam => (
        <Marker
          key={cam.id}
          position={[cam.lat, cam.lng]}
          icon={makeCameraIcon(recentAlertCams.has(cam.id))}
          eventHandlers={{ click: () => onSelect(cam.id) }}
        >
          <Popup>
            <div className="popup">
              <strong>{cam.id}</strong> · {cam.name}<br/>
              <small>{cam.lat.toFixed(5)}, {cam.lng.toFixed(5)}</small><br/>
              <em>Status:</em> {cam.active ? '🟢 Active' : '🔴 Offline'}<br/>
              <em>Last cycle:</em> {cam.lastCycleEnd ? new Date(cam.lastCycleEnd).toLocaleTimeString() : '—'}<br/>
              <em>Last detection:</em> {cam.lastDetection ? new Date(cam.lastDetection).toLocaleTimeString() : 'None'}
              {cam.lastDetection && onOpenDetails && (
                <div style={{ marginTop: 8 }}>
                  <button
                    className="popup-btn"
                    onClick={() => {
                      const a = latestAlertFor(alerts, cam.id);
                      if (a) onOpenDetails(a);
                    }}
                  >
                    View Alert Details
                  </button>
                </div>
              )}
            </div>
          </Popup>
        </Marker>
      ))}

      <InvalidateOnMount />
      {selectedCam && <FlyTo cameras={cameras} camId={selectedCam} />}
    </MapContainer>
  );
}

function FlyTo({ cameras, camId }) {
  const map = useMap();
  useEffect(() => {
    const cam = cameras.find(c => c.id === camId);
    // Pan to the camera without changing zoom level — selecting a marker
    // should center it, not force a zoom-in.
    if (cam) map.panTo([cam.lat, cam.lng], { animate: true, duration: 0.6 });
  }, [camId]);
  return null;
}
