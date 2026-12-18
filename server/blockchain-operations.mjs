function assertOperation(operation) {
    if (!operation || typeof operation !== 'object') throw new Error('invalid blockchain operation');
    if (!Number.isSafeInteger(operation.sno) || operation.sno < 1) throw new Error('invalid blockchain operation id');
    if (typeof operation.type !== 'string' || !operation.type) throw new Error('invalid blockchain operation type');
    if (!(operation.request instanceof Uint8Array)) throw new Error('invalid blockchain operation request');
}

function needsPreparedTransaction(operation) {
    return operation.type !== 'create-uid';
}

class PreparedTransactionSlots {
    constructor(capacity) {
        if (!Number.isSafeInteger(capacity) || capacity < 1) throw new Error('invalid prepared transaction slots');
        this.capacity = capacity;
        this.reserved = new Set();
        this.waiters = [];
    }

    reserve(sno) {
        this.reserved.add(sno);
    }

    async acquire(sno) {
        if (this.reserved.has(sno)) return;
        if (this.reserved.size < this.capacity) {
            this.reserved.add(sno);
            return;
        }
        await new Promise(resolve => this.waiters.push({ sno, resolve }));
    }

    release(sno) {
        if (!this.reserved.delete(sno)) return;
        while (this.waiters.length > 0 && this.reserved.size < this.capacity) {
            var waiter = this.waiters.shift();
            if (this.reserved.has(waiter.sno)) {
                waiter.resolve();
                continue;
            }
            this.reserved.add(waiter.sno);
            waiter.resolve();
        }
    }
}

export default function initBlockchainOperations({ rdbms, bcplus, preparedTransactionSlots = 10, retryDelayMs = 5000 }) {
    if (!rdbms || typeof rdbms.create_blockchain_operation !== 'function') {
        throw new Error('invalid blockchain operation store');
    }
    if (!bcplus || typeof bcplus.prepare_transaction !== 'function' || typeof bcplus.send_transaction !== 'function') {
        throw new Error('invalid blockchain transaction client');
    }
    if (!Number.isSafeInteger(retryDelayMs) || retryDelayMs < 0) {
        throw new Error('invalid blockchain operation retry delay');
    }

    var slots = new PreparedTransactionSlots(preparedTransactionSlots);
    var retryTimers = new Map();

    return { begin, resume, recover };

    async function begin(op, sub, type, payload) {
        var transaction = await bcplus.prepare_transaction(type, payload);
        var operation = await rdbms.create_blockchain_operation(op, sub, {
            type,
            payload,
            txid: transaction.txid,
            request: transaction.request,
        });
        return await resume(operation);
    }

    async function resume(operation) {
        assertOperation(operation);
        var preparedTransaction = needsPreparedTransaction(operation);
        if (preparedTransaction) {
            await slots.acquire(operation.sno);
            var prepared = await rdbms.is_blockchain_operation_prepared(operation.sno);
            if (!prepared) {
                try {
                    await rdbms.prepare_blockchain_operation(operation.sno);
                } catch (err) {
                    try {
                        if (!await rdbms.is_blockchain_operation_prepared(operation.sno)) {
                            slots.release(operation.sno);
                        }
                    } catch (checkError) {
                        console.error('prepared transaction status check failed', operation.sno, checkError);
                    }
                    throw err;
                }
            }
        }
        var response;
        try {
            response = await bcplus.send_transaction(operation.request);
        } catch (err) {
            scheduleRetry(operation, err);
            throw err;
        }
        if (response?.status === 'ok') {
            if (preparedTransaction) {
                var result = await rdbms.commit_prepared_blockchain_operation(operation.sno);
                slots.release(operation.sno);
                clearRetry(operation.sno);
                return result;
            }
            clearRetry(operation.sno);
            return await rdbms.complete_blockchain_operation(operation.sno, response);
        }
        if (response && typeof response === 'object' && Object.hasOwn(response, 'status')) {
            if (preparedTransaction) {
                await rdbms.rollback_prepared_blockchain_operation(operation.sno);
                slots.release(operation.sno);
            }
            await rdbms.fail_blockchain_operation(operation.sno, response);
            clearRetry(operation.sno);
            throw new Error(`blockchain transaction failed: ${response.status}`);
        }
        var error = new Error(`blockchain transaction result is not confirmed: ${response?.status ?? 'invalid response'}`);
        scheduleRetry(operation, error);
        throw error;
    }

    function scheduleRetry(operation, error) {
        if (retryTimers.has(operation.sno)) return;
        var reason = error instanceof Error ? error.message : String(error);
        console.error(`blockchain operation retry scheduled in ${retryDelayMs}ms`, operation.sno, reason);
        var timer = setTimeout(async () => {
            retryTimers.delete(operation.sno);
            try {
                await resume(operation);
            } catch (retryError) {
                // resume schedules another attempt for transient send failures.
            }
        }, retryDelayMs);
        timer.unref?.();
        retryTimers.set(operation.sno, timer);
    }

    function clearRetry(sno) {
        var timer = retryTimers.get(sno);
        if (timer !== undefined) clearTimeout(timer);
        retryTimers.delete(sno);
    }

    async function recover() {
        var operations = await rdbms.list_pending_blockchain_operations();
        if (!Array.isArray(operations)) throw new Error('invalid pending blockchain operations');
        for (var operation of operations) {
            if (needsPreparedTransaction(operation) && await rdbms.is_blockchain_operation_prepared(operation.sno)) {
                slots.reserve(operation.sno);
            }
        }
        var results = [];
        for (var operation of operations) {
            try {
                results.push(await resume(operation));
            } catch (err) {
                var reason = err instanceof Error ? err.message : String(err);
                console.error('blockchain operation recovery failed', operation.sno, reason);
            }
        }
        return results;
    }
}