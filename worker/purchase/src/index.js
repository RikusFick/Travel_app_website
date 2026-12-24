/* Earwise purchase Worker: verify Paystack (test or live), save entitlements
   against a Firebase Auth user, and tell the website/app what that account owns.
   Secrets stay in Worker env — never in the static site.
   TODO: production Worker version 8ede0565 also has handleDeleteAccount and
   POST /account/delete. That source is not in this repo, and the website
   account page currently deletes the Firebase user in the browser rather than
   calling /account/delete. Do not redeploy this Worker from the repo until
   that live route is copied back in, or the production delete path will drop. */
import prices from "./prices.json";
import currencyRules from "./currency.json";
import { handleIapVerify, handleAppleNotification, handleGoogleRtdn, pollGoogleVoided } from "./iap.js";
import { lookupPass, guideCoveredBy } from "./passes.js";

const SITE_ORIGINS = [
  "https://getearwise.com",
  "https://www.getearwise.com",
  "http://127.0.0.1:8765",
  "http://localhost:8765"
];

function cors(request) {
  const origin = request.headers.get("Origin") || "";
  const allow = SITE_ORIGINS.includes(origin) ? origin : SITE_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}

function json(request, body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors(request) }
  });
}

function guideCatalog() {
  const rows = (prices && prices.guides) || [];
  const map = new Map();
  rows.forEach(function (row) { map.set(row.id, row); });
  return map;
}

const FX_KEY = "fx:EURZAR";
const FX_TTL = 86400; // ~24h
const QUOTE_TTL = 1800; // 30 minutes
const FALLBACK_RATE = Number((currencyRules && currencyRules.fallbackRate) || 19.25);
const CHARGE_CURRENCY = "ZAR";

function isSaneRate(rate) {
  return Number.isFinite(rate) && rate >= 10 && rate <= 40;
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/json" }, cf: { cacheTtl: 0 } });
  if (!res.ok) throw new Error("rate fetch failed");
  return await res.json();
}

async function fetchDailyRate() {
  try {
    const data = await fetchJson("https://api.frankfurter.dev/v1/latest?from=EUR&to=ZAR");
    const rate = Number(data && data.rates && data.rates.ZAR);
    if (isSaneRate(rate)) {
      return { rate: rate, date: data.date || "", source: "frankfurter.app" };
    }
  } catch (err) { /* try fallback */ }
  try {
    const data = await fetchJson("https://open.er-api.com/v6/latest/EUR");
    const rate = Number(data && data.rates && data.rates.ZAR);
    if (isSaneRate(rate) && (!data.result || data.result === "success")) {
      return { rate: rate, date: data.time_last_update_utc || data.date || "", source: "open.er-api.com" };
    }
  } catch (err) { /* use cache or constant */ }
  return null;
}

const FX_CACHE_URL = "https://earwise-purchase.internal/fx/EURZAR";

async function readRateFromCacheApi() {
  try {
    const res = await caches.default.match(new Request(FX_CACHE_URL));
    if (!res) return null;
    const cached = await res.json();
    if (isSaneRate(Number(cached.rate))) {
      return { rate: Number(cached.rate), date: cached.date || "", source: cached.source || "cache", cached: true };
    }
  } catch (err) { /* miss */ }
  return null;
}

async function writeRateToCacheApi(fresh) {
  try {
    const body = JSON.stringify({
      rate: fresh.rate,
      date: fresh.date,
      source: fresh.source,
      fetchedAt: new Date().toISOString()
    });
    const res = new Response(body, {
      headers: { "Content-Type": "application/json", "Cache-Control": "max-age=" + FX_TTL }
    });
    await caches.default.put(new Request(FX_CACHE_URL), res);
  } catch (err) { /* still return the fresh rate */ }
}

async function readRateFromKv(env) {
  const raw = await env.ENTITLEMENTS.get(FX_KEY);
  if (!raw) return null;
  try {
    const cached = JSON.parse(raw);
    if (isSaneRate(Number(cached.rate))) {
      return { rate: Number(cached.rate), date: cached.date || "", source: cached.source || "kv", cached: true };
    }
  } catch (err) { /* ignore */ }
  return null;
}

async function getDailyRate(env) {
  const fromCache = await readRateFromCacheApi();
  if (fromCache) return fromCache;
  const fresh = await fetchDailyRate();
  if (fresh) {
    await writeRateToCacheApi(fresh);
    return fresh;
  }
  const fromKv = await readRateFromKv(env);
  if (fromKv) return fromKv;
  return { rate: FALLBACK_RATE, date: "", source: "fallback", fallback: true };
}

function zarCents(eurPrice, rate) {
  const eur = Math.round(Number(eurPrice) * 100) / 100;
  return Math.round(eur * Number(rate) * 100);
}

function timingSafeEqual(a, b) {
  const x = String(a || "");
  const y = String(b || "");
  if (x.length !== y.length) return false;
  let out = 0;
  for (let i = 0; i < x.length; i++) out |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return out === 0;
}

async function hmacSha256Hex(secret, text) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text));
  return [...new Uint8Array(sig)].map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
}

function quoteMacMessage(parts) {
  return ["v1", parts.guideId, String(parts.eurCents), String(parts.amount), String(parts.rateMicros), parts.uid, String(parts.exp)].join("|");
}

function passQuoteMacMessage(parts) {
  return ["v1", parts.kind, parts.id, String(parts.eurCents), String(parts.amount), String(parts.rateMicros), parts.uid, String(parts.exp)].join("|");
}

async function signQuoteReference(env, parts) {
  const secret = env.QUOTE_SIGNING_KEY;
  if (!secret) return null;
  const mac = (await hmacSha256Hex(secret, quoteMacMessage(parts))).slice(0, 16);
  return ["ewq1", parts.guideId, String(parts.amount), String(parts.eurCents), String(parts.rateMicros), String(parts.exp), mac].join(".");
}

async function signPassQuoteReference(env, parts) {
  const secret = env.QUOTE_SIGNING_KEY;
  if (!secret) return null;
  const mac = (await hmacSha256Hex(secret, passQuoteMacMessage(parts))).slice(0, 16);
  return ["ewp1", parts.kind, parts.id, String(parts.amount), String(parts.eurCents), String(parts.rateMicros), String(parts.exp), mac].join(".");
}

async function parseSignedQuote(env, reference, uid) {
  const secret = env.QUOTE_SIGNING_KEY;
  const text = String(reference || "");
  const m = text.match(/^ewq1\.([a-z0-9-]+)\.(\d+)\.(\d+)\.(\d+)\.(\d+)\.([0-9a-f]{16})$/i);
  if (!secret || !m || !uid) return null;
  const parts = {
    guideId: m[1],
    amount: Number(m[2]),
    eurCents: Number(m[3]),
    rateMicros: Number(m[4]),
    exp: Number(m[5]),
    uid: String(uid)
  };
  if (!parts.amount || !parts.eurCents || !parts.rateMicros || !parts.exp) return null;
  if (parts.exp < Math.floor(Date.now() / 1000)) return null;
  const expected = (await hmacSha256Hex(secret, quoteMacMessage(parts))).slice(0, 16);
  if (!timingSafeEqual(expected, m[6].toLowerCase())) return null;
  const catalog = guideCatalog().get(parts.guideId);
  return {
    uid: parts.uid,
    guideId: parts.guideId,
    title: catalog && catalog.title,
    eurPrice: parts.eurCents / 100,
    amount: parts.amount,
    currency: CHARGE_CURRENCY,
    rate: parts.rateMicros / 1e6,
    rateDate: "",
    rateSource: "",
    signed: true,
    exp: parts.exp
  };
}

async function parseSignedPassQuote(env, reference, uid) {
  const secret = env.QUOTE_SIGNING_KEY;
  const text = String(reference || "");
  const m = text.match(/^ewp1\.(pass|region)\.([a-z0-9-]+)\.(\d+)\.(\d+)\.(\d+)\.(\d+)\.([0-9a-f]{16})$/i);
  if (!secret || !m || !uid) return null;
  const parts = {
    kind: m[1].toLowerCase(),
    id: m[2],
    amount: Number(m[3]),
    eurCents: Number(m[4]),
    rateMicros: Number(m[5]),
    exp: Number(m[6]),
    uid: String(uid)
  };
  if (!parts.amount || !parts.eurCents || !parts.rateMicros || !parts.exp) return null;
  if (parts.exp < Math.floor(Date.now() / 1000)) return null;
  const expected = (await hmacSha256Hex(secret, passQuoteMacMessage(parts))).slice(0, 16);
  if (!timingSafeEqual(expected, m[7].toLowerCase())) return null;
  const catalog = lookupPass(parts.kind, parts.id);
  return {
    uid: parts.uid,
    kind: parts.kind,
    id: parts.id,
    title: catalog && catalog.title,
    eurPrice: parts.eurCents / 100,
    amount: parts.amount,
    currency: CHARGE_CURRENCY,
    rate: parts.rateMicros / 1e6,
    rateDate: "",
    rateSource: "",
    signed: true,
    exp: parts.exp
  };
}

async function loadQuote(env, reference, ctx) {
  const raw = await env.ENTITLEMENTS.get("quote:" + reference);
  if (raw) {
    try {
      return JSON.parse(raw);
    } catch (err) { /* try signed quote */ }
  }
  const uid = ctx && ctx.uid;
  const signedPass = await parseSignedPassQuote(env, reference, uid);
  if (signedPass) return signedPass;
  const signed = await parseSignedQuote(env, reference, uid);
  if (signed) return signed;
  const token = ctx && (ctx.token || (ctx.metadata && (ctx.metadata.quote || ctx.metadata.quoteRef)));
  if (token && token !== reference) {
    const fromPassToken = await parseSignedPassQuote(env, token, uid);
    if (fromPassToken) return fromPassToken;
    const fromToken = await parseSignedQuote(env, token, uid);
    if (fromToken) return fromToken;
  }
  return null;
}

async function lookupFirebaseUser(idToken, env) {
  const key = env.FIREBASE_WEB_API_KEY;
  if (!key || !idToken) return null;
  const res = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(key), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken: idToken })
  });
  if (!res.ok) return null;
  const data = await res.json();
  const user = data && data.users && data.users[0];
  if (!user || !user.localId) return null;
  return { uid: user.localId, email: user.email || "" };
}

function bearer(request) {
  const header = request.headers.get("Authorization") || "";
  const m = header.match(/^Bearer\s+(.+)$/i);
  return m ? m[1] : "";
}

async function readEntitlements(env, uid) {
  const raw = await env.ENTITLEMENTS.get("user:" + uid);
  if (!raw) return { guides: {}, passes: {}, regions: {} };
  try {
    const data = JSON.parse(raw);
    return { guides: data.guides || {}, passes: data.passes || {}, regions: data.regions || {} };
  } catch (err) {
    return { guides: {}, passes: {}, regions: {} };
  }
}

/* App store purchases: kind is "guide", "pass" (country) or "region". Same KV record as website purchases. */
async function writeItem(env, uid, kind, id, record) {
  const bucket = kind === "guide" ? "guides" : kind === "pass" ? "passes" : "regions";
  const current = await readEntitlements(env, uid);
  const existing = current[bucket][id];
  if (existing && existing.reference === record.reference) return existing;
  if (existing && kind === "guide" && existing.source === "paystack") return existing; // keep the original website record
  current[bucket][id] = { ...record, [kind === "guide" ? "guideId" : "id"]: id };
  current.updatedAt = new Date().toISOString();
  await env.ENTITLEMENTS.put("user:" + uid, JSON.stringify(current));
  return current[bucket][id];
}

async function writePurchase(env, uid, purchase) {
  const current = await readEntitlements(env, uid);
  const existing = current.guides[purchase.guideId];
  if (existing && existing.reference && existing.reference === purchase.reference) {
    return existing;
  }
  current.guides[purchase.guideId] = purchase;
  current.updatedAt = new Date().toISOString();
  await env.ENTITLEMENTS.put("user:" + uid, JSON.stringify(current));
  return current.guides[purchase.guideId];
}

async function writePassPurchase(env, uid, purchase) {
  const bucket = purchase.kind === "region" ? "regions" : "passes";
  const current = await readEntitlements(env, uid);
  const existing = current[bucket][purchase.id];
  if (existing && existing.reference && existing.reference === purchase.reference) {
    return existing;
  }
  current[bucket][purchase.id] = purchase;
  current.updatedAt = new Date().toISOString();
  await env.ENTITLEMENTS.put("user:" + uid, JSON.stringify(current));
  return current[bucket][purchase.id];
}

async function verifyPaystack(reference, env) {
  const secret = env.PAYSTACK_SECRET_KEY;
  if (!secret) throw new Error("missing Paystack secret");
  const res = await fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(reference), {
    headers: { Authorization: "Bearer " + secret, Accept: "application/json" }
  });
  const data = await res.json();
  if (!res.ok || !data.status || !data.data) {
    return { ok: false, message: (data && data.message) || "Paystack could not verify that payment." };
  }
  return { ok: true, tx: data.data };
}

function purchaseFromTx(tx, expected, quote) {
  const meta = tx.metadata || {};
  const guideId = (quote && quote.guideId) || expected.guideId || meta.guideId;
  if (!guideId) return { ok: false, message: "Missing guide." };
  if (String(tx.status).toLowerCase() !== "success") {
    return { ok: false, message: "Payment is not complete." };
  }
  if (!quote) {
    return { ok: false, message: "This checkout expired. Please try again." };
  }
  if (expected.uid && quote.uid && quote.uid !== expected.uid) {
    return { ok: false, message: "This payment belongs to a different account." };
  }
  if (expected.uid && meta.uid && meta.uid !== expected.uid) {
    return { ok: false, message: "This payment belongs to a different account." };
  }
  if (quote.guideId && quote.guideId !== guideId) {
    return { ok: false, message: "Payment does not match this guide." };
  }
  const catalog = guideCatalog().get(guideId);
  if (!catalog || catalog.free) {
    return { ok: false, message: "Unknown or free guide." };
  }
  const txCurrency = String(tx.currency || "").toUpperCase();
  if (txCurrency && txCurrency !== CHARGE_CURRENCY) {
    return { ok: false, message: "Payment currency does not match." };
  }
  if (Number(tx.amount) !== Number(quote.amount)) {
    return { ok: false, message: "Payment amount does not match the quoted price." };
  }
  return {
    ok: true,
    purchase: {
      guideId: guideId,
      title: catalog.title,
      source: "paystack",
      reference: tx.reference,
      amount: tx.amount,
      sourceAmount: catalog.price,
      sourceCurrency: "EUR",
      currency: txCurrency || CHARGE_CURRENCY,
      rate: quote.rate,
      rateDate: quote.rateDate || "",
      rateSource: quote.rateSource || "",
      purchasedAt: tx.paid_at || new Date().toISOString(),
      test: String(tx.domain || "") === "test" || String(expected.secretHint || "").indexOf("sk_test_") === 0
    }
  };
}

function passPurchaseFromTx(tx, expected, quote) {
  const meta = tx.metadata || {};
  const kind = (quote && quote.kind) || expected.kind || meta.kind;
  const id = (quote && quote.id) || expected.id || meta.id;
  if (kind !== "pass" && kind !== "region") return { ok: false, message: "Missing pass." };
  if (!id) return { ok: false, message: "Missing pass." };
  if (String(tx.status).toLowerCase() !== "success") {
    return { ok: false, message: "Payment is not complete." };
  }
  if (!quote) {
    return { ok: false, message: "This checkout expired. Please try again." };
  }
  if (expected.uid && quote.uid && quote.uid !== expected.uid) {
    return { ok: false, message: "This payment belongs to a different account." };
  }
  if (expected.uid && meta.uid && meta.uid !== expected.uid) {
    return { ok: false, message: "This payment belongs to a different account." };
  }
  if (quote.kind && quote.kind !== kind) {
    return { ok: false, message: "Payment does not match this pass." };
  }
  if (quote.id && quote.id !== id) {
    return { ok: false, message: "Payment does not match this pass." };
  }
  const catalog = lookupPass(kind, id);
  if (!catalog) {
    return { ok: false, message: "Unknown pass." };
  }
  const txCurrency = String(tx.currency || "").toUpperCase();
  if (txCurrency && txCurrency !== CHARGE_CURRENCY) {
    return { ok: false, message: "Payment currency does not match." };
  }
  if (Number(tx.amount) !== Number(quote.amount)) {
    return { ok: false, message: "Payment amount does not match the quoted price." };
  }
  return {
    ok: true,
    purchase: {
      id: id,
      kind: kind,
      title: catalog.title,
      source: "paystack",
      reference: tx.reference,
      amount: tx.amount,
      sourceAmount: catalog.eurPrice,
      sourceCurrency: "EUR",
      currency: txCurrency || CHARGE_CURRENCY,
      rate: quote.rate,
      rateDate: quote.rateDate || "",
      rateSource: quote.rateSource || "",
      purchasedAt: tx.paid_at || new Date().toISOString(),
      test: String(tx.domain || "") === "test" || String(expected.secretHint || "").indexOf("sk_test_") === 0
    }
  };
}

async function handleQuote(request, env) {
  const user = await lookupFirebaseUser(bearer(request), env);
  if (!user) return json(request, { ok: false, message: "Please sign in and try again." }, 401);
  let body;
  try {
    body = await request.json();
  } catch (err) {
    return json(request, { ok: false, message: "Invalid request." }, 400);
  }
  const kind = String((body && body.kind) || "").trim();
  const itemId = String((body && body.id) || "").trim();
  if (kind === "pass" || kind === "region") {
    const catalog = lookupPass(kind, itemId);
    if (!catalog) return json(request, { ok: false, message: "Unknown pass." }, 400);
    const fx = await getDailyRate(env);
    const amount = zarCents(catalog.eurPrice, fx.rate);
    if (!amount || amount < 100) {
      return json(request, { ok: false, message: "Could not price this pass." }, 500);
    }
    const eurCents = Math.round(Number(catalog.eurPrice) * 100);
    const rateMicros = Math.round(Number(fx.rate) * 1e6);
    const exp = Math.floor(Date.now() / 1000) + QUOTE_TTL;
    const reference = await signPassQuoteReference(env, {
      kind: kind,
      id: itemId,
      amount: amount,
      eurCents: eurCents,
      rateMicros: rateMicros,
      uid: user.uid,
      exp: exp
    });
    if (!reference) {
      return json(request, { ok: false, message: "Checkout could not be prepared." }, 500);
    }
    return json(request, {
      ok: true,
      reference: reference,
      amount: amount,
      currency: CHARGE_CURRENCY
    });
  }
  const guideId = String((body && body.guideId) || "").trim();
  if (!guideId) return json(request, { ok: false, message: "Missing guide." }, 400);
  const catalog = guideCatalog().get(guideId);
  if (!catalog || catalog.free) {
    return json(request, { ok: false, message: "Unknown or free guide." }, 400);
  }
  const fx = await getDailyRate(env);
  const amount = zarCents(catalog.price, fx.rate);
  if (!amount || amount < 100) {
    return json(request, { ok: false, message: "Could not price this guide." }, 500);
  }
  const eurCents = Math.round(Number(catalog.price) * 100);
  const rateMicros = Math.round(Number(fx.rate) * 1e6);
  const exp = Math.floor(Date.now() / 1000) + QUOTE_TTL;
  const reference = await signQuoteReference(env, {
    guideId: guideId,
    amount: amount,
    eurCents: eurCents,
    rateMicros: rateMicros,
    uid: user.uid,
    exp: exp
  });
  if (!reference) {
    return json(request, { ok: false, message: "Checkout could not be prepared." }, 500);
  }
  return json(request, {
    ok: true,
    reference: reference,
    amount: amount,
    currency: CHARGE_CURRENCY
  });
}

async function handleVerify(request, env) {
  const user = await lookupFirebaseUser(bearer(request), env);
  if (!user) return json(request, { ok: false, message: "Please sign in and try again." }, 401);
  let body;
  try {
    body = await request.json();
  } catch (err) {
    return json(request, { ok: false, message: "Invalid request." }, 400);
  }
  const reference = String((body && body.reference) || "").trim();
  const guideId = String((body && body.guideId) || "").trim();
  const kind = String((body && body.kind) || "").trim();
  const itemId = String((body && body.id) || "").trim();
  if (!reference) return json(request, { ok: false, message: "Missing payment reference." }, 400);
  const verified = await verifyPaystack(reference, env);
  if (!verified.ok) return json(request, { ok: false, message: verified.message }, 400);
  const quote = await loadQuote(env, reference, { uid: user.uid, token: body && body.quote });
  if ((quote && (quote.kind === "pass" || quote.kind === "region")) || kind === "pass" || kind === "region") {
    const built = passPurchaseFromTx(verified.tx, {
      uid: user.uid,
      kind: kind || (quote && quote.kind),
      id: itemId || (quote && quote.id),
      secretHint: env.PAYSTACK_SECRET_KEY || ""
    }, quote);
    if (!built.ok) return json(request, { ok: false, message: built.message }, 400);
    const saved = await writePassPurchase(env, user.uid, built.purchase);
    return json(request, { ok: true, purchase: saved });
  }
  const built = purchaseFromTx(verified.tx, {
    uid: user.uid,
    guideId: guideId,
    secretHint: env.PAYSTACK_SECRET_KEY || ""
  }, quote);
  if (!built.ok) return json(request, { ok: false, message: built.message }, 400);
  const saved = await writePurchase(env, user.uid, built.purchase);
  return json(request, { ok: true, purchase: saved });
}

async function handleScript(request, env) {
  const url = new URL(request.url);
  const guideId = String(url.searchParams.get("guide") || "").trim();
  const requested = String(url.searchParams.get("lang") || "en").trim().toLowerCase();
  const lang = requested === "zh-hans" || requested === "zh-cn" ? "zh" : requested;
  if (!guideId || !/^[a-z0-9-]+$/i.test(guideId)) {
    return json(request, { ok: false, message: "Missing guide." }, 400);
  }
  if (!/^[a-z]{2,8}$/.test(lang)) {
    return json(request, { ok: false, message: "Missing language." }, 400);
  }
  const catalog = guideCatalog().get(guideId);
  if (!catalog) return json(request, { ok: false, message: "Unknown guide." }, 404);
  if (!catalog.free) {
    const user = await lookupFirebaseUser(bearer(request), env);
    if (!user) return json(request, { ok: false, message: "Please sign in." }, 401);
    const entitlements = await readEntitlements(env, user.uid);
    if (!guideCoveredBy(entitlements, guideId)) {
      return json(request, { ok: false, message: "This guide is not on your account." }, 403);
    }
  }
  let used = lang;
  let fallback = false;
  let raw = await env.ENTITLEMENTS.get("script:" + guideId + ":" + lang);
  if (!raw && lang !== "en") {
    raw = await env.ENTITLEMENTS.get("script:" + guideId + ":en");
    used = "en";
    fallback = true;
  }
  if (!raw) return json(request, { ok: false, message: "Script not available." }, 404);
  let data;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    return json(request, { ok: false, message: "Script not available." }, 500);
  }
  return json(request, {
    ok: true,
    guideId: guideId,
    lang: used,
    requested: lang,
    fallback: fallback,
    stops: data.stops || []
  });
}

async function handleMe(request, env) {
  const user = await lookupFirebaseUser(bearer(request), env);
  if (!user) return json(request, { ok: false, message: "Please sign in." }, 401);
  const entitlements = await readEntitlements(env, user.uid);
  return json(request, { ok: true, uid: user.uid, guides: entitlements.guides, passes: entitlements.passes, regions: entitlements.regions });
}

async function handleWebhook(request, env) {
  const raw = await request.text();
  const signature = request.headers.get("x-paystack-signature") || "";
  const secret = env.PAYSTACK_WEBHOOK_SECRET || env.PAYSTACK_SECRET_KEY || "";
  if (!secret) return json(request, { ok: false, message: "Webhook is not configured." }, 500);
  const expected = await hmacHex(secret, raw);
  if (expected !== signature) return json(request, { ok: false, message: "Invalid signature." }, 401);
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch (err) {
    return json(request, { ok: false, message: "Invalid payload." }, 400);
  }
  if (payload.event && payload.event !== "charge.success") {
    return json(request, { ok: true, ignored: true });
  }
  const tx = payload.data || {};
  const meta = tx.metadata || {};
  const uid = meta.uid || "";
  const quote = await loadQuote(env, tx.reference || "", { uid: uid, metadata: meta });
  const account = (quote && quote.uid) || uid;
  if ((quote && (quote.kind === "pass" || quote.kind === "region")) || meta.kind === "pass" || meta.kind === "region") {
    const built = passPurchaseFromTx(tx, {
      uid: account,
      kind: (quote && quote.kind) || meta.kind,
      id: (quote && quote.id) || meta.id,
      secretHint: env.PAYSTACK_SECRET_KEY || ""
    }, quote);
    if (!built.ok || !account) return json(request, { ok: false, message: built.message || "Missing account." }, 400);
    const saved = await writePassPurchase(env, account, built.purchase);
    return json(request, { ok: true, purchase: saved });
  }
  const built = purchaseFromTx(tx, {
    uid: account,
    guideId: (quote && quote.guideId) || meta.guideId,
    secretHint: env.PAYSTACK_SECRET_KEY || ""
  }, quote);
  if (!built.ok || !account) return json(request, { ok: false, message: built.message || "Missing account." }, 400);
  const saved = await writePurchase(env, account, built.purchase);
  return json(request, { ok: true, purchase: saved });
}

async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text));
  return [...new Uint8Array(sig)].map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors(request) });
    }
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (request.method === "POST" && (path === "/quote" || path.endsWith("/quote"))) {
        return await handleQuote(request, env);
      }
      if (request.method === "POST" && path === "/iap/apple/notify") {
        return await handleAppleNotification(request, env, { json });
      }
      if (request.method === "POST" && path === "/iap/google/rtdn") {
        return await handleGoogleRtdn(request, env, { json });
      }
      if (request.method === "POST" && path === "/iap/verify") {
        return await handleIapVerify(request, env, { json, lookupFirebaseUser, bearer, writeItem });
      }
      if (request.method === "POST" && (path === "/verify" || path.endsWith("/verify"))) {
        return await handleVerify(request, env);
      }
      if (request.method === "GET" && (path === "/script" || path.endsWith("/script"))) {
        return await handleScript(request, env);
      }
      if (request.method === "GET" && (path === "/me" || path.endsWith("/me"))) {
        return await handleMe(request, env);
      }
      if (request.method === "POST" && (path === "/webhook" || path.endsWith("/webhook"))) {
        return await handleWebhook(request, env);
      }
      /* TODO: live Worker also serves POST /account/delete via handleDeleteAccount. */
      return json(request, { ok: false, message: "Not found." }, 404);
    } catch (err) {
      return json(request, { ok: false, message: "Server error." }, 500);
    }
  },
  /* Cron safety net for Google refunds (enable [triggers] crons in wrangler.toml). */
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(pollGoogleVoided(env).catch(() => null));
  }
};
