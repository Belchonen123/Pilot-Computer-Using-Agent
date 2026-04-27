import 'dotenv/config';
import { Menu, Tray, app, dialog, nativeImage, shell } from 'electron';
import electronSquirrelStartup from 'electron-squirrel-startup';
import { onAgentStateChange } from './agent-state';
import { registerGlobalHotkeys, unregisterGlobalHotkeys } from './hotkeys';
import { broadcastAgentState } from './ipc-broadcast';
import { getLogsRootDirectory, initMainProcessLogging, log } from './logger';
import { resetAgentToIdle } from './kill-switch';
import {
  getTrayIconPath,
  registerAllMainIpc,
  setIsQuitting,
  showMainWindow,
} from './window';

onAgentStateChange((snapshot) => {
  broadcastAgentState(snapshot);
});

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (electronSquirrelStartup) {
  app.quit();
}

/** 1×1 pixel PNG; only used if `assets/tray-icon.png` fails to load. */
const TRAY_IMAGE_FALLBACK =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let tray: Tray | null = null;

function buildTrayContextMenu() {
  return Menu.buildFromTemplate([
    { label: 'Open Pilot', click: () => showMainWindow() },
    { label: 'Pause Agent', enabled: false },
    { type: 'separator' },
    { label: 'Reset to idle', click: () => resetAgentToIdle() },
    {
      label: 'Open logs folder',
      click: () => {
        const dir = getLogsRootDirectory();
        void shell.openPath(dir).then((err) => {
          if (err) {
            log.scope('tray').error('Open logs folder failed: %s', err);
          }
        });
      },
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        app.quit();
      },
    },
  ]);
}

function createTray() {
  log.scope('tray').info('create tray (icon + menu)');
  const fromPath = nativeImage.createFromPath(getTrayIconPath());
  const image = fromPath.isEmpty()
    ? nativeImage.createFromDataURL(TRAY_IMAGE_FALLBACK)
    : fromPath;
  if (fromPath.isEmpty()) {
    log
      .scope('tray')
      .error('could not load tray icon at %s', getTrayIconPath());
  }
  tray = new Tray(image);
  tray.setToolTip('Pilot');
  tray.setContextMenu(buildTrayContextMenu());
  tray.on('click', () => {
    showMainWindow();
  });
  log.scope('tray').info('tray ready');
}

app.on('before-quit', () => {
  setIsQuitting(true);
});

void app.whenReady().then(() => {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.pilot.pilot');
  } else {
    app.setAppUserModelId('pilot.pilot');
  }

  try {
    initMainProcessLogging();
  } catch (err) {
    console.error('[pilot] initMainProcessLogging failed:', err);
  }

  /** Must run before any renderer IPC (including `rlog` on mount). */
  try {
    registerAllMainIpc();
  } catch (err) {
    console.error('[pilot] registerAllMainIpc failed:', err);
  }

  try {
    log
      .scope('app')
      .info('pilot launch: version %s, packaged=%s', app.getVersion(), app.isPackaged);
    log.scope('app').info('log directory: %s', getLogsRootDirectory());
    if (!process.env.ANTHROPIC_API_KEY?.trim()) {
      log
        .scope('app')
        .warn(
          'ANTHROPIC_API_KEY is not set — add pilot/.env; API test will fail until then',
        );
      void dialog.showMessageBox({
        type: 'warning',
        title: 'Pilot',
        message: 'ANTHROPIC_API_KEY is not set.',
        detail:
          'Add your key to pilot/.env (see .env.example). The window will work; the API connection test will report missing_key until it is set.',
      });
    } else {
      log.scope('app').info('ANTHROPIC_API_KEY is set (value not logged)');
    }
  } catch (err) {
    console.error('[pilot] startup log failed:', err);
  }

  registerGlobalHotkeys();
  createTray();
  /** Windows/Linux: no `activate` event like macOS — show the UI on first launch. */
  showMainWindow();
}).catch((err: unknown) => {
  console.error('[pilot] app.whenReady failed:', err);
});

// Tray mode: do not exit when the last window is closed (it is hidden, not closed).
app.on('window-all-closed', () => {
  // Intentionally empty: process stays in the system tray.
});

app.on('activate', () => {
  if (process.platform === 'darwin') {
    showMainWindow();
  }
});

app.on('will-quit', () => {
  log.scope('app').info('app will-quit; cleaning up');
  unregisterGlobalHotkeys();
  if (tray) {
    tray.destroy();
    tray = null;
  }
});
