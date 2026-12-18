# DNCWARE Blockchain+ DID Management System 設計書

- **バージョン**: 2.0.0
- **作成日**: 2026年9月10日
- **作成根拠**: 現行ソースコード、`README.md`、`server/settings-sample.json`

---

## 目次

### 第1部 概要・構成

1. [概要](#1-概要)
2. [システム構成](#2-システム構成)
3. [認証とウォレットのライフサイクル](#3-認証とウォレットのライフサイクル)

### 第2部 画面・外部連携

4. [画面仕様](#4-画面仕様)
5. [外部アプリケーション連携](#5-外部アプリケーション連携)
6. [通信仕様](#6-通信仕様)

### 第3部 バックエンド API・データ・設定・セキュリティ

7. [HTTP API](#7-http-api)
8. [データストレージ](#8-データストレージ)
9. [設定仕様](#9-設定仕様)
10. [セキュリティ仕様](#10-セキュリティ仕様)

### 第4部 Blockchain+ データ操作

11. [Blockchain+ データ操作仕様](#11-blockchain-データ操作仕様)

### 第5部 起動・初期化・テスト

12. [起動・初期化・テスト](#12-起動初期化テスト)

---

## 第1部 概要・構成

## 1. 概要

DNCWARE Blockchain+ DID Management System は、OIDC で認証した利用者に Blockchain+ の UID/GID とブラウザウォレットを関連付け、外部 Web アプリケーションへ JavaScript SDK として提供する Web システムである。

外部アプリケーションは did-manager に埋め込む非表示 iframe を経由して、認証状態確認、ウォレット解錠、Blockchain+ コントラクト呼出しを行う。管理画面では UID とウォレットを操作できる。ウォレットはブラウザ・OIDC・パスキーを組み合わせた復旧可能な方式で保護する。

### 1.1 主な機能

| 機能 | 内容 |
|---|---|
| OIDC 認証 | 複数の OpenID Connect プロバイダーに対する Authorization Code Flow + PKCE (S256)。 |
| DID 管理 | OIDC 利用者ごとの UID 作成・削除、および設定に基づく GID グループ化。 |
| ウォレット管理 | 新規生成、アドレス登録・解除、暗号化エクスポート、パスキー復旧。 |
| 外部アプリ連携 | Cross-Origin iframe、MessageChannel、ポップアップを用いる SDK。 |
| 耐障害化 | Blockchain+ 変更操作を PostgreSQL に永続化し、再起動後に回復・再送。 |

### 1.2 DID 形式

```text
did:dncware:{gid || uid}:{DOMAIN}:{encodeChainID(CHAIN_ID)}
```

GID が存在するときは GID を、存在しないときは UID を DID の主体に使用する。`CHAIN_ID` は UTF-8 バイト列とし、英数字、`.`、`-`、`_` 以外の各バイトを `%HH` 形式でエンコードする。

### 1.3 動作環境

- Node.js 24 以上
- PostgreSQL 15 以上
- HTTPS を終端する ALB
- OIDC プロバイダーへのリライングパーティ登録
- 到達可能な Blockchain+ ピア、対象ドメイン、管理権限を持つサーバー用ウォレット
- パスキー利用時は WebAuthn と PRF 拡張をサポートするブラウザおよび認証器

## 2. システム構成

```mermaid
flowchart LR
    User[利用者]
    Ext[外部 Web アプリ]

    subgraph Browser[利用者のブラウザ]
        Admin[管理画面 /app]
        SDK[wallet-client.mjs]
        Frame[wallet-frame iframe]
        Unlock[wallet-unlock popup]
        Local[(localStorage)]
    end

    ALB[ALB<br/>HTTPS 終端]

    subgraph DidManager[did-manager サーバー]
        Server[Node.js / Express<br/>HTTP: PORT、既定 8000]
    end

    DB[(PostgreSQL)]
    OIDC[OIDC プロバイダー]
    BC[DNCWARE Blockchain+ ピア]
    Passkey[WebAuthn PRF パスキー]

    User --> Ext
    User --> Admin
    Ext --> SDK
    SDK <-->|MessageChannel| Frame
    SDK --> Unlock
    Unlock <-->|BroadcastChannel| Frame
    Frame <--> Local
    Unlock <--> Local
    Unlock <--> Passkey
    Admin -->|HTTPS| ALB
    Frame -->|HTTPS| ALB
    Unlock -->|HTTPS| ALB
    ALB -->|HTTP| Server
    Server <-->|OIDC| OIDC
    Server <--> DB
    Server <--> BC
```

| 構成要素 | 配置・通信 | 主な役割 |
|---|---|---|
| ALB | 公開側で HTTPS を終端し、did-manager サーバーへ HTTP 転送する。 | TLS 終端と公開入口。 |
| did-manager サーバー | Node.js/Express。`PORT` で HTTP 待受し、未指定時は `8000`。 | 管理画面・SDK の静的配布、HTTP API、OIDC 処理、Blockchain+ 操作の回復・再送。 |
| PostgreSQL | `RDBMS_CONFIG` で接続する。 | OIDC アカウント、ウォレット記録、Blockchain+ 操作状態、prepared transaction を保存する。 |
| OIDC プロバイダー | `IDPS.*.server` へ HTTPS 接続する。 | 利用者認証と UserInfo の取得を提供する。 |
| DNCWARE Blockchain+ ピア | `PEERS` に設定したピアへ接続する。 | UID/GID とウォレットアドレスに対する Blockchain+ 操作を実行する。 |

| ファイルまたはディレクトリ | 役割 |
|---|---|
| `app/app.*` | 認証済み利用者向け DID 管理画面。 |
| `app/login.*` | IDP を選択するログイン画面。 |
| `app/wallet-unlock.*` | ポップアップによるウォレット解錠・復旧・作成。 |
| `wallet/wallet-client.mjs` | 外部アプリ向け SDK。 |
| `wallet/wallet-frame.mjs` | iframe 内の SDK コマンド実行層。 |
| `wallet/wallet-lib.mjs` | ウォレット生成、暗号化、復号、RPC、エクスポート。 |
| `lib/wallet-crypto.mjs` | DEK の分割・復元とローカル記録の暗号化。 |
| `lib/passkey-prf.mjs` | WebAuthn PRF によるパスキー登録・認証。 |
| `server/index.mjs` | Express、CSP/CORS、静的配布、HTTP API。 |
| `server/oidc.mjs` | OIDC 認証、ログアウト、認可。 |
| `server/rdbms.mjs` | PostgreSQL 永続化。 |
| `server/wallet-record-api.mjs` | ウォレット記録 API と CSRF 検証。 |
| `server/blockchain-operations.mjs` | Blockchain+ 操作の永続化、再試行、回復。 |

### 2.1 オリジンと配置制約

| コンポーネント | 配置・要件 |
|---|---|
| did-manager | `ORIGIN`。OIDC コールバック、管理画面、iframe、SDK を提供する。 |
| 外部アプリ | `EX_ORIGINS` に一致する別オリジン。セッション Cookie を送るため did-manager と Same Site にする。 |
| OIDC プロバイダー | `IDPS.*.server`。did-manager のコールバック URI を登録する。 |
| Blockchain+ ピア | `PEERS`。サーバーとブラウザ上のウォレットが RPC 接続する。 |

`EX_ORIGINS` は完全一致のほか、`*`、`*.example.com`、`https://*.example.com` を許容する。サブドメイン指定は基底ドメインそのものには一致しない。

## 3. 認証とウォレットのライフサイクル

### 3.1 OIDC 認証

OIDC は Authorization Code Flow + PKCE (S256) で実行する。ログイン開始時に verifier/challenge、state、nonce をセッションへ保存し、コールバックで認可コードをトークンへ交換して UserInfo を取得する。UserInfo は認証済みセッションに保持する。

`auto_create_uid` が `true` の IDP は、初回ログイン後に UID/GID 作成操作を開始する。IDP が `revocation_endpoint` を提供する場合のみ、ログアウト時にアクセストークンの失効を試みる。

### 3.2 ウォレット記録と鍵分割

ウォレットの暗号化鍵 DEK は 2-of-3 の Shamir Secret Sharing で次の 3 シェアへ分割する。

| シェア | 保持先 | 用途 |
|---|---|---|
| `localShare` | ブラウザ localStorage | OIDC 解錠時に `oidcShare` と組み合わせる。 |
| `oidcShare` | PostgreSQL の `wallet_record` | OIDC 解錠およびパスキー復旧に使用する。 |
| `passkeyShare` | WebAuthn PRF の出力 | パスキーでのローカル解錠・別ブラウザでの復旧に使用する。 |

ウォレット本体は DEK により AES-GCM で暗号化する。サーバーには `oidcShare` と暗号化済みバックアップを、ブラウザには暗号化済みペイロードと `localShare` を保存する。localStorage のキーは UID の SHA-256 値から導出する `dncware.wallet.v2:` プレフィックス付きキーであり、UID をキー名に直接含めない。

### 3.3 ウォレットの解錠・復旧・作成

外部アプリが利用者のウォレットを利用可能にする際は、OIDC 認証状態とブラウザ内の記録に応じて、既存ウォレットを解錠するか、別ブラウザから復旧するか、新規に作成するかを決定する。

1. 外部アプリは SDK を通じて、iframe に利用可能な解錠方法を問い合わせる。
2. OIDC 認証済みで UID が有効かつローカル記録がある場合は、iframe 内で OIDC により既存ウォレットを解錠する。
3. それ以外の場合は、利用者操作で開くウォレット解錠ポップアップを用いる。
4. ポップアップではローカル・パスキーによる解錠、OIDC ログイン後の既存レコード復旧、新規ウォレット作成を選択する。
5. 記録がない場合は新規ウォレットを作成し、`/wallet/register` を通じてアドレスと記録を登録する。
6. 新規作成または OIDC 解錠後、未設定ならパスキー設定を提案する。利用者は後で設定または今後非表示を選択できる。
7. アドレスの Blockchain+ 登録を確認できない場合、ローカル記録を削除する。

別ブラウザでのパスキー復旧では、OIDC ログインでアカウントを確認し、`passkeyShare` と `oidcShare` で DEK を復元してウォレットをローカル保存する。

---

## 第2部 画面・外部連携

## 4. 画面仕様

| # | 画面 | URL | 認証 | 概要 |
|---|---|---|---|---|
| 1 | ログイン | `/app-login` | 不要 | 設定済み IDP を選択してログインする。 |
| 2 | DID 管理 | `/app` | 必須 | UserInfo、UID、DID、ウォレットを確認・操作する。 |
| 3 | ログアウト完了 | `/app-logout` | 不要 | OIDC ログアウト後の遷移先。 |
| 4 | ウォレット解錠 | `/wallet-unlock` | ポップアップ内部 | OIDC、パスキー、新規作成、復旧を選択する。 |
| 5 | ウォレットフレーム | `/wallet-frame` | iframe 内部 | SDK の要求を処理する非表示実行面。 |

ログイン画面は `/api/oidc-config` から IDP 名、表示名、アイコンを取得して動的に表示する。`/oidc/logout` は IDP の終端セッション URL へ遷移し、コールバックでローカルセッションを破棄する。

管理画面は `/get-userinfo` と `/get-account` により情報を表示する。UID 未作成時は UID 作成、作成済み時は UID 削除と全ウォレット取消を提供する。ローカルウォレットに対して登録、登録解除、暗号化エクスポートを提供する。エクスポートのパスワードは必須、32 文字以下、確認入力との一致を必要とする。

解錠画面は `BroadcastChannel` で iframe と通信する。ローカル記録とパスキーがあればローカル解錠し、記録がない場合はサーバーに記録されたパスキーで復旧するか、新規作成する。OIDC 未認証時は IDP 一覧を表示する。

## 5. 外部アプリケーション連携

### 5.1 配布モジュール

以下のモジュールは `EX_ORIGINS` に一致するオリジンへ CORS を許可して配布する。

| パス | 用途 |
|---|---|
| `/dist/wallet-client.mjs` | 外部アプリが import する SDK エントリーポイント。 |
| `/dist/iframe-client.mjs` | SDK 内部の iframe 接続処理。 |
| `/dist/common.mjs` | 共通ユーティリティ。 |
| `/dist/dncware-blockchain-browser-api.mjs` | ブラウザから直接 RPC を行う API。 |
| `/dist/wallet-crypto.mjs` | ウォレット暗号化・復旧機能。 |
| `/dist/passkey-prf.mjs` | WebAuthn PRF 機能。 |

### 5.2 初期化と SDK API

```javascript
import wallet_init from 'https://did.example.com/dist/wallet-client.mjs';

const wallet = await wallet_init('https://did.example.com');
```

`wallet_init(targetOrigin)` は `targetOrigin/wallet-frame` を `sandbox="allow-scripts allow-same-origin"` の隠し iframe として作成し、通信チャネルを確立する。

| メソッド | 前提 | 戻り値 | 内容 |
|---|---|---|---|
| `is_logged_in()` | なし | `Promise<boolean>` | OIDC 認証済みかを返す。 |
| `is_logged_out()` | なし | `Promise<boolean>` | OIDC セッションが存在しないかを返す。 |
| `login({ name, windowFeatures })` | 利用者操作イベント | `Promise<void>` | IDP ログイン用ポップアップを開く。 |
| `logout({ windowFeatures })` | 利用者操作イベント | `Promise<void>` | IDP ログアウト用ポップアップを開く。 |
| `open()` | ポップアップが必要な場合は利用者操作イベント | `Promise<void>` | ウォレットを解錠または作成する。 |
| `get_account()` | `open()` 後 | `Promise<{uid, gid, did, address}>` | 解錠済みアカウントを返す。 |
| `get_userinfo()` | `open()` 後かつ OIDC 認証済み | `Promise<{op, userinfo}>` | IDP 名と UserInfo を返す。 |
| `call(cid, args, options)` | `open()` 後 | `Promise<any>` | 利用者ウォレットでコントラクトを呼び出す。 |
| `get_wallet()` | `open()` 後 | `Promise<string>` | unlocked wallet の JSON 文字列を返す。 |

OIDC 解錠できる場合の `open()` は利用者操作外でも実行できる。ポップアップが必要で利用者操作外から呼び出された場合は `wallet unlock requires a user action` で失敗する。

## 6. 通信仕様

### 6.1 SDK と iframe

1. SDK は乱数のセッション ID を URL パラメータに付加して iframe を作成する。
2. SDK は MessageChannel の接続を最大 4 回、待機時間を増やしながら試行する。
3. iframe は信頼済みイベント、セッション ID、送信元オリジン、受信ポート数を検証する。
4. 接続済み要求では接続 ID とリクエスト ID を検証し、1 チャネル上で逐次処理する。
5. iframe は `is_logged_in`、`is_logged_out`、`get_open_method`、`open`、`get_account`、`get_userinfo`、`call`、`get_wallet` を処理する。

### 6.2 iframe と解錠ポップアップ

iframe は 43 文字の base64url 形式 `requestId` を生成し、`dncware-wallet-unlock:{requestId}` の BroadcastChannel でポップアップと通信する。iframe はランダムな `challenge` を発行し、ポップアップから受ける `requestId`、`challenge`、許可済み操作種別を検証する。解錠要求の待機時間は 10 分である。

---

## 第3部 バックエンド API・データ・設定・セキュリティ

## 7. HTTP API

`/api/oidc-config` と `/blockchain-config` 以外の共通 API は、認証完了した OIDC セッションを必要とする。ハンドラー例外は HTTP 400 と `{ "error": ... }` で返す。

### 7.1 OIDC API

| メソッド | パス | 認証 | 内容 |
|---|---|---|---|
| GET | `/oidc/{name}/login` | 不要 | PKCE を用いる認可リクエストを開始する。`callback=app` または `callback=unlock` を受け付ける。 |
| GET | `IDPS.{name}.login_callback` | 認可コード | コード交換、UserInfo 取得、OIDC セッション確立。 |
| GET | `/oidc/logout` | 認証済み | IDP の終端セッション URL へ遷移する。 |
| GET | `IDPS.{name}.logout_callback` | 不要 | ローカルセッションを破棄し、指定先へ遷移する。 |
| POST | `/oidc/is-logged-in` | 不要 | `{ "logged_in": boolean }` を返す。 |
| POST | `/oidc/is-logged-out` | 不要 | `{ "logged_out": boolean }` を返す。 |

### 7.2 アカウント・Blockchain+ API

| メソッド | パス | 要求本文 | 応答または処理 |
|---|---|---|---|
| GET | `/api/oidc-config` | なし | IDP ごとの `display_name` と `icon` を返す。 |
| GET | `/blockchain-config` | なし | キャッシュ禁止。`CHAIN_ID`、`PEERS`、`cnfstr` を返す。 |
| POST | `/get-peers` | なし | `CHAIN_ID`、`PEERS`、`cnfstr` を返す。 |
| POST | `/get-userinfo` | なし | セッション中の `{op, userinfo}` を返す。 |
| POST | `/get-account` | なし | `{status, uid, gid, did}` を返す。 |
| POST | `/create-uid` | なし | UID/GID 作成操作を開始する。 |
| POST | `/delete-uid` | `{uid}` | UID 削除操作を開始する。 |
| POST | `/add-address` | `{uid, address}` | UID にアドレスを追加する操作を開始する。 |
| POST | `/del-address` | `{uid, address}` | UID からアドレスを削除する操作を開始する。 |
| POST | `/clear-addresses` | `{uid}` | UID の全ウォレットアドレスを削除する操作を開始する。 |
| POST | `/wallet/register` | ウォレット記録 | 記録保存とアドレス登録操作を開始する。 |
| POST | `/wallet/unregister` | `{uid, walletAddress}` | アドレス登録解除操作を開始する。 |

### 7.3 ウォレット記録 API

全 API は認証済み OIDC セッション、`X-DNCWARE-CSRF: 1` ヘッダー、`Cache-Control: no-store` を必要とする。

| メソッド | パス | 要求本文 | 応答または処理 |
|---|---|---|---|
| POST | `/wallet-record/get` | `{walletAddress}` または `{credentialId}` | 利用者自身の記録を返す。存在しない場合は 404。 |
| POST | `/wallet-record/passkeys` | なし | `{passkeys}` として登録済みパスキー識別情報を返す。 |
| POST | `/wallet-record/save` | ウォレット記録 | 記録を保存または更新し、保存結果を返す。 |
| POST | `/wallet-record/delete` | `{walletAddress}` | 利用者自身の記録を削除する。 |

## 8. データストレージ

### 9.1 PostgreSQL

| テーブル | 主な列・制約 | 用途 |
|---|---|---|
| `oidc` | `sno`、`op`、`sub`、`uid`、`gid`。`(op, sub)` は一意。 | OIDC アカウントと Blockchain+ ID を関連付ける。`uid = null` は未作成、空文字列は削除済み。 |
| `wallet_record` | `oidc_account_id`、`uid`、`wallet_address`、32 バイトの `oidc_share`、`sealed_backup`、任意のパスキー情報。`(oidc_account_id, wallet_address)` と `credential_id` は一意。 | 暗号化バックアップとパスキー復旧情報を保存する。 |
| `blockchain_operation` | `oidc_account_id`、`uid`、`type`、一意な `txid`、`request`、`payload`、一意な prepared transaction `gid`、`status`、`response`。 | 再送可能な Blockchain+ 操作を保存する。 |

`blockchain_operation.status` は `pending`、`completed`、`failed` のいずれかである。部分一意インデックスにより、1 OIDC アカウントあたり `pending` 操作を 1 件に制限する。

### 9.2 ブラウザ localStorage

UID ごとのローカルウォレット記録には、バージョン、UID、ウォレットアドレス、暗号化済みペイロード、`localShare`、設定済みパスキー credential ID を含める。記録はブラウザ・端末ごとに分離されるため、他のブラウザでは OIDC 解錠による新規作成またはパスキー復旧が必要になる。

## 9. 設定仕様

設定は `server/settings.json` から読み込む。`server/settings-sample.json` を雛形とし、シークレットを含む実設定はリポジトリへコミットしない。

| キー | 内容 |
|---|---|
| `PORT` | HTTP 待受ポート。未指定時は `8000`。 |
| `MAX_AGE_SESSION` | セッション有効期間（ミリ秒）。 |
| `ORIGIN`、`EX_ORIGINS` | did-manager の公開オリジンと外部アプリ許可オリジン。 |
| `IDPS` | OIDC プロバイダーごとの設定。 |
| `CHAIN_ID`、`PEERS`、`DOMAIN` | Blockchain+ の接続先と管理対象ドメイン。 |
| `WALLET`、`WALLET_PASSWORD` | サーバー用暗号化ウォレットと復号パスワード。 |
| `BLOCKCHAIN_TX_DEADLINE` | 署名済みトランザクション有効期限（ミリ秒）。 |
| `BLOCKCHAIN_CONNECTION_RETRY_MS` | Blockchain+ 接続再試行間隔。未指定時 `1000`。 |
| `BLOCKCHAIN_OPERATION_RETRY_MS` | 未確定操作の再試行間隔。未指定時 `1000`。 |
| `PREPARED_TRANSACTION_SLOTS` | 同時 prepared transaction 数。未指定時 `10`。 |
| `RDBMS_CONFIG` | node-postgres 用接続設定。 |

`IDPS.{name}` には、`server`、`client_id`、`client_secret`、`login_callback`、`logout_callback`、`scope`、`uid_param`、`gid_key`、`gid_param`、`display_name`、`icon`、`auto_create_uid` を設定する。

## 10. セキュリティ仕様

| 領域 | 仕様 |
|---|---|
| OIDC | Authorization Code Flow、PKCE S256、state、nonce を使用する。 |
| セッション | HTTP-only Cookie と `MAX_AGE_SESSION` で有効期限を管理する。 |
| iframe | `frame-ancestors` を `EX_ORIGINS` に限定し、SDK 側で sandbox を指定する。 |
| SDK 配布 | 外部向けモジュールに限り `EX_ORIGINS` と照合した CORS を許可する。 |
| 通信 | iframe 接続時にオリジン、セッション ID、ポート数を検証し、接続後も接続 ID とリクエスト ID を検証する。 |
| 解錠 | BroadcastChannel の requestId と challenge を照合する。 |
| 記録 API | 認証に加え CSRF ヘッダーを必須とし、キャッシュを禁止する。 |
| ウォレット | DEK を 2-of-3 で分割し、ウォレット本体を AES-GCM で暗号化する。 |

`get_wallet()` は unlocked wallet の JSON 文字列を外部アプリへ返す。許可済み外部アプリは秘密鍵相当の情報を受け取り得るため、`EX_ORIGINS` を厳格に限定し、呼出側でも秘匿情報として扱う。

---

## 第4部 Blockchain+ データ操作

## 11. Blockchain+ データ操作仕様

本章では、DID 管理コントラクトへのトランザクション実行により、Blockchain+ 上の UID、GID、ウォレットアドレスのデータを作成、更新、削除する処理を定める。コントラクト自体を変更・管理する仕様ではない。

| 種別 | 内容 |
|---|---|
| `create-uid` | UID を作成し、必要に応じて GID へ参加させる。 |
| `delete-uid` | UID を terminate し、アカウントを削除済み状態へ更新する。 |
| `add-address` / `del-address` | UID のウォレットアドレスを追加または削除する。 |
| `clear-addresses` | UID の全ウォレットアドレスを削除する。 |
| `create-wallet` / `delete-wallet` | ウォレット記録とアドレス登録・解除を処理する。 |

UID 作成時は `uid_param` で指定した UserInfo 属性から説明文を作成する。`gid_key` が設定されている場合、同じ値の利用者を同じ GID に所属させる。

操作は署名済みリクエストとトランザクション ID を `blockchain_operation` に `pending` として保存する。`create-uid` 以外は PostgreSQL prepared transaction で状態を保護する。成功時は commit、明確な失敗時は rollback、通信失敗または未確定応答時は `BLOCKCHAIN_OPERATION_RETRY_MS` 後に同じリクエストを再送する。起動時には `pending` 操作を回復する。アカウントごとの `pending` 操作は 1 件までとする。

---

## 第5部 起動・初期化・テスト

## 12. 起動・初期化・テスト

1. PostgreSQL に `server/initdb.sql` を適用してテーブルとインデックスを作成する。
2. PostgreSQL の `max_prepared_transactions` を `PREPARED_TRANSACTION_SLOTS` 以上に設定する。
3. `server/settings-sample.json` を基に `server/settings.json` を作成し、OIDC、Blockchain+、DB 接続を設定する。
4. 必要に応じて `node server/init_bcplus_domain.mjs` を実行する。
5. `npm install` 後に `npm start` を実行する。

起動時、サーバーは prepared transaction 設定を検証し、Blockchain+ 接続を成功するまで再試行する。接続後は未完了の Blockchain+ 操作を回復してから HTTP リスニングを開始する。

| コマンド | 内容 |
|---|---|
| `npm run test:unit` | Node.js の単体テスト。 |
| `npm run test:postgres` | PostgreSQL を利用する RDBMS 結合テスト。 |
| `npm run test:e2e` | Playwright E2E テスト。 |
| `npm test` | 上記の単体、PostgreSQL 結合、E2E テストを順番に実行する。 |