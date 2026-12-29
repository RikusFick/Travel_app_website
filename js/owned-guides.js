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

