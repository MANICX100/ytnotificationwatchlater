#!/usr/bin/env python3
"""Verification tests for Chrome CRX3, Firefox XPI, and unpacked builds."""

from __future__ import annotations

import hashlib
import io
import json
import struct
import unittest
import zipfile
from pathlib import Path

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
UNPACKED_CHROME = ROOT / "unpacked" / "chrome"
UNPACKED_FIREFOX = ROOT / "unpacked" / "firefox"
DIST_DIR = ROOT / "dist"


def decode_varint(buf: bytes, offset: int) -> tuple[int, int]:
    result = 0
    shift = 0
    while True:
        byte = buf[offset]
        offset += 1
        result |= (byte & 0x7F) << shift
        if not (byte & 0x80):
            return result, offset
        shift += 7


def parse_protobuf_fields(buf: bytes) -> list[tuple[int, int, bytes]]:
    fields = []
    offset = 0
    while offset < len(buf):
        tag, offset = decode_varint(buf, offset)
        field_number = tag >> 3
        wire_type = tag & 0x07
        if wire_type != 2:
            raise AssertionError(f"Unexpected wire type {wire_type} for field {field_number}")
        length, offset = decode_varint(buf, offset)
        payload = buf[offset : offset + length]
        offset += length
        fields.append((field_number, wire_type, payload))
    return fields


class BuildVerificationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.chrome_manifest = json.loads(
            (UNPACKED_CHROME / "manifest.json").read_text(encoding="utf-8")
        )
        self.firefox_manifest = json.loads(
            (UNPACKED_FIREFOX / "manifest.json").read_text(encoding="utf-8")
        )
        self.version = self.chrome_manifest["version"]

    def test_unpacked_directories_and_manifests(self) -> None:
        self.assertEqual(self.chrome_manifest["manifest_version"], 3)
        self.assertEqual(self.firefox_manifest["manifest_version"], 3)
        self.assertEqual(self.chrome_manifest["version"], self.firefox_manifest["version"])
        self.assertNotIn("background", self.chrome_manifest)
        self.assertNotIn("background", self.firefox_manifest)
        self.assertNotIn("permissions", self.chrome_manifest)
        self.assertNotIn("permissions", self.firefox_manifest)

        # Chrome vs Firefox specifics
        self.assertEqual(self.chrome_manifest["minimum_chrome_version"], "111")
        self.assertNotIn("browser_specific_settings", self.chrome_manifest)
        gecko = self.firefox_manifest["browser_specific_settings"]["gecko"]
        self.assertTrue(gecko["id"])
        self.assertEqual(gecko["strict_min_version"], "128.0")

        # Verify all declared files & icon dimensions exist
        for base in (UNPACKED_CHROME, UNPACKED_FIREFOX):
            for rel in ("manifest.json", "content.js", "content.css"):
                self.assertTrue((base / rel).is_file(), f"Missing {base / rel}")
            for size in (16, 32, 48, 128):
                icon_path = base / "icons" / f"icon-{size}.png"
                self.assertTrue(icon_path.is_file(), f"Missing {icon_path}")
                with Image.open(icon_path) as img:
                    self.assertEqual(img.size, (size, size))

    def test_firefox_xpi_archive(self) -> None:
        xpi_path = DIST_DIR / f"yt-notification-watch-later-v{self.version}-firefox.xpi"
        self.assertTrue(xpi_path.is_file(), f"Missing {xpi_path}")
        with zipfile.ZipFile(xpi_path, "r") as zf:
            self.assertIsNone(zf.testzip())
            names = set(zf.namelist())
            self.assertIn("manifest.json", names)
            self.assertIn("content.js", names)
            self.assertIn("content.css", names)
            manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
            self.assertIn("browser_specific_settings", manifest)

    def test_chrome_crx3_binary_and_cryptographic_signature(self) -> None:
        crx_path = DIST_DIR / f"yt-notification-watch-later-v{self.version}-chrome.crx"
        self.assertTrue(crx_path.is_file(), f"Missing {crx_path}")
        raw = crx_path.read_bytes()

        # 1. Magic, version, header size
        self.assertEqual(raw[:4], b"Cr24")
        version, header_len = struct.unpack("<II", raw[4:12])
        self.assertEqual(version, 3)
        self.assertLessEqual(header_len, 1 << 18)

        header_bytes = raw[12 : 12 + header_len]
        zip_bytes = raw[12 + header_len :]

        # 2. Parse CrxFileHeader protobuf
        header_fields = parse_protobuf_fields(header_bytes)
        proofs = [payload for fnum, _, payload in header_fields if fnum == 2]
        signed_headers = [payload for fnum, _, payload in header_fields if fnum == 10000]
        self.assertEqual(len(proofs), 1)
        self.assertEqual(len(signed_headers), 1)

        signed_header_data = signed_headers[0]
        signed_data_fields = dict((fnum, payload) for fnum, _, payload in parse_protobuf_fields(signed_header_data))
        crx_id = signed_data_fields[1]
        self.assertEqual(len(crx_id), 16)

        proof_fields = dict((fnum, payload) for fnum, _, payload in parse_protobuf_fields(proofs[0]))
        pub_der = proof_fields[1]
        signature = proof_fields[2]

        # 3. Verify crx_id matches SHA-256(public_key)[:16]
        self.assertEqual(crx_id, hashlib.sha256(pub_der).digest()[:16])

        # 4. Verify RSA PKCS#1 v1.5 SHA-256 signature over exact CRX3 signed payload
        signed_payload = (
            b"CRX3 SignedData\x00"
            + struct.pack("<I", len(signed_header_data))
            + signed_header_data
            + zip_bytes
        )
        public_key = serialization.load_der_public_key(pub_der)
        public_key.verify(signature, signed_payload, padding.PKCS1v15(), hashes.SHA256())

        # 5. Verify embedded ZIP archive is intact
        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            self.assertIsNone(zf.testzip())
            names = set(zf.namelist())
            self.assertIn("manifest.json", names)
            self.assertIn("content.js", names)
            self.assertIn("content.css", names)

    def test_unpacked_zips_and_sha256sums(self) -> None:
        sums_path = DIST_DIR / "SHA256SUMS.txt"
        self.assertTrue(sums_path.is_file())
        lines = [line.strip() for line in sums_path.read_text(encoding="utf-8").splitlines() if line.strip()]
        self.assertEqual(len(lines), 4)
        for line in lines:
            expected_hash, filename = line.split("  ", 1)
            artifact = DIST_DIR / filename
            self.assertTrue(artifact.is_file(), f"Missing artifact {filename}")
            actual_hash = hashlib.sha256(artifact.read_bytes()).hexdigest()
            self.assertEqual(actual_hash, expected_hash)


if __name__ == "__main__":
    unittest.main()
