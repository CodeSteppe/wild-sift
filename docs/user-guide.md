# Wild Sift Desktop User Guide

[English](user-guide.md) | [简体中文](user-guide.zh-CN.md)

**Applies to version 0.1.0 · Windows desktop app**

This guide covers installing and using the Wild Sift desktop app, managing projects, reviewing images, working with the site map and quality checks, and exporting data.

> The app UI in version 0.1.0 is in Simplified Chinese. UI labels are kept in Chinese in this guide so they can be matched to the app. The desktop app stores local paths to original images but does not copy or move them. The default inference service runs locally. If you change its address to a remote server, images are sent to that server during detection.

## Contents

1. [Install and launch](#1-install-and-launch)
2. [Project list and overview](#2-project-list-and-overview)
3. [Import images and sites](#3-import-images-and-sites)
4. [Review images](#4-review-images)
5. [SpeciesNet detection](#5-speciesnet-detection)
6. [Site map](#6-site-map)
7. [Data quality](#7-data-quality)
8. [Export and backup](#8-export-and-backup)
9. [Data storage and privacy](#9-data-storage-and-privacy)
10. [Frequently asked questions](#10-frequently-asked-questions)

## 1. Install and launch

### Install

1. Download `Wild Sift Setup 0.1.0.exe` from the project's releases page.
2. Open the installer and follow the prompts.
3. Launch **Wild Sift** from the Start menu or desktop shortcut.

The desktop installer includes the app runtime and local inference program; you do not need to install Node.js or Python. Windows may warn that the app is unsigned. Verify that the installer comes from a trusted source before choosing whether to run it.

### First launch

The first time the local inference service starts, the model needs to initialize. This may take several minutes. The app window can open while initialization continues. While the model loads, a banner indicates its status and detection actions are unavailable; detection becomes available once the service is ready. Normal desktop use does not require manually starting the backend or configuring a port.

## 2. Project list and overview

### Project list

The project list appears when you first open the app. Select **“新建项目” (New project)** to create a survey, or open **“浏览演示数据” (Browse demo data)** to explore the interface. The demo project contains synthetic records and no original photographs.

![Project list and demo data entry](images/01-project-list.png)

*Figure 1. Project list. Create a project, import a backup, or open synthetic demo data.*

### Create a project

Select **“新建项目” (New project)** on the project list and enter a project name. You can also enter the lead, year, region, notes, camera time zone, survey design, separate data and media licenses, and predefined sites.

![New project form](images/02-create-project.png)

*Figure 2. New project form. You can leave the camera time zone as “unknown” and set it later from the project overview.*

- **Project name** is required.
- **Camera time zone** is used to interpret capture and deployment times without an explicit time zone. Leave it blank if it is unknown; do not guess. The form provides common options. After creating the project, you can enter `Z` or a valid UTC offset such as `+08:00` in the project overview.
- **Data license** is used by DwC-A Occurrence. Choose a public license only when you have the right to grant it; select **“不公开” (Not public)** or leave it unset otherwise.
- **Media license** applies to the referenced original photos. Camtrap DP includes license metadata only when both the data and media scopes have public licenses.
- **Predefined sites** can be imported from CSV when creating the project, or added later from the site map.

### Project overview

After opening a project, the sidebar provides **“项目概览” (Project overview)**, **“影像审核” (Image review)**, **“位点地图” (Site map)**, **“数据质控” (Data quality)**, and **“数据导出” (Data export)**. The overview shows image, review-progress, and site statistics.

![Project overview](images/03-project-overview.png)

*Figure 3. Project overview. Select a statistics card to open all images, reviewed images, images pending review, or the site map.*

Select **“项目导出设置” (Project export settings)** to change the camera time zone and data or media licenses at any time.

![Camera time-zone settings in the project overview](images/06-timezone-settings.png)

*Figure 4. Camera time-zone setting. Leave it blank if unknown; do not guess a time zone just to clear a quality warning.*

| Card | Action |
|---|---|
| Total images | Opens image review with all images |
| Reviewed | Opens image review filtered to reviewed images |
| Pending review | Opens image review filtered to images pending review |
| Number of sites | Opens the site map |

The project list, project overview, and app header also provide entry points for importing a project backup. Deleting a project removes its metadata and image records, but does not delete the original photo files.

## 3. Import images and sites

### Import camera-trap images

Select **“导入影像” (Import images)** from the project overview, or choose **“添加影像” (Add images)** or **“选择文件夹” (Select folder)** in image review. The app currently supports **JPG/JPEG**. You can select multiple images or a camera-card folder.

During import, the app calculates a SHA-256 fingerprint locally to identify duplicate photos:

- Images with identical content are linked to an existing record rather than added as duplicates.
- If a file at the same path has different content, the app asks whether to import it as a new image. Keeping the old record does not overwrite its annotations.
- Original photos are not copied into the app directory or project database.

The app tries to read camera IDs and capture times from filenames. Common supported patterns include:

```text
CAM01_20250712083000.JPG
20250712_083000.JPG
2025-07-12_08-30-00.JPG
```

Images can still be imported if their filenames do not match these patterns. You can enter or correct the camera ID and capture time in the single-image review form.

### Import sites from CSV

A site list must include at least a site ID, longitude, and latitude. For example:

```csv
siteId,siteName,lon,lat,habitat,deploymentStart,deploymentEnd
S01,North trailhead,104.1000,30.7000,Evergreen broadleaf forest,2025-07-12T08:00:00+08:00,2025-08-12T18:00:00+08:00
```

Common column names are supported, including `siteId`/`site_id`/`位点ID`, `siteName`/`site_name`/`位点名称`, `lon`/`longitude`/`经度`, and `lat`/`latitude`/`纬度`. `habitat`, `deploymentStart`, and `deploymentEnd` are optional. The site map provides a downloadable CSV example.

- Use WGS84 decimal-degree coordinates: longitude from -180 to 180 and latitude from -90 to 90.
- Site IDs are required and must be unique. If a required value is missing, a coordinate is invalid, or an ID is duplicated, the entire file is rejected rather than partially imported.
- Use ISO 8601 for times, for example `2025-07-12T08:00:00+08:00`. If a time has no `Z` or UTC offset, set the project's camera time zone explicitly.
- **Importing a CSV into an existing project replaces the entire site list; it does not append to it.** Keep every site you want to retain in the file. Existing image-to-site associations are not automatically changed.

## 4. Review images

### Wall view and filters

Image review defaults to a wall of image cards. The number in the heading and the list count show the **current filtered results**, which may not equal the total number of images in the project.

![Image review wall](images/04-review-wall.png)

*Figure 5. First page of the image wall. The 20 thumbnails are real night-time camera-trap images from the performance test set. See the [test-image notes](../test-data/camera-traps/README.md) for source and license details.*

You can combine these filters:

- Search filenames, camera IDs, and species names.
- Filter by review status: all, pending review, reviewed, blank, has detection boxes, or metadata issues.
- Filter by camera, site, species, and capture date range.

The wall shows 20 images per page by default. Use the pagination controls to enter a page number and page size; page numbers start at 1 and page size must be at least 1. Changing filters returns to the first page. Very large page sizes may slow rendering.

### Batch actions

Select the checkboxes beside image cards, or choose **“本页” (Select this page)**, to run an action on the selected images:

- **“检测所选” (Detect selected):** Run model detection on the selected images.
- **“标记所选为空拍” (Mark selected as blank):** Mark the whole selected images as blank/false triggers.
- **“修改所选备注” (Edit selected notes):** Change notes on existing annotations.
- **“清除所选标注” (Clear selected annotations):** Remove manual annotations from selected records.
- **“删除所选” (Delete selected):** Delete local image records without deleting the original photos.

**“本页” (Select this page)** selects only the current page. Check the selection count and images before running a batch action.

### Review a single image

Select an image card to open single-image review:

![Single-image review with a real night-time camera-trap image](images/05-single-review.png)

*Figure 6. Single-image review. The example image is from the Caltech Camera Traps test images; see the [test-image notes](../test-data/camera-traps/README.md) for source and license details. In a project, this view shows the images you imported.*

A recommended review sequence:

1. Check the original image and model detection boxes.
2. Choose a classification: animal, person, vehicle, or blank.
3. For animals, enter the Chinese common name, English common name, scientific name, count, individual identifier, and notes.
4. Correct the camera ID and capture time, and select the survey site.
5. Select **“保存” (Save)** or **“保存并下一张” (Save and next)** to submit the manual review.

The panel initially shows the classification, Chinese and scientific names, count, and model suggestions. Expand **“相机、时间与位点”** for camera, time, and site, or **“更多标注信息”** for the English name, individual ID, notes, and annotator. The collapsed summaries indicate entered information; expanding or collapsing does not save or discard drafts. The model threshold and service address are under **“检测设置”**, and additional model candidates can be expanded separately.

If an image has multiple detection boxes, select each target in the **“检测目标” (Detection targets)** list and annotate it separately. Use **“当前目标误检” (Current target is a false positive)** for an individual incorrect box; this does not affect real targets in the same image. Use **“整张影像假触发” (Whole image is a false trigger)** only when there are no real targets anywhere in the image. Drafts are preserved when switching targets. Saving can submit completed annotations while unfinished targets remain pending review.

For missed animals or images without detection boxes, first complete and save the image review, then expand **“补充物种” (Additional species)** to add, edit, or delete entries. Save each entry separately. These observations have no bounding box or model confidence. Unsaved additional-species drafts are discarded when changing images; marking the whole image blank or clearing annotations removes the saved entries. Backups and exports include them once the image review is complete.

Use **“从分类名录选择 / 自建” (Choose from taxonomy / customize)** to open a dialog and browse by class, order, family, and genus or search names. Selecting a species fills the annotation and closes the dialog. The built-in hierarchy is limited to the SpeciesNet model's taxa and uses scientific names for ranks; verify identifications independently. You can add project-specific categories and species or delete custom entries without changing existing annotations. Custom entries are included in project backups.

Camera, time, and site metadata are shared by all targets in an image. Select **“返回照片墙” (Back to image wall)** to return to the list.

Keyboard shortcuts work in the review area when an input field is not being edited:

| Shortcut | Action |
|---|---|
| `Space` | Save and move to the next image |
| `S` | Save the current annotation |
| `D` | Mark the whole image as blank and move to the next |
| `A` | Select animal |
| `P` | Select person |
| `V` | Select vehicle |
| `←` / `→` | Move to the previous/next image |

### Original image preview is unavailable

The desktop app stores the local path to each selected original image; it does not copy the photo. If the original was moved or renamed, or its drive is disconnected, select **“关联到此记录” (Link to this record)** in single-image review and choose the original file again. Existing annotations and detection results are retained.

## 5. SpeciesNet detection

The desktop app starts the local inference service automatically, so you normally do not need to change the service URL. The inference panel in single-image review has a button to detect the current image; expand **“检测设置” (Detection settings)** to test the connection or change the threshold and service URL.

Batch detection is available in two places:

- **“检测未审核影像（N）” (Detect pending-review images (N))** at the top of image review detects pending-review images in the **current filtered results**. The number in parentheses is the queue size. The button is disabled if there are no matching images pending review.
- Select images in the wall and choose **“检测所选” (Detect selected)**.

The queue shows progress and can be paused, resumed, or cancelled. The annotation panel is read-only while detection is running. When it finishes, you can check the number of failures and retry failed items.

The model detects animals, people, and vehicles, and suggests species for animals. The confidence threshold controls whether the combined suggestion is shown and added to a draft. Model output is a suggestion, not a reviewed annotation; verify it and save it manually. The model may only classify an image to a broader level such as genus or family. Original candidate scores are not directly comparable with the combined confidence.

If you change the inference service URL to a remote service, images are sent to that address. Use only a service you trust.

## 6. Site map

The site map shows survey site locations, the number of associated images, and review status for each site.

![Site map](images/07-site-map.png)

*Figure 7. The site map uses the built-in offline basemap of mainland China, Hong Kong, Macao, and Taiwan. Site markers appear on the map, with site and review status listed at the right.*

- Select a site in the list on the right to focus it; use the coordinate-edit control to correct its longitude and latitude.
- Select a map marker to open image review filtered to that site.
- Use the map toolbar to zoom in or out, reset the view, or enter full-screen mode.
- Use the survey timeline at the bottom of the page to select an image and open it for review.
- If there are no sites, import a site CSV. Importing an updated CSV replaces the current site list.
- You can load a local `.pmtiles` file as the basemap. A custom basemap is read only for the current session; select it again after restarting the app.

Map coordinates are not sent to an online map service. If no basemap is loaded, the app can still display local site coordinates on a canvas.

## 7. Data quality

The data-quality page shows images missing metadata, sites missing deployment details, future timestamps, and other issues.

![Data quality issues](images/08-data-quality.png)

*Figure 8. Example quality page with missing site deployment times and a project time-zone issue.*

Select an issue to jump to the relevant place:

- **Project time-zone issue:** Opens the camera time-zone setting.
- **Project-level site or deployment issue:** Opens the map and selects the relevant site.
- **Image-level issue:** Opens the corresponding image. If needed, old filters are cleared so that the image is not hidden.

![Open time-zone settings from a quality issue](images/09-quality-timezone-action.png)

*Figure 9. Open the camera time-zone setting directly from a project time-zone warning.*

Quality checks cover camera IDs, capture times, project time zone and license scopes, site coordinates and associations, deployment start and end times, media paths, taxonomy, suspected duplicates, and sequences of blank images. Select **“重新检查” (Recheck)** to reevaluate time-related issues using the current time.

If required Camtrap DP fields are missing or invalid, the export page shows a warning but still allows file generation. Resolve quality issues first, then validate the package with the official Camtrap DP or GBIF validator. A sequence of blank images is a warning only and does not block export.

## 8. Export and backup

Data exports use reviewed records only. Each format applies additional filtering, so the number of rows may differ from the number of reviewed images.

![Export and project backup](images/10-export-and-backup.png)

*Figure 10. Export page. Files are created locally and do not include original photos.*

| Format | Contents | Use |
|---|---|---|
| Camtrap DP | ZIP with `deployments.csv`, `media.csv`, `observations.csv`, and a data-package descriptor | Camera-trap survey archiving and data exchange |
| DwC-A | ZIP with `occurrence.txt`, `multimedia.txt`, `measurementOrFact.txt`, and `meta.xml` | Darwin Core / GBIF workflows; animal Occurrences only |
| Survey log (Excel) | `.xlsx` with cameras, sites, times, and reviewed observations | Day-to-day organization and reporting |
| Project backup (JSON) | Project, site, detection-box, and annotation metadata | Move or save a project copy |

The Camtrap DP media table has one row per reviewed image. Whole-image false triggers are recorded as `blank`; individual false-positive boxes are excluded from the observations table. DwC-A includes animal observations only, uses `MachineObservation`, and stores normalized bounding boxes and available model confidence values in `measurementOrFact.txt`. DwC-A uses the data license for Occurrence and the media license for Multimedia. Camtrap DP license metadata is included only when both scopes have public licenses. The reviewed-image count shown on the export page is not the row count for every format.

### Back up and restore

Download a project backup JSON from the export page. Import it using the restore-backup entry point in the app header. A backup does not include original photos or local photo paths:

- After restoring, select the original images again to preview or run detection.
- If the backup's project ID matches an existing project, restoring **replaces** that project's data and image records; it does not merge them. Back up the current project first.
- JSON backups can move project metadata between the desktop and browser apps; relink the original images after migration.

## 9. Data storage and privacy

- Project, site, image-record, detection, and annotation data are stored locally in the app. There is no account sync or cloud project library.
- The desktop app stores the local paths to original photos. Deleting a project or image record in the app does not delete the original file.
- The inference service runs locally and binds to a local interface by default. If you change its URL, images sent for detection go to that address.
- Exports and project backups do not include original photos. Before publishing or submitting data, verify licenses, taxonomy, time zones, deployment details, and coordinate reference systems.

## 10. Frequently asked questions

### The app opens, but detection is unavailable

The local model may need time to initialize on first launch. Check that the inference service in single-image review is connected, then select **“测试连接” (Test connection)**. If it still fails, restart the app and try again. Use a non-default remote service URL only if you have verified that it is trusted.

### The original image preview is unavailable

Check that the photo is still at the path recorded during import. If it was moved or renamed, or its drive is disconnected, select **“关联到此记录” (Link to this record)** and locate the original file again. Images restored from a backup or migrated between the browser and desktop apps also need to be relinked.

### Imported photos have no camera ID or capture time

Confirm that the file is JPG/JPEG. Use filenames that include the camera ID and capture time when possible. You can enter unrecognized values manually on the single-image review page.

### Export warns about time zone or deployment information

Set the camera time zone in the project overview. Import a complete site CSV containing deployment start and end times. Do not infer the camera time zone from the computer's time zone or use photo timestamps as deployment dates.

### My sites do not appear on the map

Check that site IDs and coordinates in the CSV are valid and that coordinates use WGS84. Without a basemap, the map can still show a local coordinate canvas. You can also load a local `.pmtiles` file.

### Export buttons are disabled

Camtrap DP, DwC-A, and Excel require at least one reviewed record. Project backups can be exported separately. Model detection does not complete review automatically; verify and save annotations manually.

## Current limitations

- Image import supports JPG/JPEG only.
- The desktop app records original-image paths but does not copy photos; relink a source file if it becomes unavailable.
- Projects and photos do not sync automatically between devices. Use a project backup to move metadata.
- Model predictions do not replace human review.
- Before formal submission, validate export field mappings with the official Camtrap DP or GBIF validator.
