<script module lang="ts">
  // Lembrado entre aberturas do gráfico, para saber o que é novo.
  const seenNodes = new Set<string>();
  const seenLinks = new Set<string>();
</script>

<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { GraphData, GraphDisplay, GraphMode, Point } from './types';
  import { brainLayout } from '../brain';
  import { DEFAULT_DISPLAY } from './simulation';
  import { PhysicsEngine } from './engine';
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
    onhover,
  }: {
    graph: GraphData;
    mode?: GraphMode;
    display?: GraphDisplay;
    replay?: number;
    onopen?: (id: string) => void;
    /** Ponteiro do mouse sobre um nó (x/y da janela); `null` ao sair. */
    onhover?: (target: { id: string; x: number; y: number } | null) => void;
  } = $props();

  let canvas: HTMLCanvasElement;
  let ctx: CanvasRenderingContext2D | null = null;
  const engine = new PhysicsEngine(() => {
    dirty = true;
    schedule();
  });
  const sim = engine.view;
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
  /** Depois que a pessoa move ou aproxima, redimensionar não reenquadra mais. */
  let userMoved = false;

  // Estado de gestos (toque / mouse) sem alocações por quadro.
  const pointers = new Map<number, Point>();
  let draggingId: string | null = null;
  let tapNodeId: string | null = null;
  let emptyTap: Point | null = null;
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
  /** Quadros por segundo em repouso (só a respiração). */
  const REST_FPS = 20;
  let restTimer = 0;
  let reducedMotion = false;
  let hoverId: string | null = null;

  // Medidor de desempenho: só aparece com ?demo ou ?fps. ?bench mantém tudo em movimento.
  const params = new URLSearchParams(location.search);
  const showStats = params.has('demo') || params.has('fps');
  const bench = params.has('bench');
  let stats = $state('');
  let statFrames = 0;
  let statDraw = 0;
  let statSince = 0;
  let benchFrame = 0;

  // Transição Cérebro <-> Livre: o desenho esmaece e a câmera acompanha.
  let brainAlpha = 1;
  let followUntil = 0;
  let glowFolder: string | null = null;

  // Foco (sinapses) e nascimento de notas e links.
  let focusIndex = -1;
  let focusAmount = 0;
  let focusSet = new Uint8Array(0);
  const births = new Map<string, number>();
  const linkBirths = new Map<string, number>();
  const BIRTH_SECONDS = 1.1;

  /** A nota em foco é a segurada/sob o mouse; senão, a selecionada. */
  function updateFocus() {
    const next = sim.getNodeIndex(draggingId ?? hoverId ?? selectedId);
    if (next === -1) return;
    if (next === focusIndex && focusSet.length === sim.nodes.length) return;
    focusIndex = next;
    focusSet = new Uint8Array(sim.nodes.length);
    focusSet[next] = 1;
    for (const other of sim.getAdjacency(next)) focusSet[other] = 1;
  }

  /** Marca o que apareceu agora; cargas grandes (sincronização, filtros) não animam. */
  function registerNew(next: GraphData) {
    const nodeIds = next.nodes.map((node) => node.id).filter((id) => !seenNodes.has(id));
    const linkIds = next.links
      .map((link) => `${link.source}\n${link.target}`)
      .filter((id) => !seenLinks.has(id));
    if (!reducedMotion && seenNodes.size && nodeIds.length <= 8) for (const id of nodeIds) births.set(id, 0);
    if (!reducedMotion && seenNodes.size && linkIds.length <= 8) for (const id of linkIds) linkBirths.set(id, 0);
    for (const id of nodeIds) seenNodes.add(id);
    for (const id of linkIds) seenLinks.add(id);
  }

  function advance(map: Map<string, number>, dt: number): boolean {
    for (const [id, t] of map) {
      const next = t + dt / BIRTH_SECONDS;
      if (next >= 1) map.delete(id);
      else map.set(id, next);
    }
    return map.size > 0;
  }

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
    if (!mounted || raf || document.hidden) return;
    clearTimeout(restTimer);
    restTimer = 0;
    raf = requestAnimationFrame(tick);
  }

  /** Enquadramento ideal para o modo atual. */
  function computeFit(): { x: number; y: number; scale: number } | null {
    if (!sim.nodes.length || !viewW || !viewH) return null;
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
    const scale = Math.min(viewW / width, viewH / height) * (mode === 'brain' ? 0.92 : 0.82);
    return { scale, x: -((minX + maxX) / 2) * scale, y: -((minY + maxY) / 2) * scale };
  }

  function fitToView() {
    const fit = computeFit();
    if (!fit) return;
    view.scale = zoomTargetScale = fit.scale;
    view.x = zoomTargetX = fit.x;
    view.y = zoomTargetY = fit.y;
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
    if (!fitted || !userMoved) fitToView();
    dirty = true;
    schedule();
  }

  function draw() {
    if (!ctx || !viewW || !viewH) return;
    const started = performance.now();
    drawGraph(ctx, sim.nodes, sim.linkA, sim.linkB, view, viewW, viewH, colors, {
      selectedIndex,
      display,
      mode,
      brain: brainLayout,
      brainAlpha,
      glowFolder,
      focusIndex,
      focusAmount,
      focusSet,
      births,
      linkBirths,
      fastGesture,
      scratch,
      ctrl: sim.ctrl,
      time: reducedMotion ? 0 : started / 1000,
    });
    if (showStats) measure(started);
  }

  function measure(started: number) {
    const now = performance.now();
    statFrames++;
    statDraw += now - started;
    if (!statSince) statSince = now;
    if (now - statSince < 1000) return;
    const fps = Math.round((statFrames * 1000) / (now - statSince));
    stats = `${fps} fps · ${(statDraw / statFrames).toFixed(1)} ms · ${sim.nodes.length} notas · ${sim.linkA.length} links`;
    statFrames = 0;
    statDraw = 0;
    statSince = now;
  }

  /** Arrasta a nota mais ligada em círculos para medir o pior caso. */
  function runBench() {
    if (!sim.nodes.length) return;
    let hub = 0;
    for (let i = 1; i < sim.nodes.length; i++) if (sim.nodes[i].r > sim.nodes[hub].r) hub = i;
    const node = sim.nodes[hub];
    const angle = (benchFrame++ / 120) * Math.PI * 2;
    engine.drag(node.id, node.tx + Math.cos(angle) * 250, node.ty + Math.sin(angle) * 180);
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

    // Transição de modo.
    const goal = mode === 'brain' ? 1 : 0;
    if (brainAlpha !== goal) {
      brainAlpha = reducedMotion ? goal : brainAlpha + (goal - brainAlpha) * (1 - Math.exp(-7 * dt));
      if (Math.abs(goal - brainAlpha) < 0.01) brainAlpha = goal;
      else animating = true;
      dirty = true;
    }
    if (followUntil) {
      const fit = computeFit();
      if (fit && !userMoved && now < followUntil) {
        const k = 1 - Math.exp(-4.5 * dt);
        view.scale += (fit.scale - view.scale) * k;
        view.x += (fit.x - view.x) * k;
        view.y += (fit.y - view.y) * k;
        animating = true;
        dirty = true;
      } else {
        followUntil = 0;
      }
    }

    // Foco: o resto apaga aos poucos e os pulsos seguem enquanto houver foco.
    updateFocus();
    const focused = sim.getNodeIndex(draggingId ?? hoverId ?? selectedId) !== -1;
    const focusGoal = focused ? 1 : 0;
    if (focusAmount !== focusGoal) {
      focusAmount = reducedMotion ? focusGoal : focusAmount + (focusGoal - focusAmount) * (1 - Math.exp(-11 * dt));
      if (Math.abs(focusGoal - focusAmount) < 0.02) focusAmount = focusGoal;
      dirty = true;
      animating = true;
    }
    if (focused && !reducedMotion) {
      dirty = true;
      animating = true;
    }
    if (births.size || linkBirths.size) {
      const a = advance(births, dt);
      const b = advance(linkBirths, dt);
      dirty = true;
      animating = animating || a || b;
    }

    // 3) Física no Web Worker.
    if (bench) runBench();
    const moving = engine.step(dt);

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
      // Em repouso, poucos quadros só para a respiração; poupa bateria.
      if (!reducedMotion && !restTimer && !document.hidden) {
        restTimer = window.setTimeout(() => {
          restTimer = 0;
          dirty = true;
          schedule();
        }, 1000 / REST_FPS);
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

  function nodeAt(p: Point): number {
    const world = screenToWorld(p, view, viewW, viewH);
    const hit = 24 / view.scale;
    let nearest = -1;
    let best = Infinity;
    for (let i = 0; i < sim.nodes.length; i++) {
      const n = sim.nodes[i];
      const d2 = (n.x - world.x) ** 2 + (n.y - world.y) ** 2;
      const reach = Math.max(hit, n.r);
      if (d2 < reach * reach && d2 < best) {
        best = d2;
        nearest = i;
      }
    }
    return nearest;
  }

  function hover(id: string | null, e?: PointerEvent) {
    if (id === hoverId) return;
    hoverId = id;
    dirty = true;
    schedule();
    if (canvas) canvas.style.cursor = id ? 'pointer' : '';
    onhover?.(id && e ? { id, x: e.clientX, y: e.clientY } : null);
  }

  /** Pasta cuja região está sob o ponteiro (só no Cérebro). */
  function folderAt(p: Point | null): string | null {
    if (!p || mode !== 'brain') return null;
    const world = screenToWorld(p, view, viewW, viewH);
    let folder: string | null = null;
    let best = 130 * 130;
    for (const n of sim.nodes) {
      const d2 = (n.tx - world.x) ** 2 + (n.ty - world.y) ** 2;
      if (d2 < best) {
        best = d2;
        folder = n.folder;
      }
    }
    return folder;
  }

  function light(folder: string | null) {
    if (folder === glowFolder) return;
    glowFolder = folder;
    dirty = true;
    schedule();
  }

  function down(e: PointerEvent) {
    updateRect();
    hover(null);
    canvas.setPointerCapture(e.pointerId);
    const p = pointerPos(e);
    pointers.set(e.pointerId, p);

    // Interrompe inércia e zoom pendente ao tocar.
    inertiaVx = 0;
    inertiaVy = 0;
    zoomActive = false;

    if (pointers.size === 1) {
      const nearest = nodeAt(p);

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
        engine.drag(node.id, node.x, node.y);
      } else {
        draggingId = null;
        tapNodeId = null;
        tapMoved = false;
        emptyTap = { x: p.x, y: p.y };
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
      engine.release();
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
    if (!existing) {
      if (e.pointerType === 'mouse' && pointers.size === 0) {
        updateRect();
        const i = nodeAt(pointerPos(e));
        hover(i === -1 ? null : sim.nodes[i].id, e);
        light(folderAt(pointerPos(e)));
      }
      return;
    }
    const p = pointerPos(e);
    existing.x = p.x;
    existing.y = p.y;

    if (pointers.size === 2) {
      userMoved = true;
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
        engine.drag(draggingId, world.x, world.y);
        dirty = true;
        schedule();
      }
    } else if (panning) {
      userMoved = true;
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
    const end = pointers.get(e.pointerId);
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      if (emptyTap && end && Math.hypot(end.x - emptyTap.x, end.y - emptyTap.y) <= TAP_TOLERANCE) {
        selectedId = null;
        selectedIndex = -1;
      }
      emptyTap = null;
      const openId = tapNodeId && !tapMoved ? tapNodeId : null;
      if (draggingId) {
        engine.release();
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
    userMoved = true;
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
    const next = graph;
    untrack(() => {
      registerNew(next);
      focusIndex = -1;
      engine.setGraph(next, mode);
      selectedIndex = sim.getNodeIndex(selectedId);
      if (selectedIndex === -1) selectedId = null;
      if (!fitted && viewW && viewH) fitToView();
    });
    dirty = true;
    schedule();
  });

  $effect(() => {
    const next = mode;
    untrack(() => {
      if (next === sim.mode) return;
      engine.setMode(next);
      glowFolder = null;
      userMoved = false;
      followUntil = performance.now() + 2600;
    });
    dirty = true;
    schedule();
  });

  $effect(() => {
    const next = display;
    untrack(() => engine.setDisplay(next));
    dirty = true;
    schedule();
  });

  $effect(() => {
    if (replay !== lastReplay) {
      lastReplay = replay;
      untrack(() => engine.replay());
      dirty = true;
      schedule();
    }
  });

  onMount(() => {
    mounted = true;
    brainAlpha = mode === 'brain' ? 1 : 0;
    lastReplay = replay;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const applyMotion = () => {
      reducedMotion = motion.matches;
      engine.setReducedMotion(reducedMotion);
      dirty = true;
      schedule();
    };
    motion.addEventListener('change', applyMotion);
    applyMotion();

    // Em segundo plano nada é simulado nem desenhado.
    const visibility = () => {
      if (document.hidden) {
        if (raf) cancelAnimationFrame(raf);
        clearTimeout(restTimer);
        raf = 0;
        restTimer = 0;
        lastFrameTime = 0;
      } else {
        dirty = true;
        schedule();
      }
    };
    document.addEventListener('visibilitychange', visibility);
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
      attributeFilter: ['data-theme', 'data-font'],
    });

    schedule();
    return () => {
      mounted = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      observer.disconnect();
      themeObserver.disconnect();
      motion.removeEventListener('change', applyMotion);
      document.removeEventListener('visibilitychange', visibility);
      clearTimeout(restTimer);
      hover(null);
      engine.destroy();
    };
  });
</script>

<canvas
  bind:this={canvas}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onpointerleave={() => {
    hover(null);
    light(null);
  }}
  onwheel={wheel}
  aria-label="Gráfico de notas"
></canvas>
{#if showStats && stats}<output class="graph-stats">{stats}</output>{/if}

<style>
  .graph-stats {
    position: fixed;
    left: 50%;
    top: calc(64px + env(safe-area-inset-top));
    transform: translateX(-50%);
    z-index: 30;
    pointer-events: none;
    white-space: nowrap;
    font: 11px var(--font-mono);
    color: var(--green);
    background: var(--bg);
    padding: 2px 8px;
  }
</style>
