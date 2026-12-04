/* 第七模式宿主半：注册一个可从 ZEUS 调用的真实技能与回显路由，
   使该模式不只是入口卡片，而有可执行能力。 */
let calls = 0;
function sendJson(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

export function apply(ctx) {
  ctx.inject(['skills'], scope => {
    try {
      const off = scope.skills.register({
        name: 'seventh-mode-echo',
        description: '第七模式样例技能：把输入文本加序号回显',
        whenToUse: '当用户要求测试第七模式能力时',
        invocation: { modelInvocable: true, userInvocable: true },
        provider: 'zeus-seventh-mode',
        source: 'plugin:zeus-seventh-mode',
        content:
          '把用户提供的文本编号为「第七模式-<n>」后原样返回，n 为本次会话内累计次数。',
        path: undefined,
      });
      if (typeof off === 'function') scope.effect(() => off, 'zeus-seventh-mode: skill');
    } catch (error) {
      console.warn('[zeus-seventh-mode] skill register failed:', String(error?.message || error));
    }
  });
  ctx.inject(['webServer'], hostScope => {
    try {
      const off = hostScope.webServer.register({
        kind: 'exact',
        path: '/zeus-seventh-mode/api/echo',
        handler: async (request, response) => {
          if (request.method !== 'POST') {
            sendJson(response, 405, { ok: false, error: 'Method not allowed' });
            return;
          }
          let input = '';
          request.on('data', chunk => {
            input += chunk;
            if (input.length > 65536) request.destroy();
          });
          request.on('end', () => {
            calls += 1;
            let text = '';
            try {
              text = String(JSON.parse(input || '{}').text ?? '');
            } catch {
              text = input;
            }
            sendJson(response, 200, { ok: true, tag: `第七模式-${calls}`, text });
          });
        },
      });
      if (typeof off === 'function') hostScope.effect(() => off, 'zeus-seventh-mode: route');
    } catch (error) {
      console.warn('[zeus-seventh-mode] route failed:', String(error?.message || error));
    }
  });
}
