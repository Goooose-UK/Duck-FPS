import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.164.1/build/three.module.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#game');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x82969a);
scene.fog = new THREE.Fog(0x82969a, 27, 105);

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.7));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;

const camera = new THREE.PerspectiveCamera(74, innerWidth / innerHeight, .08, 150);
camera.rotation.order = 'YXZ';
scene.add(camera);

const hemi = new THREE.HemisphereLight(0xbddce1, 0x343b37, 1.65);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffdfa9, 2.25);
sun.position.set(-27, 40, -23);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -42; sun.shadow.camera.right = 42;
sun.shadow.camera.top = 42; sun.shadow.camera.bottom = -42;
scene.add(sun);

const world = new THREE.Group();
scene.add(world);
const solids = [];
const bots = [];
const props = [];
let gameActive = false, paused = false, lastFrame = 0;
let score = 0, kills = 0, matchTime = 0, toastTimeout;
let yaw = 0, pitch = 0, selectedWeapon = 1, reloading = false;
const held = {};
const raycaster = new THREE.Raycaster();
const clock = new THREE.Clock();
const player = { hp: 100, pos: new THREE.Vector3(0, 1.7, 7), velocity: new THREE.Vector3() };
let config = { sens: 1.4, quality: 1, volume: .6, difficulty: 1 };

const weaponDefs = [
  { name:'SERVICE PISTOL', damage:36, mag:12, ammo:12, reserve:48, delay:310, reload:850, spread:.017, range:60, color:0x9ba8a7 },
  { name:'CARBINE', damage:26, mag:30, ammo:30, reserve:120, delay:115, reload:1250, spread:.025, range:85, color:0x52666c },
  { name:'MARKSMAN', damage:95, mag:5, ammo:5, reserve:25, delay:820, reload:1600, spread:.004, range:125, color:0x88764e }
];
let lastShot = 0;

const saved = JSON.parse(localStorage.getItem('neonDistrict') || '{"score":0,"cases":0,"keys":0,"skins":["Factory"]}');
function persist(){ localStorage.setItem('neonDistrict', JSON.stringify(saved)); }
function setScreen(name) {
  document.querySelectorAll('.screen').forEach(e=>e.classList.add('hidden'));
  if(name) $(`#screen-${name}`).classList.remove('hidden');
}
function say(text) {
  $('#toast').textContent = text;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(()=>$('#toast').textContent='', 1800);
}
function beep(freq=170, duration=.07, type='square', volume=.05) {
  if(config.volume<=0) return;
  try {
    const ac = new AudioContext(), osc = ac.createOscillator(), gain = ac.createGain();
    osc.type=type; osc.frequency.value=freq; gain.gain.value=config.volume*volume;
    osc.connect(gain); gain.connect(ac.destination); osc.start();
    gain.gain.exponentialRampToValueAtTime(.001, ac.currentTime+duration);
    osc.stop(ac.currentTime+duration); osc.onended=()=>ac.close();
  } catch {}
}
function material(color, roughness=.8, extra={}) { return new THREE.MeshStandardMaterial({color,roughness,...extra}); }
function box(parent, x,y,z, sx,sy,sz, mat, cast=true) {
  const m=new THREE.Mesh(new THREE.BoxGeometry(sx,sy,sz),mat);
  m.position.set(x,y,z); m.castShadow=cast; m.receiveShadow=true; parent.add(m);
  return m;
}
function floor(x,z,sx,sz,color=0x555b59) {
  box(world,x,-.18,z,sx,.36,sz,material(color),false);
}
function wall(x,y,z,sx,sy,sz,color=0x737b79) {
  const m=box(world,x,y,z,sx,sy,sz,material(color));
  solids.push(m); return m;
}
function windowWall(x,y,z,sx,sy,sz) {
  const m=box(world,x,y,z,sx,sy,sz,material(0x243b43,.22,{metalness:.25,emissive:0x0b2025,emissiveIntensity:.4}));
  solids.push(m); return m;
}
function labelTexture(text, color='#cde6df', bg='#1a3439') {
  const c=document.createElement('canvas'); c.width=512; c.height=128;
  const g=c.getContext('2d'); g.fillStyle=bg;g.fillRect(0,0,512,128);
  g.fillStyle=color;g.font='bold 58px system-ui';g.textAlign='center';g.textBaseline='middle';g.fillText(text,256,66);
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t;
}
function sign(text,x,y,z,rot=0) {
  const m=new THREE.Mesh(new THREE.PlaneGeometry(4.3,1.05),new THREE.MeshBasicMaterial({map:labelTexture(text),side:THREE.DoubleSide}));
  m.position.set(x,y,z);m.rotation.y=rot;world.add(m);
}
function building(x,z,w,d,height,style=0) {
  const colors=[0x777c76,0x686e70,0x887c6a,0x53676b,0x796b62,0x68746d];
  const color=colors[style%colors.length], bodyMat=material(color);
  const body=box(world,x,height/2,z,w,height,d,bodyMat);
  solids.push(body);
  // Facade pilasters, window bands and roof equipment.
  for(let y=2.2;y<height-1;y+=3.2) {
    const windowMat=material([0x233a42,0x344c50,0x253840][style%3],.2,{metalness:.18,emissive:style%4===0?0x362b17:0x071116,emissiveIntensity:.22});
    for(let xx=-w/2+1.1;xx<w/2-.55;xx+=2.25) {
      const pane=box(world,x+xx,y,z+d/2+.013,.9,1.45,.045,windowMat,false);
      const back=box(world,x+xx,y,z-d/2-.013,.9,1.45,.045,windowMat,false);
      pane.userData.window=true;back.userData.window=true;
    }
  }
  for(let xx=-w/2+.7;xx<w/2;xx+=2.3) {
    box(world,x+xx,height+.35,z,.14,.7,d*.92,material(0x4d5857),false);
  }
  // rooftop utility equipment
  for(let i=0;i<2+style%3;i++) {
    const rx=x+(Math.random()-.5)*w*.65,rz=z+(Math.random()-.5)*d*.65;
    box(world,rx,height+.48,rz,.9,.9,.8,material(0x4a5554));
    box(world,rx,height+1,rz,.55,.14,.55,material(0x89938c));
  }
}
function streetLight(x,z) {
  const m=material(0x303a3b);
  box(world,x,2.2,z,.12,4.4,.12,m);
  box(world,x+.55,4.25,z,.95,.12,.12,m);
  const bulb=new THREE.PointLight(0xffd59b,.6,7); bulb.position.set(x+.8,4.05,z);world.add(bulb);
  props.push({mesh:null,light:bulb,kind:'light',hp:1});
}
function createUrbanBlock() {
  floor(0,0,110,110,0x505553);
  // Main road grid, sidewalks and a paved central boulevard.
  for(let i=-45;i<=45;i+=15) {
    box(world,i,.012,0,8,.025,110,material(0x333a3a),false);
    box(world,0,.02,i,110,.025,8,material(0x343b3a),false);
  }
  for(let i=-45;i<=45;i+=15) {
    for(let p=-49;p<=49;p+=5.3) {
      box(world,i,.035,p,.12,.035,1.15,material(0xc7b982),false);
      box(world,p,.036,i,1.15,.035,.12,material(0xc7b982),false);
    }
  }
  // Sixteen distinct city blocks, with a central high-rise skyline.
  const heights=[
    [13,17,11,15],[19,26,16,21],[12,15,10,14],[18,32,20,14],
    [11,19,13,16],[24,58,21,29],[15,23,16,18],[13,22,12,19],
    [14,28,17,13],[22,37,18,25],[11,18,15,12],[16,24,20,14],
    [12,18,13,20],[19,30,17,22],[12,17,13,15],[17,26,19,16]
  ];
  let n=0;
  for(let bz=-37; bz<=38; bz+=25) for(let bx=-37; bx<=38; bx+=25) {
    const idx=n++, hs=heights[idx];
    // Four façades around a courtyard/alley. Central block has tower and plaza.
    if(idx===5) {
      building(bx-5,bz-5,11,11,58,3);
      building(bx+6,bz-5,10,11,28,1);
      building(bx-5,bz+7,11,9,21,4);
      building(bx+7,bz+7,9,9,29,2);
      continue;
    }
    building(bx-5.1,bz-5,10.2,10.4,hs[0],idx%6);
    building(bx+5.1,bz-5,10.2,10.4,hs[1],(idx+2)%6);
    building(bx-5.1,bz+5.1,10.2,10.2,hs[2],(idx+3)%6);
    building(bx+5.1,bz+5.1,10.2,10.2,hs[3],(idx+4)%6);
  }
  // Central civic plaza and a few legible storefronts.
  floor(0,0,13,13,0x626662);
  sign('CENTRAL',0,4.6,-9.5,0);
  sign('NIGHT MARKET',-24,3.7,14,Math.PI);
  sign('RIVER LINE',24,3.7,-14,0);
  // Rooftop access: ladders are immediately beside buildings and marked in gold.
  for(const [x,z] of [[-18,-18],[18,-18],[-18,18],[18,18],[-3,-18],[3,18]]) {
    const ladder=box(world,x,2.45,z,.42,4.9,.14,material(0xc4a45c));
    ladder.userData.climb=true;
    box(world,x,4.9,z-.22,.7,.12,.12,material(0xc4a45c));
  }
  // Streetscape: lamps, trees, benches, vending units, bollards, and crates.
  for(let i=-42;i<=42;i+=14) {
    streetLight(i, -10.4); streetLight(i,10.4);
    streetLight(-10.4,i); streetLight(10.4,i);
  }
  for(const [x,z] of [[-7,-7],[7,-7],[-7,7],[7,7],[-28,28],[28,-28]]) {
    const trunk=box(world,x,.9,z,.32,1.8,.32,material(0x57483a));
    const crown=new THREE.Mesh(new THREE.IcosahedronGeometry(1.45,1),material(0x315a48));
    crown.position.set(x,2.55,z); crown.castShadow=true;world.add(crown);
  }
  for(let i=0;i<18;i++) {
    const x=(Math.random()-.5)*82,z=(Math.random()-.5)*82;
    if(Math.abs(x%15)<4&&Math.abs(z%15)<4) continue;
    const mesh=box(world,x,.65,z,1.1,1.3,1.1,material(i%2?0x816244:0x68716a));
    props.push({mesh,hp:2,kind:'crate'});
  }
  // Central high-rise identifier and lit roof beacon.
  const beacon=new THREE.PointLight(0x68e5de,3,18);beacon.position.set(0,59,0);world.add(beacon);
  const beaconMesh=new THREE.Mesh(new THREE.SphereGeometry(.4,12,10),new THREE.MeshBasicMaterial({color:0x72f4ea}));
  beaconMesh.position.copy(beacon.position);world.add(beaconMesh);
}

const botMat=material(0x9d6e4b), botDark=material(0x26383b), botHead=material(0xb78a68);
function createBot(x,z,role) {
  const root=new THREE.Group();
  const torso=box(root,0,1.05,0,.64,1,.4,botMat);
  box(root,0,1.72,0,.43,.42,.42,botHead);
  box(root,0,.36,0,.52,.46,.38,botDark);
  box(root,.42,1.12,-.04,.67,.13,.14,botDark);
  // Discernible role markings.
  const roleColor=role==='marksman'?0xd1b956:role==='flanker'?0x49b6a6:0xc46d60;
  box(root,0,1.1,.213,.35,.13,.035,material(roleColor),false);
  root.position.set(x,0,z);root.castShadow=true;world.add(root);
  bots.push({root,hp:100,alive:true,role,think:0,fire:0,alert:0,angle:Math.random()*Math.PI*2,roam:0});
}
function clearWorld() {
  while(world.children.length) {
    const o=world.children.pop();
    if(o.geometry)o.geometry.dispose();
    if(o.material){if(Array.isArray(o.material))o.material.forEach(m=>m.dispose());else o.material.dispose()}
  }
  solids.length=0;props.length=0;bots.length=0;
}
function startMatch() {
  clearWorld();createUrbanBlock();
  player.hp=100;player.pos.set(0,1.7,7);player.velocity.set(0,0,0);
  camera.position.copy(player.pos); yaw=0;pitch=0;
  score=0;kills=0;matchTime=0;selectedWeapon=1;reloading=false;
  weaponDefs.forEach(w=>w.ammo=w.mag);
  // Place bots across the surrounding blocks.
  const spots=[[-28,-21],[-22,23],[22,-28],[29,14],[-35,1],[8,-31],[34,-4],[-5,34],[12,25],[2,-42]];
  spots.forEach((p,i)=>createBot(p[0],p[1],['guard','flanker','marksman'][i%3]));
  gameActive=true;paused=false;setScreen(null);$('#hud').classList.remove('hidden');
  renderer.domElement.requestPointerLock?.();clock.start();lastFrame=performance.now();
  say('SECTOR LIVE · HOSTILES CONFIRMED');requestAnimationFrame(frame);
}
function pauseMatch() {
  if(!gameActive)return;
  paused=true;setScreen('pause');document.exitPointerLock?.();
}
function resumeMatch() {
  paused=false;setScreen(null);renderer.domElement.requestPointerLock?.();lastFrame=performance.now();requestAnimationFrame(frame);
}
function finishMatch(victory=false) {
  gameActive=false;document.exitPointerLock?.();$('#hud').classList.add('hidden');
  $('#end-title').textContent=victory?'SECTOR SECURED':'MATCH ENDED';
  $('#end-report').textContent=`${kills} hostiles neutralized · ${score} match points · ${saved.keys} keys in locker.`;
  setScreen('end');
}
function chooseWeapon(n) {
  if(n<0||n>2)return;
  selectedWeapon=n;$('#weaponName').textContent=weaponDefs[n].name;
  if(n===2)say('MARKSMAN RIFLE · RIGHT CLICK TO SCOPE');
  else $('#scope').classList.add('hidden');
}
function reload() {
  const w=weaponDefs[selectedWeapon];
  if(reloading||w.ammo===w.mag)return;
  reloading=true;say('RELOADING');beep(390,.045,'sine',.05);
  setTimeout(()=>{if(!gameActive)return;w.ammo=w.mag;reloading=false;beep(540,.04,'sine',.05);updateHud()},w.reload);
}
function canSee(from,to) {
  const origin=from.clone();origin.y=1.2;
  const dir=to.clone().sub(origin);const distance=dir.length();dir.normalize();
  raycaster.set(origin,dir);raycaster.far=distance;
  const hits=raycaster.intersectObjects(solids,false);
  return hits.length===0;
}
function shoot() {
  if(!gameActive||paused||document.pointerLockElement!==renderer.domElement)return;
  const w=weaponDefs[selectedWeapon],now=performance.now();
  if(reloading||now-lastShot<w.delay)return;
  if(w.ammo<=0){reload();return}
  lastShot=now;w.ammo--;beep(selectedWeapon===2?92:selectedWeapon===1?125:205,.085,'sawtooth',.11);
  const spread=w.spread*(held.ShiftLeft?.7:1);
  const dir=new THREE.Vector3(
    Math.sin(yaw)+(Math.random()-.5)*spread,
    Math.sin(pitch)+(Math.random()-.5)*spread,
    -Math.cos(yaw)+(Math.random()-.5)*spread
  ).normalize();
  raycaster.set(camera.position,dir);raycaster.far=w.range;
  const targets=bots.filter(b=>b.alive).map(b=>b.root);
  const hit=raycaster.intersectObjects([...solids,...targets],true)[0];
  if(hit) {
    const target=bots.find(b=>b.alive&&b.root===hit.object.parent);
    if(target) {
      target.hp-=w.damage;target.alert=3;
      if(target.hp<=0) {
        target.alive=false;world.remove(target.root);kills++;score+=100;saved.score+=100;
        if(kills%3===0){saved.keys++;saved.cases++;say('CASE + KEY EARNED')}
        else say('HOSTILE DOWN');
        persist();beep(480,.08,'sine',.08);
        if(bots.every(b=>!b.alive))finishMatch(true);
      } else {say('HIT CONFIRMED');beep(310,.035,'sine',.05)}
    }
  }
  updateHud();
}
function use() {
  const pos=camera.position.clone();const forward=new THREE.Vector3(Math.sin(yaw),0,-Math.cos(yaw));
  const origin=pos.clone();origin.y=.7;
  raycaster.set(origin,forward);raycaster.far=2.3;
  const hits=raycaster.intersectObjects(world.children,true);
  const ladder=hits.find(h=>h.object.userData.climb);
  if(ladder) {
    camera.position.y=camera.position.y>3?1.7:5.2;
    say(camera.position.y>3?'ROOFTOP ACCESS':'STREET LEVEL');
    return;
  }
  // Interact with nearby movable crates: a fair, visible gentle shove.
  const crate=props.find(p=>p.kind==='crate'&&p.mesh.position.distanceTo(camera.position)<2);
  if(crate){crate.mesh.position.add(forward.multiplyScalar(1.15));say('CRATE MOVED');beep(110,.08,'triangle',.07)}
  else say('NO ACCESS POINT IN REACH');
}
function botUpdate(dt) {
  const playerTarget=camera.position.clone();
  for(const b of bots) {
    if(!b.alive)continue;
    const bp=b.root.position,delta=playerTarget.clone().sub(bp);delta.y=0;
    const d=delta.length(),visible=d<43&&canSee(bp,playerTarget);
    b.think-=dt;b.fire-=dt;
    if(visible)b.alert=3;else b.alert=Math.max(0,b.alert-dt);
    if(b.think<=0) {
      b.think=.32+Math.random()*.75;
      if(b.alert>0) {
        let target=delta.clone().normalize();
        if(b.role==='flanker'&&Math.random()<.65)target.applyAxisAngle(new THREE.Vector3(0,1,0),Math.random()<.5?.9:-.9);
        b.angle=Math.atan2(target.x,target.z);
        if(d>7&&d<31) {
          const speed=(b.role==='flanker'?2.1:1.15)*dt;
          const next=bp.clone().add(target.multiplyScalar(speed));
          if(!blockedAt(next))bp.copy(next);
        } else if(d<4&&Math.random()<.5) {
          const side=new THREE.Vector3(-target.z,0,target.x).multiplyScalar((Math.random()-.5)*dt*2);
          const next=bp.clone().add(side);if(!blockedAt(next))bp.copy(next);
        }
      } else {
        b.angle+=(Math.random()-.5)*1.5;
        if(Math.random()<.65) {
          const next=bp.clone().add(new THREE.Vector3(Math.sin(b.angle),0,Math.cos(b.angle)).multiplyScalar(dt*.7));
          if(!blockedAt(next))bp.copy(next);
        }
      }
    }
    b.root.rotation.y=b.angle;
    if(visible&&d<30&&b.fire<=0) {
      b.fire=(.74+Math.random()*1.2)/config.difficulty;
      const chance=(b.role==='marksman'?.46:.3)*config.difficulty*Math.max(.25,1-d/48);
      if(Math.random()<chance) {
        player.hp=Math.max(0,player.hp-(b.role==='marksman'?14:8));
        beep(68,.04,'square',.045);updateHud();
        if(player.hp<=0)finishMatch(false);
      }
    }
  }
}
function blockedAt(p) {
  if(Math.abs(p.x)>51||Math.abs(p.z)>51)return true;
  for(const s of solids) {
    const b=new THREE.Box3().setFromObject(s);
    if(p.x>b.min.x-.28&&p.x<b.max.x+.28&&p.z>b.min.z-.28&&p.z<b.max.z+.28&&b.max.y>1.2)return true;
  }
  return false;
}
function movePlayer(dt) {
  const forward=new THREE.Vector3(Math.sin(yaw),0,-Math.cos(yaw));
  const right=new THREE.Vector3(Math.cos(yaw),0,Math.sin(yaw));
  const dir=new THREE.Vector3();
  if(held.KeyW||held.ArrowUp)dir.add(forward);
  if(held.KeyS||held.ArrowDown)dir.sub(forward);
  if(held.KeyD)dir.add(right);
  if(held.KeyA)dir.sub(right);
  if(!dir.lengthSq())return;
  dir.normalize().multiplyScalar((held.ShiftLeft?7.1:4.7)*dt);
  const candidate=camera.position.clone();
  candidate.x+=dir.x;if(!blockedAt(candidate))camera.position.x=candidate.x;
  candidate.copy(camera.position);candidate.z+=dir.z;if(!blockedAt(candidate))camera.position.z=candidate.z;
  player.pos.copy(camera.position);
}
function updateHud() {
  $('#health').textContent=player.hp;
  $('#healthMeter').style.width=`${player.hp}%`;
  $('#ammo').innerHTML=`${weaponDefs[selectedWeapon].ammo} <small>/ ${weaponDefs[selectedWeapon].reserve}</small>`;
  $('#weaponName').textContent=weaponDefs[selectedWeapon].name;
  $('#matchScore').textContent=`${score} PTS · ${kills} KILLS`;
  const district=camera.position.x<-18?'OLD TOWN':camera.position.x>18?'RIVERSIDE':camera.position.z<-18?'FINANCIAL':'CENTRAL DISTRICT';
  $('#district').textContent=district;
  $('#location').textContent=camera.position.y>3?'ROOFTOPS':'STREET LEVEL';
  drawMinimap();
}
function drawMinimap() {
  const c=$('#minimap'),g=c.getContext('2d'),w=c.width,h=c.height;
  g.clearRect(0,0,w,h);g.fillStyle='#122329';g.fillRect(0,0,w,h);
  const scale=w/110,ox=w/2,oz=h/2;
  // City block silhouettes and streets.
  for(let x=-45;x<=45;x+=15)for(let z=-45;z<=45;z+=15) {
    g.fillStyle='#54615f';g.fillRect(ox+(x-5)*scale,oz+(z-5)*scale,10*scale,10*scale);
  }
  for(const b of bots)if(b.alive){g.fillStyle='#e36d5e';g.beginPath();g.arc(ox+b.root.position.x*scale,oz+b.root.position.z*scale,2.6,0,7);g.fill()}
  g.fillStyle='#5cf2e7';g.beginPath();g.arc(ox+camera.position.x*scale,oz+camera.position.z*scale,3.4,0,7);g.fill();
  g.strokeStyle='#5cf2e7';g.beginPath();g.moveTo(ox+camera.position.x*scale,oz+camera.position.z*scale);g.lineTo(ox+(camera.position.x+Math.sin(yaw)*4)*scale,oz+(camera.position.z-Math.cos(yaw)*4)*scale);g.stroke();
}
function animateWorld(dt) {
  matchTime+=dt;
  const phase=.5+.5*Math.sin(matchTime*.012);
  sun.intensity=1.4+phase*.9;hemi.intensity=1.25+phase*.5;
  scene.fog.color.setHSL(.53,.12,.34+phase*.12);
  scene.background.copy(scene.fog.color);
  for(const p of props)if(p.light)p.light.intensity=.42+Math.random()*.28;
}
function frame(now) {
  if(!gameActive||paused)return;
  const dt=Math.min(.035,(now-lastFrame)/1000||0);lastFrame=now;
  movePlayer(dt);botUpdate(dt);animateWorld(dt);updateHud();
  renderer.render(scene,camera);
  requestAnimationFrame(frame);
}
function resize() {
  camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(devicePixelRatio*config.quality,1.8));
  renderer.setSize(innerWidth,innerHeight);
}
addEventListener('resize',resize);
document.addEventListener('mousemove',e=>{
  if(gameActive&&!paused&&document.pointerLockElement===canvas) {
    yaw-=e.movementX*.002*config.sens;
    pitch=Math.max(-1.25,Math.min(1.25,pitch-e.movementY*.002*config.sens));
    camera.rotation.set(pitch,yaw,0);
  }
});
document.addEventListener('keydown',e=>{
  held[e.code]=true;
  if(e.code==='Escape'&&gameActive){paused?resumeMatch():pauseMatch()}
  if(!gameActive||paused)return;
  if(e.code==='KeyR')reload();
  if(e.code==='KeyE')use();
  if(e.code==='Digit1')chooseWeapon(0);
  if(e.code==='Digit2')chooseWeapon(1);
  if(e.code==='Digit3')chooseWeapon(2);
});
document.addEventListener('keyup',e=>held[e.code]=false);
canvas.addEventListener('click',()=>{
  if(gameActive&&!paused){canvas.requestPointerLock?.();shoot()}
});
document.addEventListener('mousedown',e=>{
  if(e.button===2&&gameActive&&selectedWeapon===2)$('#scope').classList.remove('hidden');
});
document.addEventListener('mouseup',e=>{if(e.button===2)$('#scope').classList.add('hidden')});
document.addEventListener('contextmenu',e=>{if(gameActive)e.preventDefault()});

$('#play').onclick=startMatch;
$('#play-again').onclick=startMatch;
$('#resume').onclick=resumeMatch;
$('#restart').onclick=startMatch;
$('#open-settings').onclick=()=>setScreen('settings');
$('#open-locker').onclick=()=>{refreshLocker();setScreen('locker')};
$('#pause-title').onclick=()=>{gameActive=false;$('#hud').classList.add('hidden');setScreen('title');document.exitPointerLock?.()};
$('#end-title-button').onclick=()=>setScreen('title');
document.querySelectorAll('.back').forEach(b=>b.onclick=()=>setScreen('title'));
$('#sensitivity').oninput=e=>{config.sens=+e.target.value;$('#sensOut').value=e.target.value};
$('#volume').oninput=e=>{config.volume=+e.target.value;$('#volumeOut').value=Math.round(config.volume*100)+'%'};
$('#quality').onchange=e=>{config.quality=+e.target.value;resize()};
$('#difficulty').onchange=e=>config.difficulty=+e.target.value;

const rewards=[['Signal Red',40],['Metro Blue',30],['Night Grid',20],['Goldline',9],['Prism',1]];
function refreshLocker() {
  $('#locker-data').innerHTML=
    `<div class="reward-row"><span>Lifetime score</span><b>${saved.score}</b></div>
     <div class="reward-row"><span>Cases</span><b>${saved.cases}</b></div>
     <div class="reward-row"><span>Keys</span><b>${saved.keys}</b></div>
     <div class="reward-row"><span>Owned skins</span><b>${saved.skins.join(', ')}</b></div>`;
}
$('#open-case').onclick=()=>{
  if(!saved.cases||!saved.keys){$('#case-details').textContent='Earn cases and keys by eliminating three hostiles in a match.';return}
  $('#case-details').innerHTML='Possible rewards (exact odds):'+rewards.map(([n,p])=>`<div class="reward-row"><span>${n}</span><b>${p}%</b></div>`).join('')+'<button id="roll-case">OPEN CASE (SKIPPABLE)</button>';
  $('#roll-case').onclick=()=>{
    let r=Math.random()*100,acc=0;const prize=rewards.find(x=>(acc+=x[1])>=r)[0];
    saved.cases--;saved.keys--;if(!saved.skins.includes(prize))saved.skins.push(prize);
    persist();refreshLocker();$('#case-details').textContent=`Unlocked ${prize}. Cosmetic only.`;beep(620,.16,'sine',.08);
  };
};
$('#buy-skin').onclick=()=>{
  if(saved.score<150){$('#case-details').textContent='Score 150 points in matches to unlock the basic skin.';return}
  saved.score-=150;saved.skins.push('Concrete');persist();refreshLocker();
  $('#case-details').textContent='Concrete skin unlocked directly.';
};

function boot() {
  try {
    createUrbanBlock();
    // Give the title screen a live, gently animated establishing view.
    camera.position.set(0,2,13);camera.rotation.set(-.08,0,0);
    for(let i=0;i<4;i++)createBot([-15,15,-31,31][i],[-22,-22,22,22][i],'guard');
    scene.remove(...bots.map(b=>b.root));bots.length=0;
    function titleRender(t) {
      if(!gameActive){camera.position.x=Math.sin(t*.00008)*1.5;camera.rotation.y=Math.sin(t*.00008)*.035;renderer.render(scene,camera);requestAnimationFrame(titleRender)}
    }
    requestAnimationFrame(titleRender);
    $('#loading').classList.add('hidden');
  } catch(err) {
    $('#loading').textContent='Could not initialize graphics. Try a current desktop browser with WebGL enabled.';
    console.error(err);
  }
}
boot();
})();
