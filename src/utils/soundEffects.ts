import { useState, useEffect, useCallback } from 'react';
import { speakEcuadorSpanish, prefetchSpanishWord } from './tts';
import {
  getSharedAudioContext,
  getMasterInputNode,
  touchBluetoothKeepAlive,
} from './audioCore';

const SFX_STORAGE_KEY = 'es_sfx_enabled_v1';
const SFX_SYNC_EVENT = 'es-sfx-sync';

export function getSfxEnabled(): boolean {
  try {
    const val = localStorage.getItem(SFX_STORAGE_KEY);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
}

export function setSfxEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SFX_STORAGE_KEY, enabled ? 'true' : 'false');
    window.dispatchEvent(new Event(SFX_SYNC_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function useSoundEffects() {
  const [sfxEnabled, setSfxEnabledState] = useState<boolean>(() =>
    getSfxEnabled()
  );

  useEffect(() => {
    const onSync = () => setSfxEnabledState(getSfxEnabled());
    window.addEventListener(SFX_SYNC_EVENT, onSync);
    window.addEventListener('storage', onSync);
    return () => {
      window.removeEventListener(SFX_SYNC_EVENT, onSync);
      window.removeEventListener('storage', onSync);
    };
  }, []);

  const toggleSfx = useCallback(() => {
    const next = !getSfxEnabled();
    setSfxEnabled(next);
    setSfxEnabledState(next);
  }, []);

  return { sfxEnabled, toggleSfx };
}

/**
 * Helper: Schedules a click-free oscillator tone routed through the shared master limiter
 * that ramps smoothly to exact 0.0 amplitude before stopping and disconnects nodes on end.
 */
function scheduleCleanTone(
  ctx: AudioContext,
  master: AudioNode,
  params: {
    freq: number;
    startOffset: number;
    duration: number;
    peakGain: number;
    type?: OscillatorType;
  }
): void {
  const { freq, startOffset, duration, peakGain, type = 'sine' } = params;
  const now = ctx.currentTime;
  const t0 = now + startOffset;
  const attackEnd = t0 + Math.min(0.016, duration * 0.25);
  const expDecayEnd = t0 + Math.max(0.03, duration - 0.02);
  const zeroEnd = t0 + duration;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);

  // Start at true 0.0, smooth attack, exponential decay, then linear ramp to exact 0.0
  gain.gain.setValueAtTime(0.0, t0);
  gain.gain.linearRampToValueAtTime(peakGain, attackEnd);
  gain.gain.exponentialRampToValueAtTime(0.0001, expDecayEnd);
  gain.gain.linearRampToValueAtTime(0.0, zeroEnd);

  osc.connect(gain);
  gain.connect(master);

  osc.onended = () => {
    try {
      osc.disconnect();
      gain.disconnect();
    } catch {
      // ignore
    }
  };

  osc.start(t0);
  // Stop 10ms after gain has reached exact 0.0 so zero discontinuity can ever occur
  osc.stop(zeroEnd + 0.01);
}

/**
 * 4. 스피드 탭 정답: "띠링!" (맑은 2음 차임벨 — 230ms 내 완전 종료)
 */
export function playSpeedCorrectSound(): void {
  if (!getSfxEnabled()) return;
  const ctx = getSharedAudioContext();
  const master = getMasterInputNode();
  if (!ctx || !master) return;
  touchBluetoothKeepAlive();

  const notes = [
    { freq: 659.25, startOffset: 0.0, duration: 0.11 }, // E5 ("띠-")
    { freq: 987.77, startOffset: 0.07, duration: 0.16 }, // B5 ("-링!")
  ];

  notes.forEach(({ freq, startOffset, duration }) => {
    scheduleCleanTone(ctx, master, {
      freq,
      startOffset,
      duration,
      peakGain: 0.22,
      type: 'sine',
    });
  });
}

/**
 * 5. 오답 효과음: "띠딕!" (부드러운 2연타 버저음 — 240ms 내 완전 종료)
 */
export function playWrongSound(): void {
  if (!getSfxEnabled()) return;
  const ctx = getSharedAudioContext();
  const master = getMasterInputNode();
  if (!ctx || !master) return;
  touchBluetoothKeepAlive();

  const tones = [
    { freq: 311.13, startOffset: 0.0, duration: 0.1 }, // D#4 ("띠-")
    { freq: 233.08, startOffset: 0.09, duration: 0.15 }, // A#3 ("-딕!")
  ];

  tones.forEach(({ freq, startOffset, duration }) => {
    scheduleCleanTone(ctx, master, {
      freq,
      startOffset,
      duration,
      peakGain: 0.22,
      type: 'sine',
    });
  });
}

/**
 * 6. 철자 탭 타이핑 정답: 경쾌한 상승 아르페지오 차임 사운드 (290ms 내 완전 종료)
 */
export function playWriteCorrectSound(): void {
  if (!getSfxEnabled()) return;
  const ctx = getSharedAudioContext();
  const master = getMasterInputNode();
  if (!ctx || !master) return;
  touchBluetoothKeepAlive();

  const notes = [
    { freq: 523.25, startOffset: 0.0, duration: 0.1 }, // C5
    { freq: 659.25, startOffset: 0.045, duration: 0.11 }, // E5
    { freq: 783.99, startOffset: 0.09, duration: 0.12 }, // G5
    { freq: 1046.5, startOffset: 0.135, duration: 0.15 }, // C6
  ];

  notes.forEach(({ freq, startOffset, duration }) => {
    scheduleCleanTone(ctx, master, {
      freq,
      startOffset,
      duration,
      peakGain: 0.2,
      type: 'sine',
    });
  });
}

/**
 * 7. 시험 80점 이상 통과 시: 환영의 박수 소리 + 축하 팡파르
 */
export function playExamPassApplauseSound(): void {
  if (!getSfxEnabled()) return;
  const ctx = getSharedAudioContext();
  const master = getMasterInputNode();
  if (!ctx || !master) return;
  touchBluetoothKeepAlive();

  const now = ctx.currentTime;

  // 1) Triumphant fanfare chord progression (zero-click envelope)
  const fanfare = [
    { freq: 523.25, startOffset: 0.0, duration: 0.18 }, // C5
    { freq: 659.25, startOffset: 0.12, duration: 0.18 }, // E5
    { freq: 783.99, startOffset: 0.24, duration: 0.18 }, // G5
    { freq: 1046.5, startOffset: 0.36, duration: 0.72 }, // C6
    { freq: 783.99, startOffset: 0.36, duration: 0.72 }, // G5 harmony
    { freq: 1318.5, startOffset: 0.52, duration: 0.8 }, // E6 top note
  ];

  fanfare.forEach(({ freq, startOffset, duration }) => {
    scheduleCleanTone(ctx, master, {
      freq,
      startOffset,
      duration,
      peakGain: 0.18,
      type: 'sine',
    });
  });

  // 2) Synthesized multi-person applause bursts (filtered noise claps over 2.2s with zero-ending envelope)
  const bufferSize = Math.floor(ctx.sampleRate * 0.09);
  const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const output = noiseBuffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    const windowEnv = Math.sin((Math.PI * i) / (bufferSize - 1));
    output[i] =
      (Math.random() * 2 - 1) *
      Math.exp(-i / (bufferSize * 0.32)) *
      windowEnv;
  }

  const totalClaps = 34;
  for (let i = 0; i < totalClaps; i++) {
    const clapStart =
      now + 0.08 + (i / totalClaps) * 2.0 + Math.random() * 0.05;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(950 + Math.random() * 1000, clapStart);
    filter.Q.setValueAtTime(1.8, clapStart);

    const gain = ctx.createGain();
    const fadeOut = 1 - (i / totalClaps) * 0.45;
    gain.gain.setValueAtTime(0.0, clapStart);
    gain.gain.linearRampToValueAtTime(0.14 * fadeOut, clapStart + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, clapStart + 0.075);
    gain.gain.linearRampToValueAtTime(0.0, clapStart + 0.088);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(master);

    src.onended = () => {
      try {
        src.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
    };

    src.start(clapStart);
  }
}

let feedbackSpeakTimerId: ReturnType<typeof setTimeout> | null = null;

/**
 * 효과음 재생이 완전히 끝난 직후(동일 AudioContext에서 오실레이터 0.0 종료 후)
 * 서버 원어민 스페인어 발음을 이어서 재생
 */
export function playFeedbackAndSpeak(
  type: 'speed-correct' | 'write-correct' | 'wrong',
  spanishWord: string
): void {
  if (feedbackSpeakTimerId) {
    clearTimeout(feedbackSpeakTimerId);
    feedbackSpeakTimerId = null;
  }

  // Start prefetching immediately in parallel while the chime plays
  prefetchSpanishWord(spanishWord);

  if (type === 'speed-correct') {
    playSpeedCorrectSound();
  } else if (type === 'write-correct') {
    playWriteCorrectSound();
  } else {
    playWrongSound();
  }

  const delayMs = getSfxEnabled()
    ? type === 'write-correct'
      ? 315
      : 260
    : 0;

  feedbackSpeakTimerId = setTimeout(() => {
    feedbackSpeakTimerId = null;
    speakEcuadorSpanish(spanishWord);
  }, delayMs);
}
