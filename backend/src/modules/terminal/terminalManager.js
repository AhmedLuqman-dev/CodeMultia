const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const {
  IS_WINDOWS,
  WORKSPACE_ROOT,
  EXEC_UID,
  EXEC_GID,
  HAS_PRLIMIT,
  HAS_UNSHARE,
  buildSafeEnv,
  getLanguageSpec,
  wrapWithOsLimits,
  killProcessTree,
  removeWorkspace,
} = require("./terminalUtils");

const DEFAULT_EXEC_TIMEOUT_MS = Number(process.env.EXEC_TIMEOUT_MS) || 60_000;
const DEFAULT_COMPILE_TIMEOUT_MS = Number(process.env.COMPILE_TIMEOUT_MS) || 15_000;
const DEFAULT_MAX_OUTPUT_BYTES = Number(process.env.MAX_OUTPUT_BYTES) || 256 * 1024;
const DEFAULT_MAX_INPUT_BYTES = Number(process.env.MAX_INPUT_BYTES) || 4096;
const DEFAULT_MAX_CONCURRENT = Number(process.env.MAX_CONCURRENT_EXECUTIONS) || 10;

class TerminalExecutionManager {
  constructor(options = {}) {
    this.execTimeoutMs = options.execTimeoutMs || DEFAULT_EXEC_TIMEOUT_MS;
    this.compileTimeoutMs = options.compileTimeoutMs || DEFAULT_COMPILE_TIMEOUT_MS;
    this.maxOutputBytes = options.maxOutputBytes || DEFAULT_MAX_OUTPUT_BYTES;
    this.maxInputBytes = options.maxInputBytes || DEFAULT_MAX_INPUT_BYTES;
    this.maxConcurrent = options.maxConcurrent || DEFAULT_MAX_CONCURRENT;

    this.sessionsById = new Map();
    this.activeByRoom = new Map();
    this.authorizedUsersByRoom = new Map();

    fs.mkdirSync(WORKSPACE_ROOT, { recursive: true, mode: 0o755 });
  }

  getSecurityCapabilities() {
    return {
      platform: process.platform,
      hasDedicatedExecUser: EXEC_UID !== undefined,
      hasPrlimit: HAS_PRLIMIT,
      hasNetworkUnshare: HAS_UNSHARE,
      execTimeoutMs: this.execTimeoutMs,
      maxOutputBytes: this.maxOutputBytes,
      maxConcurrent: this.maxConcurrent,
    };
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

  startExecution({
    roomId,
    ownerId,
    startedBy,
    language,
    code,
    onStarted,
    onOutput,
    onError,
    onFinished,
  }) {
    if (this.sessionsById.size >= this.maxConcurrent) {
      onError?.({
        executionId: null,
        roomId,
        message: `Server busy: maximum concurrent executions (${this.maxConcurrent}) reached. Please try again shortly.`,
      });
      return null;
    }

    const existing = this.getActiveSessionForRoom(roomId);
    if (existing) {
      this.stopSession(existing.executionId, "restarted");
    }

    const executionId = crypto.randomUUID();
    const workspaceDir = path.join(WORKSPACE_ROOT, executionId);
    console.debug("[Terminal] Execution ID created", { executionId, roomId, language });

    let spec;
    try {
      spec = getLanguageSpec(language, code, workspaceDir);
    } catch (err) {
      onError?.({ executionId, roomId, message: err.message });
      return null;
    }

    try {
      fs.mkdirSync(workspaceDir, { recursive: true, mode: 0o700 });
      const filePath = path.join(workspaceDir, spec.sourceFile);
      fs.writeFileSync(filePath, code, { encoding: "utf8", mode: 0o600 });

      if (!IS_WINDOWS && EXEC_UID !== undefined) {
        const gid = EXEC_GID !== undefined ? EXEC_GID : EXEC_UID;
        fs.chownSync(workspaceDir, EXEC_UID, gid);
        fs.chownSync(filePath, EXEC_UID, gid);
      }
    } catch (err) {
      removeWorkspace(workspaceDir);
      onError?.({
        executionId,
        roomId,
        message: `Failed to prepare workspace: ${err.message}`,
      });
      return null;
    }

    const session = {
      executionId,
      roomId,
      ownerId,
      startedBy,
      language,
      workspaceDir,
      child: null,
      status: "starting",
      totalOutputBytes: 0,
      finished: false,
      stopReason: null,
      startedAt: Date.now(),
      timeoutHandle: null,
      onOutput,
      onError,
      onFinished,
    };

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

    const env = buildSafeEnv(workspaceDir);

    if (spec.compile) {
      this.#runCompileStep(session, spec, env);
    } else {
      this.#runProgramStep(session, spec, env);
    }

    return session;
  }

  #spawnOptions(workspaceDir, env) {
    const opts = {
      cwd: workspaceDir,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    };

    if (!IS_WINDOWS) {
      opts.detached = true;
      if (EXEC_UID !== undefined) {
        opts.uid = EXEC_UID;
        if (EXEC_GID !== undefined) opts.gid = EXEC_GID;
      }
    }

    return opts;
  }

  #runCompileStep(session, spec, env) {
    if (session.finished) return;
    session.status = "compiling";

    const wrapped = wrapWithOsLimits(spec.compile.cmd, spec.compile.args, {
      needsHighVirtualMem: true,
    });

    const child = spawn(wrapped.cmd, wrapped.args, this.#spawnOptions(session.workspaceDir, env));
    session.child = child;

    const compileTimer = setTimeout(() => {
      if (!session.finished) {
        session.stopReason = "compile_timeout";
        killProcessTree(child);
      }
    }, this.compileTimeoutMs);
    session.timeoutHandle = compileTimer;

    child.stdout.on("data", (chunk) => this.#handleOutput(session, "stdout", chunk));
    child.stderr.on("data", (chunk) => this.#handleOutput(session, "stderr", chunk));

    child.on("error", (err) => {
      clearTimeout(compileTimer);
      session.timeoutHandle = null;
      const hint =
        err.code === "ENOENT"
          ? `Compiler "${spec.compile.cmd}" is not installed or not in PATH on the execution server.`
          : err.message;
      this.#finishSession(session, { exitCode: -1, signal: null, reason: "spawn_error", errorMessage: hint });
    });

    child.on("close", (code, signal) => {
      clearTimeout(compileTimer);
      session.timeoutHandle = null;
      if (session.finished) return;

      if (session.stopReason) {
        this.#finishSession(session, {
          exitCode: code,
          signal,
          reason: session.stopReason,
        });
        return;
      }

      if (code !== 0) {
        this.#finishSession(session, {
          exitCode: code,
          signal,
          reason: "compile_error",
        });
        return;
      }

      this.#runProgramStep(session, spec, env);
    });
  }

  #runProgramStep(session, spec, env) {
    if (session.finished) return;
    session.status = "running";

    const wrapped = wrapWithOsLimits(spec.run.cmd, spec.run.args, {
      needsHighVirtualMem: spec.needsHighVirtualMem,
      useStdbuf: spec.useStdbuf,
    });

    const child = spawn(wrapped.cmd, wrapped.args, this.#spawnOptions(session.workspaceDir, env));
    session.child = child;
    console.debug("[Terminal] Process spawned", {
      executionId: session.executionId,
      language: session.language,
      cmd: wrapped.cmd,
      pid: child.pid,
    });

    const execTimer = setTimeout(() => {
      if (!session.finished) {
        session.stopReason = "timeout";
        killProcessTree(child);
      }
    }, this.execTimeoutMs);
    session.timeoutHandle = execTimer;

    child.stdout.on("data", (chunk) => {
      console.debug("[Terminal] stdout data received", {
        executionId: session.executionId,
        bytes: chunk.length,
      });
      this.#handleOutput(session, "stdout", chunk);
    });
    child.stderr.on("data", (chunk) => {
      console.debug("[Terminal] stderr data received", {
        executionId: session.executionId,
        bytes: chunk.length,
      });
      this.#handleOutput(session, "stderr", chunk);
    });

    child.stdin.on("error", () => {
      // Ignore EPIPE when writing to an already-exited process
    });

    child.on("error", (err) => {
      clearTimeout(execTimer);
      session.timeoutHandle = null;
      const hint =
        err.code === "ENOENT"
          ? `Runtime "${spec.run.cmd}" is not installed or not in PATH on the execution server.`
          : err.message;
      this.#finishSession(session, { exitCode: -1, signal: null, reason: "spawn_error", errorMessage: hint });
    });

    child.on("close", (code, signal) => {
      clearTimeout(execTimer);
      session.timeoutHandle = null;
      if (session.finished) return;

      const reason = session.stopReason || (code === 0 ? "completed" : "exited");
      this.#finishSession(session, { exitCode: code, signal, reason });
    });
  }

  #handleOutput(session, stream, chunk) {
    if (session.finished) return;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    const remaining = this.maxOutputBytes - session.totalOutputBytes;

    if (remaining <= 0) {
      session.stopReason = "output_limit";
      killProcessTree(session.child);
      return;
    }

    const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
    session.totalOutputBytes += slice.length;

    session.onOutput?.({
      executionId: session.executionId,
      roomId: session.roomId,
      stream,
      data: slice.toString("utf8"),
    });

    if (buf.length > remaining) {
      session.stopReason = "output_limit";
      killProcessTree(session.child);
    }
  }

  sendInput(executionId, input) {
    const session = this.sessionsById.get(executionId);
    if (!session || session.finished || session.status !== "running") {
      return { ok: false, error: "No active running process for this execution" };
    }
    if (!session.child || !session.child.stdin || session.child.stdin.destroyed) {
      return { ok: false, error: "Process stdin is closed" };
    }

    const text = typeof input === "string" ? input : "";
    if (Buffer.byteLength(text, "utf8") > this.maxInputBytes) {
      return { ok: false, error: `Input exceeds ${this.maxInputBytes} bytes limit` };
    }

    try {
      session.child.stdin.write(text, "utf8");
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  stopSession(executionId, reason = "stopped") {
    const session = this.sessionsById.get(executionId);
    if (!session || session.finished) return false;

    session.stopReason = reason;
    if (session.child) {
      killProcessTree(session.child);
    } else {
      this.#finishSession(session, { exitCode: null, signal: "SIGKILL", reason });
    }
    return true;
  }

  #finishSession(session, { exitCode, signal, reason, errorMessage }) {
    if (session.finished) return;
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

    if (errorMessage) {
      session.onError?.({
        executionId: session.executionId,
        roomId: session.roomId,
        message: errorMessage,
      });
    }

    session.onFinished?.({
      executionId: session.executionId,
      roomId: session.roomId,
      exitCode,
      signal,
      reason,
      durationMs: Date.now() - session.startedAt,
    });

    removeWorkspace(session.workspaceDir);
  }
}

module.exports = {
  TerminalExecutionManager,
};
