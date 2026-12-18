// Copyright (c) 2025-2026 Toshiba Corporation.
// This source code is licensed under the MIT license.

import { Buffer } from 'node:buffer';
import pg from 'pg';

const lastSQLs = new WeakMap();

function assert(x) {
    if (!x) throw new Error('assert');
}

assert.equal = function(x, y) {
    if (x !== y) throw new Error(`assert ${x} !== ${y}`);
}

function encodeBase64url(value) {
    if (value == null) return null;
    return Buffer.from(value).toString('base64url');
}

function decodeBase64url(value, name) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) {
        throw new Error(`invalid ${name}`);
    }
    return Buffer.from(value, 'base64url');
}

function walletRecordFromRow(row) {
    return {
        uid: row.uid,
        walletAddress: row.wallet_address,
        oidcShare: encodeBase64url(row.oidc_share),
        sealedBackup: row.sealed_backup,
        credentialId: encodeBase64url(row.credential_id),
        credentialTransports: row.credential_transports,
        credentialLabel: row.credential_label,
    };
}

function blockchainOperationFromRow(row) {
    return {
        sno: Number(row.sno),
        type: row.type,
        uid: row.uid,
        txid: row.txid,
        request: new Uint8Array(row.request),
        payload: row.payload,
        gid: row.gid,
    };
}

function blockchainOperationGid(sno) {
    if (!Number.isSafeInteger(sno) || sno < 1) throw new Error('invalid blockchain operation id');
    return `dncware-blockchain-operation-${sno}`;
}

function preparedTransactionStatement(command, gid) {
    if (typeof gid !== 'string' || !/^dncware-blockchain-operation-[1-9][0-9]*$/.test(gid)) {
        throw new Error('invalid prepared transaction id');
    }
    return `${command} '${gid}'`;
}

function normalizeWalletRecord(record) {
    if (!record || typeof record !== 'object') throw new Error('invalid wallet record');
    var { uid, walletAddress, oidcShare, sealedBackup } = record;
    if (typeof uid !== 'string' || !uid) throw new Error('invalid uid');
    if (typeof walletAddress !== 'string' || !walletAddress) throw new Error('invalid walletAddress');
    var share = decodeBase64url(oidcShare, 'oidcShare');
    if (share.length !== 32) throw new Error('invalid oidcShare length');
    if (!sealedBackup || typeof sealedBackup !== 'object') throw new Error('invalid sealedBackup');
    var credential = record.credentialId == null
        ? null
        : decodeBase64url(record.credentialId, 'credentialId');
    var transports = record.credentialTransports ?? null;
    if (transports !== null && (!Array.isArray(transports) || transports.some(x => typeof x !== 'string'))) {
        throw new Error('invalid credentialTransports');
    }
    var label = record.credentialLabel ?? null;
    if (label !== null && typeof label !== 'string') throw new Error('invalid credentialLabel');
    return {
        uid,
        walletAddress,
        share,
        sealedBackup,
        credential,
        transportsJSON: transports === null ? null : JSON.stringify(transports),
        label,
    };
}

async function query(client, sql, values = []) {
    try {
        lastSQLs.set(client, sql);
        return await client.query(sql, values);
    } catch (err) {
        throw new Error(err.message + '\n' + sql);
    }
}

async function assertNoPendingBlockchainOperation(client, accountId) {
    var pending = await query(client, `
        select 1 from blockchain_operation
        where oidc_account_id=$1 and status='pending';
    `, [accountId]);
    if (pending.rowCount > 0) throw new Error('account update is in progress');
}

async function saveWalletRecord(client, account, record) {
    var existing = await query(client, `
        select credential_id from wallet_record
        where oidc_account_id=$1 and wallet_address=$2;
    `, [account.sno, record.walletAddress]);
    if (existing.rowCount > 0) {
        if (existing.rows[0].credential_id !== null || record.credential === null) {
            throw new Error('wallet passkey configuration cannot be changed');
        }
    }
    var res = await query(client, `
        insert into wallet_record
            (oidc_account_id,uid,wallet_address,oidc_share,sealed_backup,credential_id,credential_transports,credential_label)
        values ($1,$2,$3,$4,$5,$6,$7,$8)
        on conflict (oidc_account_id,wallet_address) do update set
            uid=excluded.uid,
            wallet_address=excluded.wallet_address,
            oidc_share=excluded.oidc_share,
            sealed_backup=excluded.sealed_backup,
            credential_id=excluded.credential_id,
            credential_transports=excluded.credential_transports,
            credential_label=excluded.credential_label
        returning *;
    `, [account.sno, record.uid, record.walletAddress, record.share, record.sealedBackup, record.credential, record.transportsJSON, record.label]);
    return walletRecordFromRow(res.rows[0]);
}

export default class RDBMS {
    constructor(config) {
        var pool = new pg.Pool(config)
        pool.on('error', (err, client) => debug('ERROR', err, lastSQLs.get(client)));
        this.pool = pool;
    }

    async close() {
        await this.pool.end();
    }

    async tx(func) {
        var client = await this.pool.connect();
        try {
            await query(client, `begin;`);
            var res = await func(client);
            await query(client, `commit;`);
            return res;
        } catch (err) {
            console.error(err);
            await query(client, `abort;`);
            throw err;
        } finally {
            client.release();
        }
    }

    async ensure_account(op, sub) {
        assert.equal(typeof op, 'string');
        assert.equal(typeof sub, 'string');
        await this.tx(async client => {
            await query(client, `lock table oidc;`);
            var res = await query(client, `select sno from oidc where op=$1 and sub=$2;`, [op, sub]);
            if (res.rowCount === 0) {
                await query(client, `insert into oidc (op,sub) values ($1,$2);`, [op, sub]);
            }
        });
    }

    async get_account(op, sub) {
        assert.equal(typeof op, 'string');
        assert.equal(typeof sub, 'string');
        return await this.tx(async client => {
            var res = await query(client, `select * from oidc where op=$1 and sub=$2;`, [op, sub]);
            if (res.rowCount > 0) {
                var e = res.rows[0];
                assert.equal(e.op, op);
                assert.equal(e.sub, sub);
                var uid = e.uid;
                var gid = e.gid;
                if (uid) return { status: 'ok', uid, gid };
            }
            return { status: 'none' };
        });
    }

    async tx_get_uid(op, sub) {
        assert.equal(typeof op, 'string');
        assert.equal(typeof sub, 'string');
        return await this.tx(async client => {
            var res = await query(client, `select uid from oidc where op=$1 and sub=$2;`, [op, sub]);
            if (res.rowCount === 0) return { uid: null };
            var account = await query(client, `select sno from oidc where op=$1 and sub=$2;`, [op, sub]);
            await assertNoPendingBlockchainOperation(client, account.rows[0].sno);
            return { uid: res.rows[0].uid };
        });
    }

    async ensurePreparedTransactionsEnabled(preparedTransactionSlots = 10) {
        if (!Number.isSafeInteger(preparedTransactionSlots) || preparedTransactionSlots < 1) {
            throw new Error('invalid prepared transaction slots');
        }
        var client = await this.pool.connect();
        try {
            var result = await query(client, `show max_prepared_transactions;`);
            if (Number(result.rows[0]?.max_prepared_transactions) < preparedTransactionSlots) {
                throw new Error(`PostgreSQL max_prepared_transactions must be at least ${preparedTransactionSlots}`);
            }
        } finally {
            client.release();
        }
    }

    async create_blockchain_operation(op, sub, operation) {
        assert.equal(typeof op, 'string');
        assert.equal(typeof sub, 'string');
        if (!operation || typeof operation !== 'object') throw new Error('invalid blockchain operation');
        var { type, payload, txid, request } = operation;
        if (typeof type !== 'string' || !type) throw new Error('invalid blockchain operation type');
        if (!payload || typeof payload !== 'object') throw new Error('invalid blockchain operation payload');
        if (typeof txid !== 'string' || !txid) throw new Error('invalid blockchain transaction id');
        if (!(request instanceof Uint8Array) || request.length === 0) throw new Error('invalid blockchain transaction request');
        return await this.tx(async client => {
            var account = await query(client, `select sno,uid from oidc where op=$1 and sub=$2;`, [op, sub]);
            if (account.rowCount === 0) throw new Error('not logged in');
            await assertNoPendingBlockchainOperation(client, account.rows[0].sno);
            account = await query(client, `select sno,uid from oidc where op=$1 and sub=$2 for update;`, [op, sub]);
            await assertNoPendingBlockchainOperation(client, account.rows[0].sno);
            assertBlockchainOperationOwnership(type, payload, account.rows[0]);
            var result = await query(client, `
                insert into blockchain_operation (oidc_account_id,uid,type,txid,request,payload,status)
                values ($1,$2,$3,$4,$5,$6,'pending')
                returning *;
            `, [
                account.rows[0].sno,
                account.rows[0].uid,
                type,
                txid,
                Buffer.from(request),
                payload,
            ]);
            var gid = blockchainOperationGid(Number(result.rows[0].sno));
            var updated = await query(client, `update blockchain_operation set gid=$2 where sno=$1 returning *;`, [result.rows[0].sno, gid]);
            return blockchainOperationFromRow(updated.rows[0]);
        });
    }

    async list_pending_blockchain_operations() {
        return await this.tx(async client => {
            var result = await query(client, `
                select * from blockchain_operation
                where status='pending'
                order by sno;
            `);
            return result.rows.map(blockchainOperationFromRow);
        });
    }

    async is_blockchain_operation_prepared(sno) {
        if (!Number.isSafeInteger(sno) || sno < 1) throw new Error('invalid blockchain operation id');
        return await this.tx(async client => {
            var operation = await query(client, `select gid from blockchain_operation where sno=$1 and status='pending';`, [sno]);
            if (operation.rowCount === 0) return false;
            var prepared = await query(client, `
                select 1 from pg_prepared_xacts
                where database=current_database() and gid=$1;
            `, [operation.rows[0].gid]);
            return prepared.rowCount > 0;
        });
    }

    async prepare_blockchain_operation(sno) {
        if (!Number.isSafeInteger(sno) || sno < 1) throw new Error('invalid blockchain operation id');
        var client = await this.pool.connect();
        var transactionOpen = false;
        try {
            await query(client, `begin;`);
            transactionOpen = true;
            var result = await query(client, `
                select bo.*,o.sno as account_sno,o.uid as account_uid
                from blockchain_operation bo
                join oidc o on o.sno=bo.oidc_account_id
                where bo.sno=$1 and bo.status='pending'
                for update of bo,o;
            `, [sno]);
            if (result.rowCount === 0) throw new Error('blockchain operation is not pending');
            var operation = blockchainOperationFromRow(result.rows[0]);
            var account = { sno: result.rows[0].account_sno, uid: result.rows[0].account_uid };
            await applyPreparedBlockchainOperation(client, operation, account);
            await query(client, `update blockchain_operation set status='completed' where sno=$1;`, [sno]);
            await query(client, preparedTransactionStatement('prepare transaction', operation.gid));
            transactionOpen = false;
        } catch (err) {
            if (transactionOpen) {
                try {
                    await query(client, `abort;`);
                } catch (abortError) {
                    console.error(abortError);
                }
            }
            throw err;
        } finally {
            client.release();
        }
    }

    async commit_prepared_blockchain_operation(sno) {
        if (!Number.isSafeInteger(sno) || sno < 1) throw new Error('invalid blockchain operation id');
        var client = await this.pool.connect();
        try {
            var operation = await query(client, `select gid from blockchain_operation where sno=$1 and status='pending';`, [sno]);
            if (operation.rowCount === 0) return;
            await query(client, preparedTransactionStatement('commit prepared', operation.rows[0].gid));
        } finally {
            client.release();
        }
    }

    async rollback_prepared_blockchain_operation(sno) {
        if (!Number.isSafeInteger(sno) || sno < 1) throw new Error('invalid blockchain operation id');
        var client = await this.pool.connect();
        try {
            var operation = await query(client, `select gid from blockchain_operation where sno=$1 and status='pending';`, [sno]);
            if (operation.rowCount === 0) return;
            await query(client, preparedTransactionStatement('rollback prepared', operation.rows[0].gid));
        } finally {
            client.release();
        }
    }

    async complete_blockchain_operation(sno, response) {
        if (!Number.isSafeInteger(sno) || sno < 1) throw new Error('invalid blockchain operation id');
        if (!response || response.status !== 'ok') throw new Error('invalid blockchain operation response');
        return await this.tx(async client => {
            var result = await query(client, `
                select bo.*,o.sno as account_sno,o.uid as account_uid
                from blockchain_operation bo
                join oidc o on o.sno=bo.oidc_account_id
                where bo.sno=$1 and bo.status='pending'
                for update of bo,o;
            `, [sno]);
            if (result.rowCount === 0) return;
            var operation = blockchainOperationFromRow(result.rows[0]);
            if (operation.type !== 'create-uid') throw new Error('blockchain operation requires prepared transaction');
            var [uid, gid] = response.value ?? [];
            if (typeof uid !== 'string' || !uid || (gid !== null && typeof gid !== 'string')) {
                throw new Error('invalid create UID response');
            }
            if (result.rows[0].account_uid) throw new Error('UID already exists');
            await query(client, `update oidc set uid=$2,gid=$3 where sno=$1;`, [result.rows[0].account_sno, uid, gid]);
            await query(client, `update blockchain_operation set status='completed',response=$2 where sno=$1;`, [sno, response]);
        });
    }

    async fail_blockchain_operation(sno, response) {
        if (!Number.isSafeInteger(sno) || sno < 1) throw new Error('invalid blockchain operation id');
        return await this.tx(async client => {
            await query(client, `
                update blockchain_operation
                set status='failed',response=$2
                where sno=$1 and status='pending';
            `, [sno, response]);
        });
    }

    async get_wallet_record(op, sub, selector) {
        assert.equal(typeof op, 'string');
        assert.equal(typeof sub, 'string');
        if (!selector || typeof selector !== 'object') throw new Error('invalid selector');
        var walletAddress = selector.walletAddress;
        var credentialId = selector.credentialId;
        if ((typeof walletAddress === 'string') === (typeof credentialId === 'string')) {
            throw new Error('specify exactly one wallet record selector');
        }
        return await this.tx(async client => {
            var account = await query(client, `select sno from oidc where op=$1 and sub=$2;`, [op, sub]);
            if (account.rowCount === 0) return null;
            if (typeof walletAddress === 'string') {
                var res = await query(client, `
                    select wr.* from wallet_record wr
                    join oidc o on o.sno=wr.oidc_account_id
                    where o.op=$1 and o.sub=$2 and o.uid=wr.uid and wr.wallet_address=$3;
                `, [op, sub, walletAddress]);
            } else {
                var credential = decodeBase64url(credentialId, 'credentialId');
                var res = await query(client, `
                    select wr.* from wallet_record wr
                    join oidc o on o.sno=wr.oidc_account_id
                    where o.op=$1 and o.sub=$2 and o.uid=wr.uid and wr.credential_id=$3;
                `, [op, sub, credential]);
            }
            if (res.rowCount === 0) return null;
            return walletRecordFromRow(res.rows[0]);
        });
    }

    async list_wallet_passkeys(op, sub) {
        assert.equal(typeof op, 'string');
        assert.equal(typeof sub, 'string');
        return await this.tx(async client => {
            var account = await query(client, `select sno from oidc where op=$1 and sub=$2;`, [op, sub]);
            if (account.rowCount === 0) return [];
            var res = await query(client, `
                select wr.credential_id,wr.credential_transports,wr.credential_label
                from wallet_record wr
                join oidc o on o.sno=wr.oidc_account_id
                where o.op=$1 and o.sub=$2 and o.uid=wr.uid and wr.credential_id is not null
                order by wr.sno;
            `, [op, sub]);
            return res.rows.map(row => ({
                credentialId: encodeBase64url(row.credential_id),
                credentialTransports: row.credential_transports,
                credentialLabel: row.credential_label,
            }));
        });
    }

    async save_wallet_record(op, sub, record) {
        assert.equal(typeof op, 'string');
        assert.equal(typeof sub, 'string');
        var normalized = normalizeWalletRecord(record);
        return await this.tx(async client => {
            var account = await query(client, `select sno,uid from oidc where op=$1 and sub=$2 for update;`, [op, sub]);
            if (account.rowCount === 0 || account.rows[0].uid !== normalized.uid) throw new Error('invalid uid');
            await assertNoPendingBlockchainOperation(client, account.rows[0].sno);
            return await saveWalletRecord(client, account.rows[0], normalized);
        });
    }

    async delete_wallet_record(op, sub, walletAddress) {
        assert.equal(typeof op, 'string');
        assert.equal(typeof sub, 'string');
        if (typeof walletAddress !== 'string' || !walletAddress) throw new Error('invalid walletAddress');
        await this.tx(async client => {
            var account = await query(client, `select sno from oidc where op=$1 and sub=$2;`, [op, sub]);
            if (account.rowCount === 0) return;
            await assertNoPendingBlockchainOperation(client, account.rows[0].sno);
            await query(client, `
                delete from wallet_record wr using oidc o
                where wr.oidc_account_id=o.sno and o.op=$1 and o.sub=$2
                    and o.uid=wr.uid and wr.wallet_address=$3;
            `, [op, sub, walletAddress]);
        });
    }

    async create_uid(op, sub, handler) { // self control
        assert.equal(typeof op, 'string');
        assert.equal(typeof sub, 'string');
        return await this.tx(async client => {
            await query(client, `lock table oidc;`);
            var res = await query(client, `select * from oidc where op=$1 and sub=$2;`, [op, sub]);
            if (res.rowCount === 0) throw 'not logged in';
            var e = res.rows[0];
            assert.equal(e.op, op);
            assert.equal(e.sub, sub);
            var sno = e.sno;
            var uid = e.uid;
            if (uid) throw 'already created';
            var [uid, gid] = await handler();
            await query(client, `update oidc set uid=$2,gid=$3 where sno=$1;`, [sno, uid, gid]);
        });
    }

    async delete_uid(op, sub, handler) { // self control
        assert.equal(typeof op, 'string');
        assert.equal(typeof sub, 'string');
        return await this.tx(async client => {
            await query(client, `lock table oidc;`);
            var res = await query(client, `select * from oidc where op=$1 and sub=$2;`, [op, sub]);
            if (res.rowCount === 0) return;
            var e = res.rows[0];
            assert.equal(e.op, op);
            assert.equal(e.sub, sub);
            var sno = e.sno;
            var uid = e.uid;
            if (uid === null || uid === '') return;
            await handler(uid);
            await query(client, `delete from wallet_record where oidc_account_id=$1 and uid=$2;`, [sno, uid]);
            await query(client, `update oidc set uid='',gid=null where sno=$1;`, [sno]);
        });
    }

    async hook_uid(op, sub, handler) {
        assert.equal(typeof op, 'string');
        assert.equal(typeof sub, 'string');
        return await this.tx(async client => {
            await query(client, `lock table oidc;`);
            var res = await query(client, `select * from oidc where op=$1 and sub=$2;`, [op, sub]);
            if (res.rowCount === 0) return;
            var e = res.rows[0];
            assert.equal(e.op, op);
            assert.equal(e.sub, sub);
            var uid = e.uid;
            var gid = e.gid;
            await handler(uid, gid);
        });
    }

}

async function applyPreparedBlockchainOperation(client, operation, account) {
    var payload = operation.payload;
    if (!payload || typeof payload !== 'object') throw new Error('invalid blockchain operation payload');
    if (operation.type === 'create-wallet') {
        var record = normalizeWalletRecord(payload.record);
        if (record.uid !== account.uid) throw new Error('invalid uid');
        await saveWalletRecord(client, account, record);
        return;
    }
    if (operation.type === 'delete-wallet') {
        if (payload.uid !== account.uid || typeof payload.walletAddress !== 'string' || !payload.walletAddress) {
            throw new Error('invalid wallet deletion');
        }
        await query(client, `
            delete from wallet_record
            where oidc_account_id=$1 and uid=$2 and wallet_address=$3;
        `, [account.sno, account.uid, payload.walletAddress]);
        return;
    }
    if (operation.type === 'clear-addresses') {
        if (payload.uid !== account.uid) throw new Error('invalid uid');
        await query(client, `delete from wallet_record where oidc_account_id=$1 and uid=$2;`, [account.sno, account.uid]);
        return;
    }
    if (operation.type === 'delete-uid') {
        if (payload.uid !== account.uid) throw new Error('invalid uid');
        await query(client, `delete from wallet_record where oidc_account_id=$1 and uid=$2;`, [account.sno, account.uid]);
        await query(client, `update oidc set uid='',gid=null where sno=$1;`, [account.sno]);
        return;
    }
    if (operation.type === 'add-address' || operation.type === 'del-address') {
        if (payload.uid !== account.uid || typeof payload.walletAddress !== 'string' || !payload.walletAddress) {
            throw new Error('invalid wallet address operation');
        }
        return;
    }
    throw new Error('unsupported prepared blockchain operation');
}

function assertBlockchainOperationOwnership(type, payload, account) {
    if (type === 'create-uid') {
        if (account.uid) throw new Error('UID already exists');
        return;
    }
    if (payload.uid !== account.uid) throw new Error('invalid uid');
}
