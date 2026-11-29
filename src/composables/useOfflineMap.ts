import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import type { GeoJSONSource, Map as MapLibreMap, MapOptions } from 'maplibre-gl'
import type { Header as PMTilesHeader, PMTiles as PMTilesArchive, Protocol as PMTilesProtocol, TileType as PMTilesTileType } from 'pmtiles'
import type { WorkspaceView } from '../appTypes'
import { messageOf } from '../errorMessage'
import type { Project, Site } from '../types'

export const DEFAULT_MAP_MAX_ZOOM = 16

interface LocalPMTilesMap {
  fileName: string
  isDefault: boolean
  archiveKey: string
  archive: PMTilesArchive
  header: PMTilesHeader
  tileType: PMTilesTileType
  vectorLayerIds: string[]
  isProtomapsBasemap: boolean
  attribution: string
}

interface MapSite extends Site {
  hasReviewed: boolean
}

interface UseOfflineMapOptions {
  view: Ref<WorkspaceView>
  currentProject: Ref<Project | null>
  sites: ComputedRef<MapSite[]>
  selectedSite: Ref<string>
  siteFilter: Ref<string>
  notify: (message: string) => void
  showError: (message: string) => void
}

type MapStyle = Exclude<MapOptions['style'], string | undefined>
type MapStyleLayer = MapStyle['layers'][number]

export function useOfflineMap({
  view,
  currentProject,
  sites,
  selectedSite,
  siteFilter,
  notify,
  showError,
}: UseOfflineMapOptions) {
  const mapElement = ref<HTMLElement | null>(null)
  const localPMTilesMap = shallowRef<LocalPMTilesMap | null>(null)
  const defaultPMTilesLoading = ref(false)
  const isMapFullscreen = ref(false)
  let map: MapLibreMap | null = null
  let mapRuntimePromise: Promise<typeof import('maplibre-gl')> | null = null
  let pmtilesProtocol: PMTilesProtocol | null = null
  let defaultPMTilesAttempted = false
  let initialMapView: { center: [number, number]; zoom: number } | null = null
  let pendingFocusSiteId: string | null = null

  watch([view, currentProject], async () => {
    if (view.value !== 'map') {
      map?.remove()
      map = null
      initialMapView = null
      pendingFocusSiteId = null
      return
    }
    await nextTick()
    await createMap()
  }, { flush: 'post' })

  watch(sites, (nextSites) => {
    const source = map?.getSource('sites') as GeoJSONSource | undefined
    if (source) source.setData(toFeatureCollection(nextSites))
  }, { deep: true })

  onMounted(() => {
    document.addEventListener('fullscreenchange', onFullscreenChange)
  })

  onBeforeUnmount(() => {
    document.removeEventListener('fullscreenchange', onFullscreenChange)
    map?.remove()
  })

  function loadMapRuntime(): Promise<typeof import('maplibre-gl')> {
    if (!mapRuntimePromise) {
      mapRuntimePromise = Promise.all([
        import('maplibre-gl'),
        import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'),
        import('pmtiles'),
      ]).then(([maplibregl, worker, pmtiles]) => {
        maplibregl.setWorkerUrl(worker.default)
        pmtilesProtocol = new pmtiles.Protocol()
        maplibregl.addProtocol('pmtiles', pmtilesProtocol.tile)
        return maplibregl
      }).catch((error: unknown) => {
        mapRuntimePromise = null
        throw error
      })
    }
    return mapRuntimePromise
  }

  function isObjectRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
  }

  function pmtilesVectorLayerIds(metadata: unknown): string[] {
    if (!isObjectRecord(metadata) || !Array.isArray(metadata.vector_layers)) return []
    return metadata.vector_layers.flatMap((layer) =>
      isObjectRecord(layer) && typeof layer.id === 'string' ? [layer.id] : [],
    )
  }

  function pmtilesAttribution(metadata: unknown, isProtomapsBasemap: boolean): string {
    if (isObjectRecord(metadata) && typeof metadata.attribution === 'string' && metadata.attribution.trim()) {
      const attribution = metadata.attribution
        .replace(/<[^>]*>/g, ' ')
        .replace(/&copy;|&#169;/gi, '©')
        .replace(/&amp;/gi, '&')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      return isProtomapsBasemap && !attribution.toLowerCase().includes('protomaps')
        ? `${attribution} · © Protomaps`
        : attribution
    }
    return isProtomapsBasemap
      ? '© Protomaps · © OpenStreetMap contributors'
      : '请遵循 PMTiles 文件的数据署名要求。'
  }

  function genericVectorLayers(sourceLayers: string[]): MapStyleLayer[] {
    const fillLayers: MapStyleLayer[] = []
    const lineLayers: MapStyleLayer[] = []
    const pointLayers: MapStyleLayer[] = []
    sourceLayers.forEach((sourceLayer, index) => {
      const id = `offline-${index}-${sourceLayer.replace(/[^a-zA-Z0-9_-]/g, '-')}`
      const lowerName = sourceLayer.toLowerCase()
      const waterLayer = /water|lake|ocean|river/.test(lowerName)
      const greenLayer = /earth|landcover|landuse|forest|wood|park|grass/.test(lowerName)
      fillLayers.push({
        id: `${id}-fill`,
        type: 'fill',
        source: 'offline-basemap',
        'source-layer': sourceLayer,
        filter: ['==', '$type', 'Polygon'],
        paint: {
          'fill-color': waterLayer ? '#c3dce6' : greenLayer ? '#d9e7d2' : '#e8e5dc',
          'fill-opacity': 0.9,
          'fill-outline-color': '#cbd3c8',
        },
      })
      lineLayers.push({
        id: `${id}-line`,
        type: 'line',
        source: 'offline-basemap',
        'source-layer': sourceLayer,
        filter: ['==', '$type', 'LineString'],
        paint: {
          'line-color': waterLayer ? '#91bdcc' : '#b4aa95',
          'line-width': 1.2,
        },
      })
      pointLayers.push({
        id: `${id}-point`,
        type: 'circle',
        source: 'offline-basemap',
        'source-layer': sourceLayer,
        filter: ['==', '$type', 'Point'],
        paint: {
          'circle-radius': 3,
          'circle-color': '#71856f',
          'circle-stroke-width': 1,
          'circle-stroke-color': '#fff',
        },
      })
    })
    return [...fillLayers, ...lineLayers, ...pointLayers]
  }

  function basemapLabelLayer(layer: MapStyleLayer): MapStyleLayer | undefined {
    if (layer.type !== 'symbol') return layer
    if (!layer.layout?.['text-field']) return undefined
    const layout = { ...layer.layout }
    delete layout['icon-image']
    delete layout['icon-size']
    delete layout['icon-padding']
    delete layout['icon-rotation-alignment']
    delete layout['icon-rotate']
    return { ...layer, layout }
  }

  async function createMapStyle(): Promise<MapStyle> {
    const sources: MapStyle['sources'] = {}
    const layers: MapStyle['layers'] = [
      { id: 'background', type: 'background', paint: { 'background-color': '#eef2ea' } },
    ]
    const style: MapStyle = { version: 8, sources, layers }
    const localMap = localPMTilesMap.value
    if (!localMap) return style

    const url = `pmtiles://${localMap.archiveKey}`
    const { TileType } = await import('pmtiles')
    if ([TileType.Png, TileType.Jpeg, TileType.Webp, TileType.Avif].includes(localMap.tileType)) {
      sources['offline-basemap'] = {
        type: 'raster',
        url,
        tileSize: 256,
        attribution: localMap.attribution,
      }
      layers.push({ id: 'offline-raster', type: 'raster', source: 'offline-basemap' })
    } else {
      const sourceId = localMap.isProtomapsBasemap ? 'protomaps' : 'offline-basemap'
      sources[sourceId] = { type: 'vector', url, attribution: localMap.attribution }
      if (localMap.isProtomapsBasemap) {
        const { layers: basemapLayers, namedFlavor } = await import('@protomaps/basemaps')
        const fontBaseUrl = new URL(`${import.meta.env.BASE_URL}fonts/`, window.location.href).href
        style.glyphs = `${fontBaseUrl}{fontstack}/{range}.pbf`
        layers.push(
          ...basemapLayers(sourceId, namedFlavor('light'), { lang: 'zh' })
            .filter((layer) => layer.id !== 'background')
            .flatMap((layer) => {
              const labelLayer = basemapLabelLayer(layer)
              return labelLayer ? [labelLayer] : []
            }),
        )
      } else {
        layers.push(...genericVectorLayers(localMap.vectorLayerIds))
      }
    }
    return style
  }

  async function refreshMap(): Promise<void> {
    if (view.value !== 'map') return
    map?.remove()
    map = null
    await nextTick()
    await createMap()
  }

  async function inspectPMTilesFile(file: File, isDefault: boolean): Promise<LocalPMTilesMap> {
    if (!/\.pmtiles$/i.test(file.name)) {
      throw new Error('请选择 .pmtiles 格式的离线地图文件。')
    }
    await loadMapRuntime()
    const { FileSource, PMTiles, TileType } = await import('pmtiles')
    const fileSource = new FileSource(file)
    const archiveKey = `local-${crypto.randomUUID()}`
    const archive = new PMTiles({
      getKey: () => archiveKey,
      getBytes: (offset, length) => fileSource.getBytes(offset, length),
    })
    const header = await archive.getHeader()
    const isRaster = [TileType.Png, TileType.Jpeg, TileType.Webp, TileType.Avif].includes(header.tileType)
    const isVector = header.tileType === TileType.Mvt
    if (!isRaster && !isVector) {
      throw new Error(header.tileType === TileType.Mlt
        ? '当前地图渲染器暂不支持 MLT 瓦片，请选择栅格瓦片或 MVT 矢量瓦片。'
        : '该 PMTiles 文件不是支持的栅格或 MVT 矢量地图瓦片。')
    }
    const metadata = header.jsonMetadataLength ? await archive.getMetadata() : undefined
    const vectorLayerIds = isVector ? pmtilesVectorLayerIds(metadata) : []
    if (isVector && !vectorLayerIds.length) {
      throw new Error('矢量 PMTiles 缺少 vector_layers 元数据，无法自动绘制。')
    }
    const layerSet = new Set(vectorLayerIds)
    const isProtomapsBasemap = ['earth', 'landcover', 'landuse', 'roads', 'water', 'buildings']
      .every((layer) => layerSet.has(layer))
    return {
      fileName: file.name,
      isDefault,
      archiveKey,
      archive,
      header,
      tileType: header.tileType,
      vectorLayerIds,
      isProtomapsBasemap,
      attribution: pmtilesAttribution(metadata, isProtomapsBasemap),
    }
  }

  function activatePMTilesMap(selectedMap: LocalPMTilesMap): void {
    if (!pmtilesProtocol) throw new Error('PMTiles 协议尚未初始化。')
    const previousMap = localPMTilesMap.value
    if (previousMap) pmtilesProtocol.tiles.delete(previousMap.archiveKey)
    localPMTilesMap.value = selectedMap
    pmtilesProtocol.add(selectedMap.archive)
  }

  async function loadDefaultPMTiles(): Promise<void> {
    if (defaultPMTilesAttempted || localPMTilesMap.value) return
    defaultPMTilesAttempted = true
    defaultPMTilesLoading.value = true
    try {
      const url = new URL(`${import.meta.env.BASE_URL}default-china.pmtiles`, window.location.href)
      const response = await fetch(url)
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${url.pathname}`)
      const file = new File([await response.blob()], 'default-china.pmtiles', { type: 'application/octet-stream' })
      activatePMTilesMap(await inspectPMTilesFile(file, true))
    } catch (error) {
      defaultPMTilesAttempted = false
      throw error
    } finally {
      defaultPMTilesLoading.value = false
    }
  }

  async function loadLocalMap(event: Event): Promise<void> {
    const input = event.currentTarget
    if (!(input instanceof HTMLInputElement)) return
    const file = input.files?.[0]
    if (!file) return

    try {
      if (defaultPMTilesLoading.value) throw new Error('默认离线地图仍在加载，请稍后再试。')
      activatePMTilesMap(await inspectPMTilesFile(file, false))
      defaultPMTilesAttempted = true
      await refreshMap()
      if (map) notify(`已加载本地 PMTiles 地图：${file.name}`)
    } catch (error) {
      showError(`本地地图加载失败：${messageOf(error)}`)
    } finally {
      input.value = ''
    }
  }

  async function createMap(): Promise<void> {
    if (!mapElement.value || map) return
    try {
      if (!localPMTilesMap.value && !defaultPMTilesAttempted) {
        try {
          await loadDefaultPMTiles()
        } catch (error) {
          showError(`默认离线地图加载失败：${messageOf(error)}`)
        }
      }
      const maplibregl = await loadMapRuntime()
      const localMapCenter = localPMTilesMap.value?.header
      const projectSite = currentProject.value?.sites.find((site) => {
        if (!localMapCenter) return true
        return site.lon >= localMapCenter.minLon
          && site.lon <= localMapCenter.maxLon
          && site.lat >= localMapCenter.minLat
          && site.lat <= localMapCenter.maxLat
      })
      const defaultMapHeader = localPMTilesMap.value?.isDefault ? localPMTilesMap.value.header : null
      const requestedZoom = projectSite
        ? Math.min(7, localMapCenter?.maxZoom ?? 7)
        : localMapCenter?.centerZoom ?? 4
      const initialCenter: [number, number] = projectSite
        ? [projectSite.lon, projectSite.lat]
        : localMapCenter
          ? [localMapCenter.centerLon, localMapCenter.centerLat]
          : [104.1, 30.7]
      const initialZoom = defaultMapHeader
        ? Math.min(defaultMapHeader.maxZoom, Math.max(defaultMapHeader.minZoom, requestedZoom))
        : requestedZoom
      const style = await createMapStyle()
      if (!mapElement.value || map) return
      map = new maplibregl.Map({
        container: mapElement.value,
        style,
        center: initialCenter,
        zoom: initialZoom,
        minZoom: defaultMapHeader?.minZoom,
        maxZoom: defaultMapHeader ? DEFAULT_MAP_MAX_ZOOM : undefined,
        attributionControl: false,
      })
      initialMapView = { center: initialCenter, zoom: initialZoom }
      map.on('load', () => {
        if (!map) return
        map.addSource('sites', { type: 'geojson', data: toFeatureCollection(sites.value) })
        map.addLayer({
          id: 'site-points',
          type: 'circle',
          source: 'sites',
          paint: {
            'circle-radius': 9,
            'circle-color': ['case', ['get', 'hasReviewed'], '#37634d', '#d2a15c'],
            'circle-stroke-width': 2,
            'circle-stroke-color': '#ffffff',
          },
        })
        if (pendingFocusSiteId) {
          const site = sites.value.find((item) => item.siteId === pendingFocusSiteId)
          pendingFocusSiteId = null
          if (site) moveToSite(site)
        }
        map.on('click', 'site-points', (event) => {
          const feature = event.features?.[0]
          const siteId = feature?.properties?.siteId
          if (typeof siteId === 'string') {
            selectedSite.value = siteId
            siteFilter.value = siteId
            view.value = 'review'
          }
        })
        map.on('mouseenter', 'site-points', () => { if (map) map.getCanvas().style.cursor = 'pointer' })
        map.on('mouseleave', 'site-points', () => { if (map) map.getCanvas().style.cursor = '' })
      })
    } catch (error) {
      showError(`地图初始化失败：${messageOf(error)}`)
    }
  }

  function toFeatureCollection(mapSites: MapSite[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
    return {
      type: 'FeatureCollection',
      features: mapSites.map((site) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [site.lon, site.lat] },
        properties: { siteId: site.siteId, siteName: site.siteName, hasReviewed: site.hasReviewed },
      })),
    }
  }

  function focusSite(site: Site): void {
    selectedSite.value = site.siteId
    if (!map) {
      pendingFocusSiteId = site.siteId
      return
    }
    pendingFocusSiteId = null
    moveToSite(site)
  }

  function moveToSite(site: Site): void {
    const activeMap = map
    if (activeMap) activeMap.flyTo({ center: [site.lon, site.lat], zoom: Math.max(activeMap.getZoom(), 8) })
  }

  function resetMapView(): void {
    if (!map || !initialMapView) return
    map.flyTo({
      center: initialMapView.center,
      zoom: initialMapView.zoom,
      bearing: 0,
      pitch: 0,
    })
  }

  function zoomMapIn(): void {
    map?.zoomIn()
  }

  function zoomMapOut(): void {
    map?.zoomOut()
  }

  async function toggleMapFullscreen(): Promise<void> {
    const container = mapElement.value?.parentElement
    if (!container) return
    if (!document.fullscreenEnabled) {
      showError('当前浏览器不支持地图全屏。')
      return
    }

    try {
      if (document.fullscreenElement === container) await document.exitFullscreen()
      else await container.requestFullscreen()
      onFullscreenChange()
    } catch (error) {
      showError(`地图全屏切换失败：${messageOf(error)}`)
    }
  }

  function onFullscreenChange(): void {
    const container = mapElement.value?.parentElement
    isMapFullscreen.value = Boolean(container && document.fullscreenElement === container)
    map?.resize()
  }

  return {
    defaultPMTilesLoading,
    focusSite,
    isMapFullscreen,
    localPMTilesMap,
    mapElement,
    loadLocalMap,
    moveToSite,
    resetMapView,
    toggleMapFullscreen,
    zoomMapIn,
    zoomMapOut,
  }
}
