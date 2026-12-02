"""Heuristic candidates, not calibrated probabilities or verified rescue decisions."""

from dataclasses import asdict, dataclass
from math import hypot

from .tracking import center


@dataclass
class RuleConfig:
    min_keypoint_score: float = 0.4
    confirm_ms: int = 1000
    transition_ms: int = 1500
    inactivity_ms: int = 5000
    cooldown_ms: int = 10000
    max_gap_ms: int = 750
    movement_threshold: float = 0.015
    horizontal_ratio: float = 1.3
    low_height_ratio: float = 0.65
    min_center_drop: float = 0.04

    def __post_init__(self):
        if (
            min(
                self.confirm_ms,
                self.transition_ms,
                self.inactivity_ms,
                self.cooldown_ms,
                self.max_gap_ms,
            )
            <= 0
        ):
            raise ValueError("Rule durations must be positive")
        if not 0 < self.min_keypoint_score <= 1 or not 0 < self.movement_threshold < 1:
            raise ValueError("Invalid visibility or movement threshold")
        if (
            self.horizontal_ratio <= 0
            or not 0 < self.low_height_ratio < 1
            or not 0 <= self.min_center_drop < 1
        ):
            raise ValueError("Invalid posture thresholds")


class Rules:
    def __init__(self, config=None):
        self.config = config or RuleConfig()
        self.state = {}

    def metadata(self):
        return asdict(self.config)

    def update(self, t_ms, tracks):
        visible = {track["trackId"] for track in tracks}
        # Any absent sample breaks the continuity needed to confirm either rule.
        self.state = {key: value for key, value in self.state.items() if key in visible}
        candidates = []
        c = self.config
        for track in tracks:
            track_id = track["trackId"]
            state = self.state.setdefault(track_id, {})
            if t_ms - state.get("last", t_ms) > c.max_gap_ms:
                state.clear()
            state["last"] = t_ms
            points = {
                p["name"]: p for p in track["keypoints"] if p["score"] >= c.min_keypoint_score
            }
            required = ["left_shoulder", "right_shoulder", "left_hip", "right_hip"]
            if not all(name in points for name in required):
                state.clear()
                track["posture"] = "UNKNOWN"
                continue
            shoulder = tuple(
                (points["left_shoulder"][k] + points["right_shoulder"][k]) / 2 for k in ("x", "y")
            )
            hip = tuple((points["left_hip"][k] + points["right_hip"][k]) / 2 for k in ("x", "y"))
            dx, dy = abs(shoulder[0] - hip[0]), abs(shoulder[1] - hip[1])
            box = track["bbox"]
            position = center(box)
            upright = dy > dx * c.horizontal_ratio and box[3] > box[2] * 1.2
            if upright:
                state["upright"] = (t_ms, box[3], position[1])
                state.pop("fall_start", None)
                state["fallen"] = False
                state["fall_fired"] = False
            baseline = state.get("upright")
            low = bool(
                baseline
                and box[3] < baseline[1] * c.low_height_ratio
                and position[1] > baseline[2] + c.min_center_drop
            )
            horizontal = dx > max(0.001, dy * c.horizontal_ratio) and box[2] > box[3] * 1.15
            if horizontal and low:
                if "fall_start" not in state and baseline and t_ms - baseline[0] <= c.transition_ms:
                    state["fall_start"] = t_ms
                if "fall_start" in state and t_ms - state["fall_start"] >= c.confirm_ms:
                    state["fallen"] = True
                    if (
                        not state.get("fall_fired")
                        and t_ms - state.get("last_fall", -c.cooldown_ms) >= c.cooldown_ms
                    ):
                        candidates.append(self.candidate(track_id, t_ms, "FALL"))
                        state["fall_fired"] = True
                        state["last_fall"] = t_ms
            else:
                state.pop("fall_start", None)
                if not upright:
                    state["fallen"] = False
            track["posture"] = (
                "FALLEN" if state.get("fallen") else "UPRIGHT" if upright else "UNKNOWN"
            )
            anchor = state.get("anchor")
            if (
                anchor is None
                or hypot(position[0] - anchor[0], position[1] - anchor[1]) > c.movement_threshold
            ):
                state["anchor"] = position
                state["still_start"] = t_ms
                state["inactive_fired"] = False
            elif (
                t_ms - state["still_start"] >= c.inactivity_ms
                and not state.get("inactive_fired")
                and t_ms - state.get("last_inactive", -c.cooldown_ms) >= c.cooldown_ms
            ):
                candidates.append(self.candidate(track_id, t_ms, "PROLONGED_INACTIVITY"))
                state["inactive_fired"] = True
                state["last_inactive"] = t_ms
        return candidates

    @staticmethod
    def candidate(track_id, t_ms, kind):
        return {
            "sourceEventId": f"{track_id}-{kind.lower()}-{t_ms}",
            "trackId": track_id,
            "type": kind,
            "severity": "HIGH" if kind == "FALL" else "MEDIUM",
            "videoTimeMs": t_ms,
            "confidence": None,
            "initialStatus": "OPEN",
        }
