import argparse
import json

from .demo import generate_demo
from .pipeline import analyze


def main():
    parser = argparse.ArgumentParser(description="Alpine Guard offline media and pose artifacts")
    commands = parser.add_subparsers(dest="command", required=True)
    demo = commands.add_parser(
        "demo", help="Generate original labeled synthetic media and annotations"
    )
    demo.add_argument("--root", default="artifacts")
    analysis = commands.add_parser(
        "analyze", help="Analyze an approved local MP4 with reviewed ONNX weights"
    )
    for name in (
        "input",
        "weights",
        "weights-metadata",
        "session-id",
        "camera-id",
        "camera-name",
        "zone",
        "started-at",
    ):
        analysis.add_argument(f"--{name}", required=True)
    analysis.add_argument("--root", default="artifacts")
    analysis.add_argument("--fps", type=int, default=12)
    analysis.add_argument("--analysis-fps", type=int, default=3)
    analysis.add_argument("--resolution", type=int, choices=[320, 640, 960], default=640)
    analysis.add_argument("--confirm-ms", type=int, default=1000)
    analysis.add_argument("--cooldown-ms", type=int, default=10000)
    analysis.add_argument("--inactivity-ms", type=int, default=5000)
    analysis.add_argument("--lost-ms", type=int, default=1500)
    analysis.add_argument("--keypoint-score", type=float, default=0.4)
    args = parser.parse_args()
    try:
        if args.command == "analyze" and args.lost_ms <= 0:
            raise ValueError("--lost-ms must be positive")
        result = generate_demo(args.root) if args.command == "demo" else analyze(args)
    except (ValueError, OSError, RuntimeError) as error:
        parser.exit(1, f"{error}\n")
    print(
        json.dumps(
            {
                "sessionId": result["sessionId"],
                "sourceMode": result["sourceMode"],
                "frames": len(result["frames"]),
                "incidents": len(result["incidents"]),
            }
        )
    )


if __name__ == "__main__":
    main()
