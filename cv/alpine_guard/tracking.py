"""Session-local geometric tracking; no identity recognition or cross-camera association."""

from math import hypot


def center(box):
    x, y, w, h = box
    return x + w / 2, y + h / 2


def iou(a, b):
    x = max(a[0], b[0])
    y = max(a[1], b[1])
    area = max(0, min(a[0] + a[2], b[0] + b[2]) - x) * max(0, min(a[1] + a[3], b[1] + b[3]) - y)
    return area / max(1e-9, a[2] * a[3] + b[2] * b[3] - area)


class Tracker:
    def __init__(self, lost_ms=1500, max_distance=0.15):
        self.lost_ms = lost_ms
        self.max_distance = max_distance
        self.tracks = {}
        self.next_id = 1

    def update(self, t_ms, detections):
        self.tracks = {
            key: value for key, value in self.tracks.items() if t_ms - value[0] <= self.lost_ms
        }
        pairs = []
        for track_id, (_, box) in self.tracks.items():
            for index, detection in enumerate(detections):
                distance = hypot(*(x - y for x, y in zip(center(box), center(detection["bbox"]))))
                overlap = iou(box, detection["bbox"])
                if distance <= self.max_distance or overlap >= 0.2:
                    pairs.append((distance - overlap, track_id, index))
        assigned, used_tracks = {}, set()
        for _, track_id, index in sorted(pairs):
            if index not in assigned and track_id not in used_tracks:
                assigned[index] = track_id
                used_tracks.add(track_id)
        result = []
        for index, detection in enumerate(detections):
            track_id = assigned.get(index)
            if track_id is None:
                track_id = f"track-{self.next_id:04d}"
                self.next_id += 1
            self.tracks[track_id] = (t_ms, detection["bbox"])
            result.append({**detection, "trackId": track_id, "posture": "UNKNOWN"})
        return result
