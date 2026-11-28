// GOBBLE DASH — A Turkey's Great Escape
// Original 2D canvas game: a turkey flees the farm on Thanksgiving morning,
// chased by the farmer, dodging ovens, carving knives, fences and hay bales.
// All art is drawn in code; all sounds are WebAudio synthesis. No assets.
'use strict';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = 960, H = 540;
const GROUND_Y = 470;
const GOAL_M = 1500;

// ---------------------------------------------------------------- state
const Game = {
  state: 'title', // title | playing | paused | caught | escaped
  score: 0,
  distance: 0,
  lives: 3,
  speed: 340,          // px/s of world scroll
  farmerGap: 85,       // px: how far behind the turkey the farmer is (0 = caught)
  time: 0,
  shake: 0,
  flash: 0,
  nearMissText: null,
  best: 0,
};

const turkey = {
  x: 170, y: GROUND_Y, vy: 0, w: 64, h: 52,
  jumps: 0, runPhase: 0, invuln: 0, flapping: 0,
};

let obstacles = [];   // {x, kind, w, h, y, passed, scored}
let pickups = [];     // {x, y, kind, taken, bob}
let particles = [];   // {x, y, vx, vy, life, color, size, kind}
let leaves = [];      // ambient falling leaves
let clouds = [];
let spawnTimer = 0;
let pickupTimer = 0;
let gobbleTimer = 0;

// ---------------------------------------------------------------- audio
let audioCtx = null;
function audio() {
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { audioCtx = null; }
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}
function tone(freq, dur, type, vol, slideTo) {
  const ac = audio();
  if (!ac) return;
  const t = ac.currentTime;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type || 'square';
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
  g.gain.setValueAtTime(vol || 0.12, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(ac.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}
function gobbleSound() {
  // A turkey gobble: rapid pitch-wobbling sawtooth bursts.
  const ac = audio();
  if (!ac) return;
  const t0 = ac.currentTime;
  for (let i = 0; i < 5; i++) {
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = 'sawtooth';
    const f = 420 - i * 45;
    o.frequency.setValueAtTime(f, t0 + i * 0.07);
    o.frequency.exponentialRampToValueAtTime(f * 0.55, t0 + i * 0.07 + 0.06);
    g.gain.setValueAtTime(0.10, t0 + i * 0.07);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + i * 0.07 + 0.07);
    o.connect(g).connect(ac.destination);
    o.start(t0 + i * 0.07);
    o.stop(t0 + i * 0.07 + 0.08);
  }
}
function pickupSound() { tone(880, 0.09, 'sine', 0.14, 1320); setTimeout(() => tone(1320, 0.12, 'sine', 0.10, 1760), 70); }
function hitSound() { tone(160, 0.25, 'sawtooth', 0.18, 55); tone(70, 0.3, 'triangle', 0.2, 40); }
function alarmSound() { tone(520, 0.12, 'square', 0.08, 700); setTimeout(() => tone(700, 0.12, 'square', 0.08, 520), 130); }
function winSound() {
  const notes = [523, 659, 784, 1047, 1319];
  notes.forEach((n, i) => setTimeout(() => tone(n, 0.28, 'triangle', 0.14), i * 130));
}
function loseSound() {
  const notes = [392, 370, 349, 311];
  notes.forEach((n, i) => setTimeout(() => tone(n, 0.35, 'sawtooth', 0.10), i * 180));
}

// ---------------------------------------------------------------- helpers
function rand(a, b) { return a + Math.random() * (b - a); }
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function overlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
function turkeyBox() {
  return { x: turkey.x - 26, y: turkey.y - turkey.h + 6, w: 56, h: turkey.h - 6 };
}

// ---------------------------------------------------------------- spawning
const OBSTACLE_KINDS = ['hay', 'fence', 'oven', 'knife'];
function spawnObstacle() {
  const kind = OBSTACLE_KINDS[Math.floor(Math.random() * OBSTACLE_KINDS.length)];
  const x = W + rand(40, 200);
  if (kind === 'hay') obstacles.push({ x, kind, w: 58, h: 44, y: GROUND_Y - 44, passed: false, scored: false });
  else if (kind === 'fence') obstacles.push({ x, kind, w: 26, h: 78, y: GROUND_Y - 78, passed: false, scored: false });
  else if (kind === 'oven') obstacles.push({ x, kind, w: 92, h: 96, y: GROUND_Y - 96, passed: false, scored: false });
  else obstacles.push({ x, kind, w: 34, h: 120, y: GROUND_Y - 120, passed: false, scored: false, sway: rand(0, 6) });
}
function spawnPickup() {
  const kind = Math.random() < 0.72 ? 'corn' : 'feather';
  const y = kind === 'corn' ? GROUND_Y - rand(60, 130) : GROUND_Y - rand(150, 210);
  pickups.push({ x: W + rand(0, 120), y, kind, taken: false, bob: rand(0, 6) });
}
function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    particles.push({ x, y, vx: rand(-160, 160), vy: rand(-220, -20), life: rand(0.4, 0.9), max: 0.9, color, size: rand(3, 7), kind: 'dot' });
  }
}
function initAmbient() {
  leaves = [];
  for (let i = 0; i < 26; i++) leaves.push({ x: rand(0, W), y: rand(0, H), vy: rand(18, 46), sway: rand(0, 6), size: rand(5, 10), color: ['#d2691e', '#c0392b', '#e67e22', '#f1c40f'][i % 4] });
  clouds = [];
  for (let i = 0; i < 5; i++) clouds.push({ x: rand(0, W), y: rand(30, 130), s: rand(0.7, 1.4), v: rand(6, 14) });
}

// ---------------------------------------------------------------- game flow
function startGame() {
  Game.state = 'playing';
  Game.score = 0;
  Game.distance = 0;
  Game.lives = 3;
  Game.speed = 340;
  Game.farmerGap = 85;
  Game.time = 0;
  Game.shake = 0;
  Game.flash = 0;
  Game.nearMissText = null;
  turkey.y = GROUND_Y;
  turkey.vy = 0;
  turkey.jumps = 0;
  turkey.invuln = 0;
  obstacles = [];
  pickups = [];
  particles = [];
  spawnTimer = 0.7;
  pickupTimer = 0.4;
  gobbleTimer = 2.5;
  gobbleSound();
}
function endGame(kind) {
  if (Game.state !== 'playing') return;
  Game.state = kind; // 'caught' | 'escaped'
  Game.best = Math.max(Game.best, Math.floor(Game.score));
  if (kind === 'escaped') winSound(); else loseSound();
}
function hitObstacle(ob) {
  if (turkey.invuln > 0) return;
  Game.lives--;
  Game.farmerGap = Math.max(0, Game.farmerGap - 55);
  turkey.invuln = 1.6;
  Game.shake = 12;
  Game.flash = 0.35;
  hitSound();
  burst(turkey.x, turkey.y - 30, '#e74c3c', 16);
  burst(turkey.x, turkey.y - 30, '#f5d76e', 10);
  if (Game.lives <= 0 || Game.farmerGap <= 0) endGame('caught');
}
function jump() {
  if (Game.state !== 'playing') return;
  if (turkey.jumps < 2) {
    turkey.vy = turkey.jumps === 0 ? -730 : -600;
    turkey.jumps++;
    turkey.flapping = 0.25;
    tone(300, 0.08, 'sine', 0.06, 520);
  }
}

// ---------------------------------------------------------------- update
function update(dt) {
  Game.time += dt;
  // Ambient always drifts, even on the title screen.
  for (const l of leaves) {
    l.y += l.vy * dt;
    l.x += Math.sin(Game.time * 1.5 + l.sway) * 22 * dt;
    if (l.y > H + 12) { l.y = -12; l.x = rand(0, W); }
  }
  for (const c of clouds) {
    c.x += c.v * dt;
    if (c.x > W + 120) { c.x = -120; c.y = rand(30, 130); }
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 420 * dt;
    if (p.life <= 0) particles.splice(i, 1);
  }
  if (Game.shake > 0) Game.shake = Math.max(0, Game.shake - dt * 30);
  if (Game.flash > 0) Game.flash = Math.max(0, Game.flash - dt);
  if (turkey.invuln > 0) turkey.invuln -= dt;
  if (turkey.flapping > 0) turkey.flapping -= dt;
  if (Game.nearMissText) {
    Game.nearMissText.life -= dt;
    if (Game.nearMissText.life <= 0) Game.nearMissText = null;
  }
  if (Game.state !== 'playing') return;

  // Speed and distance.
  Game.speed = Math.min(620, 340 + Game.distance * 0.09);
  Game.distance += (Game.speed * dt) / 34; // ~34 px = 1 m
  Game.score += dt * 2;

  // Turkey physics.
  turkey.vy += 1650 * dt;
  turkey.y += turkey.vy * dt;
  turkey.runPhase += dt * (turkey.y >= GROUND_Y ? 14 : 6);
  if (turkey.y >= GROUND_Y) {
    turkey.y = GROUND_Y;
    turkey.vy = 0;
    turkey.jumps = 0;
  }

  // The farmer gains when you stumble, loses ground when you eat corn.
  Game.farmerGap = clamp(Game.farmerGap + dt * 2.2, 0, 150);
  if (Game.farmerGap < 45 && Math.random() < dt * 0.7) alarmSound();

  // Spawning.
  spawnTimer -= dt;
  if (spawnTimer <= 0) {
    spawnObstacle();
    spawnTimer = rand(1.0, 1.6) * (340 / Game.speed);
  }
  pickupTimer -= dt;
  if (pickupTimer <= 0) {
    spawnPickup();
    pickupTimer = rand(0.9, 1.8);
  }
  gobbleTimer -= dt;
  if (gobbleTimer <= 0) { gobbleSound(); gobbleTimer = rand(6, 11); }

  // Obstacles.
  const tb = turkeyBox();
  for (let i = obstacles.length - 1; i >= 0; i--) {
    const ob = obstacles[i];
    ob.x -= Game.speed * dt;
    if (ob.kind === 'knife') ob.y = GROUND_Y - 120 + Math.sin(Game.time * 4 + ob.sway) * 8;
    if (!ob.passed && ob.x + ob.w < turkey.x - 30) {
      ob.passed = true;
      // Near miss: cleared an obstacle while low over it.
      if (turkey.y > GROUND_Y - 150) {
        Game.score += 5;
        Game.nearMissText = { text: 'NEAR MISS! +5', life: 0.9, x: W / 2, y: 110 };
        tone(1200, 0.08, 'sine', 0.08, 1600);
      }
    }
    if (!ob.scored && overlap(tb, { x: ob.x + 4, y: ob.y + 4, w: ob.w - 8, h: ob.h - 4 })) {
      ob.scored = true;
      hitObstacle(ob);
    }
    if (ob.x + ob.w < -40) obstacles.splice(i, 1);
  }

  // Pickups.
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i];
    p.x -= Game.speed * dt;
    p.bob += dt * 4;
    const py = p.y + Math.sin(p.bob) * 5;
    if (!p.taken && overlap(tb, { x: p.x - 18, y: py - 18, w: 36, h: 36 })) {
      p.taken = true;
      if (p.kind === 'corn') {
        Game.score += 10;
        Game.farmerGap = clamp(Game.farmerGap + 14, 0, 150);
        burst(p.x, py, '#f1c40f', 10);
      } else {
        Game.score += 25;
        Game.farmerGap = clamp(Game.farmerGap + 22, 0, 150);
        burst(p.x, py, '#ffffff', 12);
      }
      pickupSound();
    }
    if (p.x < -40) pickups.splice(i, 1);
  }

  // Escape!
  if (Game.distance >= GOAL_M) endGame('escaped');
}

// ---------------------------------------------------------------- drawing
function drawBackground() {
  // Autumn sky.
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#7ec8e3');
  sky.addColorStop(0.55, '#fde8c8');
  sky.addColorStop(1, '#f9c784');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  // Sun.
  ctx.fillStyle = '#ffd94d';
  ctx.beginPath(); ctx.arc(830, 78, 38, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255, 217, 77, 0.35)';
  ctx.beginPath(); ctx.arc(830, 78, 56, 0, Math.PI * 2); ctx.fill();
  // Clouds.
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  for (const c of clouds) {
    ctx.beginPath();
    ctx.arc(c.x, c.y, 22 * c.s, 0, Math.PI * 2);
    ctx.arc(c.x + 24 * c.s, c.y + 4 * c.s, 17 * c.s, 0, Math.PI * 2);
    ctx.arc(c.x - 24 * c.s, c.y + 5 * c.s, 15 * c.s, 0, Math.PI * 2);
    ctx.fill();
  }
  // Distant hills + barn.
  ctx.fillStyle = '#a8c686';
  ctx.beginPath();
  ctx.moveTo(0, GROUND_Y - 40);
  ctx.quadraticCurveTo(240, GROUND_Y - 130, 480, GROUND_Y - 55);
  ctx.quadraticCurveTo(720, GROUND_Y - 110, 960, GROUND_Y - 45);
  ctx.lineTo(960, GROUND_Y);
  ctx.lineTo(0, GROUND_Y);
  ctx.fill();
  drawBarn(700, GROUND_Y - 118);
  drawTree(90, GROUND_Y - 8, 1.1);
  drawTree(350, GROUND_Y - 4, 0.85);
  // Ground.
  ctx.fillStyle = '#8a5a2b';
  ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);
  ctx.fillStyle = '#c98f4e';
  ctx.fillRect(0, GROUND_Y, W, 10);
  ctx.fillStyle = '#7a4a22';
  for (let x = 0; x < W; x += 46) {
    const off = (Game.time * Game.speed * 0.6 + x) % 46;
    ctx.fillRect(x - off, GROUND_Y + 26, 22, 4);
  }
  // Fence posts scrolling by.
  ctx.fillStyle = '#6b4226';
  const spacing = 130;
  const shift = (Game.time * Game.speed) % spacing;
  for (let x = -shift; x < W; x += spacing) {
    ctx.fillRect(x, GROUND_Y - 46, 8, 46);
    ctx.fillRect(x - 4, GROUND_Y - 46, 16, 6);
  }
  ctx.fillStyle = '#8a5a2b';
  ctx.fillRect(0, GROUND_Y - 34, W, 5);
  // Falling leaves.
  for (const l of leaves) {
    ctx.save();
    ctx.translate(l.x, l.y);
    ctx.rotate(Math.sin(Game.time * 2 + l.sway) * 0.8);
    ctx.fillStyle = l.color;
    ctx.beginPath();
    ctx.ellipse(0, 0, l.size, l.size * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // Pumpkins near the ground.
  drawPumpkin(560, GROUND_Y - 6);
  drawPumpkin(120, GROUND_Y - 4);
}
function drawBarn(x, y) {
  ctx.fillStyle = '#b03a2e';
  ctx.fillRect(x, y, 130, 78);
  ctx.fillStyle = '#7e2a20';
  ctx.beginPath();
  ctx.moveTo(x - 8, y);
  ctx.lineTo(x + 65, y - 42);
  ctx.lineTo(x + 138, y);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#f5e6c8';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x + 65, y + 78); ctx.lineTo(x + 65, y + 18);
  ctx.moveTo(x + 35, y + 48); ctx.lineTo(x + 95, y + 48);
  ctx.stroke();
  ctx.fillStyle = '#f5e6c8';
  ctx.fillRect(x + 14, y + 14, 20, 18);
  ctx.fillRect(x + 96, y + 14, 20, 18);
}
function drawTree(x, baseY, s) {
  ctx.fillStyle = '#6b4226';
  ctx.fillRect(x - 6 * s, baseY - 70 * s, 12 * s, 70 * s);
  ctx.fillStyle = '#c0392b';
  ctx.beginPath(); ctx.arc(x, baseY - 84 * s, 34 * s, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e67e22';
  ctx.beginPath(); ctx.arc(x - 24 * s, baseY - 66 * s, 22 * s, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x + 24 * s, baseY - 66 * s, 22 * s, 0, Math.PI * 2); ctx.fill();
}
function drawPumpkin(x, y) {
  ctx.fillStyle = '#e67e22';
  ctx.beginPath(); ctx.ellipse(x, y, 20, 14, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#d35400';
  ctx.beginPath(); ctx.ellipse(x - 7, y, 7, 13, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(x + 7, y, 7, 13, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#27ae60';
  ctx.fillRect(x - 2, y - 20, 4, 8);
}

// ---------------------------------------------------------------- actors
function drawTurkey(x, y, scale, phase, flap) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const legSwing = Math.sin(phase) * 10;
  const airborne = y < GROUND_Y - 2;
  // Tail fan.
  ctx.fillStyle = '#6e2c00';
  for (let i = -2; i <= 2; i++) {
    ctx.save();
    ctx.rotate(i * 0.42);
    ctx.beginPath();
    ctx.ellipse(-30, -34, 9, 26, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c98f4e';
    ctx.beginPath();
    ctx.ellipse(-30, -50, 5, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#6e2c00';
    ctx.restore();
  }
  // Legs.
  ctx.strokeStyle = '#e67e22';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-6, -8); ctx.lineTo(-6 + (airborne ? 4 : legSwing), 0);
  ctx.moveTo(6, -8); ctx.lineTo(6 + (airborne ? -4 : -legSwing), 0);
  ctx.stroke();
  // Body.
  ctx.fillStyle = '#8d5524';
  ctx.beginPath();
  ctx.ellipse(0, -26, 30, 24, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#a66a35';
  ctx.beginPath();
  ctx.ellipse(2, -30, 22, 17, 0, 0, Math.PI * 2);
  ctx.fill();
  // Wing (flaps when jumping).
  const wingAngle = flap > 0 ? -0.9 + Math.sin(Game.time * 30) * 0.4 : -0.15;
  ctx.save();
  ctx.translate(-4, -28);
  ctx.rotate(wingAngle);
  ctx.fillStyle = '#6e2c00';
  ctx.beginPath();
  ctx.ellipse(-8, 0, 16, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // Head + neck.
  ctx.fillStyle = '#8d5524';
  ctx.beginPath();
  ctx.ellipse(24, -48, 7, 14, 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#d7b49a';
  ctx.beginPath();
  ctx.arc(28, -60, 11, 0, Math.PI * 2);
  ctx.fill();
  // Beak.
  ctx.fillStyle = '#f39c12';
  ctx.beginPath();
  ctx.moveTo(36, -62); ctx.lineTo(48, -58); ctx.lineTo(36, -55);
  ctx.closePath();
  ctx.fill();
  // Wattle.
  ctx.fillStyle = '#c0392b';
  ctx.beginPath();
  ctx.ellipse(34, -50, 4, 7, 0.3, 0, Math.PI * 2);
  ctx.fill();
  // Eye.
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(30, -63, 3.4, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#222';
  ctx.beginPath(); ctx.arc(31, -63, 1.8, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
function drawFarmer(x, y, phase) {
  ctx.save();
  ctx.translate(x, y);
  const swing = Math.sin(phase) * 8;
  // Legs (running).
  ctx.strokeStyle = '#2c3e50';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(-4, -52); ctx.lineTo(-4 + swing, 0);
  ctx.moveTo(6, -52); ctx.lineTo(6 - swing, 0);
  ctx.stroke();
  // Overalls.
  ctx.fillStyle = '#2e86c1';
  ctx.fillRect(-16, -92, 32, 44);
  ctx.fillStyle = '#1a5276';
  ctx.fillRect(-16, -92, 32, 10);
  // Shirt + arms pumping.
  ctx.fillStyle = '#c0392b';
  ctx.fillRect(-20, -108, 40, 20);
  ctx.strokeStyle = '#c0392b';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(-18, -102); ctx.lineTo(-30, -84 - swing * 0.6);
  ctx.moveTo(18, -102); ctx.lineTo(30, -84 + swing * 0.6);
  ctx.stroke();
  // Head + beard + straw hat.
  ctx.fillStyle = '#f0c8a0';
  ctx.beginPath(); ctx.arc(0, -120, 15, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e8e8e8';
  ctx.beginPath(); ctx.ellipse(2, -108, 12, 8, 0, 0, Math.PI); ctx.fill();
  ctx.fillStyle = '#f7dc6f';
  ctx.beginPath(); ctx.ellipse(0, -132, 26, 7, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillRect(-14, -148, 28, 14);
  // Angry eyes.
  ctx.fillStyle = '#222';
  ctx.fillRect(-8, -124, 4, 3);
  ctx.fillRect(4, -124, 4, 3);
  ctx.strokeStyle = '#222';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-10, -128); ctx.lineTo(-4, -126); ctx.moveTo(10, -128); ctx.lineTo(4, -126); ctx.stroke();
  // Pitchfork in hand.
  ctx.strokeStyle = '#7a4a22';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(30, -84); ctx.lineTo(44, -150); ctx.stroke();
  ctx.strokeStyle = '#b0b0b0';
  ctx.beginPath();
  ctx.moveTo(44, -150); ctx.lineTo(38, -162);
  ctx.moveTo(44, -150); ctx.lineTo(44, -164);
  ctx.moveTo(44, -150); ctx.lineTo(50, -162);
  ctx.stroke();
  ctx.restore();
}
function drawObstacle(ob) {
  if (ob.kind === 'hay') {
    ctx.fillStyle = '#d4ac0d';
    ctx.beginPath(); ctx.ellipse(ob.x + ob.w / 2, ob.y + ob.h / 2, ob.w / 2, ob.h / 2, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#9a7d0a';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(ob.x + ob.w / 2, ob.y + ob.h / 2, ob.w / 3, ob.h / 3, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ob.x + 10, ob.y + 12); ctx.lineTo(ob.x + ob.w - 10, ob.y + 12);
    ctx.moveTo(ob.x + 8, ob.y + 26); ctx.lineTo(ob.x + ob.w - 8, ob.y + 26);
    ctx.stroke();
  } else if (ob.kind === 'fence') {
    ctx.fillStyle = '#8a5a2b';
    ctx.fillRect(ob.x, ob.y, 8, ob.h);
    ctx.fillRect(ob.x + ob.w - 8, ob.y, 8, ob.h);
    ctx.fillRect(ob.x, ob.y + 12, ob.w, 8);
    ctx.fillRect(ob.x, ob.y + 38, ob.w, 8);
    ctx.fillRect(ob.x, ob.y + 62, ob.w, 8);
    ctx.fillStyle = '#a0663a';
    ctx.beginPath();
    ctx.moveTo(ob.x, ob.y); ctx.lineTo(ob.x + 4, ob.y - 8); ctx.lineTo(ob.x + 8, ob.y);
    ctx.moveTo(ob.x + ob.w - 8, ob.y); ctx.lineTo(ob.x + ob.w - 4, ob.y - 8); ctx.lineTo(ob.x + ob.w, ob.y);
    ctx.fill();
  } else if (ob.kind === 'oven') {
    // A farmhouse oven, door glowing with Thanksgiving heat.
    ctx.fillStyle = '#5d6d7e';
    ctx.fillRect(ob.x, ob.y, ob.w, ob.h);
    ctx.fillStyle = '#2c3e50';
    ctx.fillRect(ob.x + 6, ob.y + 6, ob.w - 12, 18);
    ctx.fillStyle = '#f39c12';
    ctx.fillRect(ob.x + 10, ob.y + 34, ob.w - 20, 40);
    ctx.fillStyle = '#e67e22';
    ctx.fillRect(ob.x + 10, ob.y + 34, ob.w - 20, 10);
    ctx.fillStyle = '#fdebd0';
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('350°F', ob.x + ob.w / 2, ob.y + 58);
    ctx.fillStyle = '#2c3e50';
    ctx.fillRect(ob.x, ob.y + ob.h - 10, ob.w, 10);
    // Heat shimmer.
    ctx.fillStyle = 'rgba(243,156,18,0.25)';
    ctx.beginPath();
    ctx.moveTo(ob.x + 20, ob.y); ctx.lineTo(ob.x + 30, ob.y - 14 - Math.sin(Game.time * 6) * 4);
    ctx.lineTo(ob.x + 40, ob.y); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#c0392b';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText('HOT!', ob.x + ob.w / 2, ob.y + 88);
  } else if (ob.kind === 'knife') {
    // A carving knife swooping down from above.
    ctx.save();
    ctx.translate(ob.x + ob.w / 2, ob.y + ob.h / 2);
    ctx.rotate(0.5);
    ctx.fillStyle = '#d5dbdb';
    ctx.beginPath();
    ctx.moveTo(-6, -58); ctx.lineTo(10, -58); ctx.lineTo(4, 30); ctx.lineTo(-10, 30);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#aeb6bf';
    ctx.beginPath();
    ctx.moveTo(10, -58); ctx.lineTo(14, -30); ctx.lineTo(4, 30);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#5d4037';
    ctx.fillRect(-10, 30, 20, 26);
    ctx.fillStyle = '#f1c40f';
    ctx.fillRect(-10, 30, 20, 4);
    ctx.restore();
    ctx.fillStyle = 'rgba(231,76,60,0.8)';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('!', ob.x + ob.w / 2, ob.y - 8);
  }
}
function drawPickup(p) {
  const py = p.y + Math.sin(p.bob) * 5;
  if (p.kind === 'corn') {
    ctx.fillStyle = '#27ae60';
    ctx.beginPath();
    ctx.ellipse(p.x - 12, py, 8, 5, -0.6, 0, Math.PI * 2);
    ctx.ellipse(p.x + 12, py, 8, 5, 0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f1c40f';
    ctx.beginPath(); ctx.ellipse(p.x, py, 9, 15, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#d4ac0d';
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath(); ctx.arc(p.x + i * 5, py - 6, 1.6, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(p.x + i * 5, py + 2, 1.6, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(p.x + i * 5, py + 9, 1.6, 0, Math.PI * 2); ctx.fill();
    }
  } else {
    // Golden feather.
    ctx.save();
    ctx.translate(p.x, py);
    ctx.rotate(Math.sin(p.bob) * 0.3);
    ctx.fillStyle = '#f5d76e';
    ctx.beginPath(); ctx.ellipse(0, 0, 7, 16, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#d4ac0d';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(0, 18); ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(0, -8, 3, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
}

// ---------------------------------------------------------------- screens
function drawHUD() {
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(0, 0, W, 44);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('SCORE ' + Math.floor(Game.score), 16, 29);
  ctx.fillText('DIST ' + Math.floor(Game.distance) + ' m', 190, 29);
  // Lives as hearts.
  for (let i = 0; i < 3; i++) {
    const hx = 380 + i * 30;
    ctx.fillStyle = i < Game.lives ? '#e74c3c' : 'rgba(255,255,255,0.25)';
    ctx.beginPath();
    ctx.arc(hx, 24, 8, 0, Math.PI * 2);
    ctx.arc(hx + 11, 24, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(hx - 6, 26); ctx.lineTo(hx + 17, 26); ctx.lineTo(hx + 5.5, 38);
    ctx.closePath(); ctx.fill();
  }
  // Goal progress.
  ctx.fillStyle = 'rgba(255,255,255,0.3)';
  ctx.fillRect(500, 16, 180, 12);
  ctx.fillStyle = '#27ae60';
  ctx.fillRect(500, 16, 180 * clamp(Game.distance / GOAL_M, 0, 1), 12);
  ctx.fillStyle = '#fff';
  ctx.font = '13px sans-serif';
  ctx.fillText('ESCAPE ' + GOAL_M + ' m', 500, 42);
  // Farmer proximity: red bar, the closer the farmer the fuller.
  const danger = 1 - Game.farmerGap / 150;
  ctx.fillStyle = 'rgba(255,255,255,0.3)';
  ctx.fillRect(700, 16, 150, 12);
  ctx.fillStyle = danger > 0.7 ? '#e74c3c' : danger > 0.4 ? '#f39c12' : '#27ae60';
  ctx.fillRect(700, 16, 150 * danger, 12);
  ctx.fillStyle = '#fff';
  ctx.fillText(danger > 0.7 ? 'FARMER CLOSE!' : 'FARMER', 700, 42);
  if (Game.nearMissText) {
    ctx.fillStyle = '#f1c40f';
    ctx.font = 'bold 22px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(Game.nearMissText.text, Game.nearMissText.x, Game.nearMissText.y);
  }
}
function drawTitle() {
  ctx.fillStyle = 'rgba(60,30,0,0.35)';
  ctx.fillRect(0, 0, W, H);
  // Decorative turkey + farmer facing off.
  drawTurkey(330, GROUND_Y, 1.5, Game.time * 6, 0);
  drawFarmer(660, GROUND_Y, Game.time * 6);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#7a4a22';
  ctx.lineWidth = 8;
  ctx.font = 'bold 84px sans-serif';
  ctx.strokeText('GOBBLE DASH', W / 2, 130);
  ctx.fillText('GOBBLE DASH', W / 2, 130);
  ctx.fillStyle = '#fde8c8';
  ctx.font = 'bold 30px sans-serif';
  ctx.fillText("A Turkey's Great Escape", W / 2, 175);
  ctx.fillStyle = '#fff';
  ctx.font = '20px sans-serif';
  ctx.fillText('Thanksgiving morning. The oven is hot, the knife is out,', W / 2, 225);
  ctx.fillText('and the farmer is right behind you. Run 1500 m to freedom!', W / 2, 252);
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText('SPACE / ↑ / CLICK — jump (twice for a double jump)', W / 2, 300);
  ctx.fillText('Grab corn (+10) and golden feathers (+25) to pull ahead', W / 2, 326);
  ctx.fillText('Dodge ovens, knives, fences and hay bales — 3 lives!', W / 2, 352);
  const blink = Math.sin(Game.time * 4) > -0.2;
  if (blink) {
    ctx.fillStyle = '#ffd94d';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText('— PRESS ENTER OR CLICK TO START —', W / 2, 410);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.font = '15px sans-serif';
  ctx.fillText('Best score: ' + Game.best, W / 2, 448);
}
function drawEnd() {
  const escaped = Game.state === 'escaped';
  ctx.fillStyle = escaped ? 'rgba(20,80,30,0.55)' : 'rgba(80,10,10,0.55)';
  ctx.fillRect(0, 0, W, H);
  if (!escaped) drawFarmer(700, GROUND_Y, 0);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 64px sans-serif';
  ctx.fillText(escaped ? 'YOU MADE IT!' : 'THANKSGIVING DINNER...', W / 2, 150);
  ctx.font = '26px sans-serif';
  ctx.fillStyle = '#fde8c8';
  if (escaped) {
    ctx.fillText('You outran the farmer and escaped the oven!', W / 2, 200);
    ctx.fillText('This Thanksgiving is officially turkey-free.', W / 2, 234);
    drawTurkey(480, GROUND_Y - 40, 1.6, 2, 0.3);
  } else {
    ctx.fillText('The farmer caught you. The oven was already hot.', W / 2, 200);
    ctx.fillText('Better luck next Thanksgiving...', W / 2, 234);
  }
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 24px sans-serif';
  ctx.fillText('SCORE ' + Math.floor(Game.score) + '   •   DISTANCE ' + Math.floor(Game.distance) + ' m', W / 2, 300);
  ctx.fillText('BEST ' + Game.best, W / 2, 334);
  const blink = Math.sin(Game.time * 4) > -0.2;
  if (blink) {
    ctx.fillStyle = '#ffd94d';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('— PRESS R OR CLICK TO RUN AGAIN —', W / 2, 390);
  }
}
function drawPaused() {
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.font = 'bold 48px sans-serif';
  ctx.fillText('PAUSED', W / 2, 250);
  ctx.font = '22px sans-serif';
  ctx.fillText('Press P or click to resume', W / 2, 300);
}

// ---------------------------------------------------------------- render + loop
function render() {
  ctx.save();
  if (Game.shake > 0) ctx.translate(rand(-Game.shake, Game.shake) * 0.5, rand(-Game.shake, Game.shake) * 0.5);
  drawBackground();
  for (const ob of obstacles) drawObstacle(ob);
  for (const p of pickups) if (!p.taken) drawPickup(p);
  // Farmer runs behind the turkey, his x showing the gap.
  const farmerX = turkey.x - 70 - Game.farmerGap;
  if (Game.state === 'playing' || Game.state === 'paused' || Game.state === 'caught') {
    drawFarmer(farmerX, GROUND_Y, Game.time * 14);
  }
  // Turkey (blink while invulnerable).
  if (!(turkey.invuln > 0 && Math.floor(Game.time * 12) % 2 === 0)) {
    drawTurkey(turkey.x, turkey.y, 1, turkey.runPhase, turkey.flapping);
  }
  // Particles.
  for (const p of particles) {
    ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x, p.y, p.size, p.size);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  if (Game.flash > 0) {
    ctx.fillStyle = 'rgba(231,76,60,' + (Game.flash * 0.8) + ')';
    ctx.fillRect(0, 0, W, H);
  }
  if (Game.state === 'playing' || Game.state === 'paused') drawHUD();
  if (Game.state === 'title') drawTitle();
  if (Game.state === 'caught' || Game.state === 'escaped') drawEnd();
  if (Game.state === 'paused') drawPaused();
}

let lastTs = 0;
function loop(ts) {
  const dt = Math.min(0.05, (ts - lastTs) / 1000 || 0.016);
  lastTs = ts;
  update(dt);
  render();
  requestAnimationFrame(loop);
}

// ---------------------------------------------------------------- input
function onAction() {
  if (Game.state === 'title') startGame();
  else if (Game.state === 'playing') jump();
  else if (Game.state === 'paused') Game.state = 'playing';
  else if (Game.state === 'caught' || Game.state === 'escaped') startGame();
}
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
    e.preventDefault();
    onAction();
  } else if (e.code === 'Enter') {
    onAction();
  } else if (e.code === 'KeyR') {
    if (Game.state === 'caught' || Game.state === 'escaped') startGame();
  } else if (e.code === 'KeyP') {
    if (Game.state === 'playing') Game.state = 'paused';
    else if (Game.state === 'paused') Game.state = 'playing';
  }
});
canvas.addEventListener('pointerdown', () => { audio(); onAction(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden && Game.state === 'playing') Game.state = 'paused';
});

// Small hook for the maker's own playtest and screenshots: read state, start,
// and jump straight to an end screen. It changes nothing about the game.
window.__turkey = {
  state: () => Game.state,
  score: () => Math.floor(Game.score),
  distance: () => Math.floor(Game.distance),
  lives: () => Game.lives,
  start: () => startGame(),
  end: (kind) => endGame(kind === 'escaped' ? 'escaped' : 'caught'),
  setDistance: (m) => { Game.distance = m; },
};

initAmbient();
requestAnimationFrame(loop);
