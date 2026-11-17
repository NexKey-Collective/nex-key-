const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");

function harness() {
  const documents = new Map();
  const calls = [];
  const updates = [];
  const revoked = [];
  let user = {
    uid: "buyer-1", email: "buyer@example.com", phoneNumber: "+12125550123",
    providerData: [{ providerId: "password" }], disabled: false,
  };
  const missing = () => { throw Object.assign(new Error("missing"), { code: "auth/user-not-found" }); };
  const api = {
    getUserByEmail: async (email) => user?.email === email ? user : missing(),
    getUserByPhoneNumber: async (phone) => user?.phoneNumber === phone ? user : missing(),
    getUser: async () => user || missing(),
    updateUser: async (uid, data) => updates.push({ uid, ...data }),
    revokeRefreshTokens: async (uid) => revoked.push(uid),
  };
  const save = (ref, value) => {
    const stored = { ...value };
    if (stored.expiresAt instanceof Date) {
      const expires = stored.expiresAt.getTime();
      stored.expiresAt = { toMillis: () => expires };
    }
    documents.set(ref.key, stored);
  };
  const refFor = (key) => ({
    key, set: async (value) => save({ key }, value),
  });
  let serial = Promise.resolve();
  const db = {
    collection: (collection) => ({ doc: (id) => refFor(`${collection}/${id}`) }),
    runTransaction: (operation) => {
      const current = serial.then(() => operation({
        get: async (ref) => ({ data: () => documents.get(ref.key) }),
        set: save,
        update: (ref, value) => save(ref, { ...documents.get(ref.key), ...value }),
      }));
      serial = current.catch(() => {});
      return current;
    },
  };
  let approved = true;
  let deliveryFails = false;
  const context = {
    module: { exports: {} },
    Date, Buffer, URLSearchParams, AbortSignal,
    process: { env: { TWILIO_ACCOUNT_SID: "AC-test", TWILIO_AUTH_TOKEN: "secret", TWILIO_VERIFY_SERVICE_SID: "VA-test" } },
    fetch: async (url, options) => {
      calls.push({ url, values: Object.fromEntries(options.body) });
      return {
        ok: !deliveryFails, status: deliveryFails ? 503 : 200,
        json: async () => ({ sid: "VE-test", status: url.endsWith("VerificationCheck") ? approved ? "approved" : "pending" : "pending" }),
      };
    },
    require: (name) => {
      if (name === "node:crypto") return crypto;
      if (name === "../config/firebase") return { auth: () => api };
      if (name === "../config/firestore") return db;
      throw new Error(`Unexpected import ${name}`);
    },
  };
  vm.runInNewContext(readFileSync(resolve(__dirname, "../src/services/passwordRecoveryService.js"), "utf8"), context);
  return {
    ...context.module.exports, calls, updates, revoked, documents,
    setUser: (value) => { user = value; },
    setApproved: (value) => { approved = value; },
    failDelivery: () => { deliveryFails = true; },
    removeConfig: () => { context.process.env = {}; },
  };
}

const request = { channel: "email", destination: "buyer@example.com" };
const reset = (challengeId) => ({ challengeId, code: "123456", password: "new-password-123" });

test("email OTP verifies the fixed challenge, resets Firebase password, revokes sessions, and prevents reuse", async () => {
  const h = harness();
  const { challengeId } = await h.startRecovery(request);
  assert.match(challengeId, /^[a-f0-9]{64}$/);
  assert.deepEqual(h.calls[0].values, { To: request.destination, Channel: "email" });
  await h.completeRecovery(reset(challengeId));
  assert.deepEqual(h.calls[1].values, { VerificationSid: "VE-test", Code: "123456" });
  assert.equal(h.updates[0].uid, "buyer-1");
  assert.equal(h.updates[0].password, "new-password-123");
  assert.deepEqual(h.revoked, ["buyer-1"]);
  await assert.rejects(h.completeRecovery(reset(challengeId)), /invalid or expired/);
  assert.equal(h.updates.length, 1);
});

test("SMS recovery looks up only the phone linked to Firebase authentication", async () => {
  const h = harness();
  const { challengeId } = await h.startRecovery({ channel: "sms", destination: "+12125550123" });
  assert.equal(h.calls[0].values.Channel, "sms");
  await h.completeRecovery(reset(challengeId));
  assert.equal(h.updates[0].uid, "buyer-1");
});

test("unknown, disabled, and Google-only accounts get a generic response without delivery or password changes", async () => {
  for (const user of [null, { uid: "x", email: request.destination, disabled: true }, {
    uid: "x", email: request.destination, providerData: [{ providerId: "google.com" }],
  }]) {
    const h = harness();
    h.setUser(user);
    const result = await h.startRecovery(request);
    assert.match(result.message, /If this matches an eligible account/);
    assert.equal(h.calls.length, 0);
    await assert.rejects(h.completeRecovery(reset(result.challengeId)), /invalid or expired/);
    assert.equal(h.updates.length, 0);
  }
});

test("invalid codes have a five-attempt limit and expired challenges never change a password", async () => {
  const h = harness();
  const { challengeId } = await h.startRecovery(request);
  h.setApproved(false);
  for (let attempt = 0; attempt < 6; attempt++) {
    await assert.rejects(h.completeRecovery(reset(challengeId)), /invalid or expired/);
  }
  assert.equal(h.calls.length, 6);
  assert.equal(h.updates.length, 0);
  const expired = harness();
  const result = await expired.startRecovery(request);
  expired.documents.get(`passwordRecoveryChallenges/${result.challengeId}`).expiresAt = { toMillis: () => 0 };
  await assert.rejects(expired.completeRecovery(reset(result.challengeId)), /invalid or expired/);
  assert.equal(expired.calls.length, 1);
});

test("concurrent approved requests consume the challenge once", async () => {
  const h = harness();
  const { challengeId } = await h.startRecovery(request);
  const results = await Promise.allSettled([
    h.completeRecovery(reset(challengeId)), h.completeRecovery(reset(challengeId)),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(h.updates.length, 1);
});

test("destination changes after code delivery prevent password reset", async () => {
  const h = harness();
  const { challengeId } = await h.startRecovery(request);
  h.setUser({ uid: "buyer-1", email: "changed@example.com" });
  await assert.rejects(h.completeRecovery(reset(challengeId)), /invalid or expired/);
  assert.equal(h.updates.length, 0);
});

test("send cooldowns, delivery failures, and missing configuration fail safely", async () => {
  const h = harness();
  await h.startRecovery(request);
  await assert.rejects(h.startRecovery(request), (error) => error.status === 429);
  const failing = harness();
  failing.failDelivery();
  await assert.rejects(failing.startRecovery(request), (error) => error.status === 503);
  const unconfigured = harness();
  unconfigured.removeConfig();
  await assert.rejects(unconfigured.startRecovery(request), (error) => error.status === 503);
});

test("invalid destination, channel, code and password are rejected before delivery or mutation", async () => {
  const h = harness();
  for (const data of [{ channel: "fax", destination: "abc" }, { channel: "sms", destination: "2125550123" }, { channel: "email", destination: "invalid" }]) {
    await assert.rejects(h.startRecovery(data), (error) => error.status === 400);
  }
  assert.equal(h.calls.length, 0);
  const { challengeId } = await h.startRecovery(request);
  await assert.rejects(h.completeRecovery({ ...reset(challengeId), password: "short" }), /8 and 128/);
  await assert.rejects(h.completeRecovery({ ...reset(challengeId), code: "abc" }), /invalid or expired/);
  assert.equal(h.updates.length, 0);
});
