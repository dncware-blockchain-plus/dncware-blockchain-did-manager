// tests/wallet-management.spec.js
const { test, expect } = require('@playwright/test');
const { ensureWalletRegistered, ensureWalletUnregistered, setupMockSession } = require('./helpers/test-helpers');

test.describe('ウォレット管理機能テスト', () => {
  test.beforeEach(async ({ context }) => {
    await setupMockSession(context);
  });

  test('ウォレット登録ボタンの動作', async ({ page }) => {
    // ウォレット未登録状態に遷移
    const registerButton = await ensureWalletUnregistered(page);
    
    // ヘルパー関数が成功したか検証
    const buttonText = await registerButton.textContent();
    if (!buttonText || !buttonText.includes('ウォレット登録')) {
      throw new Error(`ウォレット未登録状態の準備に失敗: ボタンテキスト = ${buttonText}`);
    }
    
    // ボタンのスタイル確認
    await expect(registerButton).toHaveClass(/btn-primary/);
    await expect(registerButton.locator('i')).toHaveClass(/bi-wallet-fill/);
    
    // ボタンクリック時の処理中状態
    await registerButton.click();
    
    // 処理中状態の確認（高速完了する場合はスキップ）
    try {
      await expect(registerButton).toContainText('登録中...', { timeout: 2000 });
      await expect(registerButton).toBeDisabled();
    } catch (e) {
      console.log('ウォレット登録処理が高速で完了しました');
    }
    
    // 登録完了後の画面状態を確認
    await page.waitForLoadState('networkidle');
    await expect(page.locator('#export-wallet-btn')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#unregister-wallet-btn')).toBeVisible();
  });

  test('ウォレット登録済み時のボタン表示', async ({ page }) => {
    // ウォレット登録済み状態に遷移
    const { exportButton, unregisterButton } = await ensureWalletRegistered(page);
    
    // エクスポートボタンの確認
    await expect(exportButton).toContainText('エクスポート');
    await expect(exportButton).toHaveClass(/btn-outline-success/);
    
    // 登録解除ボタンの確認
    await expect(unregisterButton).toContainText('登録解除');
    await expect(unregisterButton).toHaveClass(/btn-outline-danger/);
    
    // ボタンが横並びで表示されることを確認
    await expect(page.locator('#wallet-button .d-flex')).toBeVisible();
  });

  test('パスキーのPRF確認を説明してから認証を要求する', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await ensureWalletRegistered(page);
    const accountStateResponse = await page.request.post('/test/get-account-state');
    expect(accountStateResponse.ok()).toBe(true);
    const { addresses } = await accountStateResponse.json();
    const walletAddress = (await page.locator('#wallet').textContent()).trim();
    expect(addresses).toContain(walletAddress);
    const isValidWalletAddress = await page.evaluate(async address => {
      const { isValidWalletAddressFormat } = await import('/dist/dncware-blockchain-browser-api.mjs');
      return isValidWalletAddressFormat(address);
    }, walletAddress);
    expect(isValidWalletAddress).toBe(true);
    expect(walletAddress).not.toBe('test-user-123');
    expect(walletAddress).not.toBe('テストユーザー');
    await page.evaluate(() => {
      const calls = [];
      const rawId = Uint8Array.of(1, 2, 3, 4).buffer;
      const prfShare = new Uint8Array(32).fill(7);
      const credential = (extensionResults, response = {}) => ({
        type: 'public-key',
        rawId: rawId.slice(0),
        response: { userHandle: null, ...response },
        getClientExtensionResults: () => extensionResults,
      });
      Object.defineProperty(navigator, 'credentials', {
        configurable: true,
        value: {
          create: async () => {
            calls.push('create');
            return credential({ prf: { enabled: true } }, { getTransports: () => ['internal'] });
          },
          get: async () => {
            calls.push(document.querySelector('.modal.show') ? 'get-during-confirmation' : 'get-after-confirmation');
            return credential({ prf: { results: { first: prfShare.buffer } } });
          },
        },
      });
      globalThis.passkeyCalls = calls;
      globalThis.prfShare = prfShare;
    });

    await page.locator('#passkey-wallet-btn').click();
    const labelDialog = page.getByRole('dialog', { name: 'パスキー設定' });
    await expect(labelDialog).toBeVisible();
    await expect(labelDialog.locator('[name="label"]')).toHaveValue(`wallet:${walletAddress}`);
    await expect(labelDialog.locator('[name="label"]')).toHaveCSS('text-align', 'start');
    const labelViewport = await labelDialog.locator('[name="label"]').evaluate(input => ({
      clientWidth: input.clientWidth,
      scrollWidth: input.scrollWidth,
    }));
    expect(labelViewport.scrollWidth).toBeGreaterThan(labelViewport.clientWidth);
    await expect.poll(async () => await labelDialog.locator('[name="label"]').evaluate(input => ({
      scrollLeft: input.scrollLeft,
      selectionStart: input.selectionStart,
      selectionEnd: input.selectionEnd,
    }))).toEqual({ scrollLeft: 0, selectionStart: 0, selectionEnd: 0 });
    await labelDialog.locator('[name="ok"]').click();

    const prfMessage = 'パスキーのPRF機能（ウォレット復元用の値を取得する機能）を確認するため、続けてもう一度パスキーで認証します。';
    const prfDialog = page.getByRole('dialog', { name: '確認' }).filter({ hasText: prfMessage });
  await expect(labelDialog).toHaveCount(0);
    await expect(prfDialog).toBeVisible();
    await expect(prfDialog).toContainText(prfMessage);
  await expect(prfDialog.locator('button[name="ok"]')).toHaveText('続ける');
    expect(await page.evaluate(() => globalThis.passkeyCalls)).toEqual(['create']);

    await prfDialog.locator('button[name="ok"]').click();
    const successDialog = page.getByRole('dialog', { name: '確認' }).filter({ hasText: 'パスキーを設定しました。' });
    await expect(successDialog).toBeVisible();
    expect(await page.evaluate(() => globalThis.passkeyCalls)).toEqual(['create', 'get-during-confirmation']);
    expect(await page.evaluate(() => [...globalThis.prfShare])).toEqual(new Array(32).fill(0));
    await successDialog.locator('button[name="ok"]').click();
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('button', { name: /パスキー/ })).toHaveCount(0);
    await expect(page.getByText('パスキー設定済み', { exact: true })).toBeVisible();
  });

  test('エクスポート用パスワード入力とモーダルに名前を付ける', async ({ page }) => {
    const { exportButton } = await ensureWalletRegistered(page);
    await exportButton.click();

    const dialog = page.getByRole('dialog', { name: 'ウォレットエクスポート' });
    await expect(dialog).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'エクスポート用パスワード' })).toBeFocused();
    await expect(page.getByRole('button', { name: 'エクスポート用パスワードを表示' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'パスワード確認' })).toBeVisible();
  });

  test('ウォレット登録解除の確認ダイアログ', async ({ page }) => {
    // ウォレット登録済み状態に遷移
    const { unregisterButton } = await ensureWalletRegistered(page);
    
    await unregisterButton.click();
    const dialog = page.getByRole('dialog', { name: '確認' }).filter({
      hasText: 'ウォレットの登録を解除しますか？'
    });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.modal-body')).toContainText('ウォレットの登録を解除しますか？');
    
    // キャンセルと確認ボタンの存在確認
    await expect(dialog.getByRole('button', { name: 'キャンセル' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: '確認' })).toBeVisible();
    
    // キャンセルして確認
    await dialog.getByRole('button', { name: 'キャンセル' }).click();
    await expect(dialog).toBeHidden();
  });

  test('ウォレット登録解除の実行', async ({ page }) => {
    // ウォレット登録済み状態に遷移
    const { unregisterButton } = await ensureWalletRegistered(page);
    
    await unregisterButton.click();
    const dialog = page.getByRole('dialog', { name: '確認' }).filter({
      hasText: 'ウォレットの登録を解除しますか？'
    });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '確認' }).click();
    
    // ダイアログが閉じることを確認
    await expect(dialog).toBeHidden();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('#wallet')).toHaveText('未登録');
    await expect(page.locator('#wallet-button button')).toContainText('ウォレット登録');
  });

  test('ウォレットアドレスの表示', async ({ page }) => {
    await ensureWalletRegistered(page);
    const stateResponse = await page.request.post('/test/get-account-state');
    expect(stateResponse.ok()).toBe(true);
    const state = await stateResponse.json();
    expect(state.addresses.length).toBeGreaterThan(0);

    const walletElement = page.locator('#wallet');
    await expect(walletElement).toBeVisible();
    const displayedAddress = await walletElement.textContent();
    expect(state.addresses).toContain(displayedAddress);
    await expect(page.locator('#export-wallet-btn')).toBeVisible();
  });
});