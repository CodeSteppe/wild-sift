# Wild Sift

本地优先的红外相机影像分拣与标注工作台。图片在浏览器中读取；项目、位点、检测框、模型分类建议和人工标注保存在浏览器 IndexedDB，原始图片二进制不进入 IndexedDB，也不会由应用自动上传。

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

前端是静态 Vue 应用，可部署到 GitHub Pages、Vercel 等静态托管环境。浏览器中创建的项目只存在于该浏览器的 IndexedDB；清除站点数据会删除项目元数据。备份 JSON 可迁移元数据，但不包含照片。恢复备份后，需重新选择原始影像以查看预览或运行检测。

## 主要流程

1. 新建调查项目，可从 CSV 导入位点清单。
2. 选择 JPG/JPEG 文件或文件夹。使用文件夹选择器时，建议在离开页面前导出项目备份；重新打开时可再次选择文件以恢复预览。
3. 在影像审核区检查解析的文件名、相机编号和拍摄时间，填写判定、物种和位点。
4. 可启动本机 SpeciesNet 服务检测动物、人员和车辆，并为动物提供物种分类建议；建议需要人工核验。
5. 检查质控提示，导出 Camtrap DP、DwC-A、Excel 台账或项目备份。仅已人工复核的记录进入标准数据包；原始影像不会被导出。

快捷键：`Space` 保存并下一张，`D` 标记假触发并下一张，`A/P/V` 选择动物/人员/车辆，`←/→` 切换影像，`S` 保存。

## 本地推理服务

推理服务只绑定本地接口，单张 JPEG 在内存中处理，不写入文件。[SpeciesNet](https://github.com/google/cameratrapai) 使用 MegaDetector 检测动物、人员和车辆，再为动物检测框提供物种分类建议；预测结果会保存为未审核的模型建议，不会自动变成已确认标注。审核界面使用内置离线对照表同时显示中文名和 SpeciesNet 英文名；点击填入后，中文俗名、英文俗名和学名会分别保存。未收录的名称保留英文，中文名需人工补充，不会自动机翻。Excel 台账分别导出中文名、英文名和学名；Camtrap DP / DwC-A 没有单独的英文俗名字段，英文名会随备注导出。默认模型覆盖 2,000 多个物种及更高分类层级，但具体照片可能只能识别到较高分类，结果需要人工核验。

判定为动物时，审核区使用一个 SpeciesNet 综合置信度阈值，并在检测框和物种建议中显示 SpeciesNet 分数。判定为人员、车辆等时，仍保留检测框，并在框上显示 MegaDetector 的检测置信度；此时不显示 SpeciesNet 物种建议或阈值。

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

## 数据、导出与隐私

- 项目数据使用 IndexedDB；照片不保存在数据库中。审核区可删除单张影像的本地记录、检测结果和标注，但不会删除原始图片文件。刷新后若预览不可用，可在占位提示中重新选择原始影像或文件夹；请使用导入时相同的选择方式和路径，已有记录会重新关联而不会重复新增。浏览器不会因保存本地路径而自动获得文件读取权限。
- 地图为 MapLibre 本地坐标画布，不请求外部底图服务。
- 浏览器使用 `localhost` 推理服务时，原图只发送到该本机服务；更改推理地址可能把影像发送到该地址，请仅填写可信的本机服务。
- 导出包不含原图。DwC-A 使用内部文件名而非可访问的照片 URL。
- MVP 导出字段映射仍需在正式提交前使用 Camtrap DP / GBIF IPT 官方校验器复核；GBIF 发布者须确认许可证、分类学与坐标基准。时间解析不擅自补充时区。

## 位点 CSV

CSV 首行应包含以下字段（支持英文或中文列名）：`siteId` / `位点ID`、`siteName` / `位点名称`、`lon` / `经度`、`lat` / `纬度`；可选 `habitat` / `生境类型`、`deploymentStart` / `布设开始时间`、`deploymentEnd` / `布设结束时间`。标准导出需要准确的布设起止时间；请提供有效的 ISO 8601 日期时间（例如 `2025-07-12T08:00:00`），不要用照片时间代替。坐标输入应为 WGS84 经度、纬度。

创建项目时可明确选择相机时区。未知时区保持空值，不会自动套用 UTC 或 UTC+8；Camtrap DP / DwC-A 的时间字段在缺少时区时留空，并会在质控中提示。

## License

MIT
