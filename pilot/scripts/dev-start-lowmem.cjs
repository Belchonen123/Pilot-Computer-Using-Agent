/**
 * Same as `npm start` but sets PILOT_SKIP_TSC=1 so Webpack does not start the
 * fork-ts-checker process (saves a lot of RAM). Use when Task Manager memory is very high.
 *
 * On Windows, `npm` must be run with `shell: true` so the `.cmd` shim works.
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const pilotDir = path.join(__dirname, '..');
const env = { ...process.env, PILOT_SKIP_TSC: '1' };

const r = spawnSync('npm', ['start'], {
  stdio: 'inherit',
  cwd: pilotDir,
  env,
  /** Required on Windows; harmless elsewhere. */
  shell: true,
  windowsHide: true,
});
if (r.error) {
  process.stderr.write(String(r.error) + '\n');
  process.exit(1);
}
process.exit(r.status == null ? 1 : r.status);
