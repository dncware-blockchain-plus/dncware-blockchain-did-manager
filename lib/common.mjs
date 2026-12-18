// Copyright (c) 2025-2026 Toshiba Corporation.
// This source code is licensed under the MIT license.

export function getRandomId() {
    return window.crypto.randomUUID();
}

export function waitPromisesWithTimeout(ps, msec) {
    var tm;
    return Promise.race([...ps, new Promise(r => tm = setTimeout(r, msec))]).finally(() => clearTimeout(tm));
}

export function getURLParameterByName(name) {
    var url = location.href;
    var rex = new RegExp('[?&]' + name + '(?:=([^&#]*)|&|#|$)');
    var m = rex.exec(url);
    if (!m) return;
    if (!m[1]) return '';
    return decodeURIComponent(m[1].replace(/\+/g, ' '));
}

export function sleep(msec) {
    return new Promise(resolve => setTimeout(resolve, msec));
}

export function getPasskeyDefaultLabel(walletAddress) {
    return `wallet:${walletAddress}`;
}

export const PASSKEY_PRF_CONFIRMATION_MESSAGE = 'パスキーのPRF機能（ウォレット復元用の値を取得する機能）を確認するため、続けてもう一度パスキーで認証します。';
export const PASSKEY_PRF_CONFIRMATION_LABEL = '続ける';
