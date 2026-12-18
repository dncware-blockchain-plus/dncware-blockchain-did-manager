import { decodeBase64url, encodeBase64url, passkeyUserHandle } from './wallet-crypto.mjs';

const PRF_INPUT = new TextEncoder().encode('dncware-wallet-prf/v1');

export class PasskeyPRFUnavailableError extends Error {
    constructor() {
        super('passkey PRF result is unavailable');
        this.name = 'PasskeyPRFUnavailableError';
    }
}

export async function getPRFCapability(publicKeyCredential = globalThis.PublicKeyCredential) {
    if (!publicKeyCredential) return false;
    if (typeof publicKeyCredential.getClientCapabilities !== 'function') return null;
    try {
        var capabilities = await publicKeyCredential.getClientCapabilities();
        return capabilities['extension:prf'] ?? null;
    } catch (err) {
        return null;
    }
}

export async function ensurePRFCapability(publicKeyCredential = globalThis.PublicKeyCredential) {
    if (await getPRFCapability(publicKeyCredential) === false) {
        throw new Error('このブラウザーまたは認証器はパスキーPRFに対応していません');
    }
}

export async function registerPasskey({ walletAddress, label, credentials = globalThis.navigator?.credentials, confirmPRFCheck = null }) {
    if (typeof walletAddress !== 'string' || !walletAddress) throw new Error('invalid walletAddress');
    if (typeof label !== 'string' || !label) throw new Error('invalid passkey label');
    checkCredentialManager(credentials);
    var accountName = `wallet:${walletAddress}`;
    var credential;
    try {
        credential = await credentials.create({
            publicKey: {
                challenge: randomChallenge(),
                rp: { name: 'DNCWARE Wallet' },
                user: {
                    id: toArrayBuffer(await passkeyUserHandle(walletAddress)),
                    name: accountName,
                    displayName: accountName,
                },
                pubKeyCredParams: [
                    { type: 'public-key', alg: -7 },
                    { type: 'public-key', alg: -257 },
                ],
                timeout: 60000,
                attestation: 'none',
                authenticatorSelection: {
                    residentKey: 'required',
                    requireResidentKey: true,
                    userVerification: 'required',
                },
                extensions: prfExtension(),
            },
        });
    } catch (err) {
        throw normalizePasskeyOperationError(err);
    }
    checkPublicKeyCredential(credential);
    if (credential.getClientExtensionResults().prf?.enabled === false) {
        throw new Error('このブラウザーまたは認証器はパスキーPRFに対応していません');
    }
    var transports = credential.response.getTransports?.() ?? null;
    var id = encodeBase64url(new Uint8Array(credential.rawId));
    var authenticate = () => authenticatePasskey({ id, transports, credentials });
    var result = confirmPRFCheck === null
        ? await authenticate()
        : await confirmPRFCheck(authenticate);
    if (result.id !== id) throw new Error('passkey credential mismatch');
    return { ...result, label, transports };
}

export async function authenticatePasskey({ id = null, ids = null, transports = null, credentials = globalThis.navigator?.credentials } = {}) {
    checkCredentialManager(credentials);
    if (id !== null && ids !== null) throw new Error('cannot combine passkey id and ids');
    var publicKey = {
        challenge: randomChallenge(),
        timeout: 60000,
        userVerification: 'required',
        extensions: prfExtension(),
    };
    if (ids !== null) {
        if (!Array.isArray(ids) || ids.length === 0 || ids.some(value => typeof value !== 'string' || !value)) {
            throw new Error('invalid passkey ids');
        }
        publicKey.allowCredentials = ids.map(value => ({
            type: 'public-key',
            id: toArrayBuffer(decodeBase64url(value)),
        }));
    } else if (id !== null) {
        publicKey.allowCredentials = [{
            type: 'public-key',
            id: toArrayBuffer(decodeBase64url(id)),
            ...(transports ? { transports } : {}),
        }];
    }
    var credential;
    try {
        credential = await credentials.get({ publicKey });
    } catch (err) {
        throw normalizePasskeyOperationError(err);
    }
    checkPublicKeyCredential(credential);
    var first = credential.getClientExtensionResults().prf?.results?.first;
    var passkeyShare = toUint8Array(first);
    if (passkeyShare.length !== 32) throw new PasskeyPRFUnavailableError();
    var userHandle = credential.response.userHandle == null
        ? null
        : new Uint8Array(credential.response.userHandle);
    return {
        id: encodeBase64url(new Uint8Array(credential.rawId)),
        passkeyShare,
        userHandle,
    };
}

function prfExtension() {
    return { prf: { eval: { first: toArrayBuffer(PRF_INPUT) } } };
}

function randomChallenge() {
    return toArrayBuffer(crypto.getRandomValues(new Uint8Array(32)));
}

function checkCredentialManager(credentials) {
    if (!credentials || typeof credentials.create !== 'function' || typeof credentials.get !== 'function') {
        throw new Error('このブラウザーではパスキーを利用できません');
    }
}

function normalizePasskeyOperationError(error) {
    if (error?.name === 'AbortError' || error?.name === 'NotAllowedError') {
        return new Error('パスキーの操作がキャンセルされたか、認証器で許可されませんでした', { cause: error });
    }
    if (error?.name === 'NotSupportedError') {
        return new Error('このブラウザーまたは認証器ではパスキーを利用できません', { cause: error });
    }
    return error;
}

function checkPublicKeyCredential(credential) {
    if (!credential || credential.type !== 'public-key' || !(credential.rawId instanceof ArrayBuffer)) {
        throw new Error('invalid WebAuthn credential');
    }
    if (typeof credential.getClientExtensionResults !== 'function') throw new Error('invalid WebAuthn extensions');
}

function toArrayBuffer(bytes) {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function toUint8Array(value) {
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new PasskeyPRFUnavailableError();
}