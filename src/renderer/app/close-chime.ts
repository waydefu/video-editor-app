export function playCloseChime(): void {
  if (typeof AudioContext === "undefined") return;
  try {
    const context = new AudioContext();
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.055, context.currentTime + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.48);
    gain.connect(context.destination);
    [659.25, 783.99].forEach((frequency, index) => {
      const tone = context.createOscillator();
      tone.type = "sine";
      tone.frequency.value = frequency;
      tone.connect(gain);
      tone.start(context.currentTime + index * 0.14);
      tone.stop(context.currentTime + 0.32 + index * 0.14);
    });
    setTimeout(() => {
      void context.close();
    }, 650);
  } catch {
    // Sound is a friendly enhancement; close confirmation remains usable without it.
  }
}
