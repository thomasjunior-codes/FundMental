// `npx cap sync` rewrites android/app/src/main/assets/capacitor.plugins.json from the npm plugins it finds, so the
// app's own native plugins (RawHttp: a plain GET; Backup: save a file where the user chooses; both in
// android/app/src/main/java/com/buttermilkstudios/) are added back to that list here. scripts/apk.mjs runs this
// after every sync.
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../android/app/src/main/assets/capacitor.plugins.json', import.meta.url);
const OWN = [
  { pkg: 'fundmental-rawhttp', classpath: 'com.buttermilkstudios.RawHttpPlugin' },
  { pkg: 'fundmental-backup', classpath: 'com.buttermilkstudios.BackupPlugin' },
];
const list = JSON.parse(readFileSync(file, 'utf8'));
for (const p of OWN) if (!list.some((x) => x.classpath === p.classpath)) list.push(p);
writeFileSync(file, `${JSON.stringify(list, null, '\t')}\n`);
console.log(`Native plugins: ${list.map((p) => p.classpath).join(', ')}`);
