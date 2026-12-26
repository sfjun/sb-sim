# scripts/seed_flight_logs.py
import os
import sys
import json
import math
import glob
import sqlite3
from datetime import datetime, timedelta

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
BACKEND_DIR = os.path.join(PROJECT_ROOT, "backend")

if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

os.chdir(BACKEND_DIR)

from flight_log_db import init_flight_log_db, DB_PATH  # type: ignore

LOGS_DIR = os.path.join(BACKEND_DIR, "logs")

# 기준 좌표 (새동드론 교육장 기준점 및 헤딩 206°)
BASE_LAT = 37.40591
BASE_LON = 126.76028
BASE_ALT = 6.0
BASE_HEADING = 206.0

SAMPLES = [
    {"line": "#1라인", "student_name": "홍길동", "phone_last4": "1234", "offset_m": 0.0,  "duration_sec": 185},
    {"line": "#2라인", "student_name": "김길동", "phone_last4": "1234", "offset_m": 15.0, "duration_sec": 210},
    {"line": "#3라인", "student_name": "박길동", "phone_last4": "1234", "offset_m": 30.0, "duration_sec": 195},
    {"line": "#4라인", "student_name": "이길동", "phone_last4": "1234", "offset_m": 45.0, "duration_sec": 220},
    {"line": "#5라인", "student_name": "정길동", "phone_last4": "1234", "offset_m": 60.0, "duration_sec": 205},
]

def create_sample_json(
    filepath: str,
    log_id: str,
    academy: str,
    line: str,
    student_name: str,
    phone_last4: str,
    start_lat: float,
    start_lon: float,
    base_alt: float,
    heading_deg: float,
    duration_sec: int
):
    """이륙 -> 호버링 -> 전진/후진 1종 실기 기동 -> 착륙이 담긴 표준 .json 파일 생성"""
    m_per_deg_lat = 111320.0
    m_per_deg_lon = 111320.0 * math.cos(math.radians(start_lat))
    hdg_rad = math.radians(heading_deg)

    frames = []
    steps = duration_sec * 5  # 5Hz (0.2초 간격, 시뮬레이터 녹화 주기와 동일)
    for step in range(steps + 1):
        t_sec = step * 0.2
        ratio = step / steps

        if ratio < 0.15:
            rel_alt = (ratio / 0.15) * 5.0
            fwd_m = 0.0
        elif ratio < 0.30:
            rel_alt = 5.0
            fwd_m = 0.0
        elif ratio < 0.65:
            rel_alt = 5.0
            sub = (ratio - 0.30) / 0.35
            fwd_m = 40.0 * math.sin(sub * math.pi)
        elif ratio < 0.85:
            rel_alt = 5.0
            fwd_m = 0.0
        else:
            sub = (ratio - 0.85) / 0.15
            rel_alt = max(0.0, 5.0 * (1.0 - sub))
            fwd_m = 0.0

        d_north = fwd_m * math.cos(hdg_rad)
        d_east = fwd_m * math.sin(hdg_rad)

        lat = start_lat + (d_north / m_per_deg_lat)
        lon = start_lon + (d_east / m_per_deg_lon)
        alt = round(base_alt + rel_alt, 2)

        frames.append({
            "t": round(t_sec, 2),
            "type": "GPS",
            "data": {
                "lat": round(lat, 7),
                "lon": round(lon, 7),
                "alt": alt,
                "rel_alt": round(rel_alt, 2),
                "heading": heading_deg
            }
        })

    payload = {
        "log_id": log_id,
        "academy": academy,
        "line": line,
        "student_name": student_name,
        "phone_last4": phone_last4,
        "duration_sec": duration_sec,
        "frame_count": len(frames),
        "frames": frames
    }

    with open(filepath, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))

def seed_all():
    init_flight_log_db()
    os.makedirs(LOGS_DIR, exist_ok=True)

    # 기존 구버전 .jsonl 샘플 파일 정리
    for old_f in glob.glob(os.path.join(LOGS_DIR, "flight_*.jsonl")):
        try:
            os.remove(old_f)
        except OSError:
            pass

    # 현재 시각(2026-12-25 22:48:00) 기준 1분 간격으로 5개 생성
    base_dt = datetime(2026, 12, 25, 22, 48, 0)
    perp_rad = math.radians(BASE_HEADING + 90.0)
    m_per_deg_lat = 111320.0
    m_per_deg_lon = 111320.0 * math.cos(math.radians(BASE_LAT))

    with sqlite3.connect(DB_PATH) as conn:
        # 기존 구버전 .jsonl DB 레코드 정리
        conn.execute("DELETE FROM flight_logs WHERE filename LIKE '%.jsonl'")

        for idx, item in enumerate(SAMPLES):
            start_dt = base_dt + timedelta(minutes=idx)
            end_dt = start_dt + timedelta(seconds=item["duration_sec"])

            stamp = start_dt.strftime("%Y%m%d_%H%M%S")
            log_id = f"LOG_{stamp}"
            filename = f"flight_{stamp}.json"
            filepath = os.path.join(LOGS_DIR, filename)

            lat = round(BASE_LAT + (item["offset_m"] * math.cos(perp_rad)) / m_per_deg_lat, 6)
            lon = round(BASE_LON + (item["offset_m"] * math.sin(perp_rad)) / m_per_deg_lon, 6)

            create_sample_json(
                filepath=filepath,
                log_id=log_id,
                academy="새동드론",
                line=item["line"],
                student_name=item["student_name"],
                phone_last4=item["phone_last4"],
                start_lat=lat,
                start_lon=lon,
                base_alt=BASE_ALT,
                heading_deg=BASE_HEADING,
                duration_sec=item["duration_sec"]
            )

            conn.execute("""
                INSERT OR REPLACE INTO flight_logs (
                    log_id, filename, academy, line, student_name, phone_last4,
                    align_lat, align_lon, align_alt, align_heading,
                    start_time, end_time, duration_sec, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED')
            """, (
                log_id, filename, "새동드론", item["line"],
                item["student_name"], item["phone_last4"],
                lat, lon, BASE_ALT, BASE_HEADING,
                start_dt.strftime("%Y-%m-%d %H:%M:%S"),
                end_dt.strftime("%Y-%m-%d %H:%M:%S"),
                item["duration_sec"]
            ))
            size_kb = round(os.path.getsize(filepath) / 1024, 1)
            print(f"✅ 생성 완료: [{item['line']}] {item['student_name']}({item['phone_last4']}) -> {filename} ({size_kb} KB)")

        conn.commit()
    print(f"\n🎉 총 5개 표준 .json 비행로그 및 DB 레코드 생성 완료!")

if __name__ == "__main__":
    seed_all()