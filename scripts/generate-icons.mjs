import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import pngToIco from 'png-to-ico';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const logoDir = path.join(root, 'src', 'assets', 'logo');
const publicDir = path.join(root, 'public');

const LIGHT_BG = '#F6F3EE';
const LIGHT_INK = '#1F1B16';
const LIGHT_ACCENT = '#C8741A';

function injectDimensions(svgText, width, height) {
  return svgText.replace(
    /<svg\b([^>]*)>/,
    `<svg$1 width="${width}" height="${height}">`,
  );
}

function resolveLightColors(svgText) {
  return svgText
    .replace(/currentColor/g, LIGHT_INK)
    .replace(/var\(--accent,\s*#C8741A\)/g, LIGHT_ACCENT);
}

async function renderSvgToPng(svgText, width, height) {
  const sized = injectDimensions(resolveLightColors(svgText), width, height);
  return sharp(Buffer.from(sized)).png().toBuffer();
}

async function renderCenteredOnSolid(svgText, canvasSize, markSize, background = LIGHT_BG) {
  const markBuf = await renderSvgToPng(svgText, markSize, markSize);
  const offset = Math.round((canvasSize - markSize) / 2);
  return sharp({
    create: {
      width: canvasSize,
      height: canvasSize,
      channels: 4,
      background,
    },
  })
    .composite([{ input: markBuf, left: offset, top: offset }])
    .png()
    .toBuffer();
}

async function main() {
  const markOnLightSvg = await fs.readFile(path.join(logoDir, 'logo-mark-on-light.svg'), 'utf8');
  const lockupSvg = await fs.readFile(path.join(logoDir, 'logo-lockup.svg'), 'utf8');

  // 1. Copy source SVGs into public/ for external reference parity
  for (const file of [
    'logo-mark.svg',
    'logo-lockup.svg',
    'logo-mark-mono.svg',
    'logo-mark-on-dark.svg',
    'logo-mark-on-light.svg',
  ]) {
    await fs.copyFile(path.join(logoDir, file), path.join(publicDir, file));
  }

  // 2. Multi-size favicon.ico (16, 32, 48 px)
  const [ico16, ico32, ico48] = await Promise.all([
    renderSvgToPng(markOnLightSvg, 16, 16),
    renderSvgToPng(markOnLightSvg, 32, 32),
    renderSvgToPng(markOnLightSvg, 48, 48),
  ]);
  const icoBuffer = await pngToIco([ico16, ico32, ico48]);
  await fs.writeFile(path.join(publicDir, 'favicon.ico'), icoBuffer);

  // 3. Apple touch icon (180x180, solid background, no transparency)
  const applePng = await renderCenteredOnSolid(markOnLightSvg, 180, 108);
  await fs.writeFile(path.join(publicDir, 'apple-touch-icon.png'), applePng);

  // 4. PWA icons (192x192, 512x512, maskable 512x512 inside central 80% safe zone)
  const icon192 = await renderCenteredOnSolid(markOnLightSvg, 192, 120);
  const icon512 = await renderCenteredOnSolid(markOnLightSvg, 512, 320);
  const iconMaskable512 = await renderCenteredOnSolid(markOnLightSvg, 512, 320);
  await Promise.all([
    fs.writeFile(path.join(publicDir, 'icon-192.png'), icon192),
    fs.writeFile(path.join(publicDir, 'icon-512.png'), icon512),
    fs.writeFile(path.join(publicDir, 'icon-maskable-512.png'), iconMaskable512),
  ]);

  // 5. Open Graph image (1200x630, plain warm-neutral background, mark + wordmark, no tagline)
  const lockupWidth = 534;
  const lockupHeight = Math.round((lockupWidth * 32) / 122); // 140px
  const lockupPng = await renderSvgToPng(lockupSvg, lockupWidth, lockupHeight);
  const ogPng = await sharp({
    create: {
      width: 1200,
      height: 630,
      channels: 4,
      background: LIGHT_BG,
    },
  })
    .composite([
      {
        input: lockupPng,
        left: Math.round((1200 - lockupWidth) / 2),
        top: Math.round((630 - lockupHeight) / 2),
      },
    ])
    .png()
    .toBuffer();
  await fs.writeFile(path.join(publicDir, 'og-image.png'), ogPng);

  console.log('Generated favicon.ico, PNG icons, og-image.png, and copied brand SVGs into public/.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
