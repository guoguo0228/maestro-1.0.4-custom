"""Build the four public Custom 7 assets from the published Custom 6 Windows ZIP."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
from tempfile import TemporaryDirectory
import zipfile

from apply_transcript_update import ROOT, build, sha256

BASE_ZIP = "dee4c4c4830d65a1273b0d63c9deb3f4394e586518387abfeba72486410c2a20"
ZIP_NAME = "maestro-1.0.4-custom.7-win-package.zip"
STAMP = (2026, 12, 11, 0, 0, 0)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def file_record(directory, name):
    path = directory / name
    return {"path": name, "bytes": path.stat().st_size, "sha256": sha256(path)}


def valid_name(name):
    path = PurePosixPath(name)
    return not path.is_absolute() and path.as_posix() == name and ".." not in path.parts and "\\" not in name and ":" not in name


def write_zip(directory, output, names):
    with zipfile.ZipFile(output, "x", compression=zipfile.ZIP_DEFLATED) as target:
        for name in sorted(names):
            entry = zipfile.ZipInfo(name, STAMP)
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            with (directory / name).open("rb") as src, target.open(entry, "w") as dst:
                shutil.copyfileobj(src, dst, 2 * 1024 * 1024)


def package(previous, output):
    require(sha256(previous) == BASE_ZIP, "Unexpected public Custom 6 ZIP.")
    if output.exists():
        raise FileExistsError(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="maestro-package-", dir=output.parent) as tmp:
        temp = Path(tmp)
        contents, assets = temp / "contents", temp / "assets"
        contents.mkdir()
        assets.mkdir()
        with zipfile.ZipFile(previous) as old:
            old_names = old.namelist()
            require(len(old_names) == len(set(old_names)) == 326 and all(valid_name(n) for n in old_names), "Unexpected baseline inventory.")
            old_manifest = json.loads(old.read("BUILD_MANIFEST.json"))
            inventory = {entry["path"]: entry for entry in old_manifest["files"]}
            require(set(old_names) == inventory.keys() | {"BUILD_MANIFEST.json", "SHA256SUMS.txt"}, "Incomplete baseline manifest.")
            for name in sorted(inventory):
                if name == "Install-Candidate.cjs":
                    continue
                if name == "app.asar":
                    destination = temp / "baseline.asar"
                else:
                    require(name == "external-cli/.maestro-external-cli-staging" or
                            name.startswith(("external-cli/resources/", "prompts/core/")), "Unexpected payload class.")
                    destination = contents / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                with old.open(name) as src, destination.open("xb") as dst:
                    shutil.copyfileobj(src, dst, 2 * 1024 * 1024)
                require(destination.stat().st_size == inventory[name]["bytes"] and sha256(destination) == inventory[name]["sha256"],
                        "Baseline manifest mismatch.")
        patch = build(temp / "baseline.asar", contents / "app.asar")
        shutil.copyfile(ROOT / "release/Install-Candidate.cjs", contents / "Install-Candidate.cjs")
        files = [file_record(contents, name) for name in sorted(inventory)]
        manifest = {
            "schemaVersion": old_manifest["schemaVersion"], "candidate": "Maestro 1.0.4 Custom 7",
            "checkedAtUTC": "2026-12-11T04:41:31Z",
            "source": {"path": "v1.0.4-custom.6/app.asar", "bytes": patch["sourceBytes"], "sha256": patch["sourceSha256"]},
            "output": {"path": "app.asar", "bytes": patch["targetBytes"], "sha256": patch["targetSha256"]},
            "scope": {"platform": "Windows x64", "modelRequests": 0},
            "archiveVerification": {"comparedTo": "v1.0.4-custom.6", "packedEntries": 34757, "unpackedEntries": 204,
                                    "nodeModulesDifferences": 0, "addedEntriesCount": 2, "modifiedEntriesCount": 13, "deletedEntriesCount": 0},
            "externalCli": old_manifest["externalCli"], "prompts": old_manifest["prompts"],
            "regression": {"report": "release/validation-custom.7.md", "functionalChecks": 8},
            "release": {"tag": patch["targetTag"], "platform": "win32-x64", "installerPolicyDefault": "preserve",
                        "optIn": ["--add-work-dir", "--add-desktop"],
                        "sourceUrl": "https://github.com/guoguo0228/maestro-1.0.4-custom/tree/v1.0.4-custom.7",
                        "licenseUrl": "https://github.com/guoguo0228/maestro-1.0.4-custom/blob/v1.0.4-custom.7/LICENSE"},
            "files": files,
        }
        (contents / "BUILD_MANIFEST.json").write_bytes((json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode())
        members = {entry["path"]: entry["sha256"] for entry in files}
        members["BUILD_MANIFEST.json"] = sha256(contents / "BUILD_MANIFEST.json")
        (contents / "SHA256SUMS.txt").write_bytes("".join(f"{digest}  {name}\n" for name, digest in sorted(members.items())).encode())
        members["SHA256SUMS.txt"] = sha256(contents / "SHA256SUMS.txt")
        archive = assets / ZIP_NAME
        write_zip(contents, archive, members)
        with zipfile.ZipFile(archive) as packed:
            require(len(packed.namelist()) == len(members) and set(packed.namelist()) == members.keys(), "Output ZIP inventory mismatch.")
            for name, digest in members.items():
                with packed.open(name) as stream:
                    require(hashlib.file_digest(stream, "sha256").hexdigest() == digest, "Output ZIP digest mismatch: " + name)
        for name in ("BUILD_MANIFEST.json", "SHA256SUMS.txt"):
            shutil.copyfile(contents / name, assets / name)
        (assets / (ZIP_NAME + ".sha256")).write_bytes((sha256(archive) + "  " + ZIP_NAME + "\n").encode())
        assets.rename(output)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--previous-zip", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True, help="New directory for the four release assets")
    args = parser.parse_args()
    print(package(args.previous_zip.resolve(), args.out.resolve()))
