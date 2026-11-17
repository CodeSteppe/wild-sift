/// <reference types="vite/client" />

export {}

declare global {
  interface Window {
    wildSiftDesktop?: {
      getPathForFile(file: File): string
      readImage(filePath: string): Promise<Uint8Array>
      getDetectorUrl(): Promise<string>
    }
  }
}
