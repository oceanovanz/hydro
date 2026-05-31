import argparse
import cgi
import gzip
import html
import json
import math
import random
import re
import sqlite3
import tempfile
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urljoin, urlparse
from urllib.request import Request, urlopen

import h5py
import numpy as np


ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT.parent / "data" / "sonar-viewer"
DB_PATH = DATA_DIR / "sonar.sqlite"
DISPLAY_POINT_LIMIT = 350_000
NOAA_REQUEST_TIMEOUT = 60
MB21_NAV_RE = re.compile(r"^\s*([+-]\d{3}\.\d{7})\s+([+-]\d{2}\.\d{7})(.*)$")
MB21_MARKERS = {"ERGNSLZT", "ERGNAMPL", "ERGNMESS", "ERGNHYDI"}
MB21_VALUE_SCALE = 0.1
MB21_MIN_DEPTH_M = 1.0
METERS_PER_DEGREE = 111_320.0


class ViewerHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/health":
            self.send_json({"ok": True, "service": "planet-topo-viewer"})
            return
        if path == "/api/sonar-surveys":
            self.send_json({"surveys": load_survey_metadata_from_sqlite()})
            return
        if path.startswith("/api/sonar-surveys/"):
            survey_id = unquote(path.rsplit("/", 1)[-1])
            dataset = load_dataset_from_sqlite(survey_id)
            if dataset:
                self.send_json(dataset)
            else:
                self.send_json({"error": "Saved survey was not found."}, status=404)
            return
        super().do_GET()

    def do_POST(self):
        if self.path == "/api/import-bag":
            self.handle_import_hydro()
            return
        if self.path == "/api/import-noaa-cruise":
            self.handle_import_noaa_cruise()
            return
        self.send_error(404, "Unknown API endpoint")

    def handle_import_hydro(self):
        try:
            form = cgi.FieldStorage(
                fp=self.rfile,
                headers=self.headers,
                environ={
                    "REQUEST_METHOD": "POST",
                    "CONTENT_TYPE": self.headers.get("Content-Type", ""),
                },
            )
            item = form["file"] if "file" in form else None
            if item is None or not getattr(item, "filename", ""):
                self.send_json({"error": "No hydro file was uploaded."}, status=400)
                return

            original_name = Path(item.filename).name
            upload_suffix = get_upload_suffix(original_name)
            with tempfile.NamedTemporaryFile(suffix=upload_suffix, delete=False) as tmp:
                temp_path = Path(tmp.name)
                while True:
                    chunk = item.file.read(1024 * 1024)
                    if not chunk:
                        break
                    tmp.write(chunk)

            cleanup_paths = [temp_path]
            try:
                hydro_path = prepare_hydro_import_file(temp_path, original_name)
                cleanup_paths.append(hydro_path)
                dataset = convert_hydro_file_to_dataset(hydro_path, original_name)
                save_dataset_to_sqlite(dataset)
                self.send_json(dataset)
            finally:
                for cleanup_path in cleanup_paths:
                    cleanup_path.unlink(missing_ok=True)
        except Exception as exc:
            self.send_json({"error": str(exc)}, status=500)

    def handle_import_noaa_cruise(self):
        try:
            content_length = int(self.headers.get("Content-Length", "0") or "0")
            if content_length <= 0:
                self.send_json({"error": "No NOAA cruise URL was provided."}, status=400)
                return

            payload = json.loads(self.rfile.read(content_length).decode("utf-8"))
            url = str(payload.get("url", "")).strip()
            if not url:
                self.send_json({"error": "No NOAA cruise URL was provided."}, status=400)
                return

            dataset = import_noaa_cruise_dataset(url)
            save_dataset_to_sqlite(dataset)
            if payload.get("summaryOnly"):
                self.send_json(summarize_dataset_for_response(dataset))
            else:
                self.send_json(dataset)
        except Exception as exc:
            self.send_json({"error": str(exc)}, status=500)

    def send_json(self, payload, status=200):
        encoded = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def end_headers(self):
        path = urlparse(self.path).path
        if path == "/" or path.startswith("/api/") or path.endswith((".html", ".js", ".css")):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()


def convert_hydro_file_to_dataset(path, original_name, limit=DISPLAY_POINT_LIMIT):
    if h5py.is_hdf5(path):
        return convert_bag_to_dataset(path, original_name, limit)

    if is_mb21_upload_name(original_name) or looks_like_mb21_file(path):
        return convert_mb21_to_dataset(path, original_name, limit)

    raise ValueError(
        f"{original_name} is not a supported hydro import. Supported server-side hydro formats are BAG/HDF5 grids and MB21 swath records, including gzip-compressed variants."
    )


def convert_bag_to_dataset(path, original_name, limit=DISPLAY_POINT_LIMIT):
    if not h5py.is_hdf5(path):
        raise ValueError(
            f"{original_name} is not a BAG/HDF5 grid. Supported server-side hydro formats are BAG/HDF5 grids and MB21 swath records."
        )

    with h5py.File(path, "r") as bag:
        if "BAG_root/elevation" not in bag:
            raise ValueError("BAG file does not contain BAG_root/elevation.")

        elevation = bag["BAG_root/elevation"]
        rows, cols = elevation.shape
        metadata_xml = read_metadata_xml(bag)
        metadata = parse_bag_metadata(metadata_xml, rows, cols)
        step = max(1, math.ceil(math.sqrt((rows * cols) / limit)))
        sampled = elevation[::step, ::step].astype("float64")

        row_indices = np.arange(0, rows, step, dtype="float64")
        col_indices = np.arange(0, cols, step, dtype="float64")
        lngs, lats = georeference_grid(row_indices, col_indices, metadata)
        z_values = sampled
        sample_rows, sample_cols = np.meshgrid(
            np.arange(len(row_indices), dtype="int32"),
            np.arange(len(col_indices), dtype="int32"),
            indexing="ij",
        )

        valid = (
            np.isfinite(z_values)
            & np.isfinite(lats)
            & np.isfinite(lngs)
            & (lats >= -90)
            & (lats <= 90)
            & (lngs >= -180)
            & (lngs <= 180)
            & (np.abs(z_values) < 12000)
        )

        if not np.any(valid):
            raise ValueError("No valid bathymetry cells were found in the BAG grid.")

        flat_lat = lats[valid]
        flat_lng = lngs[valid]
        flat_z = z_values[valid]
        flat_grid_rows = sample_rows[valid]
        flat_grid_cols = sample_cols[valid]
        depths = np.abs(np.minimum(flat_z, 0))
        points = [
            {
                "lat": round(float(lat), 8),
                "lng": round(float(lng), 8),
                "z": round(float(z), 3),
                "depth": round(float(depth), 3),
                "gridRow": int(grid_row),
                "gridCol": int(grid_col),
                "ping": "",
                "datetime": "",
            }
            for lat, lng, z, depth, grid_row, grid_col in zip(
                flat_lat, flat_lng, flat_z, depths, flat_grid_rows, flat_grid_cols
            )
        ]

        name = strip_sonar_extensions(original_name) or "BAG bathymetry"
        stats = {
            "count": len(points),
            "sourceCount": int(rows * cols),
            "pingCount": None,
            "minDepth": round(float(np.nanmin(depths)), 3),
            "maxDepth": round(float(np.nanmax(depths)), 3),
            "minZ": round(float(np.nanmin(flat_z)), 3),
            "maxZ": round(float(np.nanmax(flat_z)), 3),
            "bounds": {
                "minLat": round(float(np.nanmin(flat_lat)), 8),
                "maxLat": round(float(np.nanmax(flat_lat)), 8),
                "minLng": round(float(np.nanmin(flat_lng)), 8),
                "maxLng": round(float(np.nanmax(flat_lng)), 8),
            },
            "grid": {
                "rows": int(rows),
                "cols": int(cols),
                "step": int(step),
                "sampleRows": int(len(row_indices)),
                "sampleCols": int(len(col_indices)),
                "resolutionX": metadata.get("resolution_x"),
                "resolutionY": metadata.get("resolution_y"),
            },
            "crs": metadata.get("crs_label"),
            "verticalDatum": metadata.get("vertical_datum"),
        }

        return {
            "id": make_survey_id(),
            "name": name,
            "sourceFile": original_name,
            "createdAt": datetime.now(timezone.utc).isoformat(),
            "format": "bag-bathymetric-grid",
            "stats": stats,
            "points": points,
            "serverStored": True,
        }


def convert_mb21_to_dataset(path, original_name, limit=DISPLAY_POINT_LIMIT):
    accumulator = create_hydro_accumulator(limit)
    parse_mb21_into_accumulator(path, accumulator)

    if accumulator["source_count"] == 0 or not accumulator["points"]:
        raise ValueError(
            f"No usable MB21 bathymetry soundings were found in {original_name}. The file decoded, but no ERGNMESS swath records with valid navigation and depths could be placed on the globe."
        )

    name = strip_sonar_extensions(original_name) or "MB21 swath survey"
    return make_mb21_dataset(name, original_name, "mb21-swath", accumulator)


def import_noaa_cruise_dataset(url, limit=DISPLAY_POINT_LIMIT):
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("NOAA cruise import needs an http or https URL.")

    page_html = fetch_url_text(url)
    links = extract_noaa_mb21_links(url, page_html)
    if not links:
        raise ValueError("No .mb21.gz file links were found on that NOAA cruise page.")

    accumulator = create_hydro_accumulator(limit)
    cleanup_paths = []
    try:
        for file_index, file_url in enumerate(links, start=1):
            file_name = Path(urlparse(file_url).path).name or f"noaa-file-{file_index}.mb21.gz"
            with tempfile.NamedTemporaryFile(suffix=get_upload_suffix(file_name), delete=False) as tmp:
                compressed_path = Path(tmp.name)
            cleanup_paths.append(compressed_path)

            download_url_to_path(file_url, compressed_path)
            decoded_path = prepare_hydro_import_file(compressed_path, file_name)
            cleanup_paths.append(decoded_path)
            parse_mb21_into_accumulator(
                decoded_path,
                accumulator,
                ping_label_prefix=f"{strip_sonar_extensions(file_name)}:",
            )
    finally:
        for cleanup_path in cleanup_paths:
            cleanup_path.unlink(missing_ok=True)

    if accumulator["source_count"] == 0 or not accumulator["points"]:
        raise ValueError("NOAA cruise files downloaded, but no usable MB21 soundings were found.")

    cruise_id = extract_noaa_cruise_id(url, page_html)
    dataset = make_mb21_dataset(
        cruise_id,
        url,
        "mb21-cruise",
        accumulator,
        extra_stats={"fileCount": len(links)},
    )
    dataset["sourceFiles"] = [Path(urlparse(link).path).name for link in links]
    dataset["sourceUrls"] = links
    return dataset


def create_hydro_accumulator(limit=DISPLAY_POINT_LIMIT):
    return {
        "points": [],
        "rng": random.Random(24016),
        "limit": limit,
        "source_count": 0,
        "ping_count": 0,
        "min_depth": math.inf,
        "max_depth": -math.inf,
        "min_lat": math.inf,
        "max_lat": -math.inf,
        "min_lng": math.inf,
        "max_lng": -math.inf,
    }


def parse_mb21_into_accumulator(path, accumulator, ping_label_prefix=""):
    with path.open("r", encoding="ascii", errors="ignore") as handle:
        lines = handle.readlines()

    index = 0
    local_ping_count = 0
    while index < len(lines):
        marker = lines[index].strip()
        index += 1
        if marker != "ERGNMESS":
            continue

        if index >= len(lines):
            break

        nav = parse_mb21_nav_line(lines[index])
        index += 1
        if not nav:
            continue

        numeric_lines = []
        while index < len(lines) and len(numeric_lines) < 4:
            stripped = lines[index].strip()
            if stripped in MB21_MARKERS:
                break

            values = parse_mb21_beam_values(stripped)
            if values:
                numeric_lines.append(values)
            index += 1

        if len(numeric_lines) < 2:
            continue

        ping_id = f"{ping_label_prefix}{local_ping_count + 1}"
        added_for_ping = 0
        pairs = [(numeric_lines[0], numeric_lines[1], -1)]
        if len(numeric_lines) >= 4:
            pairs.append((numeric_lines[2], numeric_lines[3], 1))

        for offsets, depths, side_sign in pairs:
            for beam_index, (offset_m, depth_m) in enumerate(zip(offsets, depths)):
                point = make_mb21_point(
                    nav,
                    side_sign * abs(float(offset_m)) * MB21_VALUE_SCALE,
                    float(depth_m) * MB21_VALUE_SCALE,
                    ping_id,
                    beam_index,
                )
                if not point:
                    continue

                added_for_ping += 1
                add_hydro_point(accumulator, point)

        if added_for_ping:
            local_ping_count += 1
            accumulator["ping_count"] += 1


def add_hydro_point(accumulator, point):
    accumulator["source_count"] += 1
    accumulator["min_depth"] = min(accumulator["min_depth"], point["depth"])
    accumulator["max_depth"] = max(accumulator["max_depth"], point["depth"])
    accumulator["min_lat"] = min(accumulator["min_lat"], point["lat"])
    accumulator["max_lat"] = max(accumulator["max_lat"], point["lat"])
    accumulator["min_lng"] = min(accumulator["min_lng"], point["lng"])
    accumulator["max_lng"] = max(accumulator["max_lng"], point["lng"])
    add_reservoir_sample(
        accumulator["points"],
        point,
        accumulator["source_count"],
        accumulator["limit"],
        accumulator["rng"],
    )


def make_mb21_dataset(name, source_file, dataset_format, accumulator, extra_stats=None):
    stats = {
        "count": len(accumulator["points"]),
        "sourceCount": accumulator["source_count"],
        "pingCount": accumulator["ping_count"],
        "minDepth": round(accumulator["min_depth"], 3),
        "maxDepth": round(accumulator["max_depth"], 3),
        "minZ": round(-accumulator["max_depth"], 3),
        "maxZ": round(-accumulator["min_depth"], 3),
        "bounds": {
            "minLat": round(accumulator["min_lat"], 8),
            "maxLat": round(accumulator["max_lat"], 8),
            "minLng": round(accumulator["min_lng"], 8),
            "maxLng": round(accumulator["max_lng"], 8),
        },
        "grid": None,
        "crs": "WGS84 navigation inferred from MB21",
        "verticalDatum": None,
    }
    if extra_stats:
        stats.update(extra_stats)

    return {
        "id": make_survey_id(),
        "name": name,
        "sourceFile": source_file,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "format": dataset_format,
        "stats": stats,
        "points": accumulator["points"],
        "serverStored": True,
    }


def summarize_dataset_for_response(dataset):
    summary = dict(dataset)
    summary["points"] = []
    summary["pointPayloadOmitted"] = True
    return summary


def fetch_url_text(url):
    request = Request(url, headers={"User-Agent": "ProjectAtlasHydroImporter/1.0"})
    with urlopen(request, timeout=NOAA_REQUEST_TIMEOUT) as response:
        return response.read().decode("utf-8", "replace")


def download_url_to_path(url, output_path):
    request = Request(url, headers={"User-Agent": "ProjectAtlasHydroImporter/1.0"})
    with urlopen(request, timeout=NOAA_REQUEST_TIMEOUT) as response, output_path.open("wb") as output:
        while True:
            chunk = response.read(1024 * 1024)
            if not chunk:
                break
            output.write(chunk)


def extract_noaa_mb21_links(page_url, page_html):
    links = []
    seen = set()
    for href in re.findall(r'href=["\']([^"\']+\.mb21\.gz)["\']', page_html, flags=re.IGNORECASE):
        absolute = urljoin(page_url, html.unescape(href))
        if absolute not in seen:
            seen.add(absolute)
            links.append(absolute)
    return links


def extract_noaa_cruise_id(url, page_html):
    report_match = re.search(r"Multibeam Report for\s+([A-Za-z0-9_-]+)", page_html, re.IGNORECASE)
    if report_match:
        return report_match.group(1).upper()

    stem = Path(urlparse(url).path).stem
    return stem.replace("_mb", "").upper() or "NOAA MB21 cruise"


def parse_mb21_nav_line(line):
    match = MB21_NAV_RE.match(line)
    if not match:
        return None

    lng = float(match.group(1))
    lat = float(match.group(2))
    if lat < -90 or lat > 90 or lng < -180 or lng > 180:
        return None

    heading = parse_mb21_heading(match.group(3))
    return {
        "lng": lng,
        "lat": lat,
        "heading": heading if heading is not None else 0.0,
    }


def parse_mb21_heading(nav_tail):
    timestamp_match = re.search(r"\d{14}", nav_tail)
    tail = nav_tail[timestamp_match.end() :] if timestamp_match else nav_tail
    tokens = re.findall(r"[-+]?(?:\d+\.\d+|\d+)", tail)

    for token in tokens:
        value = float(token)
        if 1000 <= abs(value) < 10000:
            heading = abs(value) % 1000
            if 0 <= heading <= 360:
                return heading

    for token in tokens:
        value = float(token)
        if "." in token and 0 <= value <= 360:
            return value

    for token in tokens:
        value = float(token)
        if 0 <= value <= 360:
            return value

    return None


def parse_mb21_beam_values(line):
    stripped = line.strip()
    if not re.match(r"^\d{2}", stripped):
        return []

    beam_count = int(stripped[:2])
    body = stripped[2:]
    if not body:
        return []

    if re.search(r"\s", body):
        values = []
        for token in body.split():
            values.extend(split_mb21_spaced_token(token))
    else:
        values = [int(body[index : index + 4]) for index in range(0, len(body) - 3, 4)]

    return values[:beam_count] if beam_count > 0 else values


def split_mb21_spaced_token(token):
    if not token.isdigit():
        return []

    if len(token) <= 4:
        return [int(token)]

    first_width = len(token) % 4 or 4
    values = [int(token[:first_width])]
    for index in range(first_width, len(token), 4):
        values.append(int(token[index : index + 4]))
    return values


def make_mb21_point(nav, across_m, depth_m, ping_id, beam_index):
    if abs(across_m) <= 0 or depth_m < MB21_MIN_DEPTH_M or depth_m > 12000:
        return None

    heading = nav["heading"]
    bearing = math.radians((heading + 90) % 360)
    east_m = across_m * math.sin(bearing)
    north_m = across_m * math.cos(bearing)
    lat = nav["lat"] + north_m / METERS_PER_DEGREE
    cos_lat = max(0.15, abs(math.cos(math.radians(nav["lat"]))))
    lng = normalize_lng(nav["lng"] + east_m / (METERS_PER_DEGREE * cos_lat))

    if lat < -90 or lat > 90 or lng < -180 or lng > 180:
        return None

    depth = abs(depth_m)
    return {
        "lat": round(lat, 8),
        "lng": round(lng, 8),
        "z": round(-depth, 3),
        "depth": round(depth, 3),
        "ping": ping_id,
        "beam": beam_index,
        "datetime": "",
    }


def add_reservoir_sample(points, point, source_count, limit, rng):
    if len(points) < limit:
        points.append(point)
        return

    sample_index = rng.randrange(source_count)
    if sample_index < limit:
        points[sample_index] = point


def normalize_lng(lng):
    while lng > 180:
        lng -= 360
    while lng < -180:
        lng += 360
    return lng


def prepare_hydro_import_file(path, original_name):
    if not is_gzip_upload(path, original_name):
        return path

    suffix = Path(original_name[:-3]).suffix if original_name.lower().endswith(".gz") else ".hydro"
    with tempfile.NamedTemporaryFile(suffix=suffix or ".hydro", delete=False) as tmp:
        decoded_path = Path(tmp.name)
        with gzip.open(path, "rb") as source:
            while True:
                chunk = source.read(1024 * 1024)
                if not chunk:
                    break
                tmp.write(chunk)
    return decoded_path


def get_upload_suffix(original_name):
    lower = original_name.lower()
    if lower.endswith(".gz"):
        inner = Path(lower[:-3]).suffix or ".hydro"
        return f"{inner}.gz"
    return Path(lower).suffix or ".hydro"


def is_gzip_upload(path, original_name):
    if original_name.lower().endswith(".gz"):
        return True
    with path.open("rb") as handle:
        return handle.read(2) == b"\x1f\x8b"


def is_mb21_upload_name(original_name):
    return Path(original_name.lower().removesuffix(".gz")).suffix == ".mb21"


def looks_like_mb21_file(path):
    try:
        with path.open("rb") as handle:
            sample = handle.read(65536)
    except OSError:
        return False

    text = sample.decode("ascii", "ignore")
    return "ERGNMESS" in text or "ERGNSLZT" in text


def strip_sonar_extensions(name):
    base = Path(name).name
    lower = base.lower()
    if lower.endswith(".gz"):
        base = base[:-3]
        lower = lower[:-3]
    for suffix in (".bag", ".csv", ".xyz", ".txt", ".mb21"):
        if lower.endswith(suffix):
            return base[: -len(suffix)]
    return Path(base).stem


def read_metadata_xml(bag):
    if "BAG_root/metadata" not in bag:
        return ""
    raw = bag["BAG_root/metadata"][()]
    if isinstance(raw, bytes):
        return raw.decode("utf-8", "replace")
    if getattr(raw, "dtype", None) is not None and raw.dtype.kind == "S":
        value = raw.tolist()
        if isinstance(value, bytes):
            return value.decode("utf-8", "replace")
        return b"".join(value).decode("utf-8", "replace")
    return str(raw)


def parse_bag_metadata(xml, rows, cols):
    corners = parse_corner_points(xml)
    bounds = parse_geographic_bounds(xml)
    epsg = parse_epsg(xml)
    resolutions = parse_resolutions(xml)
    resolution_x = resolutions[1] if len(resolutions) > 1 else None
    resolution_y = resolutions[0] if resolutions else None

    if corners:
        (min_x, min_y), (max_x, max_y) = corners
        resolution_x = resolution_x or (max_x - min_x) / cols
        resolution_y = resolution_y or (max_y - min_y) / rows
    else:
        min_x = min_y = max_x = max_y = None

    return {
        "corners": corners,
        "bounds": bounds,
        "epsg": epsg,
        "resolution_x": resolution_x,
        "resolution_y": resolution_y,
        "utm": parse_utm_crs(xml, epsg),
        "crs_label": parse_crs_label(xml, epsg),
        "vertical_datum": parse_vertical_datum(xml),
        "min_x": min_x,
        "min_y": min_y,
        "max_x": max_x,
        "max_y": max_y,
        "rows": rows,
        "cols": cols,
    }


def georeference_grid(row_indices, col_indices, metadata):
    rows = metadata["rows"]
    cols = metadata["cols"]
    xx, yy = np.meshgrid(col_indices, row_indices)

    if metadata["corners"] and metadata["utm"]:
        x = metadata["min_x"] + (xx + 0.5) * metadata["resolution_x"]
        y = metadata["min_y"] + (yy + 0.5) * metadata["resolution_y"]
        return utm_to_latlon(x, y, metadata["utm"])

    bounds = metadata["bounds"]
    if not bounds:
        raise ValueError("BAG metadata does not include usable georeferencing.")

    west, east, south, north = bounds
    lng = west + ((xx + 0.5) / cols) * (east - west)
    lat = south + ((yy + 0.5) / rows) * (north - south)
    return lng, lat


def utm_to_latlon(easting, northing, utm):
    a = 6378137.0
    f = 1 / 298.257222101
    e2 = f * (2 - f)
    ep2 = e2 / (1 - e2)
    k0 = utm.get("scale_factor", 0.9996)
    false_easting = utm.get("false_easting", 500000.0)
    false_northing = utm.get("false_northing", 0.0)
    lon0 = math.radians(utm["central_meridian"])

    x = easting - false_easting
    y = northing - false_northing
    if utm.get("hemisphere", "N") == "S":
        y = y - 10000000.0

    m = y / k0
    mu = m / (a * (1 - e2 / 4 - 3 * e2**2 / 64 - 5 * e2**3 / 256))
    e1 = (1 - math.sqrt(1 - e2)) / (1 + math.sqrt(1 - e2))
    phi1 = (
        mu
        + (3 * e1 / 2 - 27 * e1**3 / 32) * np.sin(2 * mu)
        + (21 * e1**2 / 16 - 55 * e1**4 / 32) * np.sin(4 * mu)
        + (151 * e1**3 / 96) * np.sin(6 * mu)
        + (1097 * e1**4 / 512) * np.sin(8 * mu)
    )
    sin_phi = np.sin(phi1)
    cos_phi = np.cos(phi1)
    tan_phi = np.tan(phi1)
    n1 = a / np.sqrt(1 - e2 * sin_phi**2)
    r1 = a * (1 - e2) / np.power(1 - e2 * sin_phi**2, 1.5)
    t1 = tan_phi**2
    c1 = ep2 * cos_phi**2
    d = x / (n1 * k0)

    lat = phi1 - (n1 * tan_phi / r1) * (
        d**2 / 2
        - (5 + 3 * t1 + 10 * c1 - 4 * c1**2 - 9 * ep2) * d**4 / 24
        + (61 + 90 * t1 + 298 * c1 + 45 * t1**2 - 252 * ep2 - 3 * c1**2) * d**6 / 720
    )
    lon = lon0 + (
        d
        - (1 + 2 * t1 + c1) * d**3 / 6
        + (5 - 2 * c1 + 28 * t1 - 3 * c1**2 + 8 * ep2 + 24 * t1**2) * d**5 / 120
    ) / cos_phi

    return np.degrees(lon), np.degrees(lat)


def parse_corner_points(xml):
    match = re.search(r"<gml:coordinates[^>]*>(.*?)</gml:coordinates>", xml)
    if not match:
        return None
    numbers = [float(value) for value in re.findall(r"[-+]?\d+(?:\.\d+)?", match.group(1))]
    if len(numbers) < 4:
        return None
    return (numbers[0], numbers[1]), (numbers[2], numbers[3])


def parse_geographic_bounds(xml):
    west = parse_xml_decimal(xml, "westBoundLongitude")
    east = parse_xml_decimal(xml, "eastBoundLongitude")
    south = parse_xml_decimal(xml, "southBoundLatitude")
    north = parse_xml_decimal(xml, "northBoundLatitude")
    if None in (west, east, south, north):
        return None
    return west, east, south, north


def parse_xml_decimal(xml, tag):
    match = re.search(rf"<gmd:{tag}>.*?<gco:Decimal>(.*?)</gco:Decimal>.*?</gmd:{tag}>", xml)
    return float(match.group(1)) if match else None


def parse_resolutions(xml):
    return [float(value) for value in re.findall(r"<gmd:resolution><gco:Measure[^>]*>(.*?)</gco:Measure>", xml)]


def parse_epsg(xml):
    matches = re.findall(r'AUTHORITY\["EPSG","(\d+)"\]', xml)
    projected = [int(value) for value in matches if int(value) >= 2000]
    return projected[-1] if projected else None


def parse_utm_crs(xml, epsg):
    zone_match = re.search(r"UTM zone\s+(\d+)([NS])", xml, re.IGNORECASE)
    central_meridian = parse_wkt_parameter(xml, "central_meridian")
    scale_factor = parse_wkt_parameter(xml, "scale_factor") or 0.9996
    false_easting = parse_wkt_parameter(xml, "false_easting") or 500000.0
    false_northing = parse_wkt_parameter(xml, "false_northing") or 0.0

    if zone_match:
        zone = int(zone_match.group(1))
        hemisphere = zone_match.group(2).upper()
        central_meridian = central_meridian if central_meridian is not None else zone * 6 - 183
        return {
            "zone": zone,
            "hemisphere": hemisphere,
            "central_meridian": central_meridian,
            "scale_factor": scale_factor,
            "false_easting": false_easting,
            "false_northing": false_northing,
        }

    if epsg and 32601 <= epsg <= 32660:
        zone = epsg - 32600
        return {
            "zone": zone,
            "hemisphere": "N",
            "central_meridian": central_meridian if central_meridian is not None else zone * 6 - 183,
            "scale_factor": scale_factor,
            "false_easting": false_easting,
            "false_northing": false_northing,
        }

    if epsg and 32701 <= epsg <= 32760:
        zone = epsg - 32700
        return {
            "zone": zone,
            "hemisphere": "S",
            "central_meridian": central_meridian if central_meridian is not None else zone * 6 - 183,
            "scale_factor": scale_factor,
            "false_easting": false_easting,
            "false_northing": false_northing,
        }

    if epsg and 26901 <= epsg <= 26923:
        zone = epsg - 26900
        return {
            "zone": zone,
            "hemisphere": "N",
            "central_meridian": central_meridian if central_meridian is not None else zone * 6 - 183,
            "scale_factor": scale_factor,
            "false_easting": false_easting,
            "false_northing": false_northing,
        }

    return None


def parse_wkt_parameter(xml, parameter):
    match = re.search(rf'PARAMETER\["{re.escape(parameter)}",\s*([-+]?\d+(?:\.\d+)?)\]', xml)
    return float(match.group(1)) if match else None


def parse_crs_label(xml, epsg):
    match = re.search(r'PROJCS\["([^"]+)"', xml)
    if match:
        return f"{match.group(1)}" + (f" EPSG:{epsg}" if epsg else "")
    return f"EPSG:{epsg}" if epsg else None


def parse_vertical_datum(xml):
    match = re.search(r'VERT_CS\["([^"]+)"', xml)
    return match.group(1) if match else None


def save_dataset_to_sqlite(dataset):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS surveys (
              id TEXT PRIMARY KEY,
              name TEXT NOT NULL,
              source_file TEXT NOT NULL,
              created_at TEXT NOT NULL,
              format TEXT NOT NULL,
              stats_json TEXT NOT NULL,
              points_json TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            INSERT OR REPLACE INTO surveys
            (id, name, source_file, created_at, format, stats_json, points_json)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                dataset["id"],
                dataset["name"],
                dataset["sourceFile"],
                dataset["createdAt"],
                dataset["format"],
                json.dumps(dataset["stats"], separators=(",", ":")),
                json.dumps(dataset["points"], separators=(",", ":")),
            ),
        )
        conn.commit()
    finally:
        conn.close()


def load_survey_metadata_from_sqlite():
    if not DB_PATH.exists():
        return []

    conn = sqlite3.connect(DB_PATH)
    try:
        rows = conn.execute(
            """
            SELECT id, name, source_file, created_at, format, stats_json
            FROM surveys
            ORDER BY created_at DESC
            """
        ).fetchall()
    finally:
        conn.close()

    surveys = []
    for row in rows:
        surveys.append(
            {
                "id": row[0],
                "name": row[1],
                "sourceFile": row[2],
                "createdAt": row[3],
                "format": row[4],
                "stats": json.loads(row[5]),
                "serverStored": True,
            }
        )
    return surveys


def load_dataset_from_sqlite(survey_id):
    if not DB_PATH.exists():
        return None

    conn = sqlite3.connect(DB_PATH)
    try:
        row = conn.execute(
            """
            SELECT id, name, source_file, created_at, format, stats_json, points_json
            FROM surveys
            WHERE id = ?
            """,
            (survey_id,),
        ).fetchone()
    finally:
        conn.close()

    if not row:
        return None

    return {
        "id": row[0],
        "name": row[1],
        "sourceFile": row[2],
        "createdAt": row[3],
        "format": row[4],
        "stats": json.loads(row[5]),
        "points": json.loads(row[6]),
        "serverStored": True,
    }


def make_survey_id():
    return f"survey-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S%f')}"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", default=5173, type=int)
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), ViewerHandler)
    print(f"Serving Project Atlas viewer on http://{args.host}:{args.port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
