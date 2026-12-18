// Copyright (c) 2025-2026 Toshiba Corporation.
// This source code is licensed under the MIT license.

import iframe_server from './iframe-server.mjs';
import init_walib from './wallet-lib.mjs';
import { parseLocalRecord, passkeySetupDismissalStorageKey, walletStorageKey } from './wallet-crypto.mjs';

async function rpc(url, body) {
    var resp = await fetch(url, { method: 'post', headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return resp;
}

async function walletRecordRPC(path, body) {
    return await fetch(path, {
        method: 'post',
        headers: {
            'Content-Type': 'application/json',
            'X-DNCWARE-CSRF': '1',
        },
        body: JSON.stringify(body),
    });
}

// EX_ORIGINS is defined in the parent html
var server = await iframe_server(handler, EX_ORIGINS);
var ctx;

function handler(req) {
    switch (req?.cmd) {
        case 'is_logged_in':
            return is_logged_in(req);
        case 'is_logged_out':
            return is_logged_out(req);
        case 'get_open_method':
            return getOpenMethod(req);
        case 'open':
            return open(req);
        case 'get_account':
            return get_account(req);
        case 'call':
            return call(req);
        case 'get_wallet':
            return get_wallet(req);
        case 'get_userinfo':
            return get_userinfo(req);
    }
    throw 'unknown cmd';
}

async function is_logged_in(req) {
    var resp = await rpc('/oidc/is-logged-in');
    if (!resp.ok) return false;
    var { logged_in } = await resp.json();
    return logged_in === true;
}

async function is_logged_out(req) {
    var resp = await rpc('/oidc/is-logged-out');
    if (!resp.ok) return false;
    var { logged_out } = await resp.json();
    return logged_out === true;
}

async function getOpenMethod() {
    if (!await is_logged_in()) return 'unlock';
    var response = await rpc('/get-account');
    if (!response.ok) return 'oidc';
    var account = await response.json();
    if (account.status !== 'ok') return 'oidc';
    var value = localStorage.getItem(await walletStorageKey(account.uid));
    if (value === null) return 'unlock';
    parseLocalRecord(value);
    return 'oidc';
}

async function open(req) {
    if (req?.method === 'oidc') {
        await openWithOIDC();
        return;
    }
    var requestId = req?.requestId;
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(requestId)) throw 'invalid unlock request';
    var channel = new BroadcastChannel(`dncware-wallet-unlock:${requestId}`);
    var challenge = randomIdentifier();
    try {
        var command = await receiveUnlockCommand(channel, requestId, challenge, ['oidc', 'create', 'wallet', 'recover', 'cancel']);
        if (command.type === 'oidc') {
            await openWithOIDC();
            if (command.promptPasskeySetup === true && await needsPasskeySetup()) await setupPasskey(channel, requestId, challenge);
        } else if (command.type === 'create') {
            await openWithOIDC();
            if (command.promptPasskeySetup === true && await needsPasskeySetup()) await setupPasskey(channel, requestId, challenge);
        } else if (command.type === 'wallet') {
            await openWithPasskeyWallet(command);
        } else if (command.type === 'recover') {
            await openWithPasskeyRecovery(command);
        } else if (command.type === 'cancel') {
            throw 'unlock cancelled';
        } else {
            throw 'invalid unlock command';
        }
        channel.postMessage({ type: 'complete', requestId, challenge });
    } catch (err) {
        channel.postMessage({ type: 'error', requestId, challenge, error: err.message || String(err) });
        throw err;
    } finally {
        channel.close();
    }
}

function randomIdentifier() {
    var bytes = crypto.getRandomValues(new Uint8Array(32));
    return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

async function openWithOIDC() {
    var resp = await rpc('/get-peers');
    if (!resp.ok && resp.status === 401) throw 'not authorized';
    if (!resp.ok) throw 'cannot get peers';
    var a = await resp.json();
    var walib = await init_walib(a);
    var resp = await rpc('/get-account');
    if (!resp.ok && resp.status === 401) throw 'not authorized';
    if (!resp.ok) throw 'cannot get account';
    var a = await resp.json();
    if (a.status !== 'ok') throw 'account not found';
    var { uid, gid, did } = a;
    var localRecord = await walib.get_local_record(uid);
    if (localRecord) {
        var recordResponse = await walletRecordRPC('/wallet-record/get', {
            walletAddress: localRecord.walletAddress,
        });
        if (recordResponse.ok) {
            var address = await walib.load_wallet(uid, await recordResponse.json());
            if (await walib.get_uid_registration_status(uid, 3) === 'not-registered') {
                await walib.clear_wallet(uid);
                var address = await createWallet(walib, { uid, gid, did });
            }
        } else if (recordResponse.status === 404) {
            await walib.clear_wallet(uid);
            var address = await createWallet(walib, { uid, gid, did });
        } else if (recordResponse.status === 401) {
            throw 'not authorized';
        } else {
            throw 'cannot get wallet record';
        }
    } else {
        var address = await createWallet(walib, { uid, gid, did });
    }
    ctx = { uid, gid, did, address, walib };
}

async function openWithPasskeyWallet(command) {
    if (typeof command.uid !== 'string' || typeof command.wallet !== 'string' || typeof command.walletAddress !== 'string') {
        throw 'invalid unlocked wallet';
    }
    if (command.gid !== null && typeof command.gid !== 'string') throw 'invalid wallet GID';
    if (typeof command.did !== 'string' || !command.did) throw 'invalid wallet DID';
    var walib = await initPublicWalletLibrary();
    var address = await walib.use_wallet(command.uid, command.wallet, command.walletAddress);
    if (await walib.get_uid_registration_status(command.uid, 3) === 'not-registered') {
        await walib.clear_wallet(command.uid);
        throw 'wallet not registered';
    }
    ctx = { uid: command.uid, gid: command.gid, did: command.did, address, walib };
}

async function openWithPasskeyRecovery(command) {
    if (typeof command.credentialId !== 'string' || !(command.passkeyShare instanceof Uint8Array)) {
        throw 'invalid passkey recovery';
    }
    var account = await getOIDCAccount();
    var response = await walletRecordRPC('/wallet-record/get', { credentialId: command.credentialId });
    if (!response.ok && response.status === 404) throw '復旧に使用したパスキーに対応するウォレット記録がありません。';
    if (!response.ok && response.status === 401) throw 'not authorized';
    if (!response.ok) throw 'cannot get wallet record';
    var record = await response.json();
    if (record.uid !== account.uid) throw 'wallet UID does not match OIDC account';
    var walib = await initPublicWalletLibrary();
    var address = await walib.recover_wallet(record, command.passkeyShare);
    if (await walib.get_uid_registration_status(account.uid, 3) === 'not-registered') {
        var deleteResponse = await walletRecordRPC('/wallet-record/delete', { walletAddress: record.walletAddress });
        if (!deleteResponse.ok) throw 'cannot delete revoked wallet record';
        await walib.clear_wallet(account.uid);
        var address = await createWallet(walib, account);
    }
    ctx = { uid: account.uid, gid: account.gid, did: account.did, address, walib };
}

async function needsPasskeySetup() {
    if (!ctx) return false;
    var record = await ctx.walib.get_local_record(ctx.uid);
    return record?.passkeyCredentialId === null && !await isPasskeySetupDismissed(ctx.uid);
}

async function isPasskeySetupDismissed(uid) {
    return localStorage.getItem(await passkeySetupDismissalStorageKey(uid)) === '1';
}

async function dismissPasskeySetup() {
    if (!ctx) throw new Error('wallet is not open');
    localStorage.setItem(await passkeySetupDismissalStorageKey(ctx.uid), '1');
}

async function setupPasskey(channel, requestId, challenge) {
    var error = null;
    while (true) {
        var commandPromise = receiveUnlockCommand(channel, requestId, challenge, ['setup-passkey', 'skip-passkey', 'dismiss-passkey-setup', 'cancel']);
        channel.postMessage({
            type: error ? 'passkey-setup-error' : 'passkey-setup',
            requestId,
            challenge,
            uid: ctx.uid,
            walletAddress: ctx.address,
            ...(error ? { error } : {}),
        });
        var command = await commandPromise;
        if (command.type === 'skip-passkey') return;
        if (command.type === 'dismiss-passkey-setup') return await dismissPasskeySetup();
        if (command.type === 'cancel') throw 'unlock cancelled';
        try {
            await savePasskey(command);
            return;
        } catch (err) {
            error = err.message || String(err);
        } finally {
            command.passkeyShare?.fill(0);
        }
    }
}

async function savePasskey(command) {
    if (!ctx) throw new Error('wallet is not open');
    if (!(command.passkeyShare instanceof Uint8Array) || command.passkeyShare.length !== 32) {
        throw new Error('invalid passkey share');
    }
    var credential = command.credential;
    if (!credential || typeof credential.id !== 'string' || !credential.id || typeof credential.label !== 'string' || !credential.label) {
        throw new Error('invalid passkey credential');
    }
    if (credential.transports !== null && credential.transports !== undefined && !Array.isArray(credential.transports)) {
        throw new Error('invalid passkey transports');
    }
    var prepared = await ctx.walib.prepare_passkey(ctx.uid, command.passkeyShare, credential);
    var response = await walletRecordRPC('/wallet-record/save', prepared.serverRecord);
    if (!response.ok && response.status === 401) throw new Error('OIDC authentication required');
    if (!response.ok) throw new Error('cannot save passkey');
    await ctx.walib.commit_local_record(ctx.uid, prepared.localRecord);
    localStorage.removeItem(await passkeySetupDismissalStorageKey(ctx.uid));
}

async function getOIDCAccount() {
    var response = await rpc('/get-account');
    if (!response.ok && response.status === 401) throw 'OIDC authentication required';
    if (!response.ok) throw 'cannot get account';
    var account = await response.json();
    if (account.status !== 'ok') throw 'account not found';
    return account;
}

async function initPublicWalletLibrary() {
    var response = await fetch('/blockchain-config', { cache: 'no-store' });
    if (!response.ok) throw 'cannot get blockchain config';
    return await init_walib(await response.json());
}

function receiveUnlockCommand(channel, requestId, challenge, types) {
    return new Promise((resolve, reject) => {
        var timeout = setTimeout(() => finish(new Error('unlock timeout')), 10 * 60 * 1000);
        var announce = setInterval(sendReady, 250);
        channel.onmessage = event => {
            var message = event.data;
            if (!message || message.requestId !== requestId) return;
            if (message.type === 'popup-ready') return sendReady();
            if (message.challenge !== challenge) return;
            if (!types.includes(message.type)) return;
            finish(null, message);
        };
        sendReady();

        function sendReady() {
            channel.postMessage({ type: 'frame-ready', requestId, challenge });
        }

        function finish(error, message) {
            clearTimeout(timeout);
            clearInterval(announce);
            channel.onmessage = null;
            error ? reject(error) : resolve(message);
        }
    });
}

async function createWallet(walib, account) {
    var { uid, gid, did } = account;
    var { address, serverRecord } = await walib.create_new_wallet(uid, { gid, did });
    var registerResponse = await walletRecordRPC('/wallet/register', serverRecord);
    if (!registerResponse.ok && registerResponse.status === 401) throw 'OIDC authentication required';
    if (!registerResponse.ok) throw 'cannot register wallet';
    var registrationStatus = await walib.get_uid_registration_status(uid, 10);
    if (registrationStatus === 'not-registered') throw 'wallet not registered';
    if (registrationStatus === 'unknown') throw 'cannot confirm wallet registration';
    return address;
}

async function get_account(req) {
    if (!ctx) throw 'not open';
    var { uid, gid, did, address } = ctx;
    return { uid, gid, did, address };
}

async function call({ cid, args, options }) {
    if (!ctx) throw 'not open';
    var { walib } = ctx;
    return await walib.call(cid, args, options);
}

async function get_wallet() {
    if (!ctx) throw 'not open';
    var { walib } = ctx;
    return await walib.get_wallet();
}

async function get_userinfo(req) {
    if (!ctx) throw 'not open';
    var resp = await rpc('/get-userinfo');
    if (!resp.ok && resp.status === 401) throw 'not authorized';
    if (!resp.ok) throw 'cannot get userinfo';
    var { op, userinfo } = await resp.json();
    return { op, userinfo };
}
