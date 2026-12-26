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
        conn.commit()

def insert_log_start(meta: Dict[str, Any]) -> Dict[str, Any]:
    init_flight_log_db()
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""
            INSERT OR REPLACE INTO flight_logs (
                log_id, filename, academy, line, student_name, phone_last4,
                align_lat, align_lon, align_alt, align_heading, start_time, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RECORDING')
        """, (
            meta["log_id"], meta["filename"], meta["academy"], meta["line"],
            meta["student_name"], meta["phone_last4"],
            meta.get("align_lat", 0.0), meta.get("align_lon", 0.0),
            meta.get("align_alt", 0.0), meta.get("align_heading", 0.0),
            meta["start_time"]
        ))
        conn.commit()
    return meta

def update_log_stop(log_id: str, end_time: str, duration_sec: int) -> Optional[Dict[str, Any]]:
    init_flight_log_db()
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("""
            UPDATE flight_logs
            SET end_time = ?, duration_sec = ?, status = 'COMPLETED'
            WHERE log_id = ?
        """, (end_time, duration_sec, log_id))
        conn.commit()
        row = conn.execute("SELECT * FROM flight_logs WHERE log_id = ?", (log_id,)).fetchone()
        return dict(row) if row else None

def query_flight_logs(academy: str = "", line: str = "", keyword: str = "") -> List[Dict[str, Any]]:
    init_flight_log_db()
    sql = "SELECT * FROM flight_logs WHERE 1=1"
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