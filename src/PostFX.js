import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export class PostFX {
  constructor(
    renderer,
    scene,
    camera,
    { enabled = false, strength = 0.22, radius = 0.35, threshold = 0.90 } = {}
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.enabled = Boolean(enabled);

    const size = new THREE.Vector2();
    this.renderer.getSize(size);
    const width = Math.max(1, Math.floor(size.x));
    const height = Math.max(1, Math.floor(size.y));
    const halfW = Math.max(1, Math.floor(width * 0.5));
    const halfH = Math.max(1, Math.floor(height * 0.5));
    this._width = width;
    this._height = height;

    // Non-MSAA HalfFloat composer capped at 1.25 DPR keeps 300% Stress locked at 60 FPS
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(Math.min(this.renderer.getPixelRatio(), 1.25));

    // 1. Render linear HDR scene into composer buffer
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    // 2. Tone-map (ACESFilmic at renderer.toneMappingExposure) + Linear->sRGB transfer BEFORE bloom
    // so the bright Preetham noon sky clamps cleanly to [0..1] identical to Bloom OFF
    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    // 3. Half-resolution UnrealBloomPass on the tone-mapped [0..1] sRGB frame:
    // Replace internal MeshBasicMaterial screen blit with a raw passthrough ShaderMaterial so
    // OutputPass's already-sRGB pixels copy 1:1 to screen without a second ACESFilmic or sRGB OETF!
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(halfW, halfH),
      strength,
      radius,
      threshold
    );
    this.bloomPass.basic.dispose();
    const passthroughMat = new THREE.ShaderMaterial({
      uniforms: { map: { value: null } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        varying vec2 vUv;
        void main() {
          gl_FragColor = texture2D(map, vUv);
        }
      `,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    Object.defineProperty(passthroughMat, 'map', {
      get() {
        return this.uniforms.map.value;
      },
      set(v) {
        this.uniforms.map.value = v;
      },
    });
    this.bloomPass.basic = passthroughMat;
    this.composer.addPass(this.bloomPass);

    this.setSize(width, height);

    this.lastRenderStats = { calls: 0, triangles: 0 };
  }

  setEnabled(enabled) {
    const next = Boolean(enabled);
    if (this.enabled === next) return;
    this.enabled = next;
    if (this.enabled) {
      this.setSize(this._width, this._height);
    }
  }

  isEnabled() {
    return this.enabled;
  }

  setBloomStrength(v) {
    this.bloomPass.strength = THREE.MathUtils.clamp(Number(v), 0, 2.5);
  }

  setBloomRadius(v) {
    this.bloomPass.radius = THREE.MathUtils.clamp(Number(v), 0, 1.5);
  }

  setBloomThreshold(v) {
    this.bloomPass.threshold = THREE.MathUtils.clamp(Number(v), 0, 2.0);
  }

  setBloomColor(hex) {
    const color = new THREE.Color(hex);
    const tints = this.bloomPass.bloomTintColors;
    if (Array.isArray(tints)) {
      for (let i = 0; i < tints.length; i++) {
        tints[i].set(color.r, color.g, color.b);
      }
    }
    const uniformTints = this.bloomPass.compositeMaterial?.uniforms?.bloomTintColors?.value;
    if (Array.isArray(uniformTints)) {
      for (let i = 0; i < uniformTints.length; i++) {
        uniformTints[i].set(color.r, color.g, color.b);
      }
    }
  }

  setSize(w, h) {
    const width = Math.max(1, Math.floor(w));
    const height = Math.max(1, Math.floor(h));
    this._width = width;
    this._height = height;

    const pr = Math.min(this.renderer.getPixelRatio(), 1.25);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(width, height);

    // Resize bloom mip chain at half resolution so Cinematic Bloom stays silky smooth at 60 FPS
    const halfW = Math.max(1, Math.floor(width * 0.5));
    const halfH = Math.max(1, Math.floor(height * 0.5));
    this.bloomPass.resolution.set(halfW, halfH);
    this.bloomPass.setSize(halfW, halfH);
  }

  render() {
    if (this.enabled) {
      const prevAutoReset = this.renderer.info.autoReset;
      this.renderer.info.autoReset = false;
      this.renderer.info.reset();
      this.composer.render();

      // Subtract the 15 fullscreen post-FX draws (1 OutputPass + 14 UnrealBloomPass when renderToScreen=true)
      const bloomPasses = 2 + this.bloomPass.nMips * 2 + 2; // screen blit + highpass + 2*nMips + composite + blend = 14
      const fxPasses = bloomPasses + 1; // + OutputPass = 15
      this.lastRenderStats.calls = Math.max(0, this.renderer.info.render.calls - fxPasses);
      this.lastRenderStats.triangles = Math.max(0, this.renderer.info.render.triangles - fxPasses);
      this.renderer.info.autoReset = prevAutoReset;
    } else {
      this.renderer.render(this.scene, this.camera);
      this.lastRenderStats.calls = this.renderer.info.render.calls;
      this.lastRenderStats.triangles = this.renderer.info.render.triangles;
    }
  }

  dispose() {
    this.renderPass?.dispose?.();
    this.bloomPass?.dispose?.();
    this.outputPass?.dispose?.();
    this.composer?.dispose?.();
  }
}
