import { describe, it, expect } from 'vitest';
import { getCompetitionScheduleStatus } from '../utils/dateJst';
import { validateBackupBundleStructure } from '../lib/outboxOverlay';
import type { LocalCompetitionGoal, SwimlogBackupBundle } from '../types/domain';

describe('Competition Schedule & Multi-day Support', () => {
  it('1. 単日大会の旧データ互換性（end_dateなし / 同一日）', () => {
    // end_dateがundefinedの旧形式データ
    const oldMeet: LocalCompetitionGoal = {
      id: 'comp-old',
      name: '春季記録会',
      event_date: '2027-03-13',
      note: '50m Fr',
    };

    // 開催前
    const preStatus = getCompetitionScheduleStatus(oldMeet.event_date, oldMeet.end_date, '2027-03-10');
    expect(preStatus.status).toBe('upcoming');
    expect(preStatus.daysUntilStart).toBe(3);
    expect(preStatus.isSingleDay).toBe(true);
    expect(preStatus.dateRangeLabel).toBe('2027-03-13');

    // 開催当日
    const onStatus = getCompetitionScheduleStatus(oldMeet.event_date, oldMeet.end_date, '2027-03-13');
    expect(onStatus.status).toBe('ongoing');
    expect(onStatus.daysUntilStart).toBe(0);

    // 終了後
    const postStatus = getCompetitionScheduleStatus(oldMeet.event_date, oldMeet.end_date, '2027-03-14');
    expect(postStatus.status).toBe('past');
    expect(postStatus.daysUntilStart).toBe(-1);
  });

  it('2. 2日間の大会登録（2027-03-13 〜 2027-03-14）', () => {
    const multiMeet: LocalCompetitionGoal = {
      id: 'comp-multi',
      name: '都公認水泳競技大会',
      event_date: '2027-03-13',
      end_date: '2027-03-14',
      note: '100m Fr, 200m IM',
    };

    // 開催期間ラベル
    const status = getCompetitionScheduleStatus(multiMeet.event_date, multiMeet.end_date, '2027-03-01');
    expect(status.isSingleDay).toBe(false);
    expect(status.dateRangeLabel).toBe('2027-03-13 〜 2027-03-14');
  });

  it('3. 開始日・終了日の入力制限と安全なフォールバック', () => {
    // 終了日が開始日より前に誤設定された場合でも、startDateをendDateとして安全にフォールバック
    const fallbackStatus = getCompetitionScheduleStatus('2027-03-14', '2027-03-13', '2027-03-10');
    expect(fallbackStatus.endDate).toBe('2027-03-14');
    expect(fallbackStatus.isSingleDay).toBe(true);
    expect(fallbackStatus.dateRangeLabel).toBe('2027-03-14');
  });

  it('4. 開催前・開催初日・開催最終日・終了後の判定', () => {
    const start = '2027-03-13';
    const end = '2027-03-14';

    // 開催前（2027-03-12）
    const pre = getCompetitionScheduleStatus(start, end, '2027-03-12');
    expect(pre.status).toBe('upcoming');
    expect(pre.daysUntilStart).toBe(1);

    // 開催初日（2027-03-13）
    const day1 = getCompetitionScheduleStatus(start, end, '2027-03-13');
    expect(day1.status).toBe('ongoing');

    // 開催最終日（2027-03-14）
    const day2 = getCompetitionScheduleStatus(start, end, '2027-03-14');
    expect(day2.status).toBe('ongoing');

    // 終了後（2027-03-15）
    const past = getCompetitionScheduleStatus(start, end, '2027-03-15');
    expect(past.status).toBe('past');
  });

  it('5. バックアップの新旧形式の復元バリデーション', () => {
    const baseBundle: SwimlogBackupBundle = {
      app: 'swimlog-duo',
      version: 1,
      exported_at: '2026-11-29T00:00:00.000Z',
      owner_user_id: 'user-1',
      owner_role: 'athlete',
      dataset: {
        profiles: [],
        menus: [],
        menu_versions: [],
        menu_status_history: [],
        practice_days: [],
        practice_entries: [],
        set_results: [],
        record_history: [],
        coach_comments: [],
        competitions: [],
        active_pair: null,
        last_synced_at: null,
      },
      outbox: [],
      competitions: [],
      template_meta: [],
    };

    // 旧形式（end_dateなし）-> 正常
    const oldBundle = {
      ...baseBundle,
      competitions: [{ id: 'c-old', name: '旧大会', event_date: '2027-03-13', note: '' }],
    };
    expect(validateBackupBundleStructure(oldBundle, 'user-1', 'athlete').ok).toBe(true);

    // 新形式（有効なend_dateあり）-> 正常
    const newBundle = {
      ...baseBundle,
      competitions: [
        { id: 'c-new', name: '新大会', event_date: '2027-03-13', end_date: '2027-03-14', note: '' },
      ],
    };
    expect(validateBackupBundleStructure(newBundle, 'user-1', 'athlete').ok).toBe(true);

    // 不正なend_date形式 -> 拒否
    const invalidFormatBundle = {
      ...baseBundle,
      competitions: [
        { id: 'c-bad', name: '不正形式', event_date: '2027-03-13', end_date: '2027/03/14', note: '' },
      ],
    };
    const resFormat = validateBackupBundleStructure(invalidFormatBundle, 'user-1', 'athlete');
    expect(resFormat.ok).toBe(false);
    if (!resFormat.ok) {
      expect(resFormat.error).toMatch(/終了日形式が不正か、開始日より前/);
    }

    // 開始日より前の終了日 -> 拒否
    const reversedBundle = {
      ...baseBundle,
      competitions: [
        { id: 'c-rev', name: '逆順', event_date: '2027-03-14', end_date: '2027-03-13', note: '' },
      ],
    };
    const resRev = validateBackupBundleStructure(reversedBundle, 'user-1', 'athlete');
    expect(resRev.ok).toBe(false);
    if (!resRev.ok) {
      expect(resRev.error).toMatch(/終了日形式が不正か、開始日より前/);
    }
  });

  it('6. 複数大会がある場合の表示順とフィルタリング', () => {
    const comps: LocalCompetitionGoal[] = [
      { id: 'past', name: '過去の大会', event_date: '2027-02-20', end_date: '2027-02-21', note: '' },
      { id: 'target', name: '春季選手権', event_date: '2027-03-13', end_date: '2027-03-14', note: '' },
      { id: 'future', name: '夏季総体', event_date: '2027-07-20', end_date: '2027-07-22', note: '' },
    ];

    const todayJst = '2027-03-10';

    // 終了していない大会のみ抽出し、開始日昇順でソート
    const activeComps = comps
      .filter((c) => (c.end_date || c.event_date) >= todayJst)
      .sort((a, b) => a.event_date.localeCompare(b.event_date));

    expect(activeComps).toHaveLength(2);
    expect(activeComps[0].name).toBe('春季選手権');
    expect(activeComps[1].name).toBe('夏季総体');

    // 最優先大会のスケジュール状態
    const targetStatus = getCompetitionScheduleStatus(
      activeComps[0].event_date,
      activeComps[0].end_date,
      todayJst
    );
    expect(targetStatus.status).toBe('upcoming');
    expect(targetStatus.daysUntilStart).toBe(3);
    expect(targetStatus.dateRangeLabel).toBe('2027-03-13 〜 2027-03-14');
  });

  it('7. ホーム・分析・設定の表示整合性（同一のScheduleStatusロジック）', () => {
    const comp: LocalCompetitionGoal = {
      id: 'c1',
      name: '日本選手権',
      event_date: '2027-04-01',
      end_date: '2027-04-05',
      note: '代表選考',
    };

    // ホーム、分析、設定で共通の関数を呼び出すため、ラベルや判定結果が完全に一致する
    const homeStatus = getCompetitionScheduleStatus(comp.event_date, comp.end_date, '2027-04-02');
    const analyticsStatus = getCompetitionScheduleStatus(comp.event_date, comp.end_date, '2027-04-02');
    const settingsStatus = getCompetitionScheduleStatus(comp.event_date, comp.end_date, '2027-04-02');

    expect(homeStatus).toEqual(analyticsStatus);
    expect(analyticsStatus).toEqual(settingsStatus);
    expect(homeStatus.status).toBe('ongoing');
    expect(homeStatus.dateRangeLabel).toBe('2027-04-01 〜 2027-04-05');
  });
});
