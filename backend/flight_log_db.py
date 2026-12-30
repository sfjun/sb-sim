# backend/flight_log_db.py
import os
import sqlite3
from datetime import datetime
from typing import List, Dict, Any, Optional

DB_PATH = os.path.join("logs", "flight_logs.db")

def init_flight_log_db():
    os.makedirs("logs", exist_ok=True)
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS flight_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                log_id TEXT UNIQUE NOT NULL,
                filename TEXT NOT NULL,
                academy TEXT NOT NULL,
                line TEXT NOT NULL,
                student_name TEXT NOT NULL,
                phone_last4 TEXT NOT NULL,
                flight_mode TEXT DEFAULT 'LIVE_LINK',
                align_lat REAL DEFAULT 0.0,
                align_lon REAL DEFAULT 0.0,
                align_alt REAL DEFAULT 0.0,
                align_heading REAL DEFAULT 0.0,
                start_time TEXT NOT NULL,
                end_time TEXT DEFAULT '',
                duration_sec INTEGER DEFAULT 0,
                status TEXT DEFAULT 'RECORDING'
            )
        """)
        # 기존 DB 호환용 flight_mode 컬럼 자동 마이그레이션
        try:
            conn.execute("ALTER TABLE flight_logs ADD COLUMN flight_mode TEXT DEFAULT 'LIVE_LINK'")
        except sqlite3.OperationalError:
            pass
        conn.commit()

def insert_log_start(meta: Dict[str, Any]) -> Dict[str, Any]:
    init_flight_log_db()
    fname = str(meta.get("filename", "")).lower()
    default_mode = "SIM_MANUAL" if fname.startswith("sim_manual_") else "LIVE_LINK"
    flight_mode = (meta.get("flight_mode") or default_mode).strip()

    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""
            INSERT OR REPLACE INTO flight_logs (
                log_id, filename, academy, line, student_name, phone_last4, flight_mode,
                align_lat, align_lon, align_alt, align_heading, start_time, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RECORDING')
        """, (
            meta["log_id"], meta["filename"], meta["academy"], meta["line"],
            meta["student_name"], meta["phone_last4"], flight_mode,
            meta.get("align_lat", 0.0), meta.get("align_lon", 0.0),
            meta.get("align_alt", 0.0), meta.get("align_heading", 0.0),
            meta["start_time"]
        ))
        conn.commit()
    return meta

def update_log_stop(
    log_id: str,
    end_time: str,
    duration_sec: int,
    student_name: str = "",
    phone_last4: str = "",
    filename: str = "",
    flight_mode: str = ""
) -> Optional[Dict[str, Any]]:
    init_flight_log_db()
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        row = conn.execute("SELECT * FROM flight_logs WHERE log_id = ?", (log_id,)).fetchone()
        if not row:
            return None

        final_name = student_name.strip() or row["student_name"]
        final_phone = phone_last4.strip() or row["phone_last4"]
        final_file = os.path.basename(filename.strip()) if filename.strip() else row["filename"]
        final_mode = flight_mode.strip() or (row["flight_mode"] if "flight_mode" in row.keys() and row["flight_mode"] else "LIVE_LINK")

        conn.execute("""
            UPDATE flight_logs
            SET end_time = ?, duration_sec = ?, student_name = ?, phone_last4 = ?, filename = ?, flight_mode = ?, status = 'COMPLETED'
            WHERE log_id = ?
        """, (end_time, duration_sec, final_name, final_phone, final_file, final_mode, log_id))
        conn.commit()
        updated = conn.execute("SELECT * FROM flight_logs WHERE log_id = ?", (log_id,)).fetchone()
        return dict(updated) if updated else None


# 1. query_flight_logs 내부 (완료된 로그만 조회)
def query_flight_logs(academy: str = "", line: str = "", keyword: str = "") -> List[Dict[str, Any]]:
    init_flight_log_db()
    sql = "SELECT * FROM flight_logs WHERE status = 'COMPLETED'"
    params: List[Any] = []

    if academy and academy != "ALL":
        sql += " AND academy = ?"
        params.append(academy)
    if line and line != "ALL":
        sql += " AND line = ?"
        params.append(line)
    if keyword.strip():
        sql += " AND (student_name LIKE ? OR phone_last4 LIKE ? OR filename LIKE ?)"
        kw = f"%{keyword.strip()}%"
        params.extend([kw, kw, kw])

    sql += " ORDER BY id DESC LIMIT 100"

    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(sql, params).fetchall()
        return [dict(r) for r in rows]
    
# 2. 파일 맨 아래에 미완료(RECORDING) 로그 및 임시 파일 삭제 함수 추가
def discard_unfinished_recordings() -> int:
    init_flight_log_db()
    deleted_count = 0
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute("SELECT log_id, filename FROM flight_logs WHERE status != 'COMPLETED'").fetchall()
        for r in rows:
            fpath = os.path.join("logs", r["filename"]) if r["filename"] else ""
            if fpath and os.path.exists(fpath):
                try:
                    os.remove(fpath)
                except OSError:
                    pass
        cur = conn.execute("DELETE FROM flight_logs WHERE status != 'COMPLETED'")
        deleted_count = cur.rowcount
        conn.commit()
    return deleted_count    