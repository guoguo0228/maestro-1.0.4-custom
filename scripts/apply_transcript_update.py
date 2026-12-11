"""Reproduce the Custom 7 ASAR from a pinned public Custom 6 ASAR and the tracked overlay."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
OVERLAY = ROOT / "release/transcript-update.json"


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def build(baseline, output):
    patch = json.loads(OVERLAY.read_text(encoding="utf-8"))
    if baseline.stat().st_size != patch["sourceBytes"] or sha256(baseline) != patch["sourceSha256"]:
        raise ValueError("Expected the app.asar from v1.0.4-custom.6.")
    if output.exists():
        raise FileExistsError(output)
    for name, change in patch["members"].items():
        if sha256(ROOT / "work" / name) != change["after"]:
            raise ValueError(f"Source differs from the accepted overlay: {name}")
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="maestro-asar-", dir=output.parent) as tmp:
        built = Path(tmp) / "app.asar"
        command = ["node", str(ROOT / "scripts/build_release_asar.js"), "--source", str(baseline),
                   "--expected-source-prefix", patch["sourceSha256"], "--work", str(ROOT / "work"), "--output", str(built)]
        run = subprocess.run(command, check=True, stdout=subprocess.PIPE, encoding="utf-8")
        stats = json.loads(run.stdout)
        changes = stats["changesVsSource"]
        added = {k for k, v in patch["members"].items() if v["before"] is None}
        modified = set(patch["members"]) - added
        if changes["removedCount"] or set(changes["added"]) != added or set(changes["modified"]) != modified:
            raise ValueError("Unexpected difference from the public baseline.")
        if built.stat().st_size != patch["targetBytes"] or sha256(built) != patch["targetSha256"]:
            raise ValueError("Rebuilt ASAR differs from the accepted release.")
        os.rename(built, output)
    return patch


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    print(build(args.baseline.resolve(), args.output.resolve())["targetSha256"])
