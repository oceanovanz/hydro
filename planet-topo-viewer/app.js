const terrainGain = document.querySelector("#terrain-exaggeration");
const terrainValue = document.querySelector("#terrain-value");
const satelliteDateInput = document.querySelector("#satellite-date");
const layerModeButtons = document.querySelectorAll("[data-layer-mode]");
const presetButtons = document.querySelectorAll("[data-preset]");
const centerReadout = document.querySelector("#center-readout");
const zoomReadout = document.querySelector("#zoom-readout");
const pitchReadout = document.querySelector("#pitch-readout");
const cursorReadout = document.querySelector("#cursor-readout");
const surfaceReadout = document.querySelector("#surface-readout");
const loadState = document.querySelector("#load-state");
const sonarFileInput = document.querySelector("#sonar-file-input");
const sonarDepthGain = document.querySelector("#sonar-depth-gain");
const sonarDepthValue = document.querySelector("#sonar-depth-value");
const bathymetryShadingToggle = document.querySelector("#bathymetry-shading-toggle");
const clearSonarButton = document.querySelector("#clear-sonar-button");
const sonarDatasetName = document.querySelector("#sonar-dataset-name");
const sonarPointCount = document.querySelector("#sonar-point-count");
const sonarDepthRange = document.querySelector("#sonar-depth-range");
const sonarSourceCount = document.querySelector("#sonar-source-count");
const sonarPingCount = document.querySelector("#sonar-ping-count");
const sonarCrs = document.querySelector("#sonar-crs");
const sonarStatus = document.querySelector("#sonar-status");
const savedSonarSelect = document.querySelector("#saved-sonar-select");
const loadSavedSonarButton = document.querySelector("#load-saved-sonar-button");
const noaaDatasetUrlInput = document.querySelector("#noaa-dataset-url");
const importNoaaDatasetButton = document.querySelector("#import-noaa-dataset-button");

const PRESETS = {
  aotearoa: {
    center: [172.62, -43.53],
    zoom: 6.45,
    pitch: 69,
    bearing: 31,
    duration: 1500,
  },
};

const SONAR_DB_NAME = "project-atlas-sonar-v1";
const SONAR_DB_VERSION = 1;
const SONAR_SURVEY_STORE = "surveys";
const SONAR_POINT_STORE = "pointSets";
const SONAR_LAYER_ID = "sonar-point-cloud";
const BATHYMETRY_SURFACE_LAYER_ID = "bathymetry-shading-surface";
const HYDRO_FOOTPRINT_SOURCE_ID = "hydro-survey-footprint-source";
const HYDRO_POINTS_SOURCE_ID = "hydro-shading-points-source";
const HYDRO_GRID_SOURCE_ID = "hydro-processed-grid-source";
const HYDRO_FOOTPRINT_FILL_LAYER_ID = "hydro-survey-footprint-fill";
const HYDRO_FOOTPRINT_LINE_LAYER_ID = "hydro-survey-footprint-line";
const HYDRO_GRID_LAYER_ID = "hydro-processed-grid";
const HYDRO_POINTS_LAYER_ID = "hydro-shading-points";
const SONAR_DISPLAY_POINT_LIMIT = 350000;
const HYDRO_VECTOR_POINT_LIMIT = 120000;
const HYDRO_GRID_CELL_LIMIT = 24000;
const HYDRO_OVERLAY_ALTITUDE_M = 2;

let selectedLayerMode = "relief";
let activeSonarDataset = null;
let sonarPointLayer = null;
let bathymetrySurfaceLayer = null;
let bathymetryShadingEnabled = false;
let dbPromise = null;

const defaultSatelliteDate = getDefaultSatelliteDate();

if (satelliteDateInput) {
  satelliteDateInput.value = defaultSatelliteDate;
}

const style = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: "&copy; OpenStreetMap contributors",
    },
    satelliteNasa: {
      type: "raster",
      tiles: getNasaGibsTiles(defaultSatelliteDate),
      tileSize: 256,
      maxzoom: 9,
      attribution: "NASA GIBS",
    },
    fastSatellite: {
      type: "raster",
      tiles: [
        "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: "Sources: Esri, Maxar, Earthstar Geographics, and the GIS User Community",
    },
    usgs3depRelief: {
      type: "raster",
      tiles: [
        "https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 16,
      attribution: "USGS 3DEP",
    },
    terrainDem: {
      type: "raster-dem",
      tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 15,
      encoding: "terrarium",
      attribution: "Mapzen Terrain Tiles on AWS",
    },
  },
  layers: [
    {
      id: "osm-base",
      type: "raster",
      source: "osm",
      paint: {
        "raster-opacity": 1,
        "raster-saturation": -0.12,
        "raster-contrast": 0.12,
        "raster-brightness-min": 0,
        "raster-brightness-max": 0.92,
      },
    },
    {
      id: "satellite-base",
      type: "raster",
      source: "satelliteNasa",
      layout: {
        visibility: "none",
      },
      paint: {
        "raster-opacity": 0,
        "raster-saturation": 0.08,
        "raster-contrast": 0.1,
      },
    },
    {
      id: "fast-satellite-base",
      type: "raster",
      source: "fastSatellite",
      layout: {
        visibility: "none",
      },
      paint: {
        "raster-opacity": 0,
        "raster-saturation": 0.02,
        "raster-contrast": 0.06,
      },
    },
    {
      id: "usgs-3dep-relief",
      type: "raster",
      source: "usgs3depRelief",
      layout: {
        visibility: "none",
      },
      paint: {
        "raster-opacity": 0,
        "raster-contrast": 0.18,
      },
    },
    {
      id: "terrain-hillshade",
      type: "hillshade",
      source: "terrainDem",
      paint: {
        "hillshade-exaggeration": 0.55,
        "hillshade-shadow-color": "#111414",
        "hillshade-highlight-color": "#fff6d8",
        "hillshade-accent-color": "#3d806c",
      },
    },
  ],
  terrain: {
    source: "terrainDem",
    exaggeration: 1.4,
  },
  sky: {},
};

const map = new maplibregl.Map({
  container: "map",
  style,
  center: PRESETS.aotearoa.center,
  zoom: PRESETS.aotearoa.zoom,
  pitch: PRESETS.aotearoa.pitch,
  bearing: PRESETS.aotearoa.bearing,
  minZoom: 1,
  maxZoom: 17,
  maxPitch: 85,
  hash: true,
  antialias: true,
  attributionControl: false,
});

map.addControl(
  new maplibregl.NavigationControl({
    visualizePitch: true,
    showZoom: true,
    showCompass: true,
  }),
  "top-right"
);
map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: "metric" }), "bottom-left");
map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");

map.on("style.load", () => {
  map.setProjection({ type: "globe" });
  applyTerrainGain(Number(terrainGain.value));
});

map.on("load", async () => {
  updateReadouts();
  ensureHydroOverlayLayers();
  ensureSonarLayer();
  syncBathymetryShadingToggle();
  const activeButton = document.querySelector("[data-layer-mode].is-active");
  selectedLayerMode = activeButton?.dataset.layerMode || "relief";
  setLayerMode(selectedLayerMode);
  const surveys = await refreshSavedSurveys();
  await autoLoadServerSurvey(surveys);
  window.setTimeout(() => loadState?.classList.add("is-hidden"), 650);
});

map.on("move", updateReadouts);

map.on("mousemove", (event) => {
  const elevation = getElevationLabel(event.lngLat);
  cursorReadout.textContent = `${formatLngLat(event.lngLat)} ${elevation}`;
});

map.on("mouseleave", () => {
  cursorReadout.textContent = "--";
});

terrainGain.addEventListener("input", () => {
  const exaggeration = Number(terrainGain.value);
  terrainValue.textContent = `${exaggeration.toFixed(1)}x`;
  applyTerrainGain(exaggeration);
});

sonarDepthGain?.addEventListener("input", () => {
  const gain = Number(sonarDepthGain.value) || 1;
  sonarDepthValue.textContent = `${gain.toFixed(1)}x`;
  if (activeSonarDataset) {
    renderSonarDataset(activeSonarDataset, { fit: false });
  }
});

bathymetryShadingToggle?.addEventListener("change", () => {
  if (!activeSonarDataset) {
    bathymetryShadingEnabled = false;
    syncBathymetryShadingToggle();
    return;
  }

  bathymetryShadingEnabled = Boolean(bathymetryShadingToggle.checked);
  renderSonarDataset(activeSonarDataset, { fit: false });
  setSonarStatus(
    bathymetryShadingEnabled
      ? "Bathymetric shading enabled for loaded survey."
      : "Bathymetric shading disabled."
  );
});

satelliteDateInput?.addEventListener("change", () => {
  const source = map.getSource("satelliteNasa");
  const nextDate = satelliteDateInput.value || defaultSatelliteDate;
  if (source && typeof source.setTiles === "function") {
    source.setTiles(getNasaGibsTiles(nextDate));
  }
});

sonarFileInput?.addEventListener("change", async () => {
  const file = sonarFileInput.files?.[0];
  if (!file) {
    return;
  }

  try {
    setSonarStatus(
      usesServerHydroImporter(file)
        ? `Decoding ${file.name} with local hydro importer...`
        : `Reading ${file.name}...`
    );
    const dataset = await importSonarFile(file);
    activeSonarDataset = dataset;
    enableDefaultBathymetryShading(dataset);
    syncBathymetryShadingToggle();
    renderSonarDataset(dataset, { fit: true });
    setSonarStatus(`Rendered ${formatNumber(dataset.stats.count)} points. Saving to database...`);
    await saveSonarDataset(dataset);
    await refreshSavedSurveys(dataset.id);
    setSonarStatus(
      dataset.serverStored
        ? `Saved ${dataset.name} to local hydro database and browser cache. ${getDatasetSummary(dataset)}`
        : `Saved ${dataset.name} to local sonar database.`
    );
  } catch (error) {
    console.error(error);
    setSonarStatus(error.message || "Could not import sonar file.");
  } finally {
    sonarFileInput.value = "";
  }
});

importNoaaDatasetButton?.addEventListener("click", async () => {
  const url = noaaDatasetUrlInput?.value?.trim();
  if (!url) {
    setSonarStatus("Paste a NOAA cruise report URL first.");
    return;
  }

  try {
    importNoaaDatasetButton.disabled = true;
    setSonarStatus("Importing NOAA cruise. This can take several minutes for a full multibeam cruise...");
    const dataset = await importNoaaCruiseUrl(url);
    activeSonarDataset = dataset;
    enableDefaultBathymetryShading(dataset);
    syncBathymetryShadingToggle();
    renderSonarDataset(dataset, { fit: true });
    await refreshSavedSurveys(dataset.id);
    setSonarStatus(`Imported ${dataset.name}. ${getDatasetSummary(dataset)}`);
  } catch (error) {
    console.error(error);
    setSonarStatus(error.message || "Could not import NOAA cruise.");
  } finally {
    importNoaaDatasetButton.disabled = false;
  }
});

noaaDatasetUrlInput?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    importNoaaDatasetButton?.click();
  }
});

clearSonarButton?.addEventListener("click", () => {
  activeSonarDataset = null;
  bathymetryShadingEnabled = false;
  syncBathymetryShadingToggle();
  sonarPointLayer?.clear();
  bathymetrySurfaceLayer?.clear();
  clearHydroOverlay();
  updateSonarPanel(null);
  setSonarStatus("Sonar layer cleared.");
});

loadSavedSonarButton?.addEventListener("click", async () => {
  const id = savedSonarSelect?.value;
  if (!id) {
    setSonarStatus("No saved survey selected.");
    return;
  }

  try {
    setSonarStatus("Loading saved survey...");
    const dataset = await loadSonarDataset(id);
    activeSonarDataset = dataset;
    enableDefaultBathymetryShading(dataset);
    syncBathymetryShadingToggle();
    renderSonarDataset(dataset, { fit: true });
    setSonarStatus(`Loaded ${dataset.name}. ${getDatasetSummary(dataset)}`);
  } catch (error) {
    console.error(error);
    setSonarStatus(error.message || "Could not load saved survey.");
  }
});

layerModeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    selectedLayerMode = button.dataset.layerMode || "relief";
    layerModeButtons.forEach((entry) => entry.classList.toggle("is-active", entry === button));
    setLayerMode(selectedLayerMode);
  });
});

presetButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const preset = PRESETS[button.dataset.preset];
    if (!preset) {
      return;
    }
    map.easeTo(preset);
  });
});

function setLayerMode(mode) {
  if (!map.loaded()) {
    selectedLayerMode = mode || "relief";
    return;
  }

  const modes = {
    relief: {
      raster: { opacity: 1, saturation: -0.12, contrast: 0.12, brightnessMax: 0.92 },
      satelliteOpacity: 0,
      fastSatelliteOpacity: 0,
      lidarOpacity: 0,
      hillshade: "visible",
      hillshadeGain: 0.55,
    },
    map: {
      raster: { opacity: 1, saturation: 0, contrast: 0, brightnessMax: 1 },
      satelliteOpacity: 0,
      fastSatelliteOpacity: 0,
      lidarOpacity: 0,
      hillshade: "none",
      hillshadeGain: 0.25,
    },
    fastsat: {
      raster: { opacity: 0.3, saturation: -0.08, contrast: 0.05, brightnessMax: 0.84 },
      satelliteOpacity: 0,
      fastSatelliteOpacity: 1,
      lidarOpacity: 0,
      hillshade: "visible",
      hillshadeGain: 0.18,
    },
    satellite: {
      raster: { opacity: 0.35, saturation: -0.05, contrast: 0.04, brightnessMax: 0.86 },
      satelliteOpacity: 1,
      fastSatelliteOpacity: 0,
      lidarOpacity: 0,
      hillshade: "visible",
      hillshadeGain: 0.24,
    },
    lidar: {
      raster: { opacity: 0.24, saturation: -0.45, contrast: 0.05, brightnessMax: 0.82 },
      satelliteOpacity: 0,
      fastSatelliteOpacity: 0,
      lidarOpacity: 0.82,
      hillshade: "none",
      hillshadeGain: 0.2,
    },
    night: {
      raster: { opacity: 1, saturation: -0.55, contrast: 0.38, brightnessMax: 0.46 },
      satelliteOpacity: 0,
      fastSatelliteOpacity: 0,
      lidarOpacity: 0,
      hillshade: "visible",
      hillshadeGain: 0.72,
    },
  };
  const next = modes[mode] || modes.relief;
  selectedLayerMode = mode in modes ? mode : "relief";

  setMapLayerVisibility("osm-base", next.raster.opacity > 0);
  setMapLayerVisibility("satellite-base", next.satelliteOpacity > 0);
  setMapLayerVisibility("fast-satellite-base", next.fastSatelliteOpacity > 0);
  setMapLayerVisibility("usgs-3dep-relief", next.lidarOpacity > 0);
  setMapLayerVisibility("terrain-hillshade", next.hillshade === "visible");

  setLayerPaint("osm-base", "raster-opacity", next.raster.opacity);
  setLayerPaint("osm-base", "raster-saturation", next.raster.saturation);
  setLayerPaint("osm-base", "raster-contrast", next.raster.contrast);
  setLayerPaint("osm-base", "raster-brightness-max", next.raster.brightnessMax);
  setLayerPaint("satellite-base", "raster-opacity", next.satelliteOpacity);
  setLayerPaint("fast-satellite-base", "raster-opacity", next.fastSatelliteOpacity);
  setLayerPaint("usgs-3dep-relief", "raster-opacity", next.lidarOpacity);
  setLayerPaint("terrain-hillshade", "hillshade-exaggeration", next.hillshadeGain);
  pinHydroLayersToTop();
  map.triggerRepaint();
  updateSurfaceReadout(selectedLayerMode);
}

async function importSonarFile(file) {
  if (usesServerHydroImporter(file)) {
    return importServerHydroFile(file);
  }

  const text = await readSonarTextFile(file);
  return parseSonarFile(text, getDecodedSonarFileName(file.name));
}

function usesServerHydroImporter(file) {
  return isBagFile(file) || isMb21File(file);
}

function isBagFile(file) {
  const name = file?.name || "";
  if (/\.bag(?:\.gz)?$/i.test(name)) {
    return true;
  }
  return /\.gz$/i.test(name) && !/\.(csv|xyz|txt|mb21)\.gz$/i.test(name);
}

function isMb21File(file) {
  return /\.mb21(?:\.gz)?$/i.test(file?.name || "");
}

async function readSonarTextFile(file) {
  if (!isGzipFile(file)) {
    return file.text();
  }

  if (!("DecompressionStream" in window)) {
    throw new Error("GZ text imports need a browser with gzip decompression support.");
  }

  const stream = file.stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

function isGzipFile(file) {
  return /\.gz$/i.test(file?.name || "");
}

function getDecodedSonarFileName(fileName) {
  return String(fileName || "").replace(/\.gz$/i, "");
}

async function importServerHydroFile(file) {
  const form = new FormData();
  form.append("file", file, file.name);

  let response;
  try {
    response = await fetch("/api/import-bag", {
      method: "POST",
      body: form,
    });
  } catch (error) {
    throw new Error("Hydro import needs the local viewer server. Restart it with start-viewer.ps1, then try again.");
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch (error) {
    throw new Error("The local hydro importer did not return usable data.");
  }

  if (!response.ok || payload?.error) {
    throw new Error(payload?.error || `The local hydro importer returned HTTP ${response.status}.`);
  }

  if (!Array.isArray(payload.points) || !payload.stats || payload.points.length === 0) {
    throw new Error("The hydro file decoded, but no displayable bathymetry points were found.");
  }

  return payload;
}

async function importNoaaCruiseUrl(url) {
  let response;
  try {
    response = await fetch("/api/import-noaa-cruise", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ url }),
    });
  } catch (error) {
    throw new Error("NOAA cruise import needs the local viewer server. Restart it with start-viewer.ps1, then try again.");
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.error || !payload) {
    throw new Error(payload?.error || `The local NOAA importer returned HTTP ${response.status}.`);
  }

  if (!Array.isArray(payload.points) || !payload.stats || payload.points.length === 0) {
    throw new Error("The NOAA cruise imported, but no displayable bathymetry points were found.");
  }

  return payload;
}

function parseSonarFile(text, fileName) {
  const extension = fileName.split(".").pop()?.toLowerCase() || "";
  if (extension === "xyz" || extension === "txt") {
    return parseXyzPointCloud(text, fileName);
  }

  try {
    return parseCeruleanCsv(text, fileName);
  } catch (csvError) {
    try {
      return parseXyzPointCloud(text, fileName);
    } catch (xyzError) {
      throw new Error(
        `Could not import file. Cerulean CSV: ${csvError.message} XYZ: ${xyzError.message}`
      );
    }
  }
}

function parseCeruleanCsv(text, fileName) {
  const rows = parseCsvRows(text);
  if (rows.length < 2) {
    throw new Error("CSV does not contain any data rows.");
  }

  const headers = rows[0].map(normalizeHeader);
  const latitudeIndex = findColumn(headers, ["latitude", "lat"]);
  const longitudeIndex = findColumn(headers, ["longitude", "lon", "lng"]);
  const altitudeMslIndex = findColumn(headers, ["altitude (m above msl)", "altitude m above msl"]);
  const altitudeIndex = altitudeMslIndex >= 0 ? altitudeMslIndex : findColumn(headers, ["altitude (m)", "altitude"]);
  const depthIndex = findColumn(headers, ["depth", "depth (m)", "depth m"]);
  const pingIndex = findColumn(headers, ["ping number", "ping"]);
  const datetimeIndex = findColumn(headers, ["datetime", "date time", "utc"]);

  if (latitudeIndex < 0 || longitudeIndex < 0) {
    throw new Error("CSV needs latitude and longitude columns from SonarView export.");
  }

  if (altitudeIndex < 0 && depthIndex < 0) {
    throw new Error("CSV needs altitude (m), altitude (m above MSL), or depth column.");
  }

  const points = [];
  const pings = new Set();
  const stats = createEmptySonarStats();

  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    const lat = parseNumber(row[latitudeIndex]);
    const lng = parseNumber(row[longitudeIndex]);
    const altitude = altitudeIndex >= 0 ? parseNumber(row[altitudeIndex]) : NaN;
    const depth = depthIndex >= 0 ? Math.abs(parseNumber(row[depthIndex])) : Math.abs(Math.min(0, altitude));

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(depth)) {
      continue;
    }

    const z = Number.isFinite(altitude) ? altitude : -depth;
    const ping = pingIndex >= 0 ? sanitizeCell(row[pingIndex]) : "";
    const datetime = datetimeIndex >= 0 ? sanitizeCell(row[datetimeIndex]) : "";
    const point = { lat, lng, z, depth, ping, datetime };
    points.push(point);
    updateSonarStats(stats, point);
    if (ping) {
      pings.add(ping);
    }
  }

  if (points.length === 0) {
    throw new Error("No valid sonar points were found in the CSV.");
  }

  stats.count = points.length;
  stats.pingCount = pings.size || null;
  return {
    id: makeSurveyId(),
    name: fileName.replace(/\.[^.]+$/, "") || "Cerulean MBES survey",
    sourceFile: fileName,
    createdAt: new Date().toISOString(),
    format: "cerulean-sonarview-csv",
    stats,
    points,
  };
}

function parseXyzPointCloud(text, fileName) {
  const rows = parseFlexiblePointRows(text);
  if (rows.length === 0) {
    throw new Error("XYZ file does not contain any point rows.");
  }

  const hasHeader = rows[0].some((cell) => !Number.isFinite(parseNumber(cell)));
  const headers = hasHeader ? rows[0].map(normalizeHeader) : [];
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const mapping = hasHeader ? mapHeaderedXyzColumns(headers) : mapUnheaderedXyzColumns(dataRows);
  const coordinateOrder =
    mapping.order === "infer" ? inferXyzCoordinateOrder(dataRows, mapping) : mapping.order;
  const zMode = mapping.zMode === "auto" ? inferXyzZMode(dataRows, mapping.z) : mapping.zMode;
  const points = [];
  const stats = createEmptySonarStats();

  dataRows.forEach((row) => {
    const first = parseNumber(row[mapping.first]);
    const second = parseNumber(row[mapping.second]);
    const zValue = parseNumber(row[mapping.z]);

    if (!Number.isFinite(first) || !Number.isFinite(second) || !Number.isFinite(zValue)) {
      return;
    }

    const lat = coordinateOrder === "lat-lng" ? first : second;
    const lng = coordinateOrder === "lat-lng" ? second : first;
    if (!isValidLatLng(lat, lng)) {
      return;
    }

    const z = zMode === "depth" ? -Math.abs(zValue) : zValue;
    const depth = zMode === "depth" ? Math.abs(zValue) : Math.abs(Math.min(0, zValue));
    const point = { lat, lng, z, depth, ping: "", datetime: "" };
    points.push(point);
    updateSonarStats(stats, point);
  });

  if (points.length === 0) {
    throw new Error(
      "XYZ import needs geodetic coordinates such as lon lat z or lat lon z. Local meter XYZ needs an origin/projection first."
    );
  }

  stats.count = points.length;
  return {
    id: makeSurveyId(),
    name: fileName.replace(/\.[^.]+$/, "") || "XYZ sonar survey",
    sourceFile: fileName,
    createdAt: new Date().toISOString(),
    format: "geodetic-xyz",
    stats,
    points,
  };
}

function parseFlexiblePointRows(text) {
  const usefulLines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && !line.startsWith("//"));

  if (usefulLines.length === 0) {
    return [];
  }

  if (usefulLines.some((line) => line.includes(","))) {
    return parseCsvRows(usefulLines.join("\n"));
  }

  return usefulLines.map((line) => line.split(/\s+/));
}

function mapHeaderedXyzColumns(headers) {
  const latIndex = findColumn(headers, ["latitude", "lat"]);
  const lngIndex = findColumn(headers, ["longitude", "lon", "lng"]);
  const xIndex = findColumn(headers, ["x"]);
  const yIndex = findColumn(headers, ["y"]);
  const zIndex = findColumn(headers, ["z", "altitude", "altitude (m)", "elevation", "depth", "depth (m)"]);

  if (latIndex >= 0 && lngIndex >= 0 && zIndex >= 0) {
    return {
      first: latIndex,
      second: lngIndex,
      z: zIndex,
      order: "lat-lng",
      zMode: isDepthHeader(headers[zIndex]) ? "depth" : "elevation",
    };
  }

  if (xIndex >= 0 && yIndex >= 0 && zIndex >= 0) {
    return {
      first: xIndex,
      second: yIndex,
      z: zIndex,
      order: "infer",
      zMode: isDepthHeader(headers[zIndex]) ? "depth" : "auto",
    };
  }

  throw new Error("XYZ header needs lat/lon/z, lon/lat/z, or x/y/z columns.");
}

function mapUnheaderedXyzColumns(rows) {
  if (!rows.some((row) => row.length >= 3)) {
    throw new Error("XYZ rows need at least three columns.");
  }

  return {
    first: 0,
    second: 1,
    z: 2,
    order: "infer",
    zMode: "auto",
  };
}

function inferXyzCoordinateOrder(rows, mapping) {
  let lngLatScore = 0;
  let latLngScore = 0;

  rows.slice(0, 250).forEach((row) => {
    const first = parseNumber(row[mapping.first]);
    const second = parseNumber(row[mapping.second]);
    if (!Number.isFinite(first) || !Number.isFinite(second)) {
      return;
    }

    if (isValidLatLng(second, first)) {
      lngLatScore += 1;
    }
    if (isValidLatLng(first, second)) {
      latLngScore += 1;
    }
  });

  if (lngLatScore === 0 && latLngScore === 0) {
    throw new Error("XYZ x/y values do not look like latitude/longitude.");
  }

  return latLngScore > lngLatScore ? "lat-lng" : "lng-lat";
}

function inferXyzZMode(rows, zIndex) {
  let positive = 0;
  let negative = 0;

  rows.slice(0, 500).forEach((row) => {
    const value = parseNumber(row[zIndex]);
    if (!Number.isFinite(value)) {
      return;
    }

    if (value >= 0) {
      positive += 1;
    } else {
      negative += 1;
    }
  });

  return positive >= negative ? "depth" : "elevation";
}

function isDepthHeader(header) {
  return normalizeHeader(header).includes("depth");
}

function isValidLatLng(lat, lng) {
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        cell += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === "," && !inQuotes) {
      row.push(cell);
      cell = "";
      continue;
    }

    if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") {
        index += 1;
      }
      row.push(cell);
      if (row.some((value) => value.trim() !== "")) {
        rows.push(row);
      }
      row = [];
      cell = "";
      continue;
    }

    cell += char;
  }

  row.push(cell);
  if (row.some((value) => value.trim() !== "")) {
    rows.push(row);
  }
  return rows;
}

function renderSonarDataset(dataset, options = {}) {
  ensureHydroOverlayLayers();
  ensureSonarLayer();
  const renderPoints = decimatePoints(dataset.points, SONAR_DISPLAY_POINT_LIMIT);
  const depthGain = Number(sonarDepthGain?.value) || 1;

  if (bathymetryShadingEnabled) {
    ensureBathymetrySurfaceLayer();
    const triangleCount = bathymetrySurfaceLayer?.setPoints(renderPoints, dataset.stats) || 0;
    if (triangleCount > 0) {
      sonarPointLayer?.clear();
    } else {
      bathymetrySurfaceLayer?.clear();
      sonarPointLayer?.setPoints(renderPoints, depthGain, dataset.stats, {
        bathymetryShading: true,
      });
    }
  } else {
    bathymetrySurfaceLayer?.clear();
    sonarPointLayer?.setPoints(renderPoints, depthGain, dataset.stats, {
      bathymetryShading: false,
    });
  }

  setHydroOverlayDataset(dataset, renderPoints);
  pinHydroLayersToTop();
  updateSonarPanel(dataset, renderPoints.length);

  if (options.fit !== false) {
    fitToSonarBounds(dataset.stats.bounds);
  }
}

function ensureSonarLayer() {
  if (sonarPointLayer || !isMapStyleReady()) {
    return;
  }

  sonarPointLayer = createSonarPointCloudLayer();
  map.addLayer(sonarPointLayer);
  pinHydroLayersToTop();
}

function ensureBathymetrySurfaceLayer() {
  if (bathymetrySurfaceLayer || !isMapStyleReady()) {
    return;
  }

  bathymetrySurfaceLayer = createBathymetrySurfaceLayer();
  map.addLayer(bathymetrySurfaceLayer, SONAR_LAYER_ID);
  pinHydroLayersToTop();
}

function ensureHydroOverlayLayers() {
  if (!isMapStyleReady()) {
    return;
  }

  if (!map.getSource(HYDRO_FOOTPRINT_SOURCE_ID)) {
    map.addSource(HYDRO_FOOTPRINT_SOURCE_ID, {
      type: "geojson",
      data: emptyFeatureCollection(),
    });
  }

  if (!map.getSource(HYDRO_POINTS_SOURCE_ID)) {
    map.addSource(HYDRO_POINTS_SOURCE_ID, {
      type: "geojson",
      data: emptyFeatureCollection(),
    });
  }

  if (!map.getSource(HYDRO_GRID_SOURCE_ID)) {
    map.addSource(HYDRO_GRID_SOURCE_ID, {
      type: "geojson",
      data: emptyFeatureCollection(),
    });
  }

  if (!map.getLayer(HYDRO_FOOTPRINT_FILL_LAYER_ID)) {
    map.addLayer({
      id: HYDRO_FOOTPRINT_FILL_LAYER_ID,
      type: "fill",
      source: HYDRO_FOOTPRINT_SOURCE_ID,
      paint: {
        "fill-color": "#ff2d3d",
        "fill-opacity": 0.12,
      },
    });
  }

  if (!map.getLayer(HYDRO_GRID_LAYER_ID)) {
    map.addLayer({
      id: HYDRO_GRID_LAYER_ID,
      type: "fill",
      source: HYDRO_GRID_SOURCE_ID,
      paint: {
        "fill-color": [
          "interpolate",
          ["linear"],
          ["get", "depth"],
          0,
          "#32d9ff",
          250,
          "#61ed76",
          600,
          "#ffd24f",
          1000,
          "#ff4757",
        ],
        "fill-opacity": 0.72,
        "fill-outline-color": "rgba(255,255,255,0.08)",
      },
    });
  }

  if (!map.getLayer(HYDRO_POINTS_LAYER_ID)) {
    map.addLayer({
      id: HYDRO_POINTS_LAYER_ID,
      type: "circle",
      source: HYDRO_POINTS_SOURCE_ID,
      paint: {
        "circle-color": [
          "interpolate",
          ["linear"],
          ["get", "depth"],
          0,
          "#33e9ff",
          250,
          "#68f06d",
          600,
          "#ffd34f",
          1000,
          "#ff4757",
        ],
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 0.35, 8, 0.7, 11, 1.2, 14, 2.2],
        "circle-opacity": ["interpolate", ["linear"], ["zoom"], 7, 0, 10, 0.28, 13, 0.55],
        "circle-blur": 0,
        "circle-stroke-width": 0,
      },
    });
  }

  if (!map.getLayer(HYDRO_FOOTPRINT_LINE_LAYER_ID)) {
    map.addLayer({
      id: HYDRO_FOOTPRINT_LINE_LAYER_ID,
      type: "line",
      source: HYDRO_FOOTPRINT_SOURCE_ID,
      paint: {
        "line-color": "#ff1f34",
        "line-opacity": 0.95,
        "line-width": ["interpolate", ["linear"], ["zoom"], 4, 2.2, 9, 4.2, 14, 7],
      },
    });
  }

  pinHydroLayersToTop();
}

function setHydroOverlayDataset(dataset, renderPoints) {
  ensureHydroOverlayLayers();
  setGeoJsonSourceData(HYDRO_FOOTPRINT_SOURCE_ID, buildSurveyFootprint(dataset?.stats?.bounds));

  if (bathymetryShadingEnabled) {
    updateHydroProcessedStyle(dataset?.stats);
    const grid = buildHydroGridCollection(renderPoints, dataset?.stats);
    setGeoJsonSourceData(HYDRO_GRID_SOURCE_ID, grid);
    setGeoJsonSourceData(HYDRO_POINTS_SOURCE_ID, buildHydroPointCollection(renderPoints));
    return;
  }

  setGeoJsonSourceData(HYDRO_GRID_SOURCE_ID, emptyFeatureCollection());
  setGeoJsonSourceData(HYDRO_POINTS_SOURCE_ID, emptyFeatureCollection());
}

function clearHydroOverlay() {
  setGeoJsonSourceData(HYDRO_FOOTPRINT_SOURCE_ID, emptyFeatureCollection());
  setGeoJsonSourceData(HYDRO_GRID_SOURCE_ID, emptyFeatureCollection());
  setGeoJsonSourceData(HYDRO_POINTS_SOURCE_ID, emptyFeatureCollection());
}

function setGeoJsonSourceData(sourceId, data) {
  const source = map.getSource(sourceId);
  if (source && typeof source.setData === "function") {
    source.setData(data);
  }
}

function buildSurveyFootprint(bounds) {
  if (!hasValidBounds(bounds)) {
    return emptyFeatureCollection();
  }

  const width = Math.max(0, bounds.maxLng - bounds.minLng);
  const height = Math.max(0, bounds.maxLat - bounds.minLat);
  const padLng = Math.max(width * 0.01, 0.01);
  const padLat = Math.max(height * 0.01, 0.01);
  const minLng = clamp(bounds.minLng - padLng, -180, 180);
  const maxLng = clamp(bounds.maxLng + padLng, -180, 180);
  const minLat = clamp(bounds.minLat - padLat, -90, 90);
  const maxLat = clamp(bounds.maxLat + padLat, -90, 90);

  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [minLng, minLat],
              [maxLng, minLat],
              [maxLng, maxLat],
              [minLng, maxLat],
              [minLng, minLat],
            ],
          ],
        },
      },
    ],
  };
}

function buildHydroPointCollection(points) {
  const sampledPoints = decimatePoints(points || [], HYDRO_VECTOR_POINT_LIMIT);
  return {
    type: "FeatureCollection",
    features: sampledPoints
      .filter((point) => Number.isFinite(point?.lat) && Number.isFinite(point?.lng))
      .map((point) => ({
        type: "Feature",
        properties: {
          depth: Number.isFinite(point.depth) ? point.depth : 0,
        },
        geometry: {
          type: "Point",
          coordinates: [point.lng, point.lat],
        },
      })),
  };
}

function buildHydroGridCollection(points, stats) {
  const bounds = stats?.bounds;
  if (!points?.length || !hasValidBounds(bounds)) {
    return emptyFeatureCollection();
  }

  const width = Math.max(0.000001, bounds.maxLng - bounds.minLng);
  const height = Math.max(0.000001, bounds.maxLat - bounds.minLat);
  const midLat = (bounds.minLat + bounds.maxLat) / 2;
  const aspect = clamp((width * Math.max(0.25, Math.cos((midLat * Math.PI) / 180))) / height, 0.25, 4);
  const targetCells = clamp(Math.round(points.length / 14), 3500, HYDRO_GRID_CELL_LIMIT);
  const cols = clamp(Math.round(Math.sqrt(targetCells * aspect)), 45, 260);
  const rows = clamp(Math.round(targetCells / cols), 45, 220);
  const cellLng = width / cols;
  const cellLat = height / rows;
  const cells = new Map();

  points.forEach((point) => {
    if (!Number.isFinite(point?.lat) || !Number.isFinite(point?.lng) || !Number.isFinite(point?.depth)) {
      return;
    }

    const col = clamp(Math.floor((point.lng - bounds.minLng) / cellLng), 0, cols - 1);
    const row = clamp(Math.floor((point.lat - bounds.minLat) / cellLat), 0, rows - 1);
    const key = `${row}:${col}`;
    const cell = cells.get(key) || {
      row,
      col,
      count: 0,
      depthSum: 0,
      minDepth: Number.POSITIVE_INFINITY,
      maxDepth: Number.NEGATIVE_INFINITY,
    };
    cell.count += 1;
    cell.depthSum += point.depth;
    cell.minDepth = Math.min(cell.minDepth, point.depth);
    cell.maxDepth = Math.max(cell.maxDepth, point.depth);
    cells.set(key, cell);
  });

  return {
    type: "FeatureCollection",
    features: Array.from(cells.values()).map((cell) => {
      const west = bounds.minLng + cell.col * cellLng;
      const east = west + cellLng;
      const south = bounds.minLat + cell.row * cellLat;
      const north = south + cellLat;
      return {
        type: "Feature",
        properties: {
          depth: cell.depthSum / cell.count,
          count: cell.count,
          minDepth: cell.minDepth,
          maxDepth: cell.maxDepth,
        },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [west, south],
              [east, south],
              [east, north],
              [west, north],
              [west, south],
            ],
          ],
        },
      };
    }),
  };
}

function updateHydroProcessedStyle(stats) {
  if (!map.getLayer(HYDRO_GRID_LAYER_ID) && !map.getLayer(HYDRO_POINTS_LAYER_ID)) {
    return;
  }

  const minDepth = Number.isFinite(stats?.minDepth) ? stats.minDepth : 0;
  const maxDepth = Number.isFinite(stats?.maxDepth) ? stats.maxDepth : minDepth + 1;
  const midDepth = minDepth + (maxDepth - minDepth) * 0.46;
  const highDepth = minDepth + (maxDepth - minDepth) * 0.76;

  const depthRamp = [
    "interpolate",
    ["linear"],
    ["get", "depth"],
    minDepth,
    "#33e9ff",
    midDepth,
    "#65ef72",
    highDepth,
    "#ffd34f",
    maxDepth,
    "#ff4757",
  ];

  if (map.getLayer(HYDRO_GRID_LAYER_ID)) {
    map.setPaintProperty(HYDRO_GRID_LAYER_ID, "fill-color", depthRamp);
  }
  if (map.getLayer(HYDRO_POINTS_LAYER_ID)) {
    map.setPaintProperty(HYDRO_POINTS_LAYER_ID, "circle-color", depthRamp);
  }
}

function hasValidBounds(bounds) {
  return (
    Number.isFinite(bounds?.minLat) &&
    Number.isFinite(bounds?.maxLat) &&
    Number.isFinite(bounds?.minLng) &&
    Number.isFinite(bounds?.maxLng) &&
    bounds.minLat < bounds.maxLat &&
    bounds.minLng < bounds.maxLng
  );
}

function emptyFeatureCollection() {
  return {
    type: "FeatureCollection",
    features: [],
  };
}

function pinHydroLayersToTop() {
  if (!isMapStyleReady()) {
    return;
  }

  try {
    if (map.getLayer(HYDRO_FOOTPRINT_FILL_LAYER_ID)) {
      map.moveLayer(HYDRO_FOOTPRINT_FILL_LAYER_ID);
    }
    if (map.getLayer(HYDRO_GRID_LAYER_ID)) {
      map.moveLayer(HYDRO_GRID_LAYER_ID);
    }
    if (map.getLayer(HYDRO_POINTS_LAYER_ID)) {
      map.moveLayer(HYDRO_POINTS_LAYER_ID);
    }
    if (map.getLayer(BATHYMETRY_SURFACE_LAYER_ID)) {
      map.moveLayer(BATHYMETRY_SURFACE_LAYER_ID);
    }
    if (map.getLayer(SONAR_LAYER_ID)) {
      map.moveLayer(SONAR_LAYER_ID);
    }
    if (map.getLayer(HYDRO_FOOTPRINT_LINE_LAYER_ID)) {
      map.moveLayer(HYDRO_FOOTPRINT_LINE_LAYER_ID);
    }
  } catch (error) {
    console.warn("Could not move hydro layers above the map stack.", error);
  }
}

function isMapStyleReady() {
  try {
    return Boolean(map.getStyle?.()?.layers?.length) && (map.isStyleLoaded?.() ?? true);
  } catch (error) {
    return false;
  }
}

function createSonarPointCloudLayer() {
  const state = {
    map: null,
    gl: null,
    program: null,
    positionBuffer: null,
    colorBuffer: null,
    matrixLocation: null,
    pointSizeLocation: null,
    opacityLocation: null,
    shadingMixLocation: null,
    positionLocation: -1,
    colorLocation: -1,
    count: 0,
    points: [],
    depthGain: 1,
    bathymetryShading: false,
    stats: null,
  };

  return {
    id: SONAR_LAYER_ID,
    type: "custom",
    renderingMode: "3d",
    onAdd(layerMap, gl) {
      state.map = layerMap;
      state.gl = gl;
      state.program = createPointProgram(gl);
      state.positionBuffer = gl.createBuffer();
      state.colorBuffer = gl.createBuffer();
      state.matrixLocation = gl.getUniformLocation(state.program, "u_matrix");
      state.pointSizeLocation = gl.getUniformLocation(state.program, "u_point_size");
      state.opacityLocation = gl.getUniformLocation(state.program, "u_opacity");
      state.shadingMixLocation = gl.getUniformLocation(state.program, "u_shading_mix");
      state.positionLocation = gl.getAttribLocation(state.program, "a_position");
      state.colorLocation = gl.getAttribLocation(state.program, "a_color");
      rebuildSonarBuffers(state);
    },
    render(gl, matrix) {
      if (!state.program || state.count === 0) {
        return;
      }

      gl.useProgram(state.program);
      gl.uniformMatrix4fv(state.matrixLocation, false, matrix);
      gl.uniform1f(state.pointSizeLocation, getSonarPointSize(state.bathymetryShading));
      gl.uniform1f(state.opacityLocation, state.bathymetryShading ? 0.34 : 0.94);
      gl.uniform1f(state.shadingMixLocation, state.bathymetryShading ? 1 : 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, state.positionBuffer);
      gl.enableVertexAttribArray(state.positionLocation);
      gl.vertexAttribPointer(state.positionLocation, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, state.colorBuffer);
      gl.enableVertexAttribArray(state.colorLocation);
      gl.vertexAttribPointer(state.colorLocation, 3, gl.FLOAT, false, 0, 0);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.DEPTH_TEST);
      gl.drawArrays(gl.POINTS, 0, state.count);
      gl.enable(gl.DEPTH_TEST);
    },
    setPoints(points, depthGain, stats, options = {}) {
      state.points = points;
      state.depthGain = depthGain;
      state.stats = stats;
      state.bathymetryShading = Boolean(options.bathymetryShading);
      rebuildSonarBuffers(state);
      state.map?.triggerRepaint();
    },
    clear() {
      state.points = [];
      state.stats = null;
      state.count = 0;
      state.bathymetryShading = false;
      rebuildSonarBuffers(state);
      state.map?.triggerRepaint();
    },
  };
}

function createBathymetrySurfaceLayer() {
  const state = {
    map: null,
    gl: null,
    program: null,
    positionBuffer: null,
    colorBuffer: null,
    matrixLocation: null,
    opacityLocation: null,
    positionLocation: -1,
    colorLocation: -1,
    count: 0,
    points: [],
    stats: null,
  };

  return {
    id: BATHYMETRY_SURFACE_LAYER_ID,
    type: "custom",
    renderingMode: "3d",
    onAdd(layerMap, gl) {
      state.map = layerMap;
      state.gl = gl;
      state.program = createSurfaceProgram(gl);
      state.positionBuffer = gl.createBuffer();
      state.colorBuffer = gl.createBuffer();
      state.matrixLocation = gl.getUniformLocation(state.program, "u_matrix");
      state.opacityLocation = gl.getUniformLocation(state.program, "u_opacity");
      state.positionLocation = gl.getAttribLocation(state.program, "a_position");
      state.colorLocation = gl.getAttribLocation(state.program, "a_color");
      rebuildBathymetrySurfaceBuffers(state);
    },
    render(gl, matrix) {
      if (!state.program || state.count === 0) {
        return;
      }

      gl.useProgram(state.program);
      gl.uniformMatrix4fv(state.matrixLocation, false, matrix);
      gl.uniform1f(state.opacityLocation, 0.58);

      gl.bindBuffer(gl.ARRAY_BUFFER, state.positionBuffer);
      gl.enableVertexAttribArray(state.positionLocation);
      gl.vertexAttribPointer(state.positionLocation, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, state.colorBuffer);
      gl.enableVertexAttribArray(state.colorLocation);
      gl.vertexAttribPointer(state.colorLocation, 3, gl.FLOAT, false, 0, 0);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.DEPTH_TEST);
      gl.drawArrays(gl.TRIANGLES, 0, state.count);
      gl.enable(gl.DEPTH_TEST);
    },
    setPoints(points, stats) {
      state.points = points;
      state.stats = stats;
      rebuildBathymetrySurfaceBuffers(state);
      state.map?.triggerRepaint();
      return Math.floor(state.count / 3);
    },
    clear() {
      state.points = [];
      state.stats = null;
      state.count = 0;
      rebuildBathymetrySurfaceBuffers(state);
      state.map?.triggerRepaint();
    },
  };
}

function createPointProgram(gl) {
  const vertexShader = compileShader(
    gl,
    gl.VERTEX_SHADER,
    `
      precision highp float;
      uniform mat4 u_matrix;
      uniform float u_point_size;
      attribute vec3 a_position;
      attribute vec3 a_color;
      varying vec3 v_color;

      void main() {
        gl_Position = u_matrix * vec4(a_position, 1.0);
        gl_PointSize = u_point_size;
        v_color = a_color;
      }
    `
  );
  const fragmentShader = compileShader(
    gl,
    gl.FRAGMENT_SHADER,
    `
      precision mediump float;
      varying vec3 v_color;
      uniform float u_opacity;
      uniform float u_shading_mix;

      void main() {
        float edge = distance(gl_PointCoord, vec2(0.5));
        if (edge > 0.5) {
          discard;
        }
        float radial = clamp(1.0 - edge / 0.5, 0.0, 1.0);
        float shadingAlpha = pow(radial, 1.5) * u_opacity;
        float alpha = mix(u_opacity, shadingAlpha, u_shading_mix);
        gl_FragColor = vec4(v_color, alpha);
      }
    `
  );
  const program = gl.createProgram();
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) || "Could not link sonar shader program.");
  }

  return program;
}

function createSurfaceProgram(gl) {
  const vertexShader = compileShader(
    gl,
    gl.VERTEX_SHADER,
    `
      precision highp float;
      uniform mat4 u_matrix;
      attribute vec3 a_position;
      attribute vec3 a_color;
      varying vec3 v_color;

      void main() {
        gl_Position = u_matrix * vec4(a_position, 1.0);
        v_color = a_color;
      }
    `
  );
  const fragmentShader = compileShader(
    gl,
    gl.FRAGMENT_SHADER,
    `
      precision mediump float;
      varying vec3 v_color;
      uniform float u_opacity;

      void main() {
        gl_FragColor = vec4(v_color, u_opacity);
      }
    `
  );
  const program = gl.createProgram();
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) || "Could not link bathymetry surface shader program.");
  }

  return program;
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);

  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) || "Could not compile sonar shader.");
  }

  return shader;
}

function rebuildSonarBuffers(state) {
  if (!state.gl || !state.positionBuffer || !state.colorBuffer) {
    return;
  }

  const gl = state.gl;
  const positions = new Float32Array(state.points.length * 3);
  const colors = new Float32Array(state.points.length * 3);

  state.points.forEach((point, index) => {
    const altitude = state.bathymetryShading
      ? HYDRO_OVERLAY_ALTITUDE_M
      : point.z * state.depthGain;
    const mercator = maplibregl.MercatorCoordinate.fromLngLat(
      { lng: point.lng, lat: point.lat },
      altitude
    );
    const color = getDepthColor(point.depth, state.stats);
    const positionOffset = index * 3;
    positions[positionOffset] = mercator.x;
    positions[positionOffset + 1] = mercator.y;
    positions[positionOffset + 2] = mercator.z;
    colors[positionOffset] = color[0];
    colors[positionOffset + 1] = color[1];
    colors[positionOffset + 2] = color[2];
  });

  gl.bindBuffer(gl.ARRAY_BUFFER, state.positionBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, state.colorBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, colors, gl.STATIC_DRAW);
  state.count = state.points.length;
}

function rebuildBathymetrySurfaceBuffers(state) {
  if (!state.gl || !state.positionBuffer || !state.colorBuffer) {
    return;
  }

  const gl = state.gl;
  const mesh = buildBathymetrySurfaceMesh(state.points, state.stats);

  gl.bindBuffer(gl.ARRAY_BUFFER, state.positionBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, state.colorBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.colors, gl.STATIC_DRAW);
  state.count = mesh.positions.length / 3;
}

function buildBathymetrySurfaceMesh(points, stats) {
  const pointByCell = new Map();
  points.forEach((point) => {
    if (Number.isInteger(point.gridRow) && Number.isInteger(point.gridCol)) {
      pointByCell.set(`${point.gridRow}:${point.gridCol}`, point);
    }
  });

  if (pointByCell.size === 0) {
    return {
      positions: new Float32Array(0),
      colors: new Float32Array(0),
    };
  }

  const vertices = [];
  const colors = [];
  const pushVertex = (point) => {
    const mercator = maplibregl.MercatorCoordinate.fromLngLat(
      { lng: point.lng, lat: point.lat },
      HYDRO_OVERLAY_ALTITUDE_M
    );
    const color = getDepthColor(point.depth, stats);
    vertices.push(mercator.x, mercator.y, mercator.z);
    colors.push(color[0], color[1], color[2]);
  };

  points.forEach((point) => {
    if (!Number.isInteger(point.gridRow) || !Number.isInteger(point.gridCol)) {
      return;
    }

    const row = point.gridRow;
    const col = point.gridCol;
    const right = pointByCell.get(`${row}:${col + 1}`);
    const down = pointByCell.get(`${row + 1}:${col}`);
    const diagonal = pointByCell.get(`${row + 1}:${col + 1}`);

    if (!right || !down || !diagonal) {
      return;
    }

    pushVertex(point);
    pushVertex(right);
    pushVertex(diagonal);
    pushVertex(point);
    pushVertex(diagonal);
    pushVertex(down);
  });

  return {
    positions: new Float32Array(vertices),
    colors: new Float32Array(colors),
  };
}

function openSonarDb() {
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise((resolve, reject) => {
    const request = window.indexedDB.open(SONAR_DB_NAME, SONAR_DB_VERSION);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SONAR_SURVEY_STORE)) {
        db.createObjectStore(SONAR_SURVEY_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(SONAR_POINT_STORE)) {
        db.createObjectStore(SONAR_POINT_STORE, { keyPath: "id" });
      }
    };
  });

  return dbPromise;
}

async function saveSonarDataset(dataset) {
  const db = await openSonarDb();
  const metadata = {
    id: dataset.id,
    name: dataset.name,
    sourceFile: dataset.sourceFile,
    createdAt: dataset.createdAt,
    format: dataset.format,
    stats: dataset.stats,
  };

  await runDbTransaction(db, [SONAR_SURVEY_STORE, SONAR_POINT_STORE], "readwrite", (stores) => {
    stores[SONAR_SURVEY_STORE].put(metadata);
    stores[SONAR_POINT_STORE].put({ id: dataset.id, points: dataset.points });
  });
}

async function loadSonarDataset(selectionValue) {
  const selection = parseSavedSurveyValue(selectionValue);
  if (!selection.id) {
    throw new Error("Saved sonar survey could not be found.");
  }

  if (selection.storage === "server") {
    return loadServerSonarDataset(selection.id);
  }

  return loadBrowserSonarDataset(selection.id);
}

async function loadBrowserSonarDataset(id) {
  const db = await openSonarDb();
  const [metadata, pointSet] = await Promise.all([
    getFromStore(db, SONAR_SURVEY_STORE, id),
    getFromStore(db, SONAR_POINT_STORE, id),
  ]);

  if (!metadata || !pointSet) {
    throw new Error("Saved sonar survey could not be found.");
  }

  return {
    ...metadata,
    points: pointSet.points || [],
  };
}

async function loadServerSonarDataset(id) {
  const response = await fetch(`/api/sonar-surveys/${encodeURIComponent(id)}`, { cache: "no-store" });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.error || !payload) {
    throw new Error(payload?.error || "Server survey could not be loaded.");
  }
  return payload;
}

async function refreshSavedSurveys(activeId = "") {
  if (!savedSonarSelect) {
    return [];
  }

  let browserSurveys = [];
  try {
    const db = await openSonarDb();
    browserSurveys = (await getAllFromStore(db, SONAR_SURVEY_STORE)).map((survey) => ({
      ...survey,
      storage: "browser",
    }));
  } catch (error) {
    console.warn("Could not refresh browser sonar surveys.", error);
  }

  const serverSurveys = await fetchServerSurveyMetadata();
  const merged = new Map();
  serverSurveys.forEach((survey) => merged.set(survey.id, { ...survey, storage: "server" }));
  browserSurveys.forEach((survey) => merged.set(survey.id, { ...survey, storage: "browser" }));
  const surveys = Array.from(merged.values()).sort((a, b) =>
    String(b.createdAt).localeCompare(String(a.createdAt))
  );

  savedSonarSelect.innerHTML = "";

  if (surveys.length === 0) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "No saved surveys";
    savedSonarSelect.append(option);
    return [];
  }

  surveys.forEach((survey) => {
    const option = document.createElement("option");
    option.value = makeSavedSurveyValue(survey);
    option.textContent = `${survey.name} (${formatNumber(survey.stats.count)} pts, ${survey.storage})`;
    savedSonarSelect.append(option);
  });

  if (activeId) {
    const activeOption = surveys.find((survey) => survey.id === activeId);
    if (activeOption) {
      savedSonarSelect.value = makeSavedSurveyValue(activeOption);
    }
  }

  if (!activeSonarDataset) {
    const previewSurvey = surveys.find((survey) => hasValidBounds(survey.stats?.bounds));
    if (previewSurvey) {
      showSurveyFootprintPreview(previewSurvey);
    }
  }

  return surveys;
}

async function fetchServerSurveyMetadata() {
  try {
    const response = await fetch("/api/sonar-surveys", { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok || !Array.isArray(payload?.surveys)) {
      return [];
    }
    return payload.surveys.map((survey) => ({ ...survey, storage: "server" }));
  } catch (error) {
    console.warn("Could not refresh server sonar surveys.", error);
    return [];
  }
}

async function autoLoadServerSurvey(surveys) {
  if (activeSonarDataset || !Array.isArray(surveys) || surveys.length === 0) {
    return;
  }

  const survey = surveys.find((entry) => entry.storage === "server");
  if (!survey) {
    return;
  }

  try {
    showSurveyFootprintPreview(survey);
    setSonarStatus(`Loading decoded server survey ${survey.name}... Red outline marks its footprint.`);
    const dataset = await loadServerSonarDataset(survey.id);
    activeSonarDataset = dataset;
    enableDefaultBathymetryShading(dataset);
    syncBathymetryShadingToggle();
    renderSonarDataset(dataset, { fit: true });
    savedSonarSelect.value = makeSavedSurveyValue(survey);
    setSonarStatus(`Loaded ${dataset.name}. ${getDatasetSummary(dataset)}`);
  } catch (error) {
    console.error(error);
    setSonarStatus(error.message || "Could not load decoded server survey.");
  }
}

function showSurveyFootprintPreview(survey) {
  ensureHydroOverlayLayers();
  setGeoJsonSourceData(HYDRO_FOOTPRINT_SOURCE_ID, buildSurveyFootprint(survey?.stats?.bounds));
  setGeoJsonSourceData(HYDRO_GRID_SOURCE_ID, emptyFeatureCollection());
  setGeoJsonSourceData(HYDRO_POINTS_SOURCE_ID, emptyFeatureCollection());
  pinHydroLayersToTop();
}

function makeSavedSurveyValue(survey) {
  return `${survey.storage || "browser"}:${survey.id}`;
}

function parseSavedSurveyValue(value) {
  const raw = String(value || "");
  const separator = raw.indexOf(":");
  if (separator < 0) {
    return { storage: "browser", id: raw };
  }
  return {
    storage: raw.slice(0, separator),
    id: raw.slice(separator + 1),
  };
}

function runDbTransaction(db, storeNames, mode, work) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeNames, mode);
    const stores = Object.fromEntries(storeNames.map((name) => [name, transaction.objectStore(name)]));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    work(stores);
  });
}

function getFromStore(db, storeName, key) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName, "readonly").objectStore(storeName).get(key);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function getAllFromStore(db, storeName) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName, "readonly").objectStore(storeName).getAll();
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result || []);
  });
}

function setMapLayerVisibility(layerId, isVisible) {
  if (map.getLayer(layerId)) {
    map.setLayoutProperty(layerId, "visibility", isVisible ? "visible" : "none");
  }
}

function setLayerPaint(layerId, paintProperty, value) {
  if (map.getLayer(layerId)) {
    map.setPaintProperty(layerId, paintProperty, value);
  }
}

function updateSurfaceReadout(mode) {
  if (!surfaceReadout) {
    return;
  }

  const labels = {
    relief: "Relief",
    map: "Map",
    fastsat: "Fast Sat",
    satellite: "Satellite",
    lidar: "3DEP",
    night: "Night",
  };
  surfaceReadout.textContent = labels[mode] || "Relief";
}

function applyTerrainGain(exaggeration) {
  if (!map.loaded()) {
    return;
  }

  try {
    if (exaggeration <= 0) {
      map.setTerrain(null);
      return;
    }

    map.setTerrain({ source: "terrainDem", exaggeration });
  } catch (error) {
    console.warn("Terrain update failed; keeping current terrain state.", error);
  }
}

function updateSonarPanel(dataset, renderedCount = 0) {
  if (!dataset) {
    sonarDatasetName.textContent = "No survey loaded";
    sonarPointCount.textContent = "--";
    sonarDepthRange.textContent = "--";
    sonarSourceCount.textContent = "--";
    sonarPingCount.textContent = "--";
    sonarCrs.textContent = "--";
    return;
  }

  sonarDatasetName.textContent = dataset.name;
  sonarPointCount.textContent =
    renderedCount && renderedCount !== dataset.stats.count
      ? `${formatNumber(renderedCount)} / ${formatNumber(dataset.stats.count)}`
      : formatNumber(dataset.stats.count);
  sonarDepthRange.textContent = `${dataset.stats.minDepth.toFixed(1)}-${dataset.stats.maxDepth.toFixed(1)} m`;
  sonarSourceCount.textContent = dataset.stats.sourceCount
    ? `${formatNumber(dataset.stats.sourceCount)} ${getHydroSourceLabel(dataset)}`
    : "--";
  sonarPingCount.textContent = dataset.stats.pingCount ? formatNumber(dataset.stats.pingCount) : "--";
  sonarCrs.textContent = dataset.stats.crs || "--";
}

function updateReadouts() {
  const center = map.getCenter();
  centerReadout.textContent = formatLngLat(center);
  zoomReadout.textContent = map.getZoom().toFixed(2);
  pitchReadout.textContent = `${Math.round(map.getPitch())} deg`;
}

function fitToSonarBounds(bounds) {
  if (!bounds) {
    return;
  }

  map.fitBounds(
    [
      [bounds.minLng, bounds.minLat],
      [bounds.maxLng, bounds.maxLat],
    ],
    {
      padding: 90,
      maxZoom: 16,
      duration: 1100,
    }
  );
}

function setSonarStatus(message) {
  if (sonarStatus) {
    sonarStatus.textContent = message;
  }
}

function syncBathymetryShadingToggle() {
  if (!bathymetryShadingToggle) {
    return;
  }

  const hasLoadedSurvey = Boolean(activeSonarDataset?.points?.length);
  bathymetryShadingToggle.disabled = !hasLoadedSurvey;

  if (!hasLoadedSurvey) {
    bathymetryShadingEnabled = false;
    bathymetryShadingToggle.checked = false;
  } else {
    bathymetryShadingToggle.checked = bathymetryShadingEnabled;
  }

  const toggleRow = bathymetryShadingToggle.closest(".switch-row");
  if (toggleRow) {
    toggleRow.classList.toggle("is-disabled", !hasLoadedSurvey);
  }
}

function getDatasetSummary(dataset) {
  if (!dataset?.stats) {
    return "";
  }

  const sourceLabel = getHydroSourceLabel(dataset);
  const stats = dataset.stats;
  const parts = [`${formatNumber(stats.count)} display points`];
  if (stats.sourceCount && stats.sourceCount !== stats.count) {
    parts.push(`${formatNumber(stats.sourceCount)} source ${sourceLabel}`);
  }
  if (Number.isFinite(stats.minDepth) && Number.isFinite(stats.maxDepth)) {
    parts.push(`depth ${stats.minDepth.toFixed(1)}-${stats.maxDepth.toFixed(1)} m`);
  }
  if (stats.crs) {
    parts.push(stats.crs);
  }
  if (stats.verticalDatum) {
    parts.push(stats.verticalDatum);
  }
  return parts.join(" | ");
}

function enableDefaultBathymetryShading(dataset) {
  bathymetryShadingEnabled = Boolean(dataset?.points?.length);
}

function getHydroSourceLabel(dataset) {
  return dataset?.format === "bag-bathymetric-grid" ? "cells" : "soundings";
}

function createEmptySonarStats() {
  return {
    count: 0,
    pingCount: null,
    minDepth: Number.POSITIVE_INFINITY,
    maxDepth: Number.NEGATIVE_INFINITY,
    minZ: Number.POSITIVE_INFINITY,
    maxZ: Number.NEGATIVE_INFINITY,
    bounds: {
      minLat: Number.POSITIVE_INFINITY,
      maxLat: Number.NEGATIVE_INFINITY,
      minLng: Number.POSITIVE_INFINITY,
      maxLng: Number.NEGATIVE_INFINITY,
    },
  };
}

function updateSonarStats(stats, point) {
  stats.minDepth = Math.min(stats.minDepth, point.depth);
  stats.maxDepth = Math.max(stats.maxDepth, point.depth);
  stats.minZ = Math.min(stats.minZ, point.z);
  stats.maxZ = Math.max(stats.maxZ, point.z);
  stats.bounds.minLat = Math.min(stats.bounds.minLat, point.lat);
  stats.bounds.maxLat = Math.max(stats.bounds.maxLat, point.lat);
  stats.bounds.minLng = Math.min(stats.bounds.minLng, point.lng);
  stats.bounds.maxLng = Math.max(stats.bounds.maxLng, point.lng);
}

function decimatePoints(points, limit) {
  if (points.length <= limit) {
    return points;
  }

  const selected = [];
  const step = points.length / limit;
  for (let index = 0; index < limit; index += 1) {
    selected.push(points[Math.floor(index * step)]);
  }
  return selected;
}

function getDepthColor(depth, stats) {
  const minDepth = Number.isFinite(stats?.minDepth) ? stats.minDepth : 0;
  const maxDepth = Number.isFinite(stats?.maxDepth) ? stats.maxDepth : 1;
  const t = clamp((depth - minDepth) / Math.max(0.1, maxDepth - minDepth), 0, 1);
  const stops = [
    [0.0, [0.28, 0.95, 0.9]],
    [0.35, [0.2, 0.78, 0.42]],
    [0.62, [0.94, 0.74, 0.22]],
    [1.0, [0.95, 0.28, 0.22]],
  ];

  for (let index = 1; index < stops.length; index += 1) {
    const [stopT, stopColor] = stops[index];
    const [previousT, previousColor] = stops[index - 1];
    if (t <= stopT) {
      const localT = (t - previousT) / (stopT - previousT);
      return mixColor(previousColor, stopColor, localT);
    }
  }

  return stops[stops.length - 1][1];
}

function getSonarPointSize(useBathymetryShading = false) {
  const zoom = map.getZoom();
  if (useBathymetryShading) {
    return clamp(4.2 + zoom * 0.33, 5.2, 10.8);
  }
  return clamp(1.8 + zoom * 0.18, 2.2, 6.2);
}

function findColumn(headers, candidates) {
  const normalizedCandidates = candidates.map(normalizeHeader);
  const exactIndex = headers.findIndex((header) => normalizedCandidates.includes(header));
  if (exactIndex >= 0) {
    return exactIndex;
  }
  return headers.findIndex((header) => normalizedCandidates.some((candidate) => header.includes(candidate)));
}

function normalizeHeader(value) {
  return String(value || "")
    .replace(/^\uFEFF/, "")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeCell(value) {
  return String(value ?? "").trim();
}

function parseNumber(value) {
  const next = Number(String(value ?? "").trim());
  return Number.isFinite(next) ? next : NaN;
}

function makeSurveyId() {
  if (window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }
  return `survey-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function getElevationLabel(lngLat) {
  if (typeof map.queryTerrainElevation !== "function") {
    return "";
  }
  const elevation = map.queryTerrainElevation(lngLat, { exaggerated: false });
  if (!Number.isFinite(elevation)) {
    return "";
  }
  return `| ${Math.round(elevation).toLocaleString()} m`;
}

function formatLngLat(lngLat) {
  return `${lngLat.lat.toFixed(4)}, ${lngLat.lng.toFixed(4)}`;
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString();
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function mixColor(start, end, t) {
  return [
    start[0] + (end[0] - start[0]) * t,
    start[1] + (end[1] - start[1]) * t,
    start[2] + (end[2] - start[2]) * t,
  ];
}

function getDefaultSatelliteDate() {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - 4);
  return date.toISOString().slice(0, 10);
}

function getNasaGibsTiles(date) {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : getDefaultSatelliteDate();
  return [
    `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/${safeDate}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`,
  ];
}
