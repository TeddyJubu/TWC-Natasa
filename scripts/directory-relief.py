"""Bakes src/assets/map/nyc-relief.webp: the grey ground under the directory's map (src/features/directory/ConstellationMap.tsx).

Run (nothing here runs in the app or in CI; about a minute, and the tiles are kept in the folder for the next time):
  uv run --with numpy --with pillow --with scipy --with mapbox-vector-tile python scripts/directory-relief.py /tmp/relief-tiles

Sources:
  - Height: Terrain Tiles on AWS (terrarium), here the USGS's 3DEP and SRTM, public domain, credited in the map's caption.
  - Shore: OpenFreeMap's water (OpenStreetMap data), the tiles the map's own streets come from.

The land is lit from the north-west with its height exaggerated, under a slow drift of light and dark (fixed seeds, so the
same tiles give the same picture); the water is near black. The corners it prints are RELIEF in ConstellationMap.tsx.
"""
import concurrent.futures as cf, json, math, os, sys, urllib.request
import mapbox_vector_tile as mvt
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ni

OUT = "src/assets/map/nyc-relief.webp"
Z, X0, X1, Y0, Y1, T = 13, 2409, 2417, 3074, 3084, 256
K = 2  # the shore is drawn at twice the size and scaled down
W, H = (X1 - X0 + 1) * T, (Y1 - Y0 + 1) * T
TILES = [(x, y) for x in range(X0, X1 + 1) for y in range(Y0, Y1 + 1)]


def read(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "map-build/1.0"}), timeout=40) as r:
        return r.read()


def download(folder):
    os.makedirs(folder, exist_ok=True)
    water = json.loads(read("https://tiles.openfreemap.org/planet"))["tiles"][0]
    jobs = []
    for x, y in TILES:
        jobs.append((f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png", f"{folder}/dem-{x}-{y}.png"))
        jobs.append((water.format(z=Z, x=x, y=y), f"{folder}/v-{x}-{y}.pbf"))

    def one(job):
        if not os.path.exists(job[1]):
            data = read(job[0])
            with open(job[1], "wb") as f:
                f.write(data)

    with cf.ThreadPoolExecutor(4) as pool:
        list(pool.map(one, jobs))


def ground(folder):
    height, shore = np.zeros((H, W), np.float32), Image.new("L", (W * K, H * K), 0)
    for x, y in TILES:
        a = np.asarray(Image.open(f"{folder}/dem-{x}-{y}.png").convert("RGB")).astype(np.float32)
        top, left = (y - Y0) * T, (x - X0) * T
        height[top:top + T, left:left + T] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
        with open(f"{folder}/v-{x}-{y}.pbf", "rb") as f:
            layer = mvt.decode(f.read(), default_options={"y_coord_down": True}).get("water")
        if not layer:
            continue
        s, tile = T * K / layer["extent"], Image.new("L", (T * K, T * K), 0)
        pen = ImageDraw.Draw(tile)
        for g in (feature["geometry"] for feature in layer["features"]):
            for polygon in {"MultiPolygon": g["coordinates"], "Polygon": [g["coordinates"]]}.get(g["type"], []):
                for i, ring in enumerate(polygon):
                    if len(ring) > 2:
                        pen.polygon([(a * s, b * s) for a, b in ring], fill=0 if i else 255)
        shore.paste(tile, (left * K, top * K))
    return height, np.asarray(shore.resize((W, H), Image.LANCZOS)).astype(np.float32) / 255


def cloud(cell, octaves, seed):
    rng, out, size, total = np.random.default_rng(seed), np.zeros((H, W), np.float32), 1.0, 0.0
    for i in range(octaves):
        c = max(2, cell / 2**i)
        noise = rng.standard_normal((int(H / c) + 4, int(W / c) + 4)).astype(np.float32)
        out += size * ni.zoom(noise, c, order=3 if c > 2 else 1)[:H, :W]
        total += size * size
        size *= 0.55
    return out / math.sqrt(total)


def lit(height, times, blur):
    gy, gx = (g * times for g in np.gradient(ni.gaussian_filter(height, blur)))
    return (1 + (gx + gy) * 0.6) / np.sqrt(1 + gx**2 + gy**2) * 0.72


def main(folder):
    download(folder)
    height, water = ground(folder)
    height = np.clip(height, -2, 130)
    relief = 0.55 * lit(height, 0.55, 1.1) + 0.45 * lit(height, 0.8, 4)
    relief -= np.median(relief)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    wx, wy = cloud(420, 4, 1) * 70, cloud(420, 4, 2) * 70
    drift = ni.map_coordinates(cloud(520, 6, 3), [yy + wy, xx + wx], order=1, mode="reflect")
    fine = ni.map_coordinates(cloud(90, 5, 4), [yy + wy * 0.6, xx + wx * 0.6], order=1, mode="reflect")
    grain = ni.gaussian_filter(np.random.default_rng(26).standard_normal((H, W)).astype(np.float32), 0.6) * 1.7
    land = 0.215 + relief * 0.42 + drift * 0.05 + fine * 0.026 + grain * 0.014
    sea = 0.062 + drift * 0.014 + fine * 0.008 + grain * 0.006 + np.clip(ni.gaussian_filter(1 - water, 9), 0, 1) * 0.05
    shore = np.clip(ni.gaussian_filter(water, 1.0) * ni.gaussian_filter(1 - water, 1.0) * 4, 0, 1)
    grey = np.clip(land * (1 - water) + sea * water + shore * 0.10, 0.02, 0.72)
    picture = Image.fromarray((grey * 255).astype(np.uint8)).resize((int(W * 0.62), int(H * 0.62)), Image.LANCZOS)
    picture.save(OUT, quality=52, method=6)
    n = 2**Z
    lng, lat = lambda x: x / n * 360 - 180, lambda y: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))
    print(f"{OUT}: {os.path.getsize(OUT)} bytes, west {lng(X0)}, north {lat(Y0)}, east {lng(X1 + 1)}, south {lat(Y1 + 1)}")


if __name__ == "__main__":
    main(sys.argv[1])
