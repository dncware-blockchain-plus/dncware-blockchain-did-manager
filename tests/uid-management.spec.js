// tests/uid-management.spec.js
// 手動UID管理UIのテスト
const { test, expect } = require('@playwright/test');

async function setupUidManagementSession(context) {
    const page = await context.newPage();
    try {
        await page.request.post('/test/setup-session-op', { data: { op: 'entraid' } });
    } finally {
        await page.close();
    }
}

async function getAccountState(page) {
    const response = await page.request.post('/test/get-account-state');
    return await response.json();
}

async function resetAccount(page, uidState) {
    await page.request.post('/test/reset-account', { data: { uid_state: uidState } });
}

async function ensureUidCreated(page) {
    await page.goto('/app');
    await page.waitForLoadState('networkidle');

    const uidButton = page.locator('#uid-button button');
    await expect(uidButton).toBeVisible({ timeout: 10000 });
    if ((await uidButton.textContent())?.includes('UID作成')) {
        await uidButton.click();
        await page.waitForLoadState('networkidle');
    }
    await expect(page.locator('#uid-button button')).toContainText('UID削除', { timeout: 30000 });
}

test.describe('手動UID管理UIテスト', () => {
    test.beforeEach(async ({ context }) => {
        await setupUidManagementSession(context);
    });

    test('UID未作成時は作成ボタンでUIDを手動作成できる', async ({ page }) => {
        await page.goto('/app');
        await page.waitForLoadState('networkidle');
        await resetAccount(page, 'null');
        await page.reload();
        await page.waitForLoadState('networkidle');

        const uidButton = page.locator('#uid-button button');
        await expect(uidButton).toBeVisible({ timeout: 10000 });
        await expect(uidButton).toContainText('UID作成');

        await uidButton.click();
        await page.waitForLoadState('networkidle');

        await expect(page.locator('#uid-button button')).toContainText('UID削除', { timeout: 30000 });
        expect((await getAccountState(page)).uid).toBeTruthy();
    });

    test('削除済みUIDは未作成として表示される', async ({ page }) => {
        await ensureUidCreated(page);

        await resetAccount(page, 'empty');
        await page.reload();
        await page.waitForLoadState('networkidle');

        const uidButton = page.locator('#uid-button button');
        await expect(uidButton).toBeVisible({ timeout: 10000 });
        await expect(uidButton).toContainText('UID作成');
        await expect(page.locator('#uid')).toContainText('未作成');
    });

    test('削除済みUIDは作成ボタンで手動再作成できる', async ({ page }) => {
        await page.goto('/app');
        await page.waitForLoadState('networkidle');
        await resetAccount(page, 'empty');
        await page.reload();
        await page.waitForLoadState('networkidle');

        const uidButton = page.locator('#uid-button button');
        await expect(uidButton).toBeVisible({ timeout: 10000 });
        await expect(uidButton).toContainText('UID作成');

        await uidButton.click();
        await page.waitForLoadState('networkidle');

        await expect(page.locator('#uid-button button')).toContainText('UID削除', { timeout: 30000 });
        expect((await getAccountState(page)).uid).toBeTruthy();
    });
});