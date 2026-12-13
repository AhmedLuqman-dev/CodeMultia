const axios = require("axios");
const { LANGUAGE_MAP } = require("../../config/env");
const { isAllowedLanguage, sanitizeCode } = require("../../utils/validation");

async function executeOnJudge0(sourceCode, language) {
  const safeCode = sanitizeCode(sourceCode);
  if (!isAllowedLanguage(language)) {
    throw new Error("Unsupported language");
  }

  const langId = LANGUAGE_MAP[language];
  if (!process.env.JUDGE0_API_KEY) {
    throw new Error("Server misconfiguration: JUDGE0_API_KEY is not set");
  }

  const apiUrl = process.env.JUDGE0_API_URL || "https://judge0-ce.p.rapidapi.com/submissions";
  const headers = {
    "content-type": "application/json",
    "X-RapidAPI-Key": process.env.JUDGE0_API_KEY,
    "X-RapidAPI-Host": process.env.JUDGE0_API_HOST || "judge0-ce.p.rapidapi.com",
  };

  const resp = await axios.post(
    `${apiUrl}?base64_encoded=false&wait=true`,
    {
      source_code: safeCode,
      language_id: langId,
    },
    { headers, timeout: 30000, maxContentLength: 1024 * 1024 }
  );

  const data = resp.data || {};
  return data.stderr || data.compile_output || data.stdout || "No output";
}

module.exports = {
  executeOnJudge0,
};
