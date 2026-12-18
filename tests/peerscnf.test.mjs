import assert from 'node:assert/strict';
import test from 'node:test';
import api from '../server/dncware-blockchain-nodejs-async-api.js';

function createCnfstr(version) {
    return JSON.stringify({
        blkno: 1,
        hash64: Buffer.alloc(32).toString('base64'),
        N: 1,
        F: 0,
        V: version,
        peers: [{ id: 'peer-1', authority: true }],
    });
}

async function importPreparePeersCnf(testContext, readFile, writeFile) {
    testContext.mock.module('node:fs/promises', { namedExports: { readFile, writeFile } });
    return await import(new URL(`../server/peerscnf.mjs?test=${crypto.randomUUID()}`, import.meta.url));
}

test('管理者が配置したpeerscnfを更新してSPVに設定する', async testContext => {
    var administratorCnfstr = createCnfstr(1);
    var updatedCnfstr = createCnfstr(2);
    var storedCnfstr = administratorCnfstr;
    var writtenCnfstrs = [];
    var { preparePeersCnf } = await importPreparePeersCnf(
        testContext,
        async () => storedCnfstr,
        async (file, cnfstr) => {
            storedCnfstr = cnfstr;
            writtenCnfstrs.push(cnfstr);
        },
    );
    var configured;
    var fetchCalls = [];
    var rpc = {
        async fetchCnfstr(version) {
            fetchCalls.push(version);
            throw new Error('unexpected download');
        },
        async updatePeersCnf(peerscnf) {
            assert.equal(peerscnf.cnfstr, administratorCnfstr);
            return await api.loadPeersCnf(updatedCnfstr);
        },
        setSPV(peerscnf) {
            configured = peerscnf;
        },
    };
    var peerscnf = await preparePeersCnf({ rpc });
    assert.equal(peerscnf.V, 2);
    assert.equal(peerscnf.cnfstr, updatedCnfstr);
    assert.equal(configured, peerscnf);
    assert.deepEqual(fetchCalls, []);
    assert.deepEqual(writtenCnfstrs, [updatedCnfstr]);
});

test('peerscnfが未配置なら現在の更新番号の設定を取得して保存する', async testContext => {
    var configured;
    var fetchCalls = [];
    var downloadedCnfstr = createCnfstr(4);
    var writtenCnfstrs = [];
    var missingFileError = new Error('missing peerscnf');
    missingFileError.code = 'ENOENT';
    var { preparePeersCnf } = await importPreparePeersCnf(
        testContext,
        async () => { throw missingFileError; },
        async (file, cnfstr) => writtenCnfstrs.push(cnfstr),
    );
    var rpc = {
        async fetchCnfstr(version) {
            fetchCalls.push(version);
            if (version === 0) return { V: 4 };
            if (version === 4) return { V: 4, cnfstr: downloadedCnfstr };
            throw new Error('unexpected peer configuration version');
        },
        async updatePeersCnf(peerscnf) {
            return peerscnf;
        },
        setSPV(peerscnf) {
            configured = peerscnf;
        },
    };
    var peerscnf = await preparePeersCnf({ rpc, allowInitialDownload: true });
    assert.equal(peerscnf.V, 4);
    assert.equal(peerscnf.cnfstr, downloadedCnfstr);
    assert.equal(configured, peerscnf);
    assert.deepEqual(fetchCalls, [0, 4]);
    assert.deepEqual(writtenCnfstrs, [downloadedCnfstr]);
});

test('通常起動ではpeerscnfが未配置なら失敗する', async testContext => {
    var rpc = {};
    var missingFileError = new Error('missing peerscnf');
    missingFileError.code = 'ENOENT';
    var { preparePeersCnf } = await importPreparePeersCnf(
        testContext,
        async () => { throw missingFileError; },
        async () => {},
    );
    await assert.rejects(
        preparePeersCnf({ rpc }),
        error => error?.code === 'ENOENT',
    );
});