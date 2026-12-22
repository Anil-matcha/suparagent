// Runs on the agent's isolated Linux desktop computer. The first bot has no
// transcription endpoint: it joins, announces capture in call chat, leaves,
// then a second bot joins with transcription enabled.
import { spawn, spawnSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { createInterface } from "node:readline";

const input = JSON.parse(process.argv[2] || "{}");
const root = "/tmp/open-dots-meeting/0.1.0";
const browsers = `${root}/browsers`;
const entry = `${root}/node_modules/rerun-meet/package/dist/cli.js`;
const emit = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

function command(file, args, timeout = 900_000) {
  const result = spawnSync(file, args, {
    encoding: "utf8", timeout, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsers },
  });
  if (result.error || result.status !== 0) {
    throw new Error((result.stderr || result.error?.message || `${file} exited ${result.status}`).slice(-3000));
  }
}

function botArgs(transcribe) {
  return [
    "--url", input.url,
    "--name", input.name,
    "--max-minutes", "120",
    "--alone-seconds", "300",
    "--lobby-minutes", "15",
    ...(transcribe ? ["--transcribe-url", input.transcribeUrl, "--transcribe-model", input.transcribeModel] : []),
  ];
}

function runBot(transcribe, onEvent) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [entry, ...botArgs(transcribe)], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        DISPLAY: process.env.DISPLAY || ":94",
        PLAYWRIGHT_BROWSERS_PATH: browsers,
        ...(transcribe ? { RERUN_MEET_TRANSCRIBE_KEY: input.transcribeToken } : {}),
      },
    });
    let stderr = "";
    child.stderr.on("data", (part) => { stderr = (stderr + String(part)).slice(-3000); });
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      child.kill("SIGTERM");
      reject(error);
    };
    createInterface({ input: child.stdout }).on("line", (line) => {
      try {
        Promise.resolve(onEvent(JSON.parse(line), child)).catch(fail);
      } catch { /* malformed event: ignore */ }
    });
    child.on("error", fail);
    child.on("close", async (code) => {
      if (settled) return;
      if (code === 0) {
        try {
          await onEvent({ type: "bot_closed" }, child);
        } catch (error) {
          fail(error);
          return;
        }
      }
      settled = true;
      code === 0 ? resolve() : reject(new Error(stderr || `meeting bot exited ${code}`));
    });
  });
}

try {
  if (process.platform !== "linux") throw new Error("Meeting bots require a Linux desktop computer.");
  process.env.PLAYWRIGHT_BROWSERS_PATH = browsers;
  await mkdir(root, { recursive: true });
  if (!process.env.DISPLAY) {
    const xvfb = spawnSync("Xvfb", ["-help"], { stdio: "ignore" });
    if (xvfb.error) throw new Error("Xvfb is required on the hosted Linux desktop.");
    const display = spawn("Xvfb", [":94", "-screen", "0", "1280x800x24", "-nolisten", "tcp"], { stdio: "ignore" });
    process.env.DISPLAY = ":94";
    await new Promise((resolve) => setTimeout(resolve, 700));
    if (display.exitCode !== null) throw new Error("The virtual desktop could not start.");
  }
  if (!process.env.DISPLAY) throw new Error("The virtual desktop is unavailable.");
  command("npm", ["install", "--prefix", root, "--no-audit", "--no-fund", "--loglevel=error", "rerun-meet@0.1.0"]);
  command(process.execPath, [`${root}/node_modules/playwright/cli.js`, "install", "chromium"]);

  let announced = false;
  emit({ type: "state", status: "joining" });
  await runBot(false, async (event, child) => {
    if (event.type === "bot_closed" && announced && !input.noticePosted) {
      throw new Error("The meeting assistant left before its disclosure was confirmed.");
    }
    if (event.type === "state" && event.status !== "active" && !(announced && event.status === "completed")) emit({ ...event, phase: "announcement" });
    if (event.type === "state" && event.status === "active" && !announced) {
      announced = true;
      child.stdin.write(`${JSON.stringify({ action: "chat_send", id: "disclosure", text: input.disclosure })}\n`);
    }
    if (event.type === "chat_sent" && event.id === "disclosure" && event.posted && announced && !input.noticePosted) {
      input.noticePosted = true;
      const response = await fetch(input.transcribeUrl.replace(/\/transcribe$/, "/notice"), {
        method: "POST",
        headers: { Authorization: `Bearer ${input.transcribeToken}` },
      });
      if (!response.ok) throw new Error("The transcription notice could not be recorded.");
      emit({ type: "notice_posted", at: event.at || new Date().toISOString() });
      emit({ type: "state", status: "active", phase: "transcription" });
      child.stdin.write(`${JSON.stringify({ action: "leave" })}\n`);
    } else if (event.type === "chat_sent" && event.id === "disclosure" && announced && !event.posted) {
      throw new Error("The meeting transcription notice was not posted.");
    }
  });
  if (!input.noticePosted) throw new Error("The bot could not post the transcription notice in the call.");

  emit({ type: "state", status: "joining", phase: "transcription" });
  await runBot(true, (event) => emit({ ...event, phase: "transcription" }));
  emit({ type: "state", status: "completed" });
} catch (error) {
  emit({ type: "state", status: "failed", detail: String(error?.message || error).slice(-3000) });
  process.exitCode = 1;
}
