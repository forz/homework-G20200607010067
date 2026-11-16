import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { resolve, dirname, extname, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.jsonl': 'application/x-ndjson; charset=utf-8' };
export function createTraceServer() {
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      let body;
      if (path === '/api/traces') {
        const traces = [{ name: 'demo.json', url: '/examples/demo.json', label: '修复登录接口的异常响应', source: 'demo' }];
        if ((await readdir(resolve(root, 'examples'))).includes('real-pi.json')) traces.push({ name: 'real-pi.json', url: '/examples/real-pi.json', label: 'Pi 读取项目并说明启动方式', source: 'pi' });
        const names = await readdir(resolve(root, 'output')).catch(() => []);
        for (const name of names.filter(name => /^[\w.-]+\.trace\.json$/.test(name)).sort()) {
          traces.push({ name, url: `/output/${name}`, label: name.replace(/\.trace\.json$/, ''), source: 'pi' });
        }
        body = JSON.stringify(traces);
        res.setHeader('Content-Type', mime['.json']);
      } else {
        let file;
        const allowed = new Set(['index.html', 'styles.css', 'app.js', 'trace.js']);
        if (path === '/') file = resolve(root, 'public/index.html');
        else if (allowed.has(path.slice(1))) file = resolve(root, 'public', path.slice(1));
        else if (/^\/examples\/(demo|real-pi)\.json$/.test(path)) file = resolve(root, 'examples', basename(path));
        else if (/^\/output\/[\w.-]+\.trace\.json$/.test(path)) file = resolve(root, 'output', basename(path));
        else { res.writeHead(404).end('未找到页面'); return; }
        body = await readFile(file);
        res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream');
      }
      res.writeHead(200);
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (error) { res.writeHead(error.code === 'ENOENT' ? 404 : 400).end('无法读取请求的文件'); }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT || 3000);
  const server = createTraceServer();
  server.on('error', error => { console.error(`启动失败：${error.message}`); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => console.log(`Pi 轨迹工作台：http://127.0.0.1:${server.address().port}`));
}
