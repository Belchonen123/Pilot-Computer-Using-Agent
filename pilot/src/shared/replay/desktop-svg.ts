import type { SimulatedDesktopState } from './replay-types';

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Draw the simulated desktop as an SVG picture. This is what the replay shows
 * wherever the real app would show a screenshot of the user's screen.
 */
export function renderDesktopSvg(s: SimulatedDesktopState): string {
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s.width} ${s.height}" width="${s.width}" height="${s.height}" font-family="Segoe UI, system-ui, sans-serif">`,
    `<rect width="${s.width}" height="${s.height}" fill="#1e293b"/>`,
    `<rect x="24" y="24" width="${s.width - 48}" height="${s.height - 48}" rx="10" fill="#f8fafc" stroke="#94a3b8"/>`,
    `<rect x="24" y="24" width="${s.width - 48}" height="40" rx="10" fill="#e2e8f0"/>`,
    `<text x="44" y="50" font-size="16" fill="#0f172a">${esc(s.windowTitle)}</text>`,
    `<text x="${s.width - 44}" y="50" font-size="13" fill="#475569" text-anchor="end">Simulated desktop</text>`,
  );
  for (const e of s.elements) {
    const [x, y, w, h] = e.rect;
    const focused = s.focusedId === e.id;
    if (e.kind === 'input') {
      const value = s.values[e.id] ?? '';
      parts.push(
        `<text x="${x}" y="${y - 10}" font-size="13" fill="#475569">${esc(e.label)}</text>`,
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="#ffffff" stroke="${focused ? '#2563eb' : '#94a3b8'}" stroke-width="${focused ? 3 : 1}"/>`,
        `<text x="${x + 14}" y="${y + 30}" font-size="18" fill="${value ? '#0f172a' : '#94a3b8'}">${esc(value || 'Empty')}${focused ? '<tspan fill="#2563eb">|</tspan>' : ''}</text>`,
      );
    } else {
      const done = Object.prototype.hasOwnProperty.call(s.committed, e.id);
      parts.push(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${done ? '#15803d' : '#2563eb'}"/>`,
        `<text x="${x + w / 2}" y="${y + h / 2 + 6}" font-size="16" fill="#ffffff" text-anchor="middle">${esc(e.label)}</text>`,
      );
    }
  }
  const commits = Object.values(s.committed);
  const status =
    commits.length > 0 ? `Saved: ${commits[commits.length - 1] ?? ''}` : 'Not saved';
  parts.push(
    `<text x="44" y="${s.height - 44}" font-size="15" fill="${commits.length > 0 ? '#15803d' : '#475569'}">${esc(status)}</text>`,
  );
  const [cx, cy] = s.cursor;
  parts.push(
    `<path d="M${cx} ${cy} l0 20 l5 -5 l4 9 l3 -1 l-4 -9 l7 0 z" fill="#0f172a" stroke="#ffffff" stroke-width="1.5"/>`,
    '</svg>',
  );
  return parts.join('');
}

export function desktopSvgDataUrl(s: SimulatedDesktopState): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderDesktopSvg(s))}`;
}
