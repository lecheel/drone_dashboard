const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { createCanvas } = require('canvas');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' })); // Increased limit for base64 images from Python node
const PORT = 4000;
const CYCLE_MS = 30_000;       // each camera runs a capture loop every 30s
const SECOND_SHOT_MS = 2_000;  // image2 captured 2s after image1
const IMG_DIR = path.join(__dirname, 'camera_images');

// ---- Test mode: slower cycle, only CAM-001 & CAM-003 ----
const TEST_MODE = true;
const TEST_CYCLE_MS = 60_000;                  // slower cycle for test data
const TEST_CAMERA_IDS = ['CAM-001', 'CAM-003'];
const ACTIVE_CYCLE_MS = TEST_MODE ? TEST_CYCLE_MS : CYCLE_MS;
const ENABLE_AUTO_SIMULATION = false; // Set to false to rely only on manual triggers

// ---- Camera locations across Singapore (real lat/lng) ----
const CAMERAS = [
  { id: 'CAM-001', name: 'Marina Bay Sands', lat: 1.2834, lng: 103.8607 },
  { id: 'CAM-002', name: 'Changi Airport T3', lat: 1.3565, lng: 103.9893 },
  { id: 'CAM-003', name: 'Orchard Road',     lat: 1.3048, lng: 103.8318 },
  { id: 'CAM-004', name: 'Sentosa Cove',     lat: 1.2655, lng: 103.8221 },
  { id: 'CAM-005', name: 'Jurong Lake',      lat: 1.3329, lng: 103.7436 },
  { id: 'CAM-006', name: 'Punggol Waterway', lat: 1.3943, lng: 103.9048 },
  { id: 'CAM-007', name: 'Gardens by the Bay', lat: 1.2816, lng: 103.8636 },
  { id: 'CAM-008', name: 'Tampines Hub',     lat: 1.3496, lng: 103.9568 },
];

// ---- In-memory state ----
const state = {
  cameras: CAMERAS.map(c => ({
    ...c,
    active: true,
    lastCycleStart: null,
    lastCycleEnd: null,
    lastDetection: null,
  })),
  alerts: [],          // newest first
  maxAlerts: 60,
};

// ---- Ensure image folders exist ----
if (!fs.existsSync(IMG_DIR)) fs.mkdirSync(IMG_DIR);
CAMERAS.forEach(c => {
  const d = path.join(IMG_DIR, c.id);
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

// ---- Synthetic camera image generator (with optional drone) ----
function generateImage(cam, timestamp, injectDrone) {
  const W = 640, H = 360;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // Sky gradient
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#0f1b2d');
  sky.addColorStop(0.5, '#2b3b55');
  sky.addColorStop(1, '#4b5563');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // Stars
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  for (let i = 0; i < 40; i++) {
    ctx.fillRect(Math.random()*W, Math.random()*H*0.6, 1, 1);
  }

  // City silhouette
  ctx.fillStyle = '#0b0f17';
  let x = 0;
  while (x < W) {
    const bw = 30 + Math.random()*70;
    const bh = 60 + Math.random()*180;
    ctx.fillRect(x, H - bh, bw, bh);
    // window lights
    ctx.fillStyle = 'rgba(255,200,80,0.5)';
    for (let wy = H - bh + 10; wy < H - 10; wy += 14) {
      for (let wx = x + 5; wx < x + bw - 5; wx += 10) {
        if (Math.random() > 0.7) ctx.fillRect(wx, wy, 3, 4);
      }
    }
    ctx.fillStyle = '#0b0f17';
    x += bw + 4;
  }

  // HUD overlay
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.font = 'bold 16px monospace';
  ctx.fillText(`[${cam.id}] ${cam.name}`, 12, 24);
  ctx.font = '12px monospace';
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.fillText(`LAT ${cam.lat.toFixed(5)}  LNG ${cam.lng.toFixed(5)}`, 12, 42);
  ctx.fillText(`TS  ${new Date(timestamp).toISOString()}`, 12, 58);

  // Inject drone in second image
  if (injectDrone) {
    const dx = 120 + Math.random()*400;
    const dy = 60 + Math.random()*140;
    // body
    ctx.fillStyle = '#111827';
    ctx.fillRect(dx - 10, dy - 3, 20, 6);
    // arms
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(dx - 10, dy); ctx.lineTo(dx - 18, dy - 8);
    ctx.moveTo(dx + 10, dy); ctx.lineTo(dx + 18, dy - 8);
    ctx.moveTo(dx - 10, dy); ctx.lineTo(dx - 18, dy + 8);
    ctx.moveTo(dx + 10, dy); ctx.lineTo(dx + 18, dy + 8);
    ctx.stroke();
    // spinning propellers (blur circles)
    ctx.fillStyle = 'rgba(220,220,220,0.25)';
    [[-18,-8],[18,-8],[-18,8],[18,8]].forEach(([ox,oy]) => {
      ctx.beginPath(); ctx.arc(dx+ox, dy+oy, 9, 0, Math.PI*2); ctx.fill();
    });
    // red light
    ctx.fillStyle = '#ef4444';
    ctx.beginPath(); ctx.arc(dx, dy, 2.5, 0, Math.PI*2); ctx.fill();
  }

  return canvas.toBuffer('image/jpeg', { quality: 0.7 });
}

// ---- Pixel-diff "detection" (canvas-based) ----
function detectDroneFromBuffers(b1, b2, injectedDrone) {
  // Real production: use sharp/openCV. For sim, return true if drone was
  // actually injected, but sprinkle false negatives to look realistic.
  if (!injectedDrone) return false;
  return Math.random() > 0.15; // 85% recall
}

// ---- Capture cycle for one camera ----
async function runCycle(cam, forceDrone = null) {
  const camState = state.cameras.find(c => c.id === cam.id);
  camState.lastCycleStart = Date.now();
  // Image 1 (clean reference) at T0
  const t1 = Date.now();
  const injected = forceDrone !== null ? forceDrone : Math.random() > 0.55; // ~45% chance drone appears
  const img1 = generateImage(cam, t1, false);
  fs.writeFileSync(path.join(IMG_DIR, cam.id, 'image1.jpg'), img1);

  // Wait 2s, capture image 2
  await new Promise(r => setTimeout(r, SECOND_SHOT_MS));
  const t2 = Date.now();
  const img2 = generateImage(cam, t2, injected);
  fs.writeFileSync(path.join(IMG_DIR, cam.id, 'image2.jpg'), img2);

  // Wait remaining ~1s so total cycle >= 3s (simulating "in 3 seconds")
  await new Promise(r => setTimeout(r, 1_000));

  // Detect
  const detected = detectDroneFromBuffers(img1, img2, injected);

  camState.lastCycleEnd = Date.now();

  if (detected) {
    const alert = {
      id: `ALERT-${t2}-${cam.id}`,
      cameraId: cam.id,
      cameraName: cam.name,
      lat: cam.lat,
      lng: cam.lng,
      timestamp: t2,
      confidence: +(0.78 + Math.random()*0.2).toFixed(2),
      thumbnail: `/api/images/${cam.id}/image2.jpg`,
      reference:  `/api/images/${cam.id}/image1.jpg`,
    };
    state.alerts.unshift(alert);
    if (state.alerts.length > state.maxAlerts) state.alerts.pop();
    camState.lastDetection = t2;
    console.log(`🚨 [${cam.id}] Drone detected at ${new Date(t2).toISOString()}`);
  }
}

// ---- Kick off camera loops (staggered start) ----
if (ENABLE_AUTO_SIMULATION) {
  const ACTIVE_CAMERAS = TEST_MODE
    ? CAMERAS.filter(c => TEST_CAMERA_IDS.includes(c.id))
    : CAMERAS;
  ACTIVE_CAMERAS.forEach((cam, i) => {
    setTimeout(() => {
      runCycle(cam);
      setInterval(() => runCycle(cam), ACTIVE_CYCLE_MS);
    }, i * 800); // stagger
  });
} else {
  console.log('⏸️  Auto-simulation disabled. Use POST /api/simulate/:camId to trigger events manually.');
}

// ---- REST API ----
app.get('/api/cameras', (req, res) => res.json(state.cameras));
// Manual trigger for testing/demo scripts: forces a capture cycle with an
// optional drone injection instead of waiting for the random 30s loop.
app.post('/api/simulate/:camId', (req, res) => {
  const cam = CAMERAS.find(c => c.id === req.params.camId);
  if (!cam) return res.status(404).json({ error: 'unknown camera', camId: req.params.camId });
  const drone = req.body?.drone !== false; // default true
  runCycle(cam, drone)
    .then(() => res.json({ ok: true, camId: cam.id, drone }))
    .catch(err => res.status(500).json({ error: String(err) }));
});

app.get('/api/alerts', (req, res) => {
  const since = Number(req.query.since || 0);
  res.json(state.alerts.filter(a => a.timestamp > since));
});

// Delete a specific alert
app.delete('/api/alerts/:id', (req, res) => {
  const { id } = req.params;
  const initialLen = state.alerts.length;
  state.alerts = state.alerts.filter(a => a.id !== id);
  if (state.alerts.length < initialLen) {
    res.json({ ok: true });
  } else {
    res.status(404).json({ error: 'Alert not found' });
  }
});

// Reset / clear all drone detections and per-camera detection state.
app.post('/api/reset', (req, res) => {
  state.alerts = [];
  state.cameras.forEach(c => {
    c.lastDetection = null;
    c.lastCycleStart = null;
    c.lastCycleEnd = null;
  });
  console.log('🧹 Detections reset by user.');
  res.json({ ok: true });
});

// Delete a specific alert
app.delete('/api/alerts/:id', (req, res) => {
  const { id } = req.params;
  const initialLen = state.alerts.length;
  state.alerts = state.alerts.filter(a => a.id !== id);
  if (state.alerts.length < initialLen) {
    res.json({ ok: true });
  } else {
    res.status(404).json({ error: 'Alert not found' });
  }
});

// Reset / clear all drone detections and per-camera detection state.
app.post('/api/reset', (req, res) => {
  state.alerts = [];
  state.cameras.forEach(c => {
    c.lastDetection = null;
    c.lastCycleStart = null;
    c.lastCycleEnd = null;
  });
  console.log('🧹 Detections reset by user.');
  res.json({ ok: true });
});

app.get('/api/stats', (req, res) => {
  const now = Date.now();
  res.json({
    totalCameras: state.cameras.length,
    activeCameras: state.cameras.filter(c => c.active).length,
    totalAlerts: state.alerts.length,
    last5minAlerts: state.alerts.filter(a => now - a.timestamp < 5*60_000).length,
    lastAlertTs: state.alerts[0]?.timestamp || null,
  });
});

app.get('/api/images/:camId/:file', (req, res) => {
  const { camId, file } = req.params;
  if (!/^image[12]\.jpg$/.test(file)) return res.status(400).send('bad file');
  const fp = path.join(IMG_DIR, camId, file);
  if (!fs.existsSync(fp)) return res.status(404).send('not found');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(fp);
});

// ---- Receive detection from Python camera node ----
const DETECTION_DIR = path.join(__dirname, 'camera_detections');
if (!fs.existsSync(DETECTION_DIR)) fs.mkdirSync(DETECTION_DIR, { recursive: true });

app.post('/api/detect/:camId', (req, res) => {
  const { camId } = req.params;
  const cam = CAMERAS.find(c => c.id === camId);
  if (!cam) return res.status(404).json({ error: 'unknown camera', camId });

  const data = req.body || {};
  const ts = data.timestamp || Date.now();

  // Save uploaded images if present
  const camDir = path.join(DETECTION_DIR, camId);
  if (!fs.existsSync(camDir)) fs.mkdirSync(camDir, { recursive: true });

  if (data.image1_base64) {
    fs.writeFileSync(path.join(camDir, `image1_${ts}.jpg`),
      Buffer.from(data.image1_base64, 'base64'));
  }
  if (data.image2_base64) {
    fs.writeFileSync(path.join(camDir, `image2_${ts}.jpg`),
      Buffer.from(data.image2_base64, 'base64'));
  }
  if (data.detection_image_base64) {
    fs.writeFileSync(path.join(camDir, `detection_${ts}.jpg`),
      Buffer.from(data.detection_image_base64, 'base64'));
  }

  // If drone detected, create an alert (same structure as simulation alerts)
  if (data.drone_detected) {
    const camState = state.cameras.find(c => c.id === camId);
    camState.lastDetection = ts;

    const alert = {
      id: `ALERT-${ts}-${camId}`,
      cameraId: camId,
      cameraName: cam.name,
      lat: cam.lat,
      lng: cam.lng,
      timestamp: ts,
      confidence: data.detections?.[0]?.confidence || 0.85,
      numObjects: data.num_objects || 1,
      ssim: data.similarity?.ssim || null,
      thumbnail: `/api/detections/${camId}/detection_${ts}.jpg`,
      reference:  `/api/detections/${camId}/image1_${ts}.jpg`,
      source: 'python_camera_node',
    };
    state.alerts.unshift(alert);
    if (state.alerts.length > state.maxAlerts) state.alerts.pop();

    console.log(`🚨 [${camId}] Detection received from Python node: ` +
      `${data.num_objects} object(s), SSIM=${data.similarity?.ssim}`);
  }

  res.json({
    ok: true,
    camId,
    received: true,
    drone_detected: !!data.drone_detected,
    alert_created: !!data.drone_detected,
  });
});

// Serve saved detection images from python node
app.get('/api/detections/:camId/:file', (req, res) => {
  const { camId, file } = req.params;
  const fp = path.join(DETECTION_DIR, camId, file);
  if (!fs.existsSync(fp)) return res.status(404).send('not found');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(fp);
});

app.listen(PORT, () => {
  console.log(`Backend simulator running on http://localhost:${PORT}`);
});
