# backend/vehicles/vtol.py
from pymavlink import mavutil
from vehicles.quadcopter import Quadcopter

class VTOL(Quadcopter):
    """수직이착륙기(ArduPlane QuadPlane) 전용 제어 블록"""
    def get_vehicle_type_name(self):
        return "VTOL"

    def send_command(self, command_name: str, manager_ref):
        if not self.master:
            self.callback("LOG", "명령 불가: VTOL 기체가 연결되지 않았습니다.")
            return

        # VTOL 전용 천이 비행 명령 처리
        if command_name == "VTOL_TRANSITION_FW":
            self.master.mav.command_long_send(
                self.master.target_system, self.master.target_component,
                mavutil.mavlink.MAV_CMD_DO_VTOL_TRANSITION, 0,
                mavutil.mavlink.MAV_VTOL_STATE_FW, 0, 0, 0, 0, 0, 0
            )
            self.callback("LOG", "✈️ [VTOL] 고정익(Fixed-Wing) 천이 비행 명령 전송!")
            return

        elif command_name == "VTOL_TRANSITION_MC":
            self.master.mav.command_long_send(
                self.master.target_system, self.master.target_component,
                mavutil.mavlink.MAV_CMD_DO_VTOL_TRANSITION, 0,
                mavutil.mavlink.MAV_VTOL_STATE_MC, 0, 0, 0, 0, 0, 0
            )
            self.callback("LOG", "🚁 [VTOL] 회전익(Multicopter) 호버링 전환 명령 전송!")
            return

        # 그 외 일반 명령은 부모(Quadcopter/BaseDrone) 로직 수행
        super().send_command(command_name, manager_ref)