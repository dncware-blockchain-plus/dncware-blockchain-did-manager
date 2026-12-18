import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import express from 'express';
import registerWalletRecordAPI from '../server/wallet-record-api.mjs';

var server;
var baseURL;
var records = new Map();
var databaseError = new Error('database error');

before(async () => {
    var app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        req.session = req.get('X-Test-No-Session') === '1' ? {} : {
            oidc: {
                phase: 'done',
                op: 'test-provider',
                sub: 'test-user',
            },
        };
        next();
    });
    var rdbms = {
        async get_wallet_record(op, sub, selector) {
            if (selector.walletAddress === 'database-error') throw databaseError;
            for (var record of records.values()) {
                if (selector.walletAddress === record.walletAddress || selector.credentialId === record.credentialId) {
                    return structuredClone(record);
                }
            }
            return null;
        },
        async list_wallet_passkeys(op, sub) {
            return [...records.values()]
                .filter(record => record.credentialId !== null)
                .map(record => ({
                    credentialId: record.credentialId,
                    credentialTransports: record.credentialTransports ?? null,
                    credentialLabel: record.credentialLabel ?? null,
                }));
        },
        async save_wallet_record(op, sub, record) {
            if (record.walletAddress === 'database-error') throw databaseError;
            records.set(record.walletAddress, structuredClone(record));
            return structuredClone(record);
        },
        async delete_wallet_record(op, sub, walletAddress) {
            records.delete(walletAddress);
        },
    };
    function oidcAuthorized(req, res, next) {
        if (req.session.oidc?.phase !== 'done') return res.status(401).end();
        next();
    }
    registerWalletRecordAPI(app, { rdbms, oidcAuthorized });
    await new Promise(resolve => {
        server = app.listen(0, '127.0.0.1', () => resolve());
    });
    baseURL = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    await new Promise(resolve => server.close(resolve));
});

test('ウォレット記録APIでブラウザーウォレットを保存して取得する', async () => {
    var record = {
        uid: 'uid-1',
        walletAddress: 'wallet-address-1',
        oidcShare: Buffer.alloc(32, 1).toString('base64url'),
        sealedBackup: { iv: 'iv', ciphertext: 'ciphertext' },
        credentialId: Buffer.from('credential-1').toString('base64url'),
    };
    var saved = await post('/wallet-record/save', record);
    assert.equal(saved.response.status, 200);
    assert.deepEqual(saved.body, record);

    var selected = await post('/wallet-record/get', { credentialId: record.credentialId });
    assert.equal(selected.response.status, 200);
    assert.equal(selected.response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(selected.body, record);

    var passkeys = await post('/wallet-record/passkeys');
    assert.equal(passkeys.response.status, 200);
    assert.deepEqual(passkeys.body, {
        passkeys: [{
            credentialId: record.credentialId,
            credentialTransports: null,
            credentialLabel: null,
        }],
    });
});

test('ウォレット記録APIはCSRFとOIDCセッションを要求する', async () => {
    var withoutCsrf = await fetch(`${baseURL}/wallet-record/get`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ walletAddress: 'wallet-address-1' }),
    });
    assert.equal(withoutCsrf.status, 403);

    var withoutSession = await post('/wallet-record/get', { walletAddress: 'wallet-address-1' }, {
        'X-Test-No-Session': '1',
    });
    assert.equal(withoutSession.response.status, 401);

    var passkeysWithoutCsrf = await fetch(`${baseURL}/wallet-record/passkeys`, { method: 'POST' });
    assert.equal(passkeysWithoutCsrf.status, 403);

    var passkeysWithoutSession = await post('/wallet-record/passkeys', undefined, {
        'X-Test-No-Session': '1',
    });
    assert.equal(passkeysWithoutSession.response.status, 401);
});

test('ウォレット記録の更新にはOIDC認証を要求する', async () => {
    var record = {
        uid: 'uid-1',
        walletAddress: 'wallet-address-stale',
        oidcShare: Buffer.alloc(32, 1).toString('base64url'),
        sealedBackup: { iv: 'iv', ciphertext: 'ciphertext' },
        credentialId: null,
    };
    var saveWithoutSession = await post('/wallet-record/save', record, {
        'X-Test-No-Session': '1',
    });
    assert.equal(saveWithoutSession.response.status, 401);

    var deleteWithoutSession = await post('/wallet-record/delete', { walletAddress: 'wallet-address-1' }, {
        'X-Test-No-Session': '1',
    });
    assert.equal(deleteWithoutSession.response.status, 401);
});

test('ウォレット記録APIは存在しない記録に404を返し保存済み記録を削除する', async () => {
    var missing = await post('/wallet-record/get', { walletAddress: 'missing-wallet' });
    assert.equal(missing.response.status, 404);

    var record = {
        uid: 'uid-1',
        walletAddress: 'wallet-address-delete',
        oidcShare: Buffer.alloc(32, 1).toString('base64url'),
        sealedBackup: { iv: 'iv', ciphertext: 'ciphertext' },
        credentialId: null,
    };
    assert.equal((await post('/wallet-record/save', record)).response.status, 200);
    assert.equal((await post('/wallet-record/delete', { walletAddress: record.walletAddress })).response.status, 200);
    assert.equal((await post('/wallet-record/get', { walletAddress: record.walletAddress })).response.status, 404);
});

test('ウォレット記録ストアの失敗時に400を返す', async t => {
    var consoleError = t.mock.method(console, 'error', () => {});
    var read = await post('/wallet-record/get', { walletAddress: 'database-error' });
    assert.equal(read.response.status, 400);
    assert.deepEqual(read.body, { error: 'database error' });

    var write = await post('/wallet-record/save', {
        uid: 'uid-1',
        walletAddress: 'database-error',
        oidcShare: Buffer.alloc(32, 1).toString('base64url'),
        sealedBackup: { iv: 'iv', ciphertext: 'ciphertext' },
        credentialId: null,
    });
    assert.equal(write.response.status, 400);
    assert.deepEqual(write.body, { error: 'database error' });
    assert.equal(consoleError.mock.calls.length, 2);
    assert.strictEqual(consoleError.mock.calls[0].arguments[0], databaseError);
    assert.strictEqual(consoleError.mock.calls[1].arguments[0], databaseError);
});

async function post(path, body, headers = {}) {
    var response = await fetch(baseURL + path, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-DNCWARE-CSRF': '1',
            ...headers,
        },
        body: JSON.stringify(body),
    });
    var text = await response.text();
    return { response, body: text ? JSON.parse(text) : null };
}