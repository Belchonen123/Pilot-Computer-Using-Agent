import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

import { type Display, type Rectangle, app, desktopCapturer, screen } from 'electron';
import sharp from 'sharp';

import { log } from '../logger';
import type { UiScreenCaptureResult } from '../../shared/screenshot-capture';

const pExecFile = promisify(execFile);

const SCOPE = 'screenshot';

/**
 * Longest side for `resizeForClaude` (`fit: 'inside'`). **Smaller = fewer vision tokens
 * and lower $/step.** Do not raise this just to "fix" clicks: `agent.ts` maps model
 * coordinates to physical screen pixels when this downscales the capture.
 * @internal for tests.
 */
export const CLAUDE_MAX_PIXEL = 1568;

/**
 * Resizes the image so the longest side is at most `CLAUDE_MAX_PIXEL`; keeps aspect ratio.
 * Returns base64 PNG (not a data: URL; no newlines).
 */
export async function resizeForClaude(buffer: Buffer): Promise<string> {
  const out = await sharp(buffer)
    .resize({
      width: CLAUDE_MAX_PIXEL,
      height: CLAUDE_MAX_PIXEL,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .png()
    .toBuffer();
  return out.toString('base64');
}

/**
 * Verifies the same resize as `resizeForClaude` would apply (for logging / QA).
 */
export async function claudeResizeDimensions(
  buffer: Buffer,
): Promise<{ width: number; height: number; maxSide: number }> {
  const out = await sharp(buffer)
    .resize({
      width: CLAUDE_MAX_PIXEL,
      height: CLAUDE_MAX_PIXEL,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .png()
    .toBuffer();
  const m = await sharp(out).metadata();
  const w = m.width ?? 0;
  const h = m.height ?? 0;
  return { width: w, height: h, maxSide: Math.max(w, h) };
}

/**
 * Writes PNG bytes under %APPDATA%/pilot/debug/ for local inspection.
 * @returns The **filename only** (no path) on success; caller should log this, not the buffer.
 */
export function saveDebugScreenshot(buffer: Buffer, label: string): string {
  const dir = path.join(app.getPath('appData'), 'pilot', 'debug');
  fs.mkdirSync(dir, { recursive: true });
  const safe = String(label)
    .replace(/[^\w.-]+/g, '_')
    .slice(0, 64);
  const name = `${Date.now()}-${safe || 'shot'}.png`;
  const fp = path.join(dir, name);
  fs.writeFileSync(fp, buffer);
  return name;
}

function physicalSizeForDisplay(d: Display): { width: number; height: number } {
  if (process.platform === 'win32') {
    const r = screen.dipToScreenRect(null, d.bounds);
    return { width: r.width, height: r.height };
  }
  return {
    width: Math.round(d.size.width),
    height: Math.round(d.size.height),
  };
}

async function getScreenPngForDisplay(d: Display): Promise<Buffer> {
  const { width: tw, height: th } = physicalSizeForDisplay(d);
  const maxDim = Math.max(tw, th, 1);
  const size = Math.min(8192, maxDim);
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    fetchWindowIcons: false,
    thumbnailSize: { width: size, height: size },
  });
  const idStr = String(d.id);
  const src =
    sources.find((s) => s.display_id === idStr) || sources[0];
  if (!src) {
    log.scope(SCOPE).error('getScreenPngForDisplay: no screen sources (display %s)', idStr);
    throw new Error('No desktop screen source available for capture');
  }
  return src.thumbnail.toPNG();
}

/**
 * Entire **primary** display, PNG.
 */
export async function captureScreen(): Promise<Buffer> {
  return getScreenPngForDisplay(screen.getPrimaryDisplay());
}

type ForegroundRect = { left: number; top: number; right: number; bottom: number };

function getForegroundWindowRectWin32(): Promise<ForegroundRect | null> {
  if (process.platform !== 'win32') {
    return Promise.resolve(null);
  }
  const ps = `Add-Type @"
using System; using System.Runtime.InteropServices;
public class U { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; } }
"@
$h = [U]::GetForegroundWindow()
if ($h -eq [IntPtr]::Zero) { Write-Output "ERR"; exit 0 }
$r = New-Object U+RECT; [void][U]::GetWindowRect($h, [ref]$r)
Write-Output ($r.L.ToString() + "," + $r.T.ToString() + "," + $r.R.ToString() + "," + $r.B.ToString())`;
  return pExecFile(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps],
    { windowsHide: true, timeout: 8000, maxBuffer: 64 * 1024 },
  )
    .then((r) => {
      const o = (r.stdout ?? '').trim();
      if (o === 'ERR' || !o) {
        return null;
      }
      const parts = o.split(',');
      if (parts.length !== 4) {
        return null;
      }
      const left = Number.parseInt(parts[0] ?? '', 10);
      const top = Number.parseInt(parts[1] ?? '', 10);
      const right = Number.parseInt(parts[2] ?? '', 10);
      const bottom = Number.parseInt(parts[3] ?? '', 10);
      if (
        [left, top, right, bottom].some((n) => Number.isNaN(n)) ||
        right <= left ||
        bottom <= top
      ) {
        return null;
      }
      return { left, top, right, bottom } satisfies ForegroundRect;
    })
    .catch((e: unknown) => {
      log
        .scope(SCOPE)
        .warn('foreground window rect failed: %s', e instanceof Error ? e.message : String(e));
      return null;
    });
}

function displayForPhysicalPoint(phys: { x: number; y: number }): Display | null {
  const all = screen.getAllDisplays();
  for (const d of all) {
    if (process.platform === 'win32') {
      const r = screen.dipToScreenRect(null, d.bounds);
      if (
        phys.x >= r.x &&
        phys.x < r.x + r.width &&
        phys.y >= r.y &&
        phys.y < r.y + r.height
      ) {
        return d;
      }
    } else {
      const b = d.bounds;
      if (
        phys.x >= b.x &&
        phys.x < b.x + b.width &&
        phys.y >= b.y &&
        phys.y < b.y + b.height
      ) {
        return d;
      }
    }
  }
  return null;
}

function rectPhysicalToCrop(
  imageWidth: number,
  imageHeight: number,
  displayPhys: Rectangle,
  win: ForegroundRect,
): { left: number; top: number; width: number; height: number } | null {
  const physW = Math.max(1, displayPhys.width);
  const physH = Math.max(1, displayPhys.height);
  const sx = imageWidth / physW;
  const sy = imageHeight / physH;
  const leftF = (win.left - displayPhys.x) * sx;
  const topF = (win.top - displayPhys.y) * sy;
  const widthF = (win.right - win.left) * sx;
  const heightF = (win.bottom - win.top) * sy;
  let left = Math.round(leftF);
  let top = Math.round(topF);
  let width = Math.round(widthF);
  let height = Math.round(heightF);
  left = Math.max(0, Math.min(left, imageWidth - 1));
  top = Math.max(0, Math.min(top, imageHeight - 1));
  width = Math.min(width, imageWidth - left);
  height = Math.min(height, imageHeight - top);
  if (width < 2 || height < 2) {
    return null;
  }
  return { left, top, width, height };
}

/**
 * Foreground window: full-screen capture of the **monitor that contains the window**,
 * then crop via Win32 + sharp. Fails over to `captureScreen()` (primary) if rect/crop
 * cannot be determined.
 * On non-Windows, same as `captureScreen()`.
 */
export async function captureActiveWindow(): Promise<Buffer> {
  if (process.platform !== 'win32') {
    return captureScreen();
  }
  const win = await getForegroundWindowRectWin32();
  if (!win) {
    log.scope(SCOPE).info('active window: no Win32 rect, fallback to primary full screen');
    return captureScreen();
  }
  const centerPhys = { x: (win.left + win.right) / 2, y: (win.top + win.bottom) / 2 };
  const display = displayForPhysicalPoint(centerPhys);
  if (!display) {
    log
      .scope(SCOPE)
      .info('active window: no display for point, fallback to primary full screen');
    return captureScreen();
  }
  const displayPhys = screen.dipToScreenRect(null, display.bounds);
  const full = await getScreenPngForDisplay(display);
  const meta = await sharp(full).metadata();
  const iw = meta.width ?? 0;
  const ih = meta.height ?? 0;
  if (iw < 2 || ih < 2) {
    log
      .scope(SCOPE)
      .warn('active window: bad image size, fallback to primary full screen');
    return captureScreen();
  }
  const crop = rectPhysicalToCrop(iw, ih, displayPhys, win);
  if (!crop) {
    log.scope(SCOPE).info('active window: crop failed, fallback to primary full screen');
    return captureScreen();
  }
  return sharp(full).extract(crop).png().toBuffer();
}

/**
 * `captureScreen` + debug save + payload for the renderer. Logs only filename and dimensions.
 */
export async function runUiScreenCaptureForRenderer(): Promise<UiScreenCaptureResult> {
  const buffer = await captureScreen();
  const debugFilename = saveDebugScreenshot(buffer, 'ui-capture');
  const meta = await sharp(buffer).metadata();
  const cl = await claudeResizeDimensions(buffer);
  log
    .scope(SCOPE)
    .info(
      'ui capture: saved %s, size %d×%d, claudeResize max side %d',
      debugFilename,
      meta.width ?? 0,
      meta.height ?? 0,
      cl.maxSide,
    );
  return {
    dataUrl: `data:image/png;base64,${buffer.toString('base64')}`,
    takenAt: new Date().toISOString(),
    debugFilename,
    width: meta.width ?? 0,
    height: meta.height ?? 0,
    claudeMaxSide: cl.maxSide,
  };
}
