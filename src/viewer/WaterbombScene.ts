import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  CUBE_FACE_FRAMES,
  CUBE_FACE_IDS,
  CUBE_HALF_SIZE,
  evaluateFoldMesh,
  type CubeFaceId,
  type FacetRegionRole,
  type InflationMode,
  type RgbaBuffer,
} from '../origami/index.ts';
import type { CubeTextureFaces, SamplingMode } from '../baker/index.ts';

export type ViewportMode = 'simulator' | 'compare' | 'sheet';

export type GuidedMapMode = null | 'blowhole' | 'front';
export type GuidedPreviewRole = 'blowhole' | 'clean' | 'pocket' | 'front';

export interface SceneOptions {
  readonly t: number;
  readonly inflationMode: InflationMode;
  readonly explodeLayers: number;
  readonly showUvOverlay: boolean;
  readonly showCreases: boolean;
  readonly showSeamMap: boolean;
  readonly xrayMode: boolean;
  readonly showDiffHeatmap: boolean;
  readonly viewportMode: ViewportMode;
  readonly syncCameras?: boolean;
  readonly selectedTargetFace?: CubeFaceId | null;
  readonly selectedPhysicalSlot?: CubeFaceId | null;
  readonly showGrid?: boolean;
  readonly showSelectionHighlights?: boolean;
  readonly guidedMode?: GuidedMapMode;
  readonly guidedCandidateFaces?: ReadonlySet<CubeFaceId> | null;
  readonly guidedPreviewPlacements?: Partial<Record<CubeFaceId, GuidedPreviewRole>> | null;
  readonly guidedBlowholeSlot?: CubeFaceId | null;
  readonly samplingMode?: SamplingMode;
  /** Vertical framing shift in CSS pixels (positive shifts the subject upward in view). */
  readonly framingShiftPx?: number;
  /** Camera zoom multiplier for responsive framing (1 = default). */
  readonly framingZoom?: number;
}

export interface SceneInteractionCallbacks {
  readonly onSelectTargetFace?: (face: CubeFaceId) => void;
  readonly onSelectPhysicalSlot?: (slot: CubeFaceId) => void;
  readonly onHoverTargetFace?: (face: CubeFaceId | null) => void;
  readonly onHoverPhysicalSlot?: (slot: CubeFaceId | null) => void;
}

const ROLE_COLORS: Record<FacetRegionRole, [number, number, number]> = {
  top: [0.16, 0.78, 0.56],
  left: [0.58, 0.36, 0.92],
  right: [0.22, 0.58, 0.96],
  bottom: [0.46, 0.52, 0.62],
  side_center: [0.96, 0.42, 0.28],
  side_flap: [0.98, 0.72, 0.2],
  side_hidden_center: [0.55, 0.24, 0.24],
  side_wing: [0.35, 0.35, 0.4],
  pocket_outer: [0.28, 0.32, 0.42],
  pocket_inner: [0.24, 0.26, 0.34],
  tucked_tip: [0.76, 0.78, 0.84],
  tucked_corner: [0.85, 0.45, 0.65],
};

function applyTextureSampling(tex: THREE.DataTexture, samplingMode: SamplingMode = 'smooth'): void {
  if (samplingMode === 'pixel') {
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
  } else {
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
  }
  tex.needsUpdate = true;
}

function rgbaBufferToDataTexture(
  buf: RgbaBuffer,
  flipY = true,
  samplingMode: SamplingMode = 'smooth',
): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    new Uint8Array(buf.data),
    buf.width,
    buf.height,
    THREE.RGBAFormat,
  );
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = flipY;
  applyTextureSampling(tex, samplingMode);
  return tex;
}

function createFloorVignetteTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(
    size * 0.5,
    size * 0.5,
    0,
    size * 0.5,
    size * 0.5,
    size * 0.5,
  );
  grad.addColorStop(0.0, '#1b1b1e');
  grad.addColorStop(0.48, '#161618');
  grad.addColorStop(0.84, '#121213');
  grad.addColorStop(1.0, '#111112');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface HighlightVisual {
  group: THREE.Group;
  lineGeo: THREE.BufferGeometry;
  fillGeo: THREE.BufferGeometry;
  lineMat: THREE.LineBasicMaterial;
  fillMat: THREE.MeshBasicMaterial;
}

interface MainHighlightVisual extends HighlightVisual {
  lines: THREE.LineSegments;
  fill: THREE.Mesh;
  diagGeo: THREE.BufferGeometry;
  diagMat: THREE.LineBasicMaterial;
  diagLines: THREE.LineSegments;
  diagShadowGeo: THREE.BufferGeometry;
  diagShadowMat: THREE.MeshBasicMaterial;
  diagShadow: THREE.Mesh;
  ringGeo: THREE.BufferGeometry;
  ringMat: THREE.LineBasicMaterial;
  ringLine: THREE.LineLoop;
  ringFillGeo: THREE.BufferGeometry;
  ringFillMat: THREE.MeshBasicMaterial;
  ringFill: THREE.Mesh;
}

const HIGHLIGHT_BRACKET_RATIO = 0.9;
const HIGHLIGHT_ARM_RATIO = 0.28;
const HIGHLIGHT_GRID_SEGMENTS = 8;
const HIGHLIGHT_ARM_SEGMENTS = 4;
const HIGHLIGHT_DIAG_DASHES = 7;
const HIGHLIGHT_DIAG_SUB = 2;
const HIGHLIGHT_RING_SEGMENTS = 32;
const HIGHLIGHT_RING_RATIO = 0.25;
const HIGHLIGHT_DIAG_RATIO = 0.72;

function buildIndexedQuadGridIndices(segments: number): number[] {
  const indices: number[] = [];
  const stride = segments + 1;
  for (let iy = 0; iy < segments; iy++) {
    for (let ix = 0; ix < segments; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = (iy + 1) * stride + ix;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }
  return indices;
}

export class WaterbombViewerController {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly sceneMain: THREE.Scene;
  private readonly sceneRef: THREE.Scene;
  private readonly cameraMain: THREE.PerspectiveCamera;
  private readonly cameraRef: THREE.PerspectiveCamera;
  private readonly controlsMain: OrbitControls;
  private readonly controlsRef: OrbitControls;

  private readonly frontGeo: THREE.BufferGeometry;
  private readonly backGeo: THREE.BufferGeometry;
  private readonly edgeGeo: THREE.BufferGeometry;
  private readonly frontMesh: THREE.Mesh;
  private readonly frontMat: THREE.MeshStandardMaterial;
  private readonly backMat: THREE.MeshStandardMaterial;
  private readonly edgeMat: THREE.MeshStandardMaterial;
  private readonly edgeMesh: THREE.Mesh;
  private readonly overlayMat: THREE.MeshBasicMaterial;
  private readonly overlayGeo: THREE.BufferGeometry;
  private readonly creaseLines: THREE.LineSegments;
  private readonly seamLines: THREE.LineSegments;

  private readonly refCubeGroup: THREE.Group;
  private readonly refCubePlaneGeo: THREE.PlaneGeometry;
  private readonly refCubeMaterials: Record<CubeFaceId, THREE.MeshStandardMaterial>;
  private readonly diffOverlayGroup: THREE.Group;
  private readonly diffMaterials: Record<CubeFaceId, THREE.MeshBasicMaterial>;
  private readonly refHighlights: Record<CubeFaceId, HighlightVisual>;
  private readonly mainHighlights: Record<CubeFaceId, MainHighlightVisual>;

  private readonly gridHelper: THREE.GridHelper;
  private readonly floorVignetteMesh: THREE.Mesh;
  private readonly floorVignetteTex: THREE.CanvasTexture;
  private readonly shadowFloorMesh: THREE.Mesh;

  private readonly raycaster = new THREE.Raycaster();
  private readonly callbacks: SceneInteractionCallbacks;
  private hoveredTargetFace: CubeFaceId | null = null;
  private hoveredPhysicalSlot: CubeFaceId | null = null;
  private pointerDownPos: { x: number; y: number } | null = null;
  private isPointerDown = false;

  private sheetTex: THREE.DataTexture | null = null;
  private keyLight: THREE.DirectionalLight | null = null;
  private rafId = 0;
  private needsRenderFlag = true;
  private disposed = false;
  private get needsRender(): boolean {
    return this.needsRenderFlag;
  }
  private set needsRender(v: boolean) {
    if (this.needsRenderFlag === v) return;
    this.needsRenderFlag = v;
    if (v) this.scheduleFrame();
  }
  private stageCameraLocked = false;
  private stageCameraActive = false;
  private currentOptions: SceneOptions = {
    t: 5,
    inflationMode: 'real_paper',
    explodeLayers: 0,
    showUvOverlay: false,
    showCreases: false,
    showSeamMap: false,
    xrayMode: false,
    showDiffHeatmap: false,
    viewportMode: 'simulator',
    syncCameras: false,
    selectedTargetFace: null,
    selectedPhysicalSlot: null,
    showGrid: false,
    showSelectionHighlights: false,
  };

  constructor(container: HTMLElement, callbacks: SceneInteractionCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.setScissorTest(true);
    container.appendChild(this.renderer.domElement);

    this.sceneMain = new THREE.Scene();
    this.sceneMain.background = new THREE.Color(0x111112);
    this.sceneRef = new THREE.Scene();
    this.sceneRef.background = new THREE.Color(0x141416);

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    this.cameraMain = new THREE.PerspectiveCamera(38, w / h, 0.01, 20);
    this.cameraMain.position.set(0.42, 0.36, 0.56);

    this.cameraRef = new THREE.PerspectiveCamera(38, w / h, 0.01, 20);
    this.cameraRef.position.copy(this.cameraMain.position);

    this.controlsMain = new OrbitControls(this.cameraMain, this.renderer.domElement);
    this.controlsMain.enableDamping = true;
    this.controlsMain.dampingFactor = 0.08;
    this.controlsMain.target.set(0, 0, 0);
    this.controlsMain.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
    this.controlsMain.addEventListener('change', () => {
      this.needsRender = true;
    });
    this.controlsMain.addEventListener('start', () => {
      // User grabbed orbit/zoom: stop automatic intro stage framing.
      this.stageCameraLocked = true;
    });

    this.controlsRef = new OrbitControls(this.cameraRef, this.renderer.domElement);
    this.controlsRef.enableDamping = true;
    this.controlsRef.dampingFactor = 0.08;
    this.controlsRef.target.set(0, 0, 0);
    this.controlsRef.enabled = false;
    this.controlsRef.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
    this.controlsRef.addEventListener('change', () => {
      this.needsRender = true;
    });

    this.addLights(this.sceneMain, true);
    this.addLights(this.sceneRef, false);

    // Subtle radial darkroom floor vignette + matte contact shadow + optional grid
    this.floorVignetteTex = createFloorVignetteTexture();
    this.floorVignetteMesh = new THREE.Mesh(
      new THREE.CircleGeometry(0.95, 64),
      new THREE.MeshBasicMaterial({ map: this.floorVignetteTex, depthWrite: false }),
    );
    this.floorVignetteMesh.rotation.x = -Math.PI / 2;
    this.floorVignetteMesh.position.y = -0.262;

    this.gridHelper = new THREE.GridHelper(1.2, 12, 0x2b2b31, 0x1a1a1e);
    this.gridHelper.position.y = -0.2605;
    this.gridHelper.visible = false;

    this.shadowFloorMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.6, 1.6),
      new THREE.ShadowMaterial({ opacity: 0.34 }),
    );
    this.shadowFloorMesh.rotation.x = -Math.PI / 2;
    this.shadowFloorMesh.position.y = -0.259;
    this.shadowFloorMesh.receiveShadow = true;
    this.sceneMain.add(this.floorVignetteMesh, this.gridHelper, this.shadowFloorMesh);

    // Origami Waterbomb geometries (Front printed side + Offset back side + Warm paper cardstock edge)
    this.frontGeo = new THREE.BufferGeometry();
    this.backGeo = new THREE.BufferGeometry();
    this.edgeGeo = new THREE.BufferGeometry();
    this.overlayGeo = new THREE.BufferGeometry();

    this.frontMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.0,
      vertexColors: true,
      side: THREE.FrontSide,
      transparent: false,
      opacity: 1,
    });
    this.backMat = new THREE.MeshStandardMaterial({
      color: 0xe8e4dc,
      roughness: 0.92,
      metalness: 0.0,
      side: THREE.BackSide,
      transparent: false,
      opacity: 1,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    this.edgeMat = new THREE.MeshStandardMaterial({
      color: 0x7e7970,
      roughness: 0.96,
      metalness: 0.0,
      side: THREE.FrontSide,
      transparent: false,
      opacity: 1,
    });
    this.overlayMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.frontMesh = new THREE.Mesh(this.frontGeo, this.frontMat);
    this.frontMesh.castShadow = true;
    this.frontMesh.receiveShadow = true;
    const backMesh = new THREE.Mesh(this.backGeo, this.backMat);
    backMesh.castShadow = true;
    backMesh.receiveShadow = true;
    this.edgeMesh = new THREE.Mesh(this.edgeGeo, this.edgeMat);
    this.edgeMesh.castShadow = true;
    this.edgeMesh.receiveShadow = true;
    this.edgeMesh.visible = false;
    const overlayMesh = new THREE.Mesh(this.overlayGeo, this.overlayMat);
    overlayMesh.visible = false;
    overlayMesh.renderOrder = 2;
    this.sceneMain.add(this.frontMesh, backMesh, this.edgeMesh, overlayMesh);

    // Crease wireframe overlay
    const creaseGeo = new THREE.BufferGeometry();
    const creaseMat = new THREE.LineBasicMaterial({
      color: 0x22262e,
      transparent: true,
      opacity: 0.38,
    });
    this.creaseLines = new THREE.LineSegments(creaseGeo, creaseMat);
    this.creaseLines.renderOrder = 3;
    this.sceneMain.add(this.creaseLines);

    // Highlighted Open Pocket Slits & Blowhole Split overlay (muted warm coral/sand)
    const seamGeo = new THREE.BufferGeometry();
    const seamMat = new THREE.LineBasicMaterial({
      color: 0xd4846a,
      transparent: true,
      opacity: 0.88,
    });
    this.seamLines = new THREE.LineSegments(seamGeo, seamMat);
    this.seamLines.renderOrder = 4;
    this.seamLines.visible = false;
    this.sceneMain.add(this.seamLines);

    // Reference Target Cube (for Side-by-Side Comparison)
    this.refCubeGroup = new THREE.Group();
    this.refCubePlaneGeo = new THREE.PlaneGeometry(CUBE_HALF_SIZE * 2, CUBE_HALF_SIZE * 2);
    this.refCubeMaterials = {} as Record<CubeFaceId, THREE.MeshStandardMaterial>;
    this.diffOverlayGroup = new THREE.Group();
    this.diffMaterials = {} as Record<CubeFaceId, THREE.MeshBasicMaterial>;
    this.refHighlights = {} as Record<CubeFaceId, HighlightVisual>;
    this.mainHighlights = {} as Record<CubeFaceId, MainHighlightVisual>;

    const bracketHalf = CUBE_HALF_SIZE * HIGHLIGHT_BRACKET_RATIO;
    const arm = CUBE_HALF_SIZE * HIGHLIGHT_ARM_RATIO;
    const refBracketCoords = new Float32Array([
      -bracketHalf, bracketHalf, 0, -bracketHalf + arm, bracketHalf, 0,
      -bracketHalf, bracketHalf, 0, -bracketHalf, bracketHalf - arm, 0,
      bracketHalf, bracketHalf, 0, bracketHalf - arm, bracketHalf, 0,
      bracketHalf, bracketHalf, 0, bracketHalf, bracketHalf - arm, 0,
      -bracketHalf, -bracketHalf, 0, -bracketHalf + arm, -bracketHalf, 0,
      -bracketHalf, -bracketHalf, 0, -bracketHalf, -bracketHalf + arm, 0,
      bracketHalf, -bracketHalf, 0, bracketHalf - arm, -bracketHalf, 0,
      bracketHalf, -bracketHalf, 0, bracketHalf, -bracketHalf + arm, 0,
    ]);
    const quadGridIndices = buildIndexedQuadGridIndices(HIGHLIGHT_GRID_SEGMENTS);
    const fillVertCount = (HIGHLIGHT_GRID_SEGMENTS + 1) * (HIGHLIGHT_GRID_SEGMENTS + 1);
    const mainLineVertCount = 4 * 2 * HIGHLIGHT_ARM_SEGMENTS * 2;
    const diagLineVertCount = HIGHLIGHT_DIAG_DASHES * HIGHLIGHT_DIAG_SUB * 2;
    const diagShadowVertCount = HIGHLIGHT_DIAG_DASHES * HIGHLIGHT_DIAG_SUB * 4;
    const diagShadowIndices: number[] = [];
    for (let q = 0; q < HIGHLIGHT_DIAG_DASHES * HIGHLIGHT_DIAG_SUB; q++) {
      const base = q * 4;
      diagShadowIndices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const ringFillIndices: number[] = [];
    for (let i = 0; i < HIGHLIGHT_RING_SEGMENTS; i++) {
      ringFillIndices.push(0, i + 1, ((i + 1) % HIGHLIGHT_RING_SEGMENTS) + 1);
    }

    for (const faceId of CUBE_FACE_IDS) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x888888,
        roughness: 0.78,
        metalness: 0.0,
      });
      this.refCubeMaterials[faceId] = mat;
      const mesh = new THREE.Mesh(this.refCubePlaneGeo, mat);
      mesh.userData = { faceId };
      this.orientFaceMesh(mesh, faceId, CUBE_HALF_SIZE);
      this.refCubeGroup.add(mesh);

      const dMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      });
      this.diffMaterials[faceId] = dMat;
      const dMesh = new THREE.Mesh(this.refCubePlaneGeo, dMat);
      this.orientFaceMesh(dMesh, faceId, CUBE_HALF_SIZE + 0.0008);
      this.diffOverlayGroup.add(dMesh);

      const makeRefHighlight = (): HighlightVisual => {
        const group = new THREE.Group();
        const lineGeo = new THREE.BufferGeometry();
        lineGeo.setAttribute('position', new THREE.BufferAttribute(refBracketCoords.slice(), 3));
        const lineMat = new THREE.LineBasicMaterial({ color: 0xcbb07d, transparent: true, opacity: 0.88 });
        const lines = new THREE.LineSegments(lineGeo, lineMat);
        lines.renderOrder = 5;
        const fillGeo = new THREE.PlaneGeometry(bracketHalf * 2, bracketHalf * 2);
        const fillMat = new THREE.MeshBasicMaterial({
          color: 0xcbb07d,
          transparent: true,
          opacity: 0.05,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const fill = new THREE.Mesh(fillGeo, fillMat);
        fill.renderOrder = 4;
        group.add(lines, fill);
        this.orientObject3D(group, faceId, CUBE_HALF_SIZE + 0.0014);
        group.visible = false;
        return { group, lineGeo, fillGeo, lineMat, fillMat };
      };

      const makeMainHighlight = (): MainHighlightVisual => {
        const group = new THREE.Group();
        const lineGeo = new THREE.BufferGeometry();
        lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(mainLineVertCount * 3), 3));
        const lineMat = new THREE.LineBasicMaterial({ color: 0x6ba39e, transparent: true, opacity: 0.85 });
        const lines = new THREE.LineSegments(lineGeo, lineMat);
        lines.renderOrder = 5;

        const fillGeo = new THREE.BufferGeometry();
        fillGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fillVertCount * 3), 3));
        fillGeo.setIndex(quadGridIndices);
        const fillMat = new THREE.MeshBasicMaterial({
          color: 0x6ba39e,
          transparent: true,
          opacity: 0.05,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const fill = new THREE.Mesh(fillGeo, fillMat);
        fill.renderOrder = 4;

        const diagShadowGeo = new THREE.BufferGeometry();
        diagShadowGeo.setAttribute(
          'position',
          new THREE.BufferAttribute(new Float32Array(diagShadowVertCount * 3), 3),
        );
        diagShadowGeo.setIndex(diagShadowIndices);
        const diagShadowMat = new THREE.MeshBasicMaterial({
          color: 0x111112,
          transparent: true,
          opacity: 0.68,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const diagShadow = new THREE.Mesh(diagShadowGeo, diagShadowMat);
        diagShadow.renderOrder = 5;
        diagShadow.visible = false;

        const diagGeo = new THREE.BufferGeometry();
        diagGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(diagLineVertCount * 3), 3));
        const diagMat = new THREE.LineBasicMaterial({ color: 0xd4846a, transparent: true, opacity: 0.96 });
        const diagLines = new THREE.LineSegments(diagGeo, diagMat);
        diagLines.renderOrder = 6;
        diagLines.visible = false;

        const ringFillGeo = new THREE.BufferGeometry();
        ringFillGeo.setAttribute(
          'position',
          new THREE.BufferAttribute(new Float32Array((HIGHLIGHT_RING_SEGMENTS + 1) * 3), 3),
        );
        ringFillGeo.setIndex(ringFillIndices);
        const ringFillMat = new THREE.MeshBasicMaterial({
          color: 0x111112,
          transparent: true,
          opacity: 0.62,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const ringFill = new THREE.Mesh(ringFillGeo, ringFillMat);
        ringFill.renderOrder = 6;
        ringFill.visible = false;

        const ringGeo = new THREE.BufferGeometry();
        ringGeo.setAttribute(
          'position',
          new THREE.BufferAttribute(new Float32Array(HIGHLIGHT_RING_SEGMENTS * 3), 3),
        );
        const ringMat = new THREE.LineBasicMaterial({ color: 0xf2efe9, transparent: true, opacity: 0.96 });
        const ringLine = new THREE.LineLoop(ringGeo, ringMat);
        ringLine.renderOrder = 7;
        ringLine.visible = false;

        group.add(lines, fill, diagShadow, diagLines, ringFill, ringLine);
        this.orientObject3D(group, faceId, 0);
        group.visible = false;
        return {
          group,
          lineGeo,
          fillGeo,
          lineMat,
          fillMat,
          lines,
          fill,
          diagGeo,
          diagMat,
          diagLines,
          diagShadowGeo,
          diagShadowMat,
          diagShadow,
          ringGeo,
          ringMat,
          ringLine,
          ringFillGeo,
          ringFillMat,
          ringFill,
        };
      };

      const refH = makeRefHighlight();
      this.refHighlights[faceId] = refH;
      this.sceneRef.add(refH.group);

      const mainH = makeMainHighlight();
      this.mainHighlights[faceId] = mainH;
      this.sceneMain.add(mainH.group);
    }
    this.sceneRef.add(this.refCubeGroup);
    this.diffOverlayGroup.visible = false;
    this.sceneMain.add(this.diffOverlayGroup);

    const dom = this.renderer.domElement;
    dom.style.touchAction = 'none';
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('pointermove', this.handlePointerMove);
    dom.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('pointercancel', this.handlePointerCancel);
    dom.addEventListener('pointerleave', this.handlePointerLeave);
    dom.addEventListener('contextmenu', this.handleContextMenu);

    this.resize();
    this.updateSceneOptions(this.currentOptions);
    this.startLoop();
  }

  private orientObject3D(obj: THREE.Object3D, faceId: CubeFaceId, offset: number): void {
    const frame = CUBE_FACE_FRAMES[faceId];
    const tu = new THREE.Vector3(frame.tangentU.x, frame.tangentU.y, frame.tangentU.z);
    const tv = new THREE.Vector3(frame.tangentV.x, frame.tangentV.y, frame.tangentV.z);
    const n = new THREE.Vector3(frame.normal.x, frame.normal.y, frame.normal.z);
    const m = new THREE.Matrix4().makeBasis(tu, tv, n);
    obj.quaternion.setFromRotationMatrix(m);
    obj.position.copy(n).multiplyScalar(offset);
  }

  private orientFaceMesh(mesh: THREE.Mesh, faceId: CubeFaceId, offset: number): void {
    this.orientObject3D(mesh, faceId, offset);
  }

  private addLights(scene: THREE.Scene, castShadows: boolean): void {
    const hemi = new THREE.HemisphereLight(0xf2efe9, 0x36363e, 0.78);
    const key = new THREE.DirectionalLight(0xfffbf4, 1.65);
    key.position.set(0.95, 1.32, 1.02);
    if (castShadows) {
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.camera.left = -0.26;
      key.shadow.camera.right = 0.26;
      key.shadow.camera.top = 0.26;
      key.shadow.camera.bottom = -0.26;
      key.shadow.camera.near = 0.25;
      key.shadow.camera.far = 3.2;
      key.shadow.bias = -0.0002;
      key.shadow.normalBias = 0.001;
      this.keyLight = key;
    }
    const fill = new THREE.DirectionalLight(0xd8e2ee, 0.44);
    fill.position.set(-1.35, -0.35, -1.15);
    const rim = new THREE.DirectionalLight(0xeef4ff, 0.68);
    rim.position.set(-1.05, 1.15, -1.25);
    const rimRight = new THREE.DirectionalLight(0xe5ecf7, 0.34);
    rimRight.position.set(1.15, 0.72, -1.18);
    scene.add(hemi, key, fill, rim, rimRight);
  }

  public setSheetTexture(sheet: RgbaBuffer, samplingMode?: SamplingMode): void {
    const mode = samplingMode ?? this.currentOptions.samplingMode ?? 'smooth';
    if (this.sheetTex) this.sheetTex.dispose();
    // Three.js DataTexture with flipY = true expects row 0 at bottom (v=0), whereas RgbaBuffer has row 0 at top (v=1).
    // flipY = true automatically flips row 0 to bottom!
    this.sheetTex = rgbaBufferToDataTexture(sheet, true, mode);
    this.frontMat.map = this.sheetTex;
    this.frontMat.needsUpdate = true;
    this.renderCurrentFrame();
  }

  public setReferenceFaces(faces: CubeTextureFaces, samplingMode?: SamplingMode): void {
    const mode = samplingMode ?? this.currentOptions.samplingMode ?? 'smooth';
    for (const faceId of CUBE_FACE_IDS) {
      const oldMap = this.refCubeMaterials[faceId].map;
      if (oldMap) oldMap.dispose();
      const tex = rgbaBufferToDataTexture(faces[faceId], true, mode);
      this.refCubeMaterials[faceId].map = tex;
      this.refCubeMaterials[faceId].color.setHex(0xffffff);
      this.refCubeMaterials[faceId].needsUpdate = true;
    }
    this.renderCurrentFrame();
  }

  public setDiffHeatmapFaces(diffFaces: CubeTextureFaces | null): void {
    if (!diffFaces) {
      this.diffOverlayGroup.visible = false;
      this.renderCurrentFrame();
      return;
    }
    for (const faceId of CUBE_FACE_IDS) {
      const oldMap = this.diffMaterials[faceId].map;
      if (oldMap) oldMap.dispose();
      const tex = rgbaBufferToDataTexture(diffFaces[faceId], true);
      this.diffMaterials[faceId].map = tex;
      this.diffMaterials[faceId].needsUpdate = true;
    }
    this.diffOverlayGroup.visible = this.currentOptions.showDiffHeatmap && this.currentOptions.t >= 4.95;
    this.renderCurrentFrame();
  }

  public updateSceneOptions(opts: SceneOptions): void {
    const prevSampling = this.currentOptions.samplingMode ?? 'smooth';
    const nextSampling = opts.samplingMode ?? 'smooth';
    this.currentOptions = opts;
    if (prevSampling !== nextSampling) {
      if (this.sheetTex) {
        applyTextureSampling(this.sheetTex, nextSampling);
      }
      for (const faceId of CUBE_FACE_IDS) {
        const tex = this.refCubeMaterials[faceId].map;
        if (tex instanceof THREE.DataTexture) {
          applyTextureSampling(tex, nextSampling);
        }
      }
    }
    const effectiveT = opts.guidedMode ? 5 : opts.t;
    this.applyStageCameraFraming(effectiveT);
    const meshState = evaluateFoldMesh(effectiveT, {
      inflationMode: opts.inflationMode,
      explodeLayers: opts.explodeLayers,
    });

    this.frontGeo.setAttribute('position', new THREE.BufferAttribute(meshState.positions, 3));
    this.frontGeo.setAttribute('normal', new THREE.BufferAttribute(meshState.normals, 3));
    this.frontGeo.setAttribute('uv', new THREE.BufferAttribute(meshState.uvs, 2));
    this.frontGeo.setAttribute('color', new THREE.BufferAttribute(meshState.frontColors, 3));
    this.frontGeo.computeBoundingSphere();

    this.backGeo.setAttribute('position', new THREE.BufferAttribute(meshState.backPositions, 3));
    this.backGeo.setAttribute('normal', new THREE.BufferAttribute(meshState.backNormals, 3));
    this.backGeo.setAttribute('uv', new THREE.BufferAttribute(meshState.uvs, 2));
    this.backGeo.computeBoundingSphere();

    this.edgeGeo.setAttribute('position', new THREE.BufferAttribute(meshState.edgePositions, 3));
    this.edgeGeo.setAttribute('normal', new THREE.BufferAttribute(meshState.edgeNormals, 3));
    this.edgeGeo.computeBoundingSphere();
    this.edgeMesh.visible = meshState.edgePositions.length > 0;

    // Overlay UV region colors
    const vertsPerFacet = meshState.subdivisions * meshState.subdivisions * 3;
    const colors = new Float32Array(meshState.facets.length * vertsPerFacet * 3);
    for (let i = 0; i < meshState.facets.length; i++) {
      const col = ROLE_COLORS[meshState.facets[i]!.role];
      for (let v = 0; v < vertsPerFacet; v++) {
        const idx = (i * vertsPerFacet + v) * 3;
        colors[idx] = col[0];
        colors[idx + 1] = col[1];
        colors[idx + 2] = col[2];
      }
    }
    this.overlayGeo.setAttribute('position', new THREE.BufferAttribute(meshState.positions, 3));
    this.overlayGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const overlayMesh = this.sceneMain.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.material === this.overlayMat,
    );
    if (overlayMesh) {
      overlayMesh.visible = opts.showUvOverlay;
    }

    // X-ray transparency
    this.frontMat.transparent = opts.xrayMode;
    this.frontMat.opacity = opts.xrayMode ? 0.45 : 1.0;
    this.frontMat.depthWrite = !opts.xrayMode;
    this.frontMat.needsUpdate = true;

    this.backMat.transparent = opts.xrayMode;
    this.backMat.opacity = opts.xrayMode ? 0.35 : 1.0;
    this.backMat.depthWrite = !opts.xrayMode;
    this.backMat.needsUpdate = true;

    this.edgeMat.transparent = opts.xrayMode;
    this.edgeMat.opacity = opts.xrayMode ? 0.35 : 1.0;
    this.edgeMat.depthWrite = !opts.xrayMode;
    this.edgeMat.needsUpdate = true;

    // Update crease wireframe lines from facet boundaries (subtle in Real Paper / Guided mode)
    this.creaseLines.geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(meshState.boundaryLinePositions, 3),
    );
    (this.creaseLines.material as THREE.LineBasicMaterial).opacity =
      opts.guidedMode && !opts.showCreases
        ? 0.14
        : opts.inflationMode === 'real_paper'
          ? 0.18
          : 0.38;
    this.creaseLines.visible = opts.showCreases || Boolean(opts.guidedMode);

    this.seamLines.geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(meshState.seamSlitLinePositions, 3),
    );
    this.seamLines.visible = opts.showSeamMap;

    this.gridHelper.visible = Boolean(opts.showGrid);
    this.diffOverlayGroup.visible = opts.showDiffHeatmap && effectiveT >= 4.95;
    if (opts.viewportMode !== 'compare' || opts.syncCameras) {
      this.controlsMain.enabled = true;
      this.controlsRef.enabled = false;
    }
    this.updateMainHighlightGeometry(opts, effectiveT);
    this.syncHighlightVisuals();
    if (this.keyLight) {
      const bound = effectiveT >= 3.5 ? 0.24 : 0.56;
      const sc = this.keyLight.shadow.camera;
      if (sc.right !== bound) {
        sc.left = -bound;
        sc.right = bound;
        sc.top = bound;
        sc.bottom = -bound;
        sc.updateProjectionMatrix();
      }
    }
    this.renderer.shadowMap.needsUpdate = true;
    this.renderCurrentFrame();
  }

  private updateMainHighlightGeometry(opts: SceneOptions, effectiveT: number): void {
    const h = CUBE_HALF_SIZE;
    const bracketHalf = h * HIGHLIGHT_BRACKET_RATIO;
    const arm = h * HIGHLIGHT_ARM_RATIO;
    const diagHalf = h * HIGHLIGHT_DIAG_RATIO;
    const ringRadius = h * HIGHLIGHT_RING_RATIO;
    const s5 = Math.max(0, Math.min(1, effectiveT - 4));
    const smoothS5 = s5 * s5 * (3 - 2 * s5);
    const sinB = Math.sin(s5 * Math.PI * 0.5);
    const isReal = opts.inflationMode === 'real_paper';
    const hasBulge = opts.inflationMode === 'balloon' || isReal;
    const bulgeAmp = hasBulge ? (isReal ? 0.0165 : 0.022) * smoothS5 : 0;
    const cornerPull = hasBulge ? 1 - (isReal ? 0.025 : 0.045) * smoothS5 : 1;
    const explodeOffset = opts.explodeLayers * 0.02 * smoothS5;

    for (const faceId of CUBE_FACE_IDS) {
      const mH = this.mainHighlights[faceId];
      const isFrontOrBack = faceId === 'front' || faceId === 'back';
      const faceBaseDepth = isFrontOrBack ? h * sinB : h;

      const evalSurfacePos = (u: number, v: number, zExtra = 0): [number, number, number] => {
        const ax = Math.min(1, Math.abs(u) / h);
        const av = Math.min(1, Math.abs(v) / h);
        const puff = Math.cos(ax * Math.PI * 0.5) * Math.cos(av * Math.PI * 0.5);
        const flapLift = isReal && isFrontOrBack
          ? 0.0028 * smoothS5 * Math.cos(ax * Math.PI * 0.5)
          : 0;
        const z = faceBaseDepth * cornerPull + bulgeAmp * puff + explodeOffset + flapLift + 0.0014 + zExtra;
        return [u * cornerPull, v * cornerPull, z];
      };

      const fillAttr = mH.fillGeo.getAttribute('position') as THREE.BufferAttribute;
      const fillArr = fillAttr.array as Float32Array;
      let fCursor = 0;
      for (let iy = 0; iy <= HIGHLIGHT_GRID_SEGMENTS; iy++) {
        const v = -bracketHalf + (iy / HIGHLIGHT_GRID_SEGMENTS) * (2 * bracketHalf);
        for (let ix = 0; ix <= HIGHLIGHT_GRID_SEGMENTS; ix++) {
          const u = -bracketHalf + (ix / HIGHLIGHT_GRID_SEGMENTS) * (2 * bracketHalf);
          const [px, py, pz] = evalSurfacePos(u, v);
          fillArr[fCursor++] = px;
          fillArr[fCursor++] = py;
          fillArr[fCursor++] = pz;
        }
      }
      fillAttr.needsUpdate = true;

      const lineAttr = mH.lineGeo.getAttribute('position') as THREE.BufferAttribute;
      const lineArr = lineAttr.array as Float32Array;
      let lCursor = 0;
      const pushSeg = (u0: number, v0: number, u1: number, v1: number) => {
        for (let s = 0; s < HIGHLIGHT_ARM_SEGMENTS; s++) {
          const t0 = s / HIGHLIGHT_ARM_SEGMENTS;
          const t1 = (s + 1) / HIGHLIGHT_ARM_SEGMENTS;
          const [x0, y0, z0] = evalSurfacePos(u0 + (u1 - u0) * t0, v0 + (v1 - v0) * t0);
          const [x1, y1, z1] = evalSurfacePos(u0 + (u1 - u0) * t1, v0 + (v1 - v0) * t1);
          lineArr[lCursor++] = x0;
          lineArr[lCursor++] = y0;
          lineArr[lCursor++] = z0;
          lineArr[lCursor++] = x1;
          lineArr[lCursor++] = y1;
          lineArr[lCursor++] = z1;
        }
      };

      const corners: ReadonlyArray<readonly [number, number]> = [
        [-1, 1],
        [1, 1],
        [-1, -1],
        [1, -1],
      ];
      for (const [sx, sy] of corners) {
        pushSeg(sx * bracketHalf, sy * bracketHalf, sx * (bracketHalf - arm), sy * bracketHalf);
        pushSeg(sx * bracketHalf, sy * bracketHalf, sx * bracketHalf, sy * (bracketHalf - arm));
      }
      lineAttr.needsUpdate = true;

      // Dashed diagonal pocket cue + dark studio contrast ribbon hugging the surface
      const diagAttr = mH.diagGeo.getAttribute('position') as THREE.BufferAttribute;
      const diagArr = diagAttr.array as Float32Array;
      const diagShadowAttr = mH.diagShadowGeo.getAttribute('position') as THREE.BufferAttribute;
      const diagShadowArr = diagShadowAttr.array as Float32Array;
      const shadowPerp = 0.0022;
      let dCursor = 0;
      let dsCursor = 0;
      for (let d = 0; d < HIGHLIGHT_DIAG_DASHES; d++) {
        const dashStart = d / HIGHLIGHT_DIAG_DASHES + 0.025;
        const dashEnd = (d + 1) / HIGHLIGHT_DIAG_DASHES - 0.025;
        for (let s = 0; s < HIGHLIGHT_DIAG_SUB; s++) {
          const a0 = dashStart + ((dashEnd - dashStart) * s) / HIGHLIGHT_DIAG_SUB;
          const a1 = dashStart + ((dashEnd - dashStart) * (s + 1)) / HIGHLIGHT_DIAG_SUB;
          const u0 = -diagHalf + 2 * diagHalf * a0;
          const v0 = -diagHalf + 2 * diagHalf * a0;
          const u1 = -diagHalf + 2 * diagHalf * a1;
          const v1 = -diagHalf + 2 * diagHalf * a1;
          const [x0, y0, z0] = evalSurfacePos(u0, v0, 0.0014);
          const [x1, y1, z1] = evalSurfacePos(u1, v1, 0.0014);
          diagArr[dCursor++] = x0;
          diagArr[dCursor++] = y0;
          diagArr[dCursor++] = z0;
          diagArr[dCursor++] = x1;
          diagArr[dCursor++] = y1;
          diagArr[dCursor++] = z1;

          const [sx0a, sy0a, sz0a] = evalSurfacePos(u0 - shadowPerp, v0 + shadowPerp, 0.0011);
          const [sx0b, sy0b, sz0b] = evalSurfacePos(u0 + shadowPerp, v0 - shadowPerp, 0.0011);
          const [sx1b, sy1b, sz1b] = evalSurfacePos(u1 + shadowPerp, v1 - shadowPerp, 0.0011);
          const [sx1a, sy1a, sz1a] = evalSurfacePos(u1 - shadowPerp, v1 + shadowPerp, 0.0011);
          diagShadowArr[dsCursor++] = sx0a;
          diagShadowArr[dsCursor++] = sy0a;
          diagShadowArr[dsCursor++] = sz0a;
          diagShadowArr[dsCursor++] = sx0b;
          diagShadowArr[dsCursor++] = sy0b;
          diagShadowArr[dsCursor++] = sz0b;
          diagShadowArr[dsCursor++] = sx1b;
          diagShadowArr[dsCursor++] = sy1b;
          diagShadowArr[dsCursor++] = sz1b;
          diagShadowArr[dsCursor++] = sx1a;
          diagShadowArr[dsCursor++] = sy1a;
          diagShadowArr[dsCursor++] = sz1a;
        }
      }
      diagAttr.needsUpdate = true;
      diagShadowAttr.needsUpdate = true;

      // Centered circular blowhole ring & dark inner dot hugging the surface
      const ringFillAttr = mH.ringFillGeo.getAttribute('position') as THREE.BufferAttribute;
      const ringFillArr = ringFillAttr.array as Float32Array;
      const [cx, cy, cz] = evalSurfacePos(0, 0, 0.0010);
      ringFillArr[0] = cx;
      ringFillArr[1] = cy;
      ringFillArr[2] = cz;

      const ringAttr = mH.ringGeo.getAttribute('position') as THREE.BufferAttribute;
      const ringArr = ringAttr.array as Float32Array;
      for (let i = 0; i < HIGHLIGHT_RING_SEGMENTS; i++) {
        const ang = (i / HIGHLIGHT_RING_SEGMENTS) * Math.PI * 2;
        const ru = Math.cos(ang) * ringRadius;
        const rv = Math.sin(ang) * ringRadius;
        const [fx, fy, fz] = evalSurfacePos(ru, rv, 0.0010);
        const fIdx = (i + 1) * 3;
        ringFillArr[fIdx] = fx;
        ringFillArr[fIdx + 1] = fy;
        ringFillArr[fIdx + 2] = fz;

        const [rx, ry, rz] = evalSurfacePos(ru, rv, 0.0015);
        const rIdx = i * 3;
        ringArr[rIdx] = rx;
        ringArr[rIdx + 1] = ry;
        ringArr[rIdx + 2] = rz;
      }
      ringFillAttr.needsUpdate = true;
      ringAttr.needsUpdate = true;
    }
  }

  private isSlotEligibleInCurrentMode(slot: CubeFaceId): boolean {
    if (this.currentOptions.guidedMode === 'front' && this.currentOptions.guidedCandidateFaces) {
      return this.currentOptions.guidedCandidateFaces.has(slot);
    }
    return true;
  }

  private syncHighlightVisuals(): void {
    const effectiveT = this.currentOptions.guidedMode ? 5 : this.currentOptions.t;
    const isInflated = effectiveT >= 4.2;
    const isCompare = this.currentOptions.viewportMode === 'compare';
    const guidedMode = this.currentOptions.guidedMode ?? null;
    const allowMainSelection = isCompare || this.currentOptions.showSelectionHighlights === true;
    const isSeamlessSlot = (slot: CubeFaceId) => slot === 'top' || slot === 'left' || slot === 'right';

    for (const faceId of CUBE_FACE_IDS) {
      const rH = this.refHighlights[faceId];
      const isRefSel = isCompare && this.currentOptions.selectedTargetFace === faceId;
      const isRefHov = isCompare && this.hoveredTargetFace === faceId;
      rH.group.visible = isRefSel || isRefHov;
      if (isRefSel) {
        rH.lineMat.color.setHex(0xcbb07d);
        rH.lineMat.opacity = 0.88;
        rH.fillMat.color.setHex(0xcbb07d);
        rH.fillMat.opacity = 0.05;
      } else if (isRefHov) {
        rH.lineMat.color.setHex(0x6ba39e);
        rH.lineMat.opacity = 0.82;
        rH.fillMat.color.setHex(0x6ba39e);
        rH.fillMat.opacity = 0.04;
      }

      const mH = this.mainHighlights[faceId];
      if (guidedMode === 'blowhole') {
        const isBlowholePreview =
          this.hoveredPhysicalSlot === faceId || this.currentOptions.guidedBlowholeSlot === faceId;
        mH.group.visible = isBlowholePreview;
        mH.lines.visible = isBlowholePreview;
        mH.fill.visible = isBlowholePreview;
        mH.diagLines.visible = false;
        mH.diagShadow.visible = false;
        mH.ringLine.visible = isBlowholePreview;
        mH.ringFill.visible = isBlowholePreview;
        if (isBlowholePreview) {
          mH.lineMat.color.setHex(0xcbb07d);
          mH.lineMat.opacity = 0.92;
          mH.fillMat.color.setHex(0xcbb07d);
          mH.fillMat.opacity = 0.07;
        }
        continue;
      }

      if (guidedMode === 'front') {
        const candidates = this.currentOptions.guidedCandidateFaces;
        const placements = this.currentOptions.guidedPreviewPlacements;
        const blowholeSlot = this.currentOptions.guidedBlowholeSlot ?? null;
        const isEligible = !candidates || candidates.has(faceId);
        const role = placements?.[faceId] ?? (blowholeSlot === faceId ? 'blowhole' : undefined);
        const isHov = isEligible && this.hoveredPhysicalSlot === faceId;

        mH.group.visible = true;
        if (role === 'blowhole') {
          mH.lines.visible = true;
          mH.fill.visible = true;
          mH.diagLines.visible = false;
          mH.diagShadow.visible = false;
          mH.ringLine.visible = true;
          mH.ringFill.visible = true;
          mH.lineMat.color.setHex(0xcbb07d);
          mH.lineMat.opacity = 0.68;
          mH.fillMat.color.setHex(0x111112);
          mH.fillMat.opacity = 0.28;
        } else if (role === 'front') {
          mH.lines.visible = true;
          mH.fill.visible = true;
          mH.diagLines.visible = false;
          mH.diagShadow.visible = false;
          mH.ringLine.visible = false;
          mH.ringFill.visible = false;
          mH.lineMat.color.setHex(0x6ba39e);
          mH.lineMat.opacity = 0.98;
          mH.fillMat.color.setHex(0x6ba39e);
          mH.fillMat.opacity = 0.16;
        } else if (role === 'clean') {
          mH.lines.visible = true;
          mH.fill.visible = true;
          mH.diagLines.visible = false;
          mH.diagShadow.visible = false;
          mH.ringLine.visible = false;
          mH.ringFill.visible = false;
          mH.lineMat.color.setHex(0x6ba39e);
          mH.lineMat.opacity = 0.84;
          mH.fillMat.color.setHex(0x6ba39e);
          mH.fillMat.opacity = 0.08;
        } else if (role === 'pocket') {
          mH.lines.visible = true;
          mH.fill.visible = true;
          mH.diagLines.visible = true;
          mH.diagShadow.visible = true;
          mH.ringLine.visible = false;
          mH.ringFill.visible = false;
          mH.lineMat.color.setHex(0xd4846a);
          mH.lineMat.opacity = 0.88;
          mH.fillMat.color.setHex(0xd4846a);
          mH.fillMat.opacity = 0.08;
        } else if (!isEligible) {
          mH.lines.visible = false;
          mH.fill.visible = true;
          mH.diagLines.visible = false;
          mH.diagShadow.visible = false;
          mH.ringLine.visible = false;
          mH.ringFill.visible = false;
          mH.fillMat.color.setHex(0x111112);
          mH.fillMat.opacity = 0.42;
        } else {
          mH.lines.visible = true;
          mH.fill.visible = true;
          mH.diagLines.visible = false;
          mH.diagShadow.visible = false;
          mH.ringLine.visible = false;
          mH.ringFill.visible = false;
          mH.lineMat.color.setHex(0x6ba39e);
          mH.lineMat.opacity = isHov ? 0.9 : 0.34;
          mH.fillMat.color.setHex(0x6ba39e);
          mH.fillMat.opacity = isHov ? 0.08 : 0.02;
        }
        continue;
      }

      const isMainSel =
        isInflated &&
        allowMainSelection &&
        this.currentOptions.selectedPhysicalSlot === faceId;
      const isMainHov = isInflated && this.hoveredPhysicalSlot === faceId;
      mH.group.visible = isMainSel || isMainHov;
      mH.lines.visible = true;
      mH.fill.visible = true;
      mH.diagLines.visible = false;
      mH.diagShadow.visible = false;
      mH.ringLine.visible = false;
      mH.ringFill.visible = false;
      if (isMainSel) {
        const col = isSeamlessSlot(faceId) ? 0x6ba39e : 0xcbb07d;
        mH.lineMat.color.setHex(col);
        mH.lineMat.opacity = 0.88;
        mH.fillMat.color.setHex(col);
        mH.fillMat.opacity = 0.055;
      } else if (isMainHov) {
        mH.lineMat.color.setHex(0x6ba39e);
        mH.lineMat.opacity = 0.78;
        mH.fillMat.color.setHex(0x6ba39e);
        mH.fillMat.opacity = 0.035;
      }
    }
  }

  private updateOrbitHalfFromClientX(clientX: number): void {
    if (this.currentOptions.viewportMode !== 'compare' || this.currentOptions.syncCameras) {
      this.controlsMain.enabled = true;
      this.controlsRef.enabled = false;
      return;
    }
    const rect = this.renderer.domElement.getBoundingClientRect();
    const isLeft = clientX - rect.left < rect.width * 0.5;
    this.controlsRef.enabled = isLeft;
    this.controlsMain.enabled = !isLeft;
  }

  private pickFaceAtClientPos(
    clientX: number,
    clientY: number,
  ): { pane: 'left'; faceId: CubeFaceId } | { pane: 'right'; faceId: CubeFaceId } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return null;
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    const isCompare = this.currentOptions.viewportMode === 'compare';
    const halfW = rect.width * 0.5;

    if (isCompare && lx < halfW) {
      const ndc = new THREE.Vector2((lx / halfW) * 2 - 1, -(ly / rect.height) * 2 + 1);
      this.raycaster.setFromCamera(ndc, this.cameraRef);
      const hits = this.raycaster.intersectObjects(this.refCubeGroup.children, false);
      const hit = hits[0];
      if (hit && hit.object.userData.faceId) {
        return { pane: 'left', faceId: hit.object.userData.faceId as CubeFaceId };
      }
      return null;
    }

    const effectiveT = this.currentOptions.guidedMode ? 5 : this.currentOptions.t;
    if (effectiveT < 4.2) return null;
    const paneX = isCompare ? lx - halfW : lx;
    const paneW = isCompare ? rect.width - halfW : rect.width;
    const ndc = new THREE.Vector2((paneX / Math.max(1, paneW)) * 2 - 1, -(ly / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.cameraMain);
    const hits = this.raycaster.intersectObject(this.frontMesh, false);
    const hit = hits[0];
    if (!hit) return null;
    const p = hit.point;
    const ax = Math.abs(p.x);
    const ay = Math.abs(p.y);
    const az = Math.abs(p.z);
    let slot: CubeFaceId = 'front';
    if (ay >= ax && ay >= az) slot = p.y >= 0 ? 'top' : 'bottom';
    else if (ax >= ay && ax >= az) slot = p.x >= 0 ? 'right' : 'left';
    else slot = p.z >= 0 ? 'front' : 'back';
    return { pane: 'right', faceId: slot };
  }

  private readonly handlePointerDown = (e: PointerEvent): void => {
    this.isPointerDown = true;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.updateOrbitHalfFromClientX(e.clientX);
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (!this.isPointerDown) {
      this.updateOrbitHalfFromClientX(e.clientX);
    }
    const picked = this.isPointerDown ? null : this.pickFaceAtClientPos(e.clientX, e.clientY);
    const nextTargetHover = picked?.pane === 'left' ? picked.faceId : null;
    const nextSlotHover =
      picked?.pane === 'right' && this.isSlotEligibleInCurrentMode(picked.faceId)
        ? picked.faceId
        : null;
    const desiredCursor = !picked
      ? 'grab'
      : picked.pane === 'right' && !this.isSlotEligibleInCurrentMode(picked.faceId)
        ? 'not-allowed'
        : 'pointer';
    if (this.renderer.domElement.style.cursor !== desiredCursor) {
      this.renderer.domElement.style.cursor = desiredCursor;
    }
    if (nextTargetHover !== this.hoveredTargetFace || nextSlotHover !== this.hoveredPhysicalSlot) {
      this.hoveredTargetFace = nextTargetHover;
      this.hoveredPhysicalSlot = nextSlotHover;
      this.syncHighlightVisuals();
      this.needsRender = true;
      this.callbacks.onHoverTargetFace?.(nextTargetHover);
      this.callbacks.onHoverPhysicalSlot?.(nextSlotHover);
    }
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    const down = this.pointerDownPos;
    this.isPointerDown = false;
    this.pointerDownPos = null;
    if (!down) return;
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
    const picked = this.pickFaceAtClientPos(e.clientX, e.clientY);
    if (!picked) return;
    if (picked.pane === 'left') {
      this.callbacks.onSelectTargetFace?.(picked.faceId);
    } else if (this.isSlotEligibleInCurrentMode(picked.faceId)) {
      this.callbacks.onSelectPhysicalSlot?.(picked.faceId);
    }
  };

  private readonly handlePointerCancel = (): void => {
    this.isPointerDown = false;
    this.pointerDownPos = null;
  };

  private readonly handleContextMenu = (e: Event): void => {
    // Suppress iOS/Android long-press context menus & callouts over the 3D cube.
    e.preventDefault();
  };

  private readonly handlePointerLeave = (): void => {
    this.isPointerDown = false;
    this.pointerDownPos = null;
    if (this.hoveredTargetFace !== null || this.hoveredPhysicalSlot !== null) {
      this.hoveredTargetFace = null;
      this.hoveredPhysicalSlot = null;
      this.renderer.domElement.style.cursor = 'grab';
      this.syncHighlightVisuals();
      this.needsRender = true;
      this.callbacks.onHoverTargetFace?.(null);
      this.callbacks.onHoverPhysicalSlot?.(null);
    }
  };

  private renderCurrentFrame(): void {
    this.needsRender = false;
    // Synchronize reference camera only when single-view or Sync Cameras enabled
    if (this.currentOptions.viewportMode !== 'compare' || this.currentOptions.syncCameras) {
      this.cameraRef.position.copy(this.cameraMain.position);
      this.cameraRef.quaternion.copy(this.cameraMain.quaternion);
    }

    const w = this.renderer.domElement.width / (this.renderer.getPixelRatio() || 1);
    const h = this.renderer.domElement.height / (this.renderer.getPixelRatio() || 1);

    const shiftPx = this.currentOptions.framingShiftPx ?? 0;
    const zoom = this.currentOptions.framingZoom ?? 1;
    if (this.currentOptions.viewportMode === 'compare') {
      const halfW = Math.floor(w / 2);
      const rightW = w - halfW;
      this.applyCameraFraming(this.cameraMain, halfW, h, shiftPx, zoom);
      this.applyCameraFraming(this.cameraRef, rightW, h, 0, zoom);

      // Left half: Target Reference Cube
      this.renderer.setViewport(0, 0, halfW, h);
      this.renderer.setScissor(0, 0, halfW, h);
      this.renderer.render(this.sceneRef, this.cameraRef);

      // Right half: Simulated Folded Waterbomb
      this.renderer.setViewport(halfW, 0, rightW, h);
      this.renderer.setScissor(halfW, 0, rightW, h);
      this.renderer.render(this.sceneMain, this.cameraMain);
    } else {
      this.applyCameraFraming(this.cameraMain, w, h, shiftPx, zoom);
      this.renderer.setViewport(0, 0, w, h);
      this.renderer.setScissor(0, 0, w, h);
      this.renderer.render(this.sceneMain, this.cameraMain);
    }
  }

  private applyCameraFraming(
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    shiftPx: number,
    zoom: number,
  ): void {
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    camera.zoom = zoom;
    if (Math.abs(shiftPx) > 0.5) {
      camera.setViewOffset(safeW, safeH, 0, shiftPx, safeW, safeH);
    } else {
      camera.clearViewOffset();
      camera.aspect = safeW / safeH;
      camera.updateProjectionMatrix();
    }
  }

  /**
   * Frames the flat sheet (t = 0) from a higher, farther vantage so the entire
   * printable square is visible, then glides back to the normal cube camera by
   * the Waterbomb Base (t = 1). Respects manual orbit once the user interacts.
   */
  private applyStageCameraFraming(t: number): void {
    if (this.currentOptions.viewportMode !== 'simulator' || this.currentOptions.guidedMode) return;
    if (this.stageCameraLocked) return;

    if (t >= 1) {
      if (!this.stageCameraActive) return;
      this.stageCameraActive = false;
      this.cameraMain.position.set(0.42, 0.36, 0.56);
      this.controlsMain.target.set(0, 0, 0);
      this.cameraMain.lookAt(0, 0, 0);
      this.controlsMain.update();
      return;
    }

    this.stageCameraActive = true;
    const c = Math.max(0, Math.min(1, t));
    const s = c * c * (3 - 2 * c);
    const flat = { azDeg: 0, elDeg: 60, radius: 1.05 };
    const cube = { azDeg: 36.9, elDeg: 27.2, radius: 0.787 };
    const az = THREE.MathUtils.lerp(flat.azDeg, cube.azDeg, s) * (Math.PI / 180);
    const el = THREE.MathUtils.lerp(flat.elDeg, cube.elDeg, s) * (Math.PI / 180);
    const radius = THREE.MathUtils.lerp(flat.radius, cube.radius, s);
    this.cameraMain.position.set(
      radius * Math.cos(el) * Math.sin(az),
      radius * Math.sin(el),
      radius * Math.cos(el) * Math.cos(az),
    );
    this.controlsMain.target.set(0, 0, 0);
    this.cameraMain.lookAt(0, 0, 0);
    this.controlsMain.update();
  }

  public resetCamera(): void {
    this.stageCameraLocked = false;
    this.stageCameraActive = false;
    this.cameraMain.position.set(0.42, 0.36, 0.56);
    this.controlsMain.target.set(0, 0, 0);
    this.controlsMain.update();
    this.applyStageCameraFraming(this.currentOptions.guidedMode ? 5 : this.currentOptions.t);
    this.cameraRef.position.copy(this.cameraMain.position);
    this.cameraRef.quaternion.copy(this.cameraMain.quaternion);
    this.cameraRef.updateMatrixWorld();
    this.needsRender = true;
    this.renderCurrentFrame();
  }

  public setCameraSpherical(azimDeg: number, elevDeg: number, radius = 0.72): void {
    this.stageCameraLocked = true;
    this.stageCameraActive = false;
    const az = (azimDeg * Math.PI) / 180;
    const el = (elevDeg * Math.PI) / 180;
    const x = radius * Math.cos(el) * Math.sin(az);
    const y = radius * Math.sin(el);
    const z = radius * Math.cos(el) * Math.cos(az);
    this.cameraMain.position.set(x, y, z);
    this.controlsMain.target.set(0, 0, 0);
    this.controlsMain.update();
    this.needsRender = true;
    this.renderCurrentFrame();
  }

  public resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.needsRender = true;
  }

  /**
   * Renders all 6 orthographic cube faces directly via WebGL for Playwright E2E
   * visual verification of the actual Three.js folded waterbomb mesh!
   */
  public captureOrthographicFacesWebGL(faceSize = 128): Record<CubeFaceId, Uint8ClampedArray> {
    const rt = new THREE.WebGLRenderTarget(faceSize, faceSize, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    });
    const ortho = new THREE.OrthographicCamera(
      -CUBE_HALF_SIZE,
      CUBE_HALF_SIZE,
      CUBE_HALF_SIZE,
      -CUBE_HALF_SIZE,
      0.01,
      2.0,
    );

    // Temporarily render unlit/flat for exact albedo comparison
    const prevMap = this.frontMat.map;
    const flatScene = new THREE.Scene();
    flatScene.background = new THREE.Color(0x000000);
    const flatFront = new THREE.Mesh(
      this.frontGeo,
      new THREE.MeshBasicMaterial({ map: prevMap, side: THREE.FrontSide }),
    );
    const flatBack = new THREE.Mesh(
      this.backGeo,
      new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.BackSide }),
    );
    flatScene.add(flatFront, flatBack);

    const prevTarget = this.renderer.getRenderTarget();
    const prevScissor = this.renderer.getScissorTest();
    this.renderer.setScissorTest(false);
    this.renderer.setRenderTarget(rt);

    const out = {} as Record<CubeFaceId, Uint8ClampedArray>;
    const raw = new Uint8Array(faceSize * faceSize * 4);

    for (const faceId of CUBE_FACE_IDS) {
      const f = CUBE_FACE_FRAMES[faceId];
      ortho.position.set(f.normal.x * 0.5, f.normal.y * 0.5, f.normal.z * 0.5);
      ortho.up.set(f.tangentV.x, f.tangentV.y, f.tangentV.z);
      ortho.lookAt(0, 0, 0);
      ortho.updateMatrixWorld();

      this.renderer.render(flatScene, ortho);
      this.renderer.readRenderTargetPixels(rt, 0, 0, faceSize, faceSize, raw);

      // Flip Y because readRenderTargetPixels starts at bottom-left
      const flipped = new Uint8ClampedArray(faceSize * faceSize * 4);
      for (let r = 0; r < faceSize; r++) {
        const srcRow = faceSize - 1 - r;
        flipped.set(
          raw.subarray(srcRow * faceSize * 4, (srcRow + 1) * faceSize * 4),
          r * faceSize * 4,
        );
      }
      out[faceId] = flipped;
    }

    this.renderer.setRenderTarget(prevTarget);
    this.renderer.setScissorTest(prevScissor);
    rt.dispose();
    (flatFront.material as THREE.Material).dispose();
    (flatBack.material as THREE.Material).dispose();
    return out;
  }

  private scheduleFrame(): void {
    if (this.disposed || this.rafId !== 0) return;
    this.rafId = requestAnimationFrame(this.tick);
  }

  private readonly tick = (): void => {
    this.rafId = 0;
    if (this.disposed) return;
    const mainDirty = this.controlsMain.enabled && this.controlsMain.update();
    const refDirty = this.controlsRef.enabled && this.controlsRef.update();
    if (mainDirty || refDirty || this.needsRenderFlag) {
      this.renderCurrentFrame();
    }
    // OrbitControls damping settles over ~30 frames; keep ticking only while it moves
    // or a render is still pending. Idle WebGL pages otherwise sleep with 0 rAF cost.
    if (mainDirty || refDirty || this.needsRenderFlag) {
      this.scheduleFrame();
    }
  };

  private startLoop(): void {
    this.scheduleFrame();
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('pointermove', this.handlePointerMove);
    dom.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('pointercancel', this.handlePointerCancel);
    dom.removeEventListener('pointerleave', this.handlePointerLeave);
    dom.removeEventListener('contextmenu', this.handleContextMenu);
    this.controlsMain.dispose();
    this.controlsRef.dispose();
    this.frontGeo.dispose();
    this.backGeo.dispose();
    this.edgeGeo.dispose();
    this.overlayGeo.dispose();
    this.refCubePlaneGeo.dispose();
    this.floorVignetteMesh.geometry.dispose();
    (this.floorVignetteMesh.material as THREE.Material).dispose();
    this.floorVignetteTex.dispose();
    this.shadowFloorMesh.geometry.dispose();
    (this.shadowFloorMesh.material as THREE.Material).dispose();
    this.gridHelper.geometry.dispose();
    (this.gridHelper.material as THREE.Material).dispose();
    this.frontMat.dispose();
    this.backMat.dispose();
    this.edgeMat.dispose();
    this.overlayMat.dispose();
    for (const faceId of CUBE_FACE_IDS) {
      this.refCubeMaterials[faceId].map?.dispose();
      this.refCubeMaterials[faceId].dispose();
      this.diffMaterials[faceId].map?.dispose();
      this.diffMaterials[faceId].dispose();
      this.refHighlights[faceId].lineGeo.dispose();
      this.refHighlights[faceId].fillGeo.dispose();
      this.refHighlights[faceId].lineMat.dispose();
      this.refHighlights[faceId].fillMat.dispose();
      this.mainHighlights[faceId].lineGeo.dispose();
      this.mainHighlights[faceId].fillGeo.dispose();
      this.mainHighlights[faceId].diagGeo.dispose();
      this.mainHighlights[faceId].diagShadowGeo.dispose();
      this.mainHighlights[faceId].ringGeo.dispose();
      this.mainHighlights[faceId].ringFillGeo.dispose();
      this.mainHighlights[faceId].lineMat.dispose();
      this.mainHighlights[faceId].fillMat.dispose();
      this.mainHighlights[faceId].diagMat.dispose();
      this.mainHighlights[faceId].diagShadowMat.dispose();
      this.mainHighlights[faceId].ringMat.dispose();
      this.mainHighlights[faceId].ringFillMat.dispose();
    }
    this.creaseLines.geometry.dispose();
    (this.creaseLines.material as THREE.Material).dispose();
    this.seamLines.geometry.dispose();
    (this.seamLines.material as THREE.Material).dispose();
    if (this.sheetTex) this.sheetTex.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
