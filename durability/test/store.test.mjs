import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { readMarker, writeMarker } from '../store.mjs';

test('SQLite stores one committed marker that a new connection can read', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'inspection-sqlite-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'marker.sqlite');
  await writeMarker(path, 'FS-041');
  await writeMarker(path, 'FS-042');
  assert.ok(existsSync(path), 'saving a marker must create the SQLite file');
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.deepEqual(db.prepare('SELECT value FROM main.markers').all().map(row => row.value), ['FS-042']);
  } finally {
    db.close();
  }
  assert.equal(await readMarker(path), 'FS-042');
});
