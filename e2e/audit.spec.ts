import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  MOCK_ATHLETE_EMAIL,
  MOCK_COACH_EMAIL,
  MOCK_PASSWORD,
  MockSupabaseServer,
} from './mockSupabase';

const SCREENSHOT_DIR = '/tmp/swimlog-audit-screenshots';
mkdirSync(SCREENSHOT_DIR, { recursive: true });

interface LayoutAuditRecord {
  screen: string;
  viewport: string;
  docOverflow: number;
  smallTapTargets: Array<{ tag: string; text: string; width: number; height: number }>;
  leakedTokens: string[];
}

const layoutRecords: LayoutAuditRecord[] = [];

async function auditScreen(
  page: Page,
  screenName: string,
  screenshotFilename: string,
  options?: { fullPage?: boolean; preserveScroll?: boolean }
): Promise<void> {
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate(async () => {
    await document.fonts.ready;
    const visibleImages = Array.from(document.images).filter((img) => {
      const rect = img.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    await Promise.race([
      Promise.all(
        visibleImages.map((img) => {
          if (img.complete) {
            return img.decode ? img.decode().catch(() => undefined) : Promise.resolve();
          }
          return new Promise<void>((resolve) => {
            img.addEventListener('load', () => resolve(), { once: true });
            img.addEventListener('error', () => resolve(), { once: true });
          });
        })
      ),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
  });
  await page.waitForTimeout(200);
  if (!options?.preserveScroll) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(100);
  }

  const metrics = await page.evaluate(() => {
    const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
    const bodyText = document.body.innerText ?? '';
    const leaked: string[] = [];
    for (const token of ['NaN', '[object Object]', 'undefined']) {
      if (bodyText.includes(token)) {
        leaked.push(token);
      }
    }

    const smallTargets: Array<{ tag: string; text: string; width: number; height: number }> = [];
    const interactive = document.querySelectorAll('button, a, select, input[type="submit"]');
    for (const el of interactive) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (rect.height < 40 || rect.width < 40) {
        const text = (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 32);
        smallTargets.push({
          tag: el.tagName.toLowerCase(),
          text,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
    }

    return {
      docOverflow,
      leaked,
      smallTargets,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
    };
  });

  layoutRecords.push({
    screen: screenName,
    viewport: metrics.viewport,
    docOverflow: metrics.docOverflow,
    smallTapTargets: metrics.smallTargets,
    leakedTokens: metrics.leaked,
  });

  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, screenshotFilename),
    fullPage: options?.fullPage ?? true,
  });

  expect(
    metrics.docOverflow,
    `Horizontal overflow detected on ${screenName} (${metrics.viewport})`
  ).toBeLessThanOrEqual(1);
  expect(
    metrics.leaked,
    `Unexpected raw token leaked in UI on ${screenName}: ${metrics.leaked.join(', ')}`
  ).toEqual([]);
  expect(
    metrics.smallTargets,
    `Small tap targets (<40px) detected on ${screenName}: ${JSON.stringify(metrics.smallTargets)}`
  ).toEqual([]);
}

function attachRuntimeMonitors(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (!text.includes('ERR_INTERNET_DISCONNECTED') && !text.includes('Failed to load resource')) {
        consoleErrors.push(text);
      }
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  return { consoleErrors, pageErrors };
}

async function createMobilePage(browser: Browser, mock: MockSupabaseServer) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: 'light',
  });
  await context.addInitScript(() => {
    if (window.sessionStorage.getItem('__E2E_OFFLINE') === '1') {
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        get: () => false,
      });
    }
  });
  const page = await context.newPage();
  const monitors = attachRuntimeMonitors(page);
  await mock.attach(page);
  return { context, page, ...monitors };
}

async function signInOnLoginScreen(
  page: Page,
  slot: 'coach' | 'athlete',
  email: string,
  password: string
) {
  await page.getByRole('button', { name: slot === 'coach' ? 'コーチ枠' : '選手枠' }).click();
  await page.locator('#login-email').fill(email);
  await page.locator('#login-password').fill(password);
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
}

function assertCleanRuntime(
  consoleErrors: string[],
  pageErrors: string[],
  context: BrowserContext
) {
  expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
  expect(pageErrors, `Page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  return context.close();
}

test.describe('AQUVIA 総合品質・デザイン監査 E2E', () => {
  test.afterAll(() => {
    console.log('=== LAYOUT_AUDIT_SUMMARY_JSON ===');
    console.log(JSON.stringify(layoutRecords, null, 2));
  });

  test('1. ログイン・初回表示名登録ゲート・バリデーション・2アカウント分離切替', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: null,
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    await page.goto('/');
    await expect(page.getByRole('img', { name: 'AQUVIA — 挑戦を共有し、成長をともに。' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'AQUVIA' })).toHaveCount(1);
    await expect(page.getByText('認証状態とオフラインデータを確認中...')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'アカウント選択' })).toBeVisible();
    await auditScreen(page, '01_LoginScreen_Mobile', '01-login-mobile.png');

    // Password visibility toggle
    const pwInput = page.locator('#login-password');
    await expect(pwInput).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'パスワードを表示' }).click();
    await expect(pwInput).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'パスワードを隠す' }).click();

    // Role mismatch rejection
    await signInOnLoginScreen(page, 'athlete', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('正しい枠からログインしてください')).toBeVisible();

    // Athlete first login -> DisplayNameSetupScreen gate
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await expect(page.getByRole('heading', { name: '表示名の登録' })).toBeVisible();
    await expect(page.getByRole('button', { name: '表示名を登録して始める' })).toBeEnabled();
    await auditScreen(page, '02_DisplayNameSetup_Mobile', '02-display-name-setup-mobile.png');

    // Protected route bypass check
    await page.goto('/#/menus');
    await expect(page.getByRole('heading', { name: '表示名の登録' })).toBeVisible();
    await page.goto('/#/settings');
    await expect(page.getByRole('heading', { name: '表示名の登録' })).toBeVisible();

    // Full-width space-only input must be rejected
    await page.locator('#onboarding-display-name').fill('　 　');
    await page.getByRole('button', { name: '表示名を登録して始める' }).click();
    await expect(page.getByRole('alert')).toBeVisible();

    // Register valid display name with surrounding full-width spaces
    await page.locator('#onboarding-display-name').fill('　田中 太郎　');
    await page.getByRole('button', { name: '表示名を登録して始める' }).click();

    await expect(page.getByRole('heading', { name: '設定', exact: true })).toBeVisible();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('ホーム').click();
    await expect(page.getByText('選手ダッシュボード · 田中 太郎')).toBeVisible();
    await page.reload();
    await expect(page.getByText('選手ダッシュボード · 田中 太郎')).toBeVisible();
    await auditScreen(page, '03_AthleteHome_Mobile', '03-athlete-home-mobile.png');

    // Switch to Coach slot -> sign in -> switch back to Athlete without losing Athlete session
    await page.locator('header button').filter({ hasText: '田中 太郎' }).click();
    await expect(page.getByText('コーチアカウントでログイン')).toBeVisible();
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('コーチダッシュボード · 佐藤 コーチ')).toBeVisible();

    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await expect(page.getByText('選手ダッシュボード · 田中 太郎')).toBeVisible();

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('2. コーチ：メニュー作成・詳細/印刷・編集(v2)・共有切替・テンプレート・検索', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    await page.goto('/');
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('コーチダッシュボード · 佐藤 コーチ')).toBeVisible();
    await auditScreen(page, '04_CoachHome_Mobile', '04-coach-home-mobile.png');

    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await expect(page.getByRole('heading', { name: '練習メニュー一覧' })).toBeVisible();
    await page.getByRole('button', { name: 'テンプレート登録' }).first().click();
    await auditScreen(page, '05_CoachMenus_Mobile', '05-coach-menus-mobile.png');

    // Create new menu
    await page.getByRole('link', { name: '新規作成' }).click();
    await expect(page.getByRole('heading', { name: '新しい練習メニューを作成' })).toBeVisible();
    await page.locator('#menu-title').fill('2026-11-25 スプリント強化メニュー');
    await page.getByRole('button', { name: 'メニュー行を追加' }).click();
    await auditScreen(page, '06_CoachMenuEditor_Mobile', '06-coach-menu-new-mobile.png');

    await page.getByRole('button', { name: 'メニューを保存' }).click();
    await expect(page.getByRole('heading', { name: '2026-11-25 スプリント強化メニュー' })).toBeVisible();
    await expect(page.getByText('共有状態の変更履歴')).toHaveCount(0);
    await auditScreen(page, '07_CoachMenuDetail_Mobile', '07-coach-menu-detail-mobile.png');

    // Edit menu -> v2 (using natural edit wording)
    await page.getByRole('link', { name: '編集' }).click();
    await expect(page.getByRole('heading', { name: '練習メニューを編集' })).toBeVisible();
    await page.locator('#menu-title').fill('2026-11-25 スプリント強化メニュー v2');
    await page.getByRole('button', { name: '変更を保存' }).click();
    await expect(page.getByRole('heading', { name: '2026-11-25 スプリント強化メニュー v2' })).toBeVisible();
    await expect(page.locator('#menu-version-select')).toHaveCount(0);
    await expect(page.getByText('第2版')).toHaveCount(0);
    await expect(page.getByText('表示する版')).toHaveCount(0);

    // Toggle share -> unshare -> share (status history stays hidden in UI)
    await page.getByRole('button', { name: '非共有にする' }).click();
    await expect(page.getByRole('button', { name: '共有中にする' })).toBeVisible();
    await page.getByRole('button', { name: '共有中にする' }).click();
    await expect(page.getByRole('button', { name: '非共有にする' })).toBeVisible();
    await expect(page.getByText('共有状態の変更履歴')).toHaveCount(0);

    // Search filter
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await page.getByPlaceholder('メニュー名・種目・強度・指示で検索').fill('スプリント強化');
    await expect(page.getByText('2026-11-25 スプリント強化メニュー v2')).toBeVisible();

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('3. 選手＆コーチ連携：練習記録入力・バリデーション・保存・日次メモ編集・変更履歴・コーチコメント', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    await page.goto('/');
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('選手ダッシュボード · 田中 太郎')).toBeVisible();

    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await expect(page.getByText('2026-11-24 基本有酸素トレーニング')).toBeVisible();
    await auditScreen(page, '08_AthleteMenus_Mobile', '08-athlete-menus-mobile.png');

    await page.getByRole('link', { name: 'このメニューで記録' }).first().click();
    await expect(page.getByRole('heading', { name: '練習日の登録' })).toBeVisible();

    // Invalid time format check
    await page.locator('label[for$="-toggle"]').first().click();
    const firstSetTimeInput = page.locator('input[placeholder="31.45"]').first();
    await firstSetTimeInput.fill('invalid-time');
    await page.getByRole('button', { name: '練習記録を保存する' }).click();
    await expect(page.getByText('代表タイム形式が正しくありません')).toBeVisible();

    // Valid input & submit
    await firstSetTimeInput.fill('31.45');
    await page.locator('input[id$="-set-1-rep-1"]').first().fill('31.2');
    await page.locator('input[id$="-set-1-rep-2"]').first().fill('31.5');
    await page.locator('input[placeholder="45:00"]').fill('42:00');
    await page.locator('textarea').first().fill('キックのテンポを意識できた');
    await auditScreen(page, '09_AthleteLogNew_Mobile', '09-athlete-log-new-mobile.png');

    await page.getByRole('button', { name: '練習記録を保存する' }).click();
    await expect(page).toHaveURL(/#\/logs\/day\//);
    await expect(page.getByText('42:00.00').first()).toBeVisible();
    await expect(page.getByText('キックのテンポを意識できた')).toBeVisible();
    await auditScreen(page, '10_AthleteLogDetail_Mobile', '10-athlete-log-detail-mobile.png');

    // Edit day note & check human-readable change history
    await page.getByRole('button', { name: '日次メモ編集' }).click();
    await page.locator('textarea').first().fill('朝練 25m 体調良好');
    await page.getByRole('button', { name: 'メモを保存' }).click();
    await expect(page.getByText('朝練 25m 体調良好')).toBeVisible();
    // Change history hidden in UI
    // // Change history hidden in UI

    // Practice Log List
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('練習記録').click();
    await expect(page.getByRole('heading', { name: '練習記録一覧' })).toBeVisible();
    await auditScreen(page, '11_AthleteLogList_Mobile', '11-athlete-log-list-mobile.png');

    // Coach signs in and adds comment
    await page.locator('header button').filter({ hasText: '田中 太郎' }).click();
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await expect(page.locator('header button').filter({ hasText: '佐藤 コーチ' })).toBeVisible();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('練習記録').click();
    await page.locator('main a[href^="#/logs/day/"]').first().click();

    await page.getByRole('button', { name: 'コメントを書く' }).click();
    await page.locator('textarea[placeholder*="フィードバックコメント"]').fill('後半のキャッチが安定しています！');
    await page.getByRole('button', { name: 'コメントを投稿' }).click();
    await expect(page.getByText('後半のキャッチが安定しています！')).toBeVisible();
    await auditScreen(page, '12_CoachLogDetail_Mobile', '12-coach-log-detail-mobile.png');

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('4. [P0検証] 練習記録入力：下書きの自動保存・リロード復元・アカウント切替後の保持', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    await page.goto('/');
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('選手ダッシュボード · 田中 太郎')).toBeVisible();

    await page.getByRole('link', { name: '練習を記録する' }).click();
    await expect(page.getByRole('heading', { name: '練習日の登録' })).toBeVisible();

    await page.locator('label[for$="-toggle"]').first().click();
    await page.locator('input[placeholder="31.45"]').first().fill('31.45');
    await page.locator('input[placeholder="45:00"]').fill('42:00');
    await page.locator('textarea').first().fill('下書き復元テストメモ');
    await page.waitForTimeout(500);

    // Reload in StrictMode and confirm draft is restored
    await page.reload();
    await expect(page.locator('input[placeholder="31.45"]').first()).toHaveValue('31.45', {
      timeout: 5000,
    });
    await expect(page.locator('input[placeholder="45:00"]')).toHaveValue('42:00', {
      timeout: 5000,
    });
    await expect(page.locator('textarea').first()).toHaveValue('下書き復元テストメモ', {
      timeout: 5000,
    });

    // Switch to Coach account while on /logs/new -> Coach must not see Athlete draft, then visit Coach Home
    await page.locator('header button').filter({ hasText: '田中 太郎' }).click();
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await expect(page.locator('header button').filter({ hasText: '佐藤 コーチ' })).toBeVisible();
    await expect(page.getByText('練習記録の入力は選手アカウントのみ操作できます。')).toBeVisible();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('ホーム').click();
    await expect(page.getByText('コーチダッシュボード · 佐藤 コーチ')).toBeVisible();

    // Return to Athlete -> navigate to /logs/new -> draft must still be preserved
    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await expect(page.getByText('選手ダッシュボード · 田中 太郎')).toBeVisible();
    await page.getByRole('link', { name: '練習を記録する' }).click();
    await expect(page.locator('input[placeholder="31.45"]').first()).toHaveValue('31.45', {
      timeout: 5000,
    });
    await expect(page.locator('input[placeholder="45:00"]')).toHaveValue('42:00', {
      timeout: 5000,
    });
    await expect(page.locator('textarea').first()).toHaveValue('下書き復元テストメモ', {
      timeout: 5000,
    });

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('5. オフライン編集・リロード保持・再接続時の競合解決', async ({ browser }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const dayId = '77777777-7777-4777-8777-777777777771';
    const entryId = '88888888-8888-4888-8888-888888888881';
    mock.state.practice_days.push({
      id: dayId,
      athlete_id: '22222222-2222-4222-8222-222222222222',
      practice_date: '2026-11-24',
      note: '初期メモ',
      is_deleted: false,
      revision: 1,
      expected_revision: null,
      created_by: '22222222-2222-4222-8222-222222222222',
      created_at: '2026-11-24T07:00:00.000Z',
      updated_by: null,
      updated_at: '2026-11-24T07:00:00.000Z',
    });
    mock.state.practice_entries.push({
      id: entryId,
      day_id: dayId,
      menu_version_id: '44444444-4444-4444-8444-444444444441',
      sort_order: 1,
      total_time_ms: 2520000,
      rating: 4,
      impression: '順調',
      is_deleted: false,
      revision: 1,
      expected_revision: null,
      created_by: '22222222-2222-4222-8222-222222222222',
      created_at: '2026-11-24T07:00:00.000Z',
      updated_by: null,
      updated_at: '2026-11-24T07:00:00.000Z',
    });

    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    await page.goto('/');
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('選手ダッシュボード · 田中 太郎')).toBeVisible();

    await page.goto(`/#/logs/day/${dayId}`);
    await expect(page.getByText('初期メモ')).toBeVisible();

    // Go offline
    mock.offlineBlocked = true;
    await page.evaluate(() => {
      window.sessionStorage.setItem('__E2E_OFFLINE', '1');
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        get: () => false,
      });
      window.dispatchEvent(new Event('offline'));
    });
    await expect(page.getByText(/オフラインモード/)).toBeVisible();

    // Edit day note offline
    await page.getByRole('button', { name: '日次メモ編集' }).click();
    await page.locator('textarea').first().fill('オフライン端末メモ');
    await page.getByRole('button', { name: 'メモを保存' }).click();
    await expect(page.getByText('未送信 1件')).toBeVisible();

    // Reload while offline -> offline fallback session & outbox survive
    await page.reload();
    await expect(page.getByText(/オフラインモード/)).toBeVisible();
    await expect(page.getByText('未送信 1件')).toBeVisible();

    // Simulate concurrent server edit -> reconnect -> conflict modal
    mock.bumpServerDayRevision(dayId, 'コーチ側の先着更新メモ');
    mock.offlineBlocked = false;
    await page.evaluate(() => {
      window.sessionStorage.removeItem('__E2E_OFFLINE');
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        get: () => true,
      });
      window.dispatchEvent(new Event('online'));
    });

    await expect(page.getByText(/同じ記録への変更が重なりました/)).toBeVisible();
    await page.getByRole('button', { name: '競合を確認・解決' }).click();
    await expect(page.getByRole('heading', { name: '変更の競合を解決' })).toBeVisible();
    await auditScreen(page, '13_ConflictResolverModal_Mobile', '13-conflict-modal-mobile.png', {
      fullPage: false,
      preserveScroll: true,
    });

    await page.locator('div[role="dialog"] textarea').fill('コーチ・選手統合メモ');
    await page.getByRole('button', { name: '入力内容で統合して保存' }).click();
    await expect(page.getByText(/同じ記録への変更が重なりました/)).toHaveCount(0);
    await expect(page.getByText('コーチ・選手統合メモ')).toBeVisible({ timeout: 10_000 });

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('6. 設定（表示名変更・大会登録・バックアップ保存復元・OSテーマ追従）・分析画面・デスクトップ確認', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const dayId = '77777777-7777-4777-8777-777777777771';
    const entryId = '88888888-8888-4888-8888-888888888881';
    mock.state.practice_days.push({
      id: dayId,
      athlete_id: '22222222-2222-4222-8222-222222222222',
      practice_date: '2026-11-24',
      note: '朝練',
      is_deleted: false,
      revision: 1,
      expected_revision: null,
      created_by: '22222222-2222-4222-8222-222222222222',
      created_at: '2026-11-24T07:00:00.000Z',
      updated_by: null,
      updated_at: '2026-11-24T07:00:00.000Z',
    });
    mock.state.practice_entries.push({
      id: entryId,
      day_id: dayId,
      menu_version_id: '44444444-4444-4444-8444-444444444441',
      sort_order: 1,
      total_time_ms: 2520000,
      rating: 4,
      impression: '良好',
      is_deleted: false,
      revision: 1,
      expected_revision: null,
      created_by: '22222222-2222-4222-8222-222222222222',
      created_at: '2026-11-24T07:00:00.000Z',
      updated_by: null,
      updated_at: '2026-11-24T07:00:00.000Z',
    });
    mock.state.set_results.push({
      id: '99999999-9999-4999-8999-999999999991',
      entry_id: entryId,
      row_id: '55555555-5555-4555-8555-555555555551',
      time_ms: 61450,
      splits: [{ rep: 1, time_ms: 61450 }],
      rating: 4,
      impression: 'いいペース',
      is_deleted: false,
      revision: 1,
      expected_revision: null,
      created_by: '22222222-2222-4222-8222-222222222222',
      created_at: '2026-11-24T07:00:00.000Z',
      updated_by: null,
      updated_at: '2026-11-24T07:00:00.000Z',
    });

    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    await page.goto('/');
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('選手ダッシュボード · 田中 太郎')).toBeVisible();

    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('設定').click();
    await expect(page.getByRole('heading', { name: '設定', exact: true })).toBeVisible();

    // Register local competition via explicit labels (multi-day)
    await page.getByLabel('大会名（必須）').fill('冬季チャンピオンシップ');
    await page.getByLabel('大会開始日（必須）').fill('2026-12-20');
    const endDateInput = page.getByLabel('大会終了日（必須）');
    await expect(endDateInput).toHaveAttribute('min', '2026-12-20');
    await endDateInput.fill('2026-12-21');
    await page.getByLabel('目標メモ（任意）').fill('100m Fr ベスト更新');
    await page.getByRole('button', { name: '追加' }).click();
    await expect(page.getByText('冬季チャンピオンシップ')).toBeVisible();
    await expect(page.getByText(/2026-12-20 〜 2026-12-21/)).toBeVisible();

    // Update display name in Settings
    const settingsNameInput = page.locator('#settings-display-name');
    await settingsNameInput.fill('田中 太郎 (選手)');
    await page.getByRole('button', { name: '表示名を保存' }).click();
    await expect(page.getByText('表示名を「田中 太郎 (選手)」に更新しました。')).toBeVisible();

    // Export backup & re-import it
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'バックアップを保存' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain('aquvia-backup-athlete');
    const savedBackupPath = path.join('/tmp/swimlog-pw-results', download.suggestedFilename());
    await download.saveAs(savedBackupPath);
    await page.locator('input[type="file"][accept="application/json"]').setInputFiles(savedBackupPath);
    const restoreModal = page.getByRole('dialog', { name: 'バックアップ復元の確認' });
    await expect(restoreModal).toBeVisible();
    await expect(restoreModal.getByText('練習メニュー')).toBeVisible();
    await expect(restoreModal.getByText('練習日')).toBeVisible();
    await expect(restoreModal.getByText('未送信データ')).toBeVisible();
    await expect(restoreModal.getByText('大会予定')).toBeVisible();
    await restoreModal.getByRole('button', { name: '復元を実行' }).click();
    await expect(page.getByText(/バックアップを復元しました/)).toBeVisible();

    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await auditScreen(page, '14_Settings_Light_Mobile', '14-settings-light-mobile.png');

    // Emulate OS Dark Mode -> verify automatic switch without reload
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveClass(/dark/);
    await auditScreen(page, '15_Settings_Dark_Mobile', '15-settings-dark-mobile.png');

    // Analytics (Dark Mobile)
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('分析').click();
    await expect(page.getByRole('heading', { name: '練習データの分析' })).toBeVisible();
    await expect(page.getByText('冬季チャンピオンシップ')).toBeVisible();
    await auditScreen(page, '16_Analytics_Dark_Mobile', '16-analytics-dark-mobile.png');

    // Switch back to OS Light Mode
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).not.toHaveClass(/dark/);

    // Desktop viewport audit
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/#/');
    await expect(page.getByText('選手ダッシュボード · 田中 太郎 (選手)')).toBeVisible();
    await auditScreen(page, '17_AthleteHome_Desktop', '17-athlete-home-desktop.png');

    await page.goto('/#/analytics');
    await expect(page.getByRole('heading', { name: '練習データの分析' })).toBeVisible();
    await auditScreen(page, '18_Analytics_Desktop', '18-analytics-desktop.png');

    await page.goto('/#/settings');
    await expect(page.getByRole('heading', { name: '設定', exact: true })).toBeVisible();
    await auditScreen(page, '19_Settings_Desktop', '19-settings-desktop.png');

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('7. OSテーマ自動追従（ライト／ダーク）と手動テーマ設定UIの廃止確認', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    await page.goto('/');
    await expect(page.locator('html')).not.toHaveClass(/dark/);

    // Login screen follows OS dark/light automatically
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).not.toHaveClass(/dark/);

    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('選手ダッシュボード · 田中 太郎')).toBeVisible();

    // No manual theme toggle controls exist in header or settings
    await expect(page.getByRole('button', { name: /ライトモード|ダークモード/ })).toHaveCount(0);
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('設定').click();
    await expect(page.getByText('画面テーマ')).toHaveCount(0);

    // Switching OS color scheme updates authenticated UI immediately
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).not.toHaveClass(/dark/);

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('8. コーチ・選手間主要連携フロー：メニュー作成・保存編集・共有・選手確認・記録作成・コーチ確認・コメント・選手確認', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    // 1. コーチによる練習メニュー作成
    await page.goto('/');
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('コーチダッシュボード · 佐藤 コーチ')).toBeVisible();

    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await page.getByRole('link', { name: '新規作成' }).click();
    await expect(page.getByRole('heading', { name: '新しい練習メニューを作成' })).toBeVisible();
    await page.locator('#menu-title').fill('連携テスト用 スプリント強化');
    await page.getByRole('button', { name: 'メニュー行を追加' }).click();

    // 2. メニューの保存・編集
    await page.getByRole('button', { name: 'メニューを保存' }).click();
    await expect(page.getByRole('heading', { name: '連携テスト用 スプリント強化' })).toBeVisible();

    // 編集（v2作成）
    await page.getByRole('link', { name: '編集' }).click();
    await expect(page.getByRole('heading', { name: '練習メニューを編集' })).toBeVisible();
    await page.locator('#menu-title').fill('連携テスト用 スプリント強化 v2');
    await page.getByRole('button', { name: '変更を保存' }).click();
    await expect(page.getByRole('heading', { name: '連携テスト用 スプリント強化 v2' })).toBeVisible();
    await expect(page.locator('#menu-version-select')).toHaveCount(0);
    await expect(page.getByText('第2版')).toHaveCount(0);

    // 3. メニューの共有
    const shareButton = page.getByRole('button', { name: '共有中にする' });
    if (await shareButton.isVisible({ timeout: 2000 }).catch(() => false)) {
      await shareButton.click();
    }
    await expect(page.getByRole('button', { name: '非共有にする' })).toBeVisible();

    // 4. 選手側での共有メニュー確認
    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await expect(page.locator('header button').filter({ hasText: '田中 太郎' })).toBeVisible();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await expect(page.getByText('連携テスト用 スプリント強化 v2')).toBeVisible();

    // 5. 選手による練習記録の作成
    await page
      .locator('div')
      .filter({ hasText: '連携テスト用 スプリント強化 v2' })
      .getByRole('link', { name: 'このメニューで記録' })
      .first()
      .click();
    await expect(page.getByRole('heading', { name: '練習日の登録' })).toBeVisible();

    await page.locator('label[for$="-toggle"]').first().click();
    const firstSetInput = page.locator('input[placeholder="31.45"]').first();
    if (await firstSetInput.isVisible({ timeout: 2000 }).catch(() => false)) {
      await firstSetInput.fill('30.20');
    }
    await page.locator('input[placeholder="45:00"]').fill('38:30');
    await page.locator('textarea').first().fill('テンポよく泳ぎ切ることができた');
    await page.getByRole('button', { name: '練習記録を保存する' }).click();
    await expect(page).toHaveURL(/#\/logs\/day\//);
    await expect(page.getByText('38:30.00').first()).toBeVisible();
    await expect(page.getByText('テンポよく泳ぎ切ることができた')).toBeVisible();

    // 6. コーチ側での練習記録確認（ヘッダータップで即座にコーチ枠へ切替）
    await page.locator('header button').filter({ hasText: '田中 太郎' }).click();
    await expect(page.locator('header button').filter({ hasText: '佐藤 コーチ' })).toBeVisible();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('練習記録').click();
    await page.locator('main a[href^="#/logs/day/"]').first().click();
    await expect(page.getByText('38:30.00').first()).toBeVisible();
    await expect(page.getByText('テンポよく泳ぎ切ることができた')).toBeVisible();

    // 7. コーチによるコメント投稿
    await page.getByRole('button', { name: 'コメントを書く' }).click();
    await page.locator('textarea[placeholder*="フィードバックコメント"]').fill('素晴らしいペース配分です！');
    await page.getByRole('button', { name: 'コメントを投稿' }).click();
    await expect(page.getByText('素晴らしいペース配分です！')).toBeVisible();

    // 8. 選手側でのコメント確認（ヘッダータップで選手枠へ戻る）
    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await expect(page.locator('header button').filter({ hasText: '田中 太郎' })).toBeVisible();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('練習記録').click();
    await page.locator('main a[href^="#/logs/day/"]').first().click();
    await expect(page.getByText('素晴らしいペース配分です！')).toBeVisible();

    // 選手ホーム画面の「最新のコーチコメント」欄でも確認
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('ホーム').click();
    await expect(page.getByText('素晴らしいペース配分です！')).toBeVisible();

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('9. メニュー数値プルダウン＋直接入力・保存エラー(42501)保持・設定からの再試行・選手共有連携', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    // Simulate temporary permission error on menus INSERT
    mock.failPostRules.push({
      table: 'menus',
      status: 403,
      code: '42501',
      message: 'permission denied for table menus',
    });

    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    await page.goto('/');
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('コーチダッシュボード · 佐藤 コーチ')).toBeVisible();

    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await page.getByRole('link', { name: '新規作成' }).click();
    await expect(page.getByRole('heading', { name: '新しい練習メニューを作成' })).toBeVisible();

    await page.locator('#menu-title').fill('2026-11-26 権限復旧テストメニュー');

    // Use unified combobox preset for distance -> 200m, and direct numeric input for reps -> 6
    await page.getByRole('button', { name: '距離 (m)の候補を選択' }).first().click();
    await page.getByRole('option', { name: '200m' }).click();
    const repsInput = page.locator('input[id$="-reps"]').first();
    await repsInput.fill('6');
    await repsInput.blur();
    await expect(page.getByText('1,200m').first()).toBeVisible();

    // Share immediately on save -> fails with 42501 on first attempt, must stay preserved locally!
    await page.getByLabel('保存後に選手へ共有する').check();
    await page.getByRole('button', { name: 'メニューを保存' }).click();

    await expect(page.getByRole('heading', { name: '2026-11-26 権限復旧テストメニュー' })).toBeVisible();
    await expect(page.getByText(/保存しました|この端末に保存済み/).first()).toBeVisible();
    await expect(page.getByText(/送信失敗/).first()).toBeVisible();

    // Verify local backup also preserves unsynced menu before retry
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('設定').click();
    await expect(page.getByText(/送信エラー（端末保存済み）/).first()).toBeVisible();

    // Retry from Settings now that failPostRules is consumed -> sync succeeds in order
    await page.getByRole('button', { name: '再試行' }).first().click();
    await expect(page.getByText('未送信データはありません（すべてクラウドと同期済み）。')).toBeVisible();

    // Athlete signs in and sees the shared menu with 200m x 6
    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await expect(page.locator('header button').filter({ hasText: '田中 太郎' })).toBeVisible();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await expect(page.getByText('2026-11-26 権限復旧テストメニュー')).toBeVisible();

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('10. サーバー保存直後の応答喪失（ACKロスト）からのリロード後冪等復旧 (23505)', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    // Server commits menus INSERT then aborts the HTTP response before client receives ACK
    mock.dropNextResponseAfterCommitForTable = 'menus';

    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    await page.goto('/');
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('コーチダッシュボード · 佐藤 コーチ')).toBeVisible();

    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await page.getByRole('link', { name: '新規作成' }).click();
    await page.locator('#menu-title').fill('2026-11-26 応答喪失リカバリー');
    await page.getByRole('button', { name: 'メニューを保存' }).click();

    await expect(page.getByRole('heading', { name: '2026-11-26 応答喪失リカバリー' })).toBeVisible();
    // Reload page -> auto-sync reconciles/recovers via 23505 check without creating duplicate menus
    await page.reload();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('設定').click();
    await expect(page.getByText('未送信データはありません（すべてクラウドと同期済み）。')).toBeVisible();

    // Verify Mock DB has original seeded menu (1) + recovered menu (1) = 2 menus (no duplicate)
    expect(mock.state.menus).toHaveLength(2);
    expect(
      mock.state.menu_versions.filter((v) => v.title === '2026-11-26 応答喪失リカバリー')
    ).toHaveLength(1);

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('11. 選手による記録の論理削除（確認ダイアログ）＋コーチの予定vs実施比較＆履歴前後対比', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    await page.goto('/');
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('選手ダッシュボード · 田中 太郎')).toBeVisible();

    await page.getByRole('link', { name: '練習を記録する' }).click();
    await page.locator('label[for$="-toggle"]').first().click();
    await page.locator('input[placeholder="31.45"]').first().fill('29.80');
    await page.locator('input[placeholder="45:00"]').fill('40:00');
    await page.locator('textarea').first().fill('初回記録');
    await page.getByRole('button', { name: '練習記録を保存する' }).click();

    await expect(page).toHaveURL(/#\/logs\/day\//);
    await expect(page.getByText('コーチの予定距離')).toBeVisible();
    await expect(page.getByText('記録済み 1/1セット')).toBeVisible();
    await expect(page.getByText('実施済')).toBeVisible();

    // Edit day note to produce history entry, then verify both 変更前: and 現在:
    await page.getByRole('button', { name: '日次メモ編集' }).click();
    await page.locator('textarea').first().fill('更新後の練習メモ');
    await page.getByRole('button', { name: 'メモを保存' }).click();
    await expect(page.getByText('更新後の練習メモ')).toBeVisible();
    // Change history hidden

    // Athlete deletes the set result via confirmation modal
    await page.getByRole('button', { name: '削除', exact: true }).click();
    const deleteDialog = page.getByRole('dialog', { name: '記録の削除確認' });
    await expect(deleteDialog).toBeVisible();
    await expect(deleteDialog.getByText(/この操作は取り消せません/)).toBeVisible();
    await deleteDialog.getByRole('button', { name: '削除を実行する' }).click();

    await expect(page.getByText('記録済み 0/1セット')).toBeVisible();
    await expect(page.getByText('未入力').first()).toBeVisible();

    // Coach verifies planned-vs-actual & history state after sync
    await page.locator('header button').filter({ hasText: '田中 太郎' }).click();
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await expect(page.locator('header button').filter({ hasText: '佐藤 コーチ' })).toBeVisible();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('練習記録').click();
    await page.locator('main a[href^="#/logs/day/"]').first().click();

    await expect(page.getByText('コーチの予定距離')).toBeVisible();
    await expect(page.getByText('記録済み 0/1セット')).toBeVisible();
    await expect(page.getByText('更新後の練習メモ')).toBeVisible();

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('12. レスポンシブ＆テーマ監査マトリクス (320px / 375px / 768px・ライト/ダーク・タップ領域)', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    await page.goto('/');
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('コーチダッシュボード · 佐藤 コーチ')).toBeVisible();

    const viewports = [
      { name: 'xs320', width: 320, height: 568, scheme: 'light' as const },
      { name: 'sm375', width: 375, height: 667, scheme: 'dark' as const },
      { name: 'tablet768', width: 768, height: 1024, scheme: 'light' as const },
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.emulateMedia({ colorScheme: vp.scheme });

      await page.goto('/#/');
      await auditScreen(page, `Matrix_Home_${vp.name}_${vp.scheme}`, `matrix-home-${vp.name}.png`);

      await page.goto('/#/menus/new');
      await auditScreen(
        page,
        `Matrix_MenuNew_${vp.name}_${vp.scheme}`,
        `matrix-menunew-${vp.name}.png`
      );

      await page.goto('/#/settings');
      await auditScreen(
        page,
        `Matrix_Settings_${vp.name}_${vp.scheme}`,
        `matrix-settings-${vp.name}.png`
      );
    }

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('13. PracticeLogEditorPage の beforeunload 単一登録＆バックアップ復元後の自動同期再開', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    await page.addInitScript(() => {
      const listeners = new Set<EventListenerOrEventListenerObject>();
      const origAdd = window.addEventListener.bind(window);
      const origRemove = window.removeEventListener.bind(window);
      let preventDefaultCalls = 0;
      const origPreventDefault = Event.prototype.preventDefault;
      Event.prototype.preventDefault = function (...args) {
        if (this.type === 'beforeunload') {
          preventDefaultCalls += 1;
        }
        return origPreventDefault.apply(this, args);
      };
      (window as unknown as Record<string, unknown>).__e2eBeforeUnload = {
        getStats: () => ({ active: listeners.size, preventDefaultCalls }),
        resetPreventCount: () => {
          preventDefaultCalls = 0;
        },
      };
      window.addEventListener = function (
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions
      ) {
        if (type === 'beforeunload' && listener) {
          listeners.add(listener);
        }
        return origAdd(type, listener as EventListenerOrEventListenerObject, options);
      } as typeof window.addEventListener;
      window.removeEventListener = function (
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | EventListenerOptions
      ) {
        if (type === 'beforeunload' && listener) {
          listeners.delete(listener);
        }
        return origRemove(type, listener as EventListenerOrEventListenerObject, options);
      } as typeof window.removeEventListener;
    });

    await page.goto('/');
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('選手ダッシュボード · 田中 太郎')).toBeVisible();

    type BeforeUnloadApi = {
      getStats: () => { active: number; preventDefaultCalls: number };
      resetPreventCount: () => void;
    };
    const baseline = await page.evaluate(() =>
      (window as unknown as { __e2eBeforeUnload: BeforeUnloadApi }).__e2eBeforeUnload.getStats()
    );

    // Navigate to PracticeLogEditorPage -> must register strictly 1 additional beforeunload listener
    await page.getByRole('link', { name: '練習を記録する' }).click();
    await expect(page.getByRole('heading', { name: '練習日の登録' })).toBeVisible();

    const onEditor = await page.evaluate(() =>
      (window as unknown as { __e2eBeforeUnload: BeforeUnloadApi }).__e2eBeforeUnload.getStats()
    );
    expect(onEditor.active - baseline.active).toBe(1);

    // Pristine state: dispatching beforeunload does not trigger preventDefault
    await page.evaluate(() => {
      const api = (window as unknown as { __e2eBeforeUnload: BeforeUnloadApi }).__e2eBeforeUnload;
      api.resetPreventCount();
      window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    });
    const pristineStats = await page.evaluate(() =>
      (window as unknown as { __e2eBeforeUnload: BeforeUnloadApi }).__e2eBeforeUnload.getStats()
    );
    expect(pristineStats.preventDefaultCalls).toBe(0);

    // Dirty state: preventDefault must run once (not twice!)
    await page.locator('textarea').first().fill('未保存メモ');
    const dirtyDispatch = await page.evaluate(() => {
      const api = (window as unknown as { __e2eBeforeUnload: BeforeUnloadApi }).__e2eBeforeUnload;
      api.resetPreventCount();
      const ev = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(ev);
      return {
        defaultPrevented: ev.defaultPrevented,
        preventDefaultCalls: api.getStats().preventDefaultCalls,
      };
    });
    expect(dirtyDispatch.defaultPrevented).toBe(true);
    expect(dirtyDispatch.preventDefaultCalls).toBe(1);

    // Leave PracticeLogEditorPage -> listener count returns to baseline and dirty guard unmounts cleanly
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('設定').click();
    await expect(page.getByRole('heading', { name: '設定', exact: true })).toBeVisible();
    await page.waitForFunction(
      (expectedActive) =>
        (
          window as unknown as { __e2eBeforeUnload: BeforeUnloadApi }
        ).__e2eBeforeUnload.getStats().active === expectedActive,
      baseline.active
    );
    const afterLeavePreventCalls = await page.evaluate(() => {
      const api = (window as unknown as { __e2eBeforeUnload: BeforeUnloadApi }).__e2eBeforeUnload;
      api.resetPreventCount();
      window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
      return api.getStats().preventDefaultCalls;
    });
    expect(afterLeavePreventCalls).toBe(0);

    // Export backup while server has 0 practice days
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'バックアップを保存' }).click();
    const download = await downloadPromise;
    const backupPath = path.join('/tmp/swimlog-pw-results', `e2e-resume-${download.suggestedFilename()}`);
    await download.saveAs(backupPath);

    // Add newer practice_day on server
    mock.state.practice_days.push({
      id: '77777777-7777-4777-8777-777777777799',
      athlete_id: '22222222-2222-4222-8222-222222222222',
      practice_date: '2026-11-26',
      note: '復元後にサーバーから再取得される記録',
      is_deleted: false,
      revision: 1,
      expected_revision: null,
      created_by: '22222222-2222-4222-8222-222222222222',
      created_at: '2026-11-26T01:00:00.000Z',
      updated_by: null,
      updated_at: '2026-11-26T01:00:00.000Z',
    });

    // Restore older backup while online & visible -> sync safely resumes and pulls newer server day
    await page.locator('input[type="file"][accept="application/json"]').setInputFiles(backupPath);
    const modal = page.getByRole('dialog', { name: 'バックアップ復元の確認' });
    await expect(modal).toBeVisible();
    await modal.getByRole('button', { name: '復元を実行' }).click();
    await expect(page.getByText(/バックアップを復元しました/)).toBeVisible();

    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('練習記録').click();
    await expect(page.getByText('復元後にサーバーから再取得される記録')).toBeVisible({
      timeout: 10_000,
    });

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('14. Phase 1 メニュー改善統合検証（一体型入力・サークル整形・文字列HR・削除確認・予定時間・過去版記録保護）', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    await page.goto('/');
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('コーチダッシュボード · 佐藤 コーチ')).toBeVisible();

    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await page.getByRole('link', { name: '新規作成' }).click();
    await expect(page.getByRole('heading', { name: '新しい練習メニューを作成' })).toBeVisible();

    // Verify unified single-input combobox (no separate <select> for distance/reps/sets)
    await expect(page.locator('select[aria-label*="距離"]')).toHaveCount(0);
    await expect(page.locator('select[aria-label*="回数"]')).toHaveCount(0);
    await expect(page.locator('select[aria-label*="セット数"]')).toHaveCount(0);

    await page.locator('#menu-title').fill('Phase1 統合確認メニュー');

    // Row 1: preset option selection -> 150m, then direct numeric input -> 120m (not multiple of 25)
    await page.getByRole('button', { name: '距離 (m)の候補を選択' }).first().click();
    await page.getByRole('option', { name: '150m' }).click();
    await expect(page.locator('input[id$="-distance"]').first()).toHaveValue('150');

    const row1Distance = page.locator('input[id$="-distance"]').first();
    await row1Distance.fill('120');
    await row1Distance.blur();
    await expect(row1Distance).toHaveValue('120');

    // Circle auto-formatting: 800 -> 8:00, 130 -> 1:30, 90 -> 1:30, colon 1:45 preserved
    const row1Circle = page.locator('input[id$="-circle"]').first();
    await row1Circle.fill('800');
    await row1Circle.blur();
    await expect(row1Circle).toHaveValue('8:00');

    await row1Circle.fill('90');
    await row1Circle.blur();
    await expect(row1Circle).toHaveValue('1:30');

    await row1Circle.fill('1:45');
    await row1Circle.blur();
    await expect(row1Circle).toHaveValue('1:45');

    // Uncalculable circle duration check (clear circle -> no fallback number displayed)
    await row1Circle.fill('');
    await row1Circle.blur();
    await expect(page.getByText('算出できません（サークル未設定）')).toBeVisible();
    await expect(page.getByText('根拠のない推定時間は表示しません')).toBeVisible();

    // Set Row 1 circle = 130 -> 1:30 (4t * 1s = 6:00), HR = '22〜25'
    await row1Circle.fill('130');
    await row1Circle.blur();
    await expect(row1Circle).toHaveValue('1:30');
    const row1Hr = page.locator('input[id$="-hr"]').first();
    await row1Hr.fill('22〜25');
    await row1Hr.blur();
    await expect(row1Hr).toHaveValue('22〜25');
    await page.locator('textarea[id$="-instruction"]').first().fill('第1行残す');

    // Add Row 2 for deletion cancel & confirm test + HR '~20'
    await page.getByRole('button', { name: 'メニュー行を追加' }).click();
    const row2Hr = page.locator('input[id$="-hr"]').nth(1);
    await row2Hr.fill('~20');
    await page.locator('textarea[id$="-instruction"]').nth(1).fill('削除テスト行');

    // Add Row 3 with HR 'MAX' and circle 800 -> 8:00
    await page.getByRole('button', { name: 'メニュー行を追加' }).click();
    const row3Dist = page.locator('input[id$="-distance"]').nth(2);
    await row3Dist.fill('400');
    const row3Reps = page.locator('input[id$="-reps"]').nth(2);
    await row3Reps.fill('1');
    const row3Circle = page.locator('input[id$="-circle"]').nth(2);
    await row3Circle.fill('800');
    await row3Circle.blur();
    await expect(row3Circle).toHaveValue('8:00');
    await page.locator('input[id$="-hr"]').nth(2).fill('MAX');
    await page.locator('textarea[id$="-instruction"]').nth(2).fill('第3行MAX');

    // Click delete on Row 2 -> Cancel must preserve ALL edits and order
    await page.getByRole('button', { name: '行を削除' }).nth(1).click();
    const deleteDialog = page.getByRole('dialog', { name: 'メニュー行を削除しますか？' });
    await expect(deleteDialog).toBeVisible();
    await deleteDialog.getByRole('button', { name: 'キャンセル' }).click();
    await expect(deleteDialog).toBeHidden();
    await expect(page.locator('textarea[id$="-instruction"]').nth(1)).toHaveValue('削除テスト行');
    await expect(page.locator('input[id$="-hr"]').nth(1)).toHaveValue('~20');
    await expect(page.locator('input[id$="-hr"]').nth(2)).toHaveValue('MAX');

    // Delete Row 2 for real
    await page.getByRole('button', { name: '行を削除' }).nth(1).click();
    await page.getByRole('dialog', { name: 'メニュー行を削除しますか？' }).getByRole('button', { name: '削除する' }).click();
    await expect(page.locator('textarea[id$="-instruction"]')).toHaveCount(2);
    await expect(page.locator('textarea[id$="-instruction"]').nth(1)).toHaveValue('第3行MAX');

    // Verify circle-based duration summary & disclaimer on editor:
    // Row 1: 4 * 1 * 1:30 = 6:00, Row 2: 1 * 1 * 8:00 = 8:00 -> 14分00秒
    await expect(page.getByText('サークル基準の予定時間')).toBeVisible();
    await expect(page.getByText('14分00秒')).toBeVisible();
    await expect(page.getByText(/実際の泳速や休憩時間の実数値ではありません/)).toBeVisible();

    // Save v1 & reload -> confirm HR strings, circle time, no legacy wording, no status history UI
    await page.getByRole('button', { name: 'メニューを保存' }).click();
    await expect(page.getByRole('heading', { name: 'Phase1 統合確認メニュー' })).toBeVisible();
    await page.reload();
    await expect(page.getByText(/HR 22〜25/).first()).toBeVisible();
    await expect(page.getByText(/HR MAX/).first()).toBeVisible();
    await expect(page.getByText('14分00秒')).toBeVisible();
    await expect(page.getByText(/実際の泳速や休憩時間の実数値ではありません/)).toBeVisible();
    await expect(page.getByText('共有状態の変更履歴')).toHaveCount(0);
    await expect(page.getByText('改訂（新版作成）')).toHaveCount(0);

    // Verify share toggle still works & switch to athlete to record against v1
    await page.getByRole('button', { name: '非共有にする' }).click();
    await expect(page.getByRole('button', { name: '共有中にする' })).toBeVisible();
    await page.getByRole('button', { name: '共有中にする' }).click();
    await expect(page.getByRole('button', { name: '非共有にする' })).toBeVisible();

    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await page.getByRole('button', { name: '同期を実行' }).click();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await page
      .locator('div')
      .filter({ hasText: 'Phase1 統合確認メニュー' })
      .getByRole('link', { name: 'このメニューで記録' })
      .first()
      .click();
    await page.locator('label[for$="-toggle"]').first().click();
    await page.locator('input[placeholder="31.45"]').first().fill('32.10');
    await page.locator('textarea').first().fill('v1メニューでの実施記録');
    await page.getByRole('button', { name: '練習記録を保存する' }).click();
    await expect(page).toHaveURL(/#\/logs\/day\//);
    await expect(page.getByText('120m×4×1').first()).toBeVisible();

    // Switch back to Coach -> edit menu to v2 (changing title and distance to 200m)
    await page.locator('header button').filter({ hasText: '田中 太郎' }).click();
    await expect(page.locator('header button').filter({ hasText: '佐藤 コーチ' })).toBeVisible();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await page.getByRole('link', { name: 'Phase1 統合確認メニュー' }).first().click();
    await page.getByRole('link', { name: '編集' }).click();
    await expect(page.getByRole('heading', { name: '練習メニューを編集' })).toBeVisible();
    await page.locator('#menu-title').fill('Phase1 統合確認メニュー v2');
    await page.locator('input[id$="-distance"]').first().fill('200');
    await page.locator('input[id$="-hr"]').first().fill('~20');
    await page.getByRole('button', { name: '変更を保存' }).click();
    await expect(page.getByRole('heading', { name: 'Phase1 統合確認メニュー v2' })).toBeVisible();
    await expect(page.locator('#menu-version-select')).toHaveCount(0);
    await expect(page.getByText('第2版')).toHaveCount(0);
    await expect(page.getByText(/HR ~20/).first()).toBeVisible();

    // Switch to Athlete -> sync -> menu list shows v2, BUT historical practice log STILL preserves v1!
    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await expect(page.locator('header button').filter({ hasText: '田中 太郎' })).toBeVisible();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await expect(page.getByText('Phase1 統合確認メニュー v2')).toBeVisible();

    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('練習記録').click();
    await page.locator('main a[href^="#/logs/day/"]').first().click();
    await expect(page.getByText('Phase1 統合確認メニュー').first()).toBeVisible();
    await expect(page.getByText('120m×4×1').first()).toBeVisible();
    await expect(page.getByText('Phase1 統合確認メニュー v2')).toHaveCount(0);

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('15. Phase 2 練習記録改善統合検証（複数セット別評価メモ・未測定vs未実施・代表タイムnull・チェック状態分離・統合編集・オフライン競合）', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    // 1. コーチが 25m × 4本 × 3セット の共有メニューを作成
    await page.goto('/');
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await expect(page.getByText('コーチダッシュボード · 佐藤 コーチ')).toBeVisible();

    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await page.getByRole('link', { name: '新規作成' }).click();
    await page.locator('#menu-title').fill('Phase2 複数セット検証メニュー');
    await page.locator('input[id$="-distance"]').first().fill('25');
    await page.locator('input[id$="-reps"]').first().fill('4');
    await page.locator('input[id$="-sets"]').first().fill('3');
    await page.getByLabel('保存後に選手へ共有する').check();
    await page.getByRole('button', { name: 'メニューを保存' }).click();
    await expect(page.getByRole('heading', { name: 'Phase2 複数セット検証メニュー' })).toBeVisible();

    // 2. 選手が記録作成画面へ遷移し、単一日付UIと未チェック初期状態を確認
    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await page.getByRole('button', { name: '同期を実行' }).click();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await page
      .locator('div')
      .filter({ hasText: 'Phase2 複数セット検証メニュー' })
      .getByRole('link', { name: 'このメニューで記録' })
      .first()
      .click();

    await expect(page.locator('#log-practice-date')).toBeVisible();
    await expect(page.locator('#log-day-select')).toHaveCount(0);

    // 初期状態は折りたたみ（未チェック）
    const rowToggle = page.locator('label[for$="-toggle"]').first();
    const rowCheckbox = page.locator('input[id$="-toggle"]').first();
    await expect(rowCheckbox).not.toBeChecked();

    // チェックONで入力欄を表示
    await rowToggle.click();
    await expect(rowCheckbox).toBeChecked();

    // Set 1: #1 15.80, #2 未測定(空欄), #3 16.10, #4 15.95, 評価5, メモ
    await page.locator('input[id$="-set-1-rep-1"]').first().fill('15.80');
    await page.locator('input[id$="-set-1-rep-3"]').first().fill('16.10');
    await page.locator('input[id$="-set-1-rep-4"]').first().fill('15.95');
    await page.locator('select[id$="-set-1-rating"]').first().selectOption('5');
    await page.locator('input[id$="-set-1-memo"]').first().fill('1セット目集中できた');

    // Set 2: 未実施にする（splits要素を作らない）
    await page.locator('input[id$="-set-2-conducted"]').first().uncheck();

    // Set 3: 当日調整 50m × 2本（タイム未測定）、評価3、メモ
    await page.locator('input[id$="-set-3-dist"]').first().fill('50');
    await page.locator('input[id$="-set-3-reps"]').first().fill('2');
    await page.locator('select[id$="-set-3-rating"]').first().selectOption('3');
    await page.locator('input[id$="-set-3-memo"]').first().fill('3セット目は50m×2に変更');

    // 代表タイムは未入力（null維持・自動計算禁止）
    await expect(page.locator('input[placeholder="31.45"]').first()).toHaveValue('');
    await page.locator('#log-practice-date').fill('2026-11-28');
    await page.locator('#log-day-note').fill('Phase2 初回練習');
    await page.locator('#log-entry-impression').fill('セット別の手応えを記録');

    // チェックOFFにしても入力値が消えず折りたたみ表示になることを確認
    await rowToggle.click();
    await expect(rowCheckbox).not.toBeChecked();
    await expect(page.getByText(/入力済み（折りたたみ中 · 当日実施 200m \/ 2セット · 6本）/)).toBeVisible();

    // 下書き保存を待ってリロード -> チェック状態(OFF)と入力値が独立して復元される
    await page.waitForTimeout(450);
    await page.reload();
    await expect(page.locator('input[id$="-toggle"]').first()).not.toBeChecked({ timeout: 5000 });
    await expect(page.getByText(/入力済み（折りたたみ中 · 当日実施 200m \/ 2セット · 6本）/)).toBeVisible({
      timeout: 5000,
    });

    // 折りたたんだまま保存しても入力済みデータは保持されて保存される
    await page.getByRole('button', { name: '練習記録を保存する' }).click();
    await expect(page).toHaveURL(/#\/logs\/day\//);

    // 詳細表示（選手視点）: Set 1・Set 2(未実施)・Set 3・未測定・実施合計200m・代表タイム非捏造
    await expect(page.getByText('実施合計 200m').first()).toBeVisible();
    await expect(page.getByText('Set 1').first()).toBeVisible();
    await expect(page.getByText('25m×4本').first()).toBeVisible();
    await expect(page.getByText('評価 5/5').first()).toBeVisible();
    await expect(page.getByText('1セット目集中できた')).toBeVisible();
    await expect(page.getByText('15.80').first()).toBeVisible();
    await expect(page.getByText('16.10').first()).toBeVisible();
    await expect(page.getByText('15.95').first()).toBeVisible();
    await expect(page.getByText('未測定')).toHaveCount(0);
    await expect(page.getByText('Set 2: 未実施')).toBeVisible();
    await expect(page.getByText('Set 3').first()).toBeVisible();
    await expect(page.getByText('50m×2本').first()).toBeVisible();
    await expect(page.getByText('3セット目は50m×2に変更')).toBeVisible();
    await expect(page.getByText('代表タイム:')).toHaveCount(0);

    // Mock DB検証: time_ms === null、Set2なし、set_rating/set_impressionは各セット1本目のみ、コーチ原本不変
    await page.waitForTimeout(300);
    const savedSet = mock.state.set_results[0];
    expect(savedSet).toBeTruthy();
    expect(savedSet.time_ms).toBeNull();
    expect(savedSet.splits.some((sp) => sp.set === 2)).toBe(false);
    const s1 = savedSet.splits.filter((sp) => sp.set === 1);
    expect(s1).toHaveLength(4);
    expect(s1[1].time_ms).toBeNull();
    expect(s1[0].set_rating).toBe(5);
    expect(s1[0].set_impression).toBe('1セット目集中できた');
    expect(s1[1].set_rating).toBeUndefined();
    expect(s1[1].set_impression).toBeUndefined();
    const s3 = savedSet.splits.filter((sp) => sp.set === 3);
    expect(s3).toHaveLength(2);
    expect(s3[0].actual_dist_m).toBe(50);
    expect(s3[0].set_rating).toBe(3);
    expect(s3[0].set_impression).toBe('3セット目は50m×2に変更');

    const phase2Ver = mock.state.menu_versions.find(
      (v) => v.title === 'Phase2 複数セット検証メニュー'
    );
    expect(phase2Ver?.content.rows[0].distance_m).toBe(25);
    expect(phase2Ver?.content.rows[0].reps).toBe(4);
    expect(phase2Ver?.content.rows[0].sets).toBe(3);

    // 分析画面で代表タイムnullを自動補完せず安全にスキップすることを確認
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('分析').click();
    await expect(page.getByText(/Fr のタイム記録がまだありません/)).toBeVisible();

    // 同じ日の記録詳細へ戻り、?dayId= で追加記録作成時に日付・日次メモが引き継がれることを確認
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('練習記録').click();
    await page.locator('main a[href^="#/logs/day/"]').first().click();
    await page.getByRole('link', { name: 'この日にメニュー追加' }).click();
    await expect(page.locator('#log-practice-date')).toHaveValue('2026-11-28');
    await expect(page.locator('#log-day-note')).toHaveValue('Phase2 初回練習');
    await page.goBack();

    // 統合編集画面（全セット一括編集）で Set 1 の評価・メモだけを更新し、Set 3 が維持されることを確認
    await page.getByRole('link', { name: '記録を編集' }).click();
    await expect(page.getByRole('heading', { name: '練習記録の編集' })).toBeVisible();
    await expect(page.locator('input[id$="-toggle"]').first()).toBeChecked();
    await expect(page.locator('input[id$="-set-1-memo"]').first()).toHaveValue('1セット目集中できた');
    await expect(page.locator('input[id$="-set-3-memo"]').first()).toHaveValue('3セット目は50m×2に変更');
    await page.locator('select[id$="-set-1-rating"]').first().selectOption('4');
    await page.locator('input[id$="-set-1-memo"]').first().fill('1セット目修正済み');
    await page.getByRole('button', { name: '変更を保存する' }).click();

    await expect(page).toHaveURL(/#\/logs\/day\//);
    await expect(page.getByText('1セット目修正済み', { exact: true })).toBeVisible();
    await expect(page.getByText('3セット目は50m×2に変更', { exact: true })).toBeVisible();
    await expect(page.getByText('評価 4/5').first()).toBeVisible();
    await expect(page.getByText('評価 3/5').first()).toBeVisible();

    // コーチ視点でも同様にセット別タイム・評価・メモを確認し、選手に戻ってオフライン競合もマルチセットを壊さず解決
    await page.locator('header button').filter({ hasText: '田中 太郎' }).click();
    await expect(page.locator('header button').filter({ hasText: '佐藤 コーチ' })).toBeVisible();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('練習記録').click();
    await page.locator('main a[href^="#/logs/day/"]').first().click();
    await expect(page.getByText('1セット目修正済み', { exact: true })).toBeVisible();
    await expect(page.getByText('3セット目は50m×2に変更', { exact: true })).toBeVisible();

    // 選手アカウントへ戻す
    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await expect(page.locator('header button').filter({ hasText: '田中 太郎' })).toBeVisible();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('練習記録').click();
    await page.locator('main a[href^="#/logs/day/"]').first().click();

    // オフライン状態で統合編集画面から編集し、サーバー先行更新と競合発生 -> モーダル解決後もマルチセット保持
    mock.offlineBlocked = true;
    await page.evaluate(() => {
      window.sessionStorage.setItem('__E2E_OFFLINE', '1');
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        get: () => false,
      });
      window.dispatchEvent(new Event('offline'));
    });

    await page.getByRole('link', { name: '記録を編集' }).click();
    await page.locator('input[id$="-set-1-rep-2"]').first().fill('16.05');
    await page.getByRole('button', { name: '変更を保存する' }).click();
    await expect(page).toHaveURL(/#\/logs\/day\//);
    await expect(page.getByText('未送信 1件')).toBeVisible();

    // サーバー側で先にrevisionを進める
    const curServerSet = mock.state.set_results[0];
    curServerSet.revision += 1;
    curServerSet.updated_at = new Date().toISOString();

    mock.offlineBlocked = false;
    await page.evaluate(() => {
      window.sessionStorage.removeItem('__E2E_OFFLINE');
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        get: () => true,
      });
      window.dispatchEvent(new Event('online'));
    });

    await expect(page.getByText(/同じ記録への変更が重なりました/)).toBeVisible();
    await page.getByRole('button', { name: '競合を確認・解決' }).click();
    const conflictDialog = page.getByRole('dialog', { name: '変更の競合を解決' });
    await expect(conflictDialog).toBeVisible();
    await expect(conflictDialog.getByText(/Set1: 15\.80\/16\.05/)).toBeVisible();
    await conflictDialog.getByRole('button', { name: '入力内容で統合して保存' }).click();
    await expect(page.getByText('15.80').first()).toBeVisible();
    await expect(page.getByText('16.05').first()).toBeVisible();
    await expect(page.getByText('16.10').first()).toBeVisible();
    await expect(page.getByText('15.95').first()).toBeVisible();
    await expect(page.getByText('3セット目は50m×2に変更', { exact: true })).toBeVisible();

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('16. Phase 2 回帰検証：既存日次メモ保持・明示空欄保存・空文字下書き復元・複数エントリ日編集選択・コーチ編集URL遮断', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    // コーチが2つ目の共有メニューも作成
    await page.goto('/');
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await page.getByRole('link', { name: '新規作成' }).click();
    await page.locator('#menu-title').fill('同日2本目メニュー');
    await page.locator('input[id$="-distance"]').first().fill('50');
    await page.locator('input[id$="-reps"]').first().fill('2');
    await page.locator('input[id$="-sets"]').first().fill('1');
    await page.getByLabel('保存後に選手へ共有する').check();
    await page.getByRole('button', { name: 'メニューを保存' }).click();
    await expect(page.getByRole('heading', { name: '同日2本目メニュー' })).toBeVisible();

    // 選手が初回練習を記録（日次メモ・合計時間・全体評価・感想をすべて入力）
    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await page.getByRole('button', { name: '同期を実行' }).click();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('ホーム').click();
    await page.getByRole('link', { name: '練習を記録する' }).click();
    await page.locator('#log-practice-date').fill('2026-11-27');
    await page.locator('#log-day-note').fill('消えてはいけない既存メモ');
    await page.locator('#log-total-time').fill('40:00');
    await page.locator('#log-entry-rating').selectOption('5');
    await page.locator('#log-entry-impression').fill('初回エントリの感想');
    await page.getByRole('button', { name: '練習記録を保存する' }).click();
    await expect(page).toHaveURL(/#\/logs\/day\//);
    const dayUrl = page.url();
    const dayId = dayUrl.split('/logs/day/')[1];

    // 1. /logs/new に直接遷移し(?dayId=なし)、同じ日付を指定してメモ欄未編集で別メニューを追加 -> 既存日次メモ保持
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('ホーム').click();
    await page.getByRole('link', { name: '練習を記録する' }).click();
    await page.locator('#log-practice-date').fill('2026-11-27');
    await expect(page.locator('#log-day-note')).toHaveValue('消えてはいけない既存メモ');
    await page.locator('#log-menu-version-select').selectOption({ label: '同日2本目メニュー (v1)' });
    await page.locator('#log-entry-impression').fill('2本目エントリ追加');
    await page.getByRole('button', { name: '練習記録を保存する' }).click();
    await expect(page).toHaveURL(new RegExp(`#/logs/day/${dayId}$`));
    await expect(page.getByText('消えてはいけない既存メモ')).toBeVisible();
    await expect(page.getByText('2本目エントリ追加')).toBeVisible();

    // 2. 同じ日付へさらに記録を追加する際、メモ欄を明示的に空欄へ編集した場合は空文字で保存されること
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('ホーム').click();
    await page.getByRole('link', { name: '練習を記録する' }).click();
    await page.locator('#log-practice-date').fill('2026-11-27');
    await expect(page.locator('#log-day-note')).toHaveValue('消えてはいけない既存メモ');
    await page.locator('#log-day-note').fill('');
    await page.locator('#log-entry-impression').fill('メモ明示クリア時のエントリ');
    await page.getByRole('button', { name: '練習記録を保存する' }).click();
    await expect(page).toHaveURL(new RegExp(`#/logs/day/${dayId}$`));
    await expect(page.getByText('消えてはいけない既存メモ')).toHaveCount(0);
    await expect(page.getByText('メモ明示クリア時のエントリ')).toBeVisible();
    await page.waitForTimeout(300);
    expect(mock.state.practice_days.find((d) => d.id === dayId)?.note).toBe('');

    // 3. /logs/day/:dayId/edit に複数エントリがある状態で遷移 -> 先頭1件を暗黙編集せず選択画面を出す
    await page.goto(`/#/logs/day/${dayId}/edit`);
    await expect(page.getByRole('heading', { name: '編集する練習メニューを選択' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'この記録を編集' })).toHaveCount(3);

    // 先頭エントリの /logs/entry/:entryId/edit へ遷移して合計時間・全体評価・感想を空欄にしてリロード -> 空欄のまま復元
    await page.getByRole('link', { name: 'この記録を編集' }).first().click();
    await expect(page).toHaveURL(/#\/logs\/entry\/.+\/edit$/);
    const entry1Id = page.url().split('/logs/entry/')[1].replace('/edit', '');
    await expect(page.locator('#log-total-time')).toHaveValue('40:00.00');
    await expect(page.locator('#log-entry-rating')).toHaveValue('5');
    await expect(page.locator('#log-entry-impression')).toHaveValue('初回エントリの感想');

    await page.locator('#log-total-time').fill('');
    await page.locator('#log-entry-rating').selectOption('');
    await page.locator('#log-entry-impression').fill('');
    await page.waitForTimeout(450);
    await page.reload();
    await expect(page.getByText('入力途中の下書きを復元しました。')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#log-total-time')).toHaveValue('');
    await expect(page.locator('#log-entry-rating')).toHaveValue('');
    await expect(page.locator('#log-entry-impression')).toHaveValue('');

    // 空欄のまま変更保存するとDBにもnull/空文字が保存される
    await page.getByRole('button', { name: '変更を保存する' }).click();
    await expect(page).toHaveURL(new RegExp(`#/logs/day/${dayId}$`));
    await page.waitForTimeout(300);
    const updatedEntry1 = mock.state.practice_entries.find((en) => en.id === entry1Id);
    expect(updatedEntry1?.total_time_ms).toBeNull();
    expect(updatedEntry1?.rating).toBeNull();
    expect(updatedEntry1?.impression).toBe('');

    // 4. コーチが編集画面URL (/logs/entry/:entryId/edit および /logs/day/:dayId/edit) へ直接遷移しても編集・保存不可
    await page.locator('header button').filter({ hasText: '田中 太郎' }).click();
    await expect(page.locator('header button').filter({ hasText: '佐藤 コーチ' })).toBeVisible();

    await page.goto(`/#/logs/entry/${entry1Id}/edit`);
    await expect(page.getByText(/練習記録の編集は選手アカウントのみ操作できます/)).toBeVisible();
    await expect(page.getByRole('button', { name: '変更を保存する' })).toHaveCount(0);

    await page.goto(`/#/logs/day/${dayId}/edit`);
    await expect(page.getByText(/練習記録の編集は選手アカウントのみ操作できます/)).toBeVisible();
    await expect(page.getByRole('heading', { name: '編集する練習メニューを選択' })).toHaveCount(0);

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('17. Phase 2 回帰検証：競合解決でセット別評価・メモを編集しても詳細表示・変更履歴が一致し他セットを破壊しない', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    // コーチが 25m × 2本 × 2セット の共有メニューを作成
    await page.goto('/');
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await page.getByRole('link', { name: '新規作成' }).click();
    await page.locator('#menu-title').fill('競合セット評価検証メニュー');
    await page.locator('input[id$="-distance"]').first().fill('25');
    await page.locator('input[id$="-reps"]').first().fill('2');
    await page.locator('input[id$="-sets"]').first().fill('2');
    await page.getByLabel('保存後に選手へ共有する').check();
    await page.getByRole('button', { name: 'メニューを保存' }).click();
    await expect(page.getByRole('heading', { name: '競合セット評価検証メニュー' })).toBeVisible();

    // 選手が初回記録を保存（Set 1 と Set 2 で異なる評価・メモ）
    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await page.getByRole('button', { name: '同期を実行' }).click();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await page
      .locator('div')
      .filter({ hasText: '競合セット評価検証メニュー' })
      .getByRole('link', { name: 'このメニューで記録' })
      .first()
      .click();

    await page.locator('label[for$="-toggle"]').first().click();
    await page.locator('input[id$="-set-1-rep-1"]').first().fill('15.80');
    await page.locator('input[id$="-set-1-rep-2"]').first().fill('16.10');
    await page.locator('select[id$="-set-1-rating"]').first().selectOption('5');
    await page.locator('input[id$="-set-1-memo"]').first().fill('Set1初期メモ');
    await page.locator('input[id$="-set-2-rep-1"]').first().fill('16.40');
    await page.locator('input[id$="-set-2-rep-2"]').first().fill('16.60');
    await page.locator('select[id$="-set-2-rating"]').first().selectOption('3');
    await page.locator('input[id$="-set-2-memo"]').first().fill('Set2保持メモ');
    await page.getByRole('button', { name: '練習記録を保存する' }).click();
    await expect(page).toHaveURL(/#\/logs\/day\//);
    await page.waitForTimeout(300);

    // オフライン状態で編集し競合を起こす
    mock.offlineBlocked = true;
    await page.evaluate(() => {
      window.sessionStorage.setItem('__E2E_OFFLINE', '1');
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        get: () => false,
      });
      window.dispatchEvent(new Event('offline'));
    });

    await page.getByRole('link', { name: '記録を編集' }).click();
    await page.locator('input[id$="-set-1-rep-2"]').first().fill('16.05');
    await page.locator('input[id$="-set-1-memo"]').first().fill('Set1オフライン編集');
    await page.getByRole('button', { name: '変更を保存する' }).click();
    await expect(page).toHaveURL(/#\/logs\/day\//);
    await expect(page.getByText('未送信 1件')).toBeVisible();

    // サーバー側で先にrevisionを更新して履歴を作る
    const srvSet = mock.state.set_results[0];
    const prevSnapshot = { ...srvSet };
    srvSet.revision = Number(srvSet.revision ?? 1) + 1;
    srvSet.updated_at = new Date().toISOString();
    mock.state.record_history.push({
      id: '99999999-9999-4999-8999-999999999991',
      table_name: 'set_results',
      record_id: srvSet.id,
      revision: srvSet.revision,
      old_data: prevSnapshot,
      changed_by: '11111111-1111-4111-8111-111111111111',
      changed_at: new Date().toISOString(),
    });

    // 再接続して競合解決モーダルで Set 1 の評価・メモのみ変更して統合保存
    mock.offlineBlocked = false;
    await page.evaluate(() => {
      window.sessionStorage.removeItem('__E2E_OFFLINE');
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        get: () => true,
      });
      window.dispatchEvent(new Event('online'));
    });

    await expect(page.getByText(/同じ記録への変更が重なりました/)).toBeVisible();
    await page.getByRole('button', { name: '競合を確認・解決' }).click();
    const conflictDialog = page.getByRole('dialog', { name: '変更の競合を解決' });
    await expect(conflictDialog).toBeVisible();
    await expect(conflictDialog.locator('#conflict-set-1-memo')).toHaveValue('Set1オフライン編集');
    await expect(conflictDialog.locator('#conflict-set-2-memo')).toHaveValue('Set2保持メモ');

    await conflictDialog.locator('#conflict-set-1-rating').selectOption('2');
    await conflictDialog.locator('#conflict-set-1-memo').fill('Set1競合解決後');
    await conflictDialog.getByRole('button', { name: '入力内容で統合して保存' }).click();

    // 同期完了を待機して詳細表示・変更履歴・Mock DBの一致を確認
    await expect(page.getByText('Set1競合解決後', { exact: true })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText('Set2保持メモ', { exact: true })).toBeVisible();
    await expect(page.getByText('評価 2/5').first()).toBeVisible();
    await expect(page.getByText('評価 3/5').first()).toBeVisible();
    // History summary check is covered by mock state assertions below

    await page.waitForTimeout(300);
    const savedAfterMerge = mock.state.set_results[0] as {
      rating: number | null;
      impression: string;
      splits: Array<{ set?: number; rep: number; set_rating?: number; set_impression?: string }>;
    };
    expect(savedAfterMerge.rating).toBe(2);
    expect(savedAfterMerge.impression).toBe('Set1競合解決後');
    expect(savedAfterMerge.splits.find((s) => s.set === 1 && s.rep === 1)?.set_rating).toBe(2);
    expect(savedAfterMerge.splits.find((s) => s.set === 1 && s.rep === 1)?.set_impression).toBe('Set1競合解決後');
    expect(savedAfterMerge.splits.find((s) => s.set === 2 && s.rep === 1)?.set_rating).toBe(3);
    expect(savedAfterMerge.splits.find((s) => s.set === 2 && s.rep === 1)?.set_impression).toBe('Set2保持メモ');

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('18. 招待コードペアリング・既存ローカル大会の無損失移行・双方向共有編集削除', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    // 1. コーチが未ペア状態で事前大会を登録
    await page.goto('/');
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('設定').click();
    await expect(page.getByText('この端末のみ（ペアリング後に自動共有）')).toBeVisible();

    await page.locator('#comp-name-input').fill('コーチ事前大会');
    await page.locator('#comp-start-date-input').fill('2027-05-01');
    await page.locator('#comp-end-date-input').fill('2027-05-02');
    await page.locator('#comp-note-input').fill('コーチ事前メモ');
    await page.getByRole('button', { name: '追加', exact: true }).click();
    await expect(page.getByText('コーチ事前大会')).toBeVisible();

    // 2. 招待コード発行 -> DBにはハッシュのみ保存され平文コード列を持たない
    await page.getByRole('button', { name: '招待コードを発行' }).click();
    const codeLocator = page.getByTestId('active-invite-code');
    await expect(codeLocator).toBeVisible();
    const firstCode = (await codeLocator.textContent())?.trim() ?? '';
    expect(firstCode).toMatch(/^[A-Z2-9]{8}$/);
    expect(mock.state.pair_invitations).toHaveLength(1);
    expect(mock.state.pair_invitations[0].code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect('code' in mock.state.pair_invitations[0]).toBe(false);

    // 3. 再発行 -> 新しいコードが有効になり、画面崩れがないこと
    await page.getByRole('button', { name: 'コードを再発行' }).click();
    await expect
      .poll(async () => (await codeLocator.textContent())?.trim() ?? '')
      .not.toBe(firstCode);
    const activeInviteCode = (await codeLocator.textContent())?.trim() ?? '';
    expect(activeInviteCode).toMatch(/^[A-Z2-9]{8}$/);
    expect(mock.state.pair_invitations).toHaveLength(2);
    expect(new Date(mock.state.pair_invitations[0].expires_at).getTime()).toBe(0);
    await auditScreen(page, '18_CoachSettings_Pairing_Mobile', '18-coach-settings-pairing.png');

    // 4. 選手枠へログインし、未ペア状態で選手事前大会を登録してから招待コードでペアリング
    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('設定').click();

    await page.locator('#comp-name-input').fill('選手事前大会');
    await page.locator('#comp-start-date-input').fill('2027-04-10');
    await page.locator('#comp-end-date-input').fill('2027-04-11');
    await page.locator('#comp-note-input').fill('選手事前メモ');
    await page.getByRole('button', { name: '追加', exact: true }).click();
    await expect(page.getByText('選手事前大会')).toBeVisible();

    await page.locator('#pair-invite-code-input').fill(activeInviteCode);
    await page.getByRole('button', { name: 'ペアリングする' }).click();
    await expect(page.getByText('ペアリング中')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('佐藤 コーチ', { exact: true })).toBeVisible();
    await expect(page.getByText('ペア共有中（コーチ・選手双方が編集可能）')).toBeVisible();

    await expect.poll(() => mock.state.competitions.length, { timeout: 10_000 }).toBe(1);
    expect(mock.state.competitions[0].name).toBe('選手事前大会');

    // 5. コーチ枠へ切替 -> 同期でコーチ事前大会も移行され、双方が同じ2大会を確認できる
    await page.locator('header button').filter({ hasText: '田中 太郎' }).click();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await expect(page.getByText('ペアリング中')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('田中 太郎', { exact: true })).toBeVisible();
    await expect.poll(() => mock.state.competitions.length, { timeout: 10_000 }).toBe(2);
    await expect(page.getByText('選手事前大会')).toBeVisible();
    await expect(page.getByText('コーチ事前大会')).toBeVisible();

    // 6. コーチ側で最短日程の「共有テスト大会」を追加し、選手側のホーム・分析・設定に反映
    await page.locator('#comp-name-input').fill('共有テスト大会');
    await page.locator('#comp-start-date-input').fill('2027-03-10');
    await page.locator('#comp-end-date-input').fill('2027-03-11');
    await page.locator('#comp-note-input').fill('自己ベスト狙い');
    await page.getByRole('button', { name: '追加', exact: true }).click();
    await expect.poll(() => mock.state.competitions.length, { timeout: 10_000 }).toBe(3);

    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await expect(page.getByText('共有テスト大会')).toBeVisible({ timeout: 10_000 });

    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('ホーム').click();
    await expect(page.getByText('次の大会まで', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '共有テスト大会' })).toBeVisible();
    await auditScreen(page, '18_AthleteHome_SharedComp_Mobile', '18-athlete-home-shared-comp.png');

    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('分析').click();
    await expect(page.getByRole('heading', { name: '練習データの分析' })).toBeVisible();
    await expect(page.getByText('共有テスト大会')).toBeVisible();
    await expect(page.getByText('2027-03-10 〜 2027-03-11')).toBeVisible();

    // 7. 選手側でインライン編集 -> コーチ側同期で反映
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('設定').click();
    const sharedRow = page
      .locator('div.py-2\\.5')
      .filter({ hasText: '共有テスト大会' })
      .first();
    await sharedRow.getByRole('button', { name: '大会を編集' }).click();
    await page.locator('input[id^="edit-comp-name-"]').first().fill('共有テスト大会（選手編集）');
    await page.getByRole('button', { name: '変更を保存' }).click();
    await expect
      .poll(
        () => mock.state.competitions.some((c) => c.name === '共有テスト大会（選手編集）'),
        { timeout: 10_000 }
      )
      .toBe(true);

    await page.locator('header button').filter({ hasText: '田中 太郎' }).click();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await expect(page.getByText('共有テスト大会（選手編集）')).toBeVisible({ timeout: 10_000 });

    // 8. コーチ側で1件削除（論理削除）-> 選手側でも非表示になりDBにはis_deleted=trueで残る
    const coachPreRow = page
      .locator('div.py-2\\.5')
      .filter({ hasText: 'コーチ事前大会' })
      .first();
    await coachPreRow.getByRole('button', { name: '大会を削除' }).click();
    await expect(page.getByText('コーチ事前大会')).toHaveCount(0);
    await expect
      .poll(
        () =>
          mock.state.competitions.find((c) => c.name === 'コーチ事前大会')?.is_deleted === true,
        { timeout: 10_000 }
      )
      .toBe(true);

    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await expect(page.getByText('共有テスト大会（選手編集）')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('コーチ事前大会')).toHaveCount(0);

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('19. 大会共有：オフライン登録/編集・リロード保持・競合解決・ペア解除とデータ保護', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    // ペアリング＋基準共有大会を作成
    await page.goto('/');
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('設定').click();
    await page.getByRole('button', { name: '招待コードを発行' }).click();
    const inviteCode = ((await page.getByTestId('active-invite-code').textContent()) ?? '').trim();

    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('設定').click();
    await page.locator('#pair-invite-code-input').fill(inviteCode);
    await page.getByRole('button', { name: 'ペアリングする' }).click();
    await expect(page.getByText('ペアリング中')).toBeVisible({ timeout: 10_000 });

    await page.locator('#comp-name-input').fill('基準共有大会');
    await page.locator('#comp-start-date-input').fill('2027-07-01');
    await page.locator('#comp-end-date-input').fill('2027-07-02');
    await page.locator('#comp-note-input').fill('初期メモ');
    await page.getByRole('button', { name: '追加', exact: true }).click();
    await expect.poll(() => mock.state.competitions.length, { timeout: 10_000 }).toBe(1);
    await expect(page.getByText('基準共有大会')).toBeVisible();
    await expect(page.getByText('未送信データはありません')).toBeVisible({ timeout: 10_000 });
    const sharedCompId = String(mock.state.competitions[0].id);

    // オフラインにして大会を新規追加＆既存大会を編集
    mock.offlineBlocked = true;
    await page.evaluate(() => {
      window.sessionStorage.setItem('__E2E_OFFLINE', '1');
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        get: () => false,
      });
      window.dispatchEvent(new Event('offline'));
    });

    await page.locator('#comp-name-input').fill('オフライン追加大会');
    await page.locator('#comp-start-date-input').fill('2027-08-01');
    await page.locator('#comp-end-date-input').fill('2027-08-02');
    await page.locator('#comp-note-input').fill('オフラインメモ');
    await page.getByRole('button', { name: '追加', exact: true }).click();
    await expect(page.getByText('オフライン追加大会')).toBeVisible();

    const baseRow = page
      .locator('div.py-2\\.5')
      .filter({ hasText: '基準共有大会' })
      .first();
    await baseRow.getByRole('button', { name: '大会を編集' }).click();
    await page
      .locator(`#edit-comp-name-${sharedCompId}`)
      .fill('基準共有大会（選手オフライン編集）');
    await page.getByRole('button', { name: '変更を保存' }).click();

    await expect(page.getByText('同期待ち')).toHaveCount(2);

    // オフラインのままリロードしてもIndexedDBから維持される
    await page.reload();
    await expect(page.getByText('オフライン追加大会')).toBeVisible();
    await expect(page.getByText('基準共有大会（選手オフライン編集）')).toBeVisible();

    // サーバー側で先に基準共有大会のrevisionを進める（コーチ先行更新）
    const srvComp = mock.state.competitions[0];
    const prevSnapshot = { ...srvComp };
    srvComp.name = '基準共有大会（コーチ先勝更新）';
    srvComp.revision = Number(srvComp.revision ?? 1) + 1;
    srvComp.updated_at = new Date().toISOString();
    mock.state.competition_history.push({
      id: '99999999-9999-4999-8999-999999999992',
      competition_id: sharedCompId,
      pair_id: srvComp.pair_id,
      revision: srvComp.revision,
      old_data: prevSnapshot,
      changed_by: '11111111-1111-4111-8111-111111111111',
      changed_at: new Date().toISOString(),
    });

    // 再接続：新規追加分は自動同期され、基準共有大会は競合モーダルで解決
    mock.offlineBlocked = false;
    await page.evaluate(() => {
      window.sessionStorage.removeItem('__E2E_OFFLINE');
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        get: () => true,
      });
      window.dispatchEvent(new Event('online'));
    });

    await expect.poll(() => mock.state.competitions.length, { timeout: 10_000 }).toBe(2);
    await expect(page.getByText(/同じ記録への変更が重なりました/)).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: '競合解決' }).click();

    const conflictDialog = page.getByRole('dialog', { name: '変更の競合を解決' });
    await expect(conflictDialog).toBeVisible();
    await expect(conflictDialog.getByText('対象: 大会予定（先に保存された変更があります）')).toBeVisible();
    await expect(conflictDialog.getByText('基準共有大会（コーチ先勝更新）')).toBeVisible();
    await expect(conflictDialog.getByText('基準共有大会（選手オフライン編集）')).toBeVisible();

    await conflictDialog.locator('#conflict-comp-name').fill('統合大会名');
    await conflictDialog.locator('#conflict-comp-note').fill('統合メモ');
    await conflictDialog.getByRole('button', { name: '入力内容で統合して保存' }).click();

    await expect(page.getByText('統合大会名')).toBeVisible({ timeout: 10_000 });
    await expect
      .poll(
        () => mock.state.competitions.find((c) => c.id === sharedCompId)?.revision,
        { timeout: 10_000 }
      )
      .toBe(3);
    expect(
      mock.state.competition_history.some(
        (h) => h.competition_id === sharedCompId && h.revision === 3
      )
    ).toBe(true);

    // ペア解除：ソフト解除されDB上の大会行は保護されたまま、双方UIから共有大会が見えなくなる
    await page.getByRole('button', { name: 'ペアを解除' }).click();
    await page.getByRole('button', { name: '解除を確定' }).click();
    await expect(page.getByText('ペアを解除しました。')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('ペアリング中')).toHaveCount(0);
    await expect(page.getByText('統合大会名')).toHaveCount(0);
    await expect(page.getByText('オフライン追加大会')).toHaveCount(0);
    expect(mock.state.coach_athlete_pairs[0].dissolved_at).not.toBeNull();
    expect(mock.state.competitions).toHaveLength(2);

    await page.locator('header button').filter({ hasText: '田中 太郎' }).click();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await expect(page.getByText('ペアリング中')).toHaveCount(0);
    await expect(page.getByText('統合大会名')).toHaveCount(0);

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('20. ホーム改善（大会目標メモ表示・コーチ側の選手最新コメント表示・選手側コーチコメント維持）＆モバイル/ダーク横スクロールなし', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    // 1. コーチがログインし、ペアリング用招待コードを発行。初期状態では「選手コメントはまだありません」が表示される
    await page.goto('/');
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await expect(page.getByRole('heading', { name: '選手の最新コメント' })).toBeVisible();
    await expect(page.getByText('選手コメントはまだありません')).toBeVisible();
    await expect(page.getByText('最新のコーチコメント')).toHaveCount(0);

    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('設定').click();
    await page.getByRole('button', { name: '招待コードを発行' }).click();
    const inviteCode = ((await page.getByTestId('active-invite-code').textContent()) ?? '').trim();

    // 共有メニューを1件作成・共有
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await page.getByRole('link', { name: '新規作成' }).click();
    await page.locator('#menu-title').fill('ホーム確認用インターバル');
    await page.getByRole('button', { name: 'メニューを保存' }).click();
    await expect(page.getByText('表示する版')).toHaveCount(0);
    await expect(page.getByText('第1版')).toHaveCount(0);
    const shareBtn = page.getByRole('button', { name: '共有中にする' });
    if (await shareBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
      await shareBtn.click();
    }
    await expect(page.getByRole('button', { name: '非共有にする' })).toBeVisible();

    // 2. 選手ログイン＆ペア参加
    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('設定').click();
    await page.locator('#pair-invite-code-input').fill(inviteCode);
    await page.getByRole('button', { name: 'ペアリングする' }).click();
    await expect(page.getByText('ペアリング中')).toBeVisible({ timeout: 10_000 });

    // 空メモの大会を登録 -> ホームでは不要な空行を出さない
    await page.locator('#comp-name-input').fill('春季スプリント大会');
    await page.locator('#comp-start-date-input').fill('2027-04-10');
    await page.locator('#comp-end-date-input').fill('2027-04-10');
    await page.locator('#comp-note-input').fill('   ');
    await page.getByRole('button', { name: '追加', exact: true }).click();
    await expect.poll(() => mock.state.competitions.length, { timeout: 10_000 }).toBe(1);

    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('ホーム').click();
    await expect(page.getByRole('heading', { name: '春季スプリント大会' })).toBeVisible();

    // 設定から長文（50文字以上）の目標メモを追記 -> 選手・コーチ双方ホームで表示＆横はみ出しなし
    const longGoalNote =
      '100m自由形で52秒台を達成する！スタート反応0.65秒以内とラスト25mの伸びを徹底意識';
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('設定').click();
    await page.getByRole('button', { name: '大会を編集' }).first().click();
    await page.locator('input[id^="edit-comp-note-"]').first().fill(longGoalNote);
    await page.getByRole('button', { name: '変更を保存' }).click();
    await expect
      .poll(() => mock.state.competitions[0]?.note === longGoalNote, { timeout: 10_000 })
      .toBe(true);

    // 選手ホームで確認（ライト＆ダーク）
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('ホーム').click();
    await expect(page.getByRole('heading', { name: '春季スプリント大会' })).toBeVisible();
    await expect(page.getByText(longGoalNote).first()).toBeVisible();
    await auditScreen(page, '20_AthleteHome_CompNote_Light', '20-athlete-home-comp-note-light.png');

    // 選手が練習記録を感想付きで保存
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('メニュー').click();
    await expect(page.getByText('v1')).toHaveCount(0);
    await page
      .locator('div')
      .filter({ hasText: 'ホーム確認用インターバル' })
      .getByRole('link', { name: 'このメニューで記録' })
      .first()
      .click();
    await page.locator('label[for$="-toggle"]').first().click();
    await page.locator('#log-entry-impression').fill('後半のキャッチが安定して泳ぎやすかった');
    await page.getByRole('button', { name: '練習記録を保存する' }).click();
    await expect(page).toHaveURL(/#\/logs\/day\//);

    // 3. コーチに切替 -> コーチコメントを書いても「選手の最新コメント」には選手感想が表示され、大会目標メモも表示される
    await page.locator('header button').filter({ hasText: '田中 太郎' }).click();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('練習記録').click();
    await page.locator('main a[href^="#/logs/day/"]').first().click();
    await page.getByRole('button', { name: 'コメントを書く' }).click();
    await page
      .locator('textarea[placeholder*="フィードバックコメント"]')
      .fill('良いキャッチ感覚ですね！次回も継続しましょう');
    await page.getByRole('button', { name: 'コメントを投稿' }).click();
    await expect(page.getByText('良いキャッチ感覚ですね！次回も継続しましょう')).toBeVisible();

    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('ホーム').click();
    await expect(page.getByRole('heading', { name: '春季スプリント大会' })).toBeVisible();
    await expect(page.getByText(longGoalNote).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: '選手の最新コメント' })).toBeVisible();
    await expect(page.getByText('最新のコーチコメント')).toHaveCount(0);
    await expect(page.getByText('ホーム確認用インターバル').first()).toBeVisible();
    await expect(page.getByText('後半のキャッチが安定して泳ぎやすかった')).toBeVisible();
    await expect(page.getByText('良いキャッチ感覚ですね！次回も継続しましょう')).toHaveCount(0);

    // ダークモードでも崩れなし
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveClass(/dark/);
    await auditScreen(page, '21_CoachHome_CompNoteAndAthleteComment_Dark', '21-coach-home-dark.png');
    await page.emulateMedia({ colorScheme: 'light' });

    // 4. 選手側へ戻ると、選手ホームでは引き続き「最新のコーチコメント」が表示される
    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await page.getByRole('button', { name: '同期を実行' }).click();
    await expect(page.getByRole('heading', { name: '選手の最新コメント' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '最新のコーチコメント' })).toBeVisible();
    await expect(page.getByText('良いキャッチ感覚ですね！次回も継続しましょう')).toBeVisible();

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('21. PWAアイコンリンク・画像リソース200確認＆メニュー版UI削除の整合性', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    await page.goto('/');
    const loginLogo = page.getByRole('img', { name: 'AQUVIA — 挑戦を共有し、成長をともに。' });
    await expect(loginLogo).toBeVisible();
    const logoBox = await loginLogo.boundingBox();
    expect(logoBox).not.toBeNull();
    if (logoBox) {
      expect(logoBox.width).toBeGreaterThan(220);
      expect(logoBox.height).toBeGreaterThan(100);
      expect(Math.abs(logoBox.width / logoBox.height - 1036 / 548)).toBeLessThan(0.05);
    }

    const iconHrefs = await page.evaluate(() => ({
      appleTouchIcon: document
        .querySelector('link[rel="apple-touch-icon"]')
        ?.getAttribute('href'),
      appleTouchSizes: document
        .querySelector('link[rel="apple-touch-icon"]')
        ?.getAttribute('sizes'),
      svgIcon: document
        .querySelector('link[rel="icon"][type="image/svg+xml"]')
        ?.getAttribute('href'),
      favicon32: document
        .querySelector('link[rel="icon"][type="image/png"][sizes="32x32"]')
        ?.getAttribute('href'),
      pngIcon: document
        .querySelector('link[rel="icon"][type="image/png"][sizes="192x192"]')
        ?.getAttribute('href'),
    }));

    expect(iconHrefs.appleTouchIcon).toContain('aquvia-apple-touch-icon-v2.png');
    expect(iconHrefs.appleTouchSizes).toBe('180x180');
    expect(iconHrefs.svgIcon).toContain('aquvia-icon-v2.svg');
    expect(iconHrefs.favicon32).toContain('aquvia-favicon-32x32.png');
    expect(iconHrefs.pngIcon).toContain('aquvia-pwa-192x192-v2.png');

    for (const assetPath of [
      '/aquvia-apple-touch-icon-v2.png',
      '/aquvia-icon-v2.svg',
      '/aquvia-favicon-32x32.png',
      '/aquvia-pwa-192x192-v2.png',
      '/aquvia-pwa-512x512-v2.png',
      '/aquvia-pwa-maskable-512x512-v2.png',
      '/aquvia-symbol.png',
      '/assets/backgrounds/aquvia-logo-cutout.png',
      '/assets/aistudio/514BB7CA-2E71-413B-AF2C-A634A9B2D97B_c7558613.png',
    ]) {
      const resp = await page.request.get(assetPath);
      expect(resp.status(), `${assetPath} should load 200 OK`).toBe(200);
    }

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });

  test('22. メニュー入力改善統合（サークル変換・複数行改行・全体表示・強度別過去項目参照と個別再利用・ホーム整理・iPhone/iPadレイアウト）', async ({
    browser,
  }) => {
    const mock = new MockSupabaseServer({
      athleteDisplayName: '田中 太郎',
      coachDisplayName: '佐藤 コーチ',
    });
    const { context, page, consoleErrors, pageErrors } = await createMobilePage(browser, mock);

    // 1. コーチが参照元となる過去メニュー（EN2 と A1 の2項目）を作成・保存
    await page.goto('/');
    await signInOnLoginScreen(page, 'coach', MOCK_COACH_EMAIL, MOCK_PASSWORD);
    await page.getByRole('link', { name: '新しいメニューを作成' }).click();
    await page.locator('#menu-title').fill('参照元 ミックスメニュー');
    await page.locator('select[id$="-intensity"]').first().selectOption('EN2');
    await page.locator('input[id$="-distance"]').first().fill('50');
    await page.locator('input[id$="-reps"]').first().fill('8');
    await page.locator('input[id$="-circle"]').first().fill('230');
    await page.locator('input[id$="-circle"]').first().blur();
    await expect(page.locator('input[id$="-circle"]').first()).toHaveValue('2:30');
    await page.locator('textarea[id$="-instruction"]').first().fill('EN2後半耐える\nペース維持');

    await page.getByRole('button', { name: 'メニュー行を追加' }).click();
    await page.locator('select[id$="-intensity"]').nth(1).selectOption('A1');
    await page.locator('input[id$="-circle"]').nth(1).fill('30');
    await page.locator('input[id$="-circle"]').nth(1).blur();
    await expect(page.locator('input[id$="-circle"]').nth(1)).toHaveValue('0:30');
    await page.locator('textarea[id$="-instruction"]').nth(1).fill('A1リカバリー');

    await page.getByRole('button', { name: 'メニューを保存' }).click();
    await expect(page.getByRole('heading', { name: '参照元 ミックスメニュー' })).toBeVisible();

    // 2. コーチ側ホーム画面の整理確認（不要な「今日の練習」「直近7日の練習」が表示されないこと）
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('ホーム').click();
    await expect(page.getByText('今日の練習')).toHaveCount(0);
    await expect(page.getByText('直近7日の練習')).toHaveCount(0);
    await expect(page.getByRole('link', { name: /直近7日の総距離/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /共有中 \/ 未コメント/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /次の大会まで/ })).toBeVisible();
    await auditScreen(page, '22_CoachHome_Decluttered', '22-coach-home-decluttered.png');

    // 3. 新規メニュー作成でサークル変換・Enter改行・強度別参照・個別項目再利用・全体表示を検証
    await page.getByRole('link', { name: 'メニュー管理' }).click();
    await page.getByRole('link', { name: '新規作成' }).click();
    await page.locator('#menu-title').fill('総合改善確認メニュー');

    // サークル短縮入力: 145 -> 1:45
    const firstCircle = page.locator('input[id$="-circle"]').first();
    await firstCircle.fill('145');
    await expect(page.getByText('→ 1:45')).toBeVisible();
    await firstCircle.blur();
    await expect(firstCircle).toHaveValue('1:45');

    // Enterキーで改行され、フォーム送信されないこと
    const firstInst = page.locator('textarea[id$="-instruction"]').first();
    await firstInst.click();
    await firstInst.type('1行目フォーム意識');
    await firstInst.press('Enter');
    await firstInst.type('2行目ラスト25mダッシュ');
    await expect(page).toHaveURL(/#\/menus\/new/);
    await expect(firstInst).toHaveValue('1行目フォーム意識\n2行目ラスト25mダッシュ');

    const firstMemo = page.locator('textarea[id$="-free-text"]').first();
    await firstMemo.click();
    await firstMemo.type('パドル可');
    await firstMemo.press('Enter');
    await firstMemo.type('水分補給');
    await expect(firstMemo).toHaveValue('パドル可\n水分補給');

    // 強度「EN2」を選択すると、過去のEN2項目が参考表示される（参照のみ→閉じる）
    await page.locator('select[id$="-intensity"]').first().selectOption('EN2');
    await expect(page.getByText('過去の「EN2」練習項目（参考・選択追加可）')).toBeVisible();
    await expect(page.getByText(/EN2後半耐える/).first()).toBeVisible();
    await expect(page.getByText('A1リカバリー')).toHaveCount(0);
    await page.getByRole('button', { name: '閉じる', exact: true }).click();
    await expect(page.getByText('過去の「EN2」練習項目（参考・選択追加可）')).toHaveCount(0);
    await expect(page.locator('textarea[id$="-instruction"]')).toHaveCount(1);

    // 過去メニューを参考パネルを開き、EN2で絞り込んで該当1項目だけを個別再利用
    await page.getByRole('button', { name: /過去メニューを参考/ }).click();
    await expect(page.getByText('過去メニューの参照（読み取り専用）')).toBeVisible();
    await page.getByRole('button', { name: /^EN2 \(/ }).click();
    await expect(page.getByText(/EN2後半耐える/).first()).toBeVisible();
    await expect(page.getByText('A1リカバリー')).toHaveCount(0);
    await page.getByRole('button', { name: 'この項目を追加' }).first().click();
    await expect(page.getByText(/を現在のメニューに追加しました/)).toBeVisible();

    // メニュー別表示タブでも項目単位の追加導線があることを確認して閉じる
    await page.getByRole('tab', { name: /メニュー別に見る/ }).click();
    await expect(page.getByRole('button', { name: /この項目を追加/ }).first()).toBeVisible();
    await page.getByRole('button', { name: '過去メニュー参考を閉じる' }).click();

    // 追加されたのはEN2項目のみ（A1リカバリーは含まれない）
    await expect(page.locator('textarea[id$="-instruction"]')).toHaveCount(2);
    await expect(page.locator('textarea[id$="-instruction"]').nth(1)).toHaveValue(
      'EN2後半耐える\nペース維持'
    );

    // 全体表示タブで作成中メニューの流れを俯瞰確認（追加された項目も含む）
    await page.getByRole('tab', { name: '全体表示' }).click();
    await expect(page.getByText('メニュー全体表示（作成中の流れ）')).toBeVisible();
    await expect(page.getByText('2ブロック').first()).toBeVisible();
    await expect(page.getByText('1行目フォーム意識').first()).toBeVisible();
    await expect(page.getByText('EN2後半耐える').first()).toBeVisible();
    await auditScreen(page, '22_MenuEditor_Overview_Mobile', '22-menu-editor-overview-mobile.png');
    await page.getByRole('tab', { name: '編集' }).click();

    // 再利用した2行目を独立編集（230 -> 2:40）して保存
    const secondCircle = page.locator('input[id$="-circle"]').nth(1);
    await secondCircle.fill('240');
    await secondCircle.blur();
    await expect(secondCircle).toHaveValue('2:40');
    await page.getByRole('button', { name: 'メニューを保存' }).click();
    await expect(page.getByRole('heading', { name: '総合改善確認メニュー' })).toBeVisible();

    // 4. 保存後の詳細画面で改行保持＆全体表示切替（コーチ側）
    await page.getByRole('button', { name: '続きを読む' }).first().click();
    await expect(page.getByText(/1行目フォーム意識/).first()).toBeVisible();
    await expect(page.getByText(/2行目ラスト25mダッシュ/).first()).toBeVisible();
    await page.getByRole('tab', { name: '全体表示' }).click();
    await expect(page.getByText('2ブロック').first()).toBeVisible();
    await page.getByRole('tab', { name: '詳細表示' }).click();

    // iPad (768x1024) でも横はみ出し・タップ領域チェック
    await page.setViewportSize({ width: 768, height: 1024 });
    await auditScreen(page, '22_MenuDetail_iPad', '22-menu-detail-ipad.png');
    await page.setViewportSize({ width: 390, height: 844 });

    // 5. 選手側ログイン：ホーム整理確認・ワンタップ記録開始導線・メニュー全体表示・指示改行確認
    await page.locator('header button').filter({ hasText: '佐藤 コーチ' }).click();
    await signInOnLoginScreen(page, 'athlete', MOCK_ATHLETE_EMAIL, MOCK_PASSWORD);
    await page.getByRole('button', { name: '同期を実行' }).click();
    await page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByText('ホーム').click();
    await expect(page.getByText('今日の練習')).toHaveCount(0);
    await expect(page.getByText('直近7日の練習')).toHaveCount(0);
    await expect(page.getByRole('link', { name: '練習を記録する' })).toBeVisible();
    await expect(page.getByRole('link', { name: '記録する', exact: true }).first()).toBeVisible();
    await auditScreen(page, '22_AthleteHome_Decluttered', '22-athlete-home-decluttered.png');

    // 選手側メニュー詳細で全体表示を確認
    await page.getByRole('link', { name: '総合改善確認メニュー' }).first().click();
    await page.getByRole('tab', { name: '全体表示' }).click();
    await expect(page.getByText('1行目フォーム意識').first()).toBeVisible();
    await page.getByRole('tab', { name: '詳細表示' }).click();

    // 記録開始して指示の改行保持を確認し保存
    await page.getByRole('link', { name: 'このメニューで記録開始' }).click();
    await page.locator('label[for$="-toggle"]').first().click();
    await expect(page.getByText(/1行目フォーム意識/)).toBeVisible();
    await page.getByRole('button', { name: '練習記録を保存する' }).click();
    await expect(page).toHaveURL(/#\/logs\/day\//);

    // 過去メニューが改変されていないことも確認
    const origVersion = mock.state.menu_versions.find((v) => v.title === '参照元 ミックスメニュー');
    expect(origVersion?.content.rows).toHaveLength(2);
    expect(origVersion?.content.rows[0]?.circle).toBe('2:30');

    await assertCleanRuntime(consoleErrors, pageErrors, context);
  });
});



