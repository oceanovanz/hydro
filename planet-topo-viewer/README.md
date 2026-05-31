# Planet Topography Viewer

Starter prototype for a 3D planet/topography viewer with open map and elevation data.

## Run

From this folder:

```powershell
.\start-viewer.ps1
```

Then open:

```text
http://localhost:5173
```

To stop the local server:

```powershell
.\stop-viewer.ps1
```

## Data Sources

- Renderer: MapLibre GL JS.
- Map face: OpenStreetMap raster tiles.
- Satellite: NASA GIBS MODIS Terra corrected-reflectance true color WMTS tiles.
- Fast satellite: Esri World Imagery cached raster tiles for responsive panning and zooming.
- Terrain: Mapzen Terrain Tiles on AWS in Terrarium DEM format.
- LiDAR/DEM relief: USGS 3DEP shaded relief tile service.
- Sonar import: Cerulean SonarView CSV point-cloud export from Surveyor 240-16 MBES, geodetic XYZ point files, BAG bathymetric grids, MB21 swath records, and gzip-compressed variants.

This is suitable for local prototyping. For a deployed or high-traffic app, use your own tile service, a provider account, or a packaged offline tile set. Keep OpenStreetMap attribution visible and avoid bulk tile downloading.

## Sonar Viewer

Use the `MBES CSV / XYZ / BAG / MB21 / GZ` import control with Cerulean SonarView CSV exports, geodetic XYZ point files, BAG bathymetric grids, MB21 swath records, or gzip-compressed files such as `.csv.gz`, `.xyz.gz`, `.txt.gz`, `.bag.gz`, and `.mb21.gz`. The NOAA cruise URL importer accepts NCEI multibeam report pages such as `EW0001_mb.html`, downloads their linked `.mb21.gz` raw files, and saves one combined cruise survey. Cerulean CSV imports expect georeferenced `latitude` and `longitude` columns, plus `altitude (m)`, `altitude (m above MSL)`, or `depth`. XYZ imports can be headered (`x,y,z`, `lon,lat,z`, `lat,lon,z`) or simple whitespace/comma rows (`lon lat z` or `lat lon z`). BAG and MB21 imports are decoded by the local Python viewer server; BAG uses the HDF5 elevation grid plus embedded georeferencing metadata, while MB21 uses ERGNMESS navigation, heading, across-track offsets, and depths for a georeferenced swath preview.

Imported surveys render as a WebGL point cloud over the terrain view, then save into the browser's local IndexedDB database. Server-decoded BAG and MB21 imports are also stored by the local server in `data/sonar-viewer/sonar.sqlite`, and the Saved surveys selector can reload those server-stored hydro results after a refresh. Large BAG grids and MB21 swaths are downsampled for responsive display, while the source cell or sounding count remains visible in the dataset stats. Local meter XYZ files need an origin/projection before they can be placed on the globe, so they are not accepted yet.

Use the `Bathymetric shading` toggle after a survey is loaded to switch from point-style bathy marks to a color-shaded mesh across the loaded BAG survey footprint. CSV, XYZ, and MB21 files fall back to soft point shading because they do not contain gridded adjacency.

The CSV path is useful for direct Cerulean exports because it is one row per detection, with each ping producing multiple detection rows. BAG support covers gridded bathymetry products. Future server-side ingest can add GSF and live Surveyor packet decoding.

## Next Steps

- Swap raster OSM tiles for self-hosted vector tiles and a mission-specific style.
- Add local/offline DEM packages for operational areas.
- Add a real telemetry adapter for MAVLink, AIS, or radar feed messages.
- Promote server-side sonar storage from local SQLite to SQLite/PostGIS once file sizes exceed browser database comfort.
- Add ECEF/ENU coordinate utilities for sensor sites, range rings, and line-of-sight calculations.
- Add terrain-aware occlusion, horizon masking, and covariance/error ellipses for tracked objects.
