// Copyright (c) 2025-2026 Toshiba Corporation.
// This source code is licensed under the MIT license.

import { readFile, writeFile } from 'node:fs/promises';
import api from './dncware-blockchain-nodejs-async-api.js';

const peersCnfFile = new URL('./peerscnf.json', import.meta.url);

export async function preparePeersCnf({ rpc, allowInitialDownload = false }) {
    var cnfstr;
    var saveCnfstr = false;
    try {
        cnfstr = await readFile(peersCnfFile, 'utf8');
    } catch (err) {
        if (err?.code !== 'ENOENT') throw err;
        if (!allowInitialDownload) throw err;
        cnfstr = await downloadPeersCnf(rpc);
        saveCnfstr = true;
    }
    var peerscnf = await api.loadPeersCnf(cnfstr);
    peerscnf = await rpc.updatePeersCnf(peerscnf);
    if (saveCnfstr || peerscnf.cnfstr !== cnfstr) {
        await writeFile(peersCnfFile, peerscnf.cnfstr);
    }
    rpc.setSPV(peerscnf);
    return peerscnf;
}

async function downloadPeersCnf(rpc) {
    var versionResponse = await rpc.fetchCnfstr(0);
    var version = versionResponse?.V;
    if (!Number.isSafeInteger(version) || version < 1) {
        throw new Error('invalid peer configuration version');
    }
    var configurationResponse = await rpc.fetchCnfstr(version);
    if (typeof configurationResponse?.cnfstr !== 'string') {
        throw new Error('missing peer configuration');
    }
    return configurationResponse.cnfstr;
}