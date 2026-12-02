/**
 * Server-Backed Latin American / Ecuadorian Spanish (es-EC) Pronunciation Engine
 *
 * Completely bypasses browser window.speechSynthesis (eliminating macOS CoreAudio
 * speechsynthesisd & AirPods Bluetooth end-of-word "띡, 띡" clicks) by fetching
 * DSP-conditioned studio WAV audio from /api/tts and playing it through the shared
 * zero-click Web Audio pipeline.
 */

import {
  getSharedAudioContext,
  getMasterInputNode,
  touchBluetoothKeepAlive,
} from './audioCore';

export interface EcuadorVoiceStatus {
  locale: string;
  voiceName: string;
  isNativeEcuador: boolean;
}

const currentVoiceStatus: EcuadorVoiceStatus = {
  locale: 'es-EC',
  voiceName: 'Server Studio Neural (es-EC)',
  isNativeEcuador: true,
};

// Browser-side decoded AudioBuffer LRU cache (instant <10ms replay on hit)
const MAX_DECODED_CACHE = 400;
const decodedAudioCache = new Map<string, AudioBuffer>();
const rawWavCache = new Map<string, ArrayBuffer>();
const inFlightRawFetches = new Map<string, Promise<ArrayBuffer | null>>();

// Controlled background prefetch queue (low concurrency so interactive clicks stay snappy)
const MAX_BG_PREFETCH = 2;
const prefetchQueue: string[] = [];
const queuedKeys = new Set<string>();
let activeBgPrefetches = 0;

// Playback sequence & active clip handle (for smooth 20ms cross-fade/stop on rapid clicks)
let speakSeqId = 0;
let activeSource: AudioBufferSourceNode | null = null;
let activeClipGain: GainNode | null = null;

/**
 * Cleans gender slash notation (e.g. "médico/a" -> "médico") and stray symbols
 * so TTS audio is always clean across all study levels.
 */
export function sanitizeSpanishForTTS(rawText: string): string {
  return rawText
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\/[ao]\b/gi, '')
    .replace(/\([ao]\)/gi, '')
    .replace(/\//g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

function setDecodedCache(key: string, buffer: AudioBuffer): void {
  if (decodedAudioCache.has(key)) {
    decodedAudioCache.delete(key);
  } else if (decodedAudioCache.size >= MAX_DECODED_CACHE) {
    const oldest = decodedAudioCache.keys().next().value;
    if (oldest !== undefined) decodedAudioCache.delete(oldest);
  }
  decodedAudioCache.set(key, buffer);
}

function getDecodedCache(key: string): AudioBuffer | undefined {
  const hit = decodedAudioCache.get(key);
  if (!hit) return undefined;
  decodedAudioCache.delete(key);
  decodedAudioCache.set(key, hit);
  return hit;
}

function setRawWavCache(key: string, bytes: ArrayBuffer): void {
  if (rawWavCache.has(key)) {
    rawWavCache.delete(key);
  } else if (rawWavCache.size >= MAX_DECODED_CACHE) {
    const oldest = rawWavCache.keys().next().value;
    if (oldest !== undefined) rawWavCache.delete(oldest);
  }
  rawWavCache.set(key, bytes);
}

async function fetchWavBytes(cleanText: string): Promise<ArrayBuffer | null> {
  const cacheKey = cleanText.toLowerCase();
  const cachedRaw = rawWavCache.get(cacheKey);
  if (cachedRaw) return cachedRaw;

  const existing = inFlightRawFetches.get(cacheKey);
  if (existing) return existing;

  const fetchPromise = (async () => {
    try {
      const url = `/api/tts?text=${encodeURIComponent(cleanText)}`;
      const res = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'audio/wav' },
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.warn(
          `[TTS] Server returned ${res.status} for "${cleanText}":`,
          errText
        );
        return null;
      }
      const bytes = await res.arrayBuffer();
      if (!bytes || bytes.byteLength < 44) {
        console.warn(`[TTS] Empty WAV received for "${cleanText}"`);
        return null;
      }
      setRawWavCache(cacheKey, bytes);
      return bytes;
    } catch (err) {
      console.warn(`[TTS] Network error fetching "${cleanText}":`, err);
      return null;
    } finally {
      inFlightRawFetches.delete(cacheKey);
    }
  })();

  inFlightRawFetches.set(cacheKey, fetchPromise);
  return fetchPromise;
}

async function getDecodedAudioBuffer(
  ctx: AudioContext,
  cleanText: string
): Promise<AudioBuffer | null> {
  const cacheKey = cleanText.toLowerCase();
  const cached = getDecodedCache(cacheKey);
  if (cached) return cached;

  const rawBytes = await fetchWavBytes(cleanText);
  if (!rawBytes) return null;

  try {
    // Always slice(0) because decodeAudioData detaches the passed ArrayBuffer
    const decoded = await ctx.decodeAudioData(rawBytes.slice(0));
    setDecodedCache(cacheKey, decoded);
    return decoded;
  } catch (err) {
    console.warn(`[TTS] Failed to decode WAV for "${cleanText}":`, err);
    rawWavCache.delete(cacheKey);
    return null;
  }
}

/**
 * Smoothly fades out any currently playing Spanish word over 20ms before stopping
 * so rapid clicking never produces a waveform discontinuity click.
 */
export function stopCurrentSpanishAudio(): void {
  const src = activeSource;
  const gain = activeClipGain;
  activeSource = null;
  activeClipGain = null;

  if (!src || !gain) return;

  const ctx = getSharedAudioContext();
  if (!ctx) {
    try {
      src.stop();
      src.disconnect();
      gain.disconnect();
    } catch {
      // ignore
    }
    return;
  }

  try {
    const now = ctx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(0.0, now + 0.02);
    src.stop(now + 0.03);
  } catch {
    try {
      src.disconnect();
      gain.disconnect();
    } catch {
      // ignore
    }
  }
}

function playDecodedBuffer(
  ctx: AudioContext,
  master: AudioNode,
  buffer: AudioBuffer
): void {
  stopCurrentSpanishAudio();
  touchBluetoothKeepAlive();

  const source = ctx.createBufferSource();
  source.buffer = buffer;

  const clipGain = ctx.createGain();
  const now = ctx.currentTime;
  const fadeInSec = 0.01;
  const clipDuration = buffer.duration;

  // Smooth 10ms attack envelope; tail fade-out (35ms) + 200ms silence are already baked into the WAV,
  // and we also guarantee clipGain sits at 0.0 right at the end of the buffer for double safety.
  clipGain.gain.setValueAtTime(0.0, now);
  clipGain.gain.linearRampToValueAtTime(1.0, now + fadeInSec);
  if (clipDuration > 0.06) {
    clipGain.gain.setValueAtTime(1.0, now + clipDuration - 0.025);
    clipGain.gain.linearRampToValueAtTime(0.0, now + clipDuration - 0.002);
  }

  source.connect(clipGain);
  clipGain.connect(master);

  activeSource = source;
  activeClipGain = clipGain;

  source.onended = () => {
    if (activeSource === source) {
      activeSource = null;
      activeClipGain = null;
    }
    try {
      source.disconnect();
      clipGain.disconnect();
    } catch {
      // ignore
    }
  };

  source.start(now);
}

function pumpPrefetchQueue(): void {
  while (activeBgPrefetches < MAX_BG_PREFETCH && prefetchQueue.length > 0) {
    const text = prefetchQueue.shift();
    if (!text) break;
    const key = text.toLowerCase();
    if (decodedAudioCache.has(key) || rawWavCache.has(key)) {
      queuedKeys.delete(key);
      continue;
    }

    activeBgPrefetches++;
    fetchWavBytes(text)
      .catch(() => {})
      .finally(() => {
        activeBgPrefetches = Math.max(0, activeBgPrefetches - 1);
        queuedKeys.delete(key);
        pumpPrefetchQueue();
      });
  }
}

/**
 * Immediately prefetches a single Spanish word into the client WAV cache.
 */
export function prefetchSpanishWord(rawText: string): void {
  if (typeof window === 'undefined') return;
  const cleanText = sanitizeSpanishForTTS(rawText);
  if (!cleanText) return;
  const key = cleanText.toLowerCase();
  if (decodedAudioCache.has(key) || rawWavCache.has(key)) return;
  void fetchWavBytes(cleanText);
}

/**
 * Quietly prefetches a list of Spanish words (e.g. current study round) in the
 * background with controlled concurrency so speaker clicks play instantaneously.
 */
export function prefetchSpanishWords(rawTexts: string[]): void {
  if (typeof window === 'undefined') return;
  for (const raw of rawTexts) {
    const cleanText = sanitizeSpanishForTTS(raw);
    if (!cleanText) continue;
    const key = cleanText.toLowerCase();
    if (
      decodedAudioCache.has(key) ||
      rawWavCache.has(key) ||
      queuedKeys.has(key)
    ) {
      continue;
    }
    queuedKeys.add(key);
    prefetchQueue.push(cleanText);
  }
  pumpPrefetchQueue();
}

export function initEcuadorTTS(): EcuadorVoiceStatus {
  // Server-backed TTS requires no browser voice enumeration
  return currentVoiceStatus;
}

/**
 * Speaks a Spanish word or phrase using the server-synthesized studio WAV engine
 * and the Bluetooth/AirPods zero-click Web Audio pipeline.
 */
export function speakEcuadorSpanish(rawText: string): void {
  if (typeof window === 'undefined') return;

  const cleanText = sanitizeSpanishForTTS(rawText);
  if (!cleanText) return;

  const ctx = getSharedAudioContext();
  const master = getMasterInputNode();
  if (!ctx || !master) return;

  // Unlock AudioContext & activate AirPods keep-alive synchronously inside the user gesture
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  touchBluetoothKeepAlive();

  const currentSeq = ++speakSeqId;
  const cacheKey = cleanText.toLowerCase();

  // Fast path: already decoded in memory -> play immediately with zero delay
  const instantBuffer = getDecodedCache(cacheKey);
  if (instantBuffer) {
    playDecodedBuffer(ctx, master, instantBuffer);
    return;
  }

  // Smoothly stop previous speech immediately while fetching the new word
  stopCurrentSpanishAudio();

  void getDecodedAudioBuffer(ctx, cleanText).then((buffer) => {
    if (!buffer || currentSeq !== speakSeqId) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    playDecodedBuffer(ctx, master, buffer);
  });
}

export function getEcuadorVoiceStatus(): EcuadorVoiceStatus {
  return currentVoiceStatus;
}
