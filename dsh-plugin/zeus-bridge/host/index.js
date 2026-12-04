/* Zeus bridge host half: stores the panel registry reported by the client half
   so the ZEUS shell can read the real runtime registration over HTTP.
   State is per host process; no business logic lives here. */

let latest = { reportedAt: null, panels: [] };

function sendJson(response, status, body) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(payload);
}

function readBody(request, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('payload too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

export function apply(ctx) {
  ctx.inject(['webServer'], hostScope => {
    try {
      const off = hostScope.webServer.register({
        kind: 'exact',
        path: '/zeus-bridge/api/panels',
        handler: async (request, response) => {
          if (request.method === 'POST') {
            try {
              const raw = await readBody(request);
              const parsed = JSON.parse(raw || '{}');
              const panels = Array.isArray(parsed.panels) ? parsed.panels : [];
              latest = {
                reportedAt: new Date().toISOString(),
                // 只保留外壳需要的展示字段；未知来源一律原样透传，不做加工。
                panels: panels
                  .filter(item => item && typeof item.key === 'string')
                  .slice(0, 500)
                  .map(item => ({
                    key: String(item.key),
                    label: typeof item.label === 'string' ? item.label : null,
                    order: Number.isFinite(item.order) ? item.order : null,
                    source: typeof item.source === 'string' ? item.source : 'client',
                  })),
              };
              sendJson(response, 200, { ok: true, count: latest.panels.length });
            } catch (error) {
              sendJson(response, 400, { ok: false, error: String(error?.message || error) });
            }
            return;
          }
          if (request.method === 'GET') {
            sendJson(response, 200, { ok: true, ...latest });
            return;
          }
          sendJson(response, 405, { ok: false, error: 'Method not allowed' });
        },
      });
      if (typeof off === 'function') hostScope.effect(() => off, 'zeus-bridge: /zeus-bridge/api/panels');
    } catch (error) {
      console.warn('[zeus-bridge] route failed to register:', String(error?.message || error));
    }
  });
}
