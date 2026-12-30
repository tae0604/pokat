import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const assetsDir = path.join(rootDir, 'assets');
const tauriIconsDir = path.join(rootDir, 'src-tauri', 'icons');
const svgPath = path.join(assetsDir, 'App Icon.svg');

if (!fs.existsSync(svgPath)) {
  throw new Error(`Missing source SVG at ${svgPath}`);
}

fs.mkdirSync(tauriIconsDir, { recursive: true });

const rawSvg = fs.readFileSync(svgPath, 'utf8');
const pathMatch = rawSvg.match(/<path\b[^>]*\/>/);
if (!pathMatch) {
  throw new Error(`Could not extract mascot <path> from ${svgPath}`);
}
const blueMascotPath = pathMatch[0].replace(/fill="[^"]*"/, 'fill="#0077FF"');
const transparentBlueSvg = `<svg width="1024" height="1024" viewBox="179 172 1168 1168" fill="none" xmlns="http://www.w3.org/2000/svg">\n${blueMascotPath}\n</svg>\n`;

function renderPng(svg, size) {
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: size },
    background: 'rgba(0,0,0,0)',
  });
  return resvg.render().asPng();
}

function buildIcoFromPngs(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;

  for (const { size, data } of entries) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += data.length;
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.data)]);
}

const png16 = renderPng(transparentBlueSvg, 16);
const png24 = renderPng(transparentBlueSvg, 24);
const png32 = renderPng(transparentBlueSvg, 32);
const png48 = renderPng(transparentBlueSvg, 48);
const png64 = renderPng(transparentBlueSvg, 64);
const png128 = renderPng(transparentBlueSvg, 128);
const png256 = renderPng(transparentBlueSvg, 256);

const ico = buildIcoFromPngs([
  { size: 16, data: png16 },
  { size: 24, data: png24 },
  { size: 32, data: png32 },
  { size: 48, data: png48 },
  { size: 64, data: png64 },
  { size: 128, data: png128 },
  { size: 256, data: png256 },
]);

fs.writeFileSync(path.join(assetsDir, 'icon-256.png'), png256);
fs.writeFileSync(path.join(assetsDir, 'icon-64.png'), png64);
fs.writeFileSync(path.join(assetsDir, 'tray-32.png'), png32);
fs.writeFileSync(path.join(assetsDir, 'icon.ico'), ico);

fs.writeFileSync(path.join(tauriIconsDir, '32x32.png'), png32);
fs.writeFileSync(path.join(tauriIconsDir, '128x128.png'), png128);
fs.writeFileSync(path.join(tauriIconsDir, '128x128@2x.png'), png256);
fs.writeFileSync(path.join(tauriIconsDir, 'icon.png'), png256);
fs.writeFileSync(path.join(tauriIconsDir, 'icon.ico'), ico);

console.log('Generated background-free blue Pokat Tauri icons cleanly.');
