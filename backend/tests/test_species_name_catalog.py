import csv
import gzip
import tempfile
import unittest
from pathlib import Path

from scripts.build_species_name_catalog import build_species_name_entries


FIELDS = [
    "kingdom",
    "taxonRank",
    "taxonomicStatus",
    "scientificName",
    "name_zh",
    "cn_name_source",
    "cn_name_confidence",
]


def write_species_csv(path: Path, rows: list[dict[str, str]]) -> None:
    with gzip.open(path, "wt", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(rows)


class SpeciesNameCatalogTest(unittest.TestCase):
    def test_includes_only_accepted_authoritative_animal_species_in_model_taxonomy(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            species_csv = root / "species.csv.gz"
            taxonomy_file = root / "taxonomy.txt"
            taxonomy_file.write_text(
                "id;;;;Panthera;leo;lion\n"
                "id;;;;Panthera;tigris;tiger\n"
                "id;;;;Canis;lupus;wolf\n"
                "id;;;;Sus;scrofa;wild boar\n"
                "id;;;Plantae;Quercus;robur;oak\n",
                encoding="utf-8",
            )
            write_species_csv(species_csv, [
                {
                    "kingdom": "Animalia",
                    "taxonRank": "species",
                    "taxonomicStatus": "accepted",
                    "scientificName": "Panthera leo",
                    "name_zh": "狮",
                    "cn_name_source": "sp2000_2026",
                    "cn_name_confidence": "authoritative",
                },
                {
                    "kingdom": "Animalia",
                    "taxonRank": "species",
                    "taxonomicStatus": "accepted",
                    "scientificName": "Panthera tigris",
                    "name_zh": "虎",
                    "cn_name_source": "rule",
                    "cn_name_confidence": "aligned",
                },
                {
                    "kingdom": "Animalia",
                    "taxonRank": "species",
                    "taxonomicStatus": "accepted",
                    "scientificName": "Canis lupus",
                    "name_zh": "狼",
                    "cn_name_source": "coined",
                    "cn_name_confidence": "provisional",
                },
                {
                    "kingdom": "Animalia",
                    "taxonRank": "species",
                    "taxonomicStatus": "synonym",
                    "scientificName": "Sus scrofa",
                    "name_zh": "野猪",
                    "cn_name_source": "gbif",
                    "cn_name_confidence": "authoritative",
                },
                {
                    "kingdom": "Plantae",
                    "taxonRank": "species",
                    "taxonomicStatus": "accepted",
                    "scientificName": "Quercus robur",
                    "name_zh": "夏栎",
                    "cn_name_source": "gbif",
                    "cn_name_confidence": "authoritative",
                },
            ])

            entries = build_species_name_entries(species_csv, taxonomy_file)

        self.assertEqual(entries, [{
            "scientificName": "Panthera leo",
            "nameZh": "狮",
            "source": "sp2000_2026",
        }])

    def test_rejects_conflicting_authoritative_names_for_one_scientific_name(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            species_csv = root / "species.csv.gz"
            taxonomy_file = root / "taxonomy.txt"
            taxonomy_file.write_text("id;;;;Panthera;leo;lion\n", encoding="utf-8")
            row = {
                "kingdom": "Animalia",
                "taxonRank": "species",
                "taxonomicStatus": "accepted",
                "scientificName": "Panthera leo",
                "name_zh": "狮",
                "cn_name_source": "sp2000_2026",
                "cn_name_confidence": "authoritative",
            }
            write_species_csv(species_csv, [row, {**row, "name_zh": "非洲狮"}])

            with self.assertRaisesRegex(ValueError, "Conflicting authoritative Chinese names"):
                build_species_name_entries(species_csv, taxonomy_file)


if __name__ == "__main__":
    unittest.main()
