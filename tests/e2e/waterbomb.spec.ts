import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { expect, test, type Page } from '@playwright/test';

interface TestHooksState {
  foldT: number;
  isBaking: boolean;
  bakeCount: number;
  auditReport: { overallFrontCoveragePct: number; overallBackExposurePct: number };
  verificationReport: { meanSsim: number; allIdenticalOrientation: boolean } | null;
  hasBake: boolean;
  inflationMode: string;
  showSeamMap: boolean;
  blowholeFace: string;
  poleRollDeg: number;
  keepFrontSeamFree: boolean;
  selectedTargetFace: string | null;
  selectedPhysicalSlot: string | null;
  syncCompareCameras: boolean;
  activePreset: string;
  activeMinecraftBlock: {
    id: string;
    name: string;
    version: string;
    kind?: 'block' | 'head';
  } | null;
  samplingMode: 'pixel' | 'smooth';
  panoRot: { yawDeg: number; pitchDeg: number; rollDeg: number };
  panoResolution: string | null;
}

type WindowWithHooks = Window & {
  __waterbombTestHooks?: {
    getState: () => TestHooksState;
    setFoldT: (v: number) => void;
    selectPreset: (id: string) => Promise<void>;
    openMinecraftModal: () => void;
    setCameraSpherical: (a: number, e: number, r: number) => void;
    resetCamera: () => void;
    captureWebGLFaces: (n: number) => Record<string, Uint8ClampedArray>;
  };
};

async function loadInternalPreset(page: Page, presetId: string): Promise<void> {
  await page.evaluate(
    (id) => (window as unknown as WindowWithHooks).__waterbombTestHooks!.selectPreset(id),
    presetId,
  );
}

async function waitForInitialBake(page: Page): Promise<number> {
  await page.waitForFunction(() => {
    const st = (window as unknown as WindowWithHooks).__waterbombTestHooks?.getState();
    return !!st && st.hasBake && !st.isBaking;
  });
  await page.waitForFunction(() => {
    const st = (window as unknown as WindowWithHooks).__waterbombTestHooks?.getState();
    return !!st && Math.abs(st.foldT - 5) < 0.05;
  });
  await page.waitForTimeout(150);
  return page.evaluate(
    () => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState().bakeCount,
  );
}

async function waitNextBake(page: Page, prevCount: number): Promise<number> {
  await page.waitForFunction((target) => {
    const st = (window as unknown as WindowWithHooks).__waterbombTestHooks?.getState();
    return !!st && !st.isBaking && st.bakeCount > target;
  }, prevCount);
  await page.waitForTimeout(140);
  return page.evaluate(
    () => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState().bakeCount,
  );
}

async function waitForBakeSettled(page: Page, quietMs = 380, timeout = 25000): Promise<number> {
  const start = Date.now();
  let last = -1;
  let stableSince = Date.now();
  while (Date.now() - start < timeout) {
    const st = await page.evaluate(() => {
      const s = (window as unknown as WindowWithHooks).__waterbombTestHooks?.getState();
      return { isBaking: s?.isBaking ?? true, hasBake: s?.hasBake ?? false, bakeCount: s?.bakeCount ?? -1 };
    });
    if (!st.isBaking && st.hasBake) {
      if (st.bakeCount !== last) {
        last = st.bakeCount;
        stableSince = Date.now();
      } else if (Date.now() - stableSince >= quietMs) {
        return st.bakeCount;
      }
    } else {
      last = -1;
      stableSince = Date.now();
    }
    await page.waitForTimeout(80);
  }
  throw new Error('Timed out waiting for background bake to settle');
}

async function assertCraftControlsAndPalette(page: Page): Promise<void> {
  const report = await page.evaluate(() => {
    const orangeHits: string[] = [];
    const badCheckboxes: string[] = [];
    const badSliders: string[] = [];

    const hasOrange = (val: string) =>
      val.includes('249, 115, 22') || val.toLowerCase().includes('#f97316');

    document
      .querySelectorAll('button, .btn, .badge, .segmented-btn, .tab-btn, .fold-tick-btn, input, svg *')
      .forEach((el) => {
        const cs = getComputedStyle(el);
        for (const prop of ['backgroundColor', 'color', 'borderColor', 'fill', 'stroke'] as const) {
          if (hasOrange(cs[prop] ?? '')) {
            orangeHits.push(`${el.tagName}.${el.className}:${prop}=${cs[prop]}`);
          }
        }
      });

    document.querySelectorAll<HTMLInputElement>("input[type='checkbox']").forEach((cb, i) => {
      const cs = getComputedStyle(cb);
      const app = cs.appearance || cs.webkitAppearance;
      const bg = cs.backgroundColor;
      if (app !== 'none' || bg.includes('0, 122, 255') || bg.includes('59, 130, 246')) {
        badCheckboxes.push(`cb#${i}:app=${app},bg=${bg}`);
      }
    });

    document.querySelectorAll<HTMLInputElement>("input[type='range']").forEach((rng, i) => {
      const cs = getComputedStyle(rng);
      const app = cs.appearance || cs.webkitAppearance;
      if (app !== 'none') {
        badSliders.push(`range#${i}:app=${app}`);
      }
    });

    const exportBtn = document.querySelector<HTMLElement>('[data-testid="btn-export-pdf"]');
    const exportCs = exportBtn ? getComputedStyle(exportBtn) : null;

    const sectionTitles = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="guided-sidebar"] .section-title > span:first-child'),
    ).map((el) => ({
      text: el.textContent?.trim() ?? '',
      textTransform: getComputedStyle(el).textTransform,
    }));

    const actionButtons = Array.from(
      document.querySelectorAll<HTMLElement>('.face-action-bar .btn'),
    ).map((el) => {
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        text: el.textContent?.trim() ?? '',
        whiteSpace: cs.whiteSpace,
        height: rect.height,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      };
    });

    return {
      orangeHits,
      badCheckboxes,
      badSliders,
      exportBg: exportCs?.backgroundColor ?? '',
      exportColor: exportCs?.color ?? '',
      sectionTitles,
      actionButtons,
    };
  });

  expect(report.orangeHits).toEqual([]);
  expect(report.badCheckboxes).toEqual([]);
  expect(report.badSliders).toEqual([]);
  expect(report.exportBg).toBe('rgb(242, 239, 233)');
  expect(report.exportColor).toBe('rgb(18, 18, 20)');
  expect(report.sectionTitles.map((s) => s.text)).toEqual([
    'Artwork',
    'Orientation & mapping',
    'Print setup',
  ]);
  for (const title of report.sectionTitles) {
    expect(title.textTransform).toBe('none');
  }
  expect(report.actionButtons.length).toBe(3);
  for (const btn of report.actionButtons) {
    expect(btn.whiteSpace).toBe('nowrap');
    expect(btn.height).toBeLessThanOrEqual(32);
    expect(btn.scrollWidth).toBeLessThanOrEqual(btn.clientWidth + 1);
  }
}

async function computeWebGLFaceStats(page: Page, faceSize: number, centerMargin = 0) {
  return page.evaluate(
    ({ size, margin }) => {
      const faces = (window as unknown as WindowWithHooks).__waterbombTestHooks!.captureWebGLFaces(
        size,
      );
      const stats: Record<
        string,
        { nonBlackPct: number; meanR: number; meanG: number; meanB: number }
      > = {};
      for (const [k, buf] of Object.entries(faces)) {
        let nonBlack = 0;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let cnt = 0;
        for (let r = margin; r < size - margin; r++) {
          for (let c = margin; c < size - margin; c++) {
            const i = (r * size + c) * 4;
            const red = buf[i]!;
            const grn = buf[i + 1]!;
            const blu = buf[i + 2]!;
            if (red + grn + blu > 15) nonBlack++;
            rSum += red;
            gSum += grn;
            bSum += blu;
            cnt++;
          }
        }
        stats[k] = {
          nonBlackPct: (nonBlack / cnt) * 100,
          meanR: rSum / cnt,
          meanG: gSum / cnt,
          meanB: bSum / cnt,
        };
      }
      return stats;
    },
    { size: faceSize, margin: centerMargin },
  );
}

test.describe('Waterbomb WebGL Simulator & End-to-End Verification', () => {
  test('verifies Craft Redesign UI, seam-free defaults, MiniCubeNet + 3D face selection, Calibration Cube, References, Uploads, and PDF export', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');
    let bakeSeq = await waitForInitialBake(page);
    await page.waitForTimeout(180);
    await waitForInitialBake(page);
    bakeSeq = await page.evaluate(
      () => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState().bakeCount,
    );
    await page.screenshot({ path: 'output/e2e-craft-default.png' });

    // 1. Default Seam-Free Orientation & Craft Redesign DOM/CSS Verification
    const initState = await page.evaluate(() =>
      (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState(),
    );
    expect(initState.activePreset).toBe('planet_earth');
    expect(initState.samplingMode).toBe('smooth');
    expect(initState.panoResolution).toBe('1024x512');
    expect(initState.keepFrontSeamFree).toBe(true);
    expect(initState.blowholeFace).toBe('bottom');
    expect(initState.poleRollDeg).toBe(270);
    expect(initState.inflationMode).toBe('real_paper');
    expect(initState.showSeamMap).toBe(false);
    await expect(page.getByLabel('Load sample')).toHaveValue('planet_earth');

    // Startup default is the Earth globe; switch to the ? Block cube sample for face-mapping controls.
    await page.getByLabel('Load sample').selectOption('mario_question_block');
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.waitForTimeout(120);
    await expect(page.getByLabel('Keep front face seam-free')).toBeChecked();

    await expect(page.locator('.brand-title')).toHaveText('PhotoBomb3D');
    await expect(page).toHaveTitle('PhotoBomb3D');
    await expect(page.getByTestId('audit-badge')).toHaveCount(0);
    await expect(page.getByTestId('ssim-badge')).toHaveCount(0);
    await expect(page.getByTestId('btn-export-pdf')).toHaveClass(/btn-primary/);
    await expect(page.getByTestId('btn-play-fold')).not.toHaveClass(/btn-primary/);

    await assertCraftControlsAndPalette(page);

    const defaultBodyText = await page.locator('body').innerText();
    expect(defaultBodyText).not.toContain('SSIM');
    expect(defaultBodyText).not.toContain('Back Exposed');
    expect(defaultBodyText).not.toContain('s = L / 4');
    expect(defaultBodyText).not.toContain('s = L/4');
    expect(defaultBodyText).not.toContain('Closed Pole');
    expect(defaultBodyText).not.toContain('+Y');
    expect(defaultBodyText).not.toContain('-X');
    expect(defaultBodyText).not.toContain('1. ARTWORK');

    const sidebarFit = await page.getByTestId('guided-sidebar').evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(sidebarFit.scrollHeight).toBeLessThanOrEqual(sidebarFit.clientHeight + 2);

    // Check View options & Advanced Print sliders/checkboxes also use custom appearance
    await page.getByTestId('btn-view-options').click();
    await assertCraftControlsAndPalette(page);
    await page.getByTestId('btn-view-options').click();

    // 2. Plain-English fold caption shows teaching step while folding & stage buttons tween smoothly
    await page.getByTestId('stage-pockets').click();
    await expect(page.getByTestId('fold-caption')).toContainText('Step 4 of 6:');
    await page.waitForFunction(() => {
      const st = (window as unknown as WindowWithHooks).__waterbombTestHooks?.getState();
      return !!st && Math.abs(st.foldT - 3) < 0.05;
    });
    await page.getByTestId('stage-inflated').click();
    const midTweenT = await page.evaluate(async () => {
      await new Promise((resolve) => setTimeout(resolve, 140));
      return (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState().foldT;
    });
    expect(midTweenT).toBeGreaterThan(3.05);
    expect(midTweenT).toBeLessThan(4.95);
    await expect(page.getByTestId('fold-caption')).toHaveCount(0, { timeout: 3000 });
    await page.waitForFunction(() => {
      const st = (window as unknown as WindowWithHooks).__waterbombTestHooks?.getState();
      return !!st && Math.abs(st.foldT - 5) < 0.01;
    });

    // 3. Switch to Calibration Cube via Diagnostics & Verify telemetry + Seam-Free WebGL accuracy
    await page.getByTestId('btn-diagnostics-menu').click();
    await page.getByTestId('btn-load-calibration').click();
    bakeSeq = await waitNextBake(page, bakeSeq);

    await page.getByTestId('btn-diagnostics-menu').click();
    await expect(page.getByTestId('audit-badge')).toContainText('Front 100.0% · Back 0.00%');
    const auditBadgeBox = await page.getByTestId('audit-badge').boundingBox();
    expect(auditBadgeBox!.height).toBeLessThan(28);
    await expect(page.getByTestId('ssim-badge')).toBeVisible({ timeout: 20000 });
    const seamFreeSsimText = await page.getByTestId('ssim-badge').innerText();
    await page.getByTestId('btn-diagnostics-menu').click();
    expect(seamFreeSsimText).toContain('Orientation OK');
    const seamFreeSsimMatch = seamFreeSsimText.match(/SSIM\s+([\d.]+)%/);
    expect(seamFreeSsimMatch).not.toBeNull();
    expect(Number(seamFreeSsimMatch![1])).toBeGreaterThan(97);

    // Verify Seam-Free WebGL 6-face accuracy (Crisp cube with Front art on seamless Right slot)
    await page.getByTestId('btn-view-options').click();
    await page.getByRole('button', { name: 'Crisp cube', exact: true }).click();
    await page.getByTestId('btn-view-options').click();
    await page.waitForTimeout(140);

    const seamFreeCalStats = await computeWebGLFaceStats(page, 96, 0);
    for (const faceName of ['top', 'bottom', 'front', 'back', 'left', 'right']) {
      expect(seamFreeCalStats[faceName]!.nonBlackPct).toBeGreaterThan(99.5);
    }
    expect(seamFreeCalStats.top!.meanG).toBeGreaterThan(seamFreeCalStats.top!.meanR);
    expect(seamFreeCalStats.right!.meanR).toBeGreaterThan(seamFreeCalStats.right!.meanB);

    // 4. Interactive MiniCubeNet + .face-action-bar + Direct 3D Simulator Face Click
    await expect(page.getByTestId('mini-cube-net')).toBeVisible();
    for (const f of ['top', 'bottom', 'front', 'back', 'left', 'right']) {
      await expect(page.getByTestId(`mini-net-face-${f}`)).toBeVisible();
    }
    await expect(page.getByTestId('mini-net-face-front')).toHaveClass(/is-front/);

    await page.getByTestId('mini-net-face-top').click();
    await expect(page.getByTestId('mini-net-face-top')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('mini-net-face-top')).toHaveClass(/is-selected/);

    // Verify default MiniCubeNet role counts (3 clean, 2 pocket-seam, 1 blowhole) and zero standalone Flip
    expect(await page.locator('.mini-net-cell.is-clean').count()).toBe(3);
    expect(await page.locator('.mini-net-cell.has-seam').count()).toBe(2);
    expect(await page.locator('.mini-net-cell.has-blowhole').count()).toBe(1);
    await expect(page.getByTestId('guided-sidebar').getByRole('button', { name: 'Flip', exact: true })).toHaveCount(0);

    // Set front puts 'top' onto the primary front-viewing seamless surface
    await page.locator('.face-action-bar').getByRole('button', { name: 'Set front' }).click();
    bakeSeq = await waitNextBake(page, bakeSeq);
    await expect(page.getByTestId('mini-net-face-top')).toHaveClass(/is-front/);

    // Blowhole button moves blowhole onto selected face ('left')
    await page.getByTestId('mini-net-face-left').click();
    await page.locator('.face-action-bar').getByRole('button', { name: 'Blowhole' }).click();
    bakeSeq = await waitNextBake(page, bakeSeq);
    await expect(page.getByTestId('mini-net-face-left')).toHaveClass(/has-blowhole/);
    await expect(page.getByLabel('Blowhole placement')).toHaveValue('left');

    // Restore internal Dayton preset (resets transforms + seam-free front), then test 3D simulator click
    await loadInternalPreset(page, 'dayton_dodge');
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.getByTestId('btn-view-options').click();
    await page.getByRole('button', { name: 'Real paper', exact: true }).click();
    await page.getByTestId('btn-view-options').click();
    await page.waitForTimeout(150);

    const simCanvasBox = await page.locator('[data-testid="webgl-viewport"] canvas').boundingBox();
    expect(simCanvasBox).not.toBeNull();
    // Click physical front (+Z) face on 3D cube in simulator view (left-of-center at 3/4 view)
    await page.mouse.click(
      simCanvasBox!.x + simCanvasBox!.width * 0.42,
      simCanvasBox!.y + simCanvasBox!.height * 0.54,
    );
    await page.waitForTimeout(80);
    const afterSimLeftClick = await page.evaluate(() =>
      (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState(),
    );
    expect(afterSimLeftClick.selectedPhysicalSlot).toBe('front');
    expect(afterSimLeftClick.selectedTargetFace).not.toBe('front');
    await expect(
      page.getByTestId(`mini-net-face-${afterSimLeftClick.selectedTargetFace}`),
    ).toHaveAttribute('aria-pressed', 'true');

    // Click physical right (+X) face on 3D cube (holds target 'front' in seam-free mode) and hover it
    await page.mouse.click(
      simCanvasBox!.x + simCanvasBox!.width * 0.58,
      simCanvasBox!.y + simCanvasBox!.height * 0.54,
    );
    await page.mouse.move(
      simCanvasBox!.x + simCanvasBox!.width * 0.58,
      simCanvasBox!.y + simCanvasBox!.height * 0.54,
    );
    await page.waitForTimeout(120);
    const afterSimRightClick = await page.evaluate(() =>
      (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState(),
    );
    expect(afterSimRightClick.selectedPhysicalSlot).toBe('right');
    expect(afterSimRightClick.selectedTargetFace).toBe('front');
    await expect(page.getByTestId('mini-net-face-front')).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: 'output/e2e-craft-mini-net-mapping.png' });

    // 5. Standard Calibration Cube (Keep front face seam-free UNCHECKED): Crisp + Soft balloon WebGL 6-face accuracy
    await loadInternalPreset(page, 'calibration');
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.getByLabel('Keep front face seam-free').uncheck();
    bakeSeq = await waitNextBake(page, bakeSeq);

    const stdCalState = await page.evaluate(() =>
      (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState(),
    );
    expect(stdCalState.keepFrontSeamFree).toBe(false);
    expect(stdCalState.blowholeFace).toBe('bottom');
    expect(stdCalState.poleRollDeg).toBe(0);

    await page.getByTestId('btn-view-options').click();
    await page.getByRole('button', { name: 'Crisp cube', exact: true }).click();
    await page.getByTestId('btn-view-options').click();
    await page.waitForTimeout(120);

    const calWebGLStats = await computeWebGLFaceStats(page, 96, 0);
    for (const faceName of ['top', 'bottom', 'front', 'back', 'left', 'right']) {
      expect(calWebGLStats[faceName]!.nonBlackPct).toBeGreaterThan(99.5);
    }
    expect(calWebGLStats.top!.meanG).toBeGreaterThan(calWebGLStats.top!.meanR);
    expect(calWebGLStats.front!.meanR).toBeGreaterThan(calWebGLStats.front!.meanB);
    expect(calWebGLStats.right!.meanB).toBeGreaterThan(calWebGLStats.right!.meanR);

    await page.getByTestId('btn-diagnostics-menu').click();
    const stdSsimText = await page.getByTestId('ssim-badge').innerText();
    await page.getByTestId('btn-diagnostics-menu').click();
    expect(stdSsimText).toContain('Orientation OK');
    expect(Number(stdSsimText.match(/SSIM\s+([\d.]+)%/)![1])).toBeGreaterThan(97);

    // Soft balloon mode on Standard Calibration Cube
    await page.getByTestId('btn-view-options').click();
    await page.getByRole('button', { name: 'Soft balloon', exact: true }).click();
    await page.getByTestId('btn-view-options').click();
    await page.waitForTimeout(180);
    await page.screenshot({ path: 'output/e2e-balloon-cal.png' });

    const balloonWebGLStats = await computeWebGLFaceStats(page, 96, 12);
    for (const faceName of ['top', 'bottom', 'front', 'back', 'left', 'right']) {
      expect(balloonWebGLStats[faceName]!.nonBlackPct).toBeGreaterThan(99.0);
    }
    expect(balloonWebGLStats.top!.meanG).toBeGreaterThan(balloonWebGLStats.top!.meanR);
    expect(balloonWebGLStats.front!.meanR).toBeGreaterThan(balloonWebGLStats.front!.meanB);
    expect(balloonWebGLStats.right!.meanB).toBeGreaterThan(balloonWebGLStats.right!.meanR);

    // Side-by-side + Diff heatmap on Calibration Cube
    await page.getByTestId('btn-view-options').click();
    await page.getByRole('button', { name: 'Crisp cube', exact: true }).click();
    await page.getByRole('button', { name: 'Side-by-side', exact: true }).click();
    await page.waitForTimeout(220);
    await page.getByTestId('btn-view-options').click();
    await page.getByLabel('Diff heatmap').click();
    await page.getByTestId('btn-view-options').click();
    await page.waitForTimeout(220);
    await page.screenshot({ path: 'output/e2e-diff-heatmap.png' });
    await page.getByTestId('btn-view-options').click();
    await page.getByLabel('Diff heatmap').click();
    await page.getByTestId('btn-view-options').click();

    // 6. Reference PDFs in WebGL viewport
    await page.getByRole('button', { name: '3D Cube' }).click();
    await loadInternalPreset(page, 'ref_luhman16b');
    bakeSeq = await waitNextBake(page, bakeSeq);
    const luhmanWhitePct = await page.evaluate(() => {
      const faces = (window as unknown as WindowWithHooks).__waterbombTestHooks!.captureWebGLFaces(96);
      let white = 0;
      let total = 0;
      for (const buf of Object.values(faces)) {
        for (let i = 0; i < buf.length; i += 4) {
          total++;
          if (buf[i]! > 245 && buf[i + 1]! > 245 && buf[i + 2]! > 245) white++;
        }
      }
      return (white / total) * 100;
    });
    expect(luhmanWhitePct).toBeLessThan(1.5);

    await loadInternalPreset(page, 'ref_minerboxes');
    bakeSeq = await waitNextBake(page, bakeSeq);
    const minerStats = await page.evaluate(() => {
      const faces = (window as unknown as WindowWithHooks).__waterbombTestHooks!.captureWebGLFaces(96);
      let topGreen = 0;
      const top = faces.top!;
      for (let i = 0; i < top.length; i += 4) {
        if (top[i + 1]! > top[i]! + 15 && top[i + 1]! > top[i + 2]! + 15) topGreen++;
      }
      return { topGreenPct: (topGreen / (96 * 96)) * 100 };
    });
    expect(minerStats.topGreenPct).toBeGreaterThan(93);

    // 7. Auto-detection: 2:1 panorama upload AND fresh Cross-Net upload (resets seam-free ON)
    const panoBuffer = await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 32;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(0, 0, 64, 16);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(0, 16, 64, 16);
      const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/png'));
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    await page.getByTestId('artwork-file-input').setInputFiles({
      name: 'test-equirect-2to1.png',
      mimeType: 'image/png',
      buffer: Buffer.from(panoBuffer),
    });
    bakeSeq = await waitNextBake(page, bakeSeq);
    await expect(page.getByTestId('artwork-dropzone')).toContainText('test-equirect-2to1.png');
    await expect(page.getByText('360° sphere')).toBeVisible();

    const crossNetBuffer = await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 96;
      c.height = 72;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#c84b31';
      ctx.fillRect(0, 0, 96, 72);
      ctx.fillStyle = '#2d4263';
      ctx.fillRect(24, 24, 24, 24);
      const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/png'));
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    await page.getByTestId('artwork-file-input').setInputFiles({
      name: 'test-cross-net.png',
      mimeType: 'image/png',
      buffer: Buffer.from(crossNetBuffer),
    });
    bakeSeq = await waitNextBake(page, bakeSeq);
    await expect(page.getByTestId('artwork-dropzone')).toContainText('test-cross-net.png');
    await expect(page.getByLabel('Keep front face seam-free')).toBeChecked();
    const afterCrossDropState = await page.evaluate(() =>
      (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState(),
    );
    expect(afterCrossDropState.keepFrontSeamFree).toBe(true);
    expect(afterCrossDropState.blowholeFace).toBe('bottom');
    expect(afterCrossDropState.poleRollDeg).toBe(270);

    // 7b. Global drag-drop anywhere (topbar) and clipboard image paste anywhere
    await page.evaluate((bytes) => {
      const file = new File([new Uint8Array(bytes)], 'topbar-drop-pano.png', {
        type: 'image/png',
      });
      const dt = new DataTransfer();
      dt.items.add(file);
      const target = document.querySelector('.topbar')!;
      target.dispatchEvent(
        new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }),
      );
      target.dispatchEvent(
        new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }),
      );
      target.dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }),
      );
    }, panoBuffer);
    bakeSeq = await waitNextBake(page, bakeSeq);
    await expect(page.getByTestId('artwork-dropzone')).toContainText('topbar-drop-pano.png');
    await expect(page.getByText('360° sphere')).toBeVisible();

    await page.evaluate((bytes) => {
      const file = new File([new Uint8Array(bytes)], 'clipboard-cross-net.png', {
        type: 'image/png',
      });
      const dt = new DataTransfer();
      dt.items.add(file);
      const target = document.querySelector('.topbar')!;
      const event = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: dt });
      target.dispatchEvent(event);
    }, crossNetBuffer);
    bakeSeq = await waitNextBake(page, bakeSeq);
    await expect(page.getByTestId('artwork-dropzone')).toContainText('clipboard-cross-net.png');
    await expect(page.getByLabel('Keep front face seam-free')).toBeChecked();

    // 8. Check Adjust input layout tabs & restore Calibration/Dayton
    await page.getByRole('button', { name: 'Adjust input layout' }).click();
    await page.getByRole('button', { name: 'Cross net', exact: true }).click();
    await expect(page.getByText('Grid scale')).toBeVisible();
    await page.getByRole('button', { name: '6 faces', exact: true }).click();
    await expect(page.locator('.face-slot-header').first()).toBeVisible();
    await page.getByRole('button', { name: '360° map', exact: true }).click();
    await expect(page.getByText('YAW')).toBeVisible();
    await page.getByRole('button', { name: 'Adjust input layout' }).click();

    // 9. Print Sheet (2D) clean paper preview + Diagnostics Inspector + Calibration & Main PDF Download
    await loadInternalPreset(page, 'dayton_dodge');
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.getByRole('button', { name: 'Print Sheet (2D)' }).click();
    await page.waitForTimeout(220);
    await expect(page.getByText('Flat-sheet inspector')).toHaveCount(0);
    await expect(page.getByText('Seam & UV region key')).toHaveCount(0);
    await page.getByTestId('btn-diagnostics-menu').click();
    await page.getByTestId('toggle-sheet-inspect').click();
    await page.getByTestId('btn-diagnostics-menu').click();
    await expect(page.getByText('Flat-sheet inspector')).toBeVisible();
    await page.getByTestId('btn-diagnostics-menu').click();
    await page.getByTestId('toggle-sheet-inspect').click();
    await page.getByTestId('btn-diagnostics-menu').click();

    await page.getByRole('button', { name: '3D Cube' }).click();
    await page.waitForTimeout(200);

    const calDownloadPromise = page.waitForEvent('download');
    await page.getByTestId('btn-diagnostics-menu').click();
    await page.getByTestId('btn-print-calibration').click();
    const calDownload = await calDownloadPromise;
    expect(calDownload.suggestedFilename()).toContain('photobomb3d-calibration-cube');
    await expect(page.getByTestId('btn-export-pdf')).toBeEnabled({ timeout: 20000 });

    const mainPdfPromise = page.waitForEvent('download');
    await page.getByTestId('btn-export-pdf').click();
    const mainPdf = await mainPdfPromise;
    expect(mainPdf.suggestedFilename()).toMatch(/^photobomb3d-letter-\d+dpi\.pdf$/);

    expect(errors).toEqual([]);
  });

  test('renders Dayton Real paper fold keyframes (0.0..1.0), Side-by-side mapping, Spin/Rotate, and 2D Seam Inspector', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');
    let bakeSeq = await waitForInitialBake(page);

    // Startup defaults to the Earth globe; switch to a cube sample to expose face-mapping controls.
    await page.getByLabel('Load sample').selectOption('mario_question_block');
    bakeSeq = await waitNextBake(page, bakeSeq);

    // Uncheck first so we verify switching to dayton_dodge automatically restores seam-free default
    await page.getByLabel('Keep front face seam-free').uncheck();
    bakeSeq = await waitNextBake(page, bakeSeq);

    await loadInternalPreset(page, 'dayton_dodge');
    bakeSeq = await waitNextBake(page, bakeSeq);

    await expect(page.getByLabel('Keep front face seam-free')).toBeChecked();
    const daytonState = await page.evaluate(() =>
      (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState(),
    );
    expect(daytonState.keepFrontSeamFree).toBe(true);
    expect(daytonState.blowholeFace).toBe('bottom');
    expect(daytonState.poleRollDeg).toBe(270);
    expect(daytonState.inflationMode).toBe('real_paper');
    expect(daytonState.showSeamMap).toBe(false);

    await page.getByTestId('btn-diagnostics-menu').click();
    await expect(page.getByTestId('ssim-badge')).toContainText('Orientation OK');
    await page.getByTestId('btn-diagnostics-menu').click();

    // 1. Capture Dayton Real paper fold keyframes + dense late-stage Step 5 & 5->6 frames
    const keyframes: ReadonlyArray<readonly [string, number, string]> = [
      ['p000', 0.0, 'output/e2e-fold-p000.png'],
      ['p018', 0.9, 'output/e2e-fold-p018.png'],
      ['p032', 1.6, 'output/e2e-fold-p032.png'],
      ['p050', 2.5, 'output/e2e-fold-p050.png'],
      ['p065', 3.25, 'output/e2e-late-p065.png'],
      ['p070', 3.5, 'output/e2e-late-p070.png'],
      ['p072', 3.6, 'output/e2e-fold-p072.png'],
      ['p075', 3.75, 'output/e2e-late-p075.png'],
      ['p080', 4.0, 'output/e2e-late-p080.png'],
      ['p084', 4.2, 'output/e2e-late-p084.png'],
      ['p088', 4.4, 'output/e2e-fold-p088.png'],
      ['p092', 4.6, 'output/e2e-late-p092.png'],
      ['p096', 4.8, 'output/e2e-late-p096.png'],
      ['p100', 5.0, 'output/e2e-fold-p100.png'],
    ];
    for (const [, tVal, outPath] of keyframes) {
      await page.evaluate((t) => {
        (window as unknown as WindowWithHooks).__waterbombTestHooks!.setFoldT(t);
      }, tVal);
      await page.waitForTimeout(130);
      await page.screenshot({ path: outPath });
    }

    // Check underside / blowhole cut-paper view
    await page.evaluate(() => {
      (window as unknown as WindowWithHooks).__waterbombTestHooks!.setCameraSpherical(26, -34, 0.72);
    });
    await page.waitForTimeout(140);
    await page.screenshot({ path: 'output/render-real-blowhole.png' });

    // Restore default 3/4 view & verify Technical placement table ('Standard', '↑ Up', 'Seamless wall')
    await page.evaluate(() => {
      (window as unknown as WindowWithHooks).__waterbombTestHooks!.resetCamera();
    });
    await page.getByTestId('btn-diagnostics-menu').click();
    await page.getByRole('button', { name: 'Technical placement table' }).click();
    await page.getByRole('button', { name: 'Standard', exact: true }).click();
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.getByRole('button', { name: '↑ Up' }).click();
    bakeSeq = await waitNextBake(page, bakeSeq);
    await expect(page.getByTestId('ssim-badge')).toContainText('Orientation OK');
    const tiltedState = await page.evaluate(() =>
      (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState(),
    );
    expect(tiltedState.blowholeFace).toBe('back');
    await page.getByRole('button', { name: 'Seamless wall', exact: true }).click();
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.getByTestId('btn-diagnostics-menu').click();

    // 2. Side-by-side Map (via View options): click UV face on Left Cube canvas -> click Paper Spot on Right Origami canvas -> rotate
    await page.getByLabel('Keep front face seam-free').uncheck();
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.getByTestId('btn-view-options').click();
    await page.getByRole('button', { name: 'Side-by-side', exact: true }).click();
    await page.waitForTimeout(240);
    await expect(page.getByTestId('compare-mapper-hud')).toBeVisible();

    const canvasBox = await page.locator('[data-testid="webgl-viewport"] canvas').boundingBox();
    expect(canvasBox).not.toBeNull();
    // Click FRONT (+Z face on Left Source UV Cube: x ~ 18% width, y ~ 54% height)
    await page.mouse.click(canvasBox!.x + canvasBox!.width * 0.18, canvasBox!.y + canvasBox!.height * 0.54);
    await page.waitForTimeout(100);
    // Click Side Wall R (+X face on Right Folded Origami ear center: x ~ 84% width, y ~ 54% height)
    await page.mouse.click(canvasBox!.x + canvasBox!.width * 0.84, canvasBox!.y + canvasBox!.height * 0.54);
    bakeSeq = await waitNextBake(page, bakeSeq);

    const afterPairState = await page.evaluate(() =>
      (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState(),
    );
    expect(afterPairState.selectedTargetFace).toBe('front');
    expect(afterPairState.blowholeFace).toBe('bottom');
    expect(afterPairState.poleRollDeg).toBe(270);
    await page.screenshot({ path: 'output/e2e-craft-compare.png' });

    await page.getByTestId('btn-diagnostics-menu').click();
    await expect(page.getByTestId('ssim-badge')).toContainText('Orientation OK');
    await page.getByTestId('btn-diagnostics-menu').click();

    // Spin cube 90° around pinned paper spot + Rotate art 90°
    await page.getByRole('button', { name: 'Spin cube 90°' }).click();
    bakeSeq = await waitNextBake(page, bakeSeq);
    await expect(page.getByTestId('compare-mapper-hud')).toContainText('90° CW');

    await page.getByRole('button', { name: 'Rotate art 90°' }).click();
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.getByTestId('btn-diagnostics-menu').click();
    await expect(page.getByTestId('ssim-badge')).toContainText('Orientation OK');
    await page.getByTestId('btn-diagnostics-menu').click();

    // Restore upright Seamless wall & enable Highlight seam slits for 2D inspector screenshot
    await page.getByTestId('btn-diagnostics-menu').click();
    const tableBtn = page.getByRole('button', { name: 'Technical placement table' });
    if ((await tableBtn.getAttribute('aria-expanded')) !== 'true') {
      await tableBtn.click();
    }
    await page.getByRole('button', { name: 'Standard', exact: true }).click();
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.getByRole('button', { name: 'Seamless wall', exact: true }).click();
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.getByTestId('btn-diagnostics-menu').click();

    await page.getByTestId('btn-view-options').click();
    await page.getByLabel('Highlight seam slits').click();
    await page.getByTestId('btn-view-options').click();

    // 3. Clean 2D Print Sheet Preview (no Inspector by default), toggle Inspect via Diagnostics
    await page.getByRole('button', { name: 'Print Sheet (2D)' }).click();
    await page.waitForTimeout(240);
    await expect(page.getByText('Physical paper placement')).toHaveCount(0);
    await expect(page.locator('.sheet-floating-pill')).toContainText(/US Letter.*300 DPI/);
    await page.getByTestId('btn-diagnostics-menu').click();
    await page.getByTestId('toggle-sheet-inspect').click();
    await page.getByTestId('btn-diagnostics-menu').click();
    await expect(page.getByText('Physical paper placement')).toBeVisible();
    await page.screenshot({ path: 'output/e2e-craft-sheet.png' });
    await page.getByTestId('btn-diagnostics-menu').click();
    await page.getByTestId('toggle-sheet-inspect').click();
    await page.getByTestId('btn-diagnostics-menu').click();

    // Verify 3D WebGL persistence after switching back from Print Sheet (2D)
    await page.getByRole('button', { name: '3D Cube' }).click();
    await page.waitForTimeout(220);
    const postSwitchStats = await computeWebGLFaceStats(page, 64, 0);
    expect(postSwitchStats.top!.nonBlackPct).toBeGreaterThan(99.5);

    expect(errors).toEqual([]);
  });

  test('verifies Whole-Cube rigid Rotate 90°, Guided 2-Click Picker, and 2D sheet sync', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');
    let bakeSeq = await waitForInitialBake(page);

    // Startup defaults to the Earth globe; switch to a cube sample to expose cube-face orientation controls.
    await page.getByLabel('Load sample').selectOption('mario_question_block');
    bakeSeq = await waitNextBake(page, bakeSeq);

    // Whole-cube rigid Rotate 90° cycles all 6 faces together in SO(3) while preserving seam-free alignment & SSIM
    await page.getByTestId('mini-net-face-front').click();
    const rotCycleExpected: ReadonlyArray<{ blowhole: string; roll: number }> = [
      { blowhole: 'right', roll: 270 },
      { blowhole: 'top', roll: 90 },
      { blowhole: 'left', roll: 270 },
      { blowhole: 'bottom', roll: 270 },
    ];
    for (const exp of rotCycleExpected) {
      await page.locator('.face-action-bar').getByRole('button', { name: 'Rotate 90°' }).click();
      bakeSeq = await waitNextBake(page, bakeSeq);
      const st = await page.evaluate(() =>
        (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState(),
      );
      expect(st.blowholeFace).toBe(exp.blowhole);
      expect(st.poleRollDeg).toBe(exp.roll);
      expect(st.keepFrontSeamFree).toBe(true);
    }

    await page.getByTestId('btn-diagnostics-menu').click();
    await expect(page.getByTestId('ssim-badge')).toContainText('Orientation OK');
    const postCycleSsimText = await page.getByTestId('ssim-badge').innerText();
    await page.getByTestId('btn-diagnostics-menu').click();
    expect(Number(postCycleSsimText.match(/SSIM\s+([\d.]+)%/)![1])).toBeGreaterThan(96);

    // Guided 2-Click Picker (Pick Blowhole -> Pick Seam-Free Front) updates 3D cube & Print Sheet together
    await page.getByTestId('btn-pick-faces').click();
    await expect(page.getByTestId('guided-map-hud')).toContainText('Step 1 of 2');
    await page.getByTestId('mini-net-face-bottom').click();
    await expect(page.getByTestId('guided-map-hud')).toContainText('Step 2 of 2');
    await expect(page.getByTestId('mini-net-face-bottom')).toBeDisabled();
    await expect(page.getByTestId('mini-net-face-top')).toBeDisabled();
    await expect(page.getByTestId('mini-net-face-left')).toBeEnabled();
    await page.getByTestId('mini-net-face-left').hover();
    await page.waitForTimeout(80);
    expect(await page.locator('.mini-net-cell.is-clean').count()).toBe(3);
    expect(await page.locator('.mini-net-cell.has-seam').count()).toBe(2);
    await page.getByTestId('mini-net-face-left').click();
    bakeSeq = await waitNextBake(page, bakeSeq);
    await expect(page.getByTestId('guided-map-hud')).toHaveCount(0);
    await expect(page.getByTestId('mini-net-face-left')).toHaveClass(/is-front/);

    await page.getByRole('button', { name: 'Print Sheet (2D)' }).click();
    await expect(page.getByText('Physical paper placement')).toHaveCount(0);
    await page.getByTestId('btn-diagnostics-menu').click();
    await page.getByTestId('toggle-sheet-inspect').click();
    await page.getByTestId('btn-diagnostics-menu').click();
    await expect(page.getByText('Physical paper placement')).toBeVisible();
    await expect(page.getByText(/Side Wall R .*LEFT/i)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('verifies curated Sample presets, brick & offline Technoblade, clean 2D paper preview, Minecraft Block Selector, and crisp pixel PDF export', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');
    let bakeSeq = await waitForInitialBake(page);

    // 1. Startup default is the bundled Earth globe (smooth 360° map); Sample dropdown exposes exactly 11 curated presets.
    let st = await page.evaluate(() => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState());
    expect(st.activePreset).toBe('planet_earth');
    expect(st.samplingMode).toBe('smooth');
    expect(st.panoResolution).toBe('1024x512');
    expect(st.panoRot).toEqual({ yawDeg: -90, pitchDeg: 0, rollDeg: 0 });
    const sampleOptions = await page.getByLabel('Load sample').evaluate((el) => {
      const select = el as HTMLSelectElement;
      return {
        value: select.value,
        groups: Array.from(select.querySelectorAll('optgroup')).map((group) => ({
          label: group.label,
          values: Array.from(group.querySelectorAll('option')).map((option) => option.value),
        })),
        allValues: Array.from(select.options).map((option) => option.value),
      };
    });
    expect(sampleOptions.value).toBe('planet_earth');
    expect(sampleOptions.groups.map((g) => g.label)).toEqual([
      'Arcade & Classic',
      'Minecraft',
      'Pocket Planets',
      'Face Cubes',
    ]);
    expect(sampleOptions.groups.map((g) => g.values.length)).toEqual([3, 3, 4, 1]);
    expect(sampleOptions.allValues).toHaveLength(11);
    expect(sampleOptions.groups.find((g) => g.label === 'Face Cubes')!.values).toEqual([
      'face_cube_trump',
    ]);
    for (const removed of [
      'dayton_dodge',
      'graticule_globe',
      'ref_luhman16b',
      'ref_minerboxes',
      'calibration',
    ]) {
      expect(sampleOptions.allValues).not.toContain(removed);
    }
    await page.screenshot({ path: 'output/e2e-default-earth.png' });

    // 1a. Super Mario ? Block still loads instantly as crisp pixel art.
    await page.getByLabel('Load sample').selectOption('mario_question_block');
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.waitForTimeout(120);
    st = await page.evaluate(() => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState());
    expect(st.activePreset).toBe('mario_question_block');
    expect(st.samplingMode).toBe('pixel');
    await page.screenshot({ path: 'output/e2e-mario-qblock.png' });

    // 1b. New Super Mario Brick Block (pixel mode, terracotta masonry tile)
    await page.getByLabel('Load sample').selectOption('mario_brick_block');
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.waitForTimeout(120);
    st = await page.evaluate(() => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState());
    expect(st.activePreset).toBe('mario_brick_block');
    expect(st.samplingMode).toBe('pixel');
    const brickStats = await computeWebGLFaceStats(page, 48, 4);
    expect(brickStats.front!.meanR).toBeGreaterThan(brickStats.front!.meanB + 30);
    await page.screenshot({ path: 'output/e2e-mario-brick.png' });

    // 1c. New Technoblade's Head (bundled 64x64 skin + hat overlay) loads offline with zero network wait.
    const preTechnoBakeSeq = bakeSeq;
    await page.context().setOffline(true);
    await page.getByLabel('Load sample').selectOption('technoblade_head');
    await page.waitForFunction(
      (prev) => {
        const s2 = (window as unknown as WindowWithHooks).__waterbombTestHooks?.getState();
        return (
          !!s2 &&
          s2.activePreset === 'technoblade_head' &&
          s2.bakeCount > prev &&
          !s2.isBaking &&
          s2.hasBake
        );
      },
      preTechnoBakeSeq,
      { timeout: 15000 },
    );
    st = await page.evaluate(() => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState());
    expect(st.activePreset).toBe('technoblade_head');
    expect(st.samplingMode).toBe('pixel');
    const technoStats = await computeWebGLFaceStats(page, 48, 4);
    expect(technoStats.front!.nonBlackPct).toBeGreaterThan(95);
    await page.screenshot({ path: 'output/e2e-technoblade-offline.png' });
    await page.context().setOffline(false);
    bakeSeq = await page.evaluate(
      () => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState().bakeCount,
    );

    // 1d. Trump Face Cube (bundled 4:3 cross-net photo, seam-free front, local prompt copy).
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const faceCubeResponse = page.waitForResponse(
      (res) => res.url().includes('/presets/face-cube-trump.jpg') && res.status() === 200,
    );
    await page.getByLabel('Load sample').selectOption('face_cube_trump');
    await faceCubeResponse;
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.waitForTimeout(180);
    st = await page.evaluate(() => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState());
    expect(st.activePreset).toBe('face_cube_trump');
    expect(st.samplingMode).toBe('smooth');
    expect(st.blowholeFace).toBe('bottom');
    expect(st.poleRollDeg).toBe(270);
    expect(st.keepFrontSeamFree).toBe(true);
    await expect(page.getByLabel('Keep front face seam-free')).toBeChecked();
    const faceCubeStats = await computeWebGLFaceStats(page, 64, 4);
    expect(faceCubeStats.front!.nonBlackPct).toBeGreaterThan(90);
    await page.screenshot({ path: 'output/e2e-face-cube-3d.png' });

    // Copy AI Face Cube prompt: verbatim file contents + 2.5s copied feedback.
    const copyPromptButton = page.getByTestId('btn-copy-facecube-prompt');
    await expect(copyPromptButton).toContainText('Make your own face cube (Copy AI prompt)');
    await page.getByTestId('btn-facecube-prompt-help').click();
    await expect(page.getByTestId('facecube-prompt-help')).toHaveText(
      'Attach any portrait photo + paste this prompt into your AI image generator, then drop the 4:3 result above.',
    );
    await page.getByTestId('btn-facecube-prompt-help').click();
    await copyPromptButton.click();
    await expect(copyPromptButton).toContainText('Copied! Paste with any photo');
    const copiedPrompt = await page.evaluate(() => navigator.clipboard.readText());
    expect(copiedPrompt).toBe(fs.readFileSync('facecube-prompt.txt', 'utf8'));
    await page.screenshot({ path: 'output/e2e-face-cube-copied.png' });

    // 2D Print Sheet preview for the face cube.
    await page.getByRole('button', { name: 'Print Sheet (2D)' }).click();
    await page.waitForTimeout(240);
    await expect(page.locator('.sheet-paper-page')).toBeVisible();
    await page.screenshot({ path: 'output/e2e-face-cube-2d.png' });
    await page.getByRole('button', { name: '3D Cube', exact: true }).click();
    await page.waitForTimeout(140);

    await page.getByLabel('Load sample').selectOption('minecraft_grass_block');
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.waitForTimeout(250);
    await waitForInitialBake(page);
    bakeSeq = await page.evaluate(
      () => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState().bakeCount,
    );
    const grassStats = await computeWebGLFaceStats(page, 64, 4);
    expect(grassStats.top!.meanG).toBeGreaterThan(grassStats.top!.meanR + 15);
    expect(grassStats.top!.meanG).toBeGreaterThan(grassStats.top!.meanB + 15);

    await page.getByLabel('Load sample').selectOption('classic_d6_die');
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.waitForTimeout(120);
    st = await page.evaluate(() => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState());
    expect(st.activePreset).toBe('classic_d6_die');
    expect(st.samplingMode).toBe('smooth');
    await page.screenshot({ path: 'output/e2e-d6-die.png' });

    // 2. Crisp pixel-art 2D Print Sheet preview (true-to-paper, zero inspector clutter, Front/Back Guide + Zoom)
    await page.getByLabel('Load sample').selectOption('minecraft_crafting_table');
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.waitForTimeout(300);
    await waitForInitialBake(page);
    bakeSeq = await page.evaluate(
      () => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState().bakeCount,
    );
    await page.getByRole('button', { name: 'Print Sheet (2D)' }).click();
    await page.waitForTimeout(220);
    await expect(page.getByText('Flat-sheet inspector')).toHaveCount(0);
    await expect(page.getByText('Seam & UV region key')).toHaveCount(0);
    await expect(page.locator('.sheet-floating-pill')).toContainText(/US Letter.*print.*cube.*300 DPI/);
    // Default 1-page clean sheet: pure artwork + exterior crop marks, no fold lines, duplex pill, or footer.
    await expect(page.getByLabel('Print fold lines')).not.toBeChecked();
    await expect(page.getByTestId('sheet-side-back')).toHaveCount(0);
    await expect(page.getByTestId('sheet-micro-label')).toHaveCount(0);
    await page.screenshot({ path: 'output/e2e-desktop-2d.png' });

    // Duplex is strictly opt-in under Advanced print settings.
    await page.getByTestId('btn-advanced-print').click();
    await page.getByTestId('toggle-duplex-guide').check();
    await page.waitForTimeout(140);
    await expect(page.getByRole('button', { name: 'Back Guide', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back Guide', exact: true }).click();
    await page.waitForTimeout(140);
    await expect(page.getByText('DUPLEX BACK-SIDE FOLD GUIDE')).toBeVisible();
    await page.screenshot({ path: 'output/e2e-desktop-2d-duplex.png' });
    await page.getByRole('button', { name: 'Front', exact: true }).click();
    await page.getByTestId('toggle-duplex-guide').uncheck();
    await page.waitForTimeout(120);
    await expect(page.getByTestId('sheet-side-back')).toHaveCount(0);
    // Optional micro-label renders a single understated line only when enabled.
    await page.getByTestId('toggle-margin-label').check();
    await page.waitForTimeout(100);
    await expect(page.getByTestId('sheet-micro-label')).toContainText('PhotoBomb3D · Crafting Table');
    await page.getByTestId('toggle-margin-label').uncheck();
    await page.getByTestId('btn-advanced-print').click();
    await page.getByRole('button', { name: '3D Cube', exact: true }).click();

    // 3. Minecraft Version & Block Selector modal (12 Featured Blocks, hidden Featured on search, command_block sprite crop, leaf tint)
    await page.getByTestId('btn-browse-minecraft').click();
    await expect(page.getByTestId('mc-featured-grid')).toBeVisible();
    await expect(page.getByTestId('mc-featured-grid').locator('button')).toHaveCount(12);
    await page.waitForTimeout(350);
    await page.screenshot({ path: 'output/e2e-minecraft-modal.png' });

    await page.getByTestId('mc-version-1.12.2').click();
    await page.waitForTimeout(160);
    await page.getByTestId('mc-block-search').fill('tnt');
    await page.waitForTimeout(120);
    await expect(page.getByTestId('mc-featured-grid')).toHaveCount(0);
    await page.getByTestId('mc-block-tnt').click();
    await expect(page.getByRole('dialog', { name: 'Minecraft Blocks & Heads' })).toHaveCount(0, {
      timeout: 25000,
    });
    await page.waitForFunction(() => {
      const st2 = (window as unknown as WindowWithHooks).__waterbombTestHooks?.getState();
      return !!st2 && st2.activeMinecraftBlock?.id === 'tnt';
    });
    bakeSeq = await waitNextBake(page, bakeSeq);
    st = await page.evaluate(() => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState());
    expect(st.activeMinecraftBlock?.id).toBe('tnt');
    expect(st.activeMinecraftBlock?.version).toBe('1.12.2');
    expect(st.samplingMode).toBe('pixel');
    await page.screenshot({ path: 'output/e2e-minecraft-3d.png' });

    // Also test command_block vertical strip sprite cropping & acacia_leaves green foliage tint on 1.21.4
    await page.getByTestId('btn-browse-minecraft').click();
    await page.getByTestId('mc-version-1.21.4').click();
    await page.waitForTimeout(160);
    await page.getByTestId('mc-block-search').fill('command');
    await page.waitForTimeout(140);
    await expect(page.getByTestId('mc-featured-grid')).toHaveCount(0);
    const commandTile = page.getByTestId('mc-block-command_block');
    await expect(commandTile.locator('.mc-tile-id')).toBeHidden();
    await commandTile.hover();
    await expect(commandTile.locator('.mc-tile-id')).toBeVisible();
    await expect(commandTile).toHaveAttribute('title', /command_block/);
    await expect(page.getByTestId('mc-block-beacon')).toHaveCount(0);
    await page.screenshot({ path: 'output/e2e-minecraft-command-search.png' });
    await page.getByTestId('mc-block-command_block').click();
    await expect(page.getByRole('dialog', { name: 'Minecraft Blocks & Heads' })).toHaveCount(0, {
      timeout: 25000,
    });
    await page.waitForFunction(() => {
      const st2 = (window as unknown as WindowWithHooks).__waterbombTestHooks?.getState();
      return !!st2 && st2.activeMinecraftBlock?.id === 'command_block';
    });
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.screenshot({ path: 'output/e2e-command-block-3d.png' });

    // Search "glass" and verify hollow glass / stained glass blocks are excluded from the cubic catalog.
    await page.getByTestId('btn-browse-minecraft').click();
    await page.getByTestId('mc-block-search').fill('glass');
    await page.waitForTimeout(180);
    await expect(page.getByTestId('mc-block-glass')).toHaveCount(0);
    await expect(page.getByTestId('mc-block-red_stained_glass')).toHaveCount(0);

    // Search "leaves" and verify grayscale foliage thumbnails are biome-tinted green while cherry stays pink/raw.
    await page.getByTestId('mc-block-search').fill('leaves');
    await expect(page.getByTestId('mc-block-oak_leaves')).toBeVisible({ timeout: 25000 });
    for (const leafId of [
      'oak_leaves',
      'acacia_leaves',
      'birch_leaves',
      'dark_oak_leaves',
      'jungle_leaves',
      'mangrove_leaves',
      'spruce_leaves',
    ]) {
      const thumb = page.getByTestId(`mc-block-${leafId}`).locator('img.mc-thumb-img');
      await expect(thumb).toBeVisible({ timeout: 15000 });
      await expect(thumb).toHaveAttribute('data-thumb-kind', 'tinted');
    }
    const cherryThumb = page.getByTestId('mc-block-cherry_leaves').locator('img.mc-thumb-img');
    await expect(cherryThumb).toBeVisible({ timeout: 15000 });
    await expect(cherryThumb).toHaveAttribute('data-thumb-kind', 'raw');
    await page.screenshot({ path: 'output/e2e-minecraft-leaves-search.png' });

    // Load acacia_leaves and verify green biome foliage tint in the 3D fold (not un-tinted greyscale)
    await page.getByTestId('mc-block-search').fill('acacia_leaves');
    await page.waitForTimeout(120);
    await page.getByTestId('mc-block-acacia_leaves').click();
    await expect(page.getByRole('dialog', { name: 'Minecraft Blocks & Heads' })).toHaveCount(0, {
      timeout: 25000,
    });
    await page.waitForFunction(() => {
      const st3 = (window as unknown as WindowWithHooks).__waterbombTestHooks?.getState();
      return !!st3 && st3.activeMinecraftBlock?.id === 'acacia_leaves';
    });
    bakeSeq = await waitNextBake(page, bakeSeq);
    const leavesStats = await computeWebGLFaceStats(page, 64, 4);
    expect(leavesStats.top!.meanG).toBeGreaterThan(leavesStats.top!.meanR + 12);
    expect(leavesStats.top!.meanG).toBeGreaterThan(leavesStats.top!.meanB + 12);
    await page.screenshot({ path: 'output/e2e-acacia-leaves-3d.png' });

    // Load dark obsidian block and screenshot 3D rim separation on dark backdrop
    await page.getByTestId('btn-browse-minecraft').click();
    await page.getByTestId('mc-block-search').fill('obsidian');
    await page.waitForTimeout(120);
    await page.getByTestId('mc-block-obsidian').click();
    await expect(page.getByRole('dialog', { name: 'Minecraft Blocks & Heads' })).toHaveCount(0, {
      timeout: 25000,
    });
    await page.waitForFunction(() => {
      const st4 = (window as unknown as WindowWithHooks).__waterbombTestHooks?.getState();
      return !!st4 && st4.activeMinecraftBlock?.id === 'obsidian';
    });
    bakeSeq = await waitNextBake(page, bakeSeq);
    await page.screenshot({ path: 'output/e2e-obsidian-3d.png' });

    // 4. 300 DPI PDF Export check on both pixel art (obsidian/command) and smooth artwork (D6 Die)
    const pixelExportStart = Date.now();
    const pixelPdfPromise = page.waitForEvent('download');
    await page.getByTestId('btn-export-pdf').click();
    await expect(page.getByTestId('btn-export-pdf')).toContainText(/Preparing PDF|Saved/);
    const pixelPdf = await pixelPdfPromise;
    const pixelExportMs = Date.now() - pixelExportStart;
    expect(pixelPdf.suggestedFilename()).toMatch(/^photobomb3d-letter-\d+dpi\.pdf$/);
    await pixelPdf.saveAs('output/e2e-pixel-export.pdf');
    expect(fs.statSync('output/e2e-pixel-export.pdf').size).toBeLessThan(1_200_000);
    expect(pixelExportMs).toBeLessThan(10_000);
    const pixelPdfDoc = await PDFDocument.load(fs.readFileSync('output/e2e-pixel-export.pdf'));
    expect(pixelPdfDoc.getPageCount()).toBe(1);

    await loadInternalPreset(page, 'dayton_dodge');
    bakeSeq = await waitNextBake(page, bakeSeq);
    const smoothExportStart = Date.now();
    const smoothPdfPromise = page.waitForEvent('download');
    await page.getByTestId('btn-export-pdf').click();
    const smoothPdf = await smoothPdfPromise;
    const smoothExportMs = Date.now() - smoothExportStart;
    expect(smoothPdf.suggestedFilename()).toMatch(/^photobomb3d-letter-\d+dpi\.pdf$/);
    await smoothPdf.saveAs('output/e2e-smooth-export.pdf');
    const smoothPdfSize = fs.statSync('output/e2e-smooth-export.pdf').size;
    expect(smoothPdfSize).toBeLessThan(950_000);
    expect(smoothPdfSize).toBeGreaterThan(40_000);
    expect(smoothExportMs).toBeLessThan(10_000);
    const smoothPdfDoc = await PDFDocument.load(fs.readFileSync('output/e2e-smooth-export.pdf'));
    expect(smoothPdfDoc.getPageCount()).toBe(1);
    console.log(
      `[E2E PDF] pixel=${Math.round(fs.statSync('output/e2e-pixel-export.pdf').size / 1024)}KB (${pixelExportMs}ms), smooth=${Math.round(smoothPdfSize / 1024)}KB (${smoothExportMs}ms)`,
    );

    expect(errors).toEqual([]);
  });

  test('verifies Pocket Planets (Earth/Moon/Mars/Jupiter), Minecraft Player Head lookup + overlay, and 1-page planet PDF', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const text = msg.text();
      // Ashcon Mojang relay is frequently rate-limited (429); the app transparently falls back to
      // the direct CORS skin PNG service, and Chromium logs the 429 response as a resource error.
      if (/Failed to load resource: the server responded with a status of 429/i.test(text)) return;
      errors.push(text);
    });

    await page.goto('/');
    await waitForInitialBake(page);

    // 0. Startup default is the bundled Earth globe (smooth 2:1 equirectangular map).
    const startupPlanet = await page.evaluate(
      () => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState(),
    );
    expect(startupPlanet.activePreset).toBe('planet_earth');
    expect(startupPlanet.samplingMode).toBe('smooth');
    expect(startupPlanet.panoResolution).toBe('1024x512');
    expect(startupPlanet.panoRot).toEqual({ yawDeg: -90, pitchDeg: 0, rollDeg: 0 });
    await page.screenshot({ path: 'output/e2e-planet-earth-3d.png' });

    // 1. Pocket Planets group: bundled 2:1 NASA/Solar System Scope maps with smooth sampling.
    const planetCases = [
      { id: 'earth', yaw: -90 },
      { id: 'moon', yaw: -90 },
      { id: 'mars', yaw: -90 },
      { id: 'jupiter', yaw: -135 },
    ] as const;
    for (const planet of planetCases) {
      if (planet.id === 'earth') continue;
      const assetResponse = page.waitForResponse(
        (res) => res.url().includes(`/planets/${planet.id}.jpg`) && res.status() === 200,
        { timeout: 20000 },
      );
      await page.getByLabel('Load sample').selectOption(`planet_${planet.id}`);
      await assetResponse;
      await waitForBakeSettled(page);
      const st = await page.evaluate(
        () => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState(),
      );
      expect(st.activePreset).toBe(`planet_${planet.id}`);
      expect(st.samplingMode).toBe('smooth');
      expect(st.panoResolution).toBe('1024x512');
      expect(st.panoRot.yawDeg).toBe(planet.yaw);
      expect(st.hasBake).toBe(true);
      if (planet.id === 'jupiter') {
        await page.screenshot({ path: `output/e2e-planet-${planet.id}-3d.png` });
      }
    }

    // 2D sheet preview + lean 1-page smooth planet PDF export.
    await page.getByRole('button', { name: 'Print Sheet (2D)' }).click();
    await page.waitForTimeout(260);
    await page.screenshot({ path: 'output/e2e-planet-jupiter-2d.png' });
    const planetPdfStart = Date.now();
    const planetPdfPromise = page.waitForEvent('download');
    await page.getByTestId('btn-export-pdf').click();
    const planetPdf = await planetPdfPromise;
    const planetPdfMs = Date.now() - planetPdfStart;
    await planetPdf.saveAs('output/e2e-planet-jupiter.pdf');
    const planetPdfSize = fs.statSync('output/e2e-planet-jupiter.pdf').size;
    expect(planetPdfSize).toBeLessThan(1_200_000);
    expect(planetPdfMs).toBeLessThan(12_000);
    const planetPdfDoc = await PDFDocument.load(fs.readFileSync('output/e2e-planet-jupiter.pdf'));
    expect(planetPdfDoc.getPageCount()).toBe(1);
    console.log(
      `[E2E Planet PDF] ${Math.round(planetPdfSize / 1024)}KB (${planetPdfMs}ms)`,
    );
    await page.getByRole('button', { name: '3D Cube', exact: true }).click();

    // 2. Minecraft Player Head tab: real Java username lookup (Ashcon + CORS skin fallback) & hat overlay.
    await page.getByTestId('btn-browse-minecraft').click();
    await page.getByTestId('mc-tab-head').click();
    await expect(page.getByTestId('mc-head-username')).toBeVisible();
    // Chip triggers real lookup; Ashcon may rate-limit and fall back transparently to direct skin PNG.
    await page.getByTestId('mc-head-example-Notch').click();
    await expect(page.getByTestId('mc-head-preview')).toBeVisible({ timeout: 45000 });
    await expect(page.getByTestId('mc-head-error')).toHaveCount(0);
    const headPreviewInfo = await page.evaluate(() => {
      const imgs = Array.from(
        document.querySelectorAll<HTMLImageElement>('.mc-head-faces-grid img.mc-head-face-img'),
      );
      return {
        count: imgs.length,
        allLoaded: imgs.every((img) => img.complete && img.naturalWidth > 0 && img.naturalHeight > 0),
        minSize: Math.min(...imgs.map((img) => Math.min(img.naturalWidth, img.naturalHeight))),
      };
    });
    expect(headPreviewInfo.count).toBe(6);
    expect(headPreviewInfo.allLoaded).toBe(true);
    expect(headPreviewInfo.minSize).toBeGreaterThanOrEqual(8);
    await page.waitForTimeout(250);
    await page.screenshot({ path: 'output/e2e-player-head-modal.png' });
    await page.getByTestId('mc-head-apply').click();
    await expect(page.getByTestId('mc-browser-modal')).toHaveCount(0, { timeout: 10000 });
    // Verify selecting a player head after a planet properly resets the equirectangular preset shadow.
    await page.waitForFunction(() => {
      const st = (window as unknown as WindowWithHooks).__waterbombTestHooks?.getState();
      return !!st && st.activeMinecraftBlock?.id === 'player-head:notch';
    });
    await waitForBakeSettled(page);
    const headState = await page.evaluate(
      () => (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState(),
    );
    expect(headState.samplingMode).toBe('pixel');
    expect(headState.activeMinecraftBlock?.kind).toBe('head');
    expect(headState.activePreset).toBe('calibration');
    await page.screenshot({ path: 'output/e2e-player-head-3d.png' });

    expect(errors).toEqual([]);
  });

  test('verifies Mobile Safari layout (390x844, touch) & simulated GitHub Pages /photobomb3d/ subpath hosting', async ({
    browser,
  }) => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const http = await import('node:http');
    const distDir = path.resolve(process.cwd(), 'dist');

    const mimeMap: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.svg': 'image/svg+xml',
      '.map': 'application/json; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
    };

    const server = http.createServer((req, res) => {
      const reqPath = (req.url ?? '/').split('?')[0] ?? '/';
      if (!reqPath.startsWith('/photobomb3d')) {
        res.statusCode = 404;
        res.end('Not Found Outside Subpath');
        return;
      }
      let rel = reqPath.slice('/photobomb3d'.length);
      if (rel === '' || rel === '/') rel = '/index.html';
      const fullPath = path.join(distDir, rel.replace(/^\/+/, ''));
      if (!fullPath.startsWith(distDir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.statusCode = 404;
        res.end('Not Found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.setHeader('Content-Type', mimeMap[ext] ?? 'application/octet-stream');
      fs.createReadStream(fullPath).pipe(res);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 4199;
    const subpathUrl = `http://127.0.0.1:${port}/photobomb3d/`;

    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    const errors: string[] = [];
    const failed404s: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('response', (res) => {
      if (res.url().startsWith(`http://127.0.0.1:${port}`) && res.status() >= 400) {
        failed404s.push(`${res.status()} ${res.url()}`);
      }
    });

    try {
      await page.goto(subpathUrl);
      let bakeSeq = await waitForInitialBake(page);

      // 1. Mobile Header & Layout Overflow Verification
      const layoutMetrics = await page.evaluate(() => {
        const topbar = document.querySelector<HTMLElement>('.topbar')!;
        const printBtn = document.querySelector<HTMLElement>('[data-testid="btn-export-pdf"]')!;
        const mainArea = document.querySelector<HTMLElement>('.main-area')!;
        const sidebar = document.querySelector<HTMLElement>('[data-testid="guided-sidebar"]')!;
        const artworkTab = document.querySelector<HTMLElement>('[data-testid="mobile-tab-artwork"]')!;
        return {
          docScrollW: document.documentElement.scrollWidth,
          innerW: window.innerWidth,
          topbarScrollW: topbar.scrollWidth,
          topbarClientW: topbar.clientWidth,
          printRect: printBtn.getBoundingClientRect().toJSON(),
          mainTop: mainArea.getBoundingClientRect().top,
          sidebarTop: sidebar.getBoundingClientRect().top,
          tabHeight: artworkTab.getBoundingClientRect().height,
        };
      });

      expect(layoutMetrics.docScrollW).toBeLessThanOrEqual(layoutMetrics.innerW);
      expect(layoutMetrics.topbarScrollW).toBeLessThanOrEqual(layoutMetrics.topbarClientW + 1);
      expect(layoutMetrics.printRect.right).toBeLessThanOrEqual(390);
      expect(layoutMetrics.printRect.width).toBeGreaterThan(40);
      expect(layoutMetrics.mainTop).toBeLessThan(layoutMetrics.sidebarTop);
      expect(layoutMetrics.tabHeight).toBeGreaterThanOrEqual(40);
      const mobileStartup = await page.evaluate(() => ({
        state: (window as unknown as WindowWithHooks).__waterbombTestHooks!.getState(),
        optionCount: (document.querySelector('select.sample-select') as HTMLSelectElement).options.length,
        sampleValue: (document.querySelector('select.sample-select') as HTMLSelectElement).value,
      }));
      expect(mobileStartup.state.activePreset).toBe('planet_earth');
      expect(mobileStartup.state.samplingMode).toBe('smooth');
      expect(mobileStartup.optionCount).toBe(11);
      expect(mobileStartup.sampleValue).toBe('planet_earth');
      await expect(page.getByTestId('fold-caption')).toHaveCount(0);
      const mobileControlType = await page.evaluate(() => {
        const select = document.querySelector<HTMLSelectElement>('select.sample-select')!;
        const browse = document.querySelector<HTMLElement>('[data-testid="btn-browse-minecraft"]')!;
        return {
          selectFontSize: parseFloat(getComputedStyle(select).fontSize),
          browseFontSize: parseFloat(getComputedStyle(browse).fontSize),
        };
      });
      expect(mobileControlType.selectFontSize).toBeGreaterThanOrEqual(12);
      expect(mobileControlType.selectFontSize).toBeLessThanOrEqual(14);
      await expect(page.getByTestId('artwork-dropzone')).toContainText('Tap to choose from Photos or Files');
      await expect(page.getByTestId('artwork-dropzone')).toContainText(
        'Upload cube net, 360° map, or 6 images',
      );
      const mobileSectionTitleHidden = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('.sidebar-sections > .section[data-active="true"] > .section-title');
        return el ? getComputedStyle(el).display === 'none' : false;
      });
      expect(mobileSectionTitleHidden).toBe(true);

      await page.screenshot({ path: 'output/e2e-mobile-3d.png' });

      // 1b. Mobile copy AI Face Cube prompt feedback + exact clipboard contents.
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      const mobileCopyButton = page.getByTestId('btn-copy-facecube-prompt');
      await expect(mobileCopyButton).toContainText('Make your own face cube (Copy AI prompt)');
      await mobileCopyButton.click();
      await expect(mobileCopyButton).toContainText('Copied! Paste with any photo');
      const mobileCopiedPrompt = await page.evaluate(() => navigator.clipboard.readText());
      expect(mobileCopiedPrompt).toBe(fs.readFileSync('facecube-prompt.txt', 'utf8'));
      await page.screenshot({ path: 'output/e2e-mobile-face-copy.png' });

      // 2. Load relative public asset preset under /photobomb3d/ subpath
      await loadInternalPreset(page, 'dayton_dodge');
      bakeSeq = await waitNextBake(page, bakeSeq);

      // Switch to Map bottom tab & verify collapsible grabber handle
      await page.getByTestId('mobile-tab-mapping').click();
      await page.waitForTimeout(160);
      await expect(page.getByTestId('mini-cube-net')).toBeVisible();
      await page.screenshot({ path: 'output/e2e-mobile-map.png' });

      const expandHandle = page.getByTestId('mobile-sheet-handle');
      if ((await expandHandle.count()) > 0) {
        const chevron = page.locator('.mobile-sheet-chevron svg');
        await expect(page.getByTestId('guided-sidebar')).toHaveAttribute('data-mobile-snap', 'half');
        await expect(chevron).toHaveClass(/chevron-up/);
        await expandHandle.click();
        await page.waitForTimeout(150);
        await expect(page.getByTestId('guided-sidebar')).toHaveAttribute(
          'data-mobile-snap',
          'expanded',
        );
        await expect(chevron).toHaveClass(/chevron-down/);
        await expandHandle.click();
        await page.waitForTimeout(150);
        await expect(page.getByTestId('guided-sidebar')).toHaveAttribute(
          'data-mobile-snap',
          'collapsed',
        );
        await expect(chevron).toHaveClass(/chevron-up/);
      }

      // Switch to 2D Print View on mobile -> clean full-width paper preview (no split inspector!)
      await page.getByRole('button', { name: '2D', exact: true }).click();
      await page.waitForTimeout(240);
      await expect(page.getByText('Flat-sheet inspector')).toHaveCount(0);
      await expect(page.locator('.sheet-paper-page')).toBeVisible();
      const sheetOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      );
      expect(sheetOverflow).toBe(true);
      await expect(page.locator('.sheet-print-stage.is-single-side')).toBeVisible();
      await expect(page.getByTestId('sheet-side-back')).toHaveCount(0);
      const singleRowMetrics = await page.evaluate(() => {
        const pill = document.querySelector<HTMLElement>('.sheet-floating-pill.is-single-side')!;
        const summary = pill.querySelector<HTMLElement>('.sheet-pill-summary')!;
        const controls = pill.querySelector<HTMLElement>('.sheet-pill-controls')!;
        const sr = summary.getBoundingClientRect();
        const cr = controls.getBoundingClientRect();
        return {
          pillHeight: pill.getBoundingClientRect().height,
          summaryMidY: sr.top + sr.height / 2,
          controlsMidY: cr.top + cr.height / 2,
          controlsRight: cr.right,
          viewportW: window.innerWidth,
        };
      });
      expect(singleRowMetrics.pillHeight).toBeLessThan(58);
      expect(Math.abs(singleRowMetrics.summaryMidY - singleRowMetrics.controlsMidY)).toBeLessThan(8);
      expect(singleRowMetrics.controlsRight).toBeLessThanOrEqual(singleRowMetrics.viewportW);
      await page.screenshot({ path: 'output/e2e-mobile-2d.png' });

      // 2b. Mobile Print tab: Guide opacity dims/disables for None crease style and Advanced panel has safe-area padding.
      await page.getByTestId('mobile-tab-print').click();
      await page.waitForTimeout(140);
      await page.getByTestId('btn-advanced-print').click();
      await expect(page.getByTestId('advanced-print-panel')).toBeVisible();
      const advancedMobile = await page.evaluate(() => {
        const panel = document.querySelector<HTMLElement>('[data-testid="advanced-print-panel"]')!;
        const opacityInput = panel.querySelector<HTMLInputElement>('input[aria-label="Guide opacity"]');
        const opacityRow = opacityInput?.previousElementSibling as HTMLElement | null;
        return {
          paddingBottom: parseFloat(getComputedStyle(panel).paddingBottom),
          opacityDisabled: opacityInput?.disabled ?? false,
          rowDimmed: opacityRow ? getComputedStyle(opacityRow).opacity : '1',
        };
      });
      expect(advancedMobile.paddingBottom).toBeGreaterThanOrEqual(12);
      expect(advancedMobile.opacityDisabled).toBe(true);
      expect(Number(advancedMobile.rowDimmed)).toBeLessThan(0.6);
      await page.getByTestId('btn-advanced-print').click();
      await page.waitForTimeout(100);

      // 3. Mobile Minecraft modal: fixed 72dvh bottom sheet (no height jump while searching) + swipe-down/backdrop dismiss.
      await page.evaluate(() => {
        (window as unknown as WindowWithHooks).__waterbombTestHooks!.openMinecraftModal();
      });
      const dialog = page.getByTestId('mc-browser-modal');
      await expect(dialog).toBeVisible();
      await expect(page.getByTestId('mc-featured-grid')).toBeVisible({ timeout: 25000 });
      const sheetCard = page.getByTestId('mc-modal-card');
      const initialBox = await sheetCard.boundingBox();
      expect(initialBox).not.toBeNull();
      expect(Math.abs(initialBox!.height - 844 * 0.72)).toBeLessThan(5);
      expect(Math.abs(initialBox!.y + initialBox!.height - 844)).toBeLessThan(3);
      await expect(page.getByTestId('mc-sheet-handle')).toBeVisible();

      await page.getByTestId('mc-block-search').fill('ore');
      await expect(page.getByTestId('mc-block-iron_ore')).toBeVisible({ timeout: 25000 });
      const oreBox = await sheetCard.boundingBox();
      expect(oreBox).not.toBeNull();
      expect(Math.abs(oreBox!.height - initialBox!.height)).toBeLessThan(1.5);
      expect(Math.abs(oreBox!.y - initialBox!.y)).toBeLessThan(1.5);

      await page.getByTestId('mc-block-search').fill('grass');
      await expect(page.getByTestId('mc-block-grass_block')).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId('mc-featured-grid')).toHaveCount(0);
      const grassBox = await sheetCard.boundingBox();
      expect(grassBox).not.toBeNull();
      expect(Math.abs(grassBox!.height - initialBox!.height)).toBeLessThan(1.5);
      expect(Math.abs(grassBox!.y - initialBox!.y)).toBeLessThan(1.5);
      await page.screenshot({ path: 'output/e2e-mobile-minecraft-sheet.png' });

      // Swipe down past threshold on the sheet handle/header dismisses the bottom sheet.
      const handleBox = await page.getByTestId('mc-sheet-handle').boundingBox();
      expect(handleBox).not.toBeNull();
      const hx = handleBox!.x + handleBox!.width / 2;
      const hy = handleBox!.y + handleBox!.height / 2;
      await page.mouse.move(hx, hy);
      await page.mouse.down();
      await page.mouse.move(hx, hy + 130, { steps: 8 });
      await page.mouse.up();
      await expect(dialog).toHaveCount(0, { timeout: 2500 });

      // Backdrop tap also dismisses cleanly.
      await page.evaluate(() => {
        (window as unknown as WindowWithHooks).__waterbombTestHooks!.openMinecraftModal();
      });
      await expect(dialog).toBeVisible();
      await page.getByTestId('mc-browser-modal').click({ position: { x: 12, y: 12 } });
      await expect(dialog).toHaveCount(0, { timeout: 2500 });

      expect(failed404s).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
