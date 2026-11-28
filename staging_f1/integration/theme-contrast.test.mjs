import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  buildThemePalette,
  contrastRatio,
  ensureContrast,
  parseColor,
} from '../../work/dist/renderer/assets/solidworks-setup-ui.mjs';

const SESSION_STORE = fileURLToPath(
  new URL('../../work/dist/renderer/assets/sessionStore-BOfv1dld.js', import.meta.url),
);

function loadThemes() {
  const text = fs.readFileSync(SESSION_STORE, 'utf8');
  const pattern = /id:`([^`]+)`,name:`([^`]+)`,mode:`([^`]+)`,colors:\{([^}]*)\}/g;
  const themes = [];
  let match;
  while ((match = pattern.exec(text))) {
    const colors = {};
    for (const entry of match[4].matchAll(/([A-Za-z][A-Za-z0-9]*):`([^`]+)`/g)) {
      colors[entry[1]] = entry[2];
    }
    themes.push({ id: match[1], name: match[2], mode: match[3], colors });
  }
  return themes;
}

const THEMES = loadThemes();
const CHECKS = [
  ['text', 'surface', 4.5],
  ['dim', 'surface', 4.5],
  ['ok', 'surface', 4.5],
  ['warn', 'surface', 4.5],
  ['bad', 'surface', 4.5],
  ['accentText', 'surface', 4.5],
  ['border', 'surface', 3.0],
  ['borderStrong', 'surface', 3.0],
  ['accentFg', 'accentBg', 4.5],
  ['accentBorder', 'surface', 3.0],
  ['accentHoverFg', 'accentHover', 4.5],
  ['accentHoverBorder', 'surface', 3.0],
  ['warnFg', 'warnBg', 4.5],
  ['warnBorder', 'surface', 3.0],
  ['warnHoverFg', 'warnHover', 4.5],
  ['warnHoverBorder', 'surface', 3.0],
  ['hoverText', 'hover', 4.5],
  ['btnText', 'btnBg', 4.5],
  ['badgeText', 'badgeBg', 4.5],
  ['toastText', 'toastBg', 4.5],
];

test('theme loader finds all 20 Maestro themes', () => {
  assert.equal(THEMES.length, 20);
  assert.deepEqual(
    [...new Set(THEMES.map((theme) => theme.mode))].sort(),
    ['dark', 'light', 'vibe'],
  );
});

test('all 20 themes produce WCAG-safe component colors', () => {
  for (const theme of THEMES) {
    const palette = buildThemePalette(theme.colors, theme.mode);
    for (const [key, backgroundKey, min] of CHECKS) {
      const ratio = contrastRatio(palette[key], palette[backgroundKey]);
      assert.ok(
        ratio + 1e-9 >= min,
        `${theme.id} (${theme.mode}) ${key}/${backgroundKey} = ${ratio.toFixed(2)} < ${min}`,
      );
    }
    for (const key of ['accentBorder', 'accentHoverBorder', 'warnBorder', 'warnHoverBorder']) {
      const ratio = contrastRatio(palette[key], palette.surface);
      assert.ok(
        ratio + 1e-9 >= 3.05,
        `${theme.id} ${key} = ${ratio.toFixed(3)} < 3.05`,
      );
    }
    for (const value of [palette.text, palette.dim, palette.ok, palette.warn, palette.bad]) {
      assert.ok(parseColor(value), `${theme.id} produced an invalid color: ${value}`);
    }
  }
});

test('ensureContrast validates the 8-bit rounded CSS color', () => {
  const background = '#0f1110';
  const border = ensureContrast('#1f2f63', background, 3.05);
  assert.ok(contrastRatio(parseColor(border), parseColor(background)) >= 3.05);
});

test('fallback palettes (light / dark / vibe) are contrast-safe without CSS vars', () => {
  for (const mode of ['light', 'dark', 'vibe']) {
    const palette = buildThemePalette({}, mode);
    for (const [key, backgroundKey, min] of CHECKS) {
      const ratio = contrastRatio(palette[key], palette[backgroundKey]);
      assert.ok(ratio + 1e-9 >= min, `${mode} ${key} = ${ratio.toFixed(2)}`);
    }
  }
});

test('screenshot case (solarized-light) is now readable', () => {
  const theme = THEMES.find((entry) => entry.id === 'solarized-light');
  assert.ok(theme);
  const palette = buildThemePalette(theme.colors, theme.mode);
  const ratios = {
    text: contrastRatio(palette.text, palette.surface),
    dim: contrastRatio(palette.dim, palette.surface),
    ok: contrastRatio(palette.ok, palette.surface),
    warn: contrastRatio(palette.warn, palette.surface),
    bad: contrastRatio(palette.bad, palette.surface),
    badge: contrastRatio(palette.badgeText, palette.badgeBg),
  };
  for (const [key, value] of Object.entries(ratios)) {
    assert.ok(value >= 4.5, `${key} ${value.toFixed(2)}`);
  }
});
