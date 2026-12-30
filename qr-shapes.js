/*
 * QRShapes: turns text into a grid of modules, and modules into outlines.
 *
 * Every outline is written to a "pen" with moveTo / lineTo / bezierCurveTo /
 * closePath. A canvas context is a pen, and so is SvgPen below, so the
 * preview, the PNG and the SVG are all drawn by the same code.
 */
const QRShapes = (() => {
  const QUIET = 4; // blank modules required around a code
  const CURVE = 0.5523; // bezier handle length for a quarter circle

  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

  class SvgPen {
    constructor() { this.parts = []; }
    add(command, numbers) {
      this.parts.push(command + numbers.map((n) => +n.toFixed(3)).join(' '));
    }
    moveTo(...n) { this.add('M', n); }
    lineTo(...n) { this.add('L', n); }
    bezierCurveTo(...n) { this.add('C', n); }
    closePath() { this.parts.push('Z'); }
    toString() { return this.parts.join(''); }
  }

  /* ---------- encoding ---------- */

  const byteLength = (text) => qrcode.stringToBytes(text).length;

  function build(text, version, level) {
    const code = qrcode(version, level);
    code.addData(text, 'Byte');
    code.make();
    return code;
  }

  /* Returns { size, version, dark(row, col) }, or null when the text can't fit. */
  function encode(text) {
    let code = null;
    for (const level of ['M', 'L']) {
      try { code = build(text, 0, level); break; } catch { /* too long for this level */ }
    }
    if (!code) return null;

    const size = code.getModuleCount();
    const version = (size - 17) / 4;
    // Use spare room for stronger error correction, as long as the grid doesn't grow.
    for (const level of ['H', 'Q']) {
      try { code = build(text, version, level); break; } catch { /* no room */ }
    }

    const cells = new Uint8Array(size * size);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) cells[r * size + c] = code.isDark(r, c) ? 1 : 0;
    }
    return {
      size,
      version,
      dark: (r, c) => r >= 0 && c >= 0 && r < size && c < size && cells[r * size + c] === 1,
    };
  }

  const isFinder = (size, r, c) =>
    (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);

  /* ---------- outlines ---------- */

  /* radii: top-left, top-right, bottom-right, bottom-left */
  function roundRect(pen, x, y, w, h, [tl, tr, br, bl]) {
    const k = 1 - CURVE;
    pen.moveTo(x + tl, y);
    pen.lineTo(x + w - tr, y);
    if (tr) pen.bezierCurveTo(x + w - tr * k, y, x + w, y + tr * k, x + w, y + tr);
    pen.lineTo(x + w, y + h - br);
    if (br) pen.bezierCurveTo(x + w, y + h - br * k, x + w - br * k, y + h, x + w - br, y + h);
    pen.lineTo(x + bl, y + h);
    if (bl) pen.bezierCurveTo(x + bl * k, y + h, x, y + h - bl * k, x, y + h - bl);
    pen.lineTo(x, y + tl);
    if (tl) pen.bezierCurveTo(x, y + tl * k, x + tl * k, y, x + tl, y);
    pen.closePath();
  }

  /* One module. (x, y) is its centre, u its full width, near(dr, dc) its neighbours. */
  const DOTS = {
    stones(pen, x, y, u) {
      const d = u * 0.94;
      roundRect(pen, x - d / 2, y - d / 2, d, d, Array(4).fill(d / 2));
    },
    squares(pen, x, y, u) {
      roundRect(pen, x - u / 2, y - u / 2, u, u, [0, 0, 0, 0]);
    },
    joined(pen, x, y, u, near) {
      const up = near(-1, 0), down = near(1, 0), left = near(0, -1), right = near(0, 1);
      const r = u / 2;
      roundRect(pen, x - r, y - r, u, u, [
        up || left ? 0 : r, up || right ? 0 : r, down || right ? 0 : r, down || left ? 0 : r,
      ]);
    },
    columns(pen, x, y, u, near) {
      const w = u * 0.82, r = w / 2;
      const top = near(-1, 0) ? 0 : r, bottom = near(1, 0) ? 0 : r;
      roundRect(pen, x - r, y - u / 2, w, u, [top, top, bottom, bottom]);
    },
    diamonds(pen, x, y, u) {
      const r = u * 0.6;
      pen.moveTo(x, y - r);
      pen.lineTo(x + r, y);
      pen.lineTo(x, y + r);
      pen.lineTo(x - r, y);
      pen.closePath();
    },
  };

  /* Radii in modules for the outer ring, its hole and the centre. */
  const CORNERS = {
    round: [[3.5, 3.5, 3.5, 3.5], [2.5, 2.5, 2.5, 2.5], [1.5, 1.5, 1.5, 1.5]],
    soft: [[2, 2, 2, 2], [1.1, 1.1, 1.1, 1.1], [0.8, 0.8, 0.8, 0.8]],
    square: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]],
    leaf: [[0, 3, 0, 3], [0, 2.1, 0, 2.1], [0, 1.2, 0, 1.2]],
  };

  /*
   * A 7x7 corner marker centred on (x, y). Fill with the even-odd rule.
   * The preview can shift its centre (in modules) and narrow it like an eyelid.
   */
  function corner(pen, style, x, y, u, { lookX = 0, lookY = 0, lid = 1 } = {}) {
    [7, 5, 3].forEach((width, i) => {
      const w = width * u, eye = i === 2;
      const h = eye ? w * lid : w;
      const cx = eye ? x + lookX * u : x, cy = eye ? y + lookY * u : y;
      roundRect(pen, cx - w / 2, cy - h / 2, w, h, CORNERS[style][i].map((r) => Math.min(r * u, h / 2)));
    });
  }

  const cornerCentres = (size) => [[3.5, 3.5], [3.5, size - 3.5], [size - 3.5, 3.5]];

  /* Draws a whole code: one pen for the dots, one for the corners. */
  function trace(code, style, dotPen, cornerPen, u, offset) {
    for (let r = 0; r < code.size; r++) {
      for (let c = 0; c < code.size; c++) {
        if (!code.dark(r, c) || isFinder(code.size, r, c)) continue;
        DOTS[style.dots](dotPen, offset + (c + 0.5) * u, offset + (r + 0.5) * u, u,
          (dr, dc) => code.dark(r + dr, c + dc));
      }
    }
    for (const [r, c] of cornerCentres(code.size)) {
      corner(cornerPen, style.corners, offset + c * u, offset + r * u, u);
    }
  }

  /* ---------- export ---------- */

  function toSvg(code, style, px) {
    const dots = new SvgPen(), corners = new SvgPen();
    trace(code, style, dots, corners, 1, QUIET);
    const full = code.size + QUIET * 2;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${full} ${full}">`
      + `<path fill="${style.bg}" d="M0 0H${full}V${full}H0Z"/>`
      + `<path fill="${style.dotColor}" d="${dots}"/>`
      + `<path fill="${style.cornerColor}" fill-rule="evenodd" d="${corners}"/></svg>`;
  }

  /* Whole-pixel modules keep square edges crisp; the remainder widens the margin. */
  function layout(px, size) {
    const u = Math.max(1, Math.floor(px / (size + QUIET * 2)));
    return { u, offset: Math.floor((px - u * size) / 2) };
  }

  function toPng(code, style, px) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = px;
    const ctx = canvas.getContext('2d');
    const { u, offset } = layout(px, code.size);
    const dots = new Path2D(), corners = new Path2D();
    trace(code, style, dots, corners, u, offset);
    ctx.fillStyle = style.bg;
    ctx.fillRect(0, 0, px, px);
    ctx.fillStyle = style.dotColor;
    ctx.fill(dots);
    ctx.fillStyle = style.cornerColor;
    ctx.fill(corners, 'evenodd');
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG failed'))), 'image/png');
    });
  }

  /* ---------- colour ---------- */

  function luminance(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function contrast(a, b) {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }

  return {
    QUIET, SvgPen, DOTS, CORNERS, encode, byteLength, isFinder, corner, cornerCentres, trace,
    layout, toSvg, toPng, luminance, contrast,
  };
})();
