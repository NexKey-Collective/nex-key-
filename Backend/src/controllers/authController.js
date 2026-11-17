const { enqueueContactSync } = require("../services/ghlSyncService");
const userSetup = require("../pipelines/userSetup");

const db = require("../config/firestore");

const syncUser = async (req, res) => {
  try {
    const user = await userSetup(req.user);
    const profile = await db.collection("userProfiles").doc(req.user.uid).get();
    // Reconcile saved data on login, including an interrupted earlier save.
    await enqueueContactSync(req.user);
    return res.status(200).json({ user: { ...user, ...(profile.exists ? profile.data() : {}) } });
  } catch (error) {
    console.error("Sync error:", error);
    return res.status(500).json({ error: "Failed to sync user" });
  }
};

const saveProfile = async (req, res) => {
  const { name, phone, zipCodes } = req.body || {};
  if (
    typeof name !== "string" || !name.trim() || name.trim().length > 120 ||
    typeof phone !== "string" || !/^[+()\d\s.-]+$/.test(phone) ||
    phone.replace(/\D/g, "").length < 7 || phone.replace(/\D/g, "").length > 15 ||
    !Array.isArray(zipCodes) || !zipCodes.length || zipCodes.length > 100 ||
    !zipCodes.every((zip) => typeof zip === "string" && /^\d{5}$/.test(zip))
  ) {
    return res.status(400).json({ error: "Enter your name, a valid phone number, and five-digit ZIP codes." });
  }
  try {
    const profile = { name: name.trim(), phone: phone.trim(), zipCodes: [...new Set(zipCodes)] };
    await db.collection("userProfiles").doc(req.user.uid).set(profile, { merge: true });
    await enqueueContactSync(req.user);
    return res.json({ profile });
  } catch (error) {
    console.error("Profile save error:", error);
    return res.status(500).json({ error: "Your details could not be saved. Please try again." });
  }
};

module.exports = { syncUser, saveProfile };