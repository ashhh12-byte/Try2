import * as THREE from 'three';
import * as CANNON from 'cannon-es';

// =========================================================
// CONFIG & STATE
// =========================================================
const BASE_ALT_M = 850; // Maldevta
const TOP_ALT_M = 1520; // Sarona
const WORLD_SIZE = 1000;
const SEGMENTS = 128;

const state = {
  started: false,
  vehicleType: 'suv', // 'suv' | 'bus'
  cameraMode: 0, // 0: chase, 1: hood, 2: cockpit
  steerMode: 'wheel', // 'wheel' | 'buttons'
  gear: 'D', // 'D' | 'L' | 'R'
  handbrake: false,
  lightsOn: true,
  wipersOn: false,
  gas: 0,
  brake: 0,
  steer: 0,
  keys: {},
  customDEMData: null,
};

// =========================================================
// PROCEDURAL PBR CANVAS TEXTURES
// =========================================================
function createAsphaltTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#33363b';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4000; i++) {
    const v = 35 + Math.floor(Math.random() * 42);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  // Center dashed yellow line
  ctx.fillStyle = '#d9b44a';
  ctx.fillRect(124, 16, 8, 96);
  ctx.fillRect(124, 144, 8, 96);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 24);
  return tex;
}

function createTerrainTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#4c5c38';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5000; i++) {
    const r = 60 + Math.random() * 45;
    const g = 75 + Math.random() * 45;
    const b = 40 + Math.random() * 28;
    ctx.fillStyle = `rgb(${r|0},${g|0},${b|0})`;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 3, 3);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(28, 28);
  return tex;
}

// =========================================================
// WEB AUDIO SYNTHESIZER (NO EXTERNAL MP3s)
// =========================================================
class VehicleAudio {
  constructor() {
    this.ctx = null;
    this.ready = false;
  }
  init(type) {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();

    if (this.osc) {
      try { this.osc.stop(); this.osc2.stop(); } catch (_) {}
    }
    this.osc = this.ctx.createOscillator();
    this.osc2 = this.ctx.createOscillator();
    this.gain = this.ctx.createGain();
    this.filter = this.ctx.createBiquadFilter();

    if (type === 'bus') {
      this.osc.type = 'sawtooth';
      this.osc2.type = 'triangle';
      this.filter.type = 'lowpass';
      this.filter.frequency.value = 260;
    } else {
      this.osc.type = 'triangle';
      this.osc2.type = 'sawtooth';
      this.filter.type = 'lowpass';
      this.filter.frequency.value = 520;
    }

    this.gain.gain.value = 0.04;
    this.osc.connect(this.filter);
    this.osc2.connect(this.filter);
    this.filter.connect(this.gain);
    this.gain.connect(this.ctx.destination);
    this.osc.start();
    this.osc2.start();
    this.ready = true;
  }
  update(rpm, load, isBus) {
    if (!this.ready) return;
    const base = isBus ? 38 + (rpm / 3000) * 62 : 55 + (rpm / 6000) * 145;
    this.osc.frequency.setTargetAtTime(base, this.ctx.currentTime, 0.05);
    this.osc2.frequency.setTargetAtTime(base * (isBus ? 0.5 : 2.0), this.ctx.currentTime, 0.05);
    this.gain.gain.setTargetAtTime(0.03 + load * 0.06, this.ctx.currentTime, 0.08);
  }
  playAirBrake() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const bufferSize = this.ctx.sampleRate * 0.35;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800;
    const g = this.ctx.createGain();
    g.gain.value = 0.14;
    noise.connect(bp);
    bp.connect(g);
    g.connect(this.ctx.destination);
    noise.start();
  }
}
const audio = new VehicleAudio();

// =========================================================
// THREE.JS SCENE (8GB MOBILE OPTIMIZED)
// =========================================================
const container = document.getElementById('game-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xc9b498);
scene.fog = new THREE.FogExp2(0xc9b498, 0.0022);

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.2, 1600);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

// Golden-hour Lighting
const hemiLight = new THREE.HemisphereLight(0xffe7c2, 0x3b4d34, 0.9);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfff1d6, 1.65);
sunLight.position.set(120, 180, 90);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(1024, 1024);
const d = 55;
sunLight.shadow.camera.left = -d;
sunLight.shadow.camera.right = d;
sunLight.shadow.camera.top = d;
sunLight.shadow.camera.bottom = -d;
sunLight.shadow.camera.near = 10;
sunLight.shadow.camera.far = 420;
scene.add(sunLight);
scene.add(sunLight.target);

// Distant Snow-Dusted Himalayan Peaks
function addHimalayanPeaks() {
  const peakMat = new THREE.MeshStandardMaterial({
    color: 0xeef3f8,
    roughness: 0.9,
    flatShading: true
  });
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2;
    const dist = 780 + Math.random() * 160;
    const h = 210 + Math.random() * 160;
    const r = 110 + Math.random() * 90;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), peakMat);
    cone.position.set(Math.cos(angle) * dist, h * 0.42 + 40, Math.sin(angle) * dist);
    scene.add(cone);
  }
}
addHimalayanPeaks();

// =========================================================
// CANNON-ES PHYSICS WORLD
// =========================================================
const world = new CANNON.World({
  gravity: new CANNON.Vec3(0, -9.82, 0)
});
world.broadphase = new CANNON.SAPBroadphase(world);
world.defaultContactMaterial.friction = 0.72;

// =========================================================
// TERRAIN, ROAD SPLINE & DEM HEIGHTMAP HOOK
// =========================================================
let terrainMesh = null;
let terrainBody = null;
let roadMesh = null;
let treeInst = null;
let rockInst = null;

function getRoadCenterX(z) {
  // Smooth Himalayan hairpin S-bends climbing in -Z
  return Math.sin(z * 0.018) * 75 + Math.sin(z * 0.0065) * 45;
}

function proceduralHeight(x, z) {
  // Climbing from z = 250 (Maldevta ~0) to z = -450 (Sarona ~135)
  const climb = Math.max(0, (250 - z) * 0.16);
  const roadX = getRoadCenterX(z);
  const distToRoad = Math.abs(x - roadX);
  const roadHalf = 7.5;

  let ridge = climb;
  if (distToRoad > roadHalf) {
    const t = distToRoad - roadHalf;
    const side = x > roadX ? 1 : -1;
    // Steep valley cliff on one side, hillside wall on the other
    ridge += side < 0 ? Math.min(48, t * 0.45) : -Math.min(55, t * 0.42);
    ridge += Math.sin(x * 0.04) * Math.cos(z * 0.04) * Math.min(6, t * 0.1);
  }
  return ridge;
}

function sampleHeight(x, z) {
  if (state.customDEMData) {
    const { data, width, height } = state.customDEMData;
    const u = Math.min(1, Math.max(0, (x + WORLD_SIZE / 2) / WORLD_SIZE));
    const v = Math.min(1, Math.max(0, (z + WORLD_SIZE / 2) / WORLD_SIZE));
    const px = Math.floor(u * (width - 1));
    const py = Math.floor(v * (height - 1));
    const idx = (py * width + px) * 4;
    return (data[idx] / 255) * 180;
  }
  return proceduralHeight(x, z);
}

function buildTerrain() {
  if (terrainMesh) { scene.remove(terrainMesh); terrainMesh.geometry.dispose(); }
  if (roadMesh) { scene.remove(roadMesh); roadMesh.geometry.dispose(); }
  if (terrainBody) world.removeBody(terrainBody);
  if (treeInst) scene.remove(treeInst);
  if (rockInst) scene.remove(rockInst);

  const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, SEGMENTS, SEGMENTS);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, sampleHeight(x, z));
  }
  geo.computeVertexNormals();

  terrainMesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ map: createTerrainTexture(), roughness: 0.96, metalness: 0.02 })
  );
  terrainMesh.receiveShadow = true;
  scene.add(terrainMesh);

  // Heightfield Physics Matrix
  const matrix = [];
  const step = WORLD_SIZE / SEGMENTS;
  for (let i = 0; i <= SEGMENTS; i++) {
    const col = [];
    for (let j = 0; j <= SEGMENTS; j++) {
      const x = -WORLD_SIZE / 2 + i * step;
      const z = WORLD_SIZE / 2 - j * step;
      col.push(sampleHeight(x, z));
    }
    matrix.push(col);
  }
  const hfShape = new CANNON.Heightfield(matrix, { elementSize: step });
  terrainBody = new CANNON.Body({ mass: 0 });
  terrainBody.addShape(hfShape);
  terrainBody.position.set(-WORLD_SIZE / 2, 0, WORLD_SIZE / 2);
  terrainBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(terrainBody);

  // Build Visual Asphalt Road Ribbon
  const roadPts = [];
  const rGeo = new THREE.BufferGeometry();
  const verts = [];
  const uvs = [];
  const indices = [];
  const rWidth = 10.5;
  let vi = 0;
  for (let z = 240; z >= -360; z -= 6) {
    const rx = getRoadCenterX(z);
    const ry = sampleHeight(rx, z) + 0.14;
    verts.push(rx - rWidth / 2, ry, z, rx + rWidth / 2, ry, z);
    uvs.push(0, (240 - z) * 0.05, 1, (240 - z) * 0.05);
    if (vi > 0) {
      const a = vi - 2, b = vi - 1, c = vi, d = vi + 1;
      indices.push(a, c, b, b, c, d);
    }
    vi += 2;
  }
  rGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  rGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  rGeo.setIndex(indices);
  rGeo.computeVertexNormals();
  roadMesh = new THREE.Mesh(
    rGeo,
    new THREE.MeshStandardMaterial({ map: createAsphaltTexture(), roughness: 0.85 })
  );
  roadMesh.receiveShadow = true;
  scene.add(roadMesh);

  // Instanced Pine / Sal Trees
  const treeCount = 260;
  const treeGeo = new THREE.ConeGeometry(2.6, 11, 6);
  treeGeo.translate(0, 5.5, 0);
  const treeMat = new THREE.MeshStandardMaterial({ color: 0x264428, roughness: 0.9 });
  treeInst = new THREE.InstancedMesh(treeGeo, treeMat, treeCount);
  const dummy = new THREE.Object3D();
  let tIdx = 0;
  for (let i = 0; i < 600 && tIdx < treeCount; i++) {
    const z = 240 - Math.random() * 600;
    const roadX = getRoadCenterX(z);
    const offset = (Math.random() > 0.5 ? 1 : -1) * (10 + Math.random() * 65);
    const x = roadX + offset;
    const y = sampleHeight(x, z);
    dummy.position.set(x, y - 0.5, z);
    const s = 0.75 + Math.random() * 0.85;
    dummy.scale.set(s, s, s);
    dummy.rotation.y = Math.random() * Math.PI * 2;
    dummy.updateMatrix();
    treeInst.setMatrixAt(tIdx++, dummy.matrix);
  }
  scene.add(treeInst);

  // Instanced Rocks
  const rockCount = 120;
  const rockGeo = new THREE.DodecahedronGeometry(1.4, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x726d66, roughness: 0.95 });
  rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  for (let i = 0; i < rockCount; i++) {
    const z = 240 - Math.random() * 600;
    const x = getRoadCenterX(z) + (Math.random() > 0.5 ? 1 : -1) * (6.5 + Math.random() * 4);
    const y = sampleHeight(x, z);
    dummy.position.set(x, y, z);
    const s = 0.6 + Math.random() * 1.1;
    dummy.scale.set(s, s * 0.7, s);
    dummy.rotation.set(Math.random(), Math.random(), Math.random());
    dummy.updateMatrix();
    rockInst.setMatrixAt(i, dummy.matrix);
  }
  scene.add(rockInst);
}

// Public Hooks for Real DEM & GeoJSON Road
export function loadDEMHeightmap(imageElement) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.drawImage(imageElement, 0, 0, 128, 128);
  state.customDEMData = {
    data: ctx.getImageData(0, 0, 128, 128).data,
    width: 128,
    height: 128
  };
  buildTerrain();
  resetVehicle();
}

export function loadGeoJSONRoad(geojson) {
  console.log('GeoJSON Road Hook received:', geojson);
}

buildTerrain();

// =========================================================
// VEHICLE BUILDER (SUV & BUSSID-STYLE MOUNTAIN BUS)
// =========================================================
let vehicle, chassisBody, chassisMesh, wheelMeshes = [];
let steeringWheelMesh, brakeLightMat, headLightL, headLightR, wiperL, wiperR;

function buildVehicle(type) {
  if (vehicle) vehicle.removeFromWorld(world);
  if (chassisMesh) scene.remove(chassisMesh);
  wheelMeshes.forEach(m => scene.remove(m));
  wheelMeshes = [];

  const isBus = type === 'bus';
  const mass = isBus ? 6200 : 1450;
  const w = isBus ? 2.45 : 1.85;
  const h = isBus ? 2.2 : 1.1;
  const l = isBus ? 8.2 : 4.2;
  const wheelRadius = isBus ? 0.52 : 0.38;

  chassisBody = new CANNON.Body({ mass });
  chassisBody.addShape(new CANNON.Box(new CANNON.Vec3(w / 2, h / 2, l / 2)));
  const startZ = 220;
  const startX = getRoadCenterX(startZ);
  chassisBody.position.set(startX, sampleHeight(startX, startZ) + 2.4, startZ);
  chassisBody.angularDamping = 0.35;

  vehicle = new CANNON.RaycastVehicle({ chassisBody });

  const wheelOptions = {
    radius: wheelRadius,
    directionLocal: new CANNON.Vec3(0, -1, 0),
    suspensionStiffness: isBus ? 24 : 38,
    suspensionRestLength: isBus ? 0.55 : 0.4,
    frictionSlip: isBus ? 2.1 : 1.8,
    dampingRelaxation: isBus ? 2.4 : 2.8,
    dampingCompression: isBus ? 4.2 : 4.4,
    maxSuspensionForce: 100000,
    rollInfluence: isBus ? 0.08 : 0.04,
    axleLocal: new CANNON.Vec3(-1, 0, 0),
    chassisConnectionPointLocal: new CANNON.Vec3(),
    maxSuspensionTravel: isBus ? 0.45 : 0.3,
    customSlidingRotationalSpeed: -30,
    useCustomSlidingRotationalSpeed: true,
  };

  const zOff = isBus ? 2.75 : 1.35;
  const xOff = isBus ? 1.15 : 0.88;
  const yOff = isBus ? -0.65 : -0.35;
  [
    [-xOff, yOff, -zOff],
    [xOff, yOff, -zOff],
    [-xOff, yOff, zOff],
    [xOff, yOff, zOff],
  ].forEach(pt => {
    wheelOptions.chassisConnectionPointLocal.set(pt[0], pt[1], pt[2]);
    vehicle.addWheel(wheelOptions);
  });

  vehicle.addToWorld(world);

  // Visual Chassis Group
  chassisMesh = new THREE.Group();
  const bodyColor = isBus ? 0xd93829 : 0x2b6cb0;
  const bodyMat = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.42, metalness: 0.28 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x99ccff, transparent: true, opacity: 0.35, roughness: 0.1 });

  const mainBox = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), bodyMat);
  mainBox.castShadow = true;
  chassisMesh.add(mainBox);

  // Transparent Windshield
  const windshield = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.9, h * 0.46), glassMat);
  windshield.position.set(0, h * 0.18, -l / 2 - 0.02);
  windshield.rotation.y = Math.PI;
  chassisMesh.add(windshield);

  // Side Mirrors
  const mirrorMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a });
  const mL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.28, 0.12), mirrorMat);
  mL.position.set(-w / 2 - 0.14, h * 0.18, -l / 2 + 0.5);
  const mR = mL.clone();
  mR.position.x = w / 2 + 0.14;
  chassisMesh.add(mL, mR);

  // Wipers
  const wiperGeo = new THREE.BoxGeometry(0.05, 0.55, 0.04);
  wiperGeo.translate(0, 0.27, 0);
  wiperL = new THREE.Mesh(wiperGeo, mirrorMat);
  wiperL.position.set(-w * 0.22, h * 0.0, -l / 2 - 0.04);
  wiperR = new THREE.Mesh(wiperGeo, mirrorMat);
  wiperR.position.set(w * 0.22, h * 0.0, -l / 2 - 0.04);
  chassisMesh.add(wiperL, wiperR);

  // Brake Lights
  brakeLightMat = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0x000000 });
  const blL = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.18, 0.06), brakeLightMat);
  blL.position.set(-w * 0.35, -h * 0.2, l / 2 + 0.02);
  const blR = blL.clone();
  blR.position.x = w * 0.35;
  chassisMesh.add(blL, blR);

  // Headlights (SpotLights)
  headLightL = new THREE.SpotLight(0xfff5d6, 3.2, 65, Math.PI / 5, 0.45);
  headLightL.position.set(-w * 0.35, -h * 0.2, -l / 2 - 0.05);
  const tL = new THREE.Object3D();
  tL.position.set(-w * 0.35, -1.2, -l / 2 - 22);
  chassisMesh.add(tL);
  headLightL.target = tL;

  headLightR = headLightL.clone();
  headLightR.position.x = w * 0.35;
  const tR = new THREE.Object3D();
  tR.position.set(w * 0.35, -1.2, -l / 2 - 22);
  chassisMesh.add(tR);
  headLightR.target = tR;
  chassisMesh.add(headLightL, headLightR);

  // Cockpit Steering Wheel
  steeringWheelMesh = new THREE.Mesh(
    new THREE.TorusGeometry(0.22, 0.03, 8, 20),
    new THREE.MeshStandardMaterial({ color: 0x222222 })
  );
  steeringWheelMesh.position.set(isBus ? -0.58 : -0.42, h * 0.12, -l / 2 + 0.72);
  chassisMesh.add(steeringWheelMesh);

  scene.add(chassisMesh);

  // Visual Wheels
  const wheelGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, isBus ? 0.36 : 0.28, 18);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: 0.9 });
  vehicle.wheelInfos.forEach(() => {
    const wm = new THREE.Mesh(wheelGeo, wheelMat);
    wm.castShadow = true;
    scene.add(wm);
    wheelMeshes.push(wm);
  });
}

function resetVehicle() {
  buildVehicle(state.vehicleType);
}

// =========================================================
// UI & TOUCH CONTROLS
// =========================================================
document.querySelectorAll('.vehicle-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.vehicle-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.vehicleType = btn.dataset.vehicle;
  });
});

document.getElementById('start-btn').addEventListener('click', () => {
  document.getElementById('menu-overlay').classList.add('hidden');
  document.getElementById('hud').classList.remove('hidden');
  state.started = true;
  buildVehicle(state.vehicleType);
  audio.init(state.vehicleType);
});

document.getElementById('btn-cam').addEventListener('click', e => {
  state.cameraMode = (state.cameraMode + 1) % 3;
  e.target.textContent = ['CAM: CHASE', 'CAM: HOOD', 'CAM: COCKPIT'][state.cameraMode];
});

document.getElementById('btn-ctrl-mode').addEventListener('click', e => {
  state.steerMode = state.steerMode === 'wheel' ? 'buttons' : 'wheel';
  document.getElementById('wheel-container').classList.toggle('hidden', state.steerMode !== 'wheel');
  document.getElementById('btn-steer-container').classList.toggle('hidden', state.steerMode !== 'buttons');
  e.target.textContent = state.steerMode === 'wheel' ? 'WHEEL' : 'BUTTONS';
});

document.getElementById('btn-lights').addEventListener('click', e => {
  state.lightsOn = !state.lightsOn;
  e.target.classList.toggle('active', state.lightsOn);
});

document.getElementById('btn-wipers').addEventListener('click', e => {
  state.wipersOn = !state.wipersOn;
  e.target.classList.toggle('active', state.wipersOn);
});

document.getElementById('btn-reset').addEventListener('click', resetVehicle);

document.getElementById('dem-upload').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  const img = new Image();
  img.onload = () => loadDEMHeightmap(img);
  img.src = URL.createObjectURL(file);
});

document.querySelectorAll('.gear-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.gear-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.gear = btn.dataset.gear;
  });
});

const hbBtn = document.getElementById('btn-handbrake');
hbBtn.addEventListener('click', () => {
  state.handbrake = !state.handbrake;
  hbBtn.classList.toggle('active', state.handbrake);
  if (state.handbrake && state.vehicleType === 'bus') audio.playAirBrake();
});

// Pedals
function bindHold(el, onDown, onUp) {
  el.addEventListener('pointerdown', e => { e.preventDefault(); el.classList.add('pressed'); onDown(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev =>
    el.addEventListener(ev, () => { el.classList.remove('pressed'); onUp(); })
  );
}
bindHold(document.getElementById('pedal-gas'), () => state.gas = 1, () => state.gas = 0);
bindHold(document.getElementById('pedal-brake'), () => {
  state.brake = 1;
  if (state.vehicleType === 'bus') audio.playAirBrake();
}, () => state.brake = 0);
bindHold(document.getElementById('steer-left'), () => state.steer = 0.55, () => state.steer = 0);
bindHold(document.getElementById('steer-right'), () => state.steer = -0.55, () => state.steer = 0);

// Touch Steering Wheel Drag
const wheelEl = document.getElementById('touch-wheel');
let wheelDragging = false;
let wheelStartAngle = 0;
wheelEl.addEventListener('pointerdown', e => {
  wheelDragging = true;
  const r = wheelEl.getBoundingClientRect();
  wheelStartAngle = Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
  wheelEl.setPointerCapture(e.pointerId);
});
wheelEl.addEventListener('pointermove', e => {
  if (!wheelDragging) return;
  const r = wheelEl.getBoundingClientRect();
  const a = Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
  let diff = a - wheelStartAngle;
  diff = Math.max(-1.6, Math.min(1.6, diff));
  state.steer = -diff * 0.35;
  wheelEl.style.transform = `rotate(${(diff * 180) / Math.PI}deg)`;
});
['pointerup', 'pointercancel'].forEach(ev =>
  wheelEl.addEventListener(ev, () => {
    wheelDragging = false;
    state.steer = 0;
    wheelEl.style.transform = 'rotate(0deg)';
  })
);

// Keyboard Support
window.addEventListener('keydown', e => { state.keys[e.code] = true; });
window.addEventListener('keyup', e => { state.keys[e.code] = false; });

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// =========================================================
// MAIN LOOP
// =========================================================
const hudAlt = document.getElementById('hud-alt');
const hudSpeed = document.getElementById('hud-speed');
const hudRpm = document.getElementById('hud-rpm');
const hudFps = document.getElementById('hud-fps');

let lastTime = performance.now();
let frames = 0, fpsTimer = 0, wiperT = 0;

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  frames++;
  fpsTimer += dt;
  if (fpsTimer >= 0.5) {
    hudFps.textContent = Math.round(frames / fpsTimer);
    frames = 0;
    fpsTimer = 0;
  }

  if (!state.started || !vehicle) {
    camera.position.set(18, sampleHeight(0, 220) + 18, 250);
    camera.lookAt(getRoadCenterX(180), sampleHeight(getRoadCenterX(180), 180), 180);
    renderer.render(scene, camera);
    return;
  }

  // Merge keyboard input
  const gasIn = state.gas || (state.keys['KeyW'] || state.keys['ArrowUp'] ? 1 : 0);
  const brakeIn = state.brake || (state.keys['KeyS'] || state.keys['ArrowDown'] ? 1 : 0);
  let steerIn = state.steer;
  if (state.keys['KeyA'] || state.keys['ArrowLeft']) steerIn = 0.52;
  if (state.keys['KeyD'] || state.keys['ArrowRight']) steerIn = -0.52;

  const isBus = state.vehicleType === 'bus';
  const maxForce = isBus
    ? (state.gear === 'L' ? 22000 : 14500)
    : (state.gear === 'L' ? 5200 : 3600);
  const dir = state.gear === 'R' ? -1 : 1;
  const force = state.handbrake ? 0 : -gasIn * maxForce * dir;

  vehicle.applyEngineForce(force, 2);
  vehicle.applyEngineForce(force, 3);
  vehicle.setSteeringValue(steerIn * (isBus ? 0.65 : 0.9), 0);
  vehicle.setSteeringValue(steerIn * (isBus ? 0.65 : 0.9), 1);

  const brakeForce = state.handbrake ? (isBus ? 1600 : 400) : brakeIn * (isBus ? 950 : 220);
  for (let i = 0; i < 4; i++) vehicle.setBrake(brakeForce, i);

  world.step(1 / 60, dt, 3);

  // Sync Chassis & Wheels
  chassisMesh.position.copy(chassisBody.position);
  chassisMesh.quaternion.copy(chassisBody.quaternion);
  for (let i = 0; i < 4; i++) {
    vehicle.updateWheelTransform(i);
    const t = vehicle.wheelInfos[i].worldTransform;
    wheelMeshes[i].position.copy(t.position);
    wheelMeshes[i].quaternion.copy(t.quaternion);
  }

  // Details
  if (steeringWheelMesh) steeringWheelMesh.rotation.z = steerIn * 2.2;
  if (brakeLightMat) brakeLightMat.emissive.setHex(brakeIn > 0 || state.handbrake ? 0xff1111 : 0x000000);
  if (headLightL) {
    headLightL.intensity = state.lightsOn ? 3.2 : 0;
    headLightR.intensity = state.lightsOn ? 3.2 : 0;
  }
  if (state.wipersOn && wiperL) {
    wiperT += dt * 4.5;
    const ang = Math.sin(wiperT) * 0.85;
    wiperL.rotation.z = ang;
    wiperR.rotation.z = ang;
  }

  // Shadow Frustum follows player
  sunLight.position.set(chassisBody.position.x + 60, chassisBody.position.y + 90, chassisBody.position.z + 50);
  sunLight.target.position.copy(chassisBody.position);

  // Camera Modes
  if (state.cameraMode === 0) {
    const off = new THREE.Vector3(0, isBus ? 5.2 : 3.2, isBus ? 14.5 : 8.5);
    off.applyQuaternion(chassisMesh.quaternion);
    camera.position.lerp(chassisMesh.position.clone().add(off), 0.14);
    camera.lookAt(chassisMesh.position.x, chassisMesh.position.y + 1.0, chassisMesh.position.z);
  } else if (state.cameraMode === 1) {
    const off = new THREE.Vector3(0, isBus ? 1.2 : 0.75, isBus ? -4.1 : -2.1);
    off.applyQuaternion(chassisMesh.quaternion);
    camera.position.copy(chassisMesh.position.clone().add(off));
    const look = new THREE.Vector3(0, 0, -25).applyQuaternion(chassisMesh.quaternion).add(chassisMesh.position);
    camera.lookAt(look);
  } else {
    const off = new THREE.Vector3(isBus ? -0.58 : -0.42, isBus ? 0.55 : 0.38, isBus ? -3.2 : -1.25);
    off.applyQuaternion(chassisMesh.quaternion);
    camera.position.copy(chassisMesh.position.clone().add(off));
    const look = new THREE.Vector3(0, -0.2, -25).applyQuaternion(chassisMesh.quaternion).add(chassisMesh.position);
    camera.lookAt(look);
  }

  // HUD & Audio
  const speedKmh = Math.round(chassisBody.velocity.length() * 3.6);
  const alt = Math.round(BASE_ALT_M + (chassisBody.position.y / 135) * (TOP_ALT_M - BASE_ALT_M));
  const rpm = Math.round((isBus ? 650 : 850) + speedKmh * (isBus ? 35 : 70) + gasIn * 900);
  hudAlt.textContent = alt;
  hudSpeed.textContent = speedKmh;
  hudRpm.textContent = rpm;
  audio.update(rpm, gasIn, isBus);

  renderer.render(scene, camera);
}

requestAnimationFrame(animate);
