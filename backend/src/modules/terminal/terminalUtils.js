const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const IS_WINDOWS = process.platform === "win32";
const IS_LINUX = process.platform === "linux";

const EXEC_CPU_SECONDS = Number(process.env.EXEC_CPU_SECONDS) || 30;
const EXEC_MEMORY_MB = Number(process.env.EXEC_MEMORY_MB) || 256;
const EXEC_MAX_PROCS = Number(process.env.EXEC_MAX_PROCS) || 32;
const EXEC_MAX_FILE_SIZE_MB = Number(process.env.EXEC_MAX_FILE_SIZE_MB) || 10;
const EXEC_UNSHARE_NET = process.env.EXEC_UNSHARE_NET === "true";

const WORKSPACE_ROOT = process.env.EXEC_WORK_DIR || path.join(os.tmpdir(), "codemultia-exec");

function parseOptionalInt(val) {
  if (val === undefined || val === null || val === "") return undefined;
  const n = Number(val);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

const EXEC_UID = parseOptionalInt(process.env.EXEC_UID);
const EXEC_GID = parseOptionalInt(process.env.EXEC_GID);

function commandExists(cmd) {
  const checker = IS_WINDOWS ? "where" : "which";
  const res = spawnSync(checker, [cmd], { stdio: "ignore" });
  return res.status === 0;
}

function resolvePythonBin() {
  if (process.env.PYTHON_BIN) return process.env.PYTHON_BIN;
  if (!IS_WINDOWS && commandExists("python3")) return "python3";
  if (commandExists("python")) return "python";
  return IS_WINDOWS ? "python" : "python3";
}

const HAS_PRLIMIT = IS_LINUX && commandExists("prlimit");
const HAS_STDBUF = IS_LINUX && commandExists("stdbuf");
const HAS_UNSHARE = IS_LINUX && EXEC_UNSHARE_NET && commandExists("unshare");

function buildSafeEnv(workspaceDir) {
  const env = {
    PATH: process.env.PATH || "",
    HOME: workspaceDir,
    TMPDIR: workspaceDir,
    TEMP: workspaceDir,
    TMP: workspaceDir,
    LANG: "C.UTF-8",
    PYTHONUNBUFFERED: "1",
    PYTHONDONTWRITEBYTECODE: "1",
  };

  if (IS_WINDOWS) {
    if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
    if (process.env.ComSpec) env.ComSpec = process.env.ComSpec;
    if (process.env.PATHEXT) env.PATHEXT = process.env.PATHEXT;
  }

  return env;
}

function detectJavaClassName(code) {
  const match = code.match(/\bpublic\s+class\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
  return match ? match[1] : "Main";
}

function getLanguageSpec(language, code, workspaceDir) {
  switch (language) {
    case "python": {
      const file = "main.py";
      return {
        sourceFile: file,
        compile: null,
        run: { cmd: resolvePythonBin(), args: ["-u", file] },
        needsHighVirtualMem: false,
      };
    }
    case "javascript": {
      const file = "main.js";
      return {
        sourceFile: file,
        compile: null,
        run: { cmd: process.execPath, args: ["--max-old-space-size=128", file] },
        needsHighVirtualMem: true,
      };
    }
    case "java": {
      const className = detectJavaClassName(code);
      const file = `${className}.java`;
      return {
        sourceFile: file,
        compile: { cmd: "javac", args: [file] },
        run: { cmd: "java", args: ["-Xmx128m", "-cp", workspaceDir, className] },
        needsHighVirtualMem: true,
      };
    }
    case "c": {
      const file = "main.c";
      const outName = IS_WINDOWS ? "main.exe" : "main";
      const outPath = path.join(workspaceDir, outName);
      return {
        sourceFile: file,
        compile: { cmd: "gcc", args: [file, "-O2", "-o", outPath] },
        run: { cmd: outPath, args: [] },
        needsHighVirtualMem: false,
        useStdbuf: true,
      };
    }
    case "cpp": {
      const file = "main.cpp";
      const outName = IS_WINDOWS ? "main.exe" : "main";
      const outPath = path.join(workspaceDir, outName);
      return {
        sourceFile: file,
        compile: { cmd: "g++", args: [file, "-O2", "-std=c++17", "-o", outPath] },
        run: { cmd: outPath, args: [] },
        needsHighVirtualMem: false,
        useStdbuf: true,
      };
    }
    default:
      throw new Error(`Unsupported language: ${language}`);
  }
}

function wrapWithOsLimits(cmd, args, { needsHighVirtualMem = false, useStdbuf = false } = {}) {
  let finalCmd = cmd;
  let finalArgs = [...args];

  if (useStdbuf && HAS_STDBUF) {
    finalArgs = ["-o0", "-e0", finalCmd, ...finalArgs];
    finalCmd = "stdbuf";
  }

  if (HAS_PRLIMIT) {
    const fsizeBytes = EXEC_MAX_FILE_SIZE_MB * 1024 * 1024;
    const prlimitArgs = [
      `--cpu=${EXEC_CPU_SECONDS}`,
      `--fsize=${fsizeBytes}`,
      "--nofile=64",
      `--nproc=${EXEC_MAX_PROCS}`,
    ];
    if (!needsHighVirtualMem) {
      const memBytes = EXEC_MEMORY_MB * 1024 * 1024;
      prlimitArgs.push(`--as=${memBytes}`);
    }
    finalArgs = [...prlimitArgs, "--", finalCmd, ...finalArgs];
    finalCmd = "prlimit";
  }

  if (HAS_UNSHARE) {
    finalArgs = ["-n", "--", finalCmd, ...finalArgs];
    finalCmd = "unshare";
  }

  return { cmd: finalCmd, args: finalArgs };
}

function killProcessTree(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  const pid = child.pid;
  if (!pid) return;

  if (IS_WINDOWS) {
    try {
      spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore if already exited
      }
    }
    return;
  }

  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      // Ignore
    }
  }

  setTimeout(() => {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore
      }
    }
  }, 300).unref();
}

function removeWorkspace(workspaceDir, attempt = 0) {
  if (!workspaceDir) return;
  try {
    fs.rmSync(workspaceDir, { recursive: true, force: true });
  } catch (err) {
    if (attempt < 3 && (err.code === "EBUSY" || err.code === "EPERM")) {
      setTimeout(() => removeWorkspace(workspaceDir, attempt + 1), 250).unref();
    }
  }
}

module.exports = {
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
};
