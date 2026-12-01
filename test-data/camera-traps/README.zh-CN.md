# 相机陷阱夜间测试照片

[English](README.md) | 简体中文

本目录包含 14 张从公开的 Caltech Camera Traps 数据集中下载的 JPEG，供本地检测流程测试。新增鸟类与猫科样例依据带目标框的标注筛选，并逐张目视确认目标清晰可辨。

筛选条件是数据集标注时间在 20:00–05:59、有动物类别标注，且缩略图呈近灰度。数据集没有单独标记每张照片是否由红外传感器拍摄，因此这些是红外风格的夜间样本，不保证传感器类型，也不是热成像照片。

- 数据集：[Caltech Camera Traps (LILA)](https://lila.science/datasets/caltech-camera-traps/)
- 数据许可：[CDLA-Permissive 1.0](https://cdla.io/permissive-1-0/)
- 论文：Sara Beery, Grant Van Horn, Pietro Perona. *Recognition in Terra Incognita*. ECCV 2018.

| 文件 | 数据集类别 | 标注拍摄时间 |
|---|---|---|
| [59641f56-23d2-11e8-a6a3-ec086b02610b.jpg](./59641f56-23d2-11e8-a6a3-ec086b02610b.jpg) | opossum | 2012-03-29 02:34:13 |
| [598de824-23d2-11e8-a6a3-ec086b02610b.jpg](./598de824-23d2-11e8-a6a3-ec086b02610b.jpg) | raccoon | 2013-12-25 21:48:54 |
| [59be3ee3-23d2-11e8-a6a3-ec086b02610b.jpg](./59be3ee3-23d2-11e8-a6a3-ec086b02610b.jpg) | rodent | 2015-04-26 03:54:38 |
| [5a1cb0d8-23d2-11e8-a6a3-ec086b02610b.jpg](./5a1cb0d8-23d2-11e8-a6a3-ec086b02610b.jpg) | opossum | 2012-04-19 22:13:23 |
| [59e919aa-23d2-11e8-a6a3-ec086b02610b.jpg](./59e919aa-23d2-11e8-a6a3-ec086b02610b.jpg) | opossum | 2012-03-15 02:54:19 |
| [59c80528-23d2-11e8-a6a3-ec086b02610b.jpg](./59c80528-23d2-11e8-a6a3-ec086b02610b.jpg) | deer | 2015-03-25 01:22:09 |
| [59a17d7f-23d2-11e8-a6a3-ec086b02610b.jpg](./59a17d7f-23d2-11e8-a6a3-ec086b02610b.jpg) | rodent | 2014-01-05 01:14:10 |
| [5976a3a9-23d2-11e8-a6a3-ec086b02610b.jpg](./5976a3a9-23d2-11e8-a6a3-ec086b02610b.jpg) | cat | 2012-05-30 23:08:24 |
| [59c8031c-23d2-11e8-a6a3-ec086b02610b.jpg](./59c8031c-23d2-11e8-a6a3-ec086b02610b.jpg) | opossum | 2011-07-01 02:09:04 |
| [59ccd2b3-23d2-11e8-a6a3-ec086b02610b.jpg](./59ccd2b3-23d2-11e8-a6a3-ec086b02610b.jpg) | rodent | 2014-03-05 02:57:55 |
| [589e69af-23d2-11e8-a6a3-ec086b02610b.jpg](./589e69af-23d2-11e8-a6a3-ec086b02610b.jpg) | bird | 2012-04-09 22:36:25 |
| [59452b52-23d2-11e8-a6a3-ec086b02610b.jpg](./59452b52-23d2-11e8-a6a3-ec086b02610b.jpg) | bird | 2012-03-26 23:10:06 |
| [58ef6ec8-23d2-11e8-a6a3-ec086b02610b.jpg](./58ef6ec8-23d2-11e8-a6a3-ec086b02610b.jpg) | bird | 2011-05-08 20:03:15 |
| [59d7522d-23d2-11e8-a6a3-ec086b02610b.jpg](./59d7522d-23d2-11e8-a6a3-ec086b02610b.jpg) | mountain_lion | 2014-07-28 20:06:59 |

## 性能测试样本

供大量导入性能测试使用的 1000 张影像存放于 `../camera-traps-performance-1000/`，该大体积目录由 `.gitignore` 排除，避免加入版本库。样本来自同一 Caltech Camera Traps 数据集，沿用上方许可与引用信息。筛选条件为标注拍摄时间 20:00–05:59、有动物类别标注、每个序列最多一张，且 64×64 缩略图中至少 95% 像素的 RGB 通道最大差不超过 15。`manifest.csv` 记录源文件名、拍摄时间、类别、权利人和灰度比例。

数据集没有逐张标注红外传感器类型；这些是红外风格的夜间样本，不保证都由红外传感器拍摄，也不是热成像照片。
