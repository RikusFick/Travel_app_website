import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";

(function () {
  var API = String((window.EARWISE_PAYSTACK || {}).verifyUrl || "https://earwise-purchase.earwise.workers.dev").replace(/\/+$/, "").replace(/\/verify$/i, "");
  var PENDING_KEY = "earwise.gift.pending";
  var $ = function (id) { return document.getElementById(id); };
  var panels = ["giftLoading", "giftEnter", "giftOffer", "giftDone", "giftProblem"];
  function show(id) { panels.forEach(function (p) { $(p).hidden = p !== id; }); }
  function norm(c) { return String(c || "").trim().toUpperCase().replace(/\s+/g, ""); }
  function savePending(code) {
    try { localStorage.setItem(PENDING_KEY, code); } catch (e) {}
    try { sessionStorage.setItem(PENDING_KEY, code); } catch (e) {}
  }
  function loadPending() {
    var v = "";
    try { v = localStorage.getItem(PENDING_KEY) || ""; } catch (e) {}
    if (!v) { try { v = sessionStorage.getItem(PENDING_KEY) || ""; } catch (e) {} }
    return norm(v);
  }
  function clearPending() {
    try { localStorage.removeItem(PENDING_KEY); } catch (e) {}
    try { sessionStorage.removeItem(PENDING_KEY); } catch (e) {}
  }

  var params = new URLSearchParams(location.search);
  var code = norm(params.get("code"));
  if (!code) {
    var m = location.pathname.match(/^\/gift\/([^\/]+)\/?$/);
    if (m) code = norm(decodeURIComponent(m[1]));
  }
  if (!code) code = loadPending();
  var info = null;
  var user = null;
  var authReady = false;
  var redeeming = false;
  var redeemed = false;

  function problem(title, text, keepForm) {
    $("giftProblemTitle").textContent = title;
    $("giftProblemText").textContent = text;
    $("giftRetryForm").hidden = keepForm === false;
    show("giftProblem");
  }
  function problemFor(error, label) {
    var what = label ? " for " + label : "";
    if (error === "expired") return problem("This gift has expired", "Sorry, this gift link" + what + " has expired. If you think that's a mistake, write to us and we'll help.");
    if (error === "used_up") return problem("This gift has already been claimed", "This gift link" + what + " has already been used. If it was meant for you, write to us and we'll help.");
    if (error === "revoked") return problem("This gift link is no longer active", "This gift link has been cancelled. If you think that's a mistake, write to us and we'll help.");
    return problem("We couldn't find that gift code", "Please check the code in your message and try again.");
  }

  function setMsg(t) { $("giftMsg").textContent = t || ""; }

  async function loadInfo() {
    if (!code) { show("giftEnter"); return; }
    show("giftLoading");
    var res, data;
    try {
      res = await fetch(API + "/gift/info?code=" + encodeURIComponent(code), { headers: { Accept: "application/json" } });
      data = await res.json().catch(function () { return {}; });
    } catch (e) {
      return problem("We couldn't open your gift", "Please check your connection and reload the page.", false);
    }
    info = data || {};
    if (!info.valid) {
      if (info.error === "used_up" && user) { return redeem(); } // same person reopening their own gift
      clearPending();
      return problemFor(info.error || "not_found", info.label);
    }
    savePending(code);
    $("giftOfferTitle").textContent = "You've been gifted " + (info.label || "an Earwise gift") + " — Free";
    $("giftOfferCode").textContent = code;
    show("giftOffer");
    maybeRedeem();
  }

  function maybeRedeem() {
    if (!info || redeemed || redeeming) return;
    if (!authReady) return;
    if (user) { $("giftSignIn").hidden = true; $("giftClaiming").hidden = false; redeem(); }
    else { $("giftSignIn").hidden = false; $("giftClaiming").hidden = true; }
  }

  async function redeem() {
    if (redeeming || redeemed || !user) return;
    redeeming = true;
    show("giftOffer");
    $("giftSignIn").hidden = true;
    $("giftClaiming").hidden = false;
    setMsg("");
    try {
      var token = await user.getIdToken();
      var res = await fetch(API + "/gift/redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ code: code })
      });
      var data = await res.json().catch(function () { return {}; });
      if (res.ok && data.ok) {
        redeemed = true;
        clearPending();
        try {
          // Drop the cached ownership copy so My guides shows the gift straight away.
          Object.keys(localStorage).forEach(function (k) { if (/entitle|purchase|owned/i.test(k)) localStorage.removeItem(k); });
        } catch (e) {}
        var label = data.label || (info && info.label) || "Your gift";
        $("giftDoneTitle").textContent = "Unlocked! " + label + " is now in your Earwise account";
        $("giftDoneSub").textContent = data.alreadyRedeemed ? "You had already claimed this gift." : "";
        $("giftListen").href = data.countrySlug ? "/guides/" + encodeURIComponent(data.countrySlug) + "/" : "/my-guides.html";
        show("giftDone");
        return;
      }
      if (res.status === 401) {
        $("giftSignIn").hidden = false;
        $("giftClaiming").hidden = true;
        setMsg("Please sign in again to claim your gift.");
        return;
      }
      clearPending();
      problemFor(data.error || "not_found", data.label);
    } catch (e) {
      $("giftClaiming").hidden = true;
      setMsg("Something went wrong. Please reload the page to try again.");
    } finally {
      redeeming = false;
    }
  }

  function goCode(c) {
    c = norm(c);
    if (!c) return;
    savePending(c);
    location.href = "/gift/?code=" + encodeURIComponent(c);
  }
  $("giftCodeForm").addEventListener("submit", function (e) { e.preventDefault(); goCode($("giftCodeInput").value); });
  $("giftRetryForm").addEventListener("submit", function (e) { e.preventDefault(); goCode($("giftRetryInput").value); });

  // Sign-in (same Firebase project as the rest of getearwise.com)
  var cfg = window.EARWISE_FIREBASE || {};
  var auth = null;
  try {
    var app = getApps().length ? getApps()[0] : initializeApp(cfg);
    auth = getAuth(app);
  } catch (e) { auth = null; }

  function authError(err) {
    var c = (err && err.code) || "";
    if (c === "auth/invalid-credential" || c === "auth/wrong-password" || c === "auth/user-not-found" || c === "auth/invalid-login-credentials") return "Email or password is incorrect.";
    if (c === "auth/email-already-in-use") return "That email already has an Earwise account. Switch to Log in.";
    if (c === "auth/weak-password") return "Please use a password of at least 8 characters.";
    if (c === "auth/invalid-email") return "Please enter a valid email address.";
    if (c === "auth/too-many-requests") return "Too many tries. Wait a moment and try again.";
    if (c === "auth/network-request-failed") return "Network problem. Check your connection and try again.";
    if (c === "auth/popup-blocked") return "Please allow pop-ups for getearwise.com and try again.";
    if (c === "auth/popup-closed-by-user" || c === "auth/cancelled-popup-request") return "Google sign-in was cancelled.";
    if (c === "auth/account-exists-with-different-credential") return "That email already has an Earwise account. Log in with email and password.";
    return "Something went wrong. Try again.";
  }

  var mode = "signup";
  function setMode(next) {
    mode = next;
    var signup = next === "signup";
    $("giftTabSignup").setAttribute("aria-selected", signup ? "true" : "false");
    $("giftTabLogin").setAttribute("aria-selected", signup ? "false" : "true");
    $("giftSubmit").textContent = signup ? "Create free account" : "Log in";
    $("giftPwHint").hidden = !signup;
    $("giftPassword").autocomplete = signup ? "new-password" : "current-password";
    setMsg("");
  }
  $("giftTabSignup").addEventListener("click", function () { setMode("signup"); });
  $("giftTabLogin").addEventListener("click", function () { setMode("login"); });

  function busy(on) {
    $("giftAuthForm").querySelectorAll("input, button").forEach(function (el) { el.disabled = on; });
    $("giftGoogle").disabled = on;
  }

  $("giftGoogle").addEventListener("click", async function () {
    if (!auth) return setMsg("Sign-in is not available right now.");
    if (code) savePending(code);
    busy(true); setMsg("");
    try {
      var p = new GoogleAuthProvider();
      p.setCustomParameters({ prompt: "select_account" });
      await signInWithPopup(auth, p);
    } catch (e) { setMsg(authError(e)); }
    busy(false);
  });

  $("giftAuthForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    if (!auth) return setMsg("Sign-in is not available right now.");
    var email = $("giftEmail").value.trim();
    var pw = $("giftPassword").value;
    if (!email || !pw) return setMsg("Please enter your email and password.");
    if (code) savePending(code);
    busy(true); setMsg("");
    try {
      if (mode === "signup") await createUserWithEmailAndPassword(auth, email, pw);
      else await signInWithEmailAndPassword(auth, email, pw);
    } catch (err) { setMsg(authError(err)); }
    busy(false);
  });

  if (auth) {
    onAuthStateChanged(auth, function (u) {
      user = u || null;
      authReady = true;
      if (info && info.valid) maybeRedeem();
      else if (info && info.error === "used_up" && user && !redeemed) redeem();
    });
  } else {
    authReady = true;
  }

  loadInfo();
})();
