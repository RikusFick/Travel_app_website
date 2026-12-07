#!/usr/bin/env python3
"""Write data/about-place.json: a free "About this place" paragraph for short
guide pages, taken word for word from the owner-approved scripts.

    python3 tools/i18n/about_place.py --signoff signoff-state.json \
        --scripts <dir> [--scripts <dir> ...] --translations <dir> [...] \
        [--guides id1,id2]   # default: English guide pages under 300 words

Rules (nothing is written, translated or summarised here):
  * English: the owner-approved script only. The script's guide_gate hash
    (sha1 of script.md + pins.csv, first 12 hex) must equal the
    rikus_approved hash in the signoff state, or the guide is skipped.
  * One unbroken run of whole narration paragraphs from stop 1, the free
    sample, 80-150 words. Paid stops are never used, so nothing that is
    sold is given away.
    Paragraphs with directions or second-person text ("you", "look", "turn",
    "on your left"...) are not used, and the run must not open with a word
    that points back to earlier narration ("It", "This", "He"...).
  * Translations: the same paragraphs from the approved translated script,
    used only when that script is the one the site imported (every stop line
    in i18n/guides/<lang>.json matches it) and its paragraphs line up with
    English. Otherwise that language gets no paragraph (never English).
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LANG_DIRS = {"de": "de", "es": "es", "fr": "fr", "it": "it", "pt": "pt", "ru": "ru", "ja": "ja", "hi": "hi", "zh": "zh-Hans"}
_spec = importlib.util.spec_from_file_location("import_scripts", Path(__file__).with_name("import_scripts.py"))
IMP = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(IMP)

DIRECTIONS = re.compile(r"\b(you|your|you're|yours|yourself|look|turn|stand|walk|listen|ahead|behind|left|right|here|this stop|next stop|earwise|offline|draft|beta|test)\b", re.I)
OPENER = re.compile(r"^(He|She|It|They|This|That|These|Those|Its|Their|His|Her|There|Then|But|And|So|Because|Here|Also|Now|Today|Even|Yet|Later|Still|Both|Each|Inside|Above|Below|Beyond|Further|Nearby)\b")
BACKREF = re.compile(r"\b(it|its|they|them|their|he|she|his|him|her|this|that|these|those|the same|such|there|then|also|again|too|another|other|both|older|earlier|background|message)\b", re.I)


def gate_hash(script: Path) -> set[str]:
    pins = script.with_name(script.name.replace("-script.md", "-pins.csv"))
    sb = script.read_bytes()
    pb = pins.read_bytes() if pins.exists() else b""
    lf = pb.replace(b"\r\n", b"\n")
    return {hashlib.sha1(sb + v).hexdigest()[:12] for v in (pb, lf, lf.replace(b"\n", b"\r\n"))}


def pick(en: dict):
    for num in sorted(en["stops"])[:1]:  # stop 1 only: the free sample
        ps = en["stops"][num]["paragraphs"]
        for i in range(len(ps)):
            first = IMP.first_sentence(ps[i])
            if OPENER.match(ps[i]) or BACKREF.search(first) or len(first.split()) < 6:
                continue
            run, words = [], 0
            for j in range(i, len(ps)):
                w = len(ps[j].split())
                if DIRECTIONS.search(ps[j]) or "?" in ps[j] or words + w > 150:
                    break
                run.append((num, j))
                words += w
                if words >= 80:
                    return run, words
    return [], 0


def approved_hashes(path: Path) -> dict:
    out = {}

    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if isinstance(v, dict) and isinstance(v.get("rikus_approved"), dict):
                    out[k] = v["rikus_approved"]
                else:
                    walk(v)
    walk(json.loads(path.read_text(encoding="utf-8")))
    return out


def short_guides() -> list[str]:
    audio_ids = set(json.loads((ROOT / "data/audio.json").read_text())["guides"])
    out = []
    for sm in re.findall(r"<loc>https://getearwise\.com/([a-z0-9-]+)/</loc>", (ROOT / "sitemap.xml").read_text()):
        page = ROOT / sm / "index.html"
        if sm in ("guides", "tips") or len(sm) <= 2 or not page.exists():
            continue
        text = re.sub(r"<script.*?</script>|<style.*?</style>|<[^>]+>", " ", page.read_text(encoding="utf-8"), flags=re.S)
        if len(text.split()) < 300 and ('class="buy-block' in page.read_text(encoding="utf-8") or sm in audio_ids):
            out.append(sm)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--signoff", required=True, type=Path)
    ap.add_argument("--scripts", action="append", type=Path, default=[])
    ap.add_argument("--translations", action="append", type=Path, default=[])
    ap.add_argument("--guides", default="")
    args = ap.parse_args()
    approved = approved_hashes(args.signoff)
    guides = [g for g in args.guides.split(",") if g] or short_guides()
    out = {"_about": json.loads((ROOT / "data/about-place.json").read_text()).get("_about", "") if (ROOT / "data/about-place.json").exists() else ""}
    for gid in guides:
        want = (approved.get(gid) or {}).get("hash")
        en_path = next((p for d in args.scripts for p in d.rglob(f"{gid}-script.md") if "translations" not in p.parts and want in gate_hash(p)), None)
        if not en_path:
            print(f"{gid}: no script at the approved hash, skipped")
            continue
        en = IMP.parse_script(en_path)
        run, words = pick(en)
        if not run:
            print(f"{gid}: no 80-150 word run without directions, skipped")
            continue
        row = {"source": {"script_hash": want, "approved": approved[gid].get("date"), "paragraphs": [f"{n}.{j + 1}" for n, j in run]},
               "en": " ".join(en["stops"][n]["paragraphs"][j] for n, j in run)}
        for code, d in LANG_DIRS.items():
            site = (json.loads((ROOT / f"i18n/guides/{code}.json").read_text(encoding="utf-8")).get(gid) or {}).get("stops") or {}
            tp = next((p for t in args.translations for p in list(t.rglob(f"{d}/{gid}-script.md")) + list(t.rglob(f"{d}/scripts/{gid}-script.md"))), None)
            if not site or not tp:
                continue
            tr = IMP.parse_script(tp)
            same = all(tr["stops"].get(int(n)) and IMP.first_sentence(tr["stops"][int(n)]["paragraphs"][0]) == s.get("line") for n, s in site.items() if s.get("line"))
            lined = all(tr["stops"].get(n) and len(tr["stops"][n]["paragraphs"]) == len(en["stops"][n]["paragraphs"]) for n, _ in run)
            if same and lined:
                row[code] = ("" if code in ("ja", "zh") else " ").join(tr["stops"][n]["paragraphs"][j] for n, j in run)
        out[gid] = row
        print(f"{gid}: {words} words, {len(row) - 2} translations")
    (ROOT / "data/about-place.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
