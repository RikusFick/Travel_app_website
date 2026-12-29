"""Keep current and future guide pages free of duplicate language controls."""
import json
import re
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
VERSION = "20261229declutter"
PICKER = re.compile(r'<div class="audio-lang">\s*<label\b[^>]*>.*?</label>\s*<select\b[^>]*id="audio-lang-select"[^>]*>.*?</select>\s*</div>', re.S)
TOOLBAR = re.compile(r'([ \t]*)<div class="audio-toolbar">\s*<p class="audio-toolbar-note">(.*?)</p>\s*</div>(\n?)', re.S)

@lru_cache(maxsize=1)
def free_notes():
    base = {"This guide is free. Every recorded stop plays here.", "Play every stop in this guide."}
    notes = set(base)
    for p in (ROOT / "i18n/strings").glob("*.json"):
        data = json.loads(p.read_text(encoding="utf-8"))
        for key in base:
            if data.get(key):
                notes.add(data[key])
    return notes

STAT = re.compile(r'(<p\b[^>]*\bclass="(?:info|stat)"[^>]*>)([^<>]*)(</p>)')
DURATION_SUFFIX = re.compile(
    r'\s*·\s*\d+(?:[.,]\d+)?\s*(?:mins?\.?|Minuten|minutos?|minuti|мин\.?|минут\w*|मिनट|分(?:钟|間)?)\s*$',
    re.I,
)
MOORISH_OLD = "Sintra’s Moorish walls along the mountain ridge. Seven stops run from the gate to the Royal Tower, about 10 minutes of narration for a 60–90 minute visit. Listen here, or get the Earwise app to play as you walk."
MOORISH_NEW = MOORISH_OLD.replace(", about 10 minutes of narration for a 60–90 minute visit", "")

def apply_text(text):
    def stop_count(m):
        content = DURATION_SUFFIX.sub("", m.group(2))
        if content != m.group(2) and content == "1 stops":
            content = "1 stop"
        return m.group(1) + content + m.group(3)

    text = STAT.sub(stop_count, text)
    text = text.replace(MOORISH_OLD, MOORISH_NEW).replace(
        MOORISH_OLD.replace("’", "&#x27;"), MOORISH_NEW.replace("’", "&#x27;")
    )
    text = text.replace(
        MOORISH_OLD.replace("’", "&#8217;"), MOORISH_NEW.replace("’", "&#8217;")
    )
    if 'class="hero-copy' not in text:
        return text

    def hero(m):
        body = re.sub(r'<p\b[^>]*\bclass="langs"[^>]*>.*?</p>', '', m.group(1), flags=re.S)
        if body != m.group(1):
            body = re.sub(r'(<div class="meta">)\s*(<p class="price"[^>]*>.*?</p>)\s*(</div>)', r'\1\2\3', body, flags=re.S)
        return '<div class="hero-copy">' + body + "</div>"

    text = re.sub(r'<div class="hero-copy">(.*?)</div>', hero, text, flags=re.S)
    text = PICKER.sub("", text)

    def toolbar(m):
        if m.group(2).strip() in free_notes():
            return ""
        return m.group(1) + '<div class="audio-toolbar"><p class="audio-toolbar-note">' + m.group(2) + "</p></div>" + m.group(3)

    text = TOOLBAR.sub(toolbar, text)
    text = re.sub(r'(js/(?:guide-audio|guide-script|purchases|checkout)\.js\?v=)[\w.-]+', lambda m: m.group(1) + VERSION, text)
    return text
