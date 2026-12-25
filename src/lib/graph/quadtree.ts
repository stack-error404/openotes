/** Quadtree em arrays planos, reconstruída a cada passo, para repulsão e colisão. */
export interface Body {
  x: number;
  y: number;
  r: number;
  m: number;
  vx: number;
  vy: number;
}

const MAX_DEPTH = 14;
const THETA_SQ = 0.9 * 0.9;
const MAX_RANGE_SQ = 900 * 900;

interface Cell {
  cx: number;
  cy: number;
  half: number;
  mass: number;
  mx: number;
  my: number;
  maxR: number;
  items: number[];
  children: (Cell | null)[] | null;
}

export class QuadTree {
  private root: Cell | null = null;

  build(bodies: Body[]): void {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const b of bodies) {
      if (b.x < minX) minX = b.x;
      if (b.y < minY) minY = b.y;
      if (b.x > maxX) maxX = b.x;
      if (b.y > maxY) maxY = b.y;
    }
    const half = Math.max(maxX - minX, maxY - minY, 1) / 2 + 1;
    this.root = cell((minX + maxX) / 2, (minY + maxY) / 2, half);
    for (let i = 0; i < bodies.length; i++) insert(this.root, bodies, i, 0);
  }

  repel(bodies: Body[], i: number, charge: number, ax: Float64Array, ay: Float64Array): void {
    const body = bodies[i];
    const stack: Cell[] = this.root ? [this.root] : [];
    let fx = 0;
    let fy = 0;
    while (stack.length) {
      const node = stack.pop()!;
      const dx = body.x - node.mx;
      const dy = body.y - node.my;
      const d2 = dx * dx + dy * dy;
      const size = node.half * 2;
      if (node.children && size * size >= THETA_SQ * d2) {
        for (const child of node.children) if (child) stack.push(child);
        continue;
      }
      if (d2 > MAX_RANGE_SQ) continue;
      const mass = node.children ? node.mass : node.items.length - (node.items.includes(i) ? 1 : 0);
      if (mass <= 0) continue;
      const k = (charge * mass) / Math.max(d2, 400);
      fx += dx * k;
      fy += dy * k;
    }
    ax[i] += fx;
    ay[i] += fy;
  }

  /** Separa o corpo `i` dos que o sobrepõem. Retorna o maior empurrão aplicado. */
  collide(bodies: Body[], i: number, pad: number, fixed: number): number {
    const a = bodies[i];
    const stack: Cell[] = this.root ? [this.root] : [];
    let pushed = 0;
    while (stack.length) {
      const node = stack.pop()!;
      const reach = a.r + node.maxR + pad;
      if (Math.abs(a.x - node.cx) > node.half + reach || Math.abs(a.y - node.cy) > node.half + reach) continue;
      if (node.children) {
        for (const child of node.children) if (child) stack.push(child);
        continue;
      }
      for (const j of node.items) {
        if (j <= i) continue;
        const b = bodies[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const min = a.r + b.r + pad;
        let d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        if (d2 < 0.0001) {
          dx = Math.cos(j) * 0.1;
          dy = Math.sin(j) * 0.1;
          d2 = 0.01;
        }
        const dist = Math.sqrt(d2);
        const overlap = ((min - dist) / dist) * 0.6;
        // O mais leve cede mais; o arrastado não cede.
        const shareA = i === fixed ? 0 : j === fixed ? 1 : b.m / (a.m + b.m);
        const shareB = i === fixed ? 1 : j === fixed ? 0 : a.m / (a.m + b.m);
        a.x -= dx * overlap * shareA;
        a.y -= dy * overlap * shareA;
        b.x += dx * overlap * shareB;
        b.y += dy * overlap * shareB;
        const amount = (min - dist) * 0.6;
        if (amount > pushed) pushed = amount;
      }
    }
    return pushed;
  }
}

function cell(cx: number, cy: number, half: number): Cell {
  return { cx, cy, half, mass: 0, mx: 0, my: 0, maxR: 0, items: [], children: null };
}

function insert(node: Cell, bodies: Body[], i: number, depth: number): void {
  const body = bodies[i];
  node.mx = (node.mx * node.mass + body.x) / (node.mass + 1);
  node.my = (node.my * node.mass + body.y) / (node.mass + 1);
  node.mass += 1;
  if (body.r > node.maxR) node.maxR = body.r;

  if (!node.children) {
    if (node.items.length === 0 || depth >= MAX_DEPTH) {
      node.items.push(i);
      return;
    }
    const existing = node.items;
    node.items = [];
    node.children = [null, null, null, null];
    for (const j of existing) insertChild(node, bodies, j, depth);
  }
  insertChild(node, bodies, i, depth);
}

function insertChild(node: Cell, bodies: Body[], i: number, depth: number): void {
  const body = bodies[i];
  const east = body.x >= node.cx;
  const south = body.y >= node.cy;
  const q = (east ? 1 : 0) + (south ? 2 : 0);
  const half = node.half / 2;
  const children = node.children!;
  children[q] ??= cell(node.cx + (east ? half : -half), node.cy + (south ? half : -half), half);
  insert(children[q]!, bodies, i, depth + 1);
}
