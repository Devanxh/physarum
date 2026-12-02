// WASM side of the Physarum sim: seeds agent state into linear memory.
// Agent layout (16 bytes, matches `struct Agent` in the WGSL): x, y, angle, pad (all f32).

let s: u32 = 0x9e3779b9;

// xorshift32 -> uniform f32 in [0, 1)
function next(): f32 {
  s ^= s << 13;
  s ^= s >>> 17;
  s ^= s << 5;
  return <f32>(s >>> 8) * <f32>(1.0 / 16777216.0);
}

export function allocAgents(count: i32): usize {
  return heap.alloc(<usize>count << 4);
}

export function freeAgents(ptr: usize): void {
  heap.free(ptr);
}

// mode 0: uniform random          1: disc, facing the centre (classic network-forming start)
// mode 2: ring, facing outward    3: tiny centre burst, facing outward
export function seedAgents(ptr: usize, count: i32, w: f32, h: f32, mode: i32, seed: u32): void {
  s = seed | 1;
  const TAU: f32 = Mathf.PI * 2.0;
  const cx: f32 = w * 0.5;
  const cy: f32 = h * 0.5;
  const radius: f32 = min(w, h) * 0.45;

  for (let i = 0; i < count; i++) {
    let x: f32 = 0.0;
    let y: f32 = 0.0;
    let a: f32 = 0.0;

    if (mode == 0) {
      x = next() * w;
      y = next() * h;
      a = next() * TAU;
    } else if (mode == 1) {
      const r: f32 = radius * Mathf.sqrt(next());
      const t: f32 = next() * TAU;
      x = cx + r * Mathf.cos(t);
      y = cy + r * Mathf.sin(t);
      a = Mathf.atan2(cy - y, cx - x);
    } else if (mode == 2) {
      const t: f32 = next() * TAU;
      const r: f32 = radius * (<f32>0.92 + <f32>0.08 * next());
      x = cx + r * Mathf.cos(t);
      y = cy + r * Mathf.sin(t);
      a = t;
    } else {
      const t: f32 = next() * TAU;
      const r: f32 = <f32>6.0 * Mathf.sqrt(next());
      x = cx + r * Mathf.cos(t);
      y = cy + r * Mathf.sin(t);
      a = t;
    }

    const o = ptr + (<usize>i << 4);
    store<f32>(o, x);
    store<f32>(o, y, 4);
    store<f32>(o, a, 8);
    store<f32>(o, 0.0, 12);
  }
}
