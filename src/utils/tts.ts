/**
 * Latin American - Ecuadorian Spanish (es-EC) Pronunciation Engine
 * Prioritizes clean cloud neural Spanish voices (e.g. Google / Microsoft Natural)
 * and high-quality Latin American voices while avoiding macOS Eloquence robotic
 * voices and local time-stretching buffer cutoff clicks ("띡, 띡").
 */

export interface EcuadorVoiceStatus {
  locale: string;
  voiceName: string;
  isNativeEcuador: boolean;
}

let selectedVoice: SpeechSynthesisVoice | null = null;
let currentVoiceStatus: EcuadorVoiceStatus = {
  locale: 'es-EC',
  voiceName: 'es-EC (Ecuador)',
  isNativeEcuador: true,
};

// Keep strong module-level reference to prevent Chromium/WebKit garbage-collecting
// the active SpeechSynthesisUtterance before audio finishes (which causes end clicks).
let activeUtterance: SpeechSynthesisUtterance | null = null;
let speakTimerId: ReturnType<typeof setTimeout> | null = null;
let speakSeqId = 0;

// macOS ships legacy Eloquence / novelty formant synthesizer voices under es-419 and es-MX
// (and localizes their names into Korean on Korean macOS, e.g. "할머니", "할아버지")
// that produce harsh mechanical clicks ("띡, 띡") at the end of words. Never select them.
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
  // Korean-localized macOS Eloquence / novelty voice names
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

// Known natural human Spanish voice identifiers across Chrome, Edge, and macOS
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
  'es-ec', // Ecuador
  'es-co', // Colombia
  'es-pe', // Peru
  'es-us', // US Latin American Spanish (Google español de Estados Unidos)
  'es-mx', // Mexico (Paulina / Sabina / Dalia)
  'es-419', // Latin America
  'es-cl',
  'es-bo',
  'es-ve',
  'es-ar',
];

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

export function initEcuadorTTS(): EcuadorVoiceStatus {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return currentVoiceStatus;
  }

  const rawVoices = window.speechSynthesis.getVoices();
  if (!rawVoices || rawVoices.length === 0) {
    return currentVoiceStatus;
  }

  const normalizeLang = (lang: string) => lang.replace('_', '-').toLowerCase();

  // Filter to valid Spanish voices excluding macOS Eloquence/novelty synthesizers
  const spanishVoices = rawVoices.filter(
    (v) => normalizeLang(v.lang).startsWith('es') && !isBlacklistedVoice(v)
  );

  const pool = spanishVoices.length > 0 ? spanishVoices : rawVoices;

  // 1. First choice: Cloud / Neural / Enhanced Latin American Spanish voices
  // (e.g. "Google español de Estados Unidos" on MacBook/Windows Chrome, or Microsoft Natural).
  let found: SpeechSynthesisVoice | undefined;

  for (const loc of PRIORITY_LATAM_LOCALES) {
    found = pool.find(
      (v) =>
        normalizeLang(v.lang).startsWith(loc) && isCloudOrEnhancedVoice(v)
    );
    if (found) break;
  }

  // 2. Second choice: Any Cloud / Neural Spanish voice (e.g., "Google español")
  if (!found) {
    found = pool.find(
      (v) =>
        normalizeLang(v.lang).startsWith('es') && isCloudOrEnhancedVoice(v)
    );
  }

  // 3. Third choice (e.g. macOS Safari offline/local): Verified Human Latin American voices (Paulina, Juan, Carlos, etc.)
  if (!found) {
    for (const loc of PRIORITY_LATAM_LOCALES) {
      found = pool.find(
        (v) =>
          normalizeLang(v.lang).startsWith(loc) && isVerifiedHumanVoice(v)
      );
      if (found) break;
    }
  }

  // 4. Fourth choice: Any verified human Spanish voice (e.g. Mónica / Jorge)
  if (!found) {
    found = pool.find(
      (v) => normalizeLang(v.lang).startsWith('es') && isVerifiedHumanVoice(v)
    );
  }

  // 5. Last fallback: Any non-blacklisted Spanish voice
  if (!found) {
    found = pool.find((v) => normalizeLang(v.lang).startsWith('es'));
  }

  if (found) {
    selectedVoice = found;
    const norm = normalizeLang(found.lang);
    currentVoiceStatus = {
      locale: 'es-EC',
      voiceName: norm === 'es-ec' ? found.name : `${found.name} (es-EC)`,
      isNativeEcuador: norm === 'es-ec',
    };
  }

  return currentVoiceStatus;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  window.speechSynthesis.onvoiceschanged = () => {
    initEcuadorTTS();
  };
  initEcuadorTTS();
}

/**
 * Cleans gender slash notation (e.g. "médico/a" -> "médico") and any stray symbols
 * so TTS engines never produce end-of-word artifacts across any study level.
 */
export function sanitizeSpanishForTTS(rawText: string): string {
  return rawText
    .replace(/\/[ao]\b/gi, '')
    .replace(/\([ao]\)/gi, '')
    .replace(/\//g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Speaks Spanish word/phrase with clean buffer handling on both macOS and Windows.
 */
export function speakEcuadorSpanish(rawText: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

  const cleanText = sanitizeSpanishForTTS(rawText);
  if (!cleanText) return;

  const synth = window.speechSynthesis;
  const currentSeq = ++speakSeqId;

  if (speakTimerId) {
    clearTimeout(speakTimerId);
    speakTimerId = null;
  }

  // Only call synth.cancel() if speech is actually active/pending.
  // Calling cancel() when idle or calling speak() on the same synchronous tick
  // after cancel() causes macOS CoreAudio speechsynthesisd to pop/click.
  const wasSpeaking = synth.speaking || synth.pending;
  if (wasSpeaking) {
    try {
      synth.cancel();
    } catch {
      // ignore
    }
  }

  const startSpeak = () => {
    if (currentSeq !== speakSeqId) return;

    if (!selectedVoice) {
      initEcuadorTTS();
    }

    const utterance = new SpeechSynthesisUtterance(cleanText);
    activeUtterance = utterance;

    if (selectedVoice) {
      utterance.voice = selectedVoice;
      // Match utterance.lang to selectedVoice.lang to prevent macOS AVSpeechSynthesizer
      // cross-locale phoneme fallback clicks at the end of utterances.
      utterance.lang = selectedVoice.lang || 'es-MX';
      // On macOS local voices (localService === true), non-1.0 rates engage the
      // time-stretcher DSP which produces a double tick ("띡, 띡") at buffer end.
      // Use native 1.0 rate for local OS voices, and 0.94 for cloud neural voices.
      utterance.rate = selectedVoice.localService ? 1.0 : 0.94;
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
    speakTimerId = setTimeout(startSpeak, 55);
  } else {
    startSpeak();
  }
}

export function getEcuadorVoiceStatus(): EcuadorVoiceStatus {
  return currentVoiceStatus;
}
