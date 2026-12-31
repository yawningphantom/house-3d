import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

export async function loadSurfaces(release) {
  const loader = new THREE.TextureLoader();
  const textures = {};
  const colors = ['teak', 'granite', 'drive', 'fibre', 'mesh', 'cement', 'sky', 'ground', 'upper', 'lawn', 'horizon'];
  const data = ['plaster', 'wear', 'aggregate', 'joints', 'grout', 'grain', 'bounce', 'field', 'leaves'];
  await Promise.all([...colors, ...data].map(async name => {
    const t = await loader.loadAsync('./' + name + '.webp' + release);
    textures[name] = t;
    if (colors.includes(name)) t.colorSpace = THREE.SRGBColorSpace;
    if (name === 'sky') {
      t.mapping = THREE.EquirectangularReflectionMapping;
      return;
    }
    if (name === 'horizon') {
      t.wrapS = THREE.RepeatWrapping;
      t.repeat.set(6, 3.6);
      t.offset.set(.55, -1.3);
      t.updateMatrix();
      return;
    }
    if (name === 'ground' || name === 'upper') return;
    t.flipY = false;
    if (name === 'field') return;
    if (name === 'bounce') {
      t.channel = 1;
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
    } else {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 4;
    }
  }));
  textures.leaves.repeat.setScalar(.49);
  textures.plaster.repeat.setScalar(3);
  textures.mesh.repeat.setScalar(3);
  textures.aggregate.repeat.setScalar(2);
  return textures;
}

// The atlas already includes skylight and diffuse interreflection. Keep the
// environment for specular reflections only, attenuated inside the verandas.
function daylight(m, t, baked, landscape) {
  const glass = baked && m.name === 'Smoked glass';
  const stone = baked && m.name === 'Polished granite';
  m.customProgramCacheKey = () => [glass, stone, baked, landscape].join(':');
  m.onBeforeCompile = shader => {
    let fs = shader.fragmentShader;
    if (baked) {
      const maps = THREE.ShaderChunk.lights_fragment_maps
        .replace('iblIrradiance += getIBLIrradiance( geometryNormal );', '');
      fs = fs.replace('#include <lights_fragment_maps>', maps + `
        radiance *= clamp(0.11 + 2.6 * lightMapTexel.g, 0.15, 1.0);
        ${stone ? 'radiance *= 0.22;' : ''}
      `);
    }
    if (stone) {
      // The probe also gives the treads and mobile landing a local reflection
      // without a second render pass.
      shader.uniforms.groundView = { value: t.ground };
      fs = 'uniform sampler2D groundView;\n' + fs.replace('#include <lights_fragment_end>', `
        vec3 ray = inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix);
        vec3 delta = cameraPosition - vViewPosition * mat3(viewMatrix) - vec3(.26, 1.89, -4.17);
        vec2 uvStone = equirectUv(normalize(delta + ray * 4.));
        radiance = .5 * radiance + .36 * textureLod(groundView, uvStone, 3.).rgb;
        #include <lights_fragment_end>
      `);
    }
    if (glass) {
      // These two panoramas were rendered from inside the modeled verandas,
      // so the sidelights reflect the right courtyard rather than open sky.
      shader.uniforms.groundView = { value: t.ground };
      shader.uniforms.upperView = { value: t.upper };
      fs = 'uniform sampler2D groundView, upperView;\n' + fs.replace('#include <lights_fragment_end>', `
        vec3 point = cameraPosition - vViewPosition * mat3(viewMatrix);
        if (point.x > -0.2 && point.x < 1.8 && point.z < -2.8 && point.z > -6.3) {
          bool upstairs = point.y > 3.8;
          vec3 ray = inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix);
          vec3 center = vec3(.26, upstairs ? 5.04 : 1.89, -4.17);
          vec2 uvProbe = equirectUv(normalize(point + ray * 5.5 - center));
          radiance = 1.45 * (upstairs ? texture2D(upperView, uvProbe).rgb : texture2D(groundView, uvProbe).rgb);
        }
        #include <lights_fragment_end>
      `);
    }
    if (landscape) {
      // Fade toward the actual sky in the current viewing direction. A solid
      // fog colour would leave a visible seam at the far edge of the fields.
      shader.uniforms.fieldShade = { value: t.field };
      shader.uniforms.horizon = { value: t.horizon };
      shader.uniforms.skyUV = { value: t.horizon.matrix };
      fs = 'uniform sampler2D fieldShade, horizon; uniform mat3 skyUV;\n' + fs.replace('#include <fog_fragment>', `
          #ifdef USE_FOG
            vec3 dir = inverseTransformDirection(-vViewPosition, viewMatrix);
            float fade = smoothstep(fogNear, fogFar, length(vViewPosition));
            vec2 uvSky = (skyUV * vec3(equirectUv(dir), 1.)).xy;
            vec4 background = linearToOutputTexel(texture2D(horizon, uvSky));
            gl_FragColor.rgb = mix(gl_FragColor.rgb, background.rgb, fade);
          #endif
        `)
        .replace('#include <opaque_fragment>', `
          vec3 world = cameraPosition - vViewPosition * mat3(viewMatrix);
          float shade = texture2D(fieldShade, world.xz / 192.0 + 0.5).r;
          outgoingLight *= mix(shade, 1.0, smoothstep(.42, .96, world.y));
          #include <opaque_fragment>
        `);
    }
    shader.fragmentShader = fs.replace('#include <tonemapping_fragment>', `
      #include <tonemapping_fragment>
      #ifdef TONE_MAPPING
        float luma = dot(gl_FragColor.rgb, vec3(.2126, .7152, .0722));
        gl_FragColor.rgb = max(vec3(0.), mix(vec3(luma), gl_FragColor.rgb, 1.17));
      #endif
    `);
  };
}

function barkUV(geometry) {
  const { position } = geometry.attributes;
  const uv = new Float32Array(2 * position.count);
  for (let i = 0; i < position.count; i++) {
    uv[2*i] = position.getX(i) + position.getZ(i);
    uv[2*i+1] = -position.getY(i) * 1.35;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

export function finish(model, t, landscape = false) {
  const materials = new Map();
  model.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.castShadow = mesh.receiveShadow = true;
    const m = mesh.material;
    const { geometry } = mesh;
    if (m.name === 'Palm fibre' && !geometry.attributes.uv) barkUV(geometry);
    if (materials.has(m.name)) return;
    materials.set(m.name, m);
    const baked = Boolean(geometry.attributes.uv1);
    daylight(m, t, baked, landscape);
    if (baked) {
      m.lightMap = t.bounce;
      m.lightMapIntensity = 1.1 * Math.PI;
    }
    if (m.map) m.map.anisotropy = 4;
    const color = map => { m.map = map; m.color.set(0xffffff); };
    function surface(normal, scale, roughness) {
      m.normalMap = normal;
      m.normalScale.set(scale, scale);
      m.roughnessMap = t.wear;
      m.roughness = roughness;
    }
    if (!geometry.attributes.uv) {
      if (/^Palm [0-5]$/.test(m.name)) {
        m.roughness = .83;
        m.color.multiply(new THREE.Color(1.07, 1.12, .87));
        // A small transmitted component keeps the backs of the fronds green.
        m.emissive.copy(m.color).multiplyScalar(.13);
      }
      return;
    }
    if (/^(Broadleaf|Dry foliage)/.test(m.name)) {
      m.alphaMap = t.leaves;
      m.alphaTest = .515;
      m.color.set(0xc3c6b0);
    }
    switch (m.name) {
      case 'Limewash': surface(t.plaster, .067, .95); break;
      case 'Mosaic': surface(t.grout, .5, .58); break;
      case 'Veranda tile': surface(t.joints, .54, .43); break;
      case 'Cobalt fascia': surface(t.plaster, .05, .56); break;
      case 'Teak': color(t.teak); surface(t.grain, .35, .42); break;
      case 'Door screen': color(t.mesh); m.roughness = .83; break;
      case 'Polished granite': color(t.granite); surface(t.plaster, .038, .23); break;
      case 'Basalt': color(t.granite); m.color.setScalar(.66); surface(t.plaster, .06, .4); break;
      case 'Smoked glass': m.color.set(0x28393f); m.metalness = .59; m.roughness = .145; break;
      case 'Steel': m.color.set(0xd8d6d0); m.metalness = .92; m.roughness = .2; break;
      case 'Gravel': color(t.drive); surface(t.aggregate, .65, 1); break;
      case 'Rose cement': color(t.cement); surface(t.aggregate, .22, .91); break;
      case 'Weathered concrete': case 'Slate': case 'Dusty cement':
        surface(t.aggregate, .31, .89); break;
      case 'Soil': case 'Road dust': case 'Fired brick':
        surface(t.aggregate, .64, 1); break;
      case 'Turf': color(t.lawn); surface(t.aggregate, .76, 1); break;
      case 'Rough pasture': case 'Green grain': case 'Ripening grain':
      case 'Tall fodder': case 'Young crops': case 'Furrows': case 'Stubble':
        m.color.set(0xd6dbbf); surface(t.aggregate, .62, 1); break;
      case 'Palm fibre': color(t.fibre); surface(t.aggregate, .38, 1); break;
    }
  });
  return materials;
}

// A single low-resolution reflection only when looking at the polished landing.
// The original granite provides the diffuse colour, microtexture and shadowing.
export function landingReflection() {
  const shader = Reflector.ReflectorShader;
  const mirror = new Reflector(new THREE.PlaneGeometry(2.21, 4.22), {
    textureWidth: 512, textureHeight: 320, multisample: 0,
    shader: { ...shader, fragmentShader: shader.fragmentShader.replace(
      'vec4( blendOverlay( base.rgb, color ), 1.0 )', 'vec4( base.rgb, 0.29 )') }
  });
  mirror.material.transparent = true;
  mirror.material.depthWrite = false;
  mirror.rotation.x = -Math.PI / 2;
  mirror.position.set(1.0275, .654, -4.065);
  return mirror;
}
