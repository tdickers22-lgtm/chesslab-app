const KNIGHT = Math.sqrt(5);

export function knightPath(x1: number, y1: number, x2: number, y2: number): string | null {
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy), gap = KNIGHT - len;
  if (gap < -0.01 || gap > 0.5) return null;
  const tx = (dx / len) * KNIGHT, ty = (dy / len) * KNIGHT;
  const wide = Math.abs(tx) > Math.abs(ty), long = wide ? tx : ty, side = wide ? ty : tx;
  if (Math.abs(Math.abs(long) - 2) > 0.02 || Math.abs(Math.abs(side) - 1) > 0.02) return null;
  const n = (v: number) => String(Math.round(v * 1000) / 1000);
  const end = side - Math.sign(side) * gap;
  return wide
    ? `M${n(x1)},${n(y1)} H${n(x1 + long)} V${n(y1 + end)}`
    : `M${n(x1)},${n(y1)} V${n(y1 + long)} H${n(x1 + end)}`;
}

function bend(line: Element) {
  const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((k) => Number(line.getAttribute(k)));
  const d = knightPath(x1, y1, x2, y2);
  if (!d) return;
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  for (const a of Array.from(line.attributes)) if (!/^[xy][12]$/.test(a.name)) path.setAttribute(a.name, a.value);
  path.setAttribute('fill', 'none');
  path.setAttribute('d', d);
  line.replaceWith(path);
}

export function bendKnightArrows(board: Element): () => void {
  const seen = new MutationObserver((changes) => {
    for (const c of changes) for (const n of Array.from(c.addedNodes)) {
      if (!(n instanceof SVGElement) || !n.closest('.cg-shapes, .cg-shapes-below')) continue;
      if (n.tagName === 'line') bend(n); else n.querySelectorAll('line').forEach(bend);
    }
  });
  seen.observe(board, { childList: true, subtree: true });
  return () => seen.disconnect();
}
