```
┌──────────────────────────────────────────────────────┐
│                  PYTHON CAMERA NODE                  │
├──────────────────────────────────────────────────────┤
│                                                      │
│  1. CAPTURE t1 (reference image)                     │
│     └─ SyntheticCamera or Real Webcam                │
│                                                      │
│  2. WAIT 2 seconds                                   │
│                                                      │
│  3. CAPTURE t2 (current image)                       │
│                                                      │
│  4. SIMILARITY CHECK                                 │
│     ├─ SSIM (Structural Similarity Index)            │
│     └─ MSE  (Mean Squared Error)                     │
│                                                      │
│  5. MOVING OBJECT DETECTION                          │
│     ├─ Grayscale conversion                          │
│     ├─ Gaussian blur (noise reduction)               │
│     ├─ Absolute difference |t1 - t2|                 │
│     ├─ Threshold + dilate                            │
│     ├─ Contour detection                             │
│     └─ Filter by area + aspect ratio (drone-like)    │
│                                                      │
│  6. IF DRONE DETECTED:                               │
│     ├─ Draw bounding boxes on image                  │
│     ├─ POST /api/detect/CAM-001 (image + metadata)   │
│     └─ POST /api/simulate/CAM-001 (dashboard alert)  │
│                                                      │
│  7. WAIT for next cycle (30s)                        │
│                                                      │
└──────────────────────────────────────────────────────┘
                         │
                         ▼
┌──────────────────────────────────────────────────────┐
│                   NODE.JS SERVER                     │
├──────────────────────────────────────────────────────┤
│                                                      │
│  POST /api/detect/:camId                             │
│    ├─ Save base64 images to /camera_detections/      │
│    ├─ Create alert in state.alerts                   │
│    └─ Dashboard shows alert immediately              │
│                                                      │
│  POST /api/simulate/:camId  (existing)               │
│    └─ Triggers server-side image generation          │
│                                                      │
│  GET  /api/alerts           → list all alerts        │
│  GET  /api/cameras          → camera status          │
│  GET  /api/detections/:camId/:file → saved images    │
│                                                      │
└──────────────────────────────────────────────────────┘
```
```
# Terminal 1: Start the backend server
cd /opt/ai/gh/drone_dashboard/backend
node server.js

# Terminal 2: Run the Python camera node (synthetic mode)
python camera_node.py

# Or: single test cycle with drone injected
python camera_node.py --single

# Or: use real webcam
python camera_node.py --real --camera-id CAM-001

# Or: custom server + interval
python camera_node.py --server http://192.168.1.100:4000 --interval 15

python camera_node.py --file image1.png image2.png
```
