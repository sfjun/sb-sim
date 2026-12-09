# 보내주신 실제 코드(base_drone.py, drone_factory.py, 
# quadcopter.py, vtol.py)와 SUNBEE DRONE UI 화면을 완벽히 확인했습니다!
# 이미 pymavlink 기반으로 attach_master()에서 
# param_request_list_send를 날리고, handle_param_value()로 
# self.params 딕셔너리에 파라미터를 모으는 핵심 로직이 아주 
# 깔끔하게 구현되어 있습니다. 
# 화면에 보이는 것처럼 미연결 시 데모 파라미터 13개가 그룹별로 렌더링되는 
# 구조까지 잡혀 있네요.
# 이제 기존 코드를 최대한 유지하면서, 
# 1) ArduPilot/PX4 자동 판별 및 통합 변환(ParamAdapter), 
# 2) UI에서 스냅샷(버전 저장)/롤백/비교가 가능한 연동 메서드를 
# 기존 코드에 자연스럽게 녹여낸 완성본을 제공해 드립니다.
# 1. 통합 파라미터 변환기 (backend/config/param_adapter.py)
# 기존 BaseDrone의 self.params(Dict[str, float])와 demo_params 구조를 그대로 입력받아 표준 JSON으로 감싸주고, 반대로 과거 버전 JSON을 기체에 덮어쓸 수 있도록 딕셔너리나 .param/.params 파일로 변환해 주는 모듈입니다.


# backend/config/param_adapter.py
from datetime import datetime
from typing import Dict, Any, Literal

AutopilotType = Literal["ardupilot", "px4"]

class ParamAdapter:
    """ArduPilot 및 PX4 파라미터를 표준 JSON 스키마로 상호 변환하는 어댑터"""

    @staticmethod
    def to_standard_json(
        raw_params: Dict[str, float],
        autopilot: AutopilotType,
        vehicle_type: str,
        firmware_version: str = "unknown",
        version_tag: str = "v1.0.0",
        description: str = "",
        airframe_info: Dict[str, Any] = None
    ) -> Dict[str, Any]:
        """BaseDrone의 self.params 딕셔너리를 AI/Git 관리용 표준 JSON 구조로 변환"""
        formatted_params = {}

        for key, val in raw_params.items():
            # 정수형과 실수형 구분 (향후 AI 모델 전처리 및 PX4 타입 매핑용)
            is_int = float(val).is_integer() and not key.endswith(("_P", "_I", "_D", "_VOLT", "_MAX", "_MIN"))
            p_type = "INT" if is_int else "FLOAT"
            
            formatted_params[key] = {
                "value": int(val) if is_int else round(float(val), 4),
                "type": p_type
            }

        return {
            "meta": {
                "version": version_tag,
                "autopilot": autopilot.lower(),
                "vehicle_type": vehicle_type,
                "firmware_version": firmware_version,
                "created_at": datetime.utcnow().isoformat() + "Z",
                "description": description,
                "flight_log_ref": None  # 추후 비행 로그(.bin/.ulg) 매핑 필드
            },
            "airframe": airframe_info or {},
            "parameters": formatted_params
        }

    @staticmethod
    def from_standard_json(standard_json: Dict[str, Any]) -> Dict[str, float]:
        """표준 JSON에서 BaseDrone.params에 바로 적용할 수 있는 {param_id: float} 딕셔너리 추출"""
        raw_params = {}
        for key, info in standard_json.get("parameters", {}).items():
            raw_params[key] = float(info["value"])
        return raw_params

    @staticmethod
    def to_raw_file(standard_json: Dict[str, Any]) -> str:
        """표준 JSON을 Mission Planner(.param) 또는 QGC(.params) 텍스트 파일 포맷으로 내보내기"""
        autopilot = standard_json["meta"]["autopilot"]
        params = standard_json["parameters"]
        lines = [f"# Exported from SUNBEE DRONE GCS (Version: {standard_json['meta']['version']})"]

        for key, info in params.items():
            val = info["value"]
            if autopilot == "ardupilot":
                lines.append(f"{key},{val}")
            elif autopilot == "px4":
                type_code = 6 if info["type"] == "INT" else 9  # 6: INT32, 9: FLOAT
                lines.append(f"1\t1\t{key}\t{val}\t{type_code}")

        return "\n".join(lines)