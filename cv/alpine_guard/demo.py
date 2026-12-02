"""Original synthetic stick-figure fixtures. No footage or trained model is used."""

import json
import math
from pathlib import Path

import cv2
import numpy as np

from .media import artifact, decode, snapshot, write_manifest, write_video


def figure(track_id, x, y, fallen=False, seated=False):
    w, h = (0.24, 0.08) if fallen else (0.08, 0.16 if seated else 0.25)
    coords = {
        "nose": (0.5, 0.05),
        "left_shoulder": (0.25, 0.25),
        "right_shoulder": (0.75, 0.25),
        "left_hip": (0.35, 0.55),
        "right_hip": (0.65, 0.55),
        "left_knee": (0.3, 0.75),
        "right_knee": (0.7, 0.75),
        "left_ankle": (0.2, 0.98),
        "right_ankle": (0.8, 0.98),
        "left_wrist": (0.05, 0.5),
        "right_wrist": (0.95, 0.5),
    }
    if fallen:
        coords = {name: (v, u) for name, (u, v) in coords.items()}
    return {
        "trackId": track_id,
        "bbox": [x, y, w, h],
        "keypoints": [
            {"name": name, "x": x + a * w, "y": y + b * h, "score": 1.0}
            for name, (a, b) in coords.items()
        ],
        "posture": "FALLEN" if fallen else "UNKNOWN" if seated else "UPRIGHT",
    }


def tracks_at(t_ms):
    motion = math.sin(t_ms / 1200) * 0.025
    return [
        figure(
            "track-0001",
            0.2 + (motion if t_ms < 4000 else 0),
            0.38 if t_ms < 4000 else 0.58,
            t_ms >= 4000,
        ),
        figure("track-0002", 0.60 + (motion if t_ms < 5000 else 0), 0.45, seated=t_ms >= 5000),
        figure(
            "track-0003",
            0.12 + (motion if t_ms < 2000 else 0),
            0.08 if t_ms < 2000 else 0.28,
            t_ms >= 2000,
        ),
    ]


def render(t_ms, width=960, height=540):
    frame = np.full((height, width, 3), (236, 232, 220), dtype=np.uint8)
    cv2.line(frame, (0, 160), (width, 400), (195, 190, 180), 3)
    cv2.putText(
        frame,
        "SYNTHETIC DEMO - NOT REAL SKI FOOTAGE",
        (22, 32),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.7,
        (30, 30, 30),
        2,
    )
    cv2.putText(
        frame,
        f"Alpine Guard | {t_ms / 1000:05.2f}s",
        (22, height - 20),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.6,
        (30, 30, 30),
        1,
    )
    edges = [
        ("left_shoulder", "right_shoulder"),
        ("left_shoulder", "left_hip"),
        ("right_shoulder", "right_hip"),
        ("left_shoulder", "left_wrist"),
        ("right_shoulder", "right_wrist"),
        ("left_hip", "right_hip"),
        ("left_hip", "left_knee"),
        ("right_hip", "right_knee"),
        ("left_knee", "left_ankle"),
        ("right_knee", "right_ankle"),
    ]
    for track in tracks_at(t_ms):
        color = (50, 90, 210) if track["posture"] == "FALLEN" else (95, 120, 40)
        points = {
            p["name"]: (round(p["x"] * width), round(p["y"] * height)) for p in track["keypoints"]
        }
        for a, b in edges:
            cv2.line(frame, points[a], points[b], color, 3)
        cv2.circle(frame, points["nose"], 6, color, -1)
        cv2.putText(
            frame, track["trackId"], points["nose"], cv2.FONT_HERSHEY_SIMPLEX, 0.35, (40, 40, 40), 1
        )
    return frame


def generate_demo(root):
    root = Path(root).resolve()
    output = root / "demo"
    manifest_path = output / "manifest.json"
    if manifest_path.exists():
        return json.loads(manifest_path.read_text(encoding="utf-8"))
    output.mkdir(parents=True, exist_ok=True)
    if any(output.iterdir()):
        raise ValueError("Incomplete demo directory exists; inspect it before regenerating")
    fps, duration_ms = 12, 16000
    video = output / "playback.mp4"
    write_video(video, (render(round(i * 1000 / fps)) for i in range(192)), 960, 540, fps)
    incidents = [
        {
            "sourceEventId": "fall-open",
            "trackId": "track-0001",
            "type": "FALL",
            "severity": "HIGH",
            "videoTimeMs": 5000,
            "initialStatus": "OPEN",
            "confidence": None,
        },
        {
            "sourceEventId": "inactive-progress",
            "trackId": "track-0002",
            "type": "PROLONGED_INACTIVITY",
            "severity": "MEDIUM",
            "videoTimeMs": 10000,
            "initialStatus": "IN_PROGRESS",
            "confidence": None,
        },
        {
            "sourceEventId": "fall-resolved",
            "trackId": "track-0003",
            "type": "FALL",
            "severity": "HIGH",
            "videoTimeMs": 3000,
            "initialStatus": "RESOLVED",
            "confidence": None,
        },
    ]
    frames = []
    for index, t_ms, frame in decode(video):
        if index == 0:
            snapshot(output / "poster.jpg", frame)
        if index % 4 == 0:
            frames.append({"tMs": t_ms, "tracks": tracks_at(t_ms)})
        for candidate in incidents:
            if candidate["videoTimeMs"] == t_ms:
                path = output / f"{candidate['sourceEventId']}.jpg"
                snapshot(path, frame)
                candidate["snapshot"] = artifact(root, path)
    manifest = {
        "schemaVersion": 1,
        "sessionId": "demo-session",
        "camera": {"id": "summit", "name": "Summit Traverse", "zone": "North Slope"},
        "sourceMode": "DEMO",
        "startedAt": "2026-01-15T09:00:00.000Z",
        "durationMs": duration_ms,
        "width": 960,
        "height": 540,
        "sourceFps": fps,
        "analysisFps": 3,
        "video": artifact(root, video),
        "poster": artifact(root, output / "poster.jpg"),
        "provenance": {
            "model": "synthetic-fixture",
            "modelVersion": "1",
            "weightsSha256": None,
            "weightsSource": "none; original procedural fixture",
            "license": "CC0-1.0",
            "timebase": "CFR_FRAME_INDEX",
            "originalSha256": None,
            "detector": {"fixture": True},
        },
        "frames": frames,
        "incidents": incidents,
    }
    write_manifest(manifest_path, manifest)
    return manifest
