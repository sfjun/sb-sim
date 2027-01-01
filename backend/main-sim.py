# main.py
import os
import asyncio
import json
import random
import webbrowser
import threading
import subprocess
import platform
import socket
from datetime import datetime
from typing import List, Optional, Dict, Any
from contextlib import asynccontextmanager

import uvicorn
from pydantic import BaseModel
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from weather_manager import WeatherManager
from drone_manager import DroneManager
from video_manager import VideoManager
from api.routes_web import router as web_router


import traceback
from fastapi.responses import JSONResponse

import re
from fastapi.responses import StreamingResponse
from fastapi import HTTPException

from flight_log_db import init_flight_log_db, insert_log_start, update_log_stop, query_flight_logs


def cleanup_old_logs(log_dir="logs", max_files=50):
    if not os.path.exists(log_dir):
        return
    files = [os.path.join(log_dir, f) for f in os.listdir(log_dir) if os.path.isfile(os.path.join(log_dir, f))]
    if len(files) > max_files:
        files.sort(key=os.path.getmtime)
        files_to_delete = len(files) - max_files
        for i in range(files_to_delete):
            try:
                os.remove(files[i])
                print(f"🗑️ 오래된 로그 자동 삭제: {files[i]}")
            except Exception as e:
                pass

def get_local_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"

HOST_IP = get_local_ip()


# ==========================================
# [신규] 비행제어기(FC) 실제 하드웨어 보드 판별
# ==========================================
MAVLINK_BOARD_MAP = {
    (0x2DAE, 0x1058): "CubeOrangePlus",
    (0x2DAE, 0x1016): "CubeOrange",
    (0x2DAE, 0x1011): "CubeBlack",
    (0x2DAE, 0x1012): "CubePurple",
    (0x2DAE, 0x1059): "CubeRed",
    (0x3162, 0x004B): "Pixhawk6X",
    (0x3162, 0x004C): "Pixhawk6C",
    (0x26AC, 0x0032): "Pixhawk4",
    (0x26AC, 0x0033): "Pixhawk4Mini",
    (0x0483, 0x5740): "MatekH743",
    (0x3163, 0x004D): "CUAV-X7",
}

ARDUPILOT_HW_ID_MAP = {
    1063: "CubeOrangePlus",
    140:  "CubeOrange",
    9:    "CubeBlack",
    50:   "Pixhawk4",
    53:   "Pixhawk6X",
    56:   "Pixhawk6C",
    1013: "MatekH743",
}

import serial.tools.list_ports

def detect_fc_hardware_board(drone_mgr) -> str:
    """USB COM 포트 VID/PID 즉시 스캔 + MAVLink 1회 캐싱으로 보드명을 빠르고 정확하게 반환합니다."""
    if not getattr(drone_mgr, "connected", False):
        return ""

    vehicle = getattr(drone_mgr, "vehicle", None)
    # 1) 이미 한 번 감지되어 캐시된 보드명이 있으면 0ms 즉시 반환
    cached_board = getattr(vehicle, "board_name", "") or getattr(drone_mgr, "board_name", "")
    if cached_board:
        return cached_board

    # 2) 연결된 모든 USB 시리얼 포트에서 FC 보드 VID/PID 및 장치명 즉시 스캔 (0ms)
    try:
        for p in serial.tools.list_ports.comports():
            vid = getattr(p, "vid", None)
            pid = getattr(p, "pid", None)
            if (vid, pid) in MAVLINK_BOARD_MAP:
                detected = MAVLINK_BOARD_MAP[(vid, pid)]
                if vehicle:
                    setattr(vehicle, "board_name", detected)
                return detected

            desc_upper = f"{p.description or ''} {p.product or ''} {p.manufacturer or ''}".upper()
            for keyword, b_name in [
                ("CUBEORANGEPLUS", "CubeOrangePlus"),
                ("CUBE ORANGE+", "CubeOrangePlus"),
                ("CUBEORANGE", "CubeOrange"),
                ("CUBE ORANGE", "CubeOrange"),
                ("CUBEBLACK", "CubeBlack"),
                ("CUBE BLACK", "CubeBlack"),
                ("PIXHAWK6X", "Pixhawk6X"),
                ("PIXHAWK 6X", "Pixhawk6X"),
                ("PIXHAWK6C", "Pixhawk6C"),
                ("PIXHAWK 6C", "Pixhawk6C"),
                ("PIXHAWK4", "Pixhawk4"),
                ("FMUV5", "Pixhawk4"),
                ("MATEK", "MatekH743"),
                ("H743", "MatekH743"),
            ]:
                if keyword in desc_upper:
                    if vehicle:
                        setattr(vehicle, "board_name", b_name)
                    return b_name
    except Exception:
        pass

    # 3) USB 포트에서 못 찾은 경우(예: 텔레메트리 무선 모뎀 또는 SITL) MAVLink 1회 조회 후 캐싱
    mav_conn = getattr(vehicle, "conn", None) or getattr(vehicle, "master", None) or getattr(drone_mgr, "master", None)
    if mav_conn is not None and hasattr(mav_conn, "mav"):
        try:
            mav_conn.mav.command_long_send(
                mav_conn.target_system,
                mav_conn.target_component,
                512, 0,
                148, 0, 0, 0, 0, 0, 0
            )
            msg = mav_conn.recv_match(type="AUTOPILOT_VERSION", blocking=True, timeout=0.3)
            if msg:
                vid = getattr(msg, "vendor_id", 0)
                pid = getattr(msg, "product_id", 0)
                detected = MAVLINK_BOARD_MAP.get((vid, pid), "")
                if not detected:
                    hw_id = (getattr(msg, "board_version", 0) >> 16) & 0xFFFF
                    detected = ARDUPILOT_HW_ID_MAP.get(hw_id, "")
                if detected:
                    if vehicle:
                        setattr(vehicle, "board_name", detected)
                    return detected
        except Exception:
            pass

    return ""

# ==========================================
# [모드 선택] 한 번만 실행되도록 안전하게 배치
# ==========================================
print("\n=======================================")
print("🚁 선비 시뮬레이터 서버를 시작합니다.")
print("1. [테스트 모드] 가상 시뮬레이터(SITL) 구동")
print("2. [실전 모드] 실제 드론 연결 (시뮬레이터 끄기)")
print("=======================================\n")

choice = input("👉 원하시는 모드의 번호를 입력하세요 (1 또는 2): ")
USE_SITL = (choice == "1")

# ==========================================
# [통합 관리] 전역 변수 및 단일 매니저 설정
# ==========================================
last_gps_cache = None
main_active_websockets = []
car_active_websockets = []
main_loop = None
sitl_process = None

def global_gcs_callback(msg_type, data):
    global last_gps_cache
    if msg_type == "GPS":
        current_gps = f"{data['lat']}_{data['lon']}_{data['alt']}"
        if current_gps == last_gps_cache:
            return
        last_gps_cache = current_gps

    message = json.dumps({"type": msg_type, "data": data})
    if main_loop and main_loop.is_running():
        all_websockets = main_active_websockets + car_active_websockets
        for ws in all_websockets:
            try:
                asyncio.run_coroutine_threadsafe(ws.send_text(message), main_loop)
            except Exception:
                pass

shared_drone = DroneManager(callback=global_gcs_callback)
shared_video = VideoManager(callback=global_gcs_callback)
weather_mgr = WeatherManager(kma_service_key="7d0fa779fe54dad96be36fa5ef4408a738ca9aad25554a116a19f3763d5e5348")

# ==========================================
# [최신 FastAPI Lifespan 이벤트 관리]
# ==========================================
@asynccontextmanager
async def lifespan(app: FastAPI):
    global main_loop, sitl_process
    cleanup_old_logs(log_dir="logs", max_files=50)
    main_loop = asyncio.get_running_loop()
    asyncio.create_task(mock_ai_risk_task())
    
    if USE_SITL:
        home_coords = "37.46069,126.91950,50,0"
        try:
            if platform.system() == "Windows":
                sitl_cmd = f'start cmd /k wsl bash -ic "source ~/venv-ardupilot/bin/activate && python3 ~/ardupilot/Tools/autotest/sim_vehicle.py -v ArduCopter -f quad --out={HOST_IP}:14550 --custom-location={home_coords}"'
                sitl_process = subprocess.Popen(sitl_cmd, shell=True)
            else:
                sitl_cmd = [
                    "sim_vehicle.py", "-v", "ArduCopter", "-f", "quad", 
                    f"--out={HOST_IP}:14550", f"--custom-location={home_coords}", "--console", "--map"
                ]
                sitl_process = subprocess.Popen(sitl_cmd)
            print(f"INFO: 🚀 SITL 시뮬레이터 실행 완료 (연결 대상 IP: {HOST_IP})")
        except Exception as e:
            print(f"WARN: 시뮬레이터 자동 실행 실패: {e}")
    else:
        print("INFO: 📡 [실전 모드] 시뮬레이터를 켜지 않고 관제 서버만 실행합니다.")
        
    yield  
    
    shared_drone.stop()
    shared_video.stop()
    if sitl_process:
        sitl_process.terminate()

app = FastAPI(title="선비 시뮬레이터", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

from routers import gcs_storage
app.include_router(gcs_storage.router)

# main.py -> app.include_router(gcs_storage.router) 바로 아래에 추가
import secrets
from fastapi import Header, Depends

ADMIN_PASSWORD = os.getenv("GCS_ADMIN_PW", "1234")
ACTIVE_ADMIN_TOKENS = set()

class AdminLoginReq(BaseModel):
    password: str

@app.post("/api/admin/login")
def admin_login(req: AdminLoginReq):
    if not secrets.compare_digest(req.password, ADMIN_PASSWORD):
        raise HTTPException(status_code=401, detail="관리자 비밀번호가 일치하지 않습니다.")
    token = secrets.token_urlsafe(32)
    ACTIVE_ADMIN_TOKENS.add(token)
    return {"status": "ok", "token": token}

@app.post("/api/admin/logout")
def admin_logout(x_admin_token: str = Header(default="")):
    ACTIVE_ADMIN_TOKENS.discard(x_admin_token)
    return {"status": "ok"}

@app.get("/api/admin/verify")
def admin_verify(x_admin_token: str = Header(default="")):
    return {"is_admin": bool(x_admin_token and x_admin_token in ACTIVE_ADMIN_TOKENS)}

@app.middleware("http")
async def protect_admin_write_endpoints(request: Request, call_next):
    # 포트 저장(/api/gcs/ports/*) 및 비행장 그룹 추가(/api/gcs/groups) POST 요청만 관리자 토큰 필수 검증
    if request.method == "POST" and (
        request.url.path.startswith("/api/gcs/ports/") or request.url.path == "/api/gcs/groups"
    ):
        token = request.headers.get("X-Admin-Token", "")
        if not token or token not in ACTIVE_ADMIN_TOKENS:
            return JSONResponse(status_code=403, content={"detail": "관리자 권한이 필요합니다."})
    return await call_next(request)

@app.middleware("http")
async def protect_admin_write_endpoints(request: Request, call_next):
    is_protected_post = request.method == "POST" and (
        request.url.path.startswith("/api/gcs/ports/")
        or request.url.path == "/api/gcs/groups"
        or request.url.path == "/api/admin/users"
    )
    is_protected_delete = request.method == "DELETE" and (
        request.url.path.startswith("/api/admin/users/")
    )
    if is_protected_post or is_protected_delete:
        token = request.headers.get("X-Admin-Token", "")
        if not token or token not in ACTIVE_ADMIN_TOKENS:
            return JSONResponse(status_code=403, content={"detail": "관리자 권한이 필요합니다."})
    return await call_next(request)

class ParamUpdateReq(BaseModel):
    param_id: str
    value: float
    is_int: bool = False

@app.get("/api/web/setup/parameters")
async def api_get_params():
    return shared_drone.get_setup_params()

@app.get("/api/web/telemetry")
async def api_get_telemetry():
    return shared_drone.latest_telemetry

@app.post("/api/web/setup/parameters")
async def api_set_param(req: ParamUpdateReq):
    return shared_drone.set_setup_param(req.param_id, req.value, req.is_int)

@app.post("/api/web/setup/calibrate/{calib_type}")
async def api_calibrate(calib_type: str):
    return shared_drone.calibrate_sensor(calib_type)

@app.post("/api/web/setup/sensor-calib/start/{sensor_type}")
async def api_start_sensor_calib(sensor_type: str):
    return shared_drone.start_sensor_calibration(sensor_type)

@app.post("/api/web/setup/sensor-calib/pose/{pose_id}")
async def api_confirm_accel_pose(pose_id: int):
    return shared_drone.confirm_accel_pose(pose_id)

@app.post("/api/web/setup/sensor-calib/cancel")
async def api_cancel_sensor_calib():
    return shared_drone.cancel_sensor_calibration()

from param_manager import ParamManager, DEFAULT_VERSION_TAG
from config.param_metadata import is_calib_protected

param_mgr = ParamManager(base_dir="params")

class SnapshotRequest(BaseModel):
    autopilot: str
    firmware_version: str
    frame: str
    serial_id: str = "SITL_DEFAULT"
    version: str
    description: str = ""

class RollbackRequest(BaseModel):
    autopilot: str
    firmware_version: str
    frame: str
    serial_id: str
    source_serial_id: str = ""
    version: str
    selected_params: Optional[List[str]] = None
    allow_calib_override: bool = False

class AliasRequest(BaseModel):
    serial_id: str
    alias: str

@app.get("/api/web/setup/meta")
async def get_setup_meta():
    """저장된 4단계 메타 프로파일 목록 + 현재 연결 기체 정보 + 공식 메타데이터(설명/범위) 반환"""
    drone = shared_drone.vehicle
    ap = getattr(drone, "autopilot_type", "ardupilot")
    fw = getattr(drone, "firmware_version", "v4.5.0")
    frame = getattr(drone, "frame_name", drone.get_vehicle_type_name())
    sid = getattr(drone, "serial_id", "SITL_DEFAULT")
    board = detect_fc_hardware_board(shared_drone)

    active_params = drone.params if (shared_drone.connected and drone.params) else drone.demo_params
    if active_params:
        param_mgr.ensure_default_snapshot(ap, fw, frame, sid, active_params)

    aliases = param_mgr.get_aliases()
    official_meta = param_mgr.meta_service.get_metadata(ap, frame)

    try:
        default_snap = param_mgr.load_version(ap, fw, frame, sid, DEFAULT_VERSION_TAG)
        snap_params = default_snap.get("parameters", {})
        enriched_meta = {}
        for k, v_info in snap_params.items():
            base_m = dict(official_meta.get(k, {}))
            if base_m.get("default") is None and "value" in v_info:
                base_m["default"] = v_info["value"]
            enriched_meta[k] = base_m
        for k, m_info in official_meta.items():
            if k not in enriched_meta:
                enriched_meta[k] = m_info
        official_meta = enriched_meta
    except Exception:
        pass

    current = {
        "connected": shared_drone.connected,
        "autopilot": ap,
        "firmware_version": fw,
        "frame": frame,
        "board": board,
        "serial_id": sid,
        "alias": aliases.get(sid, "")
    }
    return {
        "profiles": param_mgr.get_all_meta_profiles(),
        "current": current,
        "official_meta": official_meta
    }


@app.post("/api/web/setup/alias")
async def set_serial_alias(req: AliasRequest):
    """기체 시리얼 번호에 사용자 별칭(예: 선비1호기) 등록/수정"""
    return param_mgr.set_alias(req.serial_id, req.alias)

@app.post("/api/web/setup/hover-throttle/reset")
async def api_reset_hover_throttle():
    return shared_drone.reset_hover_throttle_samples()

@app.get("/api/web/setup/versions")
async def get_param_versions(
    autopilot: str,
    firmware_version: str,
    frame: str,
    serial_id: str = "SITL_DEFAULT",
    include_peers: bool = False
):
    return {
        "versions": param_mgr.list_versions(autopilot, firmware_version, frame, serial_id, include_peers)
    }
    
    
@app.post("/api/web/setup/versions/save")
async def save_param_version(req: SnapshotRequest):
    try:
        drone = shared_drone.vehicle
        std_json = drone.export_standard_params(
            connected=shared_drone.connected,
            version_tag=req.version,
            description=req.description
        )
        std_json["meta"]["autopilot"] = req.autopilot
        std_json["meta"]["firmware_version"] = req.firmware_version
        std_json["meta"]["vehicle_type"] = req.frame
        std_json["meta"]["serial_id"] = req.serial_id
        std_json["meta"]["telemetry_snapshot"] = {
            "is_connected": shared_drone.connected,
            "location": {
                "lat": getattr(drone, "current_lat", 0.0),
                "lon": getattr(drone, "current_lon", 0.0),
                "rel_alt": getattr(drone, "current_alt", 0.0),
                "terrain_msl": getattr(shared_drone, "current_terrain_alt", 0.0)
            },
            **shared_drone.latest_telemetry
        }
        return param_mgr.save_snapshot(std_json)
    except Exception as e:
        traceback.print_exc()
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": f"버전 저장 서버 오류: {str(e)}"}
        )

@app.post("/api/web/setup/versions/rollback")
async def rollback_param_version(req: RollbackRequest):
    drone = shared_drone.vehicle
    target_sid = req.source_serial_id.strip() or req.serial_id
    std_json = param_mgr.load_version(req.autopilot, req.firmware_version, req.frame, target_sid, req.version)

    is_cross_machine = (target_sid != req.serial_id)
    is_default_restore = (req.version == DEFAULT_VERSION_TAG or std_json.get("meta", {}).get("is_system_default", False))
    enforce_calib_lock = (is_cross_machine or is_default_restore) and (not req.allow_calib_override)

    raw_params = std_json.get("parameters", {})
    selected_set = set(req.selected_params) if req.selected_params is not None else None

    filtered_params = {}
    skipped_calib = []

    for k, v in raw_params.items():
        if selected_set is not None and k not in selected_set:
            continue
        if enforce_calib_lock and is_calib_protected(k):
            skipped_calib.append(k)
            continue
        filtered_params[k] = v

    filtered_json = {**std_json, "parameters": filtered_params}
    res = drone.apply_standard_params(shared_drone.connected, filtered_json)
    res["skipped_calib_count"] = len(skipped_calib)
    return res

class SafeRollbackRequest(BaseModel):
    autopilot: str
    firmware_version: str
    frame: str
    serial_id: str
    target_version: str = ""

@app.post("/api/web/setup/safe-rollback")
async def one_click_safe_rollback(req: SafeRollbackRequest):
    """[3순위] 캘리브레이션 보호값(INS_*, COMPASS_*, CAL_*, RC*)을 제외하고 직전 안전 버전으로 1클릭 복구"""
    drone = shared_drone.vehicle
    versions = param_mgr.list_versions(req.autopilot, req.firmware_version, req.frame, req.serial_id, include_peers=False)

    chosen_version = req.target_version.strip()
    if not chosen_version:
        user_vers = [v["version"] for v in versions if not v.get("is_system_default") and v.get("version") != DEFAULT_VERSION_TAG]
        chosen_version = user_vers[0] if user_vers else DEFAULT_VERSION_TAG

    std_json = param_mgr.load_version(req.autopilot, req.firmware_version, req.frame, req.serial_id, chosen_version)
    raw_params = std_json.get("parameters", {})

    filtered_params = {}
    skipped_calib = []
    for k, v in raw_params.items():
        if is_calib_protected(k):
            skipped_calib.append(k)
            continue
        filtered_params[k] = v

    filtered_json = {**std_json, "parameters": filtered_params}
    res = drone.apply_standard_params(shared_drone.connected, filtered_json)
    res["restored_version"] = chosen_version
    res["skipped_calib_count"] = len(skipped_calib)
    res["protected_sample"] = skipped_calib[:6]
    return res


@app.delete("/api/web/setup/versions")
async def delete_param_version(
    autopilot: str,
    firmware_version: str,
    frame: str,
    serial_id: str,
    version: str
):
    try:
        return param_mgr.delete_version(autopilot, firmware_version, frame, serial_id, version)
    except (FileNotFoundError, ValueError) as e:
        return {"status": "error", "message": str(e)}


@app.get("/api/web/setup/versions/diff")
async def get_param_diff(
    autopilot: str,
    firmware_version: str,
    frame: str,
    serial_id: str,
    version: str,
    source_serial_id: str = ""
):
    """현재 기체 파라미터와 선택한 버전(내 기체 또는 동일 기종 타 기체) 간의 Diff 분석"""
    drone = shared_drone.vehicle
    current_params = drone.params if (shared_drone.connected and drone.params) else drone.demo_params

    target_sid = source_serial_id.strip() or serial_id
    target_json = param_mgr.load_version(autopilot, firmware_version, frame, target_sid, version)
    target_params = {k: float(v["value"]) for k, v in target_json.get("parameters", {}).items()}

    is_cross_machine = (target_sid != serial_id)
    is_default_restore = (version == DEFAULT_VERSION_TAG or target_json.get("meta", {}).get("is_system_default", False))

    diffs = []
    all_keys = sorted(set(current_params.keys()) | set(target_params.keys()))

    for key in all_keys:
        curr_val = current_params.get(key)
        targ_val = target_params.get(key)
        protected = (is_cross_machine or is_default_restore) and is_calib_protected(key)

        if curr_val is not None and targ_val is None:
            diffs.append({"param_id": key, "status": "ADDED", "current": curr_val, "target": "-", "calib_protected": protected})
        elif curr_val is None and targ_val is not None:
            diffs.append({"param_id": key, "status": "REMOVED", "current": "-", "target": targ_val, "calib_protected": protected})
        elif round(float(curr_val), 4) != round(float(targ_val), 4):
            diffs.append({"param_id": key, "status": "MODIFIED", "current": curr_val, "target": targ_val, "calib_protected": protected})

    return {
        "version": version,
        "source_serial_id": target_sid,
        "is_cross_machine": is_cross_machine,
        "is_default_restore": is_default_restore,
        "meta": target_json.get("meta", {}),
        "diff_count": len(diffs),
        "diffs": diffs
    }
    

# ==========================================================
# [신규] 파라미터 파일 내보내기(Export) / 불러오기(Import)
# ==========================================================
from fastapi import UploadFile, File, Form
from fastapi.responses import Response

@app.get("/api/web/setup/export")
async def export_param_file(
    autopilot: str = "ardupilot",
    firmware_version: str = "v4.5.0",
    frame: str = "Quadcopter",
    serial_id: str = "",
    version: str = "",
    fmt: str = "param"
):
    """현재 기체 또는 특정 저장 버전을 .param / .params / .json 파일로 다운로드"""
    drone = shared_drone.vehicle
    resolved_sid = serial_id.strip() or getattr(drone, "serial_id", "SITL_DEFAULT")

    try:
        if version.strip():
            std_json = param_mgr.load_version(
                autopilot, firmware_version, frame, resolved_sid, version.strip()
            )
            params_dict = {k: float(v["value"]) for k, v in std_json.get("parameters", {}).items()}
            tag_name = version.strip()
        else:
            std_json = drone.export_standard_params(
                connected=shared_drone.connected,
                version_tag="current",
                description="Exported from SUNBEE GCS"
            )
            std_json["meta"]["autopilot"] = autopilot
            std_json["meta"]["firmware_version"] = firmware_version
            std_json["meta"]["vehicle_type"] = frame
            std_json["meta"]["serial_id"] = resolved_sid
            params_dict = {k: float(v["value"]) for k, v in std_json.get("parameters", {}).items()}
            tag_name = "current"
    except FileNotFoundError as e:
        return JSONResponse(
            status_code=404,
            content={"status": "error", "message": f"저장된 버전을 찾을 수 없습니다: {str(e)}"}
        )
    except Exception as e:
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": f"파라미터 내보내기 오류: {str(e)}"}
        )

    safe_frame = "".join(c for c in frame if c.isalnum() or c in "._-") or "drone"
    safe_sid = "".join(c for c in resolved_sid if c.isalnum() or c in "._-") or "unit"

    if fmt == "json":
        content = json.dumps(std_json, indent=2, ensure_ascii=False)
        filename = f"{autopilot}_{safe_frame}_{safe_sid}_{tag_name}.json"
        media_type = "application/json"
    elif fmt == "params":
        lines = ["# PX4 Parameters exported by SUNBEE GCS"]
        for k in sorted(params_dict.keys()):
            val = params_dict[k]
            p_type = 6 if float(val).is_integer() else 9
            val_str = str(int(val)) if p_type == 6 else f"{val:.6f}".rstrip('0').rstrip('.')
            lines.append(f"1\t1\t{k}\t{val_str}\t{p_type}")
        content = "\n".join(lines) + "\n"
        filename = f"{autopilot}_{safe_frame}_{safe_sid}_{tag_name}.params"
        media_type = "text/plain"
    else:
        lines = ["# ArduPilot Parameters exported by SUNBEE GCS"]
        for k in sorted(params_dict.keys()):
            val = params_dict[k]
            val_str = str(int(val)) if float(val).is_integer() else f"{val:.6f}".rstrip('0').rstrip('.')
            lines.append(f"{k},{val_str}")
        content = "\n".join(lines) + "\n"
        filename = f"{autopilot}_{safe_frame}_{safe_sid}_{tag_name}.param"
        media_type = "text/plain"

    return Response(
        content=content.encode("utf-8"),
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'}
    )


# ==========================================================
# [신규] 공식 펌웨어 바이너리(.apj / .px4) 다운로드 API
# ==========================================================
import urllib.request
import urllib.error

FW_CACHE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "firmware_cache")
os.makedirs(FW_CACHE_DIR, exist_ok=True)


def _build_firmware_download_info(stack: str, frame: str, board: str, version: str):
    """선택된 스택·기종·보드·버전에 맞는 공식 펌웨어 URL과 저장 파일명을 생성합니다."""
    stack_l = (stack or "ardupilot").strip().lower()
    frame_clean = (frame or "Copter").strip()
    board_clean = (board or "CubeOrangePlus").strip()
    ver_clean = (version or "4.5.7").strip().lstrip("v")

    if stack_l == "px4":
        px4_board_map = {
            "CubeOrangePlus": "cubepilot_cubeorangeplus_default",
            "CubeOrange":     "cubepilot_cubeorange_default",
            "CubeBlack":      "px4_fmu-v3_default",
            "Pixhawk6X":      "px4_fmu-v6x_default",
            "Pixhawk6C":      "px4_fmu-v6c_default",
            "Pixhawk4":       "px4_fmu-v5_default",
            "MatekH743":      "matek_h743-slim_default",
        }
        px4_target = px4_board_map.get(board_clean, board_clean.lower())
        tag = f"v{ver_clean}" if "dev" not in ver_clean else "main"
        filename = f"{px4_target}_{ver_clean}.px4"
        url = f"https://github.com/PX4/PX4-Autopilot/releases/download/{tag}/{filename}"
        return url, filename

    ardu_vehicle_map = {
        "Copter":    ("Copter", "arducopter.apj"),
        "QuadPlane": ("Plane",  "arduplane.apj"),
        "Plane":     ("Plane",  "arduplane.apj"),
        "Rover":     ("Rover",  "ardurover.apj"),
        "Heli":      ("Copter", "arducopter-heli.apj"),
        "Sub":       ("Sub",    "ardusub.apj"),
    }
    veh_dir, bin_name = ardu_vehicle_map.get(frame_clean, ("Copter", "arducopter.apj"))

    if "dev" in ver_clean:
        rel_folder = "latest"
    elif "beta" in ver_clean or "rc" in ver_clean:
        rel_folder = "beta"
    else:
        rel_folder = f"stable-{ver_clean}"

    url = f"https://firmware.ardupilot.org/{veh_dir}/{rel_folder}/{board_clean}/{bin_name}"
    out_filename = f"{bin_name.replace('.apj', '')}_{board_clean}_v{ver_clean}.apj"
    return url, out_filename


@app.get("/api/web/setup/firmware/download")
async def download_official_firmware(
    stack: str = "ardupilot",
    frame: str = "Copter",
    board: str = "CubeOrangePlus",
    version: str = "4.5.7"
):
    """ArduPilot/PX4 공식 서버에서 펌웨어 바이너리를 내려받아 브라우저로 전송"""
    url, out_filename = _build_firmware_download_info(stack, frame, board, version)
    cached_path = os.path.join(FW_CACHE_DIR, out_filename)

    if not os.path.exists(cached_path) or os.path.getsize(cached_path) == 0:
        print(f"⬇️ 공식 펌웨어 다운로드 시도: {url}")
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "Mozilla/5.0 (SUNBEE-GCS-FirmwareManager)"}
            )
            with urllib.request.urlopen(req, timeout=25) as resp:
                fw_bytes = resp.read()
                if not fw_bytes:
                    raise ValueError("빈 응답 데이터가 수신되었습니다.")
                with open(cached_path, "wb") as f:
                    f.write(fw_bytes)
            print(f"✅ 펌웨어 캐시 저장 완료: {cached_path} ({len(fw_bytes)} bytes)")
        except urllib.error.HTTPError as e:
            return JSONResponse(
                status_code=404,
                content={
                    "status": "error",
                    "message": f"공식 서버에서 해당 보드/버전 파일을 찾을 수 없습니다 (HTTP {e.code})",
                    "url": url
                }
            )
        except Exception as e:
            return JSONResponse(
                status_code=500,
                content={
                    "status": "error",
                    "message": f"펌웨어 다운로드 중 네트워크 오류 발생: {str(e)}",
                    "url": url
                }
            )
    import shutil
    shutil.copy2(cached_path, os.path.join(FRONTEND_DOWNLOAD_DIR, out_filename))        

    return FileResponse(
        path=cached_path,
        filename=out_filename,
        media_type="application/octet-stream"
    )

_BASE_DIR = os.path.dirname(os.path.abspath(__file__))
FRONTEND_DOWNLOAD_DIR = os.path.join(os.path.dirname(_BASE_DIR), "frontend", "download")
os.makedirs(FRONTEND_DOWNLOAD_DIR, exist_ok=True)


@app.get("/api/web/setup/firmware/local-files")
async def list_local_firmware_files():
    """frontend/download 및 backend/firmware_cache 폴더의 펌웨어 파일 목록 반환"""
    found = {}
    for folder in [FRONTEND_DOWNLOAD_DIR, FW_CACHE_DIR]:
        if not os.path.exists(folder):
            continue
        for fname in os.listdir(folder):
            if fname.lower().endswith((".apj", ".px4", ".bin", ".hex")):
                fpath = os.path.join(folder, fname)
                if os.path.isfile(fpath):
                    found[fname] = {
                        "filename": fname,
                        "size_kb": round(os.path.getsize(fpath) / 1024, 1),
                        "mtime": os.path.getmtime(fpath)
                    }

    sorted_files = sorted(found.values(), key=lambda x: x["mtime"], reverse=True)
    return {"files": sorted_files}


# ==========================================================
# [신규] USB 부트로더 펌웨어 설치(Flashing) API
# ==========================================================
import sys
import time
import glob

OFFICIAL_UPLOADER_URLS = [
    "https://raw.githubusercontent.com/ArduPilot/ardupilot/master/Tools/scripts/uploader.py",
    "https://raw.githubusercontent.com/PX4/PX4-Bootloader/master/Tools/px_uploader.py",
]


def _find_ardupilot_uploader_script() -> Optional[str]:
    """로컬 tools/uploader.py 또는 site-packages를 탐색하고, 없으면 ArduPilot 공식 uploader.py를 자동 확보합니다."""
    tools_dir = os.path.join(_BASE_DIR, "tools")
    local_uploader = os.path.join(tools_dir, "uploader.py")

    candidates = [
        local_uploader,
        os.path.join(_BASE_DIR, "uploader.py"),
    ]
    for sp in sys.path:
        if sp and os.path.isdir(sp):
            candidates.append(os.path.join(sp, "pymavlink", "tools", "uploader.py"))

    for path in candidates:
        if os.path.isfile(path) and os.path.getsize(path) > 1024:
            return path

    os.makedirs(tools_dir, exist_ok=True)
    for url in OFFICIAL_UPLOADER_URLS:
        try:
            print(f"⬇️ 공식 부트로더 업로더 스크립트 다운로드: {url}")
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (SUNBEE-GCS)"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                code_bytes = resp.read()
                if code_bytes and b"uploader" in code_bytes.lower():
                    with open(local_uploader, "wb") as f:
                        f.write(code_bytes)
                    print(f"✅ uploader.py 확보 완료: {local_uploader}")
                    return local_uploader
        except Exception as e:
            print(f"⚠️ 업로더 다운로드 실패 ({url}): {e}")

    return None

@app.post("/api/web/setup/firmware/flash")
async def flash_firmware_to_fc(
    stack: str = Form("ardupilot"),
    frame: str = Form("Copter"),
    board: str = Form("CubeOrangePlus"),
    version: str = Form("4.5.7"),
    port: str = Form("AUTO"),
    local_filename: str = Form(""),
    file: Optional[UploadFile] = File(None)
):
    """부트로더 플래싱(Erase -> Program -> Verify) 진행률과 로그를 실시간 NDJSON으로 스트리밍"""
    target_fw_path = None
    display_name = ""

    if file is not None and file.filename:
        safe_name = os.path.basename(file.filename)
        target_fw_path = os.path.join(FW_CACHE_DIR, f"upload_{safe_name}")
        content = await file.read()
        if not content:
            return JSONResponse(status_code=400, content={"status": "error", "message": "업로드된 펌웨어 파일이 비어 있습니다."})
        with open(target_fw_path, "wb") as f:
            f.write(content)
        display_name = safe_name
    elif local_filename.strip():
        safe_local = os.path.basename(local_filename.strip())
        for folder in [FRONTEND_DOWNLOAD_DIR, FW_CACHE_DIR]:
            cand = os.path.join(folder, safe_local)
            if os.path.isfile(cand):
                target_fw_path = cand
                display_name = safe_local
                break
        if not target_fw_path:
            return JSONResponse(status_code=404, content={"status": "error", "message": f"선택한 로컬 파일을 찾을 수 없습니다: {safe_local}"})
    else:
        return JSONResponse(
            status_code=400,
            content={"status": "error", "message": "설치할 펌웨어 파일이 선택되지 않았습니다. 먼저 다운로드 후 목록에서 선택해 주세요."}
        )

    uploader_script = _find_ardupilot_uploader_script()
    if not uploader_script:
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": "부트로더 업로더(uploader.py)를 찾을 수 없습니다."}
        )

    async def event_stream():
        def emit(payload: dict) -> str:
            return json.dumps(payload, ensure_ascii=False) + "\n"

        try:
            yield emit({"type": "progress", "pct": 5, "stage": "부트로더 준비", "log": f"대상 파일 확인 완료: {display_name}"})

            if getattr(shared_drone, "connected", False):
                yield emit({"type": "progress", "pct": 8, "stage": "FC 부트로더 전환", "log": "기존 MAVLink 연결 해제 및 부트로더 리부팅 요청 중..."})
                try:
                    vehicle = getattr(shared_drone, "vehicle", None)
                    mav_conn = getattr(vehicle, "conn", None) or getattr(vehicle, "master", None)
                    if mav_conn is not None and hasattr(mav_conn, "mav"):
                        mav_conn.mav.command_long_send(
                            mav_conn.target_system,
                            mav_conn.target_component,
                            246, 0, 3, 0, 0, 0, 0, 0, 0
                        )
                        await asyncio.sleep(0.4)
                except Exception:
                    pass
                shared_drone.stop()
                await asyncio.sleep(0.8)

            cmd = [sys.executable, "-u", uploader_script]
            if port and port.upper() != "AUTO":
                cmd.extend(["--port", port])
            cmd.append(target_fw_path)

            yield emit({"type": "progress", "pct": 10, "stage": "부트로더 대기", "log": "USB 부트로더 응답 대기 중... (미응답 시 USB 케이블 재연결)"})

            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT
            )

            buf = b""
            last_pct = 10
            last_log_pct = -1

            while True:
                chunk = await proc.stdout.read(64)
                if not chunk:
                    break
                buf += chunk

                while b"\r" in buf or b"\n" in buf:
                    idx_r = buf.find(b"\r")
                    idx_n = buf.find(b"\n")
                    split_idx = min(i for i in (idx_r, idx_n) if i != -1)

                    raw_line = buf[:split_idx].decode("utf-8", errors="ignore").strip()
                    buf = buf[split_idx + 1:]

                    if not raw_line:
                        continue

                    m = re.search(r"(Erase|Program|Verify)\s*:\s*\[.*?\]\s*([\d.]+)%", raw_line, re.IGNORECASE)
                    if m:
                        phase = m.group(1).capitalize()
                        sub_pct = float(m.group(2))

                        if phase == "Erase":
                            overall = int(10 + (sub_pct * 0.25))
                            stage_label = f"1/3 플래시 삭제 (Erase {sub_pct:.0f}%)"
                        elif phase == "Program":
                            overall = int(35 + (sub_pct * 0.50))
                            stage_label = f"2/3 펌웨어 기록 (Program {sub_pct:.0f}%)"
                        else:
                            overall = int(85 + (sub_pct * 0.13))
                            stage_label = f"3/3 무결성 검증 (Verify {sub_pct:.0f}%)"

                        overall = max(last_pct, min(98, overall))
                        last_pct = overall

                        should_log = (int(sub_pct) // 10 != last_log_pct) or (sub_pct >= 99.9)
                        if should_log:
                            last_log_pct = int(sub_pct) // 10
                            yield emit({"type": "progress", "pct": overall, "stage": stage_label, "log": raw_line})
                        else:
                            yield emit({"type": "progress", "pct": overall, "stage": stage_label})
                    else:
                        if "Rebooting" in raw_line:
                            last_pct = 99
                            yield emit({"type": "progress", "pct": 99, "stage": "FC 재부팅 중...", "log": raw_line})
                        else:
                            yield emit({"type": "progress", "pct": last_pct, "stage": "부트로더 통신 중", "log": raw_line})

            rc = await proc.wait()
            if rc == 0:
                yield emit({
                    "type": "done",
                    "status": "success",
                    "pct": 100,
                    "message": f"[{display_name}] 펌웨어 설치 및 검증 완료! FC 재부팅 후 새 COM 포트로 연결해 주세요."
                })
            else:
                yield emit({
                    "type": "done",
                    "status": "error",
                    "pct": 0,
                    "message": f"부트로더 플래싱 오류 (종료 코드 {rc}). USB 케이블을 분리 후 다시 연결해 주세요."
                })

        except Exception as e:
            traceback.print_exc()
            yield emit({"type": "done", "status": "error", "pct": 0, "message": f"스트리밍 서버 오류: {str(e)}"})

    return StreamingResponse(event_stream(), media_type="application/x-ndjson")



@app.post("/api/web/setup/import")
async def import_param_file(
    file: UploadFile = File(...),
    autopilot: str = Form("ardupilot"),
    firmware_version: str = Form("v4.5.0"),
    frame: str = Form("Quadcopter"),
    serial_id: str = Form(""),
    apply_to_drone: bool = Form(True),
    save_as_version: str = Form("")
):
    """로컬 .param / .params / .json 파일을 업로드해 파싱 후 기체 적용 및(또는) 기체별 버전 저장"""
    raw_bytes = await file.read()
    text = raw_bytes.decode("utf-8", errors="ignore")
    filename = (file.filename or "").lower()

    parsed_params = {}

    try:
        if filename.endswith(".json"):
            data = json.loads(text)
            if "parameters" in data and isinstance(data["parameters"], dict):
                for k, v in data["parameters"].items():
                    parsed_params[k] = float(v["value"]) if isinstance(v, dict) else float(v)
            else:
                for k, v in data.items():
                    parsed_params[k] = float(v)
        else:
            for line in text.splitlines():
                line = line.strip()
                if not line or line.startswith("#") or line.startswith("//"):
                    continue

                if "," in line:
                    parts = [p.strip() for p in line.split(",")]
                    if len(parts) >= 2:
                        try:
                            parsed_params[parts[0]] = float(parts[1])
                        except ValueError:
                            continue
                else:
                    parts = line.split()
                    if len(parts) >= 4 and parts[0].isdigit() and parts[1].isdigit():
                        try:
                            parsed_params[parts[2]] = float(parts[3])
                        except ValueError:
                            continue
                    elif len(parts) >= 2:
                        try:
                            parsed_params[parts[0]] = float(parts[1])
                        except ValueError:
                            continue
    except Exception as e:
        return JSONResponse(
            status_code=400,
            content={"status": "error", "message": f"파일 파싱 중 오류가 발생했습니다: {str(e)}"}
        )

    if not parsed_params:
        return {"status": "error", "message": "유효한 파라미터 데이터를 파일에서 찾지 못했습니다."}

    drone = shared_drone.vehicle
    resolved_sid = serial_id.strip() or getattr(drone, "serial_id", "SITL_DEFAULT")

    std_json = {
        "meta": {
            "autopilot": autopilot,
            "firmware_version": firmware_version,
            "vehicle_type": frame,
            "serial_id": resolved_sid,
            "version": save_as_version.strip() or f"import_{datetime.now().strftime('%Y%m%d_%H%M')}",
            "description": f"Imported from {file.filename}",
            "created_at": datetime.now().isoformat()
        },
        "parameters": {
            k: {
                "value": v,
                "type": "INT32" if float(v).is_integer() else "FLOAT"
            }
            for k, v in parsed_params.items()
        }
    }

    applied_count = 0
    if apply_to_drone:
        res = drone.apply_standard_params(shared_drone.connected, std_json)
        applied_count = res.get("applied_count", len(parsed_params))

    saved_version = None
    if save_as_version.strip():
        save_res = param_mgr.save_snapshot(std_json)
        saved_version = save_res.get("version")

    return {
        "status": "success",
        "serial_id": resolved_sid,
        "parsed_count": len(parsed_params),
        "applied_count": applied_count,
        "saved_version": saved_version
    }


class ConnectReq(BaseModel):
    port: str
    baud: int = 57600

@app.get("/api/web/connection/ports")
async def api_get_ports():
    """현재 PC에 연결된 COM 포트 목록 및 연결 상태 반환"""
    return shared_drone.get_available_ports()

@app.post("/api/web/connection/connect")
async def api_connect_fc(req: ConnectReq):
    """선택한 COM 포트(또는 UDP)와 보드레이트로 FC 연결 시작"""
    return shared_drone.connect_fc(req.port, req.baud)

@app.post("/api/web/connection/disconnect")
async def api_disconnect_fc():
    """FC 연결 해제"""
    shared_drone.stop()
    return {"status": "disconnected"}

app.include_router(web_router)
backend_dir = os.path.dirname(os.path.abspath(__file__))
project_root = os.path.dirname(backend_dir)
frontend_dir = os.path.join(project_root, "frontend")
app.mount("/static", StaticFiles(directory=frontend_dir), name="static")

async def mock_ai_risk_task():
    while True:
        risk_data = {
            "fire": random.randint(0, 15),
            "smoke": random.randint(5, 25),
            "person": random.randint(60, 95),
            "hotspot": random.randint(20, 40)
        }
        message = json.dumps({"type": "AI_RISK", "data": risk_data})
        
        for ws in (main_active_websockets + car_active_websockets):
            try:
                await ws.send_text(message)
            except Exception:
                pass
        await asyncio.sleep(1)

# ==========================================
# [신규] 고도화된 라즈베리파이 AI 이벤트 수신 모델
# ==========================================
class PersonCoordinate(BaseModel):
    box_2d: Optional[List[int]] = None
    center: Optional[List[int]] = None
    confidence: float

class AIEvent(BaseModel):
    event_type: str
    detected_count: int
    highest_confidence: float
    people_coordinates: List[PersonCoordinate] = []
    message: str
    telemetry: Optional[Dict[str, Any]] = None

@app.post("/api/ai_event")
async def receive_ai_event(event: AIEvent):
    time_str = datetime.now().strftime("%H:%M:%S")
    print(f"🚨 [{time_str}] AI 알림 수신: {event.message} (감지 수: {event.detected_count}명)")
    
    msg = json.dumps({
        "type": "AI_EVENT",
        "data": {
            "type": event.event_type,
            "msg": event.message,
            "conf": event.highest_confidence,
            "count": event.detected_count,
            "coordinates": [c.dict() for c in event.people_coordinates],
            "time": time_str
        }
    })
    
    for ws in (main_active_websockets + car_active_websockets):
        try:
            await ws.send_text(msg)
        except Exception:
            pass
            
    return {"status": "success", "received_msg": event.message}

# ==========================================
# [HTTP 라우팅 & 웹소켓 처리]
# ==========================================
@app.get("/")
async def get_main_index(request: Request):
    client_ip = request.client.host if request.client else "127.0.0.1"
    print(f"👀 접속 감지 - 접속 IP: {client_ip}")

    if client_ip in ["127.0.0.1", "localhost", HOST_IP]:
        return FileResponse(os.path.join(frontend_dir, "index-sim.html"), headers={"Cache-Control": "no-cache"})
    else:
        return RedirectResponse(url="/car")

@app.get("/car")
async def get_car_index():
    return FileResponse(os.path.join(frontend_dir, "car.html"), headers={"Cache-Control": "no-cache"})

@app.get("/index.html")
async def get_launcher_html():
    return FileResponse(os.path.join(frontend_dir, "index.html"), headers={"Cache-Control": "no-cache"})

@app.get("/index-sim.html")
async def get_simulator_html():
    return FileResponse(os.path.join(frontend_dir, "index-sim.html"), headers={"Cache-Control": "no-cache"})

@app.get("/api/weather")
async def get_weather(lat: float = 37.5665, lon: float = 126.9780, icao: str | None = None):
    return await weather_mgr.get_current(lat, lon, icao=icao)

class ChatManager:
    def __init__(self):
        self.active_connections: List[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def broadcast(self, message: str):
        for connection in self.active_connections:
            try:
                await connection.send_text(message)
            except:
                pass

chat_manager = ChatManager()

@app.websocket("/ws/chat")
async def websocket_chat_endpoint(websocket: WebSocket):
    await chat_manager.connect(websocket)
    try:
        while True:
            data = await websocket.receive_text()
            await chat_manager.broadcast(data)
    except Exception:
        chat_manager.disconnect(websocket)

async def handle_drone_command(command: str):
    global last_gps_cache
    if command.startswith("CONNECT:"):
        last_gps_cache = None
        ip_val = command.split("CONNECT:")[1]
        shared_drone.set_connection_string(ip_val)
        if not shared_drone.running:
            shared_drone.start()
        if getattr(shared_video, 'pipeline', None) is None and not shared_video.mobile_running:
            shared_video.start()
    elif command == "DISCONNECT":
        last_gps_cache = None
        shared_drone.stop()
        shared_video.stop()
    elif command.startswith("VIDEO_MOBILE:"):
        stream_url = command.split("VIDEO_MOBILE:")[1]
        shared_video.start_mobile_ai(stream_url)
    elif command == "VIDEO_RPI":
        shared_video.start()
    elif command in ["ARM", "DISARM", "EMERGENCY_KILL", "GUIDED", "TAKEOFF", "LAND", "BRAKE", "RTH", "RTL", "MISSION_START"] or command.startswith("RC_") or command.startswith("FLY_TO:") or command.startswith("MISSION:") or command.startswith("JOY_MOVE:"):
        shared_drone.send_command(command)    

@app.websocket("/ws/drone")
async def main_websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    main_active_websockets.append(websocket)
    try:
        while True:
            command = await websocket.receive_text()
            await handle_drone_command(command)
    except WebSocketDisconnect:
        main_active_websockets.remove(websocket)
        if not main_active_websockets and not car_active_websockets:
            shared_drone.stop()
            shared_video.stop()

@app.websocket("/ws/car/drone")
async def car_websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    car_active_websockets.append(websocket)
    try:
        while True:
            command = await websocket.receive_text()
            await handle_drone_command(command)
    except WebSocketDisconnect:
        car_active_websockets.remove(websocket)
        if not main_active_websockets and not car_active_websockets:
            shared_drone.stop()
            shared_video.stop()


# ==========================================
# [웹 경량 sitl]
# ==========================================
@app.post("/api/web/sitl/upload-mission")
async def api_sitl_upload_mission(payload: Dict[str, Any]):
    waypoints = payload.get("waypoints", [])
    shared_drone.virtual_sitl.load_mission(waypoints)
    return {"status": "ok", "count": len(waypoints)}


# ==========================================
# [개선] DB 기반 비행 로그 녹화 · 조회 · 리플레이 API
# ==========================================
LOGS_DIR = "logs"
active_log_session_id: Optional[str] = None
active_log_start_ts: float = 0.0

class LogRecordStartReq(BaseModel):
    academy: str = "기본비행장"
    line: str = "#1라인"
    student_name: str = "미입력"
    phone_last4: str = "0000"
    custom_filename: str = ""
    align_lat: float = 0.0
    align_lon: float = 0.0
    align_alt: float = 0.0
    align_heading: float = 0.0

@app.post("/api/logs/record/start")
def start_flight_log(req: LogRecordStartReq):
    global active_log_session_id, active_log_start_ts
    now = datetime.now()
    log_id = f"LOG_{now.strftime('%Y%m%d_%H%M%S')}"
    raw_name = os.path.basename(req.custom_filename.strip()) if req.custom_filename.strip() else f"flight_{now.strftime('%Y%m%d_%H%M%S')}.json"
    filename = os.path.splitext(raw_name)[0] + ".json"

    active_log_session_id = log_id
    active_log_start_ts = time.time()

    meta = insert_log_start({
        "log_id": log_id,
        "filename": filename,
        "academy": req.academy,
        "line": req.line,
        "student_name": req.student_name,
        "phone_last4": req.phone_last4,
        "align_lat": req.align_lat,
        "align_lon": req.align_lon,
        "align_alt": req.align_alt,
        "align_heading": req.align_heading,
        "start_time": now.strftime("%Y-%m-%d %H:%M:%S")
    })
    return {"status": "recording", "meta": meta}

@app.post("/api/logs/record/cancel")
def cancel_flight_log():
    global active_log_session_id, active_log_start_ts
    active_log_session_id = None
    active_log_start_ts = 0.0

    from flight_log_db import discard_unfinished_recordings
    deleted = discard_unfinished_recordings()
    return {"status": "cancelled", "deleted": deleted}

@app.get("/api/logs/list")
def list_flight_logs(academy: str = "", line: str = "", keyword: str = ""):
    records = [r for r in query_flight_logs(academy=academy, line=line, keyword=keyword) if str(r.get("filename", "")).endswith(".json")]
    return {"logs": records}


class LogRecordStopReq(BaseModel):
    academy: str = ""
    line: str = ""
    student_name: str = ""
    phone_last4: str = ""
    filename: str = ""

@app.post("/api/logs/record/stop")
def stop_flight_log(req: Optional[LogRecordStopReq] = None):
    global active_log_session_id, active_log_start_ts
    res = {}
    try:
        res = shared_drone.stop_flight_log() or {}
    except Exception:
        pass

    now = datetime.now()
    now_str = now.strftime("%Y-%m-%d %H:%M:%S")
    duration_sec = max(1, int(round(time.time() - active_log_start_ts))) if active_log_start_ts > 0 else 1

    # 테스트 모드 등 start 세션 없이 종료된 경우에도 신규 레코드 생성 후 완료 처리
    if not active_log_session_id:
        active_log_session_id = f"LOG_{now.strftime('%Y%m%d_%H%M%S')}"
        init_name = (req.student_name.strip() if req and req.student_name else "연동비행")
        init_phone = (req.phone_last4.strip() if req and req.phone_last4 else "0000")
        init_file = os.path.basename(req.filename.strip()) if (req and req.filename and req.filename.strip()) else f"flight_{now.strftime('%Y%m%d_%H%M%S')}.json"
        insert_log_start({
            "log_id": active_log_session_id,
            "filename": init_file,
            "academy": (req.academy.strip() if req and req.academy else "기본비행장"),
            "line": (req.line.strip() if req and req.line else "#1라인"),
            "student_name": init_name,
            "phone_last4": init_phone,
            "start_time": now_str
        })

    # 사용자가 종료 모달에서 파일명을 수정한 경우 디스크 파일명도 동기화
    req_filename = os.path.basename(req.filename.strip()) if (req and req.filename and req.filename.strip()) else ""
    raw_filepath = res.get("filepath", "")
    if raw_filepath and os.path.isfile(raw_filepath) and req_filename:
        target_path = os.path.join(os.path.dirname(raw_filepath), req_filename)
        if raw_filepath != target_path:
            try:
                os.replace(raw_filepath, target_path)
            except OSError:
                req_filename = os.path.basename(raw_filepath)

    updated_meta = update_log_stop(
        log_id=active_log_session_id,
        end_time=now_str,
        duration_sec=duration_sec,
        student_name=(req.student_name if req else ""),
        phone_last4=(req.phone_last4 if req else ""),
        filename=req_filename
    )

    active_log_session_id = None
    active_log_start_ts = 0.0
    return {"status": "stopped", "meta": updated_meta, **res}



def _find_flight_log_json_path(filename: str) -> str | None:
    safe_name = os.path.basename(filename)
    base_dir = os.path.dirname(os.path.abspath(__file__))
    project_root = os.path.dirname(base_dir)

    # 1순위: 자주 쓰이는 경로 즉시 확인
    quick_paths = [
        os.path.join(base_dir, "logs", safe_name),
        os.path.join(project_root, "logs", safe_name),
        os.path.join(base_dir, "logs", "files", safe_name),
        os.path.join(project_root, "logs", "files", safe_name),
    ]
    for p in quick_paths:
        if os.path.isfile(p):
            return p

    # 2순위: 프로젝트 폴더 하위에서 파일명으로 자동 탐색
    for root, _, files in os.walk(project_root):
        if safe_name in files:
            return os.path.join(root, safe_name)

    return None

@app.get("/api/logs/download/{filename}")
async def download_flight_log_file(filename: str):
    file_path = _find_flight_log_json_path(filename)
    if not file_path:
        raise HTTPException(status_code=404, detail=f"로그 파일을 찾을 수 없습니다: {filename}")
    return FileResponse(
        path=file_path,
        media_type="application/json",
        filename=os.path.basename(file_path)
    )


# 5) 저장된 로그 리플레이 시작 / 중지 (2단계에서 virtual_sitl과 연결)
@app.post("/api/logs/replay/start")
async def start_flight_log_replay(filename: str, speed: float = 1.0):
    file_path = _find_flight_log_json_path(filename)
    if not file_path:
        raise HTTPException(status_code=404, detail=f"리플레이 파일 없음: {filename}")
    with open(file_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    frames = data if isinstance(data, list) else data.get("frames", [])
    return JSONResponse({"status": "ok", "filename": filename, "speed": speed, "frames": frames})

@app.post("/api/logs/replay/stop")
def stop_log_replay():
    shared_drone.virtual_sitl.stop_replay()
    return {"status": "stopped"}

class SaveSimLogReq(BaseModel):
    log_id: str
    filename: str
    academy: str = ""
    line: str = ""
    student_name: str = ""
    phone_last4: str = ""
    flight_mode: str = "SIM_MANUAL"
    final_score: int = 100
    duration_sec: int = 0
    base_alt: float = 4.0
    tri_dir: str = "CW"
    frames: list = []

@app.post("/api/logs/record/save-sim")
def save_simulated_flight_log(req: SaveSimLogReq):
    from datetime import timedelta
    os.makedirs(LOGS_DIR, exist_ok=True)
    base_name = os.path.splitext(os.path.basename(req.filename))[0] + ".json"
    filepath = os.path.join(LOGS_DIR, base_name)

    resolved_mode = (req.flight_mode or "").strip() or (
        "SIM_MANUAL" if base_name.lower().startswith("sim_manual_") else "LIVE_LINK"
    )

    payload = {
        "log_id": req.log_id,
        "academy": req.academy,
        "line": req.line,
        "student_name": req.student_name,
        "phone_last4": req.phone_last4,
        "flight_mode": resolved_mode,
        "final_score": req.final_score,
        "duration_sec": req.duration_sec,
        "base_alt": req.base_alt,
        "tri_dir": req.tri_dir,
        "frame_count": len(req.frames),
        "frames": req.frames
    }

    with open(filepath, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))

    end_dt = datetime.now()
    start_dt = end_dt - timedelta(seconds=max(0, int(req.duration_sec or 0)))
    start_str = start_dt.strftime("%Y-%m-%d %H:%M:%S")
    end_str = end_dt.strftime("%Y-%m-%d %H:%M:%S")

    insert_log_start({
        "log_id": req.log_id,
        "filename": base_name,
        "academy": req.academy,
        "line": req.line,
        "student_name": req.student_name,
        "phone_last4": req.phone_last4,
        "flight_mode": resolved_mode,
        "align_lat": 0.0,
        "align_lon": 0.0,
        "align_alt": 0.0,
        "align_heading": 0.0,
        "start_time": start_str
    })
    updated_meta = update_log_stop(
        log_id=req.log_id,
        end_time=end_str,
        duration_sec=req.duration_sec,
        student_name=req.student_name,
        phone_last4=req.phone_last4,
        filename=base_name,
        flight_mode=resolved_mode
    )
    return {"status": "saved", "filename": base_name, "meta": updated_meta}

import sqlite3
import hashlib

USER_DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "gcs_users.db")
ACTIVE_USER_SESSIONS: Dict[str, Dict[str, Any]] = {}

def _hash_pw(raw_pw: str) -> str:
    return hashlib.sha256(raw_pw.strip().encode("utf-8")).hexdigest()

def _init_user_db():
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with sqlite3.connect(USER_DB_PATH) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS gcs_members (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                role TEXT NOT NULL,
                name TEXT NOT NULL,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                phone TEXT NOT NULL,
                airfield TEXT DEFAULT 'NONE',
                created_at TEXT NOT NULL
            )
        """)
        # 기본 관리자 계정(정순환) 자동 등록 및 최신화
        conn.execute("""
            INSERT INTO gcs_members (role, name, email, password_hash, phone, airfield, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(email) DO UPDATE SET
                role = excluded.role,
                name = excluded.name,
                password_hash = excluded.password_hash,
                phone = excluded.phone
        """, ("ADMIN", "정순환", "sfjun@naver.com", _hash_pw("12563"), "010-2365-2750", "ALL", now_str))
        conn.commit()

_init_user_db()

class MemberRegisterReq(BaseModel):
    role: str = "USER"
    name: str
    email: str
    password: str
    phone: str
    airfield: str = "NONE"

class MemberLoginReq(BaseModel):
    identifier: str
    password: str

class MemberResetPwReq(BaseModel):
    name: str
    email: str
    phone: str
    new_password: str

class AdminMemberUpsertReq(BaseModel):
    member_id: Optional[int] = None
    role: str = "USER"
    name: str
    email: str
    password: str = ""
    phone: str
    airfield: str = "NONE"

@app.post("/api/auth/register")
def register_member(req: MemberRegisterReq):
    role = "INSTRUCTOR" if req.role.strip().upper() == "INSTRUCTOR" else "USER"
    name = req.name.strip()
    email = req.email.strip().lower()
    phone = req.phone.strip()
    pw = req.password.strip()
    airfield = (req.airfield or "NONE").strip()

    if not name or not email or not pw or not phone:
        raise HTTPException(status_code=400, detail="이름, 이메일, 비밀번호, 전화번호를 모두 입력해 주세요.")

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    try:
        with sqlite3.connect(USER_DB_PATH) as conn:
            conn.execute("""
                INSERT INTO gcs_members (role, name, email, password_hash, phone, airfield, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            """, (role, name, email, _hash_pw(pw), phone, airfield, now_str))
            conn.commit()
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail="이미 등록된 이메일입니다.")
    return {"status": "ok"}

@app.post("/api/auth/login")
def login_member(req: MemberLoginReq):
    ident = req.identifier.strip()
    pw = req.password.strip()
    if not ident or not pw:
        raise HTTPException(status_code=400, detail="계정 정보와 비밀번호를 입력해 주세요.")

    # 백업용 admin / 1234 마스터 접속
    if ident.lower() in ("admin", "관리자") and secrets.compare_digest(pw, ADMIN_PASSWORD):
        token = secrets.token_urlsafe(32)
        ACTIVE_ADMIN_TOKENS.add(token)
        user_info = {"id": 0, "role": "ADMIN", "name": "관리자", "email": "admin", "phone": "", "airfield": "ALL"}
        ACTIVE_USER_SESSIONS[token] = user_info
        return {"status": "ok", "token": token, "user": user_info}

    pw_hash = _hash_pw(pw)
    ident_digits = re.sub(r"[^0-9]", "", ident)
    with sqlite3.connect(USER_DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute("""
            SELECT * FROM gcs_members
            WHERE password_hash = ?
              AND (LOWER(email) = LOWER(?) OR name = ? OR REPLACE(phone, '-', '') = ?)
        """, (pw_hash, ident, ident, ident_digits or ident)).fetchall()

    if not rows:
        raise HTTPException(status_code=401, detail="일치하는 회원 정보가 없거나 비밀번호가 틀렸습니다.")

    member = dict(rows[0])
    token = secrets.token_urlsafe(32)
    if member["role"] == "ADMIN":
        ACTIVE_ADMIN_TOKENS.add(token)
    user_info = {
        "id": member["id"],
        "role": member["role"],
        "name": member["name"],
        "email": member["email"],
        "phone": member["phone"],
        "airfield": member["airfield"]
    }
    ACTIVE_USER_SESSIONS[token] = user_info
    return {"status": "ok", "token": token, "user": user_info}

@app.post("/api/auth/reset-password")
def reset_member_password(req: MemberResetPwReq):
    name = req.name.strip()
    email = req.email.strip().lower()
    phone_digits = re.sub(r"[^0-9]", "", req.phone.strip())
    new_pw = req.new_password.strip()

    if not name or not email or not phone_digits or not new_pw:
        raise HTTPException(status_code=400, detail="이름, 이메일, 전화번호, 새 비밀번호를 모두 입력해 주세요.")

    with sqlite3.connect(USER_DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        row = conn.execute("""
            SELECT id FROM gcs_members
            WHERE name = ? AND LOWER(email) = ? AND REPLACE(phone, '-', '') = ?
        """, (name, email, phone_digits)).fetchone()

        if not row:
            raise HTTPException(status_code=404, detail="이름, 이메일, 전화번호가 모두 일치하는 회원이 없습니다.")

        conn.execute("UPDATE gcs_members SET password_hash = ? WHERE id = ?", (_hash_pw(new_pw), row["id"]))
        conn.commit()
    return {"status": "ok"}

@app.post("/api/auth/logout")
def logout_member(x_admin_token: str = Header(default="")):
    ACTIVE_ADMIN_TOKENS.discard(x_admin_token)
    ACTIVE_USER_SESSIONS.pop(x_admin_token, None)
    return {"status": "ok"}

@app.get("/api/auth/me")
def get_current_member(x_admin_token: str = Header(default="")):
    user = ACTIVE_USER_SESSIONS.get(x_admin_token)
    if not user:
        return {"logged_in": False, "user": None}
    return {"logged_in": True, "user": user}

@app.get("/api/admin/users")
def list_gcs_members(role: str = ""):
    with sqlite3.connect(USER_DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        if role and role != "ALL":
            rows = conn.execute(
                "SELECT id, role, name, email, phone, airfield, created_at FROM gcs_members WHERE role = ? ORDER BY id DESC",
                (role.upper(),)
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT id, role, name, email, phone, airfield, created_at FROM gcs_members ORDER BY id DESC"
            ).fetchall()
        return {"users": [dict(r) for r in rows]}

@app.post("/api/admin/users")
def admin_upsert_member(req: AdminMemberUpsertReq):
    role = req.role.strip().upper()
    if role not in ("USER", "INSTRUCTOR", "ADMIN"):
        role = "USER"
    name = req.name.strip()
    email = req.email.strip().lower()
    phone = req.phone.strip()
    airfield = (req.airfield or "NONE").strip()
    pw = req.password.strip()

    if not name or not email or not phone:
        raise HTTPException(status_code=400, detail="이름, 이메일, 전화번호는 필수 입력 항목입니다.")

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with sqlite3.connect(USER_DB_PATH) as conn:
        if req.member_id:
            if pw:
                conn.execute("""
                    UPDATE gcs_members SET role=?, name=?, email=?, password_hash=?, phone=?, airfield=? WHERE id=?
                """, (role, name, email, _hash_pw(pw), phone, airfield, req.member_id))
            else:
                conn.execute("""
                    UPDATE gcs_members SET role=?, name=?, email=?, phone=?, airfield=? WHERE id=?
                """, (role, name, email, phone, airfield, req.member_id))
        else:
            if not pw:
                raise HTTPException(status_code=400, detail="신규 등록 시 비밀번호를 입력해 주세요.")
            try:
                conn.execute("""
                    INSERT INTO gcs_members (role, name, email, password_hash, phone, airfield, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                """, (role, name, email, _hash_pw(pw), phone, airfield, now_str))
            except sqlite3.IntegrityError:
                raise HTTPException(status_code=409, detail="이미 등록된 이메일입니다.")
        conn.commit()
    return {"status": "ok"}

@app.delete("/api/admin/users/{member_id}")
def admin_delete_member(member_id: int):
    with sqlite3.connect(USER_DB_PATH) as conn:
        conn.execute("DELETE FROM gcs_members WHERE id = ?", (member_id,))
        conn.commit()
    return {"status": "deleted", "id": member_id}



if __name__ == "__main__":
    main_url = f"http://{HOST_IP}:8000"
    car_url = f"http://{HOST_IP}:8000/car"
    
    print(f"\n🌐 [통합 서버 실행 대기중...]")
    print(f"👉 초기 화면 : {main_url}")
    print(f"👉 서브 화면 : {car_url}\n")

    def open_main_browser_only():
        try:
            chrome_path = "C:/Program Files/Google/Chrome/Application/chrome.exe %s"
            webbrowser.get(chrome_path).open(main_url)
        except Exception:
            webbrowser.open(main_url)

    threading.Timer(1.5, open_main_browser_only).start()
    
    uvicorn.run(app, host="0.0.0.0", port=8000, ws="wsproto")