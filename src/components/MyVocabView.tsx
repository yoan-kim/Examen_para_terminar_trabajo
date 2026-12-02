import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  Volume2,
  Trash2,
  Eye,
  EyeOff,
  Plus,
  List,
  Zap,
  PenTool,
  AlertCircle,
  Download,
  Upload,
  Pencil,
  Check,
  X,
  Search,
  FileText,
  BookMarked,
  RotateCcw,
} from 'lucide-react';
import { AppLanguage, I18N } from '../data/i18n';
import { VocabWord } from '../data/vocabData';
import { speakEcuadorSpanish, prefetchSpanishWords } from '../utils/tts';
import {
  useMyVocab,
  toCustomVocabWord,
  parseBulkVocabLines,
  buildMyVocabBackupJson,
  parseMyVocabBackupJson,
} from '../utils/myVocabStorage';
import { QuizEngine } from './QuizEngine';
import { WordTipNoteBox } from './WordTipNoteBox';

interface MyVocabViewProps {
  lang: AppLanguage;
  isActiveView: boolean;
}

type MyVocabSubTab = 'manage' | 'speed' | 'write' | 'wrong';
type WrongSubMode = 'list' | 'speed' | 'write';

const SPANISH_ACCENT_CHARS = ['á', 'é', 'í', 'ó', 'ú', 'ñ', '¿', '¡'];
const MIN_SPEED_WORDS = 4;

export const MyVocabView: React.FC<MyVocabViewProps> = ({
  lang,
  isActiveView,
}) => {
  const t = I18N[lang];
  const {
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
  } = useMyVocab();

  const [subTab, setSubTab] = useState<MyVocabSubTab>('manage');
  const [wrongSubMode, setWrongSubMode] = useState<WrongSubMode>('list');
  const [entryMode, setEntryMode] = useState<'single' | 'bulk'>('single');
  const [quizShuffleSeed, setQuizShuffleSeed] = useState(0);

  // Single-word input state
  const [esInput, setEsInput] = useState('');
  const [koInput, setKoInput] = useState('');
  const esInputRef = useRef<HTMLInputElement | null>(null);

  // Bulk multi-line paste state
  const [bulkText, setBulkText] = useState('');

  // List controls state
  const [searchQuery, setSearchQuery] = useState('');
  const [maskTermAll, setMaskTermAll] = useState(false);
  const [maskDefAll, setMaskDefAll] = useState(false);
  const [unmaskedTermIds, setUnmaskedTermIds] = useState<number[]>([]);
  const [unmaskedDefIds, setUnmaskedDefIds] = useState<number[]>([]);

  // Inline editing state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editEs, setEditEs] = useState('');
  const [editKo, setEditKo] = useState('');

  // Inline confirmation states (no window.confirm)
  const [confirmClearWords, setConfirmClearWords] = useState(false);
  const [confirmClearWrongs, setConfirmClearWrongs] = useState(false);

  // Inline feedback toast
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const showFeedback = useCallback(
    (type: 'success' | 'error' | 'info', message: string) => {
      setFeedback({ type, message });
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
      feedbackTimerRef.current = setTimeout(() => {
        setFeedback(null);
      }, 3600);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setUnmaskedTermIds([]);
    setUnmaskedDefIds([]);
  }, [maskTermAll, maskDefAll]);

  // Convert custom items to VocabWord objects for QuizEngine & WordTipNoteBox
  const vocabWords: VocabWord[] = useMemo(
    () => words.map(toCustomVocabWord),
    [words]
  );

  // Background prefetch server TTS for custom words so MacBook/AirPods playback is instant
  useEffect(() => {
    if (!isActiveView || words.length === 0) return;
    prefetchSpanishWords(words.slice(0, 30).map((w) => w.es));
  }, [isActiveView, words]);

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

  const wrongEntries = useMemo(() => {
    const wordById = new Map(words.map((w) => [w.id, w]));
    return wrongs
      .map((rec) => {
        const word = wordById.get(rec.wordId);
        if (!word) return null;
        return { word, rec };
      })
      .filter(
        (
          entry
        ): entry is {
          word: (typeof words)[number];
          rec: (typeof wrongs)[number];
        } => Boolean(entry)
      )
      .sort((a, b) => b.rec.lastWrongAt - a.rec.lastWrongAt);
  }, [words, wrongs]);

  const wrongVocabWords: VocabWord[] = useMemo(
    () => wrongEntries.map((e) => toCustomVocabWord(e.word)),
    [wrongEntries]
  );

  // Reset wrong sub-mode to list if all wrong items were deleted
  useEffect(() => {
    if (wrongEntries.length === 0 && wrongSubMode !== 'list') {
      setWrongSubMode('list');
    }
  }, [wrongEntries.length, wrongSubMode]);

  const filteredWords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return words;
    return words.filter(
      (w) => w.es.toLowerCase().includes(q) || w.ko.toLowerCase().includes(q)
    );
  }, [words, searchQuery]);

  const parsedBulkPreview = useMemo(
    () => parseBulkVocabLines(bulkText),
    [bulkText]
  );

  const insertAccentIntoEsInput = (ch: string) => {
    const ref = esInputRef.current;
    if (!ref) {
      setEsInput((prev) => prev + ch);
      return;
    }
    const start = ref.selectionStart ?? esInput.length;
    const end = ref.selectionEnd ?? esInput.length;
    const next = esInput.slice(0, start) + ch + esInput.slice(end);
    setEsInput(next);
    setTimeout(() => {
      ref.focus();
      ref.setSelectionRange(start + ch.length, start + ch.length);
    }, 0);
  };

  const handleSingleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = addWord(esInput, koInput);
    if (!res.ok) {
      if (res.reason === 'empty') {
        showFeedback('error', '스페인어와 한국어 뜻을 모두 입력해 주세요.');
      } else if (res.reason === 'duplicate') {
        showFeedback('error', '이미 나만의 단어장에 등록된 스페인어 단어입니다.');
      }
      return;
    }
    const addedEs = esInput.trim();
    setEsInput('');
    setKoInput('');
    showFeedback('success', `"${addedEs}" 단어가 나만의 단어장에 등록되었습니다.`);
    setTimeout(() => esInputRef.current?.focus(), 0);
  };

  const handleBulkSubmit = () => {
    if (parsedBulkPreview.items.length === 0) {
      showFeedback(
        'error',
        '인식된 단어가 없습니다. "hola - 안녕"처럼 스페인어와 뜻을 구분해 입력해 주세요.'
      );
      return;
    }
    const { addedCount, duplicateCount } = addWordsBulk(
      parsedBulkPreview.items
    );
    if (addedCount === 0 && duplicateCount > 0) {
      showFeedback(
        'info',
        `입력한 ${duplicateCount}개 단어가 모두 이미 등록되어 있습니다.`
      );
      return;
    }
    setBulkText('');
    const parts = [`${addedCount}개 단어 일괄 등록 완료`];
    if (duplicateCount > 0) parts.push(`중복 ${duplicateCount}개 제외`);
    if (parsedBulkPreview.skippedCount > 0) {
      parts.push(`형식 미일치 ${parsedBulkPreview.skippedCount}줄 건너뜀`);
    }
    showFeedback('success', parts.join(' · '));
  };

  const startEdit = (word: (typeof words)[number]) => {
    setEditingId(word.id);
    setEditEs(word.es);
    setEditKo(word.ko);
  };

  const handleSaveEdit = (wordId: number) => {
    const res = updateWord(wordId, editEs, editKo);
    if (!res.ok) {
      if (res.reason === 'empty') {
        showFeedback('error', '스페인어와 한국어 뜻을 비워둘 수 없습니다.');
      } else {
        showFeedback('error', '같은 스페인어 단어가 이미 존재합니다.');
      }
      return;
    }
    setEditingId(null);
    showFeedback('success', '단어 내용이 수정되었습니다.');
  };

  const handleExportBackup = () => {
    if (words.length === 0) {
      showFeedback('info', '내보낼 단어가 아직 없습니다.');
      return;
    }
    const json = buildMyVocabBackupJson(words, wrongs);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const today = new Date().toISOString().slice(0, 10);
    const a = document.createElement('a');
    a.href = url;
    a.download = `my-spanish-vocab-${today}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showFeedback(
      'success',
      `단어 ${words.length}개(오답 ${wrongs.length}개 포함) 백업 파일을 저장했습니다.`
    );
  };

  const handleImportFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      const parsed = parseMyVocabBackupJson(content);
      if (!parsed.ok) {
        showFeedback('error', parsed.error);
        return;
      }
      const { addedCount, skippedDuplicates, addedWrongs } = importBackupData(
        parsed.words,
        parsed.wrongs
      );
      const summary = [`단어 ${addedCount}개 불러옴`];
      if (addedWrongs > 0) summary.push(`오답 ${addedWrongs}개 복원`);
      if (skippedDuplicates > 0) summary.push(`중복 ${skippedDuplicates}개 유지`);
      showFeedback('success', summary.join(' · '));
    };
    reader.onerror = () => {
      showFeedback('error', '백업 파일을 읽는 중 오류가 발생했습니다.');
    };
    reader.readAsText(file, 'utf-8');
  };

  // Record missed words ONLY inside My Custom Vocab's isolated wrong-answer store.
  // Answering correctly does NOT auto-remove — wrong items stay until manually deleted.
  const handleQuizAnswerResult = useCallback(
    (word: VocabWord, isCorrect: boolean) => {
      if (!isCorrect) {
        recordWrong(word.id);
      }
    },
    [recordWrong]
  );

  const isTermMasked = (id: number) =>
    maskTermAll && !unmaskedTermIds.includes(id);
  const isDefMasked = (id: number) =>
    maskDefAll && !unmaskedDefIds.includes(id);

  const hasMinSpeedWords = words.length >= MIN_SPEED_WORDS;
  const noopToggleFocus = useCallback(() => {}, []);

  return (
    <div className="flex flex-col gap-4">
      {/* Top Header & Backup Controls */}
      <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800 gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            <BookMarked className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              나만의 단어장
            </h3>
          </div>
          <span className="text-xs font-extrabold font-mono text-indigo-600 dark:text-indigo-400 tabular-nums">
            총 {words.length}단어
          </span>
          {wrongEntries.length > 0 && (
            <span className="px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 text-[11px] font-extrabold font-mono tabular-nums">
              오답 {wrongEntries.length}
            </span>
          )}
        </div>

        {/* JSON Export / Import */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={handleExportBackup}
            title="나만의 단어장과 오답 기록을 JSON 백업 파일로 내보내기"
            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            <span>백업 내보내기</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="저장해 둔 JSON 백업 파일에서 단어와 오답 기록 불러오기"
            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>백업 불러오기</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportFileChange}
            className="hidden"
          />
        </div>
      </div>

      {/* Inline Feedback Banner */}
      {feedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm font-extrabold flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200'
              : feedback.type === 'error'
              ? 'border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200'
              : 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            aria-label="알림 닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 4 Sub-Tabs: 단어 관리 / 스피드시험 / 철자시험 / 오답시험 */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-xl bg-slate-200/80 dark:bg-slate-800">
        <button
          type="button"
          onClick={() => setSubTab('manage')}
          className={`min-h-[38px] px-2 py-1.5 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
            subTab === 'manage'
              ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <List className="w-3.5 h-3.5 shrink-0" />
          <span>단어 관리 ({words.length})</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubTab('speed');
            setQuizShuffleSeed((prev) => prev + 1);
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
            setQuizShuffleSeed((prev) => prev + 1);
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
          <span>오답시험 ({wrongEntries.length})</span>
        </button>
      </div>

      {/* ================= SUB-TAB 1: 단어 관리 ================= */}
      {subTab === 'manage' && (
        <div className="flex flex-col gap-4">
          {/* Entry Mode Switcher: Single vs Bulk */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="inline-flex rounded-lg bg-slate-200/80 dark:bg-slate-800 p-0.5">
                <button
                  type="button"
                  onClick={() => setEntryMode('single')}
                  className={`px-3 py-1.5 rounded-md text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    entryMode === 'single'
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>1개씩 등록</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEntryMode('bulk')}
                  className={`px-3 py-1.5 rounded-md text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    entryMode === 'bulk'
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>여러 줄 일괄 등록</span>
                </button>
              </div>
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                브라우저에 자동 저장됩니다
              </span>
            </div>

            {entryMode === 'single' ? (
              <form onSubmit={handleSingleSubmit} className="flex flex-col gap-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <input
                    ref={esInputRef}
                    type="text"
                    value={esInput}
                    onChange={(e) => setEsInput(e.target.value)}
                    placeholder="스페인어 단어/표현 (예: aprovechar)"
                    autoComplete="off"
                    autoCapitalize="none"
                    className="sm:col-span-5 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-bold outline-none focus:border-indigo-500"
                  />
                  <input
                    type="text"
                    value={koInput}
                    onChange={(e) => setKoInput(e.target.value)}
                    placeholder="한국어 뜻 (예: 활용하다, 이용하다)"
                    autoComplete="off"
                    className="sm:col-span-5 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-bold outline-none focus:border-indigo-500"
                  />
                  <button
                    type="submit"
                    className="sm:col-span-2 min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:scale-[0.99] text-white text-sm font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                  >
                    <Plus className="w-4 h-4" />
                    <span>추가</span>
                  </button>
                </div>

                {/* Spanish Tilde Quick Insert Bar */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mr-1">
                    띨데 입력:
                  </span>
                  {SPANISH_ACCENT_CHARS.map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => insertAccentIntoEsInput(ch)}
                      title={`스페인어 입력칸에 ${ch} 삽입`}
                      className="w-8 h-8 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-sm font-extrabold flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
                    >
                      {ch}
                    </button>
                  ))}
                </div>
              </form>
            ) : (
              <div className="flex flex-col gap-2.5">
                <textarea
                  rows={5}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={`한 줄에 한 단어씩 붙여넣으세요 (하이픈 -, 쉼표 ,, 콜론 :, 엑셀 복사 모두 지원)\n예시:\naprovechar - 활용하다\ninolvidable, 잊을 수 없는\n¿Qué tal? : 잘 지내?`}
                  className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs sm:text-sm font-semibold leading-relaxed outline-none focus:border-indigo-500 resize-y"
                />
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-xs font-bold text-slate-600 dark:text-slate-400">
                    인식된 단어:{' '}
                    <span className="text-indigo-600 dark:text-indigo-400 font-extrabold font-mono">
                      {parsedBulkPreview.items.length}개
                    </span>
                    {parsedBulkPreview.skippedCount > 0 && (
                      <span className="ml-2 text-amber-600 dark:text-amber-400">
                        (형식 미일치 {parsedBulkPreview.skippedCount}줄)
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleBulkSubmit}
                    disabled={parsedBulkPreview.items.length === 0}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    <span>
                      {parsedBulkPreview.items.length}개 일괄 등록하기
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* List Search, Masking & Clear Controls */}
          {words.length > 0 && (
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center gap-2 flex-wrap">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="내 단어 검색 (스페인어 / 한국어)"
                    className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs sm:text-sm font-semibold outline-none focus:border-indigo-500"
                  />
                </div>

                {confirmClearWords ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        clearAllWords();
                        setConfirmClearWords(false);
                        showFeedback('info', '나만의 단어장을 모두 비웠습니다.');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer"
                    >
                      전체 삭제 확인
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearWords(false)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      취소
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearWords(true)}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-slate-600 dark:text-slate-400 cursor-pointer"
                  >
                    전체 비우기
                  </button>
                )}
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
            </div>
          )}

          {/* Custom Word List */}
          {words.length === 0 ? (
            <div className="py-12 px-4 text-center flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/40">
              <BookMarked className="w-9 h-9 text-slate-400" />
              <p className="text-sm sm:text-base font-extrabold text-slate-800 dark:text-slate-200">
                아직 등록된 나만의 단어가 없습니다.
              </p>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md leading-relaxed">
                위 입력칸에서 스페인어와 한국어 뜻을 1개씩 추가하거나 여러 줄을
                한 번에 붙여넣어 보세요. 등록한 단어로 스피드·철자·전용
                오답시험을 바로 볼 수 있습니다.
              </p>
            </div>
          ) : filteredWords.length === 0 ? (
            <div className="py-10 text-center text-sm font-bold text-slate-500 dark:text-slate-400">
              검색어와 일치하는 단어가 없습니다.
            </div>
          ) : (
            <div className="max-h-[56vh] overflow-y-auto flex flex-col gap-2 pr-1">
              {filteredWords.map((item) => {
                const asVocab = toCustomVocabWord(item);
                const isEditing = editingId === item.id;
                const wrongInfo = wrongMap.get(item.id);
                const termMasked = isTermMasked(item.id);
                const defMasked = isDefMasked(item.id);

                return (
                  <div
                    key={item.id}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 flex flex-col gap-1.5"
                  >
                    {isEditing ? (
                      <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                        <input
                          type="text"
                          value={editEs}
                          onChange={(e) => setEditEs(e.target.value)}
                          placeholder="스페인어"
                          className="flex-1 min-h-[38px] px-3 py-1.5 rounded-lg border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm font-bold outline-none"
                        />
                        <input
                          type="text"
                          value={editKo}
                          onChange={(e) => setEditKo(e.target.value)}
                          placeholder="한국어 뜻"
                          className="flex-1 min-h-[38px] px-3 py-1.5 rounded-lg border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm font-bold outline-none"
                        />
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleSaveEdit(item.id)}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>저장</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold cursor-pointer"
                          >
                            취소
                          </button>
                        </div>
                      </div>
                    ) : (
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

                        <div className="flex items-center justify-between sm:justify-end gap-2 pl-11 sm:pl-0 flex-wrap">
                          {defMasked ? (
                            <button
                              type="button"
                              onClick={() =>
                                setUnmaskedDefIds((prev) => [...prev, item.id])
                              }
                              className="min-h-[30px] min-w-[100px] px-3 py-1 rounded-lg bg-white dark:bg-slate-800 border border-dashed border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-400 dark:text-slate-500 cursor-pointer"
                            >
                              {t.touchToReveal}
                            </button>
                          ) : (
                            <span className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-300 sm:text-right leading-snug">
                              {item.ko}
                            </span>
                          )}

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => toggleManualWrong(item.id)}
                              title={
                                wrongInfo
                                  ? '전용 오답 목록에서 제거하기'
                                  : '전용 오답 목록에 직접 추가하기'
                              }
                              className={`h-8 px-2 rounded-lg border text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                wrongInfo
                                  ? 'border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <AlertCircle className="w-3.5 h-3.5" />
                              <span>
                                {wrongInfo ? `오답 ${wrongInfo.wrongCount}` : '오답'}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => startEdit(item)}
                              title="단어 수정"
                              className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => deleteWord(item.id)}
                              title="단어 삭제"
                              className="w-8 h-8 rounded-lg border border-rose-200 dark:border-rose-900/50 bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-rose-500 flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    <WordTipNoteBox word={asVocab} compact />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ================= SUB-TAB 2: 나만의 스피드시험 ================= */}
      {subTab === 'speed' && (
        <>
          {!hasMinSpeedWords ? (
            <div className="py-12 px-4 text-center flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-amber-300 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/20">
              <Zap className="w-9 h-9 text-amber-500" />
              <p className="text-base font-extrabold text-slate-900 dark:text-white">
                스피드시험은 최소 {MIN_SPEED_WORDS}단어 이상 등록해야 시작할 수
                있습니다.
              </p>
              <p className="text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-400">
                현재{' '}
                <strong className="text-indigo-600 dark:text-indigo-400 font-mono">
                  {words.length} / {MIN_SPEED_WORDS}단어
                </strong>{' '}
                등록됨 ({MIN_SPEED_WORDS - words.length}단어 더 추가해 주세요)
              </p>
              <button
                type="button"
                onClick={() => setSubTab('manage')}
                className="mt-1 min-h-[40px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>단어 추가하러 가기</span>
              </button>
            </div>
          ) : (
            <QuizEngine
              mode="speed"
              wordsPool={vocabWords}
              choicesPool={vocabWords}
              lang={lang}
              hideFocusButton={true}
              customBanner={`⚡ 나만의 단어장 스피드시험 (${words.length}단어 · 총 ${
                words.length * 2
              }문제) — 틀린 단어는 나만의 오답시험에 자동 기록됩니다.`}
              focusIds={[]}
              onToggleFocus={noopToggleFocus}
              onAnswerResult={handleQuizAnswerResult}
              isActiveView={isActiveView && subTab === 'speed'}
              shuffleSeed={quizShuffleSeed}
              onCompleteAllQuestions={() => {
                setSubTab('write');
                setQuizShuffleSeed((prev) => prev + 1);
              }}
            />
          )}
        </>
      )}

      {/* ================= SUB-TAB 3: 나만의 철자시험 ================= */}
      {subTab === 'write' && (
        <>
          {words.length === 0 ? (
            <div className="py-12 px-4 text-center flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700">
              <PenTool className="w-9 h-9 text-slate-400" />
              <p className="text-base font-extrabold text-slate-800 dark:text-slate-200">
                철자시험을 보려면 먼저 나만의 단어를 등록해 주세요.
              </p>
              <button
                type="button"
                onClick={() => setSubTab('manage')}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>단어 등록하기</span>
              </button>
            </div>
          ) : (
            <QuizEngine
              mode="write"
              wordsPool={vocabWords}
              choicesPool={vocabWords}
              lang={lang}
              hideFocusButton={true}
              customBanner={`✍️ 나만의 단어장 철자시험 (${words.length}단어 · 총 ${
                words.length * 2
              }문제) — 틀린 단어는 나만의 오답시험에 자동 기록됩니다.`}
              focusIds={[]}
              onToggleFocus={noopToggleFocus}
              onAnswerResult={handleQuizAnswerResult}
              isActiveView={isActiveView && subTab === 'write'}
              shuffleSeed={quizShuffleSeed}
              onCompleteAllQuestions={() => {
                setQuizShuffleSeed((prev) => prev + 1);
              }}
            />
          )}
        </>
      )}

      {/* ================= SUB-TAB 4: 나만의 전용 오답시험 ================= */}
      {subTab === 'wrong' && (
        <div className="flex flex-col gap-4">
          {wrongEntries.length === 0 ? (
            <div className="py-12 px-4 text-center flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/40">
              <RotateCcw className="w-9 h-9 text-emerald-500" />
              <p className="text-base font-extrabold text-slate-800 dark:text-slate-200">
                현재 나만의 단어장 오답 기록이 없습니다.
              </p>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md leading-relaxed">
                나만의 단어장 안에서 <strong>스피드시험</strong>이나{' '}
                <strong>철자시험</strong>을 보며 틀린 단어만 이곳에 따로
                모입니다. (기본 1,200단어 오답과는 완전히 분리됩니다)
              </p>
            </div>
          ) : (
            <>
              {/* Wrong Exam Mode Selector */}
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
                    <span>오답 목록 ({wrongEntries.length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setWrongSubMode('speed');
                      setQuizShuffleSeed((prev) => prev + 1);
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
                      setQuizShuffleSeed((prev) => prev + 1);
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
                            clearAllWrongs();
                            setConfirmClearWrongs(false);
                            showFeedback(
                              'info',
                              '나만의 단어장 오답 목록을 모두 비웠습니다.'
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
                ※ 나만의 단어장 전용 오답 목록은 맞혀도 자동 삭제되지 않으며,
                직접 삭제할 때까지 계속 유지됩니다.
              </p>

              {/* Wrong Sub-Mode 1: Wrong Words List */}
              {wrongSubMode === 'list' && (
                <div className="max-h-[54vh] overflow-y-auto flex flex-col gap-2 pr-1">
                  {wrongEntries.map(({ word, rec }) => (
                    <div
                      key={word.id}
                      className="p-3.5 rounded-xl bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200/80 dark:border-rose-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => speakEcuadorSpanish(word.es)}
                          title={t.listenPronunciationTooltip}
                          className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-slate-700 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Volume2 className="w-4 h-4" />
                        </button>
                        <span className="px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300 text-[11px] font-extrabold font-mono shrink-0">
                          오답 {rec.wrongCount}회
                        </span>
                        <span className="font-extrabold text-indigo-600 dark:text-indigo-400 text-base break-words">
                          {word.es}
                        </span>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-2.5 pl-11 sm:pl-0">
                        <span className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-300 sm:text-right">
                          {word.ko}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeWrong(word.id)}
                          title="이 단어를 오답 목록에서 제거"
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

              {/* Wrong Sub-Mode 2: Speed Wrong Exam */}
              {wrongSubMode === 'speed' &&
                (!hasMinSpeedWords ? (
                  <div className="py-10 px-4 text-center flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-amber-300 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/20">
                    <Zap className="w-8 h-8 text-amber-500" />
                    <p className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                      스피드 오답시험(4지선다)은 나만의 단어장에 총{' '}
                      {MIN_SPEED_WORDS}단어 이상 있어야 진행할 수 있습니다.
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      현재 {words.length}단어 등록됨 · 단어가 4개 미만일 때는{' '}
                      <strong>철자 오답시험</strong>을 이용해 주세요.
                    </p>
                    <button
                      type="button"
                      onClick={() => setWrongSubMode('write')}
                      className="mt-1 min-h-[38px] px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer"
                    >
                      철자 오답시험 바로 시작하기
                    </button>
                  </div>
                ) : (
                  <QuizEngine
                    mode="speed"
                    wordsPool={wrongVocabWords}
                    choicesPool={vocabWords}
                    lang={lang}
                    hideFocusButton={true}
                    customBanner={`🔥 나만의 단어장 전용 스피드 오답시험 (${
                      wrongVocabWords.length
                    }단어 · 총 ${
                      wrongVocabWords.length * 2
                    }문제) — 직접 삭제할 때까지 오답 목록에 유지됩니다.`}
                    focusIds={[]}
                    onToggleFocus={noopToggleFocus}
                    onAnswerResult={handleQuizAnswerResult}
                    isActiveView={
                      isActiveView &&
                      subTab === 'wrong' &&
                      wrongSubMode === 'speed'
                    }
                    shuffleSeed={quizShuffleSeed}
                    onCompleteAllQuestions={() => {
                      setQuizShuffleSeed((prev) => prev + 1);
                      showFeedback(
                        'success',
                        '스피드 오답시험 1회전을 완료했습니다! 다시 섞어 출제합니다.'
                      );
                    }}
                  />
                ))}

              {/* Wrong Sub-Mode 3: Write Wrong Exam */}
              {wrongSubMode === 'write' && (
                <QuizEngine
                  mode="write"
                  wordsPool={wrongVocabWords}
                  choicesPool={vocabWords}
                  lang={lang}
                  hideFocusButton={true}
                  customBanner={`🔥 나만의 단어장 전용 철자 오답시험 (${
                    wrongVocabWords.length
                  }단어 · 총 ${
                    wrongVocabWords.length * 2
                  }문제) — 직접 삭제할 때까지 오답 목록에 유지됩니다.`}
                  focusIds={[]}
                  onToggleFocus={noopToggleFocus}
                  onAnswerResult={handleQuizAnswerResult}
                  isActiveView={
                    isActiveView &&
                    subTab === 'wrong' &&
                    wrongSubMode === 'write'
                  }
                  shuffleSeed={quizShuffleSeed}
                  onCompleteAllQuestions={() => {
                    setQuizShuffleSeed((prev) => prev + 1);
                    showFeedback(
                      'success',
                      '철자 오답시험 1회전을 완료했습니다! 다시 섞어 출제합니다.'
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
