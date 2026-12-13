const { IS_PROD, MAX_CODE_LENGTH, MAX_CHAT_LENGTH } = require("../../config/env");
const { executeOnJudge0 } = require("../../modules/codeExecution/judge0Service");
const { isValidRoomId, sanitizeUsername, isAllowedLanguage } = require("../../utils/validation");

function registerRoomHandlers({ io, socket, roomService, terminalManager }) {
  const syncRoomUsers = (roomId) => {
    const list = roomService.getUserList(roomId);
    io.to(roomId).emit("room-users", list);
    return list;
  };

  const removeUserFromRoom = (roomId) => {
    if (!roomId || !roomService.hasUser(roomId, socket.id)) return;

    const activeSession = terminalManager.getActiveSessionForRoom(roomId);
    if (activeSession && activeSession.ownerId === socket.id) {
      terminalManager.stopSession(activeSession.executionId, "owner_left");
    }
    terminalManager.setUserAuthorized(roomId, socket.id, false);

    const isEmpty = roomService.removeUser(roomId, socket.id);
    if (!isEmpty) {
      syncRoomUsers(roomId);
    }
  };

  const closeRoom = (roomId) => {
    terminalManager.clearRoom(roomId);
    io.to(roomId).emit("room-closed");
    roomService.deleteRoom(roomId);
  };

  socket.on("join", (payload, callback) => {
    const roomId = typeof payload === "string" ? payload : payload?.roomId;
    const username =
      (typeof payload === "object" ? payload?.username : null)?.trim() || "Anonymous";

    if (!isValidRoomId(roomId)) return;

    const safeName = sanitizeUsername(username);
    const previousRoom = socket.data.roomId;
    if (previousRoom && previousRoom !== roomId) {
      removeUserFromRoom(previousRoom);
      socket.leave(previousRoom);
    }

    socket.join(roomId);
    socket.data.roomId = roomId;
    socket.data.username = safeName;

    const room = roomService.ensureRoom(roomId, socket.id);
    roomService.setUser(roomId, socket.id, safeName);

    socket.emit("load-code", room.code || "");
    socket.emit("language-change", room.language || "python");
    socket.emit("room-host", { hostId: roomService.getHostId(roomId) });
    socket.emit("terminal:authorized-users", terminalManager.getAuthorizedUsers(roomId));
    if (room.lastOutput) {
      socket.emit("code-output", room.lastOutput);
    }

    const list = syncRoomUsers(roomId);
    if (typeof callback === "function") {
      callback(list);
    }
  });

  socket.on("user-left", ({ roomId } = {}) => {
    const id = roomId || socket.data.roomId;
    if (!id) return;
    removeUserFromRoom(id);
    socket.leave(id);
    if (socket.data.roomId === id) {
      delete socket.data.roomId;
    }
  });

  socket.on("code-change", ({ roomId, code } = {}) => {
    const room = roomService.getRoom(roomId);
    if (!isValidRoomId(roomId) || !room) return;
    if (typeof code !== "string" || code.length > MAX_CODE_LENGTH) return;
    room.code = code;
    socket.to(roomId).emit("code-change", code);
  });

  socket.on("language-change", ({ roomId, language } = {}) => {
    const room = roomService.getRoom(roomId);
    if (!isValidRoomId(roomId) || !room || !isAllowedLanguage(language)) return;
    room.language = language;
    socket.to(roomId).emit("language-change", language);
  });

  socket.on("send-chat", ({ roomId, user, message } = {}) => {
    if (!isValidRoomId(roomId)) return;
    if (typeof message !== "string" || !message.trim()) return;
    const safeMessage = message.trim().slice(0, MAX_CHAT_LENGTH);
    const safeUser = sanitizeUsername(user);
    socket.to(roomId).emit("receive-chat", { user: safeUser, message: safeMessage });
  });

  socket.on("run-code", async ({ roomId, code, language, user } = {}) => {
    const room = roomService.getRoom(roomId);
    if (!isValidRoomId(roomId) || !room) return;

    const runBy = sanitizeUsername(user);
    io.to(roomId).emit("run-started", { runBy });

    try {
      const output = await executeOnJudge0(code, language);
      const payload = { output, runBy, error: false };
      room.lastOutput = payload;
      io.to(roomId).emit("code-output", payload);
    } catch (err) {
      const message = IS_PROD
        ? "Execution failed"
        : err?.response?.data
          ? JSON.stringify(err.response.data)
          : err.message || "Execution failed";
      const payload = { output: message, runBy, error: true };
      room.lastOutput = payload;
      io.to(roomId).emit("code-output", payload);
    }
  });

  socket.on("leave-room", ({ roomId } = {}) => {
    const id = roomId || socket.data.roomId;
    if (!id) return;

    const isHost = roomService.isHost(id, socket.id);
    removeUserFromRoom(id);
    socket.leave(id);
    delete socket.data.roomId;

    if (isHost) {
      closeRoom(id);
    }
  });

  socket.on("disconnect", () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;

    const isHost = roomService.isHost(roomId, socket.id);
    removeUserFromRoom(roomId);

    if (isHost) {
      closeRoom(roomId);
    }
  });
}

module.exports = {
  registerRoomHandlers,
};
