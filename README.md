# Wild Sift

[English](README.md) | [简体中文](README.zh-CN.md)

Wild Sift is a local-first camera-trap image review and annotation workbench. The browser app reads images in the browser; the Electron desktop app stores local paths to original images so they can be reopened with the project. Project data, sites, detection boxes, model suggestions, and annotations are stored in local IndexedDB. The app does not upload images automatically.

For day-to-day use of the desktop app, see the [English user guide](docs/user-guide.md) ([简体中文](docs/user-guide.zh-CN.md)).

> Do not process sensitive images in public demo deployments. The demo project uses synthetic metadata and contains no photographs from protected areas.

## What it does

- Organize camera-trap surveys, import site lists from CSV, and review JPG/JPEG images.
- Annotate animal, person, and vehicle detections, including multiple targets in one image.
- Run the SpeciesNet detector locally and review its species suggestions before saving annotations.
- Inspect site locations on an offline map, review data-quality warnings, and export Camtrap DP, DwC-A, Excel, or project backups.
- Keep original photos on their source storage; exported data and project backups contain metadata, not image files.

## Development

The web app requires Node.js 20.19+ or 22.12+. Python 3.12 is used for backend tests and the local detector.

```sh
npm install
npm run dev
```

Create a production build and serve it locally:

```sh
npm run build
npm run preview
```

### Tests

```sh
python3.12 -m venv .venv-test
.venv-test/bin/python -m pip install -r backend/requirements.txt -r backend/requirements-test.txt
npx playwright install chromium
PYTHON="$PWD/.venv-test/bin/python" npm test
```

`npm test` runs the unit tests, end-to-end tests, and export-format validation. The export checks validate Camtrap DP with Frictionless, inspect DwC-A `meta.xml`, field indexes, and extension references, and reopen Excel files with OpenPyXL. End-to-end test exports are written to the Git-ignored `test-results/` directory. Run `npm run test:unit` or `npm run test:e2e` to select a subset.

Camtrap DP 1.0.2 profiles and table schemas are fetched from official versioned URLs, so export-standard validation requires network access. The GitHub Actions CI workflow runs the frontend build, unit and end-to-end tests, export validation, and Python backend tests on pushes and pull requests. The separate desktop-build workflow is manually triggered; it creates unsigned macOS and Windows installers (no Linux package) and retains the artifacts for 7 days.

Run the Python backend tests separately:

```sh
.venv-test/bin/python -m unittest discover -s backend/tests -v
```

Windows PowerShell:

```powershell
py -3.12 -m venv .venv-test
.\.venv-test\Scripts\python.exe -m pip install -r backend\requirements.txt -r backend\requirements-test.txt
npx playwright install chromium
$env:PYTHON = (Join-Path (Get-Location).Path '.venv-test\Scripts\python.exe')
npm test
.\.venv-test\Scripts\python.exe -m unittest discover -s backend/tests -v
```

The frontend is a static Vue app and can be deployed to static hosting such as GitHub Pages or Vercel. Projects created in a browser are stored in that browser's IndexedDB; clearing site data deletes their metadata. JSON backups can move metadata between installations but do not include photos. After restoring a backup, select the source images again to preview or run detection.

## Review workflow

1. Create a survey project and optionally import site records from CSV.
2. Select JPG/JPEG files or a folder. The browser app requires the images to be selected again after a reload or restart. The Electron app remembers the local file paths and can reopen images while the files remain available. If a file is moved or renamed, use **Link to this record** in the review area to select it again without losing annotations.
3. Review filenames, camera IDs, and capture times; record the classification, species, and site. The wall view is paginated (20 images per page by default). Select multiple images to run detection, delete records, mark whole images as blank, edit notes, or clear annotations. For images with multiple detection boxes, annotate each target separately. Mark an individual false detection as a false positive; mark the whole image as blank only if it contains no real target. Drafts are preserved when switching targets. Saving submits completed annotations while unfinished targets remain pending review. Camera, time, and site metadata are shared by all targets in an image.
4. Optionally run the local SpeciesNet service to detect animals, people, and vehicles and suggest animal species. When the combined confidence meets the configured threshold, a suggestion can be added to an unsaved draft. A person must verify and save it before it becomes a reviewed annotation.
5. Review data-quality warnings and export Camtrap DP, DwC-A, an Excel log, or a project backup. Whole-image blank records are exported as `blank` in Camtrap DP; false-positive boxes are excluded from observation exports. DwC-A exports animal Occurrences only. The Excel log retains reviewed false-positive markers. Original images are never included in exports.

Camtrap DP creates a separate `observations` row for each real detection box. Rows can share a `mediaID` and record their own species, count, and bounding box. Manually added species are also separate rows, without a bounding box or model confidence. False-positive boxes are excluded; a whole-image blank is exported as `observationType=blank`. DwC-A creates a separate `MachineObservation` Occurrence core row for each confirmed animal observation and links each row to the same image through the Multimedia extension. The `measurementOrFact` extension stores normalized bounding boxes and available MegaDetector / SpeciesNet confidence values. Historical image-level annotations continue to export using their existing values.

Camtrap DP 1.0.2 requires fields in deployment, media, and observation tables. If site, deployment dates, valid capture times/time zones, or media paths are missing, the export page shows a warning but still allows file generation; such packages may not pass the official validator. The camera time zone and separate data and media licenses can be edited in project export settings. DwC-A applies the data license to Occurrence and the media license to Multimedia; Camtrap DP includes scoped licenses only when both are public. Time-zone and license quality warnings open those settings, project-level site/deployment warnings open the relevant site on the map, and image-level warnings open the corresponding image.

The export page's reviewed-image count is not the row count for every format: Camtrap DP `media.csv` has one row per reviewed image, while `observations.csv` represents whole-image blanks and excludes individual false positives. DwC-A Occurrence contains animal observations only, with bounding boxes and confidence values in `measurementOrFact.txt`. The Excel log lists reviewed observations and includes false-positive markers. Camtrap DP CSV and DwC-A text tables use UTF-8 with a BOM for easier use of non-ASCII text in Excel.

Keyboard shortcuts: `Space` saves and moves to the next image, `D` marks the image as blank and moves to the next, `A`/`P`/`V` select animal/person/vehicle, `←`/`→` change images, and `S` saves.

## Local SpeciesNet service

The inference service binds to the local interface. It processes each JPEG in memory without writing the image to disk. [SpeciesNet](https://github.com/google/cameratrapai) uses MegaDetector to detect animals, people, and vehicles, then suggests species for animal boxes. Predictions are saved as unreviewed model suggestions; they do not become confirmed annotations automatically.

The review UI uses an included offline catalog to show Chinese and English SpeciesNet names. Selecting a suggestion saves its Chinese common name, English common name, and scientific name separately. Names not in the catalog remain in English. Excel exports these names in separate columns; Camtrap DP and DwC-A do not have a dedicated English common-name field, so the English name is included in remarks. The default model covers more than 2,000 species and higher taxonomic levels, but a specific image may only be classified to a broader level. Verify all predictions manually.

Chinese common names are prioritized from the `authoritative` names in Tropicals Editors' [Tropicals Datasets: Species Checklist 2026 Edition v2.0.0](https://doi.org/10.5281/zenodo.20377811), licensed under CC BY 4.0. To extend SpeciesNet coverage, the catalog also includes Wikidata Chinese labels and aliases (CC0), Chinese Wikipedia titles (CC BY-SA 4.0), iNaturalist Taxonomy Chinese common names (released through Catalogue of Life, CC BY 4.0), IOC World Bird List v15.2 multilingual Chinese names (CC BY 3.0), GBIF Backbone Chinese common names (CC BY 4.0), and Tropicals names marked `aligned`, `provisional`, or `unassessed`. The catalog currently covers all 2,064 scientific names in SpeciesNet v4.0.3a. For 64 species without a reliable published Chinese name, a machine-translated name derived from SpeciesNet's English label is provided and marked `nameType: "machine-translated"` and `confidence: "provisional"`. These are temporary translations, not verified or authoritative common names. `coverage.provisionalMachineTranslations` reports their number; `coverage.complete` means only that every species has a displayable name.

Download and build the catalog:

```sh
curl --fail --location --output /tmp/species.csv.gz https://cdn.tropicals.cn/datasets/2026-10-02/species.csv.gz
python3 scripts/build_species_name_catalog.py --species-csv /tmp/species.csv.gz --allow-incomplete
```

The catalog-generation script verifies the Tropicals snapshot SHA-256 and merges sourced supplemental names from `src/data/species-name-supplement.json`. By default, generation requires complete coverage of the current SpeciesNet taxonomy; use `--allow-incomplete` only when supplemental data is not yet complete. When updating a dataset or SpeciesNet version, review source licenses, versions, checksums, and taxonomy paths before regenerating the catalog.

The class/order/family/genus picker uses the locally bundled `src/data/species-taxonomy.json`, derived from the SpeciesNet v4.0.3a taxonomy and the Chinese-name catalog. After installing the corresponding model and regenerating the name catalog, run `node scripts/build-taxonomy.mjs` to rebuild it.

For animal classifications, the configured SpeciesNet combined-confidence threshold controls display of the combined suggestion and detection boxes. If the combined result backs off to a broader level such as genus or family, the classifier's original fine-grained species candidates may also be shown. Candidate scores are not taxonomically combined and must not be compared directly with the combined confidence; they are for manual review and selection only. Detections containing these candidates are kept for review but are not automatically accepted as annotations. For people, vehicles, and other non-animal classifications, detection boxes and MegaDetector confidence remain visible; SpeciesNet species suggestions and the threshold do not apply.

On first launch, the service downloads the SpeciesNet classifier and MegaDetector weights from Kaggle (about 490 MB) and caches them under `backend/models/speciesnet/`. Inference runs locally after download. Original images are not sent to the cloud during inference. The service uses CUDA, Apple MPS when available, or CPU otherwise; CPU inference may be slow. Model, model-code, and dependency licenses may differ. Review each license before redistribution or commercial use.

### Run the detector separately

On macOS/Linux (from the repository root; Python 3.12 recommended):

```sh
python3.12 -m venv .venv-detector
.venv-detector/bin/python -m pip install -r backend/requirements-detector.txt
WILD_SIFT_ADAPTER=backend.speciesnet_adapter:detect \
KAGGLEHUB_CACHE="$PWD/backend/models/speciesnet" \
.venv-detector/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

On Windows PowerShell:

```powershell
py -3.12 -m venv .venv-detector
.\.venv-detector\Scripts\python.exe -m pip install -r backend\requirements-detector.txt
.\backend\start-detector.ps1
```

Start the frontend in another terminal with `npm run dev`, open `http://127.0.0.1:5173`, and connect to the default inference service at `http://127.0.0.1:8000` in the review area. Check readiness at `http://127.0.0.1:8000/api/health`. The first model download requires network access; inference can run offline after the model is cached.

If port 8000 is in use, change the macOS/Linux command to port 8001, or run `.\backend\start-detector.ps1 -Port 8001` in Windows PowerShell. Update the inference service URL in the review area to `http://127.0.0.1:8001`.

A custom adapter can be configured with `WILD_SIFT_ADAPTER=module:function` before starting Uvicorn. The function accepts `image_bytes` and returns a list of normalized detection boxes, for example:

```python
[{"bbox": [0.1, 0.2, 0.8, 0.9], "category": "animal", "species_net_confidence": 0.93, "detector_confidence": 0.87}]
```

Each detection can optionally include `species_prediction` (`label`, `confidence`, and optional `scientific_name`, `taxon_rank`, and `source`). Without an adapter, `/api/health` reports the service as not ready and `/api/detect` returns 503.

## Electron desktop app

The desktop installer packages the Vue frontend and local inference service. End users do not need to install Node.js or Python. The inference service binds only to `127.0.0.1`; images are processed on the local machine.

Run the Electron UI in development with `npm run electron:dev`. It uses `127.0.0.1:5174`, leaving the browser dev server's default port available.

The Electron app saves the absolute paths of selected original images; it does not copy them. On restart, previews can be restored while the source files remain in place and the drive is available. If a file is moved, renamed, or its drive is disconnected, use **Link to this record** in the review area to select the image again; existing annotations and detections are retained. Project backups do not include source images or local paths. To move a browser project to the desktop app, export a project backup, import it in the desktop app, and select the source images once.

The first time the desktop app starts the local inference service, it initializes and caches the model. This may take several minutes; the app window can open before the service is ready. While the model loads, the app displays a loading banner and disables detection actions.

Build an installer on the **target operating system**. PyInstaller cannot cross-build the Python inference app. The build machine needs Node.js 20.19+ or 22.12+, Python 3.12, model files, and build dependencies. Models are stored in the Git-ignored `backend/models/` directory. Download the model using the local inference steps above before packaging. The installer includes the currently used `backend/models/speciesnet/` cache (about 503 MB), not the legacy `backend/models/hub/` cache. It also includes Electron and the Python/PyTorch runtime.

macOS/Linux:

```sh
npm install
python3.12 -m venv .venv-desktop
.venv-desktop/bin/python -m pip install -r backend/requirements-desktop.txt
WILD_SIFT_ADAPTER=backend.speciesnet_adapter:detect \
KAGGLEHUB_CACHE="$PWD/backend/models/speciesnet" \
TORCH_HOME="$PWD/backend/models" \
.venv-desktop/bin/python -c "import backend.speciesnet_adapter"
PYTHON="$PWD/.venv-desktop/bin/python" npm run electron:dist
```

Windows PowerShell:

```powershell
npm install
py -3.12 -m venv .venv-desktop
.\.venv-desktop\Scripts\python.exe -m pip install -r backend\requirements-desktop.txt
$env:WILD_SIFT_ADAPTER = 'backend.speciesnet_adapter:detect'
$env:KAGGLEHUB_CACHE = (Join-Path (Get-Location).Path 'backend\models\speciesnet')
$env:TORCH_HOME = (Join-Path (Get-Location).Path 'backend\models')
.\.venv-desktop\Scripts\python.exe -c "import backend.speciesnet_adapter"
$env:PYTHON = (Join-Path (Get-Location).Path '.venv-desktop\Scripts\python.exe')
npm run electron:dist
```

On Windows, the build script resolves the selected interpreter and searches its virtual environment and base Python installation (including their `Scripts` and `DLLs` directories), then the Windows `System32` directory, for the Torch runtime DLLs `msvcp140.dll` and `vcruntime140_threads.dll`. It fails with the checked paths if either DLL is missing. The desktop-build workflow sets `PYTHON` to the absolute interpreter path.

Installers are written to `release/`: DMG for macOS, NSIS installer for Windows, and AppImage for Linux. Build each package on its corresponding operating system.

Public macOS/Windows releases must use the signing commands; they fail if a signing identity is unavailable. Never commit certificates or passwords. Supply them through local environment variables or CI secrets:

- macOS: use `CSC_LINK` and `CSC_KEY_PASSWORD` for a Developer ID Application `.p12` certificate. Notarization uses `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` (an app-specific password, not the Apple ID password), and `APPLE_TEAM_ID`; an App Store Connect API key can also be used.
- Windows: use `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` for an Authenticode `.pfx` certificate.

Run the appropriate command on the target operating system:

```sh
npm run electron:dist:release:mac
npm run electron:dist:release:win
```

The macOS command enables Hardened Runtime, code signing, notarization, and ticket stapling through electron-builder. The Windows command requires code signing. `npm run electron:dist` is for local builds only and should not be used for public distribution. Windows SmartScreen reputation may take time to accumulate.

Desktop installers use platform-specific icons: `.icns` for macOS, `.ico` for Windows, and `.png` for Linux. Source icons are in `assets/`.

Before distributing models, confirm the applicable third-party licenses and include required license notices with the package.

## Data, exports, and privacy

- Project data is stored in local IndexedDB. Original photos are not copied into the database or app directory. During import, Wild Sift computes a SHA-256 fingerprint locally to identify duplicate images; the fingerprint is stored with the image record and project backup and is not uploaded. The Electron app stores original-image paths. If a source file is unavailable, it can be selected again or linked from a folder. Deleting an image or project removes only the local record, not the source file. In the browser app, saving metadata does not grant ongoing access to image files.
- The site map uses an offline PMTiles basemap of mainland China, Hong Kong, Macao, and Taiwan, bundled with the app and covering zoom levels 3–9. A nationwide zoom 10 exceeds the package size limit. The PMTiles file is 88.6 MB; with about 5.6 MB of glyph fonts, map resources total about 94.1 MB. The map can zoom to level 16, but levels 10–16 enlarge the existing zoom 9 tiles and add no detail. A local `.pmtiles` file can replace the built-in basemap. Raster tiles, MVT vector tiles, and Protomaps basemap standard vector layers are supported. A selected map is read in segments from the local file; it is not copied, uploaded, or stored in project data. The built-in basemap returns after reload or restart, and a custom map must be selected again. Protomaps place names use bundled offline glyph tiles; no online fonts are requested. Other MVT files use a generic local style and do not automatically render text labels. Attribution is shown in the map panel and must be retained as required by the map source. The built-in regional package is clipped from the Protomaps 2026-11-17 global build using Natural Earth 10m country boundaries. Its basemap data includes OpenStreetMap and displays attribution as required by ODbL. Map glyph fonts are distributed under the SIL Open Font License (OFL), included in `public/fonts/`. MLT tiles are not supported.
- When using the local inference service or the Electron app's built-in service, original images are sent only to that local service. Changing the inference URL may send images to that server; use only a trusted endpoint.
- Exports do not contain original images. DwC-A uses internal filenames rather than accessible photo URLs.
- Export field mappings are an MVP and should be checked with the official Camtrap DP / GBIF IPT validators before formal submission. GBIF publishers should confirm licenses, taxonomy, and coordinate reference systems. Time parsing does not infer a missing time zone.

## Site CSV

The first CSV row must include these columns (English or Chinese headers are supported): `siteId` / `位点ID`, `siteName` / `位点名称`, `lon` / `经度`, and `lat` / `纬度`. Optional columns are `habitat` / `生境类型`, `deploymentStart` / `布设开始时间`, and `deploymentEnd` / `布设结束时间`. The site map provides a downloadable CSV example; its coordinates and dates are for demonstration only and should be replaced. Standard exports require valid deployment start and end times. Use valid ISO 8601 date-times such as `2025-07-12T08:00:00`; do not substitute photo timestamps. Coordinates must use WGS84 longitude and latitude.

If a site ID is missing or coordinates are invalid or duplicated, import reports the row number and rejects the entire list. It does not silently skip invalid rows or partially replace existing sites.

Choose the camera time zone explicitly when creating a project. Leave unknown time zones blank; Wild Sift does not default them to UTC or UTC+8. When a time zone is missing, Camtrap DP / DwC-A time fields are left blank and a quality warning is shown.

## License

Wild Sift application code is licensed under the [MIT License](LICENSE). Sample camera-trap images in `test-data/camera-traps/` are third-party material from Caltech Camera Traps (LILA), licensed under CDLA-Permissive 1.0. See the [test-image notes](test-data/camera-traps/README.md) for attribution and selection details.
