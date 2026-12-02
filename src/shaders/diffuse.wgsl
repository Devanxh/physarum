@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= P.width || gid.y >= P.height) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);

  var sum = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      sum += src[cellIndex(x + dx, y + dy)];
    }
  }
  let blurred = sum / 9.0;
  let orig = src[cellIndex(x, y)];

  var v = mix(orig, blurred, clamp(P.diffuse * P.dt, 0.0, 1.0));
  v = max(0.0, v - P.decay * P.dt);

  // Pointer: attract = lay down chemoattractant, repel = wipe the trail.
  if (P.mouseForce != 0.0) {
    let d = distance(vec2<f32>(f32(x) + 0.5, f32(y) + 0.5), vec2<f32>(P.mouseX, P.mouseY));
    if (d < P.mouseRadius) {
      if (P.mouseForce > 0.0) {
        v = min(1.0, v + 0.35 * (1.0 - d / P.mouseRadius));
      } else {
        v = 0.0;
      }
    }
  }

  dst[cellIndex(x, y)] = v;
}
