// Copyright (c) 2025-2026 Toshiba Corporation.
// This source code is licensed under the MIT license.

import api from './dncware-blockchain-nodejs-async-api.js';
import { readFile } from 'node:fs/promises';
import { preparePeersCnf } from './peerscnf.mjs';
var settings = JSON.parse(await readFile(new URL('./settings.json', import.meta.url), 'utf8'));
const { CHAIN_ID, PEERS, WALLET, WALLET_PASSWORD, DOMAIN } = settings;

var clean = (process.argv[2] === 'clean');
var wf = await api.parseWalletFile(JSON.stringify(WALLET));
var wallet = await api.unlockWalletFile(wf, WALLET_PASSWORD);
var rpc = new api.RPC(CHAIN_ID);
for (var pid in PEERS) {
    rpc.connect(PEERS[pid]);
}
await preparePeersCnf({ rpc, allowInitialDownload: true });

async function rcall(contract, args) {
    var resp = await rpc.call(wallet, contract, args);
    if (resp.status !== 'ok') throw new Error(JSON.stringify({ contract, args, resp }));
    return resp.value;
}

async function createObjectF(type, name) {
    if (!name) throw new Error('no object name');
    var value = await rcall('c1query', { type: 'search', key: `${name}@${DOMAIN}` });
    if (value.length >= 1) {
        console.log('already exists:', name);
        if (!clean) {
            return value[0].id;
        }
        if (value[0].id[0] === 'd') throw new Error();
        await rcall('c1terminate', { id: value[0].id });
    }
    console.log('creating:', name);
    return await rcall('c1create', { type, name, domain: DOMAIN });
}

async function deploySmartContract(argtypes, func, options) {
    if (typeof argtypes === 'function') {
        options = func;
        func = argtypes;
        argtypes = {};
    }
    var { name, replacers = [] } = options || {};
    var name = name || func.name;
    if (!name) throw new Error('no contract name');
    var m = /^function[^{]*\{([\s\S]*)\}$/.exec(func.toString());
    var code = m[1];
    for (var [rex, str] of replacers) {
        code = code.replace(rex, str);
    }
    var id = await createObjectF('contract', name);
    await rcall('c1update', { id, prop: 'code', value: code });
    await rcall('c1update', { id, prop: 'argtypes', value: argtypes });
    return id;
}

if (clean) {
    while (true) {
        var res = await rcall('c1query', { type: 'users', domain: DOMAIN, limit: 1 });
        if (res.list.length === 0) break;
        await rcall('c1terminate', { id: res.list[0].id[0] });
    }
    while (true) {
        var res = await rcall('c1query', { type: 'groups', domain: DOMAIN, limit: 1 });
        if (res.list.length === 0) break;
        await rcall('c1terminate', { id: res.list[0].id[0] });
    }
}

await createObjectF('keyvalue', 'uid2gid');
await createObjectF('keyvalue', 'key2gid');
await deploySmartContract({ desc_uid: 'string', gid_key: 'string', desc_gid: 'string' }, create_uid);
await deploySmartContract({ uid: 'string' }, delete_uid);

function create_uid(desc_uid, gid_key, desc_gid) {
    setApiDelegation(true);
    var c1create = openContract('c1create');
    var c1update = openContract('c1update');
    var domain = getContractDomainId();
    if (gid_key) {
        if (typeof gid_key !== 'string') throw 'gid_key is not a string';
        var key2gid = openContract('key2gid');
        var gid = key2gid.get(gid_key);
        if (!gid) {
            var gid = c1create.call({ type: 'aclgroup', description: desc_gid, domain: domain });
            key2gid.set(gid_key, gid);
        }
    }
    var uid = c1create.call({ type: 'user', description: desc_uid, domain: domain });
    if (gid) {
        openContract('uid2gid').set(uid, gid);
        c1update.call({ id: gid, prop: 'add members', value: [uid] });
    }
    return [uid, gid];
}

function delete_uid(uid) {
    setApiDelegation(true);
    openContract('uid2gid').delete(uid);
    try {
        openContract('c1terminate', { catchable: true }).call({ id: uid });
    } catch (err) {
        if (err.message.indexOf('not found') >= 0) return;
        throw err;
    }
}
