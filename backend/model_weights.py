import hashlib
import logging
import os
import shutil
import tempfile
from pathlib import Path
from urllib.request import urlopen


logger = logging.getLogger("wild_sift.detector")


def ensure_file(path: Path, url: str, expected_sha256: str) -> None:
    if path.exists():
        with path.open("rb") as source:
            actual_sha256 = hashlib.file_digest(source, "sha256").hexdigest()
        if actual_sha256 != expected_sha256:
            raise RuntimeError(f"Model file checksum mismatch: {path}. Remove it and retry.")
        return

    path.parent.mkdir(parents=True, exist_ok=True)
    logger.info("Downloading MegaDetector model file: %s", path.name)
    fd, temporary_name = tempfile.mkstemp(prefix=path.name + ".", suffix=".part", dir=path.parent)
    temporary = Path(temporary_name)
    try:
        with os.fdopen(fd, "wb") as target, urlopen(url, timeout=120) as source:
            shutil.copyfileobj(source, target)
        with temporary.open("rb") as source:
            actual_sha256 = hashlib.file_digest(source, "sha256").hexdigest()
        if actual_sha256 != expected_sha256:
            raise RuntimeError(f"Downloaded model file checksum mismatch: {path.name}")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def ensure_model_files(checkpoints: Path) -> None:
    ensure_file(
        checkpoints / "config_v9s.yaml",
        "https://zenodo.org/records/15178680/files/config_v9s.yaml?download=1",
        "60822f35c1ec879811ad54a22b03d46f2e8ccd998f86bc97ab4ec6963e588477",
    )
    ensure_file(
        checkpoints / "MDV6-mit-yolov9-c.ckpt",
        "https://zenodo.org/records/15398270/files/MDV6-mit-yolov9-c.ckpt?download=1",
        "de7b33c5ae5e974b7ed79484b04ca67d412e9aa4e17a9f046076c48804a2f214",
    )
