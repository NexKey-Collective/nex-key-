const express = require("express");
const router = express.Router();
const firebaseAuth = require("../middleware/firebaseAuth");
const { syncUser, saveProfile } = require("../controllers/authController");

const { createRateLimiter } = require("../middleware/safeguards");
const { requestRecoveryCode, resetWithRecoveryCode } = require("../controllers/passwordRecoveryController");
const recoveryLimit = createRateLimiter({ limit: 10, windowMs: 15 * 60 * 1000 });
router.post("/password-recovery/request", recoveryLimit, requestRecoveryCode);
router.post("/password-recovery/complete", recoveryLimit, resetWithRecoveryCode);

// POST /api/auth/sync
router.post("/sync", firebaseAuth, syncUser);
router.put("/profile", firebaseAuth, saveProfile);

module.exports = router;