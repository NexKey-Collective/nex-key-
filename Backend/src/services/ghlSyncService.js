const db = require("../config/firestore");
const userBuyBoxService = require("./userBuyBoxService");

const COLLECTION = "ghlContactSync";
const PREFERENCE_FIELDS = [
  "zipCodes", "preferredStates", "preferredCities", "buyingStrategies",
  "interestedDealType", "purchasePriceMax", "entryFeeMax", "bedroomsMin",
  "bathroomsMin", "zipCode", "radiusMiles", "weights",
];

function buildContactPayload(identity, profile, buyBox, settings, fieldIds) {
  const values = {};
  for (const key of PREFERENCE_FIELDS) {
    if (["zipCodes", "zipCode", "radiusMiles", "weights"].includes(key)) {
      const source = key === "zipCodes" ? profile : settings;
      if (Object.hasOwn(source, key)) values[key] = source[key] ?? "";
    } else {
      // An absent Buy Box clears previously synced Buy Box criteria.
      values[key] = buyBox?.[key] ?? "";
    }
  }
  const customFields = Object.entries(values).map(([key, value]) => {
    if (!fieldIds[key]) throw new Error(`Missing GHL custom field mapping: ${key}`);
    let fieldValue = value;
    if (Array.isArray(value)) fieldValue = value.join(", ");
    else if (value && typeof value === "object") fieldValue = JSON.stringify(value);
    return { id: fieldIds[key], fieldValue: String(fieldValue) };
  });
  const payload = { email: identity.email, customFields };
  const name = profile.name || identity.name;
  if (name) payload.name = name;
  if (profile.phone) payload.phone = profile.phone;
  return payload;
}

// A durable revision per user coalesces edits and survives process restarts.
async function enqueueContactSync(identity) {
  // An email must be verified before it can claim or update a CRM contact.
  if (!identity.email_verified) return;
  const ref = db.collection(COLLECTION).doc(identity.uid);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const previous = snapshot.data() || {};
    transaction.set(ref, {
      email: identity.email || previous.email || "",
      name: identity.name || previous.name || "",
      revision: (previous.revision || 0) + 1,
      nextAttemptAt: Math.max(Date.now(), previous.leaseUntil || 0),
      status: "pending",
    }, { merge: true });
  });
}

async function deliverContact(ref, fieldIds) {
  const job = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const value = snapshot.data();
    if (!value || value.nextAttemptAt > Date.now()) return null;
    const leaseUntil = Date.now() + 120000;
    transaction.update(ref, { leaseUntil, nextAttemptAt: leaseUntil });
    return value;
  });
  if (!job) return;
  let contactId = job.contactId;
  let failure = null;
  try {
    if (!job.email) throw new Error("GHL sync requires an account email");
    const [profileDoc, settingsDoc, buyBox] = await Promise.all([
      db.collection("userProfiles").doc(ref.id).get(),
      db.collection("buyerMatchSettings").doc(ref.id).get(),
      userBuyBoxService.findByUserId(ref.id),
    ]);
    contactId = contactId || buyBox?.ghlContactId;
    const payload = buildContactPayload(
      job, profileDoc.data() || {}, buyBox, settingsDoc.data() || {}, fieldIds,
    );
    const route = contactId ? `/contacts/${encodeURIComponent(contactId)}` : "/contacts/upsert";
    if (!contactId) payload.locationId = process.env.GHL_LOCATION_ID;
    const response = await fetch(`https://services.leadconnectorhq.com${route}`, {
      method: contactId ? "PUT" : "POST",
      headers: {
        Authorization: `Bearer ${process.env.GHL_PRIVATE_INTEGRATION_TOKEN}`,
        Version: "v3",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`GHL returned HTTP ${response.status}`);
    const result = await response.json();
    contactId = result.contact?.id || contactId;
    if (!contactId) throw new Error("GHL response missing contact ID");
    const tagResponse = await fetch(
      `https://services.leadconnectorhq.com/contacts/${encodeURIComponent(contactId)}/tags`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.GHL_PRIVATE_INTEGRATION_TOKEN}`,
          Version: "v3",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ tags: ["nexkey-website-signup"] }),
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!tagResponse.ok) throw new Error(`GHL tag update returned HTTP ${tagResponse.status}`);
  } catch (error) {
    // Keep customer details, tokens, and upstream response bodies out of logs.
    failure = error.message.startsWith("GHL ") || error.message.startsWith("Missing GHL")
      ? error.message : "GHL sync temporarily failed";
  }
  await db.runTransaction(async (transaction) => {
    const current = (await transaction.get(ref)).data();
    const changed = current.revision !== job.revision;
    const attempts = failure ? (current.attempts || 0) + 1 : 0;
    const update = {
      leaseUntil: 0,
      attempts,
      status: failure ? "retrying" : changed ? "pending" : "synced",
      lastError: failure || "",
      nextAttemptAt: failure
        ? Date.now() + Math.min(3600000, 30000 * 2 ** Math.min(attempts - 1, 7))
        : changed ? Date.now() : Number.MAX_SAFE_INTEGER,
    };
    if (contactId) update.contactId = contactId;
    if (!failure) update.syncedAt = new Date().toISOString();
    transaction.update(ref, update);
  });
}

function startGhlSyncWorker() {
  if (!process.env.GHL_PRIVATE_INTEGRATION_TOKEN || !process.env.GHL_LOCATION_ID) {
    console.warn("GHL outbound sync awaits token and location configuration; changes remain queued.");
    return () => {};
  }
  const fieldIds = JSON.parse(process.env.GHL_CUSTOM_FIELD_IDS || "{}");
  for (const key of PREFERENCE_FIELDS) {
    if (typeof fieldIds[key] !== "string" || !fieldIds[key]) {
      throw new Error(`Missing GHL custom field mapping: ${key}`);
    }
  }
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const jobs = await db.collection(COLLECTION)
        .where("nextAttemptAt", "<=", Date.now()).limit(10).get();
      for (const job of jobs.docs) await deliverContact(job.ref, fieldIds);
    } catch {
      console.error("GHL sync worker failed; queued changes will be retried.");
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, 10000);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}

module.exports = { enqueueContactSync, startGhlSyncWorker, buildContactPayload };
