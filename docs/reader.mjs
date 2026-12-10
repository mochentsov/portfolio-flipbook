import { getDocument, GlobalWorkerOptions } from './vendor/pdf.mjs';

const vendor = new URL('./vendor/', import.meta.url);
GlobalWorkerOptions.workerSrc = new URL('pdf.worker.mjs', vendor).href;

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const narrow = matchMedia('(max-width: 699px)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const publishedFile = new URL('./portfolio.pdf', document.baseURI);
const demoFile = new URL('./demo.pdf', document.baseURI);
const renderTasks = new Set();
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

function visiblePages() {
  if (narrow.matches || page === 1) return [page];
  const left = page - page % 2;
  return left < pdf.numPages ? [left, left + 1] : [left];
}

function updateControls(pages) {
  const last = pages.at(-1);
  ui.page.disabled = ui.fit.disabled = ui.fullscreen.disabled = false;
  ui.page.value = String(page);
  ui.total.textContent = '/ ' + pdf.numPages;
  ui.prev.disabled = ui['stage-prev'].disabled = pages[0] === 1;
  ui.next.disabled = ui['stage-next'].disabled = last >= pdf.numPages;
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

function animateTurn(previous, direction, spread) {
  if (!previous || !direction || reducedMotion.matches || zoom !== 1) return;
  previous.className = 'turn-sheet';
  previous.setAttribute('aria-hidden', 'true');
  const forward = direction > 0;
  const edge = spread ? '50%' : '0';
  previous.style[forward ? 'left' : 'right'] = edge;
  previous.style.transformOrigin = forward ? 'left center' : 'right center';
  ui.book.append(previous);
  const animation = previous.animate([
    { transform: 'translateY(-50%) rotateY(0deg)', opacity: 1 },
    { transform: 'translateY(-50%) rotateY(' + (forward ? '-105' : '105') + 'deg)', opacity: .8 },
  ], { duration: 465, easing: 'cubic-bezier(.27,.58,.36,1)' });
  animation.finished.catch(() => {}).finally(() => previous.remove());
}

async function draw(direction = 0, resetScroll = false) {
  if (!pdf) return;
  const revision = ++drawing;
  cancelDrawing();
  const pages = visiblePages();
  updateControls(pages);
  ui.viewport.classList.toggle('is-zoomed', zoom > 1);
  const oldSheets = ui.book.querySelectorAll('.sheet');
  const previous = direction > 0 ? oldSheets[oldSheets.length - 1] : oldSheets[0];
  try {
    const sources = await Promise.all(pages.map(index => pdf.getPage(index)));
    if (revision !== drawing) return;
    const dimensions = sources.map(source => source.getViewport({ scale: 1 }));
    const totalWidth = dimensions.reduce((sum, size) => sum + size.width, 0);
    const maxHeight = Math.max(...dimensions.map(size => size.height));
    const widthMargin = narrow.matches ? 24 : 132;
    const fitScale = Math.min(
      Math.max(1, ui.viewport.clientWidth - widthMargin) / totalWidth,
      Math.max(1, ui.viewport.clientHeight - 28) / maxHeight,
    );
    const sheets = await Promise.all(sources.map((source, i) => makeSheet(source, dimensions[i], fitScale * zoom, pages[i])));
    if (revision !== drawing) return;
    ui.book.classList.toggle('is-spread', sheets.length === 2);
    ui.book.replaceChildren(...sheets);
    if (resetScroll || zoom === 1) ui.viewport.scrollTo(0, 0);
    message('');
    animateTurn(previous, direction, oldSheets.length === 2 && sheets.length === 2);
  } catch (error) {
    if (revision !== drawing || error?.name === 'RenderingCancelledException') return;
    message('Не удалось показать страницу. Попробуйте соседнюю или скачайте PDF.');
    console.error(error);
  }
}

function go(target, direction = 0, writeHash = true) {
  if (!pdf || !Number.isSafeInteger(target)) return;
  page = Math.max(1, Math.min(pdf.numPages, target));
  if (!localFile && writeHash) {
    const url = new URL(location.href);
    url.hash = page === 1 ? '' : 'page=' + page;
    history.replaceState(null, '', url);
  }
  draw(direction, true);
}

function step(direction) {
  if (!pdf) return;
  const pages = visiblePages();
  const target = direction > 0 ? pages.at(-1) + 1 : pages[0] - 1;
  if (target >= 1 && target <= pdf.numPages) go(target, direction);
}

function setZoom(value) {
  if (!pdf) return;
  zoom = Math.min(4, Math.max(1, value));
  draw();
}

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
    cancelDrawing();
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
    go(initialPage, 0, false);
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
for (const id of ['prev', 'stage-prev']) ui[id].addEventListener('click', () => step(-1));
for (const id of ['next', 'stage-next']) ui[id].addEventListener('click', () => step(1));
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
window.addEventListener('hashchange', () => { if (!localFile) go(hashPage(), 0, false); });
new ResizeObserver(() => {
  cancelAnimationFrame(scheduledDraw);
  scheduledDraw = requestAnimationFrame(() => draw());
}).observe(ui.viewport);

void loadDefault();
