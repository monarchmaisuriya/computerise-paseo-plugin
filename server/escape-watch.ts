import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";

const TWICE_WITHIN_MS = 1_000;
// macOS reports a key the plugin posts like one the user pressed, and the watcher sees it a poll later.
const OWN_ESCAPE_GRACE_MS = 300;
const RESTART_AFTER_MS = 5_000;

// Turns Escape presses into a Stop when two come within a second while an agent holds the screen.
export class EscapeTwice {
  private last = Number.NEGATIVE_INFINITY;
  private sending = 0;
  private ignoreUntil = Number.NEGATIVE_INFINITY;
  private readonly now: () => number;

  constructor(private readonly options: { working(): boolean; stop(): void; now?: () => number }) {
    this.now = options.now ?? Date.now;
  }

  // Runs an action that presses Escape itself, so its presses are not taken for the user's.
  async whileSending<T>(run: () => Promise<T>): Promise<T> {
    this.sending += 1;
    try {
      return await run();
    } finally {
      this.sending -= 1;
      this.ignoreUntil = this.now() + OWN_ESCAPE_GRACE_MS;
    }
  }

  pressed(): void {
    const now = this.now();
    if (this.sending > 0 || now < this.ignoreUntil || !this.options.working()) return;
    const twice = now - this.last <= TWICE_WITHIN_MS;
    this.last = twice ? Number.NEGATIVE_INFINITY : now;
    if (twice) this.options.stop();
  }
}

// Prints a line each time Escape goes down. It only reads the key's state, so it needs no permission
// beyond Accessibility and sees no other key. It is given its parent's process ID and ends with it.
export const ESCAPE_PROGRAM = String.raw`
ObjC.import('CoreGraphics');
ObjC.import('Foundation');
ObjC.import('unistd');
function run(argv) {
  var HARDWARE_STATE = 1, ESCAPE = 53, parent = Number(argv[0]), down = false;
  var out = $.NSFileHandle.fileHandleWithStandardOutput, line = $('escape\n').dataUsingEncoding($.NSUTF8StringEncoding);
  while ($.getppid() === parent) {
    var held = Boolean($.CGEventSourceKeyState(HARDWARE_STATE, ESCAPE));
    if (held && !down) out.writeData(line);
    down = held;
    $.NSThread.sleepForTimeInterval(0.03);
  }
}`;

function startProgram(): ChildProcess {
  return spawn("osascript", ["-l", "JavaScript", "-e", ESCAPE_PROGRAM, String(process.pid)], { stdio: ["ignore", "pipe", "ignore"] });
}

// Runs the program only while an agent holds the screen. It has its own process because the script
// host runs one request at a time and would be busy during the action the user wants to stop.
export class EscapeWatcher {
  private child: ChildProcess | null = null;
  private restartAt = 0;
  private readonly timer: NodeJS.Timeout;

  constructor(private readonly working: () => boolean, private readonly pressed: () => void, everyMs = 250, private readonly start: () => ChildProcess = startProgram) {
    this.timer = setInterval(() => this.sync(), everyMs);
    this.timer.unref();
  }

  close(): void {
    clearInterval(this.timer);
    this.end();
  }

  private sync(): void {
    if (!this.working()) return this.end();
    if (this.child || Date.now() < this.restartAt) return;
    const child = this.start();
    this.child = child;
    createInterface({ input: child.stdout! }).on("line", () => {
      if (this.child === child) this.pressed();
    });
    const ended = (reason: string) => {
      if (this.child !== child) return;
      this.child = null;
      this.restartAt = Date.now() + RESTART_AFTER_MS;
      console.error(`[computerise] the Escape watcher ended (${reason}); Escape twice does not work until it restarts in ${RESTART_AFTER_MS / 1_000} seconds`);
    };
    child.on("error", (error) => ended(error.message));
    child.on("exit", (code, signal) => ended(signal ?? `code ${code}`));
  }

  private end(): void {
    const child = this.child;
    this.child = null;
    child?.kill();
  }
}
