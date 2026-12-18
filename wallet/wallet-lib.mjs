// Copyright (c) 2025-2026 Toshiba Corporation.
// This source code is licensed under the MIT license.

import * as api from './dncware-blockchain-browser-api.mjs';
import { sleep } from './common.mjs';
import {
    bindPasskey,
    createWalletSecrets,
    decodeBase64url,
    encodeBase64url,
    openSealedWallet,
    parseLocalRecord,
    recoverDEK,
    sealWallet,
    serializeLocalRecord,
    walletStorageKey,
} from './wallet-crypto.mjs';

function assert(cond) {
    if (!cond) throw new Error('ASSERT');
}

assert.isString = function(a) {
    assert(typeof a === 'string');
};

export default async function init_walib({ CHAIN_ID, PEERS, cnfstr }) {
    var this_wallet;
    var this_dek;
    var this_uid;
    var rpc = new api.RPC(CHAIN_ID);
    for (var pid in PEERS) {
        rpc.connect(PEERS[pid]);
    }
    if (cnfstr !== undefined) rpc.setSPV(await api.loadPeersCnf(cnfstr));

    return {
        get_local_record,
        load_wallet,
        create_new_wallet,
        recover_wallet,
        use_wallet,
        prepare_passkey,
        commit_local_record,
        get_uid_registration_status,
        clear_wallet,
        call,
        get_wallet,
        export_wallet,
    };

    async function call(cid, args, options) {
        if (!this_wallet) throw 'wallet not found';
        return await rpc.call(this_wallet, cid, args, options);
    }

    async function get_wallet() {
        if (!this_wallet) throw 'wallet not found';
        return this_wallet.stringified;
    }

    async function get_local_record(uid) {
        assert.isString(uid);
        var value = localStorage.getItem(await walletStorageKey(uid));
        if (value === null) return null;
        var record = parseLocalRecord(value);
        if (record.uid !== uid) throw new Error('local wallet UID mismatch');
        return record;
    }

    async function load_wallet(uid, serverRecord) {
        assert.isString(uid);
        var localRecord = await get_local_record(uid);
        if (!localRecord) throw new Error('wallet not found');
        checkServerRecord(uid, localRecord.walletAddress, serverRecord);
        var dek = recoverDEK({
            localShare: localRecord.localShare,
            oidcShare: decodeBase64url(serverRecord.oidcShare),
        });
        var wallet = await openSealedWallet(dek, uid, localRecord.walletAddress, localRecord.sealed);
        var uw = await parseAndCheckWallet(wallet, localRecord.walletAddress);
        this_wallet = uw;
        this_dek = dek;
        this_uid = uid;
        return uw.address;
    }

    async function create_new_wallet(uid, { gid = null, did = null } = {}) {
        assert.isString(uid);
        var wf = await api.parseWalletFile(await api.createWalletFile('temporary-name', 'temporary-password', 'es'));
        var uw = await api.unlockWalletFile(wf, 'temporary-password');
        var { dek, localShare, oidcShare } = createWalletSecrets();
        var sealed = await sealWallet(dek, uid, uw.address, uw.stringified, { gid, did });
        var localRecord = {
            uid,
            walletAddress: uw.address,
            passkeyCredentialId: null,
            localShare,
            sealed,
        };
        await saveLocalRecord(uid, localRecord);
        this_wallet = uw;
        this_dek = dek;
        this_uid = uid;
        return {
            address: uw.address,
            serverRecord: {
                uid,
                walletAddress: uw.address,
                oidcShare: encodeBase64url(oidcShare),
                sealedBackup: sealed,
                credentialId: null,
                credentialTransports: null,
                credentialLabel: null,
            },
        };
    }

    async function recover_wallet(serverRecord, passkeyShare) {
        if (!serverRecord || typeof serverRecord.uid !== 'string') throw new Error('invalid server wallet record');
        var uid = serverRecord.uid;
        var oidcShare = decodeBase64url(serverRecord.oidcShare);
        var dek = recoverDEK({ passkeyShare, oidcShare });
        var rebound = bindPasskey(dek, passkeyShare);
        if (!equalBytes(rebound.oidcShare, oidcShare)) throw new Error('passkey does not match wallet record');
        var wallet = await openSealedWallet(dek, uid, serverRecord.walletAddress, serverRecord.sealedBackup);
        var uw = await parseAndCheckWallet(wallet, serverRecord.walletAddress);
        await saveLocalRecord(uid, {
            uid,
            walletAddress: serverRecord.walletAddress,
            passkeyCredentialId: serverRecord.credentialId,
            localShare: rebound.localShare,
            sealed: serverRecord.sealedBackup,
        });
        this_wallet = uw;
        this_dek = dek;
        this_uid = uid;
        return uw.address;
    }

    async function use_wallet(uid, wallet, expectedAddress) {
        assert.isString(uid);
        var uw = await parseAndCheckWallet(wallet, expectedAddress);
        this_wallet = uw;
        this_dek = undefined;
        this_uid = uid;
        return uw.address;
    }

    async function prepare_passkey(uid, passkeyShare, credential) {
        assert.isString(uid);
        if (!this_wallet || !this_dek || this_uid !== uid) throw new Error('wallet is not unlocked with recovery material');
        if (!credential || typeof credential.id !== 'string' || !credential.id) throw new Error('invalid passkey credential');
        var current = await get_local_record(uid);
        if (!current || current.walletAddress !== this_wallet.address) throw new Error('local wallet record mismatch');
        if (current.passkeyCredentialId !== null) throw new Error('passkey is already configured');
        var { localShare, oidcShare } = bindPasskey(this_dek, passkeyShare);
        var localRecord = {
            uid,
            walletAddress: current.walletAddress,
            passkeyCredentialId: credential.id,
            localShare,
            sealed: current.sealed,
        };
        return {
            localRecord,
            serverRecord: {
                uid,
                walletAddress: current.walletAddress,
                oidcShare: encodeBase64url(oidcShare),
                sealedBackup: current.sealed,
                credentialId: credential.id,
                credentialTransports: credential.transports ?? null,
                credentialLabel: credential.label ?? null,
            },
        };
    }

    async function commit_local_record(uid, localRecord) {
        assert.isString(uid);
        if (!localRecord || localRecord.uid !== uid || localRecord.walletAddress !== this_wallet?.address) {
            throw new Error('local wallet record mismatch');
        }
        await saveLocalRecord(uid, localRecord);
    }

    async function get_uid_registration_status(uid, retry) {
        var uw = this_wallet;
        if (!uw || this_uid !== uid) throw new Error('wallet is not loaded');
        for (var i = 0; i < retry; i++) {
            try {
                var resp = await rpc.call(uw, 'c1query', { type: 'a_wallet' });
                var user = resp?.value?.user;
                if (resp?.status !== 'ok' || (typeof user !== 'string' && !Array.isArray(user))) {
                    throw new Error('invalid wallet registration response');
                }
                var users = Array.isArray(user) ? user : [user];
                if (users.some(value => typeof value !== 'string')) {
                    throw new Error('invalid wallet registration response');
                }
                return users.includes(uid) ? 'registered' : 'not-registered';
            } catch (err) {
                console.error(err);
            }
            if (i + 1 < retry) await sleep(300);
        }
        return 'unknown';
    }

    async function clear_wallet(uid) {
        assert.isString(uid);
        localStorage.removeItem(await walletStorageKey(uid));
        if (this_uid === uid) {
            this_wallet = undefined;
            this_dek?.fill(0);
            this_dek = undefined;
            this_uid = undefined;
        }
    }

    async function export_wallet(name, password) {
        assert.isString(name);
        assert.isString(password);
        if (!this_wallet) {
            throw new Error('wallet not found');
        }
        var uwf = JSON.parse(this_wallet.stringified);
        var wf_stringified = await api.lockWalletFile(uwf.config, uwf.key, name, password);
        return wf_stringified;
    }

    async function saveLocalRecord(uid, record) {
        localStorage.setItem(await walletStorageKey(uid), serializeLocalRecord(record));
    }

    async function parseAndCheckWallet(wallet, expectedAddress) {
        assert.isString(wallet);
        assert.isString(expectedAddress);
        var uw = await api.parseUnlockedWalletFile(wallet);
        if (uw.address !== expectedAddress) throw new Error('wallet address mismatch');
        return uw;
    }

    function checkServerRecord(uid, walletAddress, record) {
        if (!record || record.uid !== uid || record.walletAddress !== walletAddress) {
            throw new Error('server wallet record mismatch');
        }
    }

    function equalBytes(first, second) {
        if (!(first instanceof Uint8Array) || !(second instanceof Uint8Array) || first.length !== second.length) return false;
        var difference = 0;
        for (var i = 0; i < first.length; i++) difference |= first[i] ^ second[i];
        return difference === 0;
    }

}
