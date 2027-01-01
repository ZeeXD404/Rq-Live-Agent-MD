import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { VRM, VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";
import {
  createBlinkState,
  createZeroExpressionWeights,
  stepBlinkState,
  stepExpressionWeights,
  type Emotion,
} from "../lib/expressions";
import { BodyMotionEngine, type ConversationalState } from "../lib/kinematics";
import { buildVrmCandidateUrls } from "../lib/vrmCatalog";
import type { AudioMotionFrame } from "../hooks/useRedQueenLive";

export type CameraPreset = "closeup" | "portrait" | "full";

interface VrmStageProps {
  modelUrl: string;
  modelName: string;
  cameraPreset: CameraPreset;
  sampleAudioFrame: (dt: number) => AudioMotionFrame;
  getEmotionTarget: () => { emotion: Emotion; intensity: number };
  onLoadStateChange?: (state: {
    loading: boolean;
    progress: number;
    error: string | null;
    loadedUrl: string | null;
  }) => void;
}

const _camPosTarget = new THREE.Vector3();
const _camLookTarget = new THREE.Vector3();
const _headWorldPos = new THREE.Vector3();
const _box = new THREE.Box3();
const _size = new THREE.Vector3();

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2") || probe.getContext("webgl");
    if (!gl) return true;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createStudioBackdropShader(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      uTop: { value: new THREE.Color("#11080c") },
      uMid: { value: new THREE.Color("#2b0d16") },
      uGlow: { value: new THREE.Color("#9e1c36") },
      uBottom: { value: new THREE.Color("#0c0609") },
      uEmotionTint: { value: new THREE.Color("#9e1c36") },
      uSpeakingBoost: { value: 0.0 },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uTop;
      uniform vec3 uMid;
      uniform vec3 uGlow;
      uniform vec3 uBottom;
      uniform vec3 uEmotionTint;
      uniform float uSpeakingBoost;
      varying vec3 vWorldDir;
      void main() {
        float y = vWorldDir.y;
        vec3 base = mix(uBottom, uMid, smoothstep(-0.45, 0.08, y));
        base = mix(base, uTop, smoothstep(0.08, 0.65, y));

        // Soft crimson studio halo directly behind her head and shoulders.
        vec3 haloDir = normalize(vec3(0.0, 0.02, -1.0));
        float halo = pow(max(0.0, dot(vWorldDir, haloDir)), 2.4);
        float innerHalo = pow(max(0.0, dot(vWorldDir, haloDir)), 8.0);
        vec3 glowColor = mix(uGlow, uEmotionTint, 0.5);
        base += glowColor * halo * (0.48 + uSpeakingBoost * 0.28);
        base += vec3(0.45, 0.06, 0.14) * innerHalo * 0.35;

        gl_FragColor = vec4(base, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

function createStudioFloorTexture(): THREE.CanvasTexture {
  const size = 256;
  const cvs = document.createElement("canvas");
  cvs.width = size;
  cvs.height = size;
  const ctx = cvs.getContext("2d")!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(42, 14, 22, 0.95)");
  grad.addColorStop(0.55, "rgba(18, 8, 12, 0.65)");
  grad.addColorStop(1, "rgba(10, 5, 8, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cvs);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const cvs = document.createElement("canvas");
  cvs.width = size;
  cvs.height = size;
  const ctx = cvs.getContext("2d")!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 12, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(0, 0, 0, 0.65)");
  grad.addColorStop(0.55, "rgba(0, 0, 0, 0.28)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cvs);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function setVrmNaturalRestPose(vrm: VRM): void {
  const humanoid = vrm.humanoid;
  if (!humanoid) return;

  // Lower arms from T-pose into a relaxed, natural standing video-call posture.
  const leftUpperArm = humanoid.getNormalizedBoneNode("leftUpperArm");
  const rightUpperArm = humanoid.getNormalizedBoneNode("rightUpperArm");
  const leftLowerArm = humanoid.getNormalizedBoneNode("leftLowerArm");
  const rightLowerArm = humanoid.getNormalizedBoneNode("rightLowerArm");
  const leftHand = humanoid.getNormalizedBoneNode("leftHand");
  const rightHand = humanoid.getNormalizedBoneNode("rightHand");

  // In normalized VRM space (+Z forward), left arm extends along +X so +Z rotation lowers it,
  // and right arm extends along -X so -Z rotation lowers it.
  if (leftUpperArm) {
    leftUpperArm.rotation.set(0.06, 0.05, 1.24);
  }
  if (rightUpperArm) {
    rightUpperArm.rotation.set(0.06, -0.05, -1.24);
  }
  if (leftLowerArm) {
    leftLowerArm.rotation.set(0.04, 0.18, 0.12);
  }
  if (rightLowerArm) {
    rightLowerArm.rotation.set(0.04, -0.18, -0.12);
  }
  if (leftHand) {
    leftHand.rotation.set(0, 0, 0.06);
  }
  if (rightHand) {
    rightHand.rotation.set(0, 0, -0.06);
  }
}

export function VrmStage({
  modelUrl,
  modelName,
  cameraPreset,
  sampleAudioFrame,
  getEmotionTarget,
  onLoadStateChange,
}: VrmStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const sampleAudioFrameRef = useRef(sampleAudioFrame);
  const getEmotionTargetRef = useRef(getEmotionTarget);
  const onLoadStateChangeRef = useRef(onLoadStateChange);
  const cameraPresetRef = useRef<CameraPreset>(cameraPreset);
  const loadModelFnRef = useRef<((url: string) => void) | null>(null);

  useEffect(() => {
    sampleAudioFrameRef.current = sampleAudioFrame;
  }, [sampleAudioFrame]);

  useEffect(() => {
    getEmotionTargetRef.current = getEmotionTarget;
  }, [getEmotionTarget]);

  useEffect(() => {
    onLoadStateChangeRef.current = onLoadStateChange;
  }, [onLoadStateChange]);

  useEffect(() => {
    cameraPresetRef.current = cameraPreset;
  }, [cameraPreset]);

  // Mount Three.js + VRM scene once.
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#0e070a");
    scene.fog = new THREE.FogExp2("#12080c", 0.065);

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const camera = new THREE.PerspectiveCamera(28, width / height, 0.1, 40);
    camera.position.set(0, 1.38, 1.68);
    camera.lookAt(0, 1.32, 0);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: "high-performance",
      alpha: false,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.setAttribute("data-testid", "red-queen-canvas");
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";

    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener("webglcontextlost", onContextLost);
    renderer.domElement.addEventListener("webglcontextrestored", onContextRestored);

    // Studio PBR environment reflection map.
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    // Crimson studio backdrop dome.
    const backdropGeo = new THREE.SphereGeometry(18, 32, 24);
    const backdropMat = createStudioBackdropShader();
    const backdropMesh = new THREE.Mesh(backdropGeo, backdropMat);
    scene.add(backdropMesh);

    // Radial alpha-fading obsidian studio floor that blends seamlessly into the crimson backdrop.
    const floorTex = createStudioFloorTexture();
    const floorGeo = new THREE.CircleGeometry(3.6, 64);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshBasicMaterial({
      map: floorTex,
      transparent: true,
      depthWrite: false,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    scene.add(floorMesh);

    const ringGeo = new THREE.RingGeometry(0.62, 0.655, 64);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xc8233c,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.y = 0.02;
    scene.add(ringMesh);

    const outerRingGeo = new THREE.RingGeometry(1.18, 1.195, 64);
    outerRingGeo.rotateX(-Math.PI / 2);
    const outerRingMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.09,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const outerRingMesh = new THREE.Mesh(outerRingGeo, outerRingMat);
    outerRingMesh.position.y = 0.025;
    scene.add(outerRingMesh);

    const shadowTex = createContactShadowTexture();
    const contactShadowGeo = new THREE.CircleGeometry(0.55, 32);
    contactShadowGeo.rotateX(-Math.PI / 2);
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const contactShadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    contactShadow.position.y = 0.012;
    scene.add(contactShadow);

    // Balanced 3-point warm/cool/crimson studio lighting rig.
    const hemiLight = new THREE.HemisphereLight(0xd9d7e8, 0x261218, 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1e8, 1.65);
    keyLight.position.set(1.6, 2.5, 2.2);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 8;
      keyLight.shadow.camera.left = -1.6;
      keyLight.shadow.camera.right = 1.6;
      keyLight.shadow.camera.top = 2.4;
      keyLight.shadow.camera.bottom = -0.2;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x9cb4d4, 0.65);
    fillLight.position.set(-2.0, 1.6, 1.8);
    scene.add(fillLight);

    // Signature crimson rim light highlighting hair & shoulders.
    const rimLight = new THREE.DirectionalLight(0xe11d48, 1.35);
    rimLight.position.set(0.6, 2.2, -2.2);
    scene.add(rimLight);

    // Reusable look-at target object for VRM eye tracking.
    const lookAtTarget = new THREE.Object3D();
    lookAtTarget.position.set(0, 1.4, 2.0);
    scene.add(lookAtTarget);

    // Subtle floating crimson dust motes (InstancedMesh, zero allocations per frame).
    const particleCount = 26;
    const moteGeo = new THREE.OctahedronGeometry(0.014, 0);
    const moteMat = new THREE.MeshBasicMaterial({
      color: 0xe63b56,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const motes = new THREE.InstancedMesh(moteGeo, moteMat, particleCount);
    motes.frustumCulled = false;
    const moteSeeds: Array<{ x: number; y: number; z: number; s: number; p: number }> = [];
    const dummy = new THREE.Object3D();
    for (let i = 0; i < particleCount; i++) {
      const seed = {
        x: (Math.sin(i * 12.9898) * 0.5) * 3.6,
        y: 0.35 + ((i * 0.13) % 2.1),
        z: -0.9 - (Math.abs(Math.cos(i * 4.13)) * 1.4),
        s: 0.6 + ((i * 0.37) % 1.1),
        p: i * 0.9,
      };
      moteSeeds.push(seed);
      dummy.position.set(seed.x, seed.y, seed.z);
      dummy.scale.setScalar(seed.s);
      dummy.updateMatrix();
      motes.setMatrixAt(i, dummy.matrix);
    }
    motes.instanceMatrix.needsUpdate = true;
    scene.add(motes);

    // Runtime VRM state.
    let currentVrm: VRM | null = null;
    let loadTicket = 0;
    let headRestY = 1.38;
    let modelHeight = 1.56;
    let hipsRestY = 0;
    let blinkState = createBlinkState(3.2);
    let exprWeights = createZeroExpressionWeights();
    const motionEngine = new BodyMotionEngine();
    let pointerX = 0;
    let pointerY = 0;
    let orbitYaw = 0;
    let isDragging = false;
    let dragStartX = 0;
    let dragStartYaw = 0;
    const emotionTintTarget = new THREE.Color("#9e1c36");
    let camInitialized = false;
    let lastGestureId = -1;

    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));

    const disposeCurrentVrm = () => {
      if (currentVrm) {
        scene.remove(currentVrm.scene);
        VRMUtils.deepDispose(currentVrm.scene);
        currentVrm = null;
      }
    };

    const computeModelMetrics = (vrm: VRM) => {
      vrm.scene.updateMatrixWorld(true);
      _box.setFromObject(vrm.scene);
      _box.getSize(_size);
      modelHeight = Math.max(0.8, _size.y);

      const headBone = vrm.humanoid?.getNormalizedBoneNode("head");
      if (headBone) {
        headBone.getWorldPosition(_headWorldPos);
        headRestY = _headWorldPos.y;
      } else {
        headRestY = modelHeight * 0.86;
      }

      // Ground feet strictly at y = 0.
      const minY = _box.min.y;
      if (Number.isFinite(minY) && Math.abs(minY) > 0.005) {
        vrm.scene.position.y -= minY;
        headRestY -= minY;
      }

      const hipsBone = vrm.humanoid?.getNormalizedBoneNode("hips");
      hipsRestY = hipsBone ? hipsBone.position.y : 0;
    };

    const loadVrmFromCandidates = async (candidates: string[], ticket: number) => {
      let lastError = "Gagal memuat model VRM.";

      for (let idx = 0; idx < candidates.length; idx++) {
        const candidateUrl = candidates[idx];
        try {
          const gltf = await new Promise<{ userData: Record<string, unknown> }>(
            (resolve, reject) => {
              loader.load(
                candidateUrl,
                (result) => resolve(result),
                (progress) => {
                  if (ticket !== loadTicket) return;
                  if (progress.total > 0) {
                    const pct = Math.min(99, Math.round((progress.loaded / progress.total) * 100));
                    onLoadStateChangeRef.current?.({
                      loading: true,
                      progress: pct,
                      error: null,
                      loadedUrl: null,
                    });
                  }
                },
                (err) => reject(err),
              );
            },
          );

          if (ticket !== loadTicket) return;

          const vrm = gltf.userData.vrm as VRM | undefined;
          if (!vrm) {
            throw new Error("File yang dimuat bukan format VRM yang valid.");
          }

          VRMUtils.removeUnnecessaryVertices(vrm.scene);
          VRMUtils.rotateVRM0(vrm);

          vrm.scene.traverse((obj) => {
            obj.frustumCulled = false;
            if ((obj as THREE.Mesh).isMesh) {
              const mesh = obj as THREE.Mesh;
              mesh.castShadow = !isSoftwareGl;
              mesh.receiveShadow = !isSoftwareGl;
            }
          });

          disposeCurrentVrm();
          currentVrm = vrm;
          vrm.scene.position.set(0, 0, 0);
          scene.add(vrm.scene);

          setVrmNaturalRestPose(vrm);
          computeModelMetrics(vrm);
          if (vrm.lookAt) {
            vrm.lookAt.target = lookAtTarget;
          }

          // Snap camera immediately on first model load so opening frame is framed perfectly.
          camInitialized = false;
          orbitYaw = 0;
          renderer.domElement.setAttribute("data-vrm-loaded", "true");

          onLoadStateChangeRef.current?.({
            loading: false,
            progress: 100,
            error: null,
            loadedUrl: candidateUrl,
          });
          return;
        } catch (err) {
          if (ticket !== loadTicket) return;
          lastError = err instanceof Error ? err.message : "Gagal memuat model 3D dari GitHub.";
        }
      }

      if (ticket === loadTicket) {
        renderer.domElement.setAttribute("data-vrm-loaded", "error");
        onLoadStateChangeRef.current?.({
          loading: false,
          progress: 0,
          error: lastError,
          loadedUrl: null,
        });
      }
    };

    const triggerLoadModel = (url: string) => {
      loadTicket++;
      const ticket = loadTicket;
      renderer.domElement.setAttribute("data-vrm-loaded", "loading");
      onLoadStateChangeRef.current?.({
        loading: true,
        progress: 5,
        error: null,
        loadedUrl: null,
      });

      const isBlob = url.startsWith("blob:");
      const candidates = isBlob ? [url] : buildVrmCandidateUrls(url);
      void loadVrmFromCandidates(candidates, ticket);
    };

    loadModelFnRef.current = triggerLoadModel;
    triggerLoadModel(modelUrl);

    // Pointer tracking for natural eye gaze + horizontal drag to orbit slightly.
    const onPointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerY = -(((e.clientY - rect.top) / rect.height) * 2 - 1);

      if (isDragging) {
        const dx = e.clientX - dragStartX;
        orbitYaw = THREE.MathUtils.clamp(dragStartYaw - dx * 0.0055, -0.75, 0.75);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      isDragging = true;
      dragStartX = e.clientX;
      dragStartYaw = orbitYaw;
    };

    const onPointerUp = () => {
      isDragging = false;
    };

    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUp);

    const onResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", onResize);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Software-WebGL-safe frame pacing using fenceSync + 80ms cooldown.
    let disposed = false;
    let frameId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === "function") {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    }

    const tick = () => {
      if (disposed) return;

      const now = performance.now();
      const dt = Math.min(0.08, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsed += dt;

      const audioFrame = sampleAudioFrameRef.current(dt);
      const { visemes, energy, speaking, centroid, syllableAccent, micLevel, isThinking, pendingGesture } = audioFrame;
      const { emotion, intensity } = getEmotionTargetRef.current();

      if (pendingGesture && pendingGesture.id !== lastGestureId) {
        lastGestureId = pendingGesture.id;
        motionEngine.triggerGesture(pendingGesture.type, elapsed, pendingGesture.type === "wave" ? 2.8 : 2.2);
      }

      const conversationalState: ConversationalState = speaking
        ? "speaking"
        : isThinking
          ? "thinking"
          : micLevel > 0.1
            ? "listening"
            : "idle";

      // Update studio halo hue subtly with emotion + speaking energy.
      switch (emotion) {
        case "happy":
          emotionTintTarget.set("#c22846");
          break;
        case "sad":
          emotionTintTarget.set("#2f2a54");
          break;
        case "angry":
          emotionTintTarget.set("#c51e1e");
          break;
        case "surprised":
          emotionTintTarget.set("#ad2e60");
          break;
        case "relaxed":
          emotionTintTarget.set("#772242");
          break;
        default:
          emotionTintTarget.set("#9e1c36");
          break;
      }
      backdropMat.uniforms.uEmotionTint.value.lerp(emotionTintTarget, 1 - Math.exp(-3.5 * dt));
      backdropMat.uniforms.uSpeakingBoost.value = THREE.MathUtils.damp(
        backdropMat.uniforms.uSpeakingBoost.value,
        energy,
        12,
        dt,
      );

      // Gentle floating dust motes.
      for (let i = 0; i < particleCount; i++) {
        const seed = moteSeeds[i];
        dummy.position.set(
          seed.x + Math.sin(elapsed * 0.35 + seed.p) * 0.08,
          seed.y + Math.sin(elapsed * 0.55 + seed.p) * 0.14,
          seed.z,
        );
        dummy.rotation.set(elapsed * 0.25 + seed.p, elapsed * 0.35, 0);
        dummy.scale.setScalar(seed.s * (0.85 + Math.sin(elapsed * 1.1 + seed.p) * 0.15));
        dummy.updateMatrix();
        motes.setMatrixAt(i, dummy.matrix);
      }
      motes.instanceMatrix.needsUpdate = true;

      // Update camera target from framing preset.
      const preset = cameraPresetRef.current;
      let dist = 1.52;
      let lookY = headRestY - 0.06;
      let camY = headRestY + 0.02;

      if (preset === "closeup") {
        dist = Math.max(0.95, modelHeight * 0.62);
        lookY = headRestY + modelHeight * 0.02;
        camY = headRestY + modelHeight * 0.03;
      } else if (preset === "full") {
        dist = Math.max(3.15, modelHeight * 2.28);
        lookY = modelHeight * 0.52;
        camY = modelHeight * 0.56;
      } else {
        // portrait (video call framing: comfortable headroom above hair ribbon, chest-up!)
        dist = Math.max(1.54, modelHeight * 1.05);
        lookY = headRestY - modelHeight * 0.04;
        camY = headRestY + modelHeight * 0.02;
      }

      const subtleBreathingCamY = Math.sin(elapsed * 0.85) * 0.006;
      _camPosTarget.set(
        Math.sin(orbitYaw) * dist,
        camY + subtleBreathingCamY,
        Math.cos(orbitYaw) * dist,
      );
      _camLookTarget.set(0, lookY, 0);

      if (!camInitialized) {
        camera.position.copy(_camPosTarget);
        camera.lookAt(_camLookTarget);
        camInitialized = true;
      } else {
        const camLambda = 5.5;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _camPosTarget.x, camLambda, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _camPosTarget.y, camLambda, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _camPosTarget.z, camLambda, dt);
        camera.lookAt(_camLookTarget);
      }

      // Update VRM avatar animation, expressions, blink, lip-sync, and organic spring body language.
      if (currentVrm) {
        blinkState = stepBlinkState(blinkState, dt);
        exprWeights = stepExpressionWeights(
          exprWeights,
          emotion,
          intensity,
          blinkState.weight,
          visemes,
          dt,
          syllableAccent,
        );

        const em = currentVrm.expressionManager;
        if (em) {
          em.setValue("happy", exprWeights.happy);
          em.setValue("sad", exprWeights.sad);
          em.setValue("angry", exprWeights.angry);
          em.setValue("surprised", exprWeights.surprised);
          em.setValue("relaxed", exprWeights.relaxed);
          em.setValue("blink", exprWeights.blink);
          em.setValue("aa", exprWeights.aa);
          em.setValue("ih", exprWeights.ih);
          em.setValue("ou", exprWeights.ou);
          em.setValue("ee", exprWeights.ee);
          em.setValue("oh", exprWeights.oh);
        }

        const pose = motionEngine.step({
          elapsed,
          dt,
          emotion,
          emotionIntensity: intensity,
          conversationalState,
          voiceEnergy: energy,
          voiceCentroid: centroid,
          syllableAccent,
          userMicLevel: micLevel,
          pointerX,
          pointerY,
        });

        // Natural eye gaze combining pointer + organic micro-saccades + thinking glance.
        lookAtTarget.position.x = THREE.MathUtils.damp(
          lookAtTarget.position.x,
          pointerX * 0.55 + pose.eyeSaccadeX,
          10,
          dt,
        );
        lookAtTarget.position.y = THREE.MathUtils.damp(
          lookAtTarget.position.y,
          headRestY + pointerY * 0.3 + pose.eyeSaccadeY,
          10,
          dt,
        );

        const humanoid = currentVrm.humanoid;
        if (humanoid) {
          const hips = humanoid.getNormalizedBoneNode("hips");
          const spine = humanoid.getNormalizedBoneNode("spine");
          const chest = humanoid.getNormalizedBoneNode("chest");
          const neck = humanoid.getNormalizedBoneNode("neck");
          const head = humanoid.getNormalizedBoneNode("head");
          const leftShoulder = humanoid.getNormalizedBoneNode("leftShoulder");
          const rightShoulder = humanoid.getNormalizedBoneNode("rightShoulder");
          const leftUpperArm = humanoid.getNormalizedBoneNode("leftUpperArm");
          const rightUpperArm = humanoid.getNormalizedBoneNode("rightUpperArm");
          const leftLowerArm = humanoid.getNormalizedBoneNode("leftLowerArm");
          const rightLowerArm = humanoid.getNormalizedBoneNode("rightLowerArm");
          const leftHand = humanoid.getNormalizedBoneNode("leftHand");
          const rightHand = humanoid.getNormalizedBoneNode("rightHand");

          if (hips) {
            hips.position.x = pose.hipsShiftX;
            hips.position.y = hipsRestY + pose.hipsShiftY;
            hips.rotation.set(0, pose.hipsRotY, pose.hipsRotZ);
          }
          if (spine) {
            spine.rotation.set(pose.spine.x, pose.spine.y, pose.spine.z);
          }
          if (chest) {
            chest.rotation.set(pose.chest.x, pose.chest.y, pose.chest.z);
          }
          if (neck) {
            neck.rotation.set(pose.neck.x, pose.neck.y, pose.neck.z);
          }
          if (head) {
            head.rotation.set(pose.head.x, pose.head.y, pose.head.z);
          }
          if (leftShoulder) {
            leftShoulder.rotation.z = pose.leftShoulderZ;
          }
          if (rightShoulder) {
            rightShoulder.rotation.z = pose.rightShoulderZ;
          }
          if (leftUpperArm) {
            leftUpperArm.rotation.set(pose.leftUpperArm.x, pose.leftUpperArm.y, pose.leftUpperArm.z);
          }
          if (rightUpperArm) {
            rightUpperArm.rotation.set(pose.rightUpperArm.x, pose.rightUpperArm.y, pose.rightUpperArm.z);
          }
          if (leftLowerArm) {
            leftLowerArm.rotation.set(pose.leftLowerArm.x, pose.leftLowerArm.y, pose.leftLowerArm.z);
          }
          if (rightLowerArm) {
            rightLowerArm.rotation.set(pose.rightLowerArm.x, pose.rightLowerArm.y, pose.rightLowerArm.z);
          }
          if (leftHand) {
            leftHand.rotation.set(pose.leftHand.x, pose.leftHand.y, pose.leftHand.z);
          }
          if (rightHand) {
            rightHand.rotation.set(pose.rightHand.x, pose.rightHand.y, pose.rightHand.z);
          }
        }

        currentVrm.update(dt);
        renderer.domElement.setAttribute("data-emotion", emotion);
        renderer.domElement.setAttribute("data-motion-state", conversationalState);
        renderer.domElement.setAttribute("data-speaking", speaking ? "true" : "false");
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    frameId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      renderer.domElement.removeEventListener("webglcontextrestored", onContextRestored);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("resize", onResize);
      disposeCurrentVrm();
      backdropGeo.dispose();
      backdropMat.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      floorTex.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      outerRingGeo.dispose();
      outerRingMat.dispose();
      contactShadowGeo.dispose();
      contactShadowMat.dispose();
      shadowTex.dispose();
      moteGeo.dispose();
      moteMat.dispose();
      envTarget.dispose();
      renderer.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Swap model cleanly when user selects another GitHub VRM without tearing down WebGL.
  const prevUrlRef = useRef(modelUrl);
  useEffect(() => {
    if (prevUrlRef.current !== modelUrl) {
      prevUrlRef.current = modelUrl;
      loadModelFnRef.current?.(modelUrl);
    }
  }, [modelUrl]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0e070a]">
      <div
        ref={mountRef}
        className="absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing"
        aria-label={`Avatar 3D Red Queen menggunakan model ${modelName}`}
      />
      {contextLost && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0e070a]/95 p-6 text-center">
          <div className="max-w-sm">
            <h2 className="text-lg font-semibold text-white">Koneksi grafis 3D terputus</h2>
            <p className="mt-2 text-sm text-white/70">
              WebGL context hilang sementara. Muat ulang halaman jika tampilan tidak pulih otomatis.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
