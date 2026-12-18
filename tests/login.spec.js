// tests/login.spec.js
const { test, expect } = require('@playwright/test');
const { getIdpList, getIdpCount } = require('./helpers/settings-helper');

test.describe('ログイン機能テスト', () => {
  test('ログインページが正しく表示される', async ({ page }) => {
    await page.goto('/app-login');
    
    // ページタイトルの確認
    await expect(page).toHaveTitle(/DNCWARE Blockchain\+ DID Management/);
    
    // メインタイトルの確認
    await expect(page.locator('h1')).toContainText('DID管理システム');

    const instruction = getIdpCount() === 1
      ? 'ログインしてください'
      : 'ログイン方法を選択してください';
    await expect(page.locator('#login-instruction')).toHaveText(instruction);
    
    // ログインオプションコンテナが存在することを確認
    await expect(page.locator('#login-options')).toBeVisible();
  });

  test('ログイン方法が一つの場合は選択を促さない', async ({ page }) => {
    await page.route('/api/oidc-config', route => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        IDPS: {
          example: { display_name: 'Exampleでログイン', icon: 'bi-shield-check' },
        },
      }),
    }));

    await page.goto('/app-login');

    await expect(page.locator('#login-instruction')).toHaveText('ログインしてください');
    await expect(page.locator('.login-btn')).toHaveText('Exampleでログイン');
  });

  test('動的ログインボタンが生成される', async ({ page }) => {
    // settings.jsonからIDP設定を取得
    const idpList = getIdpList();
    const expectedCount = idpList.length;
    
    await page.goto('/app-login');
    
    // APIから設定を取得してボタンが生成されるまで待機
    await page.waitForSelector('.login-btn', { timeout: 5000 });
    
    // ログインボタンが表示されることを確認（動的な数）
    const loginButtons = page.locator('.login-btn');
    await expect(loginButtons).toHaveCount(expectedCount);
    
    // 各IDPのボタンテキストとアイコンを動的に確認
    for (let i = 0; i < idpList.length; i++) {
      const idp = idpList[i];
      const button = loginButtons.nth(i);
      
      await expect(button).toContainText(idp.display_name);
      await expect(button.locator('i')).toHaveClass(new RegExp(idp.icon));
      await expect(button.locator('i')).toHaveAttribute('aria-hidden', 'true');
    }
  });

  test('ログインボタンのリンクが正しく設定される', async ({ page }) => {
    // settings.jsonからIDP設定を取得
    const idpList = getIdpList();
    
    await page.goto('/app-login');
    
    // ボタンが生成されるまで待機
    await page.waitForSelector('.login-btn');
    
    // 各IDPのボタンリンクを動的に確認
    const loginButtons = page.locator('.login-btn');
    for (let i = 0; i < idpList.length; i++) {
      const idp = idpList[i];
      const button = loginButtons.nth(i);
      const expectedHref = `/oidc/${idp.key}/login?callback=app`;
      
      await expect(button).toHaveAttribute('href', expectedHref);
    }
  });

  test('API取得失敗時のエラー表示', async ({ page }) => {
    // API呼び出しを失敗させる
    await page.route('/api/oidc-config', route => route.abort());
    
    await page.goto('/app-login');
    
    // エラーメッセージが表示されることを確認
    await expect(page.locator('.alert-danger')).toBeVisible();
    await expect(page.locator('.alert-danger')).toContainText('ログイン方法を読み込めませんでした');
  });
});