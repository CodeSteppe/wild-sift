import os
import sys

if getattr(sys, "frozen", False):
    os.add_dll_directory(sys._MEIPASS)
    torch_lib_dir = os.path.join(sys._MEIPASS, "torch", "lib")
    if os.path.isdir(torch_lib_dir):
        os.add_dll_directory(torch_lib_dir)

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
