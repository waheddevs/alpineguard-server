"""Replaceable CPU pose adapter for fixed-input COCO-17 YOLO pose ONNX exports."""

import hashlib
import json
from pathlib import Path
from typing import Protocol

import cv2
import numpy as np

NAMES = [
    "nose",
    "left_eye",
    "right_eye",
    "left_ear",
    "right_ear",
    "left_shoulder",
    "right_shoulder",
    "left_elbow",
    "right_elbow",
    "left_wrist",
    "right_wrist",
    "left_hip",
    "right_hip",
    "left_knee",
    "right_knee",
    "left_ankle",
    "right_ankle",
]


class PoseAdapter(Protocol):
    def infer(self, frame) -> list[dict]: ...


class OnnxPose:
    def __init__(self, weights, metadata, size=640, threshold=0.35):
        weights = Path(weights)
        if not weights.is_file():
            raise ValueError("Missing ONNX weights; no model is downloaded automatically")
        self.metadata = json.loads(Path(metadata).read_text(encoding="utf-8"))
        for key in ("model", "modelVersion", "weightsSource", "license", "weightsSha256"):
            if not isinstance(self.metadata.get(key), str) or not self.metadata[key].strip():
                raise ValueError(f"Weights metadata requires {key}")
        with weights.open("rb") as stream:
            checksum = hashlib.file_digest(stream, "sha256").hexdigest()
        if self.metadata["weightsSha256"] != checksum:
            raise ValueError("Weights checksum differs from reviewed metadata")
        self.net = cv2.dnn.readNetFromONNX(str(weights))
        self.net.setPreferableBackend(cv2.dnn.DNN_BACKEND_OPENCV)
        self.net.setPreferableTarget(cv2.dnn.DNN_TARGET_CPU)
        self.size, self.threshold = size, threshold

    def infer(self, frame):
        h, w = frame.shape[:2]
        scale = min(self.size / w, self.size / h)
        nw, nh = round(w * scale), round(h * scale)
        left, top = (self.size - nw) // 2, (self.size - nh) // 2
        canvas = np.full((self.size, self.size, 3), 114, dtype=np.uint8)
        canvas[top : top + nh, left : left + nw] = cv2.resize(frame, (nw, nh))
        self.net.setInput(cv2.dnn.blobFromImage(canvas, 1 / 255, swapRB=True))
        raw = np.asarray(self.net.forward()).squeeze()
        if raw.ndim != 2:
            raise ValueError("Unsupported ONNX output; expected [1,56,N] or [1,N,56]")
        if raw.shape[0] == 56:
            raw = raw.T
        if raw.shape[1] != 56:
            raise ValueError("Unsupported model; COCO-17 non-NMS YOLO pose output is required")
        rows = raw[np.isfinite(raw).all(axis=1) & (raw[:, 4] >= self.threshold)]
        boxes = [
            [float(r[0] - r[2] / 2), float(r[1] - r[3] / 2), float(r[2]), float(r[3])] for r in rows
        ]
        indices = cv2.dnn.NMSBoxes(boxes, rows[:, 4].tolist(), self.threshold, 0.45)
        detections = []
        for index in np.asarray(indices).flatten()[:100]:
            r = rows[index]
            x1 = float(np.clip((r[0] - r[2] / 2 - left) / scale / w, 0, 1))
            y1 = float(np.clip((r[1] - r[3] / 2 - top) / scale / h, 0, 1))
            x2 = float(np.clip((r[0] + r[2] / 2 - left) / scale / w, 0, 1))
            y2 = float(np.clip((r[1] + r[3] / 2 - top) / scale / h, 0, 1))
            if x2 <= x1 or y2 <= y1:
                continue
            keypoints = []
            for name, (x, y, score) in zip(NAMES, r[5:].reshape(17, 3)):
                keypoints.append(
                    {
                        "name": name,
                        "x": float(np.clip((x - left) / scale / w, 0, 1)),
                        "y": float(np.clip((y - top) / scale / h, 0, 1)),
                        "score": float(np.clip(score, 0, 1)),
                    }
                )
            detections.append({"bbox": [x1, y1, x2 - x1, y2 - y1], "keypoints": keypoints})
        return detections
