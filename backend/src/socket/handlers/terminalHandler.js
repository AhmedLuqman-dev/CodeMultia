const { isValidRoomId, isAllowedLanguage, sanitizeCode } = require("../../utils/validation");
const { createJdoodleSession } = require("../../modules/terminal/jdoodleService");

function registerTerminalHandlers({ io, socket, roomService, terminalManager }) {
  socket.on("terminal:start", async ({ roomId, code, language } = {}) => {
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

    let jdoodle;
    try {
      jdoodle = await createJdoodleSession(language);
    } catch (err) {
      socket.emit("terminal:error", {
        executionId: null,
        roomId,
        message: err.message || "Failed to initialize JDoodle execution.",
      });
      return;
    }

    const result = terminalManager.startSession({
      roomId,
      ownerId: socket.id,
      startedBy: socket.data.username || "Anonymous",
      language,
      onStarted: (payload) => io.to(roomId).emit("terminal:started", payload),
      onStopRequested: ({ executionId, ownerId, reason }) => {
        io.to(ownerId).emit("terminal:stop-requested", { executionId, roomId, reason });
      },
      onFinished: (payload) => io.to(roomId).emit("terminal:finished", payload),
    });

    if (!result.ok) {
      socket.emit("terminal:error", {
        executionId: null,
        roomId,
        message: result.error,
      });
      return;
    }

    // Send the short-lived JDoodle token ONLY to the execution owner.
    socket.emit("terminal:jdoodle-session", {
      executionId: result.session.executionId,
      roomId,
      token: jdoodle.token,
      wsUrl: jdoodle.wsUrl,
      jdoodleConfig: jdoodle.jdoodleConfig,
    });
  });

  socket.on("terminal:relay-output", ({ roomId, executionId, stream, data } = {}) => {
    if (!isValidRoomId(roomId) || !roomService.getRoom(roomId)) return;
    const session = terminalManager.sessionsById.get(executionId);
    if (!session || session.roomId !== roomId || session.ownerId !== socket.id) return;
    if (typeof data !== "string" || !data) return;

    terminalManager.markRunning(executionId);
    socket.to(roomId).emit("terminal:output", {
      executionId,
      roomId,
      stream: stream === "stderr" ? "stderr" : "stdout",
      data,
    });
  });

  socket.on("terminal:relay-error", ({ roomId, executionId, message } = {}) => {
    if (!isValidRoomId(roomId) || !roomService.getRoom(roomId)) return;
    const session = terminalManager.sessionsById.get(executionId);
    if (!session || session.roomId !== roomId || session.ownerId !== socket.id) return;

    socket.to(roomId).emit("terminal:error", {
      executionId,
      roomId,
      message: typeof message === "string" ? message : "Execution error",
    });
  });

  socket.on("terminal:relay-finished", ({ roomId, executionId, exitCode, reason } = {}) => {
    if (!isValidRoomId(roomId) || !roomService.getRoom(roomId)) return;
    const session = terminalManager.sessionsById.get(executionId);
    if (!session || session.roomId !== roomId || session.ownerId !== socket.id) return;

    terminalManager.finishSession(executionId, {
      exitCode: exitCode ?? 0,
      reason: typeof reason === "string" ? reason : "completed",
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

    if (typeof input !== "string" || Buffer.byteLength(input, "utf8") > terminalManager.maxInputBytes) {
      socket.emit("terminal:error", {
        executionId: session.executionId,
        roomId,
        message: `Input exceeds ${terminalManager.maxInputBytes} bytes limit`,
      });
      return;
    }

    if (socket.id !== session.ownerId) {
      io.to(session.ownerId).emit("terminal:input-forwarded", {
        executionId: session.executionId,
        input,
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
