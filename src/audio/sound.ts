import type { MoveRecord } from "@/core/chess/types";
import { getSettings } from "@/settings/store";

/**
 * Sons sintetizados com Web Audio (sem arquivos, sem licenças a verificar).
 * Cada som é curto, grave e discreto: batida de madeira filtrada.
 */
type SoundKind = "move" | "capture" | "check" | "castle" | "promote" | "end" | "start" | "ui" | "error";

let ctx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;
/**
 * O Firefox bloqueia (e avisa no console) qualquer AudioContext criado ou
 * retomado fora de um gesto do usuário. Por isso o contexto só é criado
 * depois do primeiro gesto (toque, clique ou tecla) e a retomada acontece
 * exclusivamente dentro desse gesto ou de ativação transitória do usuário.
 */
let gestureSeen = false;
let listenersInstalled = false;

function audioCtor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  return (
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ??
    null
  );
}

function ensureCtx(): AudioContext | null {
  if (ctx) return ctx;
  if (!gestureSeen) return null;
  const Ctor = audioCtor();
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    return null;
  }
  return ctx;
}

function hasTransientActivation(): boolean {
  if (typeof navigator === "undefined") return false;
  const activation = (navigator as Navigator & { userActivation?: { isActive?: boolean } }).userActivation;
  return activation ? activation.isActive === true : false;
}

function unlock() {
  gestureSeen = true;
  const c = ensureCtx();
  if (c && c.state === "suspended") void c.resume().catch(() => undefined);
}

function installUnlockListeners() {
  if (typeof window === "undefined" || listenersInstalled) return;
  listenersInstalled = true;
  const options: AddEventListenerOptions = { passive: true, capture: true };
  for (const type of ["pointerdown", "keydown", "touchstart", "click"] as const) {
    window.addEventListener(type, unlock, options);
  }
}

installUnlockListeners();

function getNoise(c: AudioContext): AudioBuffer {
  if (!noiseBuffer) {
    noiseBuffer = c.createBuffer(1, c.sampleRate * 0.3, c.sampleRate);
    const d = noiseBuffer.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuffer;
}

function thock(c: AudioContext, out: AudioNode, t: number, freq: number, gain: number, decay: number) {
  const src = c.createBufferSource();
  src.buffer = getNoise(c);
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = freq;
  bp.Q.value = 1.4;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  src.connect(bp).connect(g).connect(out);
  src.start(t);
  src.stop(t + decay + 0.02);

  const o = c.createOscillator();
  const og = c.createGain();
  o.type = "sine";
  o.frequency.setValueAtTime(freq * 0.45, t);
  o.frequency.exponentialRampToValueAtTime(freq * 0.2, t + decay);
  og.gain.setValueAtTime(gain * 0.8, t);
  og.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  o.connect(og).connect(out);
  o.start(t);
  o.stop(t + decay + 0.02);
}

function tone(c: AudioContext, out: AudioNode, t: number, freq: number, dur: number, gain: number, type: OscillatorType = "sine") {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export function playSound(kind: SoundKind) {
  const s = getSettings().audio;
  if (!s.enabled) return;
  const allowed: Record<SoundKind, boolean> = {
    move: s.move,
    capture: s.capture,
    check: s.check,
    castle: s.move,
    promote: s.move,
    end: s.gameEnd,
    start: s.gameEnd,
    ui: s.ui,
    error: s.ui,
  };
  if (!allowed[kind]) return;
  // Antes de qualquer gesto o som é ignorado sem criar o AudioContext:
  // nada de avisos de autoplay no console (e o motor não tem relação com isso).
  const c = ensureCtx();
  if (!c) return;
  if (c.state === "suspended") {
    // Retomar fora de um gesto gera o aviso de autoplay do Firefox; só
    // tentamos quando o navegador confirma ativação transitória do usuário.
    if (!hasTransientActivation()) return;
    void c.resume().catch(() => undefined);
  }
  const master = c.createGain();
  master.gain.value = Math.max(0, Math.min(1, s.volume / 100)) * 0.9;
  master.connect(c.destination);
  const t = c.currentTime + 0.005;

  switch (kind) {
    case "move":
      thock(c, master, t, 900, 0.55, 0.09);
      break;
    case "capture":
      thock(c, master, t, 1400, 0.8, 0.12);
      thock(c, master, t + 0.035, 700, 0.6, 0.14);
      break;
    case "castle":
      thock(c, master, t, 800, 0.5, 0.09);
      thock(c, master, t + 0.12, 1000, 0.5, 0.09);
      break;
    case "promote":
      thock(c, master, t, 900, 0.5, 0.09);
      tone(c, master, t + 0.06, 880, 0.25, 0.12);
      tone(c, master, t + 0.12, 1320, 0.3, 0.1);
      break;
    case "check":
      thock(c, master, t, 900, 0.5, 0.09);
      tone(c, master, t + 0.04, 520, 0.22, 0.14, "triangle");
      break;
    case "end":
      tone(c, master, t, 392, 0.5, 0.16, "triangle");
      tone(c, master, t + 0.14, 330, 0.55, 0.14, "triangle");
      tone(c, master, t + 0.3, 262, 0.8, 0.14, "triangle");
      break;
    case "start":
      tone(c, master, t, 330, 0.25, 0.1, "triangle");
      tone(c, master, t + 0.1, 440, 0.35, 0.1, "triangle");
      break;
    case "ui":
      tone(c, master, t, 1200, 0.05, 0.06);
      break;
    case "error":
      tone(c, master, t, 180, 0.14, 0.14, "triangle");
      break;
  }
}

export function soundForMove(m: Pick<MoveRecord, "captured" | "check" | "flags" | "promotion">): SoundKind {
  if (m.check) return "check";
  if (m.promotion) return "promote";
  if (m.flags.includes("k") || m.flags.includes("q")) return "castle";
  if (m.captured) return "capture";
  return "move";
}

export function haptic(ms = 10) {
  if (typeof navigator === "undefined" || !getSettings().interface.haptics) return;
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* sem suporte */
  }
}
