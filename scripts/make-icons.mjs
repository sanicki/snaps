// Generates the app icons from the brand seed color.
// Writes public/icons/icon.svg and PNG renders (via Playwright's Chromium).
// Usage: npm run icons
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { brand } from '../src/config/brand.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'icons');
mkdirSync(outDir, { recursive: true });

/**
 * Two offset prints with a light glint sweeping across: an original mark.
 * `inset` shrinks the artwork into the maskable safe zone (inner 80%).
 */
function iconSvg({ rounded, inset }) {
  const s = 512;
  const pad = inset ? s * 0.1 : 0;
  const k = (s - pad * 2) / s;
  const t = (v) => pad + v * k;
  const r = rounded ? 112 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}">
  <rect width="${s}" height="${s}" rx="${r}" fill="${brand.seedColor}"/>
  <g transform="translate(${t(0)} ${t(0)}) scale(${k})">
    <rect x="148" y="112" width="232" height="264" rx="20" fill="#ffffff" opacity="0.45" transform="rotate(8 264 244)"/>
    <rect x="124" y="136" width="232" height="264" rx="20" fill="#ffffff"/>
    <rect x="148" y="160" width="184" height="164" rx="8" fill="${brand.seedColor}" opacity="0.85"/>
    <path d="M148 290 L210 232 L252 270 L282 244 L332 290 V324 H148 Z" fill="#ffffff" opacity="0.9"/>
    <circle cx="290" cy="200" r="18" fill="#ffffff" opacity="0.9"/>
  </g>
</svg>
`;
}

writeFileSync(join(outDir, 'icon.svg'), iconSvg({ rounded: true, inset: false }));

const renders = [
  { file: 'icon-192.png', size: 192, rounded: true, inset: false },
  { file: 'icon-512.png', size: 512, rounded: true, inset: false },
  { file: 'icon-maskable-512.png', size: 512, rounded: false, inset: true },
  { file: 'apple-touch-icon-180.png', size: 180, rounded: false, inset: false },
];

const browser = await chromium.launch();
try {
  for (const { file, size, rounded, inset } of renders) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const svg = iconSvg({ rounded, inset });
    await page.setContent(
      `<html><body style="margin:0;background:transparent">` +
        `<img style="display:block;width:${size}px;height:${size}px" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"></body></html>`,
    );
    await page.screenshot({ path: join(outDir, file), omitBackground: true });
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(`Wrote icons to ${outDir}`);
