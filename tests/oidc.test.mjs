import assert from 'node:assert/strict';
import test from 'node:test';
import { auto_create_uid } from '../server/oidc.mjs';

test('自動UID作成はOIDCユーザー情報からUIDとGIDを作成する', async () => {
    var calls = [];
    var rdbms = {
        async get_account(op, sub) {
            calls.push(['get_account', op, sub]);
            return { status: 'none' };
        },
        async tx_get_uid(op, sub) {
            calls.push(['tx_get_uid', op, sub]);
            return { uid: null };
        },
    };
    var blockchainOperations = {
        async begin(op, sub, type, payload) {
            calls.push(['blockchainOperations.begin', op, sub, type, payload]);
        },
    };
    var idp = {
        name: 'entraid',
        auto_create_uid: true,
        uid_param: 'given_name email',
        gid_key: 'organization',
        gid_param: 'organization department',
    };
    var created = await auto_create_uid({
        rdbms,
        blockchainOperations,
        idp,
        sub: 'subject-1',
        userinfo: {
            given_name: 'Test',
            email: 'test@example.com',
            organization: 'Example Inc.',
            department: 'Engineering',
        },
    });

    assert.equal(created, true);
    assert.deepEqual(calls, [
        ['get_account', 'entraid', 'subject-1'],
        ['tx_get_uid', 'entraid', 'subject-1'],
        [
            'blockchainOperations.begin',
            'entraid',
            'subject-1',
            'create-uid',
            {
                descUID: 'entraid:{\n  "given_name": "Test",\n  "email": "test@example.com"\n}',
                gidKey: 'Example Inc.',
                descGID: 'entraid:{\n  "organization": "Example Inc.",\n  "department": "Engineering"\n}',
            },
        ],
    ]);
});

test('自動UID作成は削除済みUIDを再作成しない', async () => {
    var createCalled = false;
    var created = await auto_create_uid({
        rdbms: {
            async get_account() {
                return { status: 'none' };
            },
            async tx_get_uid() {
                return { uid: '' };
            },
            async create_uid() {
                createCalled = true;
            },
        },
        blockchainOperations: {},
        idp: {
            name: 'entraid',
            auto_create_uid: true,
            uid_param: 'name',
            gid_key: null,
            gid_param: null,
        },
        sub: 'subject-1',
        userinfo: { name: 'Test' },
    });

    assert.equal(created, false);
    assert.equal(createCalled, false);
});

test('自動UID作成を無効にしたIDPではアカウントを参照しない', async () => {
    var created = await auto_create_uid({
        rdbms: {
            async get_account() {
                throw new Error('get_account must not be called');
            },
        },
        blockchainOperations: {},
        idp: {
            name: 'entraid',
            auto_create_uid: false,
        },
        sub: 'subject-1',
        userinfo: {},
    });

    assert.equal(created, false);
});

test('既存UIDを持つアカウントは自動作成しない', async () => {
    var calls = [];
    var created = await auto_create_uid({
        rdbms: {
            async get_account(op, sub) {
                calls.push(['get_account', op, sub]);
                return { status: 'ok' };
            },
            async tx_get_uid() {
                throw new Error('tx_get_uid must not be called');
            },
        },
        blockchainOperations: {},
        idp: {
            name: 'entraid',
            auto_create_uid: true,
        },
        sub: 'subject-1',
        userinfo: {},
    });

    assert.equal(created, false);
    assert.deepEqual(calls, [['get_account', 'entraid', 'subject-1']]);
});