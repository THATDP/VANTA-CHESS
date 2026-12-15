"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { applyAppearance } from "@/customization/applyAppearance";
import { playSound } from "@/audio/sound";
import { getSettings, setSection, useSettings } from "@/settings/store";
import { Modal } from "@/components/ui/controls";
import { LogoMark } from "@/components/ui/Icon";
import { useShortcut } from "@/hooks/useShortcuts";

type ToastKind = "info" | "error" | "success";
interface ToastItem {
  id: number;
  text: string;
  kind: ToastKind;
}
interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
}

interface UiApi {
  toast: (text: string, kind?: ToastKind) => void;
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
}

const UiContext = createContext<UiApi | null>(null);

export function useUi(): UiApi {
  const ctx = useContext(UiContext);
  if (!ctx) throw new Error("useUi fora do AppProviders");
  return ctx;
}

const subscribeNoop = () => () => undefined;

export function AppProviders({ children }: { children: ReactNode }) {
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  return mounted ? <Inner>{children}</Inner> : <Splash />;
}

function Splash() {
  return (
    <div className="grid h-dvh place-items-center text-ink">
      <div className="flex flex-col items-center gap-4">
        <LogoMark size={44} />
        <div className="spinner" />
      </div>
    </div>
  );
}

function Inner({ children }: { children: ReactNode }) {
  const settings = useSettings();
  const router = useRouter();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [dialog, setDialog] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  const idRef = useRef(0);

  useEffect(() => {
    applyAppearance(settings.appearance);
  }, [settings.appearance]);

  const toast = useCallback((text: string, kind: ToastKind = "info") => {
    if (kind === "info" && !getSettings().interface.notifications) return;
    const id = ++idRef.current;
    setToasts((t) => [...t.slice(-2), { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 6000 : 3200);
  }, []);

  const confirm = useCallback(
    (opts: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setDialog({ ...opts, resolve });
      }),
    [],
  );

  useEffect(() => {
    const h = (e: Event) => toast(String((e as CustomEvent).detail), "error");
    window.addEventListener("vanta:error", h);
    return () => window.removeEventListener("vanta:error", h);
  }, [toast]);

  const api = useMemo(() => ({ toast, confirm }), [toast, confirm]);

  const close = (v: boolean) => {
    dialog?.resolve(v);
    setDialog(null);
  };

  useShortcut("toggleSound", () => {
    const on = !getSettings().audio.enabled;
    setSection("audio", { enabled: on });
    toast(on ? "Sons ativados" : "Sons desativados");
  });
  useShortcut("openSettings", () => router.push("/settings"));

  return (
    <UiContext.Provider value={api}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="toast" data-kind={t.kind} role={t.kind === "error" ? "alert" : "status"}>
            {t.text}
          </div>
        ))}
      </div>
      <Modal
        open={dialog !== null}
        onClose={() => close(false)}
        title={dialog?.title ?? ""}
        width="26rem"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => close(false)}>
              Cancelar
            </button>
            <button
              type="button"
              className={`btn ${dialog?.danger ? "btn-danger" : "btn-primary"}`}
              onClick={() => {
                playSound("ui");
                close(true);
              }}
              autoFocus
            >
              {dialog?.confirmLabel ?? "Confirmar"}
            </button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-dim">{dialog?.message}</p>
      </Modal>
    </UiContext.Provider>
  );
}
