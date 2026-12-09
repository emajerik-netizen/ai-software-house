// Log redaction (Extension 4, slice P1c, plan 3.4): patterns, PEM blocks, partial lines across chunk boundaries, argv.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactLog, redactLine, LogRedactor, redactArgv, redactNote } from '../ai-house/lib/redact.mjs';

const SECRETS = {
  aws: 'AKIAABCDEFGHIJKLMNOP', azureKey: 'AccountKey=abc123DEF456ghi789+/==', azureSas: 'SharedAccessSignature=sv=2020&sig=Zm9vYmFyYmF6', npm: 'npm_abcdefghijklmnopqrstuvwxyz0123456789', slack: 'xoxb-1234567890-abcdefghij',
  google: 'AIza' + 'SyA1234567890abcdefghijklmnopqrstuv', bearer: 'Authorization: Bearer abcdef0123456789.token', gradle: '-Pandroid.injected.signing.store.password=hunter2', flag: '--password hunter2', storePwd: 'storePassword=hunter2',
  keyPwd: 'keyPassword: hunter2', envKey: 'MY_API_KEY=abcd1234', envSecret: 'CLIENT_SECRET=abcd1234', envToken: 'GH_TOKEN=abcd1234', ghp: 'ghp_' + 'a'.repeat(30), sk: 'sk-' + 'b'.repeat(24), jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.abcdefghij', email: 'owner@example.com', conn: 'Server=tcp:db.example.net;User Id=x;Password=y;',
};
test('every pattern of the catalog is hidden; the surrounding text survives', () => {
  for (const [name, s] of Object.entries(SECRETS)) {
    const r = redactLine('before ' + s + ' after');
    assert.match(r, /\[hidden\]/, name);
    const secretCore = s.replace(/^.*?[=: ]\s*/, '');
    assert.ok(!r.includes(secretCore) || secretCore.length < 4, name + ' leaked: ' + r);
    assert.ok(r.startsWith('before'), name);
  }
  assert.equal(redactLine('BUILD SUCCESSFUL in 12s'), 'BUILD SUCCESSFUL in 12s', 'normal output is untouched');
  assert.equal(redactLine('Tests: 3 passed, 3 total'), 'Tests: 3 passed, 3 total');
});
test('a secret split at a chunk boundary is still hidden (line buffering)', () => {
  const secret = 'AKIAABCDEFGHIJKLMNOP';
  for (let cut = 1; cut < secret.length; cut++) {
    const r = new LogRedactor();
    const out = r.write('key is ' + secret.slice(0, cut)) + r.write(secret.slice(cut) + ' end\nnext line\n') + r.end();
    assert.ok(!out.includes(secret) && !out.includes(secret.slice(0, cut) + secret.slice(cut)), 'cut at ' + cut + ': ' + out);
    assert.match(out, /next line/);
  }
  const r2 = new LogRedactor(); const o2 = r2.write('password=hun') + r2.write('ter2\n') + r2.end();
  assert.ok(!o2.includes('hunter2'), o2);
});
test('a partial last line is held back until its newline and flushed by end()', () => {
  const r = new LogRedactor();
  assert.equal(r.write('abc'), ''); assert.equal(r.write('def\nghi'), 'abcdef\n'); assert.equal(r.end(), 'ghi');
});
test('PEM blocks are replaced as a whole, also when the chunks cut through them', () => {
  const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\nabcdefg\n-----END RSA PRIVATE KEY-----\n';
  const out = redactLog('start\n' + pem + 'finish\n');
  assert.ok(!out.includes('MIIEow') && !out.includes('abcdefg') && !out.includes('END RSA'), out);
  assert.match(out, /start\n\[hidden: key block\]\nfinish\n/);
  const r = new LogRedactor(); let o = '';
  for (const part of ['-----BEGIN PRIVATE KEY-----\nMIIE', 'xyz\nsecretsecret\n-----END PRIV', 'ATE KEY-----\nafter\n']) o += r.write(part);
  o += r.end();
  assert.ok(!o.includes('secretsecret') && !o.includes('MIIE'), o); assert.match(o, /after/);
  // an unterminated PEM block at the end of the stream stays hidden
  assert.ok(!redactLog('-----BEGIN PRIVATE KEY-----\nAAAA\nBBBB').includes('AAAA'));
});
test('CRLF output keeps its line endings; very long lines are cut and redacted, not buffered forever', () => {
  assert.equal(redactLog('a\r\nb\r\n'), 'a\r\nb\r\n');
  const r = new LogRedactor(); const out = r.write('x'.repeat(200 * 1024)) + r.end();
  assert.ok(out.length >= 200 * 1024);
});
test('argv and notes are redacted before they reach a record', () => {
  assert.deepEqual(redactArgv(['./gradlew', 'assembleRelease', '-Pandroid.injected.signing.store.password=hunter2']), ['./gradlew', 'assembleRelease', '[hidden]']);
  assert.deepEqual(redactArgv(['tool', '--password', 'hunter2', 'x']), ['tool', '--password', '[hidden]', 'x']);
  assert.ok(!redactNote('token=abc123 and mail a@example.com\nline').includes('abc123'));
});

// ---------------------------------------------------------------- fix cycle (S-F12 / CR-11)
test('S-F12 a multibyte character split across two byte chunks is decoded intact (StringDecoder), also next to a secret', () => {
  const r = new LogRedactor(); const b = Buffer.from('čaj é 日本 🙂 password=hunter2\n', 'utf8'); let out = '';
  for (let i = 0; i < b.length; i++) out += r.write(b.subarray(i, i + 1)); out += r.end();
  assert.equal(out, 'čaj é 日本 🙂 [hidden]\n'); assert.ok(!out.includes('�'));
  const r2 = new LogRedactor(); const e = Buffer.from('é'); assert.equal(r2.write(e.subarray(0, 1)) + r2.write(e.subarray(1)) + r2.end(), 'é');
});
test('S-F12 npm _authToken, Groovy storePassword "x", and quoted values with spaces are hidden', () => {
  assert.ok(!redactLine('//registry.npmjs.org/:_authToken=abcDEF123456').includes('abcDEF'));
  assert.ok(!redactLine('//registry.example.org/:_auth=dXNlcjpwYXNz').includes('dXNlcjpw'));
  for (const l of ['storePassword "my secret pass"', "keyPassword 'two words'", 'storePassword = "a b c"', 'keyPassword=hunter2']) { const r = redactLine('signingConfigs { ' + l + ' }'); assert.match(r, /\[hidden\]/, l); assert.ok(!/secret|two words|a b c|hunter2/.test(r), l + ' -> ' + r); }
  for (const l of ['password="my secret pass" next', "token='one two three' next", 'MY_API_KEY="k e y with spaces" next', '--password "a b c" next']) { const r = redactLine(l); assert.ok(!/secret|one two|k e y|a b c/.test(r), l + ' -> ' + r); assert.ok(r.endsWith('next'), r); }
  assert.equal(redactLine('the storePassword property is optional'), 'the storePassword property is optional', 'prose is not eaten');
  assert.match(redactLog('x'), /^x$/);
});
test('CR-11 the module says it is pattern-based (not a guarantee) - and the manual says so too', async () => {
  const { readFileSync } = await import('node:fs'); const src = readFileSync(new URL('../ai-house/lib/redact.mjs', import.meta.url), 'utf8'); assert.match(src, /Pattern-based/);
  const manual = readFileSync(new URL('../docs/MANUAL.md', import.meta.url), 'utf8'); assert.match(manual, /pattern-based/i);
});

test('SEC L2 JSON-style secret keys and java -D properties are hidden', () => {
  for (const l of ['{"password": "my secret pass", "user": "bob"}', '{"token":"abc123"}', '{"client_secret" : "s3cr3t"}', '{"MY_API_KEY":"k"}', '{"db_password": 12345}']) { const r = redactLine(l); assert.match(r, /\[hidden\]/, l); assert.ok(!/my secret|abc123|s3cr3t|":"k"|12345/.test(r), l + ' -> ' + r); }
  assert.ok(redactLine('{"user": "bob", "note": "ok"}') === '{"user": "bob", "note": "ok"}');
  for (const l of ['java -Dpassword=hunter2 -jar a.jar', 'gradle -Dorg.gradle.signing.key.password=hunter2 build', 'mvn -Dtoken="a b c" x']) { const r = redactLine(l); assert.ok(!/hunter2|a b c/.test(r), l + ' -> ' + r); assert.match(r, /\[hidden\]/); }
  assert.equal(redactLine('java -Dfile.encoding=UTF-8 -jar a.jar'), 'java -Dfile.encoding=UTF-8 -jar a.jar');
});
