# Camera-trap night-time test images

[English](README.md) | [简体中文](README.zh-CN.md)

This directory contains 14 JPEG images downloaded from the public Caltech Camera Traps dataset for local detector tests. The additional bird and felid examples were selected from bounding-box annotations and visually checked to confirm that the targets are clearly visible.

The selection criteria are an annotated capture time from 20:00 through 05:59, an animal class label, and a near-grayscale thumbnail. The dataset does not identify the infrared sensor type for every image. These are infrared-style night-time samples, but they are not all confirmed to have been captured by infrared sensors, and they are not thermal images.

- Dataset: [Caltech Camera Traps (LILA)](https://lila.science/datasets/caltech-camera-traps/)
- Data license: [CDLA-Permissive 1.0](https://cdla.io/permissive-1-0/)
- Paper: Sara Beery, Grant Van Horn, and Pietro Perona. *Recognition in Terra Incognita*. ECCV 2018.

| File | Dataset class | Annotated capture time |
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
| [59d7522d-23d2-11e8-a6a3-ec086b02610b.jpg](./59d7522d-23d2-11e8-a6a3-ec086b02610b.jpg) | mountain lion | 2014-07-28 20:06:59 |

## Performance test set

The 1,000-image set used for bulk-import performance tests is stored in the sibling directory `../camera-traps-performance-1000/`. This large directory is excluded by `.gitignore`. The images come from the same Caltech Camera Traps dataset and use the license and citation above.

Selection criteria are an annotated capture time from 20:00 through 05:59, an animal class label, no more than one image per sequence, and at least 95% of pixels in a 64×64 thumbnail having a maximum RGB-channel difference of 15 or less. `manifest.csv` records the source filename, capture time, class, rights holder, and grayscale ratio.
