/**
 * Main → renderer: result of a screen capture (preview + metadata only; never log dataUrl).
 */
export type UiScreenCaptureResult = {
  dataUrl: string;
  takenAt: string;
  /** Debug directory filename only (e.g. `1714123456-ui-capture.png`). */
  debugFilename: string;
  width: number;
  height: number;
  claudeMaxSide: number;
};
