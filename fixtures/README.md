# Deterministic demo fixtures

Run `python -m alpine_guard demo --root artifacts` after installing `cv`.
The generator in `cv/alpine_guard/demo.py` creates original stick-figure video,
not ski footage, using no model or third-party images. Generated demo artwork
and annotations are dedicated to the public domain under CC0-1.0.

The immutable fixture clock is `2026-01-15T09:00:00Z`. Playback is a labeled
16-second H.264 MP4 at 12 FPS, with 48 pose samples at 3 FPS. First pose offset:
0 ms; final pose offset: 15667 ms. Bboxes are normalized `[x,y,width,height]`.
Snapshots are decoded from the exact MP4 at the same incident offset.

| Incident ID | Offset | Type | Initial status |
| --- | ---: | --- | --- |
| demo-session-fall-open | 5000 | FALL | OPEN |
| demo-session-inactive-progress | 10000 | PROLONGED_INACTIVITY | IN_PROGRESS |
| demo-session-fall-resolved | 3000 | FALL | RESOLVED |

The Summit camera has the synthetic feed. Ridge and Lodge are truthfully
offline until sessions are imported. All fixture confidence values are null.
Fixture incidents are authored scenarios, not inference results.

Generation preserves an existing manifest. Seed/import preserve existing
accounts, incident actions, and timelines. Never delete database data or
artifacts merely to make a demo appear fresh. Use an isolated test database
for repeated workflow tests.
