// Fails if the OpenCV bundle is missing from the generated Workbox precache.
// Run after `npm run build`.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dist = join(import.meta.dirname, '..', 'dist');
const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
const opencv = readdirSync(join(dist, 'assets')).find((f) => /^opencv-.*\.js$/.test(f));
if (!opencv) {
  console.error('No OpenCV chunk found in dist/assets.');
  process.exit(1);
}
if (!sw.includes(`assets/${opencv}`)) {
  console.error(`assets/${opencv} is not in the service worker precache manifest.`);
  process.exit(1);
}
console.log(`OK: assets/${opencv} is precached.`);
