#!/usr/bin/env bash
set -euo pipefail
mkdir -p artifacts/android-qa
adb shell wm size 1080x2340
adb shell wm density 440
trap 'adb shell wm size reset >/dev/null 2>&1 || true; adb shell wm density reset >/dev/null 2>&1 || true' EXIT
failed=0
run_instrumentation() {
  local class="$1" evidence="$2"
  if ! adb shell am instrument -w -r -e class "$class" com.gamay.english.test/androidx.test.runner.AndroidJUnitRunner | tee "artifacts/android-qa/$evidence.txt"; then failed=1; fi
  if ! grep -Eq '^OK \([1-9][0-9]* tests?\)' "artifacts/android-qa/$evidence.txt"; then
    adb exec-out screencap -p > "artifacts/android-qa/$evidence-failure.png" || true
    adb logcat -b crash -d > "artifacts/android-qa/$evidence-crash.txt" || true
    failed=1
  fi
}
# Record only the CI virtual sink, never a microphone. Check for the 440 Hz WAV after Home.
parec --device=cadence.monitor --format=s16le --rate=8000 --channels=1 --raw > "$RUNNER_TEMP/playback.pcm" &
monitor=$!
PYTHONPATH="$RUNNER_TEMP" "$RUNNER_TEMP/speaker/bin/python" scripts/ci-emulator-output.py "$RUNNER_TEMP/emulator.pcm" &
speaker=$!
pactl list short sink-inputs
run_instrumentation com.gamay.english.BackgroundPlaybackServiceTest background-playback
kill "$speaker" || true
wait "$speaker" || true
kill "$monitor" || true
wait "$monitor" || true
adb logcat -d -s CadencePlayback:I > artifacts/android-qa/playback-events.txt
for hz in 440 880; do
  if ! python3 scripts/check-playback-tone.py "$RUNNER_TEMP/emulator.pcm" "$hz" | tee "artifacts/android-qa/emulator-$hz.txt"; then
    python3 scripts/check-playback-tone.py "$RUNNER_TEMP/playback.pcm" "$hz" | tee "artifacts/android-qa/playback-$hz.txt" || failed=1
  fi
done
run_instrumentation com.gamay.english.OfflineDownloadsUiTest offline-downloads-ui
adb pull /sdcard/Android/data/com.gamay.english/files/qa-downloads artifacts/android-qa/downloads || true
if [ "$failed" -ne 0 ]; then exit 1; fi
echo 'PASS: native background playback controls and packaged offline-download UI flows.'
