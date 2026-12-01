"""Builds the onnxruntime archives that scripts/fetch-layout.ts fetches (design §8.5).

The maintainer runs this once per onnxruntime version; CI never does. The
outputs are uploaded to the GitHub Release `onnxruntime-<version>` of this
repository, and their SHA-256 hashes go into scripts/layout-version.json.

Input: Microsoft's NuGet package `Microsoft.ML.OnnxRuntime` of the version in
layout-version.json, from

    https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/<version>/microsoft.ml.onnxruntime.<version>.nupkg

The package is checked against `onnxruntime.nuget.sha256` in
layout-version.json before anything else reads it. Members are read by name
and written into new archives; nothing is extracted to disk, so the script
needs no container.

Each archive holds only what the app ships: the library, `LICENSE` and
`ThirdPartyNotices.txt`, at the paths layout-version.json names. The Linux
copies of the two text files get LF line endings, as in Microsoft's Linux
tgz, so the third-party license list stays the same as before. Timestamps,
owners and compression settings are fixed, so the same package gives the same
archives.

Usage, from the repository root:

    python3 -I scripts/repack-onnxruntime.py <nupkg> <output folder>

Release steps:

1. Write the new version, the NuGet package's SHA-256 and the paths in
   layout-version.json, then run the script.
2. Create the release `onnxruntime-<version>` with the two archives as assets.
3. Write the printed SHA-256 hashes into layout-version.json.
"""

import gzip
import hashlib
import io
import json
import sys
import tarfile
import zipfile
from pathlib import Path

VERSION_FILE = Path(__file__).resolve().parent / "layout-version.json"
READ_CHUNK_BYTES = 1024 * 1024
# 1980-01-01, the earliest time a zip entry can carry.
FIXED_DATE_TIME = (1980, 1, 1, 0, 0, 0)
FIXED_MTIME = 315532800
LIBRARY_MODE = 0o755
TEXT_MODE = 0o644
NUGET_LICENSE = "LICENSE"
NUGET_NOTICES = "ThirdPartyNotices.txt"
NUGET_LIBRARIES = {
    "linux": "runtimes/linux-x64/native/libonnxruntime.so",
    "windows": "runtimes/win-x64/native/onnxruntime.dll",
}


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        while chunk := file.read(READ_CHUNK_BYTES):
            digest.update(chunk)
    return digest.hexdigest()


def write_tgz(path: Path, members: list[tuple[str, bytes, int]]) -> None:
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w", format=tarfile.PAX_FORMAT) as tar:
        for name, data, mode in members:
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = mode
            info.mtime = FIXED_MTIME
            tar.addfile(info, io.BytesIO(data))
    with path.open("wb") as file, gzip.GzipFile(
        filename="", mode="wb", fileobj=file, compresslevel=9, mtime=0
    ) as compressed:
        compressed.write(raw.getvalue())


def write_zip(path: Path, members: list[tuple[str, bytes, int]]) -> None:
    with zipfile.ZipFile(path, "w") as archive:
        for name, data, mode in members:
            info = zipfile.ZipInfo(name, date_time=FIXED_DATE_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = mode << 16
            archive.writestr(info, data, compresslevel=9)


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit("usage: repack-onnxruntime.py <nupkg> <output folder>")
    nupkg = Path(sys.argv[1])
    output = Path(sys.argv[2])

    onnxruntime = json.loads(VERSION_FILE.read_text(encoding="utf-8"))["onnxruntime"]
    expected = onnxruntime["nuget"]["sha256"]
    actual = sha256_of(nupkg)
    if actual != expected:
        sys.exit(f"SHA-256 mismatch for {nupkg}: expected {expected}, got {actual}")

    output.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(nupkg) as package:
        license_text = package.read(NUGET_LICENSE)
        notices_text = package.read(NUGET_NOTICES)
        for os_name, nuget_library in NUGET_LIBRARIES.items():
            asset = onnxruntime["assets"][os_name]
            library = package.read(nuget_library)
            if os_name == "linux":
                license_bytes = license_text.replace(b"\r\n", b"\n")
                notices_bytes = notices_text.replace(b"\r\n", b"\n")
            else:
                license_bytes = license_text
                notices_bytes = notices_text
            members = sorted(
                [
                    (asset["library"], library, LIBRARY_MODE),
                    (asset["license"], license_bytes, TEXT_MODE),
                    (asset["notices"], notices_bytes, TEXT_MODE),
                ]
            )
            path = output / asset["file"]
            if asset["file"].endswith(".tgz"):
                write_tgz(path, members)
            elif asset["file"].endswith(".zip"):
                write_zip(path, members)
            else:
                sys.exit(f"Unknown archive type: {asset['file']}")
            print(f"{sha256_of(path)}  {path}")


if __name__ == "__main__":
    main()
