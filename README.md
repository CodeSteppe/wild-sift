# Wild Sift

本地优先的红外相机影像分拣与标注工作台。图片在浏览器中读取；项目、位点、检测框和标注保存在浏览器 IndexedDB，原始图片二进制不进入 IndexedDB，也不会由应用自动上传。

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
4. 可启动本机 MegaDetector 推理服务进行检测。未配置适配器时服务会明确报错，不会返回伪造检测结果。
5. 检查质控提示，导出 Camtrap DP、DwC-A、Excel 台账或项目备份。仅已人工复核的记录进入标准数据包；原始影像不会被导出。

快捷键：`Space` 保存并下一张，`D` 标记假触发并下一张，`A/P/V` 选择动物/人员/车辆，`←/→` 切换影像，`S` 保存。

## 本地推理服务

推理服务只绑定本地接口，上传的单张 JPEG 只在请求期间内存中处理，不写入文件。项目提供基于 PyTorch-Wildlife 的 MegaDetector V6 MIT 紧凑模型适配器；它检测动物、人员和车辆，不识别物种。首次启动会从模型发布方下载约 119 MB 的模型权重和配置，校验 SHA-256 后缓存到 `backend/models/`，之后推理在本机运行。默认使用 CUDA（如果 PyTorch 检测到可用的 GPU），否则使用 CPU。

Windows PowerShell 安装及启动（在项目根目录执行，需要 Python 3.12；Python 3.14 与当前检测依赖不兼容）：

```powershell
py -3.12 -m venv .venv-detector
.\.venv-detector\Scripts\python.exe -m pip install -r backend\requirements-detector.txt
.\backend\start-detector.ps1
```

在另一个终端启动前端（`npm run dev`），访问 `http://127.0.0.1:5173`，在审核区连接默认推理服务 `http://127.0.0.1:8000`。打开 `http://127.0.0.1:8000/api/health` 可检查服务是否就绪。CPU 推理通常较慢；安装 CUDA 版本 PyTorch 请参考 PyTorch 官方安装说明。PyTorch-Wildlife 1.3.1 已停止维护；部分依赖（如 Ultralytics）采用 AGPL-3.0，分发前请核查模型与依赖的许可证。若启动时网络不可用或模型下载失败，服务会报错，不会返回伪造结果。

如果 8000 端口被占用，可改用 `.\backend\start-detector.ps1 -Port 8001`，并将审核区的推理服务地址改为 `http://127.0.0.1:8001`。

也可使用自定义适配器：设置 `MEGADETECTOR_ADAPTER=module:function` 后启动 `uvicorn backend.app:app --host 127.0.0.1 --port 8000`。函数接收 `image_bytes`，返回形如 `[{"bbox": [0.1, 0.2, 0.8, 0.9], "category": "animal", "confidence": 0.93}]` 的归一化检测框列表。未配置适配器时，`/api/health` 显示未就绪，`/api/detect` 返回 503。

## 数据、导出与隐私

- 项目数据使用 IndexedDB；照片不保存在数据库中。浏览器文件选择权限或会话结束后，需重新选择照片恢复预览。
- 地图为 MapLibre 本地坐标画布，不请求外部底图服务。
- 浏览器使用 `localhost` 推理服务时，原图只发送到该本机服务；更改推理地址可能把影像发送到该地址，请仅填写可信的本机服务。
- 导出包不含原图。DwC-A 使用内部文件名而非可访问的照片 URL。
- MVP 导出字段映射仍需在正式提交前使用 Camtrap DP / GBIF IPT 官方校验器复核；GBIF 发布者须确认许可证、分类学与坐标基准。时间解析不擅自补充时区。

## 位点 CSV

CSV 首行应包含以下字段（支持英文或中文列名）：`siteId` / `位点ID`、`siteName` / `位点名称`、`lon` / `经度`、`lat` / `纬度`；可选 `habitat` / `生境类型`、`deploymentStart` / `布设开始时间`、`deploymentEnd` / `布设结束时间`。标准导出需要准确的布设起止时间；请提供有效的 ISO 8601 日期时间（例如 `2025-07-12T08:00:00`），不要用照片时间代替。坐标输入应为 WGS84 经度、纬度。

创建项目时可明确选择相机时区。未知时区保持空值，不会自动套用 UTC 或 UTC+8；Camtrap DP / DwC-A 的时间字段在缺少时区时留空，并会在质控中提示。

## License

MIT
