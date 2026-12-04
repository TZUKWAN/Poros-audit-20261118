import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, createWriteStream, mkdtempSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const plugin = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = process.env.ZEUS_TEST_ROOT || mkdtempSync(join(tmpdir(), 'zeus-host-'));
mkdirSync(root, { recursive: true });
const sdkPath = process.env.DSH_TEST_PACKAGE || join(process.env.LOCALAPPDATA, 'Programs/DeepSeek Harness/resources/app/dsh/package.json');
assert(existsSync(sdkPath), 'Installed DSH SDK is required');
const dev = createRequire(process.env.ZEUS_PLAYWRIGHT_PACKAGE || resolve(plugin, '../../ares/package.json'));
const { chromium } = dev('playwright');
const rows = [
  ['metis-academic', 'METIS', resolve(plugin, '../metis-unified/client.js')],
  ['ares-workbench', 'ARES', resolve(plugin, '../../ares/client/client.js')],
  ['designcraft', 'URANIA', resolve(plugin, '../designcraft/client/client.js')],
  ['dayan', '大衍', 'D:/社会模拟仿真/msim/plugins/dayan/client/client.js'],
  ['mercury', 'Mercury', resolve(plugin, '../mercury/client/client.js')],
  ['hongdu-menxue', 'Coeus', resolve(plugin, '../hongdu-menxue/client/coeus.js')],
];
// Verify the mappings against the actual exported client sources on this machine.
const mappings = rows.map(([id, name, path]) => {
  const text = readFileSync(path, 'utf8');
  assert(text.includes('sidebar.panellist') && text.includes(id), `${name} source must still register the expected panel ID`);
  return { id, name, source: path };
});
const log = createWriteStream(join(root, 'host.log'));
const runId = randomUUID();
const child = spawn(process.execPath, [join(plugin, 'tests/host.mjs')], {
  cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, ZEUS_TEST_ROOT: root, ZEUS_TEST_RUN_ID: runId, DSH_TEST_PACKAGE: sdkPath },
});
child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
const exit = new Promise(resolveExit => child.once('close', (code, signal) => resolveExit({ code, signal })));
let browser, page;
const checks = [], errors = [], consoleErrors = [];
const delay = ms => new Promise(done => setTimeout(done, ms));
async function until(fn, label, timeout = 15000) {
  const end = Date.now() + timeout;
  while (!await fn()) { assert(Date.now() < end, label); await delay(100); }
}
try {
  const ready = join(root, 'host-ready.json');
  await until(() => {
    assert(child.exitCode === null, 'DSH host exited; inspect host.log');
    if (!existsSync(ready)) return false;
    try { return JSON.parse(readFileSync(ready, 'utf8')).runId === runId; } catch { return false; }
  }, 'DSH startup timed out', 60000);
  const { url } = JSON.parse(readFileSync(ready, 'utf8'));
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' });
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  await page.goto(url);
  await page.waitForFunction(() => !!window.__zeusHostTest, null, { timeout: 30000 });
  // A fresh actual DSH profile opens account onboarding asynchronously. Finish
  // its optional introduction before exercising normal, unforced user clicks.
  await page.getByRole('button', { name: '继续', exact: true }).waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  if (await page.getByRole('button', { name: '继续', exact: true }).isVisible()) {
    await page.getByRole('button', { name: '继续', exact: true }).click();
    await page.getByText('开始使用', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
    await page.keyboard.press('Escape');
  }
  const read = () => page.evaluate(() => window.__zeusHostTest.read());
  await until(async () => { const { unpinned } = await read(); return rows.every(([id]) => unpinned.includes(id)); }, 'Native sidebar must collect all six entries');
  const zeus = page.getByRole('button', { name: 'Zeus', exact: true });
  assert.equal(await zeus.count(), 1);
  for (const [, name] of rows) assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0);
  assert(await page.getByRole('button', { name: '独立插件', exact: true }).isVisible());
  assert((await read()).originalPanelsIntact);
  checks.push('Real DSH sidebar shows one Zeus entry, hides exactly six targets, and preserves unrelated navigation and panel registrations');

  await zeus.click();
  await page.locator('.zeus-card').first().waitFor();
  assert.equal(await page.locator('.zeus-card').count(), 6);
  assert.equal(await page.locator('.zeus-warning').count(), 0);
  assert.equal((await read()).active, 'zeus');
  assert.equal(await page.locator('.zeus-status').innerText(), '6 / 6 入口就绪');
  await page.locator('.zeus-launchpad').evaluate(async element => {
    await Promise.all(element.getAnimations().map(animation => animation.finished));
  });
  await page.screenshot({ path: join(root, 'zeus-desktop.png') });
  // The user chose an immersive holographic desktop: its own surface palette
  // intentionally remains consistent while the surrounding DSH theme changes.
  const colors = () => page.locator('.zeus-page').evaluate(el => ({ background: getComputedStyle(el).backgroundColor, text: getComputedStyle(el).color }));
  const light = await colors();
  function contrast({ background, text }) {
    const luminance = color => {
      const channels = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => {
        const s = value / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
      });
      return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
    };
    const a = luminance(background), b = luminance(text);
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
  }
  assert(contrast(light) >= 4.5, 'Desktop text must remain legible');
  await page.evaluate(() => window.__zeusHostTest.setTheme('dark'));
  await page.waitForFunction(() => document.querySelector('[data-ds-dark-theme]'));
  assert(contrast(await colors()) >= 4.5, 'Desktop text must remain legible in a dark host');
  await page.screenshot({ path: join(root, 'zeus-dark.png') });
  await page.evaluate(() => window.__zeusHostTest.setTheme('light'));
  await page.waitForFunction(() => !document.querySelector('[data-ds-dark-theme]'));
  checks.push('Holographic desktop remains readable in both native host themes; primary text contrast exceeds 4.5:1');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await page.locator('.zeus-core').evaluate(el => getComputedStyle(el).animationName), 'none');
  assert.equal(await page.locator('.zeus-launchpad').evaluate(el => getComputedStyle(el).animationName), 'none');
  const metis = page.getByRole('button', { name: '打开 METIS', exact: true });
  await metis.focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-zeus-panel')), 'ares-workbench');
  assert(await page.locator('[data-zeus-panel="ares-workbench"]').evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'));
  await page.keyboard.press('Enter');
  await page.locator('[data-test-target="ares-workbench"]').waitFor();
  assert.equal((await read()).active, 'ares-workbench');
  await zeus.click();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  checks.push('Reduced-motion setting disables decorative animation; Tab navigation has visible focus and Enter opens the selected native panel');
  for (const [id, name] of rows) {
    await page.getByRole('button', { name: '打开 ' + name, exact: true }).click();
    await page.locator(`[data-test-target="${id}"]`).waitFor();
    assert.equal((await read()).active, id);
    await zeus.click();
    await page.locator('.zeus-card').first().waitFor();
  }
  checks.push('Each of the six cards selects the correct native main panel and returns via Zeus (explicit navigation fixtures, not business E2E)');

  await page.evaluate(() => window.__zeusHostTest.remove('mercury'));
  const mercury = page.locator('[data-zeus-panel="mercury"]');
  await until(() => mercury.isDisabled(), 'Removed plugin must become unavailable');
  assert.equal(await page.locator('.zeus-status').innerText(), '5 / 6 入口就绪');
  await page.evaluate(() => window.__zeusHostTest.add('mercury'));
  await until(() => mercury.isEnabled(), 'Late/reloaded plugin must become available');
  assert.equal(await page.locator('.zeus-status').innerText(), '6 / 6 入口就绪');
  assert.equal(await page.getByRole('button', { name: 'Mercury', exact: true }).count(), 0);
  checks.push('Actual slot notifications update disabled/available cards after target removal and re-registration');

  await page.evaluate(() => window.__zeusHostTest.toggleSidebar());
  await page.setViewportSize({ width: 390, height: 844 });
  await until(async () => page.locator('.zeus-page').evaluate(el => el.clientWidth > 200 && el.scrollWidth <= el.clientWidth), 'Compact layout must not overflow horizontally');
  assert.equal(await page.locator('.zeus-grid').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length), 2);
  await page.screenshot({ path: join(root, 'zeus-compact.png') });
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.evaluate(() => window.__zeusHostTest.toggleSidebar());
  checks.push('Compact viewport uses two columns of app icons without horizontal overflow');

  await page.getByRole('button', { name: '打开 METIS', exact: true }).click();
  await page.evaluate(() => window.__zeusHostTest.disableZeus());
  await until(async () => (await zeus.count()) === 0, 'Zeus must unload');
  for (const [, name] of rows) assert(await page.getByRole('button', { name, exact: true }).isVisible());
  assert.equal((await read()).active, 'metis-academic');
  assert.equal(await page.locator('style[data-plugin="zeus"]').count(), 0);
  checks.push('Disposing the actual Cordis Zeus fiber restores six native entries, removes styles, and preserves the active business panel');

  await page.evaluate(async () => {
    window.__zeusHostTest.pin('mercury', false);
    window.__zeusHostTest.pin('unrelated', false);
    await window.__zeusHostTest.enableZeus();
  });
  await zeus.click();
  assert.equal(await page.locator('.zeus-card').count(), 6);
  await page.evaluate(() => window.__zeusHostTest.disableZeus());
  await until(async () => !(await read()).mainKeys.includes('zeus'), 'Zeus main panel must unregister');
  assert.equal((await read()).active, null);
  assert.deepEqual(new Set((await read()).unpinned), new Set(['mercury', 'unrelated']));
  checks.push('Re-enable/unload preserves pre-existing hidden states and safely clears selection when Zeus is active');
  assert.deepEqual(errors, [], 'Browser must not produce uncaught errors');
  assert.deepEqual(consoleErrors, [], 'Browser console must not report errors');
  writeFileSync(join(root, 'result.json'), JSON.stringify({ ok: true, sdk: sdkPath, checks, errors, consoleErrors, mappings }, null, 2));
  console.log(JSON.stringify({ ok: true, checks: checks.length, evidence: root }, null, 2));
} catch (error) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: join(root, 'failure.png') }).catch(() => {});
    writeFileSync(join(root, 'failure-dom.txt'), await page.locator('body').innerText().catch(() => 'Page not readable'));
  }
  writeFileSync(join(root, 'result.json'), JSON.stringify({ ok: false, error: String(error), checks, errors, consoleErrors, mappings }, null, 2));
  throw error;
} finally {
  await browser?.close();
  child.stdin.end('stop\n');
  const stopped = await Promise.race([exit, delay(10000).then(() => null)]);
  if (!stopped) { child.kill(); await exit; }
  await new Promise(done => log.end(done));
}
