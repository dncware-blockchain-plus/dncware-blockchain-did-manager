// tests/error-handling.spec.js
const { test, expect } = require('@playwright/test');
const { 
  ensureUidNotCreated, 
  ensureUidCreated, 
  ensureWalletRegistered, 
  setupMockSession 
} = require('./helpers/test-helpers');

test.describe('エラーハンドリングテスト', () => {
  test.beforeEach(async ({ context }) => {
    await setupMockSession(context);
  });

  test('セッション切れを説明してからログイン画面へ移動する', async ({ page }) => {
    await page.route('/get-userinfo', route => route.fulfill({ status: 401 }));

    await page.goto('/app');

    const dialog = page.getByRole('dialog', { name: '確認' }).filter({
      hasText: 'セッションの有効期限が切れました。ログイン画面に移動します。'
    });
    await expect(dialog).toBeVisible();
    await Promise.all([
      page.waitForURL('**/app-login'),
      dialog.getByRole('button', { name: '確認' }).click(),
    ]);

    await expect(page.locator('#login-options')).toBeVisible();
  });

  test('UID作成の開始時に期限切れを検知し更新APIを呼ばない', async ({ page }) => {
    await page.request.post('/test/reset-account', { data: { uid_state: 'null' } });
    await page.goto('/app');
    const createButton = page.locator('#uid-button button');
    await expect(createButton).toHaveText('UID作成');

    var createUidRequested = false;
  await page.route('/oidc/is-logged-in', route => route.fulfill({ json: { logged_in: false } }));
    await page.route('/create-uid', route => {
      createUidRequested = true;
      route.fulfill({ status: 204 });
    });

    await createButton.click();
    const dialog = page.getByRole('dialog', { name: '確認' }).filter({
      hasText: 'セッションの有効期限が切れました。ログイン画面に移動します。'
    });
    await expect(dialog).toBeVisible();
    expect(createUidRequested).toBe(false);
    await expect(createButton).toHaveText('UID作成');
    await expect(createButton).toBeEnabled();
  });

  test('UID削除の確定時に期限切れを再確認し更新APIを呼ばない', async ({ page }) => {
    await ensureUidCreated(page);
    const deleteButton = page.locator('#uid-button button');
    await expect(deleteButton).toHaveText('UID削除');

    var sessionChecks = 0;
    var deleteUidRequested = false;
    await page.route('/oidc/is-logged-in', route => {
      sessionChecks += 1;
      route.fulfill({ json: { logged_in: sessionChecks === 1 } });
    });
    await page.route('/delete-uid', route => {
      deleteUidRequested = true;
      route.fulfill({ status: 204 });
    });

    await deleteButton.click();
    const deleteDialog = page.getByRole('dialog', { name: '確認' }).filter({
      hasText: 'UIDを削除しますか？この操作は取り消せません。'
    });
    await expect(deleteDialog).toBeVisible();
    await deleteDialog.getByRole('button', { name: '確認' }).click();

    const expiryDialog = page.getByRole('dialog', { name: '確認' }).filter({
      hasText: 'セッションの有効期限が切れました。ログイン画面に移動します。'
    });
    await expect(expiryDialog).toBeVisible();
    expect(sessionChecks).toBe(2);
    expect(deleteUidRequested).toBe(false);
  });

  test('API呼び出し失敗時のエラー表示', async ({ page }) => {
    // API呼び出しを500エラーで失敗させる（フォールバックを回避）
    await page.route('/create-uid', route => {
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Internal Server Error' })
      });
    });
    
    // ヘルパー関数でUID未作成状態を確実に設定
    const createButton = await ensureUidNotCreated(page);
    
    await createButton.click();
    const errorDialog = page.getByRole('dialog', { name: '確認' }).filter({
      hasText: 'UIDの作成に失敗しました'
    });
    await expect(errorDialog).toBeVisible({ timeout: 10000 });
    await expect(errorDialog.locator('.modal-body')).toContainText('UIDの作成に失敗しました');
    
    // エラーダイアログを閉じる
    await errorDialog.getByRole('button', { name: '確認' }).click();
    await expect(errorDialog).toBeHidden();
    
    // ボタンが元の状態に戻ることを確認
    await expect(createButton).toContainText('UID作成');
    await expect(createButton).not.toBeDisabled();
  });

  test('ウォレット登録失敗時のエラー処理', async ({ page }) => {
    // ウォレット登録APIを500エラーで失敗させる（フォールバックを回避）
    await page.route('/wallet/register', route => {
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Internal Server Error' })
      });
    });
    
    // ヘルパー関数でUID作成済み・ウォレット未登録状態を設定
    await ensureUidCreated(page);
    
    // ウォレット登録ボタンが適切な状態であることを確認
    const registerButton = page.locator('#wallet-button button');
    await expect(registerButton).toBeVisible();
    await expect(registerButton).toContainText('ウォレット登録');
    
    await registerButton.click();
    const errorDialog = page.getByRole('dialog', { name: '確認' }).filter({
      hasText: 'ウォレットの登録に失敗しました'
    });
    await expect(errorDialog).toBeVisible({ timeout: 10000 });
    await expect(errorDialog.locator('.modal-body')).toContainText('ウォレットの登録に失敗しました');
    
    // エラーダイアログを閉じる
    await errorDialog.getByRole('button', { name: '確認' }).click();
    await expect(errorDialog).toBeHidden();
    
    // ボタンが元の状態に戻ることを確認
    await expect(registerButton).toContainText('ウォレット登録');
    await expect(registerButton).not.toBeDisabled();
  });

  test('ダイアログの重複が発生しないことを確認', async ({ page }) => {
    // ヘルパー関数でウォレット登録済み状態を確実に設定
    const { exportButton } = await ensureWalletRegistered(page);
    
    // エクスポートダイアログを開く
    await exportButton.click();
    const exportDialog = page.getByRole('dialog', { name: 'ウォレットエクスポート' });
    await expect(exportDialog).toBeVisible();
    
    // パスワードを入力してエクスポート実行
    await exportDialog.locator('input[type="password"]').first().fill('test123');
    await exportDialog.locator('input[type="password"]').last().fill('test123');
    await exportDialog.locator('button[name="export"]').click();
    
    // 最初のダイアログが閉じることを確認
    await expect(exportDialog).toBeHidden();
    
    // 成功ダイアログが単独で表示されることを確認
    const completeDialog = page.getByRole('dialog', { name: '確認' }).filter({ hasText: 'ウォレットのエクスポートが完了しました' });
    await expect(completeDialog).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    
    // ダイアログの内容も確認
    await expect(completeDialog.locator('.modal-body')).toContainText('ウォレットのエクスポートが完了しました');
  });


});