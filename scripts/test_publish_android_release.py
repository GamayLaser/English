import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('publisher', Path(__file__).with_name('publish-android-release.py'))
publisher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publisher)

class PublicationTests(unittest.TestCase):
    def fixture(self, directory):
        data = b'CI-verified APK fixture'
        release = {'schemaVersion': 1, 'applicationId': 'com.gamay.english', 'versionCode': 3,
                   'versionName': '1.2.0', 'apkUrl': 'https://riverains.top/api/app-updates/releases/Cadence-1.2.0.apk',
                   'size': len(data), 'sha256': hashlib.sha256(data).hexdigest(), 'signerSha256': 'a' * 64,
                   'minAndroidSdk': 26, 'publishedAt': '2026-12-09T00:00:00Z', 'releaseNotes': ['Update']}
        (directory / 'Cadence-1.2.0.apk').write_bytes(data)
        (directory / 'latest.json').write_text(json.dumps(release), encoding='utf-8')
        return release

    def test_local_artifact_is_checked_before_any_network_access(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            release = self.fixture(directory)
            self.assertEqual(publisher.validate_release(directory, 'a' * 64), release)
            (directory / 'Cadence-1.2.0.apk').write_bytes(b'truncated')
            with self.assertRaises(ValueError): publisher.validate_release(directory, 'a' * 64)

    def test_wrong_signer_or_download_location_cannot_be_published(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            release = self.fixture(directory)
            with self.assertRaises(ValueError): publisher.validate_release(directory, 'b' * 64)
            release['apkUrl'] = 'https://evil.test/Cadence-1.2.0.apk'
            (directory / 'latest.json').write_text(json.dumps(release), encoding='utf-8')
            with self.assertRaises(ValueError): publisher.validate_release(directory, 'a' * 64)

    def test_published_versions_and_files_are_immutable(self):
        current = {'versionCode': 3, 'sha256': 'a' * 64, 'signerSha256': 'b' * 64}
        publisher.assert_publishable(None, current)
        publisher.assert_publishable(current, current.copy())
        publisher.assert_publishable(current, {**current, 'versionCode': 4, 'sha256': 'c' * 64})
        for candidate in [{**current, 'versionCode': 2}, {**current, 'sha256': 'c' * 64}, {**current, 'versionCode': 4, 'signerSha256': 'c' * 64}]:
            with self.assertRaises(ValueError): publisher.assert_publishable(current, candidate)

    def test_remote_lock_is_not_removed_by_a_competing_publisher_and_releases_after_failure(self):
        busy_calls = []
        def busy(command):
            busy_calls.append(command)
            return 'busy' if 'if mkdir' in command else ''
        with self.assertRaises(ValueError):
            with publisher.publication_lock(busy): self.fail('a competing publisher must not enter')
        self.assertFalse(any(command.startswith('rmdir') for command in busy_calls))
        acquired_calls = []
        def acquired(command):
            acquired_calls.append(command)
            return 'acquired' if 'if mkdir' in command else ''
        with self.assertRaises(RuntimeError):
            with publisher.publication_lock(acquired): raise RuntimeError('upload failed')
        self.assertTrue(acquired_calls[-1].startswith('rmdir'))

if __name__ == '__main__': unittest.main()
