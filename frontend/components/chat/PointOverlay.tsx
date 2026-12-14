"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useT } from "@/lib/use-i18n";
import type { CapturedFrame } from "@/lib/point-capture";
import { paintGesture, renderPicture } from "@/lib/point-draw";
import { toScreenPick, type PointSample, type ScreenPickDraft } from "@/lib/point";

export type PointResult = { file: File; pick: ScreenPickDraft };

type Props = {
  frame: CapturedFrame;
  onDone: (result: PointResult) => void;
  onCancel: () => void;
};

/** Shows the frozen frame over the page. A click marks a spot, a drag draws a trail; "Use this" attaches the picture. */
export function PointOverlay({ frame, onDone, onCancel }: Props) {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const samples = useRef<PointSample[]>([]);
  const drawing = useRef(false);
  const startedAt = useRef(0);
  const [marked, setMarked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const repaint = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(frame.canvas, 0, 0);
    const points = samples.current.map((s): [number, number] => [s.x, s.y]);
    if (points.length === 0) return;
    // The same classification the sent picture uses, so what is shown is what is sent.
    const what = toScreenPick({ samples: samples.current, display: frame }).what;
    paintGesture(ctx, what, points, canvas.width);
  }, [frame]);

  useEffect(() => {
    repaint();
  }, [repaint]);

  const reset = useCallback(() => {
    samples.current = [];
    drawing.current = false;
    setMarked(false);
    setFailed(false);
    repaint();
  }, [repaint]);

  const confirm = useCallback(async () => {
    if (!marked || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const pick = toScreenPick({ samples: samples.current, display: frame, surface: frame.surface, label: frame.label });
      const points = samples.current.map((s): [number, number] => [s.x, s.y]);
      const blob = await renderPicture(frame.canvas, frame, pick.what, points);
      onDone({ file: new File([blob], "screen-pointed.jpg", { type: "image/jpeg" }), pick });
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }, [busy, frame, marked, onDone]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      } else if (event.key === "Enter") {
        event.preventDefault();
        void confirm();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirm, onCancel]);

  function position(event: React.PointerEvent<HTMLCanvasElement>): PointSample {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((event.clientY - rect.top) / rect.height) * canvas.height;
    return { x, y, t: performance.now() - startedAt.current };
  }

  function down(event: React.PointerEvent<HTMLCanvasElement>) {
    if (busy) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    startedAt.current = performance.now();
    drawing.current = true;
    samples.current = [position(event)];
    setMarked(true);
    repaint();
  }

  function move(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    samples.current.push(position(event));
    repaint();
  }

  function up() {
    drawing.current = false;
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={t("point.title")} className="fixed inset-0 z-[90] flex flex-col items-center gap-3 bg-black/80 p-4">
      <p className="text-sm text-white">{t("point.hint")}</p>
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <canvas
          ref={canvasRef}
          width={frame.width}
          height={frame.height}
          aria-label={t("point.canvasLabel")}
          className="max-h-full max-w-full cursor-crosshair touch-none rounded-field object-contain"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        />
      </div>
      {failed ? <p role="alert" className="text-sm text-white">{t("point.pictureFailed")}</p> : null}
      <div className="flex gap-2">
        <Button variant="secondary" onClick={reset} disabled={!marked || busy}>{t("point.startOver")}</Button>
        <Button variant="primary" onClick={() => void confirm()} disabled={!marked} loading={busy}>{t("point.useThis")}</Button>
      </div>
    </div>
  );
}
