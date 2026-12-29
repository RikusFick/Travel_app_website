# Site languages

The website is in English plus nine languages: Deutsch, Français, Español, Italiano, Português, Русский, 日本語, 中文（简体） and हिन्दी. These are the Earwise app languages with audio. English stays at the current URLs, and every other language lives under its own folder, such as `/fr/louvre/` or `/hi/guides/france/`.

## One template

The English pages, `css/style.css` and `js/*.js` are the only template. Do not edit anything inside `de/`, `fr/`, `es/`, `it/`, `pt/`, `ru/`, `ja/`, `zh/`, `hi/` or `js/i18n/` by hand. These folders are generated.

To change a feature or a layout:

1. Edit the English page, or the shared CSS or JS, as before.
2. If you add or change visible text, add the English text as a key to each `i18n/strings/<lang>.json`, with its translation. In JS, wrap the text with `T("…")` (`window.earwiseT`). Use `{name}` for the parts that get filled in.
3. Run `python3 tools/i18n/build.py`. The script rebuilds every language, the header language picker, the hreflang links, `sitemap.xml` and `js/i18n/`.
4. Commit the English change and the regenerated files together.

`python3 tools/i18n/build.py --missing` lists text that still shows in English on a translated page. Text with no translation falls back to English, so a missing key never breaks a page.

## Where text comes from

| File | What it holds |
| --- | --- |
| `i18n/languages.json` | The language list, its picker order, flags and URL folders |
| `i18n/strings/<lang>.json` | Interface text, keyed by the exact English text |
| `i18n/guides/<lang>.json` | Guide names, taglines and stop text from the approved translated audio scripts (`tools/i18n/import_scripts.py`) |

Each guide's stop text and read-along come from the translated script for that language, so they match the translated recording. A guide or stop without a translated script stays in English.

The privacy, terms and credits pages keep their English body. They get a short translated note saying so. `404.html` stays English.

Travel-tips articles under `tips/<article>/` are English only. They are not copied into other languages: each `/<lang>/tips/<article>/` address is a small page that sends the reader to the English article (canonical and an instant redirect), so old links keep working. The translated tips hub and the "Read before you go" cards link straight to the English articles. `about.html` is English only too. English-only pages are listed in `sitemap.xml` once, in English.

## Coming-soon countries

A country page (`guides/<country>/index.html`) with no guide card linking to a guide page is treated as coming soon. In every language it gets `<meta name="robots" content="noindex, follow">`, no hreflang, and it is left out of `sitemap.xml`. Once a guide card is added the page is indexed again on the next build.

## Sitemap dates

Each `sitemap.xml` entry has a `<lastmod>`: the date of the last commit that changed that file (today for a file that is not committed yet).

## About this place

Short guide pages carry a free `section.about-place` paragraph. Its text lives in `data/about-place.json` and is copied word for word from the owner-approved script (checked against the approved hash) by `tools/i18n/about_place.py`. A language without an approved translation gets no paragraph; the build removes the section on that page.

## Free stop 1 read-along on paid guides

Every paid guide page shows the free stop 1 read-along as real HTML text, in every language that has audio for that stop (standing rule, 25 Dec 2026). It uses the same collapsible markup as free guides. Later paid stops remain locked.

When adding a country, add its guides to data/audio.json and create its English pages, then import only stop 1:

    python3 tools/i18n/read_along.py --scripts /path/to/country/scripts --only guide1,guide2
    python3 tools/i18n/build.py

The importer also accepts --catalog (the app catalog, plus its textPacks.json) or --sources. The data is stored in data/first-stop-read-along.json. The build adds the text automatically to English and translated pages and stops if a recorded paid guide is missing stop 1 in any language. Run python3 tools/i18n/read_along.py --check to verify all pages.

## Practical visitor information

data/visitor-info.json holds sourced visitor information and traveller questions for selected guide pages and languages. The site build adds these sections automatically. To update only those pages, run python3 tools/i18n/visitor_info.py. Recheck the official sources and update lastChecked and the displayed dates when refreshing the information.

## Adding a travel-tips article

1. Write the English article at `tips/<id>/index.html`, using the same header, footer and layout as the existing tips pages.
2. Add one object to `data/tips.json`: `id`, `href`, `title`, `teaser`, `country`, `image`, `imageAlt`, and `guides` (the guide folder names that should show a “Read before you go” card).
3. Run `python3 tools/i18n/build.py`. This rebuilds the hub grid and country filter from the JSON, adds or updates the card on the mapped English guide pages, generates every language, and updates `sitemap.xml`.

Country names on the hub should already have a translation in `i18n/strings/<lang>.json`. Interface phrases such as “Travel tips” and “Read before you go” are already in those files.

## Guide page layout

Guide pages show only the number of stops, and listing cards do the same. Do not show guide durations in minutes. Keep the hero picture free of language chips; the header language switch controls the page, audio and read-along. Owners see one line, "You own this guide. My guides". tools/i18n/declutter.py applies this layout during every build, including to new countries. Keep tools/i18n/read_along.py SCRIPT_VERSION aligned with the version in tools/i18n/declutter.py when updating that script.

## Picker

The flag in the header opens a short list of languages. The choice is saved in `localStorage` (`earwise_lang`) and as the guide player's preferred audio language. On a later visit, English pages send a visitor to their saved language. Add `?lang=en` to a URL to skip that redirect. On a translated guide page, the audio starts in that language when it has audio.

## Footer app links

Every site footer has App Store and Google Play buttons, added by tools/i18n/footer_apps.py during the build. This includes new countries and the 404 page. The translations for these buttons are in that file.
