'use strict';

// Matchstick 0.6.0's Graph CLI launcher only recognizes selected Linux releases.
// Run that same official, digest-checked binary inside a pinned compatible image
// for GitHub CI. The image pull and asset download are separate from the offline
// test process, which receives no deployment credentials or agent/network access.
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdtempSync, readFileSync, chmodSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { stripVTControlCharacters } = require('node:util');

const VERSION = '0.6.0';
const ASSET = 'https://github.com/LimeChain/matchstick/releases/download/0.6.0/binary-linux-22';
const SHA256 = 'e11131536716f2a6daaa242beb7c3f89784017ba2a73128fcf80027296e80c85';
const IMAGE = 'node:20-bookworm@sha256:cacf10e99285cbbc891452e31249c1b5ec3ba225f40028fae946b75aeaf1b66a';

function checkAsset(bytes) {
  if (createHash('sha256').update(bytes).digest('hex') !== SHA256) {
    throw new Error('Matchstick binary digest mismatch');
  }
}
function dockerArgs(cwd, binary, uid, gid) {
  return ['run', '--rm', '--network=none', '--user', uid + ':' + gid,
    '--env', 'HOME=/tmp', '--workdir', '/work',
    '--volume', cwd + ':/work', '--volume', binary + ':/matchstick:ro',
    IMAGE, '/matchstick'];
}
function assertTestResults(stdout, stderr, status) {
  if (status !== 0) throw new Error('Matchstick process failed (' + status + ')');
  const summary = stripVTControlCharacters(stdout + '\n' + stderr).match(/^All ([1-9]\d*) tests? passed!/m);
  if (!summary) throw new Error('Matchstick did not report a nonzero passing suite');
  return Number(summary[1]);
}
function run(command, args, options) {
  const r = spawnSync(command, args, options);
  if (r.error) throw r.error;
  return r;
}
function main(args = process.argv.slice(2)) {
  if (process.env.GITHUB_ACTIONS !== 'true') {
    const result = run('graph', ['test', '--version', VERSION, ...args], { stdio: 'inherit' });
    return result.status ?? 1;
  }
  if (process.platform !== 'linux' || process.arch !== 'x64' || args.length !== 0) {
    throw new Error('CI requires Linux x64 and the full unfiltered Matchstick suite');
  }
  const dir = mkdtempSync(join(tmpdir(), 'poa-matchstick-'));
  try {
    const file = join(dir, 'matchstick');
    const download = run('curl', ['--fail', '--silent', '--show-error', '--location',
      '--proto', '=https', '--proto-redir', '=https', '--retry', '2',
      '--max-time', '120', '--output', file, ASSET], { stdio: 'inherit' });
    if (download.status !== 0) throw new Error('Matchstick download failed');
    checkAsset(readFileSync(file));
    chmodSync(file, 0o700);
    const result = run('docker', dockerArgs(process.cwd(), file, process.getuid(), process.getgid()),
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 8 * 60 * 1000 });
    process.stdout.write(result.stdout || '');
    process.stderr.write(result.stderr || '');
    assertTestResults(result.stdout || '', result.stderr || '', result.status);
    return 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (require.main === module) {
  try { process.exitCode = main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { dockerArgs, assertTestResults, checkAsset };
