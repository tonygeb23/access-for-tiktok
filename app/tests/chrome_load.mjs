// Load an unpacked extension into a throwaway, headless Chrome profile, the
// way "Load unpacked" does, then close Chrome so it saves its settings.
//
//   node tests/chrome_load.mjs <chrome.exe> <user-data-dir> <extension-dir> <result.json>
//
// Used by tests/test_chrome_real.py, which then reads the profile with
// ttaccess/browserprefs.py and expects "Added to Chrome". Headless, muted,
// no network services, a profile of its own: it never touches the person's
// Chrome and never makes a sound. Writes {ok, id, error} to result.json.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const [chrome, userData, extension, resultPath] = process.argv.slice(2);
const result = { ok: false, id: "", error: "" };

function finish(code) {
  writeFileSync(resultPath, JSON.stringify(result));
  process.exit(code);
}

const args = [
  "--headless=new",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-sync",
  "--disable-features=MediaRouter,OptimizationHints",
  "--mute-audio",
  "--remote-debugging-pipe",
  "--enable-unsafe-extension-debugging",
  `--user-data-dir=${userData}`,
  "about:blank",
];
const child = spawn(chrome, args, { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
const toChrome = child.stdio[3];
const fromChrome = child.stdio[4];

let nextId = 1;
const waiting = new Map();
let buffer = Buffer.alloc(0);
fromChrome.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  let end;
  while ((end = buffer.indexOf(0)) >= 0) {
    const message = JSON.parse(buffer.subarray(0, end).toString("utf8"));
    buffer = buffer.subarray(end + 1);
    if (message.id && waiting.has(message.id)) {
      waiting.get(message.id)(message);
      waiting.delete(message.id);
    }
  }
});

function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    toChrome.write(JSON.stringify({ id, method, params }) + "\0");
  });
}

const timer = setTimeout(() => {
  result.error = "Chrome did not answer within 60 seconds";
  child.kill();
  finish(3);
}, 60000);

child.on("exit", () => {
  clearTimeout(timer);
  finish(result.ok ? 0 : 1);
});

(async () => {
  const loaded = await send("Extensions.loadUnpacked", { path: extension });
  if (loaded.error) {
    result.error = `Extensions.loadUnpacked: ${loaded.error.message}`;
  } else {
    result.ok = true;
    result.id = loaded.result.id;
  }
  // A moment for the settings to be written, then a clean close, which
  // makes Chrome save Preferences and Secure Preferences.
  await new Promise((r) => setTimeout(r, 1500));
  await send("Browser.close");
})();
