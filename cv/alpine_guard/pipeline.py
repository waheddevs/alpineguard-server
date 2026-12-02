import re
from datetime import datetime
from pathlib import Path

import cv2

from .inference import OnnxPose
from .media import artifact, decode, normalize, sha256, snapshot, write_manifest
from .rules import RuleConfig, Rules
from .tracking import Tracker


def analyze(args):
    for value in (args.session_id, args.camera_id):
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", value):
            raise ValueError("Session and camera IDs must contain 1-100 letters, digits, _ or -")
    started = datetime.fromisoformat(args.started_at)
    if started.utcoffset() is None:
        raise ValueError("--started-at requires a timezone offset")
    if not 1 <= args.analysis_fps <= 30 or not args.analysis_fps <= args.fps <= 60:
        raise ValueError("Require 1 <= analysis FPS <= 30 and analysis FPS <= playback FPS <= 60")
    if args.fps % args.analysis_fps:
        raise ValueError("Playback FPS must be divisible by analysis FPS")
    adapter = OnnxPose(args.weights, args.weights_metadata, args.resolution)
    root = Path(args.root).resolve()
    output = root / args.session_id
    output.mkdir(parents=True, exist_ok=False)
    video = output / "playback.mp4"
    normalize(args.input, video, args.fps)
    rules = Rules(
        RuleConfig(
            confirm_ms=args.confirm_ms,
            cooldown_ms=args.cooldown_ms,
            inactivity_ms=args.inactivity_ms,
            min_keypoint_score=args.keypoint_score,
            max_gap_ms=max(750, round(1500 / args.analysis_fps)),
        )
    )
    tracker = Tracker(lost_ms=args.lost_ms)
    frames, incidents = [], []
    width = height = count = 0
    stride = args.fps // args.analysis_fps
    for index, t_ms, frame in decode(video):
        count = index + 1
        height, width = frame.shape[:2]
        if t_ms >= 21600000:
            raise ValueError("Maximum supported clip length is six hours")
        if index == 0:
            snapshot(output / "poster.jpg", frame)
        if index % stride:
            continue
        tracks = tracker.update(t_ms, adapter.infer(frame))
        candidates = rules.update(t_ms, tracks)
        frames.append({"tMs": t_ms, "tracks": tracks})
        for candidate in candidates:
            path = output / f"{candidate['sourceEventId']}.jpg"
            snapshot(path, frame)
            candidate["snapshot"] = artifact(root, path)
            incidents.append(candidate)
    if not count:
        raise ValueError("No playback frames decoded")
    provenance = {
        key: adapter.metadata[key]
        for key in ("model", "modelVersion", "weightsSha256", "weightsSource", "license")
    }
    provenance.update(
        timebase="CFR_FRAME_INDEX",
        originalSha256=sha256(args.input),
        detector={
            **rules.metadata(),
            "lost_ms": args.lost_ms,
            "input_resolution": args.resolution,
            "opencv_version": cv2.__version__,
        },
    )
    manifest = {
        "schemaVersion": 1,
        "sessionId": args.session_id,
        "camera": {"id": args.camera_id, "name": args.camera_name, "zone": args.zone},
        "sourceMode": "ANALYSIS",
        "startedAt": started.isoformat(),
        "durationMs": round(count * 1000 / args.fps),
        "width": width,
        "height": height,
        "sourceFps": args.fps,
        "analysisFps": args.analysis_fps,
        "video": artifact(root, video),
        "poster": artifact(root, output / "poster.jpg"),
        "provenance": provenance,
        "frames": frames,
        "incidents": incidents,
    }
    write_manifest(output / "manifest.json", manifest)
    return manifest
