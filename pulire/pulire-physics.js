(() => {
  'use strict';

  const canvas = document.getElementById('room');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const scene = document.getElementById('scene');
  const W = 64, H = 44, FIX_WINDOW_HEIGHT = 14;
  const GRID_COLS = 20, GRID_ROWS = 14;
  const size = W * H;
  const airVisited = new Uint8Array(size);
  const targetDose = new Float32Array(3);
  const u = new Float32Array(size), v = new Float32Array(size);
  const uOld = new Float32Array(size), vOld = new Float32Array(size);
  const uNext = new Float32Array(size), vNext = new Float32Array(size);
  const pressure = new Float32Array(size), pressureNext = new Float32Array(size);
  const divergence = new Float32Array(size), vorticity = new Float32Array(size);
  const solid = new Uint8Array(size);
  const fieldCanvas = document.createElement('canvas');
  fieldCanvas.width = W; fieldCanvas.height = H;
  const fieldCtx = fieldCanvas.getContext('2d');
  const fieldImage = fieldCtx.createImageData(W, H);

  let running = false, warmth = 100, bestScore = 0;
  let view = 'coverage', wind = 'left', windowSize = .6;
  let fixedWindowTop = 16, variableWindowAnchor = .5;
  let frame = 0, drag = null, dpr = 1, traversableCells = 1;
  let room = { x: 0, y: 0, w: 0, h: 0 };
  let roomShape, roomShapeIndex = -1;
  const roomShapes = [
    [[0,0],[1,0],[1,1],[0,1]],
    [[.09,0],[.88,0],[1,.12],[1,.88],[.91,1],[.10,1],[0,.88],[0,.12]],
    [[0,.11],[.22,.11],[.22,0],[.76,0],[.76,.10],[1,.10],[1,.88],[.92,.94],[.22,.94],[.20,.89],[0,.89]],
    [[0,.12],[.16,.12],[.16,0],[.89,0],[1,.14],[1,.88],[.86,1],[.12,1],[0,.87]],
    [[0,.08],[.72,.08],[.72,0],[.94,0],[1,.12],[1,.88],[.92,.94],[.25,.94],[.25,1],[.08,1],[0,.90]]
  ];
  const furniture = [
    { gx:5, gy:1, gw:1, gh:4, type:'sofa', name:'SOFA' },
    { gx:5, gy:8, gw:1, gh:5, type:'bed', name:'BED' },
    { gx:10, gy:1, gw:1, gh:1, type:'table', name:'TABLE' },
    { gx:10, gy:5, gw:1, gh:8, type:'shelf', name:'SHELF' },
    { gx:15, gy:1, gw:1, gh:7, type:'desk', name:'DESK' },
    { gx:15, gy:10, gw:1, gh:3, type:'cabinet', name:'CABINET' },
    { gx:7, gy:5, gw:3, gh:1, type:'plant', name:'PLANT' },
    { gx:11, gy:3, gw:4, gh:1, type:'block', name:'BLOCK' }
  ].map(f => ({ ...f, x:f.gx / GRID_COLS, y:f.gy / GRID_ROWS, w:f.gw / GRID_COLS, h:f.gh / GRID_ROWS }));
  const furnitureImages = {};
  ['sofa','bed','table','shelf','desk','cabinet','plant','block'].forEach(type => {
    const image = new Image();
    image.onload = () => { if (roomShape) draw(); };
    image.src = `./assets/furniture-${type}.svg`;
    furnitureImages[type] = image;
  });
  const layouts = [
    [[5,1],[5,8],[10,1],[10,5],[15,1],[15,10],[7,5],[11,3]],
    [[4,1],[4,9],[9,1],[9,6],[14,1],[14,9],[6,6],[10,4]],
    [[6,1],[6,8],[11,1],[11,5],[16,1],[16,10],[8,5],[12,3]]
  ];
  const targets = [
    { gx:1, gy:2, gw:2, gh:2, label:'A' },
    { gx:7, gy:10, gw:2, gh:2, label:'B' },
    { gx:18, gy:2, gw:2, gh:2, label:'C' }
  ];
  const targetDoseGoal = 14;
  let layoutIndex = -1;
  const particles = Array.from({ length: 64 }, (_, i) => ({
    x: wind === 'left' ? 1.2 : W - 2.2,
    y: fixedWindowTop + (i / 64) * FIX_WINDOW_HEIGHT, px: 0, py: 0, age: 0
  }));
  const idx = (x, y) => y * W + x;
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

  function variableBand() {
    const height = Math.round(8 + windowSize * 15);
    const maxTop = Math.max(5, H - height - 5);
    const top = 5 + Math.round(variableWindowAnchor * (maxTop - 5));
    return { top, bottom: top + height };
  }
  function fixedBand() { return { top: fixedWindowTop, bottom: fixedWindowTop + FIX_WINDOW_HEIGHT - 1 }; }
  function windowOpen(side, y) {
    if (side === 'left') { const b = fixedBand(); return y >= b.top && y <= b.bottom; }
    const b = variableBand();
    return y >= b.top && y <= b.bottom;
  }
  function isSolidCell(x, y) {
    if (x < 0 || y < 0 || x >= W || y >= H) return true;
    const fx = (x + .5) / W, fy = (y + .5) / H;
    if (!pointInRoom(fx, fy)) return true;
    return furniture.some(f => fx > f.x && fx < f.x + f.w && fy > f.y && fy < f.y + f.h);
  }
  function pointInRoom(px, py) {
    let inside = false;
    for (let i = 0, j = roomShape.length - 1; i < roomShape.length; j = i++) {
      const [xi, yi] = roomShape[i], [xj, yj] = roomShape[j];
      const crosses = (yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi;
      if (crosses) inside = !inside;
    }
    return inside;
  }
  function rectangleFitsRoom(gx, gy, gw, gh) {
    const x0 = gx / GRID_COLS, y0 = gy / GRID_ROWS;
    const x1 = (gx + gw) / GRID_COLS, y1 = (gy + gh) / GRID_ROWS;
    // Sample just inside cell edges; wall-border cells should remain placeable.
    const insetX = .01 / GRID_COLS, insetY = .01 / GRID_ROWS;
    for (let sy = 0; sy <= gh * 5; sy++) for (let sx = 0; sx <= gw * 5; sx++) {
      const x = x0 + insetX + (x1 - x0 - insetX * 2) * (sx / (gw * 5));
      const y = y0 + insetY + (y1 - y0 - insetY * 2) * (sy / (gh * 5));
      if (!pointInRoom(x, y)) return false;
    }
    return true;
  }
  function furnitureLayoutFits() {
    return furniture.every(f => rectangleFitsRoom(f.gx, f.gy, f.gw, f.gh));
  }
  function rectanglesOverlap(a, b) {
    return a.gx < b.gx + b.gw && a.gx + a.gw > b.gx && a.gy < b.gy + b.gh && a.gy + a.gh > b.gy;
  }
  function randomizeTargets() {
    const candidates = [];
    for (let gy = 1; gy < GRID_ROWS - 2; gy++) for (let gx = 1; gx < GRID_COLS - 2; gx++) {
      if (!rectangleFitsRoom(gx, gy, 2, 2)) continue;
      if (furniture.some(f => rectanglesOverlap({ gx, gy, gw:2, gh:2 }, f))) continue;
      candidates.push({ gx, gy, gw:2, gh:2 });
    }
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1)); [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    const picked = [];
    for (const candidate of candidates) {
      if (picked.every(t => !rectanglesOverlap(candidate, t))) picked.push(candidate);
      if (picked.length === targets.length) break;
    }
    if (picked.length === targets.length) picked.forEach((t, i) => Object.assign(targets[i], t, { label:String.fromCharCode(65 + i) }));
  }
  function randomizeRoom() {
    let accepted = false;
    for (let attempt = 0; attempt < 60 && !accepted; attempt++) {
      let choice = Math.floor(Math.random() * roomShapes.length);
      if (choice === roomShapeIndex) choice = (choice + 1) % roomShapes.length;
      roomShapeIndex = choice;
      roomShape = roomShapes[choice].map(point => [...point]);
      let nextLayout = Math.floor(Math.random() * layouts.length);
      if (nextLayout === layoutIndex) nextLayout = (nextLayout + 1) % layouts.length;
      layoutIndex = nextLayout;
      furniture.forEach((f, i) => {
        [f.gx, f.gy] = layouts[layoutIndex][i];
        f.x = f.gx / GRID_COLS; f.y = f.gy / GRID_ROWS;
      });
      accepted = furnitureLayoutFits();
    }
    if (!accepted) {
      roomShapeIndex = 0; roomShape = roomShapes[0].map(point => [...point]);
      layoutIndex = (layoutIndex + 1) % layouts.length;
      furniture.forEach((f, i) => { [f.gx, f.gy] = layouts[layoutIndex][i]; f.x = f.gx / GRID_COLS; f.y = f.gy / GRID_ROWS; });
    }
    fixedWindowTop = 5 + Math.floor(Math.random() * 20);
    variableWindowAnchor = Math.random();
    wind = Math.random() < .5 ? 'left' : 'right';
    windowSize = .35 + Math.random() * .55;
    const range = document.getElementById('windowRange');
    if (range) {
      range.value = Math.round(windowSize * 100);
      document.getElementById('windowVal').textContent = range.value + '%';
    }
    randomizeTargets();
  }
  function rebuildSolids() {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
      solid[idx(x, y)] = isSolidCell(x, y) ? 1 : 0;
  }
  function resetField() {
    airVisited.fill(0); targetDose.fill(0); u.fill(0); v.fill(0);
    solveFlow(true);
    traversableCells = solid.reduce((n, isSolid) => n + (isSolid ? 0 : 1), 0);
    frame = 0;
    resetParticles();
    draw();
  }
  function resetRunForSetup() {
    running = false;
    warmth = 100;
    document.getElementById('completion').hidden = true;
    document.getElementById('start').style.display = '';
    const startButton = document.getElementById('start');
    startButton.textContent = '바람길 만들기 시작';
    startButton.disabled = false;
    startButton.classList.remove('running');
    document.getElementById('status').textContent = '준비됐어요';
    resetField();
  }
  function resetParticles() {
    const fromLeft = wind === 'left';
    const band = fromLeft ? fixedBand() : variableBand();
    particles.forEach((p, i) => {
      p.x = fromLeft ? 1.4 : W - 2.4;
      p.y = band.top + ((i + .5) / particles.length) * (band.bottom - band.top);
      p.px = p.x; p.py = p.y; p.age = 0;
    });
  }
  function emitParticle(p) {
    const fromLeft = wind === 'left';
    const band = fromLeft ? fixedBand() : variableBand();
    p.x = fromLeft ? 1.5 : W - 2.5;
    p.y = band.top + Math.random() * (band.bottom - band.top);
    p.px = p.x; p.py = p.y; p.age = 0;
  }

  // Grid-based incompressible flow: semi-Lagrangian transport, pressure projection,
  // light viscosity and vorticity confinement. The field evolves every simulation step.
  function solveFlow(clearVelocity = false) {
    rebuildSolids();
    traversableCells = solid.reduce((n, isSolid) => n + (isSolid ? 0 : 1), 0);
    if (clearVelocity) { u.fill(0); v.fill(0); pressure.fill(0); }
    for (let i = 0; i < size; i++) if (solid[i]) { u[i] = 0; v[i] = 0; }
    applyVelocityBoundaries();
    projectVelocity(20);
    applyVelocityBoundaries();
  }
  function windowBand(side) { return side === 'left' ? fixedBand() : variableBand(); }
  function inletProfile(side, y) {
    const band = windowBand(side);
    if (y < band.top || y > band.bottom) return 0;
    const t = clamp((y - band.top + .5) / (band.bottom - band.top + 1), 0, 1);
    return Math.sin(Math.PI * t);
  }
  function applyVelocityBoundaries() {
    const dir = wind === 'left' ? 1 : -1, speed = .35 + windowSize * .38;
    for (let y = 0; y < H; y++) {
      const left = idx(0, y), right = idx(W - 1, y);
      const leftIn = wind === 'left' && windowOpen('left', y), rightIn = wind === 'right' && windowOpen('right', y);
      const leftOut = wind === 'right' && windowOpen('left', y), rightOut = wind === 'left' && windowOpen('right', y);
      u[left] = solid[left] || (!leftIn && !leftOut) ? 0 : leftIn ? dir * speed * inletProfile('left', y) : u[idx(1, y)];
      u[right] = solid[right] || (!rightIn && !rightOut) ? 0 : rightIn ? dir * speed * inletProfile('right', y) : u[idx(W - 2, y)];
      v[left] = 0; v[right] = 0;
    }
    for (let x = 0; x < W; x++) {
      const top = idx(x, 0), bottom = idx(x, H - 1);
      v[top] = 0; v[bottom] = 0;
      if (!solid[top]) u[top] = u[idx(x, 1)];
      if (!solid[bottom]) u[bottom] = u[idx(x, H - 2)];
    }
    for (let i = 0; i < size; i++) if (solid[i]) { u[i] = 0; v[i] = 0; }
  }
  function sampleVelocity(field, x, y) {
    x = clamp(x, 0, W - 1.001); y = clamp(y, 0, H - 1.001);
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = x0 + 1, y1 = y0 + 1;
    const tx = x - x0, ty = y - y0;
    const at = (cx, cy) => { const i = idx(cx, cy); return solid[i] ? 0 : field[i]; };
    const a = at(x0, y0) * (1 - tx) + at(x1, y0) * tx;
    const b = at(x0, y1) * (1 - tx) + at(x1, y1) * tx;
    return a * (1 - ty) + b * ty;
  }
  function advectVelocity() {
    uOld.set(u); vOld.set(v);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = idx(x, y);
      if (solid[i]) { uNext[i] = 0; vNext[i] = 0; continue; }
      const bx = x - .65 * uOld[i], by = y - .65 * vOld[i];
      uNext[i] = sampleVelocity(uOld, bx, by);
      vNext[i] = sampleVelocity(vOld, bx, by);
    }
    u.set(uNext); v.set(vNext);
  }
  function diffuseVelocity() {
    uOld.set(u); vOld.set(v);
    const viscosity = .018;
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = idx(x, y);
      if (solid[i]) { uNext[i] = 0; vNext[i] = 0; continue; }
      let sumU = 0, sumV = 0, count = 0;
      for (const j of [i - 1, i + 1, i - W, i + W]) {
        if (!solid[j]) { sumU += uOld[j]; sumV += vOld[j]; }
        count++; // Solid neighbours contribute zero velocity: a simple no-slip approximation.
      }
      uNext[i] = uOld[i] + viscosity * (sumU - count * uOld[i]);
      vNext[i] = vOld[i] + viscosity * (sumV - count * vOld[i]);
    }
    u.set(uNext); v.set(vNext);
  }
  function projectVelocity(iterations = 18) {
    pressure.fill(0); divergence.fill(0);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = idx(x, y); if (solid[i]) continue;
      const L = i - 1, R = i + 1, U = i - W, D = i + W;
      divergence[i] = .5 * ((solid[R] ? 0 : u[R]) - (solid[L] ? 0 : u[L]) + (solid[D] ? 0 : v[D]) - (solid[U] ? 0 : v[U]));
    }
    const outletLeft = wind === 'right', outletRight = wind === 'left';
    for (let pass = 0; pass < iterations; pass++) {
      pressureNext.fill(0);
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = idx(x, y); if (solid[i]) continue;
        if ((x === 1 && outletLeft && windowOpen('left', y)) || (x === W - 2 && outletRight && windowOpen('right', y))) { pressureNext[i] = 0; continue; }
        const L = i - 1, R = i + 1, U = i - W, D = i + W;
        let sum = 0, count = 0;
        if (!solid[L]) { sum += pressure[L]; count++; }
        if (!solid[R]) { sum += pressure[R]; count++; }
        if (!solid[U]) { sum += pressure[U]; count++; }
        if (!solid[D]) { sum += pressure[D]; count++; }
        pressureNext[i] = count ? (sum - divergence[i]) / count : 0;
      }
      for (let y = 0; y < H; y++) {
        pressureNext[idx(0, y)] = outletLeft && windowOpen('left', y) ? 0 : pressure[idx(1, y)];
        pressureNext[idx(W - 1, y)] = outletRight && windowOpen('right', y) ? 0 : pressure[idx(W - 2, y)];
      }
      for (let x = 0; x < W; x++) { pressureNext[idx(x, 0)] = pressureNext[idx(x, 1)]; pressureNext[idx(x, H - 1)] = pressureNext[idx(x, H - 2)]; }
      pressure.set(pressureNext);
    }
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = idx(x, y); if (solid[i]) { u[i] = 0; v[i] = 0; continue; }
      const L = i - 1, R = i + 1, U = i - W, D = i + W;
      u[i] -= .5 * ((solid[R] ? pressure[i] : pressure[R]) - (solid[L] ? pressure[i] : pressure[L]));
      v[i] -= .5 * ((solid[D] ? pressure[i] : pressure[D]) - (solid[U] ? pressure[i] : pressure[U]));
    }
  }
  function addVorticityConfinement() {
    vorticity.fill(0);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = idx(x, y); if (solid[i]) continue;
      const L = i - 1, R = i + 1, U = i - W, D = i + W;
      vorticity[i] = .5 * ((solid[R] ? 0 : v[R]) - (solid[L] ? 0 : v[L]) - (solid[D] ? 0 : u[D]) + (solid[U] ? 0 : u[U]));
    }
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
      const i = idx(x, y); if (solid[i]) continue;
      const L = i - 1, R = i + 1, U = i - W, D = i + W;
      let nx = .5 * (Math.abs(vorticity[R]) - Math.abs(vorticity[L]));
      let ny = .5 * (Math.abs(vorticity[D]) - Math.abs(vorticity[U]));
      const mag = Math.hypot(nx, ny) + 1e-5; nx /= mag; ny /= mag;
      const force = .10 * vorticity[i];
      u[i] += ny * force; v[i] -= nx * force;
    }
  }
  function recordAirCoverage() {
    for (const p of particles) {
      const cx = Math.floor(p.x), cy = Math.floor(p.y);
      const center = (cx >= 0 && cy >= 0 && cx < W && cy < H) ? idx(cx, cy) : -1;
      if (center >= 0 && !solid[center]) {
        const airAmount = Math.hypot(u[center], v[center]) / particles.length;
        for (let t = 0; t < targets.length; t++) {
          const target = targets[t];
          const x0 = Math.floor(target.gx * W / GRID_COLS), x1 = Math.ceil((target.gx + target.gw) * W / GRID_COLS);
          const y0 = Math.floor(target.gy * H / GRID_ROWS), y1 = Math.ceil((target.gy + target.gh) * H / GRID_ROWS);
          if (cx >= x0 && cx < x1 && cy >= y0 && cy < y1) targetDose[t] += airAmount;
        }
      }
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
        const x = cx + ox, y = cy + oy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = idx(x, y);
        if (!solid[i]) airVisited[i] = 1;
      }
    }
  }
  function advanceParticles() {
    const dir = wind === 'left' ? 1 : -1;
    for (const p of particles) {
      p.age++;
      const x = clamp(Math.round(p.x), 0, W - 1), y = clamp(Math.round(p.y), 0, H - 1), i = idx(x, y);
      const oldX = p.x, oldY = p.y;
      p.px = p.x; p.py = p.y;
      p.x += u[i] * 1.25; p.y += v[i] * 1.25;
      const py = clamp(Math.round(p.y), 0, H - 1);
      const exits = dir > 0 ? p.x >= W - 2.2 && windowOpen('right', py) : p.x <= 1.2 && windowOpen('left', py);
      if (exits || p.age > 240) {
        // Recycle air leaving through the outlet and refresh stalled tracers from the inlet.
        emitParticle(p);
      } else {
        const cx = clamp(Math.round(p.x), 0, W - 1), cy = clamp(Math.round(p.y), 0, H - 1);
        if (solid[idx(cx, cy)]) {
          if (!solid[idx(cx, clamp(Math.round(oldY), 0, H - 1))]) p.y = oldY;
          else if (!solid[idx(clamp(Math.round(oldX), 0, W - 1), cy)]) p.x = oldX;
          else { p.x = oldX; p.y = oldY; }
        }
      }
    }
  }
  function step() {
    applyVelocityBoundaries();
    advectVelocity();
    applyVelocityBoundaries();
    diffuseVelocity();
    applyVelocityBoundaries();
    projectVelocity(18);
    addVorticityConfinement();
    projectVelocity(12);
    applyVelocityBoundaries();
    advanceParticles();
    recordAirCoverage();
    warmth = Math.max(0, warmth - (0.15 + .025 * windowSize));
    frame++;
  }

  function resize() {
    const b = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(b.width * dpr); canvas.height = Math.round(b.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const scale = Math.min(b.width * .96 / W, b.height * .90 / H);
    const roomW = W * scale, roomH = H * scale;
    room = { x: (b.width - roomW) / 2, y: (b.height - roomH) / 2, w: roomW, h: roomH };
    draw();
  }
  function traceRoomPath(x, y, w, h) {
    ctx.beginPath();
    roomShape.forEach(([px, py], i) => {
      const xx = x + px * w, yy = y + py * h;
      if (i === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
    });
    ctx.closePath();
  }
  function drawFurniture(x, y, w, h) {
    furniture.forEach(f => {
      const fx = x + f.x * w, fy = y + f.y * h, fw = f.w * w, fh = f.h * h;
      const colors = { sofa:'#809888', bed:'#b09d83', table:'#c4a176', shelf:'#9c7b5d', desk:'#c2a77d', cabinet:'#b89b73', plant:'#82987b' };
      const cellW = w / GRID_COLS, cellH = h / GRID_ROWS;
      ctx.fillStyle = colors[f.type] || '#a69b83'; ctx.globalAlpha = .18; ctx.fillRect(fx, fy, fw, fh); ctx.globalAlpha = 1;
      const image = furnitureImages[f.type] || furnitureImages.block;
      if (image && image.complete && image.naturalWidth) {
        const scale = Math.min((fw - 8) / image.naturalWidth, (fh - 8) / image.naturalHeight);
        const imageW = image.naturalWidth * scale, imageH = image.naturalHeight * scale;
        ctx.drawImage(image, fx + (fw - imageW) / 2, fy + (fh - imageH) / 2, imageW, imageH);
      }
      ctx.strokeStyle = f.locked ? '#d6855e' : '#655e514d'; ctx.lineWidth = f.locked ? 2 : 1;
      for (let cx = 0; cx < f.gw; cx++) for (let cy = 0; cy < f.gh; cy++) {
        ctx.strokeRect(fx + cx * cellW + .5, fy + cy * cellH + .5, cellW - 1, cellH - 1);
      }
    });
  }
  function updateScore() {
    let covered = 0; for (let i = 0; i < size; i++) if (!solid[i]) covered += airVisited[i];
    const coverage = 100 * covered / Math.max(1, traversableCells);
    const delivery = 100 * targetDose.reduce((sum, dose) => sum + clamp(dose / targetDoseGoal, 0, 1), 0) / targets.length;
    const score = Math.round(.6 * coverage + .4 * delivery);
    bestScore = Math.max(bestScore, score);
    document.getElementById('score').innerHTML = score + '<small> / 100</small>';
    document.getElementById('meter').style.width = score + '%';
    document.getElementById('bestScore').textContent = bestScore;
    document.getElementById('warmth').innerHTML = Math.round(warmth) + '<small> / 100</small>';
  }
  function draw() {
    const b = canvas.getBoundingClientRect(), cw = b.width, ch = b.height;
    if (!cw || !ch) return;
    ctx.clearRect(0, 0, cw, ch);
    const { x, y, w, h } = room;
    ctx.fillStyle = '#e8eee5'; ctx.fillRect(x, y, w, h);
    traceRoomPath(x, y, w, h); ctx.fillStyle = '#f5f1e7'; ctx.fill();
    for (let i = 0; i < size; i++) {
      const p = i * 4, passed = airVisited[i] === 1;
      fieldImage.data[p] = 91; fieldImage.data[p + 1] = 160; fieldImage.data[p + 2] = 147;
      fieldImage.data[p + 3] = view === 'coverage' && passed ? 155 : 0;
    }
    fieldCtx.putImageData(fieldImage, 0, 0);
    ctx.save(); traceRoomPath(x, y, w, h); ctx.clip(); ctx.imageSmoothingEnabled = true;
    ctx.drawImage(fieldCanvas, x, y, w, h);
    ctx.strokeStyle = '#dedbd1'; ctx.lineWidth = .8;
    for (let col = 0; col <= GRID_COLS; col++) { const xx = x + w * col / GRID_COLS; ctx.beginPath(); ctx.moveTo(xx, y); ctx.lineTo(xx, y + h); ctx.stroke(); }
    for (let row = 0; row <= GRID_ROWS; row++) { const yy = y + h * row / GRID_ROWS; ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + w, yy); ctx.stroke(); }
    for (const p of particles) {
      const px = x + p.x / W * w, py = y + p.y / H * h;
      ctx.fillStyle = view === 'coverage' ? 'rgba(55,130,98,.58)' : 'rgba(55,130,98,.75)';
      if (frame > 0 && (Math.abs(p.px - p.x) + Math.abs(p.py - p.y)) > .05) {
        ctx.strokeStyle = view === 'coverage' ? 'rgba(55,130,98,.35)' : 'rgba(55,130,98,.55)';
        ctx.lineWidth = 1.4; ctx.beginPath();
        ctx.moveTo(x + p.px / W * w, y + p.py / H * h); ctx.lineTo(px, py); ctx.stroke();
      }
      ctx.beginPath(); ctx.arc(px, py, 2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    traceRoomPath(x, y, w, h); ctx.strokeStyle = '#a9a797'; ctx.lineWidth = 5; ctx.stroke();
    const fixedBandNow = fixedBand(), band = variableBand();
    for (const win of [{ side: 'left', ...fixedBandNow, fixed: true }, { side: 'right', ...band, fixed: false }]) {
      const wx = win.side === 'left' ? x : x + w, wy = y + h * win.top / H, wh = h * (win.bottom - win.top + 1) / H;
      ctx.strokeStyle = '#f5f7f1'; ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(wx, wy); ctx.lineTo(wx, wy + wh); ctx.stroke();
      ctx.strokeStyle = win.fixed ? '#94b4a2' : '#82a9c1'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(wx, wy); ctx.lineTo(wx, wy + wh); ctx.stroke();
      ctx.fillStyle = win.fixed ? '#77907f' : '#6387a0'; ctx.font = '9px "DM Mono"'; ctx.textAlign = win.side === 'left' ? 'left' : 'right';
      const inlet = (wind === 'left' && win.side === 'left') || (wind === 'right' && win.side === 'right');
      ctx.fillText(inlet ? 'IN' : 'OUT', win.side === 'left' ? x - 3 : x + w + 3, wy - 7);
    }
    drawFurniture(x, y, w, h); drawTargets(x, y, w, h); updateScore();
  }

  function drawTargets(x, y, w, h) {
    targets.forEach((target, i) => {
      const tx = x + target.gx / GRID_COLS * w, ty = y + target.gy / GRID_ROWS * h;
      const tw = target.gw / GRID_COLS * w, th = target.gh / GRID_ROWS * h;
      const active = targetDose[i] >= targetDoseGoal;
      ctx.fillStyle = active ? 'rgba(230,185,83,.35)' : 'rgba(230,185,83,.18)';
      ctx.fillRect(tx, ty, tw, th);
      ctx.strokeStyle = active ? '#b78024' : '#c69a42'; ctx.lineWidth = 2;
      ctx.strokeRect(tx + 1, ty + 1, tw - 2, th - 2);
      ctx.fillStyle = '#765b2a'; ctx.font = '700 9px "DM Mono"'; ctx.textAlign = 'left';
      ctx.fillText(target.label, tx + 4, ty + 11);
    });
  }

  let last = 0;
  function loop(ts) {
    if (!running) return;
    if (ts - last > 1000 / 30) {
      last = ts;
      step(); step();
      if (warmth <= 0) finishRoom();
      else draw();
    }
    requestAnimationFrame(loop);
  }
  function finishRoom() {
    warmth = 0;
    running = false;
    draw();
    document.getElementById('finalScore').textContent = document.getElementById('score').textContent.split('/')[0].trim();
    document.getElementById('finalBestScore').textContent = bestScore;
    document.getElementById('status').textContent = '방 완성!';
    document.getElementById('start').style.display = 'none';
    document.getElementById('completion').hidden = false;
  }
  function startRun() {
    document.getElementById('completion').hidden = true;
    document.getElementById('start').style.display = '';
    warmth = 100;
    // resetField();
    resetRunForSetup();
    running = true;
    document.getElementById('start').textContent = '바람이 방을 지나고 있어요';
    document.getElementById('start').disabled = true;
    document.getElementById('start').classList.add('running');
    document.getElementById('status').textContent = '바람이 불고 있어요';
    last = 0; requestAnimationFrame(loop);
  }
  function newRoom() {
    randomizeRoom();
    warmth = 100; bestScore = 0;
    resetRunForSetup();
  }
  document.getElementById('start').onclick = startRun;
  document.getElementById('windowRange').oninput = e => {
    windowSize = Number(e.target.value) / 100;
    document.getElementById('windowVal').textContent = e.target.value + '%'; resetRunForSetup();
  };
  document.getElementById('playAgain').onclick = resetRunForSetup;
  document.getElementById('playNewRoom').onclick = newRoom;
  document.getElementById('enterGame').onclick = () => { document.getElementById('welcome').hidden = true; };
  function pointerPosition(e) { const b = canvas.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; }
  canvas.addEventListener('pointerdown', e => {
    const p = pointerPosition(e);
    if (running) resetRunForSetup();
    for (let i = furniture.length - 1; i >= 0; i--) {
      const f = furniture[i], fx = room.x + f.x * room.w, fy = room.y + f.y * room.h;
      if (f.locked) continue;
      if (p.x >= fx && p.x <= fx + f.w * room.w && p.y >= fy && p.y <= fy + f.h * room.h) {
        drag = { i, dx: p.x - fx, dy: p.y - fy }; canvas.setPointerCapture(e.pointerId); return;
      }
    }
  });
  canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    const p = pointerPosition(e), f = furniture[drag.i];
    const gx = clamp(Math.round((p.x - room.x - drag.dx) / room.w * GRID_COLS), 0, GRID_COLS - f.gw);
    const gy = clamp(Math.round((p.y - room.y - drag.dy) / room.h * GRID_ROWS), 0, GRID_ROWS - f.gh);
    const nx = gx / GRID_COLS, ny = gy / GRID_ROWS;
    const collision = furniture.some(o => o !== f && gx < o.gx + o.gw && gx + f.gw > o.gx && gy < o.gy + o.gh && gy + f.gh > o.gy);
    const coversTarget = targets.some(t => rectanglesOverlap({ gx, gy, gw:f.gw, gh:f.gh }, t));
    if (!collision && !coversTarget && rectangleFitsRoom(gx, gy, f.gw, f.gh)) { f.gx = gx; f.gy = gy; f.x = nx; f.y = ny; draw(); }
  });
  canvas.addEventListener('pointerup', () => {
    if (!drag) return;
    drag = null;
    resetField();
  });

  new ResizeObserver(resize).observe(scene);
  randomizeRoom(); resetField(); resize();
})();
