import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import express from 'express';
import api from '../server/dncware-blockchain-nodejs-async-api.js';
import { createBlockchainStub } from './blockchain-stub-server.mjs';

const CHAIN_ID = 'stub-round-trip-chain';
var server;
var peerUrl;
var stub;

before(async () => {
    var app = express();
    stub = createBlockchainStub({ chainID: CHAIN_ID });
    app.get('/block/:blkno', stub.get_block);
    app.post('/', express.raw({ type: 'application/octet-stream' }), stub.call);
    server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    peerUrl = `http://127.0.0.1:${server.address().port}/`;
});

after(async () => {
    await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
});

test('登録済みウォレットを実際のRPCクライアント経由で解決する', async () => {
    var walletFile = await api.parseWalletFile(
        await api.createWalletFile('test', 'password', 'es')
    );
    var wallet = await api.unlockWalletFile(walletFile, 'password');
    var [uid] = await stub.create_uid('test user');
    await stub.add_address(uid, wallet.address);

    var rpc = new api.RPC(CHAIN_ID);
    rpc.connect(peerUrl);
    var response = await rpc.call(wallet, 'c1query', { type: 'a_wallet' });
    rpc.close();

    assert.equal(response.status, 'ok');
    assert.equal(response.value.user, uid);
});