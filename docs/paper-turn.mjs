const turnTextures = new WeakMap();

function animationTexture(image) {
  if (!image) return null;
  if (turnTextures.has(image)) return turnTextures.get(image);
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const scale = Math.min(1, 900 / Math.max(width, height));
  if (scale === 1) return image;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  turnTextures.set(image, canvas);
  return canvas;
}

export function paintTurn(surface, current, target, progress) {
  const { ctx, width, height } = surface;
  const { source, hold, under, back, direction } = current;
  if (!surface.base || surface.target !== target) {
    surface.base ??= Object.assign(document.createElement('canvas'), {
      width: ctx.canvas.width, height: ctx.canvas.height,
    });
    const base = surface.base.getContext('2d');
    base.setTransform(surface.base.width / width, 0, 0, surface.base.height / height, 0, 0);
    base.clearRect(0, 0, width, height);
    drawPage(base, hold);
    drawPage(base, target?.[under]);
    surface.target = target;
  }
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(surface.base, 0, 0, width, height);
  const front = animationTexture(source.image);
  const reverse = animationTexture(target?.[back]?.image);
  const { x, y, w, h } = source;
  const hinge = direction > 0 ? x : x + w;
  // This renderer projects a cylinder directly into contiguous image bands.
  // Both ends of each band use the same curve as its neighbors.
  const { radius, fold, tail, project } = foldModel(source, height, progress, 0, .5);

  ctx.save();
  ctx.translate(hinge, y);
  ctx.scale(direction, 1);
  const shadow = ctx.createLinearGradient(fold, 0, fold + radius * 2.8, 0);
  shadow.addColorStop(0, 'rgba(27,22,18,.30)');
  shadow.addColorStop(1, 'rgba(27,22,18,0)');
  ctx.fillStyle = shadow;
  ctx.fillRect(fold, 0, Math.min(w - fold, radius * 2.8), h);

  const band = (start, end, flipped, shade) => {
    if (end <= start) return;
    const first = project(start);
    const last = project(end);
    const left = Math.min(first, last);
    const right = Math.max(first, last);
    const span = right - left;
    if (span < .04) return;
    const texture = flipped ? reverse : front;
    if (texture) {
      const mirrored = (direction < 0) !== flipped;
      const sourceLeft = mirrored ? w - end : start;
      const imageWidth = texture.naturalWidth || texture.width;
      const imageHeight = texture.naturalHeight || texture.height;
      const factor = imageWidth / w;
      if (mirrored !== (last < first)) {
        ctx.save();
        ctx.translate(right, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(texture, sourceLeft * factor, 0, (end - start) * factor, imageHeight, 0, 0, span + .45, h);
        ctx.restore();
      } else {
        ctx.drawImage(texture, sourceLeft * factor, 0, (end - start) * factor, imageHeight, left, 0, span + .45, h);
      }
    } else {
      ctx.fillStyle = '#fffefa';
      ctx.fillRect(left, 0, span + .45, h);
    }
    if (shade) {
      ctx.fillStyle = shade;
      ctx.fillRect(left, 0, span + .45, h);
    }
  };
  band(0, Math.min(w, fold), false);
  const segments = 20;
  for (let index = 0; index < segments; index++) {
    const start = fold + (tail - fold) * index / segments;
    if (start >= w) break;
    const end = Math.min(w, fold + (tail - fold) * (index + 1) / segments);
    const theta = Math.PI * (index + .5) / segments;
    const backSide = index >= segments / 2;
    const dark = Math.sin(theta) ** 2 * (backSide ? .28 : .23);
    const light = Math.exp(-((theta - 2.35) ** 2) / .16) * .25;
    const shade = light > dark
      ? 'rgba(255,251,240,' + (light - dark) + ')'
      : 'rgba(38,30,24,' + (dark - light) + ')';
    band(start, end, backSide, shade);
  }
  band(tail, w, true, 'rgba(87,66,44,.045)');
  ctx.restore();
}

export function foldModel(source, height, progress, angle, anchor) {
  const { y, w, h } = source;
  const radius = Math.max(.001, w * Math.min(.13, progress * .72, (1 - progress) * .64));
  const normal = { x: Math.cos(angle), y: Math.sin(angle) };
  const origin = { x: 0, y: anchor * h };
  const base = -origin.y * normal.y;
  const tip = (h - origin.y) * normal.y;
  const minimum = Math.min(base, tip);
  const maximum = Math.max(base, tip) + w * normal.x;
  // Keep the entire inner edge in the flat portion anchored to the binding.
  const spine = Math.max(base, tip);
  const fold = Math.max(spine, maximum * (1 - progress) - Math.PI * radius / 2 + minimum * progress);
  const tail = fold + Math.PI * radius;
  const project = distance => {
    if (distance <= fold) return distance;
    if (distance >= tail) return fold - (distance - tail);
    return fold + radius * Math.sin((distance - fold) / radius);
  };
  const lift = Math.abs((project(maximum) - maximum) * normal.y);
  const clearance = normal.y > 0 ? y : height - y - h;
  const vertical = Math.min(1, Math.max(0, clearance - 3) / Math.max(.001, lift));
  return { radius, normal, origin, maximum, fold, tail, project, vertical };
}

function drawPage(ctx, page) {
  if (!page?.image) return;
  ctx.save();
  ctx.shadowColor = '#2c211c35';
  ctx.shadowBlur = 17;
  ctx.shadowOffsetY = 7;
  ctx.fillStyle = 'white';
  ctx.fillRect(page.x, page.y, page.w, page.h);
  ctx.shadowColor = 'transparent';
  ctx.drawImage(animationTexture(page.image), page.x, page.y, page.w, page.h);
  ctx.restore();
}
