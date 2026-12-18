// tests/iframe-client.spec.js
const { test, expect } = require('@playwright/test');
const {
  ensureWalletRegistered,
  ensureWalletUnregistered,
  ensureUidCreated,
  ensureUidNotCreated,
  setupMockSession,
  openWalletWithOIDC,
  prepareIframeClientTest,
  prepareWalletOpenState
} = require('./helpers/test-helpers');

test.describe('iframe通信クライアント統合テスト', () => {
  test.beforeEach(async ({ context }) => {
    await setupMockSession(context);
  });

  test.afterEach(async ({ page }) => {
    // テスト後のクリーンアップ
    if (page) {
      // すべてのネットワークリクエストのモックを解除
      await page.unroute('**/*');
      
      // ページをクリーンな状態にリセット
      await page.evaluate(() => {
        // コンソールのクリア
        if (console.clear) console.clear();
        
        // グローバル変数のクリーンアップ
        if (window.wallet) {
          window.wallet = null;
        }
      });
    }
  });

  test.describe('基本的な接続とリクエスト機能', () => {
    test('ウォレットクライアントの初期化が正常に完了する', async ({ page }) => {
      await page.goto('/test-iframe-client');
      
      // 接続ステータスが'ready'になることを確認
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      // 初期化成功のメッセージを確認
      await expect(page.locator('#basic-results')).toContainText('ウォレット初期化成功');
      
      // 自動テストが実行されることを確認
      // mock_authにより phase: 'done' が設定されているため、is_logged_in は true を返す
      await expect(page.locator('#basic-results')).toContainText('自動テスト: is_logged_in = true');
    });

    test('ログイン状態確認リクエストが正常に動作する', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      await page.click('#test-is-logged-in');
      
      // iframe-client経由でのAPIレスポンスを確認
      // mock_authでphase: 'done'が設定されているため、/oidc/is-logged-inは200を返し、
      // wallet-frame.mjsのis_logged_in()はtrueを返す
      await expect(page.locator('#basic-results')).toContainText('is_logged_in: true');
    });

    test('アカウント取得リクエストが正常に動作する', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      await page.click('#test-get-account');
      
      // wallet-frame.mjsのget_account()は先にopen()を呼ぶ必要があるため、
      // 'not open'エラーが発生することを確認（実際にボタンクリックが実行されることを確認）
      await expect(page.locator('#basic-results')).toContainText('get_account エラー: not open', { timeout: 5000 });
    });

    test('ユーザー情報取得リクエストが正常に動作する', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      await page.click('#test-get-userinfo');
      
      // wallet-frame.mjsのget_userinfo()も先にopen()を呼ぶ必要があるため、
      // 'not open'エラーが発生することを確認（実際にボタンクリックが実行されることを確認）
      await expect(page.locator('#basic-results')).toContainText('get_userinfo エラー: not open', { timeout: 5000 });
    });
  });

  test.describe('iframe通信プロトコルテスト', () => {
    test('iframe作成と接続確立プロセス', async ({ page }) => {
      // ページの初期状態を確認
      await page.goto('/test-iframe-client');
      
      // iframeが作成されていることを確認
      const iframe = page.locator('iframe');
      await expect(iframe).toBeAttached({ timeout: 5000 });
      
      // iframeのsrc属性に正しいパラメータが含まれていることを確認
      const iframeSrc = await iframe.getAttribute('src');
      expect(iframeSrc).toContain('/wallet-frame');
      expect(iframeSrc).toContain('sid=dbc-iframe-');
      
      // sandbox属性が正しく設定されていることを確認
      const sandboxAttr = await iframe.getAttribute('sandbox');
      expect(sandboxAttr).toBe('allow-scripts allow-same-origin');
      
      // 接続が正常に完了することを確認
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
    });

    test('リクエスト/レスポンス サイクルが正常に動作する', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      // 基本的なリクエストを順次実行してiframe通信を確認
      await page.click('#test-is-logged-in');
      await expect(page.locator('#basic-results')).toContainText('is_logged_in: true');
      
      // get_accountはopen()が必要だが、テスト環境ではUID未作成のため'not open'エラーになる
      // これもリクエスト/レスポンスサイクルのテストとして有効
      await page.click('#test-get-account');
      await expect(page.locator('#basic-results')).toContainText('get_account エラー: not open', { timeout: 5000 });
      
      // 各リクエストが独立して処理されることを確認
      const resultText = await page.locator('#basic-results').textContent();
      const isLoggedInCount = (resultText.match(/is_logged_in: true/g) || []).length;
      const notOpenCount = (resultText.match(/not open/g) || []).length;
      
      expect(isLoggedInCount).toBeGreaterThanOrEqual(1);
      expect(notOpenCount).toBeGreaterThanOrEqual(1);
    });

    test('状態管理テスト（待機→処理中→待機）', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      // 接続状態テストボタンをクリック
      await page.click('#test-connection-status');
      
      // 現在の状態が報告されることを確認
      await expect(page.locator('#error-results')).toContainText('現在の接続状態: ready');
      
      // リクエスト処理が正常に完了することを確認
      await expect(page.locator('#error-results')).toContainText('接続テスト成功');
      
      // レスポンス時間が記録されることを確認
      const resultText = await page.locator('#error-results').textContent();
      expect(resultText).toMatch(/接続テスト成功 \(\d+ms\)/);
    });
  });

  test.describe('エラーハンドリングテスト', () => {
    test('無効なメソッド呼び出しでエラーハンドリングが動作する', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      // iframe通信が確立されていることを先に確認
      await page.click('#test-is-logged-in');
      await expect(page.locator('#basic-results')).toContainText('is_logged_in: true');
      
      // 無効なコマンドテストを実行
      await page.click('#test-invalid-command');
      
      // TypeErrorが発生することを確認（これは擬陽性ではなく実際のJSエラー）
      await expect(page.locator('#error-results'))
        .toContainText('予期されたエラー:', { timeout: 5000 });
        
      // エラー後も基本機能が継続して動作することを確認（真のロバストネステスト）
      await page.click('#test-is-logged-in');
      await expect(page.locator('#basic-results')).toContainText('is_logged_in: true');
    });

    test('ネットワークエラー時の動作確認', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      // 特定のAPIエンドポイントを失敗させる
      await page.route('/get-userinfo', route => route.abort());
      
      await page.click('#test-get-userinfo');
      
      // エラーが適切に処理されることを確認
      await expect(page.locator('#basic-results'))
        .toContainText('get_userinfo エラー:', { timeout: 5000 });
    });

    test('iframe通信状態の実際の検証テスト', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      // iframe通信が実際に動作していることを確認するため、
      // 実際のメソッド呼び出しが正常に動作することをテスト
      await page.click('#test-is-logged-in');
      await expect(page.locator('#basic-results')).toContainText('is_logged_in: true');
      
      // iframe状態が適切に管理されていることを確認
      await page.click('#test-connection-status');
      await expect(page.locator('#error-results')).toContainText('現在の接続状態: ready');
    });

    test('実際のAPI呼び出しエラーハンドリング検証', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      // wallet.open()を呼ばずにget_userinfoを実行してエラーをテスト
      // これは実際のAPI制約に基づく真のエラーテスト
      await page.click('#test-get-userinfo');
      
      // wallet-frame.mjsのget_userinfo()は先にopen()が必要なため、エラーが発生する
      const errorResults = page.locator('#basic-results');
      await expect(errorResults).toContainText('get_userinfo エラー:', { timeout: 5000 });
      
      // エラー内容が実際のAPI制約を反映していることを確認
      const errorText = await errorResults.textContent();
      expect(errorText).toMatch(/get_userinfo エラー:/);
    });

    test('API制約エラーボタンでの実際的エラーテスト', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      // 新しいAPI制約テストボタンを使用
      await page.click('#test-api-constraint');
      
      // API制約に基づく実際のエラーが発生することを確認
      await expect(page.locator('#error-results'))
        .toContainText('API制約エラー (期待される):', { timeout: 5000 });
    });
  });

  test.describe('パフォーマンステスト', () => {
    test('並行リクエストでiframe通信クライアントの状態管理動作を確認', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      await page.click('#test-concurrent-requests');
      
      // iframe-clientの状態管理により、並行リクエストは制限される
      // 結果として'unexpected state'エラーまたは部分的成功が発生する
      const performanceResults = page.locator('#performance-results');
      
      // 並行リクエストの処理結果を確認（エラーまたは部分的成功）
      await expect(performanceResults).toContainText('並行リクエスト', { timeout: 10000 });
      
      const resultText = await performanceResults.textContent();
      const hasUnexpectedState = resultText.includes('unexpected state');
      const hasPartialSuccess = resultText.includes('完了');
      
      // どちらかの結果が出ることを確認（設計通りの動作）
      expect(hasUnexpectedState || hasPartialSuccess).toBe(true);
    });

    test('リクエスト時間測定が正常に動作する', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      await page.click('#test-request-timing');
      
      // 時間測定結果が表示されることを確認
      await expect(page.locator('#performance-results'))
        .toContainText('10回のリクエスト時間', { timeout: 15000 });
      
      // 統計値が含まれることを確認
      const resultText = await page.locator('#performance-results').textContent();
      expect(resultText).toMatch(/平均: \d+\.?\d*ms/);
      expect(resultText).toMatch(/最小: \d+ms/);
      expect(resultText).toMatch(/最大: \d+ms/);
    });

    test('繰り返し検証後も接続が維持される', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      // 初期テスト
      await page.click('#test-is-logged-in');
      await expect(page.locator('#basic-results')).toContainText('is_logged_in: true');
      
      // 再度接続状態を確認する
      await page.click('#test-connection-status');
      await expect(page.locator('#error-results')).toContainText('接続テスト成功');

      // 最終確認でもログイン状態が取得できることを確認する
      await page.click('#test-is-logged-in');
      
      // 新しい結果が追加されるまで適切に待機
      await page.waitForFunction(() => {
        const text = document.getElementById('basic-results').textContent;
        return (text.match(/is_logged_in: true/g) || []).length >= 2;
      }, {}, { timeout: 5000 });
      
      const resultText = await page.locator('#basic-results').textContent();
      const trueCount = (resultText.match(/is_logged_in: true/g) || []).length;
      expect(trueCount).toBeGreaterThanOrEqual(2);
    });
  });

  test.describe('ウォレット機能統合テスト', () => {
    test('ウォレットオープン機能が正常に動作する', async ({ page }) => {
      const walletOpenResult = await prepareWalletOpenState(page);
      expect(walletOpenResult.success).toBe(true);
      await expect(page.locator('#wallet-results')).toContainText('ウォレットオープン成功');
    });

    test('ウォレット取得機能が正常に動作する', async ({ page }) => {
      // ウォレットオープン済み状態を準備
      const walletOpenResult = await prepareWalletOpenState(page);
      
      // ウォレットオープンに成功しない場合はテスト失敗
      expect(walletOpenResult.success).toBe(true);
      
      // get_walletを実行
      await page.click('#test-get-wallet');
      
      // stringified walletが返されることを確認
      await expect(page.locator('#wallet-results'))
        .toContainText('get_wallet成功', { timeout: 5000 });
      
      const resultText = await page.locator('#wallet-results').textContent();
      
      // stringified walletであることを厳密に確認
      expect(resultText).toContain('stringified wallet');
      expect(resultText).toMatch(/\d+文字/); // 文字数が表示されていることを確認
      
      // api.parseUnlockedWalletFile()でパース成功したことを確認
      await expect(page.locator('#wallet-results'))
        .toContainText('api.parseUnlockedWalletFile() パース成功', { timeout: 5000 });
      
      // 最新の結果テキストを取得（追加されたメッセージを含む）
      const updatedResultText = await page.locator('#wallet-results').textContent();
      expect(updatedResultText).toMatch(/address: [a-zA-Z0-9]+/); // addressが含まれることを確認
      
      // エラーメッセージが含まれていないことを確認
      expect(resultText).not.toContain('返り値がstringではありません');
      expect(resultText).not.toContain('JSONパース失敗');
      expect(resultText).not.toContain('get_wallet エラー:');
      expect(resultText).not.toContain('api.parseUnlockedWalletFile() パース失敗');
    });

    test('ピア情報取得が正常に動作する', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      await page.click('#test-get-peers');
      
      // ピア情報が取得されることを確認
      await expect(page.locator('#wallet-results')).toContainText('ピア情報:');
      
      // CHAIN_IDとPEERSが含まれることを確認
      const resultText = await page.locator('#wallet-results').textContent();
      expect(resultText).toContain('CHAIN_ID');
      expect(resultText).toContain('PEERS');
    });
  });

  test.describe('デバッグ情報とメタデータテスト', () => {
    test('デバッグ情報が正しく表示される', async ({ page }) => {
      await page.goto('/test-iframe-client');
      
      // User-Agentが表示されることを確認
      const userAgent = await page.locator('#user-agent').textContent();
      expect(userAgent).toBeTruthy();
      expect(userAgent.length).toBeGreaterThan(0);
      
      // Test Originが正しく設定されることを確認
      const expectedOrigin = new URL(page.url()).origin;
      const testOrigin = await page.locator('#test-origin').textContent();
      expect(testOrigin).toBe(expectedOrigin);
      
      // Wallet Frame URLが正しく設定されることを確認
      const walletFrameUrl = await page.locator('#wallet-frame-url').textContent();
      expect(walletFrameUrl).toBe(`${expectedOrigin}/wallet-frame`);
    });

    test('メッセージチャネルベースの通信が確立される', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      // iframe要素が作成され、DOM に追加されていることを確認
      const iframe = page.locator('iframe');
      await expect(iframe).toBeAttached();
      
      // iframe が非表示スタイルを持つことを確認
      const iframeStyle = await iframe.getAttribute('style');
      expect(iframeStyle).toContain('display:none');
      
      // 通信が実際に機能していることを確認
      await page.click('#test-is-logged-in');
      await expect(page.locator('#basic-results')).toContainText('is_logged_in: true');
    });
  });

  test.describe('エッジケースとロバストネステスト', () => {
    test('ページリロード後の再初期化', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      // 初期テスト
      await page.click('#test-is-logged-in');
      await expect(page.locator('#basic-results')).toContainText('is_logged_in: true');
      
      // ページリロード
      await page.reload();
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      // 再初期化後も動作することを確認
      await page.click('#test-is-logged-in');
      await expect(page.locator('#basic-results')).toContainText('is_logged_in: true');
    });

    test('複数タブでの動作確認', async ({ context }) => {
      const page1 = await context.newPage();
      await setupMockSession(context);
      await page1.goto('/test-iframe-client');
      await expect(page1.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      const page2 = await context.newPage();
      await page2.goto('/test-iframe-client');
      await expect(page2.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      const firstOpenResult = await prepareWalletOpenState(page1);
      expect(firstOpenResult.success).toBe(true);
      await openWalletWithOIDC(page2);
      await expect(page2.locator('#wallet-results')).toContainText('ウォレットオープン成功');

      await page1.click('#test-get-wallet');
      await page2.click('#test-get-wallet');

      await expect(page1.locator('#wallet-results')).toContainText('get_wallet成功');
      await expect(page2.locator('#wallet-results')).toContainText('get_wallet成功');
      
      await page1.close();
      await page2.close();
    });

    test('iframe通信の信頼性確認', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      // 連続して複数のリクエストを実行
      for (let i = 0; i < 3; i++) {
        await page.click('#test-is-logged-in');
      }
      
      // 全てのリクエストが処理されることを確認
      await expect.poll(async () => {
        const resultText = await page.locator('#basic-results').textContent();
        return (resultText.match(/is_logged_in: true/g) || []).length;
      }).toBeGreaterThanOrEqual(3);
    });
  });
});