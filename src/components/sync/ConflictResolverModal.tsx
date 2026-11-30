import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, RefreshCw, X } from 'lucide-react';
import { useSwimData } from '../../hooks/useSwimData';
import type { SplitRecord } from '../../types/database';
import type { OutboxItem } from '../../types/domain';
import {
  applyStructuredSetMetaToSplits,
  extractStructuredSetMetaEdits,
  formatTimeMs,
  parseTimeInputToMs,
  type StructuredSetMetaEdit,
} from '../../utils/swimCalculations';

interface ConflictResolverModalProps {
  item: OutboxItem;
  onClose: () => void;
}

function formatConflictTargetLabel(tableName: string): string {
  switch (tableName) {
    case 'practice_days':
      return '練習日のメモ';
    case 'practice_entries':
      return 'メニュー全体の記録';
    case 'set_results':
      return 'セットごとの記録';
    case 'competitions':
      return '大会予定';
    default:
      return '練習データ';
  }
}

function summarizeSplitsForConflict(raw: unknown): string {
  if (!Array.isArray(raw) || raw.length === 0) return '—';
  const hasStructured = raw.some(
    (sp) =>
      sp &&
      typeof sp === 'object' &&
      ('set' in sp || 'actual_dist_m' in sp || 'set_rating' in sp || 'set_impression' in sp)
  );
  if (!hasStructured) {
    return `${raw.length}本 (${raw
      .map((sp) => {
        if (sp && typeof sp === 'object' && 'time_ms' in sp) {
          const ms = (sp as { time_ms?: unknown }).time_ms;
          return typeof ms === 'number' ? formatTimeMs(ms) : '未測定';
        }
        return '—';
      })
      .join(' / ')})`;
  }
  const bySet = new Map<
    number,
    { reps: string[]; rating: number | null; impression: string }
  >();
  for (const sp of raw) {
    if (!sp || typeof sp !== 'object') continue;
    const rec = sp as Record<string, unknown>;
    const setNum = typeof rec.set === 'number' ? rec.set : 1;
    const entry = bySet.get(setNum) ?? { reps: [], rating: null, impression: '' };
    entry.reps.push(typeof rec.time_ms === 'number' ? formatTimeMs(rec.time_ms) : '未測定');
    if (entry.rating === null && typeof rec.set_rating === 'number') {
      entry.rating = rec.set_rating;
    }
    if (!entry.impression && typeof rec.set_impression === 'string' && rec.set_impression.trim()) {
      entry.impression = rec.set_impression.trim();
    }
    bySet.set(setNum, entry);
  }
  return Array.from(bySet.entries())
    .sort(([a], [b]) => a - b)
    .map(([setNum, info]) => {
      const extras = [
        info.rating != null ? `評価${info.rating}` : '',
        info.impression ? info.impression : '',
      ]
        .filter(Boolean)
        .join('・');
      return `Set${setNum}: ${info.reps.join('/')}${extras ? ` (${extras})` : ''}`;
    })
    .join(' / ');
}

export const ConflictResolverModal: React.FC<ConflictResolverModalProps> = ({
  item,
  onClose,
}) => {
  const { outbox, acceptServerOnConflict, submitMergedConflict, refreshConflictRecord } =
    useSwimData();
  const currentItem = outbox.find((x) => x.queue_id === item.queue_id) ?? item;
  const detail = currentItem.conflict_detail;
  const serverRecord = detail?.server_record ?? null;
  const serverRevision =
    detail?.server_revision ??
    (serverRecord && typeof serverRecord.revision === 'number' ? serverRecord.revision : null);

  const tableName = detail?.table ?? currentItem.table_name;
  const targetLabel = formatConflictTargetLabel(tableName);

  const [mergedNote, setMergedNote] = useState<string>(() =>
    String(currentItem.payload.note ?? serverRecord?.note ?? '')
  );
  const [mergedImpression, setMergedImpression] = useState<string>(() =>
    String(currentItem.payload.impression ?? serverRecord?.impression ?? '')
  );
  const [mergedRating, setMergedRating] = useState<string>(() => {
    const val = currentItem.payload.rating ?? serverRecord?.rating;
    return val != null ? String(val) : '';
  });
  const [mergedTimeText, setMergedTimeText] = useState<string>(() => {
    const ms =
      typeof currentItem.payload.time_ms === 'number'
        ? currentItem.payload.time_ms
        : typeof currentItem.payload.total_time_ms === 'number'
        ? currentItem.payload.total_time_ms
        : typeof serverRecord?.time_ms === 'number'
        ? serverRecord.time_ms
        : typeof serverRecord?.total_time_ms === 'number'
        ? serverRecord.total_time_ms
        : null;
    return ms != null ? formatTimeMs(ms) : '';
  });
  const baseStructuredSplits = useMemo<SplitRecord[]>(() => {
    if (Array.isArray(currentItem.payload.splits)) {
      return currentItem.payload.splits as SplitRecord[];
    }
    if (Array.isArray(serverRecord?.splits)) {
      return serverRecord.splits as SplitRecord[];
    }
    return [];
  }, [currentItem.payload.splits, serverRecord?.splits]);
  const [mergedSetEdits, setMergedSetEdits] = useState<StructuredSetMetaEdit[]>(() =>
    extractStructuredSetMetaEdits(baseStructuredSplits)
  );
  const hasStructuredSets = tableName === 'set_results' && mergedSetEdits.length > 0;
  const [mergedCompName, setMergedCompName] = useState<string>(() =>
    String(currentItem.payload.name ?? serverRecord?.name ?? '')
  );
  const [mergedCompStartDate, setMergedCompStartDate] = useState<string>(() =>
    String(currentItem.payload.event_date ?? serverRecord?.event_date ?? '')
  );
  const [mergedCompEndDate, setMergedCompEndDate] = useState<string>(() =>
    String(
      currentItem.payload.end_date ??
        serverRecord?.end_date ??
        currentItem.payload.event_date ??
        serverRecord?.event_date ??
        ''
    )
  );
  const [mergedCompNote, setMergedCompNote] = useState<string>(() =>
    String(currentItem.payload.note ?? serverRecord?.note ?? '')
  );
  const [mergedCompDeleted, setMergedCompDeleted] = useState<boolean>(() =>
    Boolean(currentItem.payload.is_deleted ?? serverRecord?.is_deleted ?? false)
  );
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refetchError, setRefetchError] = useState<string | null>(null);

  const serverSummaryRows = useMemo(() => {
    const rows: Array<{ label: string; serverVal: string; localVal: string }> = [];
    const srv = serverRecord ?? {};
    if (tableName === 'practice_days') {
      rows.push({
        label: 'メモ',
        serverVal: serverRecord ? String(srv.note ?? '—') : '未取得',
        localVal: String(currentItem.payload.note ?? '—'),
      });
    } else if (tableName === 'practice_entries') {
      rows.push({
        label: '合計時間',
        serverVal: serverRecord
          ? typeof srv.total_time_ms === 'number'
            ? formatTimeMs(srv.total_time_ms)
            : '未入力'
          : '未取得',
        localVal:
          typeof currentItem.payload.total_time_ms === 'number'
            ? formatTimeMs(currentItem.payload.total_time_ms)
            : '未入力',
      });
      rows.push({
        label: '評価',
        serverVal: serverRecord
          ? srv.rating != null
            ? `${srv.rating}/5`
            : '—'
          : '未取得',
        localVal: currentItem.payload.rating != null ? `${currentItem.payload.rating}/5` : '—',
      });
      rows.push({
        label: '感想',
        serverVal: serverRecord ? String(srv.impression ?? '—') : '未取得',
        localVal: String(currentItem.payload.impression ?? '—'),
      });
    } else if (tableName === 'set_results') {
      rows.push({
        label: '代表タイム',
        serverVal: serverRecord
          ? typeof srv.time_ms === 'number'
            ? formatTimeMs(srv.time_ms)
            : '未入力'
          : '未取得',
        localVal:
          typeof currentItem.payload.time_ms === 'number'
            ? formatTimeMs(currentItem.payload.time_ms)
            : '未入力',
      });
      rows.push({
        label: 'セット別・ラップ',
        serverVal: serverRecord ? summarizeSplitsForConflict(srv.splits) : '未取得',
        localVal: summarizeSplitsForConflict(currentItem.payload.splits),
      });
      rows.push({
        label: '評価',
        serverVal: serverRecord
          ? srv.rating != null
            ? `${srv.rating}/5`
            : '—'
          : '未取得',
        localVal: currentItem.payload.rating != null ? `${currentItem.payload.rating}/5` : '—',
      });
      rows.push({
        label: 'メモ・感想',
        serverVal: serverRecord ? String(srv.impression ?? '—') : '未取得',
        localVal: String(currentItem.payload.impression ?? '—'),
      });
    } else if (tableName === 'competitions') {
      const formatRange = (startRaw: unknown, endRaw: unknown) => {
        const start = typeof startRaw === 'string' && startRaw ? startRaw : '';
        if (!start) return '—';
        const end = typeof endRaw === 'string' && endRaw ? endRaw : start;
        return end === start ? start : `${start} 〜 ${end}`;
      };
      rows.push({
        label: '大会名',
        serverVal: serverRecord ? String(srv.name ?? '—') : '未取得',
        localVal:
          currentItem.payload.name !== undefined
            ? String(currentItem.payload.name ?? '—')
            : serverRecord
            ? `${String(srv.name ?? '—')}（変更なし）`
            : '（削除または未指定）',
      });
      rows.push({
        label: '開催期間',
        serverVal: serverRecord ? formatRange(srv.event_date, srv.end_date) : '未取得',
        localVal:
          currentItem.payload.event_date !== undefined
            ? formatRange(currentItem.payload.event_date, currentItem.payload.end_date)
            : serverRecord
            ? `${formatRange(srv.event_date, srv.end_date)}（変更なし）`
            : '（変更なし）',
      });
      rows.push({
        label: '目標メモ',
        serverVal: serverRecord ? String(srv.note || '—') : '未取得',
        localVal:
          currentItem.payload.note !== undefined
            ? String(currentItem.payload.note || '—')
            : serverRecord
            ? `${String(srv.note || '—')}（変更なし）`
            : '（変更なし）',
      });
      rows.push({
        label: '状態',
        serverVal: serverRecord
          ? Boolean(srv.is_deleted)
            ? '削除済み'
            : '登録中'
          : '未取得',
        localVal: Boolean(currentItem.payload.is_deleted ?? srv.is_deleted)
          ? '削除'
          : '登録中',
      });
    }
    return rows;
  }, [tableName, serverRecord, currentItem.payload]);

  const handleRefreshServer = async () => {
    setRefetchError(null);
    setRefreshing(true);
    try {
      const updated = await refreshConflictRecord(currentItem);
      const srv = updated.conflict_detail?.server_record;
      if (srv) {
        if (!mergedNote && typeof srv.note === 'string') setMergedNote(srv.note);
        if (!mergedImpression && typeof srv.impression === 'string') {
          setMergedImpression(srv.impression);
        }
        if (!mergedRating && srv.rating != null) setMergedRating(String(srv.rating));
        if (
          tableName === 'set_results' &&
          mergedSetEdits.length === 0 &&
          Array.isArray(srv.splits)
        ) {
          setMergedSetEdits(extractStructuredSetMetaEdits(srv.splits));
        }
        if (tableName === 'competitions') {
          if (!mergedCompName && typeof srv.name === 'string') setMergedCompName(srv.name);
          if (!mergedCompStartDate && typeof srv.event_date === 'string') {
            setMergedCompStartDate(srv.event_date);
          }
          if (!mergedCompEndDate) {
            const srvEnd =
              typeof srv.end_date === 'string' && srv.end_date
                ? srv.end_date
                : typeof srv.event_date === 'string'
                ? srv.event_date
                : '';
            if (srvEnd) setMergedCompEndDate(srvEnd);
          }
          if (!mergedCompNote && typeof srv.note === 'string') {
            setMergedCompNote(srv.note);
          }
        }
      }
    } catch (err) {
      setRefetchError(
        err instanceof Error ? err.message : '最新データの取得に失敗しました。'
      );
    } finally {
      setRefreshing(false);
    }
  };

  const handleUseServer = async () => {
    setBusy(true);
    try {
      await acceptServerOnConflict(currentItem);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMerged = async () => {
    if (serverRevision == null) return;
    setMergeError(null);
    if (tableName === 'competitions') {
      const trimmedCompName = mergedCompName.trim();
      if (!trimmedCompName || !mergedCompStartDate || !mergedCompEndDate) {
        setMergeError('大会名・開始日・終了日は必須です。');
        return;
      }
      if (mergedCompEndDate < mergedCompStartDate) {
        setMergeError('大会終了日は開始日以降の日付を選択してください。');
        return;
      }
    }

    setBusy(true);
    try {
      const mergedPayload: Record<string, unknown> = { ...currentItem.payload };
      if (tableName === 'practice_days') {
        mergedPayload.note = mergedNote;
      } else if (tableName === 'practice_entries') {
        mergedPayload.impression = mergedImpression;
        mergedPayload.rating = mergedRating ? Number(mergedRating) : null;
        mergedPayload.total_time_ms = mergedTimeText.trim()
          ? parseTimeInputToMs(mergedTimeText)
          : null;
      } else if (tableName === 'set_results') {
        mergedPayload.time_ms = mergedTimeText.trim()
          ? parseTimeInputToMs(mergedTimeText)
          : null;
        if (hasStructuredSets) {
          const applied = applyStructuredSetMetaToSplits(baseStructuredSplits, mergedSetEdits);
          mergedPayload.splits = applied.splits;
          mergedPayload.rating = applied.rating;
          mergedPayload.impression = applied.impression;
        } else {
          mergedPayload.impression = mergedImpression;
          mergedPayload.rating = mergedRating ? Number(mergedRating) : null;
        }
      } else if (tableName === 'competitions') {
        mergedPayload.name = mergedCompName.trim();
        mergedPayload.event_date = mergedCompStartDate;
        mergedPayload.end_date = mergedCompEndDate;
        mergedPayload.note = mergedCompNote.trim();
        mergedPayload.is_deleted = mergedCompDeleted;
      }

      await submitMergedConflict(currentItem, mergedPayload, serverRevision);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="conflict-modal-title"
    >
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-[#1e3250] dark:bg-[#0e1b2e] space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-6 w-6 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
            <div>
              <h2
                id="conflict-modal-title"
                className="text-lg font-bold text-[#0b1f3a] dark:text-slate-50"
              >
                変更の競合を解決
              </h2>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                対象: {targetLabel}（先に保存された変更があります）
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#13243c]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {(serverRevision == null || !serverRecord) && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200 space-y-2">
            <p className="font-semibold">
              最新の保存内容をまだ確認できていません（この端末の入力内容は保持されています）。
            </p>
            <button
              type="button"
              disabled={refreshing || busy}
              onClick={() => void handleRefreshServer()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? '取得中...' : '最新の記録を確認'}</span>
            </button>
          </div>
        )}

        {serverRevision != null && serverRecord && (
          <div className="flex justify-end">
            <button
              type="button"
              disabled={refreshing || busy}
              onClick={() => void handleRefreshServer()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#0b1f3a] hover:bg-slate-100 disabled:opacity-50 dark:border-[#2a4266] dark:bg-[#13243c] dark:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? '取得中...' : '最新値を再確認'}</span>
            </button>
          </div>
        )}

        {refetchError && (
          <div className="rounded-2xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
            {refetchError}
          </div>
        )}

        {/* Comparison Table */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 dark:border-[#1e3250]">
          <div className="grid grid-cols-3 bg-slate-100 px-3 py-2 text-xs font-semibold text-[#0b1f3a] dark:bg-[#13243c] dark:text-slate-200">
            <span>項目</span>
            <span>保存済みの最新</span>
            <span>この端末の入力</span>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-[#1e3250]">
            {serverSummaryRows.map((row) => (
              <div key={row.label} className="grid grid-cols-3 gap-2 px-3 py-2.5 text-xs">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  {row.label}
                </span>
                <span className="text-[#0b1f3a] dark:text-slate-100 break-words">
                  {row.serverVal}
                </span>
                <span className="text-[#0077b6] dark:text-[#38bdf8] font-medium break-words">
                  {row.localVal}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Merge Editor */}
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-[#1e3250] dark:bg-[#07111e]/70">
          <h3 className="text-sm font-bold text-[#0b1f3a] dark:text-slate-100">
            統合して保存する内容を編集
          </h3>

          {tableName === 'practice_days' && (
            <div>
              <label
                htmlFor="conflict-merged-note"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                その日のメモ
              </label>
              <textarea
                id="conflict-merged-note"
                rows={3}
                value={mergedNote}
                onChange={(e) => setMergedNote(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-[#0b1f3a] dark:border-[#2a4266] dark:bg-[#0e1b2e] dark:text-slate-100"
              />
            </div>
          )}

          {(tableName === 'practice_entries' || tableName === 'set_results') &&
            (hasStructuredSets ? (
              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="conflict-merged-time"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    代表タイム（任意・例 31.45）
                  </label>
                  <input
                    id="conflict-merged-time"
                    type="text"
                    value={mergedTimeText}
                    onChange={(e) => setMergedTimeText(e.target.value)}
                    placeholder="未入力"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono-num text-sm text-[#0b1f3a] dark:border-[#2a4266] dark:bg-[#0e1b2e] dark:text-slate-100"
                  />
                </div>

                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    セット別の評価・メモ
                  </div>
                  {mergedSetEdits.map((s) => (
                    <div
                      key={s.setNumber}
                      className="rounded-xl border border-slate-200 bg-white p-3 dark:border-[#2a4266] dark:bg-[#0e1b2e] space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-[#0b1f3a] dark:text-slate-100">
                          Set {s.setNumber} ({s.repCount}本)
                        </span>
                        <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                          {s.repSummary}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div>
                          <label
                            htmlFor={`conflict-set-${s.setNumber}-rating`}
                            className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                          >
                            Set {s.setNumber} 評価 (1〜5)
                          </label>
                          <select
                            id={`conflict-set-${s.setNumber}-rating`}
                            value={s.rating}
                            onChange={(e) => {
                              const nextRating = e.target.value;
                              setMergedSetEdits((prev) =>
                                prev.map((item) =>
                                  item.setNumber === s.setNumber
                                    ? { ...item, rating: nextRating }
                                    : item
                                )
                              );
                            }}
                            className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#0b1f3a] dark:border-[#2a4266] dark:bg-[#07111e] dark:text-slate-100"
                          >
                            <option value="">未選択</option>
                            {[1, 2, 3, 4, 5].map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-2">
                          <label
                            htmlFor={`conflict-set-${s.setNumber}-memo`}
                            className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                          >
                            Set {s.setNumber} メモ
                          </label>
                          <input
                            id={`conflict-set-${s.setNumber}-memo`}
                            type="text"
                            value={s.impression}
                            onChange={(e) => {
                              const nextImp = e.target.value;
                              setMergedSetEdits((prev) =>
                                prev.map((item) =>
                                  item.setNumber === s.setNumber
                                    ? { ...item, impression: nextImp }
                                    : item
                                )
                              );
                            }}
                            className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#0b1f3a] dark:border-[#2a4266] dark:bg-[#07111e] dark:text-slate-100"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="conflict-merged-time"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      {tableName === 'practice_entries' ? '合計時間' : 'タイム'}（例 1:23.45）
                    </label>
                    <input
                      id="conflict-merged-time"
                      type="text"
                      value={mergedTimeText}
                      onChange={(e) => setMergedTimeText(e.target.value)}
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono-num text-sm text-[#0b1f3a] dark:border-[#2a4266] dark:bg-[#0e1b2e] dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="conflict-merged-rating"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      評価 (1〜5)
                    </label>
                    <select
                      id="conflict-merged-rating"
                      value={mergedRating}
                      onChange={(e) => setMergedRating(e.target.value)}
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-[#0b1f3a] dark:border-[#2a4266] dark:bg-[#0e1b2e] dark:text-slate-100"
                    >
                      <option value="">未評価</option>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="conflict-merged-impression"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    感想・メモ
                  </label>
                  <textarea
                    id="conflict-merged-impression"
                    rows={2}
                    value={mergedImpression}
                    onChange={(e) => setMergedImpression(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-[#0b1f3a] dark:border-[#2a4266] dark:bg-[#0e1b2e] dark:text-slate-100"
                  />
                </div>
              </>
            ))}

          {tableName === 'competitions' && (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="conflict-comp-name"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  大会名（必須）
                </label>
                <input
                  id="conflict-comp-name"
                  type="text"
                  value={mergedCompName}
                  onChange={(e) => {
                    setMergedCompName(e.target.value);
                    if (mergeError) setMergeError(null);
                  }}
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#0b1f3a] dark:border-[#2a4266] dark:bg-[#0e1b2e] dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="conflict-comp-start"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    大会開始日（必須）
                  </label>
                  <input
                    id="conflict-comp-start"
                    type="date"
                    value={mergedCompStartDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      setMergedCompStartDate(val);
                      if (mergedCompEndDate && mergedCompEndDate < val) {
                        setMergedCompEndDate(val);
                      }
                      if (mergeError) setMergeError(null);
                    }}
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono-num text-sm text-[#0b1f3a] dark:border-[#2a4266] dark:bg-[#0e1b2e] dark:text-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="conflict-comp-end"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    大会終了日（必須）
                  </label>
                  <input
                    id="conflict-comp-end"
                    type="date"
                    min={mergedCompStartDate || undefined}
                    value={mergedCompEndDate}
                    onChange={(e) => {
                      setMergedCompEndDate(e.target.value);
                      if (mergeError) setMergeError(null);
                    }}
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono-num text-sm text-[#0b1f3a] dark:border-[#2a4266] dark:bg-[#0e1b2e] dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="conflict-comp-note"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  目標メモ（任意）
                </label>
                <input
                  id="conflict-comp-note"
                  type="text"
                  value={mergedCompNote}
                  onChange={(e) => setMergedCompNote(e.target.value)}
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#0b1f3a] dark:border-[#2a4266] dark:bg-[#0e1b2e] dark:text-slate-100"
                />
              </div>

              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                <input
                  id="conflict-comp-deleted"
                  type="checkbox"
                  checked={mergedCompDeleted}
                  onChange={(e) => setMergedCompDeleted(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300"
                />
                <span>この大会予定を削除する</span>
              </label>
            </div>
          )}

          {mergeError && (
            <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
              {mergeError}
            </p>
          )}
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleUseServer()}
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-[#0b1f3a] hover:bg-slate-100 dark:border-[#2a4266] dark:bg-[#13243c] dark:text-slate-100"
          >
            保存済みの最新を採用（入力を取下げ）
          </button>
          <button
            type="button"
            disabled={busy || serverRevision == null}
            onClick={() => void handleSaveMerged()}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0077b6] px-4 py-2 text-sm font-semibold text-white hover:bg-[#006094] disabled:opacity-50"
          >
            <Check className="h-4 w-4" />
            <span>入力内容で統合して保存</span>
          </button>
        </div>
      </div>
    </div>
  );
};
