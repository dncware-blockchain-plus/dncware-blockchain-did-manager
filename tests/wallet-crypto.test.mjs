import assert from 'node:assert/strict';
import test from 'node:test';
import {
    bindPasskey,
    createWalletSecrets,
    openSealedWallet,
    openSealedWalletPayload,
    parseLocalRecord,
    passkeyUserHandle,
    recoverDEK,
    sealWallet,
    serializeLocalRecord,
    splitDEK,
    walletStorageKey,
} from '../lib/wallet-crypto.mjs';

test('任意の2シェアの組み合わせで同じDEKを復元する', () => {
    var { dek } = createWalletSecrets();
    var passkeyShare = crypto.getRandomValues(new Uint8Array(32));
    var { localShare, oidcShare } = bindPasskey(dek, passkeyShare);

    assert.deepEqual(recoverDEK({ passkeyShare, localShare }), dek);
    assert.deepEqual(recoverDEK({ oidcShare, localShare }), dek);
    assert.deepEqual(recoverDEK({ passkeyShare, oidcShare }), dek);
});

test('パスキーを解除してもDEKを変えずにOとLを再分配する', () => {
    var { dek } = createWalletSecrets();
    var { localShare, oidcShare } = splitDEK(dek);
    assert.deepEqual(recoverDEK({ localShare, oidcShare }), dek);
});

test('暗号化済みウォレットをUIDとウォレットアドレスに結び付ける', async () => {
    var { dek, localShare } = createWalletSecrets();
    var sealed = await sealWallet(dek, 'uid-1', 'address-1', '{"key":"secret"}', {
        gid: 'gid-1',
        did: 'did:dncware:gid-1:domain:chain',
    });
    assert.equal(await openSealedWallet(dek, 'uid-1', 'address-1', sealed), '{"key":"secret"}');
    var payload = await openSealedWalletPayload(dek, 'uid-1', 'address-1', sealed);
    assert.equal(payload.gid, 'gid-1');
    assert.equal(payload.did, 'did:dncware:gid-1:domain:chain');
    await assert.rejects(openSealedWallet(dek, 'uid-2', 'address-1', sealed));
    await assert.rejects(openSealedWallet(dek, 'uid-1', 'address-2', sealed));

    var serialized = serializeLocalRecord({ uid: 'uid-1', walletAddress: 'address-1', localShare, sealed });
    var record = parseLocalRecord(serialized);
    assert.equal(record.uid, 'uid-1');
    assert.equal(record.walletAddress, 'address-1');
    assert.deepEqual(record.localShare, localShare);
});

test('不正な暗号化済みウォレットのメタデータを拒否する', async () => {
    var { dek } = createWalletSecrets();
    await assert.rejects(sealWallet(dek, 'uid-1', 'address-1', '{}', { gid: 1 }));
    await assert.rejects(sealWallet(dek, 'uid-1', 'address-1', '{}', { did: 1 }));
});

test('ストレージキーは決定的でUIDを露出しない', async () => {
    var first = await walletStorageKey('uid-日本語-1');
    var second = await walletStorageKey('uid-日本語-1');
    assert.equal(first, second);
    assert.match(first, /^dncware\.wallet\.v2:[A-Za-z0-9_-]{43}$/);
    assert.equal(first.includes('uid-日本語-1'), false);
});

test('パスキーuser handleはウォレットアドレスごとに決定する', async () => {
    var first = await passkeyUserHandle('wallet-address-1');
    var same = await passkeyUserHandle('wallet-address-1');
    var other = await passkeyUserHandle('wallet-address-2');
    assert.equal(first.length, 32);
    assert.deepEqual(first, same);
    assert.notDeepEqual(first, other);
});