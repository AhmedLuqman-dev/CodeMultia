const JDOODLE_EXECUTE_DEST = "/app/execute-ws-api-token";
const JDOODLE_OUTPUT_SUB = "/user/queue/execute-i";

export function createJdoodleExecution({
  wsUrl,
  token,
  code,
  jdoodleConfig,
  onRunning,
  onOutput,
  onError,
  onFinished,
}) {
  if (typeof window.SockJS !== "function" || !window.webstomp) {
    onError?.(" WebSocket client libraries failed to load. Please refresh and try again.");
    onFinished?.({ exitCode: -1, reason: "connection_error" });
    return {
      sendInput: () => false,
      stop: () => { },
    };
  }

  let finished = false;
  let connected = false;
  let sock = null;
  let client = null;

  const cleanup = () => {
    try {
      if (client && connected) {
        client.disconnect();
      }
    } catch {
      // Ignore disconnect errors
    }
    try {
      if (sock) {
        sock.close();
      }
    } catch {
      // Ignore close errors
    }
  };

  const finishOnce = (payload) => {
    if (finished) return;
    finished = true;
    cleanup();
    onFinished?.(payload);
  };

  try {
    sock = new window.SockJS(wsUrl);
    client = window.webstomp.over(sock, { heartbeat: false });
    client.debug = () => { };
  } catch (err) {
    onError?.(err?.message || "Failed to initialize WebSocket connection.");
    finishOnce({ exitCode: -1, reason: "connection_error" });
    return {
      sendInput: () => false,
      stop: () => { },
    };
  }

  sock.onclose = () => {
    if (!finished) {
      onError?.("Connection to JDoodle closed unexpectedly.");
      finishOnce({ exitCode: null, reason: "disconnected" });
    }
  };

  client.connect(
    {},
    () => {
      if (finished) {
        cleanup();
        return;
      }
      connected = true;

      client.subscribe(JDOODLE_OUTPUT_SUB, (message) => {
        if (finished) return;
        const status = Number(message?.headers?.statusCode);

        if (status === 201) {
          onRunning?.();
          return;
        }
        if (status === 204) {
          finishOnce({ exitCode: 0, reason: "completed" });
          return;
        }
        if (status === 400) {
          onError?.("Bad Request: Invalid script or language configuration.");
          finishOnce({ exitCode: 1, reason: "error" });
          return;
        }
        if (status === 401) {
          onError?.("Unauthorized: token expired or invalid API credentials.");
          finishOnce({ exitCode: 1, reason: "error" });
          return;
        }
        if (status === 429) {
          onError?.(" API rate limit or daily credit limit exceeded.");
          finishOnce({ exitCode: 1, reason: "error" });
          return;
        }
        if (status >= 500) {
          onError?.(" execution service returned a server error.");
          finishOnce({ exitCode: 1, reason: "error" });
          return;
        }

        if (typeof message?.body === "string" && message.body.length > 0) {
          onOutput?.(message.body);
        }
      });

      client.send(
        JDOODLE_EXECUTE_DEST,
        JSON.stringify({
          script: code,
          language: jdoodleConfig.language,
          versionIndex: jdoodleConfig.versionIndex,
        }),
        {
          message_type: "execute",
          token,
        }
      );
    },
    (err) => {
      if (!finished) {
        const msg =
          typeof err === "string"
            ? err
            : err?.headers?.message || err?.message || "Failed to connect to WebSocket.";
        onError?.(msg);
        finishOnce({ exitCode: -1, reason: "connection_error" });
      }
    }
  );

  return {
    sendInput(input) {
      if (finished || !connected || !client) return false;
      try {
        client.send(JDOODLE_EXECUTE_DEST, input, {
          message_type: "input",
          token,
        });
        return true;
      } catch (err) {
        onError?.(err?.message || "Failed to send input to JDoodle.");
        return false;
      }
    },
    stop(reason = "stopped_by_user") {
      finishOnce({ exitCode: null, reason });
    },
  };
}
