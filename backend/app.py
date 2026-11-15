import importlib
import logging
import os
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field

logger = logging.getLogger("wild_sift.detector")
ADAPTER_SPEC = os.environ.get("MEGADETECTOR_ADAPTER", "")
MAX_IMAGE_BYTES = int(os.environ.get("MAX_IMAGE_BYTES", str(25 * 1024 * 1024)))


class Detection(BaseModel):
    bbox: list[float] = Field(min_length=4, max_length=4)
    category: str
    confidence: float = Field(ge=0, le=1)


class DetectionResponse(BaseModel):
    detections: list[Detection]


def load_adapter():
    if not ADAPTER_SPEC:
        return None
    module_name, separator, function_name = ADAPTER_SPEC.partition(":")
    if not separator or not module_name or not function_name:
        raise RuntimeError("MEGADETECTOR_ADAPTER must use 'module:function' format")
    module = importlib.import_module(module_name)
    adapter = getattr(module, function_name)
    if not callable(adapter):
        raise RuntimeError("Configured MegaDetector adapter is not callable")
    return adapter


adapter = load_adapter()

app = FastAPI(title="Wild Sift local detector", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.environ.get(
        "WILD_SIFT_ALLOWED_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173",
    ).split(","),
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "ok": adapter is not None,
        "model_version": "MegaDetector adapter ready" if adapter else "not configured",
    }


@app.post("/api/detect", response_model=DetectionResponse)
async def detect(request: Request) -> DetectionResponse:
    if adapter is None:
        raise HTTPException(
            status_code=503,
            detail="No MegaDetector adapter is configured. Set MEGADETECTOR_ADAPTER=module:function.",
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
        result = adapter(bytes(body))
        if hasattr(result, "__await__"):
            result = await result
    except Exception as error:
        logger.exception("MegaDetector adapter failed")
        raise HTTPException(status_code=500, detail="Detector adapter failed. Check the local service logs.") from error
    finally:
        del body

    if not isinstance(result, list):
        raise HTTPException(status_code=500, detail="Detector adapter must return a list of detections.")
    detections = []
    for item in result:
        detection = Detection.model_validate(item)
        if detection.category not in {"animal", "person", "vehicle"}:
            raise HTTPException(status_code=500, detail="Detector adapter returned an unsupported category.")
        xmin, ymin, xmax, ymax = detection.bbox
        if not (0 <= xmin <= xmax <= 1 and 0 <= ymin <= ymax <= 1):
            raise HTTPException(status_code=500, detail="Detector adapter returned an invalid normalized box.")
        detections.append(detection)
    return DetectionResponse(detections=detections)
