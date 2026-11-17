import unittest
from io import BytesIO
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

import backend.app as detector_app


class DetectorApiTest(unittest.TestCase):
    def test_returns_species_prediction_with_frontend_field_names(self):
        source = BytesIO()
        Image.new("RGB", (20, 20)).save(source, format="JPEG")
        adapter_result = [
            {
                "bbox": [0.1, 0.2, 0.8, 0.9],
                "category": "animal",
                "species_net_confidence": 0.87,
                "detector_confidence": 0.72,
                "species_prediction": {
                    "label": "snow leopard",
                    "confidence": 0.93,
                    "scientific_name": "Panthera uncia",
                    "taxon_rank": "species",
                    "source": "classifier",
                },
            }
        ]

        with patch.object(detector_app, "adapter", lambda image_bytes: adapter_result):
            response = TestClient(detector_app.app).post(
                "/api/detect",
                content=source.getvalue(),
                headers={"Content-Type": "image/jpeg"},
            )

        self.assertEqual(response.status_code, 200)
        detection = response.json()["detections"][0]
        self.assertEqual(detection["speciesNetConfidence"], 0.87)
        self.assertEqual(detection["detectorConfidence"], 0.72)
        self.assertNotIn("confidence", detection)
        self.assertEqual(
            detection["speciesPrediction"],
            {
                "label": "snow leopard",
                "confidence": 0.93,
                "scientificName": "Panthera uncia",
                "taxonRank": "species",
                "source": "classifier",
            },
        )


if __name__ == "__main__":
    unittest.main()
