/* Pass preview: country and region pass boxes with the deal line on country pages.
   Preview only: the website cannot sell passes yet, so the boxes show the price and
   the deal, and point to the app, where passes are bought.
   Numbers come from /data/passes.json (generated from the app pricing and catalog). */
(function () {
  var T = function (s, v) { return window.earwiseT ? window.earwiseT(s, v) : fill(s, v); };
  function fill(text, vars) {
    if (!vars) return text;
    return String(text).replace(/{(\w+)}/g, function (m, k) { return vars[k] != null ? String(vars[k]) : m; });
  }
  function lang() { return document.documentElement.getAttribute("data-lang") || "en"; }
  var INTL = { zh: "zh-Hans" };

  function countryFromPath() {
    var parts = location.pathname.replace(/\/+$/, "").split("/").filter(Boolean);
    var i = parts.indexOf("guides");
    return i >= 0 && parts[i + 1] ? parts[i + 1] : "";
  }

  function euro(n) {
    if (window.earwiseFormatEuro) return window.earwiseFormatEuro(n);
    return "€" + Number(n).toFixed(2);
  }

  function pluralCategory(n) {
    try { return new Intl.PluralRules(INTL[lang()] || lang()).select(n); } catch (e) { return n === 1 ? "one" : "other"; }
  }

  function guidesText(n) {
    var cat = pluralCategory(n);
    var key = cat === "one" ? "Includes {n} guide" : cat === "few" ? "Includes {n} guides (few)" : cat === "many" ? "Includes {n} guides (many)" : "Includes {n} guides";
    var out = T(key, { n: n });
    if (out === key) out = T(n === 1 ? "Includes {n} guide" : "Includes {n} guides", { n: n });
    return out;
  }

  function shortGuidesText(n) {
    var cat = pluralCategory(n);
    var key = cat === "one" ? "{n} guide" : cat === "few" ? "{n} guides (few)" : cat === "many" ? "{n} guides (many)" : "{n} guides";
    var out = T(key, { n: n });
    if (out === key) out = T(n === 1 ? "{n} guide" : "{n} guides", { n: n });
    return out;
  }

  function freeText(n) {
    var cat = pluralCategory(n);
    var key = cat === "one" ? "+ {n} free guide" : cat === "few" ? "+ {n} free guides (few)" : cat === "many" ? "+ {n} free guides (many)" : "+ {n} free guides";
    var out = T(key, { n: n });
    if (out === key) out = T(n === 1 ? "+ {n} free guide" : "+ {n} free guides", { n: n });
    return out;
  }

  /* Deal for a set of guide ids and a pass price (EUR on the website). */
  function deal(data, ids, passPrice) {
    var paid = 0, free = 0, worth = 0;
    ids.forEach(function (id) {
      var p = data.guides[id];
      if (!p) return;
      if (Number(p.EUR) > 0) { paid += 1; worth += Number(p.EUR); }
      else free += 1;
    });
    worth = Math.round(worth * 100) / 100;
    if (!paid || !(worth > 0) || !(passPrice < worth)) return null;
    var pct = Math.floor(((worth - passPrice) / worth) * 100 + 1e-9);
    // Short version on the country page boxes (Rikus, 24 Dec 2026): "29 guides · save 60%".
    // paid, worth and free are still worked out the same way as the full deal line.
    var text = shortGuidesText(paid) + " · " + T("save {pct}%", { pct: pct });
    return { text: text, paid: paid, free: free, worth: worth, pct: pct };
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function box(kind, title, price, d, note) {
    var b = el("div", "pass-box pass-box-" + kind);
    b.setAttribute("data-pass-kind", kind);
    var copy = el("div", "pass-box-copy");
    copy.appendChild(el("p", "pass-box-title", title));
    copy.appendChild(el("p", "pass-box-deal", d.text));
    if (note) copy.appendChild(el("p", "pass-box-note", note));
    b.appendChild(copy);
    b.appendChild(el("p", "pass-box-price", euro(price)));
    return b;
  }

  function regionName(data, rid) {
    var r = data.regionPasses[rid];
    return (r && r.names && (r.names[lang()] || r.names.en)) || rid;
  }

  function render(data) {
    var country = countryFromPath();
    var pass = data.countryPasses[country];
    if (!country || !pass) return;
    var main = document.querySelector("main .wrap") || document.querySelector("main");
    if (!main) return;
    var ids = Object.keys(data.guideCountry).filter(function (id) { return data.guideCountry[id] === country; });
    // Only guides that are on this page count (keeps the count equal to what visitors see).
    var onPage = {};
    Array.prototype.forEach.call(document.querySelectorAll("a.guide-card[href]"), function (a) {
      var slug = (a.getAttribute("href") || "").split("?")[0].split("#")[0].replace(/\/+$/, "").split("/").pop();
      if (slug) onPage[slug] = true;
    });
    ids = ids.filter(function (id) { return onPage[id]; });
    var h1 = document.querySelector("main h1");
    var d = deal(data, ids, Number(pass.EUR));
    if (d) {
      var title = T("All of {country}", { country: countryTitle(country, h1) });
      var cb = box("country", title, Number(pass.EUR), d, T("Available in the Earwise app."));
      var anchor = main.querySelector("form.search") || h1;
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(cb, anchor.nextSibling);
    }

    // Region passes: one box per region, placed before the first guide card of that region.
    var cards = Array.prototype.slice.call(document.querySelectorAll("a.guide-card[href]"));
    var seen = {};
    var byRegion = {};
    ids.forEach(function (id) { var r = data.guideRegion[id]; (byRegion[r] = byRegion[r] || []).push(id); });
    cards.forEach(function (a) {
      var slug = (a.getAttribute("href") || "").replace(/\/+$/, "").split("/").pop();
      var rid = data.guideRegion[slug];
      if (!rid || seen[rid]) return;
      seen[rid] = true;
      var rp = data.regionPasses[rid];
      if (!rp || rp.country !== country) return;
      var rd = deal(data, byRegion[rid] || [], Number(rp.price.EUR));
      if (!rd) return;
      var rb = box("region", T("All of {region}", { region: regionName(data, rid) }), Number(rp.price.EUR), rd, T("Available in the Earwise app."));
      var section = a.closest("section.region-block");
      var grid = a.closest(".grid-cards");
      var firstInGrid = grid && grid.querySelector("a.guide-card") === a;
      if (section && firstInGrid) section.insertBefore(rb, grid);
      else if (grid) grid.insertBefore(rb, a);
      else a.parentNode.insertBefore(rb, a);
    });
  }

  function countryTitle(country, h1) {
    var crumb = document.querySelector("nav.crumbs span:last-of-type");
    var name = crumb ? crumb.textContent.trim() : "";
    return name || country.charAt(0).toUpperCase() + country.slice(1).replace(/-/g, " ");
  }

  function start() {
    if (!countryFromPath()) return;
    fetch("/data/passes.json", { headers: { Accept: "application/json" } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) { if (data) render(data); })
      .catch(function () { /* no pass boxes if the data cannot load */ });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
