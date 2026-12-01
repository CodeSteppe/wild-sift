import { existsSync, mkdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const modelRoot = path.join(root, 'backend', 'models')
const requiredModels = [
  path.join(
    modelRoot,
    'speciesnet',
    'models',
    'google',
    'speciesnet',
    'pyTorch',
    'v4.0.3a',
    '1',
    'always_crop_99710272_22x8_v12_epoch_00148.pt',
  ),
  path.join(
    modelRoot,
    'speciesnet',
    'models',
    'google',
    'speciesnet',
    'pyTorch',
    'v4.0.3a',
    '1',
    'https___github.com_agentmorris_MegaDetector_releases_download_v5.0_md_v5a.0.1.pt',
  ),
]
const missingModels = requiredModels.filter((modelPath) => !existsSync(modelPath))
if (missingModels.length) {
  throw new Error(
    `Bundled model files are missing:\n${missingModels.map((modelPath) => `- ${path.relative(root, modelPath)}`).join('\n')}\n`
    + 'Download the SpeciesNet models by following the local inference setup in README.md, then retry.',
  )
}

const pythonCandidates = process.env.PYTHON
  ? [process.env.PYTHON]
  : [
      path.join(root, '.venv-desktop', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'),
      path.join(root, '.venv-detector', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'),
      process.platform === 'win32' ? 'python' : 'python3',
    ]

const pythonCommand = pythonCandidates.find((candidate) => {
  if (candidate.includes(path.sep) && !existsSync(candidate)) return false
  return spawnSync(candidate, ['-m', 'PyInstaller', '--version'], { cwd: root, stdio: 'ignore' }).status === 0
})
if (!pythonCommand) {
  throw new Error(
    'PyInstaller is unavailable. Install backend/requirements-desktop.txt in Python 3.12, '
    + 'or set PYTHON to that environment\'s interpreter.',
  )
}

const pythonInfoResult = spawnSync(
  pythonCommand,
  [
    '-c',
    'import json, sys; print(json.dumps({"executable": sys.executable, "prefix": sys.prefix, "basePrefix": sys.base_prefix}))',
  ],
  { cwd: root, encoding: 'utf8' },
)
if (pythonInfoResult.error) throw pythonInfoResult.error
if (pythonInfoResult.status !== 0) {
  throw new Error(`Unable to inspect the selected Python interpreter: ${pythonInfoResult.stderr}`)
}

const pythonInfo = JSON.parse(pythonInfoResult.stdout)
if (
  typeof pythonInfo.executable !== 'string'
  || typeof pythonInfo.prefix !== 'string'
  || typeof pythonInfo.basePrefix !== 'string'
) {
  throw new Error('The selected Python interpreter returned incomplete environment paths.')
}

const python = path.resolve(pythonInfo.executable)

const distPath = path.join(root, 'electron-dist', 'detector')
const workPath = path.join(root, 'electron-dist', 'pyinstaller-work')
const specPath = path.join(root, 'electron-dist', 'pyinstaller-spec')
mkdirSync(distPath, { recursive: true })
mkdirSync(workPath, { recursive: true })
mkdirSync(specPath, { recursive: true })

const buildArgs = [
  '-m',
  'PyInstaller',
  '--noconfirm',
  '--clean',
  '--onedir',
  '--name',
  'WildSiftDetector',
  '--distpath',
  distPath,
  '--workpath',
  workPath,
  '--specpath',
  specPath,
  '--paths',
  root,
  '--hidden-import',
  'backend.speciesnet_adapter',
  '--collect-all',
  'speciesnet',
  '--collect-all',
  'torch',
  '--collect-all',
  'torchvision',
  '--collect-all',
  'onnx2torch',
  '--collect-all',
  'PIL',
  '--collect-all',
  'fastapi',
  '--collect-all',
  'uvicorn',
  '--collect-all',
  'kagglehub',
  '--copy-metadata',
  'cloudpathlib',
  '--copy-metadata',
  'kagglehub',
  '--copy-metadata',
  'onnx2torch',
  '--copy-metadata',
  'speciesnet',
  '--copy-metadata',
  'torch',
  '--copy-metadata',
  'torchvision',
  '--copy-metadata',
  'yolov5',
]

if (process.platform === 'win32') {
  const pythonDirectories = [...new Set([
    path.dirname(python),
    path.dirname(path.dirname(python)),
    pythonInfo.prefix,
    pythonInfo.basePrefix,
    path.join(pythonInfo.prefix, 'Scripts'),
    path.join(pythonInfo.prefix, 'DLLs'),
    path.join(pythonInfo.basePrefix, 'Scripts'),
    path.join(pythonInfo.basePrefix, 'DLLs'),
    ...(process.env.SystemRoot ? [path.join(process.env.SystemRoot, 'System32')] : []),
  ].map((directory) => path.resolve(root, directory)))]
  const runtimeNames = ['msvcp140.dll', 'vcruntime140_threads.dll']
  for (const runtimeName of runtimeNames) {
    const runtimeCandidates = pythonDirectories.map((directory) => path.join(directory, runtimeName))
    const runtimeDll = runtimeCandidates.find((candidate) => existsSync(candidate))
    if (!runtimeDll) {
      throw new Error(
        `Bundled Torch requires ${runtimeName}, but it was not found. Checked:\n`
        + runtimeCandidates.map((candidate) => `- ${candidate}`).join('\n'),
      )
    }
    buildArgs.push('--add-binary', `${runtimeDll};.`)
    buildArgs.push('--add-binary', `${runtimeDll};torch/lib`)
  }
}

buildArgs.push(path.join(root, 'backend', 'electron_detector.py'))

const result = spawnSync(python, buildArgs, { cwd: root, stdio: 'inherit' })

if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status ?? 1)
