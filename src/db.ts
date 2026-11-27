import { openDB, type DBSchema } from 'idb'
import { isImageReviewed } from './observationState'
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
  await deleteImageRecords([imageId])
}

export async function deleteImageRecords(imageIds: string[]): Promise<void> {
  const ids = [...new Set(imageIds)]
  if (!ids.length) return
  const db = await database
  const tx = db.transaction('images', 'readwrite')
  await Promise.all([...ids.map((imageId) => tx.store.delete(imageId)), tx.done])
}

export async function listImages(projectId: string): Promise<ImageRecord[]> {
  const images = await (await database).getAllFromIndex('images', 'by-project', projectId)
  return images.sort((a, b) => (a.captureTime || a.importedAt).localeCompare(b.captureTime || b.importedAt) || a.fileName.localeCompare(b.fileName))
}

export async function countProjectImages(projectId: string): Promise<{ images: number; reviewed: number }> {
  const db = await database
  const images = await db.countFromIndex('images', 'by-project', projectId)
  const tx = db.transaction('images', 'readonly')
  const index = tx.store.index('by-project')
  let reviewed = 0
  let cursor = await index.openCursor(projectId)
  while (cursor) {
    if (isImageReviewed(cursor.value)) reviewed += 1
    cursor = await cursor.continue()
  }
  await tx.done
  return { images, reviewed }
}

export async function updateImageRecord(
  imageId: string,
  update: (record: ImageRecord) => ImageRecord,
): Promise<ImageRecord | undefined> {
  const db = await database
  const tx = db.transaction('images', 'readwrite')
  const store = tx.objectStore('images')
  const current = await store.get(imageId)
  if (!current) {
    await tx.done
    return undefined
  }
  const updated = update(current)
  await Promise.all([store.put(serializable(updated)), tx.done])
  return updated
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
