@group(0) @binding(1) var<storage, read> trail: array<f32>;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(p[i], 0.0, 1.0);
}

fn ramp(t: f32, c0: vec3<f32>, c1: vec3<f32>, c2: vec3<f32>, c3: vec3<f32>) -> vec3<f32> {
  let x = clamp(t, 0.0, 1.0) * 3.0;
  if (x < 1.0) { return mix(c0, c1, x); }
  if (x < 2.0) { return mix(c1, c2, x - 1.0); }
  return mix(c2, c3, x - 2.0);
}

fn palette(t: f32) -> vec3<f32> {
  switch (P.palette) {
    case 1u: { // Ember
      return ramp(t, vec3(0.0, 0.0, 0.0), vec3(0.35, 0.02, 0.05), vec3(0.95, 0.40, 0.05), vec3(1.0, 0.95, 0.70));
    }
    case 2u: { // Ice
      return ramp(t, vec3(0.0, 0.0, 0.05), vec3(0.05, 0.15, 0.50), vec3(0.20, 0.70, 0.95), vec3(0.95, 1.0, 1.0));
    }
    case 3u: { // Mono
      return vec3(t);
    }
    case 4u: { // Violet
      return ramp(t, vec3(0.02, 0.0, 0.05), vec3(0.30, 0.05, 0.50), vec3(0.95, 0.30, 0.70), vec3(1.0, 0.90, 0.85));
    }
    default: { // Bio
      return ramp(t, vec3(0.0, 0.0, 0.02), vec3(0.0, 0.25, 0.22), vec3(0.35, 0.85, 0.35), vec3(0.95, 1.0, 0.70));
    }
  }
}

@fragment
fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let x = min(u32(pos.x), P.width - 1u);
  let y = min(u32(pos.y), P.height - 1u);
  let v = trail[y * P.width + x];
  return vec4<f32>(palette(pow(clamp(v, 0.0, 1.0), 0.75)), 1.0);
}
