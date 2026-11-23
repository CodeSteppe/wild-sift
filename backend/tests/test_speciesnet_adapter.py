import importlib.util
import sys
import types
import unittest
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from PIL import Image


@dataclass(frozen=True)
class FakeBBox:
    xmin: float
    ymin: float
    width: float
    height: float


class FakeModelInfo:
    version = "4.0.3a"
    type_ = "always_crop"
    classifier = Path("/model/speciesnet.pt")

    def __init__(self, model_name):
        self.model_name = model_name


class FakeDetector:
    instances = []
    detections = [
        {
            "category": "1",
            "label": "animal",
            "conf": 0.9,
            "bbox": [0.1, 0.2, 0.3, 0.4],
        },
        {
            "category": "3",
            "label": "vehicle",
            "conf": 0.75,
            "bbox": [0.5, 0.1, 0.2, 0.3],
        },
        {
            "category": "2",
            "label": "human",
            "conf": 0.8,
            "bbox": [0.2, 0.2, 0.2, 0.2],
        },
    ]

    def __init__(self, model_name):
        self.model_name = model_name
        self.calls = 0
        self.__class__.instances.append(self)

    def preprocess(self, image):
        self.image_mode = image.mode
        return image

    def predict(self, filepath, image):
        self.calls += 1
        return {"filepath": filepath, "detections": self.detections}


class FakeClassifier:
    def __init__(self, model_name):
        self.model_name = model_name
        self.bboxes = []

    def preprocess(self, image, bboxes):
        self.bboxes = bboxes
        return bboxes

    def predict(self, filepath, images, num_classes):
        label = "uuid;mammalia;carnivora;felidae;panthera;leo;lion"
        return {
            "filepath": filepath,
            "classifications_list": [
                {"classes": [label], "scores": [0.93]} for _ in images
            ],
        }


class FakeEnsemble:
    def __init__(self, model_name, geofence):
        self.model_name = model_name
        self.geofence = geofence

    def combine(self, filepaths, classifier_results, detector_results, geolocation_results, **kwargs):
        filepath = filepaths[0]
        detections = classifier_results[filepath]["detections"]
        for detection in detections:
            raw = detection.get("raw_classifications")
            if raw:
                detection["processed_classification"] = {
                    "class": raw["classes"][0],
                    "score": raw["scores"][0],
                    "source": "classifier",
                }
        return [{"filepath": filepath, "detections": detections}]


def select_detections(detections, detection_threshold):
    return [
        index
        for index, detection in enumerate(detections)
        if detection["conf"] >= detection_threshold
    ]


def build_classifier_result(prediction, detections, classified_indices, whole_image):
    result_detections = [dict(detection) for detection in detections]
    for index, classification in zip(
        classified_indices, prediction["classifications_list"], strict=True
    ):
        result_detections[index]["raw_classifications"] = classification
    return {"filepath": prediction["filepath"], "detections": result_detections}


class SpeciesNetAdapterTest(unittest.TestCase):
    def setUp(self):
        FakeDetector.instances.clear()
        FakeDetector.detections = [
            dict(detection) for detection in FakeDetector.__dict__["detections"]
        ]
        speciesnet = types.ModuleType("speciesnet")
        speciesnet.__path__ = []
        speciesnet.DEFAULT_MODEL = "kaggle:google/speciesnet/test"
        speciesnet.SpeciesNetDetector = FakeDetector
        speciesnet.SpeciesNetClassifier = FakeClassifier
        speciesnet.SpeciesNetEnsemble = FakeEnsemble
        constants = types.ModuleType("speciesnet.constants")
        constants.DEFAULT_DETECTION_THRESHOLD_FOR_CLASSIFICATION = 0.1
        utils = types.ModuleType("speciesnet.utils")
        utils.BBox = FakeBBox
        utils.ModelInfo = FakeModelInfo
        utils.select_detections_for_classification = select_detections
        utils.build_classifier_result = build_classifier_result
        self.patcher = patch.dict(
            sys.modules,
            {
                "speciesnet": speciesnet,
                "speciesnet.constants": constants,
                "speciesnet.utils": utils,
            },
        )
        self.patcher.start()
        self.addCleanup(self.patcher.stop)
        path = Path(__file__).resolve().parents[1] / "speciesnet_adapter.py"
        spec = importlib.util.spec_from_file_location("test_speciesnet_adapter", path)
        self.adapter = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.adapter)

    def test_returns_boxes_and_speciesnet_suggestions(self):
        source = BytesIO()
        Image.new("RGB", (200, 100)).save(source, format="JPEG")

        result = self.adapter.detect(source.getvalue())

        self.assertEqual(len(result), 3)
        self.assertEqual(result[0]["bbox"][:3], [0.1, 0.2, 0.4])
        self.assertAlmostEqual(result[0]["bbox"][3], 0.6)
        self.assertEqual(result[0]["category"], "animal")
        self.assertEqual(result[0]["species_net_confidence"], 0.93)
        self.assertEqual(result[0]["detector_confidence"], 0.9)
        self.assertNotIn("confidence", result[0])
        self.assertEqual(
            result[0]["species_prediction"],
            {
                "label": "lion",
                "confidence": 0.93,
                "scientific_name": "panthera leo",
                "taxon_rank": "species",
                "source": "classifier",
            },
        )
        self.assertEqual(result[1]["category"], "vehicle")
        self.assertEqual(result[1]["species_net_confidence"], 0.93)
        self.assertEqual(result[1]["detector_confidence"], 0.75)
        self.assertNotIn("species_prediction", result[1])
        self.assertEqual(result[2]["category"], "person")
        self.assertEqual(result[2]["species_net_confidence"], 0.93)
        self.assertEqual(result[2]["detector_confidence"], 0.8)
        self.assertNotIn("species_prediction", result[2])
        self.assertEqual(self.adapter.classifier.bboxes[0], FakeBBox(0.1, 0.2, 0.3, 0.4))
        self.assertFalse(self.adapter.ensemble.geofence)

    def test_exposes_raw_species_candidates_when_ensemble_rolls_up(self):
        self.adapter.detector.detections = [
            {
                "category": "1",
                "label": "animal",
                "conf": 0.9,
                "bbox": [0.1, 0.2, 0.3, 0.4],
            }
        ]
        source = BytesIO()
        Image.new("RGB", (200, 100)).save(source, format="JPEG")
        raw_prediction = {
            "filepath": "in-memory",
            "classifications_list": [
                {
                    "classes": [
                        "snow;mammalia;carnivora;felidae;panthera;uncia;snow leopard",
                        "leopard;mammalia;carnivora;felidae;panthera;pardus;leopard",
                        "cat;mammalia;carnivora;felidae;;;cat family",
                    ],
                    "scores": [0.52212, 0.08646, 0.04],
                }
            ],
        }

        def roll_up(filepaths, classifier_results, **kwargs):
            filepath = filepaths[0]
            detections = classifier_results[filepath]["detections"]
            detections[0]["processed_classification"] = {
                "class": "panthera;mammalia;carnivora;felidae;panthera;;panthera species",
                "score": 0.68899,
                "source": "classifier+rollup_to_genus",
            }
            return [{"filepath": filepath, "detections": detections}]

        with (
            patch.object(self.adapter.classifier, "predict", return_value=raw_prediction),
            patch.object(self.adapter.ensemble, "combine", side_effect=roll_up),
        ):
            result = self.adapter.detect(source.getvalue())

        self.assertEqual(result[0]["species_prediction"]["label"], "panthera species")
        self.assertEqual(
            [candidate["label"] for candidate in result[0]["species_candidates"]],
            ["snow leopard", "leopard"],
        )
        self.assertEqual(
            result[0]["species_candidates"][0],
            {
                "label": "snow leopard",
                "confidence": 0.52212,
                "scientific_name": "panthera uncia",
                "taxon_rank": "species",
                "source": "classifier_candidate",
            },
        )

    def test_reuses_loaded_models_and_handles_no_detections(self):
        source = BytesIO()
        Image.new("RGB", (80, 60)).save(source, format="JPEG")
        detector = self.adapter.detector

        self.adapter.detect(source.getvalue())
        self.adapter.detect(source.getvalue())
        self.assertEqual(detector.calls, 2)
        self.assertEqual(len(FakeDetector.instances), 1)

        detector.detections = []
        self.assertEqual(self.adapter.detect(source.getvalue()), [])


if __name__ == "__main__":
    unittest.main()
