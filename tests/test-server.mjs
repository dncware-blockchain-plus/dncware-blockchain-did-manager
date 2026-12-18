// Test Server - PostgreSQL and OIDC Provider free version
// Copyright (c) 2025-2026 Toshiba Corporation.
// This source code is licensed under the MIT license.

import express from 'express';
import session from 'express-session';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import testSettings from './test-settings.json' with { type: 'json' };
import { createBlockchainStub } from './blockchain-stub-server.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.dirname(__dirname);

const PORT = Number(process.env.TEST_PORT || 8011);
const PEER_URL = `http://localhost:${PORT}/blockchain-rpc`;
const bcplus = createBlockchainStub({
    chainID: testSettings.CHAIN_ID,
    domain: testSettings.DOMAIN,
    peerUrl: PEER_URL,
});

var app = express();
app.use(express.json());

// CORS settings - allow all origins for testing
app.use(cors());

// Session middleware
app.use(session({
    secret: globalThis.crypto.randomUUID(),
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        secure: false,
        maxAge: 24 * 60 * 60 * 1000, // 24 hours
    },
}));

// Error wrapper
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

// Mock authentication middleware (replaces OIDC)
function mock_auth(req, res, next) {
    // ログイン必須のエンドポイント用のミドルウェア
    // セッションが存在し、かつ phase === 'done' の場合のみ通す
    if (req.session.oidc?.phase === 'done') {
        next();
    } else {
        res.status(401).end();
    }
}

function setupMockSession(req) {
    // テスト用のモックセッションを設定
    if (!req.session.oidc || req.session.oidc.phase !== 'done') {
        req.session.oidc = {
            phase: 'done',  // 実際のoidc.mjsと同じ - ログイン完了状態
            op: 'test-provider',
            sub: 'test-user-123',
            authenticated_at: Date.now(),
            userinfo: {
                name: 'テストユーザー',
                email: 'test-user-with-very-long-email-address@example-company-domain.co.jp',
                given_name: 'テスト',
                family_name: 'ユーザー',
                corporate_number: '1234567890123',
                organization: '株式会社テストコーポレーション・インターナショナル・ソリューションズ・アンド・サービス',
                department: '情報システム統括部・ソフトウェア開発第一課・プラットフォーム開発チーム',
                position: 'シニアソフトウェアエンジニア・チームリーダー・プロジェクトマネージャー',
                address: '東京都千代田区丸の内一丁目2番3号 丸の内ビルディング15階 1501号室',
                phone: '+81-3-1234-5678',
                description: 'DNCWARE Blockchain+ DID管理システムの開発・テスト・運用・保守を担当するソフトウェアエンジニアです。分散型アイデンティティ技術の研究開発、プロトタイプ作成、本格運用システムの設計・実装を行っています。',
                skills: 'JavaScript, TypeScript, Node.js, Express.js, PostgreSQL, Blockchain Technology, DID (Decentralized Identity), OIDC (OpenID Connect), OAuth 2.0, Web3, Ethereum, Smart Contracts',
                certifications: '応用情報技術者試験、情報処理安全確保支援士試験、AWS認定ソリューションアーキテクト、Google Cloud Professional Cloud Architect',
                project_history: '2020年: ブロックチェーン基盤システム設計, 2021年: DID管理プラットフォーム開発, 2022年: OIDC統合システム構築, 2023年: セキュリティ監査対応, 2024年: 本格運用システム移行',
                bio: 'ブロックチェーン技術と分散型アイデンティティ分野で10年以上の経験を持つエンジニアです。大規模システムの設計・開発・運用に従事し、特にセキュリティとスケーラビリティに重点を置いたソリューション提供を得意としています。',
                long_text_field: 'これは非常に長いテキストフィールドのテストデータです。ユーザー情報表示の省略機能とスクロール機能をテストするために意図的に長い文章を作成しています。このテキストは50文字を大幅に超えており、フロントエンドで適切に省略表示されることを確認するためのものです。また、スクロール機能によってユーザーが全ての情報を閲覧できることも確認します。'
            }
        };
        
        // モックユーザーのエントリーを初期化時に作成
        const userKey = `${req.session.oidc.op}:${req.session.oidc.sub}`;
        if (!mockDB.accounts.has(userKey)) {
            mockDB.accounts.set(userKey, {
                uid: null, // 初期状態ではUID未作成
                gid: null,
                addresses: new Set()
            });
        }
    }
}

// In-memory database (replaces PostgreSQL)
const mockDB = {
    accounts: new Map(),
    walletRecords: new Map(),
    
    async get_account(op, sub) {
        const key = `${op}:${sub}`;
        const account = this.accounts.get(key);
        if (!account) {
            return { status: 'none' };
        }
        
        if (account.uid) {
            return {
                status: 'ok',
                uid: account.uid,
                gid: account.gid
            };
        } else {
            return {
                status: 'none'
            };
        }
    },
    
    async create_uid(op, sub, callback) {
        const key = `${op}:${sub}`;
        const account = this.accounts.get(key);
        if (!account) {
            throw new Error('Account not found');
        }
        if (account.uid) {
            throw new Error('UID already created');
        }
        
        // bcplus.create_uidを呼び出し、[uid, gid]を取得
        const [uid, gid] = await callback();
        
        // アカウント情報を更新
        account.uid = uid;
        account.gid = gid;
        this.accounts.set(key, account);
        
        console.log('UID created successfully:', { uid, gid });
        return { uid, gid };
    },
    
    async tx_get_uid(op, sub) {
        const key = `${op}:${sub}`;
        const account = this.accounts.get(key);
        if (!account) return { uid: null };
        return { uid: account.uid };
    },

    async delete_uid(op, sub, callback) {
        const key = `${op}:${sub}`;
        const account = this.accounts.get(key);
        
        if (!account) {
            return;
        }
        
        if (account.uid === null || account.uid === '') {
            return; 
        }
        
        // bcplus.delete_uidを呼び出し
        await callback(account.uid);

        for (var [recordKey, record] of this.walletRecords) {
            if (record.owner === key && record.uid === account.uid) this.walletRecords.delete(recordKey);
        }
        
        // UIDを''に設定（削除済みマーク）、GIDをクリア
        account.uid = '';
        account.gid = null;
        this.accounts.set(key, account);
        
        console.log('UID deleted successfully from mockDB');
    },
    
    async hook_uid(op, sub, callback) {
        const key = `${op}:${sub}`;
        const account = this.accounts.get(key);
        if (account) {
            await callback(account.uid);
        }
    },
    
    async add_address(op, sub, address) {
        const key = `${op}:${sub}`;
        const account = this.accounts.get(key);
        if (account) {
            account.addresses.add(address);
        }
    },
    
    async del_address(op, sub, address) {
        const key = `${op}:${sub}`;
        const account = this.accounts.get(key);
        if (account) {
            account.addresses.delete(address);
        }
    },
    
    async clear_addresses(op, sub) {
        const key = `${op}:${sub}`;
        const account = this.accounts.get(key);
        if (account) {
            account.addresses.clear();
        }
    },

    async get_wallet_record(op, sub, selector) {
        const owner = `${op}:${sub}`;
        for (var record of this.walletRecords.values()) {
            if (record.owner !== owner) continue;
            if (selector.walletAddress === record.walletAddress || selector.credentialId === record.credentialId) {
                return structuredClone(record);
            }
        }
        return null;
    },

    async list_wallet_passkeys(op, sub) {
        const owner = `${op}:${sub}`;
        return [...this.walletRecords.values()]
            .filter(record => record.owner === owner && record.credentialId !== null)
            .map(record => ({
                credentialId: record.credentialId,
                credentialTransports: record.credentialTransports,
                credentialLabel: record.credentialLabel,
            }));
    },

    async save_wallet_record(op, sub, record) {
        const owner = `${op}:${sub}`;
        const account = this.accounts.get(owner);
        if (!account || account.uid !== record.uid) throw new Error('invalid uid');
        if (typeof record.walletAddress !== 'string' || !record.walletAddress) throw new Error('invalid walletAddress');
        if (typeof record.oidcShare !== 'string' || Buffer.from(record.oidcShare, 'base64url').length !== 32) {
            throw new Error('invalid oidcShare');
        }
        if (!record.sealedBackup || typeof record.sealedBackup !== 'object') throw new Error('invalid sealedBackup');
        if (record.credentialId != null) {
            for (var current of this.walletRecords.values()) {
                if (current.credentialId === record.credentialId
                    && !(current.owner === owner && current.walletAddress === record.walletAddress)) {
                    throw new Error('credentialId already exists');
                }
            }
        }
        const existing = this.walletRecords.get(`${owner}:${record.walletAddress}`);
        if (existing && (existing.credentialId !== null || record.credentialId == null)) {
            throw new Error('wallet passkey configuration cannot be changed');
        }
        const saved = {
            owner,
            uid: record.uid,
            walletAddress: record.walletAddress,
            oidcShare: record.oidcShare,
            sealedBackup: structuredClone(record.sealedBackup),
            credentialId: record.credentialId ?? null,
            credentialTransports: record.credentialTransports ?? null,
            credentialLabel: record.credentialLabel ?? null,
        };
        this.walletRecords.set(`${owner}:${record.walletAddress}`, saved);
        return structuredClone(saved);
    },

    async delete_wallet_record(op, sub, walletAddress) {
        this.walletRecords.delete(`${op}:${sub}:${walletAddress}`);
    }
};

// Static file routes
app.use('/dist/common.mjs', express.static(path.join(projectRoot, 'lib/common.mjs')));
app.use('/dist/wallet-client.mjs', express.static(path.join(projectRoot, 'wallet/wallet-client.mjs')));
app.use('/dist/iframe-client.mjs', express.static(path.join(projectRoot, 'lib/iframe-client.mjs')));
app.use('/dist/dncware-blockchain-browser-api.mjs', express.static(path.join(projectRoot, 'lib/dncware-blockchain-browser-api.mjs')));
app.use('/dist/wallet-crypto.mjs', express.static(path.join(projectRoot, 'lib/wallet-crypto.mjs')));
app.use('/dist/passkey-prf.mjs', express.static(path.join(projectRoot, 'lib/passkey-prf.mjs')));
app.use('/dist/wallet-unlock.mjs', express.static(path.join(projectRoot, 'app/wallet-unlock.mjs')));
app.use('/dist/wallet-unlock.css', express.static(path.join(projectRoot, 'app/wallet-unlock.css')));
app.use('/dist/dnc-ui.css', express.static(path.join(projectRoot, 'app/dnc-ui.css')));

// Wallet frame route
app.get('/wallet-frame', errwrap(wallet_frame));
app.use('/wallet-unlock', express.static(path.join(projectRoot, 'app/wallet-unlock.html')));

app.use('/dist/wallet-lib.mjs', express.static(path.join(projectRoot, 'wallet/wallet-lib.mjs')));
app.use('/dist/wallet-frame.mjs', express.static(path.join(projectRoot, 'wallet/wallet-frame.mjs')));
app.use('/dist/iframe-server.mjs', express.static(path.join(projectRoot, 'lib/iframe-server.mjs')));

// App routes (no OIDC required for test)
app.use('/app', express.static(path.join(projectRoot, 'app/app.html')));
app.use('/dist/app.mjs', express.static(path.join(projectRoot, 'app/app.mjs')));
app.get('/app-login', errwrap(serve_login));
app.use('/dist/login.mjs', express.static(path.join(projectRoot, 'app/login.mjs')));
app.use('/app-logout', express.static(path.join(projectRoot, 'app/logout.html')));

// Test routes
app.get('/test-iframe-client', errwrap(serve_iframe_test));
app.get('/block/:blkno', bcplus.get_block);
app.get('/blockchain-rpc/block/:blkno', bcplus.get_block);
app.post('/blockchain-rpc', express.raw({ type: 'application/octet-stream' }), bcplus.call);

// テスト用のセッション初期化エンドポイント
app.post('/test/setup-session', (req, res) => {
    setupMockSession(req);
    res.json({ status: 'session initialized' });
});

// テスト用：セッションのopを変更し、mockDBアカウントを初期化するエンドポイント
app.post('/test/setup-session-op', express.json(), (req, res) => {
    var { op } = req.body;
    if (!op) return res.status(400).json({ error: 'op is required' });
    var sub = 'test-user-123';
    req.session.oidc = {
        phase: 'done',
        op,
        sub,
        authenticated_at: Date.now(),
        userinfo: {
            name: 'テストユーザー',
            email: 'test@example.com',
            given_name: 'テスト',
            family_name: 'ユーザー',
        }
    };
    var userKey = `${op}:${sub}`;
    if (!mockDB.accounts.has(userKey)) {
        mockDB.accounts.set(userKey, {
            uid: null,
            gid: null,
            addresses: new Set()
        });
    }
    res.json({ status: 'session initialized', op });
});

// テスト用：mockDBのアカウント状態をリセットするエンドポイント
app.post('/test/reset-account', express.json(), (req, res) => {
    var ses = req.session.oidc;
    if (!ses) return res.status(400).json({ error: 'no session' });
    var userKey = `${ses.op}:${ses.sub}`;
    var account = mockDB.accounts.get(userKey);
    if (!account) return res.status(400).json({ error: 'no account' });
    // uid: null (未作成), uid: '' (削除済み) のどちらかにリセット
    var { uid_state } = req.body; // 'null' | 'empty' | undefined
    account.uid = uid_state === 'empty' ? '' : null;
    account.gid = null;
    account.addresses.clear();
    for (var [recordKey, record] of mockDB.walletRecords) {
        if (record.owner === userKey) mockDB.walletRecords.delete(recordKey);
    }
    res.json({ status: 'account reset', uid: account.uid });
});

// テスト用：mockDBのアカウント状態を取得するエンドポイント（実体検証用）
app.post('/test/get-account-state', (req, res) => {
    var ses = req.session.oidc;
    if (!ses) return res.status(400).json({ error: 'no session' });
    var userKey = `${ses.op}:${ses.sub}`;
    var account = mockDB.accounts.get(userKey);
    if (!account) return res.status(400).json({ error: 'no account' });
    res.json({
        uid: account.uid,
        gid: account.gid,
        addresses: Array.from(account.addresses),
    });
});

// Mock OIDC routes
app.get('/oidc/:provider/login', (req, res) => {
    const provider = req.params.provider;
    const callback = req.query.callback;
    
    // モックログインページを返す
    res.type('text/html');
    res.end(`
    <html>
        <head><title>Mock Login - ${provider}</title></head>
        <body>
            <h2>Mock OIDC Login for ${provider}</h2>
            <p>This is a test login page.</p>
            <script>
                // 自動的にログイン処理を完了してウィンドウを閉じる
                setTimeout(() => {
                    // 親ウィンドウのセッションを更新（テスト用）
                    fetch('/oidc/mock-login-complete', { 
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ provider: '${provider}' })
                    }).then(() => {
                        if (${JSON.stringify(callback)} === 'unlock') {
                            window.location.href = '/wallet-unlock';
                        } else {
                            window.close();
                        }
                    });
                }, 1000); // 1秒後に自動完了
            </script>
        </body>
    </html>
    `);
});

app.post('/oidc/mock-login-complete', (req, res) => {
    const { provider } = req.body;
    
    // セッションを更新してログイン状態にする（長いテストデータ使用）
    req.session.oidc = {
        phase: 'done',
        op: provider || 'test-provider',
        sub: 'test-user-123',
        authenticated_at: Date.now(),
        userinfo: {
            name: 'テストユーザー',
            email: 'test-user-with-very-long-email-address@example-company-domain.co.jp',
            given_name: 'テスト',
            family_name: 'ユーザー',
            corporate_number: '1234567890123',
            organization: '株式会社テストコーポレーション・インターナショナル・ソリューションズ・アンド・サービス',
            department: '情報システム統括部・ソフトウェア開発第一課・プラットフォーム開発チーム',
            position: 'シニアソフトウェアエンジニア・チームリーダー・プロジェクトマネージャー',
            address: '東京都千代田区丸の内一丁目2番3号 丸の内ビルディング15階 1501号室',
            phone: '+81-3-1234-5678',
            description: 'DNCWARE Blockchain+ DID管理システムの開発・テスト・運用・保守を担当するソフトウェアエンジニアです。分散型アイデンティティ技術の研究開発、プロトタイプ作成、本格運用システムの設計・実装を行っています。',
            skills: 'JavaScript, TypeScript, Node.js, Express.js, PostgreSQL, Blockchain Technology, DID (Decentralized Identity), OIDC (OpenID Connect), OAuth 2.0, Web3, Ethereum, Smart Contracts',
            certifications: '応用情報技術者試験、情報処理安全確保支援士試験、AWS認定ソリューションアーキテクト、Google Cloud Professional Cloud Architect',
            project_history: '2020年: ブロックチェーン基盤システム設計, 2021年: DID管理プラットフォーム開発, 2022年: OIDC統合システム構築, 2023年: セキュリティ監査対応, 2024年: 本格運用システム移行',
            bio: 'ブロックチェーン技術と分散型アイデンティティ分野で10年以上の経験を持つエンジニアです。大規模システムの設計・開発・運用に従事し、特にセキュリティとスケーラビリティに重点を置いたソリューション提供を得意としています。',
            long_text_field: 'これは非常に長いテキストフィールドのテストデータです。ユーザー情報表示の省略機能とスクロール機能をテストするために意図的に長い文章を作成しています。このテキストは50文字を大幅に超えており、フロントエンドで適切に省略表示されることを確認するためのものです。また、スクロール機能によってユーザーが全ての情報を閲覧できることも確認します。'
        }
    };
    
    res.json({ status: 'logged-in' });
});

app.get('/oidc/logout', (req, res) => {
    // 実際のサーバーと同様に、OIDCプロバイダーのログアウトURLにリダイレクト（モック）
    var ses = req.session.oidc;
    if (ses?.phase !== 'done') {
        return res.status(403).end('Not logged in');
    }
    
    // logout状態に遷移
    req.session.oidc = { phase: 'logout', callback: req.query.callback };
    
    // モック：OIDCプロバイダーのログアウトページにリダイレクト
    res.redirect('/oidc/mock-logout-provider');
});

app.get('/oidc/mock-logout-provider', (req, res) => {
    // モックOIDCプロバイダーのログアウトページ
    res.type('text/html');
    res.end(`
    <html>
        <head><title>Mock OIDC Provider Logout</title></head>
        <body>
            <h2>OIDC Provider Logout</h2>
            <p>Logging you out...</p>
            <script>
                // OIDCプロバイダーがログアウト処理を完了後、callbackにリダイレクト
                setTimeout(() => {
                    window.location.href = '/oidc/mock-logout-callback';
                }, 1000);
            </script>
        </body>
    </html>
    `);
});

app.get('/oidc/mock-logout-callback', (req, res) => {
    // 実際のサーバーのlogout_callback実装に相当
    var ses = req.session.oidc;
    if (ses?.phase !== 'logout') {
        return res.status(403).end('Invalid logout phase');
    }
    
    // セッションを破棄
    req.session.oidc = null;
    
    // ウィンドウを閉じる
    res.type('text/html');
    res.end(`
    <html>
        <head><title>Logout Complete</title></head>
        <body>
            <h2>Logout Complete</h2>
            <p>You have been logged out successfully.</p>
            <script>
                // ウィンドウを閉じる
                setTimeout(() => {
                    window.close();
                }, 500);
            </script>
        </body>
    </html>
    `);
});

// Mock OIDC status endpoints for iframe communication (実際のoidc.mjsの実装に合わせる)
app.post('/oidc/is-logged-in', (req, res) => {
    var ses = req.session.oidc;
    res.json({ logged_in: ses?.phase === 'done' });
});

app.post('/oidc/is-logged-out', (req, res) => {
    var ses = req.session.oidc;
    res.json({ logged_out: !ses?.phase });
});

// OIDC configuration API (機密情報を除外) - 動的読み込み対応
app.get('/api/oidc-config', (req, res) => {
    const publicIDPS = {};
    for (const [idpName, idpConfig] of Object.entries(testSettings.IDPS || {})) {
        publicIDPS[idpName] = {
            display_name: idpConfig.display_name,
            icon: idpConfig.icon
        };
    }
    res.json({ IDPS: publicIDPS });
});

// API routes with mock authentication
// テスト用ミドルウェア：必要に応じてセッションを初期化
function ensureSessionForTest(req, res, next) {
    // X-Test-No-Auto-Session ヘッダーがある場合はセッション自動設定をスキップ（401テスト用）
    if (req.headers['x-test-no-auto-session']) {
        req.session.oidc = undefined;
        next();
        return;
    }
    // テスト環境では自動的にセッションを設定
    setupMockSession(req);
    next();
}

function no_store(req, res, next) {
    res.set('Cache-Control', 'no-store');
    next();
}

function csrf_protected(req, res, next) {
    if (req.get('X-DNCWARE-CSRF') !== '1') return res.status(403).end();
    next();
}

app.get('/blockchain-config', no_store, errwrap(get_blockchain_config));
app.post('/get-peers', ensureSessionForTest, mock_auth, errwrap(get_peers));
app.post('/get-userinfo', ensureSessionForTest, mock_auth, errwrap(get_userinfo));
app.post('/get-account', ensureSessionForTest, mock_auth, errwrap(get_account));
app.post('/create-uid', ensureSessionForTest, mock_auth, errwrap(create_uid));
app.post('/delete-uid', ensureSessionForTest, mock_auth, errwrap(delete_uid));
app.post('/add-address', ensureSessionForTest, mock_auth, errwrap(add_address));
app.post('/del-address', ensureSessionForTest, mock_auth, errwrap(del_address));
app.post('/clear-addresses', ensureSessionForTest, mock_auth, errwrap(clear_addresses));
app.post('/wallet/register', ensureSessionForTest, mock_auth, errwrap(register_wallet));
app.post('/wallet/unregister', ensureSessionForTest, mock_auth, errwrap(unregister_wallet));
app.post('/wallet-record/get', no_store, csrf_protected, ensureSessionForTest, mock_auth, errwrap(get_wallet_record));
app.post('/wallet-record/passkeys', no_store, csrf_protected, ensureSessionForTest, mock_auth, errwrap(list_wallet_passkeys));
app.post('/wallet-record/save', no_store, csrf_protected, ensureSessionForTest, mock_auth, errwrap(save_wallet_record));
app.post('/wallet-record/delete', no_store, csrf_protected, ensureSessionForTest, mock_auth, errwrap(delete_wallet_record));

// API handlers
async function get_peers(req, res) {
    var a = await bcplus.get_peers();
    res.json(a);
}

async function get_blockchain_config(req, res) {
    var { CHAIN_ID, PEERS } = await bcplus.get_peers();
    res.json({ CHAIN_ID, PEERS });
}

async function get_wallet_record(req, res) {
    var { op, sub } = req.session.oidc;
    var record = await mockDB.get_wallet_record(op, sub, req.body);
    if (!record) return res.status(404).end();
    delete record.owner;
    res.json(record);
}

async function list_wallet_passkeys(req, res) {
    var { op, sub } = req.session.oidc;
    var passkeys = await mockDB.list_wallet_passkeys(op, sub);
    res.json({ passkeys });
}

async function save_wallet_record(req, res) {
    var { op, sub } = req.session.oidc;
    var record = await mockDB.save_wallet_record(op, sub, req.body);
    delete record.owner;
    res.json(record);
}

async function delete_wallet_record(req, res) {
    var { op, sub } = req.session.oidc;
    await mockDB.delete_wallet_record(op, sub, req.body?.walletAddress);
    res.end();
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
    var { status, uid, gid } = await mockDB.get_account(op, sub);
    var did = uid ? `did:dncware:${gid||uid}:${testSettings.DOMAIN}:${encodeChainID(testSettings.CHAIN_ID)}` : null;
    res.json({ status, uid, gid, did });
}

async function create_uid(req, res) {
    var { op, sub, userinfo } = req.session.oidc;
    await mockDB.create_uid(op, sub, async () => {
        // モックIDP設定（test-providerの場合）
        var mockIDP = {
            uid_param: 'given_name family_name email',  // テストユーザーの情報を使用
            gid_key: null,  // 簡単のためgidは使わない
            gid_param: null
        };
        
        // uid用のパラメータを抽出
        var obj = Object.create(null);
        for (var prop of mockIDP.uid_param.split(' ')) {
            var v = userinfo[prop];
            if (!v) continue;
            obj[prop] = v;
        }
        var desc_uid = op + ':' + JSON.stringify(obj, null, 2);
        
        // gid関連の処理（今回は使用しない）
        var gid_key = undefined;
        var desc_gid = undefined;
        
        console.log('Creating UID with:', { desc_uid, gid_key, desc_gid });
        
        // bcplus.create_uidを呼び出し、[uid, gid]を返す
        return await bcplus.create_uid(desc_uid, gid_key, desc_gid);
    });
    res.end();
}

async function delete_uid(req, res) {
    var { op, sub } = req.session.oidc;
    var body = req.body;
    await mockDB.delete_uid(op, sub, async (uid) => {
        if (body?.uid !== uid) throw 'invalid uid';
        console.log('Deleting UID:', uid);
        return await bcplus.delete_uid(uid);
    });
    res.end();
}

async function add_address(req, res) {
    var { op, sub } = req.session.oidc;
    var body = req.body;
    
    // 元のソースと同じ処理フロー
    await mockDB.hook_uid(op, sub, async (uid) => {
        // UIDの一致確認
        if (body?.uid !== uid) throw 'invalid uid';
        
        console.log('Adding address:', { uid, address: body?.address });
        
        // 本物のbcplusでアドレス追加
        await bcplus.add_address(uid, body?.address);
        
        // ローカルDBにもアドレス保存
        await mockDB.add_address(op, sub, body?.address);
    });
    
    res.end();
}

async function del_address(req, res) {
    var { op, sub } = req.session.oidc;
    var body = req.body;
    
    await mockDB.hook_uid(op, sub, async (uid) => {
        // UIDの一致確認
        if (body?.uid !== uid) throw 'invalid uid';
        
        console.log('Deleting address:', { uid, address: body?.address });
        
        // 本物のbcplusでアドレス削除
        await bcplus.del_address(uid, body?.address);
        
        // ローカルDBからもアドレス削除
        await mockDB.del_address(op, sub, body?.address);
    });
    
    res.end();
}

async function clear_addresses(req, res) {
    var { op, sub } = req.session.oidc;
    var body = req.body;
    
    await mockDB.hook_uid(op, sub, async (uid) => {
        // UIDの一致確認
        if (body?.uid !== uid) throw 'invalid uid';
        
        console.log('Clearing all addresses for UID:', uid);
        
        // 本物のbcplusで全アドレス削除
        await bcplus.clear_addresses(uid);
        
        // ローカルDBから全アドレス削除
        await mockDB.clear_addresses(op, sub);
    });
    
    res.end();
}

async function register_wallet(req, res) {
    var { op, sub } = req.session.oidc;
    var record = req.body;
    await mockDB.hook_uid(op, sub, async uid => {
        if (record?.uid !== uid) throw 'invalid uid';
        await bcplus.add_address(uid, record?.walletAddress);
        await mockDB.save_wallet_record(op, sub, record);
        await mockDB.add_address(op, sub, record.walletAddress);
    });
    res.end();
}

async function unregister_wallet(req, res) {
    var { op, sub } = req.session.oidc;
    var body = req.body;
    await mockDB.hook_uid(op, sub, async uid => {
        if (body?.uid !== uid) throw 'invalid uid';
        await bcplus.del_address(uid, body?.walletAddress);
        await mockDB.delete_wallet_record(op, sub, body.walletAddress);
        await mockDB.del_address(op, sub, body.walletAddress);
    });
    res.end();
}

async function wallet_frame(req, res) {
    res.type('text/html');
    res.end(`<html><body><script>EX_ORIGINS=["*"]</script>
        <script type="module" src="/dist/wallet-frame.mjs"></script></body></html>`);
}

// Serve login page with client-side rendering
async function serve_login(req, res) {
    res.sendFile('app/login.html', { root: projectRoot });
}

// Serve iframe-client test page
async function serve_iframe_test(req, res) {
    res.sendFile('tests/iframe-client-test.html', { root: projectRoot });
}

// Root redirect
app.get('/', (req, res) => {
    res.redirect('/app');
});

// Start server
const server = app.listen(PORT, () => {
    console.log(`🚀 Test Server starting at http://localhost:${PORT}`);
    console.log(`📱 App available at http://localhost:${PORT}/app`);
    console.log(`👤 Mock user: テストユーザー (test@example.com)`);
    console.log(`🟢 Server ready with the in-memory Blockchain+ stub`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
        server.close(() => process.exit(0));
        server.closeAllConnections();
    });
}