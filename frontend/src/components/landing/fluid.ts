/**
 * A small GPU fluid simulation (stable fluids) for the landing page hero.
 *
 * The pointer stirs a velocity field; coloured dye is carried along by it and a
 * faint grid in the background is bent by the flow. It is built to stay cheap:
 * the simulation runs on a low-resolution grid, pauses when the hero is off
 * screen or the tab is hidden, and steps down, then switches itself off, if
 * the frame rate drops. startFluid() returns a function that stops it, or null
 * when the browser cannot run it (the page then keeps its static background).
 */

const SIM_RESOLUTION = 96; // grid cells along the short side for velocity and pressure
const DYE_RESOLUTION = 384; // cells along the short side for the visible dye
const PRESSURE_ITERATIONS = 12;
const VELOCITY_DISSIPATION = 0.6;
const DYE_DISSIPATION = 1.3;
const CURL_STRENGTH = 14;
const SPLAT_RADIUS = 0.0026;
const SPLAT_FORCE = 5200;
const MIN_FPS = 34;

// Brand colours for the dye, kept dim because splats add up.
const DYE_COLORS: [number, number, number][] = [
  [0.07, 0.17, 0.44],
  [0.22, 0.14, 0.5],
  [0.03, 0.3, 0.31],
  [0.11, 0.21, 0.5],
];

const VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPosition;
uniform vec2 texelSize;
out vec2 vUv; out vec2 vL; out vec2 vR; out vec2 vT; out vec2 vB;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  vL = vUv - vec2(texelSize.x, 0.0);
  vR = vUv + vec2(texelSize.x, 0.0);
  vT = vUv + vec2(0.0, texelSize.y);
  vB = vUv - vec2(0.0, texelSize.y);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const HEADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv; in vec2 vL; in vec2 vR; in vec2 vT; in vec2 vB;
out vec4 outColor;
`;

const SHADERS = {
  splat: `${HEADER}
uniform sampler2D uTarget; uniform float aspectRatio; uniform vec3 color; uniform vec2 point; uniform float radius;
void main() {
  vec2 p = vUv - point;
  p.x *= aspectRatio;
  vec3 splat = exp(-dot(p, p) / radius) * color;
  outColor = vec4(texture(uTarget, vUv).xyz + splat, 1.0);
}`,
  advection: `${HEADER}
uniform sampler2D uVelocity; uniform sampler2D uSource; uniform vec2 velocityTexel; uniform float dt; uniform float dissipation;
void main() {
  vec2 coord = vUv - dt * texture(uVelocity, vUv).xy * velocityTexel;
  outColor = texture(uSource, coord) / (1.0 + dissipation * dt);
}`,
  divergence: `${HEADER}
uniform sampler2D uVelocity;
void main() {
  float L = texture(uVelocity, vL).x; float R = texture(uVelocity, vR).x;
  float T = texture(uVelocity, vT).y; float B = texture(uVelocity, vB).y;
  vec2 C = texture(uVelocity, vUv).xy;
  if (vL.x < 0.0) { L = -C.x; } if (vR.x > 1.0) { R = -C.x; }
  if (vT.y > 1.0) { T = -C.y; } if (vB.y < 0.0) { B = -C.y; }
  outColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
}`,
  curl: `${HEADER}
uniform sampler2D uVelocity;
void main() {
  float L = texture(uVelocity, vL).y; float R = texture(uVelocity, vR).y;
  float T = texture(uVelocity, vT).x; float B = texture(uVelocity, vB).x;
  outColor = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
}`,
  vorticity: `${HEADER}
uniform sampler2D uVelocity; uniform sampler2D uCurl; uniform float curl; uniform float dt;
void main() {
  float L = texture(uCurl, vL).x; float R = texture(uCurl, vR).x;
  float T = texture(uCurl, vT).x; float B = texture(uCurl, vB).x;
  float C = texture(uCurl, vUv).x;
  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  force /= length(force) + 0.0001;
  force *= curl * C;
  force.y *= -1.0;
  vec2 velocity = texture(uVelocity, vUv).xy + force * dt;
  outColor = vec4(clamp(velocity, -1000.0, 1000.0), 0.0, 1.0);
}`,
  pressure: `${HEADER}
uniform sampler2D uPressure; uniform sampler2D uDivergence;
void main() {
  float L = texture(uPressure, vL).x; float R = texture(uPressure, vR).x;
  float T = texture(uPressure, vT).x; float B = texture(uPressure, vB).x;
  float divergence = texture(uDivergence, vUv).x;
  outColor = vec4((L + R + B + T - divergence) * 0.25, 0.0, 0.0, 1.0);
}`,
  gradient: `${HEADER}
uniform sampler2D uPressure; uniform sampler2D uVelocity;
void main() {
  float L = texture(uPressure, vL).x; float R = texture(uPressure, vR).x;
  float T = texture(uPressure, vT).x; float B = texture(uPressure, vB).x;
  vec2 velocity = texture(uVelocity, vUv).xy - vec2(R - L, T - B);
  outColor = vec4(velocity, 0.0, 1.0);
}`,
  scale: `${HEADER}
uniform sampler2D uTexture; uniform float value;
void main() { outColor = value * texture(uTexture, vUv); }`,
  display: `${HEADER}
uniform sampler2D uDye; uniform sampler2D uVelocity; uniform vec2 resolution; uniform float cell;
void main() {
  vec2 velocity = texture(uVelocity, vUv).xy;
  vec3 dye = texture(uDye, vUv).rgb;
  float glow = max(dye.r, max(dye.g, dye.b));

  // A fine grid that the flow pushes around, so the motion reads even where the dye is faint.
  vec2 warped = vUv * resolution - velocity * 0.035;
  vec2 grid = abs(fract(warped / cell) - 0.5);
  float line = smoothstep(0.5 - 1.2 / cell, 0.5, max(grid.x, grid.y));

  vec3 base = vec3(0.027, 0.035, 0.063);
  vec3 color = base + vec3(0.36, 0.5, 1.0) * line * (0.035 + glow * 0.5);
  color += dye;
  color = color / (1.0 + glow * 0.55); // keep bright overlaps from blowing out
  outColor = vec4(color, 1.0);
}`,
};

interface Target {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  width: number;
  height: number;
}

interface DoubleTarget {
  read: Target;
  write: Target;
  swap(): void;
}

type Uniforms = Record<string, WebGLUniformLocation | null>;

interface Program {
  program: WebGLProgram;
  uniforms: Uniforms;
}

export function startFluid(canvas: HTMLCanvasElement): (() => void) | null {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    depth: false,
    stencil: false,
    antialias: false,
    powerPreference: "low-power",
  });
  // Rendering into half-float textures is what the solver needs; without it, do not start.
  if (!gl || !(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"))) {
    return null;
  }

  const compile = (type: number, source: string): WebGLShader | null => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.warn("Fluid shader failed to compile:", gl.getShaderInfoLog(shader));
      return null;
    }
    return shader;
  };

  const vertexShader = compile(gl.VERTEX_SHADER, VERTEX);
  if (!vertexShader) return null;

  const link = (fragmentSource: string): Program | null => {
    const fragmentShader = compile(gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();
    if (!fragmentShader || !program) return null;
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn("Fluid program failed to link:", gl.getProgramInfoLog(program));
      return null;
    }
    const uniforms: Uniforms = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
    for (let index = 0; index < count; index++) {
      const name = gl.getActiveUniform(program, index)?.name;
      if (name) uniforms[name] = gl.getUniformLocation(program, name);
    }
    return { program, uniforms };
  };

  const programs = {} as Record<keyof typeof SHADERS, Program>;
  for (const key of Object.keys(SHADERS) as (keyof typeof SHADERS)[]) {
    const program = link(SHADERS[key]);
    if (!program) return null;
    programs[key] = program;
  }

  // One full-screen quad, reused by every pass.
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const createTarget = (width: number, height: number, internal: number, format: number, filter: number): Target | null => {
    const texture = gl.createTexture();
    const framebuffer = gl.createFramebuffer();
    if (!texture || !framebuffer) return null;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, gl.HALF_FLOAT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { texture, framebuffer, width, height };
  };

  const createDouble = (width: number, height: number, internal: number, format: number, filter: number): DoubleTarget | null => {
    const first = createTarget(width, height, internal, format, filter);
    const second = createTarget(width, height, internal, format, filter);
    if (!first || !second) return null;
    return {
      read: first,
      write: second,
      swap() {
        [this.read, this.write] = [this.write, this.read];
      },
    };
  };

  const gridSize = (resolution: number) => {
    const aspect = Math.max(canvas.width, canvas.height) / Math.max(1, Math.min(canvas.width, canvas.height));
    const long = Math.round(resolution * aspect);
    return canvas.width > canvas.height ? { width: long, height: resolution } : { width: resolution, height: long };
  };

  let velocity: DoubleTarget | null = null;
  let dye: DoubleTarget | null = null;
  let pressure: DoubleTarget | null = null;
  let divergence: Target | null = null;
  let curl: Target | null = null;
  let dyeResolution = DYE_RESOLUTION;

  const dispose = (target: Target | null) => {
    if (!target) return;
    gl.deleteTexture(target.texture);
    gl.deleteFramebuffer(target.framebuffer);
  };

  const disposeTargets = () => {
    for (const pair of [velocity, dye, pressure]) {
      dispose(pair?.read ?? null);
      dispose(pair?.write ?? null);
    }
    dispose(divergence);
    dispose(curl);
  };

  const allocate = (): boolean => {
    disposeTargets();
    const sim = gridSize(SIM_RESOLUTION);
    const ink = gridSize(dyeResolution);
    velocity = createDouble(sim.width, sim.height, gl.RG16F, gl.RG, gl.LINEAR);
    dye = createDouble(ink.width, ink.height, gl.RGBA16F, gl.RGBA, gl.LINEAR);
    pressure = createDouble(sim.width, sim.height, gl.R16F, gl.RED, gl.NEAREST);
    divergence = createTarget(sim.width, sim.height, gl.R16F, gl.RED, gl.NEAREST);
    curl = createTarget(sim.width, sim.height, gl.R16F, gl.RED, gl.NEAREST);
    return Boolean(velocity && dye && pressure && divergence && curl);
  };

  const resize = (): boolean => {
    // One canvas pixel per CSS pixel is plenty for a soft effect, whatever the screen density.
    const width = Math.max(2, Math.floor(canvas.clientWidth));
    const height = Math.max(2, Math.floor(canvas.clientHeight));
    if (canvas.width === width && canvas.height === height && velocity) return true;
    canvas.width = width;
    canvas.height = height;
    return allocate();
  };

  if (!resize()) {
    disposeTargets();
    return null;
  }

  const use = (program: Program, texel?: Target) => {
    gl.useProgram(program.program);
    if (texel && program.uniforms.texelSize) {
      gl.uniform2f(program.uniforms.texelSize, 1 / texel.width, 1 / texel.height);
    }
    return program.uniforms;
  };

  const bind = (unit: number, target: Target, location: WebGLUniformLocation | null) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    gl.uniform1i(location, unit);
  };

  const draw = (target: Target | null) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null);
    gl.viewport(0, 0, target ? target.width : canvas.width, target ? target.height : canvas.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  const splat = (x: number, y: number, dx: number, dy: number, color: [number, number, number]) => {
    if (!velocity || !dye) return;
    const uniforms = use(programs.splat);
    const aspect = canvas.width / canvas.height;
    gl.uniform1f(uniforms.aspectRatio, aspect);
    gl.uniform2f(uniforms.point, x, y);
    gl.uniform1f(uniforms.radius, SPLAT_RADIUS * (aspect > 1 ? aspect : 1));

    bind(0, velocity.read, uniforms.uTarget);
    gl.uniform3f(uniforms.color, dx, dy, 0);
    draw(velocity.write);
    velocity.swap();

    bind(0, dye.read, uniforms.uTarget);
    gl.uniform3f(uniforms.color, color[0], color[1], color[2]);
    draw(dye.write);
    dye.swap();
  };

  const step = (dt: number) => {
    if (!velocity || !dye || !pressure || !divergence || !curl) return;
    let uniforms = use(programs.curl, velocity.read);
    bind(0, velocity.read, uniforms.uVelocity);
    draw(curl);

    uniforms = use(programs.vorticity, velocity.read);
    bind(0, velocity.read, uniforms.uVelocity);
    bind(1, curl, uniforms.uCurl);
    gl.uniform1f(uniforms.curl, CURL_STRENGTH);
    gl.uniform1f(uniforms.dt, dt);
    draw(velocity.write);
    velocity.swap();

    uniforms = use(programs.divergence, velocity.read);
    bind(0, velocity.read, uniforms.uVelocity);
    draw(divergence);

    uniforms = use(programs.scale, pressure.read);
    bind(0, pressure.read, uniforms.uTexture);
    gl.uniform1f(uniforms.value, 0.8);
    draw(pressure.write);
    pressure.swap();

    uniforms = use(programs.pressure, velocity.read);
    bind(1, divergence, uniforms.uDivergence);
    for (let index = 0; index < PRESSURE_ITERATIONS; index++) {
      bind(0, pressure.read, uniforms.uPressure);
      draw(pressure.write);
      pressure.swap();
    }

    uniforms = use(programs.gradient, velocity.read);
    bind(0, pressure.read, uniforms.uPressure);
    bind(1, velocity.read, uniforms.uVelocity);
    draw(velocity.write);
    velocity.swap();

    uniforms = use(programs.advection, velocity.read);
    gl.uniform2f(uniforms.velocityTexel, 1 / velocity.read.width, 1 / velocity.read.height);
    gl.uniform1f(uniforms.dt, dt);
    bind(0, velocity.read, uniforms.uVelocity);
    bind(1, velocity.read, uniforms.uSource);
    gl.uniform1f(uniforms.dissipation, VELOCITY_DISSIPATION);
    draw(velocity.write);
    velocity.swap();

    bind(0, velocity.read, uniforms.uVelocity);
    bind(1, dye.read, uniforms.uSource);
    gl.uniform1f(uniforms.dissipation, DYE_DISSIPATION);
    draw(dye.write);
    dye.swap();
  };

  const render = () => {
    if (!velocity || !dye) return;
    const uniforms = use(programs.display, dye.read);
    bind(0, dye.read, uniforms.uDye);
    bind(1, velocity.read, uniforms.uVelocity);
    gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
    gl.uniform1f(uniforms.cell, 46);
    draw(null);
  };

  // ----- pointer input -------------------------------------------------------------

  const pointer = { x: 0, y: 0, known: false };
  const pending: { x: number; y: number; dx: number; dy: number }[] = [];
  let colorIndex = 0;
  let lastColorChange = 0;

  const onPointerMove = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = (event.clientX - rect.left) / rect.width;
    const y = 1 - (event.clientY - rect.top) / rect.height;
    const inside = x >= 0 && x <= 1 && y >= 0 && y <= 1;
    if (inside && pointer.known) {
      const aspect = rect.width / rect.height;
      const dx = (x - pointer.x) * (aspect < 1 ? aspect : 1) * SPLAT_FORCE;
      const dy = ((y - pointer.y) / (aspect > 1 ? aspect : 1)) * SPLAT_FORCE;
      if (Math.abs(dx) + Math.abs(dy) > 0.5 && pending.length < 8) pending.push({ x, y, dx, dy });
    }
    pointer.x = x;
    pointer.y = y;
    pointer.known = inside;
  };
  window.addEventListener("pointermove", onPointerMove, { passive: true });

  // A few gentle swirls so the hero is alive before anyone moves the pointer.
  const ambient = (count: number) => {
    for (let index = 0; index < count; index++) {
      const angle = Math.random() * Math.PI * 2;
      pending.push({
        x: 0.15 + Math.random() * 0.7,
        y: 0.25 + Math.random() * 0.55,
        dx: Math.cos(angle) * 520,
        dy: Math.sin(angle) * 520,
      });
    }
  };
  ambient(4);

  // ----- frame loop ----------------------------------------------------------------

  let running = true;
  let visible = true;
  let frame = 0;
  let lastTime = performance.now();
  let lastAmbient = lastTime;
  let slowFrames = 0;
  let measuredFrames = 0;
  let measuredTime = 0;
  let stopped = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    running = false;
    cancelAnimationFrame(frame);
    window.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("visibilitychange", onVisibility);
    observer.disconnect();
    resizeObserver.disconnect();
    disposeTargets();
  };

  const giveUp = () => {
    stop();
    canvas.style.opacity = "0"; // the static CSS background underneath takes over
  };

  const loop = (now: number) => {
    if (!running) return;
    frame = requestAnimationFrame(loop);
    const elapsed = now - lastTime;
    lastTime = now;

    // Watch the frame rate once things have settled; step the quality down before giving up.
    if (elapsed < 250) {
      measuredFrames++;
      measuredTime += elapsed;
      if (measuredFrames >= 90) {
        const fps = (measuredFrames * 1000) / measuredTime;
        measuredFrames = 0;
        measuredTime = 0;
        slowFrames = fps < MIN_FPS ? slowFrames + 1 : 0;
        if (slowFrames === 1 && dyeResolution > 192) {
          dyeResolution = 192;
          if (!allocate()) {
            giveUp();
            return;
          }
        } else if (slowFrames >= 3) {
          giveUp();
          return;
        }
      }
    }

    if (now - lastAmbient > 4200 && pending.length === 0) {
      lastAmbient = now;
      ambient(1);
    }
    if (now - lastColorChange > 900) {
      lastColorChange = now;
      colorIndex = (colorIndex + 1) % DYE_COLORS.length;
    }
    for (const item of pending.splice(0)) splat(item.x, item.y, item.dx, item.dy, DYE_COLORS[colorIndex]);

    step(Math.min(elapsed / 1000, 1 / 30));
    render();
  };

  const setRunning = () => {
    const shouldRun = visible && !document.hidden && !stopped;
    if (shouldRun && !running) {
      running = true;
      lastTime = performance.now();
      measuredFrames = 0;
      measuredTime = 0;
      frame = requestAnimationFrame(loop);
    } else if (!shouldRun && running) {
      running = false;
      cancelAnimationFrame(frame);
    }
  };

  const onVisibility = () => setRunning();
  document.addEventListener("visibilitychange", onVisibility);

  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    setRunning();
  });
  observer.observe(canvas);

  const resizeObserver = new ResizeObserver(() => {
    if (!stopped && !resize()) giveUp();
  });
  resizeObserver.observe(canvas);

  frame = requestAnimationFrame(loop);
  return stop;
}
