let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  try {
    if (typeof window === 'undefined') return null;
    if (!audioCtx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      audioCtx = new Ctor();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    return audioCtx;
  } catch {
    return null;
  }
}

export function playScanFeedback(kind: 'found' | 'duplicate' | 'not_found'): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (kind === 'found') navigator.vibrate(60);
      else if (kind === 'duplicate') navigator.vibrate([50, 40, 50]);
      else navigator.vibrate([120, 60, 120]);
    }
  } catch {
    // ignore vibration errors on unsupported browsers
  }

  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const playTone = (freq: number, start: number, duration: number, type: OscillatorType = 'sine') => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.12, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration);
  };

  if (kind === 'found') {
    playTone(880, now, 0.09);
    playTone(1320, now + 0.08, 0.12);
  } else if (kind === 'duplicate') {
    playTone(620, now, 0.09, 'triangle');
    playTone(620, now + 0.12, 0.09, 'triangle');
  } else {
    playTone(300, now, 0.18, 'sawtooth');
  }
}
