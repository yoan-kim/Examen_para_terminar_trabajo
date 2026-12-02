/**
 * Unified Single AudioContext + Master Soft Limiter + AirPods/Bluetooth Keep-Alive
 *
 * Why this eliminates MacBook Chrome + AirPods "띡, 띡" clicks:
 * 1. Both Spanish TTS audio and quiz SFX share ONE AudioContext (no competing macOS CoreAudio streams).
 * 2. A gentle DynamicsCompressor limiter prevents inter-sample peaks from clipping Bluetooth AAC frames.
 * 3. A sub-audible (-96 dBFS) keep-alive carrier keeps the macOS CoreAudio Bluetooth A2DP link smoothly
 *    open for 45 seconds after each sound so AirPods never tear down & flush its codec buffer right at
 *    the end of every Spanish word. Automatically fades out on idle or tab hide to save battery.
 */

let sharedCtx: AudioContext | null = null;
let masterInputGain: GainNode | null = null;
let masterLimiter: DynamicsCompressorNode | null = null;

// Bluetooth / AirPods A2DP silent keep-alive state
let keepAliveSource: AudioBufferSourceNode | null = null;
let keepAliveGain: GainNode | null = null;
let keepAliveBuffer: AudioBuffer | null = null;
let keepAliveIdleTimer: ReturnType<typeof setTimeout> | null = null;
let visibilityHooked = false;

const KEEP_ALIVE_IDLE_MS = 45_000;

export function getSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedCtx || sharedCtx.state === 'closed') {
    sharedCtx = new AudioCtx();
    masterInputGain = sharedCtx.createGain();
    masterInputGain.gain.setValueAtTime(0.95, sharedCtx.currentTime);

    masterLimiter = sharedCtx.createDynamicsCompressor();
    masterLimiter.threshold.setValueAtTime(-3, sharedCtx.currentTime);
    masterLimiter.knee.setValueAtTime(6, sharedCtx.currentTime);
    masterLimiter.ratio.setValueAtTime(4, sharedCtx.currentTime);
    masterLimiter.attack.setValueAtTime(0.003, sharedCtx.currentTime);
    masterLimiter.release.setValueAtTime(0.15, sharedCtx.currentTime);

    masterInputGain.connect(masterLimiter);
    masterLimiter.connect(sharedCtx.destination);

    // Reset keep-alive references if AudioContext was recreated
    keepAliveSource = null;
    keepAliveGain = null;
    keepAliveBuffer = null;
  }

  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }

  if (!visibilityHooked && typeof document !== 'undefined') {
    visibilityHooked = true;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stopBluetoothKeepAlive();
      }
    });
  }

  return sharedCtx;
}

export function getMasterInputNode(): AudioNode | null {
  const ctx = getSharedAudioContext();
  if (!ctx || !masterInputGain) return null;
  return masterInputGain;
}

function getOrCreateKeepAliveBuffer(ctx: AudioContext): AudioBuffer {
  if (keepAliveBuffer && keepAliveBuffer.sampleRate === ctx.sampleRate) {
    return keepAliveBuffer;
  }
  const length = ctx.sampleRate; // 1 second loop
  const buf = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buf.getChannelData(0);
  // Sub-audible -96 dBFS TPDF micro-dither (1.2e-5 amplitude — completely silent to human ears
  // and well below AirPods DAC noise floor, yet prevents macOS CoreAudio A2DP stream sleep pops).
  for (let i = 0; i < length; i++) {
    data[i] = (Math.random() - Math.random()) * 1.2e-5;
  }
  keepAliveBuffer = buf;
  return buf;
}

export function touchBluetoothKeepAlive(): void {
  const ctx = getSharedAudioContext();
  const master = getMasterInputNode();
  if (!ctx || !master) return;

  if (keepAliveIdleTimer) {
    clearTimeout(keepAliveIdleTimer);
  }
  keepAliveIdleTimer = setTimeout(() => {
    stopBluetoothKeepAlive();
  }, KEEP_ALIVE_IDLE_MS);

  if (keepAliveSource && keepAliveGain) {
    return;
  }

  try {
    const src = ctx.createBufferSource();
    src.buffer = getOrCreateKeepAliveBuffer(ctx);
    src.loop = true;

    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.0, now);
    gain.gain.linearRampToValueAtTime(1.0, now + 0.06);

    src.connect(gain);
    gain.connect(master);
    src.start(now);

    keepAliveSource = src;
    keepAliveGain = gain;
  } catch {
    // Ignore if AudioContext cannot start yet prior to user gesture
  }
}

export function stopBluetoothKeepAlive(): void {
  if (keepAliveIdleTimer) {
    clearTimeout(keepAliveIdleTimer);
    keepAliveIdleTimer = null;
  }

  if (!keepAliveSource || !keepAliveGain || !sharedCtx) {
    keepAliveSource = null;
    keepAliveGain = null;
    return;
  }

  const src = keepAliveSource;
  const gain = keepAliveGain;
  keepAliveSource = null;
  keepAliveGain = null;

  try {
    const now = sharedCtx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(0.0, now + 0.14);
    src.onended = () => {
      try {
        src.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
    };
    src.stop(now + 0.16);
  } catch {
    try {
      src.disconnect();
      gain.disconnect();
    } catch {
      // ignore
    }
  }
}
