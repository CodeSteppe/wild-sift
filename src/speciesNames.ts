import type { SpeciesPrediction } from './types'

const CHINESE_NAMES_BY_SCIENTIFIC_NAME: Record<string, string> = {
  'ailurus fulgens': '小熊猫',
  'ailuropoda melanoleuca': '大熊猫',
  'capricornis milneedwardsii': '中华鬣羚',
  'didelphis virginiana': '北美负鼠',
  'felis catus': '家猫',
  'macaca thibetana': '藏酋猴',
  'muntiacus vaginalis': '赤麂',
  'odocoileus hemionus': '骡鹿',
  'panthera uncia': '雪豹',
  'prionailurus bengalensis': '豹猫',
  'procyon lotor': '浣熊',
  'sus scrofa': '野猪',
}

const CHINESE_NAMES_BY_ENGLISH_NAME: Record<string, string> = {
  'domestic cat': '家猫',
  mammal: '哺乳动物',
  'mule deer': '骡鹿',
  'north american opossum': '北美负鼠',
  'northern raccoon': '浣熊',
  opossum: '负鼠',
  rabbit: '兔',
  rodent: '啮齿动物',
  squirrel: '松鼠',
  'virginia opossum': '北美负鼠',
}

export function chineseSpeciesName(
  prediction: SpeciesPrediction | null | undefined,
): string | undefined {
  if (!prediction) return undefined

  const scientificName = prediction.scientificName?.trim().toLowerCase()
  if (scientificName && CHINESE_NAMES_BY_SCIENTIFIC_NAME[scientificName]) {
    return CHINESE_NAMES_BY_SCIENTIFIC_NAME[scientificName]
  }

  const englishName = prediction.label.trim().replaceAll('_', ' ').toLowerCase()
  return CHINESE_NAMES_BY_ENGLISH_NAME[englishName]
}

export function englishSpeciesName(
  prediction: SpeciesPrediction | null | undefined,
): string {
  if (!prediction) return ''
  const englishName = prediction.label.trim()
  return englishName.slice(0, 1).toUpperCase() + englishName.slice(1)
}

export function bilingualSpeciesName(
  prediction: SpeciesPrediction | null | undefined,
): string {
  if (!prediction) return ''
  const formattedEnglishName = englishSpeciesName(prediction)
  const chineseName = chineseSpeciesName(prediction)
  return chineseName
    ? `${chineseName} / ${formattedEnglishName}`
    : formattedEnglishName
}
