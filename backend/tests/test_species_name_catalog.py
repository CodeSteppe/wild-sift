import csv
import gzip
import tempfile
import unittest
from pathlib import Path

from scripts.build_species_name_catalog import build_catalog, build_species_name_entries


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

    def test_build_catalog_merges_cited_supplements_and_requires_full_taxonomy_coverage(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            species_csv = root / "species.csv.gz"
            taxonomy_file = root / "taxonomy.txt"
            supplement_file = root / "supplement.json"
            taxonomy_file.write_text(
                "id;;;;Panthera;leo;lion\n"
                "id;;;;Vulpes;vulpes;red fox\n",
                encoding="utf-8",
            )
            write_species_csv(species_csv, [{
                "kingdom": "Animalia",
                "taxonRank": "species",
                "taxonomicStatus": "accepted",
                "scientificName": "Panthera leo",
                "name_zh": "狮",
                "cn_name_source": "sp2000_2026",
                "cn_name_confidence": "authoritative",
            }])
            supplement_file.write_text(
                '{"sources":[{"id":"wikidata","license":"CC0"},'
                '{"id":"speciesnet-english-label-machine-translation"}],"names":['
                '{"scientificName":"Panthera leo","nameZh":"狮子","source":"wikidata","sourceId":"Q140"},'
                '{"scientificName":"Vulpes vulpes","nameZh":"赤狐",'
                '"source":"speciesnet-english-label-machine-translation",'
                '"nameType":"machine-translated","confidence":"provisional"}'
                ']}',
                encoding="utf-8",
            )

            catalog = build_catalog(species_csv, taxonomy_file, supplement_file)

        self.assertEqual(
            [(entry["scientificName"], entry["nameZh"], entry["source"]) for entry in catalog["names"]],
            [
                ("Panthera leo", "狮", "sp2000_2026"),
                ("Vulpes vulpes", "赤狐", "speciesnet-english-label-machine-translation"),
            ],
        )
        self.assertIn({"id": "wikidata", "license": "CC0"}, catalog["sources"])
        self.assertEqual(catalog["coverage"]["provisionalMachineTranslations"], 1)
        translated_entry = next(
            entry for entry in catalog["names"] if entry["scientificName"] == "Vulpes vulpes"
        )
        self.assertEqual(translated_entry["nameType"], "machine-translated")
        self.assertEqual(translated_entry["confidence"], "provisional")

    def test_build_catalog_rejects_incomplete_taxonomy_coverage(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            species_csv = root / "species.csv.gz"
            taxonomy_file = root / "taxonomy.txt"
            supplement_file = root / "supplement.json"
            taxonomy_file.write_text(
                "id;;;;Panthera;leo;lion\n"
                "id;;;;Vulpes;vulpes;red fox\n",
                encoding="utf-8",
            )
            write_species_csv(species_csv, [{
                "kingdom": "Animalia",
                "taxonRank": "species",
                "taxonomicStatus": "accepted",
                "scientificName": "Panthera leo",
                "name_zh": "狮",
                "cn_name_source": "sp2000_2026",
                "cn_name_confidence": "authoritative",
            }])
            supplement_file.write_text('{"sources":[],"names":[]}', encoding="utf-8")

            with self.assertRaisesRegex(ValueError, "does not cover 1 SpeciesNet taxa"):
                build_catalog(species_csv, taxonomy_file, supplement_file)

            catalog = build_catalog(species_csv, taxonomy_file, supplement_file, allow_incomplete=True)

        self.assertFalse(catalog["coverage"]["complete"])
        self.assertEqual(catalog["coverage"]["expected"], 2)
        self.assertEqual(catalog["coverage"]["catalogued"], 1)
        self.assertEqual(catalog["coverage"]["missingScientificNames"], ["Vulpes vulpes"])

if __name__ == "__main__":
    unittest.main()
