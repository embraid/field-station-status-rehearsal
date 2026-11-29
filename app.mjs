import { createServer } from 'node:http';

const allowedMarker = /^[A-Z0-9][A-Z0-9-]{0,39}$/;

export function openStatusSession(_markerPath) {
  let current = null;
  return {
    async read() { return current; },
    async save(value) { current = value; }
  };
}

export async function startStatusPage({ markerPath, port = 0 }) {
  const markers = openStatusSession(markerPath);
  const server = createServer(async (request, response) => {
    try {
      if (request.url !== '/') return response.writeHead(404).end();
      if (request.method === 'POST') {
        const parts = [];
        let bytes = 0;
        for await (const part of request) {
          bytes += part.length;
          if (bytes > 512) return response.writeHead(413).end();
          parts.push(part);
        }
        const marker = new URLSearchParams(Buffer.concat(parts).toString('utf8')).get('marker');
        if (!allowedMarker.test(marker ?? '')) return response.writeHead(400).end('Invalid marker');
        await markers.save(marker);
        return response.writeHead(303, { location: '/' }).end();
      }
      if (request.method !== 'GET') return response.writeHead(405, { allow: 'GET, POST' }).end();

      const current = await markers.read();
      const displayed = allowedMarker.test(current ?? '') ? current : 'No inspection recorded';
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Field Station Status</title>
<main>
  <h1>Field Station Status</h1>
  <form method="post" action="/">
    <label for="marker">Inspection marker</label>
    <input id="marker" name="marker" maxlength="40" required>
    <button type="submit">Save marker</button>
  </form>
  <p id="last-marker-label">Last inspection marker</p>
  <output id="last-marker" aria-labelledby="last-marker-label">${displayed}</output>
</main>
</html>`);
    } catch {
      response.writeHead(500).end('Marker storage unavailable');
    }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    async close() {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  };
}
