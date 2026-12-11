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
  const placeArt = (art, texture, start, mirror) => {
    art.style.backgroundImage = texture ? `url("${texture.src}")` : 'none';
    art.style.backgroundSize = `${w}px ${h}px`;
    art.style.backgroundPositionX = -(mirror ? w - start - step : start) + 'px';
    art.style.transform = mirror ? 'scaleX(-1)' : '';
  };
  const slices = Array.from({ length: slicesCount }, (_, index) => {
    const slice = layer(leaf, 'curl-slice');
    slice.style.width = (step + .55) + 'px';
    const art = layer(slice, 'curl-art');
    placeArt(art, image, index * step, direction < 0);
    const reverse = layer(slice, 'curl-art curl-reverse');
    reverse.style.opacity = '0';
    const shade = layer(slice, 'curl-shade');
    return { slice, reverse, shade };
  });
  let target;
  plane(hold, turn.hold);
  function prepareTarget() {
    if (target !== turn.underneath) {
      target = turn.underneath;
      plane(underneath, target?.[turn.under]);
      const back = target?.[turn.back]?.image;
      slices.forEach(({ reverse }, index) => placeArt(reverse, back, index * step, direction > 0));
    }
  }
  function geometry(model, progress) {
    const { normal, origin, project, vertical } = model;
    const center = (h / 2 - origin.y) * normal.y;
    const shear = normal.y * .28 * Math.sin(Math.PI * progress);
    const point = (u, v) => {
      const source = u * normal.x + center;
      const shift = project(source) - source;
      return [u + shift * normal.x + (v - h / 2) * shear, v + shift * normal.y * vertical];
    };
    return slices.map((_, index) => {
      const start = index * step;
      const end = start + step;
      const [x0, y0] = point(start, 0);
      const [x1, y1] = point(end, 0);
      const [x2, y2] = point(start, h);
      const middle = (start + end) / 2 * normal.x + center;
      const theta = Math.max(0, Math.min(Math.PI, (middle - model.fold) / model.radius));
      const back = theta > Math.PI / 2;
      const transform = `matrix(${(x1 - x0) / step},${(y1 - y0) / step},${(x2 - x0) / h},${(y2 - y0) / h},${x0},${y0})`;
      return { transform, back: back ? 1 : 0, shadow: Math.sin(theta) ** 2 * .26 + (back ? .032 : 0) };
    });
  }
  function paint(model) {
    prepareTarget();
    geometry(model, turn.progress).forEach(({ transform, back, shadow }, index) => {
      const { slice, reverse, shade } = slices[index];
      slice.style.transform = transform;
      reverse.style.opacity = back;
      shade.style.opacity = shadow;
    });
  }
  paint.settle = (duration, frame) => {
    prepareTarget();
    const frames = Array.from({ length: 15 }, (_, index) => {
      const { model, progress } = frame(index / 14);
      return geometry(model, progress);
    });
    const options = { duration, fill: 'forwards' };
    return slices.flatMap(({ slice, reverse, shade }, index) => {
      const values = frames.map(state => state[index]);
      return [
        slice.animate(values.map(({ transform }) => ({ transform })), options),
        reverse.animate(values.map(({ back }) => ({ opacity: back })), options),
        shade.animate(values.map(({ shadow }) => ({ opacity: shadow })), options),
      ];
    });
  };
  return paint;
}
