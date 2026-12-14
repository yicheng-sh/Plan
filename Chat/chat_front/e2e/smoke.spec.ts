import { expect, test, type Page } from '@playwright/test';

async function registerUser(page: Page, username: string, nickname: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByRole('tab', { name: /注册|Register/i }).click();

  const registerPane = page.locator('#pane-register');
  await registerPane.locator('input').nth(0).fill(username);
  await registerPane.locator('input').nth(1).fill(nickname);
  await registerPane.locator('input').nth(2).fill(password);
  await registerPane.locator('input').nth(3).fill(password);

  await registerPane.getByRole('button', { name: /创建账号|Create Account/i }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('.sidebar')).toBeVisible();
}

async function addContactByExactUsername(page: Page, peerUsername: string): Promise<void> {
  await page.locator('.sidebar-header').getByRole('button', { name: /\+ 添加|\+ Add/i }).click();
  const dialog = page.locator('.el-dialog:visible');
  await dialog.locator('input').fill(peerUsername);
  await dialog.getByRole('button', { name: /搜索|Search/i }).click();
  await expect(dialog.locator('.found-card')).toBeVisible();
  await dialog.getByRole('button', { name: /添加并会话|Add & Chat|发消息|Message/i }).click();
  await expect(dialog).toBeHidden();
}

test('V1.0 E2E Smoke: dual register -> add contact -> Signal E2EE chat -> 5s burn-after-reading', async ({
  browser
}) => {
  const suffix = String(Date.now()).slice(-6);
  const aliceUser = `alice_${suffix}`;
  const bobUser = `bob_${suffix}`;
  const password = 'E2EEPassword!2026';

  const aliceContext = await browser.newContext({ locale: 'zh-CN' });
  const bobContext = await browser.newContext({ locale: 'zh-CN' });
  const alicePage = await aliceContext.newPage();
  const bobPage = await bobContext.newPage();

  try {
    // 1. Register Alice & Bob in two isolated browser contexts (triggers real Signal key generation)
    await registerUser(alicePage, aliceUser, 'Alice', password);
    await registerUser(bobPage, bobUser, 'Bob', password);

    // Wait briefly for both WebSocket connections & key bundles to settle
    await expect(alicePage.locator('.ws-banner')).toHaveCount(0);
    await expect(bobPage.locator('.ws-banner')).toHaveCount(0);

    // 2. Mutual exact-username search & add contact
    await addContactByExactUsername(alicePage, bobUser);
    await addContactByExactUsername(bobPage, aliceUser);

    // 3. True Signal Protocol E2EE chat (X3DH + Double Ratchet)
    const msg1 = `Hello Bob E2EE ${suffix}`;
    await alicePage.locator('.composer-textarea').fill(msg1);
    await alicePage.locator('.composer-textarea').press('Enter');

    // Bob receives decrypted plaintext in real time
    await expect(bobPage.locator('.message-list')).toContainText(msg1);

    // Bob replies via Double Ratchet
    const msg2 = `Hi Alice Ratchet Reply ${suffix}`;
    await bobPage.locator('.composer-textarea').fill(msg2);
    await bobPage.locator('.composer-textarea').press('Enter');
    await expect(alicePage.locator('.message-list')).toContainText(msg2);

    // 4. Enable 5-second Burn-After-Reading on Alice -> syncs via E2EE to Bob
    await alicePage.locator('.chat-header').getByRole('button', { name: /阅后即焚|Burn Timer/i }).click();
    await alicePage.getByRole('menuitem', { name: /5 秒|5 seconds/i }).click();
    await expect(bobPage.locator('.message-list')).toContainText(/5 秒/);

    // 5. Alice sends burning message -> Bob reads immediately -> both physically destroy after 5s
    const burnSecret = `BurnSecret_${suffix}`;
    await alicePage.locator('.composer-textarea').fill(burnSecret);
    await alicePage.locator('.composer-textarea').press('Enter');

    await expect(alicePage.locator('.message-list')).toContainText(burnSecret);
    await expect(bobPage.locator('.message-list')).toContainText(burnSecret);

    // Wait up to 8 seconds for 5s countdown + 1s sweeper tick to physically purge on both clients
    await expect(bobPage.locator('.message-list')).not.toContainText(burnSecret, { timeout: 10_000 });
    await expect(alicePage.locator('.message-list')).not.toContainText(burnSecret, { timeout: 10_000 });

    // Reload Bob's page to prove physical deletion from IndexedDB (unrecoverable)
    await bobPage.reload();
    await bobPage.locator('.conv-item').first().click();
    await expect(bobPage.locator('.message-list')).toContainText(msg1);
    await expect(bobPage.locator('.message-list')).not.toContainText(burnSecret);
  } finally {
    await aliceContext.close();
    await bobContext.close();
  }
});
