import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const appIconSvgPath = path.join(rootDir, 'assets', 'App Icon.svg');
const wordmarkSvgPath = path.join(rootDir, 'src', 'assets', 'pokat-wordmark.svg');
const outDir = path.join(rootDir, 'installer', 'assets');

if (!fs.existsSync(appIconSvgPath)) {
  throw new Error(`Missing source SVG at ${appIconSvgPath}`);
}
if (!fs.existsSync(wordmarkSvgPath)) {
  throw new Error(`Missing wordmark SVG at ${wordmarkSvgPath}`);
}

fs.mkdirSync(outDir, { recursive: true });

const rawIconSvg = fs.readFileSync(appIconSvgPath, 'utf8');
const pathMatch = rawIconSvg.match(/<path\b[^>]*\/>/);
if (!pathMatch) {
  throw new Error(`Could not extract mascot <path> from ${appIconSvgPath}`);
}
const blueMascotPath = pathMatch[0].replace(/fill="[^"]*"/, 'fill="#0077FF"');
const transparentBlueSvg = `<svg width="1024" height="1024" viewBox="179 172 1168 1168" fill="none" xmlns="http://www.w3.org/2000/svg">\n${blueMascotPath}\n</svg>\n`;

const iconPng = new Resvg(transparentBlueSvg, {
  fitTo: { mode: 'width', value: 256 },
  background: 'rgba(0,0,0,0)',
})
  .render()
  .asPng();
fs.writeFileSync(path.join(outDir, 'app-icon-256.png'), iconPng);

const rawWordmarkSvg = fs.readFileSync(wordmarkSvgPath, 'utf8');
const darkWordmarkSvg = rawWordmarkSvg.replaceAll('fill="white"', 'fill="#0F172A"');
const wordmarkPng = new Resvg(darkWordmarkSvg, {
  fitTo: { mode: 'width', value: 320 },
  background: 'rgba(0,0,0,0)',
})
  .render()
  .asPng();
fs.writeFileSync(path.join(outDir, 'wordmark-dark-2x.png'), wordmarkPng);

console.log(`Generated installer assets in ${outDir}`);
console.log(`  app-icon-256.png    : ${iconPng.length} bytes`);
console.log(`  wordmark-dark-2x.png: ${wordmarkPng.length} bytes`);
