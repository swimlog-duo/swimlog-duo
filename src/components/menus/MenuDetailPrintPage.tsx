import React, { useMemo, useState } from 'react';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import { Link, useLocation, useParams } from 'react-router-dom';
import { Archive, CheckCircle2, Edit3, Eye, EyeOff, FileText, ListChecks, Printer } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useSwimData } from '../../hooks/useSwimData';
import { getRecordSyncState } from '../../lib/outboxOverlay';
import { formatIsoToJstDate } from '../../utils/dateJst';
import {
  calculateMenuMetrics,
  computeMenuCircleInterval,
  computeRowDistance,
  formatCircleDurationLabel,
  formatDistanceM,
} from '../../utils/swimCalculations';
import { SyncStatusBadge } from '../sync/SyncStatusBadge';
import { MenuOverviewList } from './MenuOverviewList';


function CollapsibleText({ text, forceExpand = false }: { text: string; forceExpand?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  if (!text) return null;
  const isLong = text.length > 50 || text.includes('\n');
  if (!isLong || forceExpand) {
    return <span className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{text}</span>;
  }
  return (
    <div className="space-y-1">
      <div
        className={`whitespace-pre-wrap break-words [overflow-wrap:anywhere] print:!block print:!line-clamp-none print:!overflow-visible ${
          !expanded ? 'line-clamp-2' : ''
        }`}
      >
        {text}
      </div>
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="no-print text-[11px] font-semibold text-[var(--accent)] hover:underline inline-flex items-center gap-1 min-h-[44px] min-w-[44px] py-1"
      >
        {expanded ? '閉じる' : '続きを読む'}
      </button>
    </div>
  );
}

export const MenuDetailPrintPage: React.FC = () => {
  const { menuId } = useParams<{ menuId: string }>();
  const location = useLocation();
  const { session } = useAuth();
  const { dataset, outbox, updateMenuStatus } = useSwimData();
  const isCoach = session?.role === 'coach';

  const saveNotice =
    (location.state as { saveNotice?: string } | null)?.saveNotice ?? null;

  const menu = useMemo(
    () => dataset.menus.find((m) => m.id === menuId) ?? null,
    [dataset.menus, menuId]
  );

  const versions = useMemo(
    () =>
      dataset.menu_versions
        .filter((v) => v.menu_id === menuId)
        .sort((a, b) => b.version_no - a.version_no),
    [dataset.menu_versions, menuId]
  );

  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [viewMode, setViewMode] = useState<'detail' | 'overview'>('detail');
  const [pdfCapturing, setPdfCapturing] = useState(false);

  const activeVersion = versions[0] ?? null;

  const syncInfo = useMemo(
    () =>
      menu
        ? getRecordSyncState(outbox, [menu.id, ...versions.map((v) => v.id)])
        : { state: 'synced' as const, items: [], errorMessage: null },
    [menu, outbox, versions]
  );

  if (!menu || !activeVersion) {
    return (
      <div className="aquvia-surface rounded-3xl p-8 text-center text-sm text-[var(--text-secondary)]">
        メニューが見つからないか、閲覧権限がありません。
      </div>
    );
  }

  const handleStatusChange = async (patch: { is_shared?: boolean; is_archived?: boolean }) => {
    if (statusBusy) return;
    setStatusError(null);
    setStatusBusy(true);
    try {
      await updateMenuStatus(menu.id, patch);
      setConfirmArchive(false);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'メニュー状態の更新に失敗しました。');
    } finally {
      setStatusBusy(false);
    }
  };

  const rows = activeVersion.content?.rows ?? [];
  const metrics = calculateMenuMetrics(rows);
  const circleInterval = computeMenuCircleInterval(rows);

  return (
    <div className="space-y-5">
      {statusError && (
        <div className="no-print rounded-3xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-3 text-sm text-[var(--status-danger-text)]">
          {statusError}
        </div>
      )}

      {(saveNotice || syncInfo.state !== 'synced') && (
        <div
          className={`no-print flex flex-wrap items-center justify-between gap-2 rounded-3xl border px-4 py-3 text-xs font-semibold ${
            syncInfo.state === 'error'
              ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-text)]'
              : syncInfo.state === 'pending' || syncInfo.state === 'syncing'
              ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
              : 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-text)]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span className="break-words [overflow-wrap:anywhere]">
              {syncInfo.state === 'error'
                ? 'この端末に保存済みですが、クラウドへの送信に失敗しました。上部の「再試行」からお試しください。'
                : syncInfo.state === 'pending' || syncInfo.state === 'syncing'
                ? `${saveNotice ?? '変更を保存しました。'}（この端末に保存済み・クラウドへ送信中）`
                : saveNotice ?? 'クラウドと同期済みです。'}
            </span>
          </div>
          <SyncStatusBadge state={syncInfo.state} compact />
        </div>
      )}

      {/* Control Toolbar (Hidden in Print) */}
      <div className="no-print aquvia-surface flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4">
        <div className="flex flex-wrap items-center gap-2">
          {menu.is_archived ? (
            <span className="aquvia-surface-elevated rounded-full px-3 py-1 text-xs font-semibold text-[var(--text-secondary)]">
              アーカイブ済み
            </span>
          ) : (
            <span className="sr-only">メニュー操作</span>
          )}

          <div
            role="tablist"
            aria-label="メニュー詳細表示切替"
            className="inline-flex rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1 gap-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'detail'}
              onClick={() => setViewMode('detail')}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition whitespace-nowrap ${
                viewMode === 'detail'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <FileText className="h-4 w-4 shrink-0" />
              <span>詳細表示</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'overview'}
              onClick={() => setViewMode('overview')}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition whitespace-nowrap ${
                viewMode === 'overview'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <ListChecks className="h-4 w-4 shrink-0" />
              <span>全体表示</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
          <button
            type="button"
            onClick={async () => {
              const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
              if (isIOS) {
                setPdfCapturing(true);
                try {
                  await new Promise<void>((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
                  );
                  const element = document.getElementById(`menu-print-sheet-${menu.id}`);
                  if (!element) {
                    window.print();
                    return;
                  }
                  const canvas = await html2canvas(element, { scale: 2, useCORS: true, logging: false });
                  const imgData = canvas.toDataURL("image/png");
                  const pdf = new jsPDF("p", "mm", "a4");
                  const imgWidth = 210;
                  const pageHeight = 295;
                  const imgHeight = (canvas.height * imgWidth) / canvas.width;
                  let heightLeft = imgHeight;
                  let position = 0;

                  pdf.addImage(imgData, "PNG", 0, position, imgWidth, imgHeight);
                  heightLeft -= pageHeight;

                  while (heightLeft >= 0) {
                    position = heightLeft - imgHeight;
                    pdf.addPage();
                    pdf.addImage(imgData, "PNG", 0, position, imgWidth, imgHeight);
                    heightLeft -= pageHeight;
                  }

                  const pdfBlob = pdf.output("blob");
                  const pdfFile = new File([pdfBlob], `${activeVersion.title || "menu"}.pdf`, { type: "application/pdf" });

                  if (navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
                    await navigator.share({
                      files: [pdfFile],
                      title: activeVersion.title,
                      text: "練習メニューPDF",
                    });
                  } else {
                    const pdfUrl = URL.createObjectURL(pdfBlob);
                    const newWindow = window.open(pdfUrl, "_blank");
                    if (!newWindow) {
                      alert("ポップアップがブロックされました。Safariの共有メニューまたはリンクからPDFをご確認ください。");
                    }
                  }
                } catch (err) {
                  console.error("PDF generation failed, falling back to window.print()", err);
                  window.print();
                } finally {
                  setPdfCapturing(false);
                }
              } else {
                window.print();
              }
            }}
            className="aquvia-btn-secondary inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-xs whitespace-nowrap"
          >
            <Printer className="h-4 w-4" />
            <span>印刷 / PDF</span>
          </button>

          {isCoach && !menu.is_archived && (
            <>
              <button
                type="button"
                disabled={statusBusy}
                onClick={() => void handleStatusChange({ is_shared: !menu.is_shared })}
                className="aquvia-btn-secondary inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-xs disabled:opacity-50 whitespace-nowrap"
              >
                {menu.is_shared ? (
                  <>
                    <EyeOff className="h-4 w-4" />
                    <span>非共有にする</span>
                  </>
                ) : (
                  <>
                    <Eye className="h-4 w-4" />
                    <span>共有中にする</span>
                  </>
                )}
              </button>

              <Link
                to={`/menus/${menu.id}/revise`}
                className="aquvia-btn-pill inline-flex min-h-[44px] items-center gap-1.5 px-5 text-xs whitespace-nowrap"
              >
                <Edit3 className="h-4 w-4" />
                <span>編集</span>
              </Link>

              {!confirmArchive ? (
                <button
                  type="button"
                  disabled={statusBusy}
                  onClick={() => setConfirmArchive(true)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 text-xs font-semibold text-[var(--status-danger-text)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                >
                  <Archive className="h-4 w-4" />
                  <span>アーカイブ</span>
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={statusBusy}
                    onClick={() =>
                      void handleStatusChange({ is_archived: true, is_shared: false })
                    }
                    className="min-h-[44px] rounded-full bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    アーカイブ確定
                  </button>
                  <button
                    type="button"
                    disabled={statusBusy}
                    onClick={() => setConfirmArchive(false)}
                    className="aquvia-btn-secondary min-h-[44px] rounded-full px-4 text-xs whitespace-nowrap"
                  >
                    取消
                  </button>
                </div>
              )}
            </>
          )}

          {!isCoach && (
            <Link
              to={`/logs/new?versionId=${activeVersion.id}`}
              className="aquvia-btn-pill inline-flex min-h-[44px] items-center px-5 text-xs whitespace-nowrap"
            >
              このメニューで記録開始
            </Link>
          )}
        </div>
      </div>

      {/* Full Overview Mode (Coach & Athlete, Hidden in Print/PDF Capture) */}
      {viewMode === 'overview' && !pdfCapturing && (
        <section className="no-print aquvia-surface rounded-3xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-[var(--text-primary)] break-words [overflow-wrap:anywhere]">
                {activeVersion.title}
              </h1>
              <p className="text-xs text-[var(--text-muted)]">
                作成日 {formatIsoToJstDate(activeVersion.created_at)} · 全構成一覧
              </p>
            </div>
            <button
              type="button"
              onClick={() => setViewMode('detail')}
              className="aquvia-btn-secondary inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-xs font-semibold whitespace-nowrap"
            >
              <FileText className="h-4 w-4" />
              <span>詳細シートへ</span>
            </button>
          </div>

          <MenuOverviewList rows={rows} />
        </section>
      )}

      {/* Poolside / Print-ready Single-Screen Menu Sheet */}
      <article
        id={`menu-print-sheet-${menu.id}`}
        className={`${
          viewMode === 'overview' && !pdfCapturing ? 'hidden print:block' : ''
        } aquvia-surface rounded-3xl p-5 sm:p-6 space-y-5 print:border-slate-300 print:shadow-none`}
      >
        <header className="border-b border-[var(--border-subtle)] pb-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] break-words [overflow-wrap:anywhere]">
              {activeVersion.title}
            </h1>
            <span className="font-mono-num text-xl font-bold text-[var(--accent)]">
              合計 {formatDistanceM(metrics.totalDistanceM)}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-2 text-xs text-[var(--text-muted)] font-mono-num">
            <span>作成日 {formatIsoToJstDate(activeVersion.created_at)}</span>
            {metrics.byIntensity.map((b) => (
              <span key={b.intensity}>
                · {b.intensity}: {formatDistanceM(b.distance_m)} ({b.percentage}%)
              </span>
            ))}
          </div>

          <div className="aquvia-surface-elevated mt-3 rounded-2xl px-3.5 py-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                サークル基準の予定時間
              </span>
              <span className="font-mono-num text-sm font-bold text-[var(--text-primary)]">
                {circleInterval.totalIntervalMs != null
                  ? `${formatCircleDurationLabel(circleInterval.totalIntervalMs)}${
                      circleInterval.hasCircleForAll ? '' : '（一部未設定行を除く）'
                    }`
                  : circleInterval.summaryText}
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
              {circleInterval.totalIntervalMs != null
                ? '※ 各行の「サークル時間 × 本数 × セット数」の合計です（実際の泳速や休憩時間の実数値ではありません）。'
                : '※ サークルが未設定のため算出できません（根拠のない推定時間は表示しません）。'}
            </p>
          </div>
        </header>

        {/* Mobile Readable Card List (< 768px, hidden in print & PDF capture) */}
        <div className={`${pdfCapturing ? 'hidden' : 'md:hidden print:hidden'} space-y-2.5`}>
          {rows.map((row) => {
            if (row.is_group_header) {
              return (
                <div
                  key={row.id}
                  className="rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-bold text-[var(--text-primary)] whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                >
                  {row.instruction || row.free_text || 'セクション'}
                </div>
              );
            }
            const rowDist = computeRowDistance(row);
            const memo = [row.instruction, row.free_text].filter(Boolean).join('\n');
            return (
              <div
                key={row.id}
                className="aquvia-surface-elevated rounded-2xl p-3.5 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
                    <span className="text-xs font-semibold text-[var(--accent)]">
                      {row.block_type}
                    </span>
                    <span className="font-mono-num">
                      {row.distance_m}m × {row.reps}t × {row.sets}s
                    </span>
                    <span>{row.stroke}</span>
                  </div>
                  <div className="font-mono-num text-xs font-bold text-[var(--accent)]">
                    {row.intensity} · {formatDistanceM(rowDist)}
                  </div>
                </div>
                {(row.circle || row.hr) && (
                  <div className="font-mono-num text-xs text-[var(--text-secondary)]">
                    {row.circle ? `サークル ${row.circle}` : ''}
                    {row.circle && row.hr ? ' · ' : ''}
                    {row.hr ? `HR ${row.hr}` : ''}
                  </div>
                )}
                {memo && (
                  <div className="text-xs text-[var(--text-secondary)]">
                    <CollapsibleText text={memo} forceExpand={pdfCapturing} />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Desktop & Print Table */}
        <div className={`${pdfCapturing ? 'block' : 'hidden md:block print:block'} overflow-x-auto`}>
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-strong)] text-xs font-semibold text-[var(--text-muted)]">
                <th className="py-2 pr-3">区分</th>
                <th className="py-2 pr-3">メニュー内容</th>
                <th className="py-2 pr-3">種目</th>
                <th className="py-2 pr-3">強度</th>
                <th className="py-2 pr-3">サークル / HR</th>
                <th className="py-2 pr-3 text-right">距離</th>
                <th className="py-2 pl-3">指示・メモ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {rows.map((row) => {
                if (row.is_group_header) {
                  return (
                    <tr
                      key={row.id}
                      className="bg-[var(--bg-elevated)] print:bg-slate-100 print-break-avoid"
                    >
                      <td
                        colSpan={7}
                        className="py-2 px-2 text-xs font-bold text-[var(--text-primary)] whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                      >
                        {row.instruction || row.free_text || 'セクション'}
                      </td>
                    </tr>
                  );
                }
                const rowDist = computeRowDistance(row);
                const memoCombined = [row.instruction, row.free_text].filter(Boolean).join('\n');
                return (
                  <tr key={row.id} className="print-break-avoid">
                    <td className="py-2.5 pr-3 text-xs font-semibold text-[var(--text-secondary)] whitespace-nowrap">
                      {row.block_type}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-num font-semibold text-[var(--text-primary)] whitespace-nowrap">
                      {row.distance_m}m × {row.reps}t × {row.sets}s
                    </td>
                    <td className="py-2.5 pr-3 text-xs font-semibold text-[var(--text-primary)] whitespace-nowrap">
                      {row.stroke}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-num text-xs font-bold text-[var(--accent)] whitespace-nowrap">
                      {row.intensity}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-num text-xs text-[var(--text-secondary)] whitespace-nowrap">
                      {row.circle || '—'} {row.hr ? `/ HR ${row.hr}` : ''}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-num font-semibold text-[var(--text-primary)] whitespace-nowrap">
                      {formatDistanceM(rowDist)}
                    </td>
                    <td className="py-2.5 pl-3 text-xs text-[var(--text-secondary)]">
                      {memoCombined ? (
                        <CollapsibleText text={memoCombined} forceExpand={pdfCapturing} />
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </article>
    </div>
  );
};
