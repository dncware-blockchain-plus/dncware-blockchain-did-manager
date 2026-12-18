const { test, expect } = require('@playwright/test');

const csrfHeaders = { 'X-DNCWARE-CSRF': '1' };

function makeRecord(uid, walletAddress, credentialId = null) {
    return {
        uid,
        walletAddress,
        oidcShare: Buffer.alloc(32, walletAddress.charCodeAt(walletAddress.length - 1)).toString('base64url'),
        sealedBackup: {
            iv: Buffer.alloc(12, 1).toString('base64url'),
            ciphertext: Buffer.alloc(48, 2).toString('base64url'),
        },
        credentialId,
        credentialTransports: credentialId ? ['internal'] : null,
        credentialLabel: credentialId ? `passkey-${walletAddress}` : null,
    };
}

test.describe('ウォレット記録API', () => {
    test.beforeEach(async ({ request }) => {
        await request.post('/test/setup-session');
        await request.post('/test/reset-account', { data: { uid_state: 'null' } });
        await request.post('/create-uid');
    });

    test('同じUIDに複数のブラウザーウォレットを保存して個別に取得できる', async ({ request }) => {
        const account = await (await request.post('/get-account')).json();
        const credentialId = Buffer.from('credential-a').toString('base64url');
        const first = makeRecord(account.uid, 'wallet-address-a', credentialId);
        const second = makeRecord(account.uid, 'wallet-address-b');

        expect((await request.post('/wallet-record/save', { headers: csrfHeaders, data: first })).ok()).toBe(true);
        expect((await request.post('/wallet-record/save', { headers: csrfHeaders, data: second })).ok()).toBe(true);

        const byAddress = await request.post('/wallet-record/get', {
            headers: csrfHeaders,
            data: { walletAddress: first.walletAddress },
        });
        expect(byAddress.ok()).toBe(true);
        expect(await byAddress.json()).toMatchObject(first);

        const byCredential = await request.post('/wallet-record/get', {
            headers: csrfHeaders,
            data: { credentialId },
        });
        expect(byCredential.ok()).toBe(true);
        expect(await byCredential.json()).toMatchObject(first);

        const passkeys = await request.post('/wallet-record/passkeys', {
            headers: csrfHeaders,
        });
        expect(passkeys.ok()).toBe(true);
        expect(await passkeys.json()).toEqual({
            passkeys: [{
                credentialId,
                credentialTransports: first.credentialTransports,
                credentialLabel: first.credentialLabel,
            }],
        });

        const secondResponse = await request.post('/wallet-record/get', {
            headers: csrfHeaders,
            data: { walletAddress: second.walletAddress },
        });
        expect(secondResponse.ok()).toBe(true);
        expect(await secondResponse.json()).toMatchObject(second);
        expect(secondResponse.headers()['cache-control']).toContain('no-store');
    });

    test('パスキー設定後は再設定と解除に相当する記録更新を拒否する', async ({ request }) => {
        const account = await (await request.post('/get-account')).json();
        const walletAddress = 'wallet-address-a';
        const unconfigured = makeRecord(account.uid, walletAddress);
        const firstCredentialId = Buffer.from('credential-a').toString('base64url');
        const configured = makeRecord(account.uid, walletAddress, firstCredentialId);

        expect((await request.post('/wallet-record/save', { headers: csrfHeaders, data: unconfigured })).ok()).toBe(true);
        expect((await request.post('/wallet-record/save', { headers: csrfHeaders, data: configured })).ok()).toBe(true);

        const reconfigured = makeRecord(account.uid, walletAddress, Buffer.from('credential-b').toString('base64url'));
        const resetResponse = await request.post('/wallet-record/save', { headers: csrfHeaders, data: reconfigured });
        expect(resetResponse.status()).toBe(400);

        const removalResponse = await request.post('/wallet-record/save', { headers: csrfHeaders, data: unconfigured });
        expect(removalResponse.status()).toBe(400);
    });

    test('CSRFヘッダーとOIDCセッションを要求する', async ({ request }) => {
        const account = await (await request.post('/get-account')).json();
        const record = makeRecord(account.uid, 'wallet-address-a');

        const withoutCsrf = await request.post('/wallet-record/save', { data: record });
        expect(withoutCsrf.status()).toBe(403);

        const withoutSession = await request.post('/wallet-record/get', {
            headers: { ...csrfHeaders, 'X-Test-No-Auto-Session': '1' },
            data: { walletAddress: record.walletAddress },
        });
        expect(withoutSession.status()).toBe(401);
    });
});