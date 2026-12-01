// A fake LLM gateway for tests (127.0.0.1, no network). It runs in its OWN process because the tests call the installer with spawnSync.
//   node fake-gateway.mjs <anthropic|openai> <log-file>      env: FAKE_MODELS (JSON array of ids), FAKE_TOKEN (the credential it expects)
// GET /v1/models answers in the Anthropic format { data: [{ id, display_name }] } or the OpenAI format { data: [{ id }] } after checking
// x-api-key or Authorization: Bearer. The log only records WHETHER a credential arrived and was right - never its value.
import http from 'node:http';
import { appendFileSync } from 'node:fs';

const [format = 'anthropic', logFile] = process.argv.slice(2);
const models = JSON.parse(process.env.FAKE_MODELS || '[]'); const token = process.env.FAKE_TOKEN || '';
const server = http.createServer((req, res) => {
  const key = req.headers['x-api-key']; const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const auth = !key && !bearer ? 'missing' : (key === token || bearer === token ? 'ok' : 'bad');
  if (logFile) appendFileSync(logFile, JSON.stringify({ method: req.method, url: req.url.split('?')[0], auth, viaKey: !!key, viaBearer: !!req.headers.authorization }) + '\n');
  if (req.url.split('?')[0] !== '/v1/models') { res.writeHead(404); res.end('{}'); return; }
  if (auth !== 'ok') { res.writeHead(401, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'unauthorized' } })); return; }
  if (process.env.FAKE_BIG) { // > 2 MB: with a content-length header, or chunked without one
    const pad = JSON.stringify({ data: Array.from({ length: 70000 }, (_, i) => ({ id: 'model-' + i + '-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' })) });
    if (process.env.FAKE_BIG === 'chunked') { res.writeHead(200, { 'content-type': 'application/json' }); for (let i = 0; i < pad.length; i += 65536) res.write(pad.slice(i, i + 65536)); res.end(); return; }
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(pad) }); res.end(pad); return;
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(format === 'openai' ? { object: 'list', data: models.map((id) => ({ id, object: 'model' })) } : { data: models.map((id) => ({ type: 'model', id, display_name: id.toUpperCase() })), has_more: false }));
});
server.listen(0, '127.0.0.1', () => { console.log('PORT ' + server.address().port); });
