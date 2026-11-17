const { randomBytes, createHash } = require("node:crypto");
const admin = require("../config/firebase");
const db = require("../config/firestore");

const INVALID_CODE = "The code is invalid or expired. Request a new code and try again.";
const EXPIRY_MS = 10 * 60 * 1000;

function recoveryError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

async function verifyRequest(resource, values) {
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VERIFY_SERVICE_SID } = process.env;
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_VERIFY_SERVICE_SID) {
    throw recoveryError("Verification delivery is temporarily unavailable. Please try again later.", 503);
  }
  const response = await fetch(
    `https://verify.twilio.com/v2/Services/${encodeURIComponent(TWILIO_VERIFY_SERVICE_SID)}/${resource}`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(values),
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!response.ok) {
    if (resource === "VerificationCheck" && [400, 404].includes(response.status)) {
      throw recoveryError(INVALID_CODE);
    }
    throw recoveryError("Verification delivery is temporarily unavailable. Please try again later.", 503);
  }
  return response.json();
}

async function startRecovery({ channel, destination } = {}) {
  if (!["email", "sms"].includes(channel) || typeof destination !== "string") {
    throw recoveryError("Choose email or phone and enter your account details.");
  }
  const address = destination.trim();
  const valid = channel === "email"
    ? address.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)
    : /^\+[1-9]\d{6,14}$/.test(address);
  if (!valid) throw recoveryError(channel === "email"
    ? "Enter a valid email address." : "Enter your verified phone number with country code, e.g. +12125550123.");

  // Shared cooldown applies even for unknown accounts and across server replicas.
  const key = createHash("sha256").update(`${channel}:${address.toLowerCase()}`).digest("hex");
  const limitRef = db.collection("passwordRecoveryLimits").doc(key);
  await db.runTransaction(async (transaction) => {
    const previous = (await transaction.get(limitRef)).data();
    if (previous?.nextSendAt > Date.now()) {
      throw recoveryError("Please wait a minute before requesting another code.", 429);
    }
    transaction.set(limitRef, { nextSendAt: Date.now() + 60000, expiresAt: new Date(Date.now() + EXPIRY_MS) });
  });

  let user;
  try {
    user = channel === "email"
      ? await admin.auth().getUserByEmail(address)
      : await admin.auth().getUserByPhoneNumber(address);
  } catch (error) {
    if (error.code !== "auth/user-not-found") throw error;
  }
  const eligible = user && !user.disabled && user.providerData.some((provider) => provider.providerId === "password");
  const challengeId = randomBytes(32).toString("hex");
  let verificationSid = null;
  if (eligible) {
    const verification = await verifyRequest("Verifications", { To: address, Channel: channel });
    if (!verification.sid || verification.status !== "pending") {
      throw recoveryError("Verification delivery is temporarily unavailable. Please try again later.", 503);
    }
    verificationSid = verification.sid;
  } else if (!process.env.TWILIO_VERIFY_SERVICE_SID || !process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN) {
    throw recoveryError("Verification delivery is temporarily unavailable. Please try again later.", 503);
  }
  await db.collection("passwordRecoveryChallenges").doc(challengeId).set({
    uid: eligible ? user.uid : null,
    destination: address,
    channel,
    verificationSid,
    expiresAt: new Date(Date.now() + EXPIRY_MS),
    attempts: 0,
    used: false,
  });
  return { challengeId, message: "If this matches an eligible account, a verification code will arrive shortly. Codes expire after 10 minutes." };
}

async function completeRecovery({ challengeId, code, password } = {}) {
  if (typeof challengeId !== "string" || !/^[a-f0-9]{64}$/.test(challengeId) ||
      typeof code !== "string" || !/^\d{4,10}$/.test(code)) throw recoveryError(INVALID_CODE);
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    throw recoveryError("Use a password between 8 and 128 characters.");
  }
  const ref = db.collection("passwordRecoveryChallenges").doc(challengeId);
  const challenge = await db.runTransaction(async (transaction) => {
    const value = (await transaction.get(ref)).data();
    if (!value || value.used || value.expiresAt.toMillis() <= Date.now() || value.attempts >= 5) {
      throw recoveryError(INVALID_CODE);
    }
    transaction.update(ref, { attempts: value.attempts + 1 });
    return value;
  });
  if (!challenge.uid || !challenge.verificationSid) throw recoveryError(INVALID_CODE);
  const verification = await verifyRequest("VerificationCheck", {
    VerificationSid: challenge.verificationSid, Code: code,
  });
  if (verification.status !== "approved") throw recoveryError(INVALID_CODE);
  const user = await admin.auth().getUser(challenge.uid);
  const currentDestination = challenge.channel === "email" ? user.email : user.phoneNumber;
  if (user.disabled || currentDestination?.toLowerCase() !== challenge.destination.toLowerCase()) {
    throw recoveryError(INVALID_CODE);
  }
  // Consume before updating Firebase so concurrent requests cannot reuse a code.
  await db.runTransaction(async (transaction) => {
    const value = (await transaction.get(ref)).data();
    if (value.used || value.expiresAt.toMillis() <= Date.now()) throw recoveryError(INVALID_CODE);
    transaction.update(ref, { used: true });
  });
  await admin.auth().updateUser(challenge.uid, { password });
  await admin.auth().revokeRefreshTokens(challenge.uid);
  return { message: "Your password has been reset. Sign in with your new password." };
}

module.exports = { startRecovery, completeRecovery };
