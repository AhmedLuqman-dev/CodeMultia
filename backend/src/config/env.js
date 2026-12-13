require("dotenv").config();

const PORT = process.env.PORT || 5000;
const CLIENT_URL = process.env.CLIENT_URL || "http://localhost:5173";
const IS_PROD = process.env.NODE_ENV === "production";

const configuredOrigins = CLIENT_URL.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

if (!IS_PROD && !configuredOrigins.includes("http://localhost:5173")) {
  configuredOrigins.push("http://localhost:5173");
}

const CORS_ORIGIN = configuredOrigins.length === 1 ? configuredOrigins[0] : configuredOrigins;

const MAX_CODE_LENGTH = 64 * 1024;
const MAX_ROOM_ID_LENGTH = 64;
const MAX_USERNAME_LENGTH = 32;
const MAX_CHAT_LENGTH = 2000;
const ROOM_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

const JDOODLE_CLIENT_ID = process.env.JDOODLE_CLIENT_ID || "";
const JDOODLE_CLIENT_SECRET = process.env.JDOODLE_CLIENT_SECRET || "";
const JDOODLE_AUTH_TOKEN_URL = "https://api.jdoodle.com/v1/auth-token";
const JDOODLE_WS_URL = "https://api.jdoodle.com/v1/stomp";

const LANGUAGE_MAP = {
  python: { language: "python3", versionIndex: 5 },
  cpp: { language: "cpp17", versionIndex: 1 },
  c: { language: "c", versionIndex: 5 },
  java: { language: "java", versionIndex: 5 },
  javascript: { language: "nodejs", versionIndex: 5 },
};

module.exports = {
  PORT,
  CLIENT_URL,
  CORS_ORIGIN,
  IS_PROD,
  MAX_CODE_LENGTH,
  MAX_ROOM_ID_LENGTH,
  MAX_USERNAME_LENGTH,
  MAX_CHAT_LENGTH,
  ROOM_ID_PATTERN,
  LANGUAGE_MAP,
  JDOODLE_CLIENT_ID,
  JDOODLE_CLIENT_SECRET,
  JDOODLE_AUTH_TOKEN_URL,
  JDOODLE_WS_URL,
};
