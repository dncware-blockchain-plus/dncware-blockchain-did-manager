// tests/ui-responsive.spec.js
const { test, expect } = require('@playwright/test');
const { getIdpCount } = require('./helpers/settings-helper');
const { ensureWalletRegistered, setupMockSession } = require('./helpers/test-helpers');

test.describe('UI/UXレスポンシブテスト', () => {
  test.beforeEach(async ({ context }) => {
    await setupMockSession(context);
  });

  test('デスクトップ表示の確認', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/app');

    // メインコンテンツの表示確認
    await expect(page.locator('.container')).toBeVisible();
    await expect(page.locator('.info-card')).toHaveCount(5);

    // カードが適切に配置されることを確認
    const cards = page.locator('.info-card');
    for (let i = 0; i < 5; i++) {
      await expect(cards.nth(i)).toBeVisible();
    }
  });

  test('タブレット表示の確認', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/app');
    
    // レスポンシブレイアウトの確認
    await expect(page.locator('.container')).toBeVisible();
    await expect(page.locator('.info-card')).toHaveCount(5);
    
    // Bootstrap のgrid システムが機能することを確認
    const row = page.locator('.row').first();
    await expect(row).toBeVisible();
  });

  test('モバイル表示の確認', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await ensureWalletRegistered(page);

    await expect(page.locator('.container')).toBeVisible();
    const cards = page.locator('.info-card');
    await expect(cards).toHaveCount(5);
    const walletButtons = page.locator('#wallet-button .d-flex');
    await expect(walletButtons).toBeVisible();
    await expect(walletButtons).toHaveClass(/flex-wrap/);
  });

  test('Bootstrap アイコンの表示と機能確認', async ({ page }) => {
    await page.goto('/app');
    await page.waitForLoadState('networkidle');
    
    const requiredIcons = [
      '.bi-person-circle',
      '.bi-person-vcard',
      '.bi-person-badge',
      '.bi-wallet2',
    ];
    for (const selector of requiredIcons) {
      const iconElement = page.locator(selector);
      await expect(iconElement).toBeVisible();
      const parentElement = iconElement.locator('..');
      await expect(parentElement).toHaveClass(/icon-badge/);
    }
    
    // アイコンのスタイル確認（角丸バッジ内に適切に配置）
    const iconBadge = page.locator('.icon-badge').first();
    await expect(iconBadge).toBeVisible();
    
    const badgeStyles = await iconBadge.evaluate(el => getComputedStyle(el));
    if (badgeStyles.borderRadius !== '12px') {
      throw new Error(`icon-badgeの border-radius が期待値と異なります: 期待値=12px, 実際値=${badgeStyles.borderRadius}`);
    }
    if (badgeStyles.display !== 'flex') {
      throw new Error(`icon-badgeの display が期待値と異なります: 期待値=flex, 実際値=${badgeStyles.display}`);
    }
  });

  test('カラーテーマと単色見出しの確認', async ({ page }) => {
    await page.goto('/app');
    
    // CSSクラスが適切に適用されていることを確認
    await expect(page.locator('body')).toHaveCSS('background', /linear-gradient/);
    await expect(page.locator('body')).toHaveCSS('font-family', /Segoe UI/);
    
    // メインカードのスタイル確認
    const mainCard = page.locator('.main-card');
    await expect(mainCard).toBeVisible();
    await expect(mainCard).toHaveCSS('border-radius', '20px');
    await expect(mainCard).toHaveCSS('backdrop-filter', 'blur(10px)');
    
    // info-cardのスタイル確認
    const infoCard = page.locator('.info-card').first();
    await expect(infoCard).toHaveCSS('border-radius', '12px');
    
    // 見出しは高コントラストな単色で表示する
    const brandTitle = page.locator('.brand-title');
    await expect(brandTitle).toBeVisible();
    await expect(brandTitle).toHaveCSS('color', 'rgb(81, 69, 143)');
    await expect(brandTitle).toHaveCSS('background-image', 'none');
    
    // アイコンバッジの角丸確認
    const iconBadge = page.locator('.icon-badge').first();
    await expect(iconBadge).toHaveCSS('border-radius', '12px');
    await expect(iconBadge).toHaveCSS('display', 'flex');
    await expect(iconBadge).toHaveCSS('width', '50px');
    await expect(iconBadge).toHaveCSS('height', '50px');
  });

  test('操作ボタンのホバー効果を確認', async ({ page }) => {
    await page.goto('/app');
    
    const modernButton = page.locator('#logout-button .btn-modern');
    await expect(modernButton).toBeVisible();
    const buttonTransform = await modernButton.evaluate(element => getComputedStyle(element).transform);
    await modernButton.hover();
    await expect.poll(() => modernButton.evaluate(element => getComputedStyle(element).transform))
      .not.toBe(buttonTransform);
  });

  test('ログインページのレスポンシブ確認', async ({ page }) => {
    // settings.jsonからIDP数を取得
    const expectedIdpCount = getIdpCount();
    
    await page.goto('/app-login');
    
    // デスクトップ表示
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect(page.locator('.login-card')).toBeVisible();
    
    // モバイル表示
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(page.locator('.login-card')).toBeVisible();
    
    // ログインボタンが適切に表示されることを確認（動的な数）
    await page.waitForSelector('.login-btn', { timeout: 5000 });
    const loginButtons = page.locator('.login-btn');
    await expect(loginButtons).toHaveCount(expectedIdpCount);
  });

  test('モーダルダイアログのレスポンシブ確認', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    const { exportButton } = await ensureWalletRegistered(page);
    await exportButton.click();

    const dialog = page.getByRole('dialog', { name: 'ウォレットエクスポート' });
    const modalDialog = dialog.locator('.modal-dialog');
    await expect(dialog).toBeVisible();
    await expect(modalDialog).toBeVisible();

    await page.setViewportSize({ width: 375, height: 667 });
    await expect(modalDialog).toBeVisible();
    const modalBox = await modalDialog.boundingBox();
    expect(modalBox).not.toBeNull();
    expect(modalBox.x).toBeGreaterThanOrEqual(0);
    expect(modalBox.width).toBeLessThanOrEqual(375);
    expect(modalBox.x + modalBox.width).toBeLessThanOrEqual(375);

    await dialog.getByRole('button', { name: 'キャンセル' }).click();
    await expect(dialog).toBeHidden();
  });

  test('ユーザー情報表示の高さ制限とスクロール確認', async ({ page }) => {
    await page.goto('/app');
    await page.waitForLoadState('networkidle');
    
    // ユーザー情報コンテナの存在確認
    const userinfoContainer = page.locator('.userinfo-container');
    await expect(userinfoContainer).toBeVisible();
    
    // 最大高さ設定の確認
    await expect(userinfoContainer).toHaveCSS('max-height', '200px');
    await expect(userinfoContainer).toHaveCSS('overflow-y', 'auto');
    
    // スクロールバーのスタイル設定確認（Webkit用）
    const scrollbarStyles = await userinfoContainer.evaluate(el => {
      const styles = getComputedStyle(el);
      return {
        scrollbarWidth: styles.scrollbarWidth,
        overflowY: styles.overflowY
      };
    });
    
    expect(scrollbarStyles.overflowY).toBe('auto');
    
    // ユーザー情報テーブルの表示確認
    const userinfoTable = page.locator('#userinfo-table');
    await expect(userinfoTable).toBeVisible();
    
    // テーブル行の確認
    const tableRows = page.locator('#userinfo tr');
    const rowCount = await tableRows.count();
    expect(rowCount).toBeGreaterThan(0);
  });

  test('ユーザー情報の長いテキスト全文表示確認', async ({ page }) => {
    const response = await page.request.post('/get-userinfo');
    expect(response.ok()).toBe(true);
    const { userinfo } = await response.json();
    const longText = userinfo.long_text_field;
    expect(typeof longText).toBe('string');
    expect(longText.length).toBeGreaterThan(50);

    await page.goto('/app');
    await page.waitForLoadState('networkidle');

    const row = page.locator('#userinfo tr').filter({ hasText: 'long_text_field' });
    await expect(row).toHaveCount(1);
    const valueCell = row.locator('td');
    await expect(valueCell).toHaveText(longText);
    await expect(valueCell).not.toHaveAttribute('title');
    await expect(valueCell).toHaveCSS('font-size', '14px');
  });

  test('ユーザー情報カードのレスポンシブテーブル確認', async ({ page }) => {
    await page.goto('/app');
    await page.waitForLoadState('networkidle');
    
    // テーブルレスポンシブ要素の確認
    const tableResponsive = page.locator('.table-responsive');
    await expect(tableResponsive).toBeVisible();
    
    // テーブル内のレイアウト確認
    const table = page.locator('#userinfo-table');
    await expect(table).toBeVisible();
    await expect(table).toHaveClass(/table-sm/);
    await expect(table).toHaveClass(/table-borderless/);
    
    // セルの幅設定確認（キー列は35%）
    const keyCells = page.locator('#userinfo td:nth-child(1)');
    const keyCount = await keyCells.count();
    
    if (keyCount > 0) {
      const firstKeyCell = keyCells.first();
      
      // style属性で設定された width: 35% の確認
      const styleAttribute = await firstKeyCell.getAttribute('style');
      if (styleAttribute) {
        expect(styleAttribute).toContain('width: 35%');
      }
      
      // align-top クラスの確認
      await expect(firstKeyCell).toHaveClass(/align-top/);
    }
    
    // モバイル表示での確認
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(tableResponsive).toBeVisible();
    await expect(table).toBeVisible();
  });

  test('ユーザー情報コンテナのスクロール動作確認', async ({ page }) => {
    await page.goto('/app');
    await page.waitForLoadState('networkidle');
    
    const userinfoContainer = page.locator('.userinfo-container');
    await expect(userinfoContainer).toBeVisible();
    
    // コンテナの高さが制限されていることを確認
    const containerBox = await userinfoContainer.boundingBox();
    expect(containerBox.height).toBeLessThanOrEqual(200);
    
    const scrollHeight = await userinfoContainer.evaluate(element => element.scrollHeight);
    const clientHeight = await userinfoContainer.evaluate(element => element.clientHeight);
    expect(scrollHeight).toBeGreaterThan(clientHeight);

    await userinfoContainer.evaluate(element => { element.scrollTop = 10; });
    await expect.poll(() => userinfoContainer.evaluate(element => element.scrollTop)).toBe(10);
  });
});