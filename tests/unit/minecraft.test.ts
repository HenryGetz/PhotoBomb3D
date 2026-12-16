import { describe, expect, it } from 'vitest';
import {
  CUBE_FACE_IDS,
  type CubeFaceId,
  type RgbaBuffer,
} from '../../src/origami/index.ts';
import {
  BUILTIN_PRESETS,
  FEATURED_MINECRAFT_BLOCKS,
  GENERIC_TRANSLUCENT_BACKING_RGB,
  MINECRAFT_TO_PHOTOBOMB_FACE,
  PLAINS_BIOME_TINT,
  SAMPLE_PRESET_GROUPS,
  SLIME_BACKING_RGB,
  compositeResolvedFaceTexture,
  formatMinecraftBlockName,
  generateClassicD6DieFaces,
  generateMarioBrickBlockFaces,
  generateMarioQuestionBlockFaces,
  generateProceduralCraftingTableFaces,
  generateProceduralGrassCubeFaces,
  getBuiltinPresetMeta,
  getMinecraftTexturePreviewUrl,
  getTechnobladeSkinBytes,
  isCubicCatalogModel,
  isCuratedSamplePreset,
  normalizeMinecraftTextureFrame,
  resolveModelTextures,
  resolveTextureVariable,
  shouldApplyBiomeTint,
  type MinecraftBlockModel,
} from '../../src/presets/index.ts';

function assertUniform16x16Blocks(buf: RgbaBuffer): void {
  const step = Math.floor(buf.width / 16);
  let blockMismatches = 0;
  let nonOpaqueCount = 0;
  for (let gy = 0; gy < 16; gy++) {
    for (let gx = 0; gx < 16; gx++) {
      const x0 = gx * step;
      const y0 = gy * step;
      const i0 = (y0 * buf.width + x0) * 4;
      const r = buf.data[i0];
      const g = buf.data[i0 + 1];
      const b = buf.data[i0 + 2];
      const a = buf.data[i0 + 3];
      if (a !== 255) nonOpaqueCount++;
      for (let dy = 0; dy < step; dy++) {
        for (let dx = 0; dx < step; dx++) {
          const i = ((y0 + dy) * buf.width + (x0 + dx)) * 4;
          if (buf.data[i] !== r || buf.data[i + 1] !== g || buf.data[i + 2] !== b) {
            blockMismatches++;
          }
          if (buf.data[i + 3] !== 255) nonOpaqueCount++;
        }
      }
    }
  }
  expect(blockMismatches).toBe(0);
  expect(nonOpaqueCount).toBe(0);
}

function countDarkConnectedPips(buf: RgbaBuffer, lumaThreshold = 150): {
  pipCount: number;
  darkPixelCount: number;
} {
  const w = buf.width;
  const h = buf.height;
  const isDark = new Uint8Array(w * h);
  let darkPixelCount = 0;
  for (let i = 0; i < w * h; i++) {
    const idx = i * 4;
    const luma =
      0.299 * buf.data[idx]! + 0.587 * buf.data[idx + 1]! + 0.114 * buf.data[idx + 2]!;
    if (luma < lumaThreshold) {
      isDark[i] = 1;
      darkPixelCount++;
    }
  }

  const visited = new Uint8Array(w * h);
  let pipCount = 0;
  const queue = new Int32Array(w * h);

  for (let i = 0; i < w * h; i++) {
    if (!isDark[i] || visited[i]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    let area = 0;
    while (head < tail) {
      const cur = queue[head++]!;
      area++;
      const x = cur % w;
      const y = (cur - x) / w;
      if (x > 0 && isDark[cur - 1] && !visited[cur - 1]) {
        visited[cur - 1] = 1;
        queue[tail++] = cur - 1;
      }
      if (x + 1 < w && isDark[cur + 1] && !visited[cur + 1]) {
        visited[cur + 1] = 1;
        queue[tail++] = cur + 1;
      }
      if (y > 0 && isDark[cur - w] && !visited[cur - w]) {
        visited[cur - w] = 1;
        queue[tail++] = cur - w;
      }
      if (y + 1 < h && isDark[cur + w] && !visited[cur + w]) {
        visited[cur + w] = 1;
        queue[tail++] = cur + w;
      }
    }
    if (area > 8) pipCount++;
  }

  return { pipCount, darkPixelCount };
}

function makeSolidBuffer(
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): RgbaBuffer {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const idx = i * 4;
    data[idx] = rgba[0];
    data[idx + 1] = rgba[1];
    data[idx + 2] = rgba[2];
    data[idx + 3] = rgba[3];
  }
  return { width: w, height: h, data };
}

describe('Procedural Instant-Load Presets', () => {
  it('exposes 11 curated presets across 4 groups and hides internal diagnostics presets', () => {
    expect(SAMPLE_PRESET_GROUPS.map((g) => [g.id, g.label])).toEqual([
      ['arcade', 'Arcade & Classic'],
      ['minecraft', 'Minecraft'],
      ['planets', 'Pocket Planets'],
      ['faces', 'Face Cubes'],
    ]);
    expect(BUILTIN_PRESETS.map((p) => [p.id, p.label, p.group, p.samplingMode])).toEqual([
      ['mario_question_block', 'Super Mario ? Block', 'arcade', 'pixel'],
      ['mario_brick_block', 'Super Mario Brick Block', 'arcade', 'pixel'],
      ['classic_d6_die', 'Classic D6 Die', 'arcade', 'smooth'],
      ['minecraft_crafting_table', 'Crafting Table', 'minecraft', 'pixel'],
      ['minecraft_grass_block', 'Grass Block', 'minecraft', 'pixel'],
      ['technoblade_head', "Technoblade's Head", 'minecraft', 'pixel'],
      ['planet_earth', 'Earth', 'planets', 'smooth'],
      ['planet_moon', 'Moon', 'planets', 'smooth'],
      ['planet_mars', 'Mars', 'planets', 'smooth'],
      ['planet_jupiter', 'Jupiter', 'planets', 'smooth'],
      ['face_cube_trump', 'Trump Face Cube', 'faces', 'smooth'],
    ]);
    expect(BUILTIN_PRESETS.every((p) => isCuratedSamplePreset(p.id))).toBe(true);
    for (const hidden of [
      'dayton_dodge',
      'graticule_globe',
      'ref_luhman16b',
      'ref_minerboxes',
      'calibration',
    ] as const) {
      expect(BUILTIN_PRESETS.map((p) => p.id)).not.toContain(hidden);
      expect(isCuratedSamplePreset(hidden)).toBe(false);
      expect(getBuiltinPresetMeta(hidden).id).toBe(hidden);
    }
  });

  it('generates a crisp 16x16 terracotta Super Mario Brick Block with dark mortar seams', () => {
    const faces = generateMarioBrickBlockFaces(256);
    for (const faceId of CUBE_FACE_IDS) {
      expect(faces[faceId].width).toBe(256);
      expect(faces[faceId].height).toBe(256);
      assertUniform16x16Blocks(faces[faceId]);
    }
    let rSum = 0;
    let bSum = 0;
    let darkPixels = 0;
    let total = 0;
    for (let i = 0; i < faces.front.data.length; i += 4) {
      const r = faces.front.data[i]!;
      const g = faces.front.data[i + 1]!;
      const b = faces.front.data[i + 2]!;
      rSum += r;
      bSum += b;
      if (r + g + b < 180) darkPixels++;
      total++;
    }
    expect(rSum / total).toBeGreaterThan(bSum / total + 30);
    expect(darkPixels / total).toBeGreaterThan(0.03);
  });

  it('bundles a valid 64x64 Technoblade skin PNG inline for zero-network startup', () => {
    const bytes = getTechnobladeSkinBytes();
    expect(Array.from(bytes.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(16)).toBe(64);
    expect(view.getUint32(20)).toBe(64);
  });

  it('generates a crisp 16x16 pixel-art Super Mario ? Block with corner rivets and top/bottom plates', () => {
    const faces = generateMarioQuestionBlockFaces(256);
    for (const faceId of CUBE_FACE_IDS) {
      expect(faces[faceId].width).toBe(256);
      expect(faces[faceId].height).toBe(256);
      assertUniform16x16Blocks(faces[faceId]);
    }

    // Side faces should contain bold cream-white ? pixels; top/bottom plates should not
    const hasCream = (buf: RgbaBuffer): boolean => {
      for (let i = 0; i < buf.data.length; i += 4) {
        if (buf.data[i]! > 250 && buf.data[i + 1]! > 245 && buf.data[i + 2]! > 220) return true;
      }
      return false;
    };
    expect(hasCream(faces.front)).toBe(true);
    expect(hasCream(faces.back)).toBe(true);
    expect(hasCream(faces.left)).toBe(true);
    expect(hasCream(faces.right)).toBe(true);
    expect(hasCream(faces.top)).toBe(false);
    expect(hasCream(faces.bottom)).toBe(false);
  });

  it('generates a Classic D6 Die where opposing faces sum to 7 and pips match standard counts', () => {
    const faces = generateClassicD6DieFaces(256);
    const stats: Record<CubeFaceId, { pipCount: number; darkPixelCount: number }> = {
      front: countDarkConnectedPips(faces.front),
      back: countDarkConnectedPips(faces.back),
      top: countDarkConnectedPips(faces.top),
      bottom: countDarkConnectedPips(faces.bottom),
      right: countDarkConnectedPips(faces.right),
      left: countDarkConnectedPips(faces.left),
    };

    for (const faceId of CUBE_FACE_IDS) {
      expect(faces[faceId].width).toBe(256);
      expect(faces[faceId].height).toBe(256);
      let nonOpaque = 0;
      for (let i = 3; i < faces[faceId].data.length; i += 4) {
        if (faces[faceId].data[i] !== 255) nonOpaque++;
      }
      expect(nonOpaque).toBe(0);
    }

    // Exact pip counts per face
    expect(stats.front.pipCount).toBe(1);
    expect(stats.top.pipCount).toBe(2);
    expect(stats.right.pipCount).toBe(3);
    expect(stats.left.pipCount).toBe(4);
    expect(stats.bottom.pipCount).toBe(5);
    expect(stats.back.pipCount).toBe(6);

    // Opposing faces strictly sum to 7
    expect(stats.front.pipCount + stats.back.pipCount).toBe(7);
    expect(stats.top.pipCount + stats.bottom.pipCount).toBe(7);
    expect(stats.right.pipCount + stats.left.pipCount).toBe(7);

    // Pixel density also increases monotonically 1 < 2 < 3 < 4 < 5 < 6
    expect(stats.front.darkPixelCount).toBeLessThan(stats.top.darkPixelCount);
    expect(stats.top.darkPixelCount).toBeLessThan(stats.right.darkPixelCount);
    expect(stats.right.darkPixelCount).toBeLessThan(stats.left.darkPixelCount);
    expect(stats.left.darkPixelCount).toBeLessThan(stats.bottom.darkPixelCount);
    expect(stats.bottom.darkPixelCount).toBeLessThan(stats.back.darkPixelCount);

    // Corner/surface warm ivory tone (#f2eee5)
    const sampleIdx = (12 * 256 + 128) * 4;
    expect(faces.front.data[sampleIdx]).toBeGreaterThan(225);
    expect(faces.front.data[sampleIdx + 2]).toBeGreaterThan(210);
  });

  it('generates a crisp 16x16 procedural Crafting Table and re-exports Grass Cube', () => {
    const ct = generateProceduralCraftingTableFaces(256);
    for (const faceId of CUBE_FACE_IDS) {
      assertUniform16x16Blocks(ct[faceId]);
    }

    const hasSteelTools = (buf: RgbaBuffer): boolean => {
      for (let i = 0; i < buf.data.length; i += 4) {
        const r = buf.data[i]!;
        const g = buf.data[i + 1]!;
        const b = buf.data[i + 2]!;
        // Metallic iron highlight/mid pixels have cool blue >= red
        if (b >= r && b > 120 && Math.abs(r - g) < 15) return true;
      }
      return false;
    };

    expect(hasSteelTools(ct.front)).toBe(true);
    expect(hasSteelTools(ct.right)).toBe(true);
    expect(hasSteelTools(ct.left)).toBe(false);
    expect(hasSteelTools(ct.back)).toBe(false);
    expect(hasSteelTools(ct.bottom)).toBe(false);

    const grass = generateProceduralGrassCubeFaces(256);
    expect(grass.top.width).toBe(256);
    expect(grass.front.data.length).toBe(256 * 256 * 4);
  });
});

describe('Minecraft CDN Paths, Model Inheritance & Texture Compositing', () => {
  it('builds version-specific jsDelivr texture paths cleanly', () => {
    expect(getMinecraftTexturePreviewUrl('minecraft:block/crafting_table_front', '1.21.4')).toBe(
      'https://cdn.jsdelivr.net/gh/InventivetalentDev/minecraft-assets@1.21.4/assets/minecraft/textures/block/crafting_table_front.png',
    );
    expect(getMinecraftTexturePreviewUrl('blocks/planks_oak', '1.12.2')).toBe(
      'https://cdn.jsdelivr.net/gh/InventivetalentDev/minecraft-assets@1.12.2/assets/minecraft/textures/blocks/planks_oak.png',
    );
    expect(getMinecraftTexturePreviewUrl('block/grass_side', '1.8.9')).toBe(
      'https://cdn.jsdelivr.net/gh/InventivetalentDev/minecraft-assets@1.8.9/assets/minecraft/textures/blocks/grass_side.png',
    );
  });

  it('resolves model inheritance chains offline across all standard cube templates', async () => {
    const mockModels: Record<string, MinecraftBlockModel> = {
      cube: {
        elements: [
          {
            from: [0, 0, 0],
            to: [16, 16, 16],
            faces: {
              down: { texture: '#down' },
              up: { texture: '#up' },
              north: { texture: '#north' },
              south: { texture: '#south' },
              west: { texture: '#west' },
              east: { texture: '#east' },
            },
          },
        ],
      },
      cube_all: {
        parent: 'minecraft:block/cube',
        textures: {
          down: '#all',
          up: '#all',
          north: '#all',
          south: '#all',
          east: '#all',
          west: '#all',
        },
      },
      cube_column: {
        parent: 'block/cube',
        textures: { down: '#end', up: '#end', north: '#side', south: '#side', east: '#side', west: '#side' },
      },
      cube_bottom_top: {
        parent: 'block/cube',
        textures: { down: '#bottom', up: '#top', north: '#side', south: '#side', east: '#side', west: '#side' },
      },
      orientable_with_bottom: {
        parent: 'block/cube',
        textures: { down: '#bottom', up: '#top', north: '#front', south: '#side', east: '#side', west: '#side' },
      },
      orientable: {
        parent: 'block/orientable_with_bottom',
        textures: { bottom: '#top' },
      },
      cube_directional: {
        elements: [
          {
            from: [0, 0, 0],
            to: [16, 16, 16],
            faces: {
              down: { texture: '#down', rotation: 180 },
              up: { texture: '#up' },
              north: { texture: '#north' },
              south: { texture: '#south' },
              west: { texture: '#west', rotation: 270 },
              east: { texture: '#east', rotation: 90 },
            },
          },
        ],
      },
      template_command_block: {
        parent: 'block/cube_directional',
        textures: { down: '#side', up: '#side', north: '#front', south: '#back', east: '#side', west: '#side' },
      },
      stone: {
        parent: 'minecraft:block/cube_all',
        textures: { all: 'minecraft:block/stone' },
      },
      oak_log: {
        parent: 'minecraft:block/cube_column',
        textures: { end: 'minecraft:block/oak_log_top', side: 'minecraft:block/oak_log' },
      },
      tnt: {
        parent: 'minecraft:block/cube_bottom_top',
        textures: {
          bottom: 'minecraft:block/tnt_bottom',
          top: 'minecraft:block/tnt_top',
          side: 'minecraft:block/tnt_side',
        },
      },
      furnace: {
        parent: 'minecraft:block/orientable',
        textures: {
          front: 'minecraft:block/furnace_front',
          side: 'minecraft:block/furnace_side',
          top: 'minecraft:block/furnace_top',
        },
      },
      crafting_table: {
        parent: 'minecraft:block/cube',
        textures: {
          down: 'minecraft:block/oak_planks',
          east: 'minecraft:block/crafting_table_side',
          north: 'minecraft:block/crafting_table_front',
          south: 'minecraft:block/crafting_table_side',
          up: 'minecraft:block/crafting_table_top',
          west: 'minecraft:block/crafting_table_front',
        },
      },
      command_block: {
        parent: 'minecraft:block/template_command_block',
        textures: {
          back: 'minecraft:block/command_block_back',
          front: 'minecraft:block/command_block_front',
          side: 'minecraft:block/command_block_side',
        },
      },
      observer: {
        parent: 'block/block',
        textures: {
          bottom: 'block/observer_back',
          side: 'block/observer_side',
          top: 'block/observer_top',
          front: 'block/observer_front',
        },
        elements: [
          {
            from: [0, 0, 0],
            to: [16, 16, 16],
            faces: {
              down: { uv: [0, 0, 16, 16], texture: '#top' },
              up: { uv: [0, 16, 16, 0], texture: '#top' },
              north: { uv: [0, 0, 16, 16], texture: '#front' },
              south: { uv: [0, 0, 16, 16], texture: '#bottom' },
              west: { uv: [0, 0, 16, 16], texture: '#side' },
              east: { uv: [0, 0, 16, 16], texture: '#side' },
            },
          },
        ],
      },
      grass_block: {
        parent: 'block/block',
        textures: {
          bottom: 'block/dirt',
          top: 'block/grass_block_top',
          side: 'block/grass_block_side',
          overlay: 'block/grass_block_side_overlay',
        },
        elements: [
          {
            from: [0, 0, 0],
            to: [16, 16, 16],
            faces: {
              down: { uv: [0, 0, 16, 16], texture: '#bottom' },
              up: { uv: [0, 0, 16, 16], texture: '#top', tintindex: 0 },
              north: { uv: [0, 0, 16, 16], texture: '#side' },
              south: { uv: [0, 0, 16, 16], texture: '#side' },
              west: { uv: [0, 0, 16, 16], texture: '#side' },
              east: { uv: [0, 0, 16, 16], texture: '#side' },
            },
          },
          {
            from: [0, 0, 0],
            to: [16, 16, 16],
            faces: {
              north: { uv: [0, 0, 16, 16], texture: '#overlay', tintindex: 0 },
              south: { uv: [0, 0, 16, 16], texture: '#overlay', tintindex: 0 },
              west: { uv: [0, 0, 16, 16], texture: '#overlay', tintindex: 0 },
              east: { uv: [0, 0, 16, 16], texture: '#overlay', tintindex: 0 },
            },
          },
        ],
      },
      slime_block: {
        textures: { texture: 'block/slime_block' },
        elements: [
          {
            from: [3, 3, 3],
            to: [13, 13, 13],
            faces: {
              down: { uv: [3, 3, 13, 13], texture: '#texture' },
              up: { uv: [3, 3, 13, 13], texture: '#texture' },
              north: { uv: [3, 3, 13, 13], texture: '#texture' },
              south: { uv: [3, 3, 13, 13], texture: '#texture' },
              west: { uv: [3, 3, 13, 13], texture: '#texture' },
              east: { uv: [3, 3, 13, 13], texture: '#texture' },
            },
          },
          {
            from: [0, 0, 0],
            to: [16, 16, 16],
            faces: {
              down: { uv: [0, 0, 16, 16], texture: '#texture' },
              up: { uv: [0, 0, 16, 16], texture: '#texture' },
              north: { uv: [0, 0, 16, 16], texture: '#texture' },
              south: { uv: [0, 0, 16, 16], texture: '#texture' },
              west: { uv: [0, 0, 16, 16], texture: '#texture' },
              east: { uv: [0, 0, 16, 16], texture: '#texture' },
            },
          },
        ],
      },
    };
    const lookup = (id: string) => mockModels[id] ?? null;

    // Direction mapping check (strict det = +1 Y-180 alignment)
    expect(MINECRAFT_TO_PHOTOBOMB_FACE).toEqual({
      north: 'front',
      south: 'back',
      east: 'left',
      west: 'right',
      up: 'top',
      down: 'bottom',
    });

    // cube_all
    const stone = await resolveModelTextures('stone', lookup);
    for (const f of CUBE_FACE_IDS) {
      expect(stone.cubeFaces[f][0]?.texture).toBe('stone');
    }

    // cube_column
    const log = await resolveModelTextures('oak_log', lookup);
    expect(log.cubeFaces.top[0]?.texture).toBe('oak_log_top');
    expect(log.cubeFaces.bottom[0]?.texture).toBe('oak_log_top');
    expect(log.cubeFaces.front[0]?.texture).toBe('oak_log');

    // cube_bottom_top
    const tnt = await resolveModelTextures('tnt', lookup);
    expect(tnt.cubeFaces.top[0]?.texture).toBe('tnt_top');
    expect(tnt.cubeFaces.bottom[0]?.texture).toBe('tnt_bottom');
    expect(tnt.cubeFaces.front[0]?.texture).toBe('tnt_side');

    // orientable (furnace)
    const furnace = await resolveModelTextures('furnace', lookup);
    expect(furnace.cubeFaces.front[0]?.texture).toBe('furnace_front');
    expect(furnace.cubeFaces.top[0]?.texture).toBe('furnace_top');
    expect(furnace.cubeFaces.bottom[0]?.texture).toBe('furnace_top');
    expect(furnace.cubeFaces.left[0]?.texture).toBe('furnace_side');
    expect(furnace.cubeFaces.right[0]?.texture).toBe('furnace_side');
    expect(furnace.cubeFaces.back[0]?.texture).toBe('furnace_side');

    // cube (crafting_table)
    const ct = await resolveModelTextures('crafting_table', lookup);
    expect(ct.cubeFaces.front[0]?.texture).toBe('crafting_table_front');
    expect(ct.cubeFaces.right[0]?.texture).toBe('crafting_table_front');
    expect(ct.cubeFaces.left[0]?.texture).toBe('crafting_table_side');
    expect(ct.cubeFaces.back[0]?.texture).toBe('crafting_table_side');
    expect(ct.cubeFaces.top[0]?.texture).toBe('crafting_table_top');
    expect(ct.cubeFaces.bottom[0]?.texture).toBe('oak_planks');

    // template_command_block (command_block)
    const cmd = await resolveModelTextures('command_block', lookup);
    expect(cmd.cubeFaces.front[0]?.texture).toBe('command_block_front');
    expect(cmd.cubeFaces.back[0]?.texture).toBe('command_block_back');
    expect(cmd.cubeFaces.left[0]?.texture).toBe('command_block_side');
    expect(cmd.cubeFaces.left[0]?.rotation).toBe(90);
    expect(cmd.cubeFaces.right[0]?.rotation).toBe(270);
    expect(cmd.cubeFaces.top[0]?.rotation).toBe(180);
    expect(cmd.cubeFaces.bottom[0]?.rotation).toBe(0); // 180 model rot + 180 pole align

    // observer custom elements
    const obs = await resolveModelTextures('observer', lookup);
    expect(obs.cubeFaces.front[0]?.texture).toBe('observer_front');
    expect(obs.cubeFaces.back[0]?.texture).toBe('observer_back');
    expect(obs.cubeFaces.top[0]?.texture).toBe('observer_top');
    expect(obs.cubeFaces.top[0]?.uv).toEqual([0, 16, 16, 0]);
    expect(obs.cubeFaces.bottom[0]?.texture).toBe('observer_top');

    // grass_block elements + overlay + tintindex: 0
    const grass = await resolveModelTextures('grass_block', lookup);
    expect(grass.cubeFaces.top[0]?.texture).toBe('grass_block_top');
    expect(grass.cubeFaces.top[0]?.tintColor).toEqual(PLAINS_BIOME_TINT);
    expect(grass.cubeFaces.bottom[0]?.texture).toBe('dirt');
    expect(grass.cubeFaces.bottom[0]?.tintColor).toBeNull();
    for (const side of ['front', 'back', 'left', 'right'] as const) {
      expect(grass.cubeFaces[side]).toHaveLength(2);
      expect(grass.cubeFaces[side][0]?.texture).toBe('grass_block_side');
      expect(grass.cubeFaces[side][0]?.tintColor).toBeNull();
      expect(grass.cubeFaces[side][1]?.texture).toBe('grass_block_side_overlay');
      expect(grass.cubeFaces[side][1]?.tintColor).toEqual(PLAINS_BIOME_TINT);
    }

    // slime_block prefers outer [0..16] element over inner [3..13] core
    const slime = await resolveModelTextures('slime_block', lookup);
    expect(slime.cubeFaces.front[0]?.uv).toEqual([0, 0, 16, 16]);
    expect(slime.translucentBacking).toEqual(SLIME_BACKING_RGB);
  });

  it('protects against cycles in both #key texture variables and parent inheritance chains', async () => {
    expect(resolveTextureVariable('#a', { a: '#b', b: '#a' })).toBeNull();
    expect(resolveTextureVariable('#self', { self: '#self' })).toBeNull();

    const cyclicModels: Record<string, MinecraftBlockModel> = {
      loop_a: { parent: 'loop_b', textures: { a: '#b', b: '#a', north: 'block/fallback_face' } },
      loop_b: { parent: 'loop_a', textures: { side: '#a' } },
    };
    const resolved = await resolveModelTextures('loop_a', (id) => cyclicModels[id] ?? null);
    expect(resolved.cubeFaces.front[0]?.texture).toBe('fallback_face');
  });

  it('composites biome tinting, grass overlays, translucent slime/ice backings, and animation strips', () => {
    // 1. Plains biome tint multiplication on pure white grayscale pixel
    const white = makeSolidBuffer(16, 16, [255, 255, 255, 255]);
    const tintedTop = compositeResolvedFaceTexture(
      [{ texture: 'grass_block_top', tintColor: PLAINS_BIOME_TINT, rotation: 0 }],
      { grass_block_top: white },
      32,
      GENERIC_TRANSLUCENT_BACKING_RGB,
    );
    expect([tintedTop.data[0], tintedTop.data[1], tintedTop.data[2], tintedTop.data[3]]).toEqual([
      PLAINS_BIOME_TINT[0],
      PLAINS_BIOME_TINT[1],
      PLAINS_BIOME_TINT[2],
      255,
    ]);

    // 2. Grass side + tinted alpha overlay compositing (top half opaque white -> green, bottom half transparent -> dirt)
    const dirtSide = makeSolidBuffer(16, 16, [134, 96, 67, 255]);
    const overlayData = new Uint8ClampedArray(16 * 16 * 4);
    for (let r = 0; r < 16; r++) {
      for (let c = 0; c < 16; c++) {
        const idx = (r * 16 + c) * 4;
        if (r < 4) {
          overlayData[idx] = 255;
          overlayData[idx + 1] = 255;
          overlayData[idx + 2] = 255;
          overlayData[idx + 3] = 255;
        }
      }
    }
    const grassSide = compositeResolvedFaceTexture(
      [
        { texture: 'grass_block_side', tintColor: null, rotation: 0 },
        { texture: 'grass_block_side_overlay', tintColor: PLAINS_BIOME_TINT, rotation: 0 },
      ],
      {
        grass_block_side: dirtSide,
        grass_block_side_overlay: { width: 16, height: 16, data: overlayData },
      },
      32,
      GENERIC_TRANSLUCENT_BACKING_RGB,
    );
    // Top row is tinted green
    expect([grassSide.data[0], grassSide.data[1], grassSide.data[2], grassSide.data[3]]).toEqual([
      PLAINS_BIOME_TINT[0],
      PLAINS_BIOME_TINT[1],
      PLAINS_BIOME_TINT[2],
      255,
    ]);
    // Bottom row preserves opaque dirt
    const botIdx = (31 * 32 + 16) * 4;
    expect([
      grassSide.data[botIdx],
      grassSide.data[botIdx + 1],
      grassSide.data[botIdx + 2],
      grassSide.data[botIdx + 3],
    ]).toEqual([134, 96, 67, 255]);

    // 3. Slime translucent backing [88, 168, 68]
    const translucentPixel = makeSolidBuffer(16, 16, [120, 200, 100, 128]);
    const slimeOut = compositeResolvedFaceTexture(
      [{ texture: 'slime_block', tintColor: null, rotation: 0 }],
      { slime_block: translucentPixel },
      16,
      SLIME_BACKING_RGB,
    );
    expect(slimeOut.data[3]).toBe(255);
    expect(slimeOut.data[1]).toBeGreaterThan(170);

    // 4. Generic ice/glass transparent pixel backing [230, 238, 246]
    const transparentPixel = makeSolidBuffer(16, 16, [0, 0, 0, 0]);
    const iceOut = compositeResolvedFaceTexture(
      [{ texture: 'glass', tintColor: null, rotation: 0 }],
      { glass: transparentPixel },
      16,
      GENERIC_TRANSLUCENT_BACKING_RGB,
    );
    expect([iceOut.data[0], iceOut.data[1], iceOut.data[2], iceOut.data[3]]).toEqual([
      ...GENERIC_TRANSLUCENT_BACKING_RGB,
      255,
    ]);

    // 5. Vertical animated strip (16x64) crops cleanly to first 16x16 frame
    const stripData = new Uint8ClampedArray(16 * 64 * 4);
    for (let r = 0; r < 64; r++) {
      for (let c = 0; c < 16; c++) {
        const idx = (r * 16 + c) * 4;
        stripData[idx] = r < 16 ? 200 : 10;
        stripData[idx + 1] = 220;
        stripData[idx + 2] = 230;
        stripData[idx + 3] = 255;
      }
    }
    const cropped = normalizeMinecraftTextureFrame({ width: 16, height: 64, data: stripData });
    expect(cropped.width).toBe(16);
    expect(cropped.height).toBe(16);
    expect(cropped.data[(15 * 16 + 0) * 4]).toBe(200);
  });

  it('provides accurate version availability for all 12 featured blocks and cubic catalog filters', () => {
    expect(FEATURED_MINECRAFT_BLOCKS).toHaveLength(12);
    const byKey = new Map(FEATURED_MINECRAFT_BLOCKS.map((b) => [b.key, b]));

    expect(byKey.get('observer')?.models['1.21.4']).toBe('observer');
    expect(byKey.get('observer')?.models['1.12.2']).toBe('observer');
    expect(byKey.get('observer')?.models['1.8.9']).toBeNull();

    expect(byKey.get('bee_nest')?.models['1.21.4']).toBe('bee_nest_honey');
    expect(byKey.get('bee_nest')?.models['1.12.2']).toBeNull();
    expect(byKey.get('bee_nest')?.models['1.8.9']).toBeNull();

    expect(byKey.get('furnace_on')?.models['1.21.4']).toBe('furnace_on');
    expect(byKey.get('furnace_on')?.models['1.12.2']).toBe('lit_furnace');
    expect(byKey.get('jack_o_lantern')?.models['1.21.4']).toBe('jack_o_lantern');
    expect(byKey.get('jack_o_lantern')?.models['1.8.9']).toBe('lit_pumpkin');
    expect(byKey.get('enchanting_table')?.models['1.12.2']).toBe('enchanting_table_base');
    expect(byKey.get('slime_block')?.models['1.8.9']).toBe('slime');
    expect(byKey.get('diamond_ore')?.models['1.21.4']).toBe('diamond_ore');

    expect(formatMinecraftBlockName('jack_o_lantern')).toBe("Jack o'Lantern");
    expect(formatMinecraftBlockName('tnt')).toBe('TNT');

    // Biome green tint applies to grayscale leaves, but never pink/flowering cherry or azalea leaves
    expect(shouldApplyBiomeTint('acacia_leaves', 0)).toBe(true);
    expect(shouldApplyBiomeTint('oak_leaves')).toBe(true);
    expect(shouldApplyBiomeTint('cherry_leaves', 0)).toBe(false);
    expect(shouldApplyBiomeTint('azalea_leaves', 0)).toBe(false);

    // Catalog cubic filter keeps full blocks (including jack_o_lantern & sea_lantern) and rejects hollow/non-cubes
    expect(isCubicCatalogModel('jack_o_lantern', { parent: 'minecraft:block/orientable' })).toBe(true);
    expect(isCubicCatalogModel('sea_lantern', { parent: 'minecraft:block/cube_all' })).toBe(true);
    expect(isCubicCatalogModel('red_mushroom_block', { parent: 'minecraft:block/template_single_face' })).toBe(true);
    expect(isCubicCatalogModel('white_glazed_terracotta', { parent: 'minecraft:block/template_glazed_terracotta' })).toBe(true);
    expect(isCubicCatalogModel('enchanting_table', { parent: 'block/block', elements: [{ from: [0, 0, 0], to: [16, 12, 16] }] })).toBe(true);

    expect(isCubicCatalogModel('glass', { parent: 'minecraft:block/cube_all' })).toBe(false);
    expect(isCubicCatalogModel('red_stained_glass', { parent: 'minecraft:block/cube_all' })).toBe(false);
    expect(isCubicCatalogModel('white_stained_glass', { parent: 'minecraft:block/cube_all' })).toBe(false);
    expect(isCubicCatalogModel('beacon', { parent: 'minecraft:block/cube_all' })).toBe(false);
    expect(isCubicCatalogModel('spawner', { parent: 'minecraft:block/cube_all' })).toBe(false);
    expect(isCubicCatalogModel('mob_spawner', { parent: 'minecraft:block/cube_all' })).toBe(false);
    expect(isCubicCatalogModel('trial_spawner', { parent: 'minecraft:block/cube_all' })).toBe(false);
    expect(isCubicCatalogModel('vault', { parent: 'minecraft:block/template_vault' })).toBe(false);
    expect(isCubicCatalogModel('conduit', { parent: 'minecraft:block/cube_all' })).toBe(false);
    expect(isCubicCatalogModel('lantern', { parent: 'block/template_lantern' })).toBe(false);
    expect(isCubicCatalogModel('oak_stairs', { parent: 'minecraft:block/stairs' })).toBe(false);
    expect(isCubicCatalogModel('oak_slab', { parent: 'minecraft:block/slab' })).toBe(false);
    expect(isCubicCatalogModel('wheat_stage0', { parent: 'minecraft:block/crop' })).toBe(false);
    expect(isCubicCatalogModel('cube_all', { parent: 'minecraft:block/cube' })).toBe(false);
  });
});
