export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export type CubeFaceId = 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right';

export type CreaseCategory =
  | 'boundary'
  | 'diagonal'
  | 'diamond_fold'
  | 'pocket_fold'
  | 'tuck_fold'
  | 'inflation_crease';

export type FoldAssignment = 'B' | 'M' | 'V' | 'F';

export type FacetRegionRole =
  | 'top'
  | 'left'
  | 'right'
  | 'bottom'
  | 'side_center'
  | 'side_hidden_center'
  | 'side_wing'
  | 'side_flap'
  | 'pocket_outer'
  | 'pocket_inner'
  | 'tucked_tip'
  | 'tucked_corner';

export interface CreaseSegment {
  readonly id: string;
  readonly a: Vec2;
  readonly b: Vec2;
  readonly category: CreaseCategory;
  /** FOLD-spec assignment relative to printed front side (+Z/+Y) during folding */
  readonly assignment: FoldAssignment;
  /** Target fold angle in degrees (-180..+180) at the folding stage where it activates */
  readonly foldAngleDeg: number;
  readonly stage: 0 | 1 | 2 | 3 | 4 | 5;
}

export interface WaterbombFacet {
  readonly id: number;
  readonly name: string;
  readonly octant: 0 | 1 | 2 | 3;
  readonly vertexIndices: readonly [number, number, number];
  /** Normalized sheet UV coordinates in [0, 1]^2 (u left-to-right, v bottom-to-top) */
  readonly uvs: readonly [Vec2, Vec2, Vec2];
  readonly role: FacetRegionRole;
  readonly cubeFaceT5: CubeFaceId;
  /** Whether this facet is on the unoccluded exterior surface at t = 5 */
  readonly visibleAtT5: boolean;
  /** Whether Front side faces outward directly behind overlying pocket flaps at t = 5 */
  readonly isUnderlayT5: boolean;
  /** Layer order along local outward normal at t = 5 (higher = closer to exterior) */
  readonly zOrderT5: number;
}

export interface FoldSpecJson {
  readonly file_spec: number;
  readonly file_creator: string;
  readonly file_classes: readonly string[];
  readonly frame_title: string;
  readonly frame_classes: readonly string[];
  readonly vertices_coords: readonly [number, number][];
  readonly edges_vertices: readonly [number, number][];
  readonly edges_assignment: readonly FoldAssignment[];
  readonly edges_foldAngle: readonly (number | null)[];
  readonly faces_vertices: readonly [number, number, number][];
  readonly 'waterbomb:cubeScale': number;
  readonly 'waterbomb:facetRoles': readonly FacetRegionRole[];
}

export type InflationMode = 'crisp' | 'balloon' | 'real_paper';

export interface FoldMeshState {
  /** Folding progress t in [0, 5] */
  readonly t: number;
  readonly inflationMode: InflationMode;
  readonly explodeLayers: number;
  /** Subdivision factor per facet edge (1 for crisp, 8 for curved modes) */
  readonly subdivisions: number;
  /** Per-triangle front vertices (3 * facets.length * subdivisions^2) */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  /** Per-triangle ambient/cavity occlusion RGB tint (3 * totalVerts) */
  readonly frontColors: Float32Array;
  /** Back paper surface displaced by physical paper thickness in Real Paper mode */
  readonly backPositions: Float32Array;
  readonly backNormals: Float32Array;
  /** Extruded cardstock edge sidewalls & folded pocket bevels (Real Paper mode) */
  readonly edgePositions: Float32Array;
  readonly edgeNormals: Float32Array;
  /** Boundary edge segments tracing original 116 facets */
  readonly boundaryLinePositions: Float32Array;
  /** Open physical paper slit & blowhole cut edge segments (Pocket Slits + Blowhole Split) */
  readonly seamSlitLinePositions: Float32Array;
  /** Per-facet outward visibility polarity (+1 front faces out, -1 back faces out) */
  readonly frontPolarity: Int8Array;
  readonly facets: readonly WaterbombFacet[];
}

export interface StageDefinition {
  readonly t: number;
  readonly id: 'flat' | 'base' | 'diamond' | 'pockets' | 'tucked' | 'inflated';
  readonly label: string;
  readonly description: string;
}
