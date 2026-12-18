import assert from 'node:assert/strict';
import test from 'node:test';
import {
    authenticatePasskey,
    ensurePRFCapability,
    getPRFCapability,
    PasskeyPRFUnavailableError,
    registerPasskey,
} from '../lib/passkey-prf.mjs';

test('検出可能かつユーザー検証必須の資格情報を登録してPRF出力を読み取る', async () => {
    var rawId = Uint8Array.from([1, 2, 3, 4]);
    var passkeyShare = Uint8Array.from({ length: 32 }, (_, index) => index);
    var userHandle = Uint8Array.from({ length: 32 }, (_, index) => 255 - index);
    var calls = [];
    var credentials = {
        async create(options) {
            calls.push(['create', options]);
            return mockCredential({ rawId, extensionResults: { prf: { enabled: true } }, transports: ['internal'] });
        },
        async get(options) {
            calls.push(['get', options]);
            return mockCredential({ rawId, passkeyShare, userHandle });
        },
    };

    var result = await registerPasskey({ walletAddress: 'wallet-1', label: 'Work passkey', credentials });
    assert.equal(result.id, 'AQIDBA');
    assert.deepEqual(result.passkeyShare, passkeyShare);
    assert.deepEqual(result.transports, ['internal']);
    assert.equal(calls[0][1].publicKey.authenticatorSelection.residentKey, 'required');
    assert.equal(calls[0][1].publicKey.authenticatorSelection.userVerification, 'required');
    assert.equal(calls[0][1].publicKey.user.id.byteLength, 32);
    assert.equal(calls[0][1].publicKey.user.name, 'wallet:wallet-1');
    assert.equal(calls[0][1].publicKey.user.displayName, 'wallet:wallet-1');
    assert.equal(calls[1][1].publicKey.allowCredentials[0].id.byteLength, 4);
    assert.equal(calls[1][1].publicKey.extensions.prf.eval.first.byteLength, 21);
    assert.equal(
        new TextDecoder().decode(calls[1][1].publicKey.extensions.prf.eval.first),
        'dncware-wallet-prf/v1',
    );
});

test('ウォレットごとに異なるパスキーuser.idを使用する', async () => {
    var userIds = [];
    var credentials = {
        async create(options) {
            userIds.push(new Uint8Array(options.publicKey.user.id));
            return mockCredential({ rawId: Uint8Array.of(userIds.length), extensionResults: { prf: { enabled: true } } });
        },
        async get() {
            return mockCredential({
                rawId: Uint8Array.of(userIds.length),
                passkeyShare: new Uint8Array(32),
                userHandle: userIds.at(-1),
            });
        },
    };

    await registerPasskey({ walletAddress: 'wallet-1', label: 'Wallet 1', credentials });
    await registerPasskey({ walletAddress: 'wallet-2', label: 'Wallet 2', credentials });

    assert.equal(userIds[0].length, 32);
    assert.equal(userIds[1].length, 32);
    assert.notDeepEqual(userIds[0], userIds[1]);
});

test('確認操作からPRF認証を開始する', async () => {
    var steps = [];
    var rawId = Uint8Array.of(1);
    var credentials = {
        async create() {
            steps.push('create');
            return mockCredential({ rawId, extensionResults: { prf: { enabled: true } } });
        },
        async get() {
            steps.push('get');
            return mockCredential({ rawId, passkeyShare: new Uint8Array(32), userHandle: null });
        },
    };

    await registerPasskey({
        walletAddress: 'wallet-1',
        label: 'Work passkey',
        credentials,
        confirmPRFCheck: async authenticate => {
            steps.push('confirmPRFCheck');
            return await authenticate();
        },
    });

    assert.deepEqual(steps, ['create', 'confirmPRFCheck', 'get']);
});

test('登録時のパスキーPRF非対応を日本語エラーで通知する', async () => {
    var credentials = {
        async create() {
            return mockCredential({
                rawId: Uint8Array.of(1),
                extensionResults: { prf: { enabled: false } },
            });
        },
        async get() { throw new Error('unexpected get'); },
    };

    await assert.rejects(
        registerPasskey({ walletAddress: 'wallet-1', label: 'Work passkey', credentials }),
        error => error.message === 'このブラウザーまたは認証器はパスキーPRFに対応していません',
    );
});

test('パスキーを利用できない場合を日本語エラーで通知する', async () => {
    await assert.rejects(
        registerPasskey({ walletAddress: 'wallet-1', label: 'Work passkey', credentials: null }),
        error => error.message === 'このブラウザーではパスキーを利用できません',
    );
});

test('通常のパスキー操作エラーを日本語エラーで通知する', async () => {
    for (const [name, message] of [
        ['NotAllowedError', 'パスキーの操作がキャンセルされたか、認証器で許可されませんでした'],
        ['AbortError', 'パスキーの操作がキャンセルされたか、認証器で許可されませんでした'],
        ['NotSupportedError', 'このブラウザーまたは認証器ではパスキーを利用できません'],
    ]) {
        var credentials = {
            async create() {
                var error = new Error('browser error');
                error.name = name;
                throw error;
            },
            async get() { throw new Error('unexpected get'); },
        };
        await assert.rejects(
            registerPasskey({ walletAddress: 'wallet-1', label: 'Work passkey', credentials }),
            error => error.message === message,
        );
    }
});

test('許可リストなしで検出可能な資格情報を認証する', async () => {
    var passkeyShare = new Uint8Array(32).fill(7);
    var received;
    var credentials = {
        async create() { throw new Error('unexpected create'); },
        async get(options) {
            received = options;
            return mockCredential({ rawId: Uint8Array.of(9), passkeyShare, userHandle: new Uint8Array(32) });
        },
    };
    var result = await authenticatePasskey({ credentials });
    assert.equal(received.publicKey.allowCredentials, undefined);
    assert.equal(received.publicKey.userVerification, 'required');
    assert.deepEqual(result.passkeyShare, passkeyShare);
});

test('認証対象を指定した資格情報IDに限定する', async () => {
    var passkeyShare = new Uint8Array(32).fill(8);
    var received;
    var credentials = {
        async create() { throw new Error('unexpected create'); },
        async get(options) {
            received = options;
            return mockCredential({ rawId: Uint8Array.of(1, 2), passkeyShare, userHandle: new Uint8Array(32) });
        },
    };

    await authenticatePasskey({ ids: ['AQI', 'AwQ'], credentials });
    assert.deepEqual(
        received.publicKey.allowCredentials.map(credential => [...new Uint8Array(credential.id)]),
        [[1, 2], [3, 4]],
    );
});

test('PRFクライアント対応状況を取得する', async () => {
    assert.equal(await getPRFCapability(null), false);
    assert.equal(await getPRFCapability({}), null);
    assert.equal(await getPRFCapability({
        async getClientCapabilities() { throw new Error('not implemented'); },
    }), null);
    assert.equal(await getPRFCapability({
        async getClientCapabilities() { return { 'extension:prf': true }; },
    }), true);
});

test('明示的にPRF非対応のクライアントを登録前に拒否する', async () => {
    await assert.rejects(
        ensurePRFCapability(null),
        error => error.message === 'このブラウザーまたは認証器はパスキーPRFに対応していません',
    );
    await ensurePRFCapability({});
    await ensurePRFCapability({
        async getClientCapabilities() { return { 'extension:prf': true }; },
    });
});

test('不正なWebAuthn資格情報とPRF結果を拒否する', async () => {
    var credentials = {
        async create() { throw new Error('unexpected create'); },
        async get() {
            return {
                type: 'invalid',
                rawId: new ArrayBuffer(0),
                response: { userHandle: null },
                getClientExtensionResults() { return {}; },
            };
        },
    };
    await assert.rejects(authenticatePasskey({ credentials }), /invalid WebAuthn credential/);

    credentials.get = async () => ({
        type: 'public-key',
        rawId: new ArrayBuffer(0),
        response: { userHandle: null },
    });
    await assert.rejects(authenticatePasskey({ credentials }), /invalid WebAuthn extensions/);

    credentials.get = async () => mockCredential({
        rawId: Uint8Array.of(1),
        passkeyShare: new Uint8Array(32).fill(3),
        userHandle: null,
        extensionResults: { prf: { results: { first: new Uint8Array(32).fill(3) } } },
    });
    var result = await authenticatePasskey({ credentials });
    assert.deepEqual(result.passkeyShare, new Uint8Array(32).fill(3));

    credentials.get = async () => mockCredential({ rawId: Uint8Array.of(1), extensionResults: { prf: { results: {} } } });
    await assert.rejects(
        authenticatePasskey({ credentials }),
        error => error instanceof PasskeyPRFUnavailableError,
    );
});

function mockCredential({ rawId, extensionResults = null, passkeyShare = null, userHandle = null, transports = null }) {
    return {
        type: 'public-key',
        rawId: rawId.buffer.slice(rawId.byteOffset, rawId.byteOffset + rawId.byteLength),
        response: {
            userHandle: userHandle?.buffer.slice(userHandle.byteOffset, userHandle.byteOffset + userHandle.byteLength) ?? null,
            ...(transports ? { getTransports: () => transports } : {}),
        },
        getClientExtensionResults() {
            return extensionResults ?? {
                prf: {
                    results: {
                        first: passkeyShare.buffer.slice(passkeyShare.byteOffset, passkeyShare.byteOffset + passkeyShare.byteLength),
                    },
                },
            };
        },
    };
}