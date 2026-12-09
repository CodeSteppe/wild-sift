import { ref, type Ref } from 'vue'
import { parseProjectBackup } from '../backup'
import { countProjectImages, deleteProjects, importProject, listImages, listProjects } from '../db'
import { messageOf } from '../errorMessage'
import { isImageReviewed } from '../observationState'
import { parseSitesCsv } from '../parsing'
import type { ProjectFormState, ProjectStats, WorkspaceView } from '../appTypes'
import type { Annotation, ImageRecord, Project } from '../types'

interface UseProjectActionsOptions {
  projects: Ref<Project[]>
  currentProject: Ref<Project | null>
  records: Ref<ImageRecord[]>
  projectStats: Ref<ProjectStats>
  busy: Ref<boolean>
  loading: Ref<boolean>
  view: Ref<WorkspaceView>
  showProjectForm: Ref<boolean>
  projectForm: ProjectFormState
  persistProject: (project: Project) => Promise<boolean>
  resetReviewState: () => void
  forgetImageSources: (imageIds: string[]) => void
  notify: (message: string) => void
  showError: (message: string) => void
}

export function useProjectActions({
  projects,
  currentProject,
  records,
  projectStats,
  busy,
  loading,
  view,
  showProjectForm,
  projectForm,
  persistProject,
  resetReviewState,
  forgetImageSources,
  notify,
  showError,
}: UseProjectActionsOptions) {
  const selectedProjectIds = ref<string[]>([])

  async function refreshProjectStats(): Promise<void> {
    const entries = await Promise.all(projects.value.map(async (project) =>
      [project.id, await countProjectImages(project.id)] as const,
    ))
    projectStats.value = Object.fromEntries(entries)
  }

  async function initialize(): Promise<void> {
    try {
      projects.value = await listProjects()
    } catch (error) {
      showError(`无法读取本地项目：${messageOf(error)}`)
    } finally {
      loading.value = false
    }
    await refreshProjectStats()
  }

  async function openProject(project: Project): Promise<void> {
    selectedProjectIds.value = []
    currentProject.value = project
    records.value = await listImages(project.id)
    resetReviewState()
    view.value = 'overview'
  }

  async function createProject(): Promise<void> {
    const name = projectForm.name.trim()
    if (!name) {
      showError('请填写项目名称。')
      return
    }
    const year = Number(projectForm.year)
    if (!Number.isInteger(year) || year < 1900 || year > 2200) {
      showError('调查年份须为 1900 至 2200 之间的整数。')
      return
    }
    const project: Project = {
      id: crypto.randomUUID(),
      name,
      lead: projectForm.lead.trim(),
      year,
      region: projectForm.region.trim(),
      notes: projectForm.notes.trim(),
      createdAt: new Date().toISOString(),
      sites: projectForm.sites,
      timezoneOffset: projectForm.timezoneOffset || undefined,
      samplingDesign: projectForm.samplingDesign,
      dataLicense: projectForm.dataLicense || undefined,
      mediaLicense: projectForm.mediaLicense || undefined,
    }
    if (!await persistProject(project)) return
    projects.value = [project, ...projects.value]
    projectStats.value[project.id] = { images: 0, reviewed: 0 }
    projectForm.name = ''
    projectForm.lead = ''
    projectForm.region = ''
    projectForm.notes = ''
    projectForm.sites = []
    projectForm.timezoneOffset = ''
    projectForm.samplingDesign = 'opportunistic'
    projectForm.dataLicense = ''
    projectForm.mediaLicense = ''
    showProjectForm.value = false
    await openProject(project)
    notify(window.wildSiftDesktop
      ? '项目数据保存在本机应用；影像原图仍在原位置。'
      : '项目数据只保存在当前浏览器。')
  }

  async function loadSiteList(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0]
    if (!file) return
    try {
      const sites = parseSitesCsv(await file.text())
      if (showProjectForm.value || !currentProject.value) {
        projectForm.sites = sites
      } else {
        const updatedProject = { ...currentProject.value, sites }
        if (!await persistProject(updatedProject)) return
        currentProject.value = updatedProject
        projects.value = projects.value.map((project) => project.id === updatedProject.id ? updatedProject : project)
      }
      notify(`已读取 ${sites.length} 个位点。`)
    } catch (error) {
      showError(messageOf(error))
    }
    ;(event.target as HTMLInputElement).value = ''
  }

  async function downloadSiteCsvSample(): Promise<void> {
    const contents = [
      'siteId,siteName,lon,lat,habitat,deploymentStart,deploymentEnd',
      'SAMPLE-01,示例位点01,104.1000,30.7000,林缘,2025-07-12T08:00:00+08:00,2025-08-12T08:00:00+08:00',
      'SAMPLE-02,示例位点02,104.1200,30.7100,溪流旁,2025-07-12T08:00:00+08:00,2025-08-12T08:00:00+08:00',
    ].join('\r\n')
    try {
      const { download } = await import('../exports')
      download(
        new Blob(['\uFEFF', contents], { type: 'text/csv;charset=utf-8' }),
        'wild-sift-site-sample.csv',
      )
      notify('已下载位点 CSV 样例；请替换示例坐标和布设时间后再导入。')
    } catch (error) {
      showError(`下载位点 CSV 样例失败：${messageOf(error)}`)
    }
  }

  async function deleteCurrentProject(): Promise<void> {
    if (busy.value) {
      showError('推理队列运行期间不能删除项目。')
      return
    }
    const project = currentProject.value
    if (!project || !window.confirm(`确定删除项目「${project.name}」及其全部本地元数据吗？原始影像文件不会被删除。`)) return
    let deletedImageIds: string[]
    try {
      deletedImageIds = await deleteProjects([project.id])
    } catch (error) {
      showError(`删除项目失败：${messageOf(error)}`)
      return
    }
    forgetImageSources(deletedImageIds)
    projects.value = projects.value.filter((item) => item.id !== project.id)
    currentProject.value = null
    records.value = []
    view.value = 'overview'
    notify('项目及其本地元数据已删除。')
  }

  function toggleProjectSelection(projectId: string): void {
    selectedProjectIds.value = selectedProjectIds.value.includes(projectId)
      ? selectedProjectIds.value.filter((id) => id !== projectId)
      : [...selectedProjectIds.value, projectId]
  }

  function toggleAllProjectSelection(): void {
    const allSelected = projects.value.length > 0
      && projects.value.every((project) => selectedProjectIds.value.includes(project.id))
    selectedProjectIds.value = allSelected ? [] : projects.value.map((project) => project.id)
  }

  async function deleteSelectedProjects(): Promise<void> {
    if (busy.value) {
      showError('推理队列运行期间不能删除项目。')
      return
    }
    const projectIds = [...new Set(selectedProjectIds.value)]
      .filter((id) => projects.value.some((project) => project.id === id))
    if (!projectIds.length) return
    if (!window.confirm(`确定删除所选 ${projectIds.length} 个项目及其全部本地元数据吗？原始影像文件不会被删除。此操作无法撤销。`)) return

    let deletedImageIds: string[]
    try {
      deletedImageIds = await deleteProjects(projectIds)
    } catch (error) {
      showError(`批量删除项目失败：${messageOf(error)}`)
      return
    }

    forgetImageSources(deletedImageIds)
    const deletedIds = new Set(projectIds)
    projects.value = projects.value.filter((project) => !deletedIds.has(project.id))
    projectStats.value = Object.fromEntries(
      Object.entries(projectStats.value).filter(([projectId]) => !deletedIds.has(projectId)),
    )
    if (currentProject.value && deletedIds.has(currentProject.value.id)) {
      currentProject.value = null
      records.value = []
      view.value = 'overview'
    }
    selectedProjectIds.value = []
    notify(`已删除 ${projectIds.length} 个项目及其本地元数据；原始影像文件未删除。`)
  }

  async function loadDemoProject(): Promise<void> {
    const project: Project = {
      id: crypto.randomUUID(),
      name: '山地森林红外相机调查 · 演示',
      lead: 'Wild Sift Demo',
      year: 2025,
      region: '示例保护地 · 北部样区',
      notes: '合成演示元数据，不含真实保护区影像。',
      createdAt: new Date().toISOString(),
      sites: [
        { siteId: 'ST-01', siteName: '溪谷林道', lon: 104.12, lat: 29.61, habitat: '常绿阔叶林', deploymentStart: '2025-07-12T00:00:00Z', deploymentEnd: '2025-07-15T23:59:59Z' },
        { siteId: 'ST-02', siteName: '山脊鞍部', lon: 104.28, lat: 29.73, habitat: '针阔混交林', deploymentStart: '2025-07-12T00:00:00Z', deploymentEnd: '2025-07-15T23:59:59Z' },
        { siteId: 'ST-03', siteName: '竹林边缘', lon: 104.42, lat: 29.55, habitat: '竹林', deploymentStart: '2025-07-12T00:00:00Z', deploymentEnd: '2025-07-15T23:59:59Z' },
        { siteId: 'ST-04', siteName: '河岸兽径', lon: 104.34, lat: 29.43, habitat: '河谷灌丛', deploymentStart: '2025-07-12T00:00:00Z', deploymentEnd: '2025-07-15T23:59:59Z' },
      ],
      timezoneOffset: 'Z',
      samplingDesign: 'opportunistic',
    }
    const demoRecords: ImageRecord[] = Array.from({ length: 28 }, (_, index) => {
      const time = new Date(Date.UTC(2025, 6, 12 + Math.floor(index / 8), 3 + index % 12, (index * 7) % 60))
      const animal = index % 5 !== 0
      const reviewed = index % 4 !== 1
      const site = project.sites[index % project.sites.length]
      const annotation: Annotation | null = reviewed ? {
        verified: true,
        isFalseTrigger: !animal,
        category: animal ? 'animal' : 'false-trigger',
        taxonName: animal ? ['豹猫', '赤麂', '野猪', '中华鬣羚'][index % 4] : undefined,
        englishName: animal ? ['leopard cat', 'Indian muntjac', 'wild boar', 'Chinese serow'][index % 4] : undefined,
        scientificName: animal ? ['Prionailurus bengalensis', 'Muntiacus vaginalis', 'Sus scrofa', 'Capricornis milneedwardsii'][index % 4] : undefined,
        count: animal ? (index % 3) + 1 : undefined,
        individualId: undefined,
        notes: animal ? '沿兽径快速通过' : '树枝摆动导致触发',
        annotatedBy: '演示标注员',
        annotatedAt: time.toISOString(),
      } : null
      return {
        id: crypto.randomUUID(),
        projectId: project.id,
        fileName: `CAM${String(index % 4 + 1).padStart(2, '0')}_${time.toISOString().replaceAll(/[-:TZ.]/g, '').slice(0, 14)}.JPG`,
        filePath: `CAM${String(index % 4 + 1).padStart(2, '0')}/2025-07/${String(index).padStart(4, '0')}.JPG`,
        captureTime: time.toISOString().slice(0, 19),
        cameraId: `CAM${String(index % 4 + 1).padStart(2, '0')}`,
        siteId: site.siteId,
        detections: animal ? [{ bbox: [0.2, 0.18, 0.75, 0.82], category: 'animal', speciesNetConfidence: 0.72 + (index % 20) / 100 }] : [],
        annotation,
        status: reviewed ? 'reviewed' : 'detected',
        importedAt: new Date().toISOString(),
      }
    })
    await importProject(project, demoRecords)
    projects.value = [project, ...projects.value]
    projectStats.value[project.id] = { images: demoRecords.length, reviewed: demoRecords.filter(isImageReviewed).length }
    await openProject(project)
    notify('演示项目已载入；这是用于体验流程的合成元数据。')
  }

  async function restoreBackup(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0]
    if (!file) return
    if (busy.value) {
      showError('推理队列运行期间不能恢复项目备份。')
      ;(event.target as HTMLInputElement).value = ''
      return
    }
    try {
      const { project, images } = parseProjectBackup(await file.text())
      await importProject(project, images)
      projects.value = [project, ...projects.value.filter((item) => item.id !== project.id)]
      await openProject(project)
      await refreshProjectStats()
      notify('项目备份已恢复。请重新选择原始影像以恢复预览和推理；备份不包含本机路径。')
    } catch (error) {
      showError(`备份导入失败：${messageOf(error)}`)
    }
    ;(event.target as HTMLInputElement).value = ''
  }

  async function exportSafely(kind: 'camtrap' | 'dwca' | 'excel' | 'backup'): Promise<void> {
    if (!currentProject.value) return
    try {
      const { exportBackup, exportCamtrap, exportDwca, exportWorkbook } = await import('../exports')
      if (kind === 'camtrap') await exportCamtrap(currentProject.value, records.value)
      else if (kind === 'dwca') await exportDwca(currentProject.value, records.value)
      else if (kind === 'excel') await exportWorkbook(currentProject.value, records.value)
      else await exportBackup(currentProject.value, records.value)
      notify('导出文件已生成；包内不包含原始影像。')
    } catch (error) {
      showError(`导出失败：${messageOf(error)}`)
    }
  }

  return {
    createProject,
    deleteSelectedProjects,
    deleteCurrentProject,
    downloadSiteCsvSample,
    exportSafely,
    initialize,
    loadDemoProject,
    loadSiteList,
    openProject,
    refreshProjectStats,
    restoreBackup,
    selectedProjectIds,
    toggleAllProjectSelection,
    toggleProjectSelection,
  }
}
