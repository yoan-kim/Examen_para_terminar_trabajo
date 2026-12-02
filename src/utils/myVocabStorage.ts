import { useState, useEffect, useCallback } from 'react';
import { VocabWord } from '../data/vocabData';

export interface CustomVocabItem {
  id: number;
  es: string;
  ko: string;
  createdAt: number;
}

export interface CustomWrongRecord {
  wordId: number;
  wrongCount: number;
  lastWrongAt: number;
}

export interface MyVocabBackupPayload {
  version: 1;
  exportedAt: string;
  words: CustomVocabItem[];
  wrongs: CustomWrongRecord[];
}

export interface ParsedBulkResult {
  items: Array<{ es: string; ko: string }>;
  skippedCount: number;
}

const MY_VOCAB_WORDS_KEY = 'es_my_vocab_words_v1';
const MY_VOCAB_WRONGS_KEY = 'es_my_vocab_wrongs_v1';
const MY_VOCAB_SYNC_EVENT = 'es-my-vocab-sync';

// Keep custom IDs strictly above the 1..1200 built-in curriculum range
const CUSTOM_ID_BASE = 100001;
const MAX_WORD_LENGTH = 160;
const MAX_IMPORT_WORDS = 5000;

export function toCustomVocabWord(item: CustomVocabItem): VocabWord {
  const splitVariants = (raw: string): string[] =>
    raw
      .split(/[,/]/)
      .map((s) => s.trim())
      .filter(Boolean);

  return {
    id: item.id,
    round: 0,
    es: item.es,
    ko: item.ko,
    altEs: splitVariants(item.es),
    altKo: splitVariants(item.ko),
  };
}

function normalizeEsKey(es: string): string {
  return es.trim().replace(/\s+/g, ' ').toLowerCase();
}

function cleanFieldText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_WORD_LENGTH);
}

export function loadCustomWords(): CustomVocabItem[] {
  try {
    const raw = localStorage.getItem(MY_VOCAB_WORDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CustomVocabItem =>
        item &&
        typeof item === 'object' &&
        typeof item.id === 'number' &&
        typeof item.es === 'string' &&
        typeof item.ko === 'string' &&
        item.es.trim().length > 0 &&
        item.ko.trim().length > 0
    );
  } catch {
    return [];
  }
}

export function loadCustomWrongs(): CustomWrongRecord[] {
  try {
    const raw = localStorage.getItem(MY_VOCAB_WRONGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (rec): rec is CustomWrongRecord =>
        rec &&
        typeof rec === 'object' &&
        typeof rec.wordId === 'number' &&
        typeof rec.wrongCount === 'number'
    );
  } catch {
    return [];
  }
}

function persistCustomWords(words: CustomVocabItem[]): void {
  try {
    localStorage.setItem(MY_VOCAB_WORDS_KEY, JSON.stringify(words));
    window.dispatchEvent(new Event(MY_VOCAB_SYNC_EVENT));
  } catch {
    // ignore storage errors
  }
}

function persistCustomWrongs(wrongs: CustomWrongRecord[]): void {
  try {
    localStorage.setItem(MY_VOCAB_WRONGS_KEY, JSON.stringify(wrongs));
    window.dispatchEvent(new Event(MY_VOCAB_SYNC_EVENT));
  } catch {
    // ignore storage errors
  }
}

function getNextCustomId(existing: CustomVocabItem[]): number {
  let maxId = CUSTOM_ID_BASE - 1;
  for (const w of existing) {
    if (w.id > maxId) maxId = w.id;
  }
  return maxId + 1;
}

/**
 * Parses multi-line pasted vocabulary into (Spanish, Korean) pairs.
 * Supports tab-separated (Excel/Sheets), " - ", " – ", " — ", ":", "=", and "," delimiters.
 */
export function parseBulkVocabLines(rawText: string): ParsedBulkResult {
  const lines = rawText.split(/\r?\n/);
  const items: Array<{ es: string; ko: string }> = [];
  let skippedCount = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Strip optional leading list numbers or bullets like "1. ", "- ", "• "
    const stripped = trimmed.replace(/^(?:\d+[.)]\s+|[-•*]\s+)/, '').trim();
    if (!stripped) {
      skippedCount++;
      continue;
    }

    let left = '';
    let right = '';

    // 1. Tab (Excel / Google Sheets copy-paste)
    if (stripped.includes('\t')) {
      const idx = stripped.indexOf('\t');
      left = stripped.slice(0, idx);
      right = stripped.slice(idx + 1).replace(/\t+/g, ', ');
    }
    // 2. Spaced dash / en-dash / em-dash ("hola - 안녕")
    else if (/\s+[-–—]\s+/.test(stripped)) {
      const match = stripped.match(/^(.*?)\s+[-–—]\s+(.*)$/);
      if (match) {
        left = match[1];
        right = match[2];
      }
    }
    // 3. Colon or equals ("hola: 안녕" or "hola = 안녕")
    else if (/[:=]/.test(stripped)) {
      const match = stripped.match(/^(.*?)[:=](.*)$/);
      if (match) {
        left = match[1];
        right = match[2];
      }
    }
    // 4. Comma ("hola, 안녕")
    else if (stripped.includes(',')) {
      const idx = stripped.indexOf(',');
      left = stripped.slice(0, idx);
      right = stripped.slice(idx + 1);
    }
    // 5. Fallback unspaced hyphen if right side contains Korean
    else if (stripped.includes('-')) {
      const idx = stripped.indexOf('-');
      left = stripped.slice(0, idx);
      right = stripped.slice(idx + 1);
    }

    const es = cleanFieldText(left);
    const ko = cleanFieldText(right);

    if (es && ko) {
      items.push({ es, ko });
    } else {
      skippedCount++;
    }
  }

  return { items, skippedCount };
}

export function buildMyVocabBackupJson(
  words: CustomVocabItem[],
  wrongs: CustomWrongRecord[]
): string {
  const payload: MyVocabBackupPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    words,
    wrongs,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseMyVocabBackupJson(
  rawJson: string
): { ok: true; words: CustomVocabItem[]; wrongs: CustomWrongRecord[] } | { ok: false; error: string } {
  if (rawJson.length > 2_000_000) {
    return { ok: false, error: '백업 파일 크기가 너무 큽니다. (최대 2MB)' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: '유효한 JSON 형식의 백업 파일이 아닙니다.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: '백업 파일 형식이 올바르지 않습니다.' };
  }

  const obj = parsed as Record<string, unknown>;
  const rawWords = Array.isArray(obj.words)
    ? obj.words
    : Array.isArray(parsed)
    ? parsed
    : null;

  if (!rawWords) {
    return { ok: false, error: '단어 목록(words)을 찾을 수 없는 파일입니다.' };
  }

  if (rawWords.length > MAX_IMPORT_WORDS) {
    return {
      ok: false,
      error: `최대 ${MAX_IMPORT_WORDS}단어까지만 불러올 수 있습니다.`,
    };
  }

  const validWords: CustomVocabItem[] = [];
  const validOldIds = new Set<number>();
  let fallbackId = CUSTOM_ID_BASE;

  for (const entry of rawWords) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    if (typeof item.es !== 'string' || typeof item.ko !== 'string') continue;
    const es = cleanFieldText(item.es);
    const ko = cleanFieldText(item.ko);
    if (!es || !ko) continue;

    const id =
      typeof item.id === 'number' && Number.isInteger(item.id) && item.id >= CUSTOM_ID_BASE
        ? item.id
        : fallbackId++;
    const createdAt =
      typeof item.createdAt === 'number' && Number.isFinite(item.createdAt)
        ? item.createdAt
        : Date.now();

    validWords.push({ id, es, ko, createdAt });
    validOldIds.add(id);
  }

  if (validWords.length === 0) {
    return { ok: false, error: '불러올 수 있는 유효한 스페인어 단어가 없습니다.' };
  }

  const validWrongs: CustomWrongRecord[] = [];
  if (Array.isArray(obj.wrongs)) {
    for (const w of obj.wrongs) {
      if (!w || typeof w !== 'object') continue;
      const rec = w as Record<string, unknown>;
      if (
        typeof rec.wordId === 'number' &&
        validOldIds.has(rec.wordId)
      ) {
        validWrongs.push({
          wordId: rec.wordId,
          wrongCount:
            typeof rec.wrongCount === 'number' && rec.wrongCount >= 1
              ? Math.floor(rec.wrongCount)
              : 1,
          lastWrongAt:
            typeof rec.lastWrongAt === 'number' && Number.isFinite(rec.lastWrongAt)
              ? rec.lastWrongAt
              : Date.now(),
        });
      }
    }
  }

  return { ok: true, words: validWords, wrongs: validWrongs };
}

export function useMyVocab() {
  const [words, setWords] = useState<CustomVocabItem[]>(() => loadCustomWords());
  const [wrongs, setWrongs] = useState<CustomWrongRecord[]>(() =>
    loadCustomWrongs()
  );

  useEffect(() => {
    const sync = () => {
      setWords(loadCustomWords());
      setWrongs(loadCustomWrongs());
    };
    window.addEventListener(MY_VOCAB_SYNC_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(MY_VOCAB_SYNC_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const addWord = useCallback(
    (rawEs: string, rawKo: string): { ok: boolean; reason?: 'empty' | 'duplicate' } => {
      const es = cleanFieldText(rawEs);
      const ko = cleanFieldText(rawKo);
      if (!es || !ko) return { ok: false, reason: 'empty' };

      const current = loadCustomWords();
      const targetKey = normalizeEsKey(es);
      if (current.some((w) => normalizeEsKey(w.es) === targetKey)) {
        return { ok: false, reason: 'duplicate' };
      }

      const nextItem: CustomVocabItem = {
        id: getNextCustomId(current),
        es,
        ko,
        createdAt: Date.now(),
      };
      const updated = [nextItem, ...current];
      persistCustomWords(updated);
      setWords(updated);
      return { ok: true };
    },
    []
  );

  const addWordsBulk = useCallback(
    (
      pairs: Array<{ es: string; ko: string }>
    ): { addedCount: number; duplicateCount: number } => {
      const current = loadCustomWords();
      const existingKeys = new Set(current.map((w) => normalizeEsKey(w.es)));
      let nextId = getNextCustomId(current);
      const now = Date.now();
      const newItems: CustomVocabItem[] = [];
      let duplicateCount = 0;

      for (const pair of pairs) {
        const es = cleanFieldText(pair.es);
        const ko = cleanFieldText(pair.ko);
        if (!es || !ko) continue;
        const key = normalizeEsKey(es);
        if (existingKeys.has(key)) {
          duplicateCount++;
          continue;
        }
        existingKeys.add(key);
        newItems.push({
          id: nextId++,
          es,
          ko,
          createdAt: now,
        });
      }

      if (newItems.length > 0) {
        const updated = [...newItems, ...current];
        persistCustomWords(updated);
        setWords(updated);
      }

      return { addedCount: newItems.length, duplicateCount };
    },
    []
  );

  const updateWord = useCallback(
    (
      wordId: number,
      rawEs: string,
      rawKo: string
    ): { ok: boolean; reason?: 'empty' | 'duplicate' } => {
      const es = cleanFieldText(rawEs);
      const ko = cleanFieldText(rawKo);
      if (!es || !ko) return { ok: false, reason: 'empty' };

      const current = loadCustomWords();
      const targetKey = normalizeEsKey(es);
      if (
        current.some(
          (w) => w.id !== wordId && normalizeEsKey(w.es) === targetKey
        )
      ) {
        return { ok: false, reason: 'duplicate' };
      }

      const updated = current.map((w) =>
        w.id === wordId ? { ...w, es, ko } : w
      );
      persistCustomWords(updated);
      setWords(updated);
      return { ok: true };
    },
    []
  );

  const deleteWord = useCallback((wordId: number) => {
    const updatedWords = loadCustomWords().filter((w) => w.id !== wordId);
    const updatedWrongs = loadCustomWrongs().filter((r) => r.wordId !== wordId);
    persistCustomWords(updatedWords);
    persistCustomWrongs(updatedWrongs);
    setWords(updatedWords);
    setWrongs(updatedWrongs);
  }, []);

  const clearAllWords = useCallback(() => {
    persistCustomWords([]);
    persistCustomWrongs([]);
    setWords([]);
    setWrongs([]);
  }, []);

  const recordWrong = useCallback((wordId: number) => {
    const existingWords = loadCustomWords();
    if (!existingWords.some((w) => w.id === wordId)) return;

    const currentWrongs = loadCustomWrongs();
    const existing = currentWrongs.find((r) => r.wordId === wordId);
    const now = Date.now();

    const updated = existing
      ? currentWrongs.map((r) =>
          r.wordId === wordId
            ? { ...r, wrongCount: r.wrongCount + 1, lastWrongAt: now }
            : r
        )
      : [{ wordId, wrongCount: 1, lastWrongAt: now }, ...currentWrongs];

    persistCustomWrongs(updated);
    setWrongs(updated);
  }, []);

  const removeWrong = useCallback((wordId: number) => {
    const updated = loadCustomWrongs().filter((r) => r.wordId !== wordId);
    persistCustomWrongs(updated);
    setWrongs(updated);
  }, []);

  const toggleManualWrong = useCallback((wordId: number) => {
    const current = loadCustomWrongs();
    const exists = current.some((r) => r.wordId === wordId);
    const updated = exists
      ? current.filter((r) => r.wordId !== wordId)
      : [{ wordId, wrongCount: 1, lastWrongAt: Date.now() }, ...current];
    persistCustomWrongs(updated);
    setWrongs(updated);
  }, []);

  const clearAllWrongs = useCallback(() => {
    persistCustomWrongs([]);
    setWrongs([]);
  }, []);

  const importBackupData = useCallback(
    (
      importedWords: CustomVocabItem[],
      importedWrongs: CustomWrongRecord[]
    ): { addedCount: number; skippedDuplicates: number; addedWrongs: number } => {
      const currentWords = loadCustomWords();
      const currentWrongs = loadCustomWrongs();

      const keyToCurrentId = new Map<string, number>();
      for (const w of currentWords) {
        keyToCurrentId.set(normalizeEsKey(w.es), w.id);
      }

      let nextId = getNextCustomId(currentWords);
      const oldToNewId = new Map<number, number>();
      const newlyAddedWords: CustomVocabItem[] = [];
      let skippedDuplicates = 0;

      for (const iw of importedWords) {
        const key = normalizeEsKey(iw.es);
        const existingId = keyToCurrentId.get(key);
        if (existingId !== undefined) {
          oldToNewId.set(iw.id, existingId);
          skippedDuplicates++;
        } else {
          const assignedId = nextId++;
          oldToNewId.set(iw.id, assignedId);
          keyToCurrentId.set(key, assignedId);
          newlyAddedWords.push({
            id: assignedId,
            es: iw.es,
            ko: iw.ko,
            createdAt: iw.createdAt,
          });
        }
      }

      const mergedWords = [...newlyAddedWords, ...currentWords];

      const wrongMap = new Map<number, CustomWrongRecord>();
      for (const wr of currentWrongs) {
        wrongMap.set(wr.wordId, wr);
      }
      let addedWrongs = 0;
      for (const iwr of importedWrongs) {
        const mappedId = oldToNewId.get(iwr.wordId);
        if (mappedId === undefined) continue;
        if (!wrongMap.has(mappedId)) {
          wrongMap.set(mappedId, {
            wordId: mappedId,
            wrongCount: iwr.wrongCount,
            lastWrongAt: iwr.lastWrongAt,
          });
          addedWrongs++;
        }
      }

      const mergedWrongs = Array.from(wrongMap.values());
      persistCustomWords(mergedWords);
      persistCustomWrongs(mergedWrongs);
      setWords(mergedWords);
      setWrongs(mergedWrongs);

      return {
        addedCount: newlyAddedWords.length,
        skippedDuplicates,
        addedWrongs,
      };
    },
    []
  );

  return {
    words,
    wrongs,
    addWord,
    addWordsBulk,
    updateWord,
    deleteWord,
    clearAllWords,
    recordWrong,
    removeWrong,
    toggleManualWrong,
    clearAllWrongs,
    importBackupData,
  };
}
