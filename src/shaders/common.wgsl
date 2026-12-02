struct Params {
  width: u32,
  height: u32,
  count: u32,
  frame: u32,
  sensorAngle: f32,
  sensorDist: f32,
  turnSpeed: f32,
  moveSpeed: f32,
  deposit: f32,
  diffuse: f32,
  decay: f32,
  dt: f32,
  mouseX: f32,
  mouseY: f32,
  mouseForce: f32,   // +1 attract, -1 repel, 0 off
  mouseRadius: f32,
  palette: u32,
  _a: u32,
  _b: u32,
  _c: u32,
}

@group(0) @binding(0) var<uniform> P: Params;

// Toroidal (wrap-around) index into the trail map.
fn cellIndex(x: i32, y: i32) -> u32 {
  let w = i32(P.width);
  let h = i32(P.height);
  let xx = ((x % w) + w) % w;
  let yy = ((y % h) + h) % h;
  return u32(yy * w + xx);
}
