import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAndroidRelease } from './generate-android-release.mjs';

const certificate = 'a'.repeat(64);
const fixture = () => ({
  apk: Buffer.from('verified-by-apksigner-fixture'),
  badging: "package: name='com.gamay.english' versionCode='3' versionName='1.2.0'\nsdkVersion:'26'\napplication-label:'Cadence'\n",
  signatures: `Signer #1 certificate SHA-256 digest: ${certificate}\n`,
  certificateSha256: certificate,
  notes: { versionName: '1.2.0', releaseNotes: ['检查更新'] },
  publishedAt: '2026-12-09T00:00:00.000Z',
});

test('release metadata derives the immutable URL, byte length and hash from the verified APK', () => {
  const release = createAndroidRelease(fixture());
  assert.equal(release.applicationId, 'com.gamay.english');
  assert.equal(release.versionCode, 3);
  assert.equal(release.apkUrl, 'https://riverains.top/api/app-updates/releases/Cadence-1.2.0.apk');
  assert.equal(release.size, fixture().apk.length);
  assert.match(release.sha256, /^[a-f0-9]{64}$/);
  assert.notEqual(createAndroidRelease({ ...fixture(), apk: Buffer.from('different bytes') }).sha256, release.sha256);
  assert.equal(release.signerSha256, certificate);
});

test('a wrong application or signing identity cannot become the latest release', () => {
  assert.throws(() => createAndroidRelease({ ...fixture(), badging: fixture().badging.replace('com.gamay.english', 'other.app') }), /application/i);
  assert.throws(() => createAndroidRelease({ ...fixture(), certificateSha256: 'b'.repeat(64) }), /signing/i);
  assert.throws(() => createAndroidRelease({ ...fixture(), signatures: fixture().signatures + `Signer #2 certificate SHA-256 digest: ${certificate}\n` }), /signing/i);
});

test('current apksigner scheme labels retain strict single signer verification', () => {
  const signatures = `Number of signers: 1\nV2 Signer: certificate SHA-256 digest: ${certificate}\n`;
  assert.equal(createAndroidRelease({ ...fixture(), signatures }).signerSha256, certificate);
  assert.throws(() => createAndroidRelease({ ...fixture(), signatures: signatures.replace('signers: 1', 'signers: 2') }), /signing/i);
  assert.throws(() => createAndroidRelease({ ...fixture(), signatures: signatures + `V3 Signer: certificate SHA-256 digest: ${'b'.repeat(64)}\n` }), /signing/i);
});

test('invalid versions, SDK metadata and mismatched notes prevent publication', () => {
  for (const badging of [fixture().badging.replace("versionCode='3'", "versionCode='0'"), fixture().badging.replace('1.2.0', '../bad'), fixture().badging.replace("sdkVersion:'26'", '')]) {
    assert.throws(() => createAndroidRelease({ ...fixture(), badging }));
  }
  assert.throws(() => createAndroidRelease({ ...fixture(), notes: { versionName: '1.1.0', releaseNotes: ['old'] } }), /notes/i);
  assert.throws(() => createAndroidRelease({ ...fixture(), apk: Buffer.alloc(0) }), /empty/i);
});
