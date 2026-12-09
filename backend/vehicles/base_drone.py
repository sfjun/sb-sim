# 작성하신 BaseDrone 코드에 autopilot_type 속성과 
# 표준 JSON 내보내기(export_standard_params) 
# / 일괄 적용(apply_standard_params) 메서드만 
# 깔끔하게 추가했습니다.
# PX4 기체가 연결되더라도 pymavlink의 
# param_request_list_send와 param_set_send는 
# 동일하게 동작합니다.


# backend/vehicles/base_drone.py
import time
from pymavlink import mavutil
from config.param_adapter import ParamAdapter

class BaseDrone:
    """모든 기체(Quadcopter, VTOL)가 공유하는 기본 세팅·캘리브레이션·공통 제어 블록"""
    def __init__(self, master, callback, autopilot_type: str = "ardupilot"):
        self.master = master
        self.callback = callback
        self.autopilot_type = autopilot_type  # 'ardupilot' 또는 'px4' (HEARTBEAT의 autopilot 필드로 구분)
        self.params = {}
        self.current_mode = ""
        self.current_lat = 0.0
        self.current_lon = 0.0
        self.current_alt = 0.0

        # 미연결 시 보여줄 데모 파라미터
        self.demo_params = {
            "ARMING_CHECK": 1.0,
            "ARMING_REQUIRE": 1.0,
            "WPNAV_SPEED": 500.0,
            "WPNAV_RADIUS": 200.0,
            "WPNAV_SPEED_UP": 250.0,
            "WPNAV_SPEED_DN": 150.0,
            "BATT_MONITOR": 4.0,
            "BATT_CAPACITY": 5000.0,
            "BATT_LOW_VOLT": 14.2,
            "RC1_MIN": 1100.0,
            "RC1_MAX": 1900.0,
            "RC1_TRIM": 1500.0,
            "RTL_ALT": 1500.0,
        }

    def attach_master(self, master, autopilot_type: str = None):
        """FC 연결 성공 시 MAVLink 마스터 객체 바인딩 및 전체 파라미터 요청"""
        self.master = master
        if autopilot_type:
            self.autopilot_type = autopilot_type
        self.params.clear()
        if self.master:
            self.master.mav.param_request_list_send(
                self.master.target_system,
                self.master.target_component
            )

    def handle_param_value(self, msg):
        """수신된 PARAM_VALUE 패킷 저장"""
        p_id = msg.param_id.decode('utf-8') if isinstance(msg.param_id, bytes) else str(msg.param_id)
        p_id = p_id.strip('\x00')
        self.params[p_id] = round(float(msg.param_value), 4)

    def get_setup_params(self, connected: bool):
        if connected and self.master:
            if not self.params:
                self.master.mav.param_request_list_send(
                    self.master.target_system,
                    self.master.target_component
                )
            if self.params:
                return {
                    "count": len(self.params),
                    "source": f"{self.autopilot_type.upper()} ({self.get_vehicle_type_name()})",
                    "parameters": self.params
                }
        return {"count": len(self.demo_params), "source": "Demo Mode (미연결)", "parameters": self.demo_params}

    def set_setup_param(self, connected: bool, param_id: str, value: float, is_int: bool = False):
        if connected and self.master:
            param_type = mavutil.mavlink.MAV_PARAM_TYPE_INT32 if is_int else mavutil.mavlink.MAV_PARAM_TYPE_REAL32
            self.master.mav.param_set_send(
                self.master.target_system,
                self.master.target_component,
                param_id.encode('utf-8'),
                float(value),
                param_type
            )
            self.params[param_id] = value
            self.callback("LOG", f"⚙️ 파라미터 변경 전송: {param_id} = {value}")
            return {"status": "success"}

        self.demo_params[param_id] = value
        return {"status": "success (demo)"}

    # ================= [신규 추가: 버전 관리 & AI 연계용 메서드] =================

    def export_standard_params(self, connected: bool, version_tag: str, description: str = "", airframe_info: dict = None) -> dict:
        """현재 로드된 파라미터(실제 기체 또는 데모)를 표준 JSON 스키마로 스냅샷 추출"""
        target_params = self.params if (connected and self.params) else self.demo_params
        return ParamAdapter.to_standard_json(
            raw_params=target_params,
            autopilot=self.autopilot_type,
            vehicle_type=self.get_vehicle_type_name(),
            version_tag=version_tag,
            description=description,
            airframe_info=airframe_info
        )

    def apply_standard_params(self, connected: bool, standard_json: dict) -> dict:
        """저장된 특정 버전의 표준 JSON을 불러와 기체(또는 데모)에 일괄 덮어쓰기 (롤백 기능)"""
        target_params = ParamAdapter.from_standard_json(standard_json)
        applied_count = 0

        for param_id, value in target_params.items():
            # 기존 값과 다른 파라미터만 선별해서 전송 (통신 부하 방지)
            current_val = self.params.get(param_id) if connected else self.demo_params.get(param_id)
            if current_val != value:
                is_int = standard_json["parameters"][param_id].get("type") == "INT"
                self.set_setup_param(connected, param_id, value, is_int=is_int)
                applied_count += 1
                if connected:
                    time.sleep(0.02)  # FC 버퍼 오버플로우 방지용 짧은 딜레이

        version = standard_json.get("meta", {}).get("version", "unknown")
        self.callback("LOG", f"🔄 파라미터 버전 [{version}] 적용 완료 ({applied_count}개 항목 변경됨)")
        return {"status": "success", "applied_count": applied_count, "version": version}

    # =========================================================================

    def calibrate_sensor(self, connected: bool, calib_type: str):
        # (기존 코드와 동일하게 유지)
        if connected and self.master:
            p1 = p2 = p3 = p4 = p5 = p6 = p7 = 0
            if calib_type == "gyro":
                p1 = 1
                msg = "Success (자이로스코프 영점 보정 명령 전송)"
            elif calib_type == "level":
                p5 = 2
                msg = "Success (수평 기준점 Level Horizon 보정 명령 전송)"
            elif calib_type == "baro":
                p3 = 1
                msg = "Success (기압계 상대고도 0m 초기화 명령 전송)"
            else:
                return {"status": f"Failed (지원하지 않는 보정 타입: {calib_type})"}

            self.master.mav.command_long_send(
                self.master.target_system,
                self.master.target_component,
                mavutil.mavlink.MAV_CMD_PREFLIGHT_CALIBRATION,
                0,
                p1, p2, p3, p4, p5, p6, p7
            )
            self.callback("LOG", f"🧭 캘리브레이션 명령 전송: {msg}")
            return {"status": msg}

        names = {"gyro": "자이로스코프", "level": "수평 기준점", "baro": "기압 고도 0m"}
        return {"status": f"Success (데모 모드 - {names.get(calib_type, calib_type)} 보정 완료)"}

    def get_vehicle_type_name(self):
        return "BaseDrone"