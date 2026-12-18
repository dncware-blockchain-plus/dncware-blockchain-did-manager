import assert from 'node:assert/strict';
import test from 'node:test';
import { isValidWalletAddressFormat } from '../lib/dncware-blockchain-browser-api.mjs';
import { getPasskeyDefaultLabel } from '../lib/common.mjs';

test('パスキー名の初期値にwallet接頭辞付きのDNCWAREウォレットアドレスを使用する', () => {
    var walletAddress = 'eLgKQEuEtDaN78p3TfUMupVNnShz9u';
    assert.equal(isValidWalletAddressFormat(walletAddress), true);
    assert.equal(getPasskeyDefaultLabel(walletAddress), `wallet:${walletAddress}`);
    assert.notEqual(getPasskeyDefaultLabel(walletAddress), 'wallet:テストユーザー');
    assert.notEqual(getPasskeyDefaultLabel(walletAddress), 'wallet:test-user-123');
});