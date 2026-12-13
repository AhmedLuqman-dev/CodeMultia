const axios = require("axios");
const {
  JDOODLE_CLIENT_ID,
  JDOODLE_CLIENT_SECRET,
  JDOODLE_AUTH_TOKEN_URL,
  JDOODLE_WS_URL,
  LANGUAGE_MAP,
} = require("../../config/env");

function getJdoodleLanguageConfig(language) {
  const config = LANGUAGE_MAP[language];
  if (!config) {
    throw new Error(`Unsupported language: ${language}`);
  }
  return config;
}

async function getJdoodleAuthToken() {
  const clientId = (process.env.JDOODLE_CLIENT_ID || JDOODLE_CLIENT_ID || "").trim();
  const clientSecret = (process.env.JDOODLE_CLIENT_SECRET || JDOODLE_CLIENT_SECRET || "").trim();

  if (!clientId || !clientSecret) {
    throw new Error(
      "JDoodle API credentials are not configured on the server (JDOODLE_CLIENT_ID / JDOODLE_CLIENT_SECRET)."
    );
  }

  try {
    const response = await axios.post(
      JDOODLE_AUTH_TOKEN_URL,
      { clientId, clientSecret },
      {
        headers: { "Content-Type": "application/json" },
        timeout: 10_000,
      }
    );

    const token = typeof response.data === "string" ? response.data.trim() : response.data?.token;
    if (!token) {
      throw new Error("JDoodle authentication endpoint returned an empty token.");
    }
    return token;
  } catch (err) {
    const status = err?.response?.status;
    if (status === 401 || status === 403) {
      throw new Error("Invalid JDoodle API credentials.");
    }
    if (status === 429) {
      throw new Error("JDoodle API rate limit or daily credit limit exceeded.");
    }
    if (err.code === "ECONNABORTED" || !err.response) {
      throw new Error("Failed to reach JDoodle authentication service. Please try again.");
    }
    throw new Error(err?.response?.data?.error || err.message || "JDoodle authentication failed.");
  }
}

async function createJdoodleSession(language) {
  const jdoodleConfig = getJdoodleLanguageConfig(language);
  const token = await getJdoodleAuthToken();
  return {
    token,
    wsUrl: JDOODLE_WS_URL,
    jdoodleConfig,
  };
}

module.exports = {
  getJdoodleLanguageConfig,
  getJdoodleAuthToken,
  createJdoodleSession,
};
