const { IS_PROD } = require("../../config/env");
const { executeOnJudge0 } = require("./judge0Service");

async function executeCode(req, res) {
  try {
    const { source_code, language } = req.body;
    const output = await executeOnJudge0(source_code, language);
    return res.json({ output });
  } catch (err) {
    console.error("Execution error:", err?.response?.data || err.message || err);
    const serverMessage = err?.response?.data || err.message || "Execution error";
    return res.status(500).json({
      error: "Execution error",
      ...(IS_PROD ? {} : { details: serverMessage }),
    });
  }
}

module.exports = {
  executeCode,
};
