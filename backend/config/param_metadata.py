# # backend/config/param_metadata.py
# import os
# import json
# import requests
# import xml.etree.ElementTree as ET
# from pathlib import Path
# from typing import Dict, Any, Tuple
# from datetime import datetime

# # ==========================================================
# # 🛡️ 캘리브레이션 및 하드웨어 고유 보정값 강제 보호 규칙
# # ==========================================================
# CALIB_PROTECTED_PREFIXES = (
#     "INS_ACCOFFS", "INS_ACCSCAL", "INS_ACC2OFFS", "INS_ACC2SCAL", "INS_ACC3OFFS", "INS_ACC3SCAL",
#     "INS_GYROFFS", "INS_GYR2OFFS", "INS_GYR3OFFS",
#     "COMPASS_OFS", "COMPASS_DIA", "COMPASS_ODI", "COMPASS_MOT", "COMPASS_SCALE",
#     "BARO1_GND_PRESS", "BARO2_GND_PRESS", "BARO3_GND_PRESS",
#     "BATT_AMP_PERVLT", "BATT_VOLT_MULT", "BATT2_AMP_PERVLT", "BATT2_VOLT_MULT",
#     "SYSID_THISMAV", "BRD_SERIAL_NUM",
#     # PX4 캘리브레이션 파라미터
#     "CAL_ACC", "CAL_GYRO", "CAL_MAG", "CAL_BARO", "CAL_AIR", "MAV_SYS_ID"
# )

# def is_calib_protected(param_id: str) -> bool:
#     """센서/조종기/기체 고유 보정값 여부 판별 (기본값 복원 및 타 기체 복사 시 강제 보호)"""
#     upper_id = param_id.upper()
#     if upper_id.startswith(CALIB_PROTECTED_PREFIXES):
#         return True
#     # RC1_MIN ~ RC16_MAX, RC*_TRIM, RC*_DZ 보호
#     if upper_id.startswith("RC") and any(upper_id.endswith(suf) for suf in ("_MIN", "_MAX", "_TRIM", "_DZ")):
#         prefix_part = upper_id.split("_")
#         if prefix_part[2:] and prefix_part[2:].isdigit():
#             return True
#     return False


# class OfficialMetadataService:
#     def __init__(self, cache_dir: str = "config/metadata_cache"):
#         self.cache_dir = Path(cache_dir).resolve()
#         self.cache_dir.mkdir(parents=True, exist_ok=True)
#         self._memory_cache: Dict[str, Dict[str, Any]] = {}

#     def get_metadata(self, autopilot: str, frame: str = "Quadcopter") -> Dict[str, Dict[str, Any]]:
#         """공식 메타데이터(default, min, max, unit, description) 로드 (로컬 캐시 우선, 없으면 온라인 다운로드)"""
#         ap = autopilot.lower()
#         cache_key = f"{ap}_{frame.lower()}"
#         if cache_key in self._memory_cache:
#             return self._memory_cache[cache_key]

#         cache_file = self.cache_dir / f"{cache_key}.json"
#         if cache_file.exists():
#             try:
#                 with open(cache_file, "r", encoding="utf-8") as f:
#                     data = json.load(f)
#                     self._memory_cache[cache_key] = data
#                     return data
#             except Exception:
#                 pass

#         # 온라인 공식 메타데이터 수집 시도 (실패 시 빈 딕셔너리 반환 -> 기체 초기값 폴백)
#         parsed = {}
#         if "px4" in ap:
#             parsed = self._fetch_px4_metadata()
#         else:
#             parsed = self._fetch_ardupilot_metadata(frame)

#         if parsed:
#             with open(cache_file, "w", encoding="utf-8") as f:
#                 json.dump(parsed, f, indent=2, ensure_ascii=False)
#             self._memory_cache[cache_key] = parsed

#         return parsed

#     def _fetch_ardupilot_metadata(self, frame: str) -> Dict[str, Dict[str, Any]]:
#         vehicle_map = {
#             "quadcopter": "Copter", "hexacopter": "Copter", "octocopter": "Copter",
#             "vtol": "Plane", "plane": "Plane", "rover": "Rover"
#         }
#         v_folder = vehicle_map.get(frame.lower(), "Copter")
#         urls = [
#             f"https://autotest.ardupilot.org/Parameters/{v_folder}/apm.pdef.xml",
#             f"https://autotest.ardupilot.org/Parameters/versioned/{v_folder}/stable-4.5.2/apm.pdef.xml"
#         ]
#         result = {}
#         for url in urls:
#             try:
#                 resp = requests.get(url, timeout=15)
#                 if resp.status_code != 200:
#                     continue
#                 root = ET.fromstring(resp.content)
#                 for param_el in root.findall(".//param"):
#                     raw_name = param_el.get("name", "")
#                     p_name = raw_name.split(":")[-1].strip()
#                     if not p_name:
#                         continue

#                     default_val = None
#                     p_min, p_max, p_unit = None, None, ""
#                     for field in param_el.findall("field"):
#                         fname = field.get("name", "")
#                         ftext = (field.text or "").strip()
#                         if fname == "Default":
#                             try:
#                                 default_val = float(ftext)
#                             except ValueError:
#                                 pass
#                         elif fname == "Range" and " " in ftext:
#                             parts = ftext.split()
#                             if len(parts) >= 2:
#                                 try:
#                                     p_min, p_max = float(parts), float(parts)
#                                 except ValueError:
#                                     pass
#                         elif fname == "Units":
#                             p_unit = ftext

#                     result[p_name] = {
#                         "default": default_val,
#                         "min": p_min,
#                         "max": p_max,
#                         "unit": p_unit,
#                         "description": (param_el.get("documentation") or param_el.get("humanName") or "").strip()
#                     }
#                 if result:
#                     break
#             except Exception as e:
#                 print(f"[Metadata] 로드 실패 ({url}): {e}")
#                 continue
#         return result

#     def _fetch_px4_metadata(self) -> Dict[str, Dict[str, Any]]:
#         url = "https://githubusercontent.com"
#         result = {}
#         try:
#             resp = requests.get(url, timeout=8)
#             if resp.status_code != 200:
#                 return {}
#             raw = resp.json()
#             for item in raw.get("parameters", []):
#                 p_name = item.get("name")
#                 if not p_name:
#                     continue
#                 result[p_name] = {
#                     "default": float(item["default"]) if item.get("default") is not None else None,
#                     "min": float(item["min"]) if item.get("min") is not None else None,
#                     "max": float(item["max"]) if item.get("max") is not None else None,
#                     "unit": item.get("units", ""),
#                     "description": item.get("shortDesc") or item.get("longDesc") or ""
#                 }
#         except Exception:
#             pass
#         return result

#     def build_mingled_default_snapshot(
#         self,
#         initial_params: Dict[str, float],
#         autopilot: str,
#         firmware_version: str,
#         frame: str,
#         serial_id: str
#     ) -> Dict[str, Any]:
#         """기체 초기 파라미터(990개) + 공식 메타데이터(기본값/설명/범위) + 보호 플래그 융합"""
#         official_meta = self.get_metadata(autopilot, frame)
#         merged_params = {}

#         for key, drone_val in sorted(initial_params.items()):
#             meta_info = official_meta.get(key, {})
#             official_def = meta_info.get("default")
#             # 공식 기본값이 있으면 공식 기본값 사용, 없으면 기체 초기값 폴백
#             base_val = float(official_def) if official_def is not None else float(drone_val)

#             merged_params[key] = {
#                 "value": base_val,
#                 "type": "INT32" if float(base_val).is_integer() else "FLOAT",
#                 "min": meta_info.get("min"),
#                 "max": meta_info.get("max"),
#                 "unit": meta_info.get("unit", ""),
#                 "description": meta_info.get("description", ""),
#                 "is_calib_protected": is_calib_protected(key)
#             }

#         return {
#             "meta": {
#                 "autopilot": autopilot,
#                 "firmware_version": firmware_version,
#                 "vehicle_type": frame,
#                 "serial_id": serial_id,
#                 "version": "v0.0.0-default",
#                 "is_system_default": True,
#                 "description": "공식 메타데이터 + 기체 초기 스냅샷 융합 기준 버전 (삭제 불가)",
#                 "created_at": datetime.now().isoformat()
#             },
#             "parameters": merged_params
#         }





import json
import requests
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Dict, Any
from datetime import datetime

CALIB_PROTECTED_PREFIXES = (
    "INS_ACCOFFS", "INS_ACCSCAL", "INS_ACC2OFFS", "INS_ACC2SCAL", "INS_ACC3OFFS", "INS_ACC3SCAL",
    "INS_GYROFFS", "INS_GYR2OFFS", "INS_GYR3OFFS",
    "COMPASS_OFS", "COMPASS_DIA", "COMPASS_ODI", "COMPASS_MOT", "COMPASS_SCALE",
    "BARO1_GND_PRESS", "BARO2_GND_PRESS", "BARO3_GND_PRESS",
    "BATT_AMP_PERVLT", "BATT_VOLT_MULT", "BATT2_AMP_PERVLT", "BATT2_VOLT_MULT",
    "SYSID_THISMAV", "BRD_SERIAL_NUM",
    "CAL_ACC", "CAL_GYRO", "CAL_MAG", "CAL_BARO", "CAL_AIR", "MAV_SYS_ID"
)

def is_calib_protected(param_id: str) -> bool:
    upper_id = param_id.upper()
    if upper_id.startswith(CALIB_PROTECTED_PREFIXES):
        return True
    if upper_id.startswith("RC") and any(upper_id.endswith(suf) for suf in ("_MIN", "_MAX", "_TRIM", "_DZ")):
        prefix_part = upper_id.split("_")[0]
        if prefix_part[2:] and prefix_part[2:].isdigit():
            return True
    return False


class OfficialMetadataService:
    def __init__(self, cache_dir: str = "config/metadata_cache"):
        self.cache_dir = Path(cache_dir).resolve()
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self._memory_cache: Dict[str, Dict[str, Any]] = {}

    def get_metadata(self, autopilot: str, frame: str = "Quadcopter") -> Dict[str, Dict[str, Any]]:
        ap = autopilot.lower()
        cache_key = f"{ap}_{frame.lower()}"
        if cache_key in self._memory_cache and self._memory_cache[cache_key]:
            return self._memory_cache[cache_key]

        cache_file = self.cache_dir / f"{cache_key}.json"
        ko_file = self.cache_dir / f"{cache_key}_ko.json"
        data = {}

        if cache_file.exists():
            try:
                with open(cache_file, "r", encoding="utf-8") as f:
                    data = json.load(f)
            except Exception:
                data = {}

        if not data:
            data = self._fetch_px4_metadata() if "px4" in ap else self._fetch_ardupilot_metadata(frame)
            if data:
                with open(cache_file, "w", encoding="utf-8") as f:
                    json.dump(data, f, indent=2, ensure_ascii=False)
                print(f"✅ [Metadata] {cache_key} 공식 메타데이터 {len(data)}개 캐싱 완료!")

        # 한국어 번역 파일(*_ko.json)이 있으면 자동으로 description_ko 필드 병합
        if data and ko_file.exists():
            try:
                with open(ko_file, "r", encoding="utf-8") as f:
                    ko_map = json.load(f)
                merged_count = 0
                for p_key, ko_desc in ko_map.items():
                    if p_key in data and ko_desc:
                        data[p_key]["description_ko"] = ko_desc
                        merged_count += 1
                print(f"🇰🇷 [Metadata] {cache_key}_ko 한국어 번역 {merged_count}개 병합 완료!")
            except Exception as e:
                print(f"⚠️ [Metadata] 한국어 번역 병합 실패: {e}")

        if data:
            self._memory_cache[cache_key] = data

        return data
    
    def _fetch_ardupilot_metadata(self, frame: str) -> Dict[str, Dict[str, Any]]:
        vehicle_map = {
            "quadcopter": "Copter", "hexacopter": "Copter", "octocopter": "Copter",
            "vtol": "Plane", "plane": "Plane", "rover": "Rover"
        }
        v_folder = vehicle_map.get(frame.lower(), "Copter")
        urls = [
            f"https://autotest.ardupilot.org/Parameters/{v_folder}/apm.pdef.xml",
            f"https://autotest.ardupilot.org/Parameters/versioned/{v_folder}/stable-4.5.2/apm.pdef.xml"
        ]
        result = {}
        headers = {"User-Agent": "Mozilla/5.0"}

        for url in urls:
            try:
                print(f"🌐 [Metadata] 다운로드 시도: {url}")
                resp = requests.get(url, headers=headers, timeout=20)
                if resp.status_code != 200:
                    print(f"❌ [Metadata] HTTP {resp.status_code}: {url}")
                    continue

                root = ET.fromstring(resp.content)
                
                for param_el in root.findall(".//param"):
                    raw_name = param_el.get("name", "")
                    p_name = raw_name.split(":")[-1].strip()
                    if not p_name:
                        continue

                    default_val = None
                    p_min, p_max, p_unit = None, None, ""
                    values_map = {}   # {"1": "1200", "57": "57600", ...}
                    bitmask_map = {}  # {"0": "All", "1": "Barometer", ...}

                    for field in param_el.findall("field"):
                        fname = field.get("name", "")
                        ftext = (field.text or "").strip()
                        if fname == "Default":
                            try:
                                default_val = float(ftext)
                            except ValueError:
                                pass
                        elif fname == "Range" and " " in ftext:
                            parts = ftext.split()
                            if len(parts) >= 2:
                                try:
                                    p_min, p_max = float(parts[0]), float(parts[1])
                                except ValueError:
                                    pass
                        elif fname == "Units":
                            p_unit = ftext
                        elif fname == "Values" and ftext:
                            for pair in ftext.split(","):
                                if ":" in pair:
                                    k_v, l_v = pair.split(":", 1)
                                    values_map[k_v.strip()] = l_v.strip()
                        elif fname == "Bitmask" and ftext:
                            for pair in ftext.split(","):
                                if ":" in pair:
                                    k_b, l_b = pair.split(":", 1)
                                    bitmask_map[k_b.strip()] = l_b.strip()

                    for val_el in param_el.findall(".//value"):
                        v_code = (val_el.get("code") or "").strip()
                        v_label = (val_el.text or "").strip()
                        if v_code and v_label:
                            values_map[v_code] = v_label

                    for bit_el in param_el.findall(".//bit"):
                        b_code = (bit_el.get("code") or "").strip()
                        b_label = (bit_el.text or "").strip()
                        if b_code and b_label:
                            bitmask_map[b_code] = b_label

                    human_name = (param_el.get("humanName") or "").strip()
                    doc_text = (param_el.get("documentation") or "").strip()
                    
                    import re
                    # values_map이 비어있지만 설명 본문에 "1:1200, 2:2400..." 형태의 범례가 적혀있는 경우 자동 추출
                    if not values_map and not bitmask_map and doc_text:
                        pairs = re.findall(r'(?:^|[\s,(])(-?\d+)\s*:\s*([A-Za-z0-9_./+-]+)', doc_text)
                        if len(pairs) >= 2:
                            for code_str, label_str in pairs:
                                values_map[code_str.strip()] = label_str.strip()
                                
                    full_desc = f"{human_name} — {doc_text}" if (human_name and doc_text and human_name.lower() not in doc_text.lower()) else (doc_text or human_name)

                    result[p_name] = {
                        "default": default_val,
                        "min": p_min,
                        "max": p_max,
                        "unit": p_unit,
                        "values": values_map,
                        "bitmask": bitmask_map,
                        "description": full_desc
                    }
                    
                if result:
                    break
            except Exception as e:
                print(f"❌ [Metadata] 파싱/연결 예외 ({url}): {e}")
                continue
        return result

    def _fetch_px4_metadata(self) -> Dict[str, Dict[str, Any]]:
        urls = [
            "https://amazonaws.com",
            "https://githubusercontent.com"
        ]
        result = {}
        for url in urls:
            try:
                resp = requests.get(url, timeout=15)
                if resp.status_code != 200:
                    continue
                raw = resp.json()
                for item in raw.get("parameters", []):
                    p_name = item.get("name")
                    if not p_name:
                        continue
                    result[p_name] = {
                        "default": float(item["default"]) if item.get("default") is not None else None,
                        "min": float(item["min"]) if item.get("min") is not None else None,
                        "max": float(item["max"]) if item.get("max") is not None else None,
                        "unit": item.get("units", ""),
                        "description": item.get("shortDesc") or item.get("longDesc") or ""
                    }
                if result:
                    break
            except Exception:
                continue
        return result

    def build_mingled_default_snapshot(
        self,
        initial_params: Dict[str, float],
        autopilot: str,
        firmware_version: str,
        frame: str,
        serial_id: str
    ) -> Dict[str, Any]:
        official_meta = self.get_metadata(autopilot, frame)
        merged_params = {}

        for key, drone_val in sorted(initial_params.items()):
            meta_info = official_meta.get(key, {})
            official_def = meta_info.get("default")
            base_val = float(official_def) if official_def is not None else float(drone_val)

            merged_params[key] = {
                "value": base_val,
                "type": "INT32" if float(base_val).is_integer() else "FLOAT",
                "min": meta_info.get("min"),
                "max": meta_info.get("max"),
                "unit": meta_info.get("unit", ""),
                "description": meta_info.get("description", ""),
                "is_calib_protected": is_calib_protected(key)
            }

        return {
            "meta": {
                "autopilot": autopilot,
                "firmware_version": firmware_version,
                "vehicle_type": frame,
                "serial_id": serial_id,
                "version": "v0.0.0-default",
                "is_system_default": True,
                "description": "공식 메타데이터 + 기체 초기 스냅샷 융합 기준 버전 (삭제 불가)",
                "created_at": datetime.now().isoformat()
            },
            "parameters": merged_params
        }
