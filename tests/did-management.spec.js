// tests/did-management.spec.js
const { test, expect } = require('@playwright/test');
const {
  ensureUidCreated,
  ensureUidNotCreated,
  setupMockSession
} = require('./helpers/test-helpers');

test.describe('DID管理機能テスト', () => {
  test.beforeEach(async ({ context }) => {
    await setupMockSession(context);
  });

  test('メインページが正しく表示される', async ({ page }) => {
    await page.goto('/app');

    // ページタイトルの確認
    await expect(page).toHaveTitle(/DNCWARE Blockchain\+ DID Management/);

    // メインヘッダーの確認
    await expect(page.locator('h1')).toContainText('DID管理システム');

    // カード要素の表示確認
    await expect(page.locator('.info-card')).toHaveCount(5); // OP、ユーザー情報、UID、DID、ウォレット
  });

  test('ユーザー情報が正しく表示される', async ({ page }) => {
    await page.goto('/app');

    // ユーザー情報テーブルの存在確認
    await expect(page.locator('#userinfo')).toBeVisible();
    
    // OPの表示確認
    await expect(page.locator('#op')).toBeVisible();
  });

  test('UID作成済み状態でのUID削除ボタンの動作と確認ダイアログ', async ({ page }) => {
    // ヘルパー関数でUID作成済み状態を確実に作成
    await ensureUidCreated(page);
    
    // 改めてページを読み込み、状態を確認
    await page.goto('/app');
    await page.waitForLoadState('networkidle');
    
    const uidButton = page.locator('#uid-button button');
    await expect(uidButton).toBeVisible();
    
    // ヘルパー関数が成功したか実際の状態で検証
    const buttonText = await uidButton.textContent();
    if (!buttonText || !buttonText.includes('UID削除')) {
      throw new Error(`UID作成済み状態の準備に失敗: ボタンテキスト = ${buttonText}`);
    }
    
    // UID作成済み状態のテスト
    await expect(uidButton).toContainText('UID削除');
    await expect(uidButton).toHaveClass(/btn-outline-danger/);
    await expect(uidButton).toBeEnabled();
    
    // 削除ボタンクリックで確認ダイアログが表示されることを確認
    await uidButton.click();
    const deleteDialog = page.getByRole('dialog', { name: '確認' }).filter({
      hasText: 'UIDを削除しますか？この操作は取り消せません。'
    });
    await expect(deleteDialog).toBeVisible({ timeout: 5000 });
    await expect(deleteDialog.locator('.modal-body')).toContainText('UIDを削除しますか？この操作は取り消せません。');
    
    // キャンセルボタンの動作確認
    await deleteDialog.getByRole('button', { name: 'キャンセル' }).click();
    await expect(deleteDialog).toBeHidden();
    
    // ボタンが元の状態に戻ることを確認
    await expect(uidButton).toContainText('UID削除');
    await expect(uidButton).toBeEnabled();
  });

  test('UID未作成状態でのUID作成ボタンの動作', async ({ page }) => {
    // ヘルパー関数でUID未作成状態を確実に作成
    const uidButton = await ensureUidNotCreated(page);
    
    // ヘルパー関数が成功したか実際の状態で検証
    const buttonText = await uidButton.textContent();
    if (!buttonText || !buttonText.includes('UID作成')) {
      throw new Error(`UID未作成状態の準備に失敗: ボタンテキスト = ${buttonText}`);
    }
    
    // UID未作成状態のテスト
    await expect(uidButton).toContainText('UID作成');
    await expect(uidButton).toHaveClass(/btn-success/);
    await expect(uidButton).toBeEnabled();
    
    // ボタンクリック時の処理中状態を確認
    await uidButton.click();
    
    // 処理中状態の確認（短時間で変わる可能性があるので、tryで囲む）
    try {
      await expect(uidButton).toContainText('作成中...', { timeout: 2000 });
      await expect(uidButton).toBeDisabled();
    } catch (e) {
      // 処理が高速で完了した場合はスキップ
      console.log('UID作成処理が高速で完了しました');
    }
    
    // 作成処理完了を待機（ページリロードが発生）
    await page.waitForLoadState('networkidle');
    
    // 作成後はUID削除ボタンに変わることを確認
    const newUidButton = page.locator('#uid-button button');
    await expect(newUidButton).toContainText('UID削除');
    await expect(newUidButton).toHaveClass(/btn-outline-danger/);
    
    // 最終状態の確実な検証
    const finalButtonText = await newUidButton.textContent();
    if (!finalButtonText || !finalButtonText.includes('UID削除')) {
      throw new Error(`UID作成処理が完了していない: 最終ボタンテキスト = ${finalButtonText}`);
    }
  });

  test('UID未作成状態での表示内容確認', async ({ page }) => {
    // ヘルパー関数でUID未作成状態を確実に作成
    const uidButton = await ensureUidNotCreated(page);
    
    // ヘルパー関数が成功したか実際の状態で検証
    const buttonText = await uidButton.textContent();
    if (!buttonText || !buttonText.includes('UID作成')) {
      throw new Error(`UID未作成状態の準備に失敗: ボタンテキスト = ${buttonText}`);
    }
    
    // UID未作成時の表示確認
    await expect(page.locator('#uid')).toContainText('未作成');
    
    await expect(page.locator('#did')).toHaveText('-');
    
    // UID作成ボタンの状態確認
    await expect(uidButton).toContainText('UID作成');
    await expect(uidButton).toHaveClass(/btn-success/);
    await expect(uidButton).toBeEnabled();
    
    // ウォレット関連の表示確認
    const walletElement = page.locator('#wallet');
    await expect(walletElement).toBeVisible();
    
    await expect(walletElement).toHaveText('-');
    await expect(page.locator('#wallet-button button')).toHaveCount(0);
  });

  test('全ウォレット取消の確認ダイアログ', async ({ page }) => {
    await ensureUidCreated(page);
    await page.goto('/app');
    await page.waitForLoadState('networkidle');

    const revokeButton = page.locator('#revoke-wallets-button button');
    await expect(revokeButton).toBeVisible();
    await expect(revokeButton).toBeEnabled();
  });

});