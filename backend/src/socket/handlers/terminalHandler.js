const { isValidRoomId, isAllowedLanguage, sanitizeCode } = require("../../utils/validation");

function registerTerminalHandlers({ io, socket, roomService, terminalManager }) {
  socket.on("terminal:start", ({ roomId, code, language } = {}) => {
    console.debug("[Terminal] Start request received", {
      roomId,
      language,
      socketId: socket.id,
    });

    const room = roomService.getRoom(roomId);
    if (!isValidRoomId(roomId) || !room) {
      socket.emit("terminal:error", {
        executionId: null,
        roomId,
        message: "Room session not found. Rejoin the room and try again.",
      });
      return;
    }
    if (socket.data.roomId !== roomId || !roomService.hasUser(roomId, socket.id)) {
      socket.emit("terminal:error", {
        executionId: null,
        roomId,
        message: "You must join the room before running code.",
      });
      return;
    }

    if (!isAllowedLanguage(language)) {
      socket.emit("terminal:error", {
        executionId: null,
        roomId,
        message: "Unsupported language.",
      });
      return;
    }

    let safeCode;
    try {
      safeCode = sanitizeCode(code);
    } catch (err) {
      socket.emit("terminal:error", {
        executionId: null,
        roomId,
        message: err.message,
      });
      return;
    }

    room.code = safeCode;
    room.language = language;

    terminalManager.startExecution({
      roomId,
      ownerId: socket.id,
      startedBy: socket.data.username || "Anonymous",
      language,
      code: safeCode,
      onStarted: (payload) => io.to(roomId).emit("terminal:started", payload),
      onOutput: (payload) => {
        console.debug("[Terminal] Emitting terminal:output", {
          executionId: payload.executionId,
          stream: payload.stream,
          bytes: payload.data?.length || 0,
        });
        io.to(roomId).emit("terminal:output", payload);
      },
      onError: (payload) => io.to(roomId).emit("terminal:error", payload),
      onFinished: (payload) => io.to(roomId).emit("terminal:finished", payload),
    });
  });

  socket.on("terminal:input", ({ roomId, executionId, input } = {}) => {
    if (!isValidRoomId(roomId) || !roomService.getRoom(roomId)) return;
    if (socket.data.roomId !== roomId || !roomService.hasUser(roomId, socket.id)) return;

    const session = executionId
      ? terminalManager.sessionsById.get(executionId)
      : terminalManager.getActiveSessionForRoom(roomId);
    if (!session || session.roomId !== roomId) return;

    if (!terminalManager.canControlSession(session, socket.id, roomService.getHostId(roomId))) {
      socket.emit("terminal:error", {
        executionId: session.executionId,
        roomId,
        message: "Only the execution owner or an authorized user can send terminal input.",
      });
      return;
    }

    console.debug("[Terminal] stdin received", {
      executionId: session.executionId,
      bytes: typeof input === "string" ? Buffer.byteLength(input, "utf8") : 0,
    });

    const result = terminalManager.sendInput(session.executionId, input);
    if (!result.ok) {
      socket.emit("terminal:error", {
        executionId: session.executionId,
        roomId,
        message: result.error,
      });
    }
  });

  socket.on("terminal:stop", ({ roomId, executionId } = {}) => {
    if (!isValidRoomId(roomId) || !roomService.getRoom(roomId)) return;
    if (socket.data.roomId !== roomId || !roomService.hasUser(roomId, socket.id)) return;

    const session = executionId
      ? terminalManager.sessionsById.get(executionId)
      : terminalManager.getActiveSessionForRoom(roomId);
    if (!session || session.roomId !== roomId) return;

    if (!terminalManager.canControlSession(session, socket.id, roomService.getHostId(roomId))) {
      socket.emit("terminal:error", {
        executionId: session.executionId,
        roomId,
        message: "Only the execution owner or an authorized user can stop this execution.",
      });
      return;
    }

    terminalManager.stopSession(session.executionId, "stopped_by_user");
  });

  socket.on("terminal:authorize", ({ roomId, targetUserId, allowed } = {}) => {
    if (!isValidRoomId(roomId) || !roomService.getRoom(roomId)) return;
    if (!roomService.isHost(roomId, socket.id)) return;
    if (!targetUserId || !roomService.hasUser(roomId, targetUserId)) return;

    terminalManager.setUserAuthorized(roomId, targetUserId, Boolean(allowed));
    io.to(roomId).emit("terminal:authorized-users", terminalManager.getAuthorizedUsers(roomId));
  });
}

module.exports = {
  registerTerminalHandlers,
};
