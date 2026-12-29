import os
import json
import sqlite3
from datetime import datetime
from typing import List, Dict, Any, Optional
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/api/gcs", tags=["GCS Storage"])

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
LOGS_DIR = os.path.join(DATA_DIR, "flight_logs")
DB_PATH = os.path.join(DATA_DIR, "gcs_system.db")

SEED_PORTS_PATH = os.path.join(DATA_DIR, "default_ports.json")
SEED_GROUPS_PATH = os.path.join(DATA_DIR, "default_groups.json")

os.makedirs(LOGS_DIR, exist_ok=True)


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def export_ports_to_seed_file():
    """현재 DB의 모든 그룹별 홈카드/라인카드를 GitHub 공유용 JSON 시드 파일로 자동 백업"""
    try:
        with get_db() as conn:
            rows = conn.execute(
                "SELECT group_id, payload_json FROM ports ORDER BY group_id ASC, is_home_card DESC, name ASC"
            ).fetchall()

        grouped: Dict[str, List[Dict[str, Any]]] = {}
        for r in rows:
            g_id = r["group_id"]
            grouped.setdefault(g_id, []).append(json.loads(r["payload_json"]))

        with open(SEED_PORTS_PATH, "w", encoding="utf-8") as f:
            json.dump(grouped, f, ensure_ascii=False, indent=2)
    except Exception as e:
        print(f"[GCS Seed] 포트 시드 파일 내보내기 경고: {e}")


def seed_ports_from_file_if_empty():
    """default_ports.json의 포트 중 현재 DB에 없는 항목을 자동 병합 복원"""
    if not os.path.exists(SEED_PORTS_PATH):
        return

    try:
        with open(SEED_PORTS_PATH, "r", encoding="utf-8") as f:
            grouped = json.load(f)

        if not isinstance(grouped, dict):
            return

        with get_db() as conn:
            existing_rows = conn.execute("SELECT id FROM ports").fetchall()
            existing_ids = {r["id"] for r in existing_rows}

            now_str = datetime.now().isoformat()
            inserted = 0
            for group_id, port_list in grouped.items():
                if not isinstance(port_list, list):
                    continue
                for item in port_list:
                    p_id = str(item.get("id", ""))
                    if not p_id or p_id in existing_ids:
                        continue
                    p_name = str(item.get("name", "미지정"))
                    is_home = 1 if (item.get("isHomeCard") is True or p_id == "home_unique_slot") else 0
                    conn.execute(
                        "INSERT INTO ports (id, group_id, name, is_home_card, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                        (p_id, group_id, p_name, is_home, json.dumps(item, ensure_ascii=False), now_str)
                    )
                    inserted += 1

            if inserted > 0:
                print(f"[GCS Seed] 누락된 포트 {inserted}개 자동 병합 완료")
    except Exception as e:
        print(f"[GCS Seed] 초기 포트 시드 데이터 로드 오류: {e}")

def export_groups_to_seed_file():
    """현재 DB의 비행장(그룹) 목록을 GitHub 공유용 JSON 시드 파일로 백업"""
    try:
        with get_db() as conn:
            rows = conn.execute("SELECT group_id, group_name FROM drone_groups ORDER BY rowid ASC").fetchall()
        data = [{"group_id": r["group_id"], "group_name": r["group_name"]} for r in rows]
        with open(SEED_GROUPS_PATH, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
    except Exception as e:
        print(f"[GCS Seed] 그룹 시드 내보내기 경고: {e}")


def seed_groups_from_file():
    """default_groups.json의 비행장 목록 중 DB에 없는 항목을 자동 병합"""
    if not os.path.exists(SEED_GROUPS_PATH):
        return
    try:
        with open(SEED_GROUPS_PATH, "r", encoding="utf-8") as f:
            items = json.load(f)
        if not isinstance(items, list):
            return
        with get_db() as conn:
            for item in items:
                gid = str(item.get("group_id", "")).strip()
                gname = str(item.get("group_name", "")).strip()
                if gid and gname:
                    conn.execute(
                        "INSERT OR IGNORE INTO drone_groups (group_id, group_name, created_at) VALUES (?, ?, ?)",
                        (gid, gname, datetime.now().isoformat())
                    )
    except Exception as e:
        print(f"[GCS Seed] 그룹 시드 로드 오류: {e}")


def init_db():
    with get_db() as conn:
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
        conn.execute("""
            CREATE TABLE IF NOT EXISTS app_settings (
                setting_key TEXT PRIMARY KEY,
                setting_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS drone_groups (
                group_id TEXT PRIMARY KEY,
                group_name TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
        """)

    seed_groups_from_file()
    seed_ports_from_file_if_empty()


init_db()

@router.get("/ports/{group_id}")
def get_ports(group_id: str):
    seed_ports_from_file_if_empty()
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
            raw_id = str(item.get("id", f"port_{datetime.now().timestamp()}"))
            is_home = 1 if (item.get("isHomeCard") is True or raw_id == "home_unique_slot") else 0
            p_id = f"home_unique_slot_{group_id}" if (is_home == 1 and raw_id == "home_unique_slot") else raw_id
            item["id"] = p_id

            p_name = str(item.get("name", "미지정"))
            conn.execute(
                "INSERT OR REPLACE INTO ports (id, group_id, name, is_home_card, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (p_id, group_id, p_name, is_home, json.dumps(item, ensure_ascii=False), now_str)
            )

    export_ports_to_seed_file()
    return {"status": "ok", "count": len(port_list)}


class FlightRecordPayload(BaseModel):
    user_id: str = "guest"
    group_id: str = ""
    port_name: str
    flight_mode: str
    duration_sec: float
    score: int = 100
    breach_count: int = 0
    telemetry_frames: List[Dict[str, Any]]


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

class DroneGroupPayload(BaseModel):
    group_id: str
    group_name: str


class DroneGroupUpdatePayload(BaseModel):
    group_id: Optional[str] = None
    group_name: str


@router.get("/groups")
def list_drone_groups():
    seed_groups_from_file()
    with get_db() as conn:
        rows = conn.execute("SELECT group_id, group_name FROM drone_groups ORDER BY rowid ASC").fetchall()
    return [dict(r) for r in rows]


@router.post("/groups")
def create_drone_group(data: DroneGroupPayload):
    gid = data.group_id.strip().lower()
    gname = data.group_name.strip()
    if not gid or not gname:
        raise HTTPException(status_code=400, detail="비행장 이름과 그룹 ID를 모두 입력해 주세요.")

    with get_db() as conn:
        exists = conn.execute("SELECT 1 FROM drone_groups WHERE LOWER(group_id) = ?", (gid,)).fetchone()
        if exists:
            raise HTTPException(status_code=409, detail=f"이미 존재하는 그룹 ID({gid})입니다.")
        conn.execute(
            "INSERT INTO drone_groups (group_id, group_name, created_at) VALUES (?, ?, ?)",
            (gid, gname, datetime.now().isoformat())
        )

    export_groups_to_seed_file()
    return {"status": "ok", "group_id": gid, "group_name": gname}


@router.put("/groups/{old_group_id}")
def update_drone_group(old_group_id: str, data: DroneGroupUpdatePayload):
    old_gid = old_group_id.strip().lower()
    new_gid = (data.group_id or old_gid).strip().lower()
    gname = data.group_name.strip()

    if not new_gid or not gname:
        raise HTTPException(status_code=400, detail="비행장 이름과 그룹 ID를 모두 입력해 주세요.")

    with get_db() as conn:
        exists_old = conn.execute("SELECT 1 FROM drone_groups WHERE LOWER(group_id) = ?", (old_gid,)).fetchone()
        if not exists_old:
            raise HTTPException(status_code=404, detail=f"존재하지 않는 비행장({old_gid})입니다.")

        if new_gid != old_gid:
            dup = conn.execute("SELECT 1 FROM drone_groups WHERE LOWER(group_id) = ?", (new_gid,)).fetchone()
            if dup:
                raise HTTPException(status_code=409, detail=f"이미 사용 중인 그룹 ID({new_gid})입니다.")

            conn.execute(
                "UPDATE drone_groups SET group_id = ?, group_name = ? WHERE LOWER(group_id) = ?",
                (new_gid, gname, old_gid)
            )
            conn.execute("UPDATE ports SET group_id = ? WHERE LOWER(group_id) = ?", (new_gid, old_gid))
            conn.execute("UPDATE flight_records SET group_id = ? WHERE LOWER(group_id) = ?", (new_gid, old_gid))
        else:
            conn.execute(
                "UPDATE drone_groups SET group_name = ? WHERE LOWER(group_id) = ?",
                (gname, old_gid)
            )

    export_groups_to_seed_file()
    if new_gid != old_gid:
        export_ports_to_seed_file()
    return {"status": "ok", "old_group_id": old_gid, "group_id": new_gid, "group_name": gname}


@router.delete("/groups/{group_id}")
def delete_drone_group(group_id: str):
    gid = group_id.strip().lower()
    with get_db() as conn:
        cur = conn.execute("DELETE FROM drone_groups WHERE LOWER(group_id) = ?", (gid,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail=f"존재하지 않는 비행장({gid})입니다.")
        conn.execute("DELETE FROM ports WHERE LOWER(group_id) = ?", (gid,))

    export_groups_to_seed_file()
    export_ports_to_seed_file()
    return {"status": "ok", "deleted_group_id": gid}