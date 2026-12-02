const {
  MAX_CODE_LENGTH,
  MAX_ROOM_ID_LENGTH,
  MAX_USERNAME_LENGTH,
  ROOM_ID_PATTERN,
  LANGUAGE_MAP,
} = require("../config/env");

function isValidRoomId(roomId) {
  return (
    typeof roomId === "string" &&
    roomId.length > 0 &&
    roomId.length <= MAX_ROOM_ID_LENGTH &&
    ROOM_ID_PATTERN.test(roomId)
  );
}

function sanitizeUsername(name) {
  if (typeof name !== "string") return "Anonymous";
  const trimmed = name.trim().slice(0, MAX_USERNAME_LENGTH);
  return trimmed || "Anonymous";
}

function isAllowedLanguage(language) {
  return typeof language === "string" && language in LANGUAGE_MAP;
}

function sanitizeCode(code) {
  if (typeof code !== "string") return "";
  if (code.length > MAX_CODE_LENGTH) {
    throw new Error(`Code exceeds maximum length of ${MAX_CODE_LENGTH} characters`);
  }
  return code;
}

module.exports = {
  isValidRoomId,
  sanitizeUsername,
  isAllowedLanguage,
  sanitizeCode,
};
