import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const fromMiniflare = createRequire(require.resolve('miniflare'));

function packageFor(name) {
  let directory = dirname(fromMiniflare.resolve(name));
  while (true) {
    const path = join(directory, 'package.json');
    if (existsSync(path)) {
      const info = JSON.parse(readFileSync(path, 'utf8'));
      if (info.name === name) return info;
    }
    const parent = dirname(directory);
    assert.notEqual(parent, directory, `Cannot find package metadata for ${name}`);
    directory = parent;
  }
}

test('Miniflare resolves patched image, HTTP and WebSocket dependencies', () => {
  // Audit floors observed on 2026-12-02. This is not a replacement for npm audit.
  // Miniflare still pins ws 8.21.0. Remove its exact-parent override only when
  // the upstream pin satisfies this guard and the compatibility test below.
  for (const [name, minimum] of [
    ['sharp', [0, 35, 5]],
    ['undici', [7, 30, 1]],
    ['ws', [8, 23, 0]],
  ]) {
    const { version } = packageFor(name);
    assert.match(version, /^\d+\.\d+\.\d+$/);
    const actual = version.split('.').map(Number);
    const difference = actual.findIndex((value, index) => value !== minimum[index]);
    assert.ok(
      difference === -1 || actual[difference] > minimum[difference],
      `${name}@${version} must be at least ${minimum.join('.')}`,
    );
  }
});

test('Miniflare WebSocket dependency preserves compressed messages and automatic pong', { timeout: 5000 }, async (t) => {
  const { WebSocket, WebSocketServer } = fromMiniflare('ws');
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0, perMessageDeflate: true });
  let client;
  t.after(async () => {
    client?.terminate();
    for (const socket of server.clients) socket.terminate();
    await new Promise((resolve) => server.close(resolve));
  });
  server.on('connection', (socket) => {
    socket.on('message', (data) => socket.send(data, { binary: false, compress: true }));
  });
  await once(server, 'listening');
  client = new WebSocket(`ws://127.0.0.1:${server.address().port}`, { perMessageDeflate: true });
  await once(client, 'open');
  assert.equal(client.extensions, 'permessage-deflate');
  const message = once(client, 'message');
  client.send('trusted local compatibility fixture', { compress: true });
  assert.equal((await message)[0].toString(), 'trusted local compatibility fixture');
  const pong = once(client, 'pong');
  client.ping('compatibility');
  assert.equal((await pong)[0].toString(), 'compatibility');
});
