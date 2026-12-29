import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const iconSvgPath = path.join(rootDir, 'assets', 'App Icon.svg');
const resDir = path.join(rootDir, 'android', 'app', 'src', 'main', 'res');
const pebbleSrcDir = path.join(rootDir, 'src', 'assets', 'pebble');

if (!fs.existsSync(iconSvgPath)) {
  throw new Error(`Missing source SVG at ${iconSvgPath}`);
}

const rawSvg = fs.readFileSync(iconSvgPath, 'utf8');
const roundedSvg = rawSvg.replace(
  '<rect width="1502" height="1502" fill="url(#paint0_linear_67_99)"/>',
  '<rect width="1502" height="1502" rx="330" ry="330" fill="url(#paint0_linear_67_99)"/>',
);
const roundCircleSvg = rawSvg.replace(
  '<rect width="1502" height="1502" fill="url(#paint0_linear_67_99)"/>',
  '<rect width="1502" height="1502" rx="751" ry="751" fill="url(#paint0_linear_67_99)"/>',
);

const densities = [
  ['mipmap-mdpi', 48],
  ['mipmap-hdpi', 72],
  ['mipmap-xhdpi', 96],
  ['mipmap-xxhdpi', 144],
  ['mipmap-xxxhdpi', 192],
];

for (const [folder, size] of densities) {
  const dir = path.join(resDir, folder);
  fs.mkdirSync(dir, { recursive: true });
  const sqPng = new Resvg(roundedSvg, {
    fitTo: { mode: 'width', value: size },
    background: 'rgba(0,0,0,0)',
  }).render().asPng();
  const rndPng = new Resvg(roundCircleSvg, {
    fitTo: { mode: 'width', value: size },
    background: 'rgba(0,0,0,0)',
  }).render().asPng();
  fs.writeFileSync(path.join(dir, 'ic_launcher.png'), sqPng);
  fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), rndPng);
}

// Adaptive icon foreground (white mascot centered on transparent 432px canvas) + blue gradient background
const mascotSvgPath = path.join(rootDir, 'src', 'assets', '1mascot.svg');
const rawMascot = fs.readFileSync(mascotSvgPath, 'utf8');
const adaptiveFgSvg = `<svg width="432" height="432" viewBox="0 0 432 432" fill="none" xmlns="http://www.w3.org/2000/svg">
  <g transform="translate(108, 122) scale(1.62)">
    ${rawMascot.replace(/<svg[^>]*>/, '').replace('</svg>', '')}
  </g>
</svg>`;
const drawableNoDpi = path.join(resDir, 'drawable-nodpi');
fs.mkdirSync(drawableNoDpi, { recursive: true });
const fgPng = new Resvg(adaptiveFgSvg, {
  fitTo: { mode: 'width', value: 432 },
  background: 'rgba(0,0,0,0)',
}).render().asPng();
fs.writeFileSync(path.join(drawableNoDpi, 'ic_launcher_fg.png'), fgPng);

// Copy Pebble 1.0 wordmark PNGs with Android-safe underscore resource names
const pebbleFiles = [
  'pebble-lite-light.png',
  'pebble-lite-dark.png',
  'pebble-pro-light.png',
  'pebble-pro-dark.png',
  'pebble-ultra-light.png',
  'pebble-ultra-dark.png',
];
for (const file of pebbleFiles) {
  const src = path.join(pebbleSrcDir, file);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing Pebble wordmark asset: ${src}`);
  }
  const destName = file.replaceAll('-', '_');
  fs.copyFileSync(src, path.join(drawableNoDpi, destName));
}

console.log('Generated Pokat Android launcher icons and Pebble wordmark drawables.');
