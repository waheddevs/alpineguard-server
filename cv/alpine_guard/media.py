"""Playback media is normalized to CFR; all artifacts use exact frame-index offsets."""

import hashlib
import json
import subprocess
from pathlib import Path

import cv2
import imageio_ffmpeg


def sha256(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def artifact(root, path):
    return {
        "path": Path(path).resolve().relative_to(Path(root).resolve()).as_posix(),
        "sha256": sha256(path),
    }


def normalize(source, target, fps):
    if not Path(source).is_file() or Path(source).suffix.lower() != ".mp4":
        raise ValueError("Input must be an approved local MP4")
    subprocess.run(
        [
            imageio_ffmpeg.get_ffmpeg_exe(),
            "-nostdin",
            "-v",
            "error",
            "-i",
            str(Path(source).resolve()),
            "-map",
            "0:v:0",
            "-an",
            "-vf",
            f"fps={fps},pad=ceil(iw/2)*2:ceil(ih/2)*2",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            "-n",
            str(target),
        ],
        check=True,
    )


def write_video(target, frames, width, height, fps):
    writer = imageio_ffmpeg.write_frames(
        str(target),
        (width, height),
        fps=fps,
        codec="libx264",
        pix_fmt_in="rgb24",
        pix_fmt_out="yuv420p",
        macro_block_size=1,
        output_params=["-movflags", "+faststart"],
        ffmpeg_log_level="error",
    )
    writer.send(None)
    try:
        for frame in frames:
            writer.send(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB).tobytes())
    finally:
        writer.close()


def decode(path):
    capture = cv2.VideoCapture(str(path))
    if not capture.isOpened():
        raise ValueError("OpenCV could not open playback video")
    fps = capture.get(cv2.CAP_PROP_FPS)
    if fps <= 0:
        capture.release()
        raise ValueError("Playback FPS unavailable")
    index = 0
    try:
        while True:
            ok, frame = capture.read()
            if not ok:
                break
            yield index, round(index * 1000 / fps), frame
            index += 1
    finally:
        capture.release()


def write_manifest(path, data):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(
        json.dumps(data, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8"
    )
    temporary.replace(path)


def snapshot(path, frame):
    if not cv2.imwrite(str(path), frame):
        raise ValueError(f"Could not write snapshot: {path}")
