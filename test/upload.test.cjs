const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { CdnUploader, transformFile } = require('../dist');
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uploader-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return name => path.join(dir, name);
}
test('a single literal path never includes siblings or performs a destructive replace', async t => {
  const file = fixture(t);
  for (const name of ['a[0] #.bin', 'a0.bin']) fs.writeFileSync(file(name), name);
  const uploader = new CdnUploader({ prefix: 'assets' });
  uploader.uploadToGitHub = async (files, dir) => {
    assert.deepEqual(files, ['a[0] #.bin']);
    assert.equal(dir, path.dirname(file('a0.bin')));
    return 'test';
  };
  const result = await uploader.uploadDirectory(file('a[0] #.bin'));
  assert.match(result.urls[result.files[0]], /assets\/a%5B0%5D%20%23.bin$/);
  for (const options of [{ force: true }, { pattern: '*' }, { exclude: 'a' }]) {
    await assert.rejects(new CdnUploader(options).uploadDirectory(file('a0.bin')), /单文件/);
  }
});
test('directory glob and exclusion still work', async t => {
  const file = fixture(t);
  for (const name of ['ok.txt','omit.txt','other.js']) fs.writeFileSync(file(name), name);
  const uploader = new CdnUploader({ pattern: '*.txt', exclude: 'omit.txt' });
  uploader.uploadToGitHub = async () => 'test';
  assert.deepEqual((await uploader.uploadDirectory(file('.'))).files, ['ok.txt']);
});
test('CLI encrypt and decrypt work offline without a token and never overwrite', async t => {
  const f = fixture(t);
  fs.writeFileSync(f('key'), randomBytes(32));
  fs.writeFileSync(f('input'), randomBytes(512));
  const run = (mode, input, output) => execFileSync(process.execPath,
    [require.resolve('../dist'),mode,f(input),f(output),'--key-file',f('key')],
    { env: {}, stdio: 'pipe' });
  run('encrypt','input','a');
  run('encrypt','input','b');
  assert.notDeepEqual(fs.readFileSync(f('a')), fs.readFileSync(f('b')));
  run('decrypt','a','out');
  assert.deepEqual(fs.readFileSync(f('input')), fs.readFileSync(f('out')));
  assert.throws(() => run('decrypt','b','out'));
});
test('wrong key, corruption and truncation leave no plaintext', async t => {
  const f = fixture(t);
  fs.writeFileSync(f('key'), randomBytes(32));
  fs.writeFileSync(f('wrong'), randomBytes(32));
  fs.writeFileSync(f('in'), Buffer.alloc(0));
  await transformFile('encrypt',f('in'),f('enc'),f('key'));
  await assert.rejects(transformFile('decrypt',f('enc'),f('out'),f('wrong')));
  const bytes = fs.readFileSync(f('enc'));
  bytes[bytes.length-1] ^= 1;
  for (const data of [bytes,bytes.subarray(0,8)]) {
    fs.writeFileSync(f('bad'),data);
    await assert.rejects(transformFile('decrypt',f('bad'),f('out'),f('key')));
  }
  assert.equal(fs.existsSync(f('out')),false);
});
