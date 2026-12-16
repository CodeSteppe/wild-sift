# Wild Sift

[English](README.md) | 简体中文

本地优先的红外相机影像分拣与标注工作台。浏览器版在浏览器中读取图片；Electron 桌面版保存原始图片的本机路径，重新打开项目时可直接读取原图。项目、位点、检测框、模型分类建议和人工标注保存在本机 IndexedDB；应用不会自动上传图片。

> Electron 桌面版日常操作步骤请参阅[中文用户使用说明书](docs/user-guide.zh-CN.md)。

> 请勿在公网演示部署中处理涉密影像。演示项目使用合成元数据，不包含保护区实拍影像。

## 开发运行

需要 Node.js 20.19+ 或 22.12+。

```sh
npm install
npm run dev
```

生产构建：

```sh
npm run build
npm run preview
```

## 自动化测试

```sh
python3.12 -m venv .venv-test
.venv-test/bin/python -m pip install -r backend/requirements.txt -r backend/requirements-test.txt
npx playwright install chromium
PYTHON="$PWD/.venv-test/bin/python" npm test
```

`npm test` 会依次运行单元测试、E2E 和导出格式校验。Camtrap DP 使用 Frictionless 校验器；DwC-A 检查 `meta.xml`、字段索引及扩展引用；Excel 使用 OpenPyXL 重新打开并检查工作簿。E2E 导出的测试包写入被 Git 忽略的 `test-results/`。也可单独运行 `npm run test:unit` 或 `npm run test:e2e`。

Camtrap DP 1.0.2 的 profile 和表结构从官方版本化 URL 获取，因此导出标准校验需要网络访问。

GitHub Actions 会在分支推送和 Pull Request 上运行前端构建、单元测试、E2E、导出校验和 Python 后端测试；独立的桌面构建 workflow 仅在手动触发时运行，目前会在 macOS 和 Windows runner 上生成未签名安装包（暂不构建 Linux）。完成后可下载 artifacts，保留 7 天。

后端 Python 单元测试：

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
```

后端 Python 单元测试：

```powershell
.\.venv-test\Scripts\python.exe -m unittest discover -s backend\tests -v
```

前端是静态 Vue 应用，可部署到 GitHub Pages、Vercel 等静态托管环境。浏览器中创建的项目只存在于该浏览器的 IndexedDB；清除站点数据会删除项目元数据。备份 JSON 可迁移元数据，但不包含照片。恢复备份后，需重新选择原始影像以查看预览或运行检测。

## 主要流程

1. 新建调查项目，可从 CSV 导入位点清单。
2. 选择 JPG/JPEG 文件或文件夹。浏览器版在刷新或重开后需要再次选择原图；Electron 版会记住所选文件的本机路径，原图未移动且磁盘可用时可直接恢复预览。原图移动或改名后，可在审核区选择“关联到此记录”并选中单张影像，以保留已有标注并更新文件路径。
3. 在影像审核区检查文件名、相机编号和拍摄时间，填写判定、物种和位点。可切换到照片墙视图分页浏览（默认每页 20 张）；列表中选择多张影像后，可批量检测、删除、标记空拍、修改备注或清除标注。点击照片卡片进入单张审核。同一影像有多个检测框时，可在“检测目标”列表中逐框标注；对单个误检框选择“当前目标误检”，不会影响同图真实目标。只有整张影像都没有真实目标时，才将整张影像标记为假触发。切换目标会暂存草稿，点击一次保存即可提交本张已编辑目标的全部标注，未完成的目标仍保持待审核。相机、时间和位点由影像共享。
4. 可启动本机 SpeciesNet 服务检测动物、人员和车辆，并为动物提供物种分类建议。综合置信度达到阈值时，模型结果会自动填入未保存草稿；仍需人工核验并点击保存，才会成为已审核标注。
5. 检查质控提示，导出 Camtrap DP、DwC-A、Excel 台账或项目备份。Camtrap DP 会将整张影像假触发记录为 `blank`，单框误检从观察表排除；DwC-A 仅导出动物 Occurrence；Excel 台账保留已复核的误检标记。原始影像不会被导出。

Camtrap DP 按真实检测框生成独立的 `observations` 行，各行可共用同一个 `mediaID`，并分别记录物种、数量和边界框；手动补充的物种也单独成行，但不填写边界框或模型置信度。单框误检不会导出为观察，整张影像假触发则导出为 `observationType=blank`。DwC-A 将每个已确认动物观察导出为 `MachineObservation` Occurrence，并由 Multimedia 扩展关联影像；`measurementOrFact` 扩展保存归一化边界框及可用的 MegaDetector / SpeciesNet 置信度。历史项目中只有影像级标注的记录继续按原标注导出。

Camtrap DP 1.0.2 要求布设、媒体及观察表包含若干必填字段。若缺少位点、布设起止时间、有效拍摄时间/时区或媒体路径，导出页会显示警告，但仍允许生成文件；此类数据包可能无法通过官方校验器。项目创建后，可在项目导出设置中修改相机时区，以及分别设置数据和影像许可证。DwC-A 会把数据许可证写入 Occurrence、影像许可证写入 Multimedia；Camtrap DP 仅在两项均为公开许可证时写入对应许可范围。质控中的时区或许可证问题会直接打开设置，项目级位点/布设问题会跳转至对应位点地图，影像级问题会打开对应影像。

导出页显示的是已审核影像数，不等于每种格式的行数：Camtrap DP 的 `media.csv` 每张已审核影像一行，`observations.csv` 将整图假触发记为 `blank`、排除单框误检；DwC-A 的 Occurrence 只包含动物观察，边界框和置信度保存在 `measurementOrFact.txt`；Excel 台账按所有已审核观察逐行列出，并包含误检标记。Camtrap DP CSV 和 DwC-A 文本表使用带 UTF-8 BOM 的 UTF-8 编码，便于直接用 Excel 打开中文字段。

快捷键：`Space` 保存并下一张，`D` 标记假触发并下一张，`A/P/V` 选择动物/人员/车辆，`←/→` 切换影像，`S` 保存。

## 本地推理服务

推理服务只绑定本地接口，单张 JPEG 在内存中处理，不写入文件。[SpeciesNet](https://github.com/google/cameratrapai) 使用 MegaDetector 检测动物、人员和车辆，再为动物检测框提供物种分类建议；预测结果会保存为未审核的模型建议，不会自动变成已确认标注。审核界面使用内置离线对照表显示中文名和 SpeciesNet 英文名；点击填入后，中文俗名、英文俗名和学名会分别保存。词库尚未覆盖的名称保留英文。Excel 台账分别导出中文名、英文名和学名；Camtrap DP / DwC-A 没有单独的英文俗名字段，英文名会随备注导出。默认模型覆盖 2,000 多个物种及更高分类层级，但具体照片可能只能识别到较高分类，结果需要人工核验。

物种中文名优先使用 Tropicals Editors 的 [Tropicals Datasets: Species Checklist 2026 Edition v2.0.0](https://doi.org/10.5281/zenodo.20377811) 中 `authoritative` 等级的名称；来源为 CC BY 4.0。为扩展 SpeciesNet 覆盖，词库还包含 Wikidata 中文标签 / 俗名（CC0）、中文维基百科标题（CC BY-SA 4.0）、iNaturalist Taxonomy 中文俗名（经 Catalogue of Life 发布，CC BY 4.0）、IOC World Bird List v15.2 多语言中文名（CC BY 3.0）、GBIF Backbone 中文俗名（CC BY 4.0），以及 Tropicals 标记为 `aligned`、`provisional` 或 `unassessed` 的中文俗名。词库现覆盖全部 2,064 个 SpeciesNet v4.0.3a 物种学名；其中 64 个没有查到可靠的已发表中文名，暂从 SpeciesNet 自带的英文标签生成了机译名，并逐条标记 `nameType: "machine-translated"`、`confidence: "provisional"`。这些临时译名不是已验证的通行俗名或权威名；`coverage.provisionalMachineTranslations` 记录其数量，`coverage.complete` 仅表示每个物种都有可显示的名称。

```sh
curl --fail --location --output /tmp/species.csv.gz https://cdn.tropicals.cn/datasets/2026-10-02/species.csv.gz
python3 scripts/build_species_name_catalog.py --species-csv /tmp/species.csv.gz --allow-incomplete
```

词库生成脚本校验 Tropicals 快照 SHA-256，并合并 `src/data/species-name-supplement.json` 中有来源记录的补充名。默认生成要求完整覆盖当前 SpeciesNet 分类表；仅在补充数据尚未齐备时使用 `--allow-incomplete`。升级数据集或 SpeciesNet 版本时，应复核各来源授权、版本、校验和及分类表路径，再重新生成词库。

纲、目、科、属选择器使用随应用提供的 `src/data/species-taxonomy.json`，由 SpeciesNet v4.0.3a 分类表和中文名录生成。安装相应模型并重新生成中文名录后，可运行 `node scripts/build-taxonomy.mjs` 更新分类数据。

判定为动物时，审核区使用 SpeciesNet 综合置信度阈值控制综合建议和检测框显示。如果综合分类回退到属或科等较高层级，也会显示分类器的原始细粒度物种候选；候选分数未经层级合并，不能与综合置信度直接比较，只供人工核验和选择。包含此类候选的检测会保留以供审核，但不会自动变成已确认标注。判定为人员、车辆等时，仍保留检测框，并在框上显示 MegaDetector 的检测置信度；此时不显示 SpeciesNet 物种建议或阈值。

首次启动会从 Kaggle 下载 SpeciesNet 分类器及 MegaDetector 权重，约 490 MB，并缓存到 `backend/models/speciesnet/`；下载完成后，模型推理在本机运行。推理期间原图不会发送到云端。默认使用 CUDA、Apple MPS（可用时），否则使用 CPU；CPU 推理可能较慢。模型、模型代码和依赖的许可证可能不同，分发或商用前请核查各自许可。

macOS / Linux 安装及启动（项目根目录执行，推荐 Python 3.12）：

```sh
python3.12 -m venv .venv-detector
.venv-detector/bin/python -m pip install -r backend/requirements-detector.txt
WILD_SIFT_ADAPTER=backend.speciesnet_adapter:detect \
KAGGLEHUB_CACHE="$PWD/backend/models/speciesnet" \
.venv-detector/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

Windows PowerShell 安装及启动：

```powershell
py -3.12 -m venv .venv-detector
.\.venv-detector\Scripts\python.exe -m pip install -r backend\requirements-detector.txt
.\backend\start-detector.ps1
```

在另一个终端启动前端（`npm run dev`），访问 `http://127.0.0.1:5173`，在审核区连接默认推理服务 `http://127.0.0.1:8000`。访问 `http://127.0.0.1:8000/api/health` 可检查模型是否就绪。首次下载模型需要网络；模型缓存后，推理可以离线运行。

如果 8000 端口被占用，可在 macOS / Linux 命令中将端口改为 8001，或在 Windows 使用 `.\backend\start-detector.ps1 -Port 8001`，并将审核区的推理服务地址改为 `http://127.0.0.1:8001`。

也可使用自定义适配器：设置 `WILD_SIFT_ADAPTER=module:function` 后启动 Uvicorn。函数接收 `image_bytes`，返回归一化检测框列表，格式为 `[{"bbox": [0.1, 0.2, 0.8, 0.9], "category": "animal", "species_net_confidence": 0.93, "detector_confidence": 0.87}]`；可选添加 `species_prediction`（`label`、`confidence`，以及可选的 `scientific_name`、`taxon_rank` 和 `source`）。未配置适配器时，`/api/health` 显示未就绪，`/api/detect` 返回 503。

## Electron 桌面版

桌面版将 Vue 前端和本机推理服务打包为安装程序；安装后的使用者不需要另行配置 Node.js 或 Python。推理服务仅绑定 `127.0.0.1`，图片仍在本机处理。

开发 Electron 界面可运行 `npm run electron:dev`；该命令使用本机 `127.0.0.1:5174`，不占用浏览器开发服务器的默认端口。

Electron 版保存所选原图的绝对路径，不复制图片。原图仍在原位置、磁盘可用时，重启应用后会自动读取；如果文件被移动、改名或磁盘未连接，可在审核区选择“关联到此记录”并重新选择单张影像，原有标注和检测结果会保留。项目备份不会包含原图或本机路径。浏览器版已有项目迁移到桌面版时，需先导出项目备份，再导入桌面版并重新选择原图一次。

桌面版首次启动本机推理服务时需要初始化模型和缓存，可能需要数分钟；应用窗口会先打开。模型加载期间，界面会显示加载提示，检测操作暂不可用；服务就绪后即可检测。

生成安装包需要在**目标操作系统**上构建；PyInstaller 的 Python 推理程序不能跨操作系统构建。构建机器需要 Node.js 20.19+ 或 22.12+、Python 3.12、模型文件以及构建依赖。模型文件位于被 Git 忽略的 `backend/models/`；按前述本地推理步骤下载模型后再打包。桌面安装包只带当前默认使用的 `backend/models/speciesnet/`，本机约 503 MB；不会再打包旧的 `backend/models/hub/` 缓存。安装包还会包含 Electron 和 Python/PyTorch 运行时。

macOS / Linux：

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

Windows PowerShell：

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

Windows 打包时，构建脚本会解析所选解释器，并依次在虚拟环境、基础 Python 安装（包括其 `Scripts`、`DLLs` 目录）和 Windows `System32` 目录中查找 PyTorch 运行时所需的 `msvcp140.dll` 和 `vcruntime140_threads.dll`，再将它们加入安装包。任一文件缺失时，构建会报错并列出检查过的路径。桌面构建 workflow 会将 `PYTHON` 设置为解释器的绝对路径。

安装包输出到 `release/`：macOS 为 DMG、Windows 为 NSIS 安装程序、Linux 为 AppImage。请分别在对应系统上运行构建命令。

macOS / Windows 公共分发包需要使用签名发布命令；这些命令会在缺少代码签名身份时失败。不要把证书或密码提交到仓库，应通过本机环境变量或 CI Secret 提供：

- macOS：Developer ID Application `.p12` 证书使用 `CSC_LINK` 和 `CSC_KEY_PASSWORD`；公证使用 `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`（应用专用密码，不是 Apple ID 密码）和 `APPLE_TEAM_ID`。也可使用 App Store Connect API key。
- Windows：Authenticode `.pfx` 证书使用 `WIN_CSC_LINK` 和 `WIN_CSC_KEY_PASSWORD`。

在对应目标操作系统上运行：

```sh
npm run electron:dist:release:mac
npm run electron:dist:release:win
```

macOS 命令会启用 Hardened Runtime、代码签名和公证，并由 electron-builder 装订公证票据；Windows 命令会强制代码签名。普通 `npm run electron:dist` 仅用于本地构建，不应用于公共分发。Windows SmartScreen 的信誉积累仍可能需要时间。

桌面安装包使用裁剪后的应用图标：macOS `.icns`、Windows `.ico` 和 Linux `.png`，源图保存在 `assets/`。

分发模型前也应确认并随包保留对应的第三方许可信息。

## 数据、导出与隐私

- 项目数据使用本机 IndexedDB；照片文件不复制到数据库或应用目录。导入时会在本机计算 SHA-256 指纹用于识别重复影像，指纹随影像记录和项目备份保存，不会上传。Electron 桌面版保存原图路径，源文件不可用时可重新选择文件或文件夹关联；删除单张影像或项目只会删除本机记录，不会删除原图。浏览器版不会因保存元数据而自动获得文件读取权限。
- 位点地图默认加载随应用提供的中国及港澳台离线 PMTiles 底图，瓦片覆盖 zoom 3–9；全国范围 zoom 10 已超出体积限制。PMTiles 为 88.6 MB，连同约 5.6 MB glyph 字体，地图资源共约 94.1 MB。地图视图可继续放大至 zoom 16；zoom 10–16 只放大 zoom 9 的现有瓦片，不会增加地图细节。也可选择本机 `.pmtiles` 文件替换底图，支持栅格瓦片、MVT 矢量瓦片，以及 Protomaps basemap 标准矢量图层。自选地图直接从文件分段读取，不复制、上传或写入项目数据库；刷新页面或重启应用后会恢复内置底图，自选地图需重新选择。Protomaps 地名使用随应用提供的离线 glyph 字体切片显示，不请求在线字体；其他 MVT 文件使用通用本地样式，目前不自动绘制文字标签。署名显示在地图面板说明中，请按地图文件要求保留 attribution。内置区域包从 Protomaps 2026-11-17 全球构建中按 Natural Earth 10m 国家边界裁切，范围为中国大陆、香港、澳门及台湾；底图数据包含 OpenStreetMap，依 ODbL 要求显示署名。地图 glyph 字体依据 SIL Open Font License (OFL) 分发，许可证随 `public/fonts/` 提供。MLT 瓦片格式暂不支持。
- 浏览器使用 `localhost` 推理服务或 Electron 桌面版的内置推理服务时，原图只发送到本机服务；更改审核区的推理地址可能把影像发送到该地址，请仅填写可信的服务。
- 导出包不含原图。DwC-A 使用内部文件名而非可访问的照片 URL。
- MVP 导出字段映射仍需在正式提交前使用 Camtrap DP / GBIF IPT 官方校验器复核；GBIF 发布者须确认许可证、分类学与坐标基准。时间解析不擅自补充时区。

## 位点 CSV

CSV 首行应包含以下字段（支持英文或中文列名）：`siteId` / `位点ID`、`siteName` / `位点名称`、`lon` / `经度`、`lat` / `纬度`；可选 `habitat` / `生境类型`、`deploymentStart` / `布设开始时间`、`deploymentEnd` / `布设结束时间`。位点地图页面提供可直接导入的 CSV 样例下载；样例坐标和时间仅供演示，请替换成实际数据。标准导出需要准确的布设起止时间；请提供有效的 ISO 8601 日期时间（例如 `2025-07-12T08:00:00`），不要用照片时间代替。坐标输入应为 WGS84 经度、纬度。

缺少位点 ID 或坐标无效、重复时，导入会报告对应记录号并拒绝整个清单，不会静默跳过错误行或部分替换现有位点。

创建项目时可明确选择相机时区。未知时区保持空值，不会自动套用 UTC 或 UTC+8；Camtrap DP / DwC-A 的时间字段在缺少时区时留空，并会在质控中提示。

## License

应用代码采用 [MIT 许可证](LICENSE)。`test-data/camera-traps/` 中的相机陷阱样例影像来自 Caltech Camera Traps (LILA)，属于依据 CDLA-Permissive 1.0 许可的第三方材料。数据来源、署名和筛选详情见[测试影像说明](test-data/camera-traps/README.zh-CN.md)。
