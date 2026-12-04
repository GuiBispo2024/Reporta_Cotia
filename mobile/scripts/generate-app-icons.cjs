// Deterministic rasterization of the original Web SVG; no drawing or bitmap upscaling.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('../../backend/node_modules/sharp');
const root = path.resolve(__dirname, '..');
async function main() {
  const source = fs.readFileSync(path.join(root, '../frontend/public/reporta-cotia-logo.svg'), 'utf8');
  if (!source.includes('viewBox="0 0 64 64"')) throw Error('Review original SVG coordinates before regenerating icons.');
  const background = source.match(/<rect\b[^>]*fill="(#[a-f0-9]{6})"[^>]*\/>/i);
  if (!background) throw Error('Original logo background not found.');
  const artwork = source.replace(/<svg\b[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(background[0], '');
  // Original symbol bounds: x=13..51, y=10..55. Uniform scaling yields 456x540 px,
  // centered at (512,512), inside Android's central 66/108 safe circle.
  const foreground = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><g transform="translate(128 122) scale(12)">${artwork}</g></svg>`;
  await sharp(Buffer.from(source), { density: 1152 }).flatten({ background: background[1] }).png().toFile(path.join(root, 'assets/icon.png'));
  await sharp(Buffer.from(foreground)).png().toFile(path.join(root, 'assets/adaptive-icon.png'));
  console.log(`Generated 1024x1024 icons from original SVG; adaptive background ${background[1]}.`);
}
main().catch(() => { console.error('Unable to generate app icons. Install the existing backend dependencies and check the Web SVG.'); process.exitCode = 1; });
