// Local demonstration site. No credentials, remote resources or real orders.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
const form = readFileSync(new URL('./orders.html', import.meta.url));
export async function orders(port = 0) {
  const log = [];
  let broken = true;
  const server = createServer((req, res) => {
    const u = new URL(req.url, 'http://localhost');
    res.setHeader('Cache-Control', 'no-store');
    if (u.pathname === '/api/orders') {
      const record = Object.fromEntries(u.searchParams);
      log.push(record);
      const wrong = broken && record.order === '02' && record.theme === 'dark' && Number(record.width) < 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ status: wrong ? '待处理' : '已完成' }));
      return;
    }
    if (u.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (u.pathname !== '/orders') {
      res.writeHead(404);
      res.end();
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(form);
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  return {
    base,
    url: base + '/orders',
    log,
    fix() {
      broken = false;
    },
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
if (import.meta.main) {
  const demo = await orders(4178).catch((error) => {
    if (error.code !== 'EADDRINUSE') throw error;
    console.error('本机 4178 端口正在使用中。若已打开示例，请使用原终端。否则请先释放端口再重试。');
    process.exit(1);
  });
  console.log('本地订单查询', demo.url, '\n按回车修复订单 02 的小屏深色状态，Ctrl+C 结束。');
  process.stdin.setEncoding('utf8').on('data', function confirm(input) {
    if (!/[\n\r]/.test(input)) return;
    process.stdin.off('data', confirm);
    demo.fix();
    console.log('已修复，可按原执行行复测。');
  });
}
