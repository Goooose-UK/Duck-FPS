import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.164.1/build/three.module.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#game');

if (!canvas) {
  document.body.innerHTML = 'Error: index.html needs <canvas id="game"></canvas>.';
  throw new Error('Missing game canvas.');
}

const loading = $('#loading');

let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'low-power'
  });
} catch (error) {
  if (loading) {
    loading.textContent = 'WebGL is unavailable in this browser or device.';
  }
  throw error;
}

renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
renderer.setSize(innerWidth, innerHeight);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x829297);
scene.fog = new THREE.Fog(0x829297, 22, 65);

const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.1, 100);
camera.rotation.order = 'YXZ';
scene.add(camera);

scene.add(new THREE.HemisphereLight(0xc8e8ed, 0x495044, 2));

const sun = new THREE.DirectionalLight(0xffe5b2, 2);
sun.position.set(-10, 20, 5);
scene.add(sun);

const floorMaterial = new THREE.MeshLambertMaterial({ color: 0x505655 });
const wallMaterial = new THREE.MeshLambertMaterial({ color: 0x627276 });
const windowMaterial = new THREE.MeshLambertMaterial({ color: 0x18343b });
const botMaterial = new THREE.MeshLambertMaterial({ color: 0xa85f46 });
const botHeadMaterial = new THREE.MeshLambertMaterial({ color: 0xc59170 });

const solidMeshes = [];
const bots = [];
const held = Object.create(null);
const raycaster = new THREE.Raycaster();

const weapons = [
  { name: 'PISTOL', damage: 40, mag: 12, ammo: 12, delay: 300, reload: 800 },
  { name: 'CARBINE', damage: 25, mag: 30, ammo: 30, delay: 150, reload: 1100 },
  { name: 'MARKSMAN', damage: 100, mag: 5, ammo: 5, delay: 750, reload: 1400 }
];

let activeWeapon = 1;
let health = 100;
let score = 0;
let yaw = 0;
let pitch = 0;
let playing = false;
let paused = false;
let reloading = false;
let lastShot = 0;
let lastFrame = performance.now();
let messageTimer = 0;

const position = camera.position;
position.set(0, 1.7, 8);

function addBox(x, y, z, w, h, d, material, solid = false) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    material
  );
  mesh.position.set(x, y, z);
  scene.add(mesh);
  if (solid) solidMeshes.push(mesh);
  return mesh;
}

function buildSimpleCity() {
  // Ground
  addBox(0, -0.25, 0, 48, 0.5, 48, floorMaterial);

  // Road strips
  const roadMaterial = new THREE.MeshLambertMaterial({ color: 0x303738 });
  addBox(0, 0.012, 0, 8, 0.02, 48, roadMaterial);
  addBox(0, 0.014, 0, 48, 0.02, 8, roadMaterial);

  // Four blocks of low buildings, leaving walkable streets and alleys.
  const buildings = [
    [-15, -15, 8, 8, 7], [-7, -16, 5, 7, 5],
    [15, -15, 8, 8, 9],  [7, -16, 5, 7, 6],
    [-15, 15, 8, 8, 6],   [-7, 16, 5, 7, 8],
    [15, 15, 8, 8, 8],    [7, 16, 5, 7, 5],
    [-17, 0, 6, 6, 9],    [17, 0, 6, 6, 7],
    [0, -17, 6, 6, 11],   [0, 17, 6, 6, 8]
  ];

  for (const [x, z, w, d, h] of buildings) {
    const building = addBox(x, h / 2, z, w, h, d, wallMaterial, true);

    // A few visible windows on each road-facing side.
    const frontZ = z + d / 2 + 0.015;
    for (let windowY = 1.4; windowY < h - 0.6; windowY += 2) {
      for (let windowX = x - w / 2 + 1.1; windowX < x + w / 2 - 0.5; windowX += 1.7) {
        const windowMesh = addBox(
          windowX, windowY, frontZ,
          0.65, 0.9, 0.04, windowMaterial
        );
        windowMesh.userData.decoration = true;
      }
    }

    building.userData.building = true;
  }

  // A few street cover objects.
  const crateMaterial = new THREE.MeshLambertMaterial({ color: 0x98734b });
  for (const [x, z] of [[-4, -4], [4, 4], [-10, 3], [11, -4]]) {
    addBox(x, 0.65, z, 1.2, 1.3, 1.2, crateMaterial, true);
  }
}

function makeBot(x, z, index) {
  const bot = new THREE.Group();

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.75, 1.05, 0.5),
    botMaterial
  );
  body.position.y = 1.05;
  bot.add(body);

  const head = new THREE.Mesh(
    new THREE.BoxGeometry(0.48, 0.48, 0.48),
    botHeadMaterial
  );
  head.position.y = 1.82;
  bot.add(head);

  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.78, 0.14, 0.53),
    new THREE.MeshLambertMaterial({
      color: index % 2 ? 0x48b9a9 : 0xd6b65b
    })
  );
  stripe.position.y = 1.2;
  bot.add(stripe);

  bot.position.set(x, 0, z);
  scene.add(bot);

  bots.push({
    mesh: bot,
    hp: 100,
    alive: true,
    timer: Math.random(),
    direction: Math.random() * Math.PI * 2
  });
}

function buildBots() {
  for (const bot of bots) scene.remove(bot.mesh);
  bots.length = 0;

  const locations = [
    [-13, -10], [13, -10], [-13, 11], [13, 11],
    [-19, 4], [19, -4], [-4, -19], [4, 19]
  ];

  locations.forEach(([x, z], i) => makeBot(x, z, i));
}

function isBlocked(x, z) {
  if (Math.abs(x) > 22 || Math.abs(z) > 22) return true;

  const playerBox = new THREE.Box3(
    new THREE.Vector3(x - 0.25, 0, z - 0.25),
    new THREE.Vector3(x + 0.25, 1.7, z + 0.25)
  );

  for (const mesh of solidMeshes) {
    // Buildings and crates are collidable. Ignore floor-like objects.
    if (mesh.geometry.parameters.height === 0.5) continue;

    const box = new THREE.Box3().setFromObject(mesh);
    if (playerBox.intersectsBox(box)) return true;
  }

  return false;
}

function updateHud() {
  const healthElement = $('#health');
  const ammoElement = $('#ammo');
  const weaponElement = $('#weaponName');
  const scoreElement = $('#matchScore');
  const objectiveElement = $('#objective');

  if (healthElement) healthElement.textContent = String(health);
  if (ammoElement) ammoElement.textContent = `${weapons[activeWeapon].ammo} / ∞`;
  if (weaponElement) weaponElement.textContent = weapons[activeWeapon].name;
  if (scoreElement) scoreElement.textContent = `${score} PTS`;
  if (objectiveElement) {
    const remaining = bots.filter((bot) => bot.alive).length;
    objectiveElement.textContent = remaining
      ? `ELIMINATE HOSTILES · ${remaining} REMAINING`
      : 'SECTOR CLEAR';
  }

  const meter = $('#healthMeter');
  if (meter) meter.style.width = `${health}%`;
}

function say(text) {
  const toast = $('#toast');
  if (!toast) return;

  toast.textContent = text;
  window.clearTimeout(messageTimer);
  messageTimer = window.setTimeout(() => {
    toast.textContent = '';
  }, 1500);
}

function startGame() {
  health = 100;
  score = 0;
  reloading = false;
  activeWeapon = 1;

  for (const weapon of weapons) weapon.ammo = weapon.mag;

  buildBots();
  position.set(0, 1.7, 8);
  yaw = 0;
  pitch = 0;
  camera.rotation.set(0, 0, 0);

  playing = true;
  paused = false;
  lastFrame = performance.now();

  $('#hud')?.classList.remove('hidden');
  document.querySelectorAll('.screen').forEach((screen) => {
    screen.classList.add('hidden');
  });

  renderer.domElement.requestPointerLock?.();
  updateHud();
  requestAnimationFrame(frame);
}

function selectWeapon(index) {
  if (index < 0 || index >= weapons.length) return;
  activeWeapon = index;
  reloading = false;
  updateHud();
  say(weapons[index].name);
}

function reload() {
  const weapon = weapons[activeWeapon];

  if (reloading || weapon.ammo === weapon.mag) return;

  reloading = true;
  say('RELOADING');

  window.setTimeout(() => {
    if (!playing) return;
    weapon.ammo = weapon.mag;
    reloading = false;
    updateHud();
  }, weapon.reload);
}

function shoot() {
  if (!playing || paused) return;
  if (document.pointerLockElement !== canvas) {
    canvas.requestPointerLock?.();
    return;
  }

  const weapon = weapons[activeWeapon];
  const now = performance.now();

  if (reloading || now - lastShot < weapon.delay) return;

  if (weapon.ammo <= 0) {
    reload();
    return;
  }

  lastShot = now;
  weapon.ammo -= 1;

  const spread = activeWeapon === 2 ? 0.004 : 0.018;
  const direction = new THREE.Vector3(
    Math.sin(yaw) + (Math.random() - 0.5) * spread,
    Math.sin(pitch) + (Math.random() - 0.5) * spread,
    -Math.cos(yaw) + (Math.random() - 0.5) * spread
  ).normalize();

  raycaster.set(camera.position, direction);
  raycaster.far = 55;

  const targets = bots.filter((bot) => bot.alive).map((bot) => bot.mesh);
  const hit = raycaster.intersectObjects(targets, true)[0];

  if (hit) {
    const bot = bots.find((candidate) =>
      candidate.alive && candidate.mesh.getObjectById(hit.object.id)
    );

    if (bot) {
      bot.hp -= weapon.damage;

      if (bot.hp <= 0) {
        bot.alive = false;
        scene.remove(bot.mesh);
        score += 100;
        say('HOSTILE DOWN');

        if (bots.every((candidate) => !candidate.alive)) {
          say('SECTOR CLEAR');
        }
      } else {
        say('HIT');
      }
    }
  }

  updateHud();
}

function movePlayer(dt) {
  const forward = new THREE.Vector3(Math.sin(yaw), 0, -Math.cos(yaw));
  const right = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
  const movement = new THREE.Vector3();

  if (held.KeyW) movement.add(forward);
  if (held.KeyS) movement.sub(forward);
  if (held.KeyD) movement.add(right);
  if (held.KeyA) movement.sub(right);

  if (movement.lengthSq() === 0) return;

  movement.normalize().multiplyScalar((held.ShiftLeft ? 6 : 4) * dt);

  const nextX = position.x + movement.x;
  if (!isBlocked(nextX, position.z)) position.x = nextX;

  const nextZ = position.z + movement.z;
  if (!isBlocked(position.x, nextZ)) position.z = nextZ;
}

function updateBots(dt) {
  for (const bot of bots) {
    if (!bot.alive) continue;

    const dx = position.x - bot.mesh.position.x;
    const dz = position.z - bot.mesh.position.z;
    const distance = Math.hypot(dx, dz);

    bot.timer -= dt;

    if (distance < 16) {
      bot.mesh.rotation.y = Math.atan2(dx, dz);

      if (distance > 3) {
        const speed = bot.timer < 0 ? 0.8 : 0;
        const nextX = bot.mesh.position.x + (dx / distance) * speed * dt;
        const nextZ = bot.mesh.position.z + (dz / distance) * speed * dt;

        if (!isBlocked(nextX, nextZ)) {
          bot.mesh.position.x = nextX;
          bot.mesh.position.z = nextZ;
        }
      }

      if (bot.timer <= 0) {
        bot.timer = 1.2 + Math.random() * 1.5;

        if (distance < 13 && Math.random() < 0.24) {
          health = Math.max(0, health - 8);
          updateHud();

          if (health <= 0) {
            playing = false;
            document.exitPointerLock?.();
            $('#hud')?.classList.add('hidden');
            const endScreen = $('#screen-end');
            if (endScreen) {
              endScreen.classList.remove('hidden');
              $('#end-title').textContent = 'MATCH ENDED';
              $('#end-report').textContent = `You scored ${score} points.`;
            }
          }
        }
      }
    } else if (bot.timer <= 0) {
      bot.timer = 1 + Math.random() * 2;
      bot.direction += (Math.random() - 0.5) * 2;

      const moveX = Math.sin(bot.direction) * dt * 0.5;
      const moveZ = Math.cos(bot.direction) * dt * 0.5;

      if (!isBlocked(bot.mesh.position.x + moveX, bot.mesh.position.z + moveZ)) {
        bot.mesh.position.x += moveX;
        bot.mesh.position.z += moveZ;
      }
    }
  }
}

function drawMinimap() {
  const map = $('#minimap');
  if (!map) return;

  const context = map.getContext('2d');
  const width = map.width;
  const height = map.height;
  const scale = width / 48;

  context.clearRect(0, 0, width, height);
  context.fillStyle = '#142227';
  context.fillRect(0, 0, width, height);

  context.fillStyle = '#333b3a';
  context.fillRect(width / 2 - scale * 4, 0, scale * 8, height);
  context.fillRect(0, height / 2 - scale * 4, width, scale * 8);

  for (const bot of bots) {
    if (!bot.alive) continue;

    context.fillStyle = '#ec7464';
    context.beginPath();
    context.arc(
      width / 2 + bot.mesh.position.x * scale,
      height / 2 + bot.mesh.position.z * scale,
      4,
      0,
      Math.PI * 2
    );
    context.fill();
  }

  context.fillStyle = '#65f1e7';
  context.beginPath();
  context.arc(
    width / 2 + position.x * scale,
    height / 2 + position.z * scale,
    4,
    0,
    Math.PI * 2
  );
  context.fill();
}

function frame(now) {
  if (!playing || paused) return;

  const dt = Math.min(0.04, (now - lastFrame) / 1000);
  lastFrame = now;

  movePlayer(dt);
  updateBots(dt);
  updateHud();
  drawMinimap();

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

document.addEventListener('keydown', (event) => {
  held[event.code] = true;

  if (event.code === 'Escape' && playing) {
    paused = !paused;

    const pauseScreen = $('#screen-pause');

    if (paused) {
      document.exitPointerLock?.();
      pauseScreen?.classList.remove('hidden');
    } else {
      pauseScreen?.classList.add('hidden');
      canvas.requestPointerLock?.();
      lastFrame = performance.now();
      requestAnimationFrame(frame);
    }

    return;
  }

  if (!playing || paused) return;

  if (event.code === 'KeyR') reload();
  if (event.code === 'Digit1') selectWeapon(0);
  if (event.code === 'Digit2') selectWeapon(1);
  if (event.code === 'Digit3') selectWeapon(2);
});

document.addEventListener('keyup', (event) => {
  held[event.code] = false;
});

document.addEventListener('mousemove', (event) => {
  if (!playing || paused || document.pointerLockElement !== canvas) return;

  yaw -= event.movementX * 0.002;
  pitch = THREE.MathUtils.clamp(pitch - event.movementY * 0.002, -1.1, 1.1);
  camera.rotation.set(pitch, yaw, 0);
});

canvas.addEventListener('click', shoot);

window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

$('#play')?.addEventListener('click', startGame);
$('#play-again')?.addEventListener('click', startGame);
$('#resume')?.addEventListener('click', () => {
  paused = false;
  $('#screen-pause')?.classList.add('hidden');
  canvas.requestPointerLock?.();
  lastFrame = performance.now();
  requestAnimationFrame(frame);
});
$('#restart')?.addEventListener('click', startGame);

$('#pause-title')?.addEventListener('click', () => {
  playing = false;
  paused = false;
  document.exitPointerLock?.();
  $('#hud')?.classList.add('hidden');
  $('#screen-pause')?.classList.add('hidden');
  $('#screen-title')?.classList.remove('hidden');
});

$('#end-title-button')?.addEventListener('click', () => {
  $('#screen-end')?.classList.add('hidden');
  $('#screen-title')?.classList.remove('hidden');
});

document.querySelectorAll('.screen .back').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.screen').forEach((screen) => screen.classList.add('hidden'));
    $('#screen-title')?.classList.remove('hidden');
  });
});

try {
  buildSimpleCity();

  camera.position.set(0, 1.7, 8);
  camera.rotation.set(0, 0, 0);

  renderer.render(scene, camera);

  if (loading) loading.classList.add('hidden');

  $('#screen-title')?.classList.remove('hidden');
} catch (error) {
  console.error('Game startup failed:', error);

  if (loading) {
    loading.textContent = 'Game startup failed. Check your Three.js connection and WebGL support.';
  }
}
