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
const roundedIconSvg = rawIconSvg.replace(
  '<rect width="1502" height="1502" fill="url(#paint0_linear_67_99)"/>',
  '<rect width="1502" height="1502" rx="330" ry="330" fill="url(#paint0_linear_67_99)"/>',
);
const iconPng = new Resvg(roundedIconSvg, {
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
