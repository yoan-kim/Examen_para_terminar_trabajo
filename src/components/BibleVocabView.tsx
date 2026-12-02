import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  BookOpen,
  Users,
  List,
  Zap,
  PenTool,
  AlertCircle,
  Volume2,
  Eye,
  EyeOff,
  Search,
  Trash2,
  Shuffle,
  RotateCcw,
  X,
} from 'lucide-react';
import { AppLanguage, I18N } from '../data/i18n';
import { VocabWord } from '../data/vocabData';
import {
  BibleCategory,
  BibleVocabItem,
  ALL_BIBLE_BOOKS,
  OLD_TESTAMENT_BOOKS,
  NEW_TESTAMENT_BOOKS,
  ALL_BIBLE_PEOPLE,
  BIBLE_ITEMS_MAP,
  useBibleWrongs,
} from '../data/bibleVocabData';
import { speakEcuadorSpanish, prefetchSpanishWords } from '../utils/tts';
import { QuizEngine } from './QuizEngine';
import { WordTipNoteBox } from './WordTipNoteBox';

interface BibleVocabViewProps {
  lang: AppLanguage;
  isActiveView: boolean;
}

type BibleSubTab = 'list' | 'speed' | 'write' | 'wrong';
type WrongSubMode = 'list' | 'speed' | 'write';
type QuestionCountOption = 10 | 20 | 30 | 'all';

function sampleRandomItems<T>(items: T[], count: QuestionCountOption): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  if (count === 'all' || count >= copy.length) {
    return copy;
  }
  return copy.slice(0, count);
}

export const BibleVocabView: React.FC<BibleVocabViewProps> = ({
  lang,
  isActiveView,
}) => {
  const t = I18N[lang];
  const {
    wrongs,
    recordWrong,
    removeWrong,
    toggleManualWrong,
    clearCategoryWrongs,
  } = useBibleWrongs();

  const [category, setCategory] = useState<BibleCategory>('books');
  const [subTab, setSubTab] = useState<BibleSubTab>('list');
  const [wrongSubMode, setWrongSubMode] = useState<WrongSubMode>('list');
  const [questionCount, setQuestionCount] = useState<QuestionCountOption>(20);
  const [sampleSeed, setSampleSeed] = useState(0);

  // List search & masking state
  const [searchQuery, setSearchQuery] = useState('');
  const [maskTermAll, setMaskTermAll] = useState(false);
  const [maskDefAll, setMaskDefAll] = useState(false);
  const [unmaskedTermIds, setUnmaskedTermIds] = useState<number[]>([]);
  const [unmaskedDefIds, setUnmaskedDefIds] = useState<number[]>([]);
  const [confirmClearWrongs, setConfirmClearWrongs] = useState(false);

  // Inline feedback banner
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showFeedback = useCallback((msg: string) => {
    setFeedbackMsg(msg);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setFeedbackMsg(null), 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setUnmaskedTermIds([]);
    setUnmaskedDefIds([]);
  }, [maskTermAll, maskDefAll, category]);

  const categoryItems: BibleVocabItem[] = useMemo(
    () => (category === 'books' ? ALL_BIBLE_BOOKS : ALL_BIBLE_PEOPLE),
    [category]
  );

  // Sampled pool for Speed & Write self-tests
  const sampledQuizPool: VocabWord[] = useMemo(() => {
    void sampleSeed;
    return sampleRandomItems(categoryItems, questionCount);
  }, [categoryItems, questionCount, sampleSeed]);

  // Background prefetch Spanish audio for active sampled quiz words (or first 25 in list)
  useEffect(() => {
    if (!isActiveView) return;
    const targets =
      subTab === 'speed' || subTab === 'write'
        ? sampledQuizPool.slice(0, 25).map((w) => w.es)
        : categoryItems.slice(0, 20).map((w) => w.es);
    if (targets.length > 0) {
      prefetchSpanishWords(targets);
    }
  }, [isActiveView, subTab, sampledQuizPool, categoryItems]);

  const wrongMap = useMemo(() => {
    const map = new Map<number, { wrongCount: number; lastWrongAt: number }>();
    for (const r of wrongs) {
      map.set(r.wordId, {
        wrongCount: r.wrongCount,
        lastWrongAt: r.lastWrongAt,
      });
    }
    return map;
  }, [wrongs]);

  const booksWrongCount = useMemo(
    () => wrongs.filter((r) => BIBLE_ITEMS_MAP[r.wordId]?.category === 'books').length,
    [wrongs]
  );

  const peopleWrongCount = useMemo(
    () => wrongs.filter((r) => BIBLE_ITEMS_MAP[r.wordId]?.category === 'people').length,
    [wrongs]
  );

  const categoryWrongEntries = useMemo(() => {
    return wrongs
      .map((rec) => {
        const item = BIBLE_ITEMS_MAP[rec.wordId];
        if (!item || item.category !== category) return null;
        return { item, rec };
      })
      .filter(
        (
          entry
        ): entry is {
          item: BibleVocabItem;
          rec: (typeof wrongs)[number];
        } => Boolean(entry)
      )
      .sort((a, b) => b.rec.lastWrongAt - a.rec.lastWrongAt);
  }, [wrongs, category]);

  const wrongQuizPool: VocabWord[] = useMemo(
    () => categoryWrongEntries.map((e) => e.item),
    [categoryWrongEntries]
  );

  useEffect(() => {
    if (categoryWrongEntries.length === 0 && wrongSubMode !== 'list') {
      setWrongSubMode('list');
    }
  }, [categoryWrongEntries.length, wrongSubMode]);

  const filteredOldTestament = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return OLD_TESTAMENT_BOOKS;
    return OLD_TESTAMENT_BOOKS.filter(
      (w) => w.es.toLowerCase().includes(q) || w.ko.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  const filteredNewTestament = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return NEW_TESTAMENT_BOOKS;
    return NEW_TESTAMENT_BOOKS.filter(
      (w) => w.es.toLowerCase().includes(q) || w.ko.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  const filteredPeople = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return ALL_BIBLE_PEOPLE;
    return ALL_BIBLE_PEOPLE.filter(
      (w) => w.es.toLowerCase().includes(q) || w.ko.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  const handleCategoryChange = (nextCategory: BibleCategory) => {
    setCategory(nextCategory);
    setWrongSubMode('list');
    setSearchQuery('');
    setConfirmClearWrongs(false);
    setSampleSeed((prev) => prev + 1);
  };

  const handleQuizAnswerResult = useCallback(
    (word: VocabWord, isCorrect: boolean) => {
      if (!isCorrect) {
        recordWrong(word.id);
      }
    },
    [recordWrong]
  );

  const noopToggleFocus = useCallback(() => {}, []);

  const isTermMasked = (id: number) =>
    maskTermAll && !unmaskedTermIds.includes(id);
  const isDefMasked = (id: number) =>
    maskDefAll && !unmaskedDefIds.includes(id);

  const countOptions: Array<{ value: QuestionCountOption; label: string }> = [
    { value: 10, label: '10단어' },
    { value: 20, label: '20단어' },
    { value: 30, label: '30단어' },
    { value: 'all', label: `전체 (${categoryItems.length})` },
  ];

  const renderVocabCard = (item: BibleVocabItem) => {
    const termMasked = isTermMasked(item.id);
    const defMasked = isDefMasked(item.id);
    const wrongInfo = wrongMap.get(item.id);

    return (
      <div
        key={item.id}
        className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 flex flex-col gap-1.5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => speakEcuadorSpanish(item.es)}
              title={t.listenPronunciationTooltip}
              className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-slate-700 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Volume2 className="w-4 h-4" />
            </button>

            <span className="text-xs font-extrabold text-slate-400 dark:text-slate-500 font-mono tabular-nums w-6 shrink-0">
              {item.orderIndex}.
            </span>

            {termMasked ? (
              <button
                type="button"
                onClick={() =>
                  setUnmaskedTermIds((prev) => [...prev, item.id])
                }
                className="min-h-[30px] min-w-[90px] px-3 py-1 rounded-lg bg-white dark:bg-slate-800 border border-dashed border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-400 dark:text-slate-500 cursor-pointer"
              >
                {t.touchToReveal}
              </button>
            ) : (
              <span className="font-extrabold text-indigo-600 dark:text-indigo-400 text-base break-words">
                {item.es}
              </span>
            )}
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2 pl-11 sm:pl-0">
            {defMasked ? (
              <button
                type="button"
                onClick={() => setUnmaskedDefIds((prev) => [...prev, item.id])}
                className="min-h-[30px] min-w-[100px] px-3 py-1 rounded-lg bg-white dark:bg-slate-800 border border-dashed border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-400 dark:text-slate-500 cursor-pointer"
              >
                {t.touchToReveal}
              </button>
            ) : (
              <span className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-300 sm:text-right leading-snug">
                {item.ko}
              </span>
            )}

            <button
              type="button"
              onClick={() => toggleManualWrong(item.id)}
              title={
                wrongInfo
                  ? '성경 오답 목록에서 제거'
                  : '성경 오답 목록에 직접 추가'
              }
              className={`h-8 px-2 rounded-lg border text-[11px] font-extrabold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
                wrongInfo
                  ? 'border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400'
              }`}
            >
              <AlertCircle className="w-3.5 h-3.5" />
              <span>{wrongInfo ? `오답 ${wrongInfo.wrongCount}` : '오답'}</span>
            </button>
          </div>
        </div>

        <WordTipNoteBox word={item} compact />
      </div>
    );
  };

  const categoryTitle = category === 'books' ? '성경장' : '성경인물';

  return (
    <div className="flex flex-col gap-4">
      {/* Header & Top Category Switcher: 성경장 vs 성경인물 */}
      <div className="flex flex-col gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              성경단어 셀프테스트
            </h3>
            <span className="text-xs font-extrabold font-mono text-indigo-600 dark:text-indigo-400 tabular-nums">
              총 {ALL_BIBLE_BOOKS.length + ALL_BIBLE_PEOPLE.length}항목
            </span>
          </div>
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
            철자시험: 목록 표기 100% 일치 채점
          </span>
        </div>

        {/* 2 Primary Category Tabs: 성경장 / 성경인물 */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => handleCategoryChange('books')}
            className={`min-h-[46px] px-3 py-2.5 rounded-xl border-2 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer ${
              category === 'books'
                ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 shadow-2xs'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <BookOpen className="w-4 h-4 shrink-0" />
            <span>성경장 (66권)</span>
            {booksWrongCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/70 text-rose-700 dark:text-rose-300 text-[10px] font-mono">
                오답 {booksWrongCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => handleCategoryChange('people')}
            className={`min-h-[46px] px-3 py-2.5 rounded-xl border-2 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer ${
              category === 'people'
                ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 shadow-2xs'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <Users className="w-4 h-4 shrink-0" />
            <span>성경인물 (50명)</span>
            {peopleWrongCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/70 text-rose-700 dark:text-rose-300 text-[10px] font-mono">
                오답 {peopleWrongCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Inline Feedback Banner */}
      {feedbackMsg && (
        <div className="rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 px-3.5 py-2.5 text-xs sm:text-sm font-extrabold text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <span>{feedbackMsg}</span>
          <button
            type="button"
            onClick={() => setFeedbackMsg(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            aria-label="알림 닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 4 Sub-Mode Tabs: 단어장 / 스피드시험 / 철자시험 / 오답시험 */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-xl bg-slate-200/80 dark:bg-slate-800">
        <button
          type="button"
          onClick={() => setSubTab('list')}
          className={`min-h-[38px] px-2 py-1.5 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
            subTab === 'list'
              ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <List className="w-3.5 h-3.5 shrink-0" />
          <span>단어장 ({categoryItems.length})</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubTab('speed');
            setSampleSeed((prev) => prev + 1);
          }}
          className={`min-h-[38px] px-2 py-1.5 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
            subTab === 'speed'
              ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Zap className="w-3.5 h-3.5 shrink-0" />
          <span>스피드시험</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubTab('write');
            setSampleSeed((prev) => prev + 1);
          }}
          className={`min-h-[38px] px-2 py-1.5 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
            subTab === 'write'
              ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <PenTool className="w-3.5 h-3.5 shrink-0" />
          <span>철자시험</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubTab('wrong');
            setWrongSubMode('list');
          }}
          className={`min-h-[38px] px-2 py-1.5 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
            subTab === 'wrong'
              ? 'bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>오답시험 ({categoryWrongEntries.length})</span>
        </button>
      </div>

      {/* ================= SUB-TAB 1: 단어장 ================= */}
      {subTab === 'list' && (
        <div className="flex flex-col gap-3">
          {/* Search + Masking Controls */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`${categoryTitle} 검색 (한국어 / 스페인어)`}
              className="w-full min-h-[40px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs sm:text-sm font-semibold outline-none focus:border-indigo-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setMaskTermAll((prev) => !prev)}
              className={`min-h-[40px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                maskTermAll
                  ? 'border-rose-400 bg-rose-50 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {maskTermAll ? (
                <Eye className="w-4 h-4" />
              ) : (
                <EyeOff className="w-4 h-4" />
              )}
              <span>{maskTermAll ? t.maskTermShow : t.maskTermHide}</span>
            </button>

            <button
              type="button"
              onClick={() => setMaskDefAll((prev) => !prev)}
              className={`min-h-[40px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                maskDefAll
                  ? 'border-rose-400 bg-rose-50 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {maskDefAll ? (
                <Eye className="w-4 h-4" />
              ) : (
                <EyeOff className="w-4 h-4" />
              )}
              <span>{maskDefAll ? t.maskDefShow : t.maskDefHide}</span>
            </button>
          </div>

          {/* List Content */}
          {category === 'books' ? (
            filteredOldTestament.length === 0 &&
            filteredNewTestament.length === 0 ? (
              <div className="py-10 text-center text-sm font-bold text-slate-500 dark:text-slate-400">
                검색어와 일치하는 성경장이 없습니다.
              </div>
            ) : (
              <div className="max-h-[58vh] overflow-y-auto flex flex-col gap-2 pr-1">
                {filteredOldTestament.length > 0 && (
                  <>
                    <div className="sticky top-0 z-10 py-1.5 px-3 rounded-lg bg-slate-200/95 dark:bg-slate-800/95 backdrop-blur-xs text-xs font-extrabold text-slate-700 dark:text-slate-200 flex items-center justify-between">
                      <span>구약성경</span>
                      <span className="font-mono text-indigo-600 dark:text-indigo-400">
                        {filteredOldTestament.length}권
                      </span>
                    </div>
                    {filteredOldTestament.map(renderVocabCard)}
                  </>
                )}

                {filteredNewTestament.length > 0 && (
                  <>
                    <div className="sticky top-0 z-10 mt-2 py-1.5 px-3 rounded-lg bg-slate-200/95 dark:bg-slate-800/95 backdrop-blur-xs text-xs font-extrabold text-slate-700 dark:text-slate-200 flex items-center justify-between">
                      <span>신약성경</span>
                      <span className="font-mono text-indigo-600 dark:text-indigo-400">
                        {filteredNewTestament.length}권
                      </span>
                    </div>
                    {filteredNewTestament.map(renderVocabCard)}
                  </>
                )}
              </div>
            )
          ) : filteredPeople.length === 0 ? (
            <div className="py-10 text-center text-sm font-bold text-slate-500 dark:text-slate-400">
              검색어와 일치하는 성경인물이 없습니다.
            </div>
          ) : (
            <div className="max-h-[58vh] overflow-y-auto flex flex-col gap-2 pr-1">
              {filteredPeople.map(renderVocabCard)}
            </div>
          )}
        </div>
      )}

      {/* ================= SUB-TAB 2 & 3: 스피드시험 / 철자시험 ================= */}
      {(subTab === 'speed' || subTab === 'write') && (
        <div className="flex flex-col gap-3.5">
          {/* Question Count Picker Bar */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 p-3 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-extrabold text-slate-600 dark:text-slate-300 mr-1">
                출제 분량:
              </span>
              {countOptions.map((opt) => (
                <button
                  key={String(opt.value)}
                  type="button"
                  onClick={() => {
                    setQuestionCount(opt.value);
                    setSampleSeed((prev) => prev + 1);
                  }}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-extrabold cursor-pointer transition-colors ${
                    questionCount === opt.value
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                setSampleSeed((prev) => prev + 1);
                showFeedback(
                  `${categoryTitle}에서 ${sampledQuizPool.length}단어를 새로 랜덤 추출했습니다.`
                );
              }}
              className="min-h-[32px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>새로 섞기</span>
            </button>
          </div>

          <QuizEngine
            mode={subTab}
            wordsPool={sampledQuizPool}
            choicesPool={categoryItems}
            lang={lang}
            hideFocusButton={true}
            strictExactMatch={true}
            allowDigitTyping={true}
            customBanner={
              subTab === 'speed'
                ? `⚡ [${categoryTitle}] 스피드시험 (${sampledQuizPool.length}단어 · 총 ${
                    sampledQuizPool.length * 2
                  }문제) — 틀린 항목은 ${categoryTitle} 전용 오답시험에 자동 기록됩니다.`
                : `✍️ [${categoryTitle}] 철자시험 (${sampledQuizPool.length}단어 · 총 ${
                    sampledQuizPool.length * 2
                  }문제) — 대소문자·띨데·숫자·괄호까지 목록 표기와 100% 일치해야 정답입니다.`
            }
            focusIds={[]}
            onToggleFocus={noopToggleFocus}
            onAnswerResult={handleQuizAnswerResult}
            isActiveView={isActiveView && (subTab === 'speed' || subTab === 'write')}
            shuffleSeed={sampleSeed}
            onCompleteAllQuestions={() => {
              setSampleSeed((prev) => prev + 1);
              showFeedback(
                `[${categoryTitle}] ${
                  subTab === 'speed' ? '스피드시험' : '철자시험'
                } 1회전을 완료했습니다! 새 문제로 다시 출제합니다.`
              );
            }}
          />
        </div>
      )}

      {/* ================= SUB-TAB 4: 성경단어 전용 오답시험 ================= */}
      {subTab === 'wrong' && (
        <div className="flex flex-col gap-4">
          {categoryWrongEntries.length === 0 ? (
            <div className="py-12 px-4 text-center flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/40">
              <RotateCcw className="w-9 h-9 text-emerald-500" />
              <p className="text-base font-extrabold text-slate-800 dark:text-slate-200">
                현재 {categoryTitle} 오답 기록이 없습니다.
              </p>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md leading-relaxed">
                {categoryTitle}의 <strong>스피드시험</strong>이나{' '}
                <strong>철자시험</strong>에서 틀린 항목만 이곳에 따로 모입니다.
              </p>
            </div>
          ) : (
            <>
              {/* Wrong Sub-Mode Bar */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="inline-flex rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 p-1 gap-1 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setWrongSubMode('list')}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      wrongSubMode === 'list'
                        ? 'bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 shadow-2xs'
                        : 'text-rose-800/70 dark:text-rose-300/70 hover:text-rose-900 dark:hover:text-rose-200'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                    <span>오답 목록 ({categoryWrongEntries.length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setWrongSubMode('speed');
                      setSampleSeed((prev) => prev + 1);
                    }}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      wrongSubMode === 'speed'
                        ? 'bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 shadow-2xs'
                        : 'text-rose-800/70 dark:text-rose-300/70 hover:text-rose-900 dark:hover:text-rose-200'
                    }`}
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>스피드 오답시험</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setWrongSubMode('write');
                      setSampleSeed((prev) => prev + 1);
                    }}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      wrongSubMode === 'write'
                        ? 'bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 shadow-2xs'
                        : 'text-rose-800/70 dark:text-rose-300/70 hover:text-rose-900 dark:hover:text-rose-200'
                    }`}
                  >
                    <PenTool className="w-3.5 h-3.5" />
                    <span>철자 오답시험</span>
                  </button>
                </div>

                {wrongSubMode === 'list' && (
                  <div className="flex items-center gap-1.5">
                    {confirmClearWrongs ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            clearCategoryWrongs(category);
                            setConfirmClearWrongs(false);
                            showFeedback(
                              `${categoryTitle} 오답 목록을 모두 비웠습니다.`
                            );
                          }}
                          className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer"
                        >
                          오답 전체 비우기 확인
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearWrongs(false)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          취소
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearWrongs(true)}
                        className="px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-slate-900 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-xs font-bold text-rose-600 dark:text-rose-400 cursor-pointer"
                      >
                        오답 전체 비우기
                      </button>
                    )}
                  </div>
                )}
              </div>

              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                ※ {categoryTitle} 오답 목록은 직접 삭제할 때까지 유지됩니다.
              </p>

              {/* Wrong List */}
              {wrongSubMode === 'list' && (
                <div className="max-h-[54vh] overflow-y-auto flex flex-col gap-2 pr-1">
                  {categoryWrongEntries.map(({ item, rec }) => (
                    <div
                      key={item.id}
                      className="p-3.5 rounded-xl bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200/80 dark:border-rose-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => speakEcuadorSpanish(item.es)}
                          title={t.listenPronunciationTooltip}
                          className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-slate-700 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Volume2 className="w-4 h-4" />
                        </button>
                        <span className="px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300 text-[11px] font-extrabold font-mono shrink-0">
                          오답 {rec.wrongCount}회
                        </span>
                        <span className="font-extrabold text-indigo-600 dark:text-indigo-400 text-base break-words">
                          {item.es}
                        </span>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-2.5 pl-11 sm:pl-0">
                        <span className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-300 sm:text-right">
                          {item.ko}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeWrong(item.id)}
                          className="px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 hover:bg-rose-100 dark:hover:bg-rose-950 text-rose-600 dark:text-rose-400 text-xs font-extrabold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>오답 제거</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Wrong Speed or Write Quiz */}
              {(wrongSubMode === 'speed' || wrongSubMode === 'write') && (
                <QuizEngine
                  mode={wrongSubMode}
                  wordsPool={wrongQuizPool}
                  choicesPool={categoryItems}
                  lang={lang}
                  hideFocusButton={true}
                  strictExactMatch={true}
                  allowDigitTyping={true}
                  customBanner={`🔥 [${categoryTitle}] 전용 ${
                    wrongSubMode === 'speed' ? '스피드' : '철자'
                  } 오답시험 (${wrongQuizPool.length}단어 · 총 ${
                    wrongQuizPool.length * 2
                  }문제) — 직접 삭제할 때까지 유지됩니다.`}
                  focusIds={[]}
                  onToggleFocus={noopToggleFocus}
                  onAnswerResult={handleQuizAnswerResult}
                  isActiveView={
                    isActiveView &&
                    subTab === 'wrong' &&
                    (wrongSubMode === 'speed' || wrongSubMode === 'write')
                  }
                  shuffleSeed={sampleSeed}
                  onCompleteAllQuestions={() => {
                    setSampleSeed((prev) => prev + 1);
                    showFeedback(
                      `[${categoryTitle}] 오답시험 1회전을 완료했습니다! 다시 섞어 출제합니다.`
                    );
                  }}
                />
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
