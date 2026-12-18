import api from '../server/dncware-blockchain-nodejs-async-api.js';

const BLOCK_HASH = Buffer.alloc(32).toString('base64');

export function createBlockchainStub({
    chainID = 'dncware-did-test-chain',
    domain = 'test-domain',
    peerUrl,
} = {}) {
    var users = new Map();
    var groupsByKey = new Map();
    var nextUser = 1;
    var nextGroup = 1;

    return {
        get_peers,
        create_uid,
        delete_uid,
        add_address,
        del_address,
        clear_addresses,
        get_block,
        call,
        reset,
    };

    async function get_peers() {
        if (!peerUrl) throw new Error('Blockchain stub peer URL is not configured');
        return { CHAIN_ID: chainID, PEERS: { stub: peerUrl } };
    }

    async function create_uid(desc_uid, gid_key, desc_gid) {
        var gid = null;
        if (gid_key) {
            gid = groupsByKey.get(gid_key);
            if (!gid) {
                gid = `g-test-${nextGroup++}`;
                groupsByKey.set(gid_key, gid);
            }
        }
        var uid = `u-test-${nextUser++}`;
        users.set(uid, { desc_uid, gid, desc_gid, wallets: new Set() });
        return [uid, gid];
    }

    async function delete_uid(uid) {
        users.delete(uid);
    }

    async function add_address(uid, address) {
        getUser(uid).wallets.add(address);
    }

    async function del_address(uid, address) {
        getUser(uid).wallets.delete(address);
    }

    async function clear_addresses(uid) {
        getUser(uid).wallets.clear();
    }

    function get_block(req, res) {
        var requested = Number(req.params.blkno);
        if (!(requested === 0 || requested === 1)) return res.status(404).end();
        res.json({
            blkno: 1,
            time: 1,
            seed: 'test',
            records: 1,
            status: 'closed',
            hash64: BLOCK_HASH,
            start_txno: 1,
            end_txno: 1,
        });
    }

    async function call(req, res) {
        try {
            var { reqbin } = api.unpackRequest(req.body);
            var { contract, args, addr } = api.parseRequest(reqbin);
            var caller = Array.isArray(addr) ? addr[0] : addr;
            var value = execute(contract, args, caller);
            var txid = api.makeTXID(await api.makeHASH(chainID, reqbin));
            res.json({ txid, status: 'ok', value });
        } catch (err) {
            res.status(400).json({ error: err.message || String(err) });
        }
    }

    function execute(contract, args, caller) {
        if (contract === 'c1query' && args.type === 'a_wallet') {
            var owners = [];
            for (var [uid, user] of users) {
                if (user.wallets.has(caller)) owners.push(uid);
            }
            return owners.length === 1 ? { user: owners[0] } : { user: owners };
        }
        if (contract === 'c1query' && args.type === 'dashboard') {
            return { users: users.size, groups: groupsByKey.size };
        }
        throw new Error(`Unsupported Blockchain+ stub call: ${contract}`);
    }

    function reset() {
        users.clear();
        groupsByKey.clear();
        nextUser = 1;
        nextGroup = 1;
    }

    function getUser(uid) {
        var user = users.get(uid);
        if (!user) throw new Error(`Unknown test UID: ${uid}`);
        return user;
    }
}