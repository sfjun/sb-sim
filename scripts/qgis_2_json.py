import json
import os
import numpy as np
import rasterio

# 1. 입력 파일 경로 (QGIS에서 내보낸 파일 경로에 맞게 수정)
BASE_DIR = r"C:/my/sb-sim/frontend/download/map/sedong/"
DEM_PATH = os.path.join(BASE_DIR, "sedong_dem2.tif")
BLDG_PATH = os.path.join(BASE_DIR, "sedong_buildings2.geojson")
LINES_PATH = os.path.join(BASE_DIR, "sedong_lines2.geojson")
OUT_JSON = os.path.join(BASE_DIR, "sedong_map_data2.json")

# 2. DEM(고도) 및 실제 영역 크기(Bounding Box) 추출
with rasterio.open(DEM_PATH) as src:
    dem_arr = src.read(1).astype(np.float32)
    nodata = src.nodata
    if nodata is not None:
        dem_arr[dem_arr == nodata] = np.nan
    
    # 결측치 보정 및 최소 고도 기준 0m 정규화 (전체 NaN 방어 코드 추가)
    if np.all(np.isnan(dem_arr)):
        min_elev = 0.0
        dem_arr = np.zeros_like(dem_arr, dtype=np.float32)
    else:
        min_elev = float(np.nanmin(dem_arr))
        dem_arr = np.nan_to_num(dem_arr, nan=min_elev) - min_elev
    
    bounds = src.bounds  # left, bottom, right, top (EPSG:5186 미터 좌표)
    width_m = float(bounds.right - bounds.left)
    depth_m = float(bounds.top - bounds.bottom)
    center_x = float((bounds.left + bounds.right) / 2.0)
    center_y = float((bounds.bottom + bounds.top) / 2.0)
    rows, cols = dem_arr.shape

def to_local_xz(x, y):
    # EPSG:5186 (X: 동쪽, Y: 북쪽) -> Three.js (X: 동쪽, Z: 남쪽)
    lx = round(float(x - center_x), 3)
    lz = round(float(-(y - center_y)), 3)
    return lx, lz

def sample_ground_y(lx, lz):
    # 로컬 좌표(lx, lz) 위치의 지면 높이(Y) 조회
    u = (lx + width_m / 2.0) / width_m
    v = (lz + depth_m / 2.0) / depth_m
    c = int(np.clip(u * (cols - 1), 0, cols - 1))
    r = int(np.clip(v * (rows - 1), 0, rows - 1))
    return round(float(dem_arr[r, c]), 3)

# 3. 건물 GeoJSON 변환 (바닥 폴리곤 + 높이 추출)
buildings = []
if os.path.exists(BLDG_PATH):
    with open(BLDG_PATH, "r", encoding="utf-8") as f:
        b_geo = json.load(f)
    
    for feat in b_geo.get("features", []):
        props = feat.get("properties", {})
        geom = feat.get("geometry", {})
        if not geom:
            continue
        
        # 건물 높이 추출 (GIS건물통합정보 높이필드 A15 또는 층수 A16*3.3m 활용)
        raw_h = props.get("A15") or props.get("HEIGHT") or props.get("높이")
        floors = props.get("A16") or props.get("GRND_FLR") or 1
        try:
            height = float(raw_h) if raw_h and float(raw_h) > 0 else float(floors) * 3.3
        except (ValueError, TypeError):
            height = 6.0

        polys = geom["coordinates"] if geom["type"] == "Polygon" else [p[0] for p in geom["coordinates"]]
        for ring in polys:
            pts = []
            ground_heights = []
            for coord in ring:
                lx, lz = to_local_xz(coord[0], coord[1])
                pts.append([lx, lz])
                ground_heights.append(sample_ground_y(lx, lz))
            if len(pts) >= 3:
                buildings.append({
                    "points": pts,
                    "height": round(height, 2),
                    "baseY": round(float(np.mean(ground_heights)), 2)
                })

# 4. 수치지형도 선형 GeoJSON 변환 (도로, 비행장 경계선 등)
lines = []
if os.path.exists(LINES_PATH):
    with open(LINES_PATH, "r", encoding="utf-8") as f:
        l_geo = json.load(f)
    
    for feat in l_geo.get("features", []):
        geom = feat.get("geometry", {})
        if not geom:
            continue
        gtype = geom.get("type")
        line_groups = [geom["coordinates"]] if gtype == "LineString" else (
            geom["coordinates"] if gtype == "MultiLineString" else []
        )
        for line in line_groups:
            pts = []
            for coord in line:
                lx, lz = to_local_xz(coord[0], coord[1])
                ly = sample_ground_y(lx, lz) + 0.15  # 지면 위로 살짝 띄워 겹침(Z-fighting) 방지
                pts.append([lx, ly, lz])
            if len(pts) >= 2:
                lines.append(pts)

# 5. 통합 JSON 저장
output_data = {
    "meta": {
        "width": round(width_m, 2),
        "depth": round(depth_m, 2),
        "cols": cols,
        "rows": rows,
        "minElevation": round(min_elev, 2),
        "center5186": [round(center_x, 2), round(center_y, 2)]
    },
    "dem": np.round(dem_arr.flatten(), 2).tolist(),
    "buildings": buildings,
    "lines": lines
}

with open(OUT_JSON, "w", encoding="utf-8") as f:
    json.dump(output_data, f, separators=(",", ":"))

print(f"✅ 변환 완료: {OUT_JSON} (지형: {width_m:.1f}m x {depth_m:.1f}m, 건물: {len(buildings)}동)")