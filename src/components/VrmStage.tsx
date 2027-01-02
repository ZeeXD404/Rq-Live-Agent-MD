import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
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
  modelReloadSignal?: number;
  isChibiHint?: boolean;
  isSearching?: boolean;
  cameraPreset: CameraPreset;
  resetCameraSignal?: number;
  sampleAudioFrame: (dt: number) => AudioMotionFrame;
  getEmotionTarget: () => { emotion: Emotion; intensity: number };
  onLoadStateChange?: (state: {
    loading: boolean;
    progress: number;
    error: string | null;
    loadedUrl: string | null;
  }) => void;
}

interface CachedVrmBones {
  hips: THREE.Object3D | null;
  spine: THREE.Object3D | null;
  chest: THREE.Object3D | null;
  upperChest: THREE.Object3D | null;
  neck: THREE.Object3D | null;
  head: THREE.Object3D | null;
  leftShoulder: THREE.Object3D | null;
  rightShoulder: THREE.Object3D | null;
  leftUpperArm: THREE.Object3D | null;
  rightUpperArm: THREE.Object3D | null;
  leftLowerArm: THREE.Object3D | null;
  rightLowerArm: THREE.Object3D | null;
  leftHand: THREE.Object3D | null;
  rightHand: THREE.Object3D | null;
  leftUpperLeg: THREE.Object3D | null;
  rightUpperLeg: THREE.Object3D | null;
  leftLowerLeg: THREE.Object3D | null;
  rightLowerLeg: THREE.Object3D | null;
}

type ExprWeightKey =
  | "aa"
  | "ih"
  | "ou"
  | "ee"
  | "oh"
  | "blink"
  | "happy"
  | "sad"
  | "angry"
  | "surprised"
  | "relaxed";

interface MmdMorphBinding {
  influences: number[];
  index: number;
  weight: number;
}

type MmdMorphCache = Record<ExprWeightKey, MmdMorphBinding[]>;

const MMD_EXPRESSION_TARGETS: Record<ExprWeightKey, Array<[string, number]>> = {
  aa: [
    ["あ", 1.0],
    ["あ.001", 1.0],
    ["あ.002", 1.0],
    ["あ２", 0.85],
    ["ah", 1.0],
  ],
  ih: [
    ["い", 1.0],
    ["い１", 0.85],
    ["ih", 1.0],
  ],
  ou: [
    ["う", 1.0],
    ["ん", 0.85],
    ["口横狭め", 0.75],
    ["uu", 1.0],
  ],
  ee: [
    ["え", 1.0],
    ["ee", 1.0],
  ],
  oh: [
    ["お", 1.0],
    ["ワ", 0.9],
    ["oh", 1.0],
  ],
  blink: [
    ["まばたき", 1.0],
    ["ウィンク", 1.0],
    ["ウィンク右", 1.0],
    ["blink_left", 1.0],
    ["blink_right", 1.0],
  ],
  happy: [
    ["にこり", 1.0],
    ["にこり左", 1.0],
    ["にこり右", 1.0],
    ["にやり", 0.75],
  ],
  sad: [
    ["悲しむ", 0.9],
    ["困る", 0.9],
    ["困る左", 0.85],
    ["困る右", 0.85],
  ],
  angry: [
    ["怒り目", 0.95],
    ["怒り", 0.9],
    ["怒り左", 0.9],
    ["怒り右", 0.9],
  ],
  surprised: [["びっくり", 1.0]],
  relaxed: [
    ["なごみ", 0.95],
    ["なごみ左", 0.95],
    ["なごみ右", 0.95],
  ],
};

function buildMmdMorphCache(vrm: VRM): MmdMorphCache | null {
  const em = vrm.expressionManager;
  const hasNativeMouth = Boolean(em?.getExpression("aa") || em?.getExpression("oh"));
  const hasNativeBlink = Boolean(em?.getExpression("blink") || em?.getExpression("blinkLeft"));
  if (hasNativeMouth && hasNativeBlink) return null;

  const cache: MmdMorphCache = {
    aa: [],
    ih: [],
    ou: [],
    ee: [],
    oh: [],
    blink: [],
    happy: [],
    sad: [],
    angry: [],
    surprised: [],
    relaxed: [],
  };

  let totalMatched = 0;
  vrm.scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.morphTargetDictionary || !mesh.morphTargetInfluences) return;
    const dict = mesh.morphTargetDictionary;
    const influences = mesh.morphTargetInfluences;

    for (const [rawName, index] of Object.entries(dict)) {
      const normalizedName = rawName.replace(/^\d+\./, "");
      for (const exprKey of Object.keys(MMD_EXPRESSION_TARGETS) as ExprWeightKey[]) {
        for (const [candidateName, weight] of MMD_EXPRESSION_TARGETS[exprKey]) {
          if (normalizedName === candidateName) {
            cache[exprKey].push({ influences, index, weight });
            totalMatched++;
          }
        }
      }
    }
  });

  return totalMatched > 0 ? cache : null;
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

/**
 * Pure black studio backdrop dome with only a whisper-quiet silhouette halo
 * so the character stands out cleanly against obsidian black.
 */
function createBlackStudioBackdropShader(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      uTop: { value: new THREE.Color("#000000") },
      uMid: { value: new THREE.Color("#050507") },
      uBottom: { value: new THREE.Color("#000000") },
      uEmotionTint: { value: new THREE.Color("#3b0c18") },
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
      uniform vec3 uBottom;
      uniform vec3 uEmotionTint;
      uniform float uSpeakingBoost;
      varying vec3 vWorldDir;
      void main() {
        float y = vWorldDir.y;
        vec3 base = mix(uBottom, uMid, smoothstep(-0.5, 0.05, y));
        base = mix(base, uTop, smoothstep(0.05, 0.65, y));

        // Ultra-subtle studio separation halo behind head/shoulders on pure black.
        vec3 haloDir = normalize(vec3(0.0, 0.03, -1.0));
        float halo = pow(max(0.0, dot(vWorldDir, haloDir)), 5.0);
        base += uEmotionTint * halo * (0.14 + uSpeakingBoost * 0.14);

        gl_FragColor = vec4(base, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const cvs = document.createElement("canvas");
  cvs.width = size;
  cvs.height = size;
  const ctx = cvs.getContext("2d")!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 8, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(0, 0, 0, 0.72)");
  grad.addColorStop(0.6, "rgba(0, 0, 0, 0.25)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cvs);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function cacheVrmBones(vrm: VRM): CachedVrmBones {
  const h = vrm.humanoid;
  return {
    hips: h?.getNormalizedBoneNode("hips") ?? null,
    spine: h?.getNormalizedBoneNode("spine") ?? null,
    chest: h?.getNormalizedBoneNode("chest") ?? null,
    upperChest: h?.getNormalizedBoneNode("upperChest") ?? null,
    neck: h?.getNormalizedBoneNode("neck") ?? null,
    head: h?.getNormalizedBoneNode("head") ?? null,
    leftShoulder: h?.getNormalizedBoneNode("leftShoulder") ?? null,
    rightShoulder: h?.getNormalizedBoneNode("rightShoulder") ?? null,
    leftUpperArm: h?.getNormalizedBoneNode("leftUpperArm") ?? null,
    rightUpperArm: h?.getNormalizedBoneNode("rightUpperArm") ?? null,
    leftLowerArm: h?.getNormalizedBoneNode("leftLowerArm") ?? null,
    rightLowerArm: h?.getNormalizedBoneNode("rightLowerArm") ?? null,
    leftHand: h?.getNormalizedBoneNode("leftHand") ?? null,
    rightHand: h?.getNormalizedBoneNode("rightHand") ?? null,
    leftUpperLeg: h?.getNormalizedBoneNode("leftUpperLeg") ?? null,
    rightUpperLeg: h?.getNormalizedBoneNode("rightUpperLeg") ?? null,
    leftLowerLeg: h?.getNormalizedBoneNode("leftLowerLeg") ?? null,
    rightLowerLeg: h?.getNormalizedBoneNode("rightLowerLeg") ?? null,
  };
}

function setVrmNaturalRestPose(bones: CachedVrmBones, rotSignXZ: number, isChibi: boolean): void {
  // Normalized VRM 0.x faces -Z (left arm = -X, +Z lowers it).
  // Normalized VRM 1.0 faces +Z (left arm = +X, -Z lowers it; rotSignXZ = -1).
  const armDownZ = isChibi ? 1.06 : 1.22;
  const elbowInY = isChibi ? 0.24 : 0.18;
  if (bones.leftUpperArm) bones.leftUpperArm.rotation.set(0.06 * rotSignXZ, 0.05, armDownZ * rotSignXZ);
  if (bones.rightUpperArm) bones.rightUpperArm.rotation.set(0.06 * rotSignXZ, -0.05, -armDownZ * rotSignXZ);
  if (bones.leftLowerArm) bones.leftLowerArm.rotation.set(0.04 * rotSignXZ, elbowInY, 0.12 * rotSignXZ);
  if (bones.rightLowerArm) bones.rightLowerArm.rotation.set(0.04 * rotSignXZ, -elbowInY, -0.12 * rotSignXZ);
  if (bones.leftHand) bones.leftHand.rotation.set(0, 0, 0.06 * rotSignXZ);
  if (bones.rightHand) bones.rightHand.rotation.set(0, 0, -0.06 * rotSignXZ);
}

export function VrmStage({
  modelUrl,
  modelName,
  modelReloadSignal = 0,
  isChibiHint,
  isSearching = false,
  cameraPreset,
  resetCameraSignal = 0,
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
  const isChibiHintRef = useRef<boolean>(Boolean(isChibiHint));
  const isSearchingRef = useRef<boolean>(Boolean(isSearching));
  const loadModelFnRef = useRef<((url: string) => void) | null>(null);
  const requestCameraTransitionRef = useRef<(() => void) | null>(null);

  isChibiHintRef.current = Boolean(isChibiHint);
  isSearchingRef.current = Boolean(isSearching);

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
    requestCameraTransitionRef.current?.();
  }, [cameraPreset]);

  useEffect(() => {
    if (resetCameraSignal > 0) {
      requestCameraTransitionRef.current?.();
    }
  }, [resetCameraSignal]);

  // Mount Three.js + VRM scene once.
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#000000");

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const camera = new THREE.PerspectiveCamera(28, width / height, 0.05, 50);
    camera.position.set(0, 0.72, 3.25);
    camera.lookAt(0, 0.65, 0);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: "high-performance",
      alpha: false,
      stencil: false,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    // Cap DPR at 1.5 to keep drag/orbit crisp and ultra-smooth on HiDPI displays.
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height);
    // Use lightweight contact shadow texture instead of heavy dynamic shadow map passes during drag.
    renderer.shadowMap.enabled = false;
    renderer.domElement.setAttribute("data-testid", "red-queen-canvas");
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.touchAction = "none";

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

    // Lightweight PBR environment reflections.
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    // Pure black studio backdrop dome.
    const backdropGeo = new THREE.SphereGeometry(16, 24, 16);
    const backdropMat = createBlackStudioBackdropShader();
    const backdropMesh = new THREE.Mesh(backdropGeo, backdropMat);
    scene.add(backdropMesh);

    // Crisp minimalist crimson ground ring on black void.
    const ringGeo = new THREE.RingGeometry(0.6, 0.625, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xc8233c,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.y = 0.015;
    scene.add(ringMesh);

    const outerRingGeo = new THREE.RingGeometry(1.14, 1.15, 48);
    outerRingGeo.rotateX(-Math.PI / 2);
    const outerRingMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
    });
    const outerRingMesh = new THREE.Mesh(outerRingGeo, outerRingMat);
    outerRingMesh.position.y = 0.018;
    scene.add(outerRingMesh);

    const shadowTex = createContactShadowTexture();
    const contactShadowGeo = new THREE.CircleGeometry(0.54, 24);
    contactShadowGeo.rotateX(-Math.PI / 2);
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const contactShadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    contactShadow.position.y = 0.01;
    scene.add(contactShadow);

    // Clean 3-point lighting tailored for pure black studio backdrop.
    const hemiLight = new THREE.HemisphereLight(0xe6e4f0, 0x161214, 1.0);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff4ec, 1.55);
    keyLight.position.set(1.5, 2.4, 2.2);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x9fb8db, 0.7);
    fillLight.position.set(-2.0, 1.6, 1.8);
    scene.add(fillLight);

    // Crisp rim light separates dark hair and outfit sharply against pure black.
    const rimLight = new THREE.DirectionalLight(0xf43f5e, 2.25);
    rimLight.position.set(0.4, 2.2, -2.2);
    scene.add(rimLight);

    const lookAtTarget = new THREE.Object3D();
    lookAtTarget.position.set(0, 1.4, 2.0);
    scene.add(lookAtTarget);

    // Minimalist ambient embers (InstancedMesh, lightweight count = 16).
    const particleCount = 16;
    const moteGeo = new THREE.OctahedronGeometry(0.011, 0);
    const moteMat = new THREE.MeshBasicMaterial({
      color: 0xd82848,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    const motes = new THREE.InstancedMesh(moteGeo, moteMat, particleCount);
    motes.frustumCulled = false;
    const moteSeeds: Array<{ x: number; y: number; z: number; s: number; p: number }> = [];
    const dummy = new THREE.Object3D();
    for (let i = 0; i < particleCount; i++) {
      const seed = {
        x: Math.sin(i * 12.9898) * 1.65,
        y: 0.4 + ((i * 0.17) % 1.9),
        z: -0.9 - Math.abs(Math.cos(i * 4.13)) * 1.3,
        s: 0.55 + ((i * 0.31) % 0.9),
        p: i * 1.1,
      };
      moteSeeds.push(seed);
      dummy.position.set(seed.x, seed.y, seed.z);
      dummy.scale.setScalar(seed.s);
      dummy.updateMatrix();
      motes.setMatrixAt(i, dummy.matrix);
    }
    motes.instanceMatrix.needsUpdate = true;
    scene.add(motes);

    // Diegetic 3D holographic crimson scan rig floating to screen-LEFT (-X) while searching the web.
    const holoGroup = new THREE.Group();
    holoGroup.position.set(-0.62, 0.92, 0.18);
    holoGroup.rotation.y = 0.36;
    const holoOuterGeo = new THREE.RingGeometry(0.18, 0.194, 40, 1, 0, Math.PI * 1.45);
    const holoOuterMat = new THREE.MeshBasicMaterial({
      color: 0xe12d4a,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const holoOuterRing = new THREE.Mesh(holoOuterGeo, holoOuterMat);
    const holoInnerGeo = new THREE.RingGeometry(0.11, 0.12, 32, 1, Math.PI * 0.4, Math.PI * 1.25);
    const holoInnerMat = new THREE.MeshBasicMaterial({
      color: 0xff8fa0,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const holoInnerRing = new THREE.Mesh(holoInnerGeo, holoInnerMat);
    const holoScanGeo = new THREE.PlaneGeometry(0.24, 0.008);
    const holoScanMat = new THREE.MeshBasicMaterial({
      color: 0xff526c,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const holoScanLine = new THREE.Mesh(holoScanGeo, holoScanMat);
    holoGroup.add(holoOuterRing, holoInnerRing, holoScanLine);
    holoGroup.visible = false;
    scene.add(holoGroup);

    // Full free OrbitControls: 1-finger/left-drag rotate 360°, 2-finger pinch/wheel zoom, 2-finger/right-drag pan anywhere.
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableRotate = true;
    controls.enableZoom = true;
    controls.enablePan = true;
    controls.screenSpacePanning = true;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.78;
    controls.zoomSpeed = 0.95;
    controls.panSpeed = 0.85;
    controls.minPolarAngle = 0.08;
    controls.maxPolarAngle = Math.PI - 0.12;
    controls.minDistance = 0.32;
    controls.maxDistance = 9.5;
    controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
    controls.target.set(0, 0.65, 0);
    controls.update();

    // Runtime VRM state.
    let currentVrm: VRM | null = null;
    let cachedBones: CachedVrmBones | null = null;
    let mmdMorphCache: MmdMorphCache | null = null;
    let rotSignXZ = 1; // +1 for VRM 0.x normalized axes, -1 for VRM 1.0 normalized axes
    let loadTicket = 0;
    let headRestY = 1.38;
    let modelHeight = 1.56;
    let modelScaleFactor = 1;
    let hipsRestY = 0;
    let blinkState = createBlinkState(3.2);
    let exprWeights = createZeroExpressionWeights();
    const motionEngine = new BodyMotionEngine();
    let pointerX = 0;
    let pointerY = 0;
    let userControlling = false;
    let transitionActive = false;
    let holoBlend = 0;
    let canvasRect = renderer.domElement.getBoundingClientRect();
    const emotionTintTarget = new THREE.Color("#3b0c18");
    let camInitialized = false;
    let lastGestureId = -1;
    let lastBodyControlId = -1;
    let lastDomEmotion = "";
    let lastDomMotion = "";
    let lastDomSpeaking = "";
    let lastDomPosture = "";
    let lastDomGaze = "";
    let lastDomSearching = "";
    let frameCounter = 0;

    controls.addEventListener("start", () => {
      userControlling = true;
      transitionActive = false;
    });
    controls.addEventListener("end", () => {
      userControlling = false;
    });

    const computePresetTargets = (preset: CameraPreset) => {
      const aspect = Math.max(0.4, camera.aspect || 1);
      const narrowBoost = aspect < 0.78 ? THREE.MathUtils.clamp(0.86 / aspect, 1.0, 1.24) : 1.0;

      if (preset === "closeup") {
        const dist = Math.max(0.75, modelHeight * 0.58) * (aspect < 0.78 ? 1.15 : 1.0);
        _camLookTarget.set(0, headRestY + modelHeight * 0.01, 0);
        _camPosTarget.set(0, headRestY + modelHeight * 0.02, dist);
      } else if (preset === "full") {
        // Fit hat-to-shoes clearly above the bottom subtitle caption bar and control dock.
        const vFovRad = THREE.MathUtils.degToRad(camera.fov);
        const fitDist = (modelHeight * 0.78) / Math.tan(vFovRad * 0.5);
        const dist = Math.max(2.6, fitDist * narrowBoost);
        // Lowering lookY lifts the character vertically into the unobstructed upper-center stage.
        const lookY = modelHeight * 0.34;
        _camLookTarget.set(0, lookY, 0);
        _camPosTarget.set(0, lookY + modelHeight * 0.04, dist);
      } else {
        const dist = Math.max(1.4, modelHeight * 1.05) * (aspect < 0.78 ? 1.18 : 1.0);
        _camLookTarget.set(0, headRestY - modelHeight * 0.06, 0);
        _camPosTarget.set(0, headRestY, dist);
      }
    };

    requestCameraTransitionRef.current = () => {
      transitionActive = true;
    };

    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));

    const disposeCurrentVrm = () => {
      if (currentVrm) {
        scene.remove(currentVrm.scene);
        VRMUtils.deepDispose(currentVrm.scene);
        currentVrm = null;
        cachedBones = null;
        mmdMorphCache = null;
      }
    };

    const computeModelMetrics = (vrm: VRM, bones: CachedVrmBones) => {
      vrm.scene.updateMatrixWorld(true);
      _box.setFromObject(vrm.scene);
      _box.getSize(_size);
      modelHeight = Math.max(0.4, _size.y);

      if (bones.head) {
        bones.head.getWorldPosition(_headWorldPos);
        headRestY = _headWorldPos.y;
      } else {
        headRestY = modelHeight * 0.84;
      }

      const minY = _box.min.y;
      if (Number.isFinite(minY) && Math.abs(minY) > 0.005) {
        vrm.scene.position.y -= minY;
        headRestY -= minY;
      }

      hipsRestY = bones.hips ? bones.hips.position.y : 0;

      const headRatio = Math.max(0, (modelHeight - headRestY) / modelHeight);
      const isChibi = isChibiHintRef.current || modelHeight < 1.15 || headRatio > 0.23;
      const heightScale = THREE.MathUtils.clamp(modelHeight / 1.52, 0.4, 1.35);
      modelScaleFactor = heightScale;

      const footScale = THREE.MathUtils.clamp(heightScale, 0.48, 1.25);
      ringMesh.scale.setScalar(footScale);
      outerRingMesh.scale.setScalar(footScale);
      contactShadow.scale.setScalar(footScale);
      holoGroup.position.set(-0.56 * footScale, modelHeight * 0.62, 0.22 * footScale);
      holoGroup.scale.setScalar(THREE.MathUtils.clamp(heightScale, 0.68, 1.15));
      controls.maxDistance = Math.max(9.0, modelHeight * 5.2);

      return { isChibi, heightScale };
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
          try {
            VRMUtils.combineSkeletons(vrm.scene);
          } catch {
            // Safe fallback if a VRM uses non-standard skeleton hierarchy.
          }
          VRMUtils.rotateVRM0(vrm);

          vrm.scene.traverse((obj) => {
            obj.frustumCulled = true;
            if ((obj as THREE.Mesh).isMesh) {
              const mesh = obj as THREE.Mesh;
              mesh.castShadow = false;
              mesh.receiveShadow = false;
            }
          });

          disposeCurrentVrm();
          currentVrm = vrm;
          rotSignXZ = vrm.meta?.metaVersion === "1" ? -1 : 1;
          cachedBones = cacheVrmBones(vrm);
          mmdMorphCache = buildMmdMorphCache(vrm);
          vrm.scene.position.set(0, 0, 0);
          scene.add(vrm.scene);

          // Apply approximate resting pose first so bounding-box height reflects natural posture, then calibrate exact proportions.
          setVrmNaturalRestPose(cachedBones, rotSignXZ, isChibiHintRef.current);
          const profile = computeModelMetrics(vrm, cachedBones);
          setVrmNaturalRestPose(cachedBones, rotSignXZ, profile.isChibi);
          motionEngine.resetPose(profile);
          vrm.humanoid?.update();
          vrm.springBoneManager?.reset();

          if (vrm.lookAt) {
            vrm.lookAt.target = lookAtTarget;
          }

          camInitialized = false;
          transitionActive = true;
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

    // Passive gaze pointer tracking + double-click resets view smoothly.
    const onPointerMove = (e: PointerEvent) => {
      if (canvasRect.width <= 0 || canvasRect.height <= 0) return;
      pointerX = ((e.clientX - canvasRect.left) / canvasRect.width) * 2 - 1;
      pointerY = -(((e.clientY - canvasRect.top) / canvasRect.height) * 2 - 1);
    };

    const onDoubleClick = () => {
      transitionActive = true;
    };

    renderer.domElement.addEventListener("pointermove", onPointerMove, { passive: true });
    renderer.domElement.addEventListener("dblclick", onDoubleClick);

    const onResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      canvasRect = renderer.domElement.getBoundingClientRect();
    };
    window.addEventListener("resize", onResize, { passive: true });
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : null;
    resizeObserver?.observe(container);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let disposed = false;
    let rafId = 0;
    let timeoutId = 0;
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
            timeoutId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            timeoutId = window.setTimeout(cb, 80);
          }
        };
        timeoutId = window.setTimeout(poll, 5);
      } else {
        timeoutId = window.setTimeout(cb, 80);
      }
    }

    const tick = () => {
      if (disposed) return;

      const now = performance.now();
      const dt = Math.min(0.08, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsed += dt;
      frameCounter++;

      const audioFrame = sampleAudioFrameRef.current(dt);
      const {
        visemes,
        energy,
        speaking,
        centroid,
        syllableAccent,
        micLevel,
        isThinking,
        pendingGesture,
        pendingBodyControl,
      } = audioFrame;
      const { emotion, intensity } = getEmotionTargetRef.current();

      if (pendingGesture && pendingGesture.id !== lastGestureId) {
        lastGestureId = pendingGesture.id;
        motionEngine.triggerGesture(pendingGesture.type, elapsed, pendingGesture.type === "wave" ? 2.8 : 2.2);
      }

      if (pendingBodyControl && pendingBodyControl.id !== lastBodyControlId) {
        lastBodyControlId = pendingBodyControl.id;
        motionEngine.setBodyDirective(pendingBodyControl.directive, elapsed);
      }

      const conversationalState: ConversationalState = speaking
        ? "speaking"
        : isThinking
          ? "thinking"
          : micLevel > 0.1
            ? "listening"
            : "idle";

      // Subtle silhouette glow shift behind avatar on pure black.
      switch (emotion) {
        case "happy":
          emotionTintTarget.set("#4f1224");
          break;
        case "sad":
          emotionTintTarget.set("#191730");
          break;
        case "angry":
          emotionTintTarget.set("#5c0f15");
          break;
        case "surprised":
          emotionTintTarget.set("#4b142d");
          break;
        case "relaxed":
          emotionTintTarget.set("#2e101c");
          break;
        default:
          emotionTintTarget.set("#360b16");
          break;
      }
      backdropMat.uniforms.uEmotionTint.value.lerp(emotionTintTarget, 1 - Math.exp(-3.5 * dt));
      backdropMat.uniforms.uSpeakingBoost.value = THREE.MathUtils.damp(
        backdropMat.uniforms.uSpeakingBoost.value,
        energy,
        10,
        dt,
      );

      // Update lightweight ambient dust motes every 2nd frame while idle (skip during active camera move!).
      if (!userControlling && frameCounter % 2 === 0) {
        for (let i = 0; i < particleCount; i++) {
          const seed = moteSeeds[i];
          dummy.position.set(
            seed.x + Math.sin(elapsed * 0.35 + seed.p) * 0.08,
            seed.y + Math.sin(elapsed * 0.55 + seed.p) * 0.12,
            seed.z,
          );
          dummy.rotation.set(elapsed * 0.25 + seed.p, elapsed * 0.32, 0);
          dummy.scale.setScalar(seed.s * (0.88 + Math.sin(elapsed * 1.1 + seed.p) * 0.12));
          dummy.updateMatrix();
          motes.setMatrixAt(i, dummy.matrix);
        }
        motes.instanceMatrix.needsUpdate = true;
      }

      // Smoothly animate diegetic 3D holographic crimson ring on screen-LEFT while searching the web.
      const searchingNow = isSearchingRef.current;
      holoBlend = THREE.MathUtils.damp(holoBlend, searchingNow ? 1 : 0, 7, dt);
      if (holoBlend > 0.02) {
        holoGroup.visible = true;
        holoGroup.position.y = modelHeight * 0.62 + Math.sin(elapsed * 2.1) * 0.018 * modelScaleFactor;
        holoOuterRing.rotation.z = elapsed * 0.9;
        holoInnerRing.rotation.z = -elapsed * 1.35;
        holoScanLine.position.y = Math.sin(elapsed * 3.4) * 0.11;
        holoOuterMat.opacity = 0.72 * holoBlend;
        holoInnerMat.opacity = 0.55 * holoBlend;
        holoScanMat.opacity = 0.85 * holoBlend;
      } else {
        holoGroup.visible = false;
      }

      // Initial framing or user-triggered preset transition (immediately cancelled on manual OrbitControls drag/pan/zoom!).
      if (!camInitialized) {
        computePresetTargets(cameraPresetRef.current);
        camera.position.copy(_camPosTarget);
        controls.target.copy(_camLookTarget);
        controls.update();
        camInitialized = true;
        transitionActive = false;
      } else if (transitionActive) {
        computePresetTargets(cameraPresetRef.current);
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _camPosTarget.x, 7.5, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _camPosTarget.y, 7.5, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _camPosTarget.z, 7.5, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, _camLookTarget.x, 7.5, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, _camLookTarget.y, 7.5, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, _camLookTarget.z, 7.5, dt);
        if (
          camera.position.distanceToSquared(_camPosTarget) < 0.0004 &&
          controls.target.distanceToSquared(_camLookTarget) < 0.0004
        ) {
          camera.position.copy(_camPosTarget);
          controls.target.copy(_camLookTarget);
          transitionActive = false;
        }
        controls.update();
      } else {
        controls.update();
      }

      // Update VRM avatar animation using cached bone nodes (zero per-frame string lookups).
      if (currentVrm && cachedBones) {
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

        if (mmdMorphCache) {
          const exprEntries: Array<[ExprWeightKey, number]> = [
            ["happy", exprWeights.happy],
            ["sad", exprWeights.sad],
            ["angry", exprWeights.angry],
            ["surprised", exprWeights.surprised],
            ["relaxed", exprWeights.relaxed],
            ["blink", exprWeights.blink],
            ["aa", exprWeights.aa],
            ["ih", exprWeights.ih],
            ["ou", exprWeights.ou],
            ["ee", exprWeights.ee],
            ["oh", exprWeights.oh],
          ];
          for (const [key, val] of exprEntries) {
            const bindings = mmdMorphCache[key];
            for (let i = 0; i < bindings.length; i++) {
              const bnd = bindings[i];
              bnd.influences[bnd.index] = Math.min(1, val * bnd.weight);
            }
          }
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
          isSearching: searchingNow,
        });

        const explicitGaze = pose.activeGaze !== "camera";
        lookAtTarget.position.x = THREE.MathUtils.damp(
          lookAtTarget.position.x,
          explicitGaze ? pose.eyeSaccadeX * 1.45 : pointerX * 0.5 + pose.eyeSaccadeX,
          10,
          dt,
        );
        lookAtTarget.position.y = THREE.MathUtils.damp(
          lookAtTarget.position.y,
          headRestY + (explicitGaze ? pose.eyeSaccadeY * 1.3 : pointerY * 0.28 + pose.eyeSaccadeY),
          10,
          dt,
        );

        const b = cachedBones;
        const sXZ = rotSignXZ;
        if (b.hips) {
          b.hips.position.x = pose.hipsShiftX * sXZ;
          b.hips.position.y = hipsRestY + pose.hipsShiftY;
          b.hips.rotation.set(0, pose.hipsRotY, pose.hipsRotZ * sXZ);
        }

        // Fold missing chest into spine smoothly (e.g. Furina omits chest bone), or distribute into upperChest when present.
        if (b.spine) {
          const chestFold = b.chest ? 0 : 0.72;
          b.spine.rotation.set(
            (pose.spine.x + pose.chest.x * chestFold) * sXZ,
            pose.spine.y + pose.chest.y * chestFold,
            (pose.spine.z + pose.chest.z * chestFold) * sXZ,
          );
        }
        if (b.chest) {
          const chestShare = b.upperChest ? 0.65 : 1.0;
          b.chest.rotation.set(
            pose.chest.x * chestShare * sXZ,
            pose.chest.y * chestShare,
            pose.chest.z * chestShare * sXZ,
          );
        }
        if (b.upperChest) {
          b.upperChest.rotation.set(
            pose.chest.x * 0.35 * sXZ,
            pose.chest.y * 0.35,
            pose.chest.z * 0.35 * sXZ,
          );
        }

        if (b.neck) {
          b.neck.rotation.set(pose.neck.x * sXZ, pose.neck.y, pose.neck.z * sXZ);
        }
        if (b.head) {
          const neckFold = b.neck ? 0 : 0.75;
          b.head.rotation.set(
            (pose.head.x + pose.neck.x * neckFold) * sXZ,
            pose.head.y + pose.neck.y * neckFold,
            (pose.head.z + pose.neck.z * neckFold) * sXZ,
          );
        }

        if (b.leftShoulder) b.leftShoulder.rotation.z = pose.leftShoulderZ * sXZ;
        if (b.rightShoulder) b.rightShoulder.rotation.z = pose.rightShoulderZ * sXZ;

        const leftShFold = b.leftShoulder ? 0 : pose.leftShoulderZ * 0.5;
        const rightShFold = b.rightShoulder ? 0 : pose.rightShoulderZ * 0.5;

        if (b.leftUpperArm) {
          b.leftUpperArm.rotation.set(
            pose.leftUpperArm.x * sXZ,
            pose.leftUpperArm.y,
            (pose.leftUpperArm.z + leftShFold) * sXZ,
          );
        }
        if (b.rightUpperArm) {
          b.rightUpperArm.rotation.set(
            pose.rightUpperArm.x * sXZ,
            pose.rightUpperArm.y,
            (pose.rightUpperArm.z + rightShFold) * sXZ,
          );
        }
        if (b.leftLowerArm) {
          b.leftLowerArm.rotation.set(pose.leftLowerArm.x * sXZ, pose.leftLowerArm.y, pose.leftLowerArm.z * sXZ);
        }
        if (b.rightLowerArm) {
          b.rightLowerArm.rotation.set(pose.rightLowerArm.x * sXZ, pose.rightLowerArm.y, pose.rightLowerArm.z * sXZ);
        }
        if (b.leftHand) {
          b.leftHand.rotation.set(pose.leftHand.x * sXZ, pose.leftHand.y, pose.leftHand.z * sXZ);
        }
        if (b.rightHand) {
          b.rightHand.rotation.set(pose.rightHand.x * sXZ, pose.rightHand.y, pose.rightHand.z * sXZ);
        }

        if (b.leftUpperLeg) {
          b.leftUpperLeg.rotation.set(pose.leftUpperLeg.x * sXZ, pose.leftUpperLeg.y, pose.leftUpperLeg.z * sXZ);
        }
        if (b.rightUpperLeg) {
          b.rightUpperLeg.rotation.set(pose.rightUpperLeg.x * sXZ, pose.rightUpperLeg.y, pose.rightUpperLeg.z * sXZ);
        }
        if (b.leftLowerLeg) {
          b.leftLowerLeg.rotation.set(pose.leftLowerLeg.x * sXZ, 0, 0);
        }
        if (b.rightLowerLeg) {
          b.rightLowerLeg.rotation.set(pose.rightLowerLeg.x * sXZ, 0, 0);
        }

        // Sub-step VRM update cleanly on slow frames so spring bones (long hair, capes, skirts) stay fluid.
        const subSteps = dt > 0.032 ? 2 : 1;
        const stepDt = dt / subSteps;
        for (let stepIdx = 0; stepIdx < subSteps; stepIdx++) {
          currentVrm.update(stepDt);
        }

        // Mutate DOM attributes strictly on value change (zero per-frame style thrashing).
        if (emotion !== lastDomEmotion) {
          lastDomEmotion = emotion;
          renderer.domElement.setAttribute("data-emotion", emotion);
        }
        if (conversationalState !== lastDomMotion) {
          lastDomMotion = conversationalState;
          renderer.domElement.setAttribute("data-motion-state", conversationalState);
        }
        const speakingAttr = speaking ? "true" : "false";
        if (speakingAttr !== lastDomSpeaking) {
          lastDomSpeaking = speakingAttr;
          renderer.domElement.setAttribute("data-speaking", speakingAttr);
        }
        if (pose.activePosture !== lastDomPosture) {
          lastDomPosture = pose.activePosture;
          renderer.domElement.setAttribute("data-posture", pose.activePosture);
        }
        if (pose.activeGaze !== lastDomGaze) {
          lastDomGaze = pose.activeGaze;
          renderer.domElement.setAttribute("data-gaze", pose.activeGaze);
        }
        const searchingAttr = searchingNow ? "true" : "false";
        if (searchingAttr !== lastDomSearching) {
          lastDomSearching = searchingAttr;
          renderer.domElement.setAttribute("data-searching", searchingAttr);
        }
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      clearTimeout(timeoutId);
      resizeObserver?.disconnect();
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      renderer.domElement.removeEventListener("webglcontextrestored", onContextRestored);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("dblclick", onDoubleClick);
      window.removeEventListener("resize", onResize);
      controls.dispose();
      disposeCurrentVrm();
      backdropGeo.dispose();
      backdropMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      outerRingGeo.dispose();
      outerRingMat.dispose();
      contactShadowGeo.dispose();
      contactShadowMat.dispose();
      shadowTex.dispose();
      moteGeo.dispose();
      moteMat.dispose();
      holoOuterGeo.dispose();
      holoOuterMat.dispose();
      holoInnerGeo.dispose();
      holoInnerMat.dispose();
      holoScanGeo.dispose();
      holoScanMat.dispose();
      envTarget.dispose();
      renderer.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const prevUrlRef = useRef(modelUrl);
  useEffect(() => {
    if (prevUrlRef.current !== modelUrl) {
      prevUrlRef.current = modelUrl;
      loadModelFnRef.current?.(modelUrl);
    }
  }, [modelUrl]);

  useEffect(() => {
    if (modelReloadSignal > 0 && modelUrl) {
      loadModelFnRef.current?.(modelUrl);
    }
  }, [modelReloadSignal, modelUrl]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-black">
      <div
        ref={mountRef}
        className="absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing"
        aria-label={`Avatar 3D Red Queen menggunakan model ${modelName}`}
      />
      {contextLost && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/95 p-6 text-center">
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
