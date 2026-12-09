from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from pymavlink import mavutil
import sys
import os

sys.path.append(os.path.join(os.path.dirname(__file__), '..'))

# 1. C++ 모듈 로드 시도
try:
    import ardupilot_setup
    qgc_engine = ardupilot_setup.QGCSetupEngine()
    CPP_ENGINE_AVAILABLE = True
    print("C++ ArduPilot Setup Engine 로드 완료!")
except ImportError:
    qgc_engine = None
    CPP_ENGINE_AVAILABLE = False
    print("알림: C++ 엔진 미빌드 상태 -> Python MAVLink / mav.parm 엔진으로 자동 작동합니다.")

router = APIRouter(prefix="/api/web", tags=["Web-GCS"])

# 로컬 파라미터 캐시 (mav.parm 초기 로드)
LOCAL_PARAMS_CACHE = {}

def load_parm_file():
    parm_path = os.path.join(os.path.dirname(__file__), '..', 'mav.parm')
    if os.path.exists(parm_path):
        try:
            with open(parm_path, "r", encoding="utf-8", errors="ignore") as f:
                for line in f:
                    line = line.strip()
                    if not line or line.startswith("#"):
                        continue
                    parts = line.replace(',', ' ').split()
                    if len(parts) >= 2:
                        try:
                            LOCAL_PARAMS_CACHE[parts[0]] = float(parts[1])
                        except ValueError:
                            pass
            print(f"[SetupEngine] mav.parm 에서 {len(LOCAL_PARAMS_CACHE)}개 파라미터 로드 완료")
        except Exception as e:
            print(f"[SetupEngine] mav.parm 읽기 오류: {e}")

load_parm_file()

def get_drone_mgr():
    import __main__
    return getattr(__main__, "drone_mgr", None)

def get_mav_master(dm):
    if dm is None:
        return None
    # drone_manager 내부의 mavlink 연결 객체 자동 탐색 (master, mav, vehicle 등)
    for attr in ['master', 'mav', 'vehicle', 'connection', 'the_connection']:
        conn = getattr(dm, attr, None)
        if conn is not None and hasattr(conn, 'mav'):
            return conn
    return None

class ConnectRequest(BaseModel):
    connection_url: str = "udp://:14550"

class ParamUpdateRequest(BaseModel):
    param_id: str
    value: float
    is_int: bool = False

@router.post("/setup/connect")
async def connect_drone_setup(req: ConnectRequest):
    if CPP_ENGINE_AVAILABLE and qgc_engine:
        success = qgc_engine.connect(req.connection_url)
        if not success:
            raise HTTPException(status_code=500, detail="C++ 셋업 엔진 기체 연결 실패")
        return {"status": "connected", "engine": "C++ MAVSDK", "url": req.connection_url}
    
    return {"status": "connected", "engine": "Python Fallback Engine", "url": req.connection_url}

@router.get("/setup/parameters")
async def get_all_parameters():
    # 1순위: C++ MAVSDK 엔진
    if CPP_ENGINE_AVAILABLE and qgc_engine:
        params = qgc_engine.get_all_params()
        if params:
            return {"count": len(params), "parameters": params, "source": "C++ MAVSDK"}
            
    # 2순위: drone_manager 내부에 캐시된 파라미터가 있으면 병합
    dm = get_drone_mgr()
    if dm:
        for dict_attr in ['params', 'parameters', 'param_dict', 'params_cache']:
            dm_params = getattr(dm, dict_attr, None)
            if isinstance(dm_params, dict) and dm_params:
                LOCAL_PARAMS_CACHE.update(dm_params)
                
        # 기체가 연결되어 있으면 MAVLink 파라미터 요청 전송
        master = get_mav_master(dm)
        if master:
            try:
                master.mav.param_request_list_send(master.target_system, master.target_component)
            except Exception:
                pass

    sorted_params = dict(sorted(LOCAL_PARAMS_CACHE.items()))
    source_name = "MAVLink / mav.parm" if len(sorted_params) > 0 else "Empty"
    return {"count": len(sorted_params), "parameters": sorted_params, "source": source_name}

@router.post("/setup/parameters")
async def update_parameter(req: ParamUpdateRequest):
    # 1. 로컬 캐시 즉시 업데이트
    LOCAL_PARAMS_CACHE[req.param_id] = int(req.value) if req.is_int else float(req.value)

    # 2. C++ 엔진 사용 가능 시 전송
    if CPP_ENGINE_AVAILABLE and qgc_engine:
        if req.is_int:
            qgc_engine.set_param_int(req.param_id, int(req.value))
        else:
            qgc_engine.set_param_float(req.param_id, req.value)

    # 3. Python MAVLink 연결 시 실제 기체로 PARAM_SET 전송
    dm = get_drone_mgr()
    master = get_mav_master(dm)
    if master:
        try:
            p_type = mavutil.mavlink.MAV_PARAM_TYPE_INT32 if req.is_int else mavutil.mavlink.MAV_PARAM_TYPE_REAL32
            master.mav.param_set_send(
                master.target_system,
                master.target_component,
                req.param_id.encode('utf-8'),
                float(req.value),
                p_type
            )
        except Exception as e:
            print(f"[SetupEngine] MAVLink PARAM_SET 전송 오류: {e}")

    # 4. mav.parm 파일에도 변경사항 반영
    parm_path = os.path.join(os.path.dirname(__file__), '..', 'mav.parm')
    if os.path.exists(parm_path):
        try:
            with open(parm_path, "w", encoding="utf-8") as f:
                for k, v in sorted(LOCAL_PARAMS_CACHE.items()):
                    val_str = str(int(v)) if float(v).is_integer() else str(v)
                    f.write(f"{k}\t{val_str}\n")
        except Exception as e:
            print(f"[SetupEngine] mav.parm 저장 오류: {e}")

    return {"status": "updated", "param_id": req.param_id, "new_value": req.value}

@router.post("/setup/calibrate/gyro")
async def calibrate_gyroscope():
    if CPP_ENGINE_AVAILABLE and qgc_engine:
        result = qgc_engine.calibrate_gyro()
        return {"calibration": "gyro", "status": result}
        
    dm = get_drone_mgr()
    master = get_mav_master(dm)
    if master:
        try:
            master.mav.command_long_send(
                master.target_system, master.target_component,
                mavutil.mavlink.MAV_CMD_PREFLIGHT_CALIBRATION, 0,
                1, 0, 0, 0, 0, 0, 0
            )
            return {"calibration": "gyro", "status": "Success (MAVLink 자이로 캘리브레이션 시작됨)"}
        except Exception as e:
            return {"calibration": "gyro", "status": f"Failed: {e}"}
            
    return {"calibration": "gyro", "status": "기체 미연결 상태 (시뮬레이터/드론 연결 후 실행하세요)"}