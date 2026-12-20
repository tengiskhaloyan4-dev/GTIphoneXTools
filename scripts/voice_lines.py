#!/usr/bin/env python3
"""Generate GTIphoneXTools tutorial voice clips 091+ with Microsoft Edge TTS.

Install: python -m pip install edge-tts
Test:    python scripts/voice_lines.py --test 5
Full:    python scripts/voice_lines.py
"""
from __future__ import annotations

import argparse
import asyncio
import csv
import sys
import zipfile
from pathlib import Path

import edge_tts

ROOT = Path(__file__).resolve().parents[1]
CSV_PATH = ROOT / "new_voice_lines.csv"
DEFAULT_OUTPUT = ROOT / "generated_voice"
DEFAULT_ZIP = ROOT / "new_voice_lines.zip"
VOICE = "ru-RU-DmitryNeural"


def read_lines():
    with CSV_PATH.open("r", encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    if not rows:
        raise ValueError(f"No voice lines found in {CSV_PATH}")
    expected = 91
    for row in rows:
        line_id = int(row["id"])
        if line_id != expected:
            raise ValueError(f"Expected line {expected:03d}, got {line_id:03d}")
        if row["filename"] != f"{line_id:03d}.mp3":
            raise ValueError(f"Unexpected filename for line {line_id}: {row['filename']}")
        if not row["text"].strip():
            raise ValueError(f"Empty text for line {line_id}")
        expected += 1
    return rows


async def generate(rows, output_dir: Path, voice: str, rate: str):
    output_dir.mkdir(parents=True, exist_ok=True)
    for index, row in enumerate(rows, start=1):
        destination = output_dir / row["filename"]
        print(f"[{index}/{len(rows)}] {row['filename']} — {row['text']}", flush=True)
        communicate = edge_tts.Communicate(row["text"], voice=voice, rate=rate)
        await communicate.save(str(destination))
        if not destination.is_file() or destination.stat().st_size == 0:
            raise RuntimeError(f"Edge TTS did not create a valid file: {destination}")


def make_zip(output_dir: Path, zip_path: Path):
    files = sorted(output_dir.glob("[0-9][0-9][0-9].mp3"))
    if not files:
        raise RuntimeError(f"No generated MP3 files found in {output_dir}")
    zip_path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path in files:
            archive.write(path, arcname=path.name)
    print(f"ZIP created: {zip_path} ({len(files)} MP3 files)", flush=True)


def main():
    parser = argparse.ArgumentParser(description="Generate tutorial voice clips 091+ using Edge TTS.")
    parser.add_argument("--test", nargs="?", const=5, type=int, metavar="N",
                        help="generate only the first N lines (default: 5); no ZIP is created")
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--zip-path", type=Path, default=DEFAULT_ZIP)
    parser.add_argument("--voice", default=VOICE)
    parser.add_argument("--rate", default="+0%")
    args = parser.parse_args()

    rows = read_lines()
    if args.test is not None:
        if args.test < 1:
            parser.error("--test N must be at least 1")
        rows = rows[:args.test]
    try:
        asyncio.run(generate(rows, args.output_dir, args.voice, args.rate))
    except KeyboardInterrupt:
        print("Generation interrupted.", file=sys.stderr)
        return 130
    if args.test is None:
        make_zip(args.output_dir, args.zip_path)
    else:
        print(f"Test complete: {len(rows)} MP3 files in {args.output_dir}. No ZIP created.")


if __name__ == "__main__":
    raise SystemExit(main())
