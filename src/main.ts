import GUI from 'lil-gui';
import commonWGSL from './shaders/common.wgsl?raw';
import agentsWGSL from './shaders/agents.wgsl?raw';
import diffuseWGSL from './shaders/diffuse.wgsl?raw';
import renderWGSL from './shaders/render.wgsl?raw';

// ---------------------------------------------------------------- WASM ----

interface WasmExports {
  memory: WebAssembly.Memory;
  allocAgents(count: number): number;
  freeAgents(ptr: number): void;
  seedAgents(ptr: number, count: number, w: number, h: number, mode: number, seed: number): void;
}

async function loadWasm(): Promise<WasmExports> {
  const res = await fetch(`${import.meta.env.BASE_URL}physarum.wasm`);
  const bytes = await res.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {
    env: {
      abort(_msg: number, _file: number, line: number, col: number) {
        throw new Error(`wasm abort at ${line}:${col}`);
      },
    },
  });
  return instance.exports as unknown as WasmExports;
}

// ------------------------------------------------------------ Settings ----

const AGENT_COUNTS: Record<string, number> = {
  '250K': 250_000, '500K': 500_000, '1M': 1_000_000, '2M': 2_000_000, '4M': 4_000_000,
};
const SPAWN_MODES: Record<string, number> = {
  'Disc, inward': 1, 'Uniform random': 0, 'Ring, outward': 2, 'Centre burst': 3,
};
const PALETTES: Record<string, number> = { Bio: 0, Ember: 1, Ice: 2, Mono: 3, Violet: 4 };

const settings = {
  agents: AGENT_COUNTS['1M'],
  spawn: SPAWN_MODES['Disc, inward'],
  palette: PALETTES.Bio,
  stepsPerFrame: 1,
  sensorAngle: 30,   // degrees
  sensorDist: 30,    // px
  turnSpeed: 50,
  moveSpeed: 50,     // px / s
  deposit: 2,
  diffuse: 3,
  decay: 5,
  mouseRadius: 40,
  paused: false,
};

// Starting points, not tuned: tweak from here.
const PRESETS: Record<string, Partial<typeof settings>> = {
  Classic: { sensorAngle: 30, sensorDist: 30, turnSpeed: 50, moveSpeed: 50, deposit: 2, diffuse: 3, decay: 5 },
  'Fine mesh': { sensorAngle: 22.5, sensorDist: 9, turnSpeed: 45, moveSpeed: 60, deposit: 2, diffuse: 4, decay: 6 },
  Bubbles: { sensorAngle: 90, sensorDist: 12, turnSpeed: 60, moveSpeed: 60, deposit: 2, diffuse: 3, decay: 5 },
  'Long veins': { sensorAngle: 20, sensorDist: 45, turnSpeed: 30, moveSpeed: 80, deposit: 1.5, diffuse: 2, decay: 3 },
};

// Shareable tweaks: ?deposit=2&decay=4&agents=2000000 etc.
for (const [k, v] of new URLSearchParams(location.search)) {
  if (k in settings && Number.isFinite(Number(v))) (settings as Record<string, unknown>)[k] = Number(v);
}

// ----------------------------------------------------------------- Boot ----

const canvas = document.getElementById('canvas') as HTMLCanvasElement;
const hud = document.getElementById('hud')!;
const errorEl = document.getElementById('error')!;

function fail(msg: string): never {
  errorEl.style.display = 'grid';
  errorEl.textContent = msg;
  throw new Error(msg);
}

async function main() {
  if (!navigator.gpu) fail('WebGPU is not available in this browser. Try a recent Chrome, Edge or Safari.');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) fail('No suitable GPU adapter found.');
  const device = await adapter.requestDevice();
  device.addEventListener('uncapturederror', (e) => console.error('WebGPU error:', (e as GPUUncapturedErrorEvent).error.message));
  device.lost.then((info) => fail(`GPU device lost: ${info.message}`));

  const wasm = await loadWasm();

  const ctx = canvas.getContext('webgpu')!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });

  // ---- Pipelines (layouts inferred from the shaders) ----
  const mod = (code: string, label: string) => device.createShaderModule({ label, code: commonWGSL + code });
  const agentPipe = device.createComputePipeline({
    label: 'agents', layout: 'auto', compute: { module: mod(agentsWGSL, 'agents'), entryPoint: 'main' },
  });
  const diffusePipe = device.createComputePipeline({
    label: 'diffuse', layout: 'auto', compute: { module: mod(diffuseWGSL, 'diffuse'), entryPoint: 'main' },
  });
  const renderModule = mod(renderWGSL, 'render');
  const renderPipe = device.createRenderPipeline({
    label: 'render', layout: 'auto',
    vertex: { module: renderModule, entryPoint: 'vs' },
    fragment: { module: renderModule, entryPoint: 'fs', targets: [{ format }] },
    primitive: { topology: 'triangle-list' },
  });

  // ---- Per-resolution / per-agent-count resources ----
  const PARAM_BYTES = 80;
  const paramBuf = device.createBuffer({ size: PARAM_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const paramData = new ArrayBuffer(PARAM_BYTES);
  const pf = new Float32Array(paramData);
  const pu = new Uint32Array(paramData);

  let W = 0, H = 0, count = 0, frame = 0, cur = 0;
  let agentBuf: GPUBuffer | null = null;
  let trail: GPUBuffer[] = [];
  let agentBG: GPUBindGroup[] = [];
  let diffuseBG: GPUBindGroup[] = [];
  let renderBG: GPUBindGroup[] = [];
  let seedMs = 0;

  function simSize() {
    const scale = Math.min(1, 2048 / Math.max(window.innerWidth, window.innerHeight));
    return [Math.max(64, Math.floor(window.innerWidth * scale)), Math.max(64, Math.floor(window.innerHeight * scale))];
  }

  function rebuild() {
    agentBuf?.destroy();
    trail.forEach((b) => b.destroy());

    [W, H] = simSize();
    count = settings.agents;
    canvas.width = W;
    canvas.height = H;

    // WASM fills agent state in its linear memory; we copy it to the GPU once.
    const t0 = performance.now();
    const ptr = wasm.allocAgents(count);
    wasm.seedAgents(ptr, count, W, H, settings.spawn, (Math.random() * 2 ** 32) >>> 0);
    const view = new Float32Array(wasm.memory.buffer, ptr, count * 4); // view AFTER alloc: memory may have grown
    agentBuf = device.createBuffer({
      label: 'agents', size: count * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(agentBuf, 0, view);
    wasm.freeAgents(ptr);
    seedMs = performance.now() - t0;

    const trailSize = W * H * 4;
    trail = [0, 1].map((i) => device.createBuffer({ label: `trail${i}`, size: trailSize, usage: GPUBufferUsage.STORAGE }));

    const e = (binding: number, buffer: GPUBuffer): GPUBindGroupEntry => ({ binding, resource: { buffer } });
    agentBG = [0, 1].map((p) => device.createBindGroup({
      layout: agentPipe.getBindGroupLayout(0), entries: [e(0, paramBuf), e(1, agentBuf!), e(2, trail[p])],
    }));
    diffuseBG = [0, 1].map((p) => device.createBindGroup({
      layout: diffusePipe.getBindGroupLayout(0), entries: [e(0, paramBuf), e(1, trail[p]), e(2, trail[1 - p])],
    }));
    renderBG = [0, 1].map((p) => device.createBindGroup({
      layout: renderPipe.getBindGroupLayout(0), entries: [e(0, paramBuf), e(1, trail[p])],
    }));
    cur = 0;
  }

  // ---- Pointer: left = attract, right / shift = repel ----
  const mouse = { x: 0, y: 0, force: 0 };
  const toSim = (e: PointerEvent) => {
    mouse.x = (e.clientX / window.innerWidth) * W;
    mouse.y = (e.clientY / window.innerHeight) * H;
  };
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    mouse.force = e.button === 2 || e.shiftKey ? -1 : 1;
    toSim(e);
  });
  canvas.addEventListener('pointermove', (e) => { if (mouse.force !== 0) toSim(e); });
  const release = () => { mouse.force = 0; };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  // ---- Frame ----
  function writeParams() {
    pu[0] = W; pu[1] = H; pu[2] = count; pu[3] = frame;
    pf[4] = (settings.sensorAngle * Math.PI) / 180;
    pf[5] = settings.sensorDist;
    pf[6] = settings.turnSpeed;
    pf[7] = settings.moveSpeed;
    pf[8] = settings.deposit;
    pf[9] = settings.diffuse;
    pf[10] = settings.decay;
    pf[11] = 1 / 60;
    pf[12] = mouse.x; pf[13] = mouse.y; pf[14] = mouse.force; pf[15] = settings.mouseRadius;
    pu[16] = settings.palette;
    device.queue.writeBuffer(paramBuf, 0, paramData);
  }

  function simStep() {
    frame++;
    writeParams(); // queue-ordered, so each step gets its own frame counter / RNG stream
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(agentPipe);
    pass.setBindGroup(0, agentBG[cur]);
    pass.dispatchWorkgroups(Math.ceil(count / 256));
    pass.setPipeline(diffusePipe);
    pass.setBindGroup(0, diffuseBG[cur]);
    pass.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8));
    pass.end();
    device.queue.submit([enc.finish()]);
    cur = 1 - cur;
  }

  function draw() {
    writeParams();
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
    });
    pass.setPipeline(renderPipe);
    pass.setBindGroup(0, renderBG[cur]);
    pass.draw(3);
    pass.end();
    device.queue.submit([enc.finish()]);
  }

  let fps = 0, last = performance.now();
  function loop(now: number) {
    const dtms = now - last; last = now;
    if (dtms > 0) fps = fps * 0.95 + (1000 / dtms) * 0.05;
    if (!settings.paused) for (let i = 0; i < settings.stepsPerFrame; i++) simStep();
    draw();
    hud.textContent =
      `${fps.toFixed(0)} fps · ${count.toLocaleString()} agents · ${W}×${H}\n` +
      `wasm seeded agents in ${seedMs.toFixed(1)} ms\n` +
      `drag: attract · shift/right-drag: repel · space: pause · h: hide UI`;
    requestAnimationFrame(loop);
  }

  // ---- UI ----
  const gui = new GUI({ title: 'Physarum' });
  gui.add(settings, 'agents', AGENT_COUNTS).name('agents').onFinishChange(rebuild);
  gui.add(settings, 'spawn', SPAWN_MODES).name('spawn pattern').onChange(rebuild);
  gui.add({ reseed: rebuild }, 'reseed').name('↻ reseed');
  gui.add(settings, 'palette', PALETTES).name('palette');
  gui.add({ preset: 'Classic' }, 'preset', Object.keys(PRESETS)).name('preset').onChange((name: string) => {
    Object.assign(settings, PRESETS[name]);
    gui.controllers.forEach((c) => c.updateDisplay());
  });
  const sim = gui.addFolder('Agent behaviour');
  sim.add(settings, 'sensorAngle', 5, 120, 0.5).name('sensor angle °');
  sim.add(settings, 'sensorDist', 2, 80, 0.5).name('sensor distance');
  sim.add(settings, 'turnSpeed', 1, 120, 0.5).name('turn speed');
  sim.add(settings, 'moveSpeed', 5, 200, 1).name('move speed');
  sim.add(settings, 'deposit', 0.5, 20, 0.1).name('deposit');
  const env = gui.addFolder('Trail map');
  env.add(settings, 'diffuse', 0, 10, 0.1).name('diffuse');
  env.add(settings, 'decay', 0, 10, 0.05).name('decay');
  gui.add(settings, 'stepsPerFrame', 1, 4, 1).name('steps / frame');
  gui.add(settings, 'mouseRadius', 10, 150, 1).name('pointer radius');

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') { settings.paused = !settings.paused; e.preventDefault(); }
    if (e.key === 'h') gui.show(gui._hidden);
  });
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(rebuild, 150);
  });

  rebuild();
  requestAnimationFrame(loop);
}

main().catch((e) => { console.error(e); if (errorEl.style.display !== 'grid') fail(String(e)); });
