// tests/wallet-client-api.spec.js
// ドキュメント記載のwallet-client.mjs API仕様のE2Eテスト
//
// - get_account() after open(): uid, gid, did, address の返却値検証
// - get_userinfo() after open(): op, userinfo の返却値検証
// - call(): ブロックチェーンコントラクト実行
// - DID形式: did:dncware:{gid||uid}:{DOMAIN}:{CHAIN_ID}
// - 認証なしアクセス: 401 エラー
const { test, expect } = require('@playwright/test');
const { loadSettings } = require('./helpers/settings-helper');
const { openWalletWithOIDC } = require('./helpers/test-helpers');

function encodeChainID(value) {
    return Array.from(new TextEncoder().encode(value), byte => {
        var character = String.fromCharCode(byte);
        return /[A-Za-z0-9.\-_]/.test(character)
            ? character
            : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    }).join('');
}

async function getAccountState(page) {
    const response = await page.request.post('/test/get-account-state');
    expect(response.ok()).toBe(true);
    return await response.json();
}

async function getLatestResultJSON(page) {
    const result = page.locator('#basic-results div.success pre').last();
    await expect(result).toBeVisible();
    return JSON.parse(await result.textContent());
}

async function isValidWalletAddress(page, address) {
    return await page.evaluate(async value => {
        const { isValidWalletAddressFormat } = await import('/dist/dncware-blockchain-browser-api.mjs');
        return isValidWalletAddressFormat(value);
    }, address);
}

// テストセッション初期化ヘルパー
async function setupSession(context) {
    const page = await context.newPage();
    try {
        await page.request.post('/test/setup-session');
    } finally {
        await page.close();
    }
}

// UID作成済み状態にしてから iframe-client テストページに移動し、open() を実行するヘルパー
async function openWallet(page) {
    // UID作成
    const createResp = await page.request.post('/create-uid');
    expect(createResp.ok()).toBe(true);

    // iframe-clientテストページへ移動
    await page.goto('/test-iframe-client');
    await expect(page.locator('#connection-status')).toContainText('ready', { timeout: 10000 });

    // wallet.open()
    await openWalletWithOIDC(page);
    await expect(page.locator('#wallet-results'))
        .toContainText('ウォレットオープン成功', { timeout: 30000 });
}

test.describe('ウォレットクライアントAPIテスト（オープン後）', () => {

    test.beforeEach(async ({ context }) => {
        await setupSession(context);
        // アカウントリセット（テスト間分離）
        const page = await context.newPage();
        try {
            await page.request.post('/test/reset-account', { data: { uid_state: 'null' } });
        } finally {
            await page.close();
        }
    });

    test('アカウント取得APIがUID、GID、DID、アドレスを返す', async ({ page }) => {
        await openWallet(page);

        // get_account ボタンクリック
        await page.click('#test-get-account');
        await expect(page.locator('#basic-results')).toContainText('get_account:', { timeout: 10000 });

        const account = await getLatestResultJSON(page);
        const state = await getAccountState(page);
        const settings = loadSettings();
        expect(state.addresses).toHaveLength(1);
        expect(account).toEqual({
            uid: state.uid,
            gid: state.gid,
            did: `did:dncware:${state.gid || state.uid}:${settings.DOMAIN}:${encodeChainID(settings.CHAIN_ID)}`,
            address: state.addresses[0],
        });
        expect(await isValidWalletAddress(page, account.address)).toBe(true);
    });

    test('ユーザー情報取得APIがプロバイダー名とユーザー情報を返す', async ({ page }) => {
        await openWallet(page);

        // get_userinfo ボタンクリック
        await page.click('#test-get-userinfo');
        await expect(page.locator('#basic-results')).toContainText('get_userinfo:', { timeout: 10000 });

        const info = await getLatestResultJSON(page);
        expect(info).toMatchObject({
            op: 'test-provider',
            userinfo: {
                name: 'テストユーザー',
                email: 'test-user-with-very-long-email-address@example-company-domain.co.jp',
                organization: '株式会社テストコーポレーション・インターナショナル・ソリューションズ・アンド・サービス',
            },
        });
    });

    test('コントラクト呼び出しAPIでブロックチェーンコントラクトを実行できる', async ({ page }) => {
        await openWallet(page);

        // call ボタンクリック（c1query dashboard）
        await page.click('#test-call');

        // 成功またはエラー表示を待つ（ブロックチェーン応答のため長めのタイムアウト）
        await expect(page.locator('#wallet-results'))
            .toContainText(/call成功|call エラー/, { timeout: 30000 });

        // call が正常に実行されること（結果が返ること）を確認
        const resultText = await page.locator('#wallet-results').textContent();
        expect(resultText).toContain('call成功');
    });
});

test.describe('DID形式の検証', () => {

    test.beforeEach(async ({ context }) => {
        await setupSession(context);
        const page = await context.newPage();
        try {
            await page.request.post('/test/reset-account', { data: { uid_state: 'null' } });
        } finally {
            await page.close();
        }
    });

    test('DID が did:dncware:{uid}:{DOMAIN}:{CHAIN_ID} 形式である', async ({ page }) => {
        await openWallet(page);

        // get_account で DID を取得
        await page.click('#test-get-account');
        await expect(page.locator('#basic-results')).toContainText('get_account:', { timeout: 10000 });

        const account = await getLatestResultJSON(page);
        const state = await getAccountState(page);

        // settings.json から DOMAIN と CHAIN_ID を取得
        const settings = loadSettings();

        expect(account.did).toBe(
            `did:dncware:${state.gid || state.uid}:${settings.DOMAIN}:${encodeChainID(settings.CHAIN_ID)}`,
        );
    });
});

test.describe('認証なしアクセスのテスト', () => {

    test('認証なしでPOST APIにアクセスすると401が返る', async ({ page }) => {
        // セッション自動設定をスキップして認証なしアクセスをテスト
        const endpoints = [
            '/get-peers',
            '/get-account',
            '/get-userinfo',
            '/create-uid',
            '/delete-uid',
            '/add-address',
            '/del-address',
            '/clear-addresses',
        ];

        for (const endpoint of endpoints) {
            const resp = await page.request.post(endpoint, {
                headers: { 'X-Test-No-Auto-Session': '1' },
                data: {},
            });
            expect(resp.status(), `${endpoint} should return 401`).toBe(401);
        }
    });

    test('/api/oidc-config はGETで認証なしでアクセスできる', async ({ page }) => {
        const resp = await page.request.get('/api/oidc-config');
        expect(resp.ok()).toBe(true);

        const data = await resp.json();
        expect(data.IDPS).toBeTruthy();
        expect(typeof data.IDPS).toBe('object');

        // 各IDPに display_name と icon がある
        for (const [key, idp] of Object.entries(data.IDPS)) {
            expect(idp.display_name).toBeTruthy();
            expect(idp.icon).toBeTruthy();
        }

        // 機密情報（client_secret等）が含まれていないことを確認
        for (const [key, idp] of Object.entries(data.IDPS)) {
            expect(idp.client_secret).toBeUndefined();
            expect(idp.client_id).toBeUndefined();
            expect(idp.server).toBeUndefined();
        }
    });
});
