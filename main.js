import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const main = document.querySelector('main');
const canvas = document.querySelector('#scene');
const status = document.querySelector('#status');
const landscape = document.querySelector('#landscape');
const presets = document.querySelectorAll('[data-view]');

// Minimum horizontal and vertical half-frame tangents keep each subject in frame on rotation.
const views = {
  entrance: { eye: [7.35, 2.28, -3.24], target: [0.74, 1.57, -4.21], frame: [0.49, 0.40] },
  upstairs: { eye: [5.70, 5.17, -3.35], target: [0.64, 4.98, -4.28], frame: [0.60, 0.37] },
  overview: { eye: [20, 23, 43], target: [-2.1, 1.45, 2.6], frame: [0.37, 0.30] },
  gate: { eye: [2, 5.2, 28], target: [4.2, 2.9, 13], frame: [0.38, 0.39] },
  terrace: { eye: [-9, 10, 12], target: [-1.4, 4.9, -3], frame: [0.54, 0.38] },
  rear: { eye: [-20, 19, -40], target: [-2, 2, -3.5], frame: [0.39, 0.29] },
  fields: { eye: [-15, 34, 63], target: [6.5, 11, 0], frame: [0.41, 0.47] },
};

function showPoster() {
  main.classList.remove('ready');
  status.textContent = '3D viewer unavailable. Showing a still image.';
}

async function start() {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  canvas.addEventListener('webglcontextlost', showPoster);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.15, 300);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = 5;
  controls.maxDistance = 93;
  controls.maxPolarAngle = Math.PI / 2 - 0.025;
  controls.rotateSpeed = 0.65;

  const sun = new THREE.DirectionalLight(0xffefd9, 2.8);
  sun.position.set(46, 56, 22);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, far: 135 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.025;
  sun.shadow.bias = -0.00012;
  sun.shadow.radius = 2;
  scene.add(sun, new THREE.HemisphereLight(0xe9f2ff, 0xffe5cb, 1.70));

  // A bright sky above a green horizon gives the glass and steel outdoor reflections.
  const horizon = new Uint8Array([
    32, 28, 21, 255, 45, 55, 24, 255, 38, 50, 28, 255, 63, 70, 55, 255,
    240, 248, 255, 255, 181, 206, 246, 255, 148, 188, 235, 255, 130, 166, 210, 255,
  ]);
  const pixels = new Uint8Array(256 * 128 * 4);
  for (let band = 0; band < 8; band++) {
    const color = horizon.subarray(4 * band, 4 * band + 4);
    for (let i = 0; i < 4096; i++) pixels.set(color, 4 * (band * 4096 + i));
  }
  const sky = new THREE.DataTexture(pixels, 256, 128);
  sky.mapping = THREE.EquirectangularReflectionMapping;
  sky.magFilter = sky.minFilter = THREE.LinearFilter;
  sky.needsUpdate = true;
  scene.environment = sky;
  scene.environmentIntensity = 0.32;

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), new THREE.ShadowMaterial({ opacity: 0.22 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.501;
  floor.receiveShadow = true;
  scene.add(floor);

  // The Pages build versions the module and models together. Offline URLs are embedded.
  const release = new URL(import.meta.url).search;
  const loader = new GLTFLoader();
  async function loadModel(url) {
    const model = (await loader.loadAsync(url.startsWith('data:') ? url : url + release)).scene;
    if (!model.children.length) throw new Error('Empty model');
    model.traverse(child => {
      if (!child.isMesh) return;
      child.castShadow = child.receiveShadow = true;
      if (child.material.map) child.material.map.anisotropy = 4;
    });
    scene.add(model);
    return model;
  }

  const [, site] = await Promise.all([
    loadModel('./house.glb'),
    loadModel('./site.glb').catch(() => null),
  ]);

  // Only changes to the geometry need a new shadow map. Orbit events share one frame.
  let pending = false;
  function draw() {
    pending = false;
    try {
      if (scene.fog) {
        const range = controls.getDistance();
        scene.fog.near = range + 9;
        scene.fog.far = range + 64;
      }
      renderer.render(scene, camera);
    } catch {
      showPoster();
    }
  }
  function invalidate() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(draw);
  }

  function setLandscape(enabled) {
    if (site) site.visible = enabled;
    floor.visible = !enabled;
    scene.background = new THREE.Color(enabled ? 0xe6edf0 : 0xf4f3f1);
    scene.fog = enabled ? new THREE.Fog(scene.background, 70, 132) : null;
    landscape.setAttribute('aria-checked', String(enabled));
    renderer.shadowMap.needsUpdate = true;
    invalidate();
  }

  let view = views.overview;
  function fit() {
    const [horizontal, vertical] = view.frame;
    camera.aspect = main.clientWidth / main.clientHeight;
    const clearance = Math.max(1, 430 / main.clientHeight);
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.max(vertical * clearance, horizontal / camera.aspect)));
    camera.updateProjectionMatrix();
    invalidate();
  }
  function resize() {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(main.clientWidth, main.clientHeight, false);
    fit();
  }
  function selectView(name) {
    if (name === 'fields' && site && !site.visible) setLandscape(true);
    view = views[name];
    for (const button of presets) button.setAttribute('aria-pressed', String(button.dataset.view === name));
    camera.position.set(...view.eye);
    controls.target.set(...view.target);
    controls.update();
    fit();
  }

  if (site) {
    landscape.disabled = false;
    document.querySelector('[data-view="fields"]').disabled = false;
    landscape.onclick = () => {
      if (site.visible && view === views.fields) selectView('overview');
      setLandscape(!site.visible);
    };
  } else {
    landscape.title = 'Landscape unavailable';
    landscape.setAttribute('aria-label', landscape.title);
  }
  for (const button of presets) button.onclick = () => selectView(button.dataset.view);
  const reset = () => selectView('overview');
  const zoomIn = () => controls.dollyIn(0.8);
  const zoomOut = () => controls.dollyOut(0.8);
  document.querySelector('#reset').onclick = reset;
  document.querySelector('#zoom-in').onclick = zoomIn;
  document.querySelector('#zoom-out').onclick = zoomOut;
  canvas.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    switch (event.key) {
      case 'ArrowLeft': controls.rotateLeft(0.1); break;
      case 'ArrowRight': controls.rotateLeft(-0.1); break;
      case 'ArrowUp': controls.rotateUp(0.1); break;
      case 'ArrowDown': controls.rotateUp(-0.1); break;
      case '+': case '=': zoomIn(); break;
      case '-': zoomOut(); break;
      case 'Home': reset(); break;
      default: return;
    }
    event.preventDefault();
  });
  controls.addEventListener('change', invalidate);
  window.addEventListener('resize', resize);
  resize();
  setLandscape(Boolean(site));
  const initialView = new URLSearchParams(location.search).get('view');
  selectView(['entrance', 'upstairs'].includes(initialView) ? initialView : 'overview');
  status.textContent = '';
  main.classList.add('ready');
}

start().catch(showPoster);
