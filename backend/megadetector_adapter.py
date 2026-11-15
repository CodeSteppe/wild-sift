from io import BytesIO
from pathlib import Path
from threading import Lock

import numpy as np
import torch
from PIL import Image
from PytorchWildlife.models.detection import MegaDetectorV6MIT

from backend.model_weights import ensure_model_files


MODEL_VERSION = "MDV6-mit-yolov9-c"
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"


class CachedMegaDetector(MegaDetectorV6MIT):
    def _load_model(self, weights=None, device="cpu", url=None):
        # PyTorch-Wildlife otherwise reloads the weights for every image.
        if not hasattr(self, "model"):
            super()._load_model(weights=weights, device=device, url=url)
            self.model.eval()


ensure_model_files(Path(torch.hub.get_dir()) / "checkpoints")
model = CachedMegaDetector(device=DEVICE, version=MODEL_VERSION)
model._load_model(weights=model.weights, device=model.device, url=model.url)
model_lock = Lock()


def detect(image_bytes: bytes) -> list[dict]:
    with Image.open(BytesIO(image_bytes)) as image:
        rgb = image.convert("RGB")
        width, height = rgb.size
        image_array = np.asarray(rgb)

    with model_lock:
        result = model.single_image_detection(
            image_array, img_path="memory", det_conf_thres=0.005
        )

    detections = result["detections"]
    output = []
    for box, confidence, class_id in zip(
        detections.xyxy, detections.confidence, detections.class_id, strict=True
    ):
        category = model.CLASS_NAMES[int(class_id)]
        x1, y1, x2, y2 = (float(value) for value in box)
        output.append(
            {
                "bbox": [
                    max(0.0, min(1.0, x1 / width)),
                    max(0.0, min(1.0, y1 / height)),
                    max(0.0, min(1.0, x2 / width)),
                    max(0.0, min(1.0, y2 / height)),
                ],
                "category": category,
                "confidence": float(confidence),
            }
        )
    return output
