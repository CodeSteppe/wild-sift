import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  existsSync: vi.fn(),
  mkdirSync: vi.fn(),
  spawnSync: vi.fn(),
}))

vi.mock('node:fs', () => ({ existsSync: mocks.existsSync, mkdirSync: mocks.mkdirSync }))
vi.mock('node:child_process', () => ({ spawnSync: mocks.spawnSync }))

const pythonDir = path.resolve('/python')
const python = path.join(pythonDir, 'python.exe')
const systemDir = path.resolve('/windows/System32')
const runtimeNames = ['msvcp140.dll', 'vcruntime140_threads.dll']

describe('Windows detector runtime packaging', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    vi.stubEnv('PYTHON', python)
    vi.stubEnv('SystemRoot', path.dirname(systemDir))
    mocks.spawnSync.mockImplementation((_command, args: string[]) => {
      if (args[0] === '-c') {
        return { status: 0, stdout: JSON.stringify({ executable: python, prefix: pythonDir, basePrefix: pythonDir }) }
      }
      return { status: 0 }
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('uses System32 as a fallback and bundles each DLL in both locations', async () => {
    mocks.existsSync.mockImplementation((file: string) =>
      file.endsWith('.pt') || file === python || runtimeNames.some((name) => file === path.join(systemDir, name)),
    )

    await import('../../scripts/build-electron-backend.mjs')

    const args = mocks.spawnSync.mock.calls.at(-1)?.[1] as string[]
    for (const name of runtimeNames) {
      const dll = path.join(systemDir, name)
      expect(args).toContain(`${dll};.`)
      expect(args).toContain(`${dll};torch/lib`)
    }
    expect(args.filter((arg) => arg === '--add-binary')).toHaveLength(4)
  })

  it('prefers interpreter DLLs over System32', async () => {
    mocks.existsSync.mockImplementation((file: string) =>
      file.endsWith('.pt') || file === python
      || runtimeNames.some((name) => file === path.join(pythonDir, name) || file === path.join(systemDir, name)),
    )

    await import('../../scripts/build-electron-backend.mjs')

    const args = mocks.spawnSync.mock.calls.at(-1)?.[1] as string[]
    for (const name of runtimeNames) {
      expect(args).toContain(`${path.join(pythonDir, name)};.`)
      expect(args).not.toContain(`${path.join(systemDir, name)};.`)
    }
  })

  it('reports the checked System32 path when a runtime DLL is missing', async () => {
    mocks.existsSync.mockImplementation((file: string) =>
      file.endsWith('.pt') || file === python || file === path.join(systemDir, runtimeNames[0]),
    )

    await expect(import('../../scripts/build-electron-backend.mjs')).rejects.toThrow(
      path.join(systemDir, runtimeNames[1]),
    )
    expect(mocks.spawnSync).toHaveBeenCalledTimes(2)
  })
})
