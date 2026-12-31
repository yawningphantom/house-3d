import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { loadSurfaces, finish, landingReflection } from './materials.js';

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

function showPoster(error) {
  console.error('Daylight viewer:', error);
  main.classList.remove('ready');
  status.textContent = '3D viewer unavailable. Showing a still image.';
}

async function start() {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  const mobile = matchMedia('(pointer: coarse)').matches || innerWidth < 760;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.44;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  canvas.addEventListener('webglcontextlost', showPoster);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.15, 500);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = 2.4;
  controls.maxDistance = 93;
  controls.maxPolarAngle = Math.PI / 2 - 0.025;
  controls.rotateSpeed = 0.65;

  const sun = new THREE.DirectionalLight(0xfff2df, 3.61);
  sun.position.set(.72, 1, .65).multiplyScalar(53);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, far: 130 });
  sun.shadow.camera.updateProjectionMatrix();
  const resolution = Math.min(mobile ? 2048 : 4096, renderer.capabilities.maxTextureSize);
  sun.shadow.mapSize.set(resolution, resolution);
  sun.shadow.normalBias = .029;
  sun.shadow.bias = -.000105;
  sun.shadow.radius = resolution / 1536;
  scene.add(sun);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), new THREE.ShadowMaterial({ opacity: .24 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -.501;
  floor.receiveShadow = true;
  scene.add(floor);

  const release = new URL(import.meta.url).search;
  const loader = new GLTFLoader();
  async function loadModel(name) {
    // Older browsers can still display the original geometry with the new surfaces.
    if (!window.DecompressionStream) {
      if (name === 'distance') return null;
      return (await loader.loadAsync('../' + name + '.glb' + release)).scene;
    }
    // Pages may serve .gz as compressed content or as an opaque binary.
    const response = await fetch('./' + name + '.glb.gz' + release);
    if (!response.ok) throw new Error(name + ' HTTP ' + response.status);
    let bytes = await response.arrayBuffer();
    if (new Uint8Array(bytes)[0] === 0x1f) {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      bytes = await new Response(stream).arrayBuffer();
    }
    const model = (await loader.parseAsync(bytes, '')).scene;
    if (!model.children.length) throw new Error('Empty model');
    return model;
  }
  const [house, site, distance, surfaces] = await Promise.all([
    loadModel('house'), loadModel('site').catch(() => null),
    loadModel('distance').catch(() => null), loadSurfaces(release)
  ]);
  scene.environment = surfaces.sky;
  scene.environmentIntensity = .68;
  // Separate the sharp photographic horizon from the small reflection map.
  const sky = new THREE.Mesh(new THREE.SphereGeometry(460, 96, 64),
    new THREE.MeshBasicMaterial({ map: surfaces.horizon, side: THREE.BackSide, fog: false, toneMapped: false }));
  sky.scale.z = -1;
  sky.onBeforeRender = (renderer, scene, camera) => sky.matrixWorld.copyPosition(camera.matrixWorld);
  scene.add(sky);
  finish(house, surfaces);
  scene.add(house);
  if (site) {
    const materials = finish(site, surfaces, true);
    if (distance) {
      distance.traverse(mesh => {
        if (mesh.isMesh && materials.has(mesh.material.name)) mesh.material = materials.get(mesh.material.name);
      });
      site.add(distance);
    }
    scene.add(site);
  }
  const mirror = !mobile && renderer.extensions.has('EXT_color_buffer_float') ? landingReflection() : null;
  if (mirror) scene.add(mirror);

  // Only changes to the geometry need a new shadow map. Orbit events share one frame.
  let pending = false;
  function draw() {
    pending = false;
    try {
      if (scene.fog) {
        const range = controls.getDistance();
        scene.fog.near = Math.max(4, range + 2);
        scene.fog.far = distance ? Math.min(190, range + 157) : range + 58;
      }
      if (mirror) {
        mirror.visible = camera.position.y > .68 && camera.position.y < 4
          && camera.position.distanceTo(mirror.position) < 12;
      }
      renderer.render(scene, camera);
    } catch (error) {
      showPoster(error);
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
    sky.visible = enabled;
    scene.background = new THREE.Color(0xf4f3f1);
    scene.fog = enabled ? new THREE.Fog(0xbecad2, 70, 200) : null;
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
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, mobile ? 1.65 : 2));
    renderer.setSize(main.clientWidth, main.clientHeight, false);
    fit();
  }
  function selectView(name) {
    if (name === 'fields' && site && !site.visible) setLandscape(true);
    view = views[name];
    document.querySelector('#original').href = ['entrance', 'upstairs'].includes(name) ? '../?view=' + name : '../';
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
  const available = Object.hasOwn(views, initialView) && (initialView !== 'fields' || site);
  selectView(available ? initialView : 'overview');
  status.textContent = '';
  main.classList.add('ready');
}

start().catch(showPoster);
