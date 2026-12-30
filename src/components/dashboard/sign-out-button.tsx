"use client";

import { useRef, useState } from "react";
import { requestSignOut } from "@/lib/auth/sign-out";

export function SignOutButton() {
  const [state, setState] = useState<"idle" | "pending" | "failed">("idle");
  // State updates are async; the ref also blocks a second click in one tick.
  const inFlight = useRef(false);

  async function handleSignOut() {
    if (inFlight.current) return;
    inFlight.current = true;
    setState("pending");
    if (await requestSignOut()) {
      // A full navigation drops the router cache, so Back cannot bring the
      // signed-in pages back from memory.
      window.location.replace("/login");
      return;
    }
    inFlight.current = false;
    setState("failed");
  }

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={handleSignOut}
        disabled={state === "pending"}
        className="rounded-lg px-3 py-1.5 text-sm text-ink-soft transition-colors hover:bg-cream-200 disabled:opacity-60"
      >
        {state === "pending" ? "Keluar…" : "Keluar"}
      </button>
      {state === "failed" ? (
        <p
          role="alert"
          className="absolute top-full right-0 z-30 mt-1 w-56 rounded-lg border border-line bg-paper p-3 text-xs text-wine shadow-sm"
        >
          Belum berhasil keluar. Periksa koneksi, lalu coba lagi.
        </p>
      ) : null}
    </div>
  );
}
