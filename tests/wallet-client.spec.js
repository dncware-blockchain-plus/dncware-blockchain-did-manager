// tests/wallet-client.spec.js
// wallet-client.mjs固有の機能テスト（login/logout UI処理）
const { test, expect } = require('@playwright/test');
const {
  setupMockSession
} = require('./helpers/test-helpers');

test.describe('ウォレットクライアントの認証フロー専用テスト', () => {
  test.beforeEach(async ({ context }) => {
    await setupMockSession(context);
  });

  test.afterEach(async ({ page }) => {
    if (page) {
      await page.unroute('**/*');
      await page.evaluate(() => {
        if (console.clear) console.clear();
        if (window.wallet) {
          window.wallet = null;
        }
      });
    }
  });

  test.describe('ウォレットクライアント独自の認証フロー', () => {
    test('ログイン機能が実際のOIDCフローを実行する', async ({ page }) => {
      await page.goto('/test-iframe-client');
      
      const loginFlowResult = await page.evaluate(async () => {
        try {
          const wallet_init = (await import('/dist/wallet-client.mjs')).default;
          const wallet = await wallet_init(window.location.origin);

          await wallet.logout({});
          const initialLoginState = await wallet.is_logged_in();
          const initialLogoutState = await wallet.is_logged_out();
          
          const startTime = Date.now();
          await wallet.login({ name: 'test-provider' });
          const duration = Date.now() - startTime;
          
          // ログイン後の状態確認
          const finalLoginState = await wallet.is_logged_in();
          
          return {
            success: true,
            initialLoginState,
            initialLogoutState,
            finalLoginState,
            duration,
            loginCompleted: finalLoginState === true
          };
        } catch (error) {
          return {
            success: false,
            error: error.message
          };
        }
      });
      
      expect(loginFlowResult.success).toBe(true);
      expect(loginFlowResult.initialLoginState).toBe(false);
      expect(loginFlowResult.initialLogoutState).toBe(true);
      expect(loginFlowResult.loginCompleted).toBe(true);
      expect(loginFlowResult.duration).toBeLessThan(5000); // 5秒以内で完了
    });

    test('ログアウト機能が実際のOIDCフローを実行する', async ({ page }) => {
      await page.goto('/test-iframe-client');
      
      const logoutFlowResult = await page.evaluate(async () => {
        try {
          const wallet_init = (await import('/dist/wallet-client.mjs')).default;
          const wallet = await wallet_init(window.location.origin);
          
          // 初期状態の確認（ログイン済み）
          const initialLoginState = await wallet.is_logged_in();
          const initialLogoutState = await wallet.is_logged_out();
          
          // logout処理を実行（カスタムwindowFeatures使用）
          const startTime = Date.now();
          await wallet.logout({ windowFeatures: 'width=600,height=400' });
          const duration = Date.now() - startTime;
          
          // ログアウト後の状態確認
          const finalLoginState = await wallet.is_logged_in();
          const finalLogoutState = await wallet.is_logged_out();
          
          return {
            success: true,
            initialLoginState,
            initialLogoutState,
            finalLoginState,
            finalLogoutState,
            duration,
            logoutCompleted: finalLogoutState === true
          };
        } catch (error) {
          return {
            success: false,
            error: error.message
          };
        }
      });
      
      expect(logoutFlowResult.success).toBe(true);
      expect(logoutFlowResult.logoutCompleted).toBe(true);
      expect(logoutFlowResult.duration).toBeLessThan(5000); // 5秒以内で完了
    });

    test('複数のOIDCプロバイダーでログイン機能が動作する', async ({ page }) => {
      await page.goto('/test-iframe-client');
      
      const multiProviderResult = await page.evaluate(async () => {
        try {
          const wallet_init = (await import('/dist/wallet-client.mjs')).default;
          const wallet = await wallet_init(window.location.origin);

          await wallet.logout({});
          const initialLogoutState = await wallet.is_logged_out();
          
          const results = [];
          const providers = ['google', 'github', 'microsoft'];
          
          for (const provider of providers) {
            // 各プロバイダーでログインテスト
            await wallet.login({ name: provider });
            const isLoggedIn = await wallet.is_logged_in();
            
            results.push({
              provider,
              loginSuccess: isLoggedIn
            });
            
            // ログアウトして次のテストに備える
            await wallet.logout({});
          }
          
          return {
            success: true,
            initialLogoutState,
            results
          };
        } catch (error) {
          return {
            success: false,
            error: error.message
          };
        }
      });
      
      expect(multiProviderResult.success).toBe(true);
      expect(multiProviderResult.initialLogoutState).toBe(true);
      expect(multiProviderResult.results).toHaveLength(3);
      multiProviderResult.results.forEach(result => {
        expect(result.loginSuccess).toBe(true);
      });
    });

    test('ログイン・ログアウト・再ログインの状態遷移が正常に動作する', async ({ page }) => {
      // セッション初期化を確認
      await page.request.post('/test/setup-session');
      await page.goto('/test-iframe-client');
      
      const stateTransitionResult = await page.evaluate(async () => {
        try {
          const wallet_init = (await import('/dist/wallet-client.mjs')).default;
          const wallet = await wallet_init(window.location.origin);
          
          const states = [];
          
          // 初期状態（setupMockSessionによりログイン済み）
          states.push({
            step: 'initial',
            isLoggedIn: await wallet.is_logged_in(),
            isLoggedOut: await wallet.is_logged_out()
          });
          
          // ログアウト実行
          await wallet.logout({});
          states.push({
            step: 'after_logout',
            isLoggedIn: await wallet.is_logged_in(),
            isLoggedOut: await wallet.is_logged_out()
          });
          
          // 再ログイン実行
          await wallet.login({ name: 'test-provider' });
          states.push({
            step: 'after_relogin',
            isLoggedIn: await wallet.is_logged_in(),
            isLoggedOut: await wallet.is_logged_out()
          });
          
          return {
            success: true,
            states
          };
        } catch (error) {
          return {
            success: false,
            error: error.message
          };
        }
      });
      
      expect(stateTransitionResult.success).toBe(true);
      expect(stateTransitionResult.states).toHaveLength(3);
      
      // 初期状態: ログイン済み（setupMockSessionにより）
      expect(stateTransitionResult.states[0].isLoggedIn).toBe(true);
      expect(stateTransitionResult.states[0].isLoggedOut).toBe(false);
      
      // ログアウト後: ログアウト済み
      expect(stateTransitionResult.states[1].isLoggedIn).toBe(false);
      expect(stateTransitionResult.states[1].isLoggedOut).toBe(true);
      
      // 再ログイン後: ログイン済み
      expect(stateTransitionResult.states[2].isLoggedIn).toBe(true);
      expect(stateTransitionResult.states[2].isLoggedOut).toBe(false);
    });

    test('ログイン機能でカスタムウィンドウ設定が適用される', async ({ page }) => {
      await page.goto('/test-iframe-client');
      
      // カスタムwindowFeaturesのテスト用にwindow.openをインターセプト
      const customFeaturesResult = await page.evaluate(async () => {
        let capturedFeatures = null;
        
        const originalOpen = window.open;
        window.open = (url, target, features) => {
          capturedFeatures = features;
          // モックウィンドウを返す（実際のログインフローは実行しない）
          return { 
            close: () => {},
            closed: false
          };
        };
        
        try {
          const wallet_init = (await import('/dist/wallet-client.mjs')).default;
          const wallet = await wallet_init(window.location.origin);
          const initialLoginState = await wallet.is_logged_in();
          if (!initialLoginState) throw new Error('test requires an active session');
          
          const customFeatures = 'width=1000,height=700,scrollbars=yes';
          await wallet.login({
            name: 'test-provider',
            windowFeatures: customFeatures
          });
          
          return {
            success: true,
            capturedFeatures,
            expectedFeatures: customFeatures
          };
        } catch (error) {
          return {
            success: false,
            error: error.message
          };
        } finally {
          window.open = originalOpen;
        }
      });
      
      expect(customFeaturesResult.success).toBe(true);
      expect(customFeaturesResult.capturedFeatures).toBe(customFeaturesResult.expectedFeatures);
    });

    test('ウォレットクライアントがiframe経由で公開APIを提供する', async ({ page }) => {
      await page.goto('/test-iframe-client');
      await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
      
      const apiResult = await page.evaluate(async () => {
        try {
          const wallet_init = (await import('/dist/wallet-client.mjs')).default;
          const wallet = await wallet_init(window.location.origin);
          return {
            success: true,
            isLoggedIn: await wallet.is_logged_in(),
            isLoggedOut: await wallet.is_logged_out(),
          };
        } catch (error) {
          return {
            success: false,
            error: error.message
          };
        }
      });
      
      expect(apiResult.success).toBe(true);
      expect(apiResult.isLoggedIn).toBe(true);
      expect(apiResult.isLoggedOut).toBe(false);
    });
  });

  test.describe('エラーハンドリング（ウォレットクライアント特有）', () => {
    test('ログイン中のウィンドウ起動エラーが適切に処理される', async ({ page }) => {
      await page.goto('/test-iframe-client');
      
      const errorHandlingResult = await page.evaluate(async () => {
        // window.openでエラーを発生させる
        const originalOpen = window.open;
        window.open = () => {
          throw new Error('Window blocked');
        };
        
        try {
          const wallet_init = (await import('/dist/wallet-client.mjs')).default;
          const wallet = await wallet_init(window.location.origin);
          
          await wallet.login({ name: 'test-provider' });
          return { success: true };
        } catch (error) {
          return {
            success: false,
            error: error.message,
            errorType: error.name
          };
        } finally {
          window.open = originalOpen;
        }
      });
      
      expect(errorHandlingResult.success).toBe(false);
      expect(errorHandlingResult.error).toBe('Window blocked');
      expect(errorHandlingResult.errorType).toBe('Error');
    });

    test('不正なウィンドウ設定でもログイン処理が開始される', async ({ page }) => {
      await page.goto('/test-iframe-client');
      
      const invalidFeaturesResult = await page.evaluate(async () => {
        let receivedFeatures = null;
        let windowOpenCalled = false;
        
        const originalOpen = window.open;
        window.open = (url, target, features) => {
          windowOpenCalled = true;
          receivedFeatures = features;
          return { close: () => {} };
        };
        
        try {
          const wallet_init = (await import('/dist/wallet-client.mjs')).default;
          const wallet = await wallet_init(window.location.origin);
          const initialLoginState = await wallet.is_logged_in();
          if (!initialLoginState) throw new Error('test requires an active session');
          
          await wallet.login({
            name: 'test-provider',
            windowFeatures: null  // null値
          });
          
          return {
            success: true,
            windowOpenCalled,
            receivedFeatures
          };
        } catch (error) {
          return {
            success: false,
            error: error.message
          };
        } finally {
          window.open = originalOpen;
        }
      });
      
      expect(invalidFeaturesResult.success).toBe(true);
      expect(invalidFeaturesResult.windowOpenCalled).toBe(true);
      // null値でもwindow.openが呼ばれることを確認（featuresはnullでも受け取られる）
      expect(invalidFeaturesResult.receivedFeatures).toBe(null);
    });
  });
});