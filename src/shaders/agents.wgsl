struct Agent {
  pos: vec2<f32>,
  angle: f32,
  _pad: f32,
}

@group(0) @binding(1) var<storage, read_write> agents: array<Agent>;
@group(0) @binding(2) var<storage, read_write> trail: array<f32>;

fn hash(s: u32) -> u32 {
  let state = s * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

fn rand01(h: u32) -> f32 {
  return f32(h) / 4294967295.0;
}

// Sum of a 3x3 patch of the trail map centred on the sensor position.
fn sense(pos: vec2<f32>, angle: f32, offset: f32) -> f32 {
  let a = angle + offset;
  let c = pos + vec2<f32>(cos(a), sin(a)) * P.sensorDist;
  let cx = i32(floor(c.x));
  let cy = i32(floor(c.y));
  var sum = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      sum += trail[cellIndex(cx + dx, cy + dy)];
    }
  }
  return sum;
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let id = gid.x;
  if (id >= P.count) { return; }

  var pos = agents[id].pos;
  var angle = agents[id].angle;

  let h1 = hash(id + P.frame * 2654435769u);
  let h2 = hash(h1);
  let r1 = rand01(h1);
  let r2 = rand01(h2);

  // Sense ahead, left, right
  let wF = sense(pos, angle, 0.0);
  let wL = sense(pos, angle, P.sensorAngle);
  let wR = sense(pos, angle, -P.sensorAngle);

  let turn = P.turnSpeed * P.dt;
  if (wF > wL && wF > wR) {
    // keep going straight
  } else if (wF < wL && wF < wR) {
    angle += (r1 - 0.5) * 2.0 * turn;
  } else if (wR > wL) {
    angle -= r2 * turn;
  } else if (wL > wR) {
    angle += r2 * turn;
  }

  // Move and wrap
  pos += vec2<f32>(cos(angle), sin(angle)) * P.moveSpeed * P.dt;
  let size = vec2<f32>(f32(P.width), f32(P.height));
  pos = pos - floor(pos / size) * size;

  // Deposit
  let idx = cellIndex(i32(pos.x), i32(pos.y));
  trail[idx] = min(1.0, trail[idx] + P.deposit * P.dt);

  agents[id].pos = pos;
  agents[id].angle = angle;
}
