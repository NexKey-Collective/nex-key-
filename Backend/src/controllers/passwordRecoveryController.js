const { startRecovery, completeRecovery } = require("../services/passwordRecoveryService");

function recoveryHandler(operation) {
  return async (req, res) => {
    try {
      return res.json(await operation(req.body));
    } catch (error) {
      const status = error.status || 503;
      return res.status(status).json({
        error: error.status ? error.message : "Password recovery is temporarily unavailable. Request a new code and try again.",
      });
    }
  };
}

module.exports = {
  requestRecoveryCode: recoveryHandler(startRecovery),
  resetWithRecoveryCode: recoveryHandler(completeRecovery),
};
