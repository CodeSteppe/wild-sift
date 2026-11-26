import { describe, expect, it } from 'vitest'
import {
  bilingualSpeciesName,
  chineseSpeciesName,
  chineseSpeciesNameOptions,
  englishSpeciesName,
  speciesNameCatalogInfo,
} from '../../src/speciesNames'
import type { SpeciesPrediction } from '../../src/types'

describe('species name suggestions', () => {
  it('normalizes underscores and whitespace for model labels and scientific names', () => {
    const prediction: SpeciesPrediction = {
      label: '  snow__leopard ',
      confidence: 0.9,
      scientificName: '  Panthera   uncia ',
      source: 'classifier',
    }

    expect(chineseSpeciesName(prediction)).toBe('雪豹')
    expect(englishSpeciesName(prediction)).toBe('Snow leopard')
    expect(bilingualSpeciesName(prediction)).toBe('雪豹 / Snow leopard')
  })

  it('offers every curated Chinese name once', () => {
    const names = chineseSpeciesNameOptions()

    expect(names).toContain('大熊猫')
    expect(names).toContain('北美负鼠')
    expect(names.length).toBeGreaterThan(1000)
    expect(new Set(names).size).toBe(names.length)
  })

  it('uses the bundled authoritative name catalog by scientific name', () => {
    expect(chineseSpeciesName({
      label: 'water monitor',
      confidence: 0.9,
      scientificName: ' Varanus_salvator ',
      source: 'classifier',
    })).toBe('圆鼻巨蜥')
    expect(speciesNameCatalogInfo.release).toBe('v2.0.0 (2026-10-02)')
    expect(speciesNameCatalogInfo.license).toBe('CC BY 4.0')
  })
})
