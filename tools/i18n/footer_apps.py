"""App download buttons in the shared footer of every page, in all site languages."""
import html
import re

CSS_VERSION = "20261229footer"
APPLE_URL = "https://apps.apple.com/app/id6840903161"
GOOGLE_URL = "https://play.google.com/store/apps/details?id=com.getearwise.app"

LABELS = {
    "en": ("Earwise app", "Download on the App Store", "Get it on Google Play"),
    "de": ("Earwise-App", "Laden im App Store", "Jetzt bei Google Play"),
    "es": ("App de Earwise", "Descarga en el App Store", "Disponible en Google Play"),
    "fr": ("Application Earwise", "Télécharger dans l’App Store", "Disponible sur Google Play"),
    "hi": ("Earwise ऐप", "App Store पर डाउनलोड करें", "Google Play पर पाएं"),
    "it": ("App Earwise", "Scarica su App Store", "Disponibile su Google Play"),
    "ja": ("Earwiseアプリ", "App Storeからダウンロード", "Google Play で手に入れよう"),
    "pt": ("App Earwise", "Descarregar na App Store", "Disponível no Google Play"),
    "ru": ("Приложение Earwise", "Загрузить в App Store", "Доступно в Google Play"),
    "zh": ("Earwise 应用", "在 App Store 下载", "在 Google Play 获取"),
}

APPLE_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M16.4 12.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9-1.7 0-3.3 1-4.2 2.6-1.8 3.1-.5 7.7 1.3 10.2.9 1.2 1.9 2.6 3.2 2.6 1.3-.1 1.8-.8 3.3-.8 1.6 0 2 .8 3.4.8 1.4 0 2.3-1.3 3.1-2.5 1-1.4 1.4-2.8 1.4-2.9-.1 0-2.7-1-2.7-4.1zM13.9 5c.7-.9 1.2-2 1-3.2-1 0-2.3.7-3 1.6-.7.8-1.2 2-1.1 3.1 1.2.1 2.3-.6 3.1-1.5z"/></svg>'
GOOGLE_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M3.6 1.8c-.3.3-.4.7-.4 1.2v18c0 .5.1.9.4 1.2l10-10.2-10-10.2zm11.1 11.3 2.8 2.9-11.7 6.7 8.9-9.6zm0-2.2L5.8 1.3 17.5 8l-2.8 2.9zm3.9-2.2 3.2 1.8c.9.5.9 1.4 0 1.9l-3.2 1.8-3-3 3-2.5z"/></svg>'

FOOTER = re.compile(r'<footer\b[^>]*\bclass="site-footer(?: [^"]*)?"[^>]*>.*?</footer>', re.S)
SOCIAL = re.compile(r'(?:<nav\b(?=[^>]*\bclass="foot-social")[^>]*>.*?</nav>)', re.S)
BLOCK = re.compile(r'<!--footer-apps-->.*?<!--/footer-apps-->', re.S)


def markup(code="en"):
    label, apple, google = (html.escape(x, quote=True) for x in LABELS.get(code, LABELS["en"]))
    links = []
    for url, icon, text in ((APPLE_URL, APPLE_ICON, apple), (GOOGLE_URL, GOOGLE_ICON, google)):
        links.append(
            f'<a class="social-link" href="{url}" target="_blank" rel="noopener noreferrer">'
            f'{icon}<span>{text}</span></a>'
        )
    return f'<!--footer-apps--><nav aria-label="{label}" class="foot-apps">' + "".join(links) + "</nav><!--/footer-apps-->"


def apply_text(text, code=None):
    if "<footer" not in text:
        return text
    if code is None:
        m = re.search(r'<html\b[^>]*\blang="([^"]+)"', text)
        code = m.group(1).split("-")[0].lower() if m else "en"
    block = markup(code)

    def footer(m):
        body = m.group(0)
        if BLOCK.search(body):
            return BLOCK.sub(lambda _: block, body, count=1)
        social = SOCIAL.search(body)
        if social:
            return body[:social.end()] + "\n    " + block + body[social.end():]
        legal = re.search(r'<p class="foot-legal"[^>]*>', body)
        if legal:
            return body[:legal.start()] + block + "\n" + body[body.rfind("\n", 0, legal.start()) + 1:legal.start()] + body[legal.start():]
        return body.replace("</footer>", block + "</footer>", 1)

    new = FOOTER.sub(footer, text)
    if new != text or BLOCK.search(new):
        new = re.sub(r'(css/style\.css\?v=)[\w.-]+', lambda m: m.group(1) + CSS_VERSION, new)
    return new


def protect(text):
    """Keep the shared footer out of general translation; localize it afterwards."""
    return BLOCK.sub(lambda _: "<!--footer-apps--><!--/footer-apps-->", text)
