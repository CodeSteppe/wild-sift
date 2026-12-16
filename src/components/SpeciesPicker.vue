<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import taxonomy from '../data/species-taxonomy.json'
import type { CustomTaxon, Project } from '../types'

const props = defineProps<{
  project: Project
  persist: (project: Project) => Promise<boolean>
}>()
const emit = defineEmits<{
  select: [value: { taxonName: string; scientificName: string; englishName: string }]
  updated: [project: Project]
}>()

const ranks = ref(['', '', '', ''])
const labels = ['纲', '目', '科', '属']
const classNames: Record<string, string> = {
  amphibia: '两栖纲', arachnida: '蛛形纲', aves: '鸟纲', mammalia: '哺乳纲', reptilia: '爬行纲',
}
const query = ref('')
const newRank = ref('')
const newChinese = ref('')
const newScientific = ref('')
const saving = ref(false)
const message = ref('')
const saveError = ref('')
const dialog = ref<HTMLDialogElement | null>(null)
const searchInput = ref<HTMLInputElement | null>(null)
const customPaths = computed(() => props.project.customTaxonomyPaths ?? [])
const allPaths = computed(() => [
  ...taxonomy.map((item) => item.ranks),
  ...customPaths.value,
  ...(props.project.customTaxa ?? []).map((item) => item.ranks),
])
const selectedDepth = computed(() => ranks.value.findIndex((value) => !value) < 0
  ? 4 : ranks.value.findIndex((value) => !value))

function options(index: number): string[] {
  return [...new Set(allPaths.value.filter((path) =>
    ranks.value.slice(0, index).every((rank, i) => path[i] === rank),
  ).map((path) => path[index]).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

function changeRank(index: number, event: Event): void {
  ranks.value[index] = (event.target as HTMLSelectElement).value
  for (let i = index + 1; i < ranks.value.length; i += 1) ranks.value[i] = ''
}

const matchingSpecies = computed(() => {
  const search = query.value.trim().toLowerCase()
  return [
    ...taxonomy.map((item) => ({ ...item, id: '', custom: false })),
    ...(props.project.customTaxa ?? []).map((item) => ({ ...item, englishName: '', custom: true })),
  ].filter((item) => ranks.value.every((rank, i) => !rank || item.ranks[i] === rank)
    && (!search || `${item.taxonName} ${item.scientificName} ${item.englishName}`.toLowerCase().includes(search)))
})

watch(() => props.project.id, () => {
  ranks.value = ['', '', '', '']
  query.value = ''
  message.value = ''
})

function openPicker(): void {
  if (!dialog.value || dialog.value.open) return
  dialog.value.showModal()
  searchInput.value?.focus()
}

function closePicker(): void {
  if (!saving.value) dialog.value?.close()
}

function closeOnBackdrop(event: MouseEvent): void {
  const bounds = dialog.value?.getBoundingClientRect()
  if (bounds && (event.clientX < bounds.left || event.clientX > bounds.right
    || event.clientY < bounds.top || event.clientY > bounds.bottom)) closePicker()
}

function selectSpecies(item: { taxonName: string; scientificName: string; englishName: string }): void {
  emit('select', {
    taxonName: item.taxonName,
    scientificName: item.scientificName,
    englishName: item.englishName,
  })
  closePicker()
}

async function saveProject(updated: Project): Promise<boolean> {
  saving.value = true
  saveError.value = ''
  try {
    if (!await props.persist(updated)) {
      saveError.value = '项目保存失败，请关闭弹窗查看详细错误后重试。'
      return false
    }
    emit('updated', updated)
    return true
  } finally {
    saving.value = false
  }
}

async function addRank(): Promise<void> {
  const value = newRank.value.trim()
  const depth = selectedDepth.value
  if (!value || depth === 4) {
    message.value = depth === 4 ? '已到属级。' : '请输入分类名称。'
    return
  }
  if (options(depth).some((item) => item.toLowerCase() === value.toLowerCase())) {
    message.value = '该层级已有同名分类。'
    return
  }
  const path: [string, string, string, string] = [ranks.value[0], ranks.value[1], ranks.value[2], ranks.value[3]]
  path[depth] = value
  if (await saveProject({ ...props.project, customTaxonomyPaths: [...customPaths.value, path] })) {
    ranks.value = [...path]
    newRank.value = ''
    message.value = '分类已保存到项目。'
  }
}

async function addSpecies(): Promise<void> {
  const taxonName = newChinese.value.trim()
  const scientificName = newScientific.value.trim()
  if (!taxonName && !scientificName) {
    message.value = '请至少填写中文名或学名。'
    return
  }
  const item: CustomTaxon = {
    id: crypto.randomUUID(),
    ranks: [ranks.value[0], ranks.value[1], ranks.value[2], ranks.value[3]],
    taxonName,
    scientificName,
  }
  if (await saveProject({ ...props.project, customTaxa: [...(props.project.customTaxa ?? []), item] })) {
    newChinese.value = ''
    newScientific.value = ''
    message.value = '物种已保存到项目。'
  }
}

async function removeSpecies(item: { id: string; taxonName: string; scientificName: string }): Promise<void> {
  if (!window.confirm(`删除项目名录中的「${item.taxonName || item.scientificName}」？已有标注不会改变。`)) return
  if (await saveProject({ ...props.project, customTaxa: (props.project.customTaxa ?? []).filter((entry) => entry.id !== item.id) })) {
    message.value = '已删除项目名录条目，已有标注不受影响。'
  }
}

async function removeRank(): Promise<void> {
  const depth = selectedDepth.value
  const selected = ranks.value.slice(0, depth)
  const matching = (path: string[]) => selected.every((rank, i) => path[i] === rank)
  if (allPaths.value.some((path) => matching(path) && path.slice(depth).some(Boolean))
    || (props.project.customTaxa ?? []).some((item) => matching(item.ranks))) {
    message.value = '请先删除下级分类及其自建物种。'
    return
  }
  if (!window.confirm('删除当前自建分类？')) return
  if (await saveProject({ ...props.project, customTaxonomyPaths: customPaths.value.filter((path) => !matching(path)) })) {
    ranks.value[depth - 1] = ''
    message.value = '分类已删除。'
  }
}
</script>

<template>
  <button type="button" class="button button-outline button-small species-picker-trigger" @click="openPicker">从分类名录选择 / 自建</button>
  <Teleport to="body">
    <dialog ref="dialog" class="species-dialog species-picker" aria-label="物种分类名录" @cancel.prevent="closePicker" @click.self="closeOnBackdrop" @keydown.stop>
      <div class="modal-heading">
        <div><h2 tabindex="-1">物种分类名录</h2><p>选择物种，或管理当前项目的分类与物种。</p></div>
        <button type="button" class="modal-close" aria-label="关闭物种分类名录" :disabled="saving" @click="closePicker">×</button>
      </div>
      <small class="field-hint">内置分类来自 SpeciesNet，覆盖有限；分类名称以学名为准。可按层级筛选或搜索。</small>
      <label v-for="(label, index) in labels" :key="label" class="taxonomy-field">
        <span>{{ label }}</span>
        <select :value="ranks[index]" :disabled="index > 0 && !ranks[index - 1]" @change="changeRank(index, $event)">
          <option value="">全部{{ label }}</option>
          <option v-for="value in options(index)" :key="value" :value="value">{{ index === 0 && classNames[value] ? `${classNames[value]} (${value})` : value }}</option>
        </select>
      </label>
      <input ref="searchInput" v-model="query" aria-label="搜索名录物种" placeholder="搜索中文名、学名或英文名" />
      <p v-if="saveError" role="alert" class="species-picker-error">{{ saveError }}</p>
      <small class="field-hint">匹配 {{ matchingSpecies.length }} 条，最多显示前 100 条；可继续缩小范围。</small>
      <div class="taxonomy-results">
        <div v-for="item in matchingSpecies.slice(0, 100)" :key="item.custom ? item.id : item.scientificName" class="taxonomy-result">
          <button type="button" :disabled="saving" @click="selectSpecies(item)">{{ item.taxonName || item.scientificName }} · {{ item.scientificName }}{{ item.custom ? '（自建）' : '' }}</button>
          <button v-if="item.custom" type="button" :disabled="saving" :aria-label="`删除 ${item.taxonName || item.scientificName}`" @click="removeSpecies(item)">删除</button>
        </div>
      </div>
      <details>
        <summary>管理项目分类与物种</summary>
        <small class="field-hint">当前路径：{{ ranks.filter(Boolean).join(' / ') || '根目录' }}。自建内容随项目备份。</small>
        <div v-if="selectedDepth < 4" class="taxonomy-action"><input v-model="newRank" :placeholder="`新建${labels[selectedDepth]}名称`" /><button type="button" :disabled="saving" @click="addRank">添加分类</button></div>
        <button v-if="selectedDepth && customPaths.some(path => path.every((rank, index) => rank === ranks[index]))" type="button" :disabled="saving" @click="removeRank">删除当前空分类</button>
        <input v-model="newChinese" placeholder="自建物种中文名" aria-label="自建物种中文名" />
        <input v-model="newScientific" placeholder="自建物种学名" aria-label="自建物种学名" />
        <button type="button" :disabled="saving" @click="addSpecies">添加到当前分类</button>
        <small v-if="message" role="status" class="field-hint">{{ message }}</small>
      </details>
    </dialog>
  </Teleport>
</template>
