const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function harness() {
  const documents = new Map();
  const reference = (collection, id) => ({
    id,
    get: async () => ({ data: () => documents.get(`${collection}/${id}`) }),
  });
  const db = {
    collection: (collection) => ({ doc: (id) => reference(collection, id) }),
    runTransaction: async (operation) => operation({
      get: async (ref) => ({ data: () => documents.get(`ghlContactSync/${ref.id}`) }),
      set: (ref, value) => documents.set(`ghlContactSync/${ref.id}`, {
        ...documents.get(`ghlContactSync/${ref.id}`), ...value,
      }),
      update: (ref, value) => documents.set(`ghlContactSync/${ref.id}`, {
        ...documents.get(`ghlContactSync/${ref.id}`), ...value,
      }),
    }),
  };
  const calls = [];
  let respond = async () => ({ ok: true, json: async () => ({ contact: { id: "contact-1" } }) });
  const context = {
    module: { exports: {} },
    process: { env: { GHL_LOCATION_ID: "location-1", GHL_PRIVATE_INTEGRATION_TOKEN: "private" } },
    console,
    AbortSignal,
    fetch: async (url, options) => {
      calls.push({ url, ...options, body: JSON.parse(options.body) });
      return respond(url, options);
    },
    require: (name) => {
      if (name === "../config/firestore") return db;
      if (name === "./userBuyBoxService") return { findByUserId: async () => ({
        preferredStates: ["TX", "FL"], purchasePriceMax: 0, bedroomsMin: 3,
      }) };
      throw new Error(`Unexpected import ${name}`);
    },
  };
  const source = fs.readFileSync(path.resolve(__dirname, "../src/services/ghlSyncService.js"), "utf8");
  vm.runInNewContext(source + "\nmodule.exports.deliverContact = deliverContact;", context);
  const api = context.module.exports;
  const fields = Object.fromEntries([
    "zipCodes", "preferredStates", "preferredCities", "buyingStrategies",
    "interestedDealType", "purchasePriceMax", "entryFeeMax", "bedroomsMin",
    "bathroomsMin", "zipCode", "radiusMiles", "weights",
  ].map((key) => [key, `field-${key}`]));
  return {
    ...api, documents, calls, fields,
    ref: reference("ghlContactSync", "user-1"),
    identity: { uid: "user-1", email: "buyer@example.com", name: "Buyer", email_verified: true },
    respondWith: (callback) => { respond = callback; },
    job: () => documents.get("ghlContactSync/user-1"),
  };
}

test("GHL receives contact details and all saved preferences without account credentials", async () => {
  const h = harness();
  h.documents.set("userProfiles/user-1", { name: "Full Name", phone: "+12125550123", zipCodes: ["07030", "10001"] });
  h.documents.set("buyerMatchSettings/user-1", { zipCode: "07030", radiusMiles: 25, weights: { location: 30 } });
  await h.enqueueContactSync(h.identity);
  await h.deliverContact(h.ref, h.fields);
  const call = h.calls[0];
  assert.equal(call.body.locationId, "location-1");
  assert.equal(call.body.name, "Full Name");
  assert.equal(call.body.phone, "+12125550123");
  const values = Object.fromEntries(call.body.customFields.map((field) => [field.id, field.fieldValue]));
  assert.equal(values["field-zipCodes"], "07030, 10001");
  assert.equal(values["field-preferredStates"], "TX, FL");
  assert.equal(values["field-purchasePriceMax"], "0");
  assert.equal(values["field-weights"], '{"location":30}');
  assert.equal(call.headers.Version, "v3");
  assert.equal(h.job().status, "synced");
  assert.equal(h.job().contactId, "contact-1");
  assert.equal("password" in call.body, false);
  assert.equal(h.calls[1].url, "https://services.leadconnectorhq.com/contacts/contact-1/tags");
  assert.equal(h.calls[1].method, "POST");
  assert.deepEqual(h.calls[1].body, { tags: ["nexkey-website-signup"] });
  assert.equal("tags" in call.body, false);
});

test("later edits update the stored GHL contact and retain edits made during delivery", async () => {
  const h = harness();
  await h.enqueueContactSync(h.identity);
  await h.deliverContact(h.ref, h.fields);
  await h.enqueueContactSync(h.identity);
  h.respondWith(async (url) => {
    if (!url.endsWith("/tags")) await h.enqueueContactSync(h.identity);
    return { ok: true, json: async () => ({ contact: { id: "contact-1" } }) };
  });
  await h.deliverContact(h.ref, h.fields);
  assert.equal(h.calls[2].method, "PUT");
  assert.equal(h.calls[2].url, "https://services.leadconnectorhq.com/contacts/contact-1");
  assert.equal(h.job().status, "pending");
  assert.equal(h.job().revision, 3);
});

test("GHL failures retain the job with a delayed retry and no upstream customer payload", async () => {
  const h = harness();
  await h.enqueueContactSync(h.identity);
  h.respondWith(async () => ({ ok: false, status: 429 }));
  await h.deliverContact(h.ref, h.fields);
  assert.equal(h.job().status, "retrying");
  assert.equal(h.job().attempts, 1);
  assert.ok(h.job().nextAttemptAt > Date.now());
  assert.equal(h.job().lastError, "GHL returned HTTP 429");
  await h.deliverContact(h.ref, h.fields);
  assert.equal(h.calls.length, 1);
});

test("missing preference mappings keep the job pending for correction", async () => {
  const h = harness();
  await h.enqueueContactSync(h.identity);
  await h.deliverContact(h.ref, {});
  assert.equal(h.calls.length, 0);
  assert.equal(h.job().status, "retrying");
  assert.match(h.job().lastError, /Missing GHL custom field mapping/);
});


test("failed list tagging is retried using the contact already created", async () => {
  const h = harness();
  await h.enqueueContactSync(h.identity);
  h.respondWith(async (url) => url.endsWith("/tags")
    ? { ok: false, status: 503 }
    : { ok: true, json: async () => ({ contact: { id: "contact-1" } }) });
  await h.deliverContact(h.ref, h.fields);
  assert.equal(h.job().status, "retrying");
  assert.equal(h.job().contactId, "contact-1");
  assert.equal(h.job().lastError, "GHL tag update returned HTTP 503");
  h.documents.set("ghlContactSync/user-1", { ...h.job(), nextAttemptAt: 0 });
  h.respondWith(async () => ({ ok: true, json: async () => ({ contact: { id: "contact-1" } }) }));
  await h.deliverContact(h.ref, h.fields);
  assert.equal(h.calls[2].method, "PUT");
  assert.equal(h.job().status, "synced");
});


test("unverified email accounts cannot overwrite existing CRM contacts", async () => {
  const h = harness();
  await h.enqueueContactSync({ ...h.identity, email_verified: false });
  assert.equal(h.job(), undefined);
  assert.equal(h.calls.length, 0);
});
