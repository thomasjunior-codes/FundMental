// Builds the Android APK (phones, tablets and Android TV) and copies it to builds/FundMental-<version>.apk.
//
// Usage: npm run apk   (needs the Android SDK and JDK 21; see README → Android app)
//
// It builds the page with whatever is in public/data, so run `npm run refresh` first for fresh built-in data.
// The app also loads the day's data from the published site when it can.
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const win = process.platform === 'win32';
/**
 * Fixed commands only (no user input), run through the shell so Windows finds npm.cmd and gradlew.bat.
 * Only a path with spaces is quoted: Windows' npm launcher can't find itself when called as "npm".
 */
const quote = (s) => (/\s/.test(s) ? `"${s}"` : s);
const run = (cmd, args, cwd = root) => execSync([quote(cmd), ...args].join(' '), { cwd, stdio: 'inherit', env: process.env });

// Gradle finds the SDK through ANDROID_HOME (or android/local.properties); fill it in from the usual place.
if (!process.env.ANDROID_HOME) {
  const guess = win ? join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk') : join(process.env.HOME ?? '', process.platform === 'darwin' ? 'Library/Android/sdk' : 'Android/Sdk');
  if (existsSync(guess)) process.env.ANDROID_HOME = guess;
}

run('npm', ['run', 'build']);
run('npx', ['cap', 'sync', 'android']);
run('node', [join(root, 'scripts', 'android-plugins.mjs')]);
run(join(root, 'android', win ? 'gradlew.bat' : 'gradlew'), ['assembleDebug'], join(root, 'android'));

const built = join(root, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
mkdirSync(join(root, 'builds'), { recursive: true });
const out = join(root, 'builds', `FundMental-${version}.apk`);
copyFileSync(built, out);
console.log(`\nAPK: ${out}`);
