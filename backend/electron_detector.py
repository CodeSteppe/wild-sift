import os

os.environ.setdefault("WILD_SIFT_ADAPTER", "backend.speciesnet_adapter:detect")

import uvicorn

from backend.app import app


if __name__ == "__main__":
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=int(os.environ.get("WILD_SIFT_PORT", "8000")),
        log_level="info",
    )
