/**
 * Concatenates first-party source into a single file for external code review.
 * Excludes: node_modules, .webpack, out, .git, .env (secrets), this bundle output.
 *
 * Usage: node scripts/bundle-for-review.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT_NAME = 'CODE_REVIEW_FULL_BUNDLE.md';
const OUT = path.join(ROOT, OUT_NAME);

const SKIP_DIRS = new Set([
  'node_modules',
  '.webpack',
  'out',
  '.git',
  'dist',
  '.cursor',
  'coverage',
]);

/** Basenames to skip */
const SKIP_FILES = new Set(['.env', OUT_NAME]);

const EXT_OK = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.cjs',
  '.mjs',
  '.json',
  '.md',
  '.css',
  '.html',
]);

const EXTRA_NAMES = new Set(['.gitignore', '.env.example']);

function shouldIncludeFile(relPosix, base, ext) {
  if (SKIP_FILES.has(base)) {
    return false;
  }
  if (EXTRA_NAMES.has(base)) {
    return true;
  }
  if (base.startsWith('.env') && base !== '.env.example') {
    return false;
  }
  return EXT_OK.has(ext);
}

function walk(dir, relDir, acc) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    const abs = path.join(dir, ent.name);
    const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
    const relPosix = rel.replace(/\\/g, '/');
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) {
        continue;
      }
      walk(abs, relPosix, acc);
    } else {
      const ext = path.extname(ent.name);
      if (!shouldIncludeFile(relPosix, ent.name, ext)) {
        continue;
      }
      acc.push({ abs, rel: relPosix });
    }
  }
}

function main() {
  const files = [];
  walk(ROOT, '', files);
  files.sort((a, b) => a.rel.localeCompare(b.rel, 'en'));

  const lines = [];
  lines.push('# Pilot — full codebase bundle for external review');
  lines.push('');
  lines.push('**Generated:** do not edit by hand; regenerate with `node scripts/bundle-for-review.cjs`.');
  lines.push('');
  lines.push('**Excluded:** `node_modules/`, `.webpack/`, `out/`, `.git/`, `.env` (use `.env.example` only), build caches.');
  lines.push('');
  lines.push(`**File count:** ${String(files.length)}`);
  lines.push('');
  lines.push('---');
  lines.push('');

  for (const { abs, rel } of files) {
    let body;
    try {
      body = fs.readFileSync(abs, 'utf8');
    } catch (e) {
      body = `<< read error: ${String(e)} >>`;
    }
    const ext = path.extname(rel).slice(1) || 'text';
    let fence = ext;
    if (ext === 'md') {
      fence = 'markdown';
    }
    lines.push(`## File: \`${rel}\``);
    lines.push('');
    lines.push('```' + fence);
    lines.push(body.replace(/\r\n/g, '\n'));
    // fence must close even if body ends without newline
    if (!body.endsWith('\n')) {
      lines.push('');
    }
    lines.push('```');
    lines.push('');
    lines.push('---');
    lines.push('');
  }

  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
  console.log('Wrote', OUT, `(${files.length} files)`);
}

main();
