import assert from 'node:assert/strict';
import test from 'node:test';
import initBlockchainOperations from '../server/blockchain-operations.mjs';

test('送信例外後は保存済みの同一TX要求を自動再送する', async () => {
    var savedOperation;
    var sentRequests = [];
    var sendCount = 0;
    var prepared = false;
    var committed = false;
    var rdbms = {
        async create_blockchain_operation(op, sub, operation) {
            savedOperation = { sno: 1, ...operation };
            assert.equal(op, 'provider');
            assert.equal(sub, 'subject');
            return savedOperation;
        },
        async list_pending_blockchain_operations() {
            return [savedOperation];
        },
        async is_blockchain_operation_prepared() {
            return prepared;
        },
        async prepare_blockchain_operation() {
            prepared = true;
        },
        async commit_prepared_blockchain_operation(sno) {
            committed = true;
            return { sno };
        },
        async rollback_prepared_blockchain_operation() {
            throw new Error('unexpected rollback');
        },
        async fail_blockchain_operation() {
            throw new Error('unexpected transaction failure');
        },
    };
    var bcplus = {
        async prepare_transaction(type, payload) {
            assert.equal(type, 'clear-addresses');
            assert.deepEqual(payload, { uid: 'uid-1' });
            return { txid: 'tx-1', request: Uint8Array.of(1, 2, 3) };
        },
        async send_transaction(request) {
            sentRequests.push([...request]);
            if (++sendCount === 1) throw new Error('connection lost');
            return { status: 'ok', txid: 'tx-1', value: null };
        },
    };
    var operations = initBlockchainOperations({ rdbms, bcplus, retryDelayMs: 0 });

    await assert.rejects(
        operations.begin('provider', 'subject', 'clear-addresses', { uid: 'uid-1' }),
        /connection lost/,
    );
    await new Promise(resolve => setTimeout(resolve, 0));

    assert.deepEqual(sentRequests, [[1, 2, 3], [1, 2, 3]]);
    assert.equal(committed, true);
});

test('チェーンのdenied応答時はprepared transactionをrollbackして失敗確定する', async () => {
    var sentRequests = [];
    var committed = false;
    var prepared = false;
    var rolledBack = false;
    var failedResponse;
    var rdbms = {
        async create_blockchain_operation() {
            return { sno: 1, type: 'clear-addresses', request: Uint8Array.of(1) };
        },
        async list_pending_blockchain_operations() { return []; },
        async is_blockchain_operation_prepared() { return prepared; },
        async prepare_blockchain_operation() { prepared = true; },
        async commit_prepared_blockchain_operation() { committed = true; },
        async rollback_prepared_blockchain_operation() {
            prepared = false;
            rolledBack = true;
        },
        async fail_blockchain_operation(sno, response) { failedResponse = response; },
    };
    var bcplus = {
        async prepare_transaction() {
            return { txid: 'tx-1', request: Uint8Array.of(1) };
        },
        async send_transaction(request) {
            sentRequests.push([...request]);
            return { status: 'denied', txid: 'tx-1', value: 'rejected' };
        },
    };
    var operations = initBlockchainOperations({ rdbms, bcplus, retryDelayMs: 0 });

    await assert.rejects(
        operations.begin('provider', 'subject', 'clear-addresses', { uid: 'uid-1' }),
        /blockchain transaction failed: denied/,
    );
    await new Promise(resolve => setTimeout(resolve, 0));

    assert.deepEqual(sentRequests, [[1]]);
    assert.equal(rolledBack, true);
    assert.equal(committed, false);
    assert.deepEqual(failedResponse, { status: 'denied', txid: 'tx-1', value: 'rejected' });
});

test('チェーンのerror応答後はprepared transactionを保持して同じ要求を再送する', async () => {
    var sentRequests = [];
    var sendCount = 0;
    var prepared = false;
    var committed = false;
    var rdbms = {
        async create_blockchain_operation() {
            return { sno: 1, type: 'clear-addresses', request: Uint8Array.of(1) };
        },
        async list_pending_blockchain_operations() { return []; },
        async is_blockchain_operation_prepared() { return prepared; },
        async prepare_blockchain_operation() { prepared = true; },
        async commit_prepared_blockchain_operation() {
            prepared = false;
            committed = true;
        },
        async rollback_prepared_blockchain_operation() { throw new Error('unexpected rollback'); },
        async fail_blockchain_operation() { throw new Error('unexpected transaction failure'); },
    };
    var bcplus = {
        async prepare_transaction() {
            return { txid: 'tx-1', request: Uint8Array.of(1) };
        },
        async send_transaction(request) {
            sentRequests.push([...request]);
            if (++sendCount === 1) return { error: 'peer unavailable' };
            return { status: 'ok', txid: 'tx-1', value: null };
        },
    };
    var operations = initBlockchainOperations({ rdbms, bcplus, retryDelayMs: 0 });

    await assert.rejects(
        operations.begin('provider', 'subject', 'clear-addresses', { uid: 'uid-1' }),
        /blockchain transaction result is not confirmed: invalid response/,
    );
    await new Promise(resolve => setTimeout(resolve, 0));

    assert.deepEqual(sentRequests, [[1], [1]]);
    assert.equal(committed, true);
});

test('prepared transaction枠が1件なら次の操作は先行操作のcommit後にprepareする', async () => {
    var operationNumber = 0;
    var prepared = new Set();
    var events = [];
    var startFirstSend;
    var firstSendStarted = new Promise(resolve => startFirstSend = resolve);
    var completeFirstSend;
    var firstSendCompleted = new Promise(resolve => completeFirstSend = resolve);
    var rdbms = {
        async create_blockchain_operation(op, sub, operation) {
            return { sno: ++operationNumber, ...operation };
        },
        async list_pending_blockchain_operations() { return []; },
        async is_blockchain_operation_prepared(sno) { return prepared.has(sno); },
        async prepare_blockchain_operation(sno) {
            prepared.add(sno);
            events.push(`prepare-${sno}`);
        },
        async commit_prepared_blockchain_operation(sno) {
            prepared.delete(sno);
            events.push(`commit-${sno}`);
        },
        async rollback_prepared_blockchain_operation() {
            throw new Error('unexpected rollback');
        },
        async fail_blockchain_operation() {
            throw new Error('unexpected transaction failure');
        },
    };
    var bcplus = {
        async prepare_transaction(type, payload) {
            return { txid: `tx-${payload.uid}`, request: Uint8Array.of(Number(payload.uid.at(-1))) };
        },
        async send_transaction(request) {
            if (request[0] === 1) {
                startFirstSend();
                await firstSendCompleted;
            }
            return { status: 'ok', txid: `tx-${request[0]}` };
        },
    };
    var operations = initBlockchainOperations({ rdbms, bcplus, preparedTransactionSlots: 1 });

    var first = operations.begin('provider', 'subject-1', 'clear-addresses', { uid: 'uid-1' });
    await firstSendStarted;
    var second = operations.begin('provider', 'subject-2', 'clear-addresses', { uid: 'uid-2' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events, ['prepare-1']);

    completeFirstSend();
    await Promise.all([first, second]);

    assert.deepEqual(events, ['prepare-1', 'commit-1', 'prepare-2', 'commit-2']);
});