import copy
import json
from argparse import Namespace

import cv2
import numpy as np
import pytest

from alpine_guard import pipeline
from alpine_guard.demo import figure, generate_demo, tracks_at
from alpine_guard.inference import OnnxPose
from alpine_guard.media import decode, sha256
from alpine_guard.rules import RuleConfig, Rules
from alpine_guard.tracking import Tracker


def test_sustained_fall_is_confirmed_once_and_debounced():
    rules = Rules()
    events = []
    for t in range(0, 10000, 250):
        track = figure("one", 0.2, 0.3 if t < 1000 else 0.5, fallen=t >= 1000)
        events.extend(rules.update(t, [track]))
    falls = [event for event in events if event["type"] == "FALL"]
    assert len(falls) == 1
    assert falls[0]["videoTimeMs"] == 2000
    assert falls[0]["confidence"] is None


@pytest.mark.parametrize("case", ["crouching", "sitting", "occlusion", "track_loss", "brief_fall"])
def test_non_fall_scenarios(case):
    rules = Rules()
    events = []
    for t in range(0, 3000, 250):
        track = figure("one", 0.2, 0.3)
        tracks = [track]
        if t >= 1000:
            if case in ("crouching", "sitting"):
                track.update(figure("one", 0.2, 0.4, seated=True))
            elif case == "occlusion":
                track.update(figure("one", 0.2, 0.5, fallen=True))
                for point in track["keypoints"]:
                    point["score"] = 0.1
            elif case == "track_loss":
                tracks = []
            elif case == "brief_fall" and t < 1500:
                track.update(figure("one", 0.2, 0.5, fallen=True))
        events.extend(rules.update(t, tracks))
    assert not any(event["type"] == "FALL" for event in events)


def test_inactivity_requires_continuous_visible_tracking():
    rules = Rules(RuleConfig(inactivity_ms=1000))
    events = []
    for t in range(0, 1000, 250):
        events.extend(rules.update(t, [figure("one", 0.2, 0.3, seated=True)]))
    rules.update(1000, [])
    for t in range(1250, 2250, 250):
        events.extend(rules.update(t, [figure("one", 0.2, 0.3, seated=True)]))
    assert events == []
    events.extend(rules.update(2250, [figure("one", 0.2, 0.3, seated=True)]))
    assert [event["type"] for event in events] == ["PROLONGED_INACTIVITY"]
    assert events[0]["severity"] == "MEDIUM"


def test_tracker_ids_are_stable_then_expire_and_are_session_scoped():
    tracker = Tracker(lost_ms=1000)
    detection = {"bbox": [0.2, 0.2, 0.1, 0.3], "keypoints": []}
    first = tracker.update(0, [detection])[0]["trackId"]
    assert tracker.update(500, [detection])[0]["trackId"] == first
    assert tracker.update(2000, [detection])[0]["trackId"] != first
    assert Tracker().update(0, [detection])[0]["trackId"] == first


def test_low_visibility_breaks_inactivity_and_posture_state():
    rules = Rules(RuleConfig(inactivity_ms=1000))
    for t in (0, 250, 500):
        rules.update(t, [figure("one", 0.2, 0.3)])
    track = figure("one", 0.2, 0.3)
    track["keypoints"] = []
    assert rules.update(750, [track]) == []
    assert track["posture"] == "UNKNOWN"
    assert rules.update(1000, [figure("one", 0.2, 0.3)]) == []


@pytest.fixture(scope="module")
def demo(tmp_path_factory):
    root = tmp_path_factory.mktemp("artifacts")
    return root, generate_demo(root)


def test_demo_known_duration_pose_offsets_and_snapshot_alignment(demo):
    root, manifest = demo
    frames = list(decode(root / manifest["video"]["path"]))
    assert len(frames) == 192
    assert frames[0][1] == 0 and frames[-1][1] == 15917
    assert manifest["durationMs"] == 16000
    assert len(manifest["frames"]) == 48
    assert manifest["frames"][0]["tMs"] == 0
    assert manifest["frames"][-1]["tMs"] == 15667
    decoded = {t: frame for _, t, frame in frames}
    for incident in manifest["incidents"]:
        image = cv2.imread(str(root / incident["snapshot"]["path"]))
        expected = decoded[incident["videoTimeMs"]]
        assert np.abs(image.astype(float) - expected.astype(float)).mean() < 3
        assert sha256(root / incident["snapshot"]["path"]) == incident["snapshot"]["sha256"]
    before = sha256(root / "demo/manifest.json")
    generate_demo(root)
    assert sha256(root / "demo/manifest.json") == before


def test_analysis_export_runs_decoder_tracker_rules_with_test_adapter(demo, tmp_path, monkeypatch):
    class TestAdapter:
        def __init__(self, *args):
            self.index = 0
            self.metadata = {
                "model": "TEST-ONLY",
                "modelVersion": "1",
                "weightsSha256": "0" * 64,
                "weightsSource": "test fixture",
                "license": "CC0-1.0",
            }

        def infer(self, frame):
            tracks = copy.deepcopy(tracks_at(round(self.index * 1000 / 3)))
            self.index += 1
            return [{"bbox": track["bbox"], "keypoints": track["keypoints"]} for track in tracks]

    monkeypatch.setattr(pipeline, "OnnxPose", TestAdapter)
    root, manifest = demo
    args = Namespace(
        session_id="test-analysis",
        camera_id="test",
        camera_name="Test",
        zone="Test",
        started_at="2026-01-15T09:00:00Z",
        input=root / manifest["video"]["path"],
        root=tmp_path,
        weights="test",
        weights_metadata="test",
        resolution=640,
        fps=12,
        analysis_fps=3,
        confirm_ms=1000,
        cooldown_ms=10000,
        inactivity_ms=5000,
        keypoint_score=0.4,
        lost_ms=1500,
    )
    result = pipeline.analyze(args)
    assert result["sourceMode"] == "ANALYSIS"
    assert result["durationMs"] == 16000
    assert len(result["frames"]) == 48
    assert result["incidents"]
    assert (
        json.loads((tmp_path / "test-analysis/manifest.json").read_text())["provenance"]["model"]
        == "TEST-ONLY"
    )


def test_missing_weights_fail_without_substituting_demo(tmp_path):
    with pytest.raises(ValueError, match="Missing ONNX weights"):
        OnnxPose(tmp_path / "missing.onnx", tmp_path / "missing.json")
