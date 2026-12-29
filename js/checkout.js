/* Paystack checkout for a paid guide, then server verify + on-page unlock. */
(function () {
  const T = function (s, v) { return window.earwiseT ? window.earwiseT(s, v) : s; };
  function paystackConfigured() {
    const cfg = window.EARWISE_PAYSTACK || {};
    const key = String(cfg.publicKey || "");
    const url = String(cfg.verifyUrl || "");
    return key && key.indexOf("YOUR_") !== 0 && url && url.indexOf("YOUR_") !== 0;
  }

  function pageGuideId() {
    const dataEl = document.getElementById("earwise-audio");
    if (dataEl) {
      try {
        const data = JSON.parse(dataEl.textContent);
        if (data && data.id) return data.id;
      } catch (err) { /* ignore */ }
    }
    const parts = location.pathname.replace(/\/+$/, "").split("/");
    return parts[parts.length - 1] || "";
  }

  function parseEuroPrice() {
    const el = document.querySelector(".hero-copy .price, p.price, .price");
    const text = el ? (el.getAttribute("data-original-price") || el.textContent) : "";
    const m = text.replace(",", ".").match(/([0-9]+(?:\.[0-9]+)?)/);
    return m ? Number(m[1]) : 0;
  }

  let priceById = null;

  function loadPriceCatalog() {
    if (priceById) return Promise.resolve(priceById);
    return fetch("/data/prices.json", { headers: { Accept: "application/json" } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        priceById = {};
        ((data && data.guides) || []).forEach(function (row) {
          if (row && row.id) priceById[row.id] = row;
        });
        return priceById;
      })
      .catch(function () {
        priceById = {};
        return priceById;
      });
  }

  function isFreeGuide() {
    const block = document.querySelector(".buy-block");
    if (block && block.classList.contains("buy-free")) return true;
    const note = document.getElementById("buy-note");
    if (note && /this guide is free/i.test(note.textContent)) return true;
    if (block && block.getAttribute("data-free") === "1") return true;
    const price = document.querySelector(".hero-copy .price");
    if (price && /^\s*free\s*$/i.test(price.textContent)) return true;
    const row = priceById && priceById[pageGuideId()];
    if (row && (row.free === true || Number(row.price) === 0)) return true;
    return false;
  }

  function siteHref(file) {
    const account = (window.earwiseSession && window.earwiseSession.accountHref && window.earwiseSession.accountHref()) || "account.html";
    return String(account).replace(/account\.html(?:[?#].*)?$/, file);
  }

  function accountUrl() {
    const link = document.querySelector("#site-nav a[href$='account.html']") ||
      document.querySelector("a[data-auth-link]");
    const href = (window.earwiseSession && window.earwiseSession.accountHref && window.earwiseSession.accountHref()) ||
      (link ? link.getAttribute("href") : "../account.html");
    const next = location.pathname + location.search + location.hash;
    const sep = href.indexOf("?") >= 0 ? "&" : "?";
    return href + sep + "next=" + encodeURIComponent(next);
  }

  function setNote(text) {
    const note = document.getElementById("buy-note");
    if (note) {
      note.textContent = text;
    }
  }

  function workerBase() {
    return String((window.EARWISE_PAYSTACK || {}).verifyUrl || "").replace(/\/+$/, "").replace(/\/(verify|quote)$/i, "");
  }

  function workerUrl(path) {
    return workerBase() + path;
  }

  function passQuery(kind, id) {
    return (kind === "region" ? "region=" : "pass=") + encodeURIComponent(id);
  }

  function passTitle(kind, id, catalog) {
    catalog = catalog || (window.earwisePurchases && window.earwisePurchases.catalog && window.earwisePurchases.catalog());
    if (kind === "region") {
      const row = catalog && catalog.regionPasses && catalog.regionPasses[id];
      const lang = document.documentElement.getAttribute("data-lang") || "en";
      const name = (row && row.names && (row.names[lang] || row.names.en)) || id;
      return T("All of {region}", { region: name });
    }
    const country = String(id || "").replace(/-/g, " ").replace(/\b\w/g, function (ch) { return ch.toUpperCase(); });
    return T("All of {country}", { country: country });
  }

  async function audioInfo(guideId) {
    const dataEl = document.getElementById("earwise-audio");
    let current = {};
    try { current = JSON.parse(dataEl.textContent); } catch (err) { current = {}; }
    const res = await fetch("/data/audio.json", { headers: { Accept: "application/json" } });
    if (res.ok) {
      const all = await res.json();
      const row = all.guides && all.guides[guideId];
      if (row) {
        const stopCount = Number(row.stops) || 0;
        const allStops = [];
        for (let i = 1; i <= stopCount; i++) allStops.push(i);
        const languages = {};
        const src = row.languages || current.languages || {};
        Object.keys(src).forEach(function (code) {
          if (Array.isArray(src[code]) && src[code].length) {
            languages[code] = allStops.length ? allStops.slice() : src[code].slice();
          }
        });
        return {
          id: guideId,
          base: all.base || current.base,
          languages: languages,
          suffix: row.suffix || current.suffix,
          stops: stopCount || allStops.length,
          mode: "full"
        };
      }
    }
    return current.id ? current : null;
  }

  function markOwned() {
    const block = document.querySelector(".buy-block");
    if (!block) return;
    const btn = block.querySelector(".btn");
    if (btn) {
      btn.textContent = T("You own this guide");
      btn.setAttribute("aria-disabled", "true");
      if (btn.tagName === "A") {
        btn.removeAttribute("href");
        btn.setAttribute("role", "button");
      }
      btn.classList.add("is-owned");
    }
    const mine = siteHref("my-guides.html");
    const charge = document.getElementById("charge-note");
    if (charge) charge.hidden = true;
    setNote(T("Play every stop here."));
    setStatus(T("You own this guide.") + ' <a href="' + mine + '">' + T("My guides") + "</a>");
  }

  function setStatus(html, isError) {
    let el = document.getElementById("buy-status");
    const block = document.querySelector(".buy-block");
    if (!el && block) {
      el = document.createElement("p");
      el.id = "buy-status";
      el.className = "buy-status";
      el.setAttribute("role", "status");
      block.appendChild(el);
    }
    if (!el) return;
    el.hidden = !html;
    el.classList.toggle("is-error", !!isError);
    el.innerHTML = html || "";
  }

  async function unlockGuide(guideId) {
    markOwned();
    const info = await audioInfo(guideId);
    if (info && typeof window.earwiseUnlockGuideAudio === "function") {
      window.earwiseUnlockGuideAudio(info);
    }
    const lang = (document.getElementById("audio-lang-select") || {}).value || "en";
    if (typeof window.earwiseLoadPurchasedScript === "function") {
      window.earwiseLoadPurchasedScript(guideId, lang);
    }
  }

  function loadPaystack() {
    if (window.PaystackPop) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      const s = document.createElement("script");
      s.src = "https://js.paystack.co/v1/inline.js";
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error("paystack")); };
      document.head.appendChild(s);
    });
  }


  /* ---- Purchase unlock checks (CHI-209) ----
     Paystack's popup callback can be lost (for example after a bank 3-D Secure
     check on a phone). The webhook still saves the purchase, so whenever a
     checkout was opened we ask the purchase Worker (/me) whether the guide or
     pass is now on the account, and unlock it on the page if it is. */
  var PENDING_KEY = "earwise-pending-purchase";
  var PENDING_MAX_AGE = 2 * 60 * 60 * 1000;
  var pendingPurchase = null;
  var pollTimer = null;
  var pollUntil = 0;
  var checkingPending = false;
  var watchersAttached = false;

  function pageLangCode() {
    return (document.documentElement.getAttribute("data-lang") || "en").toLowerCase();
  }

  function readPending() {
    try {
      const raw = sessionStorage.getItem(PENDING_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || !data.startedAt || Date.now() - data.startedAt > PENDING_MAX_AGE) return null;
      return data;
    } catch (err) { return null; }
  }

  function writePending(data) {
    try {
      if (data) sessionStorage.setItem(PENDING_KEY, JSON.stringify(data));
      else sessionStorage.removeItem(PENDING_KEY);
    } catch (err) { /* private mode */ }
  }

  function samePath(a, b) {
    return String(a || "").replace(/index\.html$/, "") === String(b || "").replace(/index\.html$/, "");
  }

  function pendingIsForThisPage(p) {
    if (!p) return false;
    if (p.type === "guide") return !!document.querySelector(".buy-block") && p.id === pageGuideId();
    return samePath(p.path, location.pathname);
  }

  function markPending(data) {
    pendingPurchase = Object.assign({ startedAt: Date.now(), path: location.pathname, lang: pageLangCode(), done: false }, data);
    writePending(pendingPurchase);
    attachWatchers();
  }

  function clearPending() {
    pendingPurchase = null;
    writePending(null);
    stopPolling();
  }

  async function refreshEntitlements() {
    const p = window.earwisePurchases;
    if (!p) return null;
    try {
      if (p.refresh) return await p.refresh();
      return await p.load();
    } catch (err) { return null; }
  }

  function pendingOwned(p) {
    const purchases = window.earwisePurchases;
    if (!p || !purchases) return false;
    if (p.type === "guide") return !!(purchases.owns && purchases.owns(p.id));
    return !!(purchases.ownsPass && purchases.ownsPass(p.kind, p.id));
  }

  function guideListenLink(guideId) {
    return window.earwisePath ? window.earwisePath("/" + encodeURIComponent(guideId) + "/") : "/" + encodeURIComponent(guideId) + "/";
  }

  function receivedHtml(p) {
    const mine = siteHref("my-guides.html");
    let html = T("Payment received.") + " ";
    if (p.type === "guide") {
      html += T("{title} is unlocked.", { title: escText(p.title || p.id) }) + ' <a href="#" data-start-listening>' + T("Start listening") + "</a>";
    } else {
      html += T("{title} is unlocked.", { title: escText(p.title || p.id) }) + ' <a href="' + mine + '">' + T("My guides") + "</a>";
    }
    html += ' · <a href="' + mine + '">' + T("My guides") + "</a>";
    return html;
  }

  function showPendingStatus(p, html, isError) {
    if (p.type === "guide") setStatus(html, isError);
    else {
      const box = p.box || document.querySelector(".pass-box");
      setPassNote(box, html, isError);
    }
  }

  async function finishPendingOwned(p) {
    p.done = true;
    if (p.type === "guide") {
      await unlockGuide(p.id);
      setStatus(receivedHtml(p));
      const note = document.getElementById("buy-note");
      if (note) note.textContent = T("Play every stop here.");
    } else {
      if (window.earwisePasses && window.earwisePasses.refresh) window.earwisePasses.refresh();
      showPendingStatus(p, receivedHtml(p));
    }
    const btn = p.type === "guide" ? document.getElementById("buy-btn") : (p.box && p.box.querySelector(".pass-buy-btn"));
    if (btn && p.type !== "guide") btn.disabled = true;
    buying = false;
    clearPending();
    hideAlreadyBought();
  }

  /* Ask /me whether the pending purchase is now on the account. */
  async function checkPendingOwned() {
    const p = pendingPurchase;
    if (!p || p.done || checkingPending) return false;
    checkingPending = true;
    try {
      await refreshEntitlements();
      if (pendingPurchase === p && pendingOwned(p)) {
        await finishPendingOwned(p);
        return true;
      }
      return false;
    } finally {
      checkingPending = false;
    }
  }

  function stopPolling() {
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
  }

  function startPolling(ms) {
    stopPolling();
    pollUntil = Date.now() + (ms || 90000);
    const delays = [1500, 2500, 4000, 6000, 8000, 10000];
    let i = 0;
    const tick = async function () {
      pollTimer = null;
      if (!pendingPurchase || pendingPurchase.done) return;
      const owned = await checkPendingOwned();
      if (owned || Date.now() > pollUntil) return;
      const d = delays[Math.min(i++, delays.length - 1)];
      pollTimer = setTimeout(tick, d);
    };
    pollTimer = setTimeout(tick, delays[0]);
  }

  function notConfirmedHtml(p) {
    const mine = siteHref("my-guides.html");
    const fail = siteHref("purchase-failed.html") + "?" + (p.type === "guide" ? "guide=" + encodeURIComponent(p.id) : passQuery(p.kind, p.id));
    return T("We couldn't confirm a payment yet. If you paid, it can take a minute: <a href=\"{mine}\">check My guides</a>, or <a href=\"{url}\">see what to do</a>. Please don't pay again until you've checked.", { mine: mine, url: fail });
  }

  /* Checkout closed or a confirmation failed: never say the payment failed
     or that nothing was charged before /me has been checked. */
  async function settlePending(p, opts) {
    opts = opts || {};
    if (!p || p.done) return;
    showPendingStatus(p, T("Checking your payment…"));
    if (await checkPendingOwned()) return;
    const tries = opts.tries == null ? 3 : opts.tries;
    for (let i = 0; i < tries; i++) {
      await new Promise(function (r) { setTimeout(r, 2500); });
      if (!pendingPurchase || pendingPurchase.done) return;
      if (await checkPendingOwned()) return;
    }
    if (!pendingPurchase || pendingPurchase.done) return;
    if (p.type === "guide") setNote(T("Unlocks in this browser after payment."));
    else setPassNote(p.box || document.querySelector(".pass-box"), "");
    showPendingStatus(p, notConfirmedHtml(p), false);
    startPolling(60000);
  }

  function attachWatchers() {
    if (watchersAttached) return;
    watchersAttached = true;
    const wake = function () {
      if (!pendingPurchase || pendingPurchase.done) return;
      checkPendingOwned().then(function (owned) {
        if (!owned && pendingPurchase && !pendingPurchase.done) startPolling(60000);
      });
    };
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") wake();
    });
    window.addEventListener("focus", wake);
    window.addEventListener("pageshow", wake);
  }

  var resumedOnce = false;
  function resumePending() {
    if (resumedOnce || pendingPurchase || buying) return;
    resumedOnce = true;
    const stored = readPending();
    if (!stored || !pendingIsForThisPage(stored)) return;
    const auth = window.earwiseAuth;
    const user = auth && auth.currentUser && auth.currentUser();
    if (!user) return;
    pendingPurchase = stored;
    attachWatchers();
    checkPendingOwned().then(function (owned) {
      if (!owned && pendingPurchase) startPolling(30000);
    });
  }

  /* Signed-out visitors on a paid guide: "Already bought it? Sign in". */
  function hideAlreadyBought() {
    const el = document.getElementById("already-bought");
    if (el) el.hidden = true;
  }

  function updateAlreadyBought() {
    const block = document.querySelector(".buy-block");
    if (!block || isFreeGuide()) { hideAlreadyBought(); return; }
    let el = document.getElementById("already-bought");
    if (!el) {
      el = document.createElement("p");
      el.className = "fine already-bought";
      el.id = "already-bought";
      el.hidden = true;
      const a = document.createElement("a");
      a.className = "already-bought-link";
      el.appendChild(document.createTextNode(T("Already bought it?") + " "));
      el.appendChild(a);
      const note = document.getElementById("buy-note");
      if (note) note.insertAdjacentElement("afterend", el);
      else block.appendChild(el);
    }
    const link = el.querySelector("a");
    if (link) {
      link.textContent = T("Sign in");
      link.setAttribute("href", accountUrl());
    }
    const auth = window.earwiseAuth;
    const ready = auth && auth.isReady ? auth.isReady() : !!auth;
    const user = auth && auth.currentUser && auth.currentUser();
    const owned = window.earwisePurchases && window.earwisePurchases.owns && window.earwisePurchases.owns(pageGuideId());
    const paidBtn = document.getElementById("buy-btn");
    el.hidden = !(ready && !user) || !!owned || !paidBtn || block.classList.contains("buy-free");
  }

  let buying = false;

  async function startBuy(guideId, price, title) {
    if (buying) return;
    buying = true;
    const btn = document.getElementById("buy-btn");
    if (btn) btn.disabled = true;
    let paid = false;
    function release() {
      buying = false;
      if (btn) btn.disabled = false;
    }
    const auth = window.earwiseAuth;
    if (auth && auth.ready) await auth.ready();
    const user = auth && auth.currentUser && auth.currentUser();
    if (!user) {
      release();
      location.href = accountUrl();
      return;
    }
    if (!paystackConfigured()) {
      setNote(T("Test checkout is not connected yet. The Paystack public key and the purchase Worker URL still need to be set."));
      release();
      return;
    }
    const cfg = window.EARWISE_PAYSTACK;
    const token = auth.idToken ? await auth.idToken() : null;
    if (!token) {
      release();
      location.href = accountUrl();
      return;
    }
    setNote(T("Preparing checkout…"));
    await refreshEntitlements();
    if (window.earwisePurchases && window.earwisePurchases.owns && window.earwisePurchases.owns(guideId)) {
      await unlockGuide(guideId);
      setStatus(T("You already have this guide, so there's nothing to pay.") + ' <a href="' + siteHref("my-guides.html") + '">' + T("My guides") + "</a>");
      buying = false;
      return;
    }
    var quote;
    try {
      const res = await fetch(workerUrl("/quote"), {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: "Bearer " + token
        },
        body: JSON.stringify({ guideId: guideId })
      });
      quote = await res.json().catch(function () { return {}; });
      if (!res.ok || !quote.ok || !quote.reference || !quote.amount) {
        setStatus((quote && quote.message) || T("Checkout could not start. Try again."), true);
        release();
        return;
      }
    } catch (err) {
      setStatus(T("Checkout could not start. Check your connection and try again."), true);
      release();
      return;
    }
    try {
      await loadPaystack();
    } catch (err) {
      setStatus(T("Could not open Paystack. Check your connection and try again."), true);
      release();
      return;
    }
    const handler = window.PaystackPop.setup({
      key: cfg.publicKey,
      email: user.email,
      amount: quote.amount,
      currency: quote.currency || "ZAR",
      ref: quote.reference,
      metadata: {
        custom_fields: [],
        guideId: guideId,
        uid: user.uid,
        title: title || guideId,
        lang: pageLangCode()
      },
      callback: function (response) {
        paid = true;
        verifyAndUnlock(guideId, response && response.reference);
      },
      onClose: function () {
        if (!paid) {
          release();
          settlePending(pendingPurchase);
        }
      }
    });
    markPending({ type: "guide", id: guideId, title: title || titleFromPage(), reference: quote.reference });
    handler.openIframe();
    startPolling(10 * 60 * 1000);
  }

  async function verifyAndUnlock(guideId, reference) {
    setNote(T("Confirming your payment…"));
    const auth = window.earwiseAuth;
    const token = auth && auth.idToken ? await auth.idToken() : null;
    if (!token || !reference) {
      buying = false;
      const btn = document.getElementById("buy-btn");
      if (btn) btn.disabled = false;
      if (!pendingPurchase) markPending({ type: "guide", id: guideId, title: titleFromPage() });
      await settlePending(pendingPurchase);
      return;
    }
    try {
      const res = await fetch(workerUrl("/verify"), {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: "Bearer " + token
        },
        body: JSON.stringify({ reference: reference, guideId: guideId })
      });
      const json = await res.json().catch(function () { return {}; });
      if (!res.ok || !json.ok) {
        buying = false;
        if (!pendingPurchase) markPending({ type: "guide", id: guideId, title: titleFromPage() });
        await settlePending(pendingPurchase);
        const b2 = document.getElementById("buy-btn");
        if (b2 && pendingPurchase) b2.disabled = false;
        return;
      }
      if (window.earwisePurchases) window.earwisePurchases.remember(guideId, json.purchase || { guideId: guideId, title: titleFromPage(), reference: reference });
      await unlockGuide(guideId);
      clearPending();
      hideAlreadyBought();
      const done = siteHref("purchase-success.html") + "?guide=" + encodeURIComponent(guideId) + "&reference=" + encodeURIComponent(reference);
      setStatus(T("Payment received.") + ' <a href="' + done + '">' + T("View receipt") + "</a>");
    } catch (err) {
      buying = false;
      if (!pendingPurchase) markPending({ type: "guide", id: guideId, title: titleFromPage() });
      await settlePending(pendingPurchase);
      const btn = document.getElementById("buy-btn");
      if (btn) btn.disabled = false;
    }
  }

  function titleFromPage() {
    const titleEl = document.querySelector(".hero-copy h1, h1");
    if (titleEl && titleEl.getAttribute("data-guide-title")) return titleEl.getAttribute("data-guide-title");
    return titleEl ? titleEl.textContent.replace(/\s+audio guide$/i, "").trim() : pageGuideId();
  }

  function setPassNote(box, text, isError) {
    if (!box) return;
    let el = box.querySelector(".pass-box-status");
    if (!el) {
      el = document.createElement("p");
      el.className = "pass-box-status";
      el.setAttribute("role", "status");
      box.appendChild(el);
    }
    el.hidden = !text;
    el.classList.toggle("is-error", !!isError);
    el.innerHTML = text || "";
  }

  async function startPassBuy(kind, id, title, box) {
    if (buying) return;
    buying = true;
    const btn = box && box.querySelector(".pass-buy-btn");
    if (btn) btn.disabled = true;
    let paid = false;
    function release() {
      buying = false;
      if (btn) btn.disabled = false;
    }
    const auth = window.earwiseAuth;
    if (auth && auth.ready) await auth.ready();
    const user = auth && auth.currentUser && auth.currentUser();
    if (!user) {
      release();
      location.href = accountUrl();
      return;
    }
    if (!paystackConfigured()) {
      setPassNote(box, T("Checkout is not connected yet. The Paystack public key and the purchase Worker URL still need to be set."), true);
      release();
      return;
    }
    const cfg = window.EARWISE_PAYSTACK;
    const token = auth.idToken ? await auth.idToken() : null;
    if (!token) {
      release();
      location.href = accountUrl();
      return;
    }
    setPassNote(box, T("Preparing checkout…"));
    await refreshEntitlements();
    if (window.earwisePurchases && window.earwisePurchases.ownsPass && window.earwisePurchases.ownsPass(kind, id)) {
      if (window.earwisePasses && window.earwisePasses.refresh) window.earwisePasses.refresh();
      setPassNote(box, T("You already have this pass, so there's nothing to pay.") + ' <a href="' + siteHref("my-guides.html") + '">' + T("My guides") + "</a>");
      buying = false;
      return;
    }
    var quote;
    try {
      const res = await fetch(workerUrl("/quote"), {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: "Bearer " + token
        },
        body: JSON.stringify({ kind: kind, id: id })
      });
      quote = await res.json().catch(function () { return {}; });
      if (!res.ok || !quote.ok || !quote.reference || !quote.amount) {
        setPassNote(box, (quote && quote.message) || T("Checkout could not start. Try again."), true);
        release();
        return;
      }
    } catch (err) {
      setPassNote(box, T("Checkout could not start. Check your connection and try again."), true);
      release();
      return;
    }
    try {
      await loadPaystack();
    } catch (err) {
      setPassNote(box, T("Could not open Paystack. Check your connection and try again."), true);
      release();
      return;
    }
    const handler = window.PaystackPop.setup({
      key: cfg.publicKey,
      email: user.email,
      amount: quote.amount,
      currency: quote.currency || "ZAR",
      ref: quote.reference,
      metadata: {
        custom_fields: [],
        kind: kind,
        id: id,
        uid: user.uid,
        title: title || id,
        lang: pageLangCode()
      },
      callback: function (response) {
        paid = true;
        verifyPassAndUnlock(kind, id, title, response && response.reference, box);
      },
      onClose: function () {
        if (!paid) {
          release();
          settlePending(pendingPurchase);
        }
      }
    });
    markPending({ type: "pass", kind: kind, id: id, title: title || passTitle(kind, id), box: box, reference: quote.reference });
    setPassNote(box, "");
    handler.openIframe();
    startPolling(10 * 60 * 1000);
  }

  async function verifyPassAndUnlock(kind, id, title, reference, box) {
    setPassNote(box, T("Confirming your payment…"));
    const auth = window.earwiseAuth;
    const token = auth && auth.idToken ? await auth.idToken() : null;
    const fail = siteHref("purchase-failed.html") + "?" + passQuery(kind, id);
    if (!token || !reference) {
      buying = false;
      if (!pendingPurchase) markPending({ type: "pass", kind: kind, id: id, title: title, box: box });
      await settlePending(pendingPurchase);
      const btn = box && box.querySelector(".pass-buy-btn");
      if (btn) btn.disabled = false;
      return;
    }
    try {
      const res = await fetch(workerUrl("/verify"), {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: "Bearer " + token
        },
        body: JSON.stringify({ reference: reference, kind: kind, id: id })
      });
      const json = await res.json().catch(function () { return {}; });
      if (!res.ok || !json.ok) {
        buying = false;
        if (!pendingPurchase) markPending({ type: "pass", kind: kind, id: id, title: title, box: box });
        await settlePending(pendingPurchase);
        const btn = box && box.querySelector(".pass-buy-btn");
        if (btn) btn.disabled = false;
        return;
      }
      if (window.earwisePurchases && window.earwisePurchases.rememberPass) {
        window.earwisePurchases.rememberPass(kind, id, json.purchase || { id: id, kind: kind, title: title, reference: reference });
      }
      if (window.earwisePasses && window.earwisePasses.refresh) window.earwisePasses.refresh();
      clearPending();
      const done = siteHref("purchase-success.html") + "?" + passQuery(kind, id) + "&reference=" + encodeURIComponent(reference);
      setPassNote(box, T("Payment received.") + ' <a href="' + done + '">' + T("View receipt") + "</a>");
      buying = false;
    } catch (err) {
      buying = false;
      if (!pendingPurchase) markPending({ type: "pass", kind: kind, id: id, title: title, box: box });
      await settlePending(pendingPurchase);
      const btn = box && box.querySelector(".pass-buy-btn");
      if (btn) btn.disabled = false;
    }
  }

  function showFree(block) {
    block.classList.add("buy-free");
    ["buy-btn", "test-mode-note", "charge-note"].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.remove();
    });
    const link = block.querySelector("a[href^='mailto:']");
    if (link) link.remove();
    if (!block.querySelector(".free-state")) {
      const line = document.createElement("p");
      line.className = "free-state";
      line.textContent = T("This guide is free");
      block.insertBefore(line, block.firstChild);
    }
    const note = document.getElementById("buy-note");
    if (note) note.textContent = T("Every recorded stop plays here.");
  }

  function enhanceBuyBlock() {
    const block = document.querySelector(".buy-block");
    if (!block) return;
    const guideId = pageGuideId();
    if (!guideId) return;
    if (isFreeGuide()) {
      showFree(block);
      return;
    }
    if (window.earwisePurchases && window.earwisePurchases.owns(guideId)) {
      unlockGuide(guideId);
      return;
    }
    const price = parseEuroPrice();
    const row = priceById && priceById[guideId];
    const amount = price || (row && Number(row.price)) || 0;
    const euro = amount && window.earwiseFormatEuro ? window.earwiseFormatEuro(amount) : (amount ? ("€" + amount.toFixed(2)) : "");
    const title = titleFromPage();
    let btn = document.getElementById("buy-btn");
    const link = block.querySelector("a.btn, a[href^='mailto:']");
    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-block";
      btn.id = "buy-btn";
      if (link) link.replaceWith(btn);
      else block.insertBefore(btn, block.firstChild);
    } else if (link) {
      link.remove();
    }
    if (euro) btn.textContent = T("Buy — {price}", { price: euro });
    btn.setAttribute("aria-describedby", "charge-note buy-note");
    if (!document.getElementById("charge-note")) {
      const charge = document.createElement("p");
      charge.className = "fine charge-note";
      charge.id = "charge-note";
      charge.textContent = T("Billed in ZAR");
      btn.insertAdjacentElement("afterend", charge);
    }
    if (block.dataset.enhanced !== "1") {
      block.dataset.enhanced = "1";
      btn.addEventListener("click", function () {
        startBuy(guideId, amount, title);
      });
    }
    if (!priceById) {
      loadPriceCatalog().then(function () { enhanceBuyBlock(); });
    }
  }

  function coveredGuidesFromEntitlements() {
    const purchases = window.earwisePurchases;
    const ents = purchases && purchases.entitlements ? purchases.entitlements() : { guides: (purchases && purchases.list && purchases.list()) || {} };
    const catalog = purchases && purchases.catalog && purchases.catalog();
    const cover = window.earwisePassCoverage;
    const guides = Object.assign({}, ents.guides || {});
    if (cover && catalog) {
      cover.coveredGuideIds(ents, catalog).forEach(function (id) {
        if (!guides[id]) guides[id] = { guideId: id, coveredByPass: true };
      });
    }
    return { guides: guides, passes: ents.passes || {}, regions: ents.regions || {}, catalog: catalog };
  }

  function fillMyGuides() {
    const list = document.getElementById("my-guide-list");
    if (!list) return;
    const auth = window.earwiseAuth;
    const user = auth && auth.currentUser && auth.currentUser();
    const ready = auth && auth.isReady ? auth.isReady() : !!(user);
    const hint = window.earwiseSession && window.earwiseSession.readHint && window.earwiseSession.readHint();
    if (ready && !user) {
      list.hidden = true;
      return;
    }
    if (!user && !hint) {
      list.hidden = true;
      return;
    }
    if (window.earwisePurchases && window.earwisePurchases.hydrate) {
      window.earwisePurchases.hydrate((user && user.uid) || (hint && hint.uid));
    }
    list.hidden = false;
    const packed = coveredGuidesFromEntitlements();
    const guides = packed.guides;
    const ids = Object.keys(guides);
    const passCount = Object.keys(packed.passes).length + Object.keys(packed.regions).length;
    const fresh = window.earwisePurchases && window.earwisePurchases.isFresh && window.earwisePurchases.isFresh();
    if (!ids.length && !passCount) {
      if (!fresh && !(window.earwiseSession && window.earwiseSession.renderGuideList)) {
        list.innerHTML = "<p class=\"muted\">" + T("Loading your guides…") + "</p>";
        return;
      }
      if (window.earwiseSession && window.earwiseSession.renderGuideList && fresh) {
        window.earwiseSession.renderGuideList(list, {}, packed);
        return;
      }
      if (!fresh) {
        list.innerHTML = "<p class=\"muted\">" + T("Loading your guides…") + "</p>";
        return;
      }
    }
    if (window.earwiseSession && window.earwiseSession.renderGuideList) {
      window.earwiseSession.renderGuideList(list, guides, packed);
      return;
    }
    list.innerHTML = "<ul class=\"my-guide-links\">" + ids.map(function (id) {
      const rec = guides[id] || {};
      const href = window.earwisePath ? window.earwisePath("/" + encodeURIComponent(id) + "/") : "/" + encodeURIComponent(id) + "/";
      const label = rec.title || id;
      return "<li><a href=\"" + href + "\">" + label + "</a></li>";
    }).join("") + "</ul>";
  }

  function applyPurchases(user) {
    const purchases = window.earwisePurchases;
    const task = purchases && purchases.load ? purchases.load() : Promise.resolve();
    task.then(function () {
      enhanceBuyBlock(user);
      fillMyGuides();
      updateAlreadyBought();
      resumePending();
    }).catch(function () {
      enhanceBuyBlock(user);
      fillMyGuides();
      updateAlreadyBought();
    });
  }

  function hookAuth() {
    const auth = window.earwiseAuth;
    if (!auth || !auth.onUser) return;
    auth.onUser(function () {
      applyPurchases();
    });
  }

  function escText(text) {
    return String(text || "").replace(/[&<>"']/g, function (ch) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch];
    });
  }

  function receiptCard(opts) {
    const title = opts.title || "";
    const guideId = opts.guideId || "";
    const fallback = "/img/hero-desktop.jpg";
    const src = guideId ? ("/img/guides/" + encodeURIComponent(guideId) + ".jpg") : fallback;
    const niceTitle = title && title !== "this guide";
    const alt = niceTitle ? escText(title) : T("Mont-Saint-Michel at sunrise");
    const eyebrow = niceTitle ? '<p class="eyebrow">' + escText(title) + "</p>" : "";
    return (
      '<article class="pay-card">' +
        '<div class="pay-photo"><img src="' + src + '" alt="' + alt + '" width="960" height="640"></div>' +
        '<div class="pay-copy">' +
          eyebrow +
          "<h1>" + opts.heading + "</h1>" +
          "<p>" + opts.body + "</p>" +
          (opts.actions ? '<p class="actions-row">' + opts.actions + "</p>" : "") +
          (opts.extra || "") +
        "</div>" +
      "</article>"
    );
  }

  function bindReceiptPhoto(root) {
    const img = root.querySelector(".pay-photo img");
    if (!img) return;
    img.addEventListener("error", function () {
      img.src = "/img/hero-desktop.jpg";
      img.alt = T("Mont-Saint-Michel at sunrise");
    }, { once: true });
  }

  async function handleReceiptPage() {
    const root = document.getElementById("purchase-result");
    if (!root) return;
    const params = new URLSearchParams(location.search);
    const guideId = params.get("guide") || "";
    const passId = params.get("pass") || "";
    const regionId = params.get("region") || "";
    const passKind = regionId ? "region" : (passId ? "pass" : "");
    const itemId = regionId || passId || guideId;
    const reference = params.get("reference") || "";
    const failed = root.getAttribute("data-kind") === "failed";
    await loadPriceCatalog();
    if (window.earwisePurchases && window.earwisePurchases.loadCatalog) await window.earwisePurchases.loadCatalog();
    const row = priceById && priceById[guideId];
    const title = passKind ? passTitle(passKind, itemId) : ((row && row.title) || guideId || "this guide");
    const play = passKind
      ? (window.earwisePath ? window.earwisePath("/guides/" + encodeURIComponent((passKind === "region" && window.earwisePurchases && window.earwisePurchases.catalog() && window.earwisePurchases.catalog().regionPasses[itemId] && window.earwisePurchases.catalog().regionPasses[itemId].country) || itemId) + "/") : "/guides/")
      : (guideId ? (window.earwisePath ? window.earwisePath("/" + encodeURIComponent(guideId) + "/") : "/" + encodeURIComponent(guideId) + "/") : "guides/");
    const buy = passKind ? play : (guideId ? (play + "#buy-btn") : "guides/");
    function show(html) {
      root.innerHTML = html;
      bindReceiptPhoto(root);
    }
    function failedCard() {
      const preview = guideId
        ? '<p class="fine"><a href="' + play + '">' + T("Listen to the free preview meanwhile") + '</a></p>'
        : "";
      return receiptCard({
        guideId: guideId,
        title: title,
        heading: T("We couldn't confirm this payment"),
        body: T("If you paid, your guide or pass is saved to your account. Sign in with the same account and open My guides, on the website or in the app. Please don't pay again until you've checked. If you didn't pay, you can try again."),
        actions:
          '<a class="btn" href="' + buy + '">' + T("Try again") + '</a>' +
          '<a class="btn btn-ghost" href="' + play + '">' + (passKind ? T("Back to the guides") : T("Back to the guide")) + '</a>',
        extra: preview + '<p class="fine">' + T("Need a hand?") + ' <a href="mailto:hello@getearwise.com">hello@getearwise.com</a></p>'
      });
    }
    function successCard(body) {
      return receiptCard({
        guideId: guideId,
        title: title,
        heading: T("You're all set"),
        body: body,
        actions:
          '<a class="btn" href="' + play + '">' + (passKind ? T("See the guides") : T("Play it")) + '</a>' +
          '<a class="btn btn-ghost" href="' + siteHref("my-guides.html") + '">' + T("My guides") + '</a>'
      });
    }
    if (failed) {
      const auth0 = window.earwiseAuth;
      if (auth0 && auth0.ready) await auth0.ready();
      const user0 = auth0 && auth0.currentUser && auth0.currentUser();
      if (user0 && itemId) {
        await refreshEntitlements();
        const p0 = window.earwisePurchases;
        const owned0 = p0 && (passKind ? (p0.ownsPass && p0.ownsPass(passKind, itemId)) : (p0.owns && p0.owns(guideId)));
        if (owned0) {
          show(successCard(passKind ? T("{title} is ready.", { title: escText(title) }) : T("{title} is ready to play.", { title: escText(title) })));
          return;
        }
      }
      show(failedCard());
      return;
    }
    if (!reference) {
      show(successCard(passKind ? T("Open a guide from this pass to start listening.") : T("Open the guide to start listening.")));
      return;
    }
    const auth = window.earwiseAuth;
    if (auth && auth.ready) await auth.ready();
    const user = auth && auth.currentUser && auth.currentUser();
    const token = user && auth.idToken ? await auth.idToken() : null;
    if (!token) {
      const next = location.pathname + location.search;
      show(receiptCard({
        guideId: guideId,
        title: title,
        heading: T("Log in to finish"),
        body: passKind ? T("Log in so we can unlock this pass on this device.") : T("Log in so we can unlock this guide on this device."),
        actions: '<a class="btn" href="' + siteHref("account.html") + "?next=" + encodeURIComponent(next) + '">' + T("Log in") + '</a>'
      }));
      return;
    }
    try {
      const res = await fetch(workerUrl("/verify"), {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify(passKind ? { reference: reference, kind: passKind, id: itemId } : { reference: reference, guideId: guideId })
      });
      const json = await res.json().catch(function () { return {}; });
      if (!res.ok || !json.ok) {
        await refreshEntitlements();
        const p1 = window.earwisePurchases;
        const owned1 = p1 && itemId && (passKind ? (p1.ownsPass && p1.ownsPass(passKind, itemId)) : (p1.owns && p1.owns(guideId)));
        if (owned1) show(successCard(passKind ? T("{title} is ready.", { title: escText(title) }) : T("{title} is ready to play.", { title: escText(title) })));
        else show(failedCard());
        return;
      }
      if (passKind) {
        if (window.earwisePurchases && window.earwisePurchases.rememberPass) {
          window.earwisePurchases.rememberPass(passKind, itemId, json.purchase || { id: itemId, kind: passKind, title: title, reference: reference });
        }
      } else if (window.earwisePurchases) {
        window.earwisePurchases.remember(guideId, json.purchase || { guideId: guideId, title: title, reference: reference });
      }
      show(successCard(passKind ? T("{title} is ready.", { title: escText(title) }) : T("{title} is ready to play.", { title: escText(title) })));
    } catch (err) {
      await refreshEntitlements();
      const p2 = window.earwisePurchases;
      const owned2 = p2 && itemId && (passKind ? (p2.ownsPass && p2.ownsPass(passKind, itemId)) : (p2.owns && p2.owns(guideId)));
      if (owned2) show(successCard(passKind ? T("{title} is ready.", { title: escText(title) }) : T("{title} is ready to play.", { title: escText(title) })));
      else show(failedCard());
    }
  }

  document.addEventListener("click", function (event) {
    const link = event.target && event.target.closest && event.target.closest("a[data-start-listening]");
    if (!link) return;
    event.preventDefault();
    const target = document.querySelector("ol.stops, .audio-toolbar");
    if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  function start() {
    if (window.earwisePurchases && window.earwisePurchases.hydrate) {
      window.earwisePurchases.hydrate();
    }
    updateAlreadyBought();
    handleReceiptPage();
    enhanceBuyBlock();
    fillMyGuides();
    hookAuth();
  }

  window.earwiseCheckout = {
    buyPass: startPassBuy,
    passTitle: passTitle
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
    if (!window.earwiseAuth) window.addEventListener("earwise-auth-ready", hookAuth, { once: true });
  }
})();
