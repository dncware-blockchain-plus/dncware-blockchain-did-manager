// Copyright (c) 2025-2026 Toshiba Corporation.
// This source code is licensed under the MIT license.

import api from './dncware-blockchain-nodejs-async-api.js';
import { preparePeersCnf } from './peerscnf.mjs';

export default async function init_bcplus({ settings }) {
    const {
        CHAIN_ID,
        PEERS,
        WALLET,
        WALLET_PASSWORD,
        DOMAIN,
        BLOCKCHAIN_TX_DEADLINE = 7 * 24 * 60 * 60 * 1000,
    } = settings;
    var wf = await api.parseWalletFile(JSON.stringify(WALLET));
    var wallet = await api.unlockWalletFile(wf, WALLET_PASSWORD);
    var rpc = new api.RPC(CHAIN_ID);
    for (var pid in PEERS) {
        rpc.connect(PEERS[pid]);
    }
    var peerscnf = await preparePeersCnf({ rpc, allowInitialDownload: false });
    if (!Number.isSafeInteger(BLOCKCHAIN_TX_DEADLINE) || BLOCKCHAIN_TX_DEADLINE < 60 * 1000) {
        throw new Error('invalid BLOCKCHAIN_TX_DEADLINE');
    }

    return {
        get_peers,
        create_uid,
        delete_uid,
        add_address,
        del_address,
        clear_addresses,
        prepare_transaction,
        send_transaction,
    };

    async function get_peers(desc) {
        return { CHAIN_ID, PEERS, cnfstr: peerscnf.cnfstr };
    }

    async function create_uid(desc_uid, gid_key, desc_gid) {
        var resp = await rpc.call(wallet, 'create_uid@' + DOMAIN, { desc_uid, gid_key, desc_gid });
        if (resp.status !== 'ok') throw resp;
        return resp.value;
    }

    async function delete_uid(uid) {
        var resp = await rpc.call(wallet, 'delete_uid@' + DOMAIN, { uid });
        if (resp.status !== 'ok') throw resp;
        return resp.value;
    }

    async function add_address(uid, addr) {
        if (!api.isValidWalletAddressFormat(addr)) throw 'invalid address format';
        var resp = await rpc.call(wallet, 'c1update', { id: uid, prop: 'add wallets', value: [addr] });
        if (resp.status !== 'ok') throw resp;
        return;
    }

    async function del_address(uid, addr) {
        if (!api.isValidWalletAddressFormat(addr)) throw 'invalid address format';
        var resp = await rpc.call(wallet, 'c1update', { id: uid, prop: 'delete wallets', value: [addr] });
        if (resp.status !== 'ok') throw resp;
        return;
    }

    async function clear_addresses(uid) {
        var resp = await rpc.call(wallet, 'c1update', { id: uid, prop: 'wallets', value: [] });
        if (resp.status !== 'ok') throw resp;
        return;
    }

    async function prepare_transaction(type, payload) {
        var { contract, args } = blockchainOperationRequest(type, payload);
        if (!rpc.blockref) {
            var { blkno, hash64 } = await rpc.fetchBlock();
            rpc.blockref = { no: blkno, hash: hash64 };
        }
        var request = await api.createRequest(
            [wallet.address],
            contract,
            args,
            {
                blockref: rpc.blockref,
                deadline: Date.now() + BLOCKCHAIN_TX_DEADLINE,
            },
        );
        var txid = await api.signRequest(request, wallet, CHAIN_ID);
        return { txid, request: api.packRequest(request) };
    }

    async function send_transaction(packedRequest) {
        if (!(packedRequest instanceof Uint8Array) || packedRequest.length === 0) {
            throw new Error('invalid blockchain transaction request');
        }
        var request = api.unpackRequest(packedRequest);
        var expectedTxid = api.makeTXID(await api.makeHASH(CHAIN_ID, request.reqbin));
        var spv = rpc.peerscnf ? 2 : 0;
        var response = await rpc._call_pack(packedRequest, request.reqbin, spv, rpc.B);
        if (response.txid !== expectedTxid) throw new Error('blockchain transaction ID mismatch');
        return response;
    }

    function blockchainOperationRequest(type, payload) {
        if (!payload || typeof payload !== 'object') throw new Error('invalid blockchain operation payload');
        var { uid, walletAddress } = payload;
        if (type === 'create-uid') {
            var { descUID, gidKey, descGID } = payload;
            if (typeof descUID !== 'string') throw new Error('invalid UID description');
            if (gidKey !== undefined && typeof gidKey !== 'string') throw new Error('invalid GID key');
            if (descGID !== undefined && typeof descGID !== 'string') throw new Error('invalid GID description');
            return {
                contract: `create_uid@${DOMAIN}`,
                args: { desc_uid: descUID, gid_key: gidKey, desc_gid: descGID },
            };
        }
        if (typeof uid !== 'string' || !uid) throw new Error('invalid uid');
        if (type === 'delete-uid') return { contract: `delete_uid@${DOMAIN}`, args: { uid } };
        if (type === 'clear-addresses') return {
            contract: 'c1update',
            args: { id: uid, prop: 'wallets', value: [] },
        };
        if (!api.isValidWalletAddressFormat(walletAddress)) throw new Error('invalid address format');
        if (type === 'create-wallet' || type === 'add-address') return {
            contract: 'c1update',
            args: { id: uid, prop: 'add wallets', value: [walletAddress] },
        };
        if (type === 'delete-wallet' || type === 'del-address') return {
            contract: 'c1update',
            args: { id: uid, prop: 'delete wallets', value: [walletAddress] },
        };
        throw new Error('unsupported blockchain operation');
    }

}
