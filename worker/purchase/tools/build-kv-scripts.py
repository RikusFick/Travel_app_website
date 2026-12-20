#!/usr/bin/env python3
"""Build Cloudflare KV bulk-put payloads for guide read-along scripts.

Paid and free read-along text is stored in the Worker KV namespace ENTITLEMENTS
under script:<guideId>:<lang>, not in the public website. This script reads the
approved markdown scripts and writes a wrangler bulk file. It does not upload.

  python3 worker/purchase/tools/build-kv-scripts.py \\
    --scripts /path/to/scripts/<country> \\
    --out /tmp/kv-scripts.json

Language folders use zh-Hans for Chinese; KV keys use zh, matching GET /script.
Do not commit the generated JSON. Upload only after the country is merged:

  npx wrangler kv bulk put /tmp/kv-scripts.json --remote
"""
from __future__ import annotations

import argparse
import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
LANG_DIRS = {
    "en": "en",
    "de": "de",
    "es": "es",
    "fr": "fr",
    "it": "it",
    "pt": "pt",
    "ru": "ru",
    "ja": "ja",
    "hi": "hi",
    "zh": "zh-Hans",
}

_spec = importlib.util.spec_from_file_location(
    "import_scripts", ROOT / "tools/i18n/import_scripts.py"
)
IMP = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(IMP)


def payload_for(path: Path) -> dict:
    parsed = IMP.parse_script(path)
    stops = []
    for number in sorted(parsed["stops"]):
        stop = parsed["stops"][number]
        stops.append(
            {
                "number": number,
                "title": stop["title"],
                "paragraphs": stop["paragraphs"] + stop["fun"],
            }
        )
    if not stops:
        raise SystemExit(f"no stops in {path}")
    return {"stops": stops}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--scripts", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--only", default="", help="Comma-separated guide ids")
    args = parser.parse_args()
    wanted = {part.strip() for part in args.only.split(",") if part.strip()}
    english = args.scripts / "en"
    if not english.is_dir():
        raise SystemExit(f"missing English scripts: {english}")
    entries = []
    guides = 0
    for script in sorted(english.glob("*-script.md")):
        guide_id = script.name[: -len("-script.md")]
        if wanted and guide_id not in wanted:
            continue
        guides += 1
        for lang, folder in LANG_DIRS.items():
            path = args.scripts / folder / f"{guide_id}-script.md"
            if not path.exists():
                raise SystemExit(f"missing script: {path}")
            value = json.dumps(payload_for(path), ensure_ascii=False, separators=(",", ":"))
            entries.append({"key": f"script:{guide_id}:{lang}", "value": value})
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(entries, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {len(entries)} KV entries for {guides} guides to {args.out}")


if __name__ == "__main__":
    main()
