import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.164.1/build/three.module.js';

const $ = (selector) => document.querySelector(selector);
const canvas = $('#game');

if (!canvas) {
  throw new Error('Missing <canvas id="game"> in index.html');
}

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x82969a);
scene.fog = new THREE.Fog(0x82969a, 27, 105);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance'
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;

const camera = new THREE.PerspectiveCamera(74, innerWidth / innerHeight, 0.08, 150);
camera.rotation.order = 'YXZ';
scene.add(camera);

const hemi = new THREE.HemisphereLight(0xbddce1, 0x343b37, 1.65);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xffdfa9, 2.25);
sun.position.set(-27, 40, -23);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -42;
sun.shadow.camera.right = 42;
sun.shadow.camera.top = 42;
sun.shadow.camera.bottom = -42;
scene.add(sun);

const world = new THREE.Group();
scene.add(world);

const solids = [];
const bots = [];
const props = [];

let gameActive = false;
let paused = false;
let lastFrame = 0;
let score = 0;
let kills = 0;
let matchTime = 0;
let toastTimeout = 0;
let yaw = 0;
let pitch = 0;
let selectedWeapon = 1;
let reloading = false;

const held = Object.create(null);
const raycaster = new THREE.Raycaster();
const player = {
  hp: 100,
  pos: new THREE.Vector3(0, 1.7, 7)
};

const config = {
  sens: 1.4,
  quality: 1,
  volume: 0.6,
  difficulty: 1
};

const weaponDefs = [
  {
    name: 'SERVICE PISTOL',
    damage: 36,
    mag: 12,
    ammo: 12,
    reserve: 48,
    delay: 310,
    reload: 850,
    spread: 0.017,
    range: 60
  },
  {
    name: 'CARBINE',
    damage: 26,
    mag: 30,
    ammo: 30,
    reserve: 120,
    delay: 115,
    reload: 1250,
    spread: 0.025,
    range: 85
  },
  {
    name: 'MARKSMAN',
    damage: 95,
    mag: 5,
    ammo: 5,
    reserve: 25,
    delay: 820,
    reload: 1600,
    spread: 0.004,
    range: 125
  }
];

let lastShot = 0;

const saved = readSave();

function readSave() {
  try {
    const data = JSON.parse(localStorage.getItem('neonDistrict') || '{}');
    return {
      score: Number(data.score) || 0,
      cases: Number(data.cases) || 0,
      keys: Number(data.keys) || 0,
      skins: Array.isArray(data.skins) && data.skins.length
        ? data.skins
        : ['Factory']
    };
  } catch {
    return { score: 0, cases: 0, keys: 0, skins: ['Factory'] };
  }
}

function persist() {
  try {
    localStorage.setItem('neonDistrict', JSON.stringify(saved));
  } catch (error) {
    console.warn('Could not save game progress:', error);
  }
}

function setScreen(name) {
  document.querySelectorAll('.screen').forEach((element) => {
    element.classList.add('hidden');
  });

  if (name) {
    const target = $(`#screen-${name}`);
    if (target) target.classList.remove('hidden');
  }
}

function say(text) {
  const toast = $('#toast');
  if (!toast) return;

  toast.textContent = text;
  clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => {
    toast.textContent = '';
  }, 1800);
}

function beep(frequency = 170, duration = 0.07, type = 'square', volume = 0.05) {
  if (config.volume <= 0) return;

  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;

    const audioContext = new AudioContextClass();
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();

    oscillator.type = type;
    oscillator.frequency.value = frequency;
    gain.gain.value = config.volume * volume;

    oscillator.connect(gain);
    gain.connect(audioContext.destination);

    oscillator.start();
    gain.gain.exponentialRampToValueAtTime(
      0.001,
      audioContext.currentTime + duration
    );
    oscillator.stop(audioContext.currentTime + duration);
    oscillator.onended = () => audioContext.close();
  } catch {
    // Sound is optional; unsupported audio should not interrupt play.
  }
}

function makeMaterial(color, roughness = 0.8, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness, ...extra });
}

function makeBox(parent, x, y, z, width, height, depth, material, cast = true) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, depth),
    material
  );

  mesh.position.set(x, y, z);
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function makeFloor(x, z, width, depth, color = 0x555b59) {
  return makeBox(
    world,
    x,
    -0.18,
    z,
    width,
    0.36,
    depth,
    makeMaterial(color),
    false
  );
}

function makeWall(x, y, z, width, height, depth, color = 0x737b79) {
  const mesh = makeBox(
    world,
    x,
    y,
    z,
    width,
    height,
    depth,
    makeMaterial(color)
  );
  solids.push(mesh);
  return mesh;
}

function makeLabelTexture(text, textColor = '#cde6df', background = '#1a3439') {
  const textureCanvas = document.createElement('canvas');
  textureCanvas.width = 512;
  textureCanvas.height = 128;

  const context = textureCanvas.getContext('2d');
  context.fillStyle = background;
  context.fillRect(0, 0, 512, 128);
  context.fillStyle = textColor;
  context.font = 'bold 58px system-ui';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(text, 256, 66);

  const texture = new THREE.CanvasTexture(textureCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeSign(text, x, y, z, rotation = 0) {
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(4.3, 1.05),
    new THREE.MeshBasicMaterial({
      map: makeLabelTexture(text),
      side: THREE.DoubleSide
    })
  );

  sign.position.set(x, y, z);
  sign.rotation.y = rotation;
  world.add(sign);
  return sign;
}

function makeBuilding(x, z, width, depth, height, style = 0) {
  const colors = [
    0x777c76,
    0x686e70,
    0x887c6a,
    0x53676b,
    0x796b62,
    0x68746d
  ];

  const body = makeBox(
    world,
    x,
    height / 2,
    z,
    width,
    height,
    depth,
    makeMaterial(colors[style % colors.length])
  );
  solids.push(body);

  const windowColors = [0x233a42, 0x344c50, 0x253840];
  const windowMaterial = makeMaterial(
    windowColors[style % windowColors.length],
    0.2,
    {
      metalness: 0.18,
      emissive: style % 4 === 0 ? 0x362b17 : 0x071116,
      emissiveIntensity: 0.22
    }
  );

  for (let y = 2.2; y < height - 1; y += 3.2) {
    for (let offsetX = -width / 2 + 1.1; offsetX < width / 2 - 0.55; offsetX += 2.25) {
      makeBox(
        world, x + offsetX, y, z + depth / 2 + 0.013,
        0.9, 1.45, 0.045, windowMaterial, false
      );

      makeBox(
        world, x + offsetX, y, z - depth / 2 - 0.013,
        0.9, 1.45, 0.045, windowMaterial, false
      );
    }
  }

  for (let offsetX = -width / 2 + 0.7; offsetX < width / 2; offsetX += 2.3) {
    makeBox(
      world,
      x + offsetX,
      height + 0.35,
      z,
      0.14,
      0.7,
      depth * 0.92,
      makeMaterial(0x4d5857),
      false
    );
  }

  for (let i = 0; i < 2 + style % 3; i += 1) {
    const roofX = x + (Math.random() - 0.5) * width * 0.65;
    const roofZ = z + (Math.random() - 0.5) * depth * 0.65;

    makeBox(
      world, roofX, height + 0.48, roofZ,
      0.9, 0.9, 0.8, makeMaterial(0x4a5554)
    );

    makeBox(
      world, roofX, height + 1, roofZ,
      0.55, 0.14, 0.55, makeMaterial(0x89938c)
    );
  }
}

function makeStreetLight(x, z) {
  const poleMaterial = makeMaterial(0x303a3b);

  makeBox(world, x, 2.2, z, 0.12, 4.4, 0.12, poleMaterial);
  makeBox(world, x + 0.55, 4.25, z, 0.95, 0.12, 0.12, poleMaterial);

  const bulb = new THREE.PointLight(0xffd59b, 0.6, 7);
  bulb.position.set(x + 0.8, 4.05, z);
  world.add(bulb);

  props.push({ mesh: null, light: bulb, kind: 'light', hp: 1 });
}

function createUrbanBlock() {
  makeFloor(0, 0, 110, 110, 0x505553);

  for (let road = -45; road <= 45; road += 15) {
    makeBox(world, road, 0.012, 0, 8, 0.025, 110, makeMaterial(0x333a3a), false);
    makeBox(world, 0, 0.02, road, 110, 0.025, 8, makeMaterial(0x343b3a), false);
  }

  for (let road = -45; road <= 45; road += 15) {
    for (let mark = -49; mark <= 49; mark += 5.3) {
      makeBox(world, road, 0.035, mark, 0.12, 0.035, 1.15, makeMaterial(0xc7b982), false);
      makeBox(world, mark, 0.036, road, 1.15, 0.035, 0.12, makeMaterial(0xc7b982), false);
    }
  }

  const heights = [
    [13, 17, 11, 15], [19, 26, 16, 21], [12, 15, 10, 14], [18, 32, 20, 14],
    [11, 19, 13, 16], [24, 58, 21, 29], [15, 23, 16, 18], [13, 22, 12, 19],
    [14, 28, 17, 13], [22, 37, 18, 25], [11, 18, 15, 12], [16, 24, 20, 14],
    [12, 18, 13, 20], [19, 30, 17, 22], [12, 17, 13, 15], [17, 26, 19, 16]
  ];

  let blockIndex = 0;

  for (let blockZ = -37; blockZ <= 38; blockZ += 25) {
    for (let blockX = -37; blockX <= 38; blockX += 25) {
      const heightsHere = heights[blockIndex];

      if (blockIndex === 5) {
        makeBuilding(blockX - 5, blockZ - 5, 11, 11, 58, 3);
        makeBuilding(blockX + 6, blockZ - 5, 10, 11, 28, 1);
        makeBuilding(blockX - 5, blockZ + 7, 11, 9, 21, 4);
        makeBuilding(blockX + 7, blockZ + 7, 9, 9, 29, 2);
      } else {
        makeBuilding(blockX - 5.1, blockZ - 5, 10.2, 10.4, heightsHere[0], blockIndex % 6);
        makeBuilding(blockX + 5.1, blockZ - 5, 10.2, 10.4, heightsHere[1], (blockIndex + 2) % 6);
        makeBuilding(blockX - 5.1, blockZ + 5.1, 10.2, 10.2, heightsHere[2], (blockIndex + 3) % 6);
        makeBuilding(blockX + 5.1, blockZ + 5.1, 10.2, 10.2, heightsHere[3], (blockIndex + 4) % 6);
      }

      blockIndex += 1;
    }
  }

  makeFloor(0, 0, 13, 13, 0x626662);
  makeSign('CENTRAL', 0, 4.6, -9.5, 0);
  makeSign('NIGHT MARKET', -24, 3.7, 14, Math.PI);
  makeSign('RIVER LINE', 24, 3.7, -14, 0);

  for (const [x, z] of [
    [-18, -18], [18, -18], [-18, 18], [18, 18], [-3, -18], [3, 18]
  ]) {
    const ladder = makeBox(
      world,
      x,
      2.45,
      z,
      0.42,
      4.9,
      0.14,
      makeMaterial(0xc4a45c)
    );
    ladder.userData.climb = true;

    makeBox(
      world,
      x,
      4.9,
      z - 0.22,
      0.7,
      0.12,
      0.12,
      makeMaterial(0xc4a45c)
    );
  }

  for (let position = -42; position <= 42; position += 14) {
    makeStreetLight(position, -10.4);
    makeStreetLight(position, 10.4);
    makeStreetLight(-10.4, position);
    makeStreetLight(10.4, position);
  }

  for (const [x, z] of [
    [-7, -7], [7, -7], [-7, 7], [7, 7], [-28, 28], [28, -28]
  ]) {
    makeBox(world, x, 0.9, z, 0.32, 1.8, 0.32, makeMaterial(0x57483a));

    const crown = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.45, 1),
      makeMaterial(0x315a48)
    );
    crown.position.set(x, 2.55, z);
    crown.castShadow = true;
    world.add(crown);
  }

  for (let i = 0; i < 18; i += 1) {
    const x = (Math.random() - 0.5) * 82;
    const z = (Math.random() - 0.5) * 82;

    if (Math.abs(x % 15) < 4 && Math.abs(z % 15) < 4) continue;

    const mesh = makeBox(
      world,
      x,
      0.65,
      z,
      1.1,
      1.3,
      1.1,
      makeMaterial(i % 2 ? 0x816244 : 0x68716a)
    );

    props.push({ mesh, hp: 2, kind: 'crate' });
  }

  const beacon = new THREE.PointLight(0x68e5de, 3, 18);
  beacon.position.set(0, 59, 0);
  world.add(beacon);

  const beaconMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.4, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0x72f4ea })
  );
  beaconMesh.position.copy(beacon.position);
  world.add(beaconMesh);
}

function createBot(x, z, role) {
  const root = new THREE.Group();

  makeBox(root, 0, 1.05, 0, 0.64, 1, 0.4, makeMaterial(0x9d6e4b));
  makeBox(root, 0, 1.72, 0, 0.43, 0.42, 0.42, makeMaterial(0xb78a68));
  makeBox(root, 0, 0.36, 0, 0.52, 0.46, 0.38, makeMaterial(0x26383b));
  makeBox(root, 0.42, 1.12, -0.04, 0.67, 0.13, 0.14, makeMaterial(0x26383b));

  const roleColor =
    role === 'marksman' ? 0xd1b956 :
    role === 'flanker' ? 0x49b6a6 :
    0xc46d60;

  makeBox(root, 0, 1.1, 0.213, 0.35, 0.13, 0.035, makeMaterial(roleColor), false);

  root.position.set(x, 0, z);
  world.add(root);

  bots.push({
    root,
    hp: 100,
    alive: true,
    role,
    think: 0,
    fire: 0,
    alert: 0,
    angle: Math.random() * Math.PI * 2
  });
}

function clearWorld() {
  for (const object of [...world.children]) {
    world.remove(object);

    object.traverse?.((child) => {
      child.geometry?.dispose();

      if (Array.isArray(child.material)) {
        child.material.forEach((material) => {
          if (material.map) material.map.dispose();
          material.dispose();
        });
      } else if (child.material) {
        if (child.material.map) child.material.map.dispose();
        child.material.dispose();
      }
    });
  }

  solids.length = 0;
  props.length = 0;
  bots.length = 0;
}

function startMatch() {
  clearWorld();
  createUrbanBlock();

  player.hp = 100;
  player.pos.set(0, 1.7, 7);
  camera.position.copy(player.pos);
  yaw = 0;
  pitch = 0;

  score = 0;
  kills = 0;
  matchTime = 0;
  selectedWeapon = 1;
  reloading = false;
  lastShot = 0;

  for (const weapon of weaponDefs) weapon.ammo = weapon.mag;

  const botPositions = [
    [-28, -21], [-22, 23], [22, -28], [29, 14], [-35, 1],
    [8, -31], [34, -4], [-5, 34], [12, 25], [2, -42]
  ];

  botPositions.forEach(([x, z], i) => {
    const roles = ['guard', 'flanker', 'marksman'];
    createBot(x, z, roles[i % roles.length]);
  });

  gameActive = true;
  paused = false;
  $('#hud')?.classList.remove('hidden');
  setScreen(null);

  renderer.domElement.requestPointerLock?.();
  lastFrame = performance.now();
  updateHud();
  requestAnimationFrame(frame);
}

function pauseMatch() {
  if (!gameActive) return;
  paused = true;
  setScreen('pause');
  document.exitPointerLock?.();
}

function resumeMatch() {
  if (!gameActive) return;
  paused = false;
  setScreen(null);
  renderer.domElement.requestPointerLock?.();
  lastFrame = performance.now();
  requestAnimationFrame(frame);
}

function finishMatch(victory = false) {
  gameActive = false;
  document.exitPointerLock?.();
  $('#hud')?.classList.add('hidden');

  $('#end-title').textContent = victory ? 'SECTOR SECURED' : 'MATCH ENDED';
  $('#end-report').textContent =
    `${kills} hostiles neutralized · ${score} match points · ${saved.keys} keys in locker.`;

  setScreen('end');
}

function chooseWeapon(index) {
  if (index < 0 || index >= weaponDefs.length) return;

  selectedWeapon = index;
  $('#weaponName').textContent = weaponDefs[index].name;

  if (index === 2) {
    say('MARKSMAN RIFLE · RIGHT CLICK TO SCOPE');
  } else {
    $('#scope')?.classList.add('hidden');
  }

  updateHud();
}

function reload() {
  const weapon = weaponDefs[selectedWeapon];

  if (reloading || weapon.ammo === weapon.mag) return;

  reloading = true;
  say('RELOADING');
  beep(390, 0.045, 'sine', 0.05);

  window.setTimeout(() => {
    if (!gameActive) {
      reloading = false;
      return;
    }

    weapon.ammo = weapon.mag;
    reloading = false;
    beep(540, 0.04, 'sine', 0.05);
    updateHud();
  }, weapon.reload);
}

function canSee(from, to) {
  const origin = from.clone();
  origin.y = 1.2;

  const direction = to.clone().sub(origin);
  const distance = direction.length();

  if (distance <= 0.01) return true;

  direction.normalize();
  raycaster.set(origin, direction);
  raycaster.far = distance;

  return raycaster.intersectObjects(solids, false).length === 0;
}

function shoot() {
  if (!gameActive || paused || document.pointerLockElement !== canvas) return;

  const weapon = weaponDefs[selectedWeapon];
  const now = performance.now();

  if (reloading || now - lastShot < weapon.delay) return;

  if (weapon.ammo <= 0) {
    reload();
    return;
  }

  lastShot = now;
  weapon.ammo -= 1;
  beep(selectedWeapon === 2 ? 92 : selectedWeapon === 1 ? 125 : 205, 0.085, 'sawtooth', 0.11);

  const spread = weapon.spread * (held.ShiftLeft ? 0.7 : 1);
  const direction = new THREE.Vector3(
    Math.sin(yaw) + (Math.random() - 0.5) * spread,
    Math.sin(pitch) + (Math.random() - 0.5) * spread,
    -Math.cos(yaw) + (Math.random() - 0.5) * spread
  ).normalize();

  raycaster.set(camera.position, direction);
  raycaster.far = weapon.range;

  const targetRoots = bots.filter((bot) => bot.alive).map((bot) => bot.root);
  const intersections = raycaster.intersectObjects(
    [...solids, ...targetRoots],
    true
  );
  const hit = intersections[0];

  if (hit) {
    const target = bots.find(
      (bot) => bot.alive && (hit.object === bot.root || bot.root.getObjectById(hit.object.id))
    );

    if (target) {
      target.hp -= weapon.damage;
      target.alert = 3;

      if (target.hp <= 0) {
        target.alive = false;
        world.remove(target.root);
        kills += 1;
        score += 100;
        saved.score += 100;

        if (kills % 3 === 0) {
          saved.keys += 1;
          saved.cases += 1;
          say('CASE + KEY EARNED');
        } else {
          say('HOSTILE DOWN');
        }

        persist();
        beep(480, 0.08, 'sine', 0.08);

        if (bots.every((bot) => !bot.alive)) finishMatch(true);
      } else {
        say('HIT CONFIRMED');
        beep(310, 0.035, 'sine', 0.05);
      }
    }
  }

  updateHud();
}

function useInteraction() {
  const forward = new THREE.Vector3(Math.sin(yaw), 0, -Math.cos(yaw));
  const origin = camera.position.clone();
  origin.y = 0.7;

  raycaster.set(origin, forward);
  raycaster.far = 2.3;

  const hits = raycaster.intersectObjects(world.children, true);
  const ladderHit = hits.find((hit) => hit.object.userData.climb);

  if (ladderHit) {
    camera.position.y = camera.position.y > 3 ? 1.7 : 5.2;
    player.pos.copy(camera.position);
    say(camera.position.y > 3 ? 'ROOFTOP ACCESS' : 'STREET LEVEL');
    return;
  }

  const crate = props.find(
    (prop) => prop.kind === 'crate' &&
      prop.mesh &&
      prop.mesh.position.distanceTo(camera.position) < 2
  );

  if (crate) {
    crate.mesh.position.add(forward.multiplyScalar(1.15));
    say('CRATE MOVED');
    beep(110, 0.08, 'triangle', 0.07);
  } else {
    say('NO ACCESS POINT IN REACH');
  }
}

function blockedAt(position) {
  if (Math.abs(position.x) > 51 || Math.abs(position.z) > 51) return true;

  for (const solid of solids) {
    const bounds = new THREE.Box3().setFromObject(solid);

    if (
      position.x > bounds.min.x - 0.28 &&
      position.x < bounds.max.x + 0.28 &&
      position.z > bounds.min.z - 0.28 &&
      position.z < bounds.max.z + 0.28 &&
      bounds.max.y > 1.2
    ) {
      return true;
    }
  }

  return false;
}

function updateBots(dt) {
  const playerPosition = camera.position.clone();

  for (const bot of bots) {
    if (!bot.alive) continue;

    const botPosition = bot.root.position;
    const delta = playerPosition.clone().sub(botPosition);
    delta.y = 0;

    const distance = delta.length();
    const visible = distance < 43 && canSee(botPosition, playerPosition);

    bot.think -= dt;
    bot.fire -= dt;

    if (visible) bot.alert = 3;
    else bot.alert = Math.max(0, bot.alert - dt);

    if (bot.think <= 0) {
      bot.think = 0.32 + Math.random() * 0.75;

      if (bot.alert > 0) {
        const direction = delta.clone().normalize();

        if (bot.role === 'flanker' && Math.random() < 0.65) {
          direction.applyAxisAngle(
            new THREE.Vector3(0, 1, 0),
            Math.random() < 0.5 ? 0.9 : -0.9
          );
        }

        bot.angle = Math.atan2(direction.x, direction.z);

        if (distance > 7 && distance < 31) {
          const speed = (bot.role === 'flanker' ? 2.1 : 1.15) * dt;
          const next = botPosition.clone().add(direction.multiplyScalar(speed));

          if (!blockedAt(next)) botPosition.copy(next);
        } else if (distance < 4 && Math.random() < 0.5) {
          const side = new THREE.Vector3(-direction.z, 0, direction.x)
            .multiplyScalar((Math.random() - 0.5) * dt * 2);
          const next = botPosition.clone().add(side);

          if (!blockedAt(next)) botPosition.copy(next);
        }
      } else {
        bot.angle += (Math.random() - 0.5) * 1.5;

        if (Math.random() < 0.65) {
          const next = botPosition.clone().add(
            new THREE.Vector3(Math.sin(bot.angle), 0, Math.cos(bot.angle))
              .multiplyScalar(dt * 0.7)
          );

          if (!blockedAt(next)) botPosition.copy(next);
        }
      }
    }

    bot.root.rotation.y = bot.angle;

    if (visible && distance < 30 && bot.fire <= 0) {
      bot.fire = (0.74 + Math.random() * 1.2) / config.difficulty;

      const accuracy =
        (bot.role === 'marksman' ? 0.46 : 0.3) *
        config.difficulty *
        Math.max(0.25, 1 - distance / 48);

      if (Math.random() < accuracy) {
        player.hp = Math.max(0, player.hp - (bot.role === 'marksman' ? 14 : 8));
        beep(68, 0.04, 'square', 0.045);
        updateHud();

        if (player.hp <= 0) finishMatch(false);
      }
    }
  }
}

function movePlayer(dt) {
  const forward = new THREE.Vector3(Math.sin(yaw), 0, -Math.cos(yaw));
  const right = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
  const direction = new THREE.Vector3();

  if (held.KeyW || held.ArrowUp) direction.add(forward);
  if (held.KeyS || held.ArrowDown) direction.sub(forward);
  if (held.KeyD) direction.add(right);
  if (held.KeyA) direction.sub(right);

  if (direction.lengthSq() === 0) return;

  const speed = held.ShiftLeft ? 7.1 : 4.7;
  direction.normalize().multiplyScalar(speed * dt);

  const candidate = camera.position.clone();
  candidate.x += direction.x;

  if (!blockedAt(candidate)) camera.position.x = candidate.x;

  candidate.copy(camera.position);
  candidate.z += direction.z;

  if (!blockedAt(candidate)) camera.position.z = candidate.z;

  player.pos.copy(camera.position);
}

function drawMinimap() {
  const minimap = $('#minimap');
  if (!minimap) return;

  const context = minimap.getContext('2d');
  const scale = minimap.width / 110;
  const centerX = minimap.width / 2;
  const centerY = minimap.height / 2;

  context.clearRect(0, 0, minimap.width, minimap.height);
  context.fillStyle = '#122329';
  context.fillRect(0, 0, minimap.width, minimap.height);

  for (let x = -45; x <= 45; x += 15) {
    for (let z = -45; z <= 45; z += 15) {
      context.fillStyle = '#54615f';
      context.fillRect(
        centerX + (x - 5) * scale,
        centerY + (z - 5) * scale,
        10 * scale,
        10 * scale
      );
    }
  }

  context.fillStyle = '#e36d5e';

  for (const bot of bots) {
    if (!bot.alive) continue;

    context.beginPath();
    context.arc(
      centerX + bot.root.position.x * scale,
      centerY + bot.root.position.z * scale,
      2.6,
      0,
      Math.PI * 2
    );
    context.fill();
  }

  context.fillStyle = '#5cf2e7';
  context.beginPath();
  context.arc(
    centerX + camera.position.x * scale,
    centerY + camera.position.z * scale,
    3.4,
    0,
    Math.PI * 2
  );
  context.fill();

  context.strokeStyle = '#5cf2e7';
  context.beginPath();
  context.moveTo(
    centerX + camera.position.x * scale,
    centerY + camera.position.z * scale
  );
  context.lineTo(
    centerX + (camera.position.x + Math.sin(yaw) * 4) * scale,
    centerY + (camera.position.z - Math.cos(yaw) * 4) * scale
  );
  context.stroke();
}

function updateHud() {
  const health = $('#health');
  if (!health) return;

  health.textContent = String(player.hp);
  $('#healthMeter').style.width = `${player.hp}%`;
  $('#ammo').innerHTML =
    `${weaponDefs[selectedWeapon].ammo} <small>/ ${weaponDefs[selectedWeapon].reserve}</small>`;
  $('#weaponName').textContent = weaponDefs[selectedWeapon].name;
  $('#matchScore').textContent = `${score} PTS · ${kills} KILLS`;

  let district = 'CENTRAL DISTRICT';

  if (camera.position.x < -18) district = 'OLD TOWN';
  else if (camera.position.x > 18) district = 'RIVERSIDE';
  else if (camera.position.z < -18) district = 'FINANCIAL';

  $('#district').textContent = district;
  $('#location').textContent = camera.position.y > 3 ? 'ROOFTOPS' : 'STREET LEVEL';

  const aliveCount = bots.filter((bot) => bot.alive).length;
  $('#objective').textContent = aliveCount
    ? `ELIMINATE HOSTILES · ${aliveCount} REMAINING`
    : 'SECTOR CLEAR';

  drawMinimap();
}

function animateWorld(dt) {
  matchTime += dt;

  const daylight = 0.5 + 0.5 * Math.sin(matchTime * 0.012);
  sun.intensity = 1.4 + daylight * 0.9;
  hemi.intensity = 1.25 + daylight * 0.5;

  scene.fog.color.setHSL(0.53, 0.12, 0.34 + daylight * 0.12);
  scene.background.copy(scene.fog.color);

  for (const prop of props) {
    if (prop.light) {
      prop.light.intensity = 0.42 + Math.random() * 0.28;
    }
  }
}

function frame(now) {
  if (!gameActive || paused) return;

  const dt = Math.min(0.035, (now - lastFrame) / 1000 || 0);
  lastFrame = now;

  movePlayer(dt);
  updateBots(dt);
  animateWorld(dt);
  updateHud();
  renderer.render(scene, camera);

  requestAnimationFrame(frame);
}

function resize() {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();

  renderer.setPixelRatio(
    Math.min((window.devicePixelRatio || 1) * config.quality, 1.8)
  );
  renderer.setSize(innerWidth, innerHeight);
}

window.addEventListener('resize', resize);

document.addEventListener('mousemove', (event) => {
  if (!gameActive || paused || document.pointerLockElement !== canvas) return;

  yaw -= event.movementX * 0.002 * config.sens;
  pitch = Math.max(
    -1.25,
    Math.min(1.25, pitch - event.movementY * 0.002 * config.sens)
  );

  camera.rotation.set(pitch, yaw, 0);
});

document.addEventListener('keydown', (event) => {
  held[event.code] = true;

  if (event.code === 'Escape' && gameActive) {
    if (paused) resumeMatch();
    else pauseMatch();
  }

  if (!gameActive || paused) return;

  if (event.code === 'KeyR') reload();
  if (event.code === 'KeyE') useInteraction();
  if (event.code === 'Digit1') chooseWeapon(0);
  if (event.code === 'Digit2') chooseWeapon(1);
  if (event.code === 'Digit3') chooseWeapon(2);
});

document.addEventListener('keyup', (event) => {
  held[event.code] = false;
});

canvas.addEventListener('click', () => {
  if (!gameActive || paused) return;

  canvas.requestPointerLock?.();
  shoot();
});

document.addEventListener('mousedown', (event) => {
  if (event.button === 2 && gameActive && selectedWeapon === 2) {
    $('#scope')?.classList.remove('hidden');
  }
});

document.addEventListener('mouseup', (event) => {
  if (event.button === 2) $('#scope')?.classList.add('hidden');
});

document.addEventListener('contextmenu', (event) => {
  if (gameActive) event.preventDefault();
});

$('#play').addEventListener('click', startMatch);
$('#play-again').addEventListener('click', startMatch);
$('#resume').addEventListener('click', resumeMatch);
$('#restart').addEventListener('click', startMatch);

$('#open-settings').addEventListener('click', () => setScreen('settings'));

$('#open-locker').addEventListener('click', () => {
  refreshLocker();
  setScreen('locker');
});

$('#pause-title').addEventListener('click', () => {
  gameActive = false;
  $('#hud').classList.add('hidden');
  document.exitPointerLock?.();
  setScreen('title');
});

$('#end-title-button').addEventListener('click', () => setScreen('title'));

document.querySelectorAll('.back').forEach((button) => {
  button.addEventListener('click', () => setScreen('title'));
});

$('#sensitivity').addEventListener('input', (event) => {
  config.sens = Number(event.target.value);
  $('#sensOut').value = event.target.value;
});

$('#volume').addEventListener('input', (event) => {
  config.volume = Number(event.target.value);
  $('#volumeOut').value = `${Math.round(config.volume * 100)}%`;
});

$('#quality').addEventListener('change', (event) => {
  config.quality = Number(event.target.value);
  resize();
});

$('#difficulty').addEventListener('change', (event) => {
  config.difficulty = Number(event.target.value);
});

const rewards = [
  ['Signal Red', 40],
  ['Metro Blue', 30],
  ['Night Grid', 20],
  ['Goldline', 9],
  ['Prism', 1]
];

function refreshLocker() {
  $('#locker-data').innerHTML = `
    <div class="reward-row"><span>Lifetime score</span><b>${saved.score}</b></div>
    <div class="reward-row"><span>Cases</span><b>${saved.cases}</b></div>
    <div class="reward-row"><span>Keys</span><b>${saved.keys}</b></div>
    <div class="reward-row"><span>Owned skins</span><b>${saved.skins.join(', ')}</b></div>
  `;
}

$('#open-case').addEventListener('click', () => {
  const details = $('#case-details');

  if (!saved.cases || !saved.keys) {
    details.textContent = 'Earn cases and keys by eliminating hostiles in a match.';
    return;
  }

  details.innerHTML =
    'Possible rewards (exact odds):' +
    rewards.map(([name, odds]) => `
      <div class="reward-row"><span>${name}</span><b>${odds}%</b></div>
    `).join('') +
    '<button id="roll-case">OPEN CASE (SKIPPABLE)</button>';

  $('#roll-case').addEventListener('click', () => {
    const roll = Math.random() * 100;
    let cumulative = 0;

    const reward = rewards.find(([, odds]) => {
      cumulative += odds;
      return cumulative >= roll;
    });

    saved.cases -= 1;
    saved.keys -= 1;

    if (reward && !saved.skins.includes(reward[0])) {
      saved.skins.push(reward[0]);
    }

    persist();
    refreshLocker();
    details.textContent = `Unlocked ${reward?.[0] || 'Factory'}. Cosmetic only.`;
    beep(620, 0.16, 'sine', 0.08);
  });
});

$('#buy-skin').addEventListener('click', () => {
  const details = $('#case-details');

  if (saved.score < 150) {
    details.textContent = 'Score 150 lifetime points in matches to unlock the basic skin.';
    return;
  }

  if (!saved.skins.includes('Concrete')) {
    saved.score -= 150;
    saved.skins.push('Concrete');
    persist();
  }

  refreshLocker();
  details.textContent = 'Concrete skin unlocked directly.';
});

function showStartupError(error) {
  console.error('Neon District startup failed:', error);

  const loading = $('#loading');
  if (loading) {
    loading.textContent =
      'Could not initialize the game. Check the browser console and confirm WebGL/CDN access.';
  }
}

function boot() {
  const loading = $('#loading');

  try {
    createUrbanBlock();

    camera.position.set(0, 2, 13);
    camera.rotation.set(-0.08, 0, 0);

    function titleRender(time) {
      if (gameActive) return;

      camera.position.x = Math.sin(time * 0.00008) * 1.5;
      camera.rotation.y = Math.sin(time * 0.00008) * 0.035;

      renderer.render(scene, camera);
      requestAnimationFrame(titleRender);
    }

    if (loading) loading.classList.add('hidden');
    requestAnimationFrame(titleRender);
  } catch (error) {
    showStartupError(error);
  }
}

try {
  boot();
} catch (error) {
  showStartupError(error);
}
