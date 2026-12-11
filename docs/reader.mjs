import { foldModel, paintTurn } from './paper-turn.mjs?v=4';
import { createGpuCurl } from './paper-gpu.mjs?v=4';
import { createCssCurl } from './paper-css.mjs?v=5';
import { playIntroNetwork } from './intro-network.mjs';

const vendor = new URL('./vendor/', import.meta.url);

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const narrow = matchMedia('(max-width: 699px)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const publishedFile = new URL('./portfolio.pdf', document.baseURI);
const demoFile = new URL('./demo.pdf', document.baseURI);
const previewFolder = new URL('./preview/', document.baseURI);
const spreads = new Map();
let activeTurn = null;
let pendingGrab = null;
let gpuCurl;
let preferCssCurl = navigator.vendor.startsWith('Apple') && /AppleWebKit/.test(navigator.userAgent);
let pdf = null;
let previews = null;
let pdfLibrary = null;
let loadingTask = null;
let opening = 0;
let drawing = 0;
let page = 1;
let zoom = 1;
let localFile = false;
let localUrl = null;
let noticeTimer;
let scheduledDraw;
let firstPageReady = false;
let introTimeElapsed = false;
let introBookFrame;
let introBookHold;
function finishIntro() {
  if (!firstPageReady || !introTimeElapsed || document.body.classList.contains('reader-ready')) return;
  if (activeTurn || pendingGrab) {
    setTimeout(finishIntro, 140);
    return;
  }
  const animate = !reducedMotion.matches && typeof ui.title.animate === 'function' &&
    !document.fullscreenElement && !ui.reader.classList.contains('expanded');
  const titleStart = animate ? ui.title.getBoundingClientRect() : null;
  const readerStart = animate ? ui.reader.getBoundingClientRect() : null;
  const bookStart = animate && zoom === 1 ? ui.book.getBoundingClientRect() : null;
  let titleCopy;
  if (animate) {
    const style = getComputedStyle(ui.title);
    titleCopy = ui.title.cloneNode(true);
    titleCopy.removeAttribute('id');
    titleCopy.setAttribute('aria-hidden', 'true');
    titleCopy.classList.add('title-in-flight');
    Object.assign(titleCopy.style, {
      left: titleStart.left + 'px', top: titleStart.top + 'px', fontSize: style.fontSize,
      letterSpacing: style.letterSpacing, lineHeight: style.lineHeight,
    });
  }
  ui['masthead-title'].append(ui.title);
  document.body.classList.add('reader-ready');
  if (!animate) {
    ui['intro-network'].remove();
    return;
  }
  setTimeout(() => ui['intro-network'].remove(), 800);
  if (bookStart?.width) {
    const expanded = ui.book.getBoundingClientRect();
    const hold = 'translate(' + (bookStart.left - expanded.left) + 'px,' + (bookStart.top - expanded.top) + 'px)';
    introBookFrame = bookStart;
    introBookHold = ui.book.animate([{ transform: hold }, { transform: hold }], { duration: 800, fill: 'both' });
    clearTimeout(scheduledDraw);
    scheduledDraw = setTimeout(() => { if (!activeTurn) void draw(); }, 140);
  }
  const titleEnd = ui.title.getBoundingClientRect();
  const readerEnd = ui.reader.getBoundingClientRect();
  const options = { duration: 620, easing: 'cubic-bezier(.22,.61,.36,1)' };
  const crop = (left, top, right, bottom) =>
    'inset(' + [top, right, bottom, left].map(value => Math.max(0, value) + 'px').join(' ') + ')';
  ui.reader.animate([
    { clipPath: crop(readerStart.left - readerEnd.left, readerStart.top - readerEnd.top,
      readerEnd.right - readerStart.right, readerEnd.bottom - readerStart.bottom) },
    { clipPath: 'inset(0px)' },
  ], options);
  const movement = 'translate(' + (titleEnd.left - titleStart.left) + 'px,' + (titleEnd.top - titleStart.top) + 'px) ';
  document.body.append(titleCopy);
  titleCopy.animate([
    { transform: 'translate(0px,0px) scale(1)', opacity: 1 },
    { transform: movement + 'scale(' + Math.min(titleEnd.width / titleStart.width, titleEnd.height / titleStart.height) + ')', opacity: .15 },
  ], options).finished.catch(() => {}).finally(() => titleCopy.remove());
  ui.title.animate([{ opacity: 0 }, { opacity: 0, offset: .65 }, { opacity: 1 }], options);
}
void playIntroNetwork(ui['intro-network'], 5000, !reducedMotion.matches).then(() => {
  introTimeElapsed = true;
  finishIntro();
});

function growIntroBook() {
  if (!introBookFrame) return;
  const start = introBookFrame;
  introBookFrame = null;
  introBookHold?.cancel();
  introBookHold = null;
  const end = ui.book.getBoundingClientRect();
  if (!end.width || !end.height) return;
  const startTransform = 'translate(' + (start.left - end.left) + 'px,' + (start.top - end.top) +
    'px) scale(' + start.width / end.width + ')';
  ui.book.animate([
    { transform: startTransform, transformOrigin: '0 0' },
    { transform: 'none', transformOrigin: '0 0' },
  ], { duration: 620, easing: 'cubic-bezier(.22,.61,.36,1)' });
}

function installMobileTip() {
  const key = 'portfolio-mobile-tip-dismissed';
  try { ui['mobile-tip'].hidden = sessionStorage.getItem(key) === '1'; } catch {}
  ui['close-tip'].addEventListener('click', () => {
    ui['mobile-tip'].hidden = true;
    try { sessionStorage.setItem(key, '1'); } catch {}
    ui.viewport.focus({ preventScroll: true });
  });
}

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
  for (const entry of spreads.values()) entry.controller.abort();
  spreads.clear();
}

function sheetElement(base, scale) {
  const sheet = document.createElement('div');
  sheet.className = 'sheet';
  sheet.style.width = Math.max(1, base.width * scale) + 'px';
  sheet.style.height = Math.max(1, base.height * scale) + 'px';
  return sheet;
}

async function makePreview(edition, base, scale, index) {
  const sheet = sheetElement(base, scale);
  const size = Math.max(base.width, base.height) * scale * Math.min(devicePixelRatio || 1, zoom > 1 ? 2 : 1.5);
  const resolution = edition.edges.findIndex(edge => edge >= size);
  const suffix = ['', '-detail', '-zoom'][resolution < 0 ? edition.edges.length - 1 : resolution];
  const image = new Image();
  image.alt = 'Страница ' + index;
  image.draggable = false;
  image.src = new URL(edition.sampleHash.slice(0, 16) + '/' + index + suffix + '.webp', previewFolder).href;
  await image.decode();
  sheet.append(image);
  return sheet;
}

async function makeSheet(source, base, scale, index, signal) {
  signal.throwIfAborted();
  const width = Math.max(1, base.width * scale);
  const height = Math.max(1, base.height * scale);
  const density = Math.min(devicePixelRatio || 1, 1.6, Math.sqrt(4400000 / (width * height)));
  const sheet = sheetElement(base, scale);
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
  let frame = 0;
  task.onContinue = resume => { frame = requestAnimationFrame(resume); };
  const abort = () => {
    cancelAnimationFrame(frame);
    task.cancel();
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    await task.promise;
  } finally {
    signal.removeEventListener('abort', abort);
  }
  return sheet;
}

function spreadKey(at) {
  return [slots(at).join(','), ui.viewport.clientWidth, ui.viewport.clientHeight, zoom].join('/');
}

function prepareSpread(at) {
  const numbers = slots(at);
  const width = ui.viewport.clientWidth;
  const height = ui.viewport.clientHeight;
  const key = spreadKey(at);
  const existing = spreads.get(key);
  if (existing) {
    spreads.delete(key);
    spreads.set(key, existing);
    return existing.promise;
  }
  const original = pdf;
  const edition = previews;
  const displayZoom = zoom;
  const controller = new AbortController();
  const { signal } = controller;
  const entry = { controller, pending: true };
  const promise = (async () => {
    const sources = edition ? null : await Promise.all(numbers.map(number => number && original.getPage(number)));
    const dimensions = edition
      ? numbers.map(number => number && edition.pages[number - 1])
      : sources.map(source => {
        const area = source && source.getViewport({ scale: 1 });
        return area && [area.width, area.height];
      });
    const fallback = dimensions.find(Boolean);
    const sizes = dimensions.map(size => {
      const [width, height] = size || fallback;
      return { width, height };
    });
    const totalWidth = sizes.reduce((sum, size) => sum + size.width, 0);
    const maxHeight = Math.max(...sizes.map(size => size.height));
    const margin = numbers.length === 1 ? 24 : 70;
    const scale = displayZoom * Math.min(
      Math.max(1, width - margin) / totalWidth,
      Math.max(1, height - 28) / maxHeight,
    );
    const makeSlot = (size, index) => {
      if (numbers[index]) {
        if (edition) return makePreview(edition, size, scale, numbers[index]);
        return makeSheet(sources[index], size, scale, numbers[index], signal);
      }
      const spacer = sheetElement(size, scale);
      spacer.classList.add('sheet-blank');
      spacer.setAttribute('aria-hidden', 'true');
      return spacer;
    };
    if (edition) return Promise.all(sizes.map(makeSlot));
    const sheets = [];
    for (let index = 0; index < sizes.length; index++) {
      sheets.push(await makeSlot(sizes[index], index));
    }
    return sheets;
  })();
  entry.promise = promise;
  spreads.set(key, entry);
  const limit = edition ? (displayZoom > 1 ? 3 : 5) : 2;
  while (spreads.size > limit) {
    const [oldKey, old] = spreads.entries().next().value;
    old.controller.abort();
    spreads.delete(oldKey);
  }
  promise.then(() => { entry.pending = false; }, () => {
    if (spreads.get(key) === entry) spreads.delete(key);
  });
  return promise;
}

async function draw(resetScroll = false) {
  if (!pdf) return;
  const revision = ++drawing;
  const pages = slots().filter(Boolean);
  updateControls(pages);
  ui.viewport.classList.toggle('is-zoomed', zoom > 1);
  if (!previews) {
    const key = spreadKey(page);
    for (const [otherKey, entry] of spreads) {
      if (entry.pending && otherKey !== key) {
        entry.controller.abort();
        spreads.delete(otherKey);
      }
    }
  }
  const statusTimer = setTimeout(() => {
    if (revision === drawing) message('Загружаем страницы…');
  }, 175);
  try {
    const sheets = await prepareSpread(page);
    if (revision !== drawing) return;
    ui.book.classList.toggle('is-spread', sheets.length === 2);
    ui.book.replaceChildren(...sheets);
    growIntroBook();
    ui.book.dataset.page = String(page);
    if (resetScroll || zoom === 1) ui.viewport.scrollTo(0, 0);
    message('');
    firstPageReady = true;
    finishIntro();
    if (previews && zoom === 1 && !activeTurn) {
      for (const direction of [-1, 1]) {
        const target = adjacent(direction);
        if (target) void prepareSpread(target).catch(() => {});
      }
    }
  } catch (error) {
    if (revision !== drawing || error?.name === 'RenderingCancelledException' || error?.name === 'AbortError') return;
    if (previews) {
      const fallbackUrl = ui.download.href;
      if (await openPdf(fallbackUrl, { label: ui.edition.textContent, initialPage: page, initialZoom: zoom })) return;
      if (revision !== drawing) return;
    }
    message('Не удалось показать страницу. Попробуйте соседнюю или скачайте PDF.');
    console.error(error);
  } finally {
    clearTimeout(statusTimer);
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
    return { x: rect.left - stage.left, y: rect.top - stage.top, w: rect.width, h: rect.height, image: element.querySelector('canvas, img') };
  });
  const slot = direction > 0 ? sheets.length - 1 : 0;
  const source = sheets[slot];
  if (!source?.image) return null;
  const ctx = ui.curl.getContext('2d');
  if (!ctx) return null;
  const canUseCss = source.image instanceof HTMLImageElement;
  if ((!preferCssCurl || !canUseCss) && gpuCurl === undefined) {
    try { gpuCurl = createGpuCurl(ui['curl-gpu']); }
    catch { gpuCurl = null; }
  }
  const density = Math.min(devicePixelRatio || 1, matchMedia('(pointer: coarse)').matches ? 1 : 1.4);
  if (gpuCurl && (!preferCssCurl || !canUseCss)) {
    ui['curl-gpu'].width = Math.round(stage.width * density);
    ui['curl-gpu'].height = Math.round(stage.height * density);
  }
  const opposite = sheets.length === 2 ? 1 - slot : -1;
  const turn = {
    direction, source, target, anchor, progress: 0, angle: 0, frame: 0,
    slowFrames: 0,
    surface: { ctx, width: stage.width, height: stage.height, density },
    hold: sheets[opposite], under: slot, back: opposite,
  };
  const targetSpread = previews ? prepareSpread(target) : spreads.get(spreadKey(target))?.promise;
  turn.ready = targetSpread?.then(elements => {
    const sizes = elements.map(element => [parseFloat(element.style.width), parseFloat(element.style.height)]);
    const width = sizes.reduce((sum, size) => sum + size[0], 0);
    let x = (stage.width - width) / 2;
    turn.underneath = elements.map((element, index) => {
      const [w, h] = sizes[index];
      const area = { x, y: (stage.height - h) / 2, w, h, image: element.querySelector('canvas, img') };
      x += w;
      return area;
    });
    if (activeTurn === turn && !turn.settling && turn.progress > 0) queuePaint(turn);
  }).catch(() => {});
  activeTurn = turn;
  return turn;
}

function stopTurn() {
  const grab = pendingGrab;
  pendingGrab = null;
  if (grab && ui.viewport.hasPointerCapture(grab.pointer)) ui.viewport.releasePointerCapture(grab.pointer);
  if (!activeTurn) return;
  const { pointer, frame, nativeAnimations } = activeTurn;
  activeTurn = null;
  cancelAnimationFrame(frame);
  nativeAnimations?.forEach(animation => animation.cancel());
  if (pointer != null && ui.viewport.hasPointerCapture(pointer)) ui.viewport.releasePointerCapture(pointer);
  ui.viewport.classList.remove('is-turning', 'is-dragging');
  ui.curl.hidden = true;
  ui.curl.width = 0;
  ui['curl-gpu'].hidden = true;
  ui['curl-css'].hidden = true;
  ui['curl-css'].replaceChildren();
}

function paint(turn) {
  ui.viewport.classList.add('is-turning');
  const now = performance.now();
  const canUseCss = turn.source.image instanceof HTMLImageElement;
  if (!preferCssCurl && gpuCurl && turn.lastPaint && now - turn.lastPaint > 44) {
    turn.slowFrames++;
    if (turn.slowFrames >= 2 && canUseCss) preferCssCurl = true;
  }
  turn.lastPaint = now;
  const model = foldModel(turn.source, turn.surface.height, turn.progress, turn.angle, turn.anchor);
  if (gpuCurl && (!preferCssCurl || !canUseCss)) {
    try {
      if (gpuCurl(turn, model)) {
        ui['curl-gpu'].hidden = false;
        return;
      }
    } catch {}
    gpuCurl = null;
  }
  ui['curl-gpu'].hidden = true;
  if (canUseCss) {
    turn.css ??= createCssCurl(ui['curl-css'], turn);
    if (turn.css) {
      ui['curl-css'].hidden = false;
      turn.css(model);
      return;
    }
  }
  if (ui.curl.hidden) {
    const { ctx, width, height, density } = turn.surface;
    ui.curl.width = Math.round(width * density);
    ui.curl.height = Math.round(height * density);
    ctx.setTransform(density, 0, 0, density, 0, 0);
    ui.curl.hidden = false;
  }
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
  const at = elapsed => {
    const eased = from === 0 && complete
      ? elapsed * elapsed * (3 - 2 * elapsed)
      : 1 - (1 - elapsed) ** 3;
    const progress = from + (finish - from) * eased;
    const angle = initialAngle * (1 - eased) + (from === 0 && complete ? Math.sin(Math.PI * eased) * -.16 : 0);
    return { progress, angle };
  };
  const end = async () => {
    if (activeTurn !== turn) return;
    if (complete) {
      await turn.ready;
      if (activeTurn === turn) await go(turn.target);
    } else stopTurn();
  };
  if (duration && preferCssCurl && turn.underneath && turn.source.image instanceof HTMLImageElement && Element.prototype.animate) {
    paint(turn);
    if (turn.css) {
      turn.nativeAnimations = turn.css.settle(duration, elapsed => {
        const { progress, angle } = at(elapsed);
        return { progress, model: foldModel(turn.source, turn.surface.height, progress, angle, turn.anchor) };
      });
      void Promise.allSettled(turn.nativeAnimations.map(animation => animation.finished)).then(end);
      return;
    }
  }
  const animate = now => {
    if (activeTurn !== turn) return;
    const elapsed = duration ? Math.min(1, (now - start) / duration) : 1;
    Object.assign(turn, at(elapsed));
    if (elapsed < 1) {
      paint(turn);
      turn.frame = requestAnimationFrame(animate);
    } else void end();
  };
  turn.frame = requestAnimationFrame(animate);
}

ui.viewport.addEventListener('pointerdown', event => {
  if (!pdf || event.pointerType !== 'mouse' || event.button !== 0 || zoom !== 1 || activeTurn || pendingGrab) return;
  const sheet = event.target.closest('.sheet:not(.sheet-blank)');
  if (!sheet) return;
  const box = sheet.getBoundingClientRect();
  const x = (event.clientX - box.left) / box.width;
  const single = narrow.matches;
  const backward = x <= .70 && (single || sheet === ui.book.firstElementChild) && adjacent(-1);
  const forward = x >= .30 && (single || sheet === ui.book.lastElementChild) && adjacent(1);
  if (!backward && !forward) return;
  const anchor = (event.clientY - box.top) / box.height;
  event.preventDefault();
  pendingGrab = { pointer: event.pointerId, startX: event.clientX, startY: event.clientY,
    started: performance.now(), anchor, backward, forward };
  ui.viewport.setPointerCapture(event.pointerId);
});

ui.viewport.addEventListener('pointermove', event => {
  if (!activeTurn && pendingGrab?.pointer === event.pointerId) {
    const movement = pendingGrab.startX - event.clientX;
    const direction = Math.sign(movement);
    const target = direction > 0 ? pendingGrab.forward : pendingGrab.backward;
    if (!target || Math.abs(movement) < 3) return;
    const turn = beginTurn(direction, target, pendingGrab.anchor);
    if (!turn) return;
    Object.assign(turn, pendingGrab);
    pendingGrab = null;
    ui.viewport.classList.add('is-dragging');
  }
  const turn = activeTurn;
  if (!turn || turn.settling || event.pointerId !== turn.pointer) return;
  const distance = (turn.startX - event.clientX) * turn.direction;
  if (distance < 3 && turn.progress === 0) return;
  turn.progress = Math.max(0, Math.min(.98, distance / (turn.source.w * 1.68)));
  turn.angle = Math.max(-.55, Math.min(.55, (turn.startY - event.clientY) / (turn.source.h * .57)));
  queuePaint(turn);
});

function releaseDrag(event, cancelled) {
  if (pendingGrab?.pointer === event.pointerId) pendingGrab = null;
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

function activateBook(book, url, { file, label, initialPage, initialZoom = 1, edition = null }) {
  const previousDocument = pdf;
  drawing++;
  stopTurn();
  cancelDrawing();
  pdf = book;
  previews = edition;
  if (previousDocument?.destroy) void previousDocument.destroy().catch(() => {});
  if (localUrl) URL.revokeObjectURL(localUrl);
  localFile = Boolean(file);
  localUrl = file ? url : null;
  zoom = initialZoom;
  ui.edition.textContent = label;
  ui.download.href = url;
  ui.download.download = file?.name || (url === demoFile.href ? 'demo.pdf' : 'portfolio.pdf');
  ui.download.hidden = false;
  ui.publish.hidden = !file;
  ui.book.replaceChildren();
  void go(initialPage, false);
}

async function openPdf(url, { file, label, initialPage = 1, initialZoom = 1 } = {}) {
  const request = ++opening;
  const previousDocument = pdf;
  message('Открываем книгу…');
  if (loadingTask) void loadingTask.destroy().catch(() => {});
  let task;
  let protectedFile = false;
  try {
    pdfLibrary ??= import(new URL('pdf.mjs', vendor).href);
    const { getDocument, GlobalWorkerOptions } = await pdfLibrary;
    if (request !== opening) return false;
    GlobalWorkerOptions.workerSrc = new URL('pdf.worker.mjs', vendor).href;
    task = getDocument({
      url,
      cMapUrl: new URL('cmaps/', vendor).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('standard_fonts/', vendor).href,
      wasmUrl: new URL('wasm/', vendor).href,
      iccUrl: new URL('iccs/', vendor).href,
      useWasm: true,
    });
    loadingTask = task;
    task.onPassword = () => {
      protectedFile = true;
      void task.destroy().catch(() => {});
    };
    const document = await task.promise;
    if (request !== opening) return false;
    activateBook(document, url, { file, label, initialPage, initialZoom });
    return true;
  } catch (error) {
    if (request !== opening) return false;
    const reason = protectedFile ? 'Этот PDF защищён паролем. Откройте копию без пароля.' : 'Не удалось открыть PDF. Проверьте файл и попробуйте ещё раз.';
    if (file) notify(reason);
    message(previousDocument ? '' : reason);
    if (task) void task.destroy().catch(() => {});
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

async function matchPreviews(pdfResponse) {
  if (!globalThis.crypto?.subtle) return null;
  try {
    const response = await fetch(new URL('manifest.json', previewFolder), { cache: 'no-cache' });
    if (!response.ok) return null;
    const edition = await response.json();
    const bytes = Number(pdfResponse.headers.get('Content-Length'));
    if (bytes !== edition.bytes || !/^[a-f0-9]{64}$/.test(edition.sampleHash) ||
        !Number.isSafeInteger(edition.sample) || edition.sample < 1 || edition.sample > 65536 ||
        !edition.pages.length || !edition.edges.every(edge => Number.isFinite(edge) && edge > 0)) return null;
    const sample = Math.min(edition.sample, bytes);
    const entityTag = pdfResponse.headers.get('ETag');
    const readRange = async (start, end) => {
      const headers = { Range: 'bytes=' + start + '-' + end };
      if (entityTag && !entityTag.startsWith('W/')) headers['If-Range'] = entityTag;
      const partial = await fetch(publishedFile, { headers, cache: 'no-cache' });
      if (partial.status !== 206 || partial.headers.get('Content-Range') !== 'bytes ' + start + '-' + end + '/' + bytes) {
        await partial.body?.cancel();
        throw new Error('PDF range unavailable');
      }
      const data = await partial.arrayBuffer();
      if (data.byteLength !== sample) throw new Error('Unexpected PDF range length');
      return new Uint8Array(data);
    };
    const [first, last] = await Promise.all([readRange(0, sample - 1), readRange(bytes - sample, bytes - 1)]);
    const data = new Uint8Array(sample * 2);
    data.set(first);
    data.set(last, sample);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    const hash = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
    return hash === edition.sampleHash ? edition : null;
  } catch {
    return null;
  }
}

async function loadDefault() {
  const request = opening;
  const response = await fetch(publishedFile, { method: 'HEAD', cache: 'no-cache' }).catch(() => null);
  if (request !== opening) return;
  if (response?.ok) {
    const edition = await matchPreviews(response);
    if (request !== opening) return;
    if (edition) {
      activateBook({ numPages: edition.pages.length }, publishedFile.href, {
        edition, label: 'Цифровая книга', initialPage: hashPage(),
      });
      return;
    }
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
  if (event.key === 'Escape' && pendingGrab) stopTurn();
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
  clearTimeout(scheduledDraw);
  scheduledDraw = setTimeout(() => { stopTurn(); void draw(); }, 115);
}).observe(ui.viewport);

installMobileTip();
void loadDefault();
