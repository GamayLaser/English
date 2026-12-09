import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, mkdir, copyFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function createAndroidRelease({ apk, badging, signatures, certificateSha256, notes, publishedAt }) {
  const packageLine = badging.split(/\r?\n/).find(line => line.startsWith('package:')) ?? '';
  const field = name => new RegExp(`\\b${name}='([^']+)'`).exec(packageLine)?.[1];
  assert.equal(field('name'), 'com.gamay.english', 'Unexpected application ID');
  const versionCode = Number(field('versionCode'));
  const versionName = field('versionName');
  const minAndroidSdk = Number(/^sdkVersion:'(\d+)'/m.exec(badging)?.[1]);
  assert.ok(Number.isSafeInteger(versionCode) && versionCode > 0, 'Invalid version code');
  assert.match(versionName ?? '', /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/, 'Invalid version name');
  assert.ok(Number.isInteger(minAndroidSdk) && minAndroidSdk >= 26 && minAndroidSdk <= 99, 'Invalid minimum SDK');
  const signers = [...signatures.matchAll(/^(Signer #\d+|V\d+(?:\.\d+)? Signer):? certificate SHA-256 digest:\s*([a-f\d]{64})[ \t]*$/gmi)];
  const signerCount = /^Number of signers:\s*(\d+)[ \t]*$/mi.exec(signatures)?.[1];
  const expected = certificateSha256.trim().toLowerCase();
  assert.ok(signers.length > 0 && /^[a-f\d]{64}$/.test(expected) &&
    (signerCount === undefined || signerCount === '1') && new Set(signers.map(match => match[1])).size === signers.length &&
    signers.every(([, label, digest]) => digest.toLowerCase() === expected &&
      (/^Signer #1$/i.test(label) || (/^V/i.test(label) && signerCount === '1'))), 'Persistent signing certificate mismatch');
  assert.ok(apk.length > 0 && apk.length <= 512 * 1024 * 1024, 'APK empty or too large');
  assert.ok(notes?.versionName === versionName && Array.isArray(notes.releaseNotes) && notes.releaseNotes.length <= 20 &&
    notes.releaseNotes.every(note => typeof note === 'string' && note.length <= 500), 'Release notes must match the APK version');
  assert.ok(typeof publishedAt === 'string' && Number.isFinite(Date.parse(publishedAt)), 'Invalid publication date');
  return {
    schemaVersion: 1, applicationId: 'com.gamay.english', versionCode, versionName,
    apkUrl: `https://riverains.top/api/app-updates/releases/Cadence-${versionName}.apk`,
    size: apk.length, sha256: createHash('sha256').update(apk).digest('hex'), signerSha256: expected,
    minAndroidSdk, publishedAt, releaseNotes: notes.releaseNotes,
  };
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, item, index, all) => {
    if (item.startsWith('--')) pairs.push([item.slice(2), all[index + 1]]);
    return pairs;
  }, []));
  assert.ok(args.apk && args.badging && args.signatures && args.output, '--apk, --badging, --signatures and --output are required');
  const root = fileURLToPath(new URL('../', import.meta.url));
  const [apk, badging, signatures, certificateSha256, notes] = await Promise.all([
    readFile(args.apk), readFile(args.badging, 'utf8'), readFile(args.signatures, 'utf8'),
    readFile(args.certificate ?? path.join(root, 'android/signing-certificate.sha256'), 'utf8'),
    readFile(args.notes ?? path.join(root, 'android/release-notes.json'), 'utf8').then(JSON.parse),
  ]);
  const release = createAndroidRelease({ apk, badging, signatures, certificateSha256, notes, publishedAt: args['published-at'] ?? new Date().toISOString() });
  await mkdir(args.output, { recursive: true });
  const target = path.join(args.output, `Cadence-${release.versionName}.apk`);
  if (path.resolve(target) !== path.resolve(args.apk)) await copyFile(args.apk, target);
  await writeFile(path.join(args.output, 'latest.json.part'), `${JSON.stringify(release, null, 2)}\n`);
  await rename(path.join(args.output, 'latest.json.part'), path.join(args.output, 'latest.json'));
  console.log(`Prepared Cadence-${release.versionName}.apk (${release.size} bytes), verified persistent certificate.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
