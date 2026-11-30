// Draws the Android launcher icons (for phones on Android 7, before adaptive icons) and the Android TV banner
// from the FundMental mark: three rising bars and an up-trend line ending in a green dot, on the app's slate.
// The adaptive icon and splash use the same mark as a vector (android/app/src/main/res/drawable/ic_launcher_foreground.xml).
//
// Usage: node scripts/android-assets.mjs   (after `npx cap add android`; needs the sharp dev dependency)
import { mkdirSync } from 'node:fs';
import sharp from 'sharp';

const RES = new URL('../android/app/src/main/res/', import.meta.url);
const INK = '#0E1116';

/** The mark on a 108-unit canvas (the adaptive-icon grid); the 66-unit safe zone is 21–87. */
const MARK = `
  <g fill="#3987E5" fill-opacity="0.35">
    <rect x="31" y="62" width="9" height="12" rx="1.5"/>
    <rect x="44" y="55" width="9" height="19" rx="1.5"/>
    <rect x="57" y="47" width="9" height="27" rx="1.5"/>
  </g>
  <polyline points="30,60 45,48 56,54 76,34" fill="none" stroke="#3987E5" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="76" cy="34" r="5.5" fill="#3DBB3D" stroke="${INK}" stroke-width="2"/>`;

/** The legacy icon crops the canvas to the safe zone plus a little air, so the mark fills it. */
const icon = (round) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="16 16 76 76">
  ${round ? `<circle cx="54" cy="54" r="38" fill="${INK}"/>` : `<rect x="16" y="16" width="76" height="76" rx="14" fill="${INK}"/>`}
  ${MARK}
</svg>`;

/** Android TV home-screen banner: 320×180 at xhdpi, mark plus name. */
const banner = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">
  <rect width="320" height="180" fill="${INK}"/>
  <svg x="12" y="40" width="100" height="100" viewBox="16 16 76 76">${MARK}</svg>
  <text x="120" y="96" font-family="Segoe UI, Arial, Helvetica, sans-serif" font-size="30" font-weight="700" fill="#E8EDF2">FundMental</text>
  <text x="122" y="122" font-family="Segoe UI, Arial, Helvetica, sans-serif" font-size="15" fill="#A3AEBB">NSE fundamentals</text>
</svg>`;

const DENSITIES = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };

for (const [density, size] of Object.entries(DENSITIES)) {
  const dir = new URL(`mipmap-${density}/`, RES);
  mkdirSync(dir, { recursive: true });
  await sharp(Buffer.from(icon(false))).resize(size, size).png().toFile(new URL('ic_launcher.png', dir).pathname.slice(1));
  await sharp(Buffer.from(icon(true))).resize(size, size).png().toFile(new URL('ic_launcher_round.png', dir).pathname.slice(1));
}
const xhdpi = new URL('drawable-xhdpi/', RES);
mkdirSync(xhdpi, { recursive: true });
await sharp(Buffer.from(banner)).png().toFile(new URL('banner.png', xhdpi).pathname.slice(1));
console.log('Wrote launcher icons (mdpi–xxxhdpi) and the TV banner (drawable-xhdpi/banner.png)');
