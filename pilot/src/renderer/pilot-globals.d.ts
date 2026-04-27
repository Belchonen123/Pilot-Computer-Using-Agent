import type { PilotBridge } from './pilot-types';

export {};

declare global {
  interface Window {
    /** Injected by Electron preload; absent in a plain browser (e.g. Simple Browser on the dev server). */
    pilot?: PilotBridge;
  }
}
