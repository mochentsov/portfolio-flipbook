const topology = [
  [[.16, .51, .79], [.1, .32, .59, .87], [.2, .43, .69, .88], [.13, .4, .75], [.28, .62, .86]],
  [[.12, .43, .76], [.18, .37, .65, .88], [.1, .28, .54, .77], [.21, .53, .83], [.38, .65, .88]],
];
const wires = [
  [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 2], [0, 2, 3], [1, 0, 0], [1, 1, 0], [1, 1, 1],
    [1, 2, 1], [1, 2, 2], [1, 3, 3], [2, 0, 0], [2, 0, 1], [2, 1, 1], [2, 2, 1], [2, 3, 2],
    [3, 0, 0], [3, 1, 0], [3, 1, 1], [3, 2, 1], [3, 2, 2]],
  [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 2], [0, 2, 3], [1, 0, 0], [1, 0, 1], [1, 1, 1],
    [1, 1, 2], [1, 2, 2], [1, 3, 2], [1, 3, 3], [2, 0, 0], [2, 1, 0], [2, 1, 1], [2, 2, 1],
    [2, 3, 2], [3, 0, 0], [3, 1, 0], [3, 1, 1], [3, 2, 1], [3, 2, 2]],
];
const routes = [[0, 0, 0, 0, 0], [1, 1, 1, 1, 1]];
const ease = value => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};
const between = (from, to, t) => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];

function buildGraph(width, height) {
  const compact = width < 600;
  const scale = Math.max(.68, Math.min(1.13, width / 1000));
  const directions = compact ? [[0, 1], [0, 1]] : [[1, 0], [-1, 0]];
  const graphs = topology.map((columns, side) => columns.map((rows, column) => rows.map((row, index) => {
    const center = side === 0 ? .221 : .779;
    const featured = index === routes[side][column];
    const main = featured && column >= 2;
    const direction = directions[side];
    const x = compact ? (side === 0 ? .027 + row * .126 : .973 - row * .126) : center + direction[0] * .374 * (column / 4 - .5);
    const y = compact ? .10 + column * .195 : .045 + row * .91;
    return {
      x: x * width, y: y * height,
      w: compact ? (main ? 23 : 15) : (main ? 48 : 36) * scale,
      h: compact ? (main ? 19 : 13) : (main ? 22 : 15) * scale,
      main, direction,
      start: .024 + column * .13 + side * .024 + index * .015,
      pulse: featured ? .34 + side * .032 + column * .135 : null,
    };
  })));
  const edges = graphs.flatMap((columns, side) => wires[side].map(([column, from, to], index) => {
    const a = columns[column][from];
    const d = columns[column + 1][to];
    const delay = column * .13 + .063 + side * .025 + index % 4 * .018;
    const [dx, dy] = directions[side];
    const start = [a.x + dx * a.w / 2, a.y + dy * a.h / 2];
    const end = [d.x - dx * d.w / 2, d.y - dy * d.h / 2];
    const gap = Math.max(6, ((end[0] - start[0]) * dx + (end[1] - start[1]) * dy) * .58);
    return {
      start, b: [start[0] + dx * gap, start[1] + dy * gap],
      c: [end[0] - dx * gap, end[1] - dy * gap], end, delay,
      main: a.main || d.main || index % 8 === 0,
      signal: from === routes[side][column] && to === routes[side][column + 1] ? a.pulse : null,
    };
  }));
  return { nodes: graphs.flat(2), edges, scale };
}

function dot(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function pointOnWire({ start, b, c, end }, t) {
  const s = 1 - t;
  return start.map((value, i) => s ** 3 * value + 3 * s ** 2 * t * b[i] + 3 * s * t ** 2 * c[i] + t ** 3 * end[i]);
}

function drawGraph(ctx, { nodes, edges, scale }, width, height, progress) {
  ctx.clearRect(0, 0, width, height);
  ctx.lineCap = 'round';
  for (const { start, b, c, end, delay, main } of edges) {
    const t = ease((progress - delay) / .21);
    if (t <= 0) continue;
    const first = between(start, b, t);
    const mid = between(b, c, t);
    const third = between(c, end, t);
    const control = between(first, mid, t);
    const head = between(control, between(mid, third, t), t);
    ctx.beginPath();
    ctx.moveTo(...start);
    ctx.bezierCurveTo(...first, ...control, ...head);
    ctx.lineWidth = (main ? 2.45 : 1.45) * scale;
    ctx.strokeStyle = main ? '#bd1c34' : '#cc304475';
    ctx.stroke();
    if (t < .996) {
      if (main) dot(ctx, ...head, 6 * scale, '#c8243625');
      dot(ctx, ...head, (main ? 3.2 : 2) * scale, '#bd1833');
    }
  }
  for (const edge of edges) {
    if (edge.signal === null) continue;
    const t = (progress - edge.signal) / .135;
    if (t <= 0 || t >= 1) continue;
    ctx.beginPath();
    ctx.moveTo(...pointOnWire(edge, Math.max(0, t - .27)));
    for (let i = 3; i >= 0; i--) ctx.lineTo(...pointOnWire(edge, Math.max(0, t - i * .06)));
    ctx.strokeStyle = '#e827477c';
    ctx.lineWidth = 6 * scale;
    ctx.stroke();
    const tip = pointOnWire(edge, t);
    dot(ctx, ...tip, 8 * scale, '#df143c33');
    dot(ctx, ...tip, 4 * scale, '#cf1739');
    dot(ctx, ...tip, 1.65 * scale, '#fff0f3');
  }
  for (const { x, y, w, h, start, main, direction, pulse } of nodes) {
    const opacity = ease((progress - start) / .09);
    if (!opacity) continue;
    ctx.globalAlpha = opacity;
    const [dx, dy] = direction;
    const ring = pulse === null ? -1 : (progress - pulse) / (main ? .115 : .08);
    if (ring >= 0 && ring < 1) {
      ctx.globalAlpha = opacity * (1 - ring) * .52;
      ctx.strokeStyle = '#db1d43';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(w, h) * .45 + ease(ring) * (main ? 15 : 8), 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = opacity;
    }
    ctx.fillStyle = main ? '#fbdde1' : '#fff8f8';
    ctx.strokeStyle = main ? '#ac1630' : '#c824369c';
    ctx.lineWidth = main ? 1.55 : 1;
    ctx.beginPath();
    const bounds = [x - w / 2, y - h / 2, w, h];
    if (ctx.roundRect) ctx.roundRect(...bounds, main ? 4 : 2);
    else ctx.rect(...bounds);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = main ? '#a31a36a0' : '#c8243677';
    ctx.fillRect(x - w * .26, y - 2, w * .52, 1.25);
    ctx.fillRect(x - w * .26, y + 2, w * .32, 1.25);
    for (const side of [-1, 1]) {
      dot(ctx, x + side * dx * w / 2, y + side * dy * h / 2, main ? 2.35 : 1.6, '#ba2238');
    }
  }
  ctx.globalAlpha = 1;
}

export function playIntroNetwork(canvas, duration, motion) {
  if (!motion) {
    canvas.hidden = true;
    return Promise.resolve();
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve();
  const started = performance.now();
  let graph;
  let width;
  let height;
  let frame;
  const resize = () => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const density = Math.min(devicePixelRatio || 1, 1.4);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    ctx.setTransform(density, 0, 0, density, 0, 0);
    graph = buildGraph(width, height);
  };
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  let lastFrame = 0;
  const render = now => {
    if (now - lastFrame >= 24) {
      drawGraph(ctx, graph, width, height, Math.min(1, (now - started) / duration));
      lastFrame = now;
    }
    frame = requestAnimationFrame(render);
  };
  frame = requestAnimationFrame(render);
  return new Promise(resolve => {
    setTimeout(() => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      drawGraph(ctx, graph, width, height, 1);
      resolve();
    }, duration);
  });
}
