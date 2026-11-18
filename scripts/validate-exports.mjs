import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pythonName = process.platform === 'win32' ? 'python.exe' : 'python'
const pythonDirectory = process.platform === 'win32' ? 'Scripts' : 'bin'
const candidates = process.env.PYTHON
  ? [process.env.PYTHON]
  : [
      path.join(root, '.venv-test', pythonDirectory, pythonName),
      path.join(root, '.venv-desktop', pythonDirectory, pythonName),
      process.platform === 'win32' ? 'python' : 'python3',
    ]

const python = candidates.find((candidate) => {
  if (candidate.includes(path.sep) && !existsSync(candidate)) return false
  return spawnSync(candidate, ['-c', 'import frictionless, openpyxl'], {
    cwd: root,
    stdio: 'ignore',
  }).status === 0
})
if (!python) {
  throw new Error(
    'Export validation requires frictionless and openpyxl. Install backend/requirements-test.txt '
    + 'in .venv-test or set PYTHON to that interpreter.',
  )
}

const result = spawnSync(python, [
  path.join(root, 'tests', 'validate_exports.py'),
  path.join(root, 'test-results'),
], { cwd: root, stdio: 'inherit' })
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status ?? 1)
