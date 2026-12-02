// Cross-repository browser check. No HTTP mocks, no incident mutations.
// Start the client in real mode on :3000 with API_UPSTREAM_URL=http://localhost:3001.
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../..');
const clientRoot = process.env.CLIENT_ROOT || path.resolve(root, '../alpineguard-client');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(clientRoot, '.qa/browsers');
const clientRequire = createRequire(path.join(clientRoot, 'package.json'));
const { chromium, expect } = clientRequire('@playwright/test');
require(path.join(root, 'api/node_modules/dotenv')).config({ path: path.join(root, '.env') });
const frontend = process.env.E2E_CLIENT_URL || 'http://localhost:3000';
const backend = process.env.E2E_API_URL || 'http://localhost:3001';
const output = path.join(root, '.local/e2e-live');
const report = { frontend, backend, mocked: false, checks: [], blocked: [] };
const sessions = [];

async function directSession(browser, username, password) {
  const response = await fetch(`${backend}/api/v1/auth/login`, {
    method: 'POST', headers: { Origin: frontend, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(response.status, 200, `Diagnostic ${username} session failed`);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  sessions.push(cookie);
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: 'ag_session', value: cookie.slice(cookie.indexOf('=') + 1),
    domain: new URL(frontend).hostname, path: '/api/v1', httpOnly: true, secure: false, sameSite: 'Strict' }]);
  return context;
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const loginPage = await context.newPage();
    async function check(name, page, operation, diagnostic = false) {
      const started = Date.now();
      try {
        const detail = await operation();
        report.checks.push({ name, status: 'passed', diagnosticSession: diagnostic, detail, durationMs: Date.now() - started });
        console.log(`PASS ${name}`);
        return true;
      } catch (error) {
        const screenshot = `${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`;
        await page.screenshot({ path: path.join(output, screenshot), fullPage: true }).catch(() => {});
        report.checks.push({ name, status: 'failed', diagnosticSession: diagnostic,
          error: String(error.message).slice(0, 1800), screenshot, durationMs: Date.now() - started });
        console.log(`FAIL ${name}: ${String(error.message).split('\n')[0]}`);
        return false;
      }
    }
    const loggedIn = await check('Browser operator login', loginPage, async () => {
      await loginPage.goto(`${frontend}/login`, { waitUntil: 'networkidle' });
      await loginPage.getByLabel('Username').fill('operator');
      await loginPage.getByLabel('Password').fill(process.env.DEMO_OPERATOR_PASSWORD);
      const pending = loginPage.waitForResponse(r => r.url().endsWith('/api/v1/auth/login') && r.request().method() === 'POST');
      await loginPage.getByRole('button', { name: 'Sign in', exact: true }).click();
      const response = await pending;
      if (response.status() !== 200) {
        const body = await response.json();
        throw new Error(`Expected login 200, received ${response.status()} ${body.error?.code}: ${body.error?.message}`);
      }
      await expect(loginPage).toHaveURL(/\/overview/, { timeout: 10000 });
      return { loginStatus: response.status() };
    });
    if (!loggedIn) report.blocked.push('Normal login -> acknowledge -> dispatch -> resolve lifecycle cannot proceed. Diagnostic reads below use a real session issued directly by the backend, not a successful frontend login.');

    const operator = await directSession(browser, 'operator', process.env.DEMO_OPERATOR_PASSWORD);
    const page = await operator.newPage();
    page.setDefaultTimeout(15000);
    await check('Authenticated dashboard and camera switching', page, async () => {
      await page.goto(`${frontend}/overview?cameraId=summit`);
      await expect(page.getByRole('heading', { name: 'Resort Overview' })).toBeVisible();
      await expect(page.getByText('DEMO MODE', { exact: true })).toHaveCount(0);
      const response = await page.request.get(`${frontend}/api/v1/summary`);
      assert.equal(response.status(), 200);
      const summary = await response.json();
      assert.equal(summary.totalCameras, 3);
      await page.goto(`${frontend}/monitoring?cameraId=ridge`);
      await expect(page.getByText('Camera offline', { exact: true })).toBeVisible();
      return { totalCameras: summary.totalCameras, onlineCameras: summary.onlineCameras };
    }, true);

    await check('Browser video playback and seek', page, async () => {
      const responsePromise = page.waitForResponse(r => r.url().endsWith('/api/v1/sessions/demo-session/video'));
      await page.goto(`${frontend}/monitoring?cameraId=summit`);
      const response = await responsePromise;
      assert.ok([200, 206].includes(response.status()), `Expected video 200/206, received ${response.status()}`);
      const video = page.locator('video');
      await expect.poll(() => video.evaluate(v => v.readyState)).toBeGreaterThanOrEqual(2);
      await page.getByRole('button', { name: 'Play', exact: true }).click();
      await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThan(0);
      await video.evaluate(v => { v.pause(); v.currentTime = 5; });
      await expect.poll(() => page.locator('canvas').getAttribute('data-frame-time')).not.toBe('');
      const timing = await page.locator('canvas').getAttribute('data-frame-time');
      assert.ok(Math.abs(Number(timing) - 5000) <= 250);
      return { alignedPoseTimeMs: Number(timing) };
    }, true);

    await check('Poster and incident snapshot', page, async () => {
      await page.goto(`${frontend}/incidents?incidentId=demo-session-fall-open`);
      await expect(page.getByRole('heading', { name: 'demo-session-fall-open', exact: true })).toBeVisible();
      const statuses = {};
      for (const endpoint of ['sessions/demo-session/poster', 'incidents/demo-session-fall-open/snapshot']) {
        const response = await page.request.get(`${frontend}/api/v1/${endpoint}`);
        statuses[endpoint] = response.status();
      }
      assert.ok(Object.values(statuses).every(status => status === 200), `Expected media 200: ${JSON.stringify(statuses)}`);
      return statuses;
    }, true);

    await check('Pose window API through client', page, async () => {
      const response = await page.request.get(`${frontend}/api/v1/sessions/demo-session/pose?fromMs=0&toMs=10000`);
      assert.equal(response.status(), 200);
      const result = await response.json();
      assert.equal(result.frames.length, 30); assert.equal(result.frames[0].tMs, 0);
      return { frameCount: result.frames.length, firstMs: result.frames[0].tMs };
    }, true);

    await check('Incident filters CSV and persistence on reload', page, async () => {
      await page.goto(`${frontend}/incidents`);
      const select = page.getByRole('combobox', { name: 'Status', exact: true });
      await select.selectOption('OPEN');
      await expect(page).toHaveURL(/status=OPEN/);
      await page.reload();
      await expect(select).toHaveValue('OPEN');
      const downloadPromise = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Export CSV', exact: true }).click();
      const download = await downloadPromise;
      let csv = ''; for await (const chunk of await download.createReadStream()) csv += chunk.toString();
      assert.ok(csv.includes('demo-session-fall-open')); assert.ok(!csv.includes('demo-session-fall-resolved'));
      return { csvFiltered: true, filterPreserved: true };
    }, true);

    await check('Live SSE connection', page, async () => {
      await expect(page.getByText('Connected', { exact: true })).toBeVisible();
      const connected = await page.evaluate(() => new Promise(resolve => {
        const source = new EventSource('/api/v1/events');
        const timer = setTimeout(() => { source.close(); resolve(false); }, 5000);
        source.onopen = () => { clearTimeout(timer); source.close(); resolve(true); };
        source.onerror = () => { clearTimeout(timer); source.close(); resolve(false); };
      }));
      assert.equal(connected, true);
      return { connected: true, notificationAfterMutation: 'Blocked by frontend write failure; independently covered by backend integration suite' };
    }, true);

    await check('Mobile layout and direct incident link', page, async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${frontend}/incidents?incidentId=demo-session-fall-open`);
      await expect(page.getByRole('heading', { name: 'demo-session-fall-open', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.screenshot({ path: path.join(output, 'mobile-incident.png'), fullPage: true });
      await page.setViewportSize({ width: 1440, height: 1000 });
      return { width: 390, noHorizontalOverflow: true };
    }, true);

    const viewer = await directSession(browser, 'viewer', process.env.DEMO_VIEWER_PASSWORD);
    const viewerPage = await viewer.newPage();
    await check('Viewer read-only controls', viewerPage, async () => {
      await viewerPage.goto(`${frontend}/incidents?incidentId=demo-session-fall-open`);
      for (const name of ['Acknowledge incident', 'Simulate patrol dispatch', 'Resolve incident']) {
        await expect(viewerPage.getByRole('button', { name, exact: true })).toBeDisabled();
      }
      return { actionButtonsDisabled: 3 };
    }, true);

    await check('Browser logout', page, async () => {
      const pending = page.waitForResponse(r => r.url().endsWith('/api/v1/auth/logout') && r.request().method() === 'POST');
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      const response = await pending;
      assert.equal(response.status(), 204, `Expected logout 204, received ${response.status()}`);
      await expect(page).toHaveURL(/\/login/);
      return { logoutStatus: 204 };
    }, true);
    report.blocked.push('Video seek, pose-overlay alignment, fullscreen playback, and resize alignment require a working authenticated video proxy.');
  } finally {
    for (const cookie of sessions) await fetch(`${backend}/api/v1/auth/logout`, { method: 'POST', headers: { Cookie: cookie, Origin: frontend } }).catch(() => {});
    await browser.close();
    report.passed = report.checks.filter(c => c.status === 'passed').length;
    report.failed = report.checks.filter(c => c.status === 'failed').length;
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ passed: report.passed, failed: report.failed, report: path.join(output, 'report.json') }));
    if (report.failed) process.exitCode = 1;
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
