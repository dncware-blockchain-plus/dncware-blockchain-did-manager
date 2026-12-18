export default function registerWalletRecordAPI(app, { rdbms, oidcAuthorized }) {
    app.post('/wallet-record/get', noStore, csrfProtected, oidcAuthorized, errwrap(getWalletRecord));
    app.post('/wallet-record/passkeys', noStore, csrfProtected, oidcAuthorized, errwrap(listWalletPasskeys));
    app.post('/wallet-record/save', noStore, csrfProtected, oidcAuthorized, errwrap(saveWalletRecord));
    app.post('/wallet-record/delete', noStore, csrfProtected, oidcAuthorized, errwrap(deleteWalletRecord));

    function noStore(req, res, next) {
        res.set('Cache-Control', 'no-store');
        next();
    }

    function csrfProtected(req, res, next) {
        if (req.get('X-DNCWARE-CSRF') !== '1') return res.status(403).end();
        next();
    }

    function errwrap(handler) {
        return async function(req, res) {
            try {
                await handler(req, res);
            } catch (err) {
                console.error(err);
                res.status(400).json({ error: err.message || err });
            }
        };
    }

    async function getWalletRecord(req, res) {
        var { op, sub } = req.session.oidc;
        var record = await rdbms.get_wallet_record(op, sub, req.body);
        if (!record) return res.status(404).end();
        res.json(record);
    }

    async function listWalletPasskeys(req, res) {
        var { op, sub } = req.session.oidc;
        var passkeys = await rdbms.list_wallet_passkeys(op, sub);
        res.json({ passkeys });
    }

    async function saveWalletRecord(req, res) {
        var { op, sub } = req.session.oidc;
        var record = await rdbms.save_wallet_record(op, sub, req.body);
        res.json(record);
    }

    async function deleteWalletRecord(req, res) {
        var { op, sub } = req.session.oidc;
        await rdbms.delete_wallet_record(op, sub, req.body?.walletAddress);
        res.end();
    }
}