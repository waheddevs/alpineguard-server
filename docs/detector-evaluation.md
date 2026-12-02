# Offline analysis and evaluation

## Run analysis

Install the Python package as described in the README. Supply an approved local
MP4 and a reviewed ONNX model with COCO-17 keypoints. The adapter accepts a
fixed square input and a non-NMS YOLO pose output shaped `[1,56,N]` or
`[1,N,56]`: xywh, person confidence, then 17 x (x,y,score). It uses OpenCV DNN
on CPU, letterboxing, confidence filtering, and NMS. Alternative models should
implement the `PoseAdapter` interface instead of changing tracking/rules.

No weights are bundled, fetched, or enabled by default. One compatible model
family is Ultralytics YOLO pose exported to ONNX, but exact exports must be
tested with the selected OpenCV version. Review the upstream model's license
and weight distribution terms before use; an ONNX export does not remove them.
No real model export has been verified in this workspace.

Create reviewed weights metadata outside source control:

```json
{
  "model": "the reviewed model name",
  "modelVersion": "exact upstream version and export settings",
  "weightsSha256": "64 lowercase hexadecimal characters for the local ONNX file",
  "weightsSource": "original model distribution URL and source revision",
  "license": "reviewed license identifier and applicable distribution terms"
}
```

The CLI checks that all metadata is present and that the file hash matches.
The metadata records the user's review; the software does not determine
whether a model license permits a particular deployment.

```sh
python -m alpine_guard analyze --input /approved/slope.mp4 --weights /approved/pose.onnx --weights-metadata /approved/pose.json --session-id slope-001 --camera-id summit --camera-name "Summit Traverse" --zone "North Slope" --started-at 2026-01-15T09:00:00Z --root artifacts
```

Default normalized playback is 12 FPS and analysis is 3 FPS at a 640-square
model input. `--fps` must be divisible by `--analysis-fps`. Input resolution
choices are 320, 640, and 960 and must match the export. CLI options configure
confirmation duration, cooldown, inactivity duration, lost-track timeout, and
keypoint visibility threshold; additional posture thresholds live in
`RuleConfig`. Use a new session ID per new run. Existing output directories
are never overwritten.

The output contains `playback.mp4`, `poster.jpg`, incident snapshots, and a
versioned `manifest.json`. Import it with the separate validated Node CLI
shown in [operations](operations.md). Analysis does not automatically write to
the database. Missing weights cause an error, never synthetic substitution.

## Time and coordinates

The pipeline deliberately normalizes all input video to constant frame rate
with FFmpeg and retains that exact H.264/yuv420p MP4 for browser playback. It
does not rely on inconsistent `CAP_PROP_POS_MSEC` values. Time offsets are
`round(frame_index * 1000 / playback_fps)`, starting at zero. The session start
time must be provided explicitly with a timezone; incident wall-clock time is
that start time plus its media offset. Audio is removed from normalized video.

The manifest records original file hash, normalized media hash, dimensions,
duration, frame rates, timebase, model provenance, and rule configuration.
`sourceFps` means the normalized playback frame rate, not the original
variable-frame-rate stream's average. Coordinates are normalized to the exact
playback frame after reversing model letterboxing. Every incident offset
matches an exported pose frame and the frame decoded for its snapshot.

## Tracking and rules

Tracking greedily associates nearby boxes using overlap and center distance,
with a configurable lost-track timeout. IDs are anonymous and session-scoped.
There is no cross-camera matching. Close crossings can swap IDs; this tracker
does not establish a person's identity.

The fall rule requires visible shoulders and hips, a recent upright posture,
a change to horizontal torso orientation, a smaller box height with a downward
center shift, and sustained low posture. It confirms after the configured
duration and debounces until recovery with cooldown protection. Occlusion,
missing tracks, and sample gaps break confirmation continuity. Unknown is not
treated as fallen or inactive.

Prolonged inactivity independently requires a continuously visible track
within a small center displacement from a fixed anchor. It defaults to MEDIUM.
A person deliberately sitting or standing still can produce this candidate;
it is an observation for operator review, not a confirmed emergency.
All heuristic incident confidence values are null.

## Validation and limitations

Automated tests cover sustained falls, crouching, sitting, occlusion, track
loss, brief posture changes, visibility continuity, tracking timeout, repeatable
demo generation, first/last timestamps on a known-duration clip, and snapshot
alignment. A test-only adapter exercises decoding, normalization, tracking,
rules, and artifact export end to end. It is explicitly not model inference.

Snow glare, low contrast, bulky winter clothing, skis/poles, distant people,
steep camera angles, overlapping subjects, stationary crowds, and abrupt cuts
can cause missed or false candidates. The geometric tracker and heuristic
thresholds require site-specific evaluation. Analysis currently builds its
manifest in memory; long/crowded clips can consume substantial RAM. Split
long recordings into bounded sessions before analysis.

No labeled ski-slope dataset or permitted real footage/weights was supplied.
No real-model accuracy, precision, recall, or false-alarm rate has been measured.
For evaluation, use separate annotated sessions with person tracks, fall onset,
visibility intervals, and non-fall activities. Fix matching tolerances before
scoring; report per-event precision/recall, time to detection, false candidates
per camera-hour, visibility coverage, runtime, hardware, model hash, and rule
configuration. Keep tuning clips separate from held-out evaluation clips.
