import json
import re
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
EN_FILE = PROJECT_ROOT / "backend/config/metadata_cache/ardupilot_quadcopter.json"
KO_FILE = PROJECT_ROOT / "backend/config/metadata_cache/ardupilot_quadcopter_ko.json"
OUT_FILE = PROJECT_ROOT / "frontend/static/data/param_schema_ardupilot.json"

STEP_DEFINITIONS = [
    {
        "id": "STEP0",
        "title": "Step 0 · 기체 프레임 및 하드웨어 배선 (1순위 선행)",
        "relations": [
            {
                "groupTitle": "기체 구조 및 ESC 프로토콜 매핑 (프레임 확정 → 출력 신호 결정)",
                "formula": "FRAME_CLASS / FRAME_TYPE 확정 후 MOT_PWM_TYPE 결정",
                "items": [
                    {"key": "FRAME_CLASS", "role": "lead"},
                    {"key": "FRAME_TYPE", "role": "follow"},
                    {"key": "MOT_PWM_TYPE", "role": "follow"}
                ]
            },
            {
                "groupTitle": "시리얼 포트 프로토콜 → 통신 속도(Baud) 연동",
                "formula": "SERIALx_PROTOCOL 설정 시 해당 포트 통신 속도(BAUD) 후행 지정",
                "items": [
                    {"key": "SERIAL1_PROTOCOL", "role": "lead"}, {"key": "SERIAL1_BAUD", "role": "follow"},
                    {"key": "SERIAL2_PROTOCOL", "role": "lead"}, {"key": "SERIAL2_BAUD", "role": "follow"},
                    {"key": "SERIAL3_PROTOCOL", "role": "lead"}, {"key": "SERIAL3_BAUD", "role": "follow"},
                    {"key": "SERIAL4_PROTOCOL", "role": "lead"}, {"key": "SERIAL4_BAUD", "role": "follow"}
                ]
            },
            {
                "groupTitle": "주/보조 GPS 및 EKF 센서 소스 설정",
                "formula": "GPS_TYPE 활성화 → GPS_TYPE2 및 AHRS_EKF_TYPE 연동",
                "items": [
                    {"key": "GPS_TYPE", "role": "lead"}, {"key": "GPS_TYPE2", "role": "follow"},
                    {"key": "GPS_GNSS_MODE", "role": "follow"},
                    {"key": "AHRS_EKF_TYPE", "role": "lead"}, {"key": "EK3_ENABLE", "role": "follow"}
                ]
            }
        ]
    },
    {
        "id": "STEP1",
        "title": "Step 1 · 조종기(RC) 및 비행 모드 매핑 (2순위 선행)",
        "relations": [
            {
                "groupTitle": "조종기 기본 4채널 축 매핑",
                "formula": "Roll / Pitch / Throttle / Yaw 입력 채널 선행 매핑",
                "items": [
                    {"key": "RCMAP_ROLL", "role": "lead"}, {"key": "RCMAP_PITCH", "role": "lead"},
                    {"key": "RCMAP_THROTTLE", "role": "lead"}, {"key": "RCMAP_YAW", "role": "lead"}
                ]
            },
            {
                "groupTitle": "비행 모드 채널(선행) → 6단 모드 슬롯(결론)",
                "formula": "FLTMODE_CH 지정 후 PWM 구간별 FLTMODE1 ~ FLTMODE6 결정",
                "items": [
                    {"key": "FLTMODE_CH", "role": "lead"},
                    {"key": "FLTMODE1", "role": "follow"}, {"key": "FLTMODE2", "role": "follow"},
                    {"key": "FLTMODE3", "role": "follow"}, {"key": "FLTMODE4", "role": "follow"},
                    {"key": "FLTMODE5", "role": "follow"}, {"key": "FLTMODE6", "role": "follow"}
                ]
            }
        ]
    },
    {
        "id": "STEP2",
        "title": "Step 2 · 배터리 및 다중 페일세이프 안전 설정 (3순위)",
        "relations": [
            {
                "groupTitle": "시동 전 안전 검사(ARMING_CHECK) 및 지오펜스 한계",
                "formula": "FENCE_ENABLE 활성화 → FENCE_TYPE / ACTION / ALT_MAX / RADIUS 한계 설정",
                "items": [
                    {"key": "ARMING_CHECK", "role": "lead"}, {"key": "FENCE_ENABLE", "role": "lead"},
                    {"key": "FENCE_TYPE", "role": "follow"}, {"key": "FENCE_ACTION", "role": "follow"},
                    {"key": "FENCE_ALT_MAX", "role": "follow"}, {"key": "FENCE_RADIUS", "role": "follow"}
                ]
            },
            {
                "groupTitle": "배터리 모니터링 → 1단계(Low) · 2단계(Critical) 계층 페일세이프",
                "formula": "BATT_LOW_VOLT > BATT_CRT_VOLT (1단계 경고 후 2단계 긴급 착륙/귀환)",
                "items": [
                    {"key": "BATT_MONITOR", "role": "lead"}, {"key": "BATT_CAPACITY", "role": "follow"},
                    {"key": "BATT_LOW_VOLT", "role": "follow"}, {"key": "BATT_FS_LOW_ACT", "role": "follow"},
                    {"key": "BATT_CRT_VOLT", "role": "follow"}, {"key": "BATT_FS_CRT_ACT", "role": "follow"}
                ]
            },
            {
                "groupTitle": "통신 두절(RC / GCS) 및 EKF 이상 페일세이프",
                "formula": "FS_THR_ENABLE 활성 시 FS_THR_VALUE < RC3_MIN(보정 최소값) 조건 필수",
                "items": [
                    {"key": "FS_THR_ENABLE", "role": "lead"}, {"key": "FS_THR_VALUE", "role": "follow"},
                    {"key": "FS_GCS_ENABLE", "role": "lead"}, {"key": "FS_EKF_ACTION", "role": "lead"}
                ]
            }
        ]
    },
    {
        "id": "STEP3",
        "title": "Step 3 · 추력 · 기동 한계 및 항법 속도 설정 (4순위)",
        "relations": [
            {
                "groupTitle": "모터 스핀 부등식 및 호버링 추력 곡선",
                "formula": "부등식: MOT_SPIN_ARM < MOT_SPIN_MIN < MOT_THST_HOVER < MOT_SPIN_MAX",
                "items": [
                    {"key": "MOT_SPIN_ARM", "role": "lead"}, {"key": "MOT_SPIN_MIN", "role": "follow"},
                    {"key": "MOT_THST_HOVER", "role": "follow"}, {"key": "MOT_SPIN_MAX", "role": "follow"}
                ]
            },
            {
                "groupTitle": "배터리 전압 강하 자동 추력 보상 수식",
                "formula": "완충 전압(MOT_BAT_VOLT_MAX) ~ 방전 한계(MOT_BAT_VOLT_MIN) 구간 출력 보정",
                "items": [
                    {"key": "MOT_BAT_VOLT_MAX", "role": "lead"}, {"key": "MOT_BAT_VOLT_MIN", "role": "follow"}
                ]
            },
            {
                "groupTitle": "최대 기울기 및 로이터(Loiter) 속도 ↔ 제동 가속도 함수 관계",
                "formula": "LOIT_SPEED 증가 시 제동 거리 확보를 위해 LOIT_BRK_ACCEL / ACC_MAX 비례 증가",
                "items": [
                    {"key": "ANGLE_MAX", "role": "lead"}, {"key": "LOIT_SPEED", "role": "lead"},
                    {"key": "LOIT_ACC_MAX", "role": "follow"}, {"key": "LOIT_BRK_ACCEL", "role": "follow"},
                    {"key": "LOIT_ANG_MAX", "role": "follow"}
                ]
            },
            {
                "groupTitle": "자율비행(WP) · 자동귀환(RTL) · 착륙 속도 연동",
                "formula": "WPNAV_SPEED(순항) → RTL_ALT / RTL_SPEED(귀환) → LAND_SPEED(최종 접지)",
                "items": [
                    {"key": "WPNAV_SPEED", "role": "lead"}, {"key": "WPNAV_SPEED_UP", "role": "follow"},
                    {"key": "WPNAV_SPEED_DN", "role": "follow"}, {"key": "WPNAV_RADIUS", "role": "follow"},
                    {"key": "RTL_ALT", "role": "lead"}, {"key": "RTL_SPEED", "role": "follow"},
                    {"key": "RTL_ALT_FINAL", "role": "follow"}, {"key": "LAND_SPEED", "role": "follow"},
                    {"key": "PILOT_SPEED_UP", "role": "lead"}, {"key": "PILOT_SPEED_DN", "role": "follow"},
                    {"key": "PILOT_ACCEL_Z", "role": "follow"}
                ]
            }
        ]
    },
    {
        "id": "STEP4",
        "title": "Step 4 · 자세 · 위치 제어기(PID) 튜닝 (5순위 후행)",
        "relations": [
            {
                "groupTitle": "Roll 축: 각속도 내부 루프(선행) → 각도 외부 루프 · 가속도(결론)",
                "formula": "내부 Rate(P/I/D) 안정화 후 외부 Angle P 및 ACCEL_R_MAX 조정",
                "items": [
                    {"key": "ATC_RAT_RLL_P", "role": "lead"}, {"key": "ATC_RAT_RLL_I", "role": "lead"},
                    {"key": "ATC_RAT_RLL_D", "role": "lead"}, {"key": "ATC_ANG_RLL_P", "role": "follow"},
                    {"key": "ATC_ACCEL_R_MAX", "role": "follow"}
                ]
            },
            {
                "groupTitle": "Pitch 축: 각속도 내부 루프(선행) → 각도 외부 루프 · 가속도(결론)",
                "formula": "내부 Rate(P/I/D) 안정화 후 외부 Angle P 및 ACCEL_P_MAX 조정",
                "items": [
                    {"key": "ATC_RAT_PIT_P", "role": "lead"}, {"key": "ATC_RAT_PIT_I", "role": "lead"},
                    {"key": "ATC_RAT_PIT_D", "role": "lead"}, {"key": "ATC_ANG_PIT_P", "role": "follow"},
                    {"key": "ATC_ACCEL_P_MAX", "role": "follow"}
                ]
            },
            {
                "groupTitle": "Yaw 축: 각속도 내부 루프(선행) → 각도 외부 루프 · 가속도(결론)",
                "formula": "내부 Rate(P/I/D) 안정화 후 외부 Angle P 및 ACCEL_Y_MAX 조정",
                "items": [
                    {"key": "ATC_RAT_YAW_P", "role": "lead"}, {"key": "ATC_RAT_YAW_I", "role": "lead"},
                    {"key": "ATC_RAT_YAW_D", "role": "lead"}, {"key": "ATC_ANG_YAW_P", "role": "follow"},
                    {"key": "ATC_ACCEL_Y_MAX", "role": "follow"}
                ]
            },
            {
                "groupTitle": "위치/고도 제어기: 속도 루프(선행) → 위치 루프(결론)",
                "formula": "PSC_VELXY / VELZ 안정화 후 상위 PSC_POSXY / POSZ 게인 반영",
                "items": [
                    {"key": "PSC_VELXY_P", "role": "lead"}, {"key": "PSC_VELXY_I", "role": "lead"},
                    {"key": "PSC_POSXY_P", "role": "follow"}, {"key": "PSC_VELZ_P", "role": "lead"},
                    {"key": "PSC_POSZ_P", "role": "follow"}
                ]
            }
        ]
    },
    {
        "id": "STEP5",
        "title": "Step 5 · 임무 특화 및 주변장치 설정 (선택)",
        "relations": [
            {
                "groupTitle": "거리계(LiDAR/초음파) 및 지형 추종 연동",
                "formula": "RNGFND1_TYPE 활성 시 측정 범위(MIN/MAX_CM) 및 TERRAIN_ENABLE 연동",
                "items": [
                    {"key": "RNGFND1_TYPE", "role": "lead"}, {"key": "RNGFND1_MIN_CM", "role": "follow"},
                    {"key": "RNGFND1_MAX_CM", "role": "follow"}, {"key": "TERRAIN_ENABLE", "role": "follow"}
                ]
            },
            {
                "groupTitle": "짐벌(Mount) 및 카메라 트리거 장치",
                "formula": "임무 페이로드 장착 시 장치 타입 활성화",
                "items": [
                    {"key": "MNT1_TYPE", "role": "lead"}, {"key": "CAM1_TYPE", "role": "lead"}
                ]
            }
        ]
    }
]
SYSTEM_PREFIXES = (
    "INS_ACCOFFS", "INS_ACCSCAL", "INS_ACC2OFFS", "INS_ACC2SCAL", "INS_ACC3OFFS", "INS_ACC3SCAL",
    "INS_GYROFFS", "INS_GYR2OFFS", "INS_GYR3OFFS",
    "COMPASS_OFS", "COMPASS_DIA", "COMPASS_ODI", "COMPASS_MOT", "COMPASS_SCALE",
    "BARO1_GND_PRESS", "BARO2_GND_PRESS", "BARO3_GND_PRESS",
    "BATT_AMP_PERVLT", "BATT_VOLT_MULT", "BATT2_AMP_PERVLT", "BATT2_VOLT_MULT",
    "SYSID_THISMAV", "BRD_SERIAL_NUM",
    "CAL_ACC", "CAL_GYRO", "CAL_MAG", "CAL_BARO", "CAL_AIR", "MAV_SYS_ID"
)

def classify_param(key: str):
    u = key.upper()
    is_system = u.startswith(SYSTEM_PREFIXES) or bool(re.match(r"^RC\d+_(MIN|MAX|TRIM|DZ)$", u))

    measure_type = None
    if u.startswith(("INS_ACCOFFS", "INS_ACCSCAL", "INS_ACC2", "INS_ACC3", "INS_GYROFFS", "INS_GYR2", "INS_GYR3",
                     "COMPASS_OFS", "COMPASS_DIA", "COMPASS_ODI", "COMPASS_MOT", "COMPASS_SCALE",
                     "BARO1_GND_PRESS", "BARO2_GND_PRESS", "AHRS_TRIM", "CAL_")):
        measure_type = "SENSOR"
    elif re.match(r"^RC\d+_(MIN|MAX|TRIM|DZ)$", u) or u == "FS_THR_VALUE":
        measure_type = "RC"
    elif u.startswith(("BATT_VOLT_MULT", "BATT_AMP_PERVLT", "BATT2_VOLT_MULT", "BATT2_AMP_PERVLT")):
        measure_type = "BATTERY"
    elif u == "MOT_THST_HOVER" or u.startswith(("INS_HNTCH_FREQ", "ATC_RAT_")):
        measure_type = "FLIGHT"

    return {
        "mode": "MEASURE" if measure_type else "SETTING",
        "measure_type": measure_type,
        "is_system": is_system
    }

def build_static_schema():
    en_data = json.loads(EN_FILE.read_text(encoding="utf-8")) if EN_FILE.exists() else {}
    ko_data = json.loads(KO_FILE.read_text(encoding="utf-8")) if KO_FILE.exists() else {}

    params_schema = {}
    for k, meta in en_data.items():
        cls = classify_param(k)
        params_schema[k] = {
            "mode": cls["mode"],
            "measure_type": cls["measure_type"],
            "is_system": cls["is_system"],
            "default": meta.get("default"),
            "min": meta.get("min"),
            "max": meta.get("max"),
            "unit": meta.get("unit", ""),
            "values": meta.get("values", {}),
            "bitmask": meta.get("bitmask", {}),
            "desc_en": meta.get("description", ""),
            "desc_ko": ko_data.get(k, "")
        }

    bundle = {
        "schema_version": "1.0.0",
        "autopilot": "ardupilot",
        "steps": STEP_DEFINITIONS,
        "parameters": params_schema
    }

    OUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    OUT_FILE.write_text(json.dumps(bundle, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"✅ 오프라인 통합 스키마 JSON 생성 완료: {OUT_FILE} (총 {len(params_schema)}개 파라미터)")

if __name__ == "__main__":
    build_static_schema()