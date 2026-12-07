/* In-app purchases (Apple App Store + Google Play) for the Earwise app.
   POST /iap/verify  { platform: "ios"|"android", productId, proof }
     proof = StoreKit 2 signed transaction (JWS) on iOS, Play purchase token on Android.
   Signed in (Firebase ID token): the item is saved on the account (same KV record GET /me reads).
   Signed out: the purchase is only checked and the item returned, so the phone can unlock it.
   Secrets (wrangler secret put, never printed or committed):
     APPLE_IAP_KEY_P8, APPLE_IAP_KEY_ID      App Store Server API "In-App Purchase" key (optional but recommended)
     GOOGLE_SERVICE_ACCOUNT_JSON              Google Cloud service account linked in Play Console
   Vars: APPLE_ISSUER_ID, IOS_BUNDLE_ID, ANDROID_PACKAGE. */

/* SHA-256 of Apple Root CA - G3 (https://www.apple.com/certificateauthority/AppleRootCA-G3.cer). */
export const APPLE_ROOT_G3_SHA256 = "63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179";
const OID_LEAF = "1.2.840.113635.100.6.11.1";
const OID_INTERMEDIATE = "1.2.840.113635.100.6.2.1";
const ID = /^[a-z0-9][a-z0-9-]{0,79}$/;

/* ---------- product ids ---------- */
/* earwise.guide.<id>, earwise.pass.country.<id>, earwise.pass.region.<id>; store ids allow no "-", so "-" <-> "_". */
export function productIdFor(kind, id) {
  const s = String(id).replace(/-/g, "_");
  if (kind === "guide") return "earwise.guide." + s;
  if (kind === "pass") return "earwise.pass.country." + s;
  if (kind === "region") return "earwise.pass.region." + s;
  throw new Error("unknown kind");
}

export function itemForProductId(productId) {
  const m = /^earwise\.(guide|pass\.country|pass\.region)\.([a-z0-9_]{1,80})$/.exec(String(productId || ""));
  if (!m) return null;
  const id = m[2].replace(/_/g, "-");
  if (!ID.test(id)) return null;
  const kind = m[1] === "guide" ? "guide" : m[1] === "pass.country" ? "pass" : "region";
  return { kind, id };
}

/* ---------- helpers ---------- */
const enc = new TextEncoder();
function b64urlToBytes(s) {
  const b = String(s).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b + "===".slice((b.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function b64ToBytes(s) { return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); }
function bytesToB64url(bytes) {
  let bin = ""; for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function hex(buf) { return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join(""); }
async function sha256Hex(data) { return hex(await crypto.subtle.digest("SHA-256", typeof data === "string" ? enc.encode(data) : data)); }

/* Same UUID-shaped tag the app sends as appAccountToken / obfuscatedAccountId. */
export async function accountTag(uid) {
  const h = await sha256Hex("earwise:" + uid);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/* ---------- minimal DER / X.509 ---------- */
function readTlv(b, i) {
  const tag = b[i]; let len = b[i + 1]; let off = i + 2;
  if (len & 0x80) { const n = len & 0x7f; len = 0; for (let k = 0; k < n; k++) len = len * 256 + b[off + k]; off += n; }
  return { tag, start: i, hdr: off - i, off, len, end: off + len };
}
function children(b, t) { const out = []; let i = t.off; while (i < t.end) { const c = readTlv(b, i); out.push(c); i = c.end; } return out; }
function oidStr(bytes) {
  const out = [Math.floor(bytes[0] / 40), bytes[0] % 40]; let v = 0;
  for (let i = 1; i < bytes.length; i++) { v = v * 128 + (bytes[i] & 0x7f); if (!(bytes[i] & 0x80)) { out.push(v); v = 0; } }
  return out.join(".");
}
function parseTime(b, t) {
  const s = new TextDecoder().decode(b.subarray(t.off, t.end));
  const full = t.tag === 0x17 ? (Number(s.slice(0, 2)) >= 50 ? "19" : "20") + s : s;
  return Date.UTC(+full.slice(0, 4), +full.slice(4, 6) - 1, +full.slice(6, 8), +full.slice(8, 10), +full.slice(10, 12), +full.slice(12, 14));
}
function collectOids(b, t, out) {
  for (const c of children(b, t)) {
    if (c.tag === 0x06) out.add(oidStr(b.subarray(c.off, c.end)));
    else if (c.tag & 0x20) collectOids(b, c, out);
    else if (c.tag === 0x04 && c.len > 2 && b[c.off] === 0x30) { try { collectOids(b, readTlv(b, c.off), out); } catch { /* not DER */ } }
  }
  return out;
}
export function parseCert(der) {
  const b = der instanceof Uint8Array ? der : new Uint8Array(der);
  const cert = readTlv(b, 0);
  const [tbs, sigAlg, sigVal] = children(b, cert);
  const f = children(b, tbs);
  const k = f[0].tag === 0xa0 ? 1 : 0; // optional version
  const validity = children(b, f[k + 3]);
  const spki = f[k + 5];
  const spkiAlg = children(b, children(b, spki)[0]);
  const exts = f.find((x) => x.tag === 0xa3);
  return {
    tbs: b.subarray(tbs.start, tbs.end),
    sigAlg: oidStr(b.subarray(children(b, sigAlg)[0].off, children(b, sigAlg)[0].end)),
    sig: b.subarray(sigVal.off + 1, sigVal.end),
    spki: b.subarray(spki.start, spki.end),
    curve: spkiAlg[1] ? oidStr(b.subarray(spkiAlg[1].off, spkiAlg[1].end)) : "",
    notBefore: parseTime(b, validity[0]),
    notAfter: parseTime(b, validity[1]),
    extOids: exts ? collectOids(b, exts, new Set()) : new Set(),
  };
}
function derSigToRaw(sig, size) {
  const b = sig; const seq = readTlv(b, 0); const [r, s] = children(b, seq);
  const fix = (t) => { let v = b.subarray(t.off, t.end); while (v.length > size && v[0] === 0) v = v.subarray(1); const o = new Uint8Array(size); o.set(v, size - v.length); return o; };
  const out = new Uint8Array(size * 2); out.set(fix(r)); out.set(fix(s), size); return out;
}
const CURVES = { "1.2.840.10045.3.1.7": ["P-256", 32], "1.3.132.0.34": ["P-384", 48] };
const HASHES = { "1.2.840.10045.4.3.2": "SHA-256", "1.2.840.10045.4.3.3": "SHA-384" };
async function ecKey(cert) {
  const c = CURVES[cert.curve]; if (!c) throw new Error("unsupported curve");
  return { key: await crypto.subtle.importKey("spki", cert.spki, { name: "ECDSA", namedCurve: c[0] }, false, ["verify"]), size: c[1] };
}
async function signedBy(child, parent) {
  const hash = HASHES[child.sigAlg]; if (!hash) return false;
  const { key, size } = await ecKey(parent);
  return crypto.subtle.verify({ name: "ECDSA", hash }, key, derSigToRaw(child.sig, size), child.tbs);
}

/* Verify a StoreKit 2 JWS: x5c chain up to the pinned Apple root, Apple OIDs, dates, ES256 signature. */
export async function verifyAppleJws(jws, opts = {}) {
  const rootPin = opts.rootSha256 || APPLE_ROOT_G3_SHA256;
  const now = opts.now || Date.now();
  const parts = String(jws || "").split(".");
  if (parts.length !== 3) throw new Error("bad jws");
  const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0])));
  if (header.alg !== "ES256" || !Array.isArray(header.x5c) || header.x5c.length !== 3) throw new Error("bad header");
  const ders = header.x5c.map(b64ToBytes);
  if ((await sha256Hex(ders[2])) !== rootPin) throw new Error("untrusted root");
  const [leaf, mid, root] = ders.map(parseCert);
  for (const c of [leaf, mid, root]) if (now < c.notBefore || now > c.notAfter) throw new Error("cert expired");
  if (!leaf.extOids.has(OID_LEAF) || !mid.extOids.has(OID_INTERMEDIATE)) throw new Error("not an Apple store cert");
  if (!(await signedBy(mid, root)) || !(await signedBy(leaf, mid))) throw new Error("bad chain");
  const { key } = await ecKey(leaf);
  const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64urlToBytes(parts[2]), enc.encode(parts[0] + "." + parts[1]));
  if (!ok) throw new Error("bad signature");
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1])));
}

/* ---------- Apple App Store Server API (authoritative lookup; catches refunds) ---------- */
function pemToDer(pem) { return b64ToBytes(String(pem).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")); }
async function signJwt(header, payload, keyDer, alg) {
  const algo = alg === "ES256" ? { name: "ECDSA", namedCurve: "P-256" } : { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("pkcs8", keyDer, algo, false, ["sign"]);
  const input = bytesToB64url(enc.encode(JSON.stringify(header))) + "." + bytesToB64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign(alg === "ES256" ? { name: "ECDSA", hash: "SHA-256" } : "RSASSA-PKCS1-v1_5", key, enc.encode(input));
  return input + "." + bytesToB64url(new Uint8Array(sig));
}
async function appleLookup(env, transactionId, fetcher, environment) {
  const now = Math.floor(Date.now() / 1000);
  const token = await signJwt({ alg: "ES256", kid: env.APPLE_IAP_KEY_ID, typ: "JWT" },
    { iss: env.APPLE_ISSUER_ID, iat: now, exp: now + 600, aud: "appstoreconnect-v1", bid: env.IOS_BUNDLE_ID }, pemToDer(env.APPLE_IAP_KEY_P8), "ES256");
  const prod = "https://api.storekit.itunes.apple.com", sandbox = "https://api.storekit-sandbox.itunes.apple.com";
  // Sandbox / TestFlight purchases are asked about on the sandbox host first. The production host answers 401
  // (not 404) for them, so 401 and 404 both mean "try the other host".
  for (const host of environment === "Sandbox" ? [sandbox, prod] : [prod, sandbox]) {
    const res = await fetcher(host + "/inApps/v1/transactions/" + encodeURIComponent(transactionId), { headers: { Authorization: "Bearer " + token } });
    if (res.status === 404 || res.status === 401) continue;
    if (!res.ok) throw new Error("apple lookup " + res.status);
    return (await res.json()).signedTransactionInfo;
  }
  throw new Error("transaction not found");
}

export async function checkApple(env, proof, productId, fetcher = fetch, opts = {}) {
  let tx = await verifyAppleJws(proof, opts);
  if (env.APPLE_IAP_KEY_P8 && env.APPLE_IAP_KEY_ID && env.APPLE_ISSUER_ID) {
    tx = await verifyAppleJws(await appleLookup(env, tx.transactionId, fetcher, tx.environment), opts);
  }
  if (tx.bundleId !== env.IOS_BUNDLE_ID) throw new Error("wrong app");
  if (tx.productId !== productId) throw new Error("wrong product");
  if (tx.revocationDate) throw new Error("refunded");
  return { ref: "apple:" + (tx.originalTransactionId || tx.transactionId), accountTag: tx.appAccountToken || "", environment: tx.environment || "", raw: tx };
}

/* ---------- Google Play Developer API ---------- */
let googleToken = { value: "", exp: 0 };
async function googleAccessToken(env, fetcher) {
  if (googleToken.value && Date.now() < googleToken.exp - 60000) return googleToken.value;
  const sa = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const now = Math.floor(Date.now() / 1000);
  const assertion = await signJwt({ alg: "RS256", typ: "JWT" },
    { iss: sa.client_email, scope: "https://www.googleapis.com/auth/androidpublisher", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }, pemToDer(sa.private_key), "RS256");
  const res = await fetcher("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=" + encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer") + "&assertion=" + assertion,
  });
  if (!res.ok) throw new Error("google auth " + res.status);
  const data = await res.json();
  googleToken = { value: data.access_token, exp: Date.now() + (data.expires_in || 3600) * 1000 };
  return googleToken.value;
}

export async function checkGoogle(env, proof, productId, fetcher = fetch) {
  if (!env.GOOGLE_SERVICE_ACCOUNT_JSON) throw new Error("google not configured");
  const token = await googleAccessToken(env, fetcher);
  const base = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/" + encodeURIComponent(env.ANDROID_PACKAGE) +
    "/purchases/products/" + encodeURIComponent(productId) + "/tokens/" + encodeURIComponent(proof);
  const res = await fetcher(base, { headers: { Authorization: "Bearer " + token } });
  if (!res.ok) throw new Error("google lookup " + res.status);
  const p = await res.json();
  if (p.purchaseState !== 0) throw new Error(p.purchaseState === 2 ? "pending" : "not purchased");
  if (p.acknowledgementState === 0) {
    const ack = await fetcher(base + ":acknowledge", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: "{}" });
    if (!ack.ok && ack.status !== 400) throw new Error("google ack " + ack.status); // 400 = already acknowledged by the app
  }
  return { ref: "google:" + (p.orderId || (await sha256Hex(proof)).slice(0, 40)), accountTag: p.obfuscatedExternalAccountId || "", environment: p.purchaseType === 0 ? "Sandbox" : "Production", raw: p };
}

/* ---------- route ---------- */
/* deps: { json, lookupFirebaseUser, bearer, writeItem, fetcher?, appleOpts? } */
export async function handleIapVerify(request, env, deps) {
  let body;
  try { body = await request.json(); } catch { return deps.json(request, { ok: false, message: "Invalid request." }, 400); }
  const platform = body && body.platform;
  const productId = String((body && body.productId) || "");
  const proof = String((body && body.proof) || "");
  const item = itemForProductId(productId);
  if (!item || !proof || proof.length > 20000 || (platform !== "ios" && platform !== "android")) {
    return deps.json(request, { ok: false, message: "Unknown product." }, 400);
  }
  const fetcher = deps.fetcher || fetch;
  let check;
  try {
    check = platform === "ios" ? await checkApple(env, proof, productId, fetcher, deps.appleOpts) : await checkGoogle(env, proof, productId, fetcher);
  } catch (err) {
    const pending = String(err && err.message) === "pending";
    return deps.json(request, { ok: false, message: pending ? "Payment pending." : "Purchase could not be verified." }, pending ? 202 : 402);
  }
  const token = deps.bearer(request);
  const user = token ? await deps.lookupFirebaseUser(token, env) : null;
  if (!user) return deps.json(request, { ok: true, item, saved: false });
  if (check.accountTag && check.accountTag.toLowerCase() !== (await accountTag(user.uid))) {
    return deps.json(request, { ok: true, item, saved: false, message: "Bought on another Earwise account." });
  }
  if (await env.ENTITLEMENTS.get("revoked:" + check.ref)) {
    return deps.json(request, { ok: false, message: "Purchase was refunded." }, 402);
  }
  const linkKey = "iap:" + check.ref;
  const linked = await env.ENTITLEMENTS.get(linkKey);
  if (linked && linked !== user.uid) return deps.json(request, { ok: true, item, saved: false, message: "Linked to another Earwise account." });
  if (!linked) await env.ENTITLEMENTS.put(linkKey, user.uid);
  await deps.writeItem(env, user.uid, item.kind, item.id, {
    source: platform === "ios" ? "apple" : "google", reference: check.ref, productId,
    test: check.environment !== "Production", purchasedAt: new Date().toISOString(),
  });
  return deps.json(request, { ok: true, item, saved: true });
}

/* ---------- refunds and revocations ---------- */
/* Remove every unlock on the account that came from this store transaction. Website (Paystack) records are never touched. */
export async function revokeByRef(env, ref, reason) {
  const linkKey = "iap:" + ref;
  const uid = await env.ENTITLEMENTS.get(linkKey);
  await env.ENTITLEMENTS.put("revoked:" + ref, JSON.stringify({ reason, at: new Date().toISOString() }));
  if (!uid) return { removed: 0 };
  const raw = await env.ENTITLEMENTS.get("user:" + uid);
  if (!raw) return { removed: 0 };
  const data = JSON.parse(raw);
  let removed = 0;
  for (const bucket of ["guides", "passes", "regions"]) {
    for (const [id, rec] of Object.entries(data[bucket] || {})) {
      if (rec && rec.reference === ref && rec.source !== "paystack") { delete data[bucket][id]; removed += 1; }
    }
  }
  if (removed) {
    data.updatedAt = new Date().toISOString();
    await env.ENTITLEMENTS.put("user:" + uid, JSON.stringify(data));
  }
  return { removed };
}

/* Apple App Store Server Notifications v2: POST /iap/apple/notify { signedPayload }. */
export async function handleAppleNotification(request, env, deps) {
  let body;
  try { body = await request.json(); } catch { return deps.json(request, { ok: false }, 400); }
  let note, tx;
  try {
    note = await verifyAppleJws(body && body.signedPayload, deps.appleOpts);
    if (!note.data || note.data.bundleId !== env.IOS_BUNDLE_ID) throw new Error("wrong app");
    tx = note.data.signedTransactionInfo ? await verifyAppleJws(note.data.signedTransactionInfo, deps.appleOpts) : null;
  } catch {
    return deps.json(request, { ok: false }, 400);
  }
  if (tx && (note.notificationType === "REFUND" || note.notificationType === "REVOKE" || tx.revocationDate)) {
    const result = await revokeByRef(env, "apple:" + (tx.originalTransactionId || tx.transactionId), note.notificationType);
    return deps.json(request, { ok: true, ...result });
  }
  return deps.json(request, { ok: true, ignored: note.notificationType || "" }); // 200 so Apple stops retrying
}

/* Google Play Real-time developer notifications (Pub/Sub push): POST /iap/google/rtdn?token=<RTDN_TOKEN>. */
export async function handleGoogleRtdn(request, env, deps) {
  const url = new URL(request.url);
  if (!env.RTDN_TOKEN || url.searchParams.get("token") !== env.RTDN_TOKEN) return deps.json(request, { ok: false }, 401);
  let msg;
  try {
    const body = await request.json();
    msg = JSON.parse(new TextDecoder().decode(b64ToBytes(body.message.data)));
  } catch {
    return deps.json(request, { ok: true, ignored: "unreadable" }); // ack so Pub/Sub does not loop
  }
  if (msg.packageName && msg.packageName !== env.ANDROID_PACKAGE) return deps.json(request, { ok: true, ignored: "package" });
  const v = msg.voidedPurchaseNotification;
  if (v && v.orderId) return deps.json(request, { ok: true, ...(await revokeByRef(env, "google:" + v.orderId, "voided")) });
  const o = msg.oneTimeProductNotification; // type 2 = canceled (pending purchase never paid): nothing was unlocked
  return deps.json(request, { ok: true, ignored: o ? "one-time " + o.notificationType : "other" });
}

/* Safety net (cron): Voided Purchases API, last 30 days, from where the previous run stopped. */
export async function pollGoogleVoided(env, fetcher = fetch) {
  if (!env.GOOGLE_SERVICE_ACCOUNT_JSON) return { checked: 0, removed: 0 };
  const token = await googleAccessToken(env, fetcher);
  const since = Number((await env.ENTITLEMENTS.get("voided:since")) || 0) || Date.now() - 30 * 86400000;
  let pageToken = "", checked = 0, removed = 0, newest = since;
  do {
    const q = new URLSearchParams({ startTime: String(since), type: "0", maxResults: "1000" });
    if (pageToken) q.set("token", pageToken);
    const res = await fetcher("https://androidpublisher.googleapis.com/androidpublisher/v3/applications/" + encodeURIComponent(env.ANDROID_PACKAGE) + "/purchases/voidedpurchases?" + q, { headers: { Authorization: "Bearer " + token } });
    if (!res.ok) throw new Error("voided " + res.status);
    const data = await res.json();
    for (const vp of data.voidedPurchases || []) {
      checked += 1;
      newest = Math.max(newest, Number(vp.voidedTimeMillis || 0));
      if (vp.orderId) removed += (await revokeByRef(env, "google:" + vp.orderId, "voided")).removed;
    }
    pageToken = (data.tokenPagination && data.tokenPagination.nextPageToken) || "";
  } while (pageToken);
  await env.ENTITLEMENTS.put("voided:since", String(newest));
  return { checked, removed };
}
