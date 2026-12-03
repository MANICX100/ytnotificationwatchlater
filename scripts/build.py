#!/usr/bin/env python3
"""
Build pipeline for YouTube Notification Watch Later.

Produces:
  - unpacked/chrome/                                    (ready-to-load Chrome/Edge/Brave unpacked extension)
  - unpacked/firefox/                                   (ready-to-load Firefox unpacked extension)
  - dist/yt-notification-watch-later-vX.Y.Z-chrome.crx  (spec-compliant CRX3 package)
  - dist/yt-notification-watch-later-vX.Y.Z-firefox.xpi (Firefox XPI package)
  - dist/yt-notification-watch-later-vX.Y.Z-chrome-unpacked.zip
  - dist/yt-notification-watch-later-vX.Y.Z-firefox-unpacked.zip
  - dist/SHA256SUMS.txt
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import shutil
import struct
import zipfile
from pathlib import Path

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / "src"
UNPACKED_DIR = ROOT / "unpacked"
DIST_DIR = ROOT / "dist"

ASSET_NAME = "yt-notification-watch-later"
ZIP_FIXED_TIME = (2026, 1, 1, 0, 0, 0)
ICON_FILES = (
    "icons/icon-16.png",
    "icons/icon-32.png",
    "icons/icon-48.png",
    "icons/icon-128.png",
)
SHARED_FILES = ("content.js", "content.css", *ICON_FILES)


def encode_varint(value: int) -> bytes:
    """Encode a non-negative integer as a protobuf base-128 varint."""
    if value < 0:
        raise ValueError("varint must be non-negative")
    out = bytearray()
    while value >= 0x80:
        out.append((value & 0x7F) | 0x80)
        value >>= 7
    out.append(value)
    return bytes(out)


def encode_bytes_field(field_number: int, payload: bytes) -> bytes:
    """Encode a protobuf wire-type-2 (length-delimited) field."""
    tag = (field_number << 3) | 2
    return encode_varint(tag) + encode_varint(len(payload)) + payload


def crx_id_to_extension_id(crx_id: bytes) -> str:
    """Convert raw 16-byte CRX ID to Chrome's 32-char a-p extension ID."""
    chars = []
    for byte in crx_id:
        chars.append(chr(ord("a") + (byte >> 4)))
        chars.append(chr(ord("a") + (byte & 0x0F)))
    return "".join(chars)


def load_or_generate_key(key_path: Path | None) -> rsa.RSAPrivateKey:
    """Load an RSA PEM private key if provided, otherwise generate an ephemeral 2048-bit key."""
    if key_path and key_path.exists():
        data = key_path.read_bytes()
        key = serialization.load_pem_private_key(data, password=None)
        if not isinstance(key, rsa.RSAPrivateKey):
            raise TypeError(f"Expected RSA private key in {key_path}")
        return key

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    if key_path:
        pem = key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        )
        key_path.write_bytes(pem)
    return key


def build_zip_bytes(directory: Path) -> bytes:
    """Create a deterministic, maximally compressed ZIP archive of a directory."""
    buf = io.BytesIO()
    files = sorted(p for p in directory.rglob("*") if p.is_file())
    with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for file_path in files:
            arcname = file_path.relative_to(directory).as_posix()
            info = zipfile.ZipInfo(filename=arcname, date_time=ZIP_FIXED_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            zf.writestr(info, file_path.read_bytes())
    return buf.getvalue()


def build_crx3(zip_bytes: bytes, private_key: rsa.RSAPrivateKey) -> tuple[bytes, str]:
    """Package ZIP bytes into a Chromium-spec CRX3 binary."""
    public_key_der = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.DER,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )

    crx_id = hashlib.sha256(public_key_der).digest()[:16]
    signed_header_data = encode_bytes_field(1, crx_id)

    signed_payload = (
        b"CRX3 SignedData\x00"
        + struct.pack("<I", len(signed_header_data))
        + signed_header_data
        + zip_bytes
    )

    signature = private_key.sign(
        signed_payload,
        padding.PKCS1v15(),
        hashes.SHA256(),
    )

    asymmetric_key_proof = (
        encode_bytes_field(1, public_key_der)
        + encode_bytes_field(2, signature)
    )

    crx_file_header = (
        encode_bytes_field(2, asymmetric_key_proof)
        + encode_bytes_field(10000, signed_header_data)
    )

    crx_bytes = (
        b"Cr24"
        + struct.pack("<II", 3, len(crx_file_header))
        + crx_file_header
        + zip_bytes
    )
    return crx_bytes, crx_id_to_extension_id(crx_id)


def stage_unpacked(browser: str, manifest_path: Path) -> Path:
    """Populate unpacked/<browser>/ with clean extension files."""
    target_dir = UNPACKED_DIR / browser
    if target_dir.exists():
        shutil.rmtree(target_dir)
    target_dir.mkdir(parents=True, exist_ok=True)

    shutil.copy2(manifest_path, target_dir / "manifest.json")
    for rel in SHARED_FILES:
        src = SRC_DIR / rel
        if not src.exists():
            raise FileNotFoundError(f"Missing source asset: {src}")
        dst = target_dir / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)

    return target_dir


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Chrome & Firefox extension packages.")
    parser.add_argument(
        "--key",
        type=Path,
        default=None,
        help="Optional path to an RSA PEM private key for CRX3 signing (created if missing).",
    )
    args = parser.parse_args()

    chrome_manifest_path = SRC_DIR / "manifest.chrome.json"
    firefox_manifest_path = SRC_DIR / "manifest.firefox.json"

    chrome_manifest = json.loads(chrome_manifest_path.read_text(encoding="utf-8"))
    firefox_manifest = json.loads(firefox_manifest_path.read_text(encoding="utf-8"))

    version = chrome_manifest["version"]
    if firefox_manifest["version"] != version:
        raise ValueError(
            f"Version mismatch: chrome={version} vs firefox={firefox_manifest['version']}"
        )

    chrome_unpacked = stage_unpacked("chrome", chrome_manifest_path)
    firefox_unpacked = stage_unpacked("firefox", firefox_manifest_path)

    if DIST_DIR.exists():
        shutil.rmtree(DIST_DIR)
    DIST_DIR.mkdir(parents=True, exist_ok=True)

    chrome_zip = build_zip_bytes(chrome_unpacked)
    firefox_zip = build_zip_bytes(firefox_unpacked)

    key = load_or_generate_key(args.key)
    crx_bytes, extension_id = build_crx3(chrome_zip, key)

    prefix = f"{ASSET_NAME}-v{version}"
    outputs = {
        DIST_DIR / f"{prefix}-chrome.crx": crx_bytes,
        DIST_DIR / f"{prefix}-firefox.xpi": firefox_zip,
        DIST_DIR / f"{prefix}-chrome-unpacked.zip": chrome_zip,
        DIST_DIR / f"{prefix}-firefox-unpacked.zip": firefox_zip,
    }

    checksum_lines = []
    for path, content in outputs.items():
        path.write_bytes(content)
        digest = hashlib.sha256(content).hexdigest()
        checksum_lines.append(f"{digest}  {path.name}")
        print(f"Built {path.relative_to(ROOT)} ({len(content):,} bytes)")

    sums_path = DIST_DIR / "SHA256SUMS.txt"
    sums_path.write_text("\n".join(checksum_lines) + "\n", encoding="utf-8")
    print(f"Built {sums_path.relative_to(ROOT)}")
    print(f"Chrome CRX3 Extension ID: {extension_id}")
    print(f"Unpacked Chrome:  {chrome_unpacked.relative_to(ROOT)}/")
    print(f"Unpacked Firefox: {firefox_unpacked.relative_to(ROOT)}/")


if __name__ == "__main__":
    main()
