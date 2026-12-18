// Copyright (c) 2025-2026 Toshiba Corporation.
// This source code is licensed under the MIT license.

import { getRandomId, getURLParameterByName } from './common.mjs';

export const prefix = 'dbc-iframe-';

export default async function init(handler, expectedOrigins) {
    var state, rid;
    const sid = getURLParameterByName('sid');
    if (!sid) throw new Error('sid parameter not found');
    if (sid.indexOf(prefix) !== 0) throw new Error('unexpected sid parameter');

    state = 'starting';
    var { cid, origin, serverPort } = await new Promise((resolve, reject) => {
        window.addEventListener('message', onmessage);

        function onmessage(event) {
            if (!event.isTrusted) return;
            if (!event.data || event.data.sid !== sid) return;
            if (!event.ports || event.ports.length !== 1) return;
            window.removeEventListener('message', onmessage);
            var { cid } = event.data;
            var origin = event.origin;
            var serverPort = event.ports[0];
            resolve({ cid, origin, serverPort });
        }
    });
    rid = getRandomId();
    var res = { sid, cid, rid };
    // CSPに許可するオリジン形式: *.example.com / https://*.example.com
    function matchOrigin(origin, pattern) {
        if (pattern === '*' || pattern === origin) return true;
        var p = pattern;
        if (/^https?:\/\//.test(p)) {
            var scheme = p.slice(0, p.indexOf('://') + 3);
            if (!origin.startsWith(scheme)) return false;
            p = p.slice(scheme.length);
        }
        if (p.startsWith('*.')) {
            var suffix = p.slice(1);
            var host = origin.slice(origin.indexOf('://') + 3);
            return host.endsWith(suffix) && host.length > suffix.length;
        }
        return false;
    }
    if (!expectedOrigins.some(p => matchOrigin(origin, p))) {
        res.error = 'unexpected origin';
    }
    serverPort.postMessage(res);
    if (state !== 'starting') throw new Error('unexpected state');
    state = 'ready';

    serverPort.onmessage = async function(event) {
        if (!event.isTrusted || !event.data) return;
        if (event.data.rid !== rid) return;
        if (state !== 'ready') return;
        state = 'busy';
        var { cid, req } = event.data;
        rid = getRandomId();
        try {
            var res = { cid, rid, value: await handler(req) };
        } catch (err) {
            console.error(err);
            var res = { cid, rid, error: err };
        }
        serverPort.postMessage(res);
        if (state !== 'busy') throw new Error('unexpected state');
        state = 'ready';
    }
}
