import hashlib
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from backend.model_weights import ensure_file


class ModelWeightsTest(unittest.TestCase):
    def test_downloads_only_verified_content(self):
        data = b"model content"
        digest = hashlib.sha256(data).hexdigest()
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "model.ckpt"
            with patch("backend.model_weights.urlopen", return_value=BytesIO(data)):
                ensure_file(target, "https://example.test/model", digest)
            self.assertEqual(target.read_bytes(), data)
            with patch("backend.model_weights.urlopen", side_effect=AssertionError("unexpected download")):
                ensure_file(target, "https://example.test/model", digest)

    def test_rejects_bad_download_and_existing_file(self):
        digest = hashlib.sha256(b"expected").hexdigest()
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "model.ckpt"
            with patch("backend.model_weights.urlopen", return_value=BytesIO(b"bad")):
                with self.assertRaisesRegex(RuntimeError, "checksum mismatch"):
                    ensure_file(target, "https://example.test/model", digest)
            self.assertEqual(list(Path(directory).iterdir()), [])
            target.write_bytes(b"bad")
            with self.assertRaisesRegex(RuntimeError, "checksum mismatch"):
                ensure_file(target, "https://example.test/model", digest)


if __name__ == "__main__":
    unittest.main()
