/* Replace the price of a bought or pass-covered guide with the same "Owned"
   label used by the pass banners. Display only; audio access is checked separately. */
(function () {
  var labels = {
    en: "Owned", de: "Gekauft", es: "Comprado", fr: "Acheté", hi: "ख़रीदा गया",
    it: "Acquistato", ja: "購入済み", pt: "Comprado", ru: "Куплено", zh: "已购买"
  };
  var originals = new WeakMap();
  var attached = false;
  var scheduled = false;

  function label() {
    var translated = window.earwiseT ? window.earwiseT("Owned") : "Owned";
    if (translated && translated !== "Owned") return translated;
    var lang = (document.documentElement.getAttribute("data-lang") || "en").toLowerCase();
    if (lang.indexOf("zh") === 0) lang = "zh";
    return labels[lang] || "Owned";
  }

  function signedIn() {
    var auth = window.earwiseAuth;
    if (auth) {
      if (auth.currentUser && auth.currentUser()) return true;
      if (auth.isReady && auth.isReady()) return false;
    }
    var hint = window.earwiseSession && window.earwiseSession.readHint && window.earwiseSession.readHint();
    return !!(hint && hint.uid);
  }

  function slug(value) {
    try {
      var u = new URL(value, location.href);
      if (u.origin !== location.origin) return "";
      var parts = u.pathname.split("/").filter(Boolean);
      if (parts.length && parts[parts.length - 1] === "index.html") parts.pop();
      return decodeURIComponent(parts.pop() || "");
    } catch (e) { return ""; }
  }

  function paint(price, id, purchases) {
    if (!price || !id) return;
    var original = originals.has(price) ? originals.get(price) : price.textContent;
    // Free guides remain free, as in the app.
    if (!/\d/.test(original)) return;
    var isOwned = signedIn() && purchases && purchases.owns(id);
    if (price.closest && price.closest(".hero-copy")) {
      if (originals.has(price)) {
        price.textContent = originals.get(price);
        originals.delete(price);
        price.removeAttribute("data-original-price");
      }
      price.classList.remove("is-owned-price");
      price.hidden = !!isOwned;
      return;
    }
    if (isOwned) {
      if (!originals.has(price)) {
        originals.set(price, price.textContent);
        price.setAttribute("data-original-price", price.textContent);
      }
      var text = label();
      if (price.textContent !== text) price.textContent = text;
      price.classList.add("is-owned-price");
    } else if (originals.has(price)) {
      price.textContent = originals.get(price);
      originals.delete(price);
      price.removeAttribute("data-original-price");
      price.classList.remove("is-owned-price");
    }
  }

  function render() {
    scheduled = false;
    var p = window.earwisePurchases;
    Array.prototype.forEach.call(document.querySelectorAll("a.guide-card[href]"), function (card) {
      if (card.classList.contains("country-card")) return;
      paint(card.querySelector(".price"), slug(card.getAttribute("href")), p);
    });
    var hero = document.querySelector(".hero-copy .price");
    if (hero && document.querySelector(".buy-block")) {
      var id = slug(location.href);
      var block = document.getElementById("earwise-audio");
      if (block) {
        try {
          var data = JSON.parse(block.textContent);
          if (data && data.id) id = data.id;
        } catch (e) { /* use the page address */ }
      }
      paint(hero, id, p);
    }
    if (document.querySelector(".is-owned-price")) addStyle();
  }

  function addStyle() {
    if (document.getElementById("owned-guide-style")) return;
    var style = document.createElement("style");
    style.id = "owned-guide-style";
    style.textContent = ".guide-card .price.is-owned-price{margin:0;font-weight:800;color:var(--teal)}";
    document.head.appendChild(style);
  }

  function refresh() {
    var p = window.earwisePurchases;
    if (!p) return;
    render();
    if (!signedIn()) {
      // If auth is still starting, wait for its callback.
      return;
    }
    Promise.resolve().then(function () { return p.load(); }).then(render, render);
  }

  function start() {
    var hasCards = document.querySelector("a.guide-card:not(.country-card) .price");
    var hasDetail = document.querySelector(".hero-copy .price") && document.querySelector(".buy-block");
    if (!hasCards && !hasDetail) return;

    function attach() {
      var auth = window.earwiseAuth;
      if (attached || !auth || !auth.onUser) return;
      attached = true;
      auth.onUser(function () { refresh(); });
    }
    attach();
    if (!attached) window.addEventListener("earwise-auth-ready", attach, { once: true });
    window.addEventListener("earwise-purchases-changed", render);
    window.addEventListener("pageshow", function (e) { if (e.persisted) refresh(); });
    if (window.MutationObserver) {
      var main = document.querySelector("main") || document.body;
      new MutationObserver(function (records) {
        var changed = records.some(function (r) {
          return Array.prototype.some.call(r.addedNodes, function (n) {
            return n.nodeType === 1 && ((n.matches && n.matches("a.guide-card")) || (n.querySelector && n.querySelector("a.guide-card")));
          });
        });
        if (changed && !scheduled) {
          scheduled = true;
          render();
        }
      }).observe(main, { childList: true, subtree: true });
    }
    refresh();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();

/* One ownership message on each guide page. Kept separate from checkout so
   payment handling and its confirmation messages remain unchanged. */
(function () {
  var block = null;
  var T = function (s) { return window.earwiseT ? window.earwiseT(s) : s; };

  function hide(el, yes) {
    if (!el) return;
    if (el.classList.contains("guide-declutter-hidden") !== yes) {
      el.classList.toggle("guide-declutter-hidden", yes);
    }
  }

  function render() {
    if (!block) return;
    var hero = document.querySelector(".hero-copy .price");
    var btn = block.querySelector(".btn.is-owned");
    var p = window.earwisePurchases;
    var id = "";
    var data = document.getElementById("earwise-audio");
    try { id = data ? JSON.parse(data.textContent).id || "" : ""; } catch (e) {}
    var auth = window.earwiseAuth;
    var user = !!(auth && auth.currentUser && auth.currentUser());
    if (!user && !(auth && auth.isReady && auth.isReady())) {
      var hint = window.earwiseSession && window.earwiseSession.readHint && window.earwiseSession.readHint();
      user = !!(hint && hint.uid);
    }
    var entitled = !!(user && id && p && p.owns(id) && !block.classList.contains("buy-free"));
    var owned = !!btn || entitled;

    hide(hero, owned);
    Array.prototype.forEach.call(block.querySelectorAll(".btn"), function (b) { hide(b, owned); });

    var note = block.querySelector("#buy-note");
    var charge = block.querySelector("#charge-note");
    hide(charge, owned);
    // Preserve payment progress and errors; remove only the redundant owned note.
    hide(note, owned && !!note && (note.textContent === T("Play every stop here.") ||
      note.textContent === T("Unlocks in this browser after payment.")));
    var already = block.querySelector("#already-bought");
    hide(already, owned);

    var status = block.querySelector("#buy-status");
    var duplicate = status && status.textContent.trim().indexOf(T("You own this guide.")) === 0;
    hide(status, !!owned && !!duplicate);

    var line = block.querySelector(".guide-owned-line");
    if (owned) {
      if (!line) {
        line = document.createElement("p");
        line.className = "guide-owned-line";
        line.setAttribute("role", "status");
        line.appendChild(document.createTextNode(T("You own this guide.") + " "));
        var a = document.createElement("a");
        var account = (window.earwiseSession && window.earwiseSession.accountHref && window.earwiseSession.accountHref()) || "../account.html";
        a.href = String(account).replace(/account\.html(?:[?#].*)?$/, "my-guides.html");
        a.textContent = T("My guides");
        line.appendChild(a);
        block.insertBefore(line, block.firstChild);
      }
      var toolbar = document.querySelector(".audio-toolbar");
      if (toolbar) toolbar.hidden = true;
    } else {
      if (line) line.remove();
      var sample = document.querySelector(".audio-toolbar");
      if (sample && sample.hidden) sample.hidden = false;
    }
    var meta = hero && hero.closest(".meta");
    hide(meta, owned);
  }

  function start() {
    if (!document.querySelector(".hero-copy")) return;
    block = document.querySelector(".buy-block:not(.buy-free)");
    if (!block) return;
    var style = document.createElement("style");
    style.id = "guide-declutter-style";
    style.textContent =
      ".guide-declutter-hidden{display:none!important}" +
      ".buy-block:has(> .btn.is-owned) > .btn.is-owned{display:none!important}" +
      ".guide-owned-line{margin:0;font-weight:700;line-height:1.5;color:var(--text)}" +
      ".guide-owned-line a{white-space:nowrap}";
    document.head.appendChild(style);
    render();
    if (window.MutationObserver) {
      var observer = new MutationObserver(render);
      observer.observe(block, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "hidden", "aria-disabled"] });
    }
    window.addEventListener("earwise-purchases-changed", render);
    var attached = false;
    function attach() {
      if (attached || !window.earwiseAuth || !window.earwiseAuth.onUser) return;
      attached = true;
      window.earwiseAuth.onUser(function () { Promise.resolve().then(render); });
    }
    attach();
    if (!attached) window.addEventListener("earwise-auth-ready", attach, { once: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
