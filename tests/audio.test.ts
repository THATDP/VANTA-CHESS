// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  state: AudioContextState = "suspended";
  currentTime = 0;
  destination = {};
  sampleRate = 48_000;
  resumeCalls = 0;

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  resume() {
    this.resumeCalls += 1;
    this.state = "running";
    return Promise.resolve();
  }

  createBuffer(_channels: number, length: number, sampleRate: number) {
    return { getChannelData: () => new Float32Array(length), length, sampleRate };
  }

  createBufferSource() {
    return {
      buffer: null,
      connect: (node: unknown) => node,
      start: () => undefined,
      stop: () => undefined,
    };
  }

  createBiquadFilter() {
    return { type: "", frequency: { value: 0 }, Q: { value: 0 }, connect: (node: unknown) => node };
  }

  createGain() {
    return {
      gain: {
        value: 0,
        setValueAtTime: () => undefined,
        exponentialRampToValueAtTime: () => undefined,
      },
      connect: (node: unknown) => node,
    };
  }

  createOscillator() {
    return {
      type: "",
      frequency: {
        value: 0,
        setValueAtTime: () => undefined,
        exponentialRampToValueAtTime: () => undefined,
      },
      connect: (node: unknown) => node,
      start: () => undefined,
      stop: () => undefined,
    };
  }
}

type LoadedSound = typeof import("@/audio/sound");

let sound: LoadedSound;

beforeEach(async () => {
  FakeAudioContext.instances = [];
  vi.resetModules();
  (window as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext;
  Object.defineProperty(navigator, "userActivation", {
    configurable: true,
    value: { isActive: false },
  });
  sound = await import("@/audio/sound");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("áudio: política de autoplay", () => {
  it("não cria AudioContext antes de um gesto do usuário", () => {
    sound.playSound("move");
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it("cria e desbloqueia o AudioContext dentro do gesto (pointerdown)", () => {
    window.dispatchEvent(new Event("pointerdown"));
    // Cada tipo de gesto registrado pode desbloquear; o contexto é único.
    expect(FakeAudioContext.instances.length).toBeGreaterThanOrEqual(1);
    const ctx = FakeAudioContext.instances[0];
    expect(ctx.resumeCalls).toBeGreaterThanOrEqual(1);
    const resumes = ctx.resumeCalls;
    sound.playSound("move");
    // O contexto já está em execução: o som toca sem nova chamada a resume().
    expect(ctx.resumeCalls).toBe(resumes);
  });

  it("não chama resume() fora de gesto quando o contexto segue suspenso", () => {
    window.dispatchEvent(new Event("pointerdown"));
    const ctx = FakeAudioContext.instances[0];
    ctx.state = "suspended";
    (navigator as unknown as { userActivation: { isActive: boolean } }).userActivation.isActive = false;
    sound.playSound("move");
    expect(ctx.resumeCalls).toBe(1);
  });

  it("retoma o contexto quando há ativação transitória do usuário", () => {
    window.dispatchEvent(new Event("pointerdown"));
    const ctx = FakeAudioContext.instances[0];
    ctx.state = "suspended";
    (navigator as unknown as { userActivation: { isActive: boolean } }).userActivation.isActive = true;
    sound.playSound("move");
    expect(ctx.resumeCalls).toBe(2);
  });

  it("som desativado nas configurações não dispara áudio", async () => {
    const { setSection } = await import("@/settings/store");
    setSection("audio", { enabled: false });
    window.dispatchEvent(new Event("keydown"));
    const ctx = FakeAudioContext.instances[0];
    const before = ctx.resumeCalls;
    sound.playSound("move");
    expect(ctx.resumeCalls).toBe(before);
    setSection("audio", { enabled: true });
  });
});
