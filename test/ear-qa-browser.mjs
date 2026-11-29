import assert from 'node:assert/strict';
import { Socket } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startStatusPage } from './ear-qa-browser/application/app.mjs';

assert.equal(process.env.EMERY_QA_CDP_WRITE_FD, '3');
assert.equal(process.env.EMERY_QA_CDP_READ_FD, '4');

const commands = new Socket({ fd: 3, readable: false, writable: true });
const replies = new Socket({ fd: 4, readable: true, writable: false }).setEncoding('utf8');
const pending = new Map();
let sequence = 0;
let buffer = '';
function stop(error) {
  for (const { reject } of pending.values()) reject(error);
  pending.clear();
}
commands.on('error', stop);
replies.on('error', stop);
replies.on('end', () => stop(new Error('Chromium closed its DevTools pipe')));
replies.on('data', chunk => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf('\0')) !== -1) {
    const message = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    const waiter = pending.get(message.id);
    if (!waiter) continue;
    pending.delete(message.id);
    if (message.error) waiter.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
    else waiter.resolve(message.result);
  }
});

let tab;
function call(method, params = {}, sessionId = tab) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('Chromium command timed out: ' + method));
    }, 4000);
    pending.set(id, {
      resolve(value) { clearTimeout(timer); resolve(value); },
      reject(error) { clearTimeout(timer); reject(error); }
    });
    commands.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}

async function state(previous) {
  const deadline = performance.now() + 5000;
  do {
    try {
      const { result, exceptionDetails } = await call('Runtime.evaluate', {
        expression: `document.readyState === 'complete' && performance.timeOrigin !== ${JSON.stringify(previous)}
          && document.querySelector('#last-marker') && ({
            text: document.querySelector('#last-marker').textContent,
            visible: document.querySelector('#last-marker').getBoundingClientRect().height > 0,
            documentId: performance.timeOrigin
          })`,
        returnByValue: true
      });
      if (exceptionDetails) throw new Error('Chromium could not read the marker page');
      if (result.value) return result.value;
    } catch (error) {
      if (error.code !== -32000 || !/execution context|navigated/i.test(error.message)) throw error;
    }
    await delay(30);
  } while (performance.now() < deadline);
  throw new Error('The next marker page did not load');
}

const directory = await mkdtemp(join(tmpdir(), 'qa-marker-'));
const markerPath = join(directory, 'marker');
const marker = 'FS-042';
let app;
try {
  app = await startStatusPage({ markerPath });
  const { product } = await call('Browser.getVersion');
  const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
  ({ sessionId: tab } = await call('Target.attachToTarget', { targetId, flatten: true }));
  const { errorText } = await call('Page.navigate', { url: app.origin });
  assert.equal(errorText, undefined);
  const initial = await state(null);
  assert.equal(initial.text, 'No inspection recorded');
  assert.equal(initial.visible, true);
  const { nodes } = await call('Accessibility.getFullAXTree');
  assert.ok(nodes.some(node => !node.ignored && node.role?.value === 'status' &&
    node.name?.value === 'Last inspection marker'), 'the last marker must have an accessible status label');

  await call('Runtime.evaluate', {
    expression: `document.querySelector('#marker').value = ${JSON.stringify(marker)};
      setTimeout(() => document.querySelector('form').requestSubmit(), 0);`
  });
  const saved = await state(initial.documentId);
  assert.equal(saved.text, marker);
  assert.equal(saved.visible, true);
  await call('Page.reload', { ignoreCache: true });
  const reloaded = await state(saved.documentId);
  assert.equal(reloaded.text, marker);
  assert.equal(reloaded.visible, true);

  const port = Number(new URL(app.origin).port);
  await app.close();
  app = undefined;
  app = await startStatusPage({ markerPath, port });
  await call('Page.reload', { ignoreCache: true });
  const restarted = await state(reloaded.documentId);
  assert.equal(restarted.text, marker, 'the browser must show the saved marker after the application restarts');
  assert.equal(restarted.visible, true);
  console.log(`${product}: saved marker remained visible after reload and application restart.`);
} finally {
  commands.destroy();
  replies.destroy();
  try { await app?.close(); } finally { await rm(directory, { recursive: true, force: true }); }
}
