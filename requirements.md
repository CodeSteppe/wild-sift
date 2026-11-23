# wild-sift｜需求文档

版本：v0.1（最小可用版，MVP）
定位：本地优先、浏览器端红外相机陷阱影像分拣 & 标注工具
目标用户：保护区技术人员、生态调查课题组、野外监测项目助理
核心原则：原图不上传到工具服务端；所有敏感原始影像保留在用户本地；输出符合国际标准，可对接北极花、GBIF IPT、WildBook；不作为完整机构管理系统，只解决「存储卡取回之后的内业流水线」。

> 
> 排除范围：野外离线采集 App、权限复杂多租户、经费/项目审批、自动模型训练、长期云端存储、视频解析。这些放到后续迭代。

## 1. 业务背景与目标

### 1.1 业务痛点

野外红外相机回收后，内业流程普遍痛苦：

- 单次带回成千上万照片，绝大多数是空拍、风吹草动、虫影；
- 相机陷阱影像模型虽能检测目标并给出物种分类建议，但缺少易用的审核界面；
- 不同相机厂商文件名、时间戳、位点编码混乱，元数据清洗成本极高；
- 标注完成后，缺少一键导出标准数据包能力，需要人工写脚本转成 Camtrap DP / DwC；
- 商用保护地平台价格高、依赖云上传；开源桌面软件（Camelot）部署复杂，普通护林员很难上手。

### 1.2 产品目标

提供一个轻量 Web 工具，浏览器打开即可使用；用户在本地电脑完成影像导入、AI 预检测、人工审核标注、位点绑定、批量质控、标准导出。

- ✅：本地优先，敏感原始图像不上云
- ✅：对接 SpeciesNet，在本机检测目标并提供物种分类建议
- ✅：人工标注审核、快捷键操作，提升内业速度
- ✅：导出合规 Camtrap DP、DwC-A、国内调查台账 Excel
- ✅：静态前端可独立部署；推理后端可单机本地启动
- ✅：演示版本使用公开数据集，不包含真实保护区涉密影像

### 1.3 用户画像

| 用户角色 | 使用场景 | 核心诉求 |
| --- | --- | --- |
| 保护区内业人员 | 相机存储卡回收，批量分拣标注 | 简单、快、快捷键、导出给项目报告 |
| 生态课题组助理 | 科研监测、生物多样性调查 | 标准导出，可导入 GBIF IPT、北极花 |
| 技术志愿者 / 开发者 | 试用、二次改造、对接其他系统 | 结构清晰、标准对齐、开源 |
| 你本人 | 作品集、投递青远 / 南京环科所 / 生态信息化公司 | 可展示、可线上演示、圈内认可 |

## 2. 整体业务流程（主线）

```
新建项目 → 导入影像（本地文件夹/批量图片）
        ↓
自动解析文件名，提取拍摄时间、相机编号（规则可配置）
        ↓
触发 SpeciesNet 推理，生成检测框、目标类别和动物物种分类建议
        ↓
人工审核流水线：按批次浏览、确认/驳回、标记物种、绑定位点与样线信息
        ↓
地图预览所有记录点位，支持点位修正
        ↓
质控：检查缺失字段、时间异常、坐标异常、重复记录
        ↓
导出：Camtrap DP / DwC-A / Excel 台账
```

分支：

- 用户可以跳过 AI 推理，直接人工标注；
- 用户可以只做清洗、导出，不修改标注；
- 用户可以中途保存项目，关闭页面后继续（IndexedDB）。

## 3. 功能需求

### 3.1 项目管理模块

每个项目对应一次野外相机调查，数据保存在浏览器 IndexedDB。

#### FR-001：新建项目

- 字段：项目名称、调查负责人、调查年份、调查区域、备注；
- 可选导入预定义位点清单（CSV）：位点 ID、位点名称、经度、纬度、生境类型；
- 创建时选择物种名录包（默认：精简中国陆生脊椎动物名录）。

#### FR-002：项目列表

- 展示本地全部项目：名称、创建时间、照片总数、已标注数量、待审核数量；
- 操作：打开项目、导出项目元数据包、删除项目（二次确认）；
- 禁止跨项目随意混影像。

#### FR-003：项目持久化

- 所有标注、检测框、元数据存入 IndexedDB；
- 图片二进制不存入数据库，只存文件引用（File System Handle）；
- 如果浏览器权限丢失文件句柄，提示用户重新加载对应影像。

### 3.2 影像导入与元数据解析

#### FR-004：导入本地影像

两种导入方式：

1. **文件夹导入（推荐）**：使用 File System Access API，选择存储卡/本地目录，读取全部图片；保留目录结构；
2. **文件多选导入**：传统 `<input type="file">`，兼容不支持 File System Access 的浏览器。

支持格式：`jpg / jpeg`（MVP 阶段不支持 raw、png、视频）

#### FR-005：文件名规则解析

内置常用红外相机命名模板，用户可切换：

- Bushnell、Reconyx、Ltl Acorn、国产常见相机命名；
- 解析字段：拍摄时间、相机编号；
- 解析失败的影像标记为「元数据异常」，集中列表；
- 允许手动单条批量修正拍摄时间、相机编号。

> 
> 不自动猜测位点；位点必须人工绑定或通过导入位点清单关联相机编号。

#### FR-006：影像分组

- 按相机编号分组；
- 按拍摄日期分组；
- 按是否经过 AI 检测分组；
- 标记：未检测 / 检测完成 / 已审核 / 待审核 / 空拍。

### 3.3 SpeciesNet AI 推理模块

> 
> MVP：推理不在前端 WASM；独立本地 FastAPI 服务，前端调用 HTTP API。后续迭代再增加 WASM 可选方案。

#### FR-007：推理服务配置

- 用户填写推理后端地址，默认 `[http://127.0.0.1:8000](http://127.0.0.1:8000)`；
- 连通性检测，无法连接时提示；
- 可选择批量推理、选中批次推理、单张推理。

#### FR-008：推理结果

SpeciesNet 返回：

- 检测框 `[xmin, ymin, xmax, ymax]`，归一化坐标；
- 类别：`animal / person / vehicle`；
- 目标检测置信度和动物分类建议（含分类置信度、分类层级）；
- 当综合结果回退到较高分类层级时，可附带分类器原始排名中的细粒度物种候选；
- 分类结果仅作为未审核建议，不能自动视为人工确认的物种记录；
- 如果无目标，标记为空拍。

前端展示：

- 在图片上叠加框；
- 置信度滑块，用户可以设置阈值，低于阈值自动归为待人工复核；
- 空拍可以一键批量跳过，不进入标注队列。

#### FR-009：推理任务队列

批量推理有进度条；支持暂停、取消任务；失败影像单独列出，可重试。

### 3.4 标注审核面板（核心）

#### FR-010：标注布局

左右分栏：

- 左侧：大图，叠加检测框；支持缩放、平移；
- 右侧：表单面板 + 操作按钮；
- 底部：同相机相邻照片预览（序列浏览，方便判断是不是同一个个体）。

#### FR-011：标注字段

单条记录可填写：

- ✅：判定：确认动物 / 人 / 车辆 / 假触发（空拍、落叶、雨丝）
- ✅：物种：下拉选择（学名 + 中文名）；支持自由文本备注
- ✅：位点 ID（关联预先导入的位点）
- ✅：个体识别标记（简单标签，如 “豹 #01”；不做复杂个体重识别）
- ✅：行为备注、性别、数量（可选）
- ✅：标注人、标注时间（自动记录）

#### FR-012：快捷键（重度需求）

- `Space`：确认通过
- `D`：标记假触发 / 空拍
- `A`：标记为动物，进入物种选择
- `P`：标记人
- `V`：标记车辆
- `← / →`：上一张 / 下一张
- `S`：保存当前标注

#### FR-013：批量操作

选中一批影像：

- 批量标记为空拍；
- 批量绑定到同一个位点；
- 批量修改调查备注；
- 批量清除标注。

#### FR-014：过滤与筛选

筛选条件可组合：

- 是否空拍；
- 是否已经审核；
- 是否有检测框；
- 相机编号；
- 拍摄日期区间；
- 物种；
- 元数据异常。

### 3.5 地图视图模块（MapLibre）

#### FR-015：点位地图

- 加载项目位点；点位颜色区分：有无已标注记录；
- 点击点位，跳转到该位点影像列表；
- 显示点位基础信息：坐标、生境；
- 支持手动修改位点坐标（修正 GPS 错误）。

#### FR-016：时间轴

简易时间滑块，按时间播放记录，查看拍摄时序。

> 
> MVP 不做三维、不做大规模遥感底图切换；使用开源底图，避免 Mapbox key 依赖。

### 3.6 数据质控模块

#### FR-017：质控检查

导出前一键校验，生成质控报告：

- 缺失坐标的位点；
- 拍摄时间明显异常（未来时间、相机时间错乱）；
- 物种名称不在名录内；
- 大量连续空拍（提示，不阻止导出）；
- 重复记录（相同相机、极近时间）。

所有异常条目可直接点击跳转修复。

### 3.7 导出模块（最高权重）

导出的所有数据包附带 `README.txt`，说明字段含义。

#### FR-018：导出 Camtrap DP

- 输出标准 Camtrap DP 数据包（JSON + media 索引）；
- 对齐北极花、WildBook 导入规范；
- 不导出原图，只导出元数据、检测框、标注、位点信息。

#### FR-019：导出 DwC-A（Darwin Core Archive）

- 生成压缩 DwC-A，包含 occurrence、event、measurement；
- 可直接上传 GBIF IPT；
- 分类字段符合国内生物多样性提交习惯。

#### FR-020：导出调查台账 Excel

国内保护区最常用，方便放进项目报告：

- 相机编号、位点、坐标、拍摄时间、物种中文名、学名、数量、判定类型、标注人、备注。

#### FR-021：导出项目备份包

导出本地全部标注、检测结果、位点清单为一个 JSON 备份包；用户可以在另一台电脑导入恢复项目。

### 3.8 演示模式

- 独立演示入口；
- 预加载公开数据集（Snapshot Serengeti / Caltech Camera Traps）；
- 演示模式禁止导入本地敏感文件夹；
- 用于线上展示，投递、发给圈内人。

## 4. 非功能需求

### 4.1 安全与数据隐私（圈内核心加分项）

- **不会自动上传任何原图到外部服务器**；
- 如果用户使用公网演示站，提醒：不要上传国内保护区涉密影像；
- 所有本地文件访问遵循浏览器权限模型；
- 不收集用户个人信息、不埋点采集野外数据；
- License：MIT。

### 4.2 性能

- 单项目支持至少 20,000 张影像元数据；
- 缩略图按需生成，不一次性渲染全部；
- 批量推理有队列限流，防止把笔记本压垮；
- 导出数据包在前端本地生成（JSZip），不走后端中转。

### 4.3 兼容性

- 优先 Chrome / Edge（File System Access 支持最好）；
- Safari、Firefox 降级到传统文件导入；
- 移动端不作为目标；目标设备是野外工作人员笔记本。

### 4.4 可部署性

- 前端：静态资源，可放在 GitHub Pages / Vercel；
- 推理后端：单文件 FastAPI，可打包成独立可执行程序；
- 文档写明：无 GPU 也可以跑，只是推理速度慢。

## 5. 接口定义（最小）

只列出前端和推理后端之间的接口；其余全部在前端本地计算。

```
POST /api/detect
请求：图片二进制
返回：
{
  "detections": [
    {
      "bbox": [xmin, ymin, xmax, ymax],
      "category": "animal | person | vehicle",
      "speciesNetConfidence": 0.87,
      "detectorConfidence": 0.82,
      "speciesPrediction": {
        "label": "panthera species",
        "confidence": 0.69,
        "scientificName": "panthera",
        "taxonRank": "genus",
        "source": "classifier+rollup_to_genus"
      },
      "speciesCandidates": [
        {
          "label": "snow leopard",
          "confidence": 0.52,
          "scientificName": "Panthera uncia",
          "taxonRank": "species",
          "source": "classifier_candidate"
        }
      ]
    }
  ]
}

GET /api/health
返回：{ "ok": true, "model_version": "SpeciesNet 4.0.3a" }
```

`speciesPrediction` 可为空；只有得到可用动物分类建议时才包含具体物种或更高分类层级。`speciesCandidates` 仅为细粒度备选，原始分数不可与综合置信度直接比较，也不会替代综合结果或自动写入人工标注。后端不存储图片，接收推理、返回结果之后丢弃图像。

## 6. 数据模型（核心）

### ImageRecord

```
interface ImageRecord {
  id: string;
  projectId: string;
  fileHandle?: FileSystemFileHandle;
  fileName: string;
  filePath: string;
  captureTime?: string;
  cameraId?: string;
  siteId?: string;
  detections: Detection[];
  annotation: Annotation | null;
  status: "unprocessed" | "detected" | "reviewed";
  importedAt: string;
}
```

### Detection

```
interface Detection {
  bbox: number[];
  category: "animal" | "person" | "vehicle";
  confidence: number;
}
```

### Annotation

```
interface Annotation {
  verified: boolean;
  isFalseTrigger: boolean;
  taxonName?: string;
  scientificName?: string;
  count?: number;
  individualId?: string;
  notes?: string;
  annotatedBy: string;
  annotatedAt: string;
}
```

### Site（位点）

```
interface Site {
  siteId: string;
  siteName: string;
  lon: number;
  lat: number;
  habitat?: string;
}
```

## 7. 迭代路线划分

### Phase 1：MVP（当前目标，用来发邮件、面试）

完成上面全部主线：导入、解析、调用 MD、标注、地图、质控、三种导出、项目持久化、演示版。
交付物：可跑仓库 + 线上演示 + README。

### Phase 2（后续）

- PWA，支持离线使用；
- WASM MegaDetector，不需要启动独立后端；
- 导入北极花导出数据包，双向互通；
- 增加声学监测（BirdNET）看板；
- 更多国内相机命名解析规则；
- 批量元数据修复工具。

### Phase 3（远期）

- 简单协作：备份包交换；
- 对接无人机航测点位；
- 样方调查表单扩展。

## 8. 风险与取舍

1. **File System Access 权限丢失**：浏览器刷新、权限回收会丢失句柄，不做强保证，提供重新导入入口；
2. **SpeciesNet 推理速度与分类准确度**：CPU 可能较慢，且低质量、夜间或红外影像的物种分类需要人工复核；
3. **物种名录不可能全**：只内置精简名录，允许用户自定义导入；
4. **标准版本更新**：Camtrap DP / DwC 如果更新，留出版本标记，方便后续适配；
5. **不做复杂权限**：MVP 面向单人内业，不是多用户 SaaS。

## 9. 验收标准（什么时候算完成）

满足全部下面条件，就可以发给青远、南京环科所、朱雀会：

- ✅：可以导入公开样图，成功调用 SpeciesNet，获得检测框和物种分类建议；
- ✅：人工标注流程通顺，快捷键可用；
- ✅：导出的 Camtrap DP、DwC-A 使用标准校验工具验证合法；
- ✅：导出 Excel 台账符合国内常规调查表；
- ✅：演示站点可在线访问；
- ✅：仓库文档写清本地部署步骤；
- ✅：不自动上传原图。

如果你接下来需要，我可以再输出：

- 配套 UI 页面草图说明；
- `useExport.ts`，生成合法 Camtrap DP + DwC-A；
- 后端 FastAPI 最小实现；
- 一份给圈内 Discussion 的发布文案。

## 10. 关于实现符合国际标准的标注数据导出的建议

下面聚焦：**Camtrap DP + Darwin Core Archive（DwC‑A）**，这两个是你这个项目最核心的出口；同时附带校验、坑点、工程实现方案、国内对接（北极花 / GBIF IPT）的细节，全部是圈内实际在用的做法，不是纸面标准。

> 核心原则：
> - **元数据导出，绝不导出原图**；
> - 导出包必须可以通过标准校验器一次性跑通；
> - 字段不要自己“发明别名”；
> - 保留足够溯源信息，方便别人追溯：哪张照片、哪个检测框、谁标注、用哪个模型。

## 一、先理清两个标准各自定位
很多人容易混，先划清边界：

- **Camtrap DP（Camera Trap Data Package）**
  - ✅：专门为红外相机陷阱设计，是当前国际保护地、WildBook、很多欧洲/北美保护区首选；
  - ✅：适合完整记录调查、相机、介质、检测、标注、个体；
  - ✅：JSON + CSV 的 Data Package；
  - ✅：北极花、不少国内课题组已经支持导入/对齐。
- **Darwin Core Archive（DwC‑A）**
  - ✅：GBIF 的标准，用于生物多样性“出现记录（occurrence）”提交；
  - ✅：适合把标注好的物种记录上交、公开入库；
  - ✅：不是为红外流水线原生设计，需要把“照片、检测框、相机序列”压进 DwC 的扩展字段；
  - ✅：GBIF IPT 只认合规 DwC‑A。

策略：
- 用户做内业归档、交给保护站、对接北极花 / WildBook → **优先 Camtrap DP**
- 用户准备上交给 GBIF、生物多样性公开库 → **输出 DwC‑A**
- 你的工具：两个都给，分开导出，不要试图用一套字段硬混。

## 二、Camtrap DP 实现要点

### 2.1 使用哪个版本
当前主流稳定版：**Camtrap DP v1.0（也留意 v1.1）**
官方仓库：`tdwg/camtrap-dp`，自带 JSON Schema 和示例数据包。

不要随手抄网上零散示例；导出前用官方 schema 校验。

Camtrap DP 包含几张核心表：
- `deployments.csv`：相机布设（位点、布设起止、坐标、生境）
- `media.csv`：每一张照片（文件名、拍摄时间、文件哈希、相机 ID）
- `detections.csv`：检测/标注记录；一条 detection 可以关联一个 media，可以带 bbox、分类、物种、个体 ID
- `observations.csv`：高层次观测（适合把多条检测合并为一条物种观测，可选）

> 对你的 MVP：`deployments + media + detections` 足够；observations 可以后置。

### 2.2 推荐字段处理

1. **media**
   - `mediaID`：你内部稳定 UUID，不要依赖文件名（文件名会被重命名）
   - `filePath`：只存相对路径；不要写本地绝对路径（Windows / macOS 路径会破坏可移植性）
   - `captureTimestamp`：ISO 8601，带时区；如果相机没有时区，单独标记 `timeUncertainty`
   - `fileHash`：可选但强烈推荐：导出时对原图做 SHA‑256；用于跨系统溯源、防篡改
   - `deploymentID`：关联到布设/位点

2. **detections**
   - `detectionID`：独立 UUID
   - `mediaID`：外键关联 media
   - `boundingBox`：归一化 `[xmin, ymin, width, height]`（⚠️ Camtrap DP 是宽高，不是 `xmax, ymax`，这是高频翻车点！）
   - `speciesNetConfidence`：SpeciesNet 集成分类置信度
   - `detectorConfidence`：MegaDetector 检测框置信度；仅在需要时用于非动物判定的检测框显示
   - `classification`：分两层：模型原始分类（animal/person/vehicle），人工校验后的分类（物种）
   - `taxonName` / `englishName`：分别保存中文俗名和英文俗名；`taxon.scientificName`：学名；`taxon.taxonID`：推荐使用 GBIF taxon ID（非常加分）
   - `individualID`：如果用户标记个体，放这里；空则留空，不要填 `null` 以外的占位字符串
   - `verified`：布尔，表示人工复核

3. **deployments**
   - `deploymentID`：位点/布设 ID
   - `location`：GeoJSON point
   - `start / end`：布设、回收日期；如果不知道，留空而不是随便填
   - `habitat`：自由文本；如果想更规范，可以用推荐的生境 controlled vocabulary

### 2.3 打包结构
标准 Camtrap DP 包是一个目录，打包成 zip：
```
datapackage.json
deployments.csv
media.csv
detections.csv
```
`datapackage.json` 是总清单，引用所有资源、schema、版本、许可证、联系人。

### 2.4 常见坑
- ❌：把 bbox 写成 `[xmin, ymin, xmax, ymax]`；
- ❌：用本地绝对路径；
- ❌：时间格式不是 ISO‑8601；
- ❌：同一个 media 多条 detection 不做正确外键；
- ❌：把“空拍”当成一条 detection；空拍可以在 media 里标记，不生成 detection；
- ❌：硬编码中文到受控词汇；标准优先英文字段，中文名放在专门的 vernacular 字段。

### 2.5 校验工具
- 官方：`camtrap-dp-validate`（JS / Python）
- 你可以在前端导出之后，自动调用轻量校验，在页面直接告诉用户哪里失败

## 三、DwC‑A（Darwin Core Archive）实现要点

DwC‑A 是一个 zip，里面：
- `meta.xml`：告诉 GBIF 每一列是什么、主键、外键
- `occurrence.txt`：主表（出现记录）
- `multimedia.txt`：媒体扩展（必须，用来关联照片）
- 可选：`measurementOrFact.txt`（放置信度、bbox、相机参数等）

> DwC 没有原生“检测框”字段，这是最大痛点。行业共识做法：
> - 把 bbox、模型置信度、相机编号放进 `MeasurementOrFact` 扩展；
> - 一条 occurrence ≈ 一条人工确认的物种记录；
> - 如果一张照片里有多只不同物种，生成多条 occurrence。

### 3.1 occurrence 核心字段（必保）

| 字段 | 建议 |
|---|---|
| `occurrenceID` | UUID，全局唯一；推荐用 `urn:uuid:xxx` |
| `basisOfRecord` | 红外照片固定：`MachineObservation` |
| `scientificName` | 学名；GBIF 会用这个匹配分类 |
| `vernacularName` | 中文名 |
| `taxonID` | GBIF taxon ID（有就填，极大提升入库成功率） |
| `eventDate` | ISO 日期时间 |
| `decimalLatitude / decimalLongitude` | WGS84，保留足够小数位 |
| `geodeticDatum` | `WGS84`，不要省略 |
| `identifiedBy` | 标注人 |
| `identificationDate` | 标注时间 |
| `identificationRemarks` | 备注：SpeciesNet 版本、SpeciesNet / MegaDetector 置信度、是否人工复核 |
| `license` | 如果打算提交 GBIF，推荐 CC BY / CC BY‑NC |

### 3.2 multimedia 扩展
`multimedia.txt` 用来关联照片：
- `mediaID`
- `occurrenceID`
- `accessURI`：这里有一个重要权衡：
  - 如果你不托管原图：不要放可访问 URL；可以放内部文件名 + 说明“原图本地存档”；
  - 如果目标只是上交元数据，很多课题组直接写内部存档编号。

### 3.3 存放检测框与模型信息
用 `MeasurementOrFact`：
- `measurementType`: `boundingBox`
- `measurementValue`: JSON 字符串，归一化框
- `measurementType`: `detectionConfidence`
- `measurementValue`: `0.84`

GBIF 不会索引这些，但它们是保留溯源信息唯一合规方式。

### 3.4 重点避坑
- ❌：不要把一张照片所有物种塞到一条 occurrence；
- ❌：坐标用 GCJ‑02 / BD‑09 不声明；对外导出一律 WGS84；
- ❌：`meta.xml` 写错主键，GBIF IPT 直接拒绝导入；
- ❌：`basisOfRecord` 乱写成 `HumanObservation`；红外自动辅助识别标准是 `MachineObservation`；
- ❌：缺失 `license`；公开提交到 GBIF 必须有许可证。

### 3.5 校验
- GBIF 自带 IPT 校验；
- 在线：GBIF DwC‑A validator；
- 前端导出之后，可以跑轻量 schema 校验，提前拦截。

## 四、字段受控词汇（Vocabulary）

这是区分“玩具 Demo”和圈内可用工具的地方。

- **分类名称**：优先对接 GBIF 分类库；不要自己维护一份学名表；MVP 内置精简名录，每条记录附带可选 `taxonID`；
- **许可证**：提供下拉：CC BY, CC BY‑NC, CC0, 不公开；
- **basisOfRecord**：只允许 DwC 受控值；
- **Camtrap DP 的 deployment 状态、设备类型**：使用标准 CV，不要自由文本乱填。

> 实操：你可以在导出时附带一个“分类匹配报告”：哪些学名在 GBIF 找不到，提前提示用户。

## 五、工程实现方案（前端）

你是 Vue / TS，所有导出都在浏览器本地完成，不经过后端中转。

1. **内部模型和导出模型分离**
   - `ImageRecord / Detection / Annotation`：你的业务模型；
   - 导出器是独立模块：`exportCamtrapDp()`、`exportDwCA()`；
   - 不要让前端界面组件直接写 CSV / zip；导出模块纯函数，输入项目数据，输出二进制包。
   - 好处：以后标准版本升级，只改导出器。

2. **CSV / TSV 生成**
   DwC‑A 习惯用 TSV（tab 分隔），避免逗号在备注字段炸掉解析器；Camtrap DP 常用 CSV；注意转义换行、引号。

3. **打包：JSZip**
   - 在前端把所有文本文件（datapackage.json、csv、meta.xml、txt）打进 zip；
   - **不把原图打进 zip**；只放元数据。

4. **UUID**
   使用稳定 UUID v4；如果以后想跨机器同步项目，这些 ID 就是主键。

5. **时区策略**
   - 如果照片 EXIF / 文件名有时区，用它；
   - 如果相机不知道时区（非常普遍）：
     - 在导出元数据里明确标记时间不确定性；
     - 不要随便假设 UTC+8；
     - 在导出报告提醒用户。

6. **哈希（可选但强烈建议）**
   用户触发导出时，在浏览器里对选中原图做 `crypto.subtle.digest('SHA-256')`，存入 media；
   保护站拿到数据包之后，可以核对他们本地存档。

## 六、对接国内系统的额外适配

### 北极花
北极花本身不完全等于标准 Camtrap DP，但他们接受基于 Camtrap DP 的导入。
建议：
- 在导出页面增加一个开关：「对齐北极花导入偏好」；
- 把位点 ID、相机编号、调查名称映射到他们常用字段；
- 在 README 和导出说明写明：如果导入失败，把数据包发给他们团队，你愿意适配。

### GBIF 中国节点 / 国内生物多样性平台
国内节点有时候对 DwC 宽松一点，但最稳策略仍然是：按国际标准导出，而不是写两套“国标特殊版”；国内平台大多兼容 DwC‑A。

## 七、导出附带的交付物

每个导出包内，额外放一份 `README-export.txt`，自动生成：
- 导出时间、工具名称、版本；
- Camtrap DP / DwC 版本；
- MegaDetector 版本（如果使用）；
- 是否人工复核；
- 坐标基准；
- 许可证；
- “本包不含原始影像，影像由调查方本地存档”。

同时在页面生成一份“导出质控摘要”：
- 总记录；
- 缺失坐标；
- 无学名；
- 时间可疑；
- bbox 数量；
- 是否全部通过 schema 校验。

## 八、最小落地顺序（建议）

1. 先实现 Camtrap DP v1.0 导出，只做 `deployments + media + detections`；用官方样例数据包比对，保证结构一致；
2. 然后做 DwC‑A，优先保证 `occurrence + multimedia`；
3. 加入前端轻量校验；
4. 增加 GBIF taxon ID 匹配、导出摘要；
5. 最后做“北极花友好”映射开关。

## 九、一个关键设计取舍

不要试图自动把每一条 MegaDetector 检测直接变成一条正式 occurrence / detection：
- **检测 = AI 猜测**
- **标注 = 人工确认**

你的导出器应该只导出用户标记为 `verified` 的记录；未复核的可以单独导出为“待复核数据包”，但默认导出包不混进去。这也是保护地内业的标准流程。

如果你想要，我接下来可以直接写两份 TypeScript 导出骨架：
- `exportCamtrapDP.ts`
- `exportDwCA.ts`

包含生成 datapackage.json、meta.xml、TSV/CSV、JSZip 打包，并且内置上面提到的字段规则。