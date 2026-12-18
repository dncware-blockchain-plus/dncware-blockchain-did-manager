import { authenticatePasskey, ensurePRFCapability, getPRFCapability, registerPasskey } from '/dist/passkey-prf.mjs';
import { getPasskeyDefaultLabel, PASSKEY_PRF_CONFIRMATION_LABEL, PASSKEY_PRF_CONFIRMATION_MESSAGE } from '/dist/common.mjs';
import init_walib from '/dist/wallet-lib.mjs';
import {
    openSealedWalletPayload,
    parseLocalRecord,
    recoverDEK,
    walletStorageKey,
} from '/dist/wallet-crypto.mjs';

const REQUEST_KEY = 'dncware.wallet.unlock.request';
const MODE_KEY = 'dncware.wallet.unlock.mode';
const OIDC_LOGIN_KEY = 'dncware.wallet.unlock.oidc-login';
const screenTitleElement = document.querySelector('#screen-title');
const statusElement = document.querySelector('#status');
const actionsElement = document.querySelector('#actions');
const providersElement = document.querySelector('#providers');
const passkeyLabelDialog = document.querySelector('#passkey-label-dialog');
const passkeyLabelForm = document.querySelector('#passkey-label-form');
const passkeyLabelCancelButton = document.querySelector('#passkey-label-cancel');
const passkeyLabelInput = document.querySelector('#passkey-label');
const passkeyButton = document.querySelector('#passkey');
const oidcButton = document.querySelector('#oidc');
const cancelButton = document.querySelector('#cancel');
const requestId = location.hash.slice(1) || sessionStorage.getItem(REQUEST_KEY);

if (!requestId || !/^[A-Za-z0-9_-]{43}$/.test(requestId)) {
    showError('無効な解錠要求です。');
    throw new Error('invalid unlock request');
}

sessionStorage.setItem(REQUEST_KEY, requestId);
history.replaceState(null, '', location.pathname);

const channel = new BroadcastChannel(`dncware-wallet-unlock:${requestId}`);
var challenge;
var started = false;
var commandSent = false;
var navigating = false;
var readyTimer = setInterval(sendReady, 250);
channel.onmessage = event => {
    var message = event.data;
    if (!message || message.requestId !== requestId) return;
    if (message.type === 'frame-ready') {
        challenge = message.challenge;
        if (!started) start();
        return;
    }
    if (message.challenge !== challenge) return;
    if (message.type === 'complete') finish();
    if (message.type === 'error') {
        var error = message.error || 'ウォレットを開けませんでした。';
        console.error('ウォレットフレームでの解錠に失敗しました:', error);
        showError(error);
    }
    if (message.type === 'passkey-setup') void showPasskeySetup(message.uid, message.walletAddress);
    if (message.type === 'passkey-setup-error') {
        void showPasskeySetup(message.uid, message.walletAddress, message.error || 'パスキーを設定できませんでした。');
    }
};
sendReady();

passkeyButton.onclick = () => openLocalWalletWithPasskey();
oidcButton.onclick = selectOIDC;
cancelButton.onclick = () => {
    sendCommand({ type: 'cancel' });
    window.close();
};
window.addEventListener('pagehide', () => {
    if (!commandSent && !navigating && challenge) {
        channel.postMessage({ type: 'cancel', requestId, challenge });
    }
    clearInterval(readyTimer);
    channel.close();
});

async function start() {
    started = true;
    try {
        var mode = sessionStorage.getItem(MODE_KEY);
        if (mode === 'oidc') {
            if (await getLocalWalletRecord() === null) return await showRecoveryChoices();
            return await selectOIDC();
        }
        if (mode === 'recover') {
            return await showRecoveryChoices({ oidcConfirmed: true });
        }
        if (mode === 'create') {
            if (!await isOIDCLoggedIn()) return await showOIDCProviders('create');
            return sendCommand({ type: 'create' });
        }
        var localRecord = await getLocalWalletRecord();
        if (localRecord === null) return await showRecoveryChoices();
        var storedPasskeyIds = getStoredPasskeyIds();
        if (localRecord === undefined && storedPasskeyIds?.length === 0) return await selectOIDC();
        if (localRecord?.passkeyCredentialId === null) return await selectOIDC();
        var capability = await getPRFCapability();
        if (capability === false) return await selectOIDC();
        await showInitialUnlockChoices();
    } catch (err) {
        showLoggedError('ウォレット解錠画面の初期化に失敗しました:', err);
    }
}

async function showInitialUnlockChoices(error = null) {
    var credentialIds = getStoredPasskeyIds();
    var hasStoredPasskeys = credentialIds.length > 0;
    statusElement.classList.toggle('error', error !== null);
    statusElement.textContent = error || '使用する解錠方法を選択してください。';
    passkeyButton.textContent = 'パスキーで開く';
    passkeyButton.disabled = false;
    passkeyButton.hidden = !hasStoredPasskeys;
    passkeyButton.onclick = hasStoredPasskeys
        ? () => openLocalWalletWithPasskey({ credentialIds })
        : null;
    passkeyButton.classList.remove('dnc-button--primary');
    oidcButton.classList.remove('dnc-button--primary');
    oidcButton.hidden = true;
    actionsElement.hidden = false;
    await populateProviders('oidc');
    providersElement.querySelectorAll('.dnc-button--primary').forEach(button => {
        button.classList.remove('dnc-button--primary');
    });
    providersElement.hidden = false;
}

async function getLocalWalletRecord() {
    var response = await fetch('/get-account', { method: 'post' });
    if (!response.ok) return undefined;
    var account = await response.json();
    if (account.status !== 'ok') return undefined;
    var value = localStorage.getItem(await walletStorageKey(account.uid));
    return value === null ? null : parseLocalRecord(value);
}

function getStoredPasskeyIds() {
    var records = getStoredWalletRecords();
    return records.map(record => record.passkeyCredentialId).filter(id => id !== null);
}

function getStoredWalletRecordByCredentialId(credentialId) {
    var records = getStoredWalletRecords();
    return records.find(record => record.passkeyCredentialId === credentialId) ?? null;
}

function getStoredWalletRecords() {
    var records = [];
    for (var index = 0; index < localStorage.length; index++) {
        var key = localStorage.key(index);
        if (!key?.startsWith('dncware.wallet.v2:')) continue;
        try {
            var value = localStorage.getItem(key);
            if (value !== null) records.push(parseLocalRecord(value));
        } catch (err) {
            throw new Error('ローカルウォレット記録を読み取れません。記録が壊れている可能性があります。', { cause: err });
        }
    }
    return records;
}

async function showRecoveryChoices({ oidcConfirmed = false } = {}) {
    try {
        var credentialIds = await getRecoveryCredentialIds();
    } catch (err) {
        showLoggedError('復旧用パスキー情報の取得に失敗しました:', err);
        passkeyButton.hidden = true;
        oidcButton.classList.add('dnc-button--primary');
        oidcButton.hidden = false;
        oidcButton.textContent = '新規ウォレットを作成';
        oidcButton.onclick = beginNewWalletCreation;
        actionsElement.hidden = false;
        return;
    }
    if (credentialIds.length > 0) {
        statusElement.textContent = oidcConfirmed
            ? 'ログインが完了しました。復旧に使用するパスキーを確認してください。'
            : 'このブラウザーのウォレットデータがありません。';
        passkeyButton.classList.remove('dnc-button--primary');
        passkeyButton.hidden = false;
        passkeyButton.textContent = 'パスキーで復旧を試す';
        passkeyButton.onclick = () => beginPasskeyRecovery(credentialIds);
    } else {
        statusElement.textContent = 'このアカウントには復旧用パスキーが設定されたウォレットがありません。';
        passkeyButton.hidden = true;
    }
    oidcButton.classList.toggle('dnc-button--primary', credentialIds.length === 0);
    oidcButton.hidden = false;
    oidcButton.textContent = '新規ウォレットを作成';
    oidcButton.onclick = beginNewWalletCreation;
    actionsElement.hidden = false;
}

async function getRecoveryCredentialIds() {
    var response = await fetch('/wallet-record/passkeys', {
        method: 'post',
        headers: { 'X-DNCWARE-CSRF': '1' },
    });
    if (!response.ok) throw new Error('復旧用パスキーの情報を取得できませんでした');
    var { passkeys } = await response.json();
    if (!Array.isArray(passkeys) || passkeys.some(passkey => typeof passkey?.credentialId !== 'string' || !passkey.credentialId)) {
        throw new Error('復旧用パスキーの情報が不正です');
    }
    return passkeys.map(passkey => passkey.credentialId);
}

async function beginPasskeyRecovery(credentialIds) {
    setBusy('ログイン状態を確認しています');
    try {
        if (!await isOIDCLoggedIn()) return await showOIDCProviders('recover');
        await recoverWalletWithPasskey({ credentialIds });
    } catch (err) {
        showError(err.message || String(err));
        actionsElement.hidden = false;
    }
}

async function beginNewWalletCreation() {
    setBusy('ログイン状態を確認しています');
    try {
        if (!await isOIDCLoggedIn()) return await showOIDCProviders('create');
        sendCommand({ type: 'create' });
    } catch (err) {
        showError(err.message || String(err));
        actionsElement.hidden = false;
    }
}

async function showPasskeySetup(uid, walletAddress, error = null) {
    if (typeof uid !== 'string' || !uid || typeof walletAddress !== 'string' || !walletAddress) {
        return showError('パスキー設定の対象が不正です。');
    }
    commandSent = false;
    screenTitleElement.textContent = 'パスキーを設定';
    document.title = 'パスキーを設定';
    cancelButton.hidden = false;
    cancelButton.textContent = '今後表示しない';
    cancelButton.onclick = () => sendCommand({ type: 'dismiss-passkey-setup' });
    statusElement.classList.toggle('error', error !== null);
    statusElement.textContent = error || 'パスキーでウォレットを開けるように設定しますか？';
    passkeyButton.classList.add('dnc-button--primary');
    passkeyButton.hidden = false;
    passkeyButton.textContent = '設定';
    passkeyButton.onclick = () => beginPasskeySetup(uid, walletAddress);
    oidcButton.classList.remove('dnc-button--primary');
    oidcButton.hidden = false;
    oidcButton.textContent = 'あとで';
    oidcButton.onclick = () => sendCommand({ type: 'skip-passkey' });
    actionsElement.hidden = false;
}

async function beginPasskeySetup(uid, walletAddress) {
    try {
        passkeyButton.disabled = true;
        await ensurePRFCapability();
        var label = await showPasskeyLabelDialog(getPasskeyDefaultLabel(walletAddress));
        if (label !== null) {
            passkeyButton.disabled = false;
            await setupPasskey(uid, walletAddress, label);
        }
    } catch (err) {
        showPasskeySetup(uid, walletAddress, err.message || String(err));
    } finally {
        passkeyButton.disabled = false;
    }
}

async function showPasskeyLabelDialog(initialLabel) {
    passkeyLabelInput.value = initialLabel;
    passkeyLabelDialog.showModal();
    passkeyLabelInput.focus();
    passkeyLabelInput.setSelectionRange(0, 0);
    passkeyLabelInput.scrollLeft = 0;
    return await new Promise(resolve => {
        var close = value => {
            passkeyLabelDialog.close();
            resolve(value);
        };
        passkeyLabelForm.onsubmit = event => {
            event.preventDefault();
            var label = passkeyLabelInput.value.trim();
            if (!label) return passkeyLabelInput.focus();
            close(label);
        };
        passkeyLabelCancelButton.onclick = () => {
            close(null);
        };
        passkeyLabelDialog.oncancel = event => {
            event.preventDefault();
            close(null);
        };
    });
}

async function setupPasskey(uid, walletAddress, label) {
    setBusy('パスキーを設定しています');
    try {
        await ensurePRFCapability();
        var credential = await registerPasskey({
            walletAddress,
            label,
            confirmPRFCheck: confirmPasskeyPRFCheck,
        });
        var passkeyShare = credential.passkeyShare;
        try {
            sendCommand({
                type: 'setup-passkey',
                credential: {
                    id: credential.id,
                    label: credential.label,
                    transports: credential.transports,
                },
                passkeyShare,
            });
        } finally {
            passkeyShare.fill(0);
        }
    } catch (err) {
        showPasskeySetup(uid, walletAddress, err.message || String(err));
    }
}

function confirmPasskeyPRFCheck(authenticate) {
    return new Promise((resolve, reject) => {
        statusElement.classList.remove('error');
        statusElement.textContent = PASSKEY_PRF_CONFIRMATION_MESSAGE;
        passkeyButton.classList.add('dnc-button--primary');
        passkeyButton.hidden = false;
        passkeyButton.textContent = PASSKEY_PRF_CONFIRMATION_LABEL;
        passkeyButton.onclick = () => {
            cancelButton.hidden = true;
            setBusy('パスキーのPRF機能を確認しています');
            try {
                resolve(authenticate());
            } catch (err) {
                reject(err);
            }
        };
        oidcButton.hidden = true;
        cancelButton.hidden = false;
        actionsElement.hidden = false;
    });
}

async function openLocalWalletWithPasskey({ credentialIds = null } = {}) {
    setBusy('パスキーを確認しています');
    var passkeyShare;
    var dek;
    try {
        var assertion = await authenticatePasskey({ ids: credentialIds });
        passkeyShare = assertion.passkeyShare;
        var record = getStoredWalletRecordByCredentialId(assertion.id);
        if (record !== null) {
            dek = recoverDEK({ passkeyShare, localShare: record.localShare });
            var payload = await openSealedWalletPayload(dek, record.uid, record.walletAddress, record.sealed);
            if (typeof payload.did !== 'string' || !payload.did) throw new Error('ウォレットのDID情報がありません');
            if (await isWalletUnregistered(record.uid, record.walletAddress, payload.wallet)) {
                localStorage.removeItem(await walletStorageKey(record.uid));
                var error = new Error('ウォレットに対応するUIDがブロックチェーンに登録されていないため、このブラウザーのウォレット記録を削除しました。');
                console.error('パスキーでのローカルウォレット解錠に失敗しました:', error);
                return await showInitialUnlockChoices(error.message);
            }
            return sendCommand({
                type: 'wallet',
                uid: record.uid,
                walletAddress: record.walletAddress,
                wallet: payload.wallet,
                gid: payload.gid,
                did: payload.did,
            });
        }
        throw new Error('選択したパスキーに対応する、このブラウザーのウォレット記録が見つかりません。別のパスキーを選択したか、ウォレット記録が削除されています。');
    } catch (err) {
        showLoggedError('パスキーでのローカルウォレット解錠に失敗しました:', err);
        actionsElement.hidden = false;
        providersElement.hidden = false;
    } finally {
        dek?.fill(0);
        passkeyShare?.fill(0);
    }
}

async function recoverWalletWithPasskey({ credentialIds }) {
    setBusy('復旧用パスキーを確認しています');
    var passkeyShare;
    try {
        var assertion = await authenticatePasskey({ ids: credentialIds });
        passkeyShare = assertion.passkeyShare;
        sendCommand({ type: 'recover', credentialId: assertion.id, passkeyShare });
    } catch (err) {
        console.error('パスキーによるウォレット復旧に失敗しました:', err);
        if (err?.cause?.name === 'AbortError' || err?.cause?.name === 'NotAllowedError') {
            showError('復旧用パスキーを確認できませんでした。登録時に使用したパスキーがこのブラウザーまたは端末で利用できることを確認してください。');
        } else {
            showError(err.message || String(err));
        }
        actionsElement.hidden = false;
    } finally {
        passkeyShare?.fill(0);
    }
}

async function selectOIDC() {
    sessionStorage.setItem(MODE_KEY, 'oidc');
    setBusy('ログイン状態を確認しています');
    try {
        if (await isOIDCLoggedIn()) return sendCommand({ type: 'oidc' });
        await showOIDCProviders('oidc');
    } catch (err) {
        showError(err.message || String(err));
    }
}

async function isOIDCLoggedIn() {
    var response = await fetch('/oidc/is-logged-in', { method: 'post' });
    if (!response.ok) throw new Error('ログイン状態を確認できませんでした');
    var { logged_in } = await response.json();
    return logged_in === true;
}

async function showOIDCProviders(mode) {
    sessionStorage.setItem(MODE_KEY, mode);
    await populateProviders(mode);
    statusElement.textContent = mode === 'recover'
        ? '既存ウォレットの復旧にはログインが必要です。'
        : mode === 'create'
            ? '新規ウォレットの作成にはログインが必要です。'
            : 'ログイン方法を選択してください。';
    providersElement.hidden = false;
}

async function populateProviders(mode) {
    var configResponse = await fetch('/api/oidc-config');
    if (!configResponse.ok) throw new Error('ログイン方法を取得できませんでした');
    var { IDPS } = await configResponse.json();
    var providers = Object.entries(IDPS);
    providersElement.replaceChildren();
    for (var [name, config] of providers) {
        var link = document.createElement('a');
        link.className = `provider dnc-button dnc-button--block${providers.length === 1 ? ' dnc-button--primary' : ''}`;
        link.href = `/oidc/${encodeURIComponent(name)}/login?callback=unlock`;
        link.textContent = config.display_name || name;
        link.onclick = () => {
            sessionStorage.setItem(MODE_KEY, mode);
            sessionStorage.setItem(OIDC_LOGIN_KEY, '1');
            navigating = true;
        };
        providersElement.appendChild(link);
    }
}

async function isWalletUnregistered(uid, walletAddress, wallet) {
    var response = await fetch('/blockchain-config', { cache: 'no-store' });
    if (!response.ok) throw new Error('Blockchain設定を取得できませんでした');
    var walib = await init_walib(await response.json());
    await walib.use_wallet(uid, wallet, walletAddress);
    return await walib.get_uid_registration_status(uid, 3) === 'not-registered';
}

function sendCommand(command) {
    commandSent = true;
    clearInterval(readyTimer);
    actionsElement.hidden = true;
    providersElement.hidden = true;
    statusElement.textContent = 'ウォレットを検証しています';
    if ((command.type === 'oidc' || command.type === 'create') && sessionStorage.getItem(OIDC_LOGIN_KEY) === '1') {
        command.promptPasskeySetup = true;
    }
    channel.postMessage({ ...command, requestId, challenge });
}

function sendReady() {
    channel.postMessage({ type: 'popup-ready', requestId });
}

function setBusy(message) {
    statusElement.classList.remove('error');
    statusElement.textContent = message;
    actionsElement.hidden = true;
    providersElement.hidden = true;
}

function showError(message) {
    statusElement.textContent = message;
    statusElement.classList.add('error');
}

function showLoggedError(context, error) {
    console.error(context, error);
    showError(error?.message || String(error));
}

function finish() {
    sessionStorage.removeItem(REQUEST_KEY);
    sessionStorage.removeItem(MODE_KEY);
    sessionStorage.removeItem(OIDC_LOGIN_KEY);
    statusElement.textContent = 'ウォレットを開きました。';
    window.close();
}