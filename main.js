(() => {
  const $ = (id) => document.getElementById(id);
  const EXAMPLE = 'https://mohsinfarooq.github.io/WebQR-generator/';
  const MIN_CONTRAST = 3.5;
  const DENSE_VERSION = 22;
  const HINT = $('hint-text').textContent;

  const COLOURS = { dotColor: '#111112', cornerColor: '#d6381b', bg: '#ffffff' };
  const DOT_NAMES = { stones: 'Round', joined: 'Joined', columns: 'Columns', diamonds: 'Diamonds', squares: 'Square' };
  const CORNER_NAMES = { round: 'Round', soft: 'Soft', leaf: 'Leaf', square: 'Square' };
  const COLOUR_KEYS = Object.keys(COLOURS);

  const style = { ...COLOURS, dots: 'stones', corners: 'round' };
  const board = new QRBoard($('board'));
  let code = QRShapes.encode(EXAMPLE);
  let shownText = null; // text the current code stands for; null means the example
  let problem = '';
  let typing = 0;
  let noticeTimer = 0;

  /* ---------- shape selectors ---------- */

  const SAMPLE = ['110', '011', '101'].map((row) => [...row].map(Number));

  function dotPicture(dots) {
    const pen = new QRShapes.SvgPen();
    const near = (r, c) => (SAMPLE[r]?.[c] ?? 0) === 1;
    SAMPLE.forEach((row, r) => row.forEach((on, c) => {
      if (on) QRShapes.DOTS[dots](pen, c + 0.5, r + 0.5, 1, (dr, dc) => near(r + dr, c + dc));
    }));
    return `<svg viewBox="-.2 -.2 3.4 3.4" aria-hidden="true"><path d="${pen}"/></svg>`;
  }

  function cornerPicture(corners) {
    const pen = new QRShapes.SvgPen();
    QRShapes.corner(pen, corners, 3.5, 3.5, 1);
    return `<svg viewBox="-.3 -.3 7.6 7.6" aria-hidden="true"><path fill-rule="evenodd" d="${pen}"/></svg>`;
  }

  function addSegments(group, entries) {
    $(group).style.setProperty('--count', entries.length);
    $(group).innerHTML = entries.map(([value, name, picture]) => `
      <label title="${name}"><input type="radio" name="${group}" value="${value}" aria-label="${name}">${picture}</label>`).join('');
  }

  addSegments('dots', Object.entries(DOT_NAMES).map(([key, name]) => [key, name, dotPicture(key)]));
  addSegments('corners', Object.entries(CORNER_NAMES).map(([key, name]) => [key, name, cornerPicture(key)]));

  /* ---------- keeping the page in step ---------- */

  function syncControls() {
    for (const key of COLOUR_KEYS) {
      $(key).value = style[key];
      if (document.activeElement !== $(`${key}-hex`)) $(`${key}-hex`).value = style[key];
      $(`${key}-hex`).removeAttribute('aria-invalid');
    }
    for (const [group, names] of [['dots', DOT_NAMES], ['corners', CORNER_NAMES]]) {
      document.getElementsByName(group).forEach((radio) => { radio.checked = radio.value === style[group]; });
      $(group).style.setProperty('--index', Object.keys(names).indexOf(style[group]));
      $(`${group}-name`).textContent = names[style[group]];
    }
    $('reset').hidden = COLOUR_KEYS.every((key) => style[key] === COLOURS[key]);
  }

  const readable = () => Math.min(
    QRShapes.contrast(style.dotColor, style.bg), QRShapes.contrast(style.cornerColor, style.bg));
  const inverted = () => QRShapes.luminance(style.bg)
    < Math.max(QRShapes.luminance(style.dotColor), QRShapes.luminance(style.cornerColor));

  function setStatus(text, tone, fixable = false) {
    clearTimeout(noticeTimer);
    if ($('status-text').textContent !== text) $('status-text').textContent = text;
    $('status').dataset.tone = tone;
    $('fix').hidden = !fixable;
  }

  function refreshStatus() {
    if (problem) setStatus(problem, 'warn');
    else if (inverted()) setStatus('Light dots on a darker background confuse some scanners.', 'warn', true);
    else if (readable() < MIN_CONTRAST) setStatus('These colours are too close for cameras to read.', 'warn', true);
    else if (code.version >= DENSE_VERSION) setStatus('That is a lot of text. Save it large so cameras can read it.', 'warn');
    else if (shownText === null) setStatus('This is an example. Type to make yours.', 'quiet');
    else setStatus('Ready to save. Good contrast for scanning.', 'good');

    const locked = shownText === null || Boolean(problem);
    for (const id of ['png', 'svg', 'copy']) $(id).disabled = locked;
    $('board').parentElement.classList.toggle('stale', Boolean(problem));
    $('board').setAttribute('aria-label', shownText === null ? 'Example QR code' : `QR code for ${shownText.slice(0, 120)}`);
  }

  function notice(text, tone) {
    if (problem) return; // a newer problem matters more than an older save
    setStatus(text, tone);
    noticeTimer = setTimeout(refreshStatus, 3500);
  }

  function restyle(options) {
    syncControls();
    board.show(code, style, options);
    refreshStatus();
  }

  /* Where a change should start: the edge of the board nearest the control. */
  function originOf(element) {
    const from = element.getBoundingClientRect(), box = $('board').getBoundingClientRect();
    const at = (start, length, boxStart, boxLength) =>
      Math.min(1, Math.max(0, (start + length / 2 - boxStart) / boxLength));
    return { x: at(from.left, from.width, box.left, box.width), y: at(from.top, from.height, box.top, box.height) };
  }

  /* ---------- text ---------- */

  const looksLikeAddress = (text) => /^(?!.*@)([\p{L}\d-]+\.)+\p{L}{2,}(:\d+)?([/?#]\S*)?$/u.test(text);

  function readText() {
    clearTimeout(typing);
    typing = 0;
    const text = $('text').value.trim();
    const bare = looksLikeAddress(text);
    $('hint-text').textContent = bare ? 'Phones open this as a link if it starts with https://.' : HINT;
    $('add-https').hidden = !bare;

    const next = QRShapes.encode(text || EXAMPLE);
    if (!next) {
      const spare = QRShapes.byteLength(text) - 2953;
      problem = `Too long for one QR code. Shorten it by about ${spare.toLocaleString('en')} characters.`;
      refreshStatus();
      return;
    }
    const changed = (text || null) !== shownText || problem;
    problem = '';
    shownText = text || null;
    code = next;
    if (changed) board.show(code, style, { origin: originOf($('text')) });
    refreshStatus();
  }

  function fitText() {
    const box = $('text');
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
    box.style.overflowY = box.scrollHeight > box.clientHeight + 2 ? 'auto' : 'hidden';
  }

  $('text').addEventListener('input', () => {
    fitText();
    const box = $('text').getBoundingClientRect();
    board.lookAt(box.left + Math.min(box.width, 24 + $('text').value.length * 9), box.top + box.height / 2);
    clearTimeout(typing);
    typing = setTimeout(readText, $('text').value.length > 300 ? 220 : 70);
  });
  $('add-https').addEventListener('click', () => {
    $('text').value = `https://${$('text').value.trim()}`;
    $('text').focus();
    fitText();
    readText();
  });
  addEventListener('resize', fitText);
  document.fonts?.ready.then(fitText);

  /* ---------- style ---------- */

  $('options').addEventListener('submit', (e) => e.preventDefault());
  $('options').addEventListener('change', (e) => {
    const { name, value } = e.target;
    if (name !== 'dots' && name !== 'corners') return;
    style[name] = value;
    restyle({ origin: originOf(e.target.parentElement) });
  });

  for (const key of COLOUR_KEYS) {
    const hex = $(`${key}-hex`);
    $(key).addEventListener('input', () => { style[key] = $(key).value; restyle({ instant: true }); });
    hex.addEventListener('input', () => {
      const match = /^#?([\da-f]{3}|[\da-f]{6})$/i.exec(hex.value.trim());
      hex.toggleAttribute('aria-invalid', false);
      if (!match) return;
      const digits = match[1].length === 3 ? [...match[1]].map((d) => d + d).join('') : match[1];
      style[key] = `#${digits.toLowerCase()}`;
      restyle({ origin: originOf(hex) });
    });
    // Anything unfinished goes back to the colour in use.
    hex.addEventListener('blur', () => { hex.value = style[key]; });
  }

  $('reset').addEventListener('click', () => {
    Object.assign(style, COLOURS);
    restyle({ origin: originOf($('reset')) });
    $('dotColor-hex').focus({ preventScroll: true });
  });

  /* Move the dots towards black and the background towards white until cameras can cope. */
  const mix = (hex, target, amount) => `#${[1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16);
    return Math.round(v + (target - v) * amount).toString(16).padStart(2, '0');
  }).join('')}`;
  $('fix').addEventListener('click', () => {
    if (inverted()) [style.bg, style.dotColor] = [style.dotColor, style.bg];
    for (let i = 0; i < 30 && (inverted() || readable() < 5); i++) {
      style.dotColor = mix(style.dotColor, 0, 0.15);
      style.cornerColor = mix(style.cornerColor, 0, 0.15);
      style.bg = mix(style.bg, 255, 0.08);
    }
    restyle();
    $('png').focus({ preventScroll: true });
  });

  /* ---------- saving ---------- */

  function fileName(extension) {
    let name = shownText;
    try { name = new URL(shownText).hostname || shownText; } catch { /* plain text */ }
    const slug = name.replace(/^www\./, '').replace(/[^\p{L}\d.-]+/gu, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 40);
    return `qr-${slug || 'code'}.${extension}`;
  }

  function download(blob, name) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }

  /* Runs a save, making sure text typed a moment ago is included. */
  function onSave(id, action) {
    $(id).addEventListener('click', async () => {
      if (typing) readText();
      if (shownText === null || problem) return;
      try {
        const message = await action(Number($('size').value));
        board.ripple(originOf($(id)));
        board.blink();
        notice(message, 'good');
      } catch (error) {
        notice(error.message, 'warn');
      }
    });
  }

  onSave('png', async (px) => {
    const name = fileName('png');
    download(await QRShapes.toPng(code, style, px), name);
    return `Saved ${name}`;
  });
  onSave('svg', async (px) => {
    const name = fileName('svg');
    download(new Blob([QRShapes.toSvg(code, style, px)], { type: 'image/svg+xml' }), name);
    return `Saved ${name}`;
  });
  onSave('copy', async (px) => {
    const failed = new Error('This browser blocked copying. Use Save PNG instead.');
    if (!navigator.clipboard?.write || !window.ClipboardItem) throw failed;
    try {
      // Safari needs the promise itself, created during the click.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': QRShapes.toPng(code, style, px) })]);
    } catch { throw failed; }
    return 'Copied. Paste it anywhere.';
  });

  /* ---------- start ---------- */

  fitText();
  readText(); // the browser may have restored earlier text
  restyle();
})();
