"""Exercise the public Windows installer on stock and Custom 6 runtime copies."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
from tempfile import TemporaryDirectory
import zipfile

TARGET = "4b034a61bec89112ed694ee03421b84f6c2c2b4249fa813ff4ce7a7849aabbfb"
STOCK = "28ecd0b6c38f4e121f3a9b406154bf0457e40a9279521427701ccc2b5970686e"
PUBLIC6 = "5943816a899752c012c01d5754101458a4bd402f1645d31a5affb2785a7774a9"
BASE_ZIP = "dee4c4c4830d65a1273b0d63c9deb3f4394e586518387abfeba72486410c2a20"


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def destinations(manifest):
    mapping = {}
    for item in manifest["files"]:
        name = item["path"]
        if name.startswith("external-cli/resources/"):
            mapping[name] = name.removeprefix("external-cli/resources/")
        elif name == "app.asar" or name.startswith("prompts/core/"):
            mapping[name] = name
    return mapping


def verify_native(resources):
    with (resources / "app.asar").open("rb") as f:
        _, _, _, size = struct.unpack("<IIII", f.read(16))
        tree = json.loads(f.read(size))
    def walk(node, prefix=""):
        for name, value in node["files"].items():
            key = prefix + name
            if "files" in value:
                yield from walk(value, key + "/")
            elif value.get("unpacked"):
                yield key, value
    found = 0
    for name, node in walk(tree):
        file = resources / "app.asar.unpacked" / name
        if not file.exists() and "arm64" in name:
            continue
        if file.stat().st_size != node["size"] or (node.get("integrity") and digest(file) != node["integrity"]["hash"]):
            raise ValueError(f"Unpacked native resource differs: {name}")
        found += 1
    return found


def exercise(temp, label, baseline, stock, previous_zip, installer, manifest):
    case = temp / label
    programs = case / "ProgramFiles"
    resources = programs / "Maestro 1.0.4/resources"
    shutil.copytree(stock, resources)
    if label == "custom6":
        with zipfile.ZipFile(previous_zip) as prior:
            mapping = destinations(json.loads(prior.read("BUILD_MANIFEST.json")))
            for name, dest in mapping.items():
                target = resources / dest
                target.parent.mkdir(parents=True, exist_ok=True)
                with prior.open(name) as src, target.open("wb") as dst:
                    shutil.copyfileobj(src, dst)
    assert digest(resources / "app.asar") == baseline
    env = {k: v for k, v in os.environ.items() if k.upper() in
           {"PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "COMSPEC", "OS", "PROCESSOR_ARCHITECTURE"}}
    data = case / "LocalAppData"
    env.update(PROGRAMFILES=str(programs), LOCALAPPDATA=str(data), APPDATA=str(case / "roaming"),
               USERPROFILE=str(case), TEMP=str(case), TMP=str(case))
    # Exercise the documented command with a synthetic Windows profile and target.
    command = ["node", str(installer / "Install-Candidate.cjs")]
    effective = subprocess.check_output(["node", "-p", "process.env.ProgramFiles"], env=env, text=True).strip()
    assert Path(effective).resolve() == programs and resources.resolve().is_relative_to(temp)
    first = subprocess.run(command, env=env, cwd=installer, capture_output=True, text=True, check=True)
    result = json.loads(first.stdout)
    backup = Path(result["backup"]).resolve()
    assert backup.is_relative_to(data.resolve())
    records = json.loads((backup / "backup.json").read_bytes())
    saved = next(x for x in records if Path(x["target"]).resolve() == (resources / "app.asar").resolve())
    assert digest(Path(saved["saved"])) == saved["sha256"] == baseline
    mapping = destinations(manifest)
    for name, rel in mapping.items():
        assert digest(installer / name) == digest(resources / rel)
    assert digest(resources / "app.asar") == TARGET and not result["policyUpdated"]
    native = verify_native(resources)
    second = subprocess.run(command, env=env, cwd=installer, capture_output=True, text=True, check=True)
    repeated = json.loads(second.stdout)
    assert repeated["alreadyInstalled"] and repeated["backup"] is None and repeated["filesVerified"] == len(mapping)
    assert list(backup.parent.iterdir()) == [backup] and digest(Path(saved["saved"])) == baseline
    return {"baseline": baseline, "installedSha256": TARGET, "mappedFiles": len(mapping), "nativeFiles": native,
            "firstExit": first.returncode, "repeatExit": second.returncode, "originalBackupVerified": True}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stock-resources", type=Path, required=True, help="resources from the official Windows x64 setup, extracted offline")
    parser.add_argument("--previous-zip", type=Path, required=True)
    parser.add_argument("--release-zip", type=Path, required=True)
    parser.add_argument("--scratch", type=Path, required=True, help="Existing short temporary directory")
    args = parser.parse_args()
    assert os.name == "nt" and digest(args.stock_resources / "app.asar") == STOCK and digest(args.previous_zip) == BASE_ZIP
    with TemporaryDirectory(prefix="mx7-", dir=args.scratch.resolve()) as tmp:
        temp = Path(tmp)
        content = temp / "zip"
        with zipfile.ZipFile(args.release_zip) as archive:
            for name in archive.namelist():
                assert (content / name).resolve().is_relative_to(content) and "\\" not in name and ":" not in name
            archive.extractall(content)
        assert digest(content / "app.asar") == TARGET
        manifest = json.loads((content / "BUILD_MANIFEST.json").read_bytes())
        for version, sha in (("official", STOCK), ("custom6", PUBLIC6)):
            print(json.dumps(exercise(temp, version, sha, args.stock_resources, args.previous_zip,
                                      content, manifest)), flush=True)
