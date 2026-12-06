import { afterEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const VALID_ULID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
const created: string[] = []

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function createStubExecutable(path: string, body: string): void {
  writeFileSync(path, body)
  chmodSync(path, 0o755)
}

function runVerifyRuntimesWithStubBrowser(
  scriptSource: string,
  renderedOut: string,
): { status: number | null; stdout: string; stderr: string } {
  const work = mkdtempSync(join(tmpdir(), 'fast-ulid-runtimes-test-'))
  created.push(work)
  const fakeRepo = join(work, 'repo')
  const binDir = join(work, 'bin')
  mkdirSync(join(fakeRepo, 'dist'), { recursive: true })
  mkdirSync(join(fakeRepo, 'scripts'), { recursive: true })
  mkdirSync(binDir, { recursive: true })

  writeFileSync(join(fakeRepo, 'dist/index.js'), 'export {}\n')
  const scriptCopy = join(fakeRepo, 'scripts/verify-runtimes.ts')
  copyFileSync(scriptSource, scriptCopy)

  createStubExecutable(join(binDir, 'deno'), '#!/usr/bin/env bash\necho "deno-ok 4"\nexit 0\n')
  createStubExecutable(
    join(binDir, 'chromium'),
    `#!/usr/bin/env node
const url = process.argv[process.argv.length - 1]
const html = await fetch(url).then((r) => r.text())
const dom = html.replace(
  '<pre id="out">pending</pre>',
  '<pre id="out">' + ${JSON.stringify(renderedOut)} + '</pre>',
)
process.stdout.write(dom)
`,
  )

  const res = spawnSync('node', [scriptCopy, '--require-all'], {
    cwd: fakeRepo,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${binDir}${delimiter}${process.env.PATH ?? ''}`,
    },
  })
  return { status: res.status, stdout: res.stdout, stderr: res.stderr }
}

describe('verify-runtimes browser DOM check', () => {
  const scriptPath = join(REPO_ROOT, 'scripts/verify-runtimes.ts')

  test('fails when <pre id="out"> renders BROWSER_FAIL even though inline <script> contains BROWSER_OK:', () => {
    const res = runVerifyRuntimesWithStubBrowser(
      scriptPath,
      'BROWSER_FAIL:Error: invalid id: invalid',
    )
    expect(res.status).not.toBe(0)
    expect(res.stderr).toContain('BROWSER_FAIL:Error: invalid id: invalid')
  })

  test('fails when <pre id="out"> stays pending (e.g. module import failure)', () => {
    const res = runVerifyRuntimesWithStubBrowser(scriptPath, 'pending')
    expect(res.status).not.toBe(0)
    expect(res.stderr).toContain('rendered="pending"')
  })

  test('passes when <pre id="out"> renders BROWSER_OK with four valid ULIDs', () => {
    const payload = `BROWSER_OK:${VALID_ULID},${VALID_ULID},${VALID_ULID},${VALID_ULID}`
    const res = runVerifyRuntimesWithStubBrowser(scriptPath, payload)
    expect(res.status).toBe(0)
    expect(res.stdout).toContain('ok    chromium: BROWSER_OK')
  })
})
