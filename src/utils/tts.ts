/**
 * 3-Tier Resilient Zero-Click Latin American / Ecuadorian Spanish (es-EC) Pronunciation Engine
 *
 * Works across ALL deployment environments (AI Studio Express, Vercel Serverless, GitHub Pages)
 * and ALL devices (MacBook Chrome + AirPods, MacBook Safari, Windows, mobile) without ever
 * going silent or emitting MacBook/AirPods end-of-word "띡, 띡" pops:
 *
 *  - Tier 1 (Primary): Same-origin /api/tts (Gemini Studio WAV or Vercel/Express Spanish MP3 proxy)
 *    decoded into Web Audio AudioBuffer with 35ms cosine fade-out + 200ms pure digital silence tail.
 *  - Tier 2 (Static-Host Auto-Fallback, e.g. GitHub Pages): Native Spanish neural MP3 via <audio>
 *    (referrerPolicy="no-referrer") while AudioCore's 45s AirPods Bluetooth Keep-Alive stays active.
 *  - Tier 3 (Offline / Final Safety Net): Filtered browser speechSynthesis (macOS Eloquence voices
 *    blacklisted, Google/Natural/Paulina prioritized, AirPods Keep-Alive active).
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

// Browser-side decoded & DSP-conditioned AudioBuffer LRU cache
const MAX_DECODED_CACHE = 400;
const decodedAudioCache = new Map<string, AudioBuffer>();
const rawAudioCache = new Map<string, ArrayBuffer>();
const inFlightRawFetches = new Map<string, Promise<ArrayBuffer | null>>();

// Circuit breaker for static hosts (GitHub Pages or deployments where /api/tts is unavailable)
const SERVER_RETRY_COOLDOWN_MS = 60_000;
let serverUnavailableUntil = 0;

// Controlled background prefetch queue
const MAX_BG_PREFETCH = 2;
const prefetchQueue: string[] = [];
const queuedKeys = new Set<string>();
let activeBgPrefetches = 0;

// Active playback handles across all 3 tiers
let speakSeqId = 0;
let activeSource: AudioBufferSourceNode | null = null;
let activeClipGain: GainNode | null = null;
let activeHtmlAudio: HTMLAudioElement | null = null;
let activeHtmlWatchdog: ReturnType<typeof setTimeout> | null = null;
let activeUtterance: SpeechSynthesisUtterance | null = null;
let speechCancelTimer: ReturnType<typeof setTimeout> | null = null;
let selectedBrowserVoice: SpeechSynthesisVoice | null = null;

// Tier 3 macOS Eloquence / novelty voice blacklist
const MACOS_BLACKLIST_VOICE_PATTERNS = [
  'eloquence',
  'speech.synthesis.voice',
  'eddy',
  'flo',
  'grandma',
  'grandpa',
  'reed',
  'rocko',
  'sandy',
  'shelley',
  'albert',
  'bad news',
  'bahh',
  'bells',
  'boing',
  'bubbles',
  'cellos',
  'good news',
  'jester',
  'organ',
  'superstar',
  'trinoids',
  'whisper',
  'wobble',
  'zarvox',
  'fred',
  'junior',
  'kathy',
  'princess',
  'ralph',
  '할머니',
  '할아버지',
  '에디',
  '플로',
  '리드',
  '로코',
  '샌디',
  '셸리',
  '광대',
  '속삭임',
  '종소리',
  '오르간',
  '거품',
  '희소식',
  '나쁜 소식',
  '슈퍼스타',
  '흔들림',
  '첼로',
  '보잉',
  '트리노이드',
];

const VERIFIED_HUMAN_VOICE_PATTERNS = [
  'google',
  'natural',
  'siri',
  'paulina',
  'juan',
  'jimena',
  'soledad',
  'carlos',
  'diego',
  'francisca',
  'marisol',
  'mónica',
  'monica',
  'jorge',
  'sabina',
  'dalia',
  'andrea',
  'salomé',
  'salome',
  'paloma',
  'helena',
  'laura',
  'pablo',
  'alvaro',
  'elvira',
  'camila',
  'sebastian',
  '파울리나',
  '후안',
  '모니카',
  '호르헤',
  '카를로스',
  '디에고',
];

const PRIORITY_LATAM_LOCALES = [
  'es-ec',
  'es-co',
  'es-pe',
  'es-us',
  'es-mx',
  'es-419',
  'es-cl',
  'es-bo',
  'es-ve',
  'es-ar',
];

function isKnownStaticOnlyHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host.endsWith('.github.io');
}

function isServerTtsAllowedNow(): boolean {
  if (isKnownStaticOnlyHost()) return false;
  return Date.now() >= serverUnavailableUntil;
}

function markServerTtsUnavailable(): void {
  serverUnavailableUntil = Date.now() + SERVER_RETRY_COOLDOWN_MS;
  // Clear pending background prefetches so static hosts don't spam 404s
  prefetchQueue.length = 0;
  queuedKeys.clear();
}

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

function isBlacklistedVoice(v: SpeechSynthesisVoice): boolean {
  const lowerName = v.name.toLowerCase();
  const lowerUri = (v.voiceURI || '').toLowerCase();
  return MACOS_BLACKLIST_VOICE_PATTERNS.some(
    (pat) => lowerName.includes(pat) || lowerUri.includes(pat)
  );
}

function isVerifiedHumanVoice(v: SpeechSynthesisVoice): boolean {
  if (isBlacklistedVoice(v)) return false;
  const lowerName = v.name.toLowerCase();
  const lowerUri = (v.voiceURI || '').toLowerCase();
  return (
    VERIFIED_HUMAN_VOICE_PATTERNS.some(
      (pat) => lowerName.includes(pat) || lowerUri.includes(pat)
    ) ||
    lowerUri.includes('com.apple.voice.') ||
    lowerUri.includes('com.apple.ttsbundle.')
  );
}

function isCloudOrEnhancedVoice(v: SpeechSynthesisVoice): boolean {
  if (isBlacklistedVoice(v)) return false;
  const lowerName = v.name.toLowerCase();
  const lowerUri = (v.voiceURI || '').toLowerCase();
  return (
    v.localService === false ||
    lowerName.includes('google') ||
    lowerName.includes('natural') ||
    lowerName.includes('online') ||
    lowerName.includes('premium') ||
    lowerName.includes('enhanced') ||
    lowerName.includes('siri') ||
    lowerUri.includes('.premium') ||
    lowerUri.includes('.enhanced')
  );
}

function pickBestBrowserVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return null;
  }
  const rawVoices = window.speechSynthesis.getVoices();
  if (!rawVoices || rawVoices.length === 0) return null;

  const normalizeLang = (lang: string) => lang.replace('_', '-').toLowerCase();
  const spanishVoices = rawVoices.filter(
    (v) => normalizeLang(v.lang).startsWith('es') && !isBlacklistedVoice(v)
  );
  const pool = spanishVoices.length > 0 ? spanishVoices : rawVoices;

  for (const loc of PRIORITY_LATAM_LOCALES) {
    const hit = pool.find(
      (v) =>
        normalizeLang(v.lang).startsWith(loc) && isCloudOrEnhancedVoice(v)
    );
    if (hit) return hit;
  }

  const anyCloud = pool.find(
    (v) => normalizeLang(v.lang).startsWith('es') && isCloudOrEnhancedVoice(v)
  );
  if (anyCloud) return anyCloud;

  for (const loc of PRIORITY_LATAM_LOCALES) {
    const hit = pool.find(
      (v) => normalizeLang(v.lang).startsWith(loc) && isVerifiedHumanVoice(v)
    );
    if (hit) return hit;
  }

  const anyHuman = pool.find(
    (v) => normalizeLang(v.lang).startsWith('es') && isVerifiedHumanVoice(v)
  );
  if (anyHuman) return anyHuman;

  return pool.find((v) => normalizeLang(v.lang).startsWith('es')) || null;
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

function setRawAudioCache(key: string, bytes: ArrayBuffer): void {
  if (rawAudioCache.has(key)) {
    rawAudioCache.delete(key);
  } else if (rawAudioCache.size >= MAX_DECODED_CACHE) {
    const oldest = rawAudioCache.keys().next().value;
    if (oldest !== undefined) rawAudioCache.delete(oldest);
  }
  rawAudioCache.set(key, bytes);
}

/**
 * Guarantees every decoded AudioBuffer (whether Gemini WAV or Vercel MP3 proxy) has:
 *  - 20ms pure digital silence lead-in
 *  - 8ms cosine fade-in + 35ms cosine fade-out on speech tail
 *  - 200ms pure digital silence tail so AirPods Bluetooth AAC never emits end-of-word pops.
 */
function conditionDecodedBufferForBluetooth(
  ctx: AudioContext,
  raw: AudioBuffer
): AudioBuffer {
  const sr = raw.sampleRate;
  const chCount = raw.numberOfChannels;
  const origLen = raw.length;
  if (origLen <= 0) return raw;

  // Find last active frame above -54 dBFS (0.002)
  let lastActive = origLen - 1;
  outer: for (let f = origLen - 1; f >= 0; f--) {
    for (let ch = 0; ch < chCount; ch++) {
      if (Math.abs(raw.getChannelData(ch)[f]) >= 0.002) {
        lastActive = f;
        break outer;
      }
    }
  }

  const effectiveLen = Math.min(
    origLen,
    Math.max(Math.floor(sr * 0.12), lastActive + Math.floor(sr * 0.045))
  );
  const leadPad = Math.floor(sr * 0.02);
  const tailPad = Math.floor(sr * 0.2);
  const outLen = leadPad + effectiveLen + tailPad;

  const outBuf = ctx.createBuffer(chCount, outLen, sr);
  const fadeInLen = Math.min(
    Math.floor(sr * 0.008),
    Math.floor(effectiveLen * 0.15)
  );
  const fadeOutLen = Math.min(
    Math.floor(sr * 0.035),
    Math.floor(effectiveLen * 0.35)
  );

  for (let ch = 0; ch < chCount; ch++) {
    const src = raw.getChannelData(ch);
    const dst = outBuf.getChannelData(ch);
    // dst is zero-initialized (leadPad & tailPad stay exact 0.0)
    for (let f = 0; f < effectiveLen; f++) {
      let env = 1.0;
      if (fadeInLen > 0 && f < fadeInLen) {
        env *= 0.5 * (1 - Math.cos((Math.PI * f) / fadeInLen));
      }
      const fromEnd = effectiveLen - 1 - f;
      if (fadeOutLen > 0 && fromEnd < fadeOutLen) {
        env *= 0.5 * (1 - Math.cos((Math.PI * fromEnd) / fadeOutLen));
      }
      dst[leadPad + f] = src[f] * env;
    }
  }

  return outBuf;
}

async function fetchServerAudioBytes(
  cleanText: string
): Promise<ArrayBuffer | null> {
  if (!isServerTtsAllowedNow()) return null;

  const cacheKey = cleanText.toLowerCase();
  const cachedRaw = rawAudioCache.get(cacheKey);
  if (cachedRaw) return cachedRaw;

  const existing = inFlightRawFetches.get(cacheKey);
  if (existing) return existing;

  const fetchPromise = (async () => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6500);
      const url = `/api/tts?text=${encodeURIComponent(cleanText)}`;
      const res = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'audio/wav, audio/mpeg, audio/*' },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !ct.startsWith('audio/')) {
        // 404 or SPA HTML rewrite means this deployment has no /api/tts backend
        if (res.status === 404 || ct.includes('text/html')) {
          markServerTtsUnavailable();
        }
        return null;
      }

      const bytes = await res.arrayBuffer();
      if (!bytes || bytes.byteLength < 64) {
        return null;
      }
      setRawAudioCache(cacheKey, bytes);
      return bytes;
    } catch {
      return null;
    } finally {
      inFlightRawFetches.delete(cacheKey);
    }
  })();

  inFlightRawFetches.set(cacheKey, fetchPromise);
  return fetchPromise;
}

async function getDecodedServerBuffer(
  ctx: AudioContext,
  cleanText: string
): Promise<AudioBuffer | null> {
  const cacheKey = cleanText.toLowerCase();
  const cached = getDecodedCache(cacheKey);
  if (cached) return cached;

  const rawBytes = await fetchServerAudioBytes(cleanText);
  if (!rawBytes) return null;

  try {
    const rawDecoded = await ctx.decodeAudioData(rawBytes.slice(0));
    const conditioned = conditionDecodedBufferForBluetooth(ctx, rawDecoded);
    setDecodedCache(cacheKey, conditioned);
    return conditioned;
  } catch {
    rawAudioCache.delete(cacheKey);
    return null;
  }
}

/**
 * Smoothly stops any active playback across Web Audio, HTMLAudio, and speechSynthesis.
 */
export function stopCurrentSpanishAudio(): void {
  // 1. Stop Web Audio buffer source with 20ms zero-click fade-out
  const src = activeSource;
  const gain = activeClipGain;
  activeSource = null;
  activeClipGain = null;

  if (src && gain) {
    const ctx = getSharedAudioContext();
    if (ctx) {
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
  }

  // 2. Stop Tier 2 HTMLAudioElement
  if (activeHtmlWatchdog) {
    clearTimeout(activeHtmlWatchdog);
    activeHtmlWatchdog = null;
  }
  if (activeHtmlAudio) {
    try {
      activeHtmlAudio.onplaying = null;
      activeHtmlAudio.onerror = null;
      activeHtmlAudio.onended = null;
      activeHtmlAudio.pause();
      activeHtmlAudio.src = '';
    } catch {
      // ignore
    }
    activeHtmlAudio = null;
  }

  // 3. Stop Tier 3 speechSynthesis (only if active to avoid CoreAudio reset clicks)
  if (speechCancelTimer) {
    clearTimeout(speechCancelTimer);
    speechCancelTimer = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) {
      try {
        synth.cancel();
      } catch {
        // ignore
      }
    }
  }
  activeUtterance = null;
}

async function playDecodedBuffer(
  ctx: AudioContext,
  master: AudioNode,
  buffer: AudioBuffer,
  seqId: number
): Promise<void> {
  if (seqId !== speakSeqId) return;

  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      // continue
    }
  }
  if (seqId !== speakSeqId) return;

  stopCurrentSpanishAudio();
  touchBluetoothKeepAlive();

  const source = ctx.createBufferSource();
  source.buffer = buffer;

  const clipGain = ctx.createGain();
  const now = ctx.currentTime;
  const clipDuration = buffer.duration;

  clipGain.gain.setValueAtTime(0.0, now);
  clipGain.gain.linearRampToValueAtTime(1.0, now + 0.01);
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

/**
 * Tier 3 Fallback: Filtered natural browser speechSynthesis while AirPods Keep-Alive
 * stays open on AudioCore so Bluetooth A2DP never tears down at end-of-word.
 */
function playTier3BrowserSpeech(cleanText: string, seqId: number): void {
  if (seqId !== speakSeqId) return;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

  touchBluetoothKeepAlive();
  const synth = window.speechSynthesis;
  const wasSpeaking = synth.speaking || synth.pending;

  if (wasSpeaking) {
    try {
      synth.cancel();
    } catch {
      // ignore
    }
  }

  const startUtterance = () => {
    if (seqId !== speakSeqId) return;
    if (!selectedBrowserVoice) {
      selectedBrowserVoice = pickBestBrowserVoice();
    }

    const utterance = new SpeechSynthesisUtterance(cleanText);
    activeUtterance = utterance;

    if (selectedBrowserVoice) {
      utterance.voice = selectedBrowserVoice;
      utterance.lang = selectedBrowserVoice.lang || 'es-MX';
      utterance.rate = selectedBrowserVoice.localService ? 1.0 : 0.94;
    } else {
      utterance.lang = 'es-MX';
      utterance.rate = 1.0;
    }

    utterance.pitch = 1.0;
    utterance.volume = 0.92;

    const cleanup = () => {
      if (activeUtterance === utterance) {
        activeUtterance = null;
      }
      // Refresh AirPods keep-alive right as speech finishes so Bluetooth stays locked smoothly
      touchBluetoothKeepAlive();
    };
    utterance.onend = cleanup;
    utterance.onerror = cleanup;

    try {
      synth.speak(utterance);
    } catch {
      cleanup();
    }
  };

  if (wasSpeaking) {
    speechCancelTimer = setTimeout(startUtterance, 55);
  } else {
    startUtterance();
  }
}

/**
 * Tier 2 Fallback (Static hosts like GitHub Pages):
 * Clean Latin American Spanish MP3 played via <audio> while AirPods Keep-Alive stays active.
 * Automatically falls through to Tier 3 if offline or blocked.
 */
function playTier2HtmlAudio(cleanText: string, seqId: number): void {
  if (seqId !== speakSeqId) return;
  if (typeof window === 'undefined' || typeof Audio === 'undefined') {
    playTier3BrowserSpeech(cleanText, seqId);
    return;
  }

  stopCurrentSpanishAudio();
  touchBluetoothKeepAlive();

  const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=es-419&q=${encodeURIComponent(
    cleanText
  )}`;

  const audio = new Audio();
  audio.setAttribute('referrerpolicy', 'no-referrer');
  audio.preload = 'auto';
  audio.volume = 0.92;
  audio.src = url;
  activeHtmlAudio = audio;

  let settled = false;
  const fallbackToTier3 = () => {
    if (settled) return;
    settled = true;
    if (activeHtmlWatchdog) {
      clearTimeout(activeHtmlWatchdog);
      activeHtmlWatchdog = null;
    }
    if (activeHtmlAudio === audio) {
      try {
        audio.pause();
        audio.src = '';
      } catch {
        // ignore
      }
      activeHtmlAudio = null;
    }
    if (seqId === speakSeqId) {
      playTier3BrowserSpeech(cleanText, seqId);
    }
  };

  audio.onplaying = () => {
    settled = true;
    if (activeHtmlWatchdog) {
      clearTimeout(activeHtmlWatchdog);
      activeHtmlWatchdog = null;
    }
    touchBluetoothKeepAlive();
  };

  audio.onended = () => {
    if (activeHtmlAudio === audio) {
      activeHtmlAudio = null;
    }
    touchBluetoothKeepAlive();
  };

  audio.onerror = () => {
    fallbackToTier3();
  };

  activeHtmlWatchdog = setTimeout(() => {
    fallbackToTier3();
  }, 2200);

  audio.play().catch(() => {
    fallbackToTier3();
  });
}

function pumpPrefetchQueue(): void {
  if (!isServerTtsAllowedNow()) {
    prefetchQueue.length = 0;
    queuedKeys.clear();
    return;
  }

  while (activeBgPrefetches < MAX_BG_PREFETCH && prefetchQueue.length > 0) {
    const text = prefetchQueue.shift();
    if (!text) break;
    const key = text.toLowerCase();
    if (decodedAudioCache.has(key) || rawAudioCache.has(key)) {
      queuedKeys.delete(key);
      continue;
    }

    activeBgPrefetches++;
    fetchServerAudioBytes(text)
      .catch(() => {})
      .finally(() => {
        activeBgPrefetches = Math.max(0, activeBgPrefetches - 1);
        queuedKeys.delete(key);
        pumpPrefetchQueue();
      });
  }
}

export function prefetchSpanishWord(rawText: string): void {
  if (typeof window === 'undefined' || !isServerTtsAllowedNow()) return;
  const cleanText = sanitizeSpanishForTTS(rawText);
  if (!cleanText) return;
  const key = cleanText.toLowerCase();
  if (decodedAudioCache.has(key) || rawAudioCache.has(key)) return;
  void fetchServerAudioBytes(cleanText);
}

export function prefetchSpanishWords(rawTexts: string[]): void {
  if (typeof window === 'undefined' || !isServerTtsAllowedNow()) return;
  for (const raw of rawTexts) {
    const cleanText = sanitizeSpanishForTTS(raw);
    if (!cleanText) continue;
    const key = cleanText.toLowerCase();
    if (
      decodedAudioCache.has(key) ||
      rawAudioCache.has(key) ||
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
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    selectedBrowserVoice = pickBestBrowserVoice();
    window.speechSynthesis.onvoiceschanged = () => {
      selectedBrowserVoice = pickBestBrowserVoice();
    };
  }
  return currentVoiceStatus;
}

/**
 * Speaks a Spanish word or phrase with guaranteed playback across all deployments:
 * Tier 1 (/api/tts Web Audio) -> Tier 2 (Neural MP3 <audio>) -> Tier 3 (Filtered speechSynthesis).
 */
export function speakEcuadorSpanish(rawText: string): void {
  if (typeof window === 'undefined') return;

  const cleanText = sanitizeSpanishForTTS(rawText);
  if (!cleanText) return;

  const ctx = getSharedAudioContext();
  const master = getMasterInputNode();

  // Synchronously unlock AudioContext & AirPods keep-alive inside the user click gesture
  if (ctx && ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  touchBluetoothKeepAlive();

  const currentSeq = ++speakSeqId;
  const cacheKey = cleanText.toLowerCase();

  // Fast path: already decoded from Tier 1 -> immediate zero-click playback
  if (ctx && master) {
    const instantBuffer = getDecodedCache(cacheKey);
    if (instantBuffer) {
      void playDecodedBuffer(ctx, master, instantBuffer, currentSeq);
      return;
    }
  }

  // If server TTS is known unavailable (e.g. GitHub Pages or circuit-broken), go straight to Tier 2
  if (!ctx || !master || !isServerTtsAllowedNow()) {
    playTier2HtmlAudio(cleanText, currentSeq);
    return;
  }

  // Smoothly stop previous speech while trying Tier 1
  stopCurrentSpanishAudio();

  void getDecodedServerBuffer(ctx, cleanText).then((buffer) => {
    if (currentSeq !== speakSeqId) return;
    if (buffer) {
      void playDecodedBuffer(ctx, master, buffer, currentSeq);
    } else {
      // Automatic fallback to Tier 2 -> Tier 3 if /api/tts returned 404/HTML/error
      playTier2HtmlAudio(cleanText, currentSeq);
    }
  });
}

export function getEcuadorVoiceStatus(): EcuadorVoiceStatus {
  return currentVoiceStatus;
}
