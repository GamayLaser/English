#!/usr/bin/env bash
set -euo pipefail
mkdir -p artifacts/android-qa
adb shell wm size 1080x2340
adb shell wm density 440
trap 'adb shell wm size reset >/dev/null 2>&1 || true; adb shell wm density reset >/dev/null 2>&1 || true' EXIT
run_instrumentation() {
  local class="$1" evidence="$2"
  adb shell am instrument -w -r -e class "$class" com.gamay.english.test/androidx.test.runner.AndroidJUnitRunner | tee "artifacts/android-qa/$evidence.txt"
  if ! grep -Eq '^OK \([1-9][0-9]* tests?\)' "artifacts/android-qa/$evidence.txt"; then
    adb exec-out screencap -p > "artifacts/android-qa/$evidence-failure.png" || true
    adb logcat -b crash -d > "artifacts/android-qa/$evidence-crash.txt" || true
    exit 1
  fi
}
run_instrumentation com.gamay.english.BackgroundPlaybackServiceTest background-playback
run_instrumentation com.gamay.english.OfflineDownloadsUiTest offline-downloads-ui
adb pull /sdcard/Android/data/com.gamay.english/files/qa-downloads artifacts/android-qa/downloads || true
echo 'PASS: native background playback controls and packaged offline-download UI flows.'
