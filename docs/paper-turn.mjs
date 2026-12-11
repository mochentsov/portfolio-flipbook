const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Each band of the sheet wraps around the same cylinder. Projecting the bands
// onto the screen compresses the texture naturally as it approaches edge-on.
export function paintTurn(surface, current, target, progress, angle, anchor) {
  const { ctx, width, height } = surface;
  const { source, hold, under, back, direction } = current;
  if (!surface.base || surface.target !== target) {
    surface.base ??= Object.assign(document.createElement('canvas'), {
      width: Math.ceil(width), height: Math.ceil(height),
    });
    const base = surface.base.getContext('2d');
    base.clearRect(0, 0, width, height);
    drawPage(base, hold);
    drawPage(base, target?.[under]);
    surface.target = target;
  }
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(surface.base, 0, 0);
  const reverse = target?.[back];
  const { x, y, w, h, image } = source;
  const hinge = direction > 0 ? x : x + w;
  const { radius, normal, origin, corners, minimum, maximum, fold, tail, project, vertical } =
    foldModel(source, height, progress, angle, anchor);

  ctx.save();
  ctx.translate(hinge, y);
  ctx.scale(direction, 1);
  const shadow = ctx.createLinearGradient(fold, 0, fold + radius * 2.8, 0);
  shadow.addColorStop(0, 'rgba(27,22,18,.34)');
  shadow.addColorStop(1, 'rgba(27,22,18,0)');
  ctx.fillStyle = shadow;
  ctx.fillRect(Math.max(0, fold), 0, Math.min(w, radius * 3), h);

  const paintBand = (start, end, flipped, shade) => {
    if (end <= start) return;
    const polygon = clip(clip(corners, normal, origin, start, true), normal, origin, end, false);
    if (polygon.length < 3) return;
    const left = project(start);
    const right = project(end);
    const slope = (right - left) / (end - start);
    if (Math.abs(slope) < .001) return;
    const shift = left - slope * start - (slope - 1) * origin.y * normal.y;
    const coefficient = slope - 1;
    const { x: nx, y: ny } = normal;
    ctx.save();
    ctx.transform(1 + coefficient * nx * nx, vertical * coefficient * nx * ny,
      coefficient * nx * ny, 1 + vertical * coefficient * ny * ny, shift * nx, vertical * shift * ny);
    ctx.beginPath();
    polygon.forEach((point, index) => {
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    });
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = '#fffefa';
    ctx.fillRect(0, 0, w, h);
    const texture = flipped ? reverse?.image : image;
    if (texture) {
      const mirrored = (direction < 0) !== flipped;
      const minX = Math.min(...polygon.map(point => point.x));
      const maxX = Math.max(...polygon.map(point => point.x));
      const top = Math.min(...polygon.map(point => point.y));
      const left = mirrored ? w - maxX : minX;
      const width = maxX - minX;
      const height = Math.max(...polygon.map(point => point.y)) - top;
      const scaleX = (texture.naturalWidth || texture.width) / w;
      const scaleY = (texture.naturalHeight || texture.height) / h;
      ctx.save();
      if (mirrored) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(texture, left * scaleX, top * scaleY, width * scaleX, height * scaleY,
        left, top, width, height);
      ctx.restore();
    }
    if (shade) {
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  };

  paintBand(minimum, Math.min(maximum, fold) + .25, false);
  const count = Math.min(28, 16 + 2 * Math.floor(radius / 10));
  for (let index = 0; index < count; index++) {
    const start = fold + (tail - fold) * index / count;
    const end = fold + (tail - fold) * (index + 1) / count;
    const theta = Math.PI * (index + .5) / count;
    const backSide = index >= count / 2;
    const shadowAmount = Math.sin(theta) ** 2 * (backSide ? .28 : .23);
    const highlight = Math.exp(-((theta - 2.35) ** 2) / .16) * .25;
    const shade = highlight > shadowAmount
      ? 'rgba(255,251,240,' + (highlight - shadowAmount) + ')'
      : 'rgba(38,30,24,' + (shadowAmount - highlight) + ')';
    paintBand(Math.max(minimum, start - .7), Math.min(maximum, end + .7), backSide, shade);
  }
  paintBand(Math.max(minimum, tail - .25), maximum, true, 'rgba(87,66,44,.045)');
  ctx.restore();
}

export function foldModel(source, height, progress, angle, anchor) {
  const { y, w, h } = source;
  const radius = Math.max(.001, w * Math.min(.13, progress * .72, (1 - progress) * .64));
  const normal = { x: Math.cos(angle), y: Math.sin(angle) };
  const origin = { x: 0, y: anchor * h };
  const corners = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  const limits = corners.map(point => projection(point, normal, origin));
  const minimum = Math.min(...limits);
  const maximum = Math.max(...limits);
  const fold = maximum * (1 - progress) - Math.PI * radius / 2 + minimum * progress;
  const tail = fold + Math.PI * radius;
  const project = distance => {
    if (distance <= fold) return distance;
    if (distance >= tail) return fold - (distance - tail);
    return fold + radius * Math.sin((distance - fold) / radius);
  };
  // Keep the lifted corner within the stage when the pointer strays vertically.
  const lift = Math.abs((project(maximum) - maximum) * normal.y);
  const clearance = normal.y > 0 ? y : height - y - h;
  const vertical = Math.min(1, Math.max(0, clearance - 3) / Math.max(.001, lift));
  return { radius, normal, origin, corners, minimum, maximum, fold, tail, project, vertical };
}

function projection(point, normal, origin) {
  return point.x * normal.x + (point.y - origin.y) * normal.y;
}

function clip(polygon, normal, origin, boundary, keepAbove) {
  const result = [];
  for (let index = 0; index < polygon.length; index++) {
    const from = polygon[index];
    const to = polygon[(index + 1) % polygon.length];
    const a = projection(from, normal, origin) - boundary;
    const b = projection(to, normal, origin) - boundary;
    const fromInside = keepAbove ? a >= 0 : a <= 0;
    const toInside = keepAbove ? b >= 0 : b <= 0;
    if (fromInside) result.push(from);
    if (fromInside !== toInside) {
      const ratio = clamp(a / (a - b), 0, 1);
      result.push({ x: from.x + (to.x - from.x) * ratio, y: from.y + (to.y - from.y) * ratio });
    }
  }
  return result;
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
  ctx.drawImage(page.image, page.x, page.y, page.w, page.h);
  ctx.restore();
}
