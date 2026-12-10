import { getDocument, GlobalWorkerOptions } from './vendor/pdf.mjs';
import { paintTurn } from './paper-turn.mjs';

const vendor = new URL('./vendor/', import.meta.url);
GlobalWorkerOptions.workerSrc = new URL('pdf.worker.mjs', vendor).href;

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const narrow = matchMedia('(max-width: 699px)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const publishedFile = new URL('./portfolio.pdf', document.baseURI);
const demoFile = new URL('./demo.pdf', document.baseURI);
const renderTasks = new Set();
const spreads = new Map();
let activeTurn = null;
let pdf = null;
let loadingTask = null;
let opening = 0;
let drawing = 0;
let page = 1;
let zoom = 1;
let localFile = false;
let localUrl = null;
let noticeTimer;
let scheduledDraw;

function notify(message) {
  clearTimeout(noticeTimer);
  ui.notice.textContent = message;
  ui.notice.hidden = false;
  noticeTimer = setTimeout(() => { ui.notice.hidden = true; }, 6500);
}

function message(text) {
  ui.loading.textContent = text;
  ui.loading.hidden = !text;
}

function hashPage() {
  const result = Number(new URLSearchParams(location.hash.slice(1)).get('page'));
  return Number.isSafeInteger(result) && result > 0 ? result : 1;
}

function slots(at = page) {
  if (narrow.matches) return [at];
  if (at === 1) return [null, 1];
  const left = at - at % 2;
  return [left, left < pdf.numPages ? left + 1 : null];
}

function adjacent(direction, at = page) {
  const pages = slots(at).filter(Boolean);
  const candidate = direction > 0 ? pages.at(-1) + 1 : pages[0] - 1;
  return candidate >= 1 && candidate <= pdf.numPages ? candidate : null;
}

function updateControls(pages) {
  const last = pages.at(-1);
  ui.page.disabled = ui.fit.disabled = ui.fullscreen.disabled = false;
  ui.page.value = String(page);
  ui.total.textContent = '/ ' + pdf.numPages;
  ui.prev.disabled = pages[0] === 1;
  ui.next.disabled = last >= pdf.numPages;
  ui.viewport.classList.toggle('at-start', ui.prev.disabled);
  ui.viewport.classList.toggle('at-end', ui.next.disabled);
  ui.progress.style.setProperty('--reading-progress', (last / pdf.numPages * 100) + '%');
  ui.out.disabled = zoom <= 1;
  ui.in.disabled = zoom >= 4;
  ui.fit.textContent = Math.round(zoom * 100) + '%';
  ui.announcement.textContent = (pages.length === 2 ? 'Страницы ' + pages.join('–') : 'Страница ' + page) + ' из ' + pdf.numPages;
}

function cancelDrawing() {
  for (const task of renderTasks) task.cancel();
  renderTasks.clear();
}

async function makeSheet(source, base, scale, index) {
  const width = Math.max(1, base.width * scale);
  const height = Math.max(1, base.height * scale);
  const density = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(7500000 / (width * height)));
  const sheet = document.createElement('div');
  sheet.className = 'sheet';
  sheet.style.width = width + 'px';
  sheet.style.height = height + 'px';
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * density));
  canvas.height = Math.max(1, Math.round(height * density));
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Страница ' + index);
  sheet.append(canvas);
  const viewport = source.getViewport({ scale });
  const task = source.render({
    canvas,
    viewport,
    transform: [canvas.width / viewport.width, 0, 0, canvas.height / viewport.height, 0, 0],
  });
  renderTasks.add(task);
  try {
    await task.promise;
  } finally {
    renderTasks.delete(task);
  }
  return sheet;
}

function prepareSpread(at) {
  const numbers = slots(at);
  const width = ui.viewport.clientWidth;
  const height = ui.viewport.clientHeight;
  const key = [numbers.join(','), width, height, zoom].join('/');
  if (spreads.has(key)) return spreads.get(key);
  const document = pdf;
  const displayZoom = zoom;
  const promise = (async () => {
    const sources = await Promise.all(numbers.map(number => number && document.getPage(number)));
    const fallback = sources.find(Boolean).getViewport({ scale: 1 });
    const sizes = sources.map(source => source?.getViewport({ scale: 1 }) || fallback);
    const totalWidth = sizes.reduce((sum, size) => sum + size.width, 0);
    const maxHeight = Math.max(...sizes.map(size => size.height));
    const margin = numbers.length === 1 ? 24 : 70;
    const scale = displayZoom * Math.min(
      Math.max(1, width - margin) / totalWidth,
      Math.max(1, height - 28) / maxHeight,
    );
    return Promise.all(sources.map((source, index) => {
      if (source) return makeSheet(source, sizes[index], scale, numbers[index]);
      const spacer = window.document.createElement('div');
      spacer.className = 'sheet sheet-blank';
      spacer.style.width = sizes[index].width * scale + 'px';
      spacer.style.height = sizes[index].height * scale + 'px';
      spacer.setAttribute('aria-hidden', 'true');
      return spacer;
    }));
  })();
  spreads.set(key, promise);
  if (spreads.size > 5) spreads.delete(spreads.keys().next().value);
  promise.catch(() => { if (spreads.get(key) === promise) spreads.delete(key); });
  return promise;
}

async function draw(resetScroll = false) {
  if (!pdf) return;
  const revision = ++drawing;
  const pages = slots().filter(Boolean);
  updateControls(pages);
  ui.viewport.classList.toggle('is-zoomed', zoom > 1);
  try {
    const sheets = await prepareSpread(page);
    if (revision !== drawing) return;
    ui.book.classList.toggle('is-spread', sheets.length === 2);
    ui.book.replaceChildren(...sheets);
    ui.book.dataset.page = String(page);
    if (resetScroll || zoom === 1) ui.viewport.scrollTo(0, 0);
    message('');
    if (zoom === 1) {
      for (const direction of [-1, 1]) {
        const target = adjacent(direction);
        if (target) void prepareSpread(target).catch(() => {});
      }
    }
  } catch (error) {
    if (revision !== drawing || error?.name === 'RenderingCancelledException') return;
    message('Не удалось показать страницу. Попробуйте соседнюю или скачайте PDF.');
    console.error(error);
  }
}

function go(target, writeHash = true) {
  if (!pdf || !Number.isSafeInteger(target)) return;
  stopTurn();
  page = Math.max(1, Math.min(pdf.numPages, target));
  if (!localFile && writeHash) {
    const url = new URL(location.href);
    url.hash = page === 1 ? '' : 'page=' + page;
    history.replaceState(null, '', url);
  }
  return draw(true);
}

function step(direction) {
  if (!pdf || activeTurn) return;
  const target = adjacent(direction);
  if (!target) return;
  if (zoom !== 1 || reducedMotion.matches) {
    void go(target);
    return;
  }
  const turn = beginTurn(direction, target, .84);
  if (turn) void settleTurn(turn, true);
  else void go(target);
}

function setZoom(value) {
  if (!pdf) return;
  stopTurn();
  zoom = Math.min(4, Math.max(1, value));
  draw();
}

function beginTurn(direction, target, anchor) {
  if (activeTurn || ui.book.dataset.page !== String(page)) return null;
  const stage = ui.stage.getBoundingClientRect();
  const sheets = [...ui.book.children].map(element => {
    const rect = element.getBoundingClientRect();
    return { x: rect.left - stage.left, y: rect.top - stage.top, w: rect.width, h: rect.height, image: element.querySelector('canvas') };
  });
  const slot = direction > 0 ? sheets.length - 1 : 0;
  const source = sheets[slot];
  if (!source?.image) return null;
  const ctx = ui.curl.getContext('2d');
  if (!ctx) return null;
  const density = Math.min(devicePixelRatio || 1, 2);
  ui.curl.width = Math.round(stage.width * density);
  ui.curl.height = Math.round(stage.height * density);
  ctx.setTransform(density, 0, 0, density, 0, 0);
  const opposite = sheets.length === 2 ? 1 - slot : -1;
  const turn = {
    direction, source, target, anchor, progress: 0, angle: 0, frame: 0,
    surface: { ctx, width: stage.width, height: stage.height },
    hold: sheets[opposite], under: slot, back: opposite,
  };
  turn.ready = prepareSpread(target).then(elements => {
    const sizes = elements.map(element => [parseFloat(element.style.width), parseFloat(element.style.height)]);
    const width = sizes.reduce((sum, size) => sum + size[0], 0);
    let x = (stage.width - width) / 2;
    turn.underneath = elements.map((element, index) => {
      const [w, h] = sizes[index];
      const area = { x, y: (stage.height - h) / 2, w, h, image: element.querySelector('canvas') };
      x += w;
      return area;
    });
    if (activeTurn === turn && turn.progress > 0) queuePaint(turn);
  }).catch(() => {});
  activeTurn = turn;
  return turn;
}

function stopTurn() {
  if (!activeTurn) return;
  const { pointer, frame } = activeTurn;
  activeTurn = null;
  cancelAnimationFrame(frame);
  if (pointer != null && ui.viewport.hasPointerCapture(pointer)) ui.viewport.releasePointerCapture(pointer);
  ui.viewport.classList.remove('is-turning', 'is-dragging');
  ui.curl.hidden = true;
}

function paint(turn) {
  ui.curl.hidden = false;
  ui.viewport.classList.add('is-turning');
  paintTurn(turn.surface, turn, turn.underneath, turn.progress, turn.angle, turn.anchor);
}

function queuePaint(turn) {
  cancelAnimationFrame(turn.frame);
  turn.frame = requestAnimationFrame(() => { if (activeTurn === turn) paint(turn); });
}

function settleTurn(turn, complete) {
  cancelAnimationFrame(turn.frame);
  const start = performance.now();
  const from = turn.progress;
  const initialAngle = turn.angle;
  const finish = complete ? 1 : 0;
  const duration = reducedMotion.matches ? 0 : (complete ? 220 + 400 * (1 - from) : 180 + 200 * from);
  turn.settling = true;
  const animate = async now => {
    if (activeTurn !== turn) return;
    const elapsed = duration ? Math.min(1, (now - start) / duration) : 1;
    const eased = from === 0 && complete
      ? elapsed * elapsed * (3 - 2 * elapsed)
      : 1 - (1 - elapsed) ** 3;
    turn.progress = from + (finish - from) * eased;
    turn.angle = initialAngle * (1 - eased) + (from === 0 && complete ? Math.sin(Math.PI * eased) * -.16 : 0);
    if (elapsed < 1) {
      paint(turn);
      turn.frame = requestAnimationFrame(animate);
    } else if (complete) {
      await turn.ready;
      if (activeTurn === turn) await go(turn.target);
    } else {
      stopTurn();
    }
  };
  turn.frame = requestAnimationFrame(animate);
}

ui.viewport.addEventListener('pointerdown', event => {
  if (!pdf || event.pointerType !== 'mouse' || event.button !== 0 || zoom !== 1 || activeTurn) return;
  const sheet = event.target.closest('.sheet:not(.sheet-blank)');
  if (!sheet) return;
  const box = sheet.getBoundingClientRect();
  const x = (event.clientX - box.left) / box.width;
  const single = narrow.matches;
  const direction = single ? (x < .5 ? -1 : 1) : (sheet === ui.book.firstElementChild ? -1 : 1);
  const edge = direction > 0 ? 1 - x : x;
  if (edge > .27) return;
  const target = adjacent(direction);
  if (!target) return;
  const anchor = (event.clientY - box.top) / box.height;
  const turn = beginTurn(direction, target, anchor);
  if (!turn) return;
  event.preventDefault();
  turn.pointer = event.pointerId;
  turn.startX = event.clientX;
  turn.startY = event.clientY;
  turn.started = performance.now();
  ui.viewport.setPointerCapture(event.pointerId);
  ui.viewport.classList.add('is-dragging');
});

ui.viewport.addEventListener('pointermove', event => {
  const turn = activeTurn;
  if (!turn || turn.settling || event.pointerId !== turn.pointer) return;
  const distance = (turn.startX - event.clientX) * turn.direction;
  if (distance < 3 && turn.progress === 0) return;
  turn.progress = Math.max(0, Math.min(.98, distance / (turn.source.w * 1.68)));
  turn.angle = Math.max(-.55, Math.min(.55, (turn.startY - event.clientY) / (turn.source.h * .57)));
  queuePaint(turn);
});

function releaseDrag(event, cancelled) {
  const turn = activeTurn;
  if (!turn || turn.settling || event.pointerId !== turn.pointer) return;
  const distance = (turn.startX - event.clientX) * turn.direction;
  const quick = distance > 34 && performance.now() - turn.started < 240;
  ui.viewport.classList.remove('is-dragging');
  if (!turn.progress) stopTurn();
  else settleTurn(turn, !cancelled && (turn.progress > .23 || quick));
}

ui.viewport.addEventListener('pointerup', event => releaseDrag(event, false));
ui.viewport.addEventListener('pointercancel', event => releaseDrag(event, true));
ui.viewport.addEventListener('lostpointercapture', event => releaseDrag(event, true));

async function openPdf(url, { file, label, initialPage = 1 } = {}) {
  const request = ++opening;
  const previousDocument = pdf;
  message('Открываем книгу…');
  if (loadingTask) void loadingTask.destroy().catch(() => {});
  const task = getDocument({
    url,
    cMapUrl: new URL('cmaps/', vendor).href,
    cMapPacked: true,
    standardFontDataUrl: new URL('standard_fonts/', vendor).href,
    wasmUrl: new URL('wasm/', vendor).href,
    iccUrl: new URL('iccs/', vendor).href,
    useWasm: true,
  });
  loadingTask = task;
  let protectedFile = false;
  task.onPassword = () => {
    protectedFile = true;
    void task.destroy().catch(() => {});
  };
  try {
    const document = await task.promise;
    if (request !== opening) return false;
    drawing++;
    stopTurn();
    cancelDrawing();
    spreads.clear();
    pdf = document;
    if (previousDocument) void previousDocument.destroy().catch(() => {});
    if (localUrl) URL.revokeObjectURL(localUrl);
    localFile = Boolean(file);
    localUrl = file ? url : null;
    zoom = 1;
    ui.edition.textContent = label;
    ui.download.href = url;
    ui.download.download = file?.name || (url === demoFile.href ? 'demo.pdf' : 'portfolio.pdf');
    ui.download.hidden = false;
    ui.publish.hidden = !file;
    ui.book.replaceChildren();
    go(initialPage, false);
    return true;
  } catch (error) {
    if (request !== opening) return false;
    const reason = protectedFile ? 'Этот PDF защищён паролем. Откройте копию без пароля.' : 'Не удалось открыть PDF. Проверьте файл и попробуйте ещё раз.';
    if (file) notify(reason);
    message(previousDocument ? '' : reason);
    void task.destroy().catch(() => {});
    return false;
  } finally {
    if (loadingTask === task) loadingTask = null;
  }
}

async function loadLocal(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  const loaded = await openPdf(url, { file, label: file.name + ' · локальный просмотр' });
  if (loaded) notify('Файл открыт на этом устройстве.');
  else URL.revokeObjectURL(url);
}

async function loadDefault() {
  const request = opening;
  const response = await fetch(publishedFile, { method: 'HEAD', cache: 'no-cache' }).catch(() => null);
  if (request !== opening) return;
  if (response?.ok) {
    if (await openPdf(publishedFile.href, { label: 'Цифровая книга', initialPage: hashPage() })) return;
    if (opening !== request + 1) return;
    notify('Опубликованный PDF не открылся. Показан пример.');
  }
  await openPdf(demoFile.href, { label: 'Демонстрационная книга', initialPage: hashPage() });
}

function updateFullscreen() {
  const active = Boolean(document.fullscreenElement) || ui.reader.classList.contains('expanded');
  const label = active ? 'Выйти из полноэкранного режима' : 'Полноэкранный режим';
  ui.fullscreen.setAttribute('aria-label', label);
  ui.fullscreen.setAttribute('aria-pressed', String(active));
  ui.fullscreen.title = label;
}

ui.open.addEventListener('click', () => ui.file.click());
ui.file.addEventListener('change', () => {
  const file = ui.file.files[0];
  ui.file.value = '';
  void loadLocal(file);
});
ui.prev.addEventListener('click', () => step(-1));
ui.next.addEventListener('click', () => step(1));
ui.out.addEventListener('click', () => setZoom(zoom / 1.35));
ui.in.addEventListener('click', () => setZoom(zoom * 1.35));
ui.fit.addEventListener('click', () => setZoom(1));
ui.jump.addEventListener('submit', event => {
  event.preventDefault();
  if (/^\d+$/.test(ui.page.value)) go(Number(ui.page.value));
  else ui.page.value = String(page);
});
ui.page.addEventListener('focus', () => ui.page.select());
ui.fullscreen.addEventListener('click', async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else if (ui.reader.classList.contains('expanded')) ui.reader.classList.remove('expanded');
  else {
    try { await ui.reader.requestFullscreen(); }
    catch { ui.reader.classList.add('expanded'); }
  }
  updateFullscreen();
});
document.addEventListener('fullscreenchange', updateFullscreen);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && activeTurn?.pointer != null && !activeTurn.settling) {
    settleTurn(activeTurn, false);
    return;
  }
  if (event.key === 'Escape' && ui.reader.classList.contains('expanded')) {
    ui.reader.classList.remove('expanded');
    updateFullscreen();
  }
  if (event.target instanceof HTMLInputElement || event.altKey || event.ctrlKey || event.metaKey || zoom > 1) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    step(event.key === 'ArrowLeft' ? -1 : 1);
  }
});

let swipeStart = null;
ui.viewport.addEventListener('touchstart', event => {
  const touch = event.touches[0];
  swipeStart = zoom === 1 && event.touches.length === 1 ? touch : null;
}, { passive: true });
ui.viewport.addEventListener('touchcancel', () => { swipeStart = null; });
ui.viewport.addEventListener('touchend', event => {
  const touch = event.changedTouches[0];
  if (!swipeStart || touch.identifier !== swipeStart.identifier) return;
  const dx = touch.clientX - swipeStart.clientX;
  const dy = touch.clientY - swipeStart.clientY;
  swipeStart = null;
  if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.45) {
    if (event.cancelable) event.preventDefault();
    step(dx < 0 ? 1 : -1);
  }
}, { passive: false });
window.addEventListener('hashchange', () => { if (!localFile) go(hashPage(), false); });
new ResizeObserver(() => {
  cancelAnimationFrame(scheduledDraw);
  scheduledDraw = requestAnimationFrame(() => { stopTurn(); void draw(); });
}).observe(ui.viewport);

void loadDefault();
