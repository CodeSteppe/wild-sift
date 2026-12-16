<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import SpeciesPicker from './SpeciesPicker.vue'
import { isImageReviewed } from '../observationState'
import type { ImageRecord, ManualObservation, Project } from '../types'

const props = defineProps<{
  record: ImageRecord
  project: Project
  persistProject: (project: Project) => Promise<boolean>
  save: (recordId: string, observation: ManualObservation | null, id: string, editing: boolean) => Promise<boolean>
}>()
const emit = defineEmits<{ projectUpdated: [project: Project] }>()
const editing = ref<string | null>(null)
const editor = ref<HTMLDetailsElement | null>(null)
const saving = ref(false)
const error = ref('')
const form = reactive({ taxonName: '', englishName: '', scientificName: '', count: 1 as number | '', individualId: '', notes: '', annotatedBy: '' })
const hasDraft = computed(() => Boolean(editing.value || form.taxonName || form.englishName || form.scientificName || form.count !== 1 || form.individualId || form.notes || form.annotatedBy))

function reset(): void {
  editing.value = null
  Object.assign(form, { taxonName: '', englishName: '', scientificName: '', count: 1, individualId: '', notes: '', annotatedBy: '' })
  error.value = ''
}
watch(() => props.record.id, reset)

function edit(item: ManualObservation): void {
  editing.value = item.id
  if (editor.value) editor.value.open = true
  Object.assign(form, {
    taxonName: item.taxonName || '', englishName: item.englishName || '', scientificName: item.scientificName || '',
    count: item.count ?? '', individualId: item.individualId || '', notes: item.notes || '', annotatedBy: item.annotatedBy === '未填写' ? '' : item.annotatedBy,
  })
}

async function submit(): Promise<void> {
  if (!form.taxonName.trim() && !form.englishName.trim() && !form.scientificName.trim()) {
    error.value = '请至少填写一个物种名称。'
    return
  }
  if (form.count !== '' && (!Number.isInteger(form.count) || form.count < 1)) {
    error.value = '数量须为空或大于等于 1 的整数。'
    return
  }
  const recordId = props.record.id
  const id = editing.value || crypto.randomUUID()
  const item: ManualObservation = {
    id, verified: true, category: 'animal',
    taxonName: form.taxonName.trim() || undefined,
    englishName: form.englishName.trim() || undefined,
    scientificName: form.scientificName.trim() || undefined,
    count: form.count === '' ? undefined : form.count,
    individualId: form.individualId.trim() || undefined,
    notes: form.notes.trim() || undefined,
    annotatedBy: form.annotatedBy.trim() || '未填写',
    annotatedAt: new Date().toISOString(),
  }
  saving.value = true
  try {
    if (await props.save(recordId, item, id, Boolean(editing.value)) && props.record.id === recordId) reset()
  } finally {
    saving.value = false
  }
}

async function remove(item: ManualObservation): Promise<void> {
  if (!window.confirm(`删除补充观察「${item.taxonName || item.scientificName || item.englishName}」？`)) return
  const recordId = props.record.id
  saving.value = true
  try {
    if (await props.save(recordId, null, item.id, true) && props.record.id === recordId && editing.value === item.id) reset()
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <details class="form-section review-fold manual-observations">
    <summary class="review-fold-summary"><b>补充物种</b><small>{{ record.manualObservations?.length ? `已有 ${record.manualObservations.length} 条` : '无检测框或模型漏检时添加' }}{{ hasDraft ? ' · 有未保存草稿' : '' }}</small></summary>
    <div class="review-fold-body">
      <small class="field-hint">先保存本张影像的审核结果，再逐条保存补充物种。补充记录没有检测框；切换影像会丢弃未保存的补充草稿。</small>
      <div v-for="item in record.manualObservations || []" :key="item.id" class="taxonomy-result">
        <span>{{ item.taxonName || item.scientificName || item.englishName }} · {{ item.count ?? '数量未填写' }}</span>
        <button type="button" :disabled="saving || !isImageReviewed(record) || record.annotation?.isFalseTrigger" @click="edit(item)">编辑</button>
        <button type="button" :disabled="saving || !isImageReviewed(record) || record.annotation?.isFalseTrigger" @click="remove(item)">删除</button>
      </div>
      <details v-if="isImageReviewed(record) && !record.annotation?.isFalseTrigger" ref="editor">
        <summary>{{ editing ? '编辑补充物种' : '添加补充物种' }}</summary>
        <SpeciesPicker :project="project" :persist="persistProject" @updated="emit('projectUpdated', $event)" @select="Object.assign(form, $event)" />
        <input v-model="form.taxonName" aria-label="补充物种中文名" placeholder="中文名" />
        <input v-model="form.englishName" aria-label="补充物种英文名" placeholder="英文名" />
        <input v-model="form.scientificName" aria-label="补充物种学名" placeholder="学名" />
        <input v-model.number="form.count" aria-label="补充物种数量" type="number" min="1" step="1" />
        <input v-model="form.individualId" aria-label="补充物种个体标记" placeholder="个体标记" />
        <input v-model="form.annotatedBy" aria-label="补充物种标注人" placeholder="标注人" />
        <textarea v-model="form.notes" aria-label="补充物种备注" placeholder="备注" rows="2"></textarea>
        <small v-if="error" role="alert" class="field-hint">{{ error }}</small>
        <button type="button" :disabled="saving" @click="submit">{{ editing ? '保存补充修改' : '保存补充物种' }}</button>
        <button v-if="editing" type="button" :disabled="saving" @click="reset">取消编辑</button>
      </details>
    </div>
  </details>
</template>
