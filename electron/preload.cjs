const { contextBridge, ipcRenderer, webUtils } = require('electron')

contextBridge.exposeInMainWorld('wildSiftDesktop', {
  getPathForFile: (file) => webUtils.getPathForFile(file),
  readImage: (filePath) => ipcRenderer.invoke('wild-sift:read-image', filePath),
  getDetectorUrl: () => ipcRenderer.invoke('wild-sift:detector-url'),
  getDetectorStatus: () => ipcRenderer.invoke('wild-sift:detector-status'),
})
