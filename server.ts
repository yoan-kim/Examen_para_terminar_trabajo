import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Gemini TTS model & voice configuration
const TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const TTS_VOICE_NAME = 'Kore';
const ALLOWLIST_FALLBACK_ORIGIN = 'https://translate.googleapis.com';

interface CachedAudioEntry {
  buffer: Buffer;
  contentType: string;
  engine: string;
}

// Server-side LRU cache for conditioned audio buffers (covers all 1,200 vocab words + phrases)
const MAX_CACHE_ENTRIES = 1500;
const audioCache = new Map<string, CachedAudioEntry>();
const inFlightRequests = new Map<string, Promise<CachedAudioEntry>>();

// Simple concurrency limiter to protect upstream Gemini API during round prefetch bursts
const MAX_CONCURRENT_TTS = 4;
let activeTtsCalls = 0;
const waitQueue: Array<() => void> = [];

async function acquireTtsSlot(): Promise<void> {
  if (activeTtsCalls < MAX_CONCURRENT_TTS) {
    activeTtsCalls++;
    return;
  }
  await new Promise<void>((resolve) => {
    waitQueue.push(resolve);
  });
  activeTtsCalls++;
}

function releaseTtsSlot(): void {
  activeTtsCalls = Math.max(0, activeTtsCalls - 1);
  const next = waitQueue.shift();
  if (next) next();
}

let geminiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return geminiClient;
}

/**
 * Sanitizes Spanish vocabulary input on the server so gender suffixes ("médico/a")
 * or stray control characters never cause malformed audio output.
 */
function sanitizeSpanishInput(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\/[ao]\b/gi, '')
    .replace(/\([ao]\)/gi, '')
    .replace(/\//g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

function setCacheEntry(key: string, entry: CachedAudioEntry): void {
  if (audioCache.has(key)) {
    audioCache.delete(key);
  } else if (audioCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = audioCache.keys().next().value;
    if (oldestKey !== undefined) {
      audioCache.delete(oldestKey);
    }
  }
  audioCache.set(key, entry);
}

function getCacheEntry(key: string): CachedAudioEntry | undefined {
  const hit = audioCache.get(key);
  if (!hit) return undefined;
  // Refresh LRU order
  audioCache.delete(key);
  audioCache.set(key, hit);
  return hit;
}

/**
 * Parses a RIFF/WAVE PCM buffer, removes DC offset, normalizes headroom safely below
 * Bluetooth AAC clipping threshold, applies smooth half-cosine fade-in (8ms) and
 * fade-out (35ms), and pads pure digital silence (25ms lead-in + 200ms tail) so
 * MacBook CoreAudio / AirPods Bluetooth A2DP never emit end-of-word "띡, 띡" pops.
 */
function conditionWavForBluetooth(wavBuffer: Buffer): Buffer {
  if (
    wavBuffer.length < 44 ||
    wavBuffer.toString('ascii', 0, 4) !== 'RIFF' ||
    wavBuffer.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    return wavBuffer;
  }

  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 24000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= wavBuffer.length) {
    const chunkId = wavBuffer.toString('ascii', offset, offset + 4);
    const chunkSize = wavBuffer.readUInt32LE(offset + 4);
    const chunkDataStart = offset + 8;

    if (chunkId === 'fmt ' && chunkDataStart + 16 <= wavBuffer.length) {
      audioFormat = wavBuffer.readUInt16LE(chunkDataStart);
      numChannels = wavBuffer.readUInt16LE(chunkDataStart + 2);
      sampleRate = wavBuffer.readUInt32LE(chunkDataStart + 4);
      bitsPerSample = wavBuffer.readUInt16LE(chunkDataStart + 14);
    } else if (chunkId === 'data') {
      dataOffset = chunkDataStart;
      dataSize = Math.min(chunkSize, wavBuffer.length - chunkDataStart);
      break;
    }

    // Chunks are word-aligned (even byte boundaries)
    offset = chunkDataStart + chunkSize + (chunkSize % 2);
  }

  // Only process standard uncompressed 16-bit PCM WAV
  if (
    audioFormat !== 1 ||
    bitsPerSample !== 16 ||
    numChannels < 1 ||
    numChannels > 2 ||
    dataOffset < 0 ||
    dataSize < 4
  ) {
    return wavBuffer;
  }

  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const totalFrames = Math.floor(dataSize / blockAlign);
  if (totalFrames <= 0) {
    return wavBuffer;
  }

  const totalSamples = totalFrames * numChannels;
  const floats = new Float32Array(totalSamples);

  // 1. Read 16-bit signed PCM and compute per-channel mean (DC offset)
  const channelSums = new Float64Array(numChannels);
  for (let i = 0; i < totalSamples; i++) {
    const sample = wavBuffer.readInt16LE(dataOffset + i * 2) / 32768;
    floats[i] = sample;
    channelSums[i % numChannels] += sample;
  }

  const channelMeans = new Float64Array(numChannels);
  for (let ch = 0; ch < numChannels; ch++) {
    channelMeans[ch] = channelSums[ch] / totalFrames;
  }

  // 2. Remove DC offset and find peak amplitude
  let peak = 0;
  for (let i = 0; i < totalSamples; i++) {
    const centered = floats[i] - channelMeans[i % numChannels];
    floats[i] = centered;
    const absVal = Math.abs(centered);
    if (absVal > peak) peak = absVal;
  }

  // 3. Soft headroom clamp at 0.88 (-1.1 dBFS) to avoid Bluetooth AAC inter-sample clipping
  const maxSafePeak = 0.88;
  const gainScale = peak > maxSafePeak ? maxSafePeak / peak : 1.0;

  // 4. Trim any near-silent tail artifacts cleanly before applying fade-out
  // Find last frame above -54 dBFS (0.002) and retain up to 40ms of natural decay room
  let lastActiveFrame = totalFrames - 1;
  const activityThreshold = 0.002;
  for (let f = totalFrames - 1; f >= 0; f--) {
    let frameMax = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const v = Math.abs(floats[f * numChannels + ch] * gainScale);
      if (v > frameMax) frameMax = v;
    }
    if (frameMax >= activityThreshold) {
      lastActiveFrame = f;
      break;
    }
  }
  const naturalTailKeep = Math.floor(sampleRate * 0.045);
  const effectiveFrames = Math.min(
    totalFrames,
    Math.max(Math.floor(sampleRate * 0.12), lastActiveFrame + naturalTailKeep)
  );

  // 5. Apply smooth 8ms half-cosine fade-in & 35ms half-cosine fade-out
  const fadeInFrames = Math.min(
    Math.floor(sampleRate * 0.008),
    Math.floor(effectiveFrames * 0.15)
  );
  const fadeOutFrames = Math.min(
    Math.floor(sampleRate * 0.035),
    Math.floor(effectiveFrames * 0.35)
  );

  for (let f = 0; f < effectiveFrames; f++) {
    let env = gainScale;
    if (fadeInFrames > 0 && f < fadeInFrames) {
      const ratio = f / fadeInFrames;
      env *= 0.5 * (1 - Math.cos(Math.PI * ratio));
    }
    const framesFromEnd = effectiveFrames - 1 - f;
    if (fadeOutFrames > 0 && framesFromEnd < fadeOutFrames) {
      const ratio = framesFromEnd / fadeOutFrames;
      env *= 0.5 * (1 - Math.cos(Math.PI * ratio));
    }
    for (let ch = 0; ch < numChannels; ch++) {
      floats[f * numChannels + ch] *= env;
    }
  }

  // 6. Pad 25ms pre-roll silence + 200ms post-roll silence (exact 0x0000)
  // 200ms at 24kHz = 4800 frames (~4.7 AAC Bluetooth frames) so AirPods flush on pure zero
  const leadSilenceFrames = Math.floor(sampleRate * 0.025);
  const tailSilenceFrames = Math.floor(sampleRate * 0.2);
  const outputFrames = leadSilenceFrames + effectiveFrames + tailSilenceFrames;
  const outputDataSize = outputFrames * blockAlign;

  const outBuf = Buffer.alloc(44 + outputDataSize);

  // Write canonical 44-byte RIFF/WAVE header
  outBuf.write('RIFF', 0, 'ascii');
  outBuf.writeUInt32LE(36 + outputDataSize, 4);
  outBuf.write('WAVE', 8, 'ascii');
  outBuf.write('fmt ', 12, 'ascii');
  outBuf.writeUInt32LE(16, 16); // PCM fmt chunk size
  outBuf.writeUInt16LE(1, 20); // PCM format
  outBuf.writeUInt16LE(numChannels, 22);
  outBuf.writeUInt32LE(sampleRate, 24);
  outBuf.writeUInt32LE(sampleRate * blockAlign, 28); // byteRate
  outBuf.writeUInt16LE(blockAlign, 32);
  outBuf.writeUInt16LE(16, 34); // bitsPerSample
  outBuf.write('data', 36, 'ascii');
  outBuf.writeUInt32LE(outputDataSize, 40);

  // Buffer.alloc zero-fills lead and tail silence automatically; copy conditioned audio into middle
  const audioStartByte = 44 + leadSilenceFrames * blockAlign;
  for (let i = 0; i < effectiveFrames * numChannels; i++) {
    const clamped = Math.max(-1, Math.min(1, floats[i]));
    const int16 =
      clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    outBuf.writeInt16LE(int16, audioStartByte + i * 2);
  }

  return outBuf;
}

async function synthesizeSpanishWavOnce(cleanText: string): Promise<Buffer> {
  const ai = getGeminiClient();

  const response = await ai.models.generateContent({
    model: TTS_MODEL,
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: cleanText,
            speechMetadata: {
              style:
                'Clear, warm, natural neutral Latin American (Ecuadorian) Spanish pronunciation at a comfortable study pace. Pronounce only the exact Spanish text provided, cleanly and distinctly, with no commentary or extra words.',
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: TTS_VOICE_NAME },
        },
      },
    },
  });

  const base64Audio =
    response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

  if (!base64Audio) {
    throw new Error('Gemini TTS returned an empty audio payload.');
  }

  const rawWav = Buffer.from(base64Audio, 'base64');
  return conditionWavForBluetooth(rawWav);
}

async function fetchAllowlistedSpanishMp3(cleanText: string): Promise<Buffer> {
  const targetUrl = `${ALLOWLIST_FALLBACK_ORIGIN}/translate_tts?ie=UTF-8&client=gtx&tl=es-419&q=${encodeURIComponent(
    cleanText
  )}`;
  const upstream = await fetch(targetUrl, {
    method: 'GET',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    },
  });
  if (!upstream.ok) {
    throw new Error(`Fallback TTS upstream returned ${upstream.status}`);
  }
  const ct = (upstream.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('audio')) {
    throw new Error(`Fallback TTS upstream returned non-audio: ${ct}`);
  }
  const buf = Buffer.from(await upstream.arrayBuffer());
  if (buf.length < 128) {
    throw new Error('Fallback TTS upstream returned empty audio');
  }
  return buf;
}

async function generateSpanishAudioWithFallback(
  cleanText: string
): Promise<CachedAudioEntry> {
  await acquireTtsSlot();
  try {
    // 1. Primary: Gemini Native Studio TTS (with 1 transient retry)
    const hasKey = Boolean(
      process.env.GEMINI_API_KEY &&
        process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    );
    if (hasKey) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const wav = await synthesizeSpanishWavOnce(cleanText);
          return {
            buffer: wav,
            contentType: 'audio/wav',
            engine: TTS_MODEL,
          };
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          const isTransient =
            msg.includes('429') ||
            msg.includes('500') ||
            msg.includes('503') ||
            msg.includes('UNAVAILABLE') ||
            msg.includes('RESOURCE_EXHAUSTED');
          if (!isTransient || attempt === 1) {
            console.warn(
              '[Server TTS] Gemini failed, switching to neural MP3 proxy:',
              msg
            );
            break;
          }
          await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
        }
      }
    }

    // 2. Fallback: Allowlisted Latin American Spanish MP3 proxy
    const mp3 = await fetchAllowlistedSpanishMp3(cleanText);
    return {
      buffer: mp3,
      contentType: 'audio/mpeg',
      engine: 'latam-neural-proxy',
    };
  } finally {
    releaseTtsSlot();
  }
}

async function getOrSynthesizeSpanishAudio(
  cleanText: string
): Promise<CachedAudioEntry> {
  const cacheKey = cleanText.toLowerCase();
  const cached = getCacheEntry(cacheKey);
  if (cached) return cached;

  const existingPromise = inFlightRequests.get(cacheKey);
  if (existingPromise) return existingPromise;

  const promise = generateSpanishAudioWithFallback(cleanText)
    .then((entry) => {
      setCacheEntry(cacheKey, entry);
      return entry;
    })
    .finally(() => {
      inFlightRequests.delete(cacheKey);
    });

  inFlightRequests.set(cacheKey, promise);
  return promise;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/tts/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      engine: TTS_MODEL,
      voice: TTS_VOICE_NAME,
      cachedWords: audioCache.size,
      hasApiKey: Boolean(
        process.env.GEMINI_API_KEY &&
          process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
      ),
    });
  });

  app.get('/api/tts', async (req: Request, res: Response) => {
    const rawText = req.query.text;
    if (typeof rawText !== 'string') {
      res.status(400).json({ error: 'Missing required "text" query parameter.' });
      return;
    }

    const cleanText = sanitizeSpanishInput(rawText);
    if (!cleanText) {
      res.status(400).json({ error: 'Text parameter cannot be empty.' });
      return;
    }
    if (cleanText.length > 200) {
      res
        .status(400)
        .json({ error: 'Text parameter exceeds maximum length of 200 characters.' });
      return;
    }

    try {
      const entry = await getOrSynthesizeSpanishAudio(cleanText);
      res.setHeader('Content-Type', entry.contentType);
      res.setHeader('Content-Length', String(entry.buffer.length));
      res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      res.setHeader('X-TTS-Engine', entry.engine);
      res.status(200).send(entry.buffer);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'TTS synthesis failed';
      console.error('[TTS API Error]', message);
      res.status(502).json({ error: message });
    }
  });

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[Server] Spanish Vocabulary Master listening on http://0.0.0.0:${PORT} (${
        IS_PRODUCTION ? 'production' : 'development'
      })`
    );
  });
}

startServer().catch((err) => {
  console.error('[Server Fatal]', err);
  process.exit(1);
});
