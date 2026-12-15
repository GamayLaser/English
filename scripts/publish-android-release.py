"""Publish a CI-verified APK first, then atomically publish its latest.json pointer.

Default mode validates local artifacts only. --publish uses the existing SSH
deployment identity through ssh/sftp; the script never reads key contents.
"""
import argparse
from contextlib import contextmanager
import hashlib
import json
from pathlib import Path
import re
import shlex
import subprocess
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
REMOTE_ROOT = '/home/u717336399/domains/riverains.top/english-media/app-updates'

@contextmanager
def publication_lock(ssh):
    lock = REMOTE_ROOT + '/.publish-lock'
    ssh('mkdir -p -- ' + shlex.quote(REMOTE_ROOT))
    result = ssh(f'if mkdir -- {shlex.quote(lock)} 2>/dev/null; then echo acquired; else echo busy; fi')
    if result != 'acquired':
        raise ValueError('Another Android release holds the publication lock; do not remove it while publication is active')
    try:
        yield
    finally:
        ssh('rmdir -- ' + shlex.quote(lock))

def validate_release(directory, expected_signer):
    directory = Path(directory).resolve()
    release = json.loads((directory / 'latest.json').read_text(encoding='utf-8'))
    name = release.get('versionName', '')
    code, size = release.get('versionCode'), release.get('size')
    if release.get('schemaVersion') != 1 or release.get('applicationId') != 'com.gamay.english' or not re.fullmatch(r'\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?', name):
        raise ValueError('Invalid application/version metadata')
    if type(code) is not int or code <= 0 or type(size) is not int or not 0 < size <= 512 * 1024 * 1024:
        raise ValueError('Invalid version code or APK size')
    if release.get('apkUrl') != f'https://riverains.top/api/app-updates/releases/Cadence-{name}.apk':
        raise ValueError('Untrusted APK download location')
    if release.get('signerSha256') != expected_signer or not re.fullmatch(r'[a-f0-9]{64}', expected_signer):
        raise ValueError('Persistent signing certificate mismatch')
    apk = directory / f'Cadence-{name}.apk'
    if not apk.is_file() or apk.stat().st_size != size:
        raise ValueError('APK missing or truncated')
    with apk.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    if digest != release.get('sha256'):
        raise ValueError('APK checksum differs from the verified CI manifest')
    return release

def assert_publishable(current, release):
    if current is None:
        return
    if current.get('signerSha256') != release['signerSha256']:
        raise ValueError('Refusing to change the established signing identity')
    previous = current.get('versionCode')
    if type(previous) is not int or previous > release['versionCode']:
        raise ValueError('Refusing an invalid or older release')
    if previous == release['versionCode'] and current.get('sha256') != release['sha256']:
        raise ValueError('A published version is immutable; increase versionCode and versionName')

def publish(directory, release, identity, known_hosts, *, check_download=True):
    host = 'u717336399@145.223.108.123'
    options = ['-o', 'KexAlgorithms=curve25519-sha256', '-o', 'StrictHostKeyChecking=yes',
               '-o', f'UserKnownHostsFile={known_hosts}', '-o', 'ConnectTimeout=25',
               '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-i', str(identity)]
    def ssh(command):
        return subprocess.check_output(['ssh', '-p', '65002', *options, host, command], text=True, encoding='utf-8', timeout=90).strip()
    def put(local, remote):
        if '"' in str(local) or '"' in remote or '\n' in str(local):
            raise ValueError('Invalid transfer path')
        with tempfile.NamedTemporaryFile('w', suffix='.sftp', encoding='utf-8', delete=False) as batch:
            batch.write(f'put "{Path(local).as_posix()}" "{remote}"\n')
            batch_path = Path(batch.name)
        try:
            subprocess.run(['sftp', '-P', '65002', *options, '-b', str(batch_path), host], check=True, timeout=1200)
        finally:
            batch_path.unlink(missing_ok=True)
    with publication_lock(ssh):
        latest = REMOTE_ROOT + '/latest.json'
        old = ssh(f'if test -f {shlex.quote(latest)}; then cat -- {shlex.quote(latest)}; fi')
        assert_publishable(json.loads(old) if old else None, release)
        filename = f"Cadence-{release['versionName']}.apk"
        final = REMOTE_ROOT + '/releases/' + filename
        partial = final + '.part'
        ssh('mkdir -p -- ' + shlex.quote(REMOTE_ROOT + '/releases'))
        existing = ssh(f'if test -f {shlex.quote(final)}; then sha256sum -- {shlex.quote(final)}; fi')
        if existing:
            if existing.split()[0] != release['sha256']:
                raise ValueError('Refusing to overwrite a different immutable APK')
        else:
            put(directory / filename, partial)
            if ssh('sha256sum -- ' + shlex.quote(partial)).split()[0] != release['sha256']:
                raise ValueError('Transferred APK checksum mismatch')
            ssh('mv -- ' + shlex.quote(partial) + ' ' + shlex.quote(final))
        put(directory / 'latest.json', latest + '.part')
        expected_manifest = hashlib.sha256((directory / 'latest.json').read_bytes()).hexdigest()
        if ssh('sha256sum -- ' + shlex.quote(latest + '.part')).split()[0] != expected_manifest:
            raise ValueError('Transferred manifest checksum mismatch')
        ssh('mv -- ' + shlex.quote(latest + '.part') + ' ' + shlex.quote(latest))
        request = urllib.request.Request('https://riverains.top/api/app-updates/latest', headers={'Cache-Control': 'no-cache'})
        with urllib.request.urlopen(request, timeout=45) as response:
            if json.load(response) != release:
                raise ValueError('Public release metadata did not match the published artifact')
        if not check_download:
            print('Remote APK checksum and public release manifest verified', filename, flush=True)
            return
        request = urllib.request.Request(release['apkUrl'], method='HEAD')
        with urllib.request.urlopen(request, timeout=45) as response:
            if response.status != 200 or int(response.headers.get('Content-Length', '0')) != release['size']:
                raise ValueError('Public APK HEAD verification failed')
        print('Published and verified', filename, flush=True)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--release-dir', required=True, type=Path)
    parser.add_argument('--publish', action='store_true')
    parser.add_argument('--verify-manifest-only', action='store_true',
                        help='Verify remote hashes and public latest.json without requesting the APK endpoint')
    parser.add_argument('--identity', type=Path, default=ROOT / 'local-media/deploy/hostinger_ed25519')
    parser.add_argument('--known-hosts', type=Path, default=ROOT / 'local-media/deploy/known_hosts')
    args = parser.parse_args()
    release = validate_release(args.release_dir, (ROOT / 'android/signing-certificate.sha256').read_text().strip())
    if args.publish:
        publish(args.release_dir.resolve(), release, args.identity.resolve(), args.known_hosts.resolve(), check_download=not args.verify_manifest_only)
    else:
        print('Local release verified. No network or publication requested.')

if __name__ == '__main__':
    main()
