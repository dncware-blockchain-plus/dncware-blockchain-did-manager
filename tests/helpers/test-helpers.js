// tests/helpers/test-helpers.js
// 共通テストヘルパー関数
const { expect } = require('@playwright/test');

/**
 * UID作成済み・ウォレット登録済み状態に遷移するヘルパー関数
 * @param {Page} page - Playwrightのpageオブジェクト
 * @returns {Promise<{exportButton: Locator, unregisterButton: Locator}>}
 */
async function ensureWalletRegistered(page) {
  await page.goto('/app');
  
  // 1. UID作成の確認と実行
  const uidButton = page.locator('#uid-button button');
  await expect(uidButton).toBeVisible();
  
  const uidButtonText = await uidButton.textContent();
  if (uidButtonText?.includes('UID作成')) {
    await uidButton.click();
    // UID作成完了まで待機 (ページリロードが発生)
    await page.waitForLoadState('networkidle');
  }
  
  // 2. ウォレット登録の確認と実行
  const walletButton = page.locator('#wallet-button button');
  if (await walletButton.isVisible()) {
    const walletButtonText = await walletButton.textContent();
    if (walletButtonText?.includes('ウォレット登録')) {
      await walletButton.click();
      // ウォレット登録完了まで待機 (ページリロードが発生)
      await page.waitForLoadState('networkidle');
    }
  }
  
  // 3. エクスポートボタンの表示確認
  const exportButton = page.locator('#export-wallet-btn');
  await expect(exportButton).toBeVisible({ timeout: 10000 });
  
  return {
    exportButton,
    unregisterButton: page.locator('#unregister-wallet-btn')
  };
}

/**
 * UID作成済み・ウォレット未登録状態に遷移するヘルパー関数
 * @param {Page} page - Playwrightのpageオブジェクト
 * @returns {Promise<Locator>} ウォレット登録ボタン
 */
async function ensureWalletUnregistered(page) {
  await page.goto('/app');
  
  // 1. UID作成の確認と実行
  const uidButton = page.locator('#uid-button button');
  await expect(uidButton).toBeVisible();
  
  const uidButtonText = await uidButton.textContent();
  if (uidButtonText?.includes('UID作成')) {
    await uidButton.click();
    await page.waitForLoadState('networkidle');
  }
  
  // 2. ウォレット登録解除（必要な場合）
  const unregisterButton = page.locator('#unregister-wallet-btn');
  if (await unregisterButton.isVisible()) {
    await unregisterButton.click();
    const dialog = page.getByRole('dialog', { name: '確認' }).filter({
      hasText: 'ウォレットの登録を解除しますか？'
    });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '確認' }).click();
    await expect(dialog).toBeHidden();
    await page.waitForLoadState('networkidle');
  }
  
  // 3. ウォレット登録ボタンの表示確認
  const registerButton = page.locator('#wallet-button button');
  await expect(registerButton).toBeVisible();
  await expect(registerButton).toContainText('ウォレット登録');
  
  return registerButton;
}

/**
 * UID作成済み状態に遷移するヘルパー関数
 * @param {Page} page - Playwrightのpageオブジェクト
 * @returns {Promise<void>}
 */
async function ensureUidCreated(page) {
  await page.goto('/app');
  
  // UID作成の確認と実行
  const uidButton = page.locator('#uid-button button');
  await expect(uidButton).toBeVisible();
  
  const uidButtonText = await uidButton.textContent();
  if (uidButtonText?.includes('UID作成')) {
    await uidButton.click();
    await page.waitForLoadState('networkidle');
  }
  
  // UID作成完了の確認
  const finalButton = page.locator('#uid-button button');
  const finalButtonText = await finalButton.textContent();
  
  if (finalButtonText?.includes('UID削除')) {
    // UID作成済み状態
  } else {
    throw new Error(`ensureUidCreated: UID作成済み状態の作成に失敗しました。現在の状態: ${finalButtonText}`);
  }
}

/**
 * UID未作成状態に遷移するヘルパー関数
 * @param {Page} page - Playwrightのpageオブジェクト
 * @returns {Promise<Locator>} UID作成ボタン
 */
async function ensureUidNotCreated(page) {
  await page.goto('/app');
  
  // UID削除の確認と実行（必要な場合）
  const uidButton = page.locator('#uid-button button');
  await expect(uidButton).toBeVisible();
  
  const uidButtonText = await uidButton.textContent();
  if (uidButtonText?.includes('UID削除')) {
    await uidButton.click();
    const dialog = page.getByRole('dialog', { name: '確認' }).filter({
      hasText: 'UIDを削除しますか？この操作は取り消せません。'
    });
    await expect(dialog).toBeVisible({ timeout: 5000 });
    await expect(dialog.locator('.modal-body')).toContainText('UIDを削除しますか？この操作は取り消せません。');
    await dialog.getByRole('button', { name: '確認' }).click();
    await expect(dialog).toBeHidden();
    
    // ページリロードを待機
    await page.waitForLoadState('networkidle');
  }
  
  // ページリロード後にボタンを再取得してUID作成ボタンが表示されるまで待機
  const newUidButton = page.locator('#uid-button button');
  await expect(newUidButton).toBeVisible({ timeout: 15000 });
  await expect(newUidButton).toContainText('UID作成', { timeout: 15000 });
  
  // 実際の状態を確認
  const finalButtonText = await newUidButton.textContent();
  
  if (finalButtonText?.includes('UID作成')) {
    return newUidButton;
  } else {
    // UID未作成状態を作れなかった場合は明確にエラーで終了
    throw new Error(`ensureUidNotCreated: UID未作成状態の作成に失敗しました。現在の状態: ${finalButtonText}`);
  }
}

/**
 * セッションモックを設定するヘルパー関数
 * @param {BrowserContext} context - Playwrightのcontextオブジェクト
 */
async function setupMockSession(context) {
  // テスト開始時にセッション初期化エンドポイントを呼び出し
  const page = await context.newPage();
  try {
    const response = await page.request.post('/test/setup-session');
    expect(response.ok()).toBe(true);
  } finally {
    await page.close();
  }
}

async function getLocalWalletRecord(page, uid) {
  return await page.evaluate((value) => {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      const record = localStorage.getItem(key);
      try {
        if (JSON.parse(record)?.uid === value) return record;
      } catch {
        // Ignore unrelated localStorage entries.
      }
    }
    return null;
  }, uid);
}

async function openWalletWithOIDC(page) {
  const popupPromise = page.context().waitForEvent('page');
  await page.click('#test-open-wallet');
  const popup = await popupPromise;
  const closePromise = popup.waitForEvent('close');
  try {
    await popup.locator('#oidc').waitFor({ state: 'visible', timeout: 5000 });
    await popup.locator('#oidc').click();
    await Promise.race([
      closePromise,
      popup.locator('#oidc').waitFor({ state: 'visible', timeout: 10000 }),
    ]);
    if (!popup.isClosed()) {
      await expect(popup.locator('#screen-title')).not.toHaveText('パスキーを設定');
      await expect(popup.locator('#oidc')).toHaveText('あとで');
      await popup.locator('#oidc').click();
      await closePromise;
    }
  } catch (error) {
    if (!popup.isClosed()) throw error;
  }
}

/**
 * iframe-clientテスト用の初期状態を作成するヘルパー関数
 * @param {Page} page - Playwrightのpageオブジェクト
 * @returns {Promise<void>}
 */
async function prepareIframeClientTest(page) {
  await page.goto('/test-iframe-client');
  
  // iframe-clientの初期化完了を待機
  await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
  
  // 基本的な接続テストでiframe通信が動作することを確認
  await page.click('#test-is-logged-in');
  await expect(page.locator('#basic-results')).toContainText('is_logged_in: true');
}

/**
 * iframe-clientテスト用のウォレットオープン済み状態を作成するヘルパー関数
 * UIDを作成してからwallet.open()を実行する
 * @param {Page} page - Playwrightのpageオブジェクト
 * @returns {Promise<{success: boolean, errorMessage?: string}>}
 */
async function prepareWalletOpenState(page) {
  // まず基本状態を準備
  await prepareIframeClientTest(page);
  
  // UID作成のために'/app'ページに移動してUID作成を実行
  // （iframe-clientテストページではUID作成機能がないため）
  await page.goto('/app');
  
  // UID作成ボタンをクリック
  const uidButton = page.locator('#uid-button button');
  await expect(uidButton).toBeVisible();
  
  const uidButtonText = await uidButton.textContent();
  if (uidButtonText?.includes('UID作成')) {
    await uidButton.click();
    // UID作成完了まで待機 (ページリロードが発生)
    await page.waitForLoadState('networkidle');
  }
  
  // ウォレット登録も実行
  const walletButton = page.locator('#wallet-button button');
  if (await walletButton.isVisible()) {
    const walletButtonText = await walletButton.textContent();
    if (walletButtonText?.includes('ウォレット登録')) {
      await walletButton.click();
      // ウォレット登録完了まで待機 (ページリロードが発生)
      await page.waitForLoadState('networkidle');
    }
  }
  
  // iframe-clientテストページに戻る
  await page.goto('/test-iframe-client');
  await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
  
  // wallet.open()を実行
  await openWalletWithOIDC(page);
  
  // wallet.open()の結果を確認
  const walletResults = page.locator('#wallet-results');
  await expect(walletResults).toContainText('ウォレットオープン', { timeout: 15000 });
  
  const resultText = await walletResults.textContent();
  if (resultText.includes('ウォレットオープン成功')) {
    return { success: true };
  } else if (resultText.includes('エラー:')) {
    const errorMatch = resultText.match(/エラー: (.+?)(?:\[|$)/);
    return { success: false, errorMessage: errorMatch ? errorMatch[1] : 'Unknown error' };
  } else {
    return { success: false, errorMessage: 'Unexpected wallet open result' };
  }
}

module.exports = {
  ensureWalletRegistered,
  ensureWalletUnregistered,
  ensureUidCreated,
  ensureUidNotCreated,
  setupMockSession,
  getLocalWalletRecord,
  openWalletWithOIDC,
  prepareIframeClientTest,
  prepareWalletOpenState
};