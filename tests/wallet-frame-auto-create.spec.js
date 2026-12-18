// tests/wallet-frame-auto-create.spec.js
// wallet-frame.mjs の open() によるウォレット自動作成のE2Eテスト
//
// wallet-frame.mjs の open() は以下のロジックで動作する：
// 1. /get-account を呼び出し、status === 'ok' でなければ 'account not found' エラー
// 2. UIDが存在する場合、v2 local recordからウォレットを読み込む
// 3. ウォレットが存在しない場合、自動的に新しいウォレットを作成する
// 4. 作成したウォレットのアドレスをブロックチェーンに登録 (/add-address)
const { test, expect } = require('@playwright/test');
const { getLocalWalletRecord, openWalletWithOIDC } = require('./helpers/test-helpers');

test.describe('ウォレットフレームのウォレット自動作成テスト', () => {

    // 各テスト前にセッションを確立し、mockDBをリセット
    test.beforeEach(async ({ context }) => {
        const page = await context.newPage();
        try {
            await page.request.post('/test/setup-session');
            // mockDBのアカウント状態をリセット（テスト間の分離）
            await page.request.post('/test/reset-account', {
                data: { uid_state: 'null' }
            });
        } finally {
            await page.close();
        }
    });

    test('UID存在かつウォレット未作成時にウォレットを自動作成する', async ({ page }) => {
        // UID作成（API経由 - ウォレットは作成しない）
        const createResp = await page.request.post('/create-uid');
        expect(createResp.ok()).toBe(true);

        // UIDが作成されたことを確認
        const stateBefore = await (await page.request.post('/test/get-account-state')).json();
        expect(stateBefore.uid).toBeTruthy();
        const uid = stateBefore.uid;
        expect(stateBefore.addresses).toHaveLength(0);

        // iframe-clientテストページへ移動
        await page.goto('/test-iframe-client');
        await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });

        // localStorageにウォレットがないことを確認
        const walletBefore = await getLocalWalletRecord(page, uid);
        expect(walletBefore).toBeNull();

        // wallet.open() を実行（ブロックチェーン登録があるため長めのタイムアウト）
        await openWalletWithOIDC(page);
        await expect(page.locator('#wallet-results'))
            .toContainText('ウォレットオープン成功', { timeout: 30000 });

        // localStorageにウォレットが自動作成されたことを確認
        const walletAfter = await getLocalWalletRecord(page, uid);
        expect(walletAfter).toBeTruthy();
        const localRecord = JSON.parse(walletAfter);

        // 自動作成したウォレットのアドレスがサーバー側に登録されたことを確認
        const stateAfter = await (await page.request.post('/test/get-account-state')).json();
        expect(stateAfter.addresses).toEqual([localRecord.walletAddress]);
    });

    test('UID未存在時にアカウント未検出エラーとなる', async ({ page }) => {
        // UIDを作成しない（uid=null のまま）

        // iframe-clientテストページへ移動
        await page.goto('/test-iframe-client');
        await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });

        // wallet.open() を実行
        await openWalletWithOIDC(page);

        // 'account not found' エラーが表示されることを確認
        await expect(page.locator('#wallet-results'))
            .toContainText('account not found', { timeout: 10000 });
    });

    test('UID削除済み時にアカウント未検出エラーとなる', async ({ page }) => {
        // uid='' に設定（削除済み状態をシミュレート）
        const resetResp = await page.request.post('/test/reset-account', {
            data: { uid_state: 'empty' }
        });
        expect(resetResp.ok()).toBe(true);

        // iframe-clientテストページへ移動
        await page.goto('/test-iframe-client');
        await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });

        // wallet.open() を実行
        await openWalletWithOIDC(page);

        // エラーが表示されることを確認
        await expect(page.locator('#wallet-results'))
            .toContainText('account not found', { timeout: 10000 });
    });

    test('UID存在かつウォレット既存時に既存ウォレットを読み込む', async ({ page }) => {
        // UID作成
        const createResp = await page.request.post('/create-uid');
        expect(createResp.ok()).toBe(true);

        const state = await (await page.request.post('/test/get-account-state')).json();
        const uid = state.uid;
        expect(uid).toBeTruthy();

        // 1回目のopen()でウォレット自動作成
        await page.goto('/test-iframe-client');
        await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
        await openWalletWithOIDC(page);
        await expect(page.locator('#wallet-results'))
            .toContainText('ウォレットオープン成功', { timeout: 30000 });

        // 1回目のウォレットデータとアドレスを記録
        const walletData1 = await getLocalWalletRecord(page, uid);
        expect(walletData1).toBeTruthy();
        const stateAfter1 = await (await page.request.post('/test/get-account-state')).json();
        expect(stateAfter1.addresses.length).toBe(1);
        const firstAddress = stateAfter1.addresses[0];

        // ページをリロードしてiframeをリセット
        await page.goto('/test-iframe-client');
        await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });

        // 2回目のopen()
        await openWalletWithOIDC(page);
        await expect(page.locator('#wallet-results'))
            .toContainText('ウォレットオープン成功', { timeout: 30000 });

        // localStorageのウォレットデータが同一であることを確認（新規作成されていない）
        const walletData2 = await getLocalWalletRecord(page, uid);
        expect(walletData2).toBe(walletData1);

        // サーバー側のアドレスが増えていないことを確認
        const stateAfter2 = await (await page.request.post('/test/get-account-state')).json();
        expect(stateAfter2.addresses.length).toBe(1);
        expect(stateAfter2.addresses[0]).toBe(firstAddress);
    });

    test('登録状態を照会できなくても既存ウォレットを開く', async ({ page }) => {
        const createResp = await page.request.post('/create-uid');
        expect(createResp.ok()).toBe(true);
        const { uid } = await (await page.request.post('/test/get-account-state')).json();

        await page.goto('/test-iframe-client');
        await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
        await openWalletWithOIDC(page);
        await expect(page.locator('#wallet-results'))
            .toContainText('ウォレットオープン成功', { timeout: 30000 });

        const walletBefore = await getLocalWalletRecord(page, uid);
        const stateBefore = await (await page.request.post('/test/get-account-state')).json();

        await page.route('**/blockchain-rpc', route => route.abort('connectionrefused'));
        await page.goto('/test-iframe-client');
        await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
        await openWalletWithOIDC(page);
        await expect(page.locator('#wallet-results'))
            .toContainText('ウォレットオープン成功', { timeout: 30000 });

        expect(await getLocalWalletRecord(page, uid)).toBe(walletBefore);
        const stateAfter = await (await page.request.post('/test/get-account-state')).json();
        expect(stateAfter.addresses).toEqual(stateBefore.addresses);
    });

    test('OIDCログイン済みの既存ウォレットはユーザー操作なしで開ける', async ({ page }) => {
        const createResp = await page.request.post('/create-uid');
        expect(createResp.ok()).toBe(true);
        const { uid } = await (await page.request.post('/test/get-account-state')).json();

        await page.goto('/test-iframe-client');
        await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
        await openWalletWithOIDC(page);
        await expect(page.locator('#wallet-results'))
            .toContainText('ウォレットオープン成功', { timeout: 30000 });

        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'userActivation', {
                configurable: true,
                value: { isActive: false },
            });
        });
        await page.goto('/test-iframe-client');
        await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });
        expect(await page.evaluate(() => navigator.userActivation.isActive)).toBe(false);
        const result = await page.evaluate(async () => {
            const wallet_init = (await import('/dist/wallet-client.mjs')).default;
            const wallet = await wallet_init(window.location.origin);
            await wallet.open();
            return await wallet.get_account();
        });

        expect(result.uid).toBe(uid);
    });
});
