import { spawn, type ChildProcess } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REQUIRED_DIST = ['dist/index.js', 'dist/index.d.ts', 'dist/index.d.ts.map']
const KILL_GRACE_MS = 1000

class SignalAbortError extends Error {
  readonly signal: NodeJS.Signals

  constructor(signal: NodeJS.Signals) {
    super(`Cancelled by ${signal}`)
    this.signal = signal
  }
}

interface Runner {
  run(command: string, args: readonly string[], cwd: string): Promise<void>
  cancel(signal: NodeJS.Signals): void
}

function signalProcess(child: ChildProcess, signal: NodeJS.Signals): void {
  const pid = child.pid
  if (pid === undefined) return
  try {
    // Detached children lead their own process group on POSIX; signal the whole tree first.
    process.kill(-pid, signal)
  } catch {
    try {
      child.kill(signal)
    } catch {
      // Child already exited.
    }
  }
}

async function waitForGroupExit(pid: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      process.kill(-pid, 0)
    } catch {
      return
    }
    await new Promise((done) => setTimeout(done, 10))
  }
}

function createRunner(): Runner {
  let active: ChildProcess | undefined
  let cancelled: NodeJS.Signals | undefined
  let killTimer: ReturnType<typeof setTimeout> | undefined

  const stopActive = (signal: NodeJS.Signals): void => {
    if (!active) return
    const child = active
    signalProcess(child, signal)
    if (killTimer) clearTimeout(killTimer)
    killTimer = setTimeout(() => signalProcess(child, 'SIGKILL'), KILL_GRACE_MS)
    killTimer.unref()
  }

  return {
    cancel(signal: NodeJS.Signals): void {
      if (cancelled) return
      cancelled = signal
      stopActive(signal)
    },
    run(command: string, args: readonly string[], cwd: string): Promise<void> {
      if (cancelled) return Promise.reject(new SignalAbortError(cancelled))
      return new Promise((resolveRun, rejectRun) => {
        const child = spawn(command, args, { cwd, stdio: 'inherit', detached: true })
        active = child
        const clear = (): void => {
          if (active === child) active = undefined
          if (killTimer) {
            clearTimeout(killTimer)
            killTimer = undefined
          }
        }
        child.once('error', (error) => {
          clear()
          rejectRun(cancelled ? new SignalAbortError(cancelled) : error)
        })
        child.once('close', (code, signal) => {
          clear()
          if (cancelled) {
            const abortSignal = cancelled
            // Reap any surviving process-group members (including paused workers) before scratch cleanup.
            signalProcess(child, 'SIGKILL')
            const pid = child.pid
            const settled = pid === undefined ? Promise.resolve() : waitForGroupExit(pid, 1000)
            void settled.then(() => rejectRun(new SignalAbortError(abortSignal)))
            return
          }
          if (code === 0) {
            resolveRun()
            return
          }
          const detail = code === null ? `signal ${String(signal)}` : String(code)
          rejectRun(new Error(`Command failed (${detail}): ${command} ${args.join(' ')}`))
        })
      })
    },
  }
}

function assertBuilt(): void {
  const missing = REQUIRED_DIST.filter((file) => !existsSync(join(REPO_ROOT, file)))
  if (missing.length === 0) return
  throw new Error(`Missing build artifacts (${missing.join(', ')}). Run "bun run build" first.`)
}

async function packOnce(runner: Runner, packDir: string): Promise<string> {
  mkdirSync(packDir, { recursive: true })
  // Pack the already-built dist/ without running lifecycle scripts so no second build runs.
  await runner.run('npm', ['pack', '--ignore-scripts', '--pack-destination', packDir], REPO_ROOT)
  const tarballs = readdirSync(packDir).filter((file) => file.endsWith('.tgz'))
  if (tarballs.length !== 1 || !tarballs[0]) {
    throw new Error(`Expected one .tgz in ${packDir}, found ${tarballs.length}.`)
  }
  return join(packDir, tarballs[0])
}

async function runConsumerSmoke(
  runner: Runner,
  consumerDir: string,
  tarball: string,
): Promise<void> {
  mkdirSync(consumerDir, { recursive: true })
  const manifest = {
    name: 'fast-ulid-consumer',
    private: true,
    type: 'module',
    dependencies: {
      'fast-ulid': `file:${tarball}`,
    },
  }
  writeFileSync(join(consumerDir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  await runner.run('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], consumerDir)
  copyFileSync(join(REPO_ROOT, 'scripts/test-node.ts'), join(consumerDir, 'test-node.ts'))
  await runner.run('node', ['--test', 'test-node.ts'], consumerDir)
}

async function main(): Promise<void> {
  assertBuilt()
  const scratch = mkdtempSync(join(tmpdir(), 'fast-ulid-verify-'))
  const runner = createRunner()
  const onSignal = (signal: NodeJS.Signals): void => runner.cancel(signal)
  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)

  try {
    const tarball = await packOnce(runner, join(scratch, 'pack'))
    const standardsBin = join(REPO_ROOT, 'node_modules/.bin/standards')
    await runner.run(standardsBin, ['publint', tarball], REPO_ROOT)
    await runConsumerSmoke(runner, join(scratch, 'consumer'), tarball)
  } catch (error) {
    if (error instanceof SignalAbortError) {
      process.exitCode = error.signal === 'SIGINT' ? 130 : 143
      return
    }
    throw error
  } finally {
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    rmSync(scratch, { recursive: true, force: true })
  }
}

await main()
