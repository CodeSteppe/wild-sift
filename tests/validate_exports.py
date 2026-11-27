import csv
import sys
import tempfile
import zipfile
from pathlib import Path
from xml.etree import ElementTree

from frictionless import validate
from openpyxl import load_workbook


DWCA_NAMESPACE = "http://rs.tdwg.org/dwc/text/"
NAMESPACES = {"dwc": DWCA_NAMESPACE}


def newest_artifact(root: Path, filename: str) -> Path:
    candidates = list(root.rglob(filename))
    if not candidates:
        raise FileNotFoundError(f"Run the E2E export test first; {filename} was not generated.")
    return max(candidates, key=lambda candidate: candidate.stat().st_mtime)


def read_tsv(archive: zipfile.ZipFile, location: str) -> list[list[str]]:
    with archive.open(location) as stream:
        return list(csv.reader(stream.read().decode("utf-8-sig").splitlines(), delimiter="\t"))


def validate_camtrap(path: Path) -> None:
    with tempfile.TemporaryDirectory(prefix="wild-sift-camtrap-") as directory:
        with zipfile.ZipFile(path) as archive:
            archive.extractall(directory)
        descriptor = Path(directory) / "datapackage.json"
        report = validate(descriptor)
        if not report.valid:
            raise ValueError(f"{path.name} failed Frictionless validation:\n{report}")
    print(f"Camtrap DP: {path.name} passed Frictionless validation")


def validate_camtrap_blank_observations(path: Path, expected_count: int) -> None:
    with zipfile.ZipFile(path) as archive:
        rows = list(csv.reader(
            archive.open("observations.csv").read().decode("utf-8-sig").splitlines(),
        ))
    header = rows[0]
    observation_type_index = header.index("observationType")
    count_index = header.index("count")
    blank_rows = [row for row in rows[1:] if row[observation_type_index] == "blank"]
    if len(blank_rows) != expected_count:
        raise ValueError(f"{path.name} should contain {expected_count} blank observations, got {len(blank_rows)}.")
    if any(row[count_index] for row in blank_rows):
        raise ValueError("Blank observations must not contain an individual count.")
    print(f"Camtrap DP: {path.name} blank observations and counts passed")


def validate_dwca(path: Path) -> None:
    with zipfile.ZipFile(path) as archive:
        names = set(archive.namelist())
        if "meta.xml" not in names:
            raise ValueError("DwC-A is missing meta.xml.")
        root = ElementTree.fromstring(archive.read("meta.xml"))
        if root.tag != f"{{{DWCA_NAMESPACE}}}archive":
            raise ValueError("DwC-A meta.xml has an invalid archive namespace.")

        core = root.find("dwc:core", NAMESPACES)
        if core is None or core.get("rowType") != "http://rs.tdwg.org/dwc/terms/Occurrence":
            raise ValueError("DwC-A must declare an Occurrence core.")
        core_location = core.findtext("dwc:files/dwc:location", namespaces=NAMESPACES)
        core_id = core.find("dwc:id", NAMESPACES)
        if not core_location or core_location not in names or core_id is None:
            raise ValueError("DwC-A core file or ID declaration is missing.")

        core_rows = read_tsv(archive, core_location)
        core_header = core_rows[0]
        id_index = int(core_id.get("index", "-1"))
        if id_index < 0 or id_index >= len(core_header):
            raise ValueError("DwC-A core ID index is outside the header.")
        for field in core.findall("dwc:field", NAMESPACES):
            if int(field.get("index", "-1")) >= len(core_header):
                raise ValueError("DwC-A core field index is outside the header.")
        core_ids = [row[id_index] for row in core_rows[1:]]
        if any(not identifier for identifier in core_ids) or len(set(core_ids)) != len(core_ids):
            raise ValueError("DwC-A core IDs must be non-empty and unique.")

        for extension in root.findall("dwc:extension", NAMESPACES):
            location = extension.findtext("dwc:files/dwc:location", namespaces=NAMESPACES)
            core_id_field = extension.find("dwc:coreid", NAMESPACES)
            if not location or location not in names or core_id_field is None:
                raise ValueError("DwC-A extension file or coreid declaration is missing.")
            rows = read_tsv(archive, location)
            extension_header = rows[0]
            reference_index = int(core_id_field.get("index", "-1"))
            if reference_index < 0 or reference_index >= len(extension_header):
                raise ValueError("DwC-A extension coreid index is outside the header.")
            for field in extension.findall("dwc:field", NAMESPACES):
                if int(field.get("index", "-1")) >= len(extension_header):
                    raise ValueError("DwC-A extension field index is outside the header.")
            if any(row[reference_index] not in core_ids for row in rows[1:]):
                raise ValueError("DwC-A extension contains an unknown core ID.")

    print(f"DwC-A: {path.name} archive structure and core references passed")


def validate_workbook(path: Path, expected_species: set[str]) -> None:
    workbook = load_workbook(path, read_only=True, data_only=False)
    try:
        if "调查台账" not in workbook.sheetnames:
            raise ValueError(f"{path.name} is missing the 调查台账 worksheet.")
        rows = workbook["调查台账"].iter_rows(values_only=True)
        headers = next(rows, None)
        data = list(rows)
        if headers is None or "物种中文名" not in headers or "学名" not in headers:
            raise ValueError(f"{path.name} is missing required survey columns.")
        scientific_name_index = headers.index("学名")
        species = {row[scientific_name_index] for row in data if row[scientific_name_index]}
        if not expected_species.issubset(species):
            raise ValueError(f"{path.name} is missing reviewed species: {expected_species - species}")
    finally:
        workbook.close()
    print(f"XLSX: {path.name} opened and reviewed rows passed")


def main(export_root: Path) -> None:
    validate_camtrap(newest_artifact(export_root, "camtrap-dp.zip"))
    validate_camtrap(newest_artifact(export_root, "multi-camtrap-dp.zip"))
    blank_camtrap = newest_artifact(export_root, "17-images-camtrap-dp.zip")
    validate_camtrap(blank_camtrap)
    validate_camtrap_blank_observations(blank_camtrap, 3)
    validate_dwca(newest_artifact(export_root, "dwca.zip"))
    validate_dwca(newest_artifact(export_root, "multi-dwca.zip"))
    validate_workbook(newest_artifact(export_root, "workbook.xlsx"), {'Lynx rufus'})
    validate_workbook(
        newest_artifact(export_root, "multi-workbook.xlsx"),
        {'Panthera uncia', 'Sus scrofa'},
    )


if __name__ == "__main__":
    root = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("test-results")
    main(root)
