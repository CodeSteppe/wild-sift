from io import BytesIO
import math
from threading import Lock
from typing import Any

from PIL import Image
from speciesnet import DEFAULT_MODEL, SpeciesNetClassifier, SpeciesNetDetector, SpeciesNetEnsemble
from speciesnet.constants import DEFAULT_DETECTION_THRESHOLD_FOR_CLASSIFICATION
from speciesnet.utils import (
    BBox,
    ModelInfo,
    build_classifier_result,
    select_detections_for_classification,
)


model_info = ModelInfo(DEFAULT_MODEL)
if model_info.type_ != "always_crop":
    raise RuntimeError("The configured SpeciesNet model must classify detection crops.")

MODEL_VERSION = f"SpeciesNet {model_info.version}"
MODEL_PATH = str(model_info.classifier.parent)
detector = SpeciesNetDetector(MODEL_PATH)
classifier = SpeciesNetClassifier(MODEL_PATH)
ensemble = SpeciesNetEnsemble(MODEL_PATH, geofence=False)
model_lock = Lock()

_CATEGORIES = {"animal": "animal", "human": "person", "vehicle": "vehicle"}
_TAXONOMIC_RANKS = ("class", "order", "family", "genus", "species")
_NON_SPECIES_LABELS = {"animal", "blank", "human", "no cv result", "vehicle"}


def _classification_confidence(classification: dict[str, Any]) -> float:
    try:
        confidence = float(classification["score"])
    except (KeyError, TypeError, ValueError) as error:
        raise RuntimeError("SpeciesNet returned an invalid classification confidence.") from error
    if not math.isfinite(confidence) or not 0 <= confidence <= 1:
        raise RuntimeError("SpeciesNet returned an invalid classification confidence.")
    return confidence


def _species_prediction(classification: Any) -> dict[str, Any] | None:
    if not isinstance(classification, dict):
        return None

    label = classification.get("class")
    if not isinstance(label, str) or not label:
        raise RuntimeError("SpeciesNet returned a classification without a label.")
    parts = label.split(";")
    if len(parts) != 7:
        raise RuntimeError("SpeciesNet returned a classification with an invalid taxonomy label.")

    confidence = _classification_confidence(classification)

    taxonomy = [
        (rank, value)
        for rank, value in zip(_TAXONOMIC_RANKS, parts[1:6], strict=True)
        if value
    ]
    taxon_rank, taxon_name = taxonomy[-1] if taxonomy else (None, None)
    common_name = parts[6].replace("_", " ").strip()
    if common_name.casefold() in _NON_SPECIES_LABELS:
        return None

    scientific_name = " ".join(part for part in parts[4:6] if part) or None
    display_name = common_name or scientific_name or taxon_name
    if not display_name:
        return None

    return {
        "label": display_name,
        "confidence": confidence,
        "scientific_name": scientific_name,
        "taxon_rank": taxon_rank,
        "source": str(classification.get("source", "classifier")),
    }


def _species_candidates(classifications: Any) -> list[dict[str, Any]]:
    if classifications is None:
        return []
    if not isinstance(classifications, dict):
        raise RuntimeError("SpeciesNet returned invalid raw classification candidates.")

    labels = classifications.get("classes")
    scores = classifications.get("scores")
    if not isinstance(labels, list) or not isinstance(scores, list) or len(labels) != len(scores):
        raise RuntimeError("SpeciesNet returned invalid raw classification candidates.")

    candidates = []
    for label, score in zip(labels, scores, strict=True):
        candidate = _species_prediction({
            "class": label,
            "score": score,
            "source": "classifier_candidate",
        })
        if candidate and candidate["taxon_rank"] == "species":
            candidates.append(candidate)
    return candidates


def _xywh_to_xyxy(bbox: list[float]) -> list[float]:
    if len(bbox) != 4 or not all(math.isfinite(float(value)) for value in bbox):
        raise RuntimeError("SpeciesNet returned an invalid bounding box.")
    xmin, ymin, width, height = (float(value) for value in bbox)
    x1 = max(0.0, min(1.0, xmin))
    y1 = max(0.0, min(1.0, ymin))
    x2 = max(x1, min(1.0, xmin + width))
    y2 = max(y1, min(1.0, ymin + height))
    return [x1, y1, x2, y2]


def detect(image_bytes: bytes) -> list[dict[str, Any]]:
    with Image.open(BytesIO(image_bytes)) as source:
        image = source.convert("RGB")

    filepath = "in-memory"
    with model_lock:
        detector_result = detector.predict(filepath, detector.preprocess(image))
        detections = detector_result.get("detections")
        if not isinstance(detections, list):
            raise RuntimeError(
                f"SpeciesNet detector failed: {detector_result.get('failures', 'no detections returned')}"
            )

        classified_indices = select_detections_for_classification(
            detections, DEFAULT_DETECTION_THRESHOLD_FOR_CLASSIFICATION
        )
        bboxes = [BBox(*detections[index]["bbox"]) for index in classified_indices]
        classifier_input = classifier.preprocess(image, bboxes=bboxes)
        classifier_prediction = classifier.predict(
            filepath, classifier_input, num_classes=5
        )
        if "failures" in classifier_prediction:
            raise RuntimeError(
                f"SpeciesNet classifier failed: {classifier_prediction['failures']}"
            )

        classifier_result = build_classifier_result(
            classifier_prediction,
            detections,
            classified_indices,
            whole_image=False,
        )
        prediction = ensemble.combine(
            filepaths=[filepath],
            classifier_results={filepath: classifier_result},
            detector_results={filepath: detector_result},
            geolocation_results={filepath: {}},
            max_classifications_per_detection=5,
        )[0]

    classified_detections = prediction.get("detections")
    if not isinstance(classified_detections, list) or len(classified_detections) != len(detections):
        raise RuntimeError("SpeciesNet returned an unexpected number of detections.")

    output = []
    for detection, classified in zip(detections, classified_detections, strict=True):
        category = _CATEGORIES.get(detection.get("label"))
        if category is None:
            raise RuntimeError(f"SpeciesNet returned an unsupported category: {detection.get('label')}")

        classification = classified.get("processed_classification")
        if not isinstance(classification, dict):
            continue
        result: dict[str, Any] = {
            "bbox": _xywh_to_xyxy(detection["bbox"]),
            "category": category,
            "species_net_confidence": _classification_confidence(classification),
            "detector_confidence": float(detection["conf"]),
        }
        if category == "animal":
            species_prediction = _species_prediction(classification)
            if species_prediction:
                result["species_prediction"] = species_prediction
            if not species_prediction or species_prediction["taxon_rank"] != "species":
                species_candidates = _species_candidates(
                    classified.get("raw_classifications")
                )
                if species_candidates:
                    result["species_candidates"] = species_candidates
        output.append(result)
    return output
