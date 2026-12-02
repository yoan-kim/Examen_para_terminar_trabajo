import { useState, useEffect, useCallback } from 'react';
import { VocabWord } from './vocabData';

export type BibleCategory = 'books' | 'people';
export type BibleGroup = 'old_testament' | 'new_testament' | 'people';

export interface BibleVocabItem extends VocabWord {
  category: BibleCategory;
  group: BibleGroup;
  orderIndex: number;
}

export interface BibleWrongRecord {
  wordId: number;
  wrongCount: number;
  lastWrongAt: number;
}

const OLD_TESTAMENT_RAW: Array<[string, string]> = [
  ['창세기', 'Génesis'],
  ['출애굽기', 'Éxodo'],
  ['레위기', 'Levítico'],
  ['민수기', 'Números'],
  ['신명기', 'Deuteronomio'],
  ['여호수아', 'Josué'],
  ['사사기', 'Jueces'],
  ['룻기', 'Rut'],
  ['사무엘상', '1 Samuel'],
  ['사무엘하', '2 Samuel'],
  ['열왕기상', '1 Reyes'],
  ['열왕기하', '2 Reyes'],
  ['역대상', '1 Crónicas'],
  ['역대하', '2 Crónicas'],
  ['에스라', 'Esdras'],
  ['느헤미야', 'Nehemías'],
  ['에스더', 'Ester'],
  ['욥기', 'Job'],
  ['시편', 'Salmos'],
  ['잠언', 'Proverbios'],
  ['전도서', 'Eclesiastés'],
  ['아가', 'Cantares'],
  ['이사야', 'Isaías'],
  ['예레미야', 'Jeremías'],
  ['예레미야애가', 'Lamentaciones'],
  ['에스겔', 'Ezequiel'],
  ['다니엘', 'Daniel'],
  ['호세아', 'Oseas'],
  ['요엘', 'Joel'],
  ['아모스', 'Amós'],
  ['오바댜', 'Abdías'],
  ['요나', 'Jonás'],
  ['미가', 'Miqueas'],
  ['나훔', 'Nahúm'],
  ['하박국', 'Habacuc'],
  ['스바냐', 'Sofonías'],
  ['학개', 'Hageo'],
  ['스가랴', 'Zacarías'],
  ['말라기', 'Malaquías'],
];

const NEW_TESTAMENT_RAW: Array<[string, string]> = [
  ['마태복음', 'Mateo'],
  ['마가복음', 'Marcos'],
  ['누가복음', 'Lucas'],
  ['요한복음', 'Juan'],
  ['사도행전', 'Hechos'],
  ['로마서', 'Romanos'],
  ['고린도전서', '1 Corintios'],
  ['고린도후서', '2 Corintios'],
  ['갈라디아서', 'Gálatas'],
  ['에베소서', 'Efesios'],
  ['빌립보서', 'Filipenses'],
  ['골로새서', 'Colosenses'],
  ['데살로니가전서', '1 Tesalonicenses'],
  ['데살로니가후서', '2 Tesalonicenses'],
  ['디모데전서', '1 Timoteo'],
  ['디모데후서', '2 Timoteo'],
  ['디도서', 'Tito'],
  ['빌레몬서', 'Filemón'],
  ['히브리서', 'Hebreos'],
  ['야고보서', 'Santiago'],
  ['베드로전서', '1 Pedro'],
  ['베드로후서', '2 Pedro'],
  ['요한일서', '1 Juan'],
  ['요한이서', '2 Juan'],
  ['요한삼서', '3 Juan'],
  ['유다서', 'Judas'],
  ['요한계시록', 'Apocalipsis'],
];

const BIBLE_PEOPLE_RAW: Array<[string, string]> = [
  ['아담', 'Adán'],
  ['하와', 'Eva'],
  ['가인', 'Caín'],
  ['아벨', 'Abel'],
  ['노아', 'Noé'],
  ['아브라함', 'Abraham'],
  ['사라', 'Sara'],
  ['이삭', 'Isaac'],
  ['야곱', 'Jacob'],
  ['에서', 'Esaú'],
  ['요셉', 'José'],
  ['모세', 'Moisés'],
  ['아론', 'Aarón'],
  ['미리암', 'María (Miriam)'],
  ['여호수아', 'Josué'],
  ['갈렙', 'Caleb'],
  ['라합', 'Rahab'],
  ['드보라', 'Débora'],
  ['기드온', 'Gedeón'],
  ['삼손', 'Sansón'],
  ['룻', 'Rut'],
  ['사무엘', 'Samuel'],
  ['사울', 'Saúl'],
  ['다윗', 'David'],
  ['요나단', 'Jonatán'],
  ['솔로몬', 'Salomón'],
  ['엘리야', 'Elías'],
  ['엘리사', 'Eliseo'],
  ['욥', 'Job'],
  ['이사야', 'Isaías'],
  ['예레미야', 'Jeremías'],
  ['에스겔', 'Ezequiel'],
  ['다니엘', 'Daniel'],
  ['요나', 'Jonás'],
  ['에스더', 'Ester'],
  ['모르드개', 'Mardoqueo'],
  ['에스라', 'Esdras'],
  ['느헤미야', 'Nehemías'],
  ['예수 그리스도', 'Jesucristo'],
  ['마리아', 'María'],
  ['요셉', 'José'],
  ['세례 요한', 'Juan el Bautista'],
  ['베드로', 'Pedro'],
  ['안드레', 'Andrés'],
  ['야고보', 'Jacobo'],
  ['요한', 'Juan'],
  ['마태', 'Mateo'],
  ['가룟 유다', 'Judas Iscariote'],
  ['바울', 'Pablo'],
  ['디모데', 'Timoteo'],
];

// Dedicated ID ranges (200001..200066 for Books, 201001..201050 for People)
// Never collides with built-in 1..1200 or My Custom Vocab 100001+
export const OLD_TESTAMENT_BOOKS: BibleVocabItem[] = OLD_TESTAMENT_RAW.map(
  ([ko, es], idx) => ({
    id: 200001 + idx,
    round: 0,
    es,
    ko,
    altEs: [es],
    altKo: [ko],
    category: 'books',
    group: 'old_testament',
    orderIndex: idx + 1,
  })
);

export const NEW_TESTAMENT_BOOKS: BibleVocabItem[] = NEW_TESTAMENT_RAW.map(
  ([ko, es], idx) => ({
    id: 200001 + OLD_TESTAMENT_RAW.length + idx,
    round: 0,
    es,
    ko,
    altEs: [es],
    altKo: [ko],
    category: 'books',
    group: 'new_testament',
    orderIndex: OLD_TESTAMENT_RAW.length + idx + 1,
  })
);

export const ALL_BIBLE_BOOKS: BibleVocabItem[] = [
  ...OLD_TESTAMENT_BOOKS,
  ...NEW_TESTAMENT_BOOKS,
];

export const ALL_BIBLE_PEOPLE: BibleVocabItem[] = BIBLE_PEOPLE_RAW.map(
  ([ko, es], idx) => ({
    id: 201001 + idx,
    round: 0,
    es,
    ko,
    altEs: [es],
    altKo: [ko],
    category: 'people',
    group: 'people',
    orderIndex: idx + 1,
  })
);

export const ALL_BIBLE_ITEMS: BibleVocabItem[] = [
  ...ALL_BIBLE_BOOKS,
  ...ALL_BIBLE_PEOPLE,
];

export const BIBLE_ITEMS_MAP: Record<number, BibleVocabItem> =
  Object.fromEntries(ALL_BIBLE_ITEMS.map((item) => [item.id, item]));

const BIBLE_WRONGS_KEY = 'es_bible_vocab_wrongs_v1';
const BIBLE_WRONGS_SYNC_EVENT = 'es-bible-wrongs-sync';

function loadBibleWrongs(): BibleWrongRecord[] {
  try {
    const raw = localStorage.getItem(BIBLE_WRONGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is BibleWrongRecord =>
        r &&
        typeof r === 'object' &&
        typeof r.wordId === 'number' &&
        Boolean(BIBLE_ITEMS_MAP[r.wordId]) &&
        typeof r.wrongCount === 'number'
    );
  } catch {
    return [];
  }
}

function persistBibleWrongs(records: BibleWrongRecord[]): void {
  try {
    localStorage.setItem(BIBLE_WRONGS_KEY, JSON.stringify(records));
    window.dispatchEvent(new Event(BIBLE_WRONGS_SYNC_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function useBibleWrongs() {
  const [wrongs, setWrongs] = useState<BibleWrongRecord[]>(() =>
    loadBibleWrongs()
  );

  useEffect(() => {
    const sync = () => setWrongs(loadBibleWrongs());
    window.addEventListener(BIBLE_WRONGS_SYNC_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(BIBLE_WRONGS_SYNC_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const recordWrong = useCallback((wordId: number) => {
    if (!BIBLE_ITEMS_MAP[wordId]) return;
    const current = loadBibleWrongs();
    const existing = current.find((r) => r.wordId === wordId);
    const now = Date.now();
    const updated = existing
      ? current.map((r) =>
          r.wordId === wordId
            ? { ...r, wrongCount: r.wrongCount + 1, lastWrongAt: now }
            : r
        )
      : [{ wordId, wrongCount: 1, lastWrongAt: now }, ...current];
    persistBibleWrongs(updated);
    setWrongs(updated);
  }, []);

  const removeWrong = useCallback((wordId: number) => {
    const updated = loadBibleWrongs().filter((r) => r.wordId !== wordId);
    persistBibleWrongs(updated);
    setWrongs(updated);
  }, []);

  const toggleManualWrong = useCallback((wordId: number) => {
    if (!BIBLE_ITEMS_MAP[wordId]) return;
    const current = loadBibleWrongs();
    const exists = current.some((r) => r.wordId === wordId);
    const updated = exists
      ? current.filter((r) => r.wordId !== wordId)
      : [{ wordId, wrongCount: 1, lastWrongAt: Date.now() }, ...current];
    persistBibleWrongs(updated);
    setWrongs(updated);
  }, []);

  const clearCategoryWrongs = useCallback((category: BibleCategory) => {
    const updated = loadBibleWrongs().filter(
      (r) => BIBLE_ITEMS_MAP[r.wordId]?.category !== category
    );
    persistBibleWrongs(updated);
    setWrongs(updated);
  }, []);

  return {
    wrongs,
    recordWrong,
    removeWrong,
    toggleManualWrong,
    clearCategoryWrongs,
  };
}
