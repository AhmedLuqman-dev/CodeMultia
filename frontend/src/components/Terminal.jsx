import React, { useEffect, useImperativeHandle, useRef, forwardRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import "../styles/Terminal.css";

const ANSI_RED = "\x1b[31m";
const ANSI_CYAN = "\x1b[36m";
const ANSI_DIM = "\x1b[90m";
const ANSI_RESET = "\x1b[0m";

const STATUS_LABELS = {
  idle: "Idle",
  starting: "Starting",
  running: "Running",
  finished: "Finished",
  stopped: "Stopped",
  error: "Error",
};

const Terminal = forwardRef(function Terminal(
  {
    status = "idle",
    startedBy = "",
    exitInfo = "",
    canInteract = true,
    onSendInput,
    onStop,
    onClear,
  },
  ref
) {
  const containerRef = useRef(null);
  const termRef = useRef(null);
  const fitAddonRef = useRef(null);
  const inputBufferRef = useRef("");

  const statusRef = useRef(status);
  const canInteractRef = useRef(canInteract);
  const onSendInputRef = useRef(onSendInput);
  const onStopRef = useRef(onStop);

  statusRef.current = status;
  canInteractRef.current = canInteract;
  onSendInputRef.current = onSendInput;
  onStopRef.current = onStop;

  useImperativeHandle(ref, () => ({
    writeOutput(data, stream = "stdout") {
      const term = termRef.current;
      if (!term || !data) return;
      if (stream === "stderr") {
        term.write(`${ANSI_RED}${data}${ANSI_RESET}`);
      } else if (stream === "system") {
        term.write(`${ANSI_CYAN}${data}${ANSI_RESET}`);
      } else {
        term.write(data);
      }
    },
    writeSystemLine(message, tone = "dim") {
      const term = termRef.current;
      if (!term || !message) return;
      const color = tone === "error" ? ANSI_RED : tone === "cyan" ? ANSI_CYAN : ANSI_DIM;
      term.writeln(`${color}${message}${ANSI_RESET}`);
    },
    clear() {
      inputBufferRef.current = "";
      termRef.current?.clear();
    },
    resetPrompt() {
      inputBufferRef.current = "";
    },
    focus() {
      termRef.current?.focus();
    },
  }));

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    console.debug("[Terminal] Component mounted");

    const term = new XTerm({
      convertEol: true,
      cursorBlink: true,
      cursorStyle: "bar",
      fontSize: 13.5,
      lineHeight: 1.35,
      fontFamily: '"Cascadia Code", "Fira Code", Consolas, Monaco, monospace',
      scrollback: 2000,
      theme: {
        background: "#060c11",
        foreground: "#e6edf3",
        cursor: "#00d9ff",
        cursorAccent: "#060c11",
        selectionBackground: "rgba(0, 217, 255, 0.25)",
        red: "#ff6b6b",
        green: "#28c840",
        yellow: "#f5c542",
        cyan: "#00d9ff",
      },
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(el);
    try {
      fitAddon.fit();
    } catch {
      // Initial layout may settle on next frame
    }
    requestAnimationFrame(() => {
      try {
        fitAddon.fit();
      } catch {
        // Ignore if unmounted before frame
      }
    });

    term.writeln(`${ANSI_DIM}Terminal ready. Click Run to start.${ANSI_RESET}`);
    console.debug("[Terminal] xterm initialized");

    const dataDisposable = term.onData((data) => {
      if (statusRef.current !== "running" || !canInteractRef.current) {
        return;
      }

      for (let i = 0; i < data.length; i += 1) {
        const ch = data[i];
        const code = ch.charCodeAt(0);

        if (ch === "\r" || ch === "\n") {
          if (ch === "\n" && i > 0 && data[i - 1] === "\r") {
            continue;
          }
          term.write("\r\n");
          const line = inputBufferRef.current;
          inputBufferRef.current = "";
          onSendInputRef.current?.(`${line}\n`);
        } else if (ch === "\x7f" || ch === "\b") {
          if (inputBufferRef.current.length > 0) {
            inputBufferRef.current = inputBufferRef.current.slice(0, -1);
            term.write("\b \b");
          }
        } else if (ch === "\x03") {
          term.write("^C\r\n");
          inputBufferRef.current = "";
          onStopRef.current?.();
        } else if (ch === "\x1b") {
          // Ignore ANSI escape sequences such as arrow keys during line input
          break;
        } else if (code >= 32) {
          inputBufferRef.current += ch;
          term.write(ch);
        }
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      try {
        fitAddon.fit();
      } catch {
        // Ignore resize errors during unmount
      }
    });
    resizeObserver.observe(el);

    termRef.current = term;
    fitAddonRef.current = fitAddon;

    return () => {
      resizeObserver.disconnect();
      dataDisposable.dispose();
      term.dispose();
      termRef.current = null;
      fitAddonRef.current = null;
    };
  }, []);

  const handleClearClick = () => {
    inputBufferRef.current = "";
    termRef.current?.clear();
    onClear?.();
  };

  return (
    <div className="terminal-panel">
      <div className="terminal-header">
        <div className="terminal-title-group">
          <span className="terminal-title">Terminal</span>
          <span className={`terminal-status-badge is-${status}`}>
            <span className="terminal-status-dot" aria-hidden="true" />
            {STATUS_LABELS[status] || status}
          </span>
          {startedBy && (
            <span className="terminal-meta">· by {startedBy}</span>
          )}
          {exitInfo && status !== "running" && (
            <span className="terminal-meta">· {exitInfo}</span>
          )}
          {status === "running" && !canInteract && (
            <span className="terminal-readonly">Read-only</span>
          )}
        </div>

        <div className="terminal-actions">
          {status === "running" && canInteract && (
            <button
              type="button"
              className="terminal-action-btn terminal-stop-btn"
              onClick={onStop}
              title="Stop execution (Ctrl+C)"
            >
              Stop
            </button>
          )}
          <button
            type="button"
            className="terminal-action-btn terminal-clear-btn"
            onClick={handleClearClick}
            title="Clear terminal"
          >
            Clear
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        className="terminal-body"
        onClick={() => termRef.current?.focus()}
      />
    </div>
  );
});

export default Terminal;
