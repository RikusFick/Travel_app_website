/* Country and region pass boxes on country pages: name, price, deal line, Buy.
   Checkout uses the same sign-in then Paystack flow as a single guide.
   Numbers come from /data/passes.json (generated from the app pricing and catalog). */
(function () {
  var T = function (s, v) { return window.earwiseT ? window.earwiseT(s, v) : fill(s, v); };
  function fill(text, vars) {
    if (!vars) return text;
    return String(text).replace(/{(\w+)}/g, function (m, k) { return vars[k] != null ? String(vars[k]) : m; });
  }
  function lang() { return document.documentElement.getAttribute("data-lang") || "en"; }
  var INTL = { zh: "zh-Hans" };
  var catalog = null;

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
    var out;
    if (cat === "one") out = T("Includes {n} guide", { n: n });
    else if (cat === "few") out = T("Includes {n} guides (few)", { n: n });
    else if (cat === "many") out = T("Includes {n} guides (many)", { n: n });
    else out = T("Includes {n} guides", { n: n });
    if (out === "Includes {n} guide" || out === "Includes {n} guides" || out === "Includes {n} guides (few)" || out === "Includes {n} guides (many)") {
      out = T(n === 1 ? "Includes {n} guide" : "Includes {n} guides", { n: n });
    }
    return out;
  }

  function shortGuidesText(n) {
    var cat = pluralCategory(n);
    var out;
    if (cat === "one") out = T("{n} guide", { n: n });
    else if (cat === "few") out = T("{n} guides (few)", { n: n });
    else if (cat === "many") out = T("{n} guides (many)", { n: n });
    else out = T("{n} guides", { n: n });
    if (out === "{n} guide" || out === "{n} guides" || out === "{n} guides (few)" || out === "{n} guides (many)") {
      out = T(n === 1 ? "{n} guide" : "{n} guides", { n: n });
    }
    return out;
  }

  function freeText(n) {
    var cat = pluralCategory(n);
    var out;
    if (cat === "one") out = T("+ {n} free guide", { n: n });
    else if (cat === "few") out = T("+ {n} free guides (few)", { n: n });
    else if (cat === "many") out = T("+ {n} free guides (many)", { n: n });
    else out = T("+ {n} free guides", { n: n });
    if (out === "+ {n} free guide" || out === "+ {n} free guides" || out === "+ {n} free guides (few)" || out === "+ {n} free guides (many)") {
      out = T(n === 1 ? "+ {n} free guide" : "+ {n} free guides", { n: n });
    }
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
    var text = shortGuidesText(paid) + " · " + T("save {pct}%", { pct: pct });
    return { text: text, paid: paid, free: free, worth: worth, pct: pct };
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function buyKind(kind) {
    return kind === "region" ? "region" : "pass";
  }

  function owned(kind, id) {
    return !!(window.earwisePurchases && window.earwisePurchases.ownsPass && window.earwisePurchases.ownsPass(buyKind(kind), id));
  }

  function box(kind, id, title, price, d) {
    var b = el("div", "pass-box pass-box-" + kind);
    b.setAttribute("data-pass-kind", kind);
    b.setAttribute("data-pass-id", id);
    var copy = el("div", "pass-box-copy");
    copy.appendChild(el("p", "pass-box-title", title));
    copy.appendChild(el("p", "pass-box-deal", d.text));
    copy.appendChild(el("p", "pass-box-note", T("Also in the Earwise app")));
    b.appendChild(copy);
    var buy = el("div", "pass-box-buy");
    if (owned(kind, id)) {
      var ownedEl = el("p", "pass-box-owned", T("Owned"));
      buy.appendChild(ownedEl);
      b.classList.add("is-owned");
    } else {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn pass-buy-btn";
      btn.textContent = T("Buy — {price}", { price: euro(price) });
      btn.addEventListener("click", function () {
        if (window.earwiseCheckout && window.earwiseCheckout.buyPass) {
          window.earwiseCheckout.buyPass(buyKind(kind), id, title, b);
        } else {
          var account = (window.earwiseSession && window.earwiseSession.accountHref && window.earwiseSession.accountHref()) || "account.html";
          var next = location.pathname + location.search + location.hash;
          var sep = account.indexOf("?") >= 0 ? "&" : "?";
          location.href = account + sep + "next=" + encodeURIComponent(next);
        }
      });
      buy.appendChild(btn);
      buy.appendChild(el("p", "fine pass-box-charge", T("Billed in ZAR")));
    }
    b.appendChild(buy);
    return b;
  }

  function regionName(data, rid) {
    var r = data.regionPasses[rid];
    return (r && r.names && (r.names[lang()] || r.names.en)) || rid;
  }

  function clearBoxes() {
    Array.prototype.forEach.call(document.querySelectorAll(".pass-box"), function (node) { node.remove(); });
  }

  function render(data) {
    catalog = data;
    clearBoxes();
    var country = countryFromPath();
    var pass = data.countryPasses[country];
    if (!country || !pass) return;
    var main = document.querySelector("main .wrap") || document.querySelector("main");
    if (!main) return;
    var ids = Object.keys(data.guideCountry).filter(function (id) { return data.guideCountry[id] === country; });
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
      var cb = box("country", country, title, Number(pass.EUR), d);
      var anchor = main.querySelector("form.search") || h1;
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(cb, anchor.nextSibling);
    }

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
      var rb = box("region", rid, T("All of {region}", { region: regionName(data, rid) }), Number(rp.price.EUR), rd);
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

  function refresh() {
    if (catalog) render(catalog);
  }

  function start() {
    if (!countryFromPath()) return;
    var dataTask = fetch("/data/passes.json", { headers: { Accept: "application/json" } })
      .then(function (r) { return r.ok ? r.json() : null; });
    var ownTask = (window.earwisePurchases && window.earwisePurchases.load)
      ? window.earwisePurchases.load().catch(function () { return null; })
      : Promise.resolve();
    Promise.all([dataTask, ownTask])
      .then(function (pair) { if (pair[0]) render(pair[0]); })
      .catch(function () { /* no pass boxes if the data cannot load */ });
    var auth = window.earwiseAuth;
    if (auth && auth.onUser) {
      auth.onUser(function () {
        var load = window.earwisePurchases && window.earwisePurchases.load;
        (load ? load() : Promise.resolve()).then(refresh).catch(refresh);
      });
    } else {
      window.addEventListener("earwise-auth-ready", function () {
        if (window.earwiseAuth && window.earwiseAuth.onUser) {
          window.earwiseAuth.onUser(function () {
            var load = window.earwisePurchases && window.earwisePurchases.load;
            (load ? load() : Promise.resolve()).then(refresh).catch(refresh);
          });
        }
      }, { once: true });
    }
  }

  window.earwisePasses = { refresh: refresh };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
