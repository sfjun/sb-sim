# backend/virtual_sitl.py
import os
import json
import math
import time
import threading


class Virtual3DSitlEngine:
    """우분투 없이 VWorld 3D 지도 및 Setting 파라미터와 연동되는 순수 Python 경량 SITL 엔진"""

    def __init__(self, drone_manager):
        self.dm = drone_manager
        self.running = False
        self._thread = None

        # [신규] 비행 로그(.jsonl) 리플레이 상태
        self.replaying = False
        self._replay_thread = None

        self.home_lat = 37.46069
        self.home_lon = 126.91950
        self.home_alt = 50.0

        self.lat = self.home_lat
        self.lon = self.home_lon
        self.rel_alt = 0.0
        self.heading = 0.0
        self.speed_mps = 0.0
        self.throttle_pct = 0

        self.armed = False
        self.mode = "STANDBY"
        self.battery_pct = 100.0
        self.battery_volt = 16.8
        self.fast_drain_mode = False

        self.mission_waypoints = []
        self.wp_index = 0
        self.target_alt = 30.0
        self.fence_triggered = False
        self.batt_low_triggered = False
        self.batt_crt_triggered = False

    def _get_param(self, key: str, default: float) -> float:
        params = getattr(self.dm.vehicle, "params", {}) or {}
        if key in params:
            try:
                return float(params[key])
            except (ValueError, TypeError):
                pass
        demo = getattr(self.dm.vehicle, "demo_params", {}) or {}
        if key in demo:
            try:
                return float(demo[key])
            except (ValueError, TypeError):
                pass
        return default

    def start(self):
        if self.replaying:
            self.stop_replay()
        if self.running:
            return
        self.running = True
        self.dm.connected = True
        self.dm.vehicle.autopilot_type = "ardupilot"
        self.dm.vehicle.firmware_version = "v4.5.0-3DSITL"
        self.dm.vehicle.serial_id = "VIRTUAL_3D_SITL_01"

        if not getattr(self.dm.vehicle, "params", None):
            self.dm.vehicle.params = {}
        if not getattr(self.dm.vehicle, "demo_params", None):
            self.dm.vehicle.demo_params = {}

        for k, v in self.dm.vehicle.demo_params.items():
            self.dm.vehicle.params.setdefault(k, v)

        try:
            from config.param_metadata import ParamMetadataService
            meta_dict = ParamMetadataService().get_metadata("ardupilot", "Quadcopter")
            for k, info in meta_dict.items():
                if info.get("default") is not None:
                    val = float(info["default"])
                    self.dm.vehicle.params.setdefault(k, val)
                    self.dm.vehicle.demo_params.setdefault(k, val)
        except Exception as e:
            print(f"⚠️ 가상 SITL 공식 기본값 병합 예외 무시: {e}")

        essential_defaults = {
            "WPNAV_SPEED": 500.0,
            "WPNAV_SPEED_UP": 250.0,
            "WPNAV_SPEED_DN": 150.0,
            "WPNAV_RADIUS": 200.0,
            "RTL_ALT": 1500.0,
            "RTL_ALT_FINAL": 0.0,
            "LAND_SPEED": 50.0,
            "FENCE_ENABLE": 1.0,
            "FENCE_TYPE": 7.0,
            "FENCE_ACTION": 1.0,
            "FENCE_ALT_MAX": 150.0,
            "FENCE_ALT_MIN": 10.0,
            "FENCE_RADIUS": 300.0,
            "BATT_MONITOR": 4.0,
            "BATT_ARM_VOLT": 14.0,
            "BATT_LOW_VOLT": 14.2,
            "BATT_CRT_VOLT": 13.5,
            "MOT_THST_HOVER": 0.38,
            "MOT_SPIN_ARM": 0.10,
            "MOT_SPIN_MIN": 0.15,
            "MOT_SPIN_MAX": 0.95
        }
        for k, val in essential_defaults.items():
            self.dm.vehicle.params.setdefault(k, val)
            self.dm.vehicle.demo_params.setdefault(k, val)

        self.dm.latest_telemetry.update({
            "flight_mode": self.mode,
            "battery_remaining": int(self.battery_pct),
            "battery_voltage": self.battery_volt,
            "gps_satellites": 18,
            "ekf_status": "READY",
            "armed": self.armed,
            "is_virtual_sitl": True,
            "home_lat": self.home_lat,
            "home_lon": self.home_lon,
            "home_alt": self.home_alt
        })

        self.dm.callback("STATUS", True)
        self.dm.callback("VEHICLE_TYPE", self.dm.vehicle.get_vehicle_type_name())
        self.dm.callback("LOG", f"🟢 [내장 3D 가상 SITL] 연결 완료! (총 {len(self.dm.vehicle.params)}개 파라미터 활성화)")

        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def stop(self):
        self.running = False
        self.armed = False
        if self.replaying:
            self.stop_replay()

    # ==========================================================
    # [신규] 비행 로그(.jsonl) 시뮬레이터 리플레이 기능
    # ==========================================================
    def start_replay(self, file_path: str, speed: float = 1.0):
        """저장된 .jsonl 비행 로그를 읽어 시간순·배속으로 프론트엔드에 재생"""
        if not os.path.isfile(file_path):
            return {"status": "error", "message": "로그 파일을 찾을 수 없습니다."}

        if self.running:
            self.running = False
        if self.replaying:
            self.stop_replay()
            time.sleep(0.1)

        safe_speed = max(0.25, min(10.0, float(speed)))
        self.replaying = True
        self.dm.connected = True
        self.dm.latest_telemetry["is_replay"] = True

        self._replay_thread = threading.Thread(
            target=self._replay_loop,
            args=(file_path, safe_speed),
            daemon=True
        )
        self._replay_thread.start()

        filename = os.path.basename(file_path)
        self.dm.callback("STATUS", True)
        self.dm.callback("LOG", f"▶️ [리플레이 시작] {filename} ({safe_speed}배속)")
        return {"status": "playing", "file": filename, "speed": safe_speed}

    def stop_replay(self):
        """진행 중인 비행 로그 리플레이 중지"""
        if not self.replaying:
            return
        self.replaying = False
        self.dm.latest_telemetry["is_replay"] = False
        self.dm.callback("LOG", "⏹ [리플레이 중지]")

    def _replay_loop(self, file_path: str, speed: float):
        try:
            with open(file_path, "r", encoding="utf-8") as f:
                entries = []
                for line in f:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        entries.append(json.loads(line))
                    except Exception:
                        continue

            if not entries:
                self.dm.callback("LOG", "⚠️ [리플레이] 재생할 데이터가 비어 있습니다.")
                self.replaying = False
                return

            prev_t = float(entries[0].get("t", 0.0))
            for entry in entries:
                if not self.replaying:
                    break

                cur_t = float(entry.get("t", prev_t))
                delay = max(0.0, (cur_t - prev_t) / speed)
                prev_t = cur_t

                if delay > 0:
                    time.sleep(min(delay, 2.0))

                if not self.replaying:
                    break

                ev_type = entry.get("type")
                data = entry.get("data", {})

                if ev_type == "GPS":
                    lat = float(data.get("lat", self.lat))
                    lon = float(data.get("lon", self.lon))
                    alt = float(data.get("alt", 0.0))
                    hdg = float(data.get("hdg", 0.0))

                    self.lat, self.lon, self.rel_alt, self.heading = lat, lon, alt, hdg
                    self.dm.vehicle.current_lat = lat
                    self.dm.vehicle.current_lon = lon
                    self.dm.vehicle.current_alt = alt
                    self.dm.latest_telemetry.update({
                        "lat": round(lat, 7),
                        "lon": round(lon, 7),
                        "rel_alt": round(alt, 2),
                        "heading": round(hdg, 1)
                    })
                    self.dm.callback("GPS", {
                        "lat": lat,
                        "lon": lon,
                        "alt": alt,
                        "rel_alt": alt,
                        "hdg": hdg
                    })

                elif ev_type == "HEARTBEAT":
                    mode = data.get("mode", "UNKNOWN")
                    armed = bool(data.get("armed", False))
                    self.mode = mode
                    self.armed = armed
                    self.dm.latest_telemetry["flight_mode"] = mode
                    self.dm.latest_telemetry["armed"] = armed
                    self.dm.callback("MODE", mode)

                elif ev_type == "SYS_STATUS":
                    batt = int(data.get("battery", -1))
                    volt = float(data.get("voltage", 0.0))
                    curr = float(data.get("current", 0.0))
                    if batt >= 0:
                        self.dm.latest_telemetry["battery_remaining"] = batt
                        self.dm.callback("BATTERY", batt)
                    self.dm.latest_telemetry["battery_voltage"] = volt
                    self.dm.latest_telemetry["battery_current"] = curr

                elif ev_type == "VFR_HUD":
                    self.throttle_pct = int(data.get("throttle", 0))
                    self.dm.latest_telemetry["throttle_pct"] = self.throttle_pct

                elif ev_type == "ATTITUDE":
                    self.dm.latest_telemetry["roll"] = data.get("roll", 0.0)
                    self.dm.latest_telemetry["pitch"] = data.get("pitch", 0.0)
                    self.dm.latest_telemetry["yaw"] = data.get("yaw", 0.0)

                elif ev_type == "STATUSTEXT":
                    text = data.get("text", "")
                    if text:
                        self.dm.callback("LOG", f"[REPLAY FC] {text}")

            if self.replaying:
                self.replaying = False
                self.dm.latest_telemetry["is_replay"] = False
                self.dm.callback("LOG", "✅ [리플레이 완료] 비행 로그 재생이 끝났습니다.")
        except Exception as e:
            self.replaying = False
            self.dm.latest_telemetry["is_replay"] = False
            self.dm.callback("LOG", f"❌ [리플레이 오류] {str(e)}")

    def set_home(self, lat: float, lon: float, alt: float = 50.0):
        self.home_lat = lat
        self.home_lon = lon
        self.home_alt = alt
        if not self.armed:
            self.lat = lat
            self.lon = lon
            self.rel_alt = 0.0

    def load_mission(self, waypoints: list):
        """VWorld 3D 지도의 웨이포인트 리스트 수신"""
        self.mission_waypoints = list(waypoints) if waypoints else []
        self.wp_index = 0
        if self.mission_waypoints:
            first = next(iter(self.mission_waypoints))
            base_h = float(first.get("roofBase", first.get("base_height_m", 111.0)))
            takeoff_amsl = float(first.get("alt", base_h + 40.0))
            self.set_home(
                float(first.get("lat", self.home_lat)),
                float(first.get("lon", self.home_lon)),
                base_h
            )
            self.target_alt = max(10.0, takeoff_amsl - base_h)
            self.dm.callback("LOG", f"📋 [3D SITL] 경로 {len(self.mission_waypoints)}개 동기화 (출발 {base_h:.0f}m → 관제고도 {takeoff_amsl:.0f}m)")
            
    def handle_command(self, cmd: str):
        if cmd == "ARM":
            arm_min_volt = self._get_param("BATT_ARM_VOLT", 0.0)
            if arm_min_volt > 0 and self.battery_volt < arm_min_volt:
                self.dm.callback("LOG", f"🚨 [SITL 시동 거부] 현재 전압({self.battery_volt:.1f}V) < BATT_ARM_VOLT({arm_min_volt:.1f}V)")
                return False
            self.armed = True
            self.mode = "GUIDED"
            self.fence_triggered = False
            self.batt_low_triggered = False
            self.batt_crt_triggered = False
            self.dm.callback("LOG", "⚡ [3D SITL] 모터 시동(ARMED) 완료")
            return True

        elif cmd == "DISARM":
            self.armed = False
            self.mode = "STANDBY"
            self.speed_mps = 0.0
            self.throttle_pct = 0
            self.fast_drain_mode = False
            self.battery_pct = 100.0
            self.battery_volt = 16.8
            self.fence_triggered = False
            self.batt_low_triggered = False
            self.batt_crt_triggered = False
            self.dm.callback("LOG", "🛑 [3D SITL] 초기화 및 배터리 완충(16.8V) 복구")

        elif cmd == "DRAIN_BATT":
            self.fast_drain_mode = not self.fast_drain_mode
            state_txt = "ON (초고속 방전 시작)" if self.fast_drain_mode else "OFF (정상 소모)"
            self.dm.callback("LOG", f"⚡ [배터리 방전 테스트] {state_txt}")

        elif cmd == "TAKEOFF":
            if not self.armed and not self.handle_command("ARM"):
                return
            self.mode = "TAKEOFF"
            if self.target_alt <= 0:
                self.target_alt = 30.0
            self.dm.callback("LOG", f"🛫 [3D SITL] 이륙 상승 시작 (목표 상대고도: +{self.target_alt:.0f}m)")

        elif cmd == "MISSION_START":
            if not self.mission_waypoints:
                self.dm.callback("LOG", "⚠️ [3D SITL] 업로드된 웨이포인트가 없습니다.")
                return
            if not self.armed and not self.handle_command("ARM"):
                return
            self.wp_index = 0
            self.mode = "AUTO"
            self.dm.callback("LOG", "🚀 [3D SITL] Setting 파라미터 기반 자율비행(AUTO) 시작!")

        elif cmd == "RTH" or cmd == "RTL":
            self.mode = "RTL"
            rtl_alt_cm = self._get_param("RTL_ALT", 1500.0)
            self.target_alt = max(self.rel_alt, rtl_alt_cm / 100.0)
            self.dm.callback("LOG", f"🏠 [3D SITL] 자동 귀환(RTL) 발동 (설정 RTL_ALT: {rtl_alt_cm/100.0:.1f}m)")

        elif cmd == "LAND":
            self.mode = "LAND"
            self.dm.callback("LOG", "🛬 [3D SITL] 현재 위치 수직 착륙(LAND) 시작")

        elif cmd == "EMERGENCY_KILL":
            self.armed = False
            self.rel_alt = 0.0
            self.mode = "EMERGENCY_STOP"
            self.dm.callback("LOG", "🚨 [3D SITL] 비상 모터 정지(KILL) 실행")

    def _horiz_dist_from_home(self) -> float:
        meters_per_deg_lat = 111320.0
        meters_per_deg_lon = 111320.0 * math.cos(math.radians(self.home_lat))
        dn = (self.lat - self.home_lat) * meters_per_deg_lat
        de = (self.lon - self.home_lon) * meters_per_deg_lon
        return math.hypot(dn, de)

    def _move_towards(self, target_lat, target_lon, target_rel_alt, max_speed_mps, dt, radius_m=2.0, custom_dn_spd=None):
        meters_per_deg_lat = 111320.0
        meters_per_deg_lon = 111320.0 * math.cos(math.radians(self.lat))

        d_north = (target_lat - self.lat) * meters_per_deg_lat
        d_east = (target_lon - self.lon) * meters_per_deg_lon
        horiz_dist = math.hypot(d_north, d_east)
        d_alt = target_rel_alt - self.rel_alt

        if horiz_dist > 0.3:
            self.heading = (math.degrees(math.atan2(d_east, d_north)) + 360.0) % 360.0
            step = min(horiz_dist, max_speed_mps * dt)
            self.lat += (d_north / horiz_dist * step) / meters_per_deg_lat
            self.lon += (d_east / horiz_dist * step) / meters_per_deg_lon
            self.speed_mps = max_speed_mps
        else:
            self.speed_mps = 0.0

        up_spd = self._get_param("WPNAV_SPEED_UP", 250.0) / 100.0
        dn_spd = custom_dn_spd if custom_dn_spd is not None else (self._get_param("WPNAV_SPEED_DN", 150.0) / 100.0)
        climb_rate = up_spd if d_alt >= 0 else dn_spd

        if abs(d_alt) > 0.05:
            alt_step = math.copysign(min(abs(d_alt), max(0.3, climb_rate) * dt), d_alt)
            self.rel_alt = max(0.0, self.rel_alt + alt_step)
            if horiz_dist <= 0.3:
                self.speed_mps = climb_rate

        return horiz_dist <= radius_m and abs(d_alt) < 0.8
    
    def _loop(self):
        dt = 0.05  # 20Hz
        tick = 0
        while self.running:
            time.sleep(dt)
            tick += 1

            wp_speed_mps = max(1.0, self._get_param("WPNAV_SPEED", 500.0) / 100.0)
            wp_radius_m = max(1.0, self._get_param("WPNAV_RADIUS", 200.0) / 100.0)
            land_speed_mps = max(0.3, self._get_param("LAND_SPEED", 50.0) / 100.0)
            rtl_alt_final_m = max(0.0, self._get_param("RTL_ALT_FINAL", 0.0) / 100.0)

            fence_enable = self._get_param("FENCE_ENABLE", 1.0)
            fence_alt_max = self._get_param("FENCE_ALT_MAX", 150.0)
            fence_radius = self._get_param("FENCE_RADIUS", 300.0)

            batt_low = self._get_param("BATT_LOW_VOLT", 14.2)
            batt_crt = self._get_param("BATT_CRT_VOLT", 13.5)

            if self.armed:
                drain_rate = 8.0 if self.fast_drain_mode else 0.015
                self.battery_pct = max(0.0, self.battery_pct - drain_rate * dt)
                self.battery_volt = round(13.0 + (self.battery_pct / 100.0) * 3.8, 2)

                # 1) 지오펜스(고도 상한 & 수평 반경) 실시간 감시 -> 초과 시 자동 RTL
                home_dist = self._horiz_dist_from_home()
                if fence_enable > 0 and not self.fence_triggered and self.mode in ("AUTO", "TAKEOFF", "GUIDED", "LOITER"):
                    if self.rel_alt > fence_alt_max:
                        self.fence_triggered = True
                        self.dm.callback("LOG", f"🚨 [지오펜스 고도 위반] {self.rel_alt:.1f}m > FENCE_ALT_MAX({fence_alt_max:.0f}m)! 자동 RTL!")
                        self.handle_command("RTL")
                    elif fence_radius > 0 and home_dist > fence_radius:
                        self.fence_triggered = True
                        self.dm.callback("LOG", f"🚨 [지오펜스 반경 위반] {home_dist:.1f}m > FENCE_RADIUS({fence_radius:.0f}m)! 자동 RTL!")
                        self.handle_command("RTL")

                # 2) 2단계 배터리 페일세이프 (1차 LOW -> RTL / 2차 CRT -> 즉시 LAND)
                if not self.batt_crt_triggered and batt_crt > 0 and self.battery_volt <= batt_crt and self.mode != "LAND":
                    self.batt_crt_triggered = True
                    self.dm.callback("LOG", f"🔋 [2차 긴급 저전압] {self.battery_volt}V ≤ BATT_CRT_VOLT({batt_crt}V)! 즉시 강제 착륙(LAND)!")
                    self.handle_command("LAND")
                elif not self.batt_low_triggered and batt_low > 0 and self.battery_volt <= batt_low and self.mode == "AUTO":
                    self.batt_low_triggered = True
                    self.dm.callback("LOG", f"⚠️ [1차 저전압 경고] {self.battery_volt}V ≤ BATT_LOW_VOLT({batt_low}V)! 자동 귀환(RTL) 발동!")
                    self.handle_command("RTL")

                # 3) 비행 모드별 기동 처리
                if self.mode == "TAKEOFF":
                    self.throttle_pct = 58
                    if self._move_towards(self.home_lat, self.home_lon, self.target_alt, wp_speed_mps, dt, radius_m=1.5):
                        self.mode = "LOITER"
                        self.dm.callback("LOG", f"✅ [3D SITL] 이륙 완료 ({self.rel_alt:.1f}m 호버링 유지)")

                elif self.mode == "LOITER":
                    self.throttle_pct = 42
                    self.speed_mps = 0.0

                elif self.mode == "AUTO" and self.mission_waypoints:
                    self.throttle_pct = 55
                    current_wp = self.mission_waypoints[self.wp_index] if self.wp_index < len(self.mission_waypoints) else None

                    if current_wp is None:
                        self.mode = "LAND"
                        continue

                    t_lat = float(current_wp.get("lat", self.home_lat))
                    t_lon = float(current_wp.get("lon", self.home_lon))
                    t_amsl = float(current_wp.get("alt", self.home_alt + 40.0))
                    t_rel = max(5.0, t_amsl - self.home_alt)

                    if self.wp_index == 0:
                        climbed = self._move_towards(self.home_lat, self.home_lon, t_rel, wp_speed_mps, dt, radius_m=2.0)
                        if climbed:
                            if len(self.mission_waypoints) > 1:
                                self.wp_index = 1
                                self.dm.callback("LOG", f"🛫 [3D SITL] 관제고도({t_amsl:.0f}m) 도달! WP_1으로 순항 시작")
                            else:
                                self.mode = "LOITER"
                    else:
                        is_last = (self.wp_index >= len(self.mission_waypoints) - 1)
                        active_radius = 1.5 if is_last else wp_radius_m
                        arrived = self._move_towards(t_lat, t_lon, t_rel, wp_speed_mps, dt, radius_m=active_radius)
                        if arrived:
                            if not is_last:
                                self.wp_index += 1
                                self.dm.callback("LOG", f"📍 [3D SITL] 경유지 통과 -> 다음 노드로 이동 (속도 {wp_speed_mps:.1f}m/s)")
                            else:
                                self.dm.callback("LOG", "🎯 [3D SITL] 목적지 도착! 착륙 시작")
                                self.mode = "LAND"

                elif self.mode == "RTL":
                    self.throttle_pct = 48
                    arrived_home = self._move_towards(self.home_lat, self.home_lon, self.target_alt, wp_speed_mps, dt, radius_m=1.5)
                    if arrived_home:
                        if rtl_alt_final_m > 0.5:
                            self.target_alt = rtl_alt_final_m
                            self.mode = "LOITER"
                            self.rel_alt = rtl_alt_final_m
                            self.dm.callback("LOG", f"🏠 [3D SITL] 홈 복귀 완료! RTL_ALT_FINAL({rtl_alt_final_m:.1f}m) 상공 대기")
                        else:
                            self.mode = "LAND"

                elif self.mode == "LAND":
                    self.throttle_pct = 28
                    active_dn = land_speed_mps if self.rel_alt <= 10.0 else None
                    self._move_towards(self.lat, self.lon, 0.0, 2.0, dt, radius_m=1.0, custom_dn_spd=active_dn)
                    if self.rel_alt <= 0.15:
                        self.rel_alt = 0.0
                        self.armed = False
                        self.fast_drain_mode = False
                        self.mode = "STANDBY"
                        self.throttle_pct = 0
                        self.dm.callback("LOG", "🛬 [3D SITL] 착륙 및 시동 해제 완료!")
            else:
                self.throttle_pct = 0
                self.speed_mps = 0.0

            # 호버링 실측 샘플러 연동
            if self.armed and self.rel_alt >= 0.5 and 15 <= self.throttle_pct <= 85:
                self.dm.latest_telemetry["hover_is_sampling"] = True
                self.dm._hover_throttle_samples.append(self.throttle_pct / 100.0)
                if len(self.dm._hover_throttle_samples) > 600:
                    self.dm._hover_throttle_samples = self.dm._hover_throttle_samples[-600:]
                avg_v = sum(self.dm._hover_throttle_samples) / len(self.dm._hover_throttle_samples)
                self.dm.latest_telemetry["hover_throttle_avg"] = round(avg_v, 4)
                self.dm.latest_telemetry["hover_sample_count"] = len(self.dm._hover_throttle_samples)
            else:
                self.dm.latest_telemetry["hover_is_sampling"] = False

            # 4Hz 주기로 프론트엔드 3D 지도 및 텔레메트리 송출
            if tick % 5 == 0:
                amsl_alt = round(self.home_alt + self.rel_alt, 2)
                self.dm.vehicle.current_lat = self.lat
                self.dm.vehicle.current_lon = self.lon
                self.dm.vehicle.current_alt = self.rel_alt

                self.dm.latest_telemetry.update({
                    "flight_mode": self.mode,
                    "armed": self.armed,
                    "battery_remaining": int(self.battery_pct),
                    "battery_voltage": self.battery_volt,
                    "throttle_pct": self.throttle_pct,
                    "speed_mps": round(self.speed_mps, 1),
                    "lat": round(self.lat, 7),
                    "lon": round(self.lon, 7),
                    "rel_alt": round(self.rel_alt, 2),
                    "amsl_alt": amsl_alt,
                    "heading": round(self.heading, 1),
                    "home_lat": round(self.home_lat, 7),
                    "home_lon": round(self.home_lon, 7),
                    "home_alt": round(self.home_alt, 2)
                })

                self.dm.callback("MODE", self.mode)
                self.dm.callback("BATTERY", int(self.battery_pct))
                self.dm.callback("GPS", {
                    "lat": self.lat,
                    "lon": self.lon,
                    "alt": amsl_alt,
                    "rel_alt": self.rel_alt,
                    "hdg": self.heading
                })