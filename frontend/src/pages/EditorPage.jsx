import React, { useEffect, useState, useRef, useMemo } from "react";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import Editor from "@monaco-editor/react";
import OnlineUsersList from "../components/OnlineUsersList";
import Terminal from "../components/Terminal";
import { socket, normalizeRoomUsers } from "../utils/socket";
import { createJdoodleExecution } from "../utils/jdoodleClient";
import "../styles/EditorPage.css";

const USERNAME_KEY = "codemultia_username";

const LANGUAGES = [
  { value: "python", label: "Python" },
  { value: "cpp", label: "C++" },
  { value: "java", label: "Java" },
  { value: "c", label: "C" },
  { value: "javascript", label: "JavaScript" },
];

const EditorPage = () => {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const chatEndRef = useRef(null);
  const roomIdRef = useRef(roomId);
  const terminalRef = useRef(null);
  const activeExecutionRef = useRef(null);
  const jdoodleSessionRef = useRef(null);
  const startTimeoutRef = useRef(null);

  const [username, setUsername] = useState("");
  const [code, setCode] = useState("");
  const codeRef = useRef(code);
  codeRef.current = code;
  const [language, setLanguage] = useState("python");
  const [terminalStatus, setTerminalStatus] = useState("idle");
  const [terminalStartedBy, setTerminalStartedBy] = useState("");
  const [terminalExitInfo, setTerminalExitInfo] = useState("");
  const [executionOwnerId, setExecutionOwnerId] = useState(null);
  const [hostId, setHostId] = useState(null);
  const [authorizedUserIds, setAuthorizedUserIds] = useState([]);
  const [socketId, setSocketId] = useState(() => socket.id || null);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [copied, setCopied] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState([]);

  roomIdRef.current = roomId;

  const canInteractTerminal = useMemo(() => {
    if (!executionOwnerId || !socketId) return true;
    return (
      executionOwnerId === socketId ||
      hostId === socketId ||
      authorizedUserIds.includes(socketId)
    );
  }, [executionOwnerId, socketId, hostId, authorizedUserIds]);

  const displayUsers = useMemo(() => {
    if (onlineUsers.length > 0) return onlineUsers;
    if (!username) return [];
    return [{ id: "self", name: username }];
  }, [onlineUsers, username]);

  useEffect(() => {
    const fromState = location.state?.username;
    const fromStorage = sessionStorage.getItem(USERNAME_KEY);
    const resolved = (fromState || fromStorage || "").trim();

    if (!resolved) {
      navigate("/join", { state: { roomId }, replace: true });
      return;
    }

    setUsername(resolved);
    sessionStorage.setItem(USERNAME_KEY, resolved);
  }, [location.state, navigate, roomId]);

  useEffect(() => {
    if (!roomId || !username) return;

    const onRoomUsers = (users) => {
      setOnlineUsers(normalizeRoomUsers(users));
    };
    const onLoadCode = (loadedCode) => setCode(loadedCode);
    const onCodeChange = (newCode) => setCode(newCode);
    const onLanguageChange = (lang) => setLanguage(lang);
    const onReceiveChat = ({ user, message }) =>
      setChatMessages((prev) => [...prev, { user, message }]);
    const onRoomHost = ({ hostId: newHostId }) => {
      setHostId(newHostId || null);
    };
    const onAuthorizedUsers = (ids) => {
      setAuthorizedUserIds(Array.isArray(ids) ? ids : []);
    };
    const clearStartTimeout = () => {
      if (startTimeoutRef.current) {
        clearTimeout(startTimeoutRef.current);
        startTimeoutRef.current = null;
      }
    };

    const onTerminalStarted = ({ executionId, language: lang, startedBy, ownerId }) => {
      clearStartTimeout();
      console.debug("[Terminal] Received terminal:started", { executionId, lang, startedBy });
      activeExecutionRef.current = { executionId, ownerId };
      setExecutionOwnerId(ownerId || null);
      setTerminalStatus("running");
      setTerminalStartedBy(startedBy || "");
      setTerminalExitInfo("");
      setIsRunning(true);
      terminalRef.current?.resetPrompt();
      terminalRef.current?.writeSystemLine(
        `\n--- Running ${lang} (started by ${startedBy}) ---`,
        "cyan"
      );
      if (ownerId && ownerId === socket.id) {
        terminalRef.current?.focus();
      }
    };
    const onTerminalOutput = ({ executionId, stream, data }) => {
      console.debug("[Terminal] Received terminal:output", {
        executionId,
        stream,
        bytes: data?.length || 0,
      });
      terminalRef.current?.writeOutput(data, stream);
    };
    const onTerminalError = ({ executionId, message }) => {
      clearStartTimeout();
      terminalRef.current?.writeSystemLine(`[Error] ${message}`, "error");
      if (!executionId || activeExecutionRef.current?.executionId === executionId) {
        setIsRunning(false);
        setTerminalStatus("error");
      }
    };
    const onTerminalFinished = ({ executionId, exitCode, reason, durationMs }) => {
      clearStartTimeout();
      if (jdoodleSessionRef.current?.executionId === executionId) {
        jdoodleSessionRef.current = null;
      }
      if (activeExecutionRef.current?.executionId === executionId) {
        activeExecutionRef.current = null;
        setIsRunning(false);
        const isStopped =
          reason === "stopped_by_user" ||
          reason === "restarted" ||
          reason === "owner_left" ||
          reason === "room_closed";
        const isErr =
          reason === "compile_error" ||
          reason === "spawn_error" ||
          reason === "timeout" ||
          reason === "connection_error" ||
          reason === "disconnected" ||
          reason === "error";
        setTerminalStatus(isStopped ? "stopped" : isErr ? "error" : "finished");
        setTerminalExitInfo(`exit ${exitCode ?? "null"} (${durationMs}ms)`);
      }
      terminalRef.current?.writeSystemLine(
        `\n--- Process ${reason} (exit code: ${exitCode ?? "null"}, ${durationMs}ms) ---`,
        reason === "completed" ? "dim" : "error"
      );
    };
    const onJdoodleSession = ({ executionId, token, wsUrl, jdoodleConfig }) => {
      clearStartTimeout();
      if (jdoodleSessionRef.current) {
        jdoodleSessionRef.current.stop("restarted");
        jdoodleSessionRef.current = null;
      }

      const runner = createJdoodleExecution({
        wsUrl,
        token,
        code: codeRef.current,
        jdoodleConfig,
        onRunning: () => {
          setTerminalStatus("running");
          terminalRef.current?.focus();
        },
        onOutput: (data) => {
          terminalRef.current?.writeOutput(data, "stdout");
          socket.emit("terminal:relay-output", {
            roomId: roomIdRef.current,
            executionId,
            stream: "stdout",
            data,
          });
        },
        onError: (message) => {
          terminalRef.current?.writeSystemLine(`[Error] ${message}`, "error");
          socket.emit("terminal:relay-error", {
            roomId: roomIdRef.current,
            executionId,
            message,
          });
        },
        onFinished: ({ exitCode, reason }) => {
          if (jdoodleSessionRef.current?.executionId === executionId) {
            jdoodleSessionRef.current = null;
          }
          socket.emit("terminal:relay-finished", {
            roomId: roomIdRef.current,
            executionId,
            exitCode,
            reason,
          });
        },
      });

      jdoodleSessionRef.current = { executionId, ...runner };
    };
    const onInputForwarded = ({ executionId, input }) => {
      if (jdoodleSessionRef.current?.executionId === executionId) {
        jdoodleSessionRef.current.sendInput(input);
      }
    };
    const onStopRequested = ({ executionId, reason }) => {
      if (jdoodleSessionRef.current?.executionId === executionId) {
        const current = jdoodleSessionRef.current;
        jdoodleSessionRef.current = null;
        current.stop(reason || "stopped_by_user");
      }
    };
    const onDisconnect = () => {
      clearStartTimeout();
      if (jdoodleSessionRef.current) {
        jdoodleSessionRef.current.stop("disconnected");
        jdoodleSessionRef.current = null;
      }
      if (activeExecutionRef.current) {
        activeExecutionRef.current = null;
      }
      setIsRunning(false);
    };
    const onRoomClosed = () => {
      alert("The host has left. This room is now closed.");
      navigate("/");
    };

    socket.on("room-users", onRoomUsers);
    socket.on("load-code", onLoadCode);
    socket.on("code-change", onCodeChange);
    socket.on("language-change", onLanguageChange);
    socket.on("receive-chat", onReceiveChat);
    socket.on("room-host", onRoomHost);
    socket.on("terminal:authorized-users", onAuthorizedUsers);
    socket.on("terminal:started", onTerminalStarted);
    socket.on("terminal:jdoodle-session", onJdoodleSession);
    socket.on("terminal:input-forwarded", onInputForwarded);
    socket.on("terminal:stop-requested", onStopRequested);
    socket.on("terminal:output", onTerminalOutput);
    socket.on("terminal:error", onTerminalError);
    socket.on("terminal:finished", onTerminalFinished);
    socket.on("disconnect", onDisconnect);
    socket.on("room-closed", onRoomClosed);
    console.debug("[Terminal] Socket listeners registered", { roomId });

    const joinRoom = () => {
      setSocketId(socket.id || null);
      socket.emit("join", { roomId, username }, (users) => {
        setOnlineUsers(normalizeRoomUsers(users));
      });
    };

    if (socket.connected) {
      joinRoom();
    } else {
      socket.on("connect", joinRoom);
    }

    return () => {
      clearStartTimeout();
      socket.off("connect", joinRoom);
      socket.off("disconnect", onDisconnect);
      socket.off("room-users", onRoomUsers);
      socket.off("load-code", onLoadCode);
      socket.off("code-change", onCodeChange);
      socket.off("language-change", onLanguageChange);
      socket.off("receive-chat", onReceiveChat);
      socket.off("room-host", onRoomHost);
      socket.off("terminal:authorized-users", onAuthorizedUsers);
      if (jdoodleSessionRef.current) {
        jdoodleSessionRef.current.stop("owner_left");
        jdoodleSessionRef.current = null;
      }
      socket.off("terminal:started", onTerminalStarted);
      socket.off("terminal:jdoodle-session", onJdoodleSession);
      socket.off("terminal:input-forwarded", onInputForwarded);
      socket.off("terminal:stop-requested", onStopRequested);
      socket.off("terminal:output", onTerminalOutput);
      socket.off("terminal:error", onTerminalError);
      socket.off("terminal:finished", onTerminalFinished);
      socket.off("room-closed", onRoomClosed);
      socket.emit("user-left", { roomId: roomIdRef.current });
    };
  }, [roomId, username, navigate]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages]);

  const handleEditorChange = (value) => {
    setCode(value ?? "");
    socket.emit("code-change", { roomId, code: value ?? "" });
  };

  const handleLanguageChange = (e) => {
    const newLang = e.target.value;
    setLanguage(newLang);
    socket.emit("language-change", { roomId, language: newLang });
  };

  const handleChatSubmit = (e) => {
    e.preventDefault();
    if (chatInput.trim() === "") return;
    const message = chatInput.trim();
    socket.emit("send-chat", { roomId, user: username, message });
    setChatMessages((prev) => [...prev, { user: "You", message, isSelf: true }]);
    setChatInput("");
  };

  const handleCopyRoomId = async () => {
    try {
      await navigator.clipboard.writeText(roomId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleRunCode = () => {
    if (!socket.connected) {
      setIsRunning(false);
      setTerminalStatus("error");
      terminalRef.current?.writeSystemLine(
        "[Error] Not connected to backend server. Please check your connection.",
        "error"
      );
      return;
    }

    setIsRunning(true);
    setTerminalStatus("starting");
    setTerminalExitInfo("");
    if (startTimeoutRef.current) {
      clearTimeout(startTimeoutRef.current);
    }
    startTimeoutRef.current = setTimeout(() => {
      startTimeoutRef.current = null;
      setIsRunning(false);
      setTerminalStatus("error");
      terminalRef.current?.writeSystemLine(
        "[Error] Terminal server did not respond. Ensure the updated backend is running and VITE_BACKEND_URL is configured.",
        "error"
      );
    }, 5000);

    console.debug("[Terminal] Emitting terminal:start", { roomId, language });
    socket.emit("terminal:start", { roomId, code, language });
  };

  const handleStopCode = () => {
    const execId = activeExecutionRef.current?.executionId;
    if (jdoodleSessionRef.current?.executionId === execId) {
      const current = jdoodleSessionRef.current;
      jdoodleSessionRef.current = null;
      current.stop("stopped_by_user");
    }
    socket.emit("terminal:stop", {
      roomId,
      executionId: execId,
    });
  };

  const handleSendTerminalInput = (input) => {
    const execId = activeExecutionRef.current?.executionId;
    if (jdoodleSessionRef.current?.executionId === execId) {
      jdoodleSessionRef.current.sendInput(input);
      return;
    }
    socket.emit("terminal:input", {
      roomId,
      executionId: execId,
      input,
    });
  };

  const handleClearTerminal = () => {
    setTerminalExitInfo("");
    if (!isRunning) {
      setTerminalStatus("idle");
      setTerminalStartedBy("");
    }
  };

  const handleLeaveRoom = () => {
    if (window.confirm("Are you sure you want to leave the room?")) {
      socket.emit("leave-room", { roomId });
      navigate("/");
    }
  };

  if (!username) {
    return null;
  }

  return (
    <div className="editor-page">
      <div className="editor-layout">
        <main className="editor-main">
          <header className="editor-toolbar">
            <div className="editor-toolbar-left">
              <span className="editor-live-dot" title="Connected" />
              <div className="editor-room-block">
                <span className="editor-room-label">Room</span>
                <code className="editor-room-id">{roomId}</code>
              </div>
            </div>
            <div className="editor-toolbar-right">
              <select
                className="editor-lang-select"
                onChange={handleLanguageChange}
                value={language}
                aria-label="Programming language"
              >
                {LANGUAGES.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="editor-run-btn"
                onClick={handleRunCode}
                disabled={isRunning}
              >
                {isRunning ? "Running…" : "Run"}
              </button>
            </div>
          </header>

          <div className="editor-monaco-wrap">
            <Editor
              height="100%"
              language={language}
              value={code}
              onChange={handleEditorChange}
              theme="vs-dark"
              options={{
                fontSize: 14,
                minimap: { enabled: false },
                scrollBeyondLastLine: false,
                padding: { top: 12 },
              }}
            />
          </div>

          <Terminal
            ref={terminalRef}
            status={terminalStatus}
            startedBy={terminalStartedBy}
            exitInfo={terminalExitInfo}
            canInteract={canInteractTerminal}
            onSendInput={handleSendTerminalInput}
            onStop={handleStopCode}
            onClear={handleClearTerminal}
          />
        </main>

        <aside className="editor-sidebar">
          <section className="editor-panel editor-panel-users">
            <OnlineUsersList users={displayUsers} currentUsername={username} />
          </section>

          <section className="editor-panel">
            <h3 className="editor-panel-title">Session</h3>
            <p className="editor-session-name">
              Signed in as <strong>{username}</strong>
            </p>
            <div className="editor-room-row">
              <code className="editor-room-id-sm">{roomId}</code>
              <button
                type="button"
                className="editor-copy-btn"
                onClick={handleCopyRoomId}
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <button
              type="button"
              className="editor-leave-btn"
              onClick={handleLeaveRoom}
            >
              Leave Room
            </button>
          </section>

          <section className="editor-panel editor-chat-panel">
            <h3 className="editor-panel-title">Live chat</h3>
            <div className="editor-chat-messages">
              {chatMessages.length === 0 ? (
                <p className="editor-chat-empty">No messages yet. Say hello.</p>
              ) : (
                chatMessages.map((msg, i) => (
                  <div
                    key={i}
                    className={`editor-chat-bubble${msg.isSelf ? " is-self" : ""}`}
                  >
                    <span className="editor-chat-user">{msg.user}</span>
                    <span className="editor-chat-text">{msg.message}</span>
                  </div>
                ))
              )}
              <div ref={chatEndRef} />
            </div>
            <form className="editor-chat-form" onSubmit={handleChatSubmit}>
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Type a message…"
                className="editor-chat-input"
              />
              <button type="submit" className="editor-chat-send">
                Send
              </button>
            </form>
          </section>
        </aside>
      </div>
    </div>
  );
};

export default EditorPage;
