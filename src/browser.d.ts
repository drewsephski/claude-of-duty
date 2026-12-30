/// <reference types="@webgpu/types" />
// Vite substitution, game automation and optional browser APIs.
declare const __BUILD_STAMP__: string;

interface Window {
  __game: import('./game/Game.js').Game;
  __settings: typeof import('./core/Settings.js').Settings;
  __harness: ReturnType<typeof import('./core/Harness.js').installHarness>;
  __ready: boolean;
  webkitAudioContext?: typeof AudioContext;
  webkitOfflineAudioContext?: typeof OfflineAudioContext;
}

interface Navigator {
  keyboard?: {
    lock(codes: string[]): Promise<void>;
    unlock(): void;
  };
}
