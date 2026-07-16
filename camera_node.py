#!/usr/bin/env python3
"""
Camera Node - Drone Detection System
====================================
Captures two images (t1, t2), checks similarity, detects moving objects
(drones), and sends detection results + images to server via REST API.
"""

import os
import sys
import time
import json
import base64
import logging
import argparse
import cv2
import numpy as np
import requests
from datetime import datetime
from typing import Optional, Tuple, Dict, Any, List

# ==================== Configuration ====================
SERVER_URL = "http://localhost:4000"
CAMERA_ID = "CAM-001"
CAMERA_NAME = "Marina Bay Sands"
CAPTURE_INTERVAL = 30          # seconds between full cycles
SECOND_SHOT_DELAY = 2          # seconds between t1 and t2
SIMULATION_MODE = True         # True=synthetic camera, False=real webcam
WEBCAM_INDEX = 0               # camera index for real webcam

# Detection thresholds
SSIM_SIMILAR_THRESHOLD = 0.95  # above = "no change"
DIFF_PIXEL_THRESHOLD = 25      # pixel intensity diff to count as "changed"
MIN_CONTOUR_AREA = 50          # ignore tiny noise
MAX_CONTOUR_AREA = 8000        # ignore huge changes (lighting, etc.)
DRONE_ASPECT_RANGE = (0.4, 2.5)  # w/h ratio for drone-like shapes
MIN_DIFF_RATIO = 0.001         # min fraction of changed pixels to flag

IMG_WIDTH = 640
IMG_HEIGHT = 360

# Logging setup
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s [%(levelname)s] %(message)s',
    datefmt='%H:%M:%S'
)
log = logging.getLogger("CameraNode")


# ==================== Synthetic Camera ====================
class SyntheticCamera:
    """Generates synthetic night-city frames with optional drone injection."""

    def __init__(self, width: int = IMG_WIDTH, height: int = IMG_HEIGHT):
        self.width = width
        self.height = height
        # Fixed background seed so t1/t2 share the same scene
        self.bg_seed = np.random.randint(0, 10000)

    def _build_background(self) -> np.ndarray:
        """Build the static background (sky + city silhouette)."""
        rng = np.random.RandomState(self.bg_seed)
        img = np.zeros((self.height, self.width, 3), dtype=np.uint8)

        # Sky gradient
        for y in range(self.height):
            ratio = y / self.height
            if ratio < 0.5:
                t = ratio / 0.5
                img[y] = [
                    int(15 + (43 - 15) * t),
                    int(27 + (59 - 27) * t),
                    int(45 + (85 - 45) * t),
                ]
            else:
                t = (ratio - 0.5) / 0.5
                img[y] = [
                    int(43 + (75 - 43) * t),
                    int(59 + (85 - 59) * t),
                    int(85 + (99 - 85) * t),
                ]

        # Stars
        for _ in range(40):
            sx = rng.randint(0, self.width)
            sy = rng.randint(0, int(self.height * 0.6))
            img[sy, sx] = [255, 255, 255]

        # City silhouette + window lights
        x = 0
        while x < self.width:
            bw = rng.randint(30, 100)
            bh = rng.randint(60, 240)
            by = self.height - bh
            img[by:self.height, x:x + bw] = [11, 15, 23]
            for wy in range(by + 10, self.height - 10, 14):
                for wx in range(x + 5, x + bw - 5, 10):
                    if rng.random() > 0.7:
                        img[wy:wy + 4, wx:wx + 3] = [80, 200, 255]
            x += bw + 4
        return img

    def capture(self, inject_drone: bool = False) -> np.ndarray:
        """Capture a frame. If inject_drone=True, draw a small drone."""
        img = self._build_background().copy()

        # HUD overlay
        cv2.putText(img, f"[{CAMERA_ID}] {CAMERA_NAME}", (12, 24),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1)
        cv2.putText(img, f"TS {datetime.now().isoformat()}", (12, 58),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.35, (180, 180, 180), 1)

        if inject_drone:
            rng = np.random.RandomState(None)  # truly random drone position
            dx = rng.randint(120, 520)
            dy = rng.randint(60, 200)
            # Body
            cv2.rectangle(img, (dx - 10, dy - 3), (dx + 10, dy + 3),
                          (17, 24, 39), -1)
            # Arms + propeller blur
            for ox, oy in [(-18, -8), (18, -8), (-18, 8), (18, 8)]:
                cv2.line(img, (dx, dy), (dx + ox, dy + oy), (17, 24, 39), 2)
                cv2.circle(img, (dx + ox, dy + oy), 9, (180, 180, 180), -1)
            # Red indicator light
            cv2.circle(img, (dx, dy), 3, (68, 68, 239), -1)

        return img


# ==================== Real Webcam ====================
class RealCamera:
    """Real webcam capture wrapper."""

    def __init__(self, camera_index: int = WEBCAM_INDEX):
        self.cap = cv2.VideoCapture(camera_index)
        if not self.cap.isOpened():
            raise RuntimeError(f"Cannot open webcam at index {camera_index}")
        self.cap.set(cv2.CAP_PROP_FRAME_WIDTH, IMG_WIDTH)
        self.cap.set(cv2.CAP_PROP_FRAME_HEIGHT, IMG_HEIGHT)

    def capture(self) -> np.ndarray:
        ret, frame = self.cap.read()
        if not ret:
            raise RuntimeError("Failed to read frame from webcam")
        return frame

    def release(self):
        if self.cap.isOpened():
            self.cap.release()


# ==================== Similarity & Detection ====================
def compute_ssim(img1: np.ndarray, img2: np.ndarray) -> float:
    """
    Compute Structural Similarity Index (SSIM) between two BGR images.
    Returns float in [-1, 1]; closer to 1 = more similar.
    """
    g1 = cv2.cvtColor(img1, cv2.COLOR_BGR2GRAY).astype(np.float64)
    g2 = cv2.cvtColor(img2, cv2.COLOR_BGR2GRAY).astype(np.float64)

    c1 = (0.01 * 255) ** 2
    c2 = (0.03 * 255) ** 2

    mu1, mu2 = g1.mean(), g2.mean()
    sigma1_sq = g1.var()
    sigma2_sq = g2.var()
    sigma12 = ((g1 - mu1) * (g2 - mu2)).mean()

    numerator = (2 * mu1 * mu2 + c1) * (2 * sigma12 + c2)
    denominator = (mu1 ** 2 + mu2 ** 2 + c1) * (sigma1_sq + sigma2_sq + c2)
    ssim = numerator / denominator if denominator != 0 else 0.0
    return float(ssim)


def compute_mse(img1: np.ndarray, img2: np.ndarray) -> float:
    """Mean Squared Error between two images."""
    return float(np.mean((img1.astype(np.float64) - img2.astype(np.float64)) ** 2))


def detect_moving_objects(img1: np.ndarray, img2: np.ndarray) -> Dict[str, Any]:
    """
    Detect moving objects between two frames using frame differencing.
    Filters contours by area and aspect ratio to find drone-like shapes.
    """
    g1 = cv2.cvtColor(img1, cv2.COLOR_BGR2GRAY)
    g2 = cv2.cvtColor(img2, cv2.COLOR_BGR2GRAY)

    # Blur to reduce sensor noise
    g1_blur = cv2.GaussianBlur(g1, (5, 5), 0)
    g2_blur = cv2.GaussianBlur(g2, (5, 5), 0)

    # Absolute difference
    diff = cv2.absdiff(g1_blur, g2_blur)

    # Threshold
    _, thresh = cv2.threshold(diff, DIFF_PIXEL_THRESHOLD, 255, cv2.THRESH_BINARY)

    # Dilate to merge nearby blobs
    kernel = np.ones((5, 5), np.uint8)
    thresh = cv2.dilate(thresh, kernel, iterations=2)

    # Contours
    contours, _ = cv2.findContours(thresh, cv2.RETR_EXTERNAL,
                                   cv2.CHAIN_APPROX_SIMPLE)

    detections: List[Dict] = []
    for contour in contours:
        area = cv2.contourArea(contour)
        if not (MIN_CONTOUR_AREA < area < MAX_CONTOUR_AREA):
            continue

        x, y, w, h = cv2.boundingRect(contour)
        aspect_ratio = w / h if h > 0 else 0

        if not (DRONE_ASPECT_RANGE[0] <= aspect_ratio <= DRONE_ASPECT_RANGE[1]):
            continue

        # Confidence heuristic: normalized area + diff intensity
        local_diff = diff[y:y + h, x:x + w].mean() / 255.0
        confidence = min(1.0, (area / MAX_CONTOUR_AREA) * 0.5 + local_diff * 0.5)

        detections.append({
            'bbox': [int(x), int(y), int(w), int(h)],
            'area': float(area),
            'aspect_ratio': round(float(aspect_ratio), 3),
            'centroid': [int(x + w / 2), int(y + h / 2)],
            'confidence': round(float(confidence), 3),
            'diff_intensity': round(float(local_diff), 3),
        })

    # Sort by confidence descending
    detections.sort(key=lambda d: d['confidence'], reverse=True)

    changed_pixels = int(np.count_nonzero(thresh))
    total_pixels = thresh.size
    diff_ratio = changed_pixels / total_pixels

    return {
        'detections': detections,
        'num_objects': len(detections),
        'has_movement': len(detections) > 0,
        'diff_score': round(float(diff.mean()), 2),
        'diff_ratio': round(float(diff_ratio), 5),
        'changed_pixels': changed_pixels,
        'threshold_map_shape': list(thresh.shape),
    }


def draw_detections(img: np.ndarray, detections: List[Dict]) -> np.ndarray:
    """Draw bounding boxes + labels on the image."""
    result = img.copy()
    for i, det in enumerate(detections):
        x, y, w, h = det['bbox']
        color = (0, 0, 255)  # red
        cv2.rectangle(result, (x, y), (x + w, y + h), color, 2)
        label = f"DRONE {det['confidence']:.0%}"
        cv2.putText(result, label, (x, y - 6),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.45, color, 1)
        cx, cy = det['centroid']
        cv2.circle(result, (cx, cy), 3, (0, 255, 0), -1)
    return result


def make_side_by_side(img1, img2, result) -> np.ndarray:
    """Create a 3-panel comparison image: t1 | t2 | detection."""
    h, w = img1.shape[:2]
    panel = np.zeros((h, w * 3 + 20, 3), dtype=np.uint8)
    panel[:, :w] = img1
    panel[:, w + 10:2 * w + 10] = img2
    panel[:, 2 * w + 20:] = result
    # Labels
    for label, x_off in [("t1 (reference)", 10),
                         ("t2 (current)", w + 20),
                         ("Detection", 2 * w + 30)]:
        cv2.putText(panel, label, (x_off, 20),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1)
    return panel


# ==================== Server Communication ====================
def encode_image_base64(img: np.ndarray, quality: int = 80) -> str:
    """Encode BGR image as base64 JPEG string."""
    ok, buffer = cv2.imencode('.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise RuntimeError("Failed to encode image")
    return base64.b64encode(buffer).decode('utf-8')


def send_detection_to_server(payload: Dict) -> Dict:
    """
    Send detection payload to server's /api/detect/:camId endpoint.
    The server should be extended to accept this (see server patch below).
    """
    url = f"{SERVER_URL}/api/detect/{CAMERA_ID}"
    try:
        resp = requests.post(url, json=payload, timeout=15)
        resp.raise_for_status()
        return resp.json()
    except requests.exceptions.ConnectionError:
        log.warning("Server not reachable (connection refused)")
        return {'error': 'connection_refused'}
    except requests.exceptions.RequestException as e:
        log.error(f"Server request failed: {e}")
        return {'error': str(e)}


def trigger_dashboard_alert(drone: bool = True) -> Dict:
    """
    Trigger the EXISTING /api/simulate/:camId endpoint so the dashboard
    shows an alert immediately (works with current backend out-of-box).
    """
    url = f"{SERVER_URL}/api/simulate/{CAMERA_ID}"
    try:
        resp = requests.post(url, json={'drone': drone}, timeout=20)
        resp.raise_for_status()
        return resp.json()
    except requests.exceptions.RequestException as e:
        log.error(f"Simulation trigger failed: {e}")
        return {'error': str(e)}


# ==================== Capture Cycle ====================
def run_cycle(camera, cycle_num: int, force_drone: Optional[bool] = None) -> Dict:
    """
    Run one full detection cycle:
      1. Capture t1 (reference)
      2. Wait SECOND_SHOT_DELAY seconds
      3. Capture t2
      4. Compute similarity (SSIM + MSE)
      5. Detect moving objects
      6. If drone detected -> send to server + trigger dashboard
    Returns a summary dict.
    """
    log.info(f"--- Cycle {cycle_num} started ---")

    # ---- t1 ----
    t1_ts = time.time()
    if SIMULATION_MODE:
        inject = force_drone if force_drone is not None else (np.random.random() > 0.55)
        img1 = camera.capture(inject_drone=False)
    else:
        img1 = camera.capture()
    log.info(f"📸 t1 captured at {t1_ts:.3f}")

    # Save locally
    cap_dir = os.path.join('captures', CAMERA_ID)
    os.makedirs(cap_dir, exist_ok=True)
    cv2.imwrite(os.path.join(cap_dir, 'image1.jpg'), img1)

    # ---- Wait ----
    time.sleep(SECOND_SHOT_DELAY)

    # ---- t2 ----
    t2_ts = time.time()
    if SIMULATION_MODE:
        img2 = camera.capture(inject_drone=inject)
    else:
        img2 = camera.capture()
    log.info(f"📸 t2 captured at {t2_ts:.3f}")
    cv2.imwrite(os.path.join(cap_dir, 'image2.jpg'), img2)

    # ---- Similarity ----
    ssim = compute_ssim(img1, img2)
    mse = compute_mse(img1, img2)
    log.info(f"📊 Similarity: SSIM={ssim:.4f}  MSE={mse:.2f}")

    # ---- Detection ----
    detection = detect_moving_objects(img1, img2)

    if detection['has_movement']:
        log.warning(f"🚨 MOVEMENT DETECTED: {detection['num_objects']} object(s)")
        log.info(f"   diff_score={detection['diff_score']} "
                 f"diff_ratio={detection['diff_ratio']}")
        for i, d in enumerate(detection['detections']):
            log.info(f"   [{i+1}] bbox={d['bbox']} area={d['area']:.0f} "
                     f"aspect={d['aspect_ratio']} conf={d['confidence']}")

        # Draw detection overlay
        result_img = draw_detections(img2, detection['detections'])
        cv2.imwrite(os.path.join(cap_dir, 'detection.jpg'), result_img)

        # Side-by-side panel
        panel = make_side_by_side(img1, img2, result_img)
        cv2.imwrite(os.path.join(cap_dir, 'panel.jpg'), panel)

        # ---- Send to server ----
        payload = {
            'cameraId': CAMERA_ID,
            'cameraName': CAMERA_NAME,
            'timestamp': int(t2_ts * 1000),
            't1_epoch': round(t1_ts, 3),
            't2_epoch': round(t2_ts, 3),
            'similarity': {
                'ssim': round(ssim, 4),
                'mse': round(mse, 2),
            },
            'drone_detected': True,
            'num_objects': detection['num_objects'],
            'detections': detection['detections'],
            'diff_score': detection['diff_score'],
            'diff_ratio': detection['diff_ratio'],
            'image1_base64': encode_image_base64(img1),
            'image2_base64': encode_image_base64(img2),
            'detection_image_base64': encode_image_base64(result_img),
        }

        log.info("📡 Sending detection payload to server...")
        srv_resp = send_detection_to_server(payload)
        log.info(f"   ↳ detect endpoint: {srv_resp}")

        # Also trigger the existing dashboard simulation endpoint
        log.info("📡 Triggering dashboard alert via /api/simulate ...")
        sim_resp = trigger_dashboard_alert(drone=True)
        log.info(f"   ↳ simulate endpoint: {sim_resp}")

    else:
        log.info(f"✅ No drone-like movement (diff_score={detection['diff_score']})")

        # Send heartbeat / no-detection status
        payload = {
            'cameraId': CAMERA_ID,
            'cameraName': CAMERA_NAME,
            'timestamp': int(t2_ts * 1000),
            't1_epoch': round(t1_ts, 3),
            't2_epoch': round(t2_ts, 3),
            'similarity': {'ssim': round(ssim, 4), 'mse': round(mse, 2)},
            'drone_detected': False,
            'num_objects': 0,
            'diff_score': detection['diff_score'],
        }
        send_detection_to_server(payload)

    summary = {
        'cycle': cycle_num,
        't1': t1_ts,
        't2': t2_ts,
        'ssim': ssim,
        'mse': mse,
        'drone_detected': detection['has_movement'],
        'num_objects': detection['num_objects'],
        'injected_drone': inject if SIMULATION_MODE else None,
    }
    return summary


# ==================== Main Loop ====================
def run_camera_node():
    """Main loop: repeatedly run detection cycles."""
    log.info("=" * 60)
    log.info(f"📷 Camera Node: {CAMERA_ID} ({CAMERA_NAME})")
    log.info(f"🌐 Server: {SERVER_URL}")
    log.info(f"⏱️  Cycle={CAPTURE_INTERVAL}s  ShotDelay={SECOND_SHOT_DELAY}s")
    log.info(f"🎭 Mode: {'SYNTHETIC' if SIMULATION_MODE else 'WEBCAM'}")
    log.info("=" * 60)

    camera = SyntheticCamera() if SIMULATION_MODE else RealCamera()

    cycle = 0
    try:
        while True:
            cycle += 1
            start = time.time()
            try:
                run_cycle(camera, cycle)
            except Exception as e:
                log.error(f"Cycle {cycle} failed: {e}", exc_info=True)

            # Wait remaining time
            elapsed = time.time() - start
            wait = max(0, CAPTURE_INTERVAL - elapsed)
            if wait > 0:
                log.info(f"⏳ Next cycle in {wait:.1f}s...")
                time.sleep(wait)

    except KeyboardInterrupt:
        log.info("\n🛑 Stopped by user (Ctrl+C)")
    finally:
        if not SIMULATION_MODE and isinstance(camera, RealCamera):
            camera.release()
        cv2.destroyAllWindows()


# ==================== Single Run ====================
def single_run(inject_drone: bool = True):
    """Run a single detection cycle (useful for testing)."""
    global SIMULATION_MODE
    camera = SyntheticCamera() if SIMULATION_MODE else RealCamera()
    summary = run_cycle(camera, cycle_num=1, force_drone=inject_drone if SIMULATION_MODE else None)
    print("\n" + json.dumps(summary, indent=2, default=str))


# ==================== CLI ====================
if __name__ == '__main__':
    parser = argparse.ArgumentParser(
        description='Drone Detection Camera Node')
    parser.add_argument('--single', action='store_true',
                        help='Run one cycle and exit')
    parser.add_argument('--no-drone', action='store_true',
                        help='Do not inject drone (sim mode only)')
    parser.add_argument('--camera-id', default=CAMERA_ID,
                        help=f'Camera ID (default: {CAMERA_ID})')
    parser.add_argument('--server', default=SERVER_URL,
                        help=f'Server URL (default: {SERVER_URL})')
    parser.add_argument('--real', action='store_true',
                        help='Use real webcam instead of synthetic camera')
    parser.add_argument('--interval', type=int, default=CAPTURE_INTERVAL,
                        help=f'Capture interval in seconds (default: {CAPTURE_INTERVAL})')
    args = parser.parse_args()

    CAMERA_ID = args.camera_id
    SERVER_URL = args.server.rstrip('/')
    CAPTURE_INTERVAL = args.interval
    if args.real:
        SIMULATION_MODE = False

    if args.single:
        single_run(inject_drone=not args.no_drone)
    else:
        run_camera_node()
