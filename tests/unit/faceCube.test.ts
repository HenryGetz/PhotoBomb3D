import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FACE_CUBE_PROMPT,
  FACE_CUBE_PROMPT_HELP,
} from '../../src/presets/faceCubePrompt.ts';
import {
  BUILTIN_PRESETS,
  SAMPLE_PRESET_GROUPS,
  getBuiltinPresetMeta,
} from '../../src/presets/proceduralPresets.ts';

describe('Face Cube preset & AI prompt', () => {
  it('bundles facecube-prompt.txt verbatim with no whitespace changes', () => {
    const source = fs.readFileSync(path.resolve(process.cwd(), 'facecube-prompt.txt'), 'utf8');
    expect(FACE_CUBE_PROMPT).toBe(source);
    expect(FACE_CUBE_PROMPT.length).toBeGreaterThan(1000);
    expect(FACE_CUBE_PROMPT_HELP).toBe(
      'Attach any portrait photo + paste this prompt into your AI image generator, then drop the 4:3 result above.',
    );
  });

  it('registers Trump Face Cube in the public Face Cubes group and ships its optimized asset', () => {
    expect(SAMPLE_PRESET_GROUPS.map((group) => [group.id, group.label])).toContainEqual([
      'faces',
      'Face Cubes',
    ]);
    const meta = getBuiltinPresetMeta('face_cube_trump');
    expect(meta).toMatchObject({
      id: 'face_cube_trump',
      label: 'Trump Face Cube',
      kind: 'cube',
      samplingMode: 'smooth',
      group: 'faces',
    });
    expect(BUILTIN_PRESETS.some((preset) => preset.id === 'face_cube_trump')).toBe(true);
    const assetPath = path.resolve(process.cwd(), 'public/presets/face-cube-trump.webp');
    expect(fs.existsSync(assetPath)).toBe(true);
    expect(fs.statSync(assetPath).size).toBeLessThan(800_000);
  });
});
