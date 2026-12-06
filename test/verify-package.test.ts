import { afterEach, describe, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const created: string[] = []

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function killQuietly(pid: number | undefined): void {
  if (pid === undefined || !isAlive(pid)) return
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    // Already exited.
  }
}

function readNonEmpty(path: string): string | undefined {
  if (!existsSync(path)) return undefined
  const text = readFileSync(path, 'utf8').trim()
  return text === '' ? undefined : text
}

async function waitForFile(path: string, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const text = readNonEmpty(path)
    if (text !== undefined) return text
    await Bun.sleep(25)
  }
  throw new Error(`Timed out waiting for ${path}`)
}

function createFakeRepo(root: string): string {
  mkdirSync(join(root, 'dist'), { recursive: true })
  mkdirSync(join(root, 'scripts'), { recursive: true })
  writeFileSync(join(root, 'dist/index.js'), 'export {}\n')
  writeFileSync(join(root, 'dist/index.d.ts'), 'export {}\n')
  writeFileSync(join(root, 'dist/index.d.ts.map'), '{}\n')
  const script = join(root, 'scripts/verify-package.ts')
  copyFileSync(join(REPO_ROOT, 'scripts/verify-package.ts'), script)
  return script
}

function createStubNpm(binDir: string, pidFile: string, laterMarker: string): void {
  mkdirSync(binDir, { recursive: true })
  const stub = join(binDir, 'npm')
  writeFileSync(
    stub,
    `#!/usr/bin/env bash
set -euo pipefail
if [ "$1" = "pack" ]; then
  echo "$$" > ${JSON.stringify(pidFile)}
  exec sleep 30
fi
echo "$*" >> ${JSON.stringify(laterMarker)}
exit 0
`,
  )
  chmodSync(stub, 0o755)
}

describe('verify-package signal cancellation', () => {
  test('SIGTERM stops pending npm pack, skips later steps, and removes scratch', async () => {
    const work = mkdtempSync(join(tmpdir(), 'fast-ulid-cancel-test-'))
    created.push(work)
    const fakeRepo = join(work, 'repo')
    const isolatedTmp = join(work, 'tmp')
    const binDir = join(work, 'bin')
    const pidFile = join(work, 'pack.pid')
    const laterMarker = join(work, 'later.log')
    mkdirSync(isolatedTmp, { recursive: true })
    const script = createFakeRepo(fakeRepo)
    createStubNpm(binDir, pidFile, laterMarker)

    const child = spawn('node', [script], {
      cwd: fakeRepo,
      env: {
        ...process.env,
        PATH: `${binDir}${delimiter}${process.env.PATH ?? ''}`,
        TMPDIR: isolatedTmp,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    const exited = new Promise<number | null>((resolveExit) => {
      child.once('close', (code) => resolveExit(code))
    })

    let packPid: number | undefined
    try {
      packPid = Number(await waitForFile(pidFile, 5000))
      expect(Number.isSafeInteger(packPid)).toBe(true)

      child.kill('SIGTERM')
      const exitCode = await Promise.race([
        exited,
        Bun.sleep(5000).then(() => {
          child.kill('SIGKILL')
          throw new Error('verify-package did not exit after SIGTERM')
        }),
      ])

      expect(exitCode).toBe(143)
      expect(isAlive(packPid)).toBe(false)
      expect(existsSync(laterMarker)).toBe(false)
      expect(
        readdirSync(isolatedTmp).filter((name) => name.startsWith('fast-ulid-verify-')),
      ).toEqual([])
    } finally {
      killQuietly(packPid)
    }
  }, 15_000)
})
