const { app, BrowserWindow, ipcMain, net, protocol } = require('electron')
const { spawn } = require('node:child_process')
const { createServer } = require('node:net')
const { appendFile, mkdir, readFile, stat } = require('node:fs/promises')
const { existsSync } = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const appScheme = 'wildsift'
const appOrigin = `${appScheme}://app`
const defaultDetectorUrl = 'http://127.0.0.1:8000'
const devServerUrl = 'http://127.0.0.1:5174/'

if (process.env.WILD_SIFT_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.WILD_SIFT_USER_DATA))
}

protocol.registerSchemesAsPrivileged([{
  scheme: appScheme,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
  },
}])

let mainWindow
let detectorProcess
let detectorUrl = defaultDetectorUrl
let detectorStatus = { state: 'loading', message: '正在启动本地推理服务…' }
let detectorHealthTimer

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  registerIpcHandlers()
  app.whenReady().then(async () => {
    await registerAppProtocol()
    try {
      await startDetector()
    } catch (error) {
      console.error('Unable to start the local detector.', error)
    }
    createWindow()
  }).catch((error) => {
    console.error('Unable to start Wild Sift.', error)
    app.quit()
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  app.on('before-quit', () => {
    if (detectorHealthTimer) clearTimeout(detectorHealthTimer)
    detectorProcess?.kill()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}

function registerIpcHandlers() {
  ipcMain.handle('wild-sift:read-image', async (_event, filePath) => {
    if (
      typeof filePath !== 'string'
      || !path.isAbsolute(filePath)
      || !/\.(?:jpe?g)$/i.test(filePath)
    ) {
      throw new Error('Only absolute JPG/JPEG file paths can be read.')
    }
    const fileInfo = await stat(filePath)
    if (!fileInfo.isFile()) throw new Error('The selected image is not a file.')
    return Uint8Array.from(await readFile(filePath))
  })

  ipcMain.handle('wild-sift:detector-url', () => detectorUrl)
  ipcMain.handle('wild-sift:detector-status', () => detectorStatus)
}

async function registerAppProtocol() {
  const rendererRoot = path.resolve(
    app.isPackaged ? path.join(app.getAppPath(), 'dist') : path.join(__dirname, '../dist'),
  )

  await protocol.handle(appScheme, (request) => {
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 })
    const requestUrl = new URL(request.url)
    const relativePath = decodeURIComponent(requestUrl.pathname).replace(/^\/+/, '') || 'index.html'
    const filePath = path.resolve(rendererRoot, relativePath)
    if (filePath !== rendererRoot && !filePath.startsWith(`${rendererRoot}${path.sep}`)) {
      return new Response('Not found', { status: 404 })
    }
    return net.fetch(pathToFileURL(filePath).toString())
  })
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 1000,
    minHeight: 720,
    backgroundColor: '#f5f7f3',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  mainWindow.once('ready-to-show', () => mainWindow.show())
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowedUrl = app.isPackaged
      ? `${appOrigin}/`
      : devServerUrl
    if (!url.startsWith(allowedUrl)) event.preventDefault()
  })

  const pageUrl = app.isPackaged ? `${appOrigin}/index.html` : devServerUrl
  mainWindow.loadURL(pageUrl).catch((error) => {
    console.error('Unable to load the Wild Sift window.', error)
  })
  mainWindow.on('closed', () => {
    mainWindow = undefined
  })
}

async function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Could not allocate a local detector port.')))
        return
      }
      server.close((error) => {
        if (error) reject(error)
        else resolve(address.port)
      })
    })
  })
}

async function startDetector() {
  const executableName = process.platform === 'win32' ? 'WildSiftDetector.exe' : 'WildSiftDetector'
  const executablePath = app.isPackaged
    ? path.join(process.resourcesPath, 'detector', executableName)
    : path.join(__dirname, '../electron-dist/detector/WildSiftDetector', executableName)
  if (!existsSync(executablePath)) {
    console.warn(`Local detector executable not found: ${executablePath}`)
    detectorStatus = { state: 'error', message: '未找到本地推理程序。' }
    return
  }

  const port = await findAvailablePort()
  detectorUrl = `http://127.0.0.1:${port}`
  detectorStatus = { state: 'loading', message: '正在加载 SpeciesNet 模型…' }
  const modelsPath = app.isPackaged
    ? path.join(process.resourcesPath, 'models')
    : path.resolve(__dirname, '../backend/models')
  const userDataPath = app.getPath('userData')
  const matplotlibPath = path.join(userDataPath, 'matplotlib')
  const logPath = path.join(userDataPath, 'detector.log')
  await mkdir(matplotlibPath, { recursive: true })
  const child = spawn(executablePath, [], {
    env: {
      ...process.env,
      MPLBACKEND: 'Agg',
      MPLCONFIGDIR: matplotlibPath,
      WILD_SIFT_ALLOW_PRIVATE_NETWORK: 'true',
      WILD_SIFT_ADAPTER: 'backend.speciesnet_adapter:detect',
      WILD_SIFT_ALLOWED_ORIGINS: `${appOrigin},http://127.0.0.1:5174`,
      WILD_SIFT_PORT: String(port),
      KAGGLEHUB_CACHE: path.join(modelsPath, 'speciesnet'),
      TORCH_HOME: modelsPath,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  detectorProcess = child
  pollDetectorHealth(port)

  for (const [stream, label] of [[child.stdout, 'stdout'], [child.stderr, 'stderr']]) {
    stream.on('data', (chunk) => {
      void appendFile(logPath, `[${label}] ${chunk}`).catch((error) => {
        console.error('Unable to write the detector log.', error)
      })
    })
  }
  child.on('error', (error) => {
    console.error('The local detector process failed to start.', error)
    detectorStatus = { state: 'error', message: '本地推理进程启动失败。' }
  })
  child.on('exit', (code, signal) => {
    console.error(`The local detector stopped (code ${code}, signal ${signal}).`)
    detectorStatus = { state: 'error', message: '本地推理进程已停止。' }
  })
}

function pollDetectorHealth(port) {
  if (detectorHealthTimer) clearTimeout(detectorHealthTimer)

  const poll = async () => {
    try {
      const response = await net.fetch(`http://127.0.0.1:${port}/api/health`)
      if (response.ok) {
        const health = await response.json()
        if (health.ok) {
          detectorStatus = {
            state: 'ready',
            message: health.model_version ? `SpeciesNet 已就绪：${health.model_version}` : 'SpeciesNet 已就绪。',
          }
          return
        }
      }
    } catch {
      // The detector process is still starting or its model is loading.
    }

    if (detectorProcess && detectorProcess.exitCode === null) {
      detectorHealthTimer = setTimeout(poll, 500)
    }
  }

  void poll()
}
