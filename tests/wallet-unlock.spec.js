const { test, expect } = require('@playwright/test');

test('パスキー設定でPRF確認の説明後に認証を要求する', async ({ page }) => {
  const uid = 'test-uid';
  const walletAddress = 'eLgKQEuEtDaN78p3TfUMupVNnShz9u';

  await page.setViewportSize({ width: 320, height: 640 });

  await page.addInitScript(() => {
    class TestBroadcastChannel {
      constructor() {
        this.onmessage = null;
        globalThis.__testChannel = this;
      }

      postMessage(message) {
        globalThis.__channelMessages.push(message);
        if (message.type !== 'popup-ready') return;
        globalThis.__requestId = message.requestId;
        queueMicrotask(() => this.onmessage?.({
          data: {
            type: 'frame-ready',
            requestId: message.requestId,
            challenge: 'test-challenge',
          },
        }));
      }

      close() {}
    }

    const rawId = Uint8Array.of(1, 2, 3, 4).buffer;
    const credential = (extensionResults, response = {}) => ({
      type: 'public-key',
      rawId: rawId.slice(0),
      response: { userHandle: null, ...response },
      getClientExtensionResults: () => extensionResults,
    });
    globalThis.__channelMessages = [];
    globalThis.__credentialCalls = [];
    Object.defineProperty(window, 'BroadcastChannel', {
      configurable: true,
      value: TestBroadcastChannel,
    });
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        async create() {
          globalThis.__credentialCalls.push('create');
          return credential({ prf: { enabled: true } }, { getTransports: () => ['internal'] });
        },
        async get() {
          globalThis.__credentialCalls.push('get');
          return credential({ prf: { results: { first: new Uint8Array(32).fill(7).buffer } } });
        },
      },
    });
    Object.defineProperty(window, 'PublicKeyCredential', {
      configurable: true,
      value: {
        async getClientCapabilities() {
          return { 'extension:prf': true };
        },
      },
    });
  });
  await page.route('/get-account', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ status: 'ok', uid }),
  }));
  await page.route('/wallet-record/passkeys', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ passkeys: [] }),
  }));
  await page.route('/get-userinfo', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      userinfo: {
        name: 'テストユーザー',
        organization: 'テスト組織',
      },
    }),
  }));

  await page.goto(`/wallet-unlock#${'a'.repeat(43)}`);
  await expect(page.locator('#status')).toHaveText(
    'このアカウントには復旧用パスキーが設定されたウォレットがありません。',
  );
  await page.evaluate(({ uid, walletAddress }) => {
    globalThis.__testChannel.onmessage({
      data: {
        type: 'passkey-setup',
        requestId: globalThis.__requestId,
        challenge: 'test-challenge',
        uid,
        walletAddress,
      },
    });
  }, { uid, walletAddress });

  await expect(page.locator('#screen-title')).toHaveText('パスキーを設定');
  await expect(page.locator('#status')).toHaveText('パスキーでウォレットを開けるように設定しますか？');
  await expect(page.locator('#passkey')).toHaveText('設定');
  await page.locator('#passkey').click();
  await expect(page.locator('#passkey-label-dialog')).toBeVisible();
  await expect(page.locator('#passkey-label')).toHaveValue(`wallet:${walletAddress}`);
  await expect(page.locator('#passkey-label')).toHaveCSS('text-align', 'start');
  const labelViewport = await page.locator('#passkey-label').evaluate(input => ({
    clientWidth: input.clientWidth,
    scrollWidth: input.scrollWidth,
  }));
  expect(labelViewport.scrollWidth).toBeGreaterThan(labelViewport.clientWidth);
  expect(await page.locator('#passkey-label').evaluate(input => ({
    scrollLeft: input.scrollLeft,
    selectionStart: input.selectionStart,
    selectionEnd: input.selectionEnd,
  }))).toEqual({ scrollLeft: 0, selectionStart: 0, selectionEnd: 0 });
  await expect(page.locator('#passkey-label')).not.toHaveValue('wallet:テストユーザー');
  await expect(page.locator('#passkey-label')).not.toHaveValue(`wallet:${uid}`);
  await page.locator('#passkey-label-cancel').click();
  await expect(page.locator('#passkey-label-dialog')).toBeHidden();
  expect(await page.evaluate(() => globalThis.__credentialCalls)).toEqual([]);

  await page.locator('#passkey').click();
  await page.locator('#passkey-label').fill('テスト用パスキー');
  await page.locator('#passkey-label-form button[type="submit"]').click();

  const prfMessage = 'パスキーのPRF機能（ウォレット復元用の値を取得する機能）を確認するため、続けてもう一度パスキーで認証します。';
  await expect(page.locator('#status')).toHaveText(prfMessage);
  await expect(page.locator('#passkey')).toHaveText('続ける');
  expect(await page.evaluate(() => globalThis.__credentialCalls)).toEqual(['create']);

  await page.locator('#passkey').click();
  await page.waitForFunction(() => globalThis.__credentialCalls.length === 2);

  expect(await page.evaluate(() => globalThis.__credentialCalls)).toEqual(['create', 'get']);
  const setupMessage = await page.evaluate(() => globalThis.__channelMessages.find(message => message.type === 'setup-passkey'));
  expect(setupMessage.credential.label).toBe('テスト用パスキー');
});

test('PRF非対応時はパスキーを作成しない', async ({ page }) => {
  const uid = 'test-uid';
  const walletAddress = 'test-wallet-address';

  await page.addInitScript(() => {
    class TestBroadcastChannel {
      constructor() {
        this.onmessage = null;
        globalThis.__testChannel = this;
      }

      postMessage(message) {
        if (message.type !== 'popup-ready') return;
        globalThis.__requestId = message.requestId;
        queueMicrotask(() => this.onmessage?.({
          data: {
            type: 'frame-ready',
            requestId: message.requestId,
            challenge: 'test-challenge',
          },
        }));
      }

      close() {}
    }

    globalThis.__credentialCreateCount = 0;
    Object.defineProperty(window, 'BroadcastChannel', {
      configurable: true,
      value: TestBroadcastChannel,
    });
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        async create() {
          globalThis.__credentialCreateCount++;
          throw new Error('must not create an unsupported passkey');
        },
        async get() { throw new Error('not used'); },
      },
    });
    Object.defineProperty(window, 'PublicKeyCredential', {
      configurable: true,
      value: {
        async getClientCapabilities() {
          return { 'extension:prf': false };
        },
      },
    });
  });
  await page.route('/get-account', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ status: 'ok', uid }),
  }));
  await page.route('/wallet-record/passkeys', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ passkeys: [] }),
  }));

  await page.goto(`/wallet-unlock#${'a'.repeat(43)}`);
  await expect(page.locator('#status')).toHaveText(
    'このアカウントには復旧用パスキーが設定されたウォレットがありません。',
  );
  await page.evaluate(({ uid, walletAddress }) => {
    globalThis.__testChannel.onmessage({
      data: {
        type: 'passkey-setup',
        requestId: globalThis.__requestId,
        challenge: 'test-challenge',
        uid,
        walletAddress,
      },
    });
  }, { uid, walletAddress });
  await page.locator('#passkey').click();

  await expect(page.locator('#status')).toHaveText('このブラウザーまたは認証器はパスキーPRFに対応していません');
  await expect(page.locator('#passkey-label-dialog')).toBeHidden();
  expect(await page.evaluate(() => globalThis.__credentialCreateCount)).toBe(0);
});

test('パスキーをキャンセルまたはPRF結果を取得できなくても再試行できる', async ({ page }) => {
  const { encodeBase64url, serializeLocalRecord, walletStorageKey } = await import('../lib/wallet-crypto.mjs');
  const uid = 'test-uid';
  const storageKey = await walletStorageKey(uid);
  const consoleErrors = [];
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  const localRecord = serializeLocalRecord({
    uid,
    walletAddress: 'test-wallet-address',
    passkeyCredentialId: 'AQ',
    localShare: new Uint8Array(32),
    sealed: {
      iv: encodeBase64url(new Uint8Array(12)),
      ciphertext: encodeBase64url(new Uint8Array(16)),
    },
  });

  await page.addInitScript(({ storageKey, localRecord }) => {
    class TestBroadcastChannel {
      constructor() {
        this.onmessage = null;
      }

      postMessage(message) {
        if (message.type !== 'popup-ready') return;
        queueMicrotask(() => this.onmessage?.({
          data: {
            type: 'frame-ready',
            requestId: message.requestId,
            challenge: 'test-challenge',
          },
        }));
      }

      close() {}
    }

    Object.defineProperty(window, 'BroadcastChannel', {
      configurable: true,
      value: TestBroadcastChannel,
    });
    globalThis.__credentialGetCount = 0;
    globalThis.__allowCredentials = [];
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        async create() {
          throw new Error('not used');
        },
        async get(options) {
          globalThis.__credentialGetCount++;
          const allowedCredentialIds = options.publicKey.allowCredentials
            .map(credential => [...new Uint8Array(credential.id)]);
          globalThis.__allowCredentials = allowedCredentialIds;
          if (globalThis.__credentialGetCount === 1) {
            const error = new Error('passkey cancelled');
            error.name = 'NotAllowedError';
            throw error;
          }
          return {
            type: 'public-key',
            rawId: Uint8Array.from(allowedCredentialIds[0]).buffer,
            response: { userHandle: new Uint8Array(32).buffer },
            getClientExtensionResults() { return { prf: { results: {} } }; },
          };
        },
      },
    });
    Object.defineProperty(window, 'PublicKeyCredential', {
      configurable: true,
      value: {
        async getClientCapabilities() {
          return { 'extension:prf': true };
        },
      },
    });
    localStorage.setItem(storageKey, localRecord);
  }, { storageKey, localRecord });
  await page.route('/get-account', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ status: 'ok', uid }),
  }));
  await page.route('/oidc/is-logged-in', route => route.fulfill({ json: { logged_in: false } }));

  await page.goto(`/wallet-unlock#${'a'.repeat(43)}`);
  await expect(page.locator('#passkey')).toBeVisible();
  await expect(page.locator('#oidc')).toBeHidden();
  await expect(page.locator('#providers .provider').first()).toBeVisible();
  await page.locator('#passkey').click();

  await expect(page.locator('#status')).toHaveClass(/error/);
  await expect(page.locator('#providers .provider').first()).toBeVisible();
  expect(consoleErrors.some(message => message.includes('パスキーでのローカルウォレット解錠に失敗しました:'))).toBe(true);
  expect(await page.evaluate(() => globalThis.__allowCredentials)).toEqual([[1]]);
  await page.locator('#passkey').click();

  await expect(page.locator('#status')).toHaveClass(/error/);
  await expect(page.locator('#status')).toHaveText('passkey PRF result is unavailable');
  await expect(page.locator('#passkey')).toBeVisible();
  await page.locator('#passkey').click();
  await expect.poll(() => page.evaluate(() => globalThis.__credentialGetCount)).toBe(3);
  expect(await page.evaluate(() => sessionStorage.getItem('dncware.wallet.unlock.mode'))).not.toBe('oidc');
});

test('未登録が確定したローカルウォレットを開くときは記録を削除して理由を表示する', async ({ page }) => {
  const walletApi = await import('../lib/dncware-blockchain-browser-api.mjs');
  const { bindPasskey, sealWallet, serializeLocalRecord, walletStorageKey } = await import('../lib/wallet-crypto.mjs');
  expect((await page.request.post('/test/setup-session')).ok()).toBe(true);
  expect((await page.request.post('/test/reset-account', { data: { uid_state: 'null' } })).ok()).toBe(true);
  const uidResponse = await page.request.post('/create-uid');
  expect(uidResponse.ok()).toBe(true);
  const { uid, did } = await (await page.request.post('/get-account')).json();
  const passkeyShare = new Uint8Array(32).fill(7);
  const walletFile = await walletApi.parseWalletFile(await walletApi.createWalletFile('test', 'password', 'es'));
  const wallet = await walletApi.unlockWalletFile(walletFile, 'password');
  const dek = crypto.getRandomValues(new Uint8Array(32));
  const { localShare } = bindPasskey(dek, passkeyShare);
  const sealed = await sealWallet(dek, uid, wallet.address, wallet.stringified, { did });
  const storageKey = await walletStorageKey(uid);
  const localRecord = serializeLocalRecord({
    uid,
    walletAddress: wallet.address,
    passkeyCredentialId: 'AQ',
    localShare,
    sealed,
  });

  await page.addInitScript(({ storageKey, localRecord, passkeyShare }) => {
    class TestBroadcastChannel {
      constructor() {
        this.onmessage = null;
      }

      postMessage(message) {
        globalThis.__channelMessages.push(message);
        if (message.type !== 'popup-ready') return;
        queueMicrotask(() => this.onmessage?.({
          data: {
            type: 'frame-ready',
            requestId: message.requestId,
            challenge: 'test-challenge',
          },
        }));
      }

      close() {}
    }

    globalThis.__channelMessages = [];
    Object.defineProperty(window, 'BroadcastChannel', {
      configurable: true,
      value: TestBroadcastChannel,
    });
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        async create() { throw new Error('not used'); },
        async get() {
          globalThis.__credentialGetCount = (globalThis.__credentialGetCount || 0) + 1;
          return {
            type: 'public-key',
            rawId: Uint8Array.of(1).buffer,
            response: { userHandle: null },
            getClientExtensionResults() {
              return { prf: { results: { first: new Uint8Array(passkeyShare).buffer } } };
            },
          };
        },
      },
    });
    Object.defineProperty(window, 'PublicKeyCredential', {
      configurable: true,
      value: {
        async getClientCapabilities() {
          return { 'extension:prf': true };
        },
      },
    });
    localStorage.setItem(storageKey, localRecord);
  }, { storageKey, localRecord, passkeyShare: [...passkeyShare] });

  await page.goto(`/wallet-unlock#${'a'.repeat(43)}`);
  await page.locator('#passkey').click();

  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), storageKey)).toBeNull();
  await expect(page.locator('#providers')).toBeVisible();
  await expect(page.locator('#status')).toHaveText(
    'ウォレットに対応するUIDがブロックチェーンに登録されていないため、このブラウザーのウォレット記録を削除しました。',
  );
  await expect(page.locator('#status')).toHaveClass(/error/);
  await expect(page.locator('#passkey')).toBeHidden();
  expect(await page.evaluate(() => globalThis.__credentialGetCount)).toBe(1);
  expect(await page.evaluate(() => globalThis.__channelMessages.some(message => message.type === 'oidc'))).toBe(false);
});

test('復旧時に利用できないパスキーを説明する', async ({ page }) => {
  const uid = 'test-uid';

  await page.addInitScript(() => {
    class TestBroadcastChannel {
      constructor() {
        this.onmessage = null;
      }

      postMessage(message) {
        if (message.type !== 'popup-ready') return;
        queueMicrotask(() => this.onmessage?.({
          data: {
            type: 'frame-ready',
            requestId: message.requestId,
            challenge: 'test-challenge',
          },
        }));
      }

      close() {}
    }

    Object.defineProperty(window, 'BroadcastChannel', {
      configurable: true,
      value: TestBroadcastChannel,
    });
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        async create() { throw new Error('not used'); },
        async get() {
          const error = new Error('no matching passkey');
          error.name = 'NotAllowedError';
          throw error;
        },
      },
    });
  });
  await page.route('/get-account', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ status: 'ok', uid }),
  }));
  await page.route('/wallet-record/passkeys', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ passkeys: [{ credentialId: 'AQ' }] }),
  }));
  await page.route('/oidc/is-logged-in', route => route.fulfill({ json: { logged_in: true } }));

  await page.goto(`/wallet-unlock#${'a'.repeat(43)}`);
  await expect(page.locator('#passkey')).toHaveText('パスキーで復旧を試す');
  await page.locator('#passkey').click();

  await expect(page.locator('#status')).toHaveText(
    '復旧用パスキーを確認できませんでした。登録時に使用したパスキーがこのブラウザーまたは端末で利用できることを確認してください。',
  );
  await expect(page.locator('#status')).toHaveClass(/error/);
});

test('復旧用パスキーを読み取る前にOIDC認証を要求する', async ({ page }) => {
  const uid = 'test-uid';

  await page.addInitScript(() => {
    class TestBroadcastChannel {
      constructor() {
        this.onmessage = null;
      }

      postMessage(message) {
        if (message.type !== 'popup-ready') return;
        queueMicrotask(() => this.onmessage?.({
          data: {
            type: 'frame-ready',
            requestId: message.requestId,
            challenge: 'test-challenge',
          },
        }));
      }

      close() {}
    }

    globalThis.__credentialGetCount = 0;
    Object.defineProperty(window, 'BroadcastChannel', {
      configurable: true,
      value: TestBroadcastChannel,
    });
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        async create() { throw new Error('not used'); },
        async get() {
          globalThis.__credentialGetCount++;
          throw new Error('must not be called before OIDC');
        },
      },
    });
  });
  await page.route('/get-account', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ status: 'ok', uid }),
  }));
  await page.route('/wallet-record/passkeys', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ passkeys: [{ credentialId: 'AQ' }] }),
  }));
  await page.route('/oidc/is-logged-in', route => route.fulfill({ json: { logged_in: false } }));

  await page.goto(`/wallet-unlock#${'a'.repeat(43)}`);
  await page.locator('#passkey').click();

  await expect(page.locator('#providers')).toBeVisible();
  await expect(page.locator('#status')).toHaveText('既存ウォレットの復旧にはログインが必要です。');
  expect(await page.evaluate(() => globalThis.__credentialGetCount)).toBe(0);
});

test('復旧時の認証対象をOIDCアカウントの有効パスキーに限定する', async ({ page }) => {
  const uid = 'test-uid';

  await page.addInitScript(() => {
    class TestBroadcastChannel {
      constructor() {
        this.onmessage = null;
      }

      postMessage(message) {
        globalThis.__channelMessages.push(message);
        if (message.type !== 'popup-ready') return;
        queueMicrotask(() => this.onmessage?.({
          data: {
            type: 'frame-ready',
            requestId: message.requestId,
            challenge: 'test-challenge',
          },
        }));
      }

      close() {}
    }

    globalThis.__channelMessages = [];
    globalThis.__allowCredentials = [];
    sessionStorage.setItem('dncware.wallet.unlock.mode', 'recover');
    Object.defineProperty(window, 'BroadcastChannel', {
      configurable: true,
      value: TestBroadcastChannel,
    });
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        async create() { throw new Error('not used'); },
        async get(options) {
          globalThis.__allowCredentials = options.publicKey.allowCredentials
            .map(credential => [...new Uint8Array(credential.id)]);
          return {
            type: 'public-key',
            rawId: Uint8Array.of(1).buffer,
            response: { userHandle: null },
            getClientExtensionResults() {
              return { prf: { results: { first: new Uint8Array(32).fill(7).buffer } } };
            },
          };
        },
      },
    });
  });
  await page.route('/get-account', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ status: 'ok', uid }),
  }));
  await page.route('/wallet-record/passkeys', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ passkeys: [{ credentialId: 'AQ' }, { credentialId: 'Ag' }] }),
  }));
  await page.route('/oidc/is-logged-in', route => route.fulfill({ json: { logged_in: true } }));

  await page.goto(`/wallet-unlock#${'a'.repeat(43)}`);
  await page.locator('#passkey').click();
  await page.waitForFunction(() => globalThis.__channelMessages.some(message => message.type === 'recover'));

  expect(await page.evaluate(() => globalThis.__allowCredentials)).toEqual([[1], [2]]);
  const recoverMessage = await page.evaluate(() => globalThis.__channelMessages.find(message => message.type === 'recover'));
  expect(recoverMessage.credentialId).toBe('AQ');
});

test('有効なサーバー記録がない場合にパスキー復旧を提示しない', async ({ page }) => {
  const uid = 'test-uid';

  await page.addInitScript(() => {
    class TestBroadcastChannel {
      constructor() {
        this.onmessage = null;
      }

      postMessage(message) {
        if (message.type !== 'popup-ready') return;
        queueMicrotask(() => this.onmessage?.({
          data: {
            type: 'frame-ready',
            requestId: message.requestId,
            challenge: 'test-challenge',
          },
        }));
      }

      close() {}
    }

    Object.defineProperty(window, 'BroadcastChannel', {
      configurable: true,
      value: TestBroadcastChannel,
    });
  });
  await page.route('/get-account', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ status: 'ok', uid }),
  }));
  await page.route('/wallet-record/passkeys', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ passkeys: [] }),
  }));

  await page.goto(`/wallet-unlock#${'a'.repeat(43)}`);

  await expect(page.locator('#status')).toHaveText(
    'このアカウントには復旧用パスキーが設定されたウォレットがありません。',
  );
  await expect(page.locator('#passkey')).toBeHidden();
  await expect(page.locator('#oidc')).toHaveText('新規ウォレットを作成');
});

test('復旧用パスキー情報を読めない場合はOIDCによる新規作成を提示する', async ({ page }) => {
  const uid = 'test-uid';

  await page.addInitScript(() => {
    class TestBroadcastChannel {
      constructor() {
        this.onmessage = null;
      }

      postMessage(message) {
        if (message.type !== 'popup-ready') return;
        queueMicrotask(() => this.onmessage?.({
          data: {
            type: 'frame-ready',
            requestId: message.requestId,
            challenge: 'test-challenge',
          },
        }));
      }

      close() {}
    }

    Object.defineProperty(window, 'BroadcastChannel', {
      configurable: true,
      value: TestBroadcastChannel,
    });
  });
  await page.route('/get-account', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ status: 'ok', uid }),
  }));
  await page.route('/wallet-record/passkeys', route => route.fulfill({ status: 500 }));
  await page.route('/oidc/is-logged-in', route => route.fulfill({ json: { logged_in: false } }));
  await page.route('/api/oidc-config', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ IDPS: { test: { display_name: 'テスト用ログイン' } } }),
  }));

  await page.goto(`/wallet-unlock#${'a'.repeat(43)}`);

  await expect(page.locator('#status')).toHaveText('復旧用パスキーの情報を取得できませんでした');
  await expect(page.locator('#status')).toHaveClass(/error/);
  await expect(page.locator('#passkey')).toBeHidden();
  await expect(page.locator('#oidc')).toHaveText('新規ウォレットを作成');
  await page.locator('#oidc').click();

  await expect(page.locator('#providers')).toBeVisible();
  await expect(page.locator('#providers')).toContainText('テスト用ログイン');
  await expect(page.locator('#status')).toHaveText('新規ウォレットの作成にはログインが必要です。');
  expect(await page.evaluate(() => sessionStorage.getItem('dncware.wallet.unlock.mode'))).toBe('create');
});

test('新規ウォレット作成前にOIDC認証を要求する', async ({ page }) => {
  const uid = 'test-uid';

  await page.addInitScript(() => {
    class TestBroadcastChannel {
      constructor() {
        this.onmessage = null;
      }

      postMessage(message) {
        globalThis.__channelMessages.push(message);
        if (message.type !== 'popup-ready') return;
        queueMicrotask(() => this.onmessage?.({
          data: {
            type: 'frame-ready',
            requestId: message.requestId,
            challenge: 'test-challenge',
          },
        }));
      }

      close() {}
    }

    globalThis.__channelMessages = [];
    Object.defineProperty(window, 'BroadcastChannel', {
      configurable: true,
      value: TestBroadcastChannel,
    });
  });
  await page.route('/get-account', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ status: 'ok', uid }),
  }));
  await page.route('/wallet-record/passkeys', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ passkeys: [] }),
  }));
  await page.route('/oidc/is-logged-in', route => route.fulfill({ json: { logged_in: false } }));

  await page.goto(`/wallet-unlock#${'a'.repeat(43)}`);
  await expect(page.locator('#status')).toHaveText(
    'このアカウントには復旧用パスキーが設定されたウォレットがありません。',
  );
  await page.locator('#oidc').click();

  await expect(page.locator('#providers')).toBeVisible();
  await expect(page.locator('#status')).toHaveText('新規ウォレットの作成にはログインが必要です。');
  expect(await page.evaluate(() => globalThis.__channelMessages.some(message => message.type === 'create'))).toBe(false);
});

test('OIDCログイン済みの新規ウォレット作成ではパスキー設定を要求しない', async ({ page }) => {
  await page.addInitScript(() => {
    class TestBroadcastChannel {
      constructor() {
        this.onmessage = null;
      }

      postMessage(message) {
        globalThis.__channelMessages.push(message);
        if (message.type !== 'popup-ready') return;
        queueMicrotask(() => this.onmessage?.({
          data: {
            type: 'frame-ready',
            requestId: message.requestId,
            challenge: 'test-challenge',
          },
        }));
      }

      close() {}
    }

    globalThis.__channelMessages = [];
    sessionStorage.setItem('dncware.wallet.unlock.mode', 'create');
    Object.defineProperty(window, 'BroadcastChannel', {
      configurable: true,
      value: TestBroadcastChannel,
    });
  });
  await page.route('/oidc/is-logged-in', route => route.fulfill({ json: { logged_in: true } }));

  await page.goto(`/wallet-unlock#${'a'.repeat(43)}`);
  await page.waitForFunction(() => globalThis.__channelMessages.some(message => message.type === 'create'));

  const command = await page.evaluate(() => globalThis.__channelMessages.find(message => message.type === 'create'));
  expect(command.promptPasskeySetup).toBeUndefined();
});

test('新規OIDCログイン後の新規ウォレット作成でパスキー設定を要求する', async ({ page }) => {
  await page.addInitScript(() => {
    class TestBroadcastChannel {
      constructor() {
        this.onmessage = null;
      }

      postMessage(message) {
        globalThis.__channelMessages.push(message);
        if (message.type !== 'popup-ready') return;
        queueMicrotask(() => this.onmessage?.({
          data: {
            type: 'frame-ready',
            requestId: message.requestId,
            challenge: 'test-challenge',
          },
        }));
      }

      close() {}
    }

    globalThis.__channelMessages = [];
    sessionStorage.setItem('dncware.wallet.unlock.mode', 'create');
    sessionStorage.setItem('dncware.wallet.unlock.oidc-login', '1');
    Object.defineProperty(window, 'BroadcastChannel', {
      configurable: true,
      value: TestBroadcastChannel,
    });
  });
  await page.route('/oidc/is-logged-in', route => route.fulfill({ json: { logged_in: true } }));

  await page.goto(`/wallet-unlock#${'a'.repeat(43)}`);
  await page.waitForFunction(() => globalThis.__channelMessages.some(message => message.type === 'create'));

  const command = await page.evaluate(() => globalThis.__channelMessages.find(message => message.type === 'create'));
  expect(command.promptPasskeySetup).toBe(true);
});