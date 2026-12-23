import {
  MAIN_START_CUE_BASE_GAINS,
  MAIN_START_CUE_FREQUENCIES_HZ,
  mainStartCueSpec,
} from "../../shared/main-start-cue";

/** The two generated tones of 「正片即將開始」, timed as in the output. */
export function playMainStartCue(durationMs: number): void {
  const AudioContextCtor =
    window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextCtor) return;
  const context = new AudioContextCtor();
  const cue = mainStartCueSpec(durationMs);
  MAIN_START_CUE_FREQUENCIES_HZ.forEach((frequency, index) => {
    const tone = context.createOscillator();
    const gain = context.createGain();
    tone.type = "sine";
    tone.frequency.value = frequency;
    tone.connect(gain);
    gain.connect(context.destination);
    const start = context.currentTime + (index === 0 ? 0 : cue.secondDelaySeconds);
    const end = context.currentTime + cue.durationSeconds;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(MAIN_START_CUE_BASE_GAINS[index] * 0.7, start + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    tone.start(start);
    tone.stop(end);
  });
  window.setTimeout(() => void context.close(), cue.durationSeconds * 1_000 + 120);
}
