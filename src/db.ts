import { openDB, type DBSchema } from 'idb'
import type { ImageRecord, Project } from './types'

interface WildSiftDB extends DBSchema {
  projects: {
    key: string
    value: Project
    indexes: { 'by-created': string }
  }
  images: {
    key: string
    value: ImageRecord
    indexes: { 'by-project': string }
  }
}

const database = openDB<WildSiftDB>('wild-sift-local', 1, {
  upgrade(db) {
    const projects = db.createObjectStore('projects', { keyPath: 'id' })
    projects.createIndex('by-created', 'createdAt')
    const images = db.createObjectStore('images', { keyPath: 'id' })
    images.createIndex('by-project', 'projectId')
  },
})

function serializable<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export async function listProjects(): Promise<Project[]> {
  const projects = await (await database).getAll('projects')
  return projects.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function saveProject(project: Project): Promise<void> {
  await (await database).put('projects', serializable(project))
}

export async function saveImages(records: ImageRecord[]): Promise<void> {
  const db = await database
  const tx = db.transaction('images', 'readwrite')
  await Promise.all([...records.map((record) => tx.store.put(serializable(record))), tx.done])
}

export async function deleteImageRecord(imageId: string): Promise<void> {
  await (await database).delete('images', imageId)
}

export async function listImages(projectId: string): Promise<ImageRecord[]> {
  const images = await (await database).getAllFromIndex('images', 'by-project', projectId)
  return images.sort((a, b) => (a.captureTime || a.importedAt).localeCompare(b.captureTime || b.importedAt) || a.fileName.localeCompare(b.fileName))
}

export async function deleteProject(projectId: string): Promise<void> {
  await deleteProjects([projectId])
}

export async function deleteProjects(projectIds: string[]): Promise<string[]> {
  const projectIdsToDelete = [...new Set(projectIds)]
  if (!projectIdsToDelete.length) return []

  const db = await database
  const tx = db.transaction(['projects', 'images'], 'readwrite')
  const imageStore = tx.objectStore('images')
  const imageKeys = (await Promise.all(
    projectIdsToDelete.map((projectId) => imageStore.index('by-project').getAllKeys(projectId)),
  )).flat()
  await Promise.all([
    ...imageKeys.map((key) => imageStore.delete(key)),
    ...projectIdsToDelete.map((projectId) => tx.objectStore('projects').delete(projectId)),
    tx.done,
  ])
  return imageKeys.map(String)
}

export async function importProject(project: Project, records: ImageRecord[]): Promise<void> {
  if (records.some((record) => record.projectId !== project.id)) {
    throw new Error('All images must belong to the imported project.')
  }
  const db = await database
  const tx = db.transaction(['projects', 'images'], 'readwrite')
  const imageStore = tx.objectStore('images')
  const existingImageKeys = await imageStore.index('by-project').getAllKeys(project.id)
  await Promise.all([
    ...existingImageKeys.map((key) => imageStore.delete(key)),
    tx.objectStore('projects').put(project),
    ...records.map((record) => imageStore.put(record)),
    tx.done,
  ])
}
