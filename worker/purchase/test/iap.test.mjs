import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, createPrivateKey, sign } from "node:crypto";
import { productIdFor, itemForProductId, accountTag, verifyAppleJws, handleIapVerify, parseCert, revokeByRef, handleAppleNotification, handleGoogleRtdn, pollGoogleVoided } from "../src/iap.js";

const fx = (f) => readFileSync(new URL("./fixtures/" + f, import.meta.url), "utf8");
const derB64 = (pem) => pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
const b64url = (b) => Buffer.from(b).toString("base64url");
const chain = [fx("leaf.pem"), fx("mid.pem"), fx("root.pem")].map(derB64);
const rootSha256 = createHash("sha256").update(Buffer.from(chain[2], "base64")).digest("hex");
function makeJws(payload, x5c = chain) {
  const input = b64url(JSON.stringify({ alg: "ES256", x5c })) + "." + b64url(JSON.stringify(payload));
  const sig = sign("sha256", Buffer.from(input), { key: createPrivateKey(fx("leaf.p8")), dsaEncoding: "ieee-p1363" });
  return input + "." + b64url(sig);
}
const tx = { bundleId: "com.getearwise.app", productId: "earwise.guide.blue_mosque", transactionId: "2000", originalTransactionId: "1000", environment: "Sandbox", type: "Non-Consumable" };
const env = { IOS_BUNDLE_ID: "com.getearwise.app", ANDROID_PACKAGE: "com.getearwise.app" };

test("product ids round-trip and stay store-safe", () => {
  assert.equal(productIdFor("guide", "blue-mosque"), "earwise.guide.blue_mosque");
  assert.equal(productIdFor("pass", "south-africa"), "earwise.pass.country.south_africa");
  assert.equal(productIdFor("region", "aegean"), "earwise.pass.region.aegean");
  assert.deepEqual(itemForProductId("earwise.pass.country.south_africa"), { kind: "pass", id: "south-africa" });
  assert.deepEqual(itemForProductId("earwise.pass.region.aegean"), { kind: "region", id: "aegean" });
  assert.equal(itemForProductId("wander.guide.x"), null);
  assert.equal(itemForProductId("earwise.guide.Bad-Id"), null);
});

test("account tag is a stable lowercase UUID", async () => {
  const t = await accountTag("abc123");
  assert.match(t, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(t, await accountTag("abc123"));
});

test("cert parser reads Apple OIDs", () => {
  assert.ok(parseCert(Buffer.from(chain[0], "base64")).extOids.has("1.2.840.113635.100.6.11.1"));
});

test("valid JWS chain verifies; wrong root, tampering and unpinned chains fail", async () => {
  assert.equal((await verifyAppleJws(makeJws(tx), { rootSha256 })).productId, tx.productId);
  await assert.rejects(verifyAppleJws(makeJws(tx)), /untrusted root/); // real Apple pin
  const [h, , s] = makeJws(tx).split(".");
  await assert.rejects(verifyAppleJws(h + "." + b64url(JSON.stringify({ ...tx, productId: "earwise.guide.other" })) + "." + s, { rootSha256 }), /bad signature/);
  await assert.rejects(verifyAppleJws(makeJws(tx, [chain[1], chain[1], chain[2]]), { rootSha256 }), /not an Apple store cert|bad chain/);
});

function deps(store, uid) {
  return {
    json: (_r, body, status) => ({ status: status || 200, body }),
    bearer: () => (uid ? "token" : ""),
    lookupFirebaseUser: async () => (uid ? { uid } : null),
    writeItem: async (_e, u, kind, id, rec) => { store.items.push({ u, kind, id, rec }); },
    appleOpts: { rootSha256 },
  };
}
const req = (body) => ({ json: async () => body });
function kv() { const m = new Map(); return { m, items: [], get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); } }; }

test("signed out: verified and returned, nothing saved", async () => {
  const store = kv();
  const r = await handleIapVerify(req({ platform: "ios", productId: tx.productId, proof: makeJws(tx) }), { ...env, ENTITLEMENTS: store }, deps(store, null));
  assert.deepEqual(r.body, { ok: true, item: { kind: "guide", id: "blue-mosque" }, saved: false });
  assert.equal(store.items.length, 0);
});

test("signed in: saved once, linked; second account cannot claim it", async () => {
  const store = kv(); const e = { ...env, ENTITLEMENTS: store };
  const body = { platform: "ios", productId: tx.productId, proof: makeJws(tx) };
  assert.equal((await handleIapVerify(req(body), e, deps(store, "u1"))).body.saved, true);
  assert.equal(store.m.get("iap:apple:1000"), "u1");
  assert.equal((await handleIapVerify(req(body), e, deps(store, "u2"))).body.saved, false);
  assert.equal(store.items.length, 1);
});

test("wrong product, wrong account tag, refunded", async () => {
  const store = kv(); const e = { ...env, ENTITLEMENTS: store };
  assert.equal((await handleIapVerify(req({ platform: "ios", productId: "earwise.guide.other", proof: makeJws(tx) }), e, deps(store, "u1"))).status, 402);
  assert.equal((await handleIapVerify(req({ platform: "ios", productId: tx.productId, proof: makeJws({ ...tx, revocationDate: 1 }) }), e, deps(store, "u1"))).status, 402);
  const tagged = makeJws({ ...tx, appAccountToken: await accountTag("someone-else") });
  assert.equal((await handleIapVerify(req({ platform: "ios", productId: tx.productId, proof: tagged }), e, deps(store, "u1"))).body.saved, false);
});

test("google: purchased is acknowledged and saved; pending is 202", async () => {
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const sa = JSON.stringify({ client_email: "t@x.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
  const calls = [];
  let state = 0;
  const fetcher = async (url, init = {}) => {
    calls.push([init.method || "GET", url]);
    if (url.includes("oauth2")) return new Response(JSON.stringify({ access_token: "at", expires_in: 3600 }));
    if (url.endsWith(":acknowledge")) return new Response("{}");
    return new Response(JSON.stringify({ purchaseState: state, acknowledgementState: 0, orderId: "GPA.1", purchaseType: 0 }));
  };
  const store = kv(); const e = { ...env, ENTITLEMENTS: store, GOOGLE_SERVICE_ACCOUNT_JSON: sa };
  const d = { ...deps(store, "u1"), fetcher };
  const r = await handleIapVerify(req({ platform: "android", productId: "earwise.pass.region.aegean", proof: "tok" }), e, d);
  assert.equal(r.body.saved, true);
  assert.ok(calls.some(([m, u]) => m === "POST" && u.endsWith(":acknowledge")));
  assert.equal(store.items[0].kind, "region");
  state = 2;
  assert.equal((await handleIapVerify(req({ platform: "android", productId: "earwise.guide.x", proof: "tok2" }), e, d)).status, 202);
});

function userStore(uid, record) { const s = kv(); s.m.set("user:" + uid, JSON.stringify(record)); return s; }
const rec = () => ({ guides: { "blue-mosque": { source: "apple", reference: "apple:1000" }, pompeii: { source: "paystack", reference: "ew_1" } }, passes: { greece: { source: "google", reference: "google:GPA.9" } }, regions: {} });

test("revokeByRef removes only that store purchase and blocks re-attach", async () => {
  const s = userStore("u1", rec()); s.m.set("iap:apple:1000", "u1");
  assert.deepEqual(await revokeByRef({ ENTITLEMENTS: s }, "apple:1000", "REFUND"), { removed: 1 });
  const left = JSON.parse(s.m.get("user:u1"));
  assert.equal(left.guides["blue-mosque"], undefined);
  assert.ok(left.guides.pompeii && left.passes.greece);
  const r = await handleIapVerify(req({ platform: "ios", productId: tx.productId, proof: makeJws(tx) }), { ...env, ENTITLEMENTS: s }, deps(s, "u1"));
  assert.equal(r.status, 402);
});

test("Apple REFUND notification removes the unlock; other types are ignored", async () => {
  const s = userStore("u1", rec()); s.m.set("iap:apple:1000", "u1");
  const d = { json: (_r, body, status) => ({ status: status || 200, body }), appleOpts: { rootSha256 } };
  const signed = (type, extra = {}) => makeJws({ notificationType: type, data: { bundleId: "com.getearwise.app", signedTransactionInfo: makeJws({ ...tx, ...extra }) } });
  assert.equal((await handleAppleNotification(req({ signedPayload: signed("CONSUMPTION_REQUEST") }), { ...env, ENTITLEMENTS: s }, d)).body.ignored, "CONSUMPTION_REQUEST");
  assert.equal((await handleAppleNotification(req({ signedPayload: signed("REFUND", { revocationDate: 1 }) }), { ...env, ENTITLEMENTS: s }, d)).body.removed, 1);
  assert.equal((await handleAppleNotification(req({ signedPayload: "x.y.z" }), { ...env, ENTITLEMENTS: s }, d)).status, 400);
});

test("Google RTDN: token required; voided purchase removes the pass", async () => {
  const s = userStore("u1", rec()); s.m.set("iap:google:GPA.9", "u1");
  const e = { ...env, ENTITLEMENTS: s, RTDN_TOKEN: "sekret" };
  const d = { json: (_r, body, status) => ({ status: status || 200, body }) };
  const push = (q, msg) => ({ url: "https://w/iap/google/rtdn" + q, json: async () => ({ message: { data: Buffer.from(JSON.stringify(msg)).toString("base64") } }) });
  const msg = { packageName: "com.getearwise.app", voidedPurchaseNotification: { orderId: "GPA.9", purchaseToken: "t" } };
  assert.equal((await handleGoogleRtdn(push("?token=no", msg), e, d)).status, 401);
  assert.equal((await handleGoogleRtdn(push("?token=sekret", msg), e, d)).body.removed, 1);
  assert.equal(JSON.parse(s.m.get("user:u1")).passes.greece, undefined);
});

test("Google voided-purchases poll removes refunded items and remembers where it stopped", async () => {
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const sa = JSON.stringify({ client_email: "t@x", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
  const s = userStore("u1", rec()); s.m.set("iap:google:GPA.9", "u1");
  const fetcher = async (url) => url.includes("oauth2") ? new Response(JSON.stringify({ access_token: "at" }))
    : new Response(JSON.stringify({ voidedPurchases: [{ orderId: "GPA.9", voidedTimeMillis: "1700000000000" }] }));
  assert.deepEqual(await pollGoogleVoided({ ...env, ENTITLEMENTS: s, GOOGLE_SERVICE_ACCOUNT_JSON: sa }, fetcher), { checked: 1, removed: 1 });
  assert.ok(Number(s.m.get("voided:since")) >= 1700000000000);
});
