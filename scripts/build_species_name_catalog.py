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


def speciesnet_species_names(taxonomy_file: Path) -> set[str]:
    names = set()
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
                names.add(normalize_species_name(f'{genus} {species}'))
    if not names:
        raise ValueError(f'No species-level names found in {taxonomy_file}.')
    return names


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


def build_catalog(species_csv: Path, taxonomy_file: Path) -> dict[str, object]:
    return {
        'dataset': 'Tropicals Datasets: Species Checklist',
        'release': DATASET_RELEASE,
        'version': DATASET_VERSION,
        'doi': DATASET_DOI,
        'license': 'CC BY 4.0',
        'attribution': DATASET_ATTRIBUTION,
        'sourceUrl': DATASET_URL,
        'sourceSha256': DATASET_SHA256,
        'selection': (
            'Animalia accepted species with authoritative Chinese-name provenance, '
            'intersected with the SpeciesNet 4.0.3a taxonomy release dated 2026-06-09. '
            'Rule-based, provisional, unassessed, and machine-transliterated names are excluded.'
        ),
        'names': build_species_name_entries(species_csv, taxonomy_file),
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description='Build the versioned, authoritative Chinese-name subset for SpeciesNet.'
    )
    parser.add_argument('--species-csv', type=Path, required=True, help='Downloaded Tropicals species.csv.gz')
    parser.add_argument('--speciesnet-taxonomy', type=Path, default=DEFAULT_TAXONOMY)
    parser.add_argument('--output', type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()

    actual_sha256 = file_sha256(args.species_csv)
    if actual_sha256 != DATASET_SHA256:
        raise SystemExit(
            f'Unexpected dataset SHA-256: {actual_sha256}. '
            'Review the source release and update its version, URL, and checksum together.'
        )
    catalog = build_catalog(args.species_csv, args.speciesnet_taxonomy)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2) + '\n',
        encoding='utf-8',
    )
    print(f'Wrote {len(catalog["names"])} names to {args.output}.')


if __name__ == '__main__':
    main()
