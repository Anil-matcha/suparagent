// Takes one frame of a screen, window or tab the person chooses in the browser's own picker. Nothing is captured until
// they pick, and the share ends as soon as the frame is taken (no recording and no sharing indicator left on).
import { frameSize, type PointSurface } from "./point.ts";

export type CapturedFrame = {
  /** The frame, at most `POINT.maxFrameWidth` wide. */
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  surface: PointSurface | null;
  /** The window or tab's own name; for a whole display the browser gives an internal id. */
  label: string | null;
};

/** The person closed the picker or refused. Not an error to show. */
export class PointCancelled extends Error {
  constructor() {
    super("Screen sharing was cancelled.");
    this.name = "PointCancelled";
  }
}

const SURFACES = new Set<string>(["monitor", "window", "browser"]);

function nextFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    // The first decoded frame; a browser without the callback gets a short wait instead.
    if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(() => resolve());
    else setTimeout(resolve, 250);
    // A source that never delivers a frame must not hang the page.
    setTimeout(resolve, 3_000);
  });
}

/** Asks the browser to share a screen, window or tab, takes one frame, and stops sharing. Rejects with `PointCancelled`
 * when the person declines. */
export async function captureFrame(): Promise<CapturedFrame> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  } catch (error) {
    if (error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "AbortError")) throw new PointCancelled();
    throw error;
  }
  try {
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error("The screen share had no picture.");
    const settings = track.getSettings();
    const video = document.createElement("video");
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    await nextFrame(video);
    const size = frameSize(video.videoWidth, video.videoHeight);
    if (size.width === 0) throw new Error("The screen share had no picture.");
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("The picture could not be made.");
    ctx.drawImage(video, 0, 0, size.width, size.height);
    video.srcObject = null;
    const surface = typeof settings.displaySurface === "string" && SURFACES.has(settings.displaySurface) ? (settings.displaySurface as PointSurface) : null;
    return { canvas, width: size.width, height: size.height, surface, label: track.label || null };
  } finally {
    // The share ends here, success or not.
    for (const track of stream.getTracks()) track.stop();
  }
}
