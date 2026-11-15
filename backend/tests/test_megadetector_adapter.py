import importlib.util
import sys
import types
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from PIL import Image


class FakeModel:
    CLASS_NAMES = {0: "animal", 1: "person", 2: "vehicle"}

    def __init__(self, device, version):
        self.weights = None
        self.device = device
        self.url = "test"
        self.loads = 0

    def _load_model(self, weights=None, device="cpu", url=None):
        self.loads += 1
        self.model = types.SimpleNamespace(eval=lambda: setattr(self, "evaluated", True))

    def single_image_detection(self, image, img_path, det_conf_thres):
        self._load_model(self.weights, self.device, self.url)
        self.image_size = image.size
        self.threshold = det_conf_thres
        return {
            "detections": types.SimpleNamespace(
                xyxy=[[-5, 25, 100, 110], [20, 10, 40, 30]],
                confidence=[0.8, 0.6],
                class_id=[0, 2],
            )
        }


class AdapterTest(unittest.TestCase):
    def setUp(self):
        numpy = types.ModuleType("numpy")
        numpy.asarray = lambda image: image
        torch = types.ModuleType("torch")
        torch.cuda = types.SimpleNamespace(is_available=lambda: False)
        torch.hub = types.SimpleNamespace(get_dir=lambda: "test-model-cache")
        detection = types.ModuleType("PytorchWildlife.models.detection")
        detection.MegaDetectorV6MIT = FakeModel
        modules = {
            "numpy": numpy,
            "torch": torch,
            "PytorchWildlife": types.ModuleType("PytorchWildlife"),
            "PytorchWildlife.models": types.ModuleType("PytorchWildlife.models"),
            "PytorchWildlife.models.detection": detection,
        }
        self.patcher = patch.dict(sys.modules, modules)
        self.patcher.start()
        self.addCleanup(self.patcher.stop)
        weights_patcher = patch("backend.model_weights.ensure_model_files")
        weights_patcher.start()
        self.addCleanup(weights_patcher.stop)
        path = Path(__file__).resolve().parents[1] / "megadetector_adapter.py"
        spec = importlib.util.spec_from_file_location("test_adapter", path)
        self.adapter = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.adapter)

    def test_normalizes_and_clips_boxes_and_reuses_model(self):
        source = BytesIO()
        Image.new("RGB", (200, 100)).save(source, format="JPEG")

        result = self.adapter.detect(source.getvalue())
        self.adapter.detect(source.getvalue())

        self.assertEqual(result[0]["bbox"], [0.0, 0.25, 0.5, 1.0])
        self.assertEqual(result[0]["category"], "animal")
        self.assertEqual(result[1]["bbox"], [0.1, 0.1, 0.2, 0.3])
        self.assertEqual(result[1]["category"], "vehicle")
        self.assertEqual(self.adapter.model.loads, 1)
        self.assertTrue(self.adapter.model.evaluated)
        self.assertEqual(self.adapter.model.threshold, 0.005)


if __name__ == "__main__":
    unittest.main()
