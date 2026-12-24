# backend/drone_manager.py
import os
import json
from datetime import datetime
import time
import threading
import serial.tools.list_ports
from pymavlink import mavutil
from vehicles.quadcopter import Quadcopter
from vehicles.drone_factory import get_drone_handler

from virtual_sitl import Virtual3DSitlEngine


class DroneManager:
    def __init__(self, callback):
        self.running = False
        self.master = None
        self.connected = False
        self.conn_str = "udpin:0.0.0.0:14550"
        self.callback = callback

        # 기본 기체 블록 장착 (미연결 시에도 데모 파라미터 응답 가능)
        self.vehicle = Quadcopter(None, callback)
        
        self.virtual_sitl = Virtual3DSitlEngine(self)

        # __init__ 내부에 추가
        self.latest_telemetry = {
            "flight_mode": "UNKNOWN",
            "battery_remaining": -1,
            "gps_satellites": 0,
            "ekf_status": "UNKNOWN",
            "armed": False,
            # 👇 아래 4줄 추가
            "throttle_pct": 0,
            "hover_throttle_avg": None,
            "hover_sample_count": 0,
            "hover_is_sampling": False
        }      
        self._hover_throttle_samples = []
    
        # [신규] 시뮬레이터 리플레이용 비행 로그(.jsonl) 녹화 상태
        self.is_recording = False
        self._log_file = None
        self._log_start_time = 0.0
        self._log_file_path = None
        self._last_record_ts = {}
        

    # ==========================================================
    # [신규] PC에 연결된 시리얼(COM) 포트 + SITL 주소 목록 자동 스캔
    # ==========================================================
    def get_available_ports(self):
        ports_list = [
            {"device": "virtual:3d-sitl", "description": "🌐 내장 3D 가상 SITL (VWorld 연동 · 우분투 불필요)"},
            {"device": "udpin:0.0.0.0:14550", "description": "SITL 시뮬레이터 / 무선 UDP (14550)"},
            {"device": "tcp:127.0.0.1:5760", "description": "SITL TCP 직접 연결 (5760)"}
        ]
        try:
            for p in serial.tools.list_ports.comports():
                ports_list.append({
                    "device": p.device,
                    "description": f"{p.device} - {p.description}"
                })
        except Exception:
            pass
        return {
            "ports": ports_list,
            "connected": self.connected,
            "current_conn": self.conn_str,
            "vehicle_type": self.vehicle.get_vehicle_type_name()
        }

    def set_connection_string(self, conn_str):
        self.conn_str = conn_str.strip()

    def connect_fc(self, port: str, baud: int = 57600):
        """웹 UI에서 선택한 포트와 보드레이트로 즉시 연결(재연결)"""
        if self.running:
            self.stop()
            time.sleep(0.3)
            
        if port.strip() == "virtual:3d-sitl":
            self.conn_str = "virtual:3d-sitl"
            self.virtual_sitl.start()
            return {"status": "connected", "conn_str": self.conn_str}    

        if port.startswith(("udp", "tcp")):
            self.conn_str = port
        else:
            self.conn_str = f"{port},{baud}"

        self.start()
        return {"status": "connecting", "conn_str": self.conn_str}

    def start(self):
        if not self.running:
            self.running = True
            threading.Thread(target=self.run, daemon=True).start()

    def run(self):
        self.connected = False
        self.callback("LOG", f"📡 [{self.conn_str}] FC MAVLink 연결 시도 중...")

        try:
            if "," in self.conn_str:
                port, baud = self.conn_str.split(",")
                port, baud = port.strip(), int(baud.strip())
            else:
                port = self.conn_str.strip()
                baud = 57600

            print(f"🔍 [실제 연결 시도] port={port!r}, baud={baud}")
            self.master = mavutil.mavlink_connection(port, baud=baud)

            self.master.mav.heartbeat_send(
                mavutil.mavlink.MAV_TYPE_GCS,
                mavutil.mavlink.MAV_AUTOPILOT_INVALID,
                0, 0, 0
            )

            hb = self.master.wait_heartbeat(timeout=10)
            if hb is None:
                raise Exception("10초 이내에 FC Heartbeat 응답 없음 (포트/보드레이트 확인)")
            # [핵심] 팩토리를 통해 연결된 기체가 Quadcopter인지 VTOL인지 자동 판별 후 장착!
            # 1) heartbeat 수신 직후 (약 102번째 줄):
            self.vehicle = get_drone_handler(hb.type, self.master, self.callback, mav_autopilot=hb.autopilot)
            self.vehicle.attach_master(self.master)
            
            # [3순위] Heartbeat의 mav_autopilot 값으로 ArduPilot vs PX4 자동 판별 및 동기화
            ap_name = "px4" if hb.autopilot == mavutil.mavlink.MAV_AUTOPILOT_PX4 else "ardupilot"
            self.vehicle.autopilot_type = ap_name
            self.latest_telemetry["autopilot_type"] = ap_name
            self.callback("AUTOPILOT_TYPE", ap_name)
            self.callback("LOG", f"🧠 비행제어 펌웨어 자동 감지: {ap_name.upper()}")            
            
            
            # 기존 전체 스트림 요청이 있는 경우 그 바로 아래에 추가
            self.master.mav.request_data_stream_send(
                self.master.target_system,
                self.master.target_component,
                mavutil.mavlink.MAV_DATA_STREAM_ALL,
                4,
                1
            )

            # ✅ [여기에 추가] 조종기(RC) 실시간 게이지용 10Hz 고속 스트림 요청
            self.master.mav.request_data_stream_send(
                self.master.target_system,
                self.master.target_component,
                mavutil.mavlink.MAV_DATA_STREAM_RC_CHANNELS,
                10,  # 10Hz (0.1초 간격)
                1    # 시작(1)
            )            
            
            # ✅ [추가] STATUSTEXT(캘리브레이션 안내 메시지) 수신을 위한 EXTENDED_STATUS 스트림 요청
            self.master.mav.request_data_stream_send(
                self.master.target_system,
                mavutil.mavlink.MAV_COMP_ID_AUTOPILOT1,
                mavutil.mavlink.MAV_DATA_STREAM_EXTENDED_STATUS,
                2,  # 2Hz
                1   # 시작(1)
            )
            
            # FC에 정확한 펌웨어 버전 요청
            self.master.mav.autopilot_version_request_send(self.master.target_system, self.master.target_component)

            self.connected = True
            v_type = self.vehicle.get_vehicle_type_name()
            self.callback("STATUS", True)
            self.callback("VEHICLE_TYPE", v_type)
            self.callback("LOG", f"🟢 MAVLink 연결 성공! (인식된 기체: {v_type})")

            self.home_saved = False

            while self.running and self.connected:
                msg = self.master.recv_match(blocking=True, timeout=0.1)
                if not msg:
                    continue

                msg_type = msg.get_type()
                if msg_type == 'BAD_DATA':
                    continue

                if msg_type == 'HEARTBEAT':
                    self.callback("STATUS", True)
                    flight_mode = mavutil.mode_string_v10(msg)
                    self.vehicle.current_mode = flight_mode
                    self.latest_telemetry["flight_mode"] = flight_mode
                    is_armed = bool(self.master.motors_armed())
                    self.latest_telemetry["armed"] = is_armed
                    self.callback("MODE", flight_mode)
                    # 👇 조용히 파일 기록 (1초 간격)
                    self._record_event("HEARTBEAT", {"mode": flight_mode, "armed": is_armed}, min_interval=1.0)

                elif msg_type == 'PARAM_VALUE':
                    self.vehicle.handle_param_value(msg)
                    
                # 2) while 루프 내부 메시지 분기 (elif msg_type == 'PARAM_VALUE': 아래 추가):
                elif msg_type == 'AUTOPILOT_VERSION':
                    v = msg.flight_sw_version
                    major, minor, patch = (v >> 24) & 0xFF, (v >> 16) & 0xFF, (v >> 8) & 0xFF
                    self.vehicle.firmware_version = f"v{major}.{minor}.{patch}"
                    # FC 하드웨어 고유 시리얼 번호 추출 (uid 또는 uid2)
                    uid_val = getattr(msg, "uid", 0)
                    uid2_bytes = getattr(msg, "uid2", None)
                    if uid_val and uid_val > 0:
                        self.vehicle.serial_id = f"FC_{uid_val:016X}"
                    elif uid2_bytes and any(b != 0 for b in uid2_bytes):
                        hex_str = "".join(f"{b:02X}" for b in uid2_bytes[:8])
                        self.vehicle.serial_id = f"FC_{hex_str}"
                    else:
                        sys_id = getattr(self.master, "target_system", 1)
                        self.vehicle.serial_id = f"SITL_SYS{sys_id}"

                    self.callback("LOG", f"🆔 기체 시리얼 식별: {self.vehicle.serial_id} ({self.vehicle.firmware_version})")
                            
                elif msg_type == 'STATUSTEXT':
                    raw_text = getattr(msg, "text", "")
                    text = raw_text.decode('utf-8', errors='ignore').strip() if isinstance(raw_text, bytes) else str(raw_text).strip()
                    if text:
                        # 👇 파일에는 모든 STATUSTEXT를 빠짐없이 기록
                        self._record_event("STATUSTEXT", {"text": text})
                        # 화면 로그창에는 PreArm 실내 대기 알림을 제외하고 출력
                        if "PreArm" not in text:
                            self.callback("LOG", f"[FC] {text}")
                        u_txt = text.upper()
                        if any(k in u_txt for k in ("CALIB", "PLACE", "ACCEL", "COMPASS", "MAG", "GYRO", "LEVEL", "SUCCESS", "FAILED", "SIDE", "NOSE", "BACK")):
                            self.latest_telemetry["calib_status"] = text
                            self.latest_telemetry["calib_ts"] = time.time()
                            if "SUCCESS" in u_txt:
                                self.latest_telemetry["calib_done"] = True
                                self.master.mav.param_request_list_send(
                                    self.master.target_system or 1,
                                    mavutil.mavlink.MAV_COMP_ID_AUTOPILOT1
                                )

                elif msg_type == 'COMMAND_ACK':
                    if msg.command == mavutil.mavlink.MAV_CMD_PREFLIGHT_CALIBRATION:
                        active_t = self.latest_telemetry.get("active_calib_type")
                        if msg.result == 0:
                            if active_t == "level":
                                # ✅ 수평 기준점(level)은 수락(ACCEPTED)과 동시에 즉시 측정·저장 완료됨!
                                self.latest_telemetry["calib_done"] = True
                                self.latest_telemetry["calib_status"] = "✅ 수평 기준점(Level) 측정 완료! 아래 AHRS_TRIM 값을 확인하고 [적용]을 누르세요."
                                self.master.mav.param_request_list_send(
                                    self.master.target_system or 1,
                                    mavutil.mavlink.MAV_COMP_ID_AUTOPILOT1
                                )
                            elif active_t == "gyro":
                                self.latest_telemetry["calib_status"] = "🌀 자이로 영점 측정 중 (약 2초간 기체를 움직이지 마세요)..."
                                def _finish_gyro():
                                    time.sleep(2.5)
                                    # 2.5초 동안 FAILED 메시지가 안 떴으면 정상 측정 완료로 확정!
                                    if self.latest_telemetry.get("active_calib_type") == "gyro" and "FAILED" not in str(self.latest_telemetry.get("calib_status", "")).upper():
                                        self.latest_telemetry["calib_done"] = True
                                        self.latest_telemetry["calib_status"] = "✅ 자이로 영점(Gyro) 측정 완료! 아래 INS_GYROFFS 값을 확인하고 [적용]을 누르세요."
                                        if self.master:
                                            self.master.mav.param_request_list_send(
                                                self.master.target_system or 1,
                                                mavutil.mavlink.MAV_COMP_ID_AUTOPILOT1
                                            )
                                threading.Thread(target=_finish_gyro, daemon=True).start()    
                            else:
                                self.latest_telemetry["calib_status"] = "ACCEPTED (수락됨 - 센서 측정 진행 중...)"
                        else:
                            ack_map = {
                                1: "TEMPORARILY_REJECTED (일시 거부 - 기체 정지/DISARM 확인)",
                                2: "DENIED (거부됨)",
                                3: "UNSUPPORTED (미지원 명령)",
                                4: "FAILED (실패)"
                            }
                            res_txt = ack_map.get(msg.result, f"CODE_{msg.result}")
                            self.latest_telemetry["calib_status"] = f"❌ {res_txt}"
                        self.latest_telemetry["calib_ts"] = time.time()
                        
                    elif msg.command == getattr(mavutil.mavlink, "MAV_CMD_DO_START_MAG_CAL", 42424):
                        if msg.result == 0:
                            self.latest_telemetry["calib_status"] = "🧲 나침반 보정 수락됨! 기체를 3축(상하좌우/회전)으로 천천히 돌리세요..."
                        else:
                            self.latest_telemetry["calib_status"] = f"❌ 나침반 보정 거부됨 (코드: {msg.result}) - 외장 GPS/나침반 연결 확인"
                        self.latest_telemetry["calib_ts"] = time.time()

                elif msg_type == 'MAG_CAL_REPORT':
                    if self.latest_telemetry.get("active_calib_type") == "compass":
                        status_code = getattr(msg, "cal_status", 0)
                        if status_code == 4:  # MAG_CAL_SUCCESS
                            self.master.mav.command_long_send(
                                self.master.target_system or 1,
                                mavutil.mavlink.MAV_COMP_ID_AUTOPILOT1,
                                getattr(mavutil.mavlink, "MAV_CMD_DO_ACCEPT_MAG_CAL", 42425),
                                0, 0, 0, 0, 0, 0, 0, 0
                            )
                            self.latest_telemetry["calib_done"] = True
                            self.latest_telemetry["calib_status"] = "✅ 나침반 3축 측정 완료! 아래 대상 지표 값을 확인하고 [적용]을 누르세요."
                            self.master.mav.param_request_list_send(self.master.target_system or 1, mavutil.mavlink.MAV_COMP_ID_AUTOPILOT1)
                        elif status_code in (5, 6):
                            self.latest_telemetry["calib_status"] = "❌ 나침반 보정 실패 - 다시 시도하세요."

                elif msg_type == 'MAG_CAL_PROGRESS':
                    pct = getattr(msg, "completion_pct", 0)
                    cal_id = getattr(msg, "compass_id", 0)
                    bar_cnt = int(pct // 10)
                    bar_str = "█" * bar_cnt + "░" * (10 - bar_cnt)
                    self.latest_telemetry["calib_status"] = f"🧲 나침반 #{cal_id} 측정 중 [{bar_str}] {pct}% — 기체를 각 방향(전후좌우 기울여 360° 회전)으로 돌리세요!"
                    self.latest_telemetry["calib_ts"] = time.time()
                
                elif msg_type == 'COMMAND_LONG':
                    if msg.command == mavutil.mavlink.MAV_CMD_ACCELCAL_VEHICLE_POS:
                        # ✅ 가속도계 탭 실행 중이 아닐 때 날아오는 잔여 패킷은 완전 무시!
                        if self.latest_telemetry.get("active_calib_type") != "accel":
                            continue

                        req_pose = int(getattr(msg, "param1", 1))
                        if req_pose in (16777215, 16777216, -1):
                            self.latest_telemetry["accel_req_pose"] = 99
                            self.latest_telemetry["calib_done"] = True
                            self.latest_telemetry["calib_status"] = "✅ 가속도계 6면 측정 완료! 아래 대상 지표 값을 확인하고 [적용]을 누르세요."
                            self.master.mav.param_request_list_send(self.master.target_system or 1, mavutil.mavlink.MAV_COMP_ID_AUTOPILOT1)
                            continue

                        # ✅ [핵심 수정] FC가 1초마다 반복 재전송하는 동일 자세 요청은 타이머를 초기화하지 않고 무시!
                        if self.latest_telemetry.get("accel_req_pose") == req_pose:
                            continue

                        # 2) 다음 자세(1~6) 요청 수신 시 자동 감지 대기 상태로 전환
                        self.latest_telemetry["accel_req_pose"] = req_pose
                        self.latest_telemetry["accel_pose_sent"] = False
                        self.latest_telemetry["_pose_hold_start"] = None

                        pose_kor = {
                            1: "1. 수평 (Level)",
                            2: "2. 좌측면 (Left)",
                            3: "3. 우측면 (Right)",
                            4: "4. 기수 아래 (Nose Down)",
                            5: "5. 기수 위 (Nose Up)",
                            6: "6. 뒤집기 (Back)"
                        }.get(req_pose, f"{req_pose}번 자세")

                        self.latest_telemetry["calib_status"] = f"👉 [{pose_kor}] 자세를 취해주세요..."
                        self.latest_telemetry["calib_ts"] = time.time()
                        print(f"📐 [FC ACCEL REQ]: 자세 {req_pose}번 요청 수신 -> 자동 감지 대기 중")
                
                elif msg_type == 'GPS_RAW_INT':
                    self.latest_telemetry["gps_satellites"] = msg.satellites_visible
                    self.callback("GPS_SAT", msg.satellites_visible)

                elif msg_type == 'GLOBAL_POSITION_INT':
                    lat, lon = msg.lat / 1e7, msg.lon / 1e7
                    alt, hdg = msg.relative_alt / 1000.0, msg.hdg / 100.0

                    self.vehicle.current_lat = lat
                    self.vehicle.current_lon = lon
                    self.vehicle.current_alt = alt

                    self.callback("GPS", {
                        "lat": lat, "lon": lon, "alt": alt, "hdg": hdg
                    })
                    # 👇 조용히 파일 기록 (0.1초 = 10Hz)
                    self._record_event("GPS", {"lat": lat, "lon": lon, "alt": alt, "hdg": hdg}, min_interval=0.1)

                    if not self.home_saved and lat != 0.0 and lon != 0.0:
                        self.home_saved = True
                        self.callback("LOG", "🔧 GPS 수신 완료: 홈 위치 저장을 위해 GUIDED 모드로 전환합니다.")
                        self.master.mav.set_mode_send(self.master.target_system, mavutil.mavlink.MAV_MODE_FLAG_CUSTOM_MODE_ENABLED, 4)

                elif msg_type == 'ATTITUDE':
                    # 👇 3D 시뮬레이터 자세 재생용 (0.05초 = 20Hz)
                    self._record_event("ATTITUDE", {
                        "roll": round(msg.roll, 4),
                        "pitch": round(msg.pitch, 4),
                        "yaw": round(msg.yaw, 4)
                    }, min_interval=0.05)

                elif msg_type == 'SYS_STATUS':
                    if msg.battery_remaining >= 0:
                        self.latest_telemetry["battery_remaining"] = msg.battery_remaining
                        self.callback("BATTERY", msg.battery_remaining)
                    sensors_health = msg.onboard_control_sensors_health
                    is_ready = bool(sensors_health & 4194304) or self.master.motors_armed()
                    ekf_str = "READY" if is_ready else "CAUTION"
                    self.latest_telemetry["ekf_status"] = ekf_str
                    self.callback("EKF_STATUS", ekf_str)
                    # ✅ mV -> V, cA -> A 변환 후 저장
                    volt_v = round(getattr(msg, "voltage_battery", 0) / 1000.0, 2)
                    raw_curr = getattr(msg, "current_battery", -1)
                    curr_a = round(raw_curr / 100.0, 2) if raw_curr >= 0 else 0.0
                    self.latest_telemetry["battery_voltage"] = volt_v
                    self.latest_telemetry["battery_current"] = curr_a
                    # 👇 조용히 파일 기록 (1초 간격)
                    self._record_event("SYS_STATUS", {
                        "battery": msg.battery_remaining,
                        "voltage": volt_v,
                        "current": curr_a
                    }, min_interval=1.0)
                
                elif msg_type == 'VFR_HUD':
                    thr_pct = int(getattr(msg, "throttle", 0))
                    self.latest_telemetry["throttle_pct"] = thr_pct
                    # 👇 조용히 파일 기록 (0.2초 간격)
                    self._record_event("VFR_HUD", {"throttle": thr_pct}, min_interval=0.2)

                    # 기체 시동(Armed) + 상대고도 0.5m 이상 비행 중 + 유효 스로틀(15~85%) 구간 자동 샘플링
                    is_armed = self.latest_telemetry.get("armed", False)
                    rel_alt = getattr(self.vehicle, "current_alt", 0.0)
                    f_mode = str(self.latest_telemetry.get("flight_mode", "")).upper()

                    if is_armed and rel_alt >= 0.5 and 15 <= thr_pct <= 85:
                        self.latest_telemetry["hover_is_sampling"] = True
                        # Loiter / AltHold / PosHold 모드일 때 가중치 부여 (안정 호버링 구간)
                        weight = 2 if f_mode in ("LOITER", "ALT_HOLD", "ALTHOLD", "POSHOLD") else 1
                        for _ in range(weight):
                            self._hover_throttle_samples.append(thr_pct / 100.0)

                        # 최근 최대 600개 샘플(약 2~3분 비행분) 유지
                        if len(self._hover_throttle_samples) > 600:
                            self._hover_throttle_samples = self._hover_throttle_samples[-600:]

                        avg_val = sum(self._hover_throttle_samples) / len(self._hover_throttle_samples)
                        self.latest_telemetry["hover_throttle_avg"] = round(avg_val, 4)
                        self.latest_telemetry["hover_sample_count"] = len(self._hover_throttle_samples)
                    else:
                        self.latest_telemetry["hover_is_sampling"] = False
                    
                elif msg_type == "RC_CHANNELS":
                    self.latest_telemetry["rc_channels"] = {
                        "chan1_raw": getattr(msg, "chan1_raw", 1500),
                        "chan2_raw": getattr(msg, "chan2_raw", 1500),
                        "chan3_raw": getattr(msg, "chan3_raw", 1500),
                        "chan4_raw": getattr(msg, "chan4_raw", 1500),
                        "chan5_raw": getattr(msg, "chan5_raw", 1500),
                        "chan6_raw": getattr(msg, "chan6_raw", 1500),
                        "chan7_raw": getattr(msg, "chan7_raw", 1500),
                        "chan8_raw": getattr(msg, "chan8_raw", 1500),
                    } 
                    
                elif msg_type == 'RAW_IMU':
                    if self.latest_telemetry.get("active_calib_type") == "accel":
                        req_pose = self.latest_telemetry.get("accel_req_pose", 0)
                        if 1 <= req_pose <= 6 and not self.latest_telemetry.get("accel_pose_sent", False):
                            ax, ay, az = msg.xacc, msg.yacc, msg.zacc
                            pose_matched = False
                            if req_pose == 1 and az < -650 and abs(ax) < 400 and abs(ay) < 400:      # 1. 수평
                                pose_matched = True
                            elif req_pose == 2 and ay > 650 and abs(ax) < 400 and abs(az) < 400:     # 2. 좌측면
                                pose_matched = True
                            elif req_pose == 3 and ay < -650 and abs(ax) < 400 and abs(az) < 400:    # 3. 우측면
                                pose_matched = True
                            elif req_pose == 4 and ax < -650 and abs(ay) < 400 and abs(az) < 400:    # 4. 기수 아래
                                pose_matched = True
                            elif req_pose == 5 and ax > 650 and abs(ay) < 400 and abs(az) < 400:     # 5. 기수 위
                                pose_matched = True
                            elif req_pose == 6 and az > 650 and abs(ax) < 400 and abs(ay) < 400:     # 6. 뒤집기
                                pose_matched = True

                            pose_kor = {
                                1: "1. 수평 (Level)", 2: "2. 좌측면 (Left)", 3: "3. 우측면 (Right)",
                                4: "4. 기수 아래 (Nose Down)", 5: "5. 기수 위 (Nose Up)", 6: "6. 뒤집기 (Back)"
                            }[req_pose]

                            if pose_matched:
                                prev_imu = self.latest_telemetry.get("_prev_imu", (ax, ay, az))
                                diff = abs(ax - prev_imu[0]) + abs(ay - prev_imu[1]) + abs(az - prev_imu[2])
                                self.latest_telemetry["_prev_imu"] = (ax, ay, az)

                                # ✅ 손떨림 감안 (diff < 350), 순간 떨림 시 리셋 대신 일시 대기
                                if diff < 350:
                                    hold_acc = self.latest_telemetry.get("_pose_hold_acc", 0.0)
                                    now = time.time()
                                    last_t = self.latest_telemetry.get("_pose_last_t", now)
                                    dt = min(now - last_t, 0.3)
                                    hold_acc += dt
                                    self.latest_telemetry["_pose_hold_acc"] = hold_acc
                                    self.latest_telemetry["_pose_last_t"] = now

                                    if hold_acc >= 2.0:
                                        self.latest_telemetry["accel_pose_sent"] = True
                                        self.latest_telemetry["_pose_hold_acc"] = 0.0
                                        self.latest_telemetry["calib_status"] = f"✅ [{pose_kor}] 자동 감지 완료! FC 측정 진행 중..."
                                        self.confirm_accel_pose(req_pose)
                                    else:
                                        remain = max(0.0, round(2.0 - hold_acc, 1))
                                        self.latest_telemetry["calib_status"] = f"⏳ [{pose_kor}] 자세 인식됨! 자동 감지 중... ({remain}초)"
                                else:
                                    # 흔들리는 순간에는 누적 시간을 리셋하지 않고 기준 시각만 갱신
                                    self.latest_telemetry["_pose_last_t"] = time.time()
                            else:
                                # 아예 다른 방향일 때만 초기화
                                self.latest_telemetry["_pose_hold_acc"] = 0.0
                                self.latest_telemetry["_pose_last_t"] = time.time()
                                self.latest_telemetry["calib_status"] = f"👉 [{pose_kor}] 자세를 취해주세요..."
                    elif self.latest_telemetry.get("active_calib_type") == "compass":
                        # MAG_CAL_PROGRESS가 아직 수신되기 전에도 나침반 센서(xmag, ymag, zmag) 활성 여부 실시간 표시
                        if "%" not in str(self.latest_telemetry.get("calib_status", "")):
                            mx, my, mz = getattr(msg, "xmag", 0), getattr(msg, "ymag", 0), getattr(msg, "zmag", 0)
                            if mx == 0 and my == 0 and mz == 0:
                                self.latest_telemetry["calib_status"] = "⚠️ 나침반 센서 신호 없음 (X:0, Y:0, Z:0) — 외장 GPS/나침반 I2C·CAN 연결을 확인하세요!"
                            else:
                                self.latest_telemetry["calib_status"] = f"🧲 나침반 센서 감지됨 (자기장 X:{mx}, Y:{my}, Z:{mz}) — 기체를 360° 사방으로 기울여 회전시키세요!"
                
        except Exception as e:
            self.callback("LOG", f"❌ 연결 실패: {str(e)}")
            self.callback("STATUS", False)
            self.connected = False

    # ==========================================================
    # 모든 기체 제어 및 세팅 명령은 장착된 self.vehicle 블록에 위임
    # ==========================================================
    def send_command(self, command_name: str):
        if self.virtual_sitl.running:
            self.virtual_sitl.handle_command(command_name)
            return
        self.vehicle.send_command(command_name, self)

    def get_setup_params(self):
        return self.vehicle.get_setup_params(self.connected)

    def set_setup_param(self, param_id: str, value: float, is_int: bool = False):
        return self.vehicle.set_setup_param(self.connected, param_id, value, is_int)

    def calibrate_sensor(self, calib_type: str):
        return self.vehicle.calibrate_sensor(self.connected, calib_type)

    def stop(self):
        if self.is_recording:
            self.stop_flight_log()

        if self.virtual_sitl.running:
            self.virtual_sitl.stop()
            
        self.running = False
        self.connected = False
        if self.master:
            try:
                self.master.close()
            except Exception:
                pass
            self.master = None
        self.callback("STATUS", False)
        
    def start_sensor_calibration(self, sensor_type: str):
        if not self.connected or not self.master:
            return {"status": "error", "message": "기체가 연결되어 있지 않습니다."}

        target_sys = self.master.target_system or 1

        # 1) 이전 모든 보정 세션 및 상태 완전 초기화 (탭 간 간섭 원천 차단)
        self.latest_telemetry["accel_req_pose"] = 0
        self.latest_telemetry["accel_pose_sent"] = False
        self.latest_telemetry["_pose_hold_acc"] = 0.0
        self.latest_telemetry["active_calib_type"] = sensor_type
        self.latest_telemetry["calib_done"] = False
        self.latest_telemetry["calib_status"] = f"[{sensor_type.upper()}] 보정 명령 전송 중..."
        self.latest_telemetry["calib_ts"] = time.time()

        # 보정 전 대상 파라미터 값 스냅샷 보관 (완료 후 Before/After 비교용)
        target_keys_map = {
            "accel": ["INS_ACCOFFS_X", "INS_ACCOFFS_Y", "INS_ACCOFFS_Z", "INS_ACCSCAL_X", "INS_ACCSCAL_Y", "INS_ACCSCAL_Z"],
            "compass": ["COMPASS_OFS_X", "COMPASS_OFS_Y", "COMPASS_OFS_Z", "COMPASS_DIA_X", "COMPASS_DIA_Y", "COMPASS_DIA_Z"],
            "level": ["AHRS_TRIM_X", "AHRS_TRIM_Y", "AHRS_TRIM_Z"],
            "gyro": ["INS_GYROFFS_X", "INS_GYROFFS_Y", "INS_GYROFFS_Z"]
        }
        cur_params = getattr(self.vehicle, "params", {}) or {}
        self.latest_telemetry["calib_before_params"] = {
            k: round(float(cur_params[k]), 5) for k in target_keys_map.get(sensor_type, []) if k in cur_params
        }

        try:
            # 2) 다른 센서를 시작하기 전, FC 내부에 잔존할 수 있는 이전 보정 세션 강제 종료
            if sensor_type != "accel":
                try:
                    self.master.mav.command_ack_send(
                        mavutil.mavlink.MAV_CMD_ACCELCAL_VEHICLE_POS,
                        mavutil.mavlink.MAV_RESULT_FAILED
                    )
                except Exception:
                    pass

            if sensor_type != "compass":
                self.master.mav.command_long_send(
                    target_sys, mavutil.mavlink.MAV_COMP_ID_AUTOPILOT1,
                    getattr(mavutil.mavlink, "MAV_CMD_DO_CANCEL_MAG_CAL", 42426),
                    0, 0, 0, 0, 0, 0, 0, 0
                )

            time.sleep(0.15)

            # 3) 선택된 센서 전용 명령만 단독 실행
            if sensor_type == "compass":
                cmd_id = getattr(mavutil.mavlink, "MAV_CMD_DO_START_MAG_CAL", 42424)
                self.master.mav.command_long_send(
                    target_sys,
                    mavutil.mavlink.MAV_COMP_ID_AUTOPILOT1,
                    cmd_id,
                    0,
                    0,  # mag_mask (0: 장착된 전체 나침반)
                    1,  # retry_on_failure
                    0,  # autosave=0 (사용자가 결과 확인 후 [적용] 클릭 시 최종 저장)
                    0, 0, 0, 0
                )
                self.latest_telemetry["calib_status"] = "🧲 나침반 3축 보정 시작됨! 기체를 상하좌우·회전 방향으로 천천히 돌리세요..."
                return {"status": "started", "sensor_type": sensor_type}

            p1 = 1 if sensor_type == "gyro" else 0
            p3 = 1 if sensor_type == "baro" else 0
            p5 = 1 if sensor_type == "accel" else (2 if sensor_type == "level" else 0)

            self.master.mav.command_long_send(
                target_sys,
                mavutil.mavlink.MAV_COMP_ID_AUTOPILOT1,
                mavutil.mavlink.MAV_CMD_PREFLIGHT_CALIBRATION,
                0, p1, 0, p3, 0, p5, 0, 0
            )
            return {"status": "started", "sensor_type": sensor_type}

        except Exception as e:
            err_msg = f"보정 명령 전송 실패: {str(e)}"
            self.latest_telemetry["calib_status"] = f"❌ {err_msg}"
            return {"status": "error", "message": err_msg}

    def cancel_sensor_calibration(self):
        """진행 중인 모든 센서(나침반/가속도계) 캘리브레이션 강제 중단 및 상태 완전 초기화"""
        if not self.connected or not self.master:
            return {"status": "error", "message": "기체가 연결되어 있지 않습니다."}

        target_sys = self.master.target_system or 1

        # 1) 진행 중인 온보드 나침반 보정 강제 취소 (42426)
        try:
            self.master.mav.command_long_send(
                target_sys,
                mavutil.mavlink.MAV_COMP_ID_AUTOPILOT1,
                getattr(mavutil.mavlink, "MAV_CMD_DO_CANCEL_MAG_CAL", 42426),
                0, 0, 0, 0, 0, 0, 0, 0
            )
        except Exception as e:
            print(f"⚠️ 나침반 보정 취소 전송 예외 무시: {e}")

        # 2) 가속도계 6면 보정 대기 상태 강제 취소 (pymavlink 호환 2개 인자)
        try:
            self.master.mav.command_ack_send(
                mavutil.mavlink.MAV_CMD_ACCELCAL_VEHICLE_POS,
                mavutil.mavlink.MAV_RESULT_CANCELLED
            )
        except Exception as e:
            print(f"⚠️ 가속도계 보정 취소 ACK 예외 무시: {e}")

        # 3) 백엔드 텔레메트리 보정 상태 플래그 완전 초기화
        self.latest_telemetry["active_calib_type"] = None
        self.latest_telemetry["accel_req_pose"] = 0
        self.latest_telemetry["accel_pose_sent"] = False
        self.latest_telemetry["_pose_hold_acc"] = 0.0
        self.latest_telemetry["calib_done"] = False
        self.latest_telemetry["calib_status"] = "⏹ 보정이 초기화(중단)되었습니다. 원하는 탭의 [▶ 보정 시작]을 누르세요."
        self.latest_telemetry["calib_ts"] = time.time()
        return {"status": "cancelled"}
    
    def confirm_accel_pose(self, pose_id: int):
        """ArduPilot 6면 가속도계 보정 시 현재 자세(1~6) 확인 응답 전송"""
        if not self.connected or not self.master:
            return {"status": "error", "message": "기체가 연결되어 있지 않습니다."}

        target_sys = self.master.target_system or 1
        pose_names = {
            1: "1. 수평 (Level)",
            2: "2. 좌측면 (Left)",
            3: "3. 우측면 (Right)",
            4: "4. 기수 아래 (Nose Down)",
            5: "5. 기수 위 (Nose Up)",
            6: "6. 뒤집기 (Back)"
        }
        p_name = pose_names.get(pose_id, f"{pose_id}번 자세")

        # 1) 표준 수락 응답 전송 (pymavlink 호환 2개 인자: command, result=0)
        try:
            self.master.mav.command_ack_send(
                mavutil.mavlink.MAV_CMD_ACCELCAL_VEHICLE_POS,
                mavutil.mavlink.MAV_RESULT_ACCEPTED
            )
        except Exception as e:
            print(f"⚠️ command_ack_send 예외 무시: {e}")

        # 2) 자세 번호(1~6) 명시적 전송
        self.master.mav.command_long_send(
            target_sys,
            mavutil.mavlink.MAV_COMP_ID_AUTOPILOT1,
            mavutil.mavlink.MAV_CMD_ACCELCAL_VEHICLE_POS,
            0, float(pose_id), 0, 0, 0, 0, 0, 0
        )

        print(f"📐 [ACCEL POSE CONFIRMED]: {p_name} (pose_id={pose_id})")
        self.latest_telemetry["calib_status"] = f"⏳ [{p_name}] 센서 데이터 측정 중... 기체를 움직이지 마세요!"
        self.latest_telemetry["calib_ts"] = time.time()
        return {"status": "pose_sent", "pose_id": pose_id}
    
    def reset_hover_throttle_samples(self):
        """호버링 스로틀 누적 샘플 초기화"""
        self._hover_throttle_samples = []
        self.latest_telemetry["hover_throttle_avg"] = None
        self.latest_telemetry["hover_sample_count"] = 0
        self.latest_telemetry["hover_is_sampling"] = False
        return {"status": "reset"}

    # ==========================================================
    # [신규] 시뮬레이터 리플레이용 비행 로그(.jsonl) 조용한 녹화
    # ==========================================================
    def start_flight_log(self, prefix: str = "flight"):
        """비행 로그 녹화 시작 (logs/교육생이름_YYYYMMDD_HHMMSS.jsonl)"""
        if self.is_recording:
            return {"status": "already_recording", "file": self._log_file_path}

        # 파일명에 사용할 수 없는 특수문자만 제거 (한글·영문·숫자·밑줄·하이픈 허용)
        import re
        clean_prefix = re.sub(r'[\\/:*?"<>|\s]+', "_", (prefix or "").strip()).strip("_")
        if not clean_prefix:
            clean_prefix = "flight"

        os.makedirs("logs", exist_ok=True)
        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
        self._log_file_path = os.path.join("logs", f"{clean_prefix}_{ts}.jsonl")
        self._log_file = open(self._log_file_path, "a", encoding="utf-8")
        self._log_start_time = time.time()
        self._last_record_ts = {}
        self.is_recording = True

        self.callback("LOG", f"🔴 비행 로그 녹화 시작: {os.path.basename(self._log_file_path)}")
        return {"status": "started", "file": self._log_file_path}

    def stop_flight_log(self):
        """비행 로그 녹화 중지 및 파일 안전 저장"""
        if not self.is_recording:
            return {"status": "not_recording"}

        self.is_recording = False
        saved_path = self._log_file_path
        if self._log_file:
            try:
                self._log_file.flush()
                self._log_file.close()
            except Exception:
                pass
            self._log_file = None

        self.callback("LOG", f"⏹ 비행 로그 저장 완료: {os.path.basename(saved_path)}")
        return {"status": "stopped", "file": saved_path}

    def _record_event(self, event_type: str, data: dict, min_interval: float = 0.0):
        """UI 출력 없이 .jsonl 파일에만 한 줄씩 기록"""
        if not self.is_recording or not self._log_file:
            return

        now = time.time()
        if min_interval > 0:
            last_t = self._last_record_ts.get(event_type, 0.0)
            if now - last_t < min_interval:
                return
            self._last_record_ts[event_type] = now

        entry = {
            "t": round(now - self._log_start_time, 3),
            "type": event_type,
            "data": data
        }
        try:
            self._log_file.write(json.dumps(entry, ensure_ascii=False) + "\n")
        except Exception:
            pass