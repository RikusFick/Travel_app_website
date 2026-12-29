#!/usr/bin/env python3
"""Put the free stop 1 read-along into every paid guide page, in all languages.

Standing rule (Rikus, 25 Dec 2026): every paid guide page shows the free
stop 1 read-along as real text in its HTML, in every language, in exactly the
same <details class="read-along"> markup as the free guide pages. Later paid
stops stay locked.

The public data holds ONLY stop 1: data/first-stop-read-along.json.

Add or update a country (any published or future country):
  python3 tools/i18n/read_along.py --catalog /path/to/travel_app/src/data/catalog/guides --only guide1,guide2
  python3 tools/i18n/read_along.py --scripts /path/to/scripts --text-packs /path/to/app/src/data/textPacks.json
  python3 tools/i18n/read_along.py --sources sources.json   # format of import_scripts.py
Then run python3 tools/i18n/build.py. The build applies this automatically.

  --apply-existing   update existing English and translated pages in place,
                     without regenerating unrelated pages
  --check            fail if any paid guide page lacks stop 1 in its language
"""
from __future__ import annotations

import argparse
import hashlib
import html
import importlib.util
import json
import re
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DATA = "data/first-stop-read-along.json"
SCRIPT_VERSION = "20261229declutter"

_spec = importlib.util.spec_from_file_location("earwise_read_along_import", HERE / "import_scripts.py")
IMP = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(IMP)
LANG_DIRS = {"en": "en", **IMP.LANG_DIRS}

def load(path: Path, default=None):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default

def save(path: Path, data) -> None:
    text = json.dumps(data, ensure_ascii=False, indent=1, sort_keys=True) + "\n"
    if not path.exists() or path.read_text(encoding="utf-8") != text:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

def norm(s: str) -> str:
    return " ".join(html.unescape(str(s)).split())

def clean(paragraphs) -> list[str]:
    out = []
    for raw in paragraphs or []:
        p = " ".join(str(raw).split())
        if not p:
            continue
        # Location and playback metadata are not part of the narration.
        if re.match(r"^\*\*[^*]{1,40}[:：]\*\*", p):
            continue
        if re.match(r"^(Play|Playback|Trigger radius)\s*:", p, re.I):
            continue
        p = IMP.clean_inline(p)
        if p:
            out.append(p)
    return out

def is_free(text: str) -> bool:
    return bool(re.search(r'<div\b[^>]*\bclass="[^"]*\bbuy-free\b[^"]*"', text))

def has_audio(info: dict, lang: str) -> bool:
    stops = (info.get("languages") or {}).get(lang) or []
    return 1 in stops or "1" in stops

def markup(paragraphs: list[str], label: str = "Read along") -> str:
    inner = "".join("<p>" + html.escape(p, quote=True) + "</p>" for p in paragraphs)
    return f'<details class="read-along"><summary>{html.escape(label, quote=True)}</summary><div class="transcript">{inner}</div></details>'

VOID = {"area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"}

class Locator(HTMLParser):
    """Find stop elements and their read-along sections without rewriting HTML."""
    def __init__(self, text: str):
        super().__init__(convert_charrefs=False)
        self.text = text
        self.lines = [0]
        for m in re.finditer("\n", text):
            self.lines.append(m.end())
        self.stack = []
        self.stops = {}
        self.current = None
        self.feed(text)
        self.close()

    def position(self):
        line, col = self.getpos()
        return self.lines[line - 1] + col

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        classes = (a.get("class") or "").split()
        start = self.position()
        end = start + len(self.get_starttag_text() or "")
        in_ol = any(x["tag"] == "ol" and "stops" in x["classes"] for x in self.stack)
        node = {"tag": tag, "classes": classes, "start": start, "end": end}
        if tag == "li" and self.stack and self.stack[-1]["tag"] == "ol" and "stops" in self.stack[-1]["classes"]:
            self.current = {"start": start, "details": [], "num": None}
            node["stop"] = self.current
        if self.current is not None:
            if tag == "span" and "num" in classes and self.current["num"] is None:
                m = re.match(r"\s*(\d+)\s*<", self.text[end:])
                if m:
                    self.current["num"] = int(m.group(1))
                    self.stops[self.current["num"]] = self.current
            if tag == "div" and "stop-audio" in classes and "audio_end" not in self.current:
                node["audio"] = self.current
            if tag == "details" and "read-along" in classes:
                d = {"start": start}
                self.current["details"].append(d)
                node["details"] = d
        if tag not in VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        pass

    def handle_endtag(self, tag):
        idx = next((i for i in range(len(self.stack)-1, -1, -1) if self.stack[i]["tag"] == tag), None)
        if idx is None:
            return
        node = self.stack[idx]
        del self.stack[idx:]
        start = self.position()
        end = self.text.find(">", start) + 1
        if "audio" in node:
            node["audio"]["audio_end"] = end
        if "details" in node:
            node["details"]["end"] = end
            node["details"]["inner_end"] = start
        if "stop" in node:
            node["stop"]["end"] = end
            self.current = None

def paragraphs_of(detail_html: str) -> list[str]:
    m = re.search(r'<div class="transcript">(.*?)</div>', detail_html, re.S)
    if not m:
        return []
    return [norm(re.sub(r"<[^>]+>", "", p)) for p in re.findall(r"<p(?:\s[^>]*)?>(.*?)</p>", m.group(1), re.S)]

def existing_first(text: str) -> list[str]:
    loc = Locator(text)
    stop = loc.stops.get(1) or {}
    ds = stop.get("details") or []
    if not ds:
        return []
    return paragraphs_of(text[ds[0]["start"]:ds[0].get("end", ds[0]["start"])])

def bump_script(text: str) -> str:
    return re.sub(r'(js/guide-script\.js\?v=)[\w.-]+', lambda m: m.group(1) + SCRIPT_VERSION, text)

class Reader:
    def __init__(self, root: Path = ROOT):
        self.root = root
        self.audio = load(root / "data/audio.json", {}).get("guides", {})
        self.data = load(root / DATA, {}) or {}
        self.guides = {}
        self.strings = {}
        self.errors = []

    def gdata(self, lang):
        if lang not in self.guides:
            self.guides[lang] = load(self.root / f"i18n/guides/{lang}.json", {}) or {}
        return self.guides[lang]

    def label(self, lang):
        if lang == "en":
            return "Read along"
        if lang not in self.strings:
            self.strings[lang] = load(self.root / f"i18n/strings/{lang}.json", {}) or {}
        label = self.strings[lang].get("Read along")
        if not label:
            raise SystemExit(f"Missing translation for Read along: {lang}")
        return label

    def paragraphs(self, gid: str, lang: str, english: str) -> list[str]:
        own = (self.data.get(gid) or {}).get(lang)
        if lang == "en":
            return existing_first(english) or own or []
        row = ((self.gdata(lang).get(gid) or {}).get("stops") or {}).get("1") or {}
        return row.get("paragraphs") or own or []

    def expected(self, gid: str, lang: str, english: str):
        """Return paragraphs, or None when this page is not a recorded paid guide."""
        info = self.audio.get(gid)
        if not info or is_free(english) or not has_audio(info, lang):
            return None
        ps = self.paragraphs(gid, lang, english)
        if not ps:
            self.errors.append(f"{lang}/{gid}: missing free stop 1 read-along text")
            return []
        return ps

    def apply_text(self, text: str, gid: str, lang: str, english: str | None = None) -> str:
        english = text if english is None else english
        ps = self.expected(gid, lang, english)
        if ps is None:
            return text
        text = bump_script(text)
        if not ps:
            return text
        loc = Locator(text)
        stop = loc.stops.get(1)
        if not stop or "audio_end" not in stop:
            self.errors.append(f"{lang}/{gid}: stop 1 audio block not found")
            return text
        if stop["details"]:
            d = stop["details"][0]
            original = text[d["start"]:d["end"]]
            if paragraphs_of(original) == [norm(p) for p in ps]:
                return text
            if lang == "en":
                return text
            return text[:d["start"]] + markup(ps, self.label(lang)) + text[d["end"]:]
        at = stop["audio_end"]
        return text[:at] + markup(ps, self.label(lang)) + text[at:]

    def apply_soup(self, soup, gid: str, lang: str, english: str) -> None:
        ps = self.expected(gid, lang, english)
        if ps is None:
            return
        for sc in soup.find_all("script", src=True):
            sc["src"] = bump_script(sc["src"])
        if not ps:
            return
        li = None
        for candidate in soup.select("ol.stops > li"):
            num = candidate.find("span", class_="num")
            if num and norm(num.get_text()) == "1":
                li = candidate
                break
        if li is None:
            self.errors.append(f"{lang}/{gid}: stop 1 not found")
            return
        detail = li.select_one("details.read-along")
        if detail is None:
            audio = li.select_one(".stop-audio")
            if audio is None:
                self.errors.append(f"{lang}/{gid}: stop 1 audio block not found")
                return
            from bs4 import BeautifulSoup
            detail = BeautifulSoup(markup(ps, self.label(lang)), "html.parser").find("details")
            audio.insert_after(detail)
        tr = detail.select_one("div.transcript")
        if [norm(p.get_text()) for p in tr.find_all("p")] != [norm(p) for p in ps]:
            tr.clear()
            for p in ps:
                tag = soup.new_tag("p")
                tag.string = p
                tr.append(tag)
        # Already translated from the guide's own recording; don't let generic
        # interface translations alter narration.
        tr["data-i18n-done"] = "1"

    def finish(self):
        if self.errors:
            unique = sorted(set(self.errors))
            raise SystemExit(
                "Paid guide pages need the free stop 1 read-along in every recorded language.\n"
                + "\n".join(unique[:30])
                + (f"\n... and {len(unique)-30} more" if len(unique) > 30 else "")
                + "\nImport the scripts with python3 tools/i18n/read_along.py --help"
            )

def fetch_json(url: str, sha: str | None = None):
    raw = subprocess.check_output(["curl", "-fsSL", "--max-time", "60", url])
    if sha and hashlib.sha256(raw).hexdigest() != sha:
        raise SystemExit(f"Text pack checksum mismatch: {url}")
    return json.loads(raw)

def import_data(args, reader: Reader):
    data = reader.data
    wanted = {x.strip() for x in args.only.split(",") if x.strip()}
    unknown = wanted - set(reader.audio)
    if unknown:
        raise SystemExit("Not in data/audio.json: " + ", ".join(sorted(unknown)))
    sources = load(args.sources, {}) if args.sources else {}
    packs = load(args.text_packs, {}) if args.text_packs else {}
    pack_cache = {}
    count = 0

    def md(path: Path):
        if not path or not path.exists():
            return []
        st = IMP.parse_script(path)["stops"].get(1)
        return clean(st["paragraphs"] + st["fun"]) if st else []

    for gid, info in sorted(reader.audio.items()):
        if wanted and gid not in wanted:
            continue
        page = ROOT / gid / "index.html"
        if not page.exists():
            continue
        english = page.read_text(encoding="utf-8")
        if is_free(english):
            continue
        country = info.get("country")
        cat = None
        if args.catalog and (args.catalog / f"{gid}.json").exists():
            cat = load(args.catalog / f"{gid}.json")
        src = sources.get(country)
        for lang, folder in LANG_DIRS.items():
            if not has_audio(info, lang):
                continue
            ps = []
            if cat:
                if lang == "en":
                    st = next((s for s in cat.get("stops", []) if s.get("number") == 1), {})
                else:
                    locales = cat.get("locales") or {}
                    loc = locales.get(lang) or locales.get(folder) or {}
                    st = (loc.get("stops") or {}).get("1") or {}
                ps = clean(st.get("paragraphs") or [])
                fun = st.get("funFact")
                if ps and fun:
                    ps += clean([fun] if isinstance(fun, str) else fun)
            if not ps and packs:
                key = f"{lang}:{country}"
                meta = packs.get(key)
                if meta:
                    if key not in pack_cache:
                        pack_cache[key] = fetch_json(meta["url"], meta.get("sha256"))
                    st = ((pack_cache[key].get("guides") or {}).get(gid, {}).get("stops") or {}).get("1") or {}
                    ps = clean(st.get("paragraphs") or [])
                    fun = st.get("funFact")
                    if ps and fun:
                        ps += clean([fun] if isinstance(fun, str) else fun)
            if not ps and args.scripts:
                ps = md(args.scripts / folder / f"{gid}-script.md")
                if not ps and lang == "zh":
                    ps = md(args.scripts / "zh" / f"{gid}-script.md")
            if not ps and src:
                sid = (src.get("aliases") or {}).get(gid, gid)
                if lang == "en":
                    dirs = src["en"] if isinstance(src["en"], list) else [src["en"]]
                    paths = [Path(d) / f"{sid}-script.md" for d in dirs]
                else:
                    dirs = src["tr"] if isinstance(src["tr"], list) else [src["tr"]]
                    paths = [Path(d) / folder / f"{sid}-script.md" for d in dirs]
                for p in paths:
                    ps = md(p)
                    if ps:
                        break
            if ps:
                previous = data.get(gid, {}).get(lang)
                if previous and not args.replace and not wanted:
                    continue
                data.setdefault(gid, {})[lang] = [norm(p) for p in ps]
                count += 1
    save(ROOT / DATA, data)
    print(f"Imported {count} stop 1 transcripts (paid guides only)")

def pages(reader: Reader):
    langs = load(ROOT / "i18n/languages.json")["languages"]
    for gid in sorted(reader.audio):
        en = ROOT / gid / "index.html"
        if not en.exists():
            continue
        for l in langs:
            p = ROOT / l["path"] / gid / "index.html" if l["path"] else en
            if p.exists():
                yield gid, l["code"], en, p

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--catalog", type=Path, help="App catalog: src/data/catalog/guides")
    ap.add_argument("--text-packs", type=Path, help="App src/data/textPacks.json (translated text absent from catalog)")
    ap.add_argument("--scripts", type=Path, help="Folder with <lang>/<guide>-script.md, all languages")
    ap.add_argument("--sources", type=Path, help="Country mapping used by tools/i18n/import_scripts.py")
    ap.add_argument("--only", default="", help="Comma-separated guide ids; without it, import fills only missing entries")
    ap.add_argument("--replace", action="store_true", help="Replace previously imported transcript data")
    ap.add_argument("--apply-existing", action="store_true", help="Write only the required changes into existing pages")
    ap.add_argument("--check", action="store_true", help="Verify every paid guide page")
    args = ap.parse_args()
    reader = Reader(ROOT)
    importing = any([args.catalog, args.scripts, args.sources, args.text_packs])
    if args.text_packs is None and args.catalog:
        sibling = args.catalog.parents[1] / "textPacks.json"
        if sibling.exists():
            args.text_packs = sibling
    if importing:
        import_data(args, reader)

    if args.apply_existing or importing:
        changed = 0
        for gid, lang, en, p in pages(reader):
            english = en.read_text(encoding="utf-8")
            text = english if p == en else p.read_text(encoding="utf-8")
            new = reader.apply_text(text, gid, lang, english)
            if new != text:
                p.write_text(new, encoding="utf-8")
                changed += 1
        print(f"Updated {changed} pages")

    if args.check or args.apply_existing or importing:
        checked = 0
        for gid, lang, en, p in pages(reader):
            english = en.read_text(encoding="utf-8")
            text = p.read_text(encoding="utf-8")
            if is_free(english):
                continue
            if not has_audio(reader.audio[gid], lang):
                continue
            checked += 1
            ps = existing_first(text)
            expected = reader.expected(gid, lang, english)
            if not ps or ps != [norm(x) for x in (expected or [])]:
                reader.errors.append(f"{lang}/{gid}: stop 1 text missing or different")
            stop = Locator(text).stops
            for n, st in stop.items():
                if n != 1 and st["details"]:
                    reader.errors.append(f"{lang}/{gid}: paid stop {n} text is public")
        reader.finish()
        print(f"Checked {checked} paid guide pages: stop 1 present, later paid stops locked")
    if not (importing or args.apply_existing or args.check):
        ap.print_help()

if __name__ == "__main__":
    main()
