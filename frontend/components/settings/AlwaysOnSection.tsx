"use client";

import { useEffect, useState } from "react";
import { Power } from "lucide-react";
import { Banner } from "@/components/ui/Banner";

export type AlwaysOnState = {
  enabled: boolean;
  platform: string;
  loginAvailable: boolean;
  openAtLogin: boolean;
  awake: "off" | "battery" | "holding" | "ready";
};

type AlwaysOnBridge = (payload: { method: "status" | "set"; enabled?: boolean }) => Promise<AlwaysOnState>;

export function AlwaysOnSection() {
  const bridge =
    typeof window === "undefined"
      ? undefined
      : (window.suparagent as { alwaysOn?: AlwaysOnBridge } | undefined)?.alwaysOn;

  const [state, setState] = useState<AlwaysOnState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    const load = () =>
      void bridge({ method: "status" })
        .then((next) => {
          if (active) setState(next);
        })
        .catch(() => {});
    load();
    const timer = setInterval(load, 15_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [bridge]);

  if (!bridge || !state) return null;

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await bridge({ method: "set", enabled: !state.enabled });
      setState(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update always-on home setting.");
    } finally {
      setBusy(false);
    }
  };

  const awakeLabel =
    state.awake === "holding"
      ? "Keeping system awake on AC power"
      : state.awake === "battery"
        ? "Paused awake lock while on battery power"
        : state.enabled
          ? "Ready"
          : "Off";

  return (
    <section className="mt-6 space-y-3 rounded-lg border border-line p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-semibold">
            <Power size={15} />
            <span>Always-on home computer</span>
          </h3>
          <p className="mt-1 text-xs text-muted">
            Keep this computer awake on AC power and launch Suparagent at login so scheduled routines and remote access run 24/7.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={state.enabled}
          disabled={busy}
          onClick={() => void toggle()}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors disabled:opacity-50 ${
            state.enabled ? "border-accent bg-accent" : "border-line bg-inset"
          }`}
        >
          <span
            className={`inline-block size-4 transform rounded-full bg-white transition-transform ${
              state.enabled ? "translate-x-5" : "translate-x-1"
            }`}
          />
        </button>
      </div>
      {error && <Banner tone="danger">{error}</Banner>}
      <div className="flex flex-wrap gap-4 text-xs text-muted">
        <span>Power lock: <strong className="text-ink">{awakeLabel}</strong></span>
        {state.loginAvailable && (
          <span>Open at login: <strong className="text-ink">{state.openAtLogin ? "Enabled" : "Off"}</strong></span>
        )}
      </div>
    </section>
  );
}
