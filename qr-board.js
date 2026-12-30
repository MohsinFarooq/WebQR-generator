/*
 * QRBoard: draws the live preview and animates it.
 *
 * Every dot is a small object on a spring, tied to its place in the grid.
 * The mouse or a finger pushes dots aside, a tap sends a shockwave through
 * them, and new text makes them travel to new places. The corner markers
 * behave like eyes. Everything returns to an exact, scannable code once the
 * visitor pauses, and the loop stops when nothing is moving.
 *
 * Positions are fractions of the board, so they survive a resize.
 */
class QRBoard {
  static BUSY = 97; // grids wider than this are drawn without animation
  static STIFFNESS = 190;
  static DAMPING = 21;
  static SPREAD = 0.32; // seconds for a change to cross the board
  static FLIP = 0.34; // seconds for one dot to change its look
  static RING = 0.95; // seconds a shockwave lasts
  static REST = 1300; // ms without input before everything settles

  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.calm = matchMedia('(prefers-reduced-motion: reduce)');
    this.code = null;
    this.style = null;
    this.dots = [];
    this.eyes = [];
    this.wave = null; // a change of style crossing the board
    this.rings = [];
    this.push = { x: 0.5, y: 0.5, vx: 0, vy: 0, power: 0, until: 0 };
    this.look = { x: 0, y: 0, until: 0 }; // in page pixels
    this.blinkAt = -Infinity;
    this.frame = 0;
    this.last = 0;
    this.tick = this.tick.bind(this);

    new ResizeObserver(() => this.resize()).observe(canvas);
    canvas.addEventListener('pointermove', (e) => this.touch(e));
    canvas.addEventListener('pointerleave', () => { this.push.until = 0; });
    canvas.addEventListener('click', (e) => { this.ripple(this.locate(e)); this.blink(); });
    addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') this.lookAt(e.clientX, e.clientY);
    }, { passive: true });
  }

  get still() {
    return this.calm.matches || !this.code || this.code.size > QRBoard.BUSY;
  }

  /* ---------- input ---------- */

  locate(event) {
    const box = this.canvas.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  }

  touch(event) {
    if (this.still) return;
    const { x, y } = this.locate(event);
    const now = performance.now(), push = this.push;
    if (now < push.until) {
      push.vx = push.vx * 0.6 + (x - push.x) * 0.4;
      push.vy = push.vy * 0.6 + (y - push.y) * 0.4;
    }
    push.x = x; push.y = y; push.until = now + QRBoard.REST;
    this.wake();
  }

  lookAt(x, y) {
    if (this.still) return;
    this.look = { x, y, until: performance.now() + QRBoard.REST };
    this.wake();
  }

  ripple(point) {
    if (this.still) return;
    this.rings = [...this.rings.slice(-3), { ...point, age: 0 }];
    this.wake();
  }

  blink() {
    if (this.still) return;
    this.blinkAt = performance.now();
    this.wake();
  }

  /* ---------- changes ---------- */

  resize() {
    const px = Math.round(this.canvas.clientWidth * Math.min(devicePixelRatio || 1, 3));
    if (!px || px === this.canvas.width) return;
    this.canvas.width = this.canvas.height = px;
    if (!this.code) return;
    this.measure();
    for (const dot of [...this.dots, ...this.eyes]) {
      [dot.homeX, dot.homeY] = this.place(dot.r, dot.c);
      if (dot.settled) { dot.x = dot.homeX; dot.y = dot.homeY; }
    }
    this.draw(performance.now());
  }

  measure() {
    const px = this.canvas.width || 1;
    const { u, offset } = QRShapes.layout(px, this.code.size);
    this.u = u / px;
    this.offset = offset / px;
  }

  /* Rows and columns here point at the middle of a module. */
  place(r, c) {
    return [this.offset + c * this.u, this.offset + r * this.u];
  }

  /* Show a code. `instant` skips the wave, for continuous input such as a colour drag. */
  show(code, style, { origin = { x: 0.5, y: 0.5 }, instant = false } = {}) {
    const before = this.style;
    const recoded = code !== this.code;
    this.code = code;
    this.style = { ...style };
    this.measure();
    if (this.still) {
      this.dots = []; this.eyes = []; this.wave = null; this.rings = [];
    } else {
      if (recoded || !this.dots.length) this.assign(origin);
      const changed = before && Object.keys(style).some((key) => style[key] !== before[key]);
      this.wave = changed && !instant ? { from: before, origin, age: 0 } : null;
    }
    this.wake();
  }

  /* Send the dots on the board to the places the new code needs. */
  assign(origin) {
    const { size } = this.code;
    const first = !this.dots.length;
    const sameGrid = this.gridSize === size;
    const waiting = [];
    const kept = new Map();
    for (const dot of this.dots) {
      if (dot.leaving) continue;
      if (sameGrid && this.code.dark(dot.r - 0.5, dot.c - 0.5)) kept.set((dot.r - 0.5) * size + dot.c - 0.5, dot);
      else waiting.push(dot);
    }

    const open = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (this.code.dark(r, c) && !QRShapes.isFinder(size, r, c) && !kept.has(r * size + c)) open.push([r + 0.5, c + 0.5]);
      }
    }
    const leaving = this.dots.filter((dot) => dot.leaving);
    const dots = [...leaving, ...kept.values()];
    const delay = (x, y) => Math.hypot(x - origin.x, y - origin.y) * QRBoard.SPREAD;

    /* Both lists run top to bottom, so pairing by rank keeps journeys short. */
    open.forEach(([r, c], i) => {
      const [homeX, homeY] = this.place(r, c);
      let dot = null;
      if (waiting.length) {
        const from = Math.floor((i * waiting.length) / open.length);
        if (i === 0 || from !== Math.floor(((i - 1) * waiting.length) / open.length)) dot = waiting[from];
      }
      if (dot) {
        dot.taken = true;
      } else {
        const twin = waiting.length ? waiting[Math.floor((i * waiting.length) / open.length)] : null;
        const angle = Math.random() * Math.PI * 2, reach = Math.random() * 0.12;
        dot = twin ? { x: twin.x, y: twin.y } : first
          ? { x: 0.5 + Math.cos(angle) * reach, y: 0.5 + Math.sin(angle) * reach }
          : { x: homeX, y: homeY };
        Object.assign(dot, { vx: 0, vy: 0, scale: 0 });
      }
      Object.assign(dot, { r, c, homeX, homeY, wait: delay(homeX, homeY), settled: false });
      dots.push(dot);
    });
    for (const dot of waiting) {
      if (!dot.taken) { dot.leaving = true; dot.settled = false; dots.push(dot); }
      dot.taken = false;
    }
    for (const dot of kept.values()) [dot.homeX, dot.homeY] = this.place(dot.r, dot.c);
    this.dots = dots;
    this.gridSize = size;

    this.eyes = QRShapes.cornerCentres(size).map(([r, c], i) => {
      const [homeX, homeY] = this.place(r, c);
      const eye = this.eyes[i] ?? { x: homeX, y: homeY, vx: 0, vy: 0, scale: 0, lookX: 0, lookY: 0 };
      return Object.assign(eye, { r, c, homeX, homeY, wait: delay(homeX, homeY), settled: false });
    });

    this.grid = new Array(size * size);
    for (const dot of dots) if (!dot.leaving) this.grid[(dot.r - 0.5) * size + dot.c - 0.5] = dot;
  }

  /* ---------- motion ---------- */

  wake() {
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  }

  tick(time) {
    this.frame = 0;
    const step = Math.min(0.034, Math.max(0.001, (time - this.last) / 1000));
    this.last = time;
    const moving = !this.still && this.advance(step, time);
    this.draw(time);
    if (moving) this.wake();
  }

  /* Moves everything on by one frame. Returns true while anything is in motion. */
  advance(dt, time) {
    const { push, rings, u } = this;
    push.power += ((time < push.until ? 1 : 0) - push.power) * Math.min(1, dt * 9);
    push.vx *= 0.9; push.vy *= 0.9;
    for (const ring of rings) ring.age += dt / QRBoard.RING;
    this.rings = rings.filter((ring) => ring.age < 1);
    if (this.wave) {
      this.wave.age += dt;
      if (this.wave.age > QRBoard.SPREAD * 1.5 + QRBoard.FLIP) this.wave = null;
    }

    let busy = push.power > 0.01 || this.rings.length > 0 || this.wave !== null
      || time < this.look.until || time - this.blinkAt < 260;

    const move = (item, weight) => {
      if (item.wait > 0) { item.wait -= dt; busy = true; return; }
      const [dx, dy] = this.shove(item.homeX, item.homeY);
      const toX = item.homeX + dx * weight, toY = item.homeY + dy * weight;
      for (let i = 0; i < 2; i++) {
        const h = dt / 2;
        item.vx += ((toX - item.x) * QRBoard.STIFFNESS - item.vx * QRBoard.DAMPING) * h;
        item.vy += ((toY - item.y) * QRBoard.STIFFNESS - item.vy * QRBoard.DAMPING) * h;
        item.x += item.vx * h;
        item.y += item.vy * h;
      }
      item.scale += ((item.leaving ? 0 : 1) - item.scale) * Math.min(1, dt * 11);
      const near = u * 0.02;
      item.settled = !item.leaving && dx === 0 && dy === 0 && item.scale > 0.99
        && Math.abs(item.x - item.homeX) + Math.abs(item.y - item.homeY) < near
        && Math.abs(item.vx) + Math.abs(item.vy) < near * 6;
      if (item.settled) {
        item.x = item.homeX; item.y = item.homeY; item.vx = item.vy = 0; item.scale = 1;
      } else busy = true;
    };
    for (const dot of this.dots) move(dot, 1);
    for (const eye of this.eyes) move(eye, 0.22);
    this.dots = this.dots.filter((dot) => !dot.leaving || dot.scale > 0.03);

    if (this.gaze(dt, time)) busy = true;
    return busy;
  }

  /* How far a point is pushed by the pointer and by shockwaves. */
  shove(x, y) {
    const { push } = this;
    let dx = 0, dy = 0;
    if (push.power > 0.01) {
      const ax = x - push.x, ay = y - push.y, d = Math.hypot(ax, ay), reach = 0.17;
      if (d < reach) {
        const f = (1 - d / reach) ** 2 * push.power;
        const out = (0.085 * f) / (d || 1);
        const drag = 1.6 * f;
        dx += ax * out + push.vx * drag;
        dy += ay * out + push.vy * drag;
      }
    }
    for (const ring of this.rings) {
      const ax = x - ring.x, ay = y - ring.y, d = Math.hypot(ax, ay);
      const front = (1 - (1 - ring.age) ** 2) * 1.35;
      const off = (d - front) / 0.075;
      if (Math.abs(off) < 3) {
        const f = (0.075 * (1 - ring.age) * Math.exp(-off * off)) / (d || 1);
        dx += ax * f; dy += ay * f;
      }
    }
    return [dx, dy];
  }

  /* Turns the eyes towards whatever the visitor is doing. */
  gaze(dt, time) {
    const watching = time < this.look.until;
    const box = watching ? this.canvas.getBoundingClientRect() : null;
    let turning = false;
    for (const eye of this.eyes) {
      let toX = 0, toY = 0;
      if (watching) {
        const ax = this.look.x - (box.left + eye.x * box.width);
        const ay = this.look.y - (box.top + eye.y * box.height);
        const d = Math.hypot(ax, ay) || 1;
        const reach = 0.72 * Math.min(1, d / (box.width * 0.12));
        toX = (ax / d) * reach; toY = (ay / d) * reach;
      }
      eye.lookX += (toX - eye.lookX) * Math.min(1, dt * 14);
      eye.lookY += (toY - eye.lookY) * Math.min(1, dt * 14);
      if (!watching && Math.hypot(eye.lookX, eye.lookY) < 0.01) eye.lookX = eye.lookY = 0;
      else turning = true;
    }
    return turning;
  }

  /* ---------- drawing ---------- */

  draw(time) {
    const { ctx, canvas, code, style, wave } = this;
    if (!code || !canvas.width) return;
    const px = canvas.width;
    ctx.fillStyle = wave ? wave.from.bg : style.bg;
    ctx.fillRect(0, 0, px, px);

    if (this.still) {
      const { u, offset } = QRShapes.layout(px, code.size);
      this.fill(style.dotColor, 'nonzero', (dots) => this.fill(style.cornerColor, 'evenodd', (corners) => {
        QRShapes.trace(code, style, dots, corners, u, offset);
      }));
      return;
    }

    if (wave && wave.from.bg !== style.bg) {
      ctx.fillStyle = style.bg;
      ctx.beginPath();
      ctx.arc(wave.origin.x * px, wave.origin.y * px, (wave.age / QRBoard.SPREAD) * px, 0, 7);
      ctx.fill();
    }

    /* While a style wave passes, an item shrinks in its old look and grows in the new one. */
    const dotsChange = wave && (wave.from.dots !== style.dots || wave.from.dotColor !== style.dotColor);
    const eyesChange = wave && (wave.from.corners !== style.corners || wave.from.cornerColor !== style.cornerColor);
    const phase = (item, changes) => {
      if (!changes) return 1;
      const age = wave.age - Math.hypot(item.homeX - wave.origin.x, item.homeY - wave.origin.y) * QRBoard.SPREAD;
      return Math.min(1, Math.max(-1, (age / QRBoard.FLIP) * 2 - 1)); // below 0: still the old look
    };

    for (const past of dotsChange ? [true, false] : [false]) {
      const look = past ? wave.from : style;
      const drawDot = QRShapes.DOTS[look.dots];
      this.fill(look.dotColor, 'nonzero', (path) => {
        for (const dot of this.dots) {
          const p = phase(dot, dotsChange);
          if (p < 0 !== past) continue;
          const scale = dot.scale * (dotsChange ? Math.sin(Math.abs(p) * Math.PI / 2) : 1);
          if (scale < 0.03) continue;
          /* Shapes that join only do so with neighbours that are also at rest. */
          const near = (dr, dc) => {
            if (!dot.settled) return false;
            const r = dot.r - 0.5 + dr, c = dot.c - 0.5 + dc;
            return code.dark(r, c) && (this.grid[r * code.size + c]?.settled ?? true);
          };
          drawDot(path, dot.x * px, dot.y * px, this.u * px * scale, near);
        }
      });
    }

    const shut = (time - this.blinkAt) / 240;
    const lid = shut >= 0 && shut < 1 ? 1 - 0.88 * Math.sin(shut * Math.PI) : 1;
    for (const past of eyesChange ? [true, false] : [false]) {
      const look = past ? wave.from : style;
      this.fill(look.cornerColor, 'evenodd', (path) => {
        for (const eye of this.eyes) {
          const p = phase(eye, eyesChange);
          if (p < 0 !== past) continue;
          const scale = eye.scale * (eyesChange ? Math.sin(Math.abs(p) * Math.PI / 2) : 1);
          if (scale < 0.03) continue;
          QRShapes.corner(path, look.corners, eye.x * px, eye.y * px, this.u * px * scale,
            { lookX: eye.lookX, lookY: eye.lookY, lid });
        }
      });
    }
  }

  fill(colour, rule, build) {
    const path = new Path2D();
    build(path);
    this.ctx.fillStyle = colour;
    this.ctx.fill(path, rule);
  }
}
