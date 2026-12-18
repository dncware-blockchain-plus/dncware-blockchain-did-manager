// Copyright (c) 2025-2026 Toshiba Corporation.
// This source code is licensed under the MIT license.

import { sleep } from './common.mjs';
import iframe_init from './iframe-client.mjs';

export default async function wallet_init(targetOrigin) {
    const { request } = await iframe_init(targetOrigin, '/wallet-frame');
    return { is_logged_in, is_logged_out, login, logout, open, get_account, get_userinfo, call, get_wallet };

    async function is_logged_in() {
        return await request({ cmd: 'is_logged_in' });
    }

    async function is_logged_out() {
        return await request({ cmd: 'is_logged_out' });
    }

    async function login({ name, windowFeatures = 'titlebar=0,toolbar=0,status=0,location=0,menubar=0,height=500,width=800,top=50,left=50' }) {
        var w = window.open(`${targetOrigin}/oidc/${name}/login`, '_blank', windowFeatures);
        while (!await is_logged_in()) {
            await sleep(1000);
        }
        w.close();
    }

    async function logout({ windowFeatures = 'titlebar=0,toolbar=0,status=0,location=0,menubar=0,height=500,width=800,top=50,left=50' }) {
        var w = window.open(`${targetOrigin}/oidc/logout`, '_blank', windowFeatures);
        while (!await is_logged_out()) {
            await sleep(1000);
        }
        w.close();
    }

    async function open() {
        var requestId = randomIdentifier();
        var unlockWindow = null;
        if (globalThis.navigator?.userActivation?.isActive) {
            unlockWindow = window.open('about:blank', '_blank', 'popup=1,width=520,height=640,top=50,left=50');
            if (!unlockWindow) throw new Error('unlock window was blocked');
        }
        if (await request({ cmd: 'get_open_method' }) === 'oidc') {
            unlockWindow?.close();
            return await request({ cmd: 'open', method: 'oidc' });
        }
        if (!unlockWindow) throw new Error('wallet unlock requires a user action');
        unlockWindow.location.replace(`${targetOrigin}/wallet-unlock#${requestId}`);
        try {
            return await request({ cmd: 'open', requestId });
        } finally {
            unlockWindow.close();
        }
    }

    function randomIdentifier() {
        var bytes = crypto.getRandomValues(new Uint8Array(32));
        return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    }

    async function get_userinfo() {
        return await request({ cmd: 'get_userinfo' });
    }

    async function get_account() {
        return await request({ cmd: 'get_account' });
    }

    async function call(cid, args, options) {
        return await request({ cmd: 'call', cid, args, options });
    }

    async function get_wallet() {
        return await request({ cmd: 'get_wallet' });
    }
}
