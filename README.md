# DNCWARE Blockchain+ DID Management System

## Trademarks
 
- 「DNCWARE」、「DNCWARE Blockchain+」は、株式会社東芝の日本またはその他の国における登録商標または商標です。
- その他、本書に記載されている社名および商品名はそれぞれ各社が商標または登録商標として使用している場合があります。

## 1. 概要

外部のWebアプリケーションに対して、OIDC認証・ブロックチェーンウォレット・トランザクション実行の機能を JavaScript ライブラリとして提供する。外部アプリケーションはこのライブラリを読み込むだけで、ブロックチェーンの詳細を意識せずにDIDベースの認証とトランザクションを利用できる。

### 登場するシステム

| 名称 | 役割 | 例 |
|------|------|-----|
| **did-manager** | DID管理サーバー。認証・ウォレット・ブロックチェーン操作を一元管理 | `https://did.example.com` |
| **外部アプリ** | did-manager のライブラリを利用するWebアプリケーション。別ドメインに配置 | `https://app.example.com` |
| **OIDCプロバイダー** | ユーザー認証を行うIDプロバイダー | Microsoft Entra ID 等 |
| **DNCWARE Blockchain+** | ブロックチェーン。UID・GID・ウォレットアドレスを管理 | 3ピア構成（東京・オレゴン・カナダ） |

## 2. アーキテクチャ

```
┌──────────────────────────────────────────────────────────┐
│  外部アプリ（別ドメイン）                                   │
│  https://app.example.com                                 │
│                                                          │
│  import wallet_init from                                 │
│    'https://did.example.com/dist/wallet-client.mjs';     │
│  const wallet = await wallet_init('https://did.example.com'); │
│  await wallet.login({name: 'entraid'});                  │
│  await wallet.open();                                    │
│  await wallet.call(cid, args);                           │
└────────────────┬─────────────────────────────────────────┘
                 │ iframe（hidden）+ MessageChannel
                 ▼
┌──────────────────────────────────────────────────────────┐
│  did-manager                                             │
│  https://did.example.com                                 │
│                                                          │
│  ┌─────────────┐  ┌──────────────┐  ┌─────────────────┐ │
│  │ wallet-frame│  │ Express      │  │ 管理画面(app)   │ │
│  │ (iframe内)  │  │ サーバー      │  │ UID/ウォレット  │ │
│  │             │  │              │  │ 管理用Web UI    │ │
│  └──────┬──────┘  └──────┬───────┘  └─────────────────┘ │
│         │               │                                │
│         ▼               ▼                                │
│  ┌─────────────┐  ┌──────────────┐                       │
│  │ wallet-lib  │  │ PostgreSQL   │                       │
│  │ (localStorage│  │ (oidcテーブル)│                       │
│  │  でウォレット │  └──────────────┘                       │
│  │  を暗号保存) │                                         │
│  └──────┬──────┘                                         │
│         │                                                │
└─────────┼────────────────────────────────────────────────┘
          │
          ▼
┌──────────────────────┐    ┌──────────────────────┐
│ DNCWARE Blockchain+  │    │ OIDCプロバイダー       │
│ （ブロックチェーン）     │    │ Entra ID 等           │
└──────────────────────┘    └──────────────────────┘
```

### ドメイン構成の制約

- 外部アプリと did-manager は**異なるオリジン**に配置する
- ただし**SAME SITE**（同一の登録可能ドメイン）である必要がある
    - 例: `did.example.com` と `app.example.com` → OK
  - 理由: セッションCookieの共有のため
- 外部アプリのオリジンは `settings.json` の `EX_ORIGINS` に登録する

## 3. プロジェクト構造

```
dncware-blockchain-did/
├── app/                        # フロントエンドアプリケーション
│   ├── app.html               # メインアプリケーション画面
│   ├── app.mjs                # メインアプリケーションロジック
│   ├── login.html             # ログイン画面
│   ├── login.mjs              # ログイン処理
│   └── logout.html            # ログアウト画面
├── lib/                        # 共通ライブラリ
│   ├── common.mjs             # ユーティリティ関数
│   ├── dncware-blockchain-browser-api.mjs  # ブラウザAPI
│   ├── iframe-client.mjs      # iframe通信クライアント
│   └── iframe-server.mjs      # iframe通信サーバー
├── server/                     # バックエンドサーバー
│   ├── index.mjs              # メインサーバーエントリーポイント
│   ├── oidc.mjs               # OIDC認証処理
│   ├── rdbms.mjs              # データベース処理
│   ├── bcplus.mjs             # Blockchain+連携
│   ├── init_bcplus_domain.mjs # ドメイン初期化スクリプト
│   ├── initdb.sql             # データベース初期化SQL
│   ├── settings.json          # システム設定ファイル（.gitignore対象）
│   └── settings-sample.json   # settings.json のテンプレート
├── wallet/                     # ウォレット機能
│   ├── wallet-client.mjs      # ウォレットクライアント
│   ├── wallet-frame.mjs       # ウォレットフレーム
│   └── wallet-lib.mjs         # ウォレットライブラリ
├── samples/                    # サンプルコード・デプロイメント
│   └── main.html              # 外部アプリケーション連携サンプル
├── tests/                      # テストスイート
└── README.md                   # 本ファイル
```

## 4. セットアップ

### 前提条件

- **OS**: Amazon Linux 2023 (推奨)
- **Node.js**: v24.0以上（LTS推奨）
- **PostgreSQL**: v15以上
- **HTTPS終端**: ALB等でHTTPS終端する構成を想定
- **OIDCプロバイダーへのRP登録**: 事前に完了していること

#### OIDC プロバイダーへの登録

DID管理サーバーをリライングパーティ（RP）として、利用予定のOIDCプロバイダーに事前登録する。

- **Microsoft Entra ID**: [Azure Portal](https://portal.azure.com/) の「アプリの登録」でアプリケーション登録

登録時に取得する情報：
- `client_id`: クライアントID
- `client_secret`: クライアントシークレット
- `redirect_uri`: リダイレクトURI（`${ORIGIN}/oidc/{name}/callback`）

#### ブロックチェーンセットアップ

このシステムで使用するドメインと、そのドメインの `managed_by` および `terminated_by` 権限を持つウォレットを準備する。

準備する情報：
- `DOMAIN`: このシステムで使用するドメインID
- `WALLET`: ドメインの管理権限を持つウォレットのJSON
- `WALLET_PASSWORD`: ウォレットのパスワード

ウォレットに対応する管理者ユーザーは、ドメインに所属していても、所属していなくてもよい。

### 手順

1. PostgreSQL をインストール、初期化、起動し、アプリケーション用ロール・データベース・スキーマを作成する。

```bash
sudo yum install postgresql15-server
sudo postgresql-setup --initdb
sudo systemctl enable postgresql
sudo service postgresql restart

sudo su - postgres -c "psql -c \"CREATE USER \\\"ec2-user\\\" WITH CREATEDB;\""
psql -d postgres -c "CREATE DATABASE didmanager;"
psql -d didmanager -f server/initdb.sql
```

サーバーは PostgreSQL の prepared transaction を使用する。`settings.json` の `PREPARED_TRANSACTION_SLOTS` はサーバー内で同時に管理する prepared transaction 数で、省略時は `10`。`postgresql.conf` の `max_prepared_transactions` はこの値以上に設定して PostgreSQL を再起動する。`max_prepared_transactions` はデータベースごとではなく PostgreSQL クラスタ全体で共有されるため、同じクラスタ内の他のデータベースで保持される prepared transaction も上限に含まれる。サーバーは起動時にこの条件を検査し、満たさない場合は起動を中止する。

```conf
# postgresql.conf
max_prepared_transactions = 10
```

2. Node.js の依存関係をインストールする。

```bash
npm install
```

3. 「ブロックチェーンセットアップ」の章に従い、ドメインと管理権限を持つウォレットを準備する。

4. `settings-sample.json` をコピーして `settings.json` を作成し、環境に合わせて設定する。

```bash
cp server/settings-sample.json server/settings.json
```

管理者が用意したピア構成を使用する場合は、`cnfstr` を `server/peerscnf.json` として配置する。ファイルが存在しない場合、初期化時にピアから取得して同じ場所へ保存する。通常のサーバー起動では、ファイルが存在しない場合に失敗する。

5. DID 管理用スマートコントラクトをデプロイする。

```bash
node server/init_bcplus_domain.mjs
```

6. サーバーを起動する。サーバーはポート 8000 で待ち受け、HTTPS は ALB 等で終端する。

```bash
npm start
```

## 5. 設定ファイル（settings.json）

> この文書の中で `$ORIGIN`, `$DOMAIN` などは `settings.json` で設定された値を指す。

```jsonc
{
    "MAX_AGE_SESSION": 3600000,          // セッション有効期間（ミリ秒）
    "ORIGIN": "https://did.example.com", // did-manager自身のオリジン
    "EX_ORIGINS": [                      // 外部アプリのオリジン（ワイルドカード対応）
        "https://*.example.com"
    ],
    "IDPS": {                            // OIDC プロバイダー設定
        "entraid": {
            "server": "https://login.microsoftonline.com/{tenant-id}/v2.0",
            "client_id": "your-client-id",
            "client_secret": "your-client-secret",
            "login_callback": "/oidc/entraid/callback",
            "logout_callback": "/oidc/entraid/logout-callback",
            "scope": "openid profile email",
            "uid_param": "email name",
            "gid_key": "",
            "gid_param": "",
            "display_name": "Microsoft Entra IDでログイン",
            "icon": "bi-microsoft",
            "auto_create_uid": true
        }
    },
    "CHAIN_ID": "demo.blockchain.example.com",
    "PEERS": {                           // Blockchain+ ピア接続先
        "p00000000": "https://tokyo.blockchain.example.com",
        "p55111259": "https://oregon.blockchain.example.com",
        "p14048874": "https://canada.blockchain.example.com"
    },
    "WALLET": { ... },                   // did-manager サーバー用ウォレット
    "WALLET_PASSWORD": "your-wallet-password", // ウォレット復号パスワード
    "DOMAIN": "d18448444",               // DIDを管理するBlockchain+ドメインID
    "BLOCKCHAIN_TX_DEADLINE": 604800000,   // 署名済みTXの有効期間（ミリ秒、既定値は7日）
    "BLOCKCHAIN_CONNECTION_RETRY_MS": 1000, // BC起動時接続の再試行間隔（ミリ秒、既定値は1秒）
    "BLOCKCHAIN_OPERATION_RETRY_MS": 1000, // BC送信の未確定時の再送間隔（ミリ秒、既定値は1秒）
    "PREPARED_TRANSACTION_SLOTS": 10,
    "RDBMS_CONFIG": {                    // PostgreSQL 接続設定
        "host": "/var/run/postgresql",
        "database": "didmanager"
    }
}
```

> `settings.json` にはシークレット情報が含まれるため `.gitignore` 対象。テンプレートとして `settings-sample.json` をコミットしている。

### IDPS 設定項目

| 設定項目 | 説明 |
|---------|------|
| `server` | OIDCプロバイダーの issuer URL |
| `client_id` / `client_secret` | OIDCプロバイダーに登録したクライアント認証情報 |
| `login_callback` | ログインコールバックパス（例: `/oidc/entraid/callback`） |
| `logout_callback` | ログアウトコールバックパス（例: `/oidc/entraid/logout-callback`） |
| `scope` | 要求するスコープ |
| `uid_param` | UID作成時にブロックチェーンに記録する userinfo のプロパティ（スペース区切り） |
| `gid_key` | 法人グループの識別キーとなる userinfo プロパティ（空文字列または省略で個人のみ） |
| `gid_param` | GID作成時にブロックチェーンに記録する userinfo のプロパティ |
| `display_name` | ログインボタンに表示する名前 |
| `icon` | Bootstrap Icons のクラス名 |
| `auto_create_uid` | `true` の場合、初回ログイン時にUIDを自動作成（デフォルト: `false`） |

### 重要な制約

- DID管理サーバーのウォレット（`WALLET`）は `DOMAIN` の `managed_by` および `terminated_by` 権限が必要
- `BLOCKCHAIN_TX_DEADLINE` は再起動後の再送も可能な期間にする。既定値は 7 日（`604800000` ミリ秒）で、1 分未満の値は無効
- `BLOCKCHAIN_CONNECTION_RETRY_MS` は起動時に BC 接続を初期化できないときの再試行間隔。既定値は 1 秒（`1000` ミリ秒）
- `BLOCKCHAIN_OPERATION_RETRY_MS` は BC 応答が未確定のときに、保存済みの同一署名済み request を再送する間隔。既定値は 1 秒（`1000` ミリ秒）
- `ORIGIN` と `EX_ORIGINS` はSAME SITEである必要がある（セッションCookie共有のため）
- `EX_ORIGINS` は配列で複数指定可。ワイルドカードと完全一致を混在できる
- `EX_ORIGINS` はCSP仕様準拠のワイルドカードパターンをサポート：
  - `"*"` — 全オリジン許可（開発用。本番では非推奨）
  - `"*.example.com"` — 任意のサブドメインを許可（スキーム不問）
  - `"https://*.example.com"` — HTTPSのサブドメインのみ許可
  - `"https://app.example.com"` — 完全一致
  - ※ `*.example.com` は `sub.example.com` にマッチするが `example.com` 自体にはマッチしない（CSP仕様）
- すべてのURL設定はHTTPS必須（本番環境）

## 6. 外部アプリからの利用方法

### 6.1 ライブラリの読み込みと初期化

```javascript
import wallet_init from 'https://did.example.com/dist/wallet-client.mjs';
const wallet = await wallet_init('https://did.example.com');
```

`wallet_init()` は did-manager のオリジンを引数に取り、内部的に隠し iframe を生成して did-manager と通信するチャネルを確立する。

### 6.2 API リファレンス

#### `wallet.is_logged_in()` → `Promise<boolean>`

ユーザーがOIDC認証済みかどうかを返す。ログイン状態はセッションCookieで管理されるため、ページ遷移・リロード後も維持される。

#### `wallet.is_logged_out()` → `Promise<boolean>`

ユーザーがログアウト済み（セッションなし）かどうかを返す。

#### `wallet.login({name})` → `Promise<void>`

OIDCプロバイダーによるログインを実行する。

- `name`: IDPの名前（`settings.json` の `IDPS` のキー。例: `'entraid'`）
- ポップアップウィンドウでOIDC認証フローを実行し、完了後に自動的にウィンドウを閉じる
- **重要**: ボタンのクリックイベントハンドラー内で呼び出すこと（ポップアップブロック対策）

```javascript
button.onclick = async () => {
    await wallet.login({ name: 'entraid' });
    // ここでログイン完了
};
```

#### `wallet.logout({})` → `Promise<void>`

ログアウトを実行する。ポップアップウィンドウでOIDCプロバイダーのログアウトを行い、セッションを破棄する。`login()` と同様、ボタンのクリックイベントハンドラー内で呼び出すこと。

#### `wallet.open()` → `Promise<void>`

ウォレットをオープンする。以降の `get_account()`, `call()`, `get_wallet()`, `get_userinfo()` を使うために必要。

`wallet.open()` はOIDCセッションと、このブラウザーのウォレットレコードから解錠経路を選択する。通常の流れは次のとおり。

- **OIDC認証済みでlocalStorageレコードがある場合**: iframe内で `O + L` によるOIDC経路の解錠を実行する。通常はページ初期化時など、利用者操作の外から呼び出せる。
- **OIDC認証済みでlocalStorageレコードがない場合**: トップレベル解錠ウィンドウで、パスキーによる既存ウォレットの復旧または新規ウォレット作成を選択する。
- **OIDC未認証の場合**: トップレベル解錠ウィンドウを開く。このブラウザーで利用できるパスキー付きレコードがあればパスキーまたはOIDCを選択し、なければOIDC認証を開始する。

解錠ウィンドウが必要な場合、`wallet.open()` は利用者操作中に呼び出すこと。利用者操作なしではポップアップを開けないため、`wallet.open()` は `wallet unlock requires a user action` で失敗する。

#### `wallet.get_account()` → `Promise<{uid, gid, did, address}>`

アカウント情報を返す。`open()` の後に呼び出す。

| プロパティ | 説明 |
|-----------|------|
| `uid` | ユーザーID（ブロックチェーン上のオブジェクトID） |
| `gid` | グループID（法人グループ。個人の場合は `null`） |
| `did` | DID（`did:dncware:{gid\|\|uid}:{DOMAIN}:{CHAIN_ID}` 形式） |
| `address` | ウォレットアドレス |

#### `wallet.get_userinfo()` → `Promise<{op, userinfo}>`

OIDCプロバイダーから取得したユーザー情報を返す。`open()` の後に呼び出す。

パスキーだけでウォレットを開いた場合も、このAPIには有効なOIDCセッションが必要となる。

- `op`: IDP名（例: `'entraid'`）
- `userinfo`: OIDCの UserInfo エンドポイントから取得した情報

#### `wallet.call(cid, args, options)` → `Promise<any>`

ブロックチェーン上のスマートコントラクトを実行する。`open()` の後に呼び出す。

```javascript
// ダッシュボード情報の照会
const resp = await wallet.call('c1query', { type: 'dashboard' });

// ユーザー情報の照会
const account = await wallet.get_account();
const resp = await wallet.call('c1query', { type: 'a_user', id: account.uid });

// カスタムコントラクトの実行
const resp = await wallet.call('eval@default', { code: '1+2+3' });
```

#### `wallet.get_wallet()` → `Promise<string>`

stringified unlocked wallet（JSON文字列）を返す。`open()` の後に呼び出す。

この文字列を `dncware-blockchain-browser-api.mjs` の `parseUnlockedWalletFile()` に渡すことで、Blockchain+ API を直接利用できる:

```javascript
import * as api from 'https://did.example.com/dist/dncware-blockchain-browser-api.mjs';

const walletString = await wallet.get_wallet();
const uw = await api.parseUnlockedWalletFile(walletString);

const rpc = new api.RPC(chainId);
rpc.connect(peerUrl);
const result = await rpc.call(uw, contractId, args);
```

### 6.3 典型的な利用フロー

```javascript
import wallet_init from 'https://did.example.com/dist/wallet-client.mjs';
const wallet = await wallet_init('https://did.example.com');

logoutButton.disabled = true;

async function openWallet() {
    await wallet.open();

    const account = await wallet.get_account();
    console.log(account.uid, account.did, account.address);

    const result = await wallet.call('c1query', { type: 'dashboard' });

    logoutButton.disabled = !await wallet.is_logged_in();
}

// 未認証時に解錠ウィンドウを開けるよう、利用者操作から呼び出す。
unlockButton.onclick = openWallet;

// 通常のOIDC解錠を試す。ポップアップが必要な場合はアンロックボタンを待つ。
if (await wallet.is_logged_in()) {
    try {
        await openWallet();
    } catch (error) {
        if ((error.message || String(error)) !== 'wallet unlock requires a user action') throw error;
    }
}

logoutButton.onclick = async () => {
    await wallet.logout({});
    location.reload();
};
```

## 7. UID（ユーザーID）管理

### 7.1 uid の状態

| DB上の値 | 意味 | `get_account` の `status` | 動作 |
|----------|------|--------------------------|------|
| `null` | 未作成（初回ログイン後） | `'none'` | `auto_create_uid` で自動作成対象 |
| `"u12345678"` | 作成済み | `'ok'` | `open()` でウォレット利用可能 |
| `""` | 削除済み | `'none'` | 自動再作成されない。手動で再作成可能 |

### 7.2 DID の形式

```
did:dncware:{gid||uid}:{DOMAIN}:{CHAIN_ID}
```

- GIDが存在する場合はGIDベース、なければUIDベースでDIDが決まる
- 例: `did:dncware:g12345678:d18448444:demo.blockchain.example.com`

### 7.3 GID（グループID）

法人向け。OIDC の userinfo から `gid_key`（例: `corporate_number`）を抽出し、同じキーを持つユーザーを同一グループに所属させる。グループが存在しなければ自動作成される。

## 8. ウォレット管理

### 8.1 OIDC経路の解錠とウォレット作成

通常のOIDC解錠では、`wallet.open()` は解錠ウィンドウを開かずに以下の順序で処理される:

1. OIDC認証済みUIDから `SHA-256(uid)` を導出し、`dncware.wallet.v2:<base64url>` のlocalStorageレコードを読み込む
2. local recordのウォレットアドレスに対応するサーバーレコードを取得し、サーバーに保存した分割データ `O` とlocalStorageの分割データ `L` から暗号化鍵を復元してウォレットを復号する
3. 復号したウォレットのUIDとアドレスをBlockchain+で確認する

通常、パスキー未設定のウォレットをOIDC経路で開いた場合、解錠画面で `パスキーを設定`、`あとで`、`今後表示しない` を選択できる。`あとで` は次回も表示し、`今後表示しない` はこのブラウザーのそのUIDにだけ保存する。パスキーを設定すると、以後は `P + L` による解錠と別ブラウザーでの `O + P` 復旧を利用できる。

localStorageレコードがない場合は、解錠画面で既存ウォレットの復旧または新規作成を選択する。新規作成では、32バイトDEKと2-of-3シェアを生成し、AES-256-GCMで暗号化したデータをlocalStorageと`wallet_record`へ保存して、Blockchain+にアドレスを登録する。

### 8.2 ウォレットの保存

- ウォレットは32バイトDEKによるAES-256-GCMで暗号化する
- DEKは、パスキーからその場で得る `P`、このブラウザーのlocalStorageに保存する `L`、did-managerのサーバーに保存する `O` の3つに分割する。このうち任意の2つで復元でき、`P` 自体は保存しない
- localStorageは `L` と暗号文を保持し、`wallet_record`は `O` と同じ暗号文を保持する
- パスキーのWebAuthnアサーションとPRF出力はサーバーへ送信しない

### 8.3 ブラウザ間の制約

異なるブラウザーや端末ではlocalStorageレコードがないため、OIDC認証後にパスキー復旧、新規ウォレット作成、またはキャンセルを選択する。復旧時のWebAuthn認証は、OIDCアカウントに保存されている有効なパスキー資格情報IDだけを対象とする。有効なパスキー資格情報がない場合は復旧操作を表示しない。新規作成を選択した場合はそのブラウザー用の別のウォレットを生成する。パスキー復旧を選択した場合に限り、サーバーの分割データ `O` とパスキーから得た `P` を使って既存ウォレットを別のブラウザーへ復元する。

## 9. OIDC 認証

### 9.1 認証フロー

1. `wallet.login({name})` → ポップアップで `/oidc/{name}/login` を開く
2. Authorization Code Flow + PKCE でOIDCプロバイダーにリダイレクト
3. 認証完了 → コールバックでトークン取得 → userinfo 取得 → アクセストークン失効（`revocation_endpoint` がある場合のみ）
4. セッション確立（`phase: 'done'`）
5. `auto_create_uid: true` の場合、この時点でUID自動作成
6. ポップアップを自動的に閉じる

### 9.2 トークン失効

OIDCプロバイダーのメタデータに `revocation_endpoint` が含まれる場合のみ、アクセストークンの失効処理を行う。Microsoft Entra ID など `revocation_endpoint` を持たないプロバイダーではスキップされる。

## 10. iframe 通信アーキテクチャ

外部アプリと did-manager は異なるオリジンにあるため、直接のDOM操作やAPIアクセスはできない。本システムでは以下の仕組みで安全にクロスオリジン通信を行う。

### 10.1 通信の流れ

```
外部アプリ                          did-manager
┌─────────────────┐                ┌──────────────────┐
│ wallet-client   │                │ wallet-frame     │
│ (iframe-client) │◄──────────────►│ (iframe-server)  │
│                 │  MessageChannel│                  │
│ request({cmd})  │────────────────►│ handler(req)     │
│                 │◄────────────────│ return value     │
└─────────────────┘                └──────────────────┘
```

1. `wallet_init()` が隠し iframe（`sandbox="allow-scripts allow-same-origin"`）を生成
2. iframe 内で `wallet-frame.mjs` が起動し、`postMessage` で MessageChannel を確立
3. 以降のリクエスト/レスポンスは MessageChannel 経由で行われる
4. `wallet.open()` は状態に応じて、MessageChannel経由でwallet-frameに直接解錠を要求するか、利用者操作中にトップレベル解錠ウィンドウを開く。解錠ウィンドウはrequest ID固有のBroadcastChannelでwallet-frameと接続する
5. iframe-server 側でオリジン検証を行い、`EX_ORIGINS` に含まれないオリジンからのリクエストを拒否

### 10.2 セキュリティ

- iframe は `sandbox="allow-scripts allow-same-origin"` で制限
- CSP: iframe の `frame-ancestors` は `EX_ORIGINS` のみ許可
- WebAuthn PRFはdid-managerのトップレベルページ（解錠ウィンドウまたは管理画面）で実行する
- 解錠ウィンドウとwallet-frameは256ビットrequest IDおよびframe challengeを照合する
- 外部アプリへPRF出力とDEKを返さない。復号済みウォレットは、外部アプリが明示的に `get_wallet()` を呼び出した場合に返す

## 11. データモデル

### PostgreSQL テーブル: `oidc`

```sql
CREATE TABLE oidc(
    sno BIGSERIAL PRIMARY KEY,
    op TEXT NOT NULL,          -- IDP名（例: 'entraid'）
    sub TEXT NOT NULL,         -- OIDCのsubject identifier
    uid TEXT,                  -- UID（null=未作成, ''=削除済み, 'uXXXX'=有効）
    gid TEXT,                  -- GID（null=なし or 削除済み）
    UNIQUE(op, sub)
);
```

ブラウザーウォレットごとの `wallet_record` は、OIDCアカウント、UID、ウォレットアドレス、32バイトのOIDCシェア、暗号文、パスキー資格情報ID・transports・ラベルを保持する。

## 12. サーバー API エンドポイント

did-manager サーバーが提供する内部 API。特記なき限り OIDC 認証必須（`POST`）。

| エンドポイント | 説明 |
|---------------|------|
| `/get-peers` | Blockchain+ ピア情報の取得 |
| `/get-account` | アカウント情報（uid, gid, did）の取得 |
| `/get-userinfo` | OIDC userinfo の取得 |
| `/create-uid` | UID の作成（ブロックチェーンにユーザー作成） |
| `/delete-uid` | UID の削除（ブロックチェーンからユーザー削除） |
| `/add-address` | ウォレットアドレスの追加 |
| `/del-address` | ウォレットアドレスの削除 |
| `/clear-addresses` | 全ウォレットアドレスの削除 |
| `/wallet-record/get` | wallet addressまたはcredential IDによるサーバーレコード取得 |
| `/wallet-record/passkeys` | OIDCアカウントに保存された復旧用パスキーのメタデータ一覧取得 |
| `/wallet-record/save` | サーバーレコード保存 |
| `/wallet-record/delete` | サーバーレコード削除 |
| `/blockchain-config` | chain IDとpeer設定の取得（GET、認証不要） |
| `/api/oidc-config` | IDP の公開情報（display_name, icon）の取得（GET、認証不要） |

これらの API は wallet-frame.mjs および app.mjs から内部的に呼び出される。外部アプリから直接呼び出すものではない。

## 13. 配布ファイル（/dist/）

外部アプリから読み込み可能なファイル。CORS が有効。

| パス | 説明 |
|------|------|
| `/dist/wallet-client.mjs` | 外部アプリ用メインライブラリ（6章参照） |
| `/dist/common.mjs` | ユーティリティ関数 |
| `/dist/iframe-client.mjs` | iframe 通信クライアント（wallet-client.mjs が内部利用） |
| `/dist/dncware-blockchain-browser-api.mjs` | Blockchain+ ブラウザ API（`get_wallet()` と併用） |

## 14. 管理画面

did-manager は `{ORIGIN}/app` に管理用Web UIを持つ。OIDC認証が必要。

主な機能:
- UID の手動作成・削除
- ウォレットの手動登録・登録解除
- ウォレットのエクスポート（パスワード付きファイル）
- 全ウォレットの一括取消
- アカウント情報（DID、アドレス）の確認
- OIDC userinfo の表示

## 15. テスト

セットアップ:

```bash
npx playwright install --with-deps chromium
```

テスト実行:

```bash
npm test
```

