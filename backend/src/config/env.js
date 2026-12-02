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

const LANGUAGE_MAP = {
  python: 71,
  cpp: 54,
  c: 50,
  java: 62,
  javascript: 63,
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
};
