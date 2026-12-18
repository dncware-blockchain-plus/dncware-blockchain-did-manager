// Copyright (c) 2025-2026 Toshiba Corporation.
// This source code is licensed under the MIT license.

import { getRandomId, waitPromisesWithTimeout } from './common.mjs';

export const prefix = 'dbc-iframe-';

export default async function init(targetOrigin, targetPath) {
    var state, nextRid, clientPort;
    const sid = prefix + getRandomId();
    var div = window.document.createElement('div');
    div.innerHTML = `<iframe sandbox="allow-scripts allow-same-origin" src="${targetOrigin}${targetPath}?sid=${sid}" style="display:none;"></iframe>`
    var iframe = div.querySelector('iframe');
    window.document.body.appendChild(iframe);
    await new Promise(resolve => iframe.addEventListener('load', resolve, { once: true }));
    await connect();
    return { request };

    async function connect() {
        if (state) throw new Error('unexpected state');
        state = 'connecting';
        var channels = new Set();
        try {
            var ps = [];
            for (var i = 1;; i++) {
                if (i > 4) throw new Error('connection timeout');
                var channel = new MessageChannel();
                channels.add(channel);
                ps.push(connect1(channel));
                var res = await waitPromisesWithTimeout(ps, 500 * i);
                if (res) break;
            }
            var { rid, error, port1 } = res;
            if (typeof error === 'string') throw new Error(error);
            if (error) throw error;
            nextRid = rid;
            clientPort = port1;
        } finally {
            for (var c of channels) {
                if (c.port1 !== clientPort) c.port1.close();
            }
        }
        if (state !== 'connecting') throw new Error('unexpected state');
        state = 'ready';
    }

    function connect1(channel) {
        return new Promise((resolve, reject) => {
            var w = iframe.contentWindow;
            if (!w) return;
            var cid = getRandomId();
            var { port1, port2 } = channel;
            port1.onmessage = onmessage;
            w.postMessage({ sid, cid }, targetOrigin, [port2]);

            function onmessage(event) {
                if (!event.isTrusted || !event.data) return;
                if (event.data.sid !== sid) return;
                if (event.data.cid !== cid) return;
                var { rid, error } = event.data;
                resolve({ rid, error, port1 });
            }
        });
    }

    async function request(req) {
        if (state !== 'ready') throw new Error('unexpected state');
        state = 'busy';
        var protocol_error = new Error('protocol violation');
        var cid = getRandomId();
        var { rid, value, error } = await new Promise((resolve, reject) => {
            clientPort.onmessage = onmessage;
            clientPort.postMessage({ cid, rid: nextRid, req });

            function onmessage(event) {
                if (!event.isTrusted || !event.data) return reject(protocol_error);
                if (event.data.cid !== cid) return reject(protocol_error);
                var { rid, value, error } = event.data;
                resolve({ rid, value, error });
            }
        });
        nextRid = rid;
        if (state !== 'busy') throw new Error('unexpected state');
        state = 'ready';
        if (typeof error === 'string') throw new Error(error);
        if (error) throw error;
        return value;
    }
}
