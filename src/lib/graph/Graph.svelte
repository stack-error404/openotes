<script lang="ts">
  import { onMount } from 'svelte';
  import type { GraphData, GraphDisplay, GraphMode, Point } from './types';
  import { brainLayout } from '../brain';
  import { DEFAULT_DISPLAY, GraphSimulation } from './simulation';
  import {
    createRenderScratch,
    drawGraph,
    readColors,
    screenToWorld,
  } from './render';

  let {
    graph,
    mode = 'brain',
    display = DEFAULT_DISPLAY,
    replay = 0,
    onopen,
  }: {
    graph: GraphData;
    mode?: GraphMode;
    display?: GraphDisplay;
    replay?: number;
    onopen?: (id: string) => void;
  } = $props();

  let canvas: HTMLCanvasElement;
  let ctx: CanvasRenderingContext2D | null = null;
  const sim = new GraphSimulation();
  const scratch = createRenderScratch();
  const view = { x: 0, y: 0, scale: 1 };
  let colors = readColors();

  let selectedId: string | null = null;
  let selectedIndex = -1;

  // Dimensões cacheadas para evitar getBoundingClientRect() em todo pointermove.
  let viewW = 0;
  let viewH = 0;
  let rectLeft = 0;
  let rectTop = 0;
  let fitted = false;

  // Estado de gestos (toque / mouse) sem alocações por quadro.
  const pointers = new Map<number, Point>();
  let draggingId: string | null = null;
  let tapNodeId: string | null = null;
  let tapStartX = 0;
  let tapStartY = 0;
  let tapMoved = false;
  let panning = false;
  let panLastX = 0;
  let panLastY = 0;
  let panLastTime = 0;
  let inertiaVx = 0;
  let inertiaVy = 0;
  let pinchDistance = 0;
  let pinchCenterX = 0;
  let pinchCenterY = 0;
  let fastGesture = false;

  const TAP_TOLERANCE = 10;

  // Interpolação suave do zoom por roda do mouse.
  let zoomActive = false;
  let zoomTargetScale = 1;
  let zoomTargetX = 0;
  let zoomTargetY = 0;

  let dirty = true;
  let mounted = false;
  let raf = 0;
  let lastFrameTime = 0;
  let lastReplay = 0;

  const MIN_SCALE = 0.08;
  const MAX_SCALE = 3.0;

  function schedule() {
    if (!mounted || raf) return;
    raf = requestAnimationFrame(tick);
  }

  function fitToView() {
    if (!sim.nodes.length || !viewW || !viewH) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    // No Cérebro enquadra a silhueta inteira, mesmo com poucas notas.
    const points = mode === 'brain' ? brainLayout.outline : sim.nodes;
    for (let i = 0; i < points.length; i++) {
      const n = points[i];
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    const width = Math.max(maxX - minX, 900);
    const height = Math.max(maxY - minY, 650);
    view.scale = Math.min(viewW / width, viewH / height) * (mode === 'brain' ? 0.92 : 0.82);
    view.x = -((minX + maxX) / 2) * view.scale;
    view.y = -((minY + maxY) / 2) * view.scale;
    zoomTargetScale = view.scale;
    zoomTargetX = view.x;
    zoomTargetY = view.y;
    fitted = true;
  }

  function updateRect() {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    rectLeft = rect.left;
    rectTop = rect.top;
    viewW = rect.width;
    viewH = rect.height;
  }

  function resize() {
    if (!canvas) return;
    updateRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(viewW * dpr));
    canvas.height = Math.max(1, Math.round(viewH * dpr));
    ctx = canvas.getContext('2d', { alpha: false });
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!fitted) fitToView();
    dirty = true;
    schedule();
  }

  function draw() {
    if (!ctx || !viewW || !viewH) return;
    drawGraph(ctx, sim.nodes, sim.linkA, sim.linkB, view, viewW, viewH, colors, {
      selectedIndex,
      display,
      mode,
      outline: brainLayout.outline,
      fastGesture,
      scratch,
    });
  }

  function tick(now: number) {
    raf = 0;
    const dt = lastFrameTime ? Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000)) : 1 / 60;
    lastFrameTime = now;

    let animating = false;

    // 1) Zoom suave (roda do mouse).
    if (zoomActive) {
      const k = 1 - Math.exp(-16 * dt);
      view.scale += (zoomTargetScale - view.scale) * k;
      view.x += (zoomTargetX - view.x) * k;
      view.y += (zoomTargetY - view.y) * k;
      if (
        Math.abs(zoomTargetScale - view.scale) < 0.0008 &&
        Math.abs(zoomTargetX - view.x) < 0.25 &&
        Math.abs(zoomTargetY - view.y) < 0.25
      ) {
        view.scale = zoomTargetScale;
        view.x = zoomTargetX;
        view.y = zoomTargetY;
        zoomActive = false;
      } else {
        animating = true;
      }
      dirty = true;
    }

    // 2) Inércia suave do pan após soltar o dedo/mouse.
    const hasInertia = !panning && pointers.size === 0 && (Math.abs(inertiaVx) > 8 || Math.abs(inertiaVy) > 8);
    if (hasInertia) {
      view.x += inertiaVx * dt;
      view.y += inertiaVy * dt;
      const decay = Math.exp(-5.8 * dt);
      inertiaVx *= decay;
      inertiaVy *= decay;
      if (Math.abs(inertiaVx) <= 8 && Math.abs(inertiaVy) <= 8) {
        inertiaVx = 0;
        inertiaVy = 0;
      } else {
        animating = true;
      }
      dirty = true;
    }

    // Durante pinça ou inércia rápida, oculta rótulos para segurar 120 Hz no iPhone.
    const speed = Math.hypot(inertiaVx, inertiaVy);
    const nextFast = pointers.size === 2 || (hasInertia && speed > 180) || (zoomActive && Math.abs(zoomTargetScale - view.scale) > 0.04);
    if (nextFast !== fastGesture) {
      fastGesture = nextFast;
      dirty = true;
    }

    // 3) Física independente da taxa de quadros.
    const moving = sim.step(dt);

    if (moving || dirty) {
      draw();
      dirty = false;
    }

    // Para o rAF completamente quando estiver ocioso.
    if (moving || animating || pointers.size > 0 || dirty) {
      schedule();
    } else {
      lastFrameTime = 0;
      if (fastGesture) {
        fastGesture = false;
        draw();
      }
    }
  }

  function pointerPos(event: PointerEvent): Point {
    return { x: event.clientX - rectLeft, y: event.clientY - rectTop };
  }

  function getTwoPointers(): [Point, Point] | null {
    const it = pointers.values();
    const a = it.next();
    if (a.done) return null;
    const b = it.next();
    if (b.done) return null;
    return [a.value, b.value];
  }

  function down(e: PointerEvent) {
    updateRect();
    canvas.setPointerCapture(e.pointerId);
    const p = pointerPos(e);
    pointers.set(e.pointerId, p);

    // Interrompe inércia e zoom pendente ao tocar.
    inertiaVx = 0;
    inertiaVy = 0;
    zoomActive = false;

    if (pointers.size === 1) {
      const world = screenToWorld(p, view, viewW, viewH);
      const hitRadius = 24 / view.scale;
      const hitRadiusSq = hitRadius * hitRadius;
      let nearest = -1;
      let bestD2 = hitRadiusSq;

      for (let i = 0; i < sim.nodes.length; i++) {
        const n = sim.nodes[i];
        const dx = n.x - world.x;
        const dy = n.y - world.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          nearest = i;
        }
      }

      if (nearest !== -1) {
        const node = sim.nodes[nearest];
        draggingId = node.id;
        tapNodeId = node.id;
        tapStartX = p.x;
        tapStartY = p.y;
        tapMoved = false;
        selectedId = node.id;
        selectedIndex = nearest;
        panning = false;
        sim.drag(node.id, node.x, node.y);
      } else {
        draggingId = null;
        tapNodeId = null;
        tapMoved = false;
        panning = true;
        panLastX = p.x;
        panLastY = p.y;
        panLastTime = performance.now();
      }
    } else if (pointers.size === 2) {
      const pair = getTwoPointers();
      if (pair) {
        pinchDistance = Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y);
        pinchCenterX = (pair[0].x + pair[1].x) * 0.5;
        pinchCenterY = (pair[0].y + pair[1].y) * 0.5;
      }
      sim.release();
      draggingId = null;
      tapNodeId = null;
      tapMoved = true;
      panning = false;
      fastGesture = true;
    }

    dirty = true;
    schedule();
  }

  function move(e: PointerEvent) {
    const existing = pointers.get(e.pointerId);
    if (!existing) return;
    const p = pointerPos(e);
    existing.x = p.x;
    existing.y = p.y;

    if (pointers.size === 2) {
      const pair = getTwoPointers();
      if (!pair) return;
      const cx = (pair[0].x + pair[1].x) * 0.5;
      const cy = (pair[0].y + pair[1].y) * 0.5;
      const dist = Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y);

      if (pinchDistance > 0 && dist > 0) {
        const worldX = (cx - viewW / 2 - view.x) / view.scale;
        const worldY = (cy - viewH / 2 - view.y) / view.scale;
        const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, (view.scale * dist) / pinchDistance));
        view.scale = nextScale;
        view.x = cx - viewW / 2 - worldX * nextScale + (cx - pinchCenterX);
        view.y = cy - viewH / 2 - worldY * nextScale + (cy - pinchCenterY);
      }

      pinchDistance = dist;
      pinchCenterX = cx;
      pinchCenterY = cy;
      dirty = true;
      schedule();
      return;
    }

    if (draggingId) {
      if (!tapMoved && Math.hypot(p.x - tapStartX, p.y - tapStartY) > TAP_TOLERANCE) {
        tapMoved = true;
      }
      if (tapMoved) {
        const world = screenToWorld(p, view, viewW, viewH);
        sim.dragNeighbors(draggingId, world.x, world.y);
        dirty = true;
        schedule();
      }
    } else if (panning) {
      const now = performance.now();
      const dx = p.x - panLastX;
      const dy = p.y - panLastY;
      view.x += dx;
      view.y += dy;

      const dtSec = Math.max(0.004, (now - panLastTime) / 1000);
      const vx = dx / dtSec;
      const vy = dy / dtSec;
      inertiaVx = inertiaVx * 0.45 + vx * 0.55;
      inertiaVy = inertiaVy * 0.45 + vy * 0.55;

      panLastX = p.x;
      panLastY = p.y;
      panLastTime = now;
      dirty = true;
      schedule();
    }
  }

  function up(e: PointerEvent) {
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      const openId = tapNodeId && !tapMoved ? tapNodeId : null;
      if (draggingId) {
        sim.release();
        draggingId = null;
      }
      tapNodeId = null;
      tapMoved = false;
      if (panning) {
        const elapsed = performance.now() - panLastTime;
        if (elapsed > 90) {
          inertiaVx = 0;
          inertiaVy = 0;
        }
        panning = false;
      }
      pinchDistance = 0;
      fastGesture = false;
      if (openId) {
        onopen?.(openId);
      }
    } else if (pointers.size === 1) {
      // Ao levantar um dedo da pinça, evita salto brusco no pan restante.
      const remaining = pointers.values().next().value;
      if (remaining) {
        panning = true;
        panLastX = remaining.x;
        panLastY = remaining.y;
        panLastTime = performance.now();
      }
      pinchDistance = 0;
    }
    dirty = true;
    schedule();
  }

  function wheel(e: WheelEvent) {
    e.preventDefault();
    const px = e.offsetX;
    const py = e.offsetY;
    const baseScale = zoomActive ? zoomTargetScale : view.scale;
    const baseX = zoomActive ? zoomTargetX : view.x;
    const baseY = zoomActive ? zoomTargetY : view.y;

    const worldX = (px - viewW / 2 - baseX) / baseScale;
    const worldY = (py - viewH / 2 - baseY) / baseScale;
    const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, baseScale * Math.exp(-e.deltaY * 0.0014)));

    zoomTargetScale = nextScale;
    zoomTargetX = px - viewW / 2 - worldX * nextScale;
    zoomTargetY = py - viewH / 2 - worldY * nextScale;
    zoomActive = true;
    inertiaVx = 0;
    inertiaVy = 0;
    dirty = true;
    schedule();
  }

  $effect(() => {
    sim.setGraph(graph, mode);
    selectedIndex = sim.getNodeIndex(selectedId);
    if (selectedIndex === -1) selectedId = null;
    if (!fitted && viewW && viewH) fitToView();
    dirty = true;
    schedule();
  });

  $effect(() => {
    sim.setMode(mode);
    dirty = true;
    schedule();
  });

  $effect(() => {
    sim.setDisplay(display);
    dirty = true;
    schedule();
  });

  $effect(() => {
    if (replay !== lastReplay) {
      lastReplay = replay;
      sim.replay();
      dirty = true;
      schedule();
    }
  });

  onMount(() => {
    mounted = true;
    lastReplay = replay;
    resize();

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const themeObserver = new MutationObserver(() => {
      colors = readColors();
      dirty = true;
      schedule();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    schedule();
    return () => {
      mounted = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      observer.disconnect();
      themeObserver.disconnect();
    };
  });
</script>

<canvas
  bind:this={canvas}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onwheel={wheel}
  aria-label="Gráfico de notas"
></canvas>
