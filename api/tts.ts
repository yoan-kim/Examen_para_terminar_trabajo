import type { IncomingMessage, ServerResponse } from 'http';
import { GoogleGenAI } from '@google/genai';

interface VercelRequest extends IncomingMessage {
  query?: Record<string, string | string[] | undefined>;
}

interface VercelResponse extends ServerResponse {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
  send?: (body: Buffer | string) => void;
}

const TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const TTS_VOICE_NAME = 'Kore';

// Strict allowlisted public TTS endpoint used only when GEMINI_API_KEY is unset on Vercel
const ALLOWLIST_FALLBACK_ORIGIN = 'https://translate.googleapis.com';

let geminiClient: GoogleGenAI | null = null;

function sanitizeSpanishInput(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\/[ao]\b/gi, '')
    .replace(/\([ao]\)/gi, '')
    .replace(/\//g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getQueryText(req: VercelRequest): string | null {
  if (req.query && typeof req.query.text === 'string') {
    return req.query.text;
  }
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      const val = parsed.searchParams.get('text');
      if (val !== null) return val;
    } catch {
      return null;
    }
  }
  return null;
}

function sendJson(res: VercelResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function sendBinary(
  res: VercelResponse,
  status: number,
  contentType: string,
  engineHeader: string,
  body: Buffer
): void {
  res.statusCode = status;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Length', String(body.length));
  res.setHeader(
    'Cache-Control',
    'public, max-age=86400, s-maxage=86400, immutable'
  );
  res.setHeader('X-TTS-Engine', engineHeader);
  res.end(body);
}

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

    offset = chunkDataStart + chunkSize + (chunkSize % 2);
  }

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

  const blockAlign = numChannels * 2;
  const totalFrames = Math.floor(dataSize / blockAlign);
  if (totalFrames <= 0) return wavBuffer;

  const totalSamples = totalFrames * numChannels;
  const floats = new Float32Array(totalSamples);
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

  let peak = 0;
  for (let i = 0; i < totalSamples; i++) {
    const centered = floats[i] - channelMeans[i % numChannels];
    floats[i] = centered;
    const absVal = Math.abs(centered);
    if (absVal > peak) peak = absVal;
  }

  const gainScale = peak > 0.88 ? 0.88 / peak : 1.0;

  let lastActiveFrame = totalFrames - 1;
  for (let f = totalFrames - 1; f >= 0; f--) {
    let frameMax = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const v = Math.abs(floats[f * numChannels + ch] * gainScale);
      if (v > frameMax) frameMax = v;
    }
    if (frameMax >= 0.002) {
      lastActiveFrame = f;
      break;
    }
  }

  const effectiveFrames = Math.min(
    totalFrames,
    Math.max(
      Math.floor(sampleRate * 0.12),
      lastActiveFrame + Math.floor(sampleRate * 0.045)
    )
  );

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
      env *= 0.5 * (1 - Math.cos((Math.PI * f) / fadeInFrames));
    }
    const framesFromEnd = effectiveFrames - 1 - f;
    if (fadeOutFrames > 0 && framesFromEnd < fadeOutFrames) {
      env *= 0.5 * (1 - Math.cos((Math.PI * framesFromEnd) / fadeOutFrames));
    }
    for (let ch = 0; ch < numChannels; ch++) {
      floats[f * numChannels + ch] *= env;
    }
  }

  const leadSilenceFrames = Math.floor(sampleRate * 0.025);
  const tailSilenceFrames = Math.floor(sampleRate * 0.2);
  const outputFrames = leadSilenceFrames + effectiveFrames + tailSilenceFrames;
  const outputDataSize = outputFrames * blockAlign;
  const outBuf = Buffer.alloc(44 + outputDataSize);

  outBuf.write('RIFF', 0, 'ascii');
  outBuf.writeUInt32LE(36 + outputDataSize, 4);
  outBuf.write('WAVE', 8, 'ascii');
  outBuf.write('fmt ', 12, 'ascii');
  outBuf.writeUInt32LE(16, 16);
  outBuf.writeUInt16LE(1, 20);
  outBuf.writeUInt16LE(numChannels, 22);
  outBuf.writeUInt32LE(sampleRate, 24);
  outBuf.writeUInt32LE(sampleRate * blockAlign, 28);
  outBuf.writeUInt16LE(blockAlign, 32);
  outBuf.writeUInt16LE(16, 34);
  outBuf.write('data', 36, 'ascii');
  outBuf.writeUInt32LE(outputDataSize, 40);

  const audioStartByte = 44 + leadSilenceFrames * blockAlign;
  for (let i = 0; i < effectiveFrames * numChannels; i++) {
    const clamped = Math.max(-1, Math.min(1, floats[i]));
    const int16 =
      clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    outBuf.writeInt16LE(int16, audioStartByte + i * 2);
  }

  return outBuf;
}

async function synthesizeWithGemini(cleanText: string): Promise<Buffer | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;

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

  const response = await geminiClient.models.generateContent({
    model: TTS_MODEL,
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: cleanText,
            speechMetadata: {
              style:
                'Clear, warm, natural neutral Latin American (Ecuadorian) Spanish pronunciation at a comfortable study pace. Pronounce only the exact Spanish text provided, cleanly and distinctly, with no extra words.',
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
  if (!base64Audio) return null;

  return conditionWavForBluetooth(Buffer.from(base64Audio, 'base64'));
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

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const rawText = getQueryText(req);
  if (typeof rawText !== 'string') {
    sendJson(res, 400, { error: 'Missing required "text" query parameter.' });
    return;
  }

  const cleanText = sanitizeSpanishInput(rawText);
  if (!cleanText) {
    sendJson(res, 400, { error: 'Text parameter cannot be empty.' });
    return;
  }
  if (cleanText.length > 200) {
    sendJson(res, 400, {
      error: 'Text parameter exceeds maximum length of 200 characters.',
    });
    return;
  }

  // 1. Primary: Gemini Native Studio TTS (when GEMINI_API_KEY is configured)
  try {
    const geminiWav = await synthesizeWithGemini(cleanText);
    if (geminiWav) {
      sendBinary(res, 200, 'audio/wav', TTS_MODEL, geminiWav);
      return;
    }
  } catch (err) {
    console.warn(
      '[Vercel TTS] Gemini unavailable, using neural MP3 fallback:',
      err instanceof Error ? err.message : String(err)
    );
  }

  // 2. Zero-config fallback: Server-side allowlisted Latin American Spanish MP3 proxy
  try {
    const mp3Buffer = await fetchAllowlistedSpanishMp3(cleanText);
    sendBinary(res, 200, 'audio/mpeg', 'latam-neural-proxy', mp3Buffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'TTS proxy failed';
    console.error('[Vercel TTS Error]', msg);
    sendJson(res, 502, { error: msg });
  }
}
