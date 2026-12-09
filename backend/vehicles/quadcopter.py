# backend/vehicles/quadcopter.py
import time
import math
import threading
from pymavlink import mavutil
from vehicles.base_drone import BaseDrone

def get_distance_metres(lat1, lon1, lat2, lon2):
    if lat1 is None or lon1 is None: return 9999.0
    R = 6371e3
    rad_lat1, rad_lat2 = math.radians(lat1), math.radians(lat2)
    d_lat, d_lon = math.radians(lat2 - lat1), math.radians(lon2 - lon1)
    a = math.sin(d_lat/2)**2 + math.cos(rad_lat1) * math.cos(rad_lat2) * math.sin(d_lon/2)**2
    return R * (2 * math.atan2(math.sqrt(a), math.sqrt(1-a)))

class Quadcopter(BaseDrone):
    """회전익(ArduCopter) 전용 비행 제어 및 미션 블록"""
    def __init__(self, master, callback):
        super().__init__(master, callback)
        self.cancel_mission = False
        self.mission_thread_running = False
        self.active_target_lat = None
        self.active_target_lon = None

    def get_vehicle_type_name(self):
        return "Quadcopter"

    def _ensure_guided_mode(self):
        if self.current_mode != "GUIDED" and self.master:
            self.master.mav.set_mode_send(
                self.master.target_system,
                mavutil.mavlink.MAV_MODE_FLAG_CUSTOM_MODE_ENABLED,
                4
            )
            self.current_mode = "GUIDED"
            time.sleep(0.1)

    def _send_velocity(self, vx, vy, vz, yaw_rate):
        if not self.master: return
        self.master.mav.set_position_target_local_ned_send(
            0, self.master.target_system, self.master.target_component,
            mavutil.mavlink.MAV_FRAME_BODY_OFFSET_NED,
            0b0000010111000111,
            0, 0, 0, float(vx), float(vy), float(vz), 0, 0, 0, 0, float(yaw_rate)
        )

    def send_command(self, command_name: str, manager_ref):
        if not self.master:
            self.callback("LOG", "명령 불가: 드론이 연결되지 않았습니다.")
            return

        if command_name in ["BRAKE", "RC_STOP"]:
            self.cancel_mission = True
            self.active_target_lat = None
            self.active_target_lon = None

        if command_name.startswith("JOY_MOVE:"):
            try:
                parts = command_name.split("JOY_MOVE:")[1].split(",")
                vx, vy, vz, yaw_rate = map(float, parts)
                self.active_target_lat = None
                self.active_target_lon = None
                self._ensure_guided_mode()
                self._send_velocity(vx, vy, vz, yaw_rate)
            except Exception:
                pass

        elif command_name == "GUIDED":
            self.master.mav.set_mode_send(self.master.target_system, mavutil.mavlink.MAV_MODE_FLAG_CUSTOM_MODE_ENABLED, 4)
            self.current_mode = "GUIDED"
            self.callback("LOG", "명령 전송: GUIDED 모드 전환")

        elif command_name == "ARM":
            if self.current_lat != 0.0:
                self._ensure_guided_mode()
                time.sleep(0.5)
            self.master.mav.command_long_send(
                self.master.target_system, self.master.target_component,
                mavutil.mavlink.MAV_CMD_COMPONENT_ARM_DISARM, 0, 1, 21196, 0, 0, 0, 0, 0
            )
            self.callback("LOG", "명령 전송: 시동 (ARM)")

        elif command_name == "DISARM":
            self.cancel_mission = True
            self.master.mav.command_long_send(
                self.master.target_system, self.master.target_component,
                mavutil.mavlink.MAV_CMD_COMPONENT_ARM_DISARM, 0, 0, 0, 0, 0, 0, 0, 0
            )
            self.callback("LOG", "명령 전송: 시동 끄기 (DISARM)")

        elif command_name == "EMERGENCY_KILL":
            self.cancel_mission = True
            self.master.mav.command_long_send(
                self.master.target_system, self.master.target_component,
                mavutil.mavlink.MAV_CMD_COMPONENT_ARM_DISARM, 0, 0, 21196, 0, 0, 0, 0, 0
            )
            self.callback("LOG", "🚨 [비상 정지] 모터 강제 차단(KILL) 명령 전송!")

        elif command_name == "TAKEOFF":
            self._ensure_guided_mode()
            time.sleep(0.5)
            self.master.mav.command_long_send(
                self.master.target_system, self.master.target_component,
                mavutil.mavlink.MAV_CMD_NAV_TAKEOFF, 0, 0, 0, 0, 0, 0, 0, 3.0
            )
            self.callback("LOG", "명령 전송: 안전 고도(3m)로 수직 상승 (TAKEOFF)")

        elif command_name == "LAND":
            self.cancel_mission = True
            self.master.mav.command_long_send(
                self.master.target_system, self.master.target_component,
                mavutil.mavlink.MAV_CMD_NAV_LAND, 0, 0, 0, 0, 0, 0, 0, 0
            )
            self.callback("LOG", "명령 전송: 착륙 (LAND)")

        elif command_name == "BRAKE":
            self.master.mav.set_mode_send(self.master.target_system, mavutil.mavlink.MAV_MODE_FLAG_CUSTOM_MODE_ENABLED, 17)
            self.current_mode = "BRAKE"
            self.callback("LOG", "🛑 긴급 정지: 진행 중인 비행을 취소하고 제동합니다.")

        elif command_name == "RTH":
            self.cancel_mission = True
            self.master.mav.set_mode_send(self.master.target_system, mavutil.mavlink.MAV_MODE_FLAG_CUSTOM_MODE_ENABLED, 6)
            self.current_mode = "RTL"
            self.callback("LOG", "명령 전송: 자동 복귀 (RTH 모드)")

        elif command_name == "RC_STOP":
            self._ensure_guided_mode()
            self._send_velocity(0.0, 0.0, 0.0, 0.0)
            self.callback("LOG", "🛑 제자리 정지: 호버링을 유지합니다.")

        elif command_name.startswith("FLY_TO:"):
            try:
                self._ensure_guided_mode()
                coords = command_name.split("FLY_TO:")[1].split(",")
                tgt_lat, tgt_lon = float(coords[0]), float(coords[1])
                target_rel_alt = 3.0
                self.master.mav.set_position_target_global_int_send(
                    0, self.master.target_system, self.master.target_component,
                    mavutil.mavlink.MAV_FRAME_GLOBAL_RELATIVE_ALT,
                    0b110111111000,
                    int(tgt_lat * 1e7), int(tgt_lon * 1e7), target_rel_alt,
                    0, 0, 0, 0, 0, 0, 0, 0
                )
                self.callback("LOG", f"명령 전송: 목표 이동 ({tgt_lat:.5f}, {tgt_lon:.5f})")
            except Exception as e:
                self.callback("LOG", f"목표 지점 이동 오류: {e}")

        elif command_name.startswith("MISSION:"):
            if self.mission_thread_running:
                self.callback("LOG", "⏳ 진행 중인 비행이 있습니다. 정지(BRAKE) 후 새 임무를 할당하세요.")
                return
            coords_str = command_name.split("MISSION:")[1].split("|")
            waypoints = [tuple(map(float, pt.split(","))) for pt in coords_str]

            def run_guided_mission():
                try:
                    self.mission_thread_running = True
                    self.cancel_mission = False
                    self.callback("LOG", "🚀 [관제 출동] 다중 경로 비행을 시작합니다.")
                    for i, (tgt_lat, tgt_lon) in enumerate(waypoints):
                        if self.cancel_mission or not manager_ref.running or not manager_ref.connected:
                            break
                        self._ensure_guided_mode()
                        self.master.mav.set_position_target_global_int_send(
                            0, self.master.target_system, self.master.target_component,
                            mavutil.mavlink.MAV_FRAME_GLOBAL_RELATIVE_ALT,
                            0b110111111000,
                            int(tgt_lat * 1e7), int(tgt_lon * 1e7), 3.0,
                            0, 0, 0, 0, 0, 0, 0, 0
                        )
                        while True:
                            if self.cancel_mission or not manager_ref.running or not manager_ref.connected:
                                break
                            if get_distance_metres(self.current_lat, self.current_lon, tgt_lat, tgt_lon) < 5.0:
                                break
                            time.sleep(0.5)
                    self.callback("LOG", "🏁 웨이포인트 비행 종료")
                finally:
                    self.mission_thread_running = False

            threading.Thread(target=run_guided_mission, daemon=True).start()

        elif command_name.startswith("RC_"):
            v_speed, z_speed, y_rate = 2.0, 1.0, 0.5
            vx = vy = vz = yaw_rate = 0.0
            mapping = {
                "RC_PITCH_DOWN": (v_speed, 0, 0, 0, "전진 (▲)"),
                "RC_PITCH_UP": (-v_speed, 0, 0, 0, "후진 (▼)"),
                "RC_ROLL_LEFT": (0, -v_speed, 0, 0, "좌측 이동 (◀)"),
                "RC_ROLL_RIGHT": (0, v_speed, 0, 0, "우측 이동 (▶)"),
                "RC_THROTTLE_UP": (0, 0, -z_speed, 0, "고도 상승 (▲)"),
                "RC_THROTTLE_DOWN": (0, 0, z_speed, 0, "고도 하강 (▼)"),
                "RC_YAW_LEFT": (0, 0, 0, -y_rate, "기수 좌회전 (◀)"),
                "RC_YAW_RIGHT": (0, 0, 0, y_rate, "기수 우회전 (▶)")
            }
            if command_name in mapping:
                vx, vy, vz, yaw_rate, desc = mapping[command_name]
                self.cancel_mission = True
                self._ensure_guided_mode()
                self._send_velocity(vx, vy, vz, yaw_rate)
                self.callback("LOG", f"🕹️ 조종패드 입력: {desc}")