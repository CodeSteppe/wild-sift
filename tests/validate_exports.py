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
        return list(csv.reader(stream.read().decode("utf-8").splitlines(), delimiter="\t"))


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

    print("DwC-A: archive structure and core references passed")


def main(export_root: Path) -> None:
    camtrap_path = newest_artifact(export_root, "camtrap-dp.zip")
    with tempfile.TemporaryDirectory(prefix="wild-sift-camtrap-") as directory:
        with zipfile.ZipFile(camtrap_path) as archive:
            archive.extractall(directory)
        descriptor = Path(directory) / "datapackage.json"
        report = validate(descriptor)
        if not report.valid:
            raise ValueError(f"Camtrap DP failed Frictionless validation:\n{report}")
    print("Camtrap DP: Frictionless profile and resource validation passed")

    validate_dwca(newest_artifact(export_root, "dwca.zip"))

    workbook_path = newest_artifact(export_root, "workbook.xlsx")
    workbook = load_workbook(workbook_path, read_only=True, data_only=False)
    try:
        if "调查台账" not in workbook.sheetnames:
            raise ValueError("Excel export is missing the 调查台账 worksheet.")
        rows = workbook["调查台账"].iter_rows(values_only=True)
        headers = next(rows, None)
        data = list(rows)
        if headers is None or "物种中文名" not in headers or "学名" not in headers:
            raise ValueError("Excel worksheet is missing required survey columns.")
        if not data or "Bobcat" not in data[0]:
            raise ValueError("Excel worksheet is missing the reviewed annotation.")
    finally:
        workbook.close()
    print("XLSX: OpenPyXL opened the workbook and verified the review row")


if __name__ == "__main__":
    root = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("test-results")
    main(root)
