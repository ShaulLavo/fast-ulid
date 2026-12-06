import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DIST_ENTRY = join(REPO_ROOT, 'dist/index.js')
const BROWSER_OK_RE = /^BROWSER_OK:[0-7][0-9A-HJKMNP-TV-Z]{25}(?:,[0-7][0-9A-HJKMNP-TV-Z]{25}){3}$/

function readRenderedBrowserResult(dom: string): string | null {
  const withoutScripts = dom.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  const match = /<pre\b[^>]*\bid=["']out["'][^>]*>([\s\S]*?)<\/pre>/i.exec(withoutScripts)
  return match ? match[1]!.trim() : null
}

function execAsync(
  command: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
    }, timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      rejectRun(error)
    })
    child.on('close', (status) => {
      clearTimeout(timer)
      resolveRun({ status, stdout, stderr })
    })
  })
}
function findExecutable(candidates: readonly string[]): string | null {
  for (const candidate of candidates) {
    const res = spawnSync('which', [candidate], { encoding: 'utf8' })
    if (res.status === 0) return res.stdout.trim()
  }
  return null
}

function runDenoCheck(denoBin: string): void {
  const entryUrl = pathToFileURL(DIST_ENTRY).href
  const script = `
    import { ulid, createUlid, timestamp } from ${JSON.stringify(entryUrl)};
    const re = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
    const ids = [ulid(), ulid({ monotonic: true }), createUlid()(), createUlid({ monotonic: true })()];
    for (const id of ids) {
      if (!re.test(id)) throw new Error('invalid id: ' + id);
      if (timestamp(id) <= 0) throw new Error('invalid ts: ' + id);
    }
    const gen = createUlid({ monotonic: true });
    let prev = gen();
    for (let i = 0; i < 500; i++) {
      const next = gen();
      if (!(next > prev)) throw new Error('non-monotonic');
      prev = next;
    }
    const origNow = Date.now;
    Date.now = () => Number.NaN;
    let threw = false;
    try { gen(); } catch (e) { threw = e instanceof RangeError; } finally { Date.now = origNow; }
    if (!threw) throw new Error('expected RangeError on NaN clock');
    console.log('deno-ok', ids.length);
  `
  const res = spawnSync(denoBin, ['eval', '--ext=js', script], { encoding: 'utf8' })
  if (res.status !== 0 || !res.stdout.includes('deno-ok')) {
    throw new Error(`Deno verification failed:\n${res.stdout}\n${res.stderr}`)
  }
  console.log(`ok    deno: ${res.stdout.trim()}`)
}

async function runBrowserCheck(chromiumBin: string): Promise<void> {
  const distJs = readFileSync(DIST_ENTRY, 'utf8')
  const html = `<!doctype html>
<meta charset="utf-8">
<pre id="out">pending</pre>
<script type="module">
  import { ulid, createUlid, timestamp } from '/dist/index.js';
  const out = document.getElementById('out');
  try {
    const re = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
    const ids = [ulid(), ulid({ monotonic: true }), createUlid()(), createUlid({ monotonic: true })()];
    for (const id of ids) {
      if (!re.test(id)) throw new Error('invalid id: ' + id);
      if (timestamp(id) <= 0) throw new Error('invalid ts');
    }
    const gen = createUlid({ monotonic: true });
    let prev = gen();
    for (let i = 0; i < 500; i++) {
      const next = gen();
      if (!(next > prev)) throw new Error('non-monotonic');
      prev = next;
    }
    const origNow = Date.now;
    Date.now = () => -1;
    let threw = false;
    try { gen(); } catch (e) { threw = e instanceof RangeError; } finally { Date.now = origNow; }
    if (!threw) throw new Error('expected RangeError on negative clock');
    out.textContent = 'BROWSER_OK:' + ids.join(',');
  } catch (err) {
    out.textContent = 'BROWSER_FAIL:' + String(err);
  }
</script>`

  const server = createServer((req, res) => {
    if (req.url === '/dist/index.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
      res.end(distJs)
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(html)
  })

  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  try {
    const { port } = server.address() as AddressInfo
    const url = `http://127.0.0.1:${port}/`
    const res = await execAsync(
      chromiumBin,
      ['--headless=new', '--disable-gpu', '--no-sandbox', '--dump-dom', url],
      20_000,
    )
    const rendered = readRenderedBrowserResult(res.stdout)
    if (
      res.status !== 0 ||
      rendered === null ||
      rendered.includes('BROWSER_FAIL') ||
      !BROWSER_OK_RE.test(rendered)
    ) {
      throw new Error(
        `Chromium verification failed (rendered=${JSON.stringify(rendered)}):\n${res.stdout}\n${res.stderr}`,
      )
    }
    console.log('ok    chromium: BROWSER_OK (ESM module + Web Crypto + monotonic + clock guard)')
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()))
  }
}

async function main(): Promise<void> {
  if (!existsSync(DIST_ENTRY)) {
    throw new Error('Missing dist/index.js. Run "bun run build" first.')
  }
  const strict = process.argv.includes('--require-all')

  const denoBin = findExecutable(['deno'])
  if (denoBin) {
    runDenoCheck(denoBin)
  } else if (strict) {
    throw new Error('deno not found on PATH')
  } else {
    console.log('skip  deno: not installed')
  }

  const chromiumBin = findExecutable(['chromium', 'chromium-browser', 'google-chrome'])
  if (chromiumBin) {
    await runBrowserCheck(chromiumBin)
  } else if (strict) {
    throw new Error('chromium/google-chrome not found on PATH')
  } else {
    console.log('skip  chromium: not installed')
  }
}

await main()
