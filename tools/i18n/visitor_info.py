#!/usr/bin/env python3
"""Visitor information on a chosen set of guide pages.

Content lives in data/visitor-info.json, keyed by guide and language.
Only the language versions listed there show the section.
"""
from __future__ import annotations
import html
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CSS_VERSION = "20261229a"
BLOCK = re.compile(r'[ \t]*<!--visitor-info-->.*?<!--/visitor-info-->\n?', re.S)

def load(root: Path = ROOT) -> dict:
    p = root / "data/visitor-info.json"
    data = json.loads(p.read_text(encoding="utf-8")) if p.exists() else {"pages": {}, "labels": {}}
    for gid in data.get("pages", {}):
        page = root / gid / "index.html"
        if not page.exists():
            raise SystemExit(f"{gid}: visitor information refers to a missing guide page")
        if re.search(r'<div\b[^>]*\bclass="[^"]*\bbuy-free\b[^"]*"', page.read_text(encoding="utf-8")):
            raise SystemExit(f"{gid}: visitor information is for paid guides only")
    return data

def render(data: dict, gid: str, lang: str) -> str:
    entry = ((data.get("pages") or {}).get(gid) or {})
    c = (entry.get("entries") or {}).get(lang)
    if not c:
        return ""
    labels = data["labels"][lang]
    e = lambda s: html.escape(str(s), quote=True)
    rows = "".join(
        f"<div><dt>{e(labels[i+1])}</dt><dd>{e(c[k])}</dd></div>"
        for i, k in enumerate(["hours", "tickets", "duration", "best", "getting"])
    )
    faq = "".join(f"<h4>{e(q)}</h4><p>{e(a)}</p>" for q, a in c["faq"])
    sources = "".join(
        f'<li><a href="{e(s["url"])}" rel="noopener">{e(s["title"])}</a></li>'
        for s in entry["sources"]
    )
    colon = "：" if lang in ("ja", "zh") else (" : " if lang == "fr" else ": ")
    return (
        '<!--visitor-info--><section class="visitor-info" id="plan-your-visit" aria-labelledby="visitor-info-title">'
        f'<h2 class="block-title" id="visitor-info-title">{e(labels[0])}</h2>'
        f"<dl>{rows}</dl>"
        f'<p class="fine">{e(labels[7])}{colon}<time datetime="{e(data["lastChecked"])}">{e(labels[8])}</time></p>'
        f'<div class="visitor-faq"><h3>{e(labels[6])}</h3>{faq}</div>'
        f'<div class="fine visitor-sources"><p>{e(labels[9])}</p><ul>{sources}</ul></div>'
        "</section><!--/visitor-info-->"
    )

def bump_css(text: str) -> str:
    return re.sub(r"(css/style\.css\?v=)[\w.-]+", lambda m: m.group(1) + CSS_VERSION, text)

def apply_text(text: str, gid: str, lang: str, data: dict) -> str:
    section = render(data, gid, lang)
    clean = BLOCK.sub("", text)
    # Handle a previously generated section without comment markers too.
    clean = re.sub(r'<section[^>]*class="visitor-info"[^>]*>.*?</section>', "", clean, flags=re.S)
    if not section:
        return clean
    m = re.search(r'<p class="fine map-note">.*?</p>\s*', clean, re.S)
    if m:
        at = m.end()
    else:
        ol = clean.find('<ol class="stops">')
        end = clean.find("</ol>", ol) if ol >= 0 else -1
        if end < 0:
            raise SystemExit(f"{lang}/{gid}: no place for visitor information")
        at = end + len("</ol>")
    prefix = "" if clean[at-1:at] == "\n" else "\n"
    return bump_css(clean[:at] + prefix + "    " + section + "\n" + clean[at:])

def remove_soup(soup) -> None:
    from bs4 import Comment
    for sec in soup.select("section.visitor-info"):
        sec.decompose()
    for c in soup.find_all(string=lambda x: isinstance(x, Comment) and x in ("visitor-info", "/visitor-info")):
        c.extract()

def apply_soup(soup, gid: str, lang: str, data: dict) -> None:
    remove_soup(soup)
    section = render(data, gid, lang)
    if not section:
        return
    from bs4 import BeautifulSoup
    frag = BeautifulSoup(section, "html.parser").find("section")
    frag["data-i18n-done"] = "1"
    note = soup.select_one("p.fine.map-note")
    if note is not None:
        note.insert_after(frag)
    else:
        stops = soup.select_one("ol.stops")
        if stops is None:
            raise SystemExit(f"{lang}/{gid}: no place for visitor information")
        stops.insert_after(frag)
    for link in soup.find_all("link", href=True):
        link["href"] = bump_css(link["href"])

def main():
    data = load(ROOT)
    langs = {l["code"]: l["path"] for l in json.loads((ROOT / "i18n/languages.json").read_text())["languages"]}
    for gid, entry in data["pages"].items():
        for lang in entry["entries"]:
            p = ROOT / langs[lang] / gid / "index.html"
            text = p.read_text(encoding="utf-8")
            new = apply_text(text, gid, lang, data)
            if new != text:
                p.write_text(new, encoding="utf-8")
            print(p.relative_to(ROOT))

if __name__ == "__main__":
    main()
