import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('a saved inspection marker survives a new application process', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'field-station-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const markerPath = join(directory, 'marker');
  const app = new URL('../app.mjs', import.meta.url).href;
  const prefix = `import { openStatusSession } from ${JSON.stringify(app)};
const session = openStatusSession(process.argv[1]);`;
  const run = code => execFileSync(process.execPath, ['--input-type=module', '-e', prefix + '\n' + code, markerPath],
    { encoding: 'utf8', timeout: 5000 });
  assert.equal(run('process.stdout.write(JSON.stringify(await session.read()));'), 'null');
  assert.equal(run("await session.save('FS-042'); process.stdout.write(await session.read());"), 'FS-042');
  assert.equal(run('process.stdout.write(await session.read() ?? "");'), 'FS-042', 'the last marker must survive process restart');
  assert.equal(run("await session.save('FS-043'); process.stdout.write(await session.read());"), 'FS-043');
  assert.equal(run('process.stdout.write(await session.read() ?? "");'), 'FS-043', 'the newest marker replaces the prior value');
});
