# Physarum · WASM + WebGPU

Slime-mold (Physarum) simulation with 1M+ agents.

- **WASM (AssemblyScript)** – `assembly/index.ts` seeds agent positions/headings into linear memory.
- **WebGPU (WGSL)** – `src/shaders/`: agent step (sense → turn → move → deposit), diffuse + decay, render.
- **Host** – `src/main.ts` loads the WASM, copies agents to the GPU, runs the frame loop and UI.

```sh
npm install
npm run dev      # builds the wasm, then starts Vite
npm run build    # production build into dist/
```

Controls: drag = attract, shift/right-drag = repel, space = pause, `h` = hide UI.
Settings can be overridden by URL, e.g. `/?agents=2000000&deposit=2&decay=5&sensorAngle=22.5`.

Needs a browser with WebGPU (recent Chrome, Edge or Safari).
