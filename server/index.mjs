// Copyright (c) 2025-2026 Toshiba Corporation.
// This source code is licensed under the MIT license.

import express from 'express';
import session from 'express-session';
import cors from 'cors';
import helmet from 'helmet';
import { readFile } from 'node:fs/promises';
import RDBMS from './rdbms.mjs';
import init_bcplus from './bcplus.mjs';
import initBlockchainOperations from './blockchain-operations.mjs';
import { init_oidc, oidc_login_if_required, oidc_authorized } from './oidc.mjs';
import registerWalletRecordAPI from './wallet-record-api.mjs';
var settings = JSON.parse(await readFile(new URL('./settings.json', import.meta.url), 'utf8'));
const { MAX_AGE_SESSION, ORIGIN, EX_ORIGINS, IDPS, RDBMS_CONFIG, CHAIN_ID, DOMAIN, PREPARED_TRANSACTION_SLOTS = 10, BLOCKCHAIN_CONNECTION_RETRY_MS = 1000, BLOCKCHAIN_OPERATION_RETRY_MS = 1000, PORT = 8000 } = settings;

var app = express();
app.use(express.json());
var script_nonce = globalThis.crypto.randomUUID();

function matchOrigin(origin) {
    return EX_ORIGINS.some(pattern => {
        if (pattern === '*') return true;
        // CSPに許可するオリジン形式: *.example.com / https://*.example.com
        var p = pattern;
        if (/^https?:\/\//.test(p)) {
            // https://*.example.com → スキーム一致確認 + ホスト部分でマッチ
            var scheme = p.slice(0, p.indexOf('://') + 3);
            if (!origin.startsWith(scheme)) return false;
            p = p.slice(scheme.length); // '*.example.com'
        }
        if (p.startsWith('*.')) {
            var suffix = p.slice(1); // '.example.com'
            var host = origin.slice(origin.indexOf('://') + 3); // 'sub.example.com'
            return host.endsWith(suffix) && host.length > suffix.length;
        }
        return pattern === origin;
    });
}
var ex_cors = cors({ origin: function(origin, callback) { callback(null, matchOrigin(origin || '')); } });

app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            'script-src': [`'self'`, `'nonce-${script_nonce}'`, `https://cdn.jsdelivr.net/npm/bootstrap@5.3.7/dist/js/bootstrap.bundle.min.js` ],
            'connect-src': [`'self'`, `*`], // to blockchain
            'frame-ancestors': [`'none'`],
        }
    },
}));

app.use(session({
    secret: globalThis.crypto.randomUUID(),
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        secure: false, // for AWS ALB
        maxAge: MAX_AGE_SESSION,
    },
}));

function errwrap(handler) {
    return async function(req, res, next) {
        try {
            await handler(req, res, next);
        } catch (err) {
            console.error(err);
            res.status(400).json({ error: err.message || err });
        }
    }
}

var rdbms = new RDBMS(RDBMS_CONFIG);
await rdbms.ensurePreparedTransactionsEnabled(PREPARED_TRANSACTION_SLOTS);
var bcplus = await init_bcplus_with_retry(BLOCKCHAIN_CONNECTION_RETRY_MS, settings);
var blockchainOperations = initBlockchainOperations({
    rdbms,
    bcplus,
    preparedTransactionSlots: PREPARED_TRANSACTION_SLOTS,
    retryDelayMs: BLOCKCHAIN_OPERATION_RETRY_MS,
});
await blockchainOperations.recover();
await init_oidc({ app, rdbms, bcplus, blockchainOperations, errwrap, script_nonce, settings });

app.use('/dist/common.mjs', ex_cors, express.static('lib/common.mjs'));
app.use('/dist/wallet-client.mjs', ex_cors, express.static('wallet/wallet-client.mjs'));
app.use('/dist/iframe-client.mjs', ex_cors, express.static('lib/iframe-client.mjs'));
app.use('/dist/dncware-blockchain-browser-api.mjs', ex_cors, express.static('lib/dncware-blockchain-browser-api.mjs'));
app.use('/dist/wallet-crypto.mjs', ex_cors, express.static('lib/wallet-crypto.mjs'));
app.use('/dist/passkey-prf.mjs', ex_cors, express.static('lib/passkey-prf.mjs'));
app.use('/dist/wallet-unlock.mjs', express.static('app/wallet-unlock.mjs'));
app.use('/dist/wallet-unlock.css', express.static('app/wallet-unlock.css'));
app.use('/dist/dnc-ui.css', express.static('app/dnc-ui.css'));

app.get('/wallet-frame', helmet({
    contentSecurityPolicy: {
        directives: {
            'script-src': [`'self'`, `'nonce-${script_nonce}'`],
            'connect-src': [`'self'`, `*`], // to blockchain
            'frame-ancestors': EX_ORIGINS,
        }
    },
}), errwrap(wallet_frame));
app.use('/wallet-unlock', express.static('app/wallet-unlock.html'));
app.use('/dist/wallet-lib.mjs', express.static('wallet/wallet-lib.mjs'));
app.use('/dist/wallet-frame.mjs', express.static('wallet/wallet-frame.mjs'));
app.use('/dist/iframe-server.mjs', express.static('lib/iframe-server.mjs'));

app.use('/app', oidc_login_if_required, express.static('app/app.html'));
app.use('/dist/app.mjs', express.static('app/app.mjs'));
app.use('/app-login', express.static('app/login.html'));
app.use('/dist/login.mjs', express.static('app/login.mjs'));
app.use('/app-logout', express.static('app/logout.html'));

app.get('/api/oidc-config', (req, res) => {
    const publicIDPS = {};
    for (const [idpName, idpConfig] of Object.entries(IDPS)) {
        publicIDPS[idpName] = {
            display_name: idpConfig.display_name,
            icon: idpConfig.icon
        };
    }
    res.json({ IDPS: publicIDPS });
});

app.get('/blockchain-config', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
}, errwrap(get_blockchain_config));

app.post('/get-peers', oidc_authorized, errwrap(get_peers));
app.post('/get-userinfo', oidc_authorized, errwrap(get_userinfo));
app.post('/get-account', oidc_authorized, errwrap(get_account));
app.post('/create-uid', oidc_authorized, errwrap(create_uid));
app.post('/delete-uid', oidc_authorized, errwrap(delete_uid));
app.post('/add-address', oidc_authorized, errwrap(add_address));
app.post('/del-address', oidc_authorized, errwrap(del_address));
app.post('/clear-addresses', oidc_authorized, errwrap(clear_addresses));
app.post('/wallet/register', oidc_authorized, errwrap(register_wallet));
app.post('/wallet/unregister', oidc_authorized, errwrap(unregister_wallet));
registerWalletRecordAPI(app, { rdbms, oidcAuthorized: oidc_authorized });

app.listen(PORT);

async function init_bcplus_with_retry(retryDelayMs, settings) {
    if (!Number.isSafeInteger(retryDelayMs) || retryDelayMs < 0) {
        throw new Error('invalid blockchain connection retry delay');
    }
    for (;;) {
        try {
            return await init_bcplus({ settings });
        } catch (err) {
            var reason = err instanceof Error ? err.message : String(err);
            console.error(`BlockChain connection failed; retrying in ${retryDelayMs}ms.`, reason);
            await new Promise(resolve => setTimeout(resolve, retryDelayMs));
        }
    }
}

async function get_peers(req, res) {
    var a = await bcplus.get_peers();
    res.json(a);
}

async function get_blockchain_config(req, res) {
    var { CHAIN_ID, PEERS, cnfstr } = await bcplus.get_peers();
    res.json({ CHAIN_ID, PEERS, cnfstr });
}

async function get_userinfo(req, res) {
    var { op, userinfo } = req.session.oidc;
    res.json({ op, userinfo });
}

function encodeChainID(str) {
    const hexchars = '0123456789ABCDEF';
    var bin = new TextEncoder().encode(str);
    var arr = [];
    for (var i of bin) {
        var c = String.fromCharCode(i);
        if (/[A-Za-z0-9\.\-\_]/.test(c)) {
            arr.push(c);
        } else {
            arr.push('%');
            arr.push(hexchars[i >> 4]);
            arr.push(hexchars[i & 15]);
        }
    }
    return arr.join('');
}

async function get_account(req, res) {
    var { op, sub } = req.session.oidc;
    var { status, uid, gid } = await rdbms.get_account(op, sub);
    var did = `did:dncware:${gid||uid}:${DOMAIN}:${encodeChainID(CHAIN_ID)}`;
    res.json({ status, uid, gid, did });
}

async function create_uid(req, res) {
    var { op, sub, userinfo } = req.session.oidc;
    var { descUID, gidKey, descGID } = uidDescriptions(op, userinfo);
    await blockchainOperations.begin(op, sub, 'create-uid', { descUID, gidKey, descGID });
    res.end();
}

async function delete_uid(req, res) {
    var { op, sub } = req.session.oidc;
    var body = req.body;
    await blockchainOperations.begin(op, sub, 'delete-uid', { uid: body?.uid });
    res.end();
}

async function add_address(req, res) {
    var { op, sub } = req.session.oidc;
    var body = req.body;
    await blockchainOperations.begin(op, sub, 'add-address', {
        uid: body?.uid,
        walletAddress: body?.address,
    });
    res.end();
}

async function del_address(req, res) {
    var { op, sub } = req.session.oidc;
    var body = req.body;
    await blockchainOperations.begin(op, sub, 'del-address', {
        uid: body?.uid,
        walletAddress: body?.address,
    });
    res.end();
}

async function clear_addresses(req, res) {
    var { op, sub } = req.session.oidc;
    var body = req.body;
    await blockchainOperations.begin(op, sub, 'clear-addresses', { uid: body?.uid });
    res.end();
}

async function register_wallet(req, res) {
    var { op, sub } = req.session.oidc;
    var record = req.body;
    await blockchainOperations.begin(op, sub, 'create-wallet', {
        uid: record?.uid,
        walletAddress: record?.walletAddress,
        record,
    });
    res.end();
}

async function unregister_wallet(req, res) {
    var { op, sub } = req.session.oidc;
    var body = req.body;
    await blockchainOperations.begin(op, sub, 'delete-wallet', {
        uid: body?.uid,
        walletAddress: body?.walletAddress,
    });
    res.end();
}

function uidDescriptions(op, userinfo) {
    var idp = IDPS[op];
    var uidProperties = Object.create(null);
    for (var prop of idp.uid_param.split(' ')) {
        var value = userinfo[prop];
        if (value) uidProperties[prop] = value;
    }
    var descUID = op + ':' + JSON.stringify(uidProperties, null, 2);
    var gidKey;
    var descGID;
    if (idp.gid_key) {
        var gidProperties = Object.create(null);
        for (var prop of idp.gid_param.split(' ')) {
            var value = userinfo[prop];
            if (!value) continue;
            gidProperties[prop] = value;
            if (prop === idp.gid_key) gidKey = value;
        }
        if (!gidKey) throw new Error('not found: ' + idp.gid_key);
        descGID = op + ':' + JSON.stringify(gidProperties, null, 2);
    }
    return { descUID, gidKey, descGID };
}

async function wallet_frame(req, res) {
    res.type('text/html');
    res.end(`<html><body><script nonce="${script_nonce}">EX_ORIGINS=${JSON.stringify(EX_ORIGINS)}</script>
        <script type="module" src="/dist/wallet-frame.mjs"></script></body></html>`);
}
