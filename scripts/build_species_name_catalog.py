import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path


DATASET_RELEASE = '2026-10-02'
DATASET_VERSION = 'v2.0.0'
DATASET_DOI = '10.5281/zenodo.20377811'
DATASET_URL = 'https://cdn.tropicals.cn/datasets/2026-10-02/species.csv.gz'
DATASET_SHA256 = '11b98b71220e899618aafeee0c1a6d1a664d49bdd2dec6ade55dd0fd1e746332'
DATASET_ATTRIBUTION = (
    'Tropicals Editors (2026). Tropicals Datasets: Species Checklist, 2026 Edition '
    '(v2.0.0). Zenodo. https://doi.org/10.5281/zenodo.20377811. CC BY 4.0.'
)
DEFAULT_TAXONOMY = Path(
    'backend/models/speciesnet/models/google/speciesnet/pyTorch/v4.0.3a/1/'
    'taxonomy_release.20260609.txt'
)
DEFAULT_OUTPUT = Path('src/data/species-name-catalog.json')
DEFAULT_SUPPLEMENT = Path('src/data/species-name-supplement.json')
REQUIRED_COLUMNS = {
    'kingdom',
    'taxonRank',
    'taxonomicStatus',
    'scientificName',
    'name_zh',
    'cn_name_source',
    'cn_name_confidence',
}


def normalize_species_name(value: str) -> str:
    return ' '.join(value.strip().replace('_', ' ').split()).casefold()


def speciesnet_species_name_map(taxonomy_file: Path) -> dict[str, str]:
    names: dict[str, str] = {}
    with taxonomy_file.open(encoding='utf-8') as stream:
        for line_number, line in enumerate(stream, start=1):
            if not line.strip():
                continue
            fields = line.rstrip('\r\n').split(';')
            if len(fields) != 7:
                raise ValueError(f'Unexpected SpeciesNet taxonomy row at line {line_number}.')
            genus = fields[4].strip()
            species = fields[5].strip()
            if genus and species:
                scientific_name = f'{genus[:1].upper()}{genus[1:]} {species}'
                names[normalize_species_name(scientific_name)] = scientific_name
    if not names:
        raise ValueError(f'No species-level names found in {taxonomy_file}.')
    return names


def speciesnet_species_names(taxonomy_file: Path) -> set[str]:
    return set(speciesnet_species_name_map(taxonomy_file))


def build_species_name_entries(species_csv: Path, taxonomy_file: Path) -> list[dict[str, str]]:
    model_names = speciesnet_species_names(taxonomy_file)
    entries: dict[str, dict[str, str]] = {}
    with gzip.open(species_csv, 'rt', encoding='utf-8', newline='') as stream:
        reader = csv.DictReader(stream)
        columns = set(reader.fieldnames or [])
        if missing := REQUIRED_COLUMNS - columns:
            raise ValueError(f'Species dataset is missing columns: {", ".join(sorted(missing))}.')
        for row in reader:
            if (
                row['kingdom'] != 'Animalia'
                or row['taxonRank'].casefold() != 'species'
                or row['taxonomicStatus'].casefold() != 'accepted'
                or row['cn_name_confidence'].casefold() != 'authoritative'
            ):
                continue
            scientific_name = row['scientificName'].strip()
            chinese_name = row['name_zh'].strip()
            source = row['cn_name_source'].strip()
            key = normalize_species_name(scientific_name)
            if not scientific_name or not chinese_name or not source or key not in model_names:
                continue
            entry = {
                'scientificName': scientific_name,
                'nameZh': chinese_name,
                'source': source,
            }
            existing = entries.get(key)
            if existing and existing != entry:
                raise ValueError(f'Conflicting authoritative Chinese names for {scientific_name}.')
            entries[key] = entry
    return sorted(entries.values(), key=lambda entry: entry['scientificName'].casefold())


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def build_catalog(
    species_csv: Path,
    taxonomy_file: Path,
    supplement_file: Path = DEFAULT_SUPPLEMENT,
    allow_incomplete: bool = False,
) -> dict[str, object]:
    model_name_map = speciesnet_species_name_map(taxonomy_file)
    model_names = set(model_name_map)
    entries = {
        normalize_species_name(entry['scientificName']): entry
        for entry in build_species_name_entries(species_csv, taxonomy_file)
    }
    supplement = json.loads(supplement_file.read_text(encoding='utf-8'))
    if not isinstance(supplement, dict):
        raise ValueError('Species-name supplement must be a JSON object.')
    supplemental_names = supplement.get('names')
    supplemental_sources = supplement.get('sources')
    if not isinstance(supplemental_names, list) or not isinstance(supplemental_sources, list):
        raise ValueError('Species-name supplement must contain names and sources arrays.')

    pending: dict[str, dict[str, str]] = {}
    for candidate in supplemental_names:
        if not isinstance(candidate, dict):
            raise ValueError('Species-name supplement entries must be JSON objects.')
        scientific_name = candidate.get('scientificName')
        chinese_name = candidate.get('nameZh')
        source = candidate.get('source')
        if not all(isinstance(value, str) and value.strip() for value in (scientific_name, chinese_name, source)):
            raise ValueError('Supplement entries require scientificName, nameZh, and source.')
        key = normalize_species_name(scientific_name)
        if key not in model_names:
            raise ValueError(f'Supplement contains a taxon outside SpeciesNet taxonomy: {scientific_name}.')
        if key in entries:
            continue
        previous = pending.get(key)
        if previous and previous['nameZh'] != chinese_name:
            raise ValueError(f'Conflicting supplemental Chinese names for {scientific_name}.')
        pending[key] = candidate

    entries.update(pending)
    provisional_machine_translations = sum(
        entry.get('nameType') == 'machine-translated'
        for entry in entries.values()
    )
    missing = [model_name_map[key] for key in sorted(model_names - entries.keys())]
    if missing and not allow_incomplete:
        raise ValueError(
            f'Species-name catalog does not cover {len(missing)} SpeciesNet taxa: '
            f'{", ".join(missing[:10])}.'
        )

    sources = [{
        'id': 'tropicals',
        'name': 'Tropicals Datasets: Species Checklist',
        'version': DATASET_VERSION,
        'license': 'CC BY 4.0',
        'url': DATASET_URL,
        'doi': DATASET_DOI,
        'attribution': DATASET_ATTRIBUTION,
    }]
    sources.extend(supplemental_sources)
    return {
        'dataset': 'Tropicals Datasets: Species Checklist',
        'release': DATASET_RELEASE,
        'version': DATASET_VERSION,
        'doi': DATASET_DOI,
        'license': 'Mixed; see sources',
        'attribution': DATASET_ATTRIBUTION,
        'sourceUrl': DATASET_URL,
        'sourceSha256': DATASET_SHA256,
        'selection': (
            'SpeciesNet 4.0.3a species taxonomy. Prefer authoritative Tropicals Chinese names; '
            'supplement missing names with cited Chinese common-name sources and explicitly '
            'marked provisional machine translations where no reliable Chinese name was found.'
        ),
        'sources': sources,
        'coverage': {
            'speciesNetTaxonomy': 'v4.0.3a (2026-06-09)',
            'expected': len(model_names),
            'catalogued': len(entries),
            'complete': not missing,
            'missingScientificNames': missing,
            'provisionalMachineTranslations': provisional_machine_translations,
        },
        'names': sorted(entries.values(), key=lambda entry: entry['scientificName'].casefold()),
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description='Build the versioned Chinese-name catalog for SpeciesNet.'
    )
    parser.add_argument('--species-csv', type=Path, required=True, help='Downloaded Tropicals species.csv.gz')
    parser.add_argument('--speciesnet-taxonomy', type=Path, default=DEFAULT_TAXONOMY)
    parser.add_argument('--supplement', type=Path, default=DEFAULT_SUPPLEMENT, help='Cited Chinese-name supplement JSON')
    parser.add_argument(
        '--allow-incomplete',
        action='store_true',
        help='Write a partial catalog while missing SpeciesNet labels are being researched.',
    )
    parser.add_argument('--output', type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()

    actual_sha256 = file_sha256(args.species_csv)
    if actual_sha256 != DATASET_SHA256:
        raise SystemExit(
            f'Unexpected dataset SHA-256: {actual_sha256}. '
            'Review the source release and update its version, URL, and checksum together.'
        )
    catalog = build_catalog(
        args.species_csv,
        args.speciesnet_taxonomy,
        args.supplement,
        allow_incomplete=args.allow_incomplete,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2) + '\n',
        encoding='utf-8',
    )
    print(f'Wrote {len(catalog["names"])} names to {args.output}.')


if __name__ == '__main__':
    main()
