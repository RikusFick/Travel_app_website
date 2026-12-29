"""'Already bought it? Sign in' line on every paid guide page (CHI-209).

The line is written into the English paid guide pages as real HTML, hidden
until js/checkout.js knows the visitor is signed out. Translated pages are
generated from the English ones, so every language and every future country
gets the line on the next build. Free guides never get it.
"""
from __future__ import annotations

import re

LINE_RE = re.compile(r'\s*<p class="fine already-bought" id="already-bought" hidden>.*?</p>', re.S)
BUY_BLOCK_RE = re.compile(r'<div class="buy-block([^"]*)">')
NOTE_RE = re.compile(r'<p class="fine" id="buy-note">.*?</p>', re.S)

TEXT = "Already bought it?"
LINK = "Sign in"


def markup() -> str:
    # Guide pages sit one folder below the site root, like their account links.
    return (
        '\n      <p class="fine already-bought" id="already-bought" hidden>'
        + TEXT + ' <a class="already-bought-link" href="../account.html">' + LINK + "</a></p>"
    )


def is_paid_guide(text: str) -> bool:
    m = BUY_BLOCK_RE.search(text)
    return bool(m) and "buy-free" not in m.group(1) and 'id="buy-btn"' in text


def apply_text(text: str) -> str:
    """English template page: add the line once, or remove it from a free guide."""
    if not is_paid_guide(text):
        return LINE_RE.sub("", text)
    if 'id="already-bought"' in text:
        return text
    line = markup()
    note = NOTE_RE.search(text)
    if note:
        return text[: note.end()] + line + text[note.end():]
    block = BUY_BLOCK_RE.search(text)
    end = text.find("</div>", block.end())
    if end < 0:
        return text
    return text[:end] + line + "\n    " + text[end:]
