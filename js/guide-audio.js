/* Earwise on-page guide audio: play/pause per stop, no autoplay, preload=none. */
(function () {
  var T = function (s, v) { return window.earwiseT ? window.earwiseT(s, v) : s; };
  var dataEl = document.getElementById('earwise-audio');
  if (!dataEl) return;

  var data;
  try { data = JSON.parse(dataEl.textContent); }
  catch (err) { return; }
  if (!data || !data.id || !data.base || !data.languages) return;

  document.documentElement.classList.add('has-audio-js');

  /* Audio and read-along follow the page language chosen in the top bar. */
  var pageLang = (document.documentElement.getAttribute('lang') || 'en').split('-')[0].toLowerCase();
  var wraps = Array.prototype.slice.call(document.querySelectorAll('.stop-audio'));

  document.querySelectorAll('.hero-copy .langs, .audio-lang').forEach(function (el) { el.remove(); });

  var LANG_ORDER = ['en','es','fr','de','it','pt','ru','ja','hi','zh'];

  function preferredRate() {
    var prefs = window.earwisePrefs && window.earwisePrefs.read && window.earwisePrefs.read();
    var rate = prefs && Number(prefs.playbackRate);
    return (rate === 0.75 || rate === 1 || rate === 1.25 || rate === 1.5) ? rate : 1;
  }

  function applyRate(audio) {
    if (audio) audio.playbackRate = preferredRate();
  }

  function langsWithAudio() {
    var codes = LANG_ORDER.filter(function (code) {
      return Array.isArray(data.languages[code]) && data.languages[code].length > 0;
    });
    Object.keys(data.languages).forEach(function (code) {
      if (codes.indexOf(code) === -1 && Array.isArray(data.languages[code]) && data.languages[code].length > 0) {
        codes.push(code);
      }
    });
    return codes;
  }

  function pageAudioLang() {
    var codes = langsWithAudio();
    if (codes.indexOf(pageLang) !== -1) return pageLang;
    return codes.indexOf('en') !== -1 ? 'en' : (codes[0] || 'en');
  }

  // A re-recorded stop keeps its old file and plays a new key, e.g. "-v2": data.suffix = {"3": "-v2"}.
  function keySuffix(info, stop) {
    var map = info && info.suffix;
    return (map && typeof map[String(stop)] === 'string') ? map[String(stop)] : '';
  }

  function clipUrl(lang, stop) {
    return data.base + '/' + lang + '/' + data.id + '-' + stop + keySuffix(data, stop) + '.mp3';
  }

  function fmt(t) {
    if (!isFinite(t) || t < 0) return '0:00';
    var s = Math.floor(t);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  function setPlaying(wrap, playing) {
    var btn = wrap.querySelector('.player-toggle');
    var label = wrap.querySelector('.player-label');
    var title = wrap.getAttribute('data-title') || T('stop {n}', { n: wrap.getAttribute('data-stop') });
    if (!btn) return;
    btn.classList.toggle('is-playing', playing);
    btn.setAttribute('aria-label', T(playing ? 'Pause {title}' : 'Play {title}', { title: title }));
    if (label) label.textContent = playing ? T("Pause") : T("Play");
  }

  function resetTime(wrap) {
    var elapsed = wrap.querySelector('.t-elapsed');
    if (elapsed) elapsed.textContent = '0:00';
  }

  function pauseOthers(except) {
    wraps.forEach(function (wrap) {
      if (wrap === except) return;
      var audio = wrap.querySelector('audio');
      if (audio && !audio.paused) audio.pause();
    });
  }

  function availableStops(lang) {
    return data.languages[lang] || [];
  }

  function applyLang(lang) {
    var stops = availableStops(lang);
    wraps.forEach(function (wrap) {
      var stop = Number(wrap.getAttribute('data-stop'));
      var audio = wrap.querySelector('audio');
      var ok = stops.indexOf(stop) !== -1;
      wrap.hidden = !ok;
      if (!audio) return;
      audio.pause();
      audio.removeAttribute('controls');
      if (ok) {
        audio.preload = 'metadata';
        applyRate(audio);
        if (audio.src !== clipUrl(lang, stop)) audio.src = clipUrl(lang, stop);
        else if (audio.readyState >= 1) {
          var durationEl = wrap.querySelector('.t-duration');
          if (durationEl && isFinite(audio.duration) && audio.duration > 0) durationEl.textContent = fmt(audio.duration);
        }
      } else {
        audio.preload = 'none';
        audio.removeAttribute('src');
        audio.load();
      }
      setPlaying(wrap, false);
      resetTime(wrap);
    });
  }

  wraps.forEach(function (wrap) {
    wrap.dataset.bound = "1";
    var audio = wrap.querySelector('audio');
    var btn = wrap.querySelector('.player-toggle');
    var elapsed = wrap.querySelector('.t-elapsed');
    var duration = wrap.querySelector('.t-duration');
    if (!audio || !btn) return;

    audio.removeAttribute('controls');
    audio.preload = 'none';
    audio.autoplay = false;
    applyRate(audio);

    btn.addEventListener('click', function () {
      if (audio.paused) {
        pauseOthers(wrap);
        applyRate(audio);
        var playPromise = audio.play();
        if (playPromise && playPromise.catch) playPromise.catch(function () {});
      } else {
        audio.pause();
      }
    });

    audio.addEventListener('play', function () { setPlaying(wrap, true); });
    audio.addEventListener('pause', function () { setPlaying(wrap, false); });
    audio.addEventListener('ended', function () {
      audio.currentTime = 0;
      setPlaying(wrap, false);
      resetTime(wrap);
    });
    audio.addEventListener('loadedmetadata', function () {
      if (duration) duration.textContent = fmt(audio.duration);
    });
    audio.addEventListener('timeupdate', function () {
      if (elapsed) elapsed.textContent = fmt(audio.currentTime);
    });
  });

  var initial = pageAudioLang();
  applyLang(initial);

  function allStopNumbers(count) {
    var n = Number(count) || 0;
    if (!n) {
      document.querySelectorAll(".stops li .num").forEach(function (el) {
        var num = Number(el.textContent);
        if (num > n) n = num;
      });
    }
    var list = [];
    for (var i = 1; i <= n; i++) list.push(i);
    return list;
  }

  function expandLanguages(langs, count) {
    var all = allStopNumbers(count);
    var out = {};
    var src = langs || {};
    Object.keys(src).forEach(function (code) {
      if (Array.isArray(src[code]) && src[code].length) out[code] = all.slice();
    });
    if (!Object.keys(out).length && all.length) out.en = all;
    return out;
  }

  function adoptCatalog(info) {
    if (!info) return;
    if (info.id) data.id = info.id;
    if (info.base) data.base = info.base;
    data.mode = info.mode || data.mode || "full";
    if (info.languages) data.languages = info.languages;
    if (info.suffix) data.suffix = info.suffix;
    if (dataEl) {
      var out = {
        id: data.id,
        mode: data.mode,
        base: data.base,
        languages: data.languages
      };
      if (data.suffix) out.suffix = data.suffix;
      dataEl.textContent = JSON.stringify(out);
    }
  }

  window.earwiseBindAudioPlayers = function () {
    wraps = Array.prototype.slice.call(document.querySelectorAll('.stop-audio'));
    wraps.forEach(function (wrap) {
      if (wrap.dataset.bound) return;
      wrap.dataset.bound = "1";
      var audio = wrap.querySelector('audio');
      var btn = wrap.querySelector('.player-toggle');
      var elapsed = wrap.querySelector('.t-elapsed');
      var duration = wrap.querySelector('.t-duration');
      if (!audio || !btn) return;
      audio.removeAttribute('controls');
      audio.preload = 'metadata';
      audio.autoplay = false;
      applyRate(audio);
      btn.addEventListener('click', function () {
        if (audio.paused) {
          pauseOthers(wrap);
          applyRate(audio);
          var playPromise = audio.play();
          if (playPromise && playPromise.catch) playPromise.catch(function () {});
        } else {
          audio.pause();
        }
      });
      audio.addEventListener('play', function () { setPlaying(wrap, true); });
      audio.addEventListener('pause', function () { setPlaying(wrap, false); });
      audio.addEventListener('ended', function () {
        audio.currentTime = 0;
        setPlaying(wrap, false);
        resetTime(wrap);
      });
      audio.addEventListener('loadedmetadata', function () {
        if (duration) duration.textContent = fmt(audio.duration);
      });
      audio.addEventListener('timeupdate', function () {
        if (elapsed) elapsed.textContent = fmt(audio.currentTime);
      });
    });
    applyLang(pageAudioLang());
  };

  window.earwiseUnlockGuideAudio = function (info) {
    if (!info || !info.id || !info.base) return;
    var toolbar = document.querySelector(".audio-toolbar");
    if (toolbar) toolbar.remove();
    document.querySelectorAll(".audio-sample-label").forEach(function (el) { el.remove(); });
    var langs = expandLanguages(info.languages || data.languages, info.stops);
    adoptCatalog({ id: info.id, base: info.base, mode: "full", languages: langs, suffix: info.suffix || data.suffix });
    var lang = pageAudioLang();
    document.querySelectorAll(".stop-locked").forEach(function (lock) {
      var item = lock.closest("li");
      if (!item) return;
      var numEl = item.querySelector(".num");
      var titleEl = item.querySelector("h3");
      var stop = numEl ? Number(numEl.textContent) : 0;
      if (!stop) return;
      var title = titleEl ? titleEl.textContent : T("Stop {n}", { n: stop });
      var wrap = document.createElement("div");
      wrap.className = "stop-audio";
      wrap.setAttribute("data-stop", String(stop));
      wrap.setAttribute("data-title", T("stop {n}: {title}", { n: stop, title: title }));
      var src = info.base + "/" + lang + "/" + info.id + "-" + stop + keySuffix(data, stop) + ".mp3";
      wrap.innerHTML =
        '<div class="player">' +
        '<button type="button" class="player-toggle" aria-label="' + T("Play stop {n}: {title}", { n: stop, title: title }).replace(/"/g, "&quot;") + '">' +
        '<svg class="icon-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13L19 12 8 5.5z"/></svg>' +
        '<svg class="icon-pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7V5zm6 0h4v14h-4V5z"/></svg>' +
        "</button>" +
        '<div class="player-ui"><span class="player-label">' + T("Play") + '</span><span class="player-time"><span class="t-elapsed">0:00</span> / <span class="t-duration">–:––</span></span></div>' +
        '<audio preload="metadata" controls src="' + src + '"></audio></div>';
      lock.replaceWith(wrap);
    });
    window.earwiseBindAudioPlayers();
  };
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
    var owned = !!(btn && btn.textContent.trim() === T("You own this guide")) || entitled;
    if (auth && auth.isReady && auth.isReady() && !(auth.currentUser && auth.currentUser())) owned = false;

    hide(hero, owned);
    Array.prototype.forEach.call(block.querySelectorAll(".btn"), function (b) { hide(b, owned); });

    var note = block.querySelector("#buy-note");
    var charge = block.querySelector("#charge-note");
    hide(charge, owned);
    // Preserve payment progress and errors; remove only the redundant owned note.
    hide(note, (owned || (btn && auth && auth.isReady && auth.isReady() && !(auth.currentUser && auth.currentUser()))) && !!note && (note.textContent === T("Play every stop here.") ||
      (owned && note.textContent === T("Unlocks in this browser after payment."))));
    var already = block.querySelector("#already-bought");
    hide(already, owned);

    var status = block.querySelector("#buy-status");
    var duplicate = status && status.textContent.trim().indexOf(T("You own this guide.")) === 0;
    var signedOut = auth && auth.isReady && auth.isReady() && !(auth.currentUser && auth.currentUser());
    hide(status, !!(owned || signedOut) && !!duplicate);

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
