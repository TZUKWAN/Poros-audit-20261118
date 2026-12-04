import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';

if (!process.env.ZEUS_TEST_ROOT || !process.env.DSH_TEST_PACKAGE) throw new Error('Explicit isolated test directory and DSH SDK required');
const root = resolve(process.env.ZEUS_TEST_ROOT);
const plugin = resolve(dirname(fileURLToPath(import.meta.url)), '..');
process.env.DSH_HOME = join(root, 'dsh-home');
const profileDir = join(process.env.DSH_HOME, 'profiles/zeus-test');
const installed = join(profileDir, 'node_modules/zeus');
mkdirSync(installed, { recursive: true });
function copy(source, target) {
  if (statSync(source).isDirectory()) {
    mkdirSync(target, { recursive: true });
    for (const name of readdirSync(source)) copy(join(source, name), join(target, name));
  } else {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(source));
  }
}
const manifest = JSON.parse(readFileSync(join(plugin, 'package.json'), 'utf8'));
for (const file of ['package.json', ...manifest.files]) copy(join(plugin, file), join(installed, file));
const fixture = join(profileDir, 'node_modules/zeus-navigation-fixture');
mkdirSync(fixture, { recursive: true });
writeFileSync(join(fixture, 'package.json'), JSON.stringify({
  name: 'zeus-navigation-fixture', version: '0.0.0', type: 'module',
  exports: { '.': './index.js', './client': './client.js', './package.json': './package.json' },
  dsh: { bundle: { patch: './cordis.patch.yml' }, client: {
    platform: 'web', immediately: true, inject: ['zeus', '@deepseek-ai/dsh-client-ui-sidebar'], external: ['zeus'],
  } },
}));
writeFileSync(join(fixture, 'index.js'), 'export function apply() {}\n');
writeFileSync(join(fixture, 'cordis.patch.yml'), '- insert:\n  - id: zeus-navigation-fixture\n    name: zeus-navigation-fixture\n    config: {}\n');
copy(join(plugin, 'tests/fixture-client.js'), join(fixture, 'client.js'));
writeFileSync(join(profileDir, 'package.json'), JSON.stringify({
  name: 'zeus-isolated-test-profile', private: true,
  dependencies: { zeus: 'link:' + plugin.replaceAll('\\', '/'), 'zeus-navigation-fixture': 'link:' + fixture.replaceAll('\\', '/') },
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'zeus', 'zeus-navigation-fixture'] } },
}));
writeFileSync(join(profileDir, 'cordis.yml'), '[]\n');
writeFileSync(join(profileDir, 'cordis.patch.yml'), '[]\n');
const sdk = createRequire(process.env.DSH_TEST_PACKAGE);
const load = name => import(pathToFileURL(sdk.resolve(name)).href);
console.log('Loading installed DSH profile launcher');
const [{ loadProfileDirectory, loadLayeredEnv }, { runProfile }] = await Promise.all([
  load('@deepseek-ai/dsh-app-boot'), load('@deepseek-ai/dsh/profile-boot'),
]);
const installAnchor = sdk.resolve('@deepseek-ai/dsh/package.json');
const profile = loadProfileDirectory('dsh', profileDir, installAnchor);
console.log('Starting isolated Zeus profile');
const running = await runProfile({
  environment: loadLayeredEnv('dsh'), profile: 'zeus-test',
  resolvedProfile: { profile, installAnchor }, patchFiles: [],
  args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
});
try {
  const ctx = running.ctx;
  console.log('Isolated Zeus host ready on loopback');
  writeFileSync(join(root, 'host-ready.json'), JSON.stringify({ runId: process.env.ZEUS_TEST_RUN_ID, url: ctx.connection.authenticatedUrl('http://127.0.0.1:' + ctx.webServer.port + '/') }));
  for await (const _ of process.stdin) break;
} finally {
  await running.shutdown.shutdown(0);
}
