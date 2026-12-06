import { spawnSync } from 'node:child_process'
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

function runChecked(command: string, args: readonly string[], cwd: string): void {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`Command failed (${String(result.status)}): ${command} ${args.join(' ')}`)
  }
}

function assertBuilt(): void {
  const missing = REQUIRED_DIST.filter((file) => !existsSync(join(REPO_ROOT, file)))
  if (missing.length === 0) return
  throw new Error(`Missing build artifacts (${missing.join(', ')}). Run "bun run build" first.`)
}

function packOnce(packDir: string): string {
  mkdirSync(packDir, { recursive: true })
  // Pack the already-built dist/ without running lifecycle scripts so no second build runs.
  runChecked('npm', ['pack', '--ignore-scripts', '--pack-destination', packDir], REPO_ROOT)
  const tarballs = readdirSync(packDir).filter((file) => file.endsWith('.tgz'))
  if (tarballs.length !== 1 || !tarballs[0]) {
    throw new Error(`Expected one .tgz in ${packDir}, found ${tarballs.length}.`)
  }
  return join(packDir, tarballs[0])
}

function runConsumerSmoke(consumerDir: string, tarball: string): void {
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
  runChecked('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], consumerDir)
  copyFileSync(join(REPO_ROOT, 'scripts/test-node.ts'), join(consumerDir, 'test-node.ts'))
  runChecked('node', ['--test', 'test-node.ts'], consumerDir)
}

function main(): void {
  assertBuilt()
  const scratch = mkdtempSync(join(tmpdir(), 'fast-ulid-verify-'))
  const cleanup = (): void => rmSync(scratch, { recursive: true, force: true })
  const onSignal = (signal: NodeJS.Signals): void => {
    cleanup()
    process.exit(signal === 'SIGINT' ? 130 : 143)
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  try {
    const tarball = packOnce(join(scratch, 'pack'))
    const standardsBin = join(REPO_ROOT, 'node_modules/.bin/standards')
    runChecked(standardsBin, ['publint', tarball], REPO_ROOT)
    runConsumerSmoke(join(scratch, 'consumer'), tarball)
  } finally {
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    cleanup()
  }
}

main()
