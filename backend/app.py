import asyncio
import importlib
import inspect
import logging
import os
from collections.abc import Awaitable, Callable
from typing import Any, cast

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field

logger = logging.getLogger("wild_sift.detector")
ADAPTER_SPEC = os.environ.get("WILD_SIFT_ADAPTER", "")
MAX_IMAGE_BYTES = int(os.environ.get("MAX_IMAGE_BYTES", str(25 * 1024 * 1024)))
AdapterResult = list[dict[str, Any]]
Adapter = Callable[[bytes], AdapterResult | Awaitable[AdapterResult]]


class SpeciesPrediction(BaseModel):
    label: str
    confidence: float = Field(ge=0, le=1)
    scientific_name: str | None = Field(default=None, serialization_alias="scientificName")
    taxon_rank: str | None = Field(default=None, serialization_alias="taxonRank")
    source: str


class Detection(BaseModel):
    bbox: list[float] = Field(min_length=4, max_length=4)
    category: str
    species_net_confidence: float = Field(
        ge=0, le=1, serialization_alias="speciesNetConfidence"
    )
    detector_confidence: float | None = Field(
        default=None, ge=0, le=1, serialization_alias="detectorConfidence"
    )
    species_prediction: SpeciesPrediction | None = Field(
        default=None, serialization_alias="speciesPrediction"
    )
    species_candidates: list[SpeciesPrediction] = Field(
        default_factory=list, serialization_alias="speciesCandidates"
    )


class DetectionResponse(BaseModel):
    detections: list[Detection]


def load_adapter() -> tuple[Adapter | None, str]:
    if not ADAPTER_SPEC:
        return None, "not configured"
    module_name, separator, function_name = ADAPTER_SPEC.partition(":")
    if not separator or not module_name or not function_name:
        raise RuntimeError("WILD_SIFT_ADAPTER must use 'module:function' format")
    module = importlib.import_module(module_name)
    adapter = getattr(module, function_name)
    if not callable(adapter):
        raise RuntimeError("Configured inference adapter is not callable")
    version = str(getattr(module, "MODEL_VERSION", function_name))
    return cast(Adapter, adapter), version


adapter, model_version = load_adapter()

app = FastAPI(title="Wild Sift local detector", version="0.1.0")
allowed_origins = os.environ.get(
    "WILD_SIFT_ALLOWED_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173",
).split(",")
if os.environ.get("WILD_SIFT_ALLOW_PRIVATE_NETWORK", "").lower() == "true":
    if "allow_private_network" not in inspect.signature(CORSMiddleware).parameters:
        raise RuntimeError(
            "The installed Starlette CORS middleware does not support private-network access."
        )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
        allow_private_network=True,
    )
else:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
    )


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "ok": adapter is not None,
        "model_version": model_version,
    }


@app.post("/api/detect", response_model=DetectionResponse)
async def detect(request: Request) -> DetectionResponse:
    if adapter is None:
        raise HTTPException(
            status_code=503,
            detail="No inference adapter is configured. Set WILD_SIFT_ADAPTER=module:function.",
        )
    if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() not in {"image/jpeg", "image/pjpeg"}:
        raise HTTPException(status_code=415, detail="Only JPEG images are supported.")

    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > MAX_IMAGE_BYTES:
            raise HTTPException(status_code=413, detail="Image exceeds the configured size limit.")
    try:
        from io import BytesIO

        with Image.open(BytesIO(body)) as image:
            image.verify()
        with Image.open(BytesIO(body)) as image:
            image.load()
    except (UnidentifiedImageError, OSError):
        raise HTTPException(status_code=400, detail="The uploaded file is not a valid JPEG image.")

    try:
        result = await asyncio.to_thread(adapter, bytes(body))
        if inspect.isawaitable(result):
            result = await result
    except Exception as error:
        logger.exception("Inference adapter failed")
        raise HTTPException(status_code=500, detail="Inference failed. Check the local service logs.") from error
    finally:
        del body

    if not isinstance(result, list):
        raise HTTPException(status_code=500, detail="Detector adapter must return a list of detections.")
    detections = []
    for item in result:
        detection = Detection.model_validate(item)
        if detection.category not in {"animal", "person", "vehicle"}:
            raise HTTPException(status_code=500, detail="Inference adapter returned an unsupported category.")
        xmin, ymin, xmax, ymax = detection.bbox
        if not (0 <= xmin <= xmax <= 1 and 0 <= ymin <= ymax <= 1):
            raise HTTPException(status_code=500, detail="Inference adapter returned an invalid normalized box.")
        if (detection.species_prediction or detection.species_candidates) and detection.category != "animal":
            raise HTTPException(status_code=500, detail="Species suggestions are only valid for animal detections.")
        detections.append(detection)
    return DetectionResponse(detections=detections)
