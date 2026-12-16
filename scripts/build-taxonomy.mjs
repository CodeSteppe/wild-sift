import { readFile, writeFile } from 'node:fs/promises'

const source = 'backend/models/speciesnet/models/google/speciesnet/pyTorch/v4.0.3a/1/taxonomy_release.20260609.txt'
const catalog = JSON.parse(await readFile('src/data/species-name-catalog.json', 'utf8'))
const names = new Map(catalog.names.map((item) => [item.scientificName.toLowerCase(), item]))
const entries = []
const seen = new Set()
if (!names.size) throw new Error('Species name catalog is empty')
if (names.size !== catalog.names.length) throw new Error('Species name catalog contains duplicate scientific names')
for (const line of (await readFile(source, 'utf8')).split(/\r?\n/)) {
  if (!line) continue
  const fields = line.split(';')
  if (fields.length !== 7) throw new Error('Invalid SpeciesNet taxonomy row')
  const [, taxonClass, order, family, genus, species, englishName] = fields
  if (!genus || !species) continue
  const item = names.get(`${genus} ${species}`.toLowerCase())
  if (!item) continue
  if (!taxonClass || !order || !family) throw new Error(`Missing taxonomy rank for ${item.scientificName}`)
  if (seen.has(item.scientificName)) throw new Error(`Duplicate taxonomy for ${item.scientificName}`)
  seen.add(item.scientificName)
  entries.push({
    ranks: [taxonClass, order, family, genus],
    taxonName: item.nameZh,
    scientificName: item.scientificName,
    englishName,
  })
}
if (entries.length !== names.size) {
  const missing = catalog.names.filter((item) => !seen.has(item.scientificName)).map((item) => item.scientificName)
  throw new Error(`Missing taxonomy for ${missing.length} catalog entries: ${missing.join(', ')}`)
}
await writeFile('src/data/species-taxonomy.json', `${JSON.stringify(entries)}\n`)
