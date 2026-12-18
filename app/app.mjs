// Copyright (c) 2025-2026 Toshiba Corporation.
// This source code is licensed under the MIT license.

import init_walib from '/dist/wallet-lib.mjs';
import { getPasskeyDefaultLabel, PASSKEY_PRF_CONFIRMATION_LABEL, PASSKEY_PRF_CONFIRMATION_MESSAGE } from '/dist/common.mjs';
import { ensurePRFCapability, registerPasskey } from '/dist/passkey-prf.mjs';

// ヘルパー関数群
function createElement(html) {
    const div = document.createElement('div');
    div.innerHTML = html.trim();
    hideDecorativeIcons(div);
    return div.firstChild;
}

function hideDecorativeIcons(root = document) {
    if (root instanceof Element && root.matches('i.bi')) root.setAttribute('aria-hidden', 'true');
    root.querySelectorAll('i.bi').forEach(icon => icon.setAttribute('aria-hidden', 'true'));
}

function positionInputAtStart(input) {
    requestAnimationFrame(() => {
        input.setSelectionRange(0, 0);
        input.scrollLeft = 0;
    });
}

hideDecorativeIcons();
new MutationObserver(records => {
    for (const record of records) {
        for (const node of record.addedNodes) {
            if (node instanceof Element) hideDecorativeIcons(node);
        }
    }
}).observe(document.body, { childList: true, subtree: true });

function setupInvalidTooltip(input) {
    function setInvalid(msg) {
        input.classList.add('is-invalid');
        input.setAttribute('aria-invalid', 'true');
        const tooltip = input.parentElement.querySelector('.invalid-tooltip');
        if (tooltip) {
            tooltip.innerText = msg;
        }
        input.addEventListener('input', () => {
            input.classList.remove('is-invalid');
            input.setAttribute('aria-invalid', 'false');
        }, { once: true });
    }
    return { setInvalid };
}

function addPasswordFormControl(container, label) {
    const fieldName = container.getAttribute('name');
    const inputId = `export-${fieldName}-input`;
    const errorId = `export-${fieldName}-error`;
    container.innerHTML = `
        <div class="input-group has-validation">
            <div class="form-floating">
                <input id="${inputId}" type="password" class="form-control border-end-0" placeholder="." aria-describedby="${errorId}" aria-invalid="false">
                <label for="${inputId}">${label}</label>
            </div>
            <button type="button" class="password-visibility-toggle input-group-text border-start-0 dnc-icon-button" aria-label="${label}を表示" aria-pressed="false">
                <i class="bi bi-eye-slash-fill"></i>
            </button>
            <div id="${errorId}" class="invalid-tooltip" role="alert"></div>
        </div>
    `;
    
    const input = container.querySelector('input');
    const visibilityButton = container.querySelector('.password-visibility-toggle');
    const icon = visibilityButton.querySelector('i');
    
    visibilityButton.onclick = () => {
        const visible = input.type === 'password';
        input.type = visible ? 'text' : 'password';
        icon.classList.toggle('bi-eye-slash-fill', !visible);
        icon.classList.toggle('bi-eye-fill', visible);
        visibilityButton.setAttribute('aria-pressed', String(visible));
        visibilityButton.setAttribute('aria-label', `${label}を${visible ? '隠す' : '表示'}`);
    };
    
    const { setInvalid } = setupInvalidTooltip(input);
    return { setInvalid, input, element: container };
}

function addPasswordRealtimeValidation(passwordForm, confirmForm) {
    function validate() {
        const password = passwordForm.input.value;
        const confirm = confirmForm.input.value;
        
        if (confirm && password !== confirm) {
            confirmForm.setInvalid('パスワードが一致しません');
        }
    }
    
    passwordForm.input.addEventListener('input', validate);
    confirmForm.input.addEventListener('input', validate);
}

function showModal(element, initialFocus = null) {
    document.body.appendChild(element);
    const modal = new bootstrap.Modal(element);
    if (initialFocus) {
        element.addEventListener('shown.bs.modal', () => initialFocus.focus(), { once: true });
    }
    modal.show();
    
    element.addEventListener('hidden.bs.modal', () => {
        document.body.removeChild(element);
    });
    
    return modal;
}

async function hideModal(modal, element) {
    const hidden = new Promise(resolve => element.addEventListener('hidden.bs.modal', resolve, { once: true }));
    modal.hide();
    await hidden;
}

async function showConfirmDialog(msg, options = {}) {
    const div = createElement(`
        <div class="modal fade" data-bs-backdrop="static" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title">
            <div class="modal-dialog modal-dialog-centered">
                <div class="modal-content">
                    <div class="modal-header">
                        <h2 id="confirm-dialog-title" class="modal-title fs-5">${options.title || '確認'}</h2>
                    </div>
                    <div class="modal-body text-break">
                        <p>${msg}</p>
                    </div>
                    <div class="modal-footer">
                        ${options.cancelable ? '<button name="cancel" type="button" class="btn btn-secondary dnc-button dnc-button--cancel">キャンセル</button>' : ''}
                        <button name="ok" type="button" class="btn btn-primary dnc-button dnc-button--primary">${options.confirmLabel || '確認'}</button>
                    </div>
                </div>
            </div>
        </div>
    `);
    
    const shown = new Promise(resolve => div.addEventListener('shown.bs.modal', resolve, { once: true }));
    const confirmButton = div.querySelector('[name=ok]');
    const modal = showModal(div, options.cancelable ? div.querySelector('[name=cancel]') : confirmButton);
    
    return new Promise((resolve, reject) => {
        var result = false;
        var close = async value => {
            result = value;
            await shown;
            modal.hide();
        };
        div.querySelector('[name=ok]').onclick = () => {
            if (typeof options.onConfirm !== 'function') return close(true);
            var operation;
            try {
                operation = options.onConfirm();
            } catch (err) {
                void close(true);
                reject(err);
                return;
            }
            void close(true);
            Promise.resolve(operation).then(resolve, reject);
        };
        if (options.cancelable) {
            div.querySelector('[name=cancel]').onclick = () => close(false);
        }
        div.addEventListener('hidden.bs.modal', () => {
            if (typeof options.onConfirm !== 'function') resolve(result);
        });
    });
}

async function showPasskeyLabelDialog(initialLabel) {
    const inputId = `passkey-label-${crypto.randomUUID()}`;
    const errorId = `${inputId}-error`;
    const div = createElement(`
        <div class="modal fade" data-bs-backdrop="static" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="passkey-label-dialog-title">
            <div class="modal-dialog modal-dialog-centered">
                <div class="modal-content">
                    <div class="modal-header">
                        <h2 id="passkey-label-dialog-title" class="modal-title fs-5"><i class="bi bi-key me-2"></i>パスキー設定</h2>
                    </div>
                    <div class="modal-body">
                        <div class="form-floating">
                            <input id="${inputId}" name="label" class="form-control passkey-label-input" maxlength="64" placeholder="パスキー名" required aria-invalid="false">
                            <label for="${inputId}">パスキー名</label>
                            <div id="${errorId}" class="invalid-feedback" role="alert"></div>
                        </div>
                    </div>
                    <div class="modal-footer">
                        <button type="button" name="cancel" class="btn btn-secondary dnc-button dnc-button--cancel">キャンセル</button>
                        <button type="button" name="ok" class="btn btn-primary dnc-button dnc-button--primary">設定</button>
                    </div>
                </div>
            </div>
        </div>
    `);
    const input = div.querySelector('[name=label]');
    const errorElement = div.querySelector('.invalid-feedback');
    input.value = initialLabel;
    input.addEventListener('focus', () => positionInputAtStart(input), { once: true });
    const shown = new Promise(resolve => div.addEventListener('shown.bs.modal', resolve, { once: true }));
    const modal = showModal(div, input);
    return await new Promise(resolve => {
        var result = null;
        div.querySelector('[name=ok]').onclick = async () => {
            var label = input.value.trim();
            if (!label) {
                input.classList.add('is-invalid');
                input.setAttribute('aria-invalid', 'true');
                input.setAttribute('aria-describedby', errorId);
                errorElement.textContent = 'パスキー名を入力してください。';
                input.addEventListener('input', () => {
                    input.classList.remove('is-invalid');
                    input.setAttribute('aria-invalid', 'false');
                    input.removeAttribute('aria-describedby');
                    errorElement.textContent = '';
                }, { once: true });
                input.focus();
                return;
            }
            result = label;
            await shown;
            modal.hide();
        };
        div.querySelector('[name=cancel]').onclick = async () => {
            result = null;
            await shown;
            modal.hide();
        };
        div.addEventListener('hidden.bs.modal', () => resolve(result));
    });
}

var sessionExpiryRedirect;

async function redirectToLoginAfterSessionExpiry() {
    if (sessionExpiryRedirect) return await sessionExpiryRedirect;
    sessionExpiryRedirect = (async () => {
        await showConfirmDialog('セッションの有効期限が切れました。ログイン画面に移動します。');
        location.replace('/app-login');
        await new Promise(() => {});
    })();
    return await sessionExpiryRedirect;
}

async function ensureSessionActive() {
    try {
        var response = await fetch('/oidc/is-logged-in', { method: 'post' });
        if (!response.ok) throw new Error('ログイン状態を確認できませんでした');
        var { logged_in } = await response.json();
        if (logged_in !== true) {
            await redirectToLoginAfterSessionExpiry();
            return false;
        }
        return true;
    } catch (error) {
        console.error('ログイン状態の確認エラー:', error);
    }
    await showConfirmDialog('ログイン状態を確認できませんでした。');
    return false;
}

// ウォレットエクスポート機能
async function showExportWalletModal(walib, uid, did) {
    const div = createElement(`
        <div class="modal fade" data-bs-backdrop="static" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="export-wallet-dialog-title">
            <div class="modal-dialog modal-dialog-centered">
                <div class="modal-content">
                    <div class="modal-header">
                        <h2 id="export-wallet-dialog-title" class="modal-title fs-5">
                            <i class="bi bi-download me-2"></i>
                            ウォレットエクスポート
                        </h2>
                        <a name="download" download href="#" class="d-none">download</a>
                    </div>
                    <div class="modal-body">
                        <div class="alert alert-info" role="alert">
                            <i class="bi bi-info-circle me-2"></i>
                            ウォレットを暗号化してファイルにエクスポートします。パスワードは安全に保管してください。
                        </div>
                        <form novalidate onsubmit="return false">
                            <div name="password" class="mb-3"></div>
                            <div name="confirm" class="mb-3"></div>
                        </form>
                    </div>
                    <div class="modal-footer">
                        <button type="button" name="cancel" class="btn btn-secondary dnc-button dnc-button--cancel">
                            <i class="bi bi-x-circle me-2"></i>キャンセル
                        </button>
                        <button type="button" name="export" class="btn btn-success dnc-button dnc-button--primary">
                            <i class="bi bi-download me-2"></i>エクスポート
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `);
    
    const passwordForm = addPasswordFormControl(div.querySelector('[name=password]'), 'エクスポート用パスワード');
    const confirmForm = addPasswordFormControl(div.querySelector('[name=confirm]'), 'パスワード確認');
    const cancelButton = div.querySelector('[name=cancel]');
    const exportButton = div.querySelector('[name=export]');

    addPasswordRealtimeValidation(passwordForm, confirmForm);
    cancelButton.disabled = true;
    exportButton.disabled = true;
    div.addEventListener('shown.bs.modal', () => {
        cancelButton.disabled = false;
        exportButton.disabled = false;
    }, { once: true });
    const modal = showModal(div, passwordForm.input);
    cancelButton.onclick = () => modal.hide();
    
    exportButton.onclick = async (event) => {
        const button = event.currentTarget;
        const password = passwordForm.input.value;
        const confirm = confirmForm.input.value;
        
        // バリデーション
        if (!password) {
            passwordForm.setInvalid('パスワードを入力してください');
            return;
        }
        if (password.length > 32) {
            passwordForm.setInvalid('パスワードが長すぎます（32文字以内）');
            return;
        }
        if (password !== confirm) {
            confirmForm.setInvalid('パスワードが一致しません');
            return;
        }
        
        button.disabled = true;
        button.innerHTML = '<i class="bi bi-hourglass-split me-2"></i>処理中...';
        
        try {
            // wallet-lib.mjsのexport_walletメソッドを使用して暗号化されたウォレットデータを取得
            const encryptedWalletData = await walib.export_wallet(did, password);
            
            // ファイル名を生成
            const timestamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
            const filename = `dncware-wallet-${uid}-${timestamp}.json`;
            
            // 暗号化されたウォレットファイルとして出力
            const blob = new Blob([encryptedWalletData], { type: 'application/json' });
            
            // ダウンロードリンクを作成
            const downloadLink = div.querySelector('[name=download]');
            downloadLink.download = filename;
            downloadLink.href = URL.createObjectURL(blob);
            downloadLink.click();
            
            await hideModal(modal, div);
            await showConfirmDialog(`ウォレットのエクスポートが完了しました。\nファイル名: ${filename}`);
            
        } catch (error) {
            console.error('ウォレットエクスポートエラー:', error);
            
            await hideModal(modal, div);
            await showConfirmDialog('エクスポートに失敗しました: ' + error.message);
            
            button.disabled = false;
            button.innerHTML = '<i class="bi bi-download me-2"></i>エクスポート';
        }
    };
    
    return new Promise(resolve => {
        div.addEventListener('hidden.bs.modal', () => resolve());
    });
}

async function rpc(url, body) {
    var resp = await fetch(url, {
        method: 'post',
        headers: {
            'Content-Type': 'application/json',
            'X-DNCWARE-CSRF': '1',
        },
        body: JSON.stringify(body),
    });
    if (!resp.ok) {
        if (resp.status === 401) {
            console.error('not authorized');
            await redirectToLoginAfterSessionExpiry();
        }
        throw 'cannot fetch ' + url;
    }
    return resp;
}

(async function() {
    var resp = await rpc('/get-userinfo');
    var a = await resp.json();
    var { op, userinfo } = a;
    document.querySelector('#op').innerText = op;
    
    // ユーザー情報を表形式で表示
    var userinfoTable = document.querySelector('#userinfo');
    if (userinfo && typeof userinfo === 'object') {
        var rows = [];
        for (var [key, value] of Object.entries(userinfo)) {
            rows.push(`<tr><th scope="row" class="text-muted fw-medium align-top" style="width: 35%; font-size: 0.875rem;">${key}</th><td class="text-break" style="font-size: 0.875rem;">${value}</td></tr>`);
        }
        userinfoTable.innerHTML = rows.join('');
    } else {
        userinfoTable.innerHTML = '<tr><td colspan="2" class="text-muted">情報がありません</td></tr>';
    }

    var resp = await rpc('/get-account');
    var a = await resp.json();
    var { uid, gid, did } = a;
    document.querySelector('#uid').innerText = uid || '未作成';
    if (a.status === 'none') {
        document.querySelector('#uid-button').innerHTML = `<button class="btn btn-success btn-modern dnc-button dnc-button--primary"><i class="bi bi-plus-circle me-2"></i>UID作成</button>`;
        document.querySelector('#uid-button').querySelector('button').onclick = async event => {
            const button = event.currentTarget;
            const originalContent = button.innerHTML;
            
            try {
                if (!await ensureSessionActive()) return;
                // ボタンを無効化して処理中表示
                button.disabled = true;
                button.innerHTML = '<i class="bi bi-hourglass-split me-2"></i>作成中...';
                
                // UID作成処理
                await rpc('/create-uid');
                location.reload();
                
            } catch (error) {
                console.error('UID作成エラー:', error);
                
                // エラーメッセージを表示
                await showConfirmDialog('UIDの作成に失敗しました: ' + error.message);
                
                // ボタンを元に戻す
                button.disabled = false;
                button.innerHTML = originalContent;
            }
        };
        return;
    } else if (a.status === 'ok') {
        document.querySelector('#did').innerText = did;
        document.querySelector('#uid-button').innerHTML = `<button class="btn btn-outline-danger btn-modern dnc-button dnc-button--danger"><i class="bi bi-trash me-2"></i>UID削除</button>`;
        document.querySelector('#uid-button').querySelector('button').onclick = async event => {
            const button = event.currentTarget;
            const originalContent = button.innerHTML;
            
            if (!await ensureSessionActive()) return;
            const confirmed = await showConfirmDialog('UIDを削除しますか？この操作は取り消せません。', { cancelable: true });
            if (confirmed) {
                
                try {
                    if (!await ensureSessionActive()) return;
                    // ボタンを無効化して処理中表示
                    button.disabled = true;
                    button.innerHTML = '<i class="bi bi-hourglass-split me-2"></i>削除中...';
                    
                    // UID削除処理
                    await rpc('/delete-uid', { uid });
                    if (walib) await walib.clear_wallet(uid);
                    location.reload();
                    
                } catch (error) {
                    console.error('UID削除エラー:', error);
                    
                    // エラーメッセージを表示
                    await showConfirmDialog('UIDの削除に失敗しました: ' + error.message);
                    
                    // ボタンを元に戻す
                    button.disabled = false;
                    button.innerHTML = originalContent;
                }
            }
        };
        document.querySelector('#revoke-wallets-button').innerHTML = `<button class="btn btn-outline-warning btn-modern dnc-button dnc-button--danger"><i class="bi bi-shield-x me-2"></i>全ウォレット取消</button>`;
        document.querySelector('#revoke-wallets-button').querySelector('button').onclick = async event => {
            const button = event.currentTarget;
            const originalContent = button.innerHTML;
            
            if (!await ensureSessionActive()) return;
            const confirmed = await showConfirmDialog('全てのウォレットを取り消しますか？', { cancelable: true });
            if (confirmed) {
                
                try {
                    if (!await ensureSessionActive()) return;
                    // ボタンを無効化して処理中表示
                    button.disabled = true;
                    button.innerHTML = '<i class="bi bi-hourglass-split me-2"></i>処理中...';
                    
                    // 全ウォレット取消処理
                    await rpc('/clear-addresses', { uid });
                    location.reload();
                    
                } catch (error) {
                    console.error('全ウォレット取消エラー:', error);
                    
                    // エラーメッセージを表示
                    await showConfirmDialog('全ウォレットの取消に失敗しました: ' + error.message);
                    
                    // ボタンを元に戻す
                    button.disabled = false;
                    button.innerHTML = originalContent;
                }
            }
        };
    } else {
        throw new Error('invalid account status');
    }

    var resp = await rpc('/get-peers');
    var a = await resp.json();
    var walib = await init_walib(a);

    try {
        var localRecord = await walib.get_local_record(uid);
        if (!localRecord) throw new Error('wallet not found');
        var recordResponse = await rpc('/wallet-record/get', { walletAddress: localRecord.walletAddress });
        var address = await walib.load_wallet(uid, await recordResponse.json());
        if (await walib.get_uid_registration_status(uid, 3) === 'not-registered') throw 'wallet not registered';
        document.querySelector('#wallet').innerText = address;
        document.querySelector('#wallet-button').innerHTML = `
            <div class="d-flex gap-2 flex-wrap">
                <button class="btn btn-outline-danger btn-modern dnc-button dnc-button--danger" id="unregister-wallet-btn">
                    <i class="bi bi-wallet-fill me-2"></i>登録解除
                </button>
                <button class="btn btn-outline-success btn-modern dnc-button" id="export-wallet-btn">
                    <i class="bi bi-download me-2"></i>エクスポート
                </button>
                ${localRecord.passkeyCredentialId === null ? `
                    <button class="btn btn-outline-primary btn-modern dnc-button" id="passkey-wallet-btn">
                        <i class="bi bi-key me-2"></i>パスキー設定
                    </button>
                ` : `
                    <span class="setting-status">
                        <i class="bi bi-key-fill me-2"></i>パスキー設定済み
                    </span>
                `}
            </div>
        `;
        
        // エクスポートボタンのイベント
        document.querySelector('#export-wallet-btn').onclick = async event => {
            await showExportWalletModal(walib, uid, did);
        };

        var passkeyButton = document.querySelector('#passkey-wallet-btn');
        if (passkeyButton) {
            passkeyButton.onclick = async event => {
                const button = event.currentTarget;
                try {
                    if (!await ensureSessionActive()) return;
                    button.disabled = true;
                    await ensurePRFCapability();
                    var defaultLabel = getPasskeyDefaultLabel(address);
                    var label = await showPasskeyLabelDialog(defaultLabel);
                    if (label === null) return;
                    if (!await ensureSessionActive()) return;
                    var credential = await registerPasskey({
                        walletAddress: address,
                        label,
                        confirmPRFCheck: authenticate => showConfirmDialog(
                            PASSKEY_PRF_CONFIRMATION_MESSAGE,
                            { confirmLabel: PASSKEY_PRF_CONFIRMATION_LABEL, onConfirm: authenticate },
                        ),
                    });
                    var passkeyShare = credential.passkeyShare;
                    var prepared;
                    try {
                        prepared = await walib.prepare_passkey(uid, passkeyShare, credential);
                    } finally {
                        passkeyShare.fill(0);
                    }
                    await rpc('/wallet-record/save', prepared.serverRecord);
                    await walib.commit_local_record(uid, prepared.localRecord);
                    await showConfirmDialog('パスキーを設定しました。');
                    location.reload();
                } catch (error) {
                    console.error('パスキー設定エラー:', error);
                    await showConfirmDialog('パスキーを設定できませんでした: ' + (error.message || error));
                } finally {
                    button.disabled = false;
                }
            };
        }
        
        // 登録解除ボタンのイベント
        document.querySelector('#unregister-wallet-btn').onclick = async event => {
            const button = event.currentTarget;
            const originalContent = button.innerHTML;
            
            if (!await ensureSessionActive()) return;
            const confirmed = await showConfirmDialog('ウォレットの登録を解除しますか？', { cancelable: true });
            if (confirmed) {
                
                try {
                    if (!await ensureSessionActive()) return;
                    // ボタンを無効化して処理中表示
                    button.disabled = true;
                    button.innerHTML = '<i class="bi bi-hourglass-split me-2"></i>処理中...';
                    
                    // ウォレット登録解除処理
                    await walib.clear_wallet(uid);
                    await rpc('/wallet/unregister', { uid, walletAddress: address });
                    // 成功時は画面をリロード
                    location.reload();
                    
                } catch (error) {
                    console.error('ウォレット登録解除エラー:', error);
                    
                    // エラーメッセージを表示
                    await showConfirmDialog('ウォレットの登録解除に失敗しました: ' + error.message);
                    
                    // ボタンを元に戻す
                    button.disabled = false;
                    button.innerHTML = originalContent;
                }
            }
        };
    } catch (err) {
        console.log('load_wallet:', err);
        document.querySelector('#wallet').innerText = '未登録';
        document.querySelector('#wallet-button').innerHTML = `<button class="btn btn-primary btn-modern dnc-button dnc-button--primary"><i class="bi bi-wallet-fill me-2"></i>ウォレット登録</button>`;
        const registerButton = document.querySelector('#wallet-button').querySelector('button');
        registerButton.onclick = async event => {
            const button = event.currentTarget;
            const originalContent = button.innerHTML;
            
            try {
                if (!await ensureSessionActive()) return;
                // ボタンを無効化して処理中表示
                button.disabled = true;
                button.innerHTML = '<i class="bi bi-hourglass-split me-2"></i>登録中...';
                // ウォレット登録処理
                var { address, serverRecord } = await walib.create_new_wallet(uid, { gid, did });
                if (!await ensureSessionActive()) return;
                await rpc('/wallet/register', serverRecord);
                var registrationStatus = await walib.get_uid_registration_status(uid, 10);
                if (registrationStatus === 'not-registered') throw 'wallet not registered';
                if (registrationStatus === 'unknown') throw 'cannot confirm wallet registration';
                location.reload();
                
            } catch (error) {
                console.error('ウォレット登録エラー:', error);
                
                // エラーメッセージを表示
                await showConfirmDialog('ウォレットの登録に失敗しました: ' + error.message);
                
                // ボタンを元に戻す
                button.disabled = false;
                button.innerHTML = originalContent;
            }
        };
    }

})();
