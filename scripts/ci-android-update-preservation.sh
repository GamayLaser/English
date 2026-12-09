#!/usr/bin/env bash
set -euo pipefail
mkdir -p artifacts/android-qa
adb install -r "$RUNNER_TEMP/cadence-before.apk"
adb install -r android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell am instrument -w -r -e class com.gamay.english.AppUpdatePreservationTest#seedBeforeUpgrade com.gamay.english.test/androidx.test.runner.AndroidJUnitRunner | tee artifacts/android-qa/seed.txt
if ! grep -Eq '^OK \(1 test\)' artifacts/android-qa/seed.txt; then
  echo 'Cache seeding instrumentation failed.' >&2
  exit 1
fi
adb shell am force-stop com.gamay.english
# Deliberately update (-r). Never uninstall or clear application data.
adb install -r "$RUNNER_TEMP/cadence-after.apk"
adb shell am instrument -w -r -e class com.gamay.english.AppUpdatePreservationTest#verifyAfterUpgrade com.gamay.english.test/androidx.test.runner.AndroidJUnitRunner | tee artifacts/android-qa/verify.txt
if ! grep -Eq '^OK \(1 test\)' artifacts/android-qa/verify.txt; then
  echo 'Existing data did not pass the post-upgrade checks.' >&2
  exit 1
fi
adb exec-out screencap -p > artifacts/android-qa/after-upgrade.png
echo 'PASS: offline bytes, offline registry and learning record survived the signed APK upgrade.'
