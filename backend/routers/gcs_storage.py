import os
import json
import sqlite3
from datetime import datetime
from typing import List, Dict, Any, Optional
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/api/gcs", tags=["GCS Storage"])

DATA_DIR = os.path.join(os.getcwd(), "data")
LOGS_DIR = os.path.join(DATA_DIR, "flight_logs")
DB_PATH = os.path.join(DATA_DIR, "gcs_system.db")

os.makedirs(LOGS_DIR, exist_ok=True)


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with get_db() as conn:
        # 1. 그룹별 포트 및 홈카드 저장 테이블
        conn.execute("""
            CREATE TABLE IF NOT EXISTS ports (
                id TEXT PRIMARY KEY,
                group_id TEXT NOT NULL,
                name TEXT NOT NULL,
                is_home_card INTEGER DEFAULT 0,
                payload_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
        """)
        # 2. 개인별 비행기록 요약 및 리플레이 파일 매핑 테이블
        conn.execute("""
            CREATE TABLE IF NOT EXISTS flight_records (
                record_id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT NOT NULL,
                group_id TEXT NOT NULL,
                port_name TEXT NOT NULL,
                flight_mode TEXT NOT NULL,
                duration_sec REAL DEFAULT 0,
                score INTEGER DEFAULT 100,
                breach_count INTEGER DEFAULT 0,
                log_file_path TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
        """)
        
        # 3. 조종기 캘리브레이션 등 시스템 설정 저장 테이블
        conn.execute("""
            CREATE TABLE IF NOT EXISTS app_settings (
                setting_key TEXT PRIMARY KEY,
                setting_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
        """)


init_db()


# --- [1] 포트 및 홈카드 조회 / 일괄 동기화 API ---
@router.get("/ports/{group_id}")
def get_ports(group_id: str):
    with get_db() as conn:
        rows = conn.execute(
            "SELECT payload_json FROM ports WHERE group_id = ? ORDER BY is_home_card DESC, name ASC",
            (group_id,)
        ).fetchall()
    return [json.loads(r["payload_json"]) for r in rows]


@router.post("/ports/{group_id}")
def save_ports(group_id: str, port_list: List[Dict[str, Any]]):
    now_str = datetime.now().isoformat()
    with get_db() as conn:
        conn.execute("DELETE FROM ports WHERE group_id = ?", (group_id,))
        for item in port_list:
            p_id = str(item.get("id", f"port_{datetime.now().timestamp()}"))
            p_name = str(item.get("name", "미지정"))
            is_home = 1 if (item.get("isHomeCard") is True or p_id == "home_unique_slot") else 0
            conn.execute(
                "INSERT INTO ports (id, group_id, name, is_home_card, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (p_id, group_id, p_name, is_home, json.dumps(item, ensure_ascii=False), now_str)
            )
    return {"status": "ok", "count": len(port_list)}


# --- [2] 개인별 비행기록(궤적 JSON + 요약 메타데이터) 저장 및 리플레이 API ---
class FlightRecordPayload(BaseModel):
    user_id: str = "guest"
    group_id: str = "sejong"
    port_name: str
    flight_mode: str          # "AUTO_CLASS1", "MANUAL", "RTH"
    duration_sec: float
    score: int = 100
    breach_count: int = 0
    telemetry_frames: List[Dict[str, Any]]  # [{t, lon, lat, alt, heading, roll, pitch}, ...]


@router.post("/flights")
def save_flight_record(data: FlightRecordPayload):
    now = datetime.now()
    date_folder = os.path.join(LOGS_DIR, now.strftime("%Y-%m"))
    os.makedirs(date_folder, exist_ok=True)

    filename = f"{data.user_id}_{now.strftime('%Y%m%d_%H%M%S')}.json"
    rel_path = os.path.join(now.strftime("%Y-%m"), filename)
    full_path = os.path.join(LOGS_DIR, rel_path)

    with open(full_path, "w", encoding="utf-8") as f:
        json.dump(data.telemetry_frames, f, ensure_ascii=False)

    with get_db() as conn:
        cur = conn.execute(
            """INSERT INTO flight_records
               (user_id, group_id, port_name, flight_mode, duration_sec, score, breach_count, log_file_path, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (data.user_id, data.group_id, data.port_name, data.flight_mode,
             data.duration_sec, data.score, data.breach_count, rel_path, now.isoformat())
        )
        record_id = cur.lastrowid

    return {"status": "ok", "record_id": record_id, "file": rel_path}


@router.get("/flights")
def list_flight_records(user_id: Optional[str] = None, limit: int = 50):
    with get_db() as conn:
        if user_id:
            rows = conn.execute(
                "SELECT * FROM flight_records WHERE user_id = ? ORDER BY record_id DESC LIMIT ?",
                (user_id, limit)
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM flight_records ORDER BY record_id DESC LIMIT ?",
                (limit,)
            ).fetchall()
    return [dict(r) for r in rows]


@router.get("/flights/{record_id}/replay")
def get_flight_replay_frames(record_id: int):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM flight_records WHERE record_id = ?", (record_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="비행 기록을 찾을 수 없습니다.")

    full_path = os.path.join(LOGS_DIR, row["log_file_path"])
    if not os.path.exists(full_path):
        raise HTTPException(status_code=404, detail="궤적 로그 파일이 존재하지 않습니다.")

    with open(full_path, "r", encoding="utf-8") as f:
        frames = json.load(f)

    return {"meta": dict(row), "frames": frames}

# --- [3] 조종기 캘리브레이션 설정 조회 / 저장 API ---
@router.get("/gamepad-config")
def get_gamepad_config():
    with get_db() as conn:
        row = conn.execute(
            "SELECT setting_json FROM app_settings WHERE setting_key = 'custom_gamepad_map'"
        ).fetchone()
    if not row:
        return None
    return json.loads(row["setting_json"])

@router.post("/gamepad-config")
def save_gamepad_config(config: Dict[str, Any]):
    now_str = datetime.now().isoformat()
    with get_db() as conn:
        conn.execute(
            """INSERT INTO app_settings (setting_key, setting_json, updated_at)
               VALUES ('custom_gamepad_map', ?, ?)
               ON CONFLICT(setting_key) DO UPDATE SET
               setting_json = excluded.setting_json,
               updated_at = excluded.updated_at""",
            (json.dumps(config, ensure_ascii=False), now_str)
        )
    return {"status": "ok"}