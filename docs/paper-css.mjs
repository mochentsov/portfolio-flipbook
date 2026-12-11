const slicesCount = 12;

function layer(parent, className) {
  const element = document.createElement('div');
  element.className = className;
  parent.append(element);
  return element;
}

function plane(element, page) {
  element.hidden = !page?.image;
  if (element.hidden) return;
  element.style.cssText = `left:${page.x}px;top:${page.y}px;width:${page.w}px;height:${page.h}px`;
  element.style.backgroundImage = `url("${page.image.src}")`;
}

export function createCssCurl(host, turn) {
  if (!(turn.source.image instanceof HTMLImageElement)) return null;
  host.replaceChildren();
  const hold = layer(host, 'curl-plane');
  const underneath = layer(host, 'curl-plane');
  const leaf = layer(host, 'curl-leaf');
  const { w, h, x, y, image } = turn.source;
  const step = w / slicesCount;
  const direction = turn.direction;
  leaf.style.cssText = `left:${direction > 0 ? x : x + w}px;top:${y}px;width:${w}px;height:${h}px;transform:translateZ(0) scaleX(${direction})`;
  const slices = Array.from({ length: slicesCount }, () => {
    const slice = layer(leaf, 'curl-slice');
    slice.style.width = (step + .55) + 'px';
    const art = layer(slice, 'curl-art');
    const shade = layer(slice, 'curl-shade');
    return { slice, art, shade };
  });
  let target;
  plane(hold, turn.hold);
  return model => {
    if (target !== turn.underneath) {
      target = turn.underneath;
      plane(underneath, target?.[turn.under]);
    }
    const back = target?.[turn.back]?.image;
    const { normal, origin, project, vertical } = model;
    const center = (h / 2 - origin.y) * normal.y;
    const shear = normal.y * .28 * Math.sin(Math.PI * turn.progress);
    const point = (u, v) => {
      const source = u * normal.x + center;
      const shift = project(source) - source;
      return [u + shift * normal.x + (v - h / 2) * shear, v + shift * normal.y * vertical];
    };
    for (let index = 0; index < slices.length; index++) {
      const { slice, art, shade } = slices[index];
      const start = index * step;
      const end = start + step;
      const [x0, y0] = point(start, 0);
      const [x1, y1] = point(end, 0);
      const [x2, y2] = point(start, h);
      const middle = (start + end) / 2 * normal.x + center;
      const theta = Math.max(0, Math.min(Math.PI, (middle - model.fold) / model.radius));
      const reverse = theta > Math.PI / 2;
      const texture = reverse ? back : image;
      const mirror = (direction < 0) !== reverse;
      slice.style.transform = `matrix(${(x1 - x0) / step},${(y1 - y0) / step},${(x2 - x0) / h},${(y2 - y0) / h},${x0},${y0})`;
      slice.style.zIndex = reverse ? 2 : 1;
      const textureUrl = texture ? texture.src : '';
      if (art.dataset.src !== textureUrl || art.dataset.mirror !== String(mirror)) {
        art.dataset.src = textureUrl;
        art.dataset.mirror = String(mirror);
        art.style.backgroundImage = texture ? `url("${textureUrl}")` : 'none';
        art.style.backgroundSize = `${w}px ${h}px`;
        art.style.backgroundPositionX = -(mirror ? w - end : start) + 'px';
        art.style.transform = mirror ? 'scaleX(-1)' : '';
      }
      shade.style.opacity = String(Math.sin(theta) ** 2 * .26 + (reverse ? .032 : 0));
    }
  };
}
