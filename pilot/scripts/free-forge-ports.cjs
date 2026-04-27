/**
 * Forge WebpackPlugin needs two TCP ports (dev server + web-multi-logger). If a prior
 * `electron-forge start` was killed without releasing them, the next start fails with
 * `listen EADDRINUSE` — often *without* a clear line in the Listr UI.
 *
 * `npx kill-port` can miss Windows listeners; we also `taskkill` every PID that netstat
 * reports on these ports. Values must match `port` / `loggerPort` in `forge.config.ts`.
 */
const { execFileSync, spawnSync } = require('node:child_process');
const os = require('node:os');

/** @type {number[]} */
const PORTS = [49810, 49811];

function sleepSync(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    /* busy-wait; script is short-lived */
  }
}

/**
 * PIDs with LISTENING sockets on `port` (Windows netstat).
 * @param {number} port
 * @returns {string[]}
 */
function listeningPidsWin(port) {
  const r = spawnSync('netstat', ['-ano'], { encoding: 'utf8' });
  const out = r.stdout || '';
  const pids = new Set();
  const portSuffix = `:${port}`;
  for (const line of out.split(/\r?\n/)) {
    if (!line.includes('LISTENING')) {
      continue;
    }
    if (!line.includes(portSuffix)) {
      continue;
    }
    // "TCP  0.0.0.0:49810  ...  LISTENING  12345" — last token is PID
    const parts = line.trim().split(/\s+/);
    const pid = parts[parts.length - 1];
    if (/^\d+$/.test(pid) && pid !== '0' && pid !== '4') {
      pids.add(pid);
    }
  }
  return [...pids];
}

function killPidWin(pid) {
  try {
    execFileSync('taskkill', ['/F', '/PID', pid], { stdio: 'ignore' });
    process.stdout.write(`Process on PID ${pid} killed (Forge dev port cleanup).\n`);
  } catch {
    /* already exited */
  }
}

function anyPortBusyWin() {
  return PORTS.some((p) => listeningPidsWin(p).length > 0);
}

function freePortsWin() {
  for (const port of PORTS) {
    for (const pid of listeningPidsWin(port)) {
      killPidWin(pid);
    }
  }
}

if (os.platform() === 'win32') {
  for (let attempt = 0; attempt < 20; attempt++) {
    freePortsWin();
    try {
      execFileSync(
        'npx',
        ['kill-port', ...PORTS.map(String)],
        { stdio: 'inherit', cwd: require('node:path').join(__dirname, '..') },
      );
    } catch {
      /* kill-port exits 1 if nothing to kill */
    }
    sleepSync(500);
    if (!anyPortBusyWin()) {
      process.exit(0);
    }
  }
  process.stderr.write(
    `[pilot] Ports ${PORTS.join(', ')} still busy after cleanup. End any leftover "Node" or Electron dev tasks in Task Manager, then retry.\n`,
  );
  process.exit(1);
}

// Non-Windows: keep kill-port only
for (let attempt = 0; attempt < 12; attempt++) {
  try {
    execFileSync(
      'npx',
      ['kill-port', ...PORTS.map(String)],
      { stdio: 'inherit', cwd: require('node:path').join(__dirname, '..') },
    );
  } catch {
    /* ignore */
  }
  sleepSync(400);
}
process.exit(0);
