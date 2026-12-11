const topology = [
  [[.17], [.11, .38, .71], [.23, .48, .82], [.26, .64], [.42]],
  [[.46, .71], [.2, .61], [.35, .76], [.18, .49, .81], [.53]],
];
const wires = [
  [[0, 0, 0], [1, 0, 0], [1, 0, 1], [1, 2, 1], [2, 0, 0], [2, 1, 0],
    [2, 1, 1], [2, 2, 1], [3, 0, 0], [3, 1, 0]],
  [[0, 0, 0], [0, 1, 1], [1, 0, 0], [1, 0, 1], [1, 1, 1],
    [2, 0, 0], [2, 0, 1], [2, 1, 2], [3, 0, 0], [3, 1, 0], [3, 2, 0]],
];
const ease = value => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};
const between = (from, to, t) => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];

function buildGraph(width, height) {
  const compact = width < 600;
  const graphs = topology.map((columns, side) => columns.map((rows, column) => rows.map((row, index) => {
    const center = side === 0 ? .205 : .795;
    const spread = compact ? .402 : .36;
    return {
      x: (center + spread * (column / 4 - .5)) * width,
      y: height * (.075 + row * .85),
      size: Math.max(6, Math.min(31, width * .024 + (index % 2) * 4)),
      start: .025 + (column ? .13 + column * .152 : side * .06),
    };
  })));
  const edges = graphs.flatMap((columns, side) => wires[side].map(([column, from, to], index) => {
    const a = columns[column][from];
    const d = columns[column + 1][to];
    const delay = column * .155 + .085 + side * .025 + index % 3 * .018;
    const start = [a.x + a.size / 2, a.y];
    const end = [d.x - d.size / 2, d.y];
    const gap = Math.max(4, (end[0] - start[0]) * .57);
    return { start, b: [start[0] + gap, start[1]], c: [end[0] - gap, end[1]], end, delay };
  }));
  return { nodes: graphs.flat(2), edges };
}

function drawGraph(ctx, graph, width, height, progress) {
  ctx.clearRect(0, 0, width, height);
  ctx.lineCap = 'round';
  for (const { start, b, c, end, delay } of graph.edges) {
    const t = ease((progress - delay) / .245);
    if (t <= 0) continue;
    const first = between(start, b, t);
    const mid = between(b, c, t);
    const third = between(c, end, t);
    const control = between(first, mid, t);
    const head = between(control, between(mid, third, t), t);
    ctx.beginPath();
    ctx.moveTo(...start);
    ctx.bezierCurveTo(...first, ...control, ...head);
    ctx.lineWidth = 1.35;
    ctx.strokeStyle = '#c82436a2';
    ctx.stroke();
    if (t < .996) {
      ctx.beginPath();
      ctx.arc(...head, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = '#bd1833';
      ctx.fill();
    }
  }
  for (const { x, y, size, start } of graph.nodes) {
    const opacity = ease((progress - start) / .09);
    if (!opacity) continue;
    ctx.globalAlpha = opacity;
    ctx.fillStyle = '#fff8f8';
    ctx.strokeStyle = '#c82436ab';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.rect(x - size / 2, y - 5, size, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#c82436';
    for (const socket of [x - size / 2, x + size / 2]) {
      ctx.beginPath();
      ctx.arc(socket, y, 1.6, 0, Math.PI * 2);
      ctx.fill();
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
