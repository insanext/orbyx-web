"use client";

import { Download, EllipsisVertical, Share, SquarePlus } from "lucide-react";
import { useEffect, useState } from "react";

// Aviso "Instala Orbyx en tu celular" del dashboard: panel fijo abajo, solo en
// mobile web, nunca dentro de la app instalada (standalone). Tres modos:
//  - "prompt": el navegador ofreció instalarla (beforeinstallprompt,
//    Chrome/Edge Android) -> botón "Instalar" que abre el prompt nativo.
//  - "manual": Android sin el evento -> pasos del menú ⋮. Si el evento llega
//    después, pasa a "prompt".
//  - "ios": iPhone no tiene beforeinstallprompt -> Compartir -> Agregar a inicio.
//
// Visibilidad:
//  - "Ahora no" lo oculta 7 días (localStorage).
//  - Tras appinstalled no vuelve a mostrarse en ese navegador.
//  - Tampoco si navigator.getInstalledRelatedApps() dice que ya está
//    instalada (Chrome Android, related_applications en app/manifest.ts).
// beforeinstallprompt y appinstalled se capturan en PWA_BOOT_SCRIPT, en el
// <head> (components/pwa/WelcomeSplash.tsx): pueden dispararse en /login,
// antes de que esto monte.

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

declare global {
  interface Window {
    __orbyxInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

// Guarda el momento (ms) en que tocaron "Ahora no".
const DISMISS_KEY = "orbyx_install_banner_dismissed";
const DISMISS_MS = 7 * 24 * 60 * 60 * 1000;
// También la escribe PWA_BOOT_SCRIPT (WelcomeSplash.tsx).
const INSTALLED_KEY = "orbyx_app_installed";

type BannerMode = "prompt" | "manual" | "ios" | null;

export default function InstallAppBanner() {
  const [mode, setMode] = useState<BannerMode>(null);
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    try {
      if (localStorage.getItem(INSTALLED_KEY)) return;
      const dismissedAt = Number(localStorage.getItem(DISMISS_KEY));
      if (dismissedAt && Date.now() - dismissedAt < DISMISS_MS) return;
    } catch {
      /* sin storage: seguimos */
    }

    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const isMobile =
      window.matchMedia("(max-width: 767px)").matches &&
      window.matchMedia("(pointer: coarse)").matches;
    if (isStandalone || !isMobile) return;

    // iPhone/iPod (en cualquier navegador: desde iOS 16.4 Chrome/Firefox
    // también ofrecen "Agregar a inicio" en su menú Compartir).
    if (/iPhone|iPod/i.test(navigator.userAgent)) {
      setMode("ios");
      return;
    }

    let cancelled = false;

    const pick = () => {
      if (cancelled || !window.__orbyxInstallPrompt) return;
      setPromptEvent(window.__orbyxInstallPrompt);
      setMode("prompt");
    };
    const onInstalled = () => {
      window.__orbyxInstallPrompt = null;
      setPromptEvent(null);
      setMode(null);
    };

    window.addEventListener("orbyx-install-available", pick);
    window.addEventListener("appinstalled", onInstalled);

    (async () => {
      // Ya instalada (Chrome Android): no mostrar nada.
      const nav = navigator as Navigator & {
        getInstalledRelatedApps?: () => Promise<unknown[]>;
      };
      if (typeof nav.getInstalledRelatedApps === "function") {
        try {
          const related = await nav.getInstalledRelatedApps();
          if (cancelled) return;
          if (Array.isArray(related) && related.length > 0) return;
        } catch {
          /* no disponible: seguimos */
        }
      }
      if (cancelled) return;
      if (window.__orbyxInstallPrompt) {
        pick();
      } else {
        setMode("manual");
      }
    })();

    return () => {
      cancelled = true;
      window.removeEventListener("orbyx-install-available", pick);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!mode) return null;

  async function handleInstall() {
    const event = promptEvent;
    if (!event) return;
    // El evento solo se puede usar una vez.
    setPromptEvent(null);
    window.__orbyxInstallPrompt = null;
    try {
      await event.prompt();
      const choice = await event.userChoice;
      // Aceptó: appinstalled lo oculta. Rechazó el prompt: quedan las
      // instrucciones manuales (el evento ya no se puede reutilizar).
      if (choice.outcome !== "accepted") setMode("manual");
    } catch {
      setMode("manual");
    }
  }

  function handleDismiss() {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* sin storage: solo se oculta ahora */
    }
    setMode(null);
  }

  const iconClass = "inline h-3.5 w-3.5 -translate-y-px align-middle";

  return (
    <>
      {/* Hueco al final de la página para que el panel no tape contenido. */}
      <div aria-hidden="true" className="h-40 md:hidden" />
      {/* Sobre la barra inferior (z-40) y dejando libre a la derecha la
          columna del botón "+" de la Agenda. */}
      <div
        role="region"
        aria-label="Instalar Orbyx"
        className="fixed left-3 right-[84px] z-30 max-w-sm rounded-2xl border p-3 shadow-lg md:hidden"
        style={{
          bottom: "calc(env(safe-area-inset-bottom) + 68px)",
          borderColor: "var(--border-color)",
          background: "var(--bg-card)",
        }}
      >
        <p className="text-sm font-semibold leading-5" style={{ color: "var(--text-main)" }}>
          Instala Orbyx en tu celular
        </p>
        {mode === "prompt" ? (
          <p className="mt-0.5 text-xs leading-5" style={{ color: "var(--text-muted)" }}>
            Abre tu agenda desde la pantalla de inicio.
          </p>
        ) : mode === "ios" ? (
          <p className="mt-0.5 text-xs leading-5" style={{ color: "var(--text-muted)" }}>
            Toca{" "}
            <Share aria-hidden="true" className={iconClass} style={{ color: "var(--accent-solid, #2563eb)" }} />{" "}
            <strong style={{ color: "var(--text-main)" }}>Compartir</strong> &gt;{" "}
            <SquarePlus aria-hidden="true" className={iconClass} />{" "}
            <strong style={{ color: "var(--text-main)" }}>Agregar a inicio</strong>.
          </p>
        ) : (
          <p className="mt-0.5 text-xs leading-5" style={{ color: "var(--text-muted)" }}>
            Toca el menú{" "}
            <EllipsisVertical aria-label="⋮" className={iconClass} style={{ color: "var(--text-main)" }} /> &gt;{" "}
            <strong style={{ color: "var(--text-main)" }}>Instalar app</strong>.
          </p>
        )}
        <div className="mt-2 flex justify-end gap-2">
          <button
            type="button"
            onClick={handleDismiss}
            className="inline-flex h-9 items-center rounded-xl px-3 text-xs font-semibold"
            style={{ color: "var(--text-muted)" }}
          >
            Ahora no
          </button>
          {mode === "prompt" ? (
            <button
              type="button"
              onClick={handleInstall}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold text-white"
              style={{ background: "var(--accent-solid, #2563eb)" }}
            >
              <Download className="h-3.5 w-3.5" />
              Instalar
            </button>
          ) : null}
        </div>
      </div>
    </>
  );
}
