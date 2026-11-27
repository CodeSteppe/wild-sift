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

  it('offers every bundled Chinese name once', () => {
    const names = chineseSpeciesNameOptions()

    expect(names).toContain('大熊猫')
    expect(names).toContain('北美负鼠')
    expect(names).toContain('小熊猫')
    expect(names).toContain('家猫')
    expect(names.length).toBeGreaterThan(1000)
    expect(new Set(names).size).toBe(names.length)
  })

  it('uses the bundled name catalog by scientific name and reports its coverage', () => {
    expect(chineseSpeciesName({
      label: 'red panda',
      confidence: 0.9,
      scientificName: 'Ailurus fulgens',
      source: 'classifier',
    })).toBe('小熊猫')
    expect(chineseSpeciesName({
      label: 'domestic cat',
      confidence: 0.9,
      scientificName: 'Felis catus',
      source: 'classifier',
    })).toBe('家猫')
    expect(chineseSpeciesName({
      label: 'water monitor',
      confidence: 0.9,
      scientificName: ' Varanus_salvator ',
      source: 'classifier',
    })).toBe('圆鼻巨蜥')
    expect(chineseSpeciesName({
      label: 'red fox',
      confidence: 0.9,
      scientificName: 'Vulpes vulpes',
      source: 'classifier',
    })).toBe('赤狐')
    expect(chineseSpeciesName({
      label: "Henst's goshawk",
      confidence: 0.9,
      scientificName: 'Accipiter henstii',
      source: 'classifier',
    })).toBe('亨氏鹰')
    expect(chineseSpeciesName({
      label: 'military sand-dragon',
      confidence: 0.9,
      scientificName: 'Ctenophorous isolepsis',
      source: 'classifier',
    })).toBe('军色沙龙蜥')
    expect(chineseSpeciesName({
      label: "Harris's antelope squirrel",
      confidence: 0.9,
      scientificName: 'Ammospermophilus harrisii',
      source: 'classifier',
    })).toBe('哈氏羚松鼠')
    expect(speciesNameCatalogInfo.release).toBe('v2.0.0 (2026-10-02)')
    expect(speciesNameCatalogInfo.license).toBe('Mixed; see sources')
    expect(speciesNameCatalogInfo.coverage.catalogued).toBe(speciesNameCatalogInfo.count)
    expect(speciesNameCatalogInfo.coverage.expected).toBe(2064)
    expect(speciesNameCatalogInfo.coverage.complete).toBe(true)
    expect(speciesNameCatalogInfo.coverage.provisionalMachineTranslations).toBe(64)
    expect(speciesNameCatalogInfo.sources.map((source) => source.id)).toEqual([
      'tropicals',
      'wikidata',
      'zhwiki',
      'tropicals-vernacular',
      'inaturalist-taxonomy',
      'ioc-world-bird-list-v15.2',
      'gbif-backbone',
      'speciesnet-english-label-machine-translation',
    ])
  })
})
