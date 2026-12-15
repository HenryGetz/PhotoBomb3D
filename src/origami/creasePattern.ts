import { cross2D, vec2 } from './math.ts';
import type {
  CreaseSegment,
  CubeFaceId,
  FacetRegionRole,
  FoldAssignment,
  FoldSpecJson,
  StageDefinition,
  Vec2,
  WaterbombFacet,
} from './types.ts';

export const CUBE_HALF_SIZE = 0.125; // s = L / 4 = 0.25, h = s / 2 = 0.125
export const CUBE_EDGE_LENGTH = 0.25;

export const FOLD_STAGES: readonly StageDefinition[] = [
  { t: 0, id: 'flat', label: 'Flat', description: 'Unfolded [0, 1]² square sheet' },
  { t: 1, id: 'base', label: 'Base', description: 'Waterbomb Base (4-flap triangle)' },
  { t: 2, id: 'diamond', label: 'Diamond', description: 'Outer corners folded up to apex' },
  { t: 3, id: 'pockets', label: 'Pockets', description: 'Diamond points folded to centerline' },
  { t: 4, id: 'tucked', label: 'Tucked', description: 'White tips tucked inside pockets' },
  { t: 5, id: 'inflated', label: 'Inflated', description: 'Inflated 3D cube (s = L / 4)' },
];

interface OctantFacetDef {
  readonly baseName: string;
  readonly uvs: readonly [Vec2, Vec2, Vec2];
  readonly role: FacetRegionRole;
  /** Cube face in octant 0 (Top-Left-Back) at t=5 */
  readonly oct0CubeFace: CubeFaceId;
  readonly visibleAtT5: boolean;
  readonly isUnderlayT5: boolean;
  readonly zOrderT5: number;
}

const p = (numX: number, numY: number): Vec2 => vec2(numX / 8, numY / 8);

/**
 * Exact 29-triangle zero-distortion tiling of Octant 0: [0, 1/2] x [1/2, 1].
 * Every vertex lies on the 8x8 grid; zero triangles cross any fold crease across t in [0, 5].
 */
const OCTANT0_FACETS: readonly OctantFacetDef[] = [
  // Top face [3/8, 4/8] x [4/8, 5/8], split along main diagonal v = 1 - u -> (3,5)-(4,4)
  {
    baseName: 'Top_LT',
    uvs: [p(3, 4), p(4, 4), p(3, 5)],
    role: 'top',
    oct0CubeFace: 'top',
    visibleAtT5: true,
    isUnderlayT5: false,
    zOrderT5: 7,
  },
  {
    baseName: 'Top_T',
    uvs: [p(4, 4), p(4, 5), p(3, 5)],
    role: 'top',
    oct0CubeFace: 'top',
    visibleAtT5: true,
    isUnderlayT5: false,
    zOrderT5: 7,
  },
  // Left wall [1/8, 3/8] x [4/8, 5/8]
  {
    baseName: 'Left_1',
    uvs: [p(1, 4), p(3, 4), p(3, 5)],
    role: 'left',
    oct0CubeFace: 'left',
    visibleAtT5: true,
    isUnderlayT5: false,
    zOrderT5: 7,
  },
  {
    baseName: 'Left_2',
    uvs: [p(1, 4), p(3, 5), p(1, 5)],
    role: 'left',
    oct0CubeFace: 'left',
    visibleAtT5: true,
    isUnderlayT5: false,
    zOrderT5: 7,
  },
  // Bottom blowhole strip [0, 1/8] x [4/8, 5/8]
  {
    baseName: 'Bottom_1',
    uvs: [p(0, 4), p(1, 4), p(1, 5)],
    role: 'bottom',
    oct0CubeFace: 'bottom',
    visibleAtT5: true,
    isUnderlayT5: false,
    zOrderT5: 7,
  },
  {
    baseName: 'Bottom_2',
    uvs: [p(0, 4), p(1, 5), p(0, 5)],
    role: 'bottom',
    oct0CubeFace: 'bottom',
    visibleAtT5: true,
    isUnderlayT5: false,
    zOrderT5: 7,
  },
  // LT_bot: exterior bottom half-quadrant on composite side face
  {
    baseName: 'Side_Bot',
    uvs: [p(0, 5), p(1, 5), p(0, 6)],
    role: 'side_flap',
    oct0CubeFace: 'back',
    visibleAtT5: true,
    isUnderlayT5: false,
    zOrderT5: 7,
  },
  // LT_cw1 & LT_cw2: hidden white triangles folded behind Side_Bot & pocket
  {
    baseName: 'Pocket_Inner_1',
    uvs: [p(0, 6), p(1, 5), p(1, 6)],
    role: 'pocket_inner',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 3,
  },
  {
    baseName: 'Pocket_Inner_2',
    uvs: [p(0, 6), p(1, 6), p(1, 7)],
    role: 'pocket_inner',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 3,
  },
  // LT_tip1 & LT_tip2: tucked white tip inside pocket
  {
    baseName: 'Tucked_Tip_LT1',
    uvs: [p(0, 6), p(1, 7), p(0, 7)],
    role: 'tucked_tip',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 4,
  },
  {
    baseName: 'Tucked_Tip_LT2',
    uvs: [p(0, 7), p(1, 7), p(0, 8)],
    role: 'tucked_tip',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 4,
  },
  // LT_side: exterior left/right quadrant pocket flap on composite side face
  {
    baseName: 'Side_Flap',
    uvs: [p(1, 5), p(3, 5), p(2, 6)],
    role: 'side_flap',
    oct0CubeFace: 'back',
    visibleAtT5: true,
    isUnderlayT5: false,
    zOrderT5: 7,
  },
  // LT_pkt1 & LT_pkt2: folded-in pocket wall behind Side_Flap
  {
    baseName: 'Pocket_Outer_1',
    uvs: [p(1, 5), p(1, 6), p(2, 6)],
    role: 'pocket_outer',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 4,
  },
  {
    baseName: 'Pocket_Outer_2',
    uvs: [p(1, 6), p(1, 7), p(2, 6)],
    role: 'pocket_outer',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 4,
  },
  // T_center1: exterior top half-quadrant on composite side face
  {
    baseName: 'Side_Center_Top',
    uvs: [p(3, 5), p(4, 5), p(4, 6)],
    role: 'side_center',
    oct0CubeFace: 'back',
    visibleAtT5: true,
    isUnderlayT5: false,
    zOrderT5: 1,
  },
  // T_center2..4: underlay of composite side face behind Side_Flap and Side_Bot
  {
    baseName: 'Side_Center_Hidden2',
    uvs: [p(3, 5), p(4, 6), p(3, 6)],
    role: 'side_hidden_center',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: true,
    zOrderT5: 1,
  },
  {
    baseName: 'Side_Center_Hidden3',
    uvs: [p(3, 6), p(4, 6), p(4, 7)],
    role: 'side_hidden_center',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: true,
    zOrderT5: 1,
  },
  {
    baseName: 'Side_Center_Hidden4',
    uvs: [p(3, 6), p(4, 7), p(3, 7)],
    role: 'side_hidden_center',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: true,
    zOrderT5: 1,
  },
  // T_wing1 & T_wing2: hidden wing folded across u=3/8 behind Side_Flap
  {
    baseName: 'Side_Wing_1',
    uvs: [p(3, 5), p(2, 6), p(3, 6)],
    role: 'side_wing',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 6,
  },
  {
    baseName: 'Side_Wing_2',
    uvs: [p(2, 6), p(3, 6), p(3, 7)],
    role: 'side_wing',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 6,
  },
  // T_flap1..5: hidden upper T flaps tucked inside composite face
  {
    baseName: 'Flap_T1',
    uvs: [p(2, 6), p(2, 7), p(3, 7)],
    role: 'pocket_inner',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 5,
  },
  {
    baseName: 'Flap_T2',
    uvs: [p(2, 7), p(2, 8), p(3, 7)],
    role: 'pocket_inner',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 5,
  },
  {
    baseName: 'Flap_T3',
    uvs: [p(3, 7), p(2, 8), p(3, 8)],
    role: 'pocket_inner',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 5,
  },
  {
    baseName: 'Flap_T4',
    uvs: [p(3, 7), p(4, 7), p(4, 8)],
    role: 'pocket_inner',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 2,
  },
  {
    baseName: 'Flap_T5',
    uvs: [p(3, 7), p(4, 8), p(3, 8)],
    role: 'pocket_inner',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 2,
  },
  // T_sq_a, T_sq_b, T_corner1, T_tip: corner square & tucked tip
  {
    baseName: 'Square_T_A',
    uvs: [p(1, 7), p(2, 7), p(2, 6)],
    role: 'pocket_inner',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 5,
  },
  {
    baseName: 'Square_T_B',
    uvs: [p(1, 7), p(2, 7), p(2, 8)],
    role: 'pocket_inner',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 2,
  },
  {
    baseName: 'Tucked_Corner',
    uvs: [p(1, 7), p(1, 8), p(2, 8)],
    role: 'tucked_corner',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: true,
    zOrderT5: 5,
  },
  {
    baseName: 'Tucked_Tip_T',
    uvs: [p(0, 8), p(1, 8), p(1, 7)],
    role: 'tucked_tip',
    oct0CubeFace: 'back',
    visibleAtT5: false,
    isUnderlayT5: false,
    zOrderT5: 4,
  },
];

function mirrorUvForOctant(uv: Vec2, octant: 0 | 1 | 2 | 3): Vec2 {
  const x = octant === 1 || octant === 3 ? 1 - uv.x : uv.x;
  const y = octant === 2 || octant === 3 ? 1 - uv.y : uv.y;
  return { x, y };
}

function mapCubeFaceForOctant(face: CubeFaceId, octant: 0 | 1 | 2 | 3): CubeFaceId {
  let out = face;
  if (octant === 1 || octant === 3) {
    if (out === 'left') out = 'right';
    else if (out === 'right') out = 'left';
  }
  if (octant === 2 || octant === 3) {
    if (out === 'back') out = 'front';
    else if (out === 'front') out = 'back';
  }
  return out;
}

export interface WaterbombCreaseGraph {
  readonly vertices2D: readonly Vec2[];
  readonly facets: readonly WaterbombFacet[];
  readonly creases: readonly CreaseSegment[];
  readonly foldSpec: FoldSpecJson;
}

function buildCreaseGraph(): WaterbombCreaseGraph {
  const vertexMap = new Map<string, number>();
  const vertices2D: Vec2[] = [];

  const getVertexIndex = (uv: Vec2): number => {
    const qx = Math.round(uv.x * 8);
    const qy = Math.round(uv.y * 8);
    const key = `${qx},${qy}`;
    const existing = vertexMap.get(key);
    if (existing !== undefined) return existing;
    const idx = vertices2D.length;
    vertices2D.push({ x: qx / 8, y: qy / 8 });
    vertexMap.set(key, idx);
    return idx;
  };

  const facets: WaterbombFacet[] = [];
  let facetId = 0;

  for (const octant of [0, 1, 2, 3] as const) {
    for (const def of OCTANT0_FACETS) {
      let v0 = mirrorUvForOctant(def.uvs[0], octant);
      let v1 = mirrorUvForOctant(def.uvs[1], octant);
      let v2 = mirrorUvForOctant(def.uvs[2], octant);
      // Guarantee strict CCW winding in (u, v) so Front normal (+Y at t=0) is uniform
      if (cross2D(v0, v1, v2) < 0) {
        const tmp = v1;
        v1 = v2;
        v2 = tmp;
      }
      const i0 = getVertexIndex(v0);
      const i1 = getVertexIndex(v1);
      const i2 = getVertexIndex(v2);
      facets.push({
        id: facetId++,
        name: `O${octant}_${def.baseName}`,
        octant,
        vertexIndices: [i0, i1, i2],
        uvs: [v0, v1, v2],
        role: def.role,
        cubeFaceT5: mapCubeFaceForOctant(def.oct0CubeFace, octant),
        visibleAtT5: def.visibleAtT5,
        isUnderlayT5: def.isUnderlayT5,
        zOrderT5: def.zOrderT5,
      });
    }
  }

  // Canonical crease segments matching the Luhman 16B & traditional waterbomb crease taxonomy
  const creases: CreaseSegment[] = [
    // Outer square cut boundary
    { id: 'bound_b', a: p(0, 0), b: p(8, 0), category: 'boundary', assignment: 'B', foldAngleDeg: 0, stage: 0 },
    { id: 'bound_r', a: p(8, 0), b: p(8, 8), category: 'boundary', assignment: 'B', foldAngleDeg: 0, stage: 0 },
    { id: 'bound_t', a: p(8, 8), b: p(0, 8), category: 'boundary', assignment: 'B', foldAngleDeg: 0, stage: 0 },
    { id: 'bound_l', a: p(0, 8), b: p(0, 0), category: 'boundary', assignment: 'B', foldAngleDeg: 0, stage: 0 },

    // Main diagonals (Mountain folds, colored side out -> solid lines)
    { id: 'diag_bl_tr', a: p(0, 0), b: p(8, 8), category: 'diagonal', assignment: 'M', foldAngleDeg: -180, stage: 1 },
    { id: 'diag_tl_br', a: p(0, 8), b: p(8, 0), category: 'diagonal', assignment: 'M', foldAngleDeg: -180, stage: 1 },

    // Horizontal waterbomb midline (Valley fold inward)
    { id: 'mid_horiz', a: p(0, 4), b: p(8, 4), category: 'diagonal', assignment: 'V', foldAngleDeg: 180, stage: 1 },

    // Stage 2: Corner-to-apex diamond folds (long-dashed)
    { id: 'diam_tl_t', a: p(4, 8), b: p(2, 6), category: 'diamond_fold', assignment: 'V', foldAngleDeg: 180, stage: 2 },
    { id: 'diam_tr_t', a: p(4, 8), b: p(6, 6), category: 'diamond_fold', assignment: 'V', foldAngleDeg: 180, stage: 2 },
    { id: 'diam_tl_l', a: p(0, 4), b: p(2, 6), category: 'diamond_fold', assignment: 'M', foldAngleDeg: -180, stage: 2 },
    { id: 'diam_tr_r', a: p(8, 4), b: p(6, 6), category: 'diamond_fold', assignment: 'M', foldAngleDeg: -180, stage: 2 },
    { id: 'diam_bl_b', a: p(4, 0), b: p(2, 2), category: 'diamond_fold', assignment: 'V', foldAngleDeg: 180, stage: 2 },
    { id: 'diam_br_b', a: p(4, 0), b: p(6, 2), category: 'diamond_fold', assignment: 'V', foldAngleDeg: 180, stage: 2 },
    { id: 'diam_bl_l', a: p(0, 4), b: p(2, 2), category: 'diamond_fold', assignment: 'M', foldAngleDeg: -180, stage: 2 },
    { id: 'diam_br_r', a: p(8, 4), b: p(6, 2), category: 'diamond_fold', assignment: 'M', foldAngleDeg: -180, stage: 2 },

    // Stage 3: Pocket-forming folds (dot-dashed)
    { id: 'pkt_tl', a: p(1, 5), b: p(1, 7), category: 'pocket_fold', assignment: 'V', foldAngleDeg: 180, stage: 3 },
    { id: 'pkt_tr', a: p(7, 5), b: p(7, 7), category: 'pocket_fold', assignment: 'V', foldAngleDeg: 180, stage: 3 },
    { id: 'pkt_bl', a: p(1, 3), b: p(1, 1), category: 'pocket_fold', assignment: 'V', foldAngleDeg: 180, stage: 3 },
    { id: 'pkt_br', a: p(7, 3), b: p(7, 1), category: 'pocket_fold', assignment: 'V', foldAngleDeg: 180, stage: 3 },

    // Stage 4: Tip-tucking folds (dotted)
    { id: 'tuck_tl', a: p(0, 7), b: p(2, 7), category: 'tuck_fold', assignment: 'V', foldAngleDeg: 180, stage: 4 },
    { id: 'tuck_tr', a: p(6, 7), b: p(8, 7), category: 'tuck_fold', assignment: 'V', foldAngleDeg: 180, stage: 4 },
    { id: 'tuck_bl', a: p(0, 1), b: p(2, 1), category: 'tuck_fold', assignment: 'V', foldAngleDeg: 180, stage: 4 },
    { id: 'tuck_br', a: p(6, 1), b: p(8, 1), category: 'tuck_fold', assignment: 'V', foldAngleDeg: 180, stage: 4 },

    // Stage 5: Cube edge shaping creases (subtle)
    { id: 'cube_top_b', a: p(3, 3), b: p(5, 3), category: 'inflation_crease', assignment: 'M', foldAngleDeg: -90, stage: 5 },
    { id: 'cube_top_t', a: p(3, 5), b: p(5, 5), category: 'inflation_crease', assignment: 'M', foldAngleDeg: -90, stage: 5 },
    { id: 'cube_top_l', a: p(3, 3), b: p(3, 5), category: 'inflation_crease', assignment: 'M', foldAngleDeg: -90, stage: 5 },
    { id: 'cube_top_r', a: p(5, 3), b: p(5, 5), category: 'inflation_crease', assignment: 'M', foldAngleDeg: -90, stage: 5 },
    { id: 'cube_left_t', a: p(1, 5), b: p(3, 5), category: 'inflation_crease', assignment: 'M', foldAngleDeg: -90, stage: 5 },
    { id: 'cube_left_b', a: p(1, 3), b: p(3, 3), category: 'inflation_crease', assignment: 'M', foldAngleDeg: -90, stage: 5 },
    { id: 'cube_left_v', a: p(1, 3), b: p(1, 5), category: 'inflation_crease', assignment: 'M', foldAngleDeg: -90, stage: 5 },
    { id: 'cube_right_t', a: p(5, 5), b: p(7, 5), category: 'inflation_crease', assignment: 'M', foldAngleDeg: -90, stage: 5 },
    { id: 'cube_right_b', a: p(5, 3), b: p(7, 3), category: 'inflation_crease', assignment: 'M', foldAngleDeg: -90, stage: 5 },
    { id: 'cube_right_v', a: p(7, 3), b: p(7, 5), category: 'inflation_crease', assignment: 'M', foldAngleDeg: -90, stage: 5 },
    { id: 'cube_bot_lt', a: p(0, 5), b: p(1, 5), category: 'inflation_crease', assignment: 'M', foldAngleDeg: -90, stage: 5 },
    { id: 'cube_bot_lb', a: p(0, 3), b: p(1, 3), category: 'inflation_crease', assignment: 'M', foldAngleDeg: -90, stage: 5 },
    { id: 'cube_bot_rt', a: p(7, 5), b: p(8, 5), category: 'inflation_crease', assignment: 'M', foldAngleDeg: -90, stage: 5 },
    { id: 'cube_bot_rb', a: p(7, 3), b: p(8, 3), category: 'inflation_crease', assignment: 'M', foldAngleDeg: -90, stage: 5 },
  ];

  // Build explicit FOLD 1.1 JSON edge list from unique mesh edges
  const edgeMap = new Map<string, [number, number]>();
  const edges_vertices: [number, number][] = [];
  const edges_assignment: FoldAssignment[] = [];
  const edges_foldAngle: (number | null)[] = [];

  for (const f of facets) {
    const [a, b, c] = f.vertexIndices;
    const pairs: [number, number][] = [
      [a, b],
      [b, c],
      [c, a],
    ];
    for (const [u, v] of pairs) {
      const lo = Math.min(u, v);
      const hi = Math.max(u, v);
      const key = `${lo}:${hi}`;
      if (!edgeMap.has(key)) {
        edgeMap.set(key, [lo, hi]);
        edges_vertices.push([lo, hi]);
        const va = vertices2D[lo]!;
        const vb = vertices2D[hi]!;
        const isBoundary =
          (Math.abs(va.x) < 1e-6 && Math.abs(vb.x) < 1e-6) ||
          (Math.abs(va.x - 1) < 1e-6 && Math.abs(vb.x - 1) < 1e-6) ||
          (Math.abs(va.y) < 1e-6 && Math.abs(vb.y) < 1e-6) ||
          (Math.abs(va.y - 1) < 1e-6 && Math.abs(vb.y - 1) < 1e-6);
        if (isBoundary) {
          edges_assignment.push('B');
          edges_foldAngle.push(0);
        } else {
          // Match crease category if collinear on primary crease
          const matched = creases.find(
            (cr) =>
              pointOnSegment(va, cr.a, cr.b) && pointOnSegment(vb, cr.a, cr.b),
          );
          edges_assignment.push(matched ? matched.assignment : 'F');
          edges_foldAngle.push(matched ? matched.foldAngleDeg : 0);
        }
      }
    }
  }

  const foldSpec: FoldSpecJson = {
    file_spec: 1.1,
    file_creator: 'PhotoBomb3D',
    file_classes: ['singleModel'],
    frame_title: 'PhotoBomb3D — Traditional Origami Waterbomb (Inflatable Cube)',
    frame_classes: ['foldedForm'],
    vertices_coords: vertices2D.map((v) => [v.x, v.y]),
    edges_vertices,
    edges_assignment,
    edges_foldAngle,
    faces_vertices: facets.map((f) => [
      f.vertexIndices[0],
      f.vertexIndices[1],
      f.vertexIndices[2],
    ]),
    'waterbomb:cubeScale': CUBE_EDGE_LENGTH,
    'waterbomb:facetRoles': facets.map((f) => f.role),
  };

  return { vertices2D, facets, creases, foldSpec };
}

function pointOnSegment(pt: Vec2, a: Vec2, b: Vec2): boolean {
  const cross = Math.abs((b.x - a.x) * (pt.y - a.y) - (b.y - a.y) * (pt.x - a.x));
  if (cross > 1e-6) return false;
  const minX = Math.min(a.x, b.x) - 1e-6;
  const maxX = Math.max(a.x, b.x) + 1e-6;
  const minY = Math.min(a.y, b.y) - 1e-6;
  const maxY = Math.max(a.y, b.y) + 1e-6;
  return pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY;
}

export const WATERBOMB_GRAPH: WaterbombCreaseGraph = buildCreaseGraph();
