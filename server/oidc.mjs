// Copyright (c) 2025-2026 Toshiba Corporation.
// This source code is licensed under the MIT license.

import * as oidc from 'openid-client';

export async function auto_create_uid({ rdbms, blockchainOperations, idp, sub, userinfo }) {
    if (!idp.auto_create_uid) return false;
    var acct = await rdbms.get_account(idp.name, sub);
    if (acct.status !== 'none') return false;
    var { uid: acct_uid } = await rdbms.tx_get_uid(idp.name, sub);
    if (acct_uid !== null) return false;
    var uidProperties = Object.create(null);
    for (var prop of idp.uid_param.split(' ')) {
        var value = userinfo[prop];
        if (value) uidProperties[prop] = value;
    }
    var descUID = idp.name + ':' + JSON.stringify(uidProperties, null, 2);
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
        descGID = idp.name + ':' + JSON.stringify(gidProperties, null, 2);
    }
    await blockchainOperations.begin(idp.name, sub, 'create-uid', { descUID, gidKey, descGID });
    return true;
}

export async function init_oidc({ app, rdbms, blockchainOperations, errwrap, script_nonce, settings }) {
    var { ORIGIN, IDPS } = settings;
    for (var name in IDPS) {
        var idp = IDPS[name];
        idp.name = name;
        idp.login_callback ||= `/oidc/${name}/callback`;
        idp.config = await oidc.discovery(new URL(idp.server), idp.client_id, idp.client_secret);
    }

    for (var name in IDPS) {
        var idp = IDPS[name];
        app.get(`/oidc/${name}/login`, errwrap(oidc_login_start.bind(idp)));
        app.get(idp.login_callback, errwrap(oidc_login_callback.bind(idp)));
        if (!idp.logout_callback) continue;
        app.get(idp.logout_callback, errwrap(oidc_logout_callback.bind(idp)));
    }
    app.get(`/oidc/logout`, errwrap(oidc_logout));
    app.post(`/oidc/is-logged-in`, errwrap(oidc_is_logged_in));
    app.post(`/oidc/is-logged-out`, errwrap(oidc_is_logged_out));

    async function oidc_is_logged_in(req, res) {
        var ses = req.session.oidc;
        res.json({ logged_in: ses?.phase === 'done' });
    }

    async function oidc_is_logged_out(req, res) {
        var ses = req.session.oidc;
        res.json({ logged_out: !ses?.phase });
    }

    async function oidc_login_start(req, res) {
        var idp = this;
        var ses = req.session.oidc = { phase: 'login', op: idp.name, callback: req.query.callback };
        var code_verifier = oidc.randomPKCECodeVerifier();
        var code_challenge = await oidc.calculatePKCECodeChallenge(code_verifier);
        var state = oidc.randomState();
        var nonce = oidc.randomNonce();
        Object.assign(ses, { code_verifier, state, nonce });
        res.redirect(oidc.buildAuthorizationUrl(idp.config, {
            redirect_uri: ORIGIN + idp.login_callback,
            scope: idp.scope,
            code_challenge_method: 'S256',
            code_challenge,
            state,
            nonce,
        }));
    }

    async function oidc_login_callback(req, res) {
        var idp = this;
        var ses = req.session.oidc;
        if (ses?.phase !== 'login') throw 'OIDC login callback: phase denied';
        if (ses?.op !== idp.name) throw 'OIDC login callback: idp denied';
        ses.phase = 'callback';
        var { code_verifier, state, nonce } = ses;
        var tokens = await oidc.authorizationCodeGrant(idp.config, new URL(ORIGIN + req.url), {
            pkceCodeVerifier: code_verifier,
            expectedState: state,
            expectedNonce: nonce,
            idTokenExpected: true,
        })
        var { access_token } = tokens;
        var claims = tokens.claims();
        var { sub } = claims;
        var userinfo = await oidc.fetchUserInfo(idp.config, access_token, sub);
        if (idp.config.serverMetadata().revocation_endpoint) {
            await oidc.tokenRevocation(idp.config, access_token);
        }
        delete userinfo.sub;
        await rdbms.ensure_account(idp.name, sub);
        ses.sub = sub;
        ses.userinfo = userinfo;
        ses.phase = 'done';
        if (idp.auto_create_uid) {
            try {
                if (await auto_create_uid({ rdbms, blockchainOperations, idp, sub, userinfo })) {
                    console.log('auto_create_uid: created');
                }
            } catch (err) {
                console.error('auto_create_uid failed:', err);
            }
        }
        if (ses.callback === 'app') {
            res.redirect('/app');
        } else if (ses.callback === 'unlock') {
            res.redirect('/wallet-unlock');
        } else {
            res.type('text/html');
            res.end(`<html><body><script nonce="${script_nonce}">window.close()</script></body></html>`);
        }
    }

    async function oidc_logout(req, res) {
        var ses = req.session.oidc;
        if (ses?.phase !== 'done') throw 'OIDC logout: phase denied';
        req.session.oidc = { phase: 'logout', callback: req.query.callback };
        var idp = IDPS[ses.op];
        res.redirect(oidc.buildEndSessionUrl(idp.config, {
            post_logout_redirect_uri: ORIGIN + idp.logout_callback,
        }));
    }

    async function oidc_logout_callback(req, res) {
        var ses = req.session.oidc;
        if (ses?.phase !== 'logout') throw 'OIDC logout callback: phase denied';
        req.session.oidc = null;
        if (ses.callback === 'app') {
            res.redirect('/app-logout');
        } else {
            res.type('text/html');
            res.end(`<html><body><script nonce="${script_nonce}">window.close()</script></body></html>`);
        }
    }
}

export async function oidc_authorized(req, res, next) {
    var ses = req.session.oidc;
    if (ses?.phase === 'done') {
        next();
    } else {
        res.status(401).end();
    }
}

export async function oidc_login_if_required(req, res, next) {
    var ses = req.session.oidc;
    if (ses?.phase === 'done') {
        next();
    } else {
        res.redirect('/app-login');
    }
}
