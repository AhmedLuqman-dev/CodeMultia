const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TerminalExecutionManager } = require("../src/modules/terminal/terminalManager");
const { server, io, roomService, terminalManager: serverTerminalManager } = require("../src/server");

function hasCommand(cmd) {
  const checker = process.platform === "win32" ? "where" : "which";
  return spawnSync(checker, [cmd], { stdio: "ignore" }).status === 0;
}

function runInteractiveScenario({ manager, roomId = "room-1", ownerId = "user-1", language, code, steps }) {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    let startedPayload = null;
    let finishedPayload = null;
    const errors = [];
    let stepIndex = 0;

    const timer = setTimeout(() => {
      if (startedPayload) {
        manager.stopSession(startedPayload.executionId, "test_timeout");
      }
      reject(new Error(`Scenario timed out. stdout=${JSON.stringify(stdout)} stderr=${JSON.stringify(stderr)}`));
    }, 15000);

    const checkSteps = () => {
      while (stepIndex < steps.length) {
        const step = steps[stepIndex];
        if (step.waitFor && !stdout.includes(step.waitFor)) {
          break;
        }
        stepIndex += 1;
        if (step.send !== undefined) {
          const res = manager.sendInput(startedPayload.executionId, step.send);
          assert.equal(res.ok, true, `sendInput failed: ${res.error}`);
        }
        if (step.stop) {
          const stopped = manager.stopSession(startedPayload.executionId, "stopped_by_user");
          assert.equal(stopped, true);
        }
      }
    };

    const session = manager.startExecution({
      roomId,
      ownerId,
      startedBy: "Tester",
      language,
      code,
      onStarted: (payload) => {
        startedPayload = payload;
      },
      onOutput: ({ stream, data }) => {
        if (stream === "stdout") stdout += data;
        else if (stream === "stderr") stderr += data;
        checkSteps();
      },
      onError: (err) => {
        errors.push(err.message);
      },
      onFinished: (payload) => {
        finishedPayload = payload;
        clearTimeout(timer);
        resolve({
          stdout,
          stderr,
          errors,
          startedPayload,
          finishedPayload,
          workspaceDir: session?.workspaceDir,
        });
      },
    });

    if (!session) {
      clearTimeout(timer);
      resolve({ stdout, stderr, errors, startedPayload, finishedPayload, workspaceDir: null });
    }
  });
}

test("Python: single input()", async () => {
  const manager = new TerminalExecutionManager();
  const result = await runInteractiveScenario({
    manager,
    language: "python",
    code: 'name = input("Enter your name: ")\nprint("Hello", name)\n',
    steps: [{ waitFor: "Enter your name: ", send: "Alice\n" }],
  });

  assert.equal(result.finishedPayload.exitCode, 0);
  assert.equal(result.finishedPayload.reason, "completed");
  assert.match(result.stdout, /Hello Alice/);
  assert.equal(fs.existsSync(result.workspaceDir), false);
});

test("Python: multiple input() calls", async () => {
  const manager = new TerminalExecutionManager();
  const result = await runInteractiveScenario({
    manager,
    language: "python",
    code: 'a = int(input("First number: "))\nb = int(input("Second number: "))\nprint(a + b)\n',
    steps: [
      { waitFor: "First number: ", send: "12\n" },
      { waitFor: "Second number: ", send: "30\n" },
    ],
  });

  assert.equal(result.finishedPayload.exitCode, 0);
  assert.match(result.stdout, /42/);
});

test("Python: repeated input() loop with exit", async () => {
  const manager = new TerminalExecutionManager();
  const result = await runInteractiveScenario({
    manager,
    language: "python",
    code: 'while True:\n    x = input("Enter value: ")\n    if x == "exit":\n        break\n    print(x)\n',
    steps: [
      { waitFor: "Enter value: ", send: "alpha\n" },
      { waitFor: "alpha", send: "beta\n" },
      { waitFor: "beta", send: "exit\n" },
    ],
  });

  assert.equal(result.finishedPayload.exitCode, 0);
  assert.match(result.stdout, /alpha/);
  assert.match(result.stdout, /beta/);
});

test("Python: infinite loop terminated by Stop", async () => {
  const manager = new TerminalExecutionManager();
  const result = await runInteractiveScenario({
    manager,
    language: "python",
    code: 'while True:\n    print("Running")\n',
    steps: [{ waitFor: "Running", stop: true }],
  });

  assert.equal(result.finishedPayload.reason, "stopped_by_user");
  assert.match(result.stdout, /Running/);
  assert.equal(fs.existsSync(result.workspaceDir), false);
});

test("JavaScript: interactive stdin via readline", async () => {
  const manager = new TerminalExecutionManager();
  const result = await runInteractiveScenario({
    manager,
    language: "javascript",
    code: `const readline = require("readline");
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question("JS name: ", (ans) => {
  console.log("Hi " + ans);
  rl.close();
  process.exit(0);
});`,
    steps: [{ waitFor: "JS name: ", send: "Bob\n" }],
  });

  assert.equal(result.finishedPayload.exitCode, 0);
  assert.match(result.stdout, /Hi Bob/);
});

test("Java: compile and interactive Scanner input", async (t) => {
  if (!hasCommand("javac") || !hasCommand("java")) {
    t.skip("javac/java not installed");
    return;
  }

  const manager = new TerminalExecutionManager();
  const result = await runInteractiveScenario({
    manager,
    language: "java",
    code: `import java.util.Scanner;
public class Main {
  public static void main(String[] args) {
    Scanner sc = new Scanner(System.in);
    System.out.print("Java num: ");
    System.out.flush();
    int n = sc.nextInt();
    System.out.println("Double: " + (n * 2));
  }
}`,
    steps: [{ waitFor: "Java num: ", send: "21\n" }],
  });

  assert.equal(result.finishedPayload.exitCode, 0);
  assert.match(result.stdout, /Double: 42/);
});

test("C: compile and interactive scanf input", async (t) => {
  if (!hasCommand("gcc")) {
    t.skip("gcc not installed on host");
    return;
  }

  const manager = new TerminalExecutionManager();
  const result = await runInteractiveScenario({
    manager,
    language: "c",
    code: `#include <stdio.h>
int main() {
  int x = 0;
  printf("C num: ");
  fflush(stdout);
  scanf("%d", &x);
  printf("Got %d\\n", x);
  return 0;
}`,
    steps: [{ waitFor: "C num: ", send: "7\n" }],
  });

  assert.equal(result.finishedPayload.exitCode, 0);
  assert.match(result.stdout, /Got 7/);
});

test("C++: compile and interactive cin input", async (t) => {
  if (!hasCommand("g++")) {
    t.skip("g++ not installed on host");
    return;
  }

  const manager = new TerminalExecutionManager();
  const result = await runInteractiveScenario({
    manager,
    language: "cpp",
    code: `#include <iostream>
using namespace std;
int main() {
  int x = 0;
  cout << "CPP num: " << flush;
  cin >> x;
  cout << "Got " << x << endl;
  return 0;
}`,
    steps: [{ waitFor: "CPP num: ", send: "9\n" }],
  });

  assert.equal(result.finishedPayload.exitCode, 0);
  assert.match(result.stdout, /Got 9/);
});

test("Security: does not leak parent env secrets & enforces output limit", async () => {
  process.env.JUDGE0_API_KEY = "super-secret-test-key";
  const manager = new TerminalExecutionManager({ maxOutputBytes: 1024 });

  const envCheck = await runInteractiveScenario({
    manager,
    language: "python",
    code: 'import os\nprint("KEY=" + str(os.environ.get("JUDGE0_API_KEY")))\n',
    steps: [],
  });
  assert.match(envCheck.stdout, /KEY=None/);

  const floodCheck = await runInteractiveScenario({
    manager,
    language: "python",
    code: 'while True:\n    print("A" * 200)\n',
    steps: [],
  });
  assert.equal(floodCheck.finishedPayload.reason, "output_limit");
});

test("Authorization: only owner, host, or explicitly authorized user can control session", () => {
  const manager = new TerminalExecutionManager();
  const fakeSession = { executionId: "e1", roomId: "r1", ownerId: "owner-1" };

  assert.equal(manager.canControlSession(fakeSession, "owner-1", "host-1"), true);
  assert.equal(manager.canControlSession(fakeSession, "host-1", "host-1"), true);
  assert.equal(manager.canControlSession(fakeSession, "peer-2", "host-1"), false);

  manager.setUserAuthorized("r1", "peer-2", true);
  assert.equal(manager.canControlSession(fakeSession, "peer-2", "host-1"), true);

  manager.setUserAuthorized("r1", "peer-2", false);
  assert.equal(manager.canControlSession(fakeSession, "peer-2", "host-1"), false);
});

test("Server module: loads Express app, Socket.IO, RoomService, and TerminalExecutionManager cleanly", () => {
  assert.ok(server);
  assert.ok(io);
  assert.ok(roomService);
  assert.ok(serverTerminalManager);
});

test("Socket.IO E2E: Python interactive prompts stream immediately and accept sequential stdin", async () => {
  const { io: ioClient } = require("../../frontend/node_modules/socket.io-client");

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const client = ioClient(`http://127.0.0.1:${port}`, {
    transports: ["websocket"],
    forceNew: true,
  });

  try {
    await new Promise((resolve, reject) => {
      client.on("connect", resolve);
      client.on("connect_error", reject);
    });

    await new Promise((resolve) => {
      client.emit("join", { roomId: "e2e-room-1", username: "Ahmed" }, resolve);
    });

    let stdout = "";
    let started = null;
    let finished = null;
    let sentName = false;
    let sentAge = false;

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Socket.IO E2E timed out. stdout=${JSON.stringify(stdout)}`));
      }, 15000);

      client.on("terminal:started", (payload) => {
        started = payload;
      });

      client.on("terminal:error", (err) => {
        clearTimeout(timer);
        reject(new Error(`terminal:error: ${err.message}`));
      });

      client.on("terminal:output", ({ stream, data }) => {
        if (stream === "stdout") {
          stdout += data;
        }
        if (!sentName && stdout.includes("Enter your name: ")) {
          sentName = true;
          client.emit("terminal:input", {
            roomId: "e2e-room-1",
            executionId: started.executionId,
            input: "Ahmed\n",
          });
        }
        if (sentName && !sentAge && stdout.includes("Enter your age: ")) {
          sentAge = true;
          client.emit("terminal:input", {
            roomId: "e2e-room-1",
            executionId: started.executionId,
            input: "25\n",
          });
        }
      });

      client.on("terminal:finished", (payload) => {
        finished = payload;
        clearTimeout(timer);
        resolve();
      });

      client.emit("terminal:start", {
        roomId: "e2e-room-1",
        language: "python",
        code: [
          'print("Welcome to CodeMultia Terminal!")',
          'name = input("Enter your name: ")',
          'age = int(input("Enter your age: "))',
          'print(f"Hello {name}, you are {age} years old.")',
        ].join("\n"),
      });
    });

    assert.ok(started?.executionId);
    assert.equal(finished.exitCode, 0);
    assert.match(stdout, /Welcome to CodeMultia Terminal!/);
    assert.match(stdout, /Enter your name: /);
    assert.match(stdout, /Enter your age: /);
    assert.match(stdout, /Hello Ahmed, you are 25 years old\./);
  } finally {
    client.disconnect();
    io.close();
    server.close();
  }
});
