import { sssDistribute, sssRevert } from './dncware-blockchain-browser-api.mjs';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const gf256Exp = [];
const gf256Log = [];

var gfValue = 1;
for (var gfIndex = 0; gfIndex < 255; gfIndex++) {
    gf256Exp[gfIndex] = gfValue;
    gf256Log[gfValue] = gfIndex;
    gfValue <<= 1;
    if (gfValue & 256) gfValue ^= 285;
}

async function uidHandle(uid) {
    if (typeof uid !== 'string' || !uid) throw new Error('invalid uid');
    return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(uid)));
}

export async function passkeyUserHandle(walletAddress) {
    checkString(walletAddress, 'walletAddress');
    return new Uint8Array(await crypto.subtle.digest(
        'SHA-256',
        encoder.encode(`dncware-wallet-passkey/v1\0${walletAddress}`),
    ));
}

export async function walletStorageKey(uid) {
    return `dncware.wallet.v2:${encodeBase64url(await uidHandle(uid))}`;
}

export async function passkeySetupDismissalStorageKey(uid) {
    return `dncware.wallet.passkey-setup-dismissed.v1:${encodeBase64url(await uidHandle(uid))}`;
}

export function createWalletSecrets() {
    var dek = randomBytes(32);
    return { dek, ...splitDEK(dek) };
}

export function splitDEK(dek) {
    check32(dek, 'dek');
    var shares = sssDistribute(dek, 3, 2);
    return { localShare: shares[1], oidcShare: shares[2] };
}

export function bindPasskey(dek, passkeyShare) {
    check32(dek, 'dek');
    check32(passkeyShare, 'passkeyShare');
    var shares = distributeWithFirstShare(dek, passkeyShare, 3);
    return { localShare: shares[1], oidcShare: shares[2] };
}

export function recoverDEK({ passkeyShare = null, localShare = null, oidcShare = null }) {
    var shares = [passkeyShare, localShare, oidcShare];
    if (shares.filter(Boolean).length !== 2) throw new Error('exactly two shares are required');
    for (var [index, share] of shares.entries()) {
        if (share !== null) check32(share, `share${index + 1}`);
    }
    return sssRevert(shares, 3, 2);
}

export async function sealWallet(dek, uid, walletAddress, wallet, { gid = null, did = null } = {}) {
    check32(dek, 'dek');
    checkString(uid, 'uid');
    checkString(walletAddress, 'walletAddress');
    checkString(wallet, 'wallet');
    if (gid !== null && typeof gid !== 'string') throw new Error('invalid gid');
    if (did !== null && typeof did !== 'string') throw new Error('invalid did');
    var iv = randomBytes(12);
    var key = await importDEK(dek);
    var plaintext = encoder.encode(JSON.stringify({ wallet, uid, walletAddress, gid, did }));
    var ciphertext = await crypto.subtle.encrypt({
        name: 'AES-GCM',
        iv,
        additionalData: walletAAD(uid, walletAddress),
    }, key, plaintext);
    return {
        iv: encodeBase64url(iv),
        ciphertext: encodeBase64url(new Uint8Array(ciphertext)),
    };
}

export async function openSealedWallet(dek, uid, walletAddress, sealed) {
    return (await openSealedWalletPayload(dek, uid, walletAddress, sealed)).wallet;
}

export async function openSealedWalletPayload(dek, uid, walletAddress, sealed) {
    check32(dek, 'dek');
    checkString(uid, 'uid');
    checkString(walletAddress, 'walletAddress');
    if (!sealed || typeof sealed !== 'object') throw new Error('invalid sealed wallet');
    var key = await importDEK(dek);
    var plaintext = await crypto.subtle.decrypt({
        name: 'AES-GCM',
        iv: decodeBase64url(sealed.iv),
        additionalData: walletAAD(uid, walletAddress),
    }, key, decodeBase64url(sealed.ciphertext));
    var value = JSON.parse(decoder.decode(plaintext));
    if (value.uid !== uid || value.walletAddress !== walletAddress || typeof value.wallet !== 'string') {
        throw new Error('sealed wallet binding mismatch');
    }
    if (value.gid !== null && typeof value.gid !== 'string') throw new Error('invalid sealed wallet gid');
    if (value.did !== null && typeof value.did !== 'string') throw new Error('invalid sealed wallet did');
    return value;
}

export function serializeLocalRecord({ uid, walletAddress, passkeyCredentialId = null, localShare, sealed }) {
    checkString(uid, 'uid');
    checkString(walletAddress, 'walletAddress');
    check32(localShare, 'localShare');
    return JSON.stringify({
        version: 2,
        uid,
        walletAddress,
        passkeyCredentialId,
        localShare: encodeBase64url(localShare),
        sealed,
    });
}

export function parseLocalRecord(value) {
    var record = JSON.parse(value);
    if (record?.version !== 2) throw new Error('unsupported wallet record version');
    checkString(record.uid, 'uid');
    checkString(record.walletAddress, 'walletAddress');
    if (record.passkeyCredentialId !== null && typeof record.passkeyCredentialId !== 'string') {
        throw new Error('invalid passkeyCredentialId');
    }
    if (!record.sealed || typeof record.sealed !== 'object') throw new Error('invalid sealed wallet');
    var localShare = decodeBase64url(record.localShare);
    check32(localShare, 'localShare');
    var iv = decodeBase64url(record.sealed.iv);
    if (iv.length !== 12) throw new Error('invalid sealed wallet IV');
    if (decodeBase64url(record.sealed.ciphertext).length < 16) throw new Error('invalid sealed wallet ciphertext');
    return { ...record, localShare };
}

export function encodeBase64url(bytes) {
    if (!(bytes instanceof Uint8Array)) throw new Error('invalid bytes');
    var value = '';
    for (var byte of bytes) value += String.fromCharCode(byte);
    return btoa(value).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function decodeBase64url(value) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('invalid base64url');
    var padded = value.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
    return Uint8Array.from(atob(padded), character => character.charCodeAt(0));
}

function walletAAD(uid, walletAddress) {
    return concatBytes(
        encoder.encode('dncware-wallet/v2'),
        new Uint8Array([0]),
        encoder.encode(uid),
        new Uint8Array([0]),
        encoder.encode(walletAddress),
    );
}

function concatBytes(...values) {
    var result = new Uint8Array(values.reduce((length, value) => length + value.length, 0));
    var offset = 0;
    for (var value of values) {
        result.set(value, offset);
        offset += value.length;
    }
    return result;
}

function randomBytes(length) {
    return crypto.getRandomValues(new Uint8Array(length));
}

function distributeWithFirstShare(data, firstShare, shareCount) {
    if (!(data instanceof Uint8Array) || !(firstShare instanceof Uint8Array)) {
        throw new Error('invalid share input');
    }
    if (data.length !== firstShare.length) throw new Error('share length mismatch');
    if (!Number.isSafeInteger(shareCount) || shareCount < 1 || shareCount > 255) {
        throw new Error('invalid share count');
    }
    var shares = Array.from({ length: shareCount }, () => new Uint8Array(data.length));
    for (var byteIndex = 0; byteIndex < data.length; byteIndex++) {
        var slope = data[byteIndex] ^ firstShare[byteIndex];
        for (var shareIndex = 0; shareIndex < shareCount; shareIndex++) {
            var value = data[byteIndex];
            if (slope !== 0) {
                value ^= gf256Exp[(gf256Log[slope] + gf256Log[shareIndex + 1]) % 255];
            }
            shares[shareIndex][byteIndex] = value;
        }
    }
    return shares;
}

async function importDEK(dek) {
    return await crypto.subtle.importKey('raw', dek, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

function check32(value, name) {
    if (!(value instanceof Uint8Array) || value.length !== 32) throw new Error(`invalid ${name}`);
}

function checkString(value, name) {
    if (typeof value !== 'string' || !value) throw new Error(`invalid ${name}`);
}

function equalBytes(first, second) {
    var difference = first.length ^ second.length;
    for (var i = 0; i < Math.min(first.length, second.length); i++) difference |= first[i] ^ second[i];
    return difference === 0;
}