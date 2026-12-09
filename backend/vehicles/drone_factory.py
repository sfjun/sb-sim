# # backend/vehicles/drone_factory.py
# from pymavlink import mavutil
# from vehicles.quadcopter import Quadcopter
# from vehicles.vtol import VTOL

# def get_drone_handler(mav_type: int, master, callback):
#     """HEARTBEAT의 MAV_TYPE을 분석해 알맞은 기체 블록 인스턴스를 반환"""
#     vtol_types = [
#         getattr(mavutil.mavlink, 'MAV_TYPE_VTOL_DUOROTOR', 19),
#         getattr(mavutil.mavlink, 'MAV_TYPE_VTOL_QUADROTOR', 20),
#         getattr(mavutil.mavlink, 'MAV_TYPE_VTOL_TILTROTOR', 21),
#         getattr(mavutil.mavlink, 'MAV_TYPE_VTOL_RESERVED2', 22),
#         getattr(mavutil.mavlink, 'MAV_TYPE_VTOL_RESERVED3', 23),
#         getattr(mavutil.mavlink, 'MAV_TYPE_VTOL_RESERVED4', 24),
#         getattr(mavutil.mavlink, 'MAV_TYPE_VTOL_RESERVED5', 25),
#         getattr(mavutil.mavlink, 'MAV_TYPE_FIXED_WING', 1),
#     ]
#     if mav_type in vtol_types:
#         return VTOL(master, callback)
#     return Quadcopter(master, callback)

# ===========================================

# drone_manager.py에서 기체 연결 시 수신하는 
# 첫 HEARTBEAT 패킷에는 기체 형태(msg.type)뿐만 
# 아니라 펌웨어 종류(msg.autopilot)도 함께 들어옵니다. 
# drone_factory.py를 아래와 같이 살짝만 수정하면 
# PX4 연결 시에도 자동으로 인식됩니다.


# backend/vehicles/drone_factory.py
from pymavlink import mavutil
from vehicles.quadcopter import Quadcopter
from vehicles.vtol import VTOL

FRAME_NAMES = {
    1: "FixedWing",
    2: "Quadcopter",
    13: "Hexacopter",
    14: "Octorotor",
    15: "Tricopter",
    19: "VTOL_DuoRotor",
    20: "VTOL_QuadRotor",
    21: "VTOL_TiltRotor",
}

def get_drone_handler(mav_type: int, master, callback, mav_autopilot: int = 3):
    autopilot_str = "ardupilot"
    if mav_autopilot == getattr(mavutil.mavlink, "MAV_AUTOPILOT_PX4", 12):
        autopilot_str = "px4"

    frame_name = FRAME_NAMES.get(mav_type, "Quadcopter")
    vtol_types = [1, 19, 20, 21, 22, 23, 24, 25]

    handler = VTOL(master, callback) if mav_type in vtol_types else Quadcopter(master, callback)
    handler.autopilot_type = autopilot_str
    handler.frame_name = frame_name
    handler.firmware_version = "unknown"
    return handler