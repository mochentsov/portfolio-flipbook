const vertex = `
attribute vec2 a_uv;
uniform vec4 u_rect;
uniform vec2 u_stage;
uniform vec2 u_normal;
uniform mediump vec4 u_fold;
uniform float u_vertical;
uniform bool u_sheet;
varying mediump vec2 v_uv;
varying mediump float v_theta;

void main() {
  vec2 point = a_uv * u_rect.zw;
  float z = 0.0;
  v_theta = 0.0;
  if (u_sheet) {
    float s = dot(point - vec2(0.0, u_fold.w), u_normal);
    float distance = max(0.0, s - u_fold.x);
    float radius = u_fold.y;
    float pi = 3.14159265;
    v_theta = min(pi, distance / radius);
    float mapped = sin(v_theta) * radius - max(0.0, distance - pi * radius);
    vec2 shift = (mapped - distance) * u_normal;
    point += vec2(shift.x, shift.y * u_vertical);
    point.x *= u_fold.z;
    z = (1.0 - cos(v_theta)) * 0.15;
  }
  vec2 viewport = (u_rect.xy + point) / u_stage;
  gl_Position = vec4(viewport.x * 2.0 - 1.0, 1.0 - viewport.y * 2.0, -z, 1.0);
  v_uv = a_uv;
}`;

const fragment = `
precision mediump float;
uniform sampler2D u_front;
uniform sampler2D u_back;
uniform bool u_sheet;
uniform bool u_hasBack;
uniform mediump vec4 u_fold;
varying mediump vec2 v_uv;
varying mediump float v_theta;

void main() {
  vec2 uv = v_uv;
  if (!u_sheet) {
    gl_FragColor = texture2D(u_front, uv);
    return;
  }
  bool back = v_theta > 1.570796;
  if ((u_fold.z < 0.0) != back) uv.x = 1.0 - uv.x;
  vec3 color = back
    ? (u_hasBack ? texture2D(u_back, uv).rgb : vec3(1.0, .994, .98))
    : texture2D(u_front, uv).rgb;
  float shadow = pow(sin(v_theta), 2.0) * (back ? .26 : .18);
  float highlight = exp(-pow(v_theta - 2.34, 2.0) * 7.0) * .22;
  color = mix(color, vec3(.16, .12, .09), shadow);
  color = mix(color, vec3(1.0, .985, .955), highlight);
  if (back) color *= .981;
  gl_FragColor = vec4(color, 1.0);
}`;

function createProgram(gl) {
  const shaders = [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].map(([type, source]) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  });
  const program = gl.createProgram();
  for (const shader of shaders) gl.attachShader(program, shader);
  gl.linkProgram(program);
  for (const shader of shaders) gl.deleteShader(shader);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  gl.deleteProgram(program);
  return null;
}

export function createGpuCurl(canvas) {
  const gl = canvas.getContext('webgl', {
    alpha: true, antialias: true, failIfMajorPerformanceCaveat: true,
  });
  if (!gl) return null;
  const program = createProgram(gl);
  if (!program) return null;
  gl.useProgram(program);
  const position = gl.getAttribLocation(program, 'a_uv');
  gl.enableVertexAttribArray(position);
  const loc = Object.fromEntries(['rect', 'stage', 'normal', 'fold', 'vertical', 'sheet', 'hasBack', 'front', 'back']
    .map(name => [name, gl.getUniformLocation(program, 'u_' + name)]));
  gl.uniform1i(loc.front, 0);
  gl.uniform1i(loc.back, 1);
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const grid = gl.createBuffer();
  const vertices = [];
  const columns = 64;
  const rows = 24;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column <= columns; column++) {
      vertices.push(column / columns, row / rows, column / columns, (row + 1) / rows);
    }
    if (row < rows - 1) vertices.push(1, (row + 1) / rows, 0, (row + 1) / rows);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, grid);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
  const textures = new Map();
  function bind(image, unit) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    let texture = textures.get(image);
    if (!texture) {
      texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      textures.delete(image);
    }
    textures.set(image, texture);
    if (textures.size > 6) {
      const [old, handle] = textures.entries().next().value;
      gl.deleteTexture(handle);
      textures.delete(old);
    }
  }
  function flat(page) {
    if (!page?.image) return;
    bind(page.image, 0);
    gl.uniform4f(loc.rect, page.x, page.y, page.w, page.h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  return (turn, model) => {
    if (gl.isContextLost()) return false;
    const { width, height } = turn.surface;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform2f(loc.stage, width, height);
    gl.disable(gl.DEPTH_TEST);
    gl.uniform1i(loc.sheet, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    bind(turn.source.image, 1);
    flat(turn.hold);
    flat(turn.underneath?.[turn.under]);
    const { x, y, w, h, image } = turn.source;
    const reverse = turn.underneath?.[turn.back]?.image;
    bind(image, 0);
    bind(reverse || image, 1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.uniform1i(loc.sheet, 1);
    gl.uniform1i(loc.hasBack, Boolean(reverse));
    gl.uniform4f(loc.rect, turn.direction > 0 ? x : x + w, y, w, h);
    gl.uniform2f(loc.normal, model.normal.x, model.normal.y);
    gl.uniform1f(loc.vertical, model.vertical);
    gl.uniform4f(loc.fold, model.fold, model.radius, turn.direction, turn.anchor * h);
    gl.bindBuffer(gl.ARRAY_BUFFER, grid);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, vertices.length / 2);
    return true;
  };
}
