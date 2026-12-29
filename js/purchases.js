/* Load and cache entitlements for the signed-in account from the purchase Worker.
   A per-uid copy in localStorage lets My guides and Buy/owned UI paint before /me returns.
   Cached ownership is UI-only; it is never treated as a secret or a server proof.
   A guide is owned if it was bought singly, or a country pass or region pass covers it. */
(function () {
  let cache = { uid: null, guides: {}, passes: {}, regions: {}, loaded: false, fromCache: false };
  let inflight = null;
  let catalog = null;
  let catalogPromise = null;

  function configured() {
    const cfg = window.EARWISE_PAYSTACK || {};
    const url = String(cfg.verifyUrl || "");
    return url && url.indexOf("YOUR_") !== 0;
  }

  function baseUrl() {
    return String((window.EARWISE_PAYSTACK || {}).verifyUrl || "").replace(/\/+$/, "").replace(/\/verify$/i, "");
  }

  function emptyEntitlements() {
    return { guides: {}, passes: {}, regions: {} };
  }

  function snapshot() {
    return {
      guides: cache.guides || {},
      passes: cache.passes || {},
      regions: cache.regions || {}
    };
  }

  function persist() {
    if (!cache.uid || !window.earwiseSession || !window.earwiseSession.writeMe) return;
    window.earwiseSession.writeMe(cache.uid, snapshot());
  }

  function applyStored(uid, stored, fromCache) {
    cache = {
      uid: uid,
      guides: (stored && stored.guides) || {},
      passes: (stored && stored.passes) || {},
      regions: (stored && stored.regions) || {},
      loaded: !fromCache,
      fromCache: !!fromCache
    };
    return cache;
  }

  function hydrate(uid) {
    const session = window.earwiseSession;
    if (!uid && session && session.readHint) {
      const hint = session.readHint();
      uid = hint && hint.uid;
    }
    if (!uid || !session || !session.readMe) return cache;
    const stored = session.readMe(uid);
    if (!stored || !stored.guides) return cache;
    if (cache.loaded && cache.uid === uid && !cache.fromCache) return cache;
    return applyStored(uid, stored, true);
  }

  function clear() {
    cache = { uid: null, guides: {}, passes: {}, regions: {}, loaded: false, fromCache: false };
  }

  function loadCatalog() {
    if (catalog) return Promise.resolve(catalog);
    if (catalogPromise) return catalogPromise;
    catalogPromise = fetch("/data/passes.json", { headers: { Accept: "application/json" } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        catalog = data || { guideCountry: {}, guideRegion: {}, regionPasses: {}, countryPasses: {} };
        return catalog;
      })
      .catch(function () {
        catalog = { guideCountry: {}, guideRegion: {}, regionPasses: {}, countryPasses: {} };
        return catalog;
      });
    return catalogPromise;
  }

  function coverage() {
    return window.earwisePassCoverage || null;
  }

  function loadCoverageScript() {
    if (window.earwisePassCoverage) return Promise.resolve(window.earwisePassCoverage);
    return new Promise(function (resolve) {
      const existing = document.querySelector("script[data-earwise-coverage]");
      if (existing) {
        existing.addEventListener("load", function () { resolve(window.earwisePassCoverage || null); });
        existing.addEventListener("error", function () { resolve(null); });
        return;
      }
      const s = document.createElement("script");
      s.src = "/js/pass-coverage.js?v=20261224p";
      s.async = false;
      s.setAttribute("data-earwise-coverage", "1");
      s.onload = function () { resolve(window.earwisePassCoverage || null); };
      s.onerror = function () { resolve(null); };
      document.head.appendChild(s);
    });
  }

  async function load(options) {
    const force = !!(options && options.force);
    hydrate();
    const catalogTask = Promise.all([loadCatalog(), loadCoverageScript()]);
    const auth = window.earwiseAuth;
    if (auth && auth.ready) await auth.ready();
    const user = auth && auth.currentUser && auth.currentUser();
    if (!user) {
      clear();
      await catalogTask;
      return cache;
    }
    if (cache.uid !== user.uid) hydrate(user.uid);
    if (!configured()) {
      cache.uid = user.uid;
      await catalogTask;
      return cache;
    }
    if (!force && cache.uid === user.uid && cache.loaded && !cache.fromCache) {
      await catalogTask;
      return cache;
    }
    if (!force && inflight && inflight.uid === user.uid) {
      await catalogTask;
      return inflight.promise;
    }
    const task = (async function () {
      const token = await auth.idToken();
      if (!token) {
        await catalogTask;
        return cache;
      }
      const res = await fetch(baseUrl() + "/me", {
        headers: { Accept: "application/json", Authorization: "Bearer " + token }
      });
      const json = await res.json().catch(function () { return {}; });
      if (!res.ok) {
        cache = {
          uid: user.uid,
          guides: cache.uid === user.uid ? (cache.guides || {}) : {},
          passes: cache.uid === user.uid ? (cache.passes || {}) : {},
          regions: cache.uid === user.uid ? (cache.regions || {}) : {},
          loaded: false,
          fromCache: cache.uid === user.uid ? cache.fromCache : false
        };
        await catalogTask;
        return cache;
      }
      cache = {
        uid: user.uid,
        guides: (json && json.guides) || {},
        passes: (json && json.passes) || {},
        regions: (json && json.regions) || {},
        loaded: true,
        fromCache: false
      };
      persist();
      await catalogTask;
      return cache;
    })();
    inflight = { uid: user.uid, promise: task };
    try {
      return await task;
    } finally {
      if (inflight && inflight.promise === task) inflight = null;
    }
  }

  function owns(guideId) {
    const cover = coverage();
    const ents = snapshot();
    if (cover && catalog) return cover.guideCoveredBy(ents, catalog, guideId);
    if (cache.guides && cache.guides[guideId]) return true;
    if (cache.uid && cache.loaded && !cache.fromCache) {
      if (cover && catalog) return cover.guideCoveredBy(ents, catalog, guideId);
      return false;
    }
    hydrate();
    const again = snapshot();
    if (cover && catalog) return cover.guideCoveredBy(again, catalog, guideId);
    return !!(cache.guides && cache.guides[guideId]);
  }

  function ownsPass(kind, id) {
    const cover = coverage();
    if (cover) return cover.passOwned(snapshot(), catalog, kind, id);
    if (kind === "pass") return !!(cache.passes && cache.passes[id]);
    return !!(cache.regions && cache.regions[id]);
  }

  function remember(guideId, record) {
    const session = window.earwiseSession;
    const hint = session && session.readHint && session.readHint();
    const auth = window.earwiseAuth;
    const user = auth && auth.currentUser && auth.currentUser();
    const uid = (user && user.uid) || (hint && hint.uid) || cache.uid;
    cache.guides = cache.guides || {};
    cache.guides[guideId] = record || { guideId: guideId };
    cache.uid = uid || cache.uid;
    cache.loaded = true;
    cache.fromCache = false;
    persist();
  }

  function rememberPass(kind, id, record) {
    const session = window.earwiseSession;
    const hint = session && session.readHint && session.readHint();
    const auth = window.earwiseAuth;
    const user = auth && auth.currentUser && auth.currentUser();
    const uid = (user && user.uid) || (hint && hint.uid) || cache.uid;
    const bucket = kind === "region" ? "regions" : "passes";
    cache[bucket] = cache[bucket] || {};
    cache[bucket][id] = record || { id: id, kind: kind };
    cache.uid = uid || cache.uid;
    cache.loaded = true;
    cache.fromCache = false;
    persist();
  }

  hydrate();
  loadCatalog();
  loadCoverageScript();

  window.earwisePurchases = {
    configured: configured,
    load: load,
    hydrate: hydrate,
    clear: clear,
    owns: owns,
    ownsPass: ownsPass,
    remember: remember,
    rememberPass: rememberPass,
    list: function () { return cache.guides || {}; },
    listPasses: function () { return cache.passes || {}; },
    listRegions: function () { return cache.regions || {}; },
    entitlements: snapshot,
    catalog: function () { return catalog; },
    loadCatalog: loadCatalog,
    // Always ask the purchase Worker (/me) again, e.g. after a payment.
    refresh: function () { return window.earwisePurchases.load({ force: true }); },
    isFresh: function () { return !!(cache.loaded && !cache.fromCache); }
  };
  // Notify the guide displays immediately after a purchase, refund refresh or sign-out.
  function changed() {
    window.dispatchEvent(new Event("earwise-purchases-changed"));
  }
  ["clear", "remember", "rememberPass", "hydrate"].forEach(function (name) {
    const original = window.earwisePurchases[name];
    window.earwisePurchases[name] = function () {
      const result = original.apply(this, arguments);
      changed();
      return result;
    };
  });
  const originalLoad = window.earwisePurchases.load;
  window.earwisePurchases.load = function () {
    return originalLoad.apply(this, arguments).then(function (result) {
      changed();
      return result;
    }, function (error) {
      changed();
      throw error;
    });
  };
  if (!document.querySelector("script[data-earwise-owned]")) {
    const ownedScript = document.createElement("script");
    ownedScript.src = "/js/owned-guides.js?v=20261229";
    ownedScript.async = false;
    ownedScript.setAttribute("data-earwise-owned", "1");
    document.head.appendChild(ownedScript);
  }

})();
