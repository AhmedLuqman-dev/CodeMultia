const crypto = require("crypto");

const DEFAULT_EXEC_TIMEOUT_MS = Number(process.env.EXEC_TIMEOUT_MS) || 120_000;
const DEFAULT_MAX_INPUT_BYTES = Number(process.env.MAX_INPUT_BYTES) || 4096;
const DEFAULT_MAX_CONCURRENT = Number(process.env.MAX_CONCURRENT_EXECUTIONS) || 25;

class TerminalExecutionManager {
  constructor(options = {}) {
    this.execTimeoutMs = options.execTimeoutMs || DEFAULT_EXEC_TIMEOUT_MS;
    this.maxInputBytes = options.maxInputBytes || DEFAULT_MAX_INPUT_BYTES;
    this.maxConcurrent = options.maxConcurrent || DEFAULT_MAX_CONCURRENT;

    this.sessionsById = new Map();
    this.activeByRoom = new Map();
    this.authorizedUsersByRoom = new Map();
  }

  getActiveSessionForRoom(roomId) {
    const execId = this.activeByRoom.get(roomId);
    if (!execId) return null;
    return this.sessionsById.get(execId) || null;
  }

  setUserAuthorized(roomId, targetUserId, allowed) {
    if (!this.authorizedUsersByRoom.has(roomId)) {
      this.authorizedUsersByRoom.set(roomId, new Set());
    }
    const set = this.authorizedUsersByRoom.get(roomId);
    if (allowed) {
      set.add(targetUserId);
    } else {
      set.delete(targetUserId);
    }
  }

  getAuthorizedUsers(roomId) {
    return Array.from(this.authorizedUsersByRoom.get(roomId) || []);
  }

  clearRoom(roomId) {
    const active = this.getActiveSessionForRoom(roomId);
    if (active) {
      this.stopSession(active.executionId, "room_closed");
    }
    this.authorizedUsersByRoom.delete(roomId);
  }

  canControlSession(session, userId, roomHostId) {
    if (!session || !userId) return false;
    if (session.ownerId === userId) return true;
    if (roomHostId && roomHostId === userId) return true;
    const roomAuth = this.authorizedUsersByRoom.get(session.roomId);
    return Boolean(roomAuth && roomAuth.has(userId));
  }

  startSession({ roomId, ownerId, startedBy, language, onStarted, onStopRequested, onFinished }) {
    if (this.sessionsById.size >= this.maxConcurrent) {
      return {
        ok: false,
        error: `Server busy: maximum concurrent executions (${this.maxConcurrent}) reached. Please try again shortly.`,
      };
    }

    const existing = this.getActiveSessionForRoom(roomId);
    if (existing) {
      this.stopSession(existing.executionId, "restarted");
    }

    const executionId = crypto.randomUUID();
    const session = {
      executionId,
      roomId,
      ownerId,
      startedBy,
      language,
      status: "starting",
      finished: false,
      startedAt: Date.now(),
      timeoutHandle: null,
      onStopRequested,
      onFinished,
    };

    session.timeoutHandle = setTimeout(() => {
      if (!session.finished) {
        this.stopSession(executionId, "timeout");
      }
    }, this.execTimeoutMs);

    this.sessionsById.set(executionId, session);
    this.activeByRoom.set(roomId, executionId);

    onStarted?.({
      executionId,
      roomId,
      language,
      startedBy,
      ownerId,
      startedAt: session.startedAt,
    });

    return { ok: true, session };
  }

  markRunning(executionId) {
    const session = this.sessionsById.get(executionId);
    if (session && !session.finished) {
      session.status = "running";
    }
  }

  stopSession(executionId, reason = "stopped") {
    const session = this.sessionsById.get(executionId);
    if (!session || session.finished) return false;

    session.onStopRequested?.({
      executionId: session.executionId,
      roomId: session.roomId,
      ownerId: session.ownerId,
      reason,
    });

    this.finishSession(executionId, { exitCode: null, signal: null, reason });
    return true;
  }

  finishSession(executionId, { exitCode = 0, signal = null, reason = "completed" } = {}) {
    const session = this.sessionsById.get(executionId);
    if (!session || session.finished) return false;

    session.finished = true;
    session.status = "finished";

    if (session.timeoutHandle) {
      clearTimeout(session.timeoutHandle);
      session.timeoutHandle = null;
    }

    if (this.activeByRoom.get(session.roomId) === session.executionId) {
      this.activeByRoom.delete(session.roomId);
    }
    this.sessionsById.delete(session.executionId);

    session.onFinished?.({
      executionId: session.executionId,
      roomId: session.roomId,
      exitCode,
      signal,
      reason,
      durationMs: Date.now() - session.startedAt,
    });

    return true;
  }
}

module.exports = {
  TerminalExecutionManager,
};
