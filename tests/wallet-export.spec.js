// tests/wallet-export.spec.js
const { test, expect } = require('@playwright/test');
const { ensureWalletRegistered, setupMockSession } = require('./helpers/test-helpers');
const { validateWalletExport } = require('./helpers/wallet-import-helper');

function exportDialog(page) {
  return page.getByRole('dialog', { name: 'ウォレットエクスポート' });
}

function exportCompleteDialog(page) {
  return page.getByRole('dialog', { name: '確認' }).filter({ hasText: 'ウォレットのエクスポートが完了しました' });
}

test.describe('ウォレットエクスポート機能テスト', () => {
  test.beforeEach(async ({ context }) => {
    await setupMockSession(context);
  });

  test('ウォレットエクスポートボタンが表示される', async ({ page }) => {
    // 初期状態を統一してエクスポートボタンを取得
    const { exportButton } = await ensureWalletRegistered(page);
    
    // エクスポートボタンの内容確認
    await expect(exportButton).toContainText('エクスポート');
    await expect(exportButton).toHaveClass(/btn-outline-success/);
    await expect(exportButton.locator('i')).toHaveClass(/bi-download/);
  });

  test('エクスポートダイアログが正しく表示される', async ({ page }) => {
    // 初期状態を統一してエクスポートボタンを取得
    const { exportButton } = await ensureWalletRegistered(page);
    
    await exportButton.click();
      
      // エクスポートダイアログが表示されることを確認
      const dialog = exportDialog(page);
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.modal-title')).toContainText('ウォレットエクスポート');
      
      // 情報メッセージの確認
      await expect(dialog.locator('.alert-info')).toContainText('ウォレットを暗号化してファイルにエクスポートします');
      
      // パスワード入力フィールドの確認
      const passwordInput = dialog.locator('input[type="password"]').first();
      const confirmInput = dialog.locator('input[type="password"]').last();
      await expect(passwordInput).toBeVisible();
      await expect(confirmInput).toBeVisible();
      
      // 目のアイコン（パスワード表示切替）の確認
      await expect(dialog.locator('.bi-eye-slash-fill')).toHaveCount(2);
      
      // ボタンの確認
      await expect(dialog.locator('button[name="cancel"]')).toContainText('キャンセル');
      await expect(dialog.locator('button[name="export"]')).toContainText('エクスポート');
  });

  test('パスワード表示切替機能', async ({ page }) => {
    // 初期状態を統一してエクスポートボタンを取得
    const { exportButton } = await ensureWalletRegistered(page);
    
    await exportButton.click();
      
      // パスワード入力欄をtype属性に依存しない方法で取得
      const passwordInput = page.locator('.form-control').first();
      const eyeIcon = page.locator('.input-group-text .bi-eye-slash-fill').first();
      
      // 初期状態でパスワードタイプを確認
      await expect(passwordInput).toHaveAttribute('type', 'password');
      
      // 目のアイコンをクリック（クリック可能になるまで待機）
      await expect(eyeIcon).toBeVisible();
      await eyeIcon.click();
      
      // テキストタイプに変更されることを確認
      await expect(passwordInput).toHaveAttribute('type', 'text');
      await expect(page.locator('.bi-eye-fill').first()).toBeVisible();
      
      // 再度クリックして元に戻す
      await page.locator('.bi-eye-fill').first().click();
      await expect(passwordInput).toHaveAttribute('type', 'password');
  });

  test('パスワード検証機能', async ({ page }) => {
    // 初期状態を統一してエクスポートボタンを取得
    const { exportButton } = await ensureWalletRegistered(page);
    
    await exportButton.click();
      
      const passwordInput = page.locator('input[type="password"]').first();
      const confirmInput = page.locator('input[type="password"]').last();
      const exportBtn = page.locator('button[name="export"]');
      
      // 空のパスワードでエクスポート実行
      await exportBtn.click();
      await expect(passwordInput).toHaveClass(/is-invalid/);
      
      // 異なるパスワードを入力
      await passwordInput.fill('password123');
      await confirmInput.fill('password456');
      await exportBtn.click();
      await expect(confirmInput).toHaveClass(/is-invalid/);
      
      // 同じパスワードを入力
      await passwordInput.fill('password123');
      await confirmInput.fill('password123');
      await exportBtn.click();
      
      // 処理中状態の確認
      await expect(exportBtn).toContainText('処理中...');
      await expect(exportBtn).toBeDisabled();
  });

  test('エクスポート成功時のダイアログ表示', async ({ page }) => {
    // 初期状態を統一してエクスポートボタンを取得
    const { exportButton } = await ensureWalletRegistered(page);
    
    await exportButton.click();
      
      // 正しいパスワードを入力
      await page.locator('input[type="password"]').first().fill('test123');
      await page.locator('input[type="password"]').last().fill('test123');
      
      // ダウンロード待機の設定
      const downloadPromise = page.waitForEvent('download');
      
      // エクスポート実行
      await page.locator('button[name="export"]').click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toMatch(/^dncware-wallet-.+\.json$/);
      
      // エクスポートダイアログが閉じることを確認
      await expect(exportDialog(page)).toBeHidden();
      
      // 成功メッセージダイアログが表示されることを確認
      const completeDialog = exportCompleteDialog(page);
      await expect(completeDialog).toBeVisible({ timeout: 2000 });
      await expect(completeDialog.locator('.modal-body')).toContainText('ウォレットのエクスポートが完了しました');
  });

  test('キャンセル機能', async ({ page }) => {
    // 初期状態を統一してエクスポートボタンを取得
    const { exportButton } = await ensureWalletRegistered(page);
    
    await exportButton.click();
      
      // ダイアログが表示されることを確認
      const dialog = exportDialog(page);
      await expect(dialog).toBeVisible();
      
      // キャンセルボタンをクリック
      await dialog.locator('button[name="cancel"]').click();
      
      // ダイアログが閉じることを確認
      await expect(dialog).not.toBeVisible();
  });

  test('エクスポートしたウォレットファイルの読み込み検証', async ({ page }) => {
    await ensureWalletRegistered(page);
    const walletAddress = (await page.locator('#wallet').textContent()).trim();
    expect(walletAddress).not.toBe('未登録');
    
    const accountResponse = await page.request.post('/get-account');
    expect(accountResponse.ok()).toBe(true);
    const account = await accountResponse.json();
    const testPassword = 'test-export-password-123';
    const walletFileContent = await exportWalletFile(page, testPassword);
    const walletData = JSON.parse(walletFileContent);
    expect(walletData.version).toBe('3.0');
    expect(walletData.name).toBe(account.did);
    expect(walletData.encrypted).toEqual(expect.any(String));
    expect(walletData.salt).toEqual(expect.any(String));

    const validationResult = await validateWalletExport(walletFileContent, testPassword, { address: walletAddress });
    expect(validationResult.isValidFormat).toBe(true);
    expect(validationResult.hasEncryption).toBe(true);
    expect(validationResult.hasSalt).toBe(true);
    expect(validationResult.canUnlock).toBe(true);
    expect(validationResult.unlockedWallet.address).toBe(walletAddress);
    expect(validationResult.errors).toHaveLength(0);
  });

  test('不正なパスワードでの読み込みエラー', async ({ page }) => {
    await ensureWalletRegistered(page);
    const walletFileContent = await exportWalletFile(page, 'test-export-password-123');
    const validationResult = await validateWalletExport(walletFileContent, 'wrong-password');
    expect(validationResult.isValidFormat).toBe(true);
    expect(validationResult.canUnlock).toBe(false);
    expect(validationResult.errors.some(error => error.startsWith('Unlock failed:'))).toBe(true);
  });
});

async function exportWalletFile(page, password) {
  await page.locator('#export-wallet-btn').click();
  const dialog = exportDialog(page);
  await dialog.locator('input[type="password"]').first().fill(password);
  await dialog.locator('input[type="password"]').last().fill(password);
  const downloadPromise = page.waitForEvent('download');
  await dialog.locator('button[name="export"]').click();
  const download = await downloadPromise;
  await expect(dialog).toBeHidden();
  const completeDialog = exportCompleteDialog(page);
  await expect(completeDialog).toBeVisible({ timeout: 3000 });
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const walletFileContent = Buffer.concat(chunks).toString('utf8');
  await completeDialog.locator('button[name="ok"]').click();
  return walletFileContent;
}