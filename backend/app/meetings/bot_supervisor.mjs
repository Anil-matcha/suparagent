// One Chromium context per meeting. Only normalized audio and chat events go to the parent.
import { chromium } from "playwright";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

const emit = (event) => process.stdout.write(JSON.stringify(event) + "\n");
const input = createInterface({ input: process.stdin });
const commands = input[Symbol.asyncIterator]();
let stopping = false;
let context;
let page;
const replies = [];
const leave = () => page?.getByRole("button", { name: /^(leave call|hang up)$/i }).first();

async function visible(locator) {
  return locator.first().isVisible();
}

// Inject before Meet negotiates its media. Store track references until the
// notice is confirmed. The bot never requests microphone or camera access.
function registerAudio() {
  const tracks = new Set();
  const PeerConnection = window.RTCPeerConnection;
  if (!PeerConnection) return;
  window.RTCPeerConnection = new Proxy(PeerConnection, {
    construct(target, args, newTarget) {
      const pc = Reflect.construct(target, args, newTarget);
      pc.addEventListener("track", ({ track }) => {
        if (track.kind === "audio") {
          tracks.add(track);
          track.addEventListener("ended", () => tracks.delete(track), { once: true });
        }
      });
      return pc;
    },
  });

  const unavailable = () => Promise.reject(new DOMException("Microphone and camera are disabled", "NotAllowedError"));
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = unavailable;

  window.openDotsStartAudio = async () => {
    const audio = new AudioContext({ sampleRate: 16000 });
    const mixer = audio.createGain();
    const processor = audio.createScriptProcessor(4096, 1, 1);
    const silence = audio.createGain();
    silence.gain.value = 0;
    mixer.connect(processor);
    processor.connect(silence).connect(audio.destination);
    const nodes = new Map();
    function connectTracks() {
      const available = new Set(tracks);
      for (const element of document.querySelectorAll("audio, video")) {
        if (!element.paused && element.srcObject instanceof MediaStream) {
          for (const track of element.srcObject.getAudioTracks()) {
            if (track.readyState === "live") available.add(track);
          }
        }
      }
      for (const [track, node] of nodes) {
        if (!available.has(track)) {
          node.disconnect();
          nodes.delete(track);
        }
      }
      for (const track of available) {
        if (!nodes.has(track)) {
          const node = audio.createMediaStreamSource(new MediaStream([track]));
          node.connect(mixer);
          nodes.set(track, node);
        }
      }
    }
    const frames = [];
    let busy = false;
    let trailingSilence = 0;
    let fault = null;
    async function flush() {
      if (!frames.length || busy) return;
      busy = true;
      const batch = frames.splice(0);
      try {
        const pcm = new Int16Array(batch.length * 4096);
        batch.forEach((frame, i) => pcm.set(frame, i * 4096));
        await window.openDotsAudio(Array.from(pcm));
      } catch (error) {
        fault = String(error);
      } finally {
        busy = false;
      }
    }
    const scan = setInterval(connectTracks, 1000);
    processor.onaudioprocess = (event) => {
      const frame = event.inputBuffer.getChannelData(0);
      const voiced = frame.some((value) => Math.abs(value) > 0.008);
      if (!voiced && !frames.length) return;
      trailingSilence = voiced ? 0 : trailingSilence + 1;
      frames.push(Int16Array.from(frame, (value) => Math.round(Math.max(-1, Math.min(1, value)) * 32767)));
      if (frames.length >= 32 || trailingSilence >= 3) void flush();
      if (frames.length >= 64) fault = "Audio transcription is not keeping up.";
    };
    connectTracks();
    await audio.resume();
    window.openDotsAudioFault = () => fault;
    window.openDotsStopAudio = async () => {
      clearInterval(scan);
      processor.onaudioprocess = null;
      while (busy) await new Promise((resolve) => setTimeout(resolve, 50));
      await flush();
      await audio.close();
    };
  };
}

async function join({ url, name }) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
  const guest = page.getByRole("button", { name: "Continue as guest" }).filter({ visible: true }).first();
  const nameBox = page.getByRole("textbox", { name: /your name|enter.*name/i })
    .or(page.getByPlaceholder(/your name/i))
    .filter({ visible: true }).first();
  const ask = page.getByRole("button", { name: /^(ask to join|join now|join)$/i })
    .filter({ visible: true }).first();
  const deadline = Date.now() + 90000;
  let submitted = false;
  while (!stopping && Date.now() < deadline) {
    if (await guest.isVisible()) await guest.click({ timeout: 3000 });
    if (await nameBox.isVisible() && await ask.isVisible()) {
      await nameBox.fill(name, { timeout: 5000 });
      for (const label of [/^turn off microphone/i, /^turn off camera/i]) {
        const toggle = page.getByRole("button", { name: label });
        if (await visible(toggle)) await toggle.first().click({ timeout: 3000 });
      }
      await ask.click({ timeout: 5000 });
      submitted = true;
      break;
    }
    await delay(400);
  }
  if (stopping) return false;
  if (!submitted) throw new Error("Google Meet did not offer a guest join. Check the link and the organizer's guest settings.");
  emit({ type: "state", state: "waiting" });
  const lobbyEnd = Date.now() + 15 * 60_000;
  const rejection = page.getByText(/can't join this (call|meeting)|denied your request|nobody responded/i);
  while (!stopping && Date.now() < lobbyEnd) {
    if (await visible(leave())) return true;
    if (await visible(rejection)) throw new Error("Google Meet declined the request to join.");
    await delay(750);
  }
  if (stopping) return false;
  throw new Error("The host did not admit the assistant within 15 minutes.");
}

const messages = () => page.locator("[data-message-id]");
async function sendChat(text) {
  const composer = page.locator("textarea[aria-label='Send a message'], textarea[placeholder='Send a message']");
  if (!await visible(composer)) {
    await page.locator("button[data-panel-id='2']").or(page.getByRole("button", { name: /chat with everyone/i }))
      .first().click({ timeout: 8000 });
  }
  const before = await messages().evaluateAll((rows) => rows.map((row) => row.getAttribute("data-message-id")));
  await composer.first().fill(text, { timeout: 8000 });
  await page.getByRole("button", { name: "Send a message", exact: true }).first().click({ timeout: 8000 });
  await page.waitForFunction(({ text, before }) => [...document.querySelectorAll("[data-message-id]")].some((row) =>
    !before.includes(row.getAttribute("data-message-id")) &&
    (row.querySelector('[jsname="dTKtvb"]') ?? row).textContent.trim() === text),
  { text, before }, { timeout: 10000 });
}

async function run(config) {
  const url = new URL(config.url);
  if (url.origin !== "https://meet.google.com" || !/^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(url.pathname)) {
    throw new Error("The worker requires a Google Meet link.");
  }
  const browser = await chromium.launch({
    headless: !config.headed,
    chromiumSandbox: true,
    args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
  });
  try {
    context = await browser.newContext({ locale: "en-US" });
    await context.addInitScript(registerAudio);
    page = await context.newPage();
    await page.route("**/*", (route) => {
      const request = route.request();
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()
          && new URL(request.url()).origin !== url.origin) return route.abort();
      return route.continue();
    });
    let captureEnabled = false;
    let sequence = 0;
    let lastAudio = Date.now();
    let audioAck;
    await page.exposeFunction("openDotsAudio", (samples) => {
      if (!captureEnabled || !Array.isArray(samples) || samples.length > 262144 || !samples.length) return;
      const pcm = Buffer.alloc(samples.length * 2);
      samples.forEach((sample, i) => pcm.writeInt16LE(sample, i * 2));
      lastAudio = Date.now();
      const id = ++sequence;
      emit({ type: "audio", id, pcm: pcm.toString("base64") });
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          audioAck = undefined;
          reject(new Error("Audio transcription timed out."));
        }, 180000);
        audioAck = { id, resolve() { clearTimeout(timer); resolve(); } };
      });
    });
    const listener = (async () => {
      for await (const line of commands) {
        const command = JSON.parse(line);
        if (command.action === "leave") stopping = true;
        if (command.action === "reply" && replies.length < 10) replies.push(command.text);
        if (command.action === "audio_ack" && audioAck?.id === command.id) {
          audioAck.resolve();
          audioAck = undefined;
        }
      }
      stopping = true;
    })();
    listener.catch(() => { stopping = true; });
    if (!await join(config)) return;
    try {
      await sendChat(config.disclosure);
    } catch {
      throw new Error("The assistant could not confirm its transcription notice in meeting chat.");
    }
    if (stopping) return;
    emit({ type: "notice" });
    await page.evaluate(() => window.openDotsStartAudio());
    emit({ type: "state", state: "live" });
    captureEnabled = true;

    const seen = new Set(await messages().evaluateAll((rows) => rows.map((row) => row.getAttribute("data-message-id"))));
    const own = new Set([config.disclosure]);
    let missing = 0;
    const end = Date.now() + 120 * 60_000;
    lastAudio = Date.now();
    while (!stopping && Date.now() < end && Date.now() - lastAudio < 300000) {
      if (page.isClosed()) break;
      missing = await visible(leave()) ? 0 : missing + 1;
      if (missing >= 3) break;
      if (await page.evaluate(() => window.openDotsAudioFault?.())) throw new Error("The assistant could not continue sending audio for transcription.");
      for (const message of await messages().evaluateAll((rows) => rows.slice(-100).map((row) => ({
        id: row.getAttribute("data-message-id"),
        text: (row.querySelector('[jsname="dTKtvb"]') ?? row).textContent.trim().slice(0, 2000),
        sender: row.closest(".Ss4fHf")?.querySelector(".poVWob")?.textContent.trim().slice(0, 160),
      })))) {
        if (seen.has(message.id)) continue;
        seen.add(message.id);
        if (message.text && message.sender !== "You" && !own.has(message.text)) {
          emit({ type: "chat", text: message.text, speaker: message.sender || "Participant" });
        }
      }
      const reply = replies.shift();
      if (reply && !stopping) {
        own.add(reply);
        try {
          await sendChat(reply);
        } catch {
          emit({ type: "reply_failed" });
        }
      }
      await delay(750);
    }
    if (!page.isClosed()) await page.evaluate(() => window.openDotsStopAudio?.()).catch(() => {});
    captureEnabled = false;
  } finally {
    if (page && !page.isClosed() && await visible(leave()).catch(() => false)) {
      await leave().click({ timeout: 2500 }).catch(() => {});
    }
    await browser.close();
  }
}

try {
  const first = await commands.next();
  if (!first.done) {
    await run(JSON.parse(first.value));
    emit({ type: "complete" });
  }
} catch (error) {
  emit({ type: "failed", detail: String(error?.message || error).split("\n")[0].slice(0, 300) });
  process.exitCode = 1;
} finally {
  input.close();
  process.stdin.destroy();
}
