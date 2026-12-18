import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, afterEach, before, test } from 'node:test';
import pg from 'pg';
import initBlockchainOperations from '../server/blockchain-operations.mjs';
import RDBMS from '../server/rdbms.mjs';

const adminDatabaseURL = process.env.POSTGRES_TEST_URL;
const testDatabase = `dncware_did_test_${randomUUID().replaceAll('-', '')}`;
let testDatabaseURL;
let adminClient;
let inspectorClient;
let rdbms;
let transactionNumber = 0;

before(async () => {
    adminClient = new pg.Client(databaseConfig('postgres'));
    await adminClient.connect();
    await adminClient.query(`create database ${quoteIdentifier(testDatabase)};`);
    testDatabaseURL = databaseConfig(testDatabase);

    var bootstrapClient = new pg.Client(testDatabaseURL);
    await bootstrapClient.connect();
    try {
        await bootstrapClient.query(await readFile(new URL('../server/initdb.sql', import.meta.url), 'utf8'));
    } finally {
        await bootstrapClient.end();
    }

    rdbms = new RDBMS(testDatabaseURL);
    inspectorClient = new pg.Client(testDatabaseURL);
    await inspectorClient.connect();
    await rdbms.ensurePreparedTransactionsEnabled(1);
});

afterEach(async () => {
    if (!inspectorClient) return;
    await rollbackAllPreparedTransactions();
    await inspectorClient.query(`truncate blockchain_operation, wallet_record, oidc restart identity cascade;`);
    transactionNumber = 0;
});

after(async () => {
    if (inspectorClient) {
        try {
            await rollbackAllPreparedTransactions();
        } finally {
            await inspectorClient.end();
        }
    }
    if (rdbms) await rdbms.close();
    if (adminClient) {
        try {
            await adminClient.query(`drop database if exists ${quoteIdentifier(testDatabase)} with (force);`);
        } finally {
            await adminClient.end();
        }
    }
});

test('実PostgreSQLでuserinfoなしのOIDCアカウントを作成する', async () => {
    await rdbms.ensure_account('provider-1', 'subject-1');

    assert.deepEqual(
        await rdbms.get_account('provider-1', 'subject-1'),
        { status: 'none' },
    );
    var result = await inspectorClient.query(`select op,sub,uid,gid from oidc;`);
    assert.deepEqual(result.rows, [{ op: 'provider-1', sub: 'subject-1', uid: null, gid: null }]);
});

test('実PostgreSQLでパスキーtransportsをJSONBとして保存して読み出す', async () => {
    await createAccount({ uid: 'uid-1' });
    var record = walletRecord({
        credentialId: Buffer.from('credential-1').toString('base64url'),
        credentialTransports: ['internal'],
        credentialLabel: 'Test passkey',
    });

    assert.deepEqual(await rdbms.save_wallet_record('provider-1', 'subject-1', record), record);
    assert.deepEqual(
        await rdbms.list_wallet_passkeys('provider-1', 'subject-1'),
        [{
            credentialId: record.credentialId,
            credentialTransports: ['internal'],
            credentialLabel: 'Test passkey',
        }],
    );
});

test('実PostgreSQLでパスキー設定済みのウォレット記録更新を拒否する', async t => {
    t.mock.method(console, 'error', () => {});
    await createAccount({ uid: 'uid-1' });
    await rdbms.save_wallet_record('provider-1', 'subject-1', walletRecord({
        credentialId: Buffer.from('credential-1').toString('base64url'),
    }));

    await assert.rejects(
        rdbms.save_wallet_record('provider-1', 'subject-1', walletRecord({
            credentialId: Buffer.from('credential-2').toString('base64url'),
        })),
        /wallet passkey configuration cannot be changed/,
    );
});

test('実PostgreSQLでcreate-walletのcommitがウォレット記録を作成する', async () => {
    await createAccount({ uid: 'uid-1' });
    var record = walletRecord({ walletAddress: 'wallet-address-new' });
    var operations = initBlockchainOperations({ rdbms, bcplus: blockchainClient({ status: 'ok' }) });

    await operations.begin('provider-1', 'subject-1', 'create-wallet', {
        uid: 'uid-1',
        walletAddress: record.walletAddress,
        record,
    });

    assert.deepEqual(
        await rdbms.get_wallet_record('provider-1', 'subject-1', { walletAddress: record.walletAddress }),
        record,
    );
    assert.equal(await latestOperationStatus(), 'completed');
});

test('実PostgreSQLでdelete-walletのcommitが対象のウォレット記録だけを削除する', async () => {
    await createAccountWithWallet();
    var retainedAddress = 'wallet-address-1';
    var deletedAddress = 'wallet-address-2';
    await rdbms.save_wallet_record('provider-1', 'subject-1', walletRecord({ walletAddress: deletedAddress }));
    var operations = initBlockchainOperations({ rdbms, bcplus: blockchainClient({ status: 'ok' }) });

    await operations.begin('provider-1', 'subject-1', 'delete-wallet', {
        uid: 'uid-1',
        walletAddress: deletedAddress,
    });

    assert.notEqual(
        await rdbms.get_wallet_record('provider-1', 'subject-1', { walletAddress: retainedAddress }),
        null,
    );
    assert.equal(
        await rdbms.get_wallet_record('provider-1', 'subject-1', { walletAddress: deletedAddress }),
        null,
    );
    assert.equal(await latestOperationStatus(), 'completed');
});

test('実PostgreSQLでdelete-uidのcommitがUIDとウォレット記録を削除する', async () => {
    await createAccountWithWallet();
    var operations = initBlockchainOperations({ rdbms, bcplus: blockchainClient({ status: 'ok' }) });

    await operations.begin('provider-1', 'subject-1', 'delete-uid', { uid: 'uid-1' });

    assert.deepEqual(await rdbms.get_account('provider-1', 'subject-1'), { status: 'none' });
    assert.equal(
        await rdbms.get_wallet_record('provider-1', 'subject-1', { walletAddress: 'wallet-address-1' }),
        null,
    );
    var account = await inspectorClient.query(`select uid,gid from oidc where op='provider-1' and sub='subject-1';`);
    assert.deepEqual(account.rows, [{ uid: '', gid: null }]);
    assert.equal(await latestOperationStatus(), 'completed');
});

test('実PostgreSQLでcreate-uidの成功応答がUIDとGIDを確定する', async () => {
    await createAccount();
    var operations = initBlockchainOperations({
        rdbms,
        bcplus: blockchainClient({ status: 'ok', value: ['uid-1', 'gid-1'] }),
    });

    await operations.begin('provider-1', 'subject-1', 'create-uid', {
        descUID: 'provider-1:{"name":"Test"}',
    });

    assert.deepEqual(
        await rdbms.get_account('provider-1', 'subject-1'),
        { status: 'ok', uid: 'uid-1', gid: 'gid-1' },
    );
    assert.equal(await latestOperationStatus(), 'completed');
});

test('実PostgreSQLでチェーンのdenied応答時はprepared transactionをrollbackして失敗確定する', async () => {
    await createAccountWithWallet();
    var operations = initBlockchainOperations({
        rdbms,
        bcplus: blockchainClient({ status: 'denied', value: 'rejected' }),
        retryDelayMs: 60 * 60 * 1000,
    });

    await assert.rejects(
        operations.begin('provider-1', 'subject-1', 'clear-addresses', { uid: 'uid-1' }),
        /blockchain transaction failed: denied/,
    );

    assert.equal(await totalPreparedTransactionCount(), 0);
    assert.equal(await latestOperationStatus(), 'failed');
});

test('実PostgreSQLでprepared transaction中はコミット済みのウォレット記録を読み出す', async () => {
    await createAccountWithWallet();
    var operation = await createOperation('clear-addresses', { uid: 'uid-1' });

    await rdbms.prepare_blockchain_operation(operation.sno);

    assert.equal(await rdbms.is_blockchain_operation_prepared(operation.sno), true);
    assert.equal(await preparedTransactionCount(operation.gid), 1);
    assert.deepEqual(
        await rdbms.get_account('provider-1', 'subject-1'),
        { status: 'ok', uid: 'uid-1', gid: null },
    );
    assert.notEqual(
        await rdbms.get_wallet_record('provider-1', 'subject-1', { walletAddress: 'wallet-address-1' }),
        null,
    );
    assert.deepEqual(await rdbms.list_wallet_passkeys('provider-1', 'subject-1'), []);

    await rdbms.commit_prepared_blockchain_operation(operation.sno);

    assert.equal(await rdbms.is_blockchain_operation_prepared(operation.sno), false);
    assert.equal(await rdbms.get_wallet_record('provider-1', 'subject-1', { walletAddress: 'wallet-address-1' }), null);
    assert.equal(await operationStatus(operation.sno), 'completed');
});

test('実PostgreSQLのprepared transaction上限と同じ管理枠を許可する', async () => {
    var result = await inspectorClient.query(`show max_prepared_transactions;`);
    var maximum = Number(result.rows[0].max_prepared_transactions);

    await rdbms.ensurePreparedTransactionsEnabled(maximum);
});

test('実PostgreSQLのprepared transaction上限より大きい管理枠を拒否する', async () => {
    var result = await inspectorClient.query(`show max_prepared_transactions;`);
    var maximum = Number(result.rows[0].max_prepared_transactions);

    await assert.rejects(
        rdbms.ensurePreparedTransactionsEnabled(maximum + 1),
        new RegExp(`must be at least ${maximum + 1}`),
    );
});

test('実PostgreSQLで管理枠が1件なら2件目は先行操作のcommit後までprepareしない', async () => {
    await createAccountWithWallet();
    await createAccountWithWallet({
        sub: 'subject-2',
        uid: 'uid-2',
        walletAddress: 'wallet-address-2',
    });
    var startFirstSend;
    var firstSendStarted = new Promise(resolve => startFirstSend = resolve);
    var completeFirstSend;
    var firstSendCompleted = new Promise(resolve => completeFirstSend = resolve);
    var bcplus = {
        async prepare_transaction(type, payload) {
            var requestNumber = payload.uid === 'uid-1' ? 1 : 2;
            return { txid: `tx-${payload.uid}`, request: Uint8Array.of(requestNumber) };
        },
        async send_transaction(request) {
            if (request[0] === 1) {
                startFirstSend();
                await firstSendCompleted;
            }
            return { status: 'ok', txid: `tx-uid-${request[0]}` };
        },
    };
    var operations = initBlockchainOperations({ rdbms, bcplus, preparedTransactionSlots: 1 });

    var first = operations.begin('provider-1', 'subject-1', 'clear-addresses', { uid: 'uid-1' });
    await firstSendStarted;
    var second = operations.begin('provider-1', 'subject-2', 'clear-addresses', { uid: 'uid-2' });
    await waitForPendingOperationCount(2);

    assert.equal(await totalPreparedTransactionCount(), 1);

    completeFirstSend();
    await Promise.all([first, second]);

    assert.equal(await totalPreparedTransactionCount(), 0);
    assert.equal(await rdbms.get_wallet_record('provider-1', 'subject-1', { walletAddress: 'wallet-address-1' }), null);
    assert.equal(await rdbms.get_wallet_record('provider-1', 'subject-2', { walletAddress: 'wallet-address-2' }), null);
});

test('実PostgreSQLでprepared transactionをrollbackするとウォレット記録が維持される', async () => {
    await createAccountWithWallet();
    var operation = await createOperation('clear-addresses', { uid: 'uid-1' });

    await rdbms.prepare_blockchain_operation(operation.sno);
    await rdbms.rollback_prepared_blockchain_operation(operation.sno);
    await rdbms.fail_blockchain_operation(operation.sno, { status: 'error', value: 'rejected' });

    assert.equal(await rdbms.is_blockchain_operation_prepared(operation.sno), false);
    assert.notEqual(
        await rdbms.get_wallet_record('provider-1', 'subject-1', { walletAddress: 'wallet-address-1' }),
        null,
    );
    assert.equal(await operationStatus(operation.sno), 'failed');
});

test('再起動後の復旧は実PostgreSQLのprepared transactionを同じ保存済みrequestでcommitする', async () => {
    await createAccountWithWallet();
    var operation = await createOperation('clear-addresses', { uid: 'uid-1' });
    var sentRequests = [];
    var bcplus = {
        async prepare_transaction() {
            throw new Error('prepare_transaction must not be called during recovery');
        },
        async send_transaction(request) {
            sentRequests.push([...request]);
            return { status: 'ok', txid: operation.txid };
        },
    };

    await rdbms.prepare_blockchain_operation(operation.sno);
    await bcplus.send_transaction(operation.request);

    await rdbms.close();
    rdbms = new RDBMS(testDatabaseURL);
    var restartedOperations = initBlockchainOperations({ rdbms, bcplus });
    await restartedOperations.recover();

    assert.deepEqual(sentRequests, [[1, 2, 3], [1, 2, 3]]);
    assert.equal(await rdbms.is_blockchain_operation_prepared(operation.sno), false);
    assert.equal(await rdbms.get_wallet_record('provider-1', 'subject-1', { walletAddress: 'wallet-address-1' }), null);
    assert.equal(await operationStatus(operation.sno), 'completed');
});

async function createAccountWithWallet({ op = 'provider-1', sub = 'subject-1', uid = 'uid-1', walletAddress = 'wallet-address-1' } = {}) {
    await createAccount({ op, sub, uid });
    await rdbms.save_wallet_record(op, sub, walletRecord({ uid, walletAddress }));
}

async function createAccount({ op = 'provider-1', sub = 'subject-1', uid } = {}) {
    await rdbms.ensure_account(op, sub);
    if (uid !== undefined) {
        await inspectorClient.query(`update oidc set uid=$3 where op=$1 and sub=$2;`, [op, sub, uid]);
    }
}

function walletRecord({
    uid = 'uid-1',
    walletAddress = 'wallet-address-1',
    credentialId = null,
    credentialTransports = null,
    credentialLabel = null,
} = {}) {
    return {
        uid,
        walletAddress,
        oidcShare: Buffer.alloc(32, 1).toString('base64url'),
        sealedBackup: { iv: 'test-iv', ciphertext: 'test-ciphertext' },
        credentialId,
        credentialTransports,
        credentialLabel,
    };
}

async function createOperation(type, payload) {
    transactionNumber += 1;
    return await rdbms.create_blockchain_operation('provider-1', 'subject-1', {
        type,
        payload,
        txid: `transaction-${transactionNumber}`,
        request: Uint8Array.of(1, 2, 3),
    });
}

async function preparedTransactionCount(gid) {
    var result = await inspectorClient.query(`
        select 1 from pg_prepared_xacts
        where database=current_database() and gid=$1;
    `, [gid]);
    return result.rowCount;
}

async function totalPreparedTransactionCount() {
    var result = await inspectorClient.query(`select 1 from pg_prepared_xacts where database=current_database();`);
    return result.rowCount;
}

async function waitForPendingOperationCount(expectedCount) {
    for (var attempt = 0; attempt < 100; attempt++) {
        var result = await inspectorClient.query(`select count(*) as count from blockchain_operation where status='pending';`);
        if (Number(result.rows[0].count) === expectedCount) return;
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error(`expected ${expectedCount} pending blockchain operations`);
}

async function operationStatus(sno) {
    var result = await inspectorClient.query(`select status from blockchain_operation where sno=$1;`, [sno]);
    return result.rows[0]?.status;
}

async function latestOperationStatus() {
    var result = await inspectorClient.query(`select status from blockchain_operation order by sno desc limit 1;`);
    return result.rows[0]?.status;
}

async function rollbackAllPreparedTransactions() {
    var result = await inspectorClient.query(`select gid from pg_prepared_xacts where database=current_database();`);
    for (var { gid } of result.rows) {
        assert.match(gid, /^dncware-blockchain-operation-[1-9][0-9]*$/);
        await inspectorClient.query(`rollback prepared '${gid}';`);
    }
}

function databaseConfig(database) {
    if (adminDatabaseURL) {
        var parsed = new URL(adminDatabaseURL);
        parsed.pathname = `/${database}`;
        return { connectionString: parsed.toString() };
    }
    return {
        host: process.env.PGHOST || '/var/run/postgresql',
        port: process.env.PGPORT,
        user: process.env.PGUSER,
        password: process.env.PGPASSWORD,
        database,
    };
}

function quoteIdentifier(identifier) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(identifier)) throw new Error('invalid SQL identifier');
    return `"${identifier}"`;
}

function blockchainClient(response) {
    transactionNumber += 1;
    var txid = `executor-transaction-${transactionNumber}`;
    return {
        async prepare_transaction() {
            return { txid, request: Uint8Array.of(9, transactionNumber) };
        },
        async send_transaction() {
            return response;
        },
    };
}