
# 1. 백엔드: Git 기반 버전 관리 모듈 (backend/param_manager.py)

# 표준 JSON 파일을 backend/params/{기체타입}/{펌웨어}/ 경로에 저장하고, 
# 자동으로 Git 커밋과 버전 리스트 조회, 롤백 데이터 반환을 처리하는 모듈입니다.
# (pip install GitPython 필요)


# 3. 업데이트: backend/param_manager.py 
# (4단계 시리얼 디렉터리 + 별칭 + 타 기체 조회 + v0.0.0-default 보호)

# params/{autopilot}/{fw_ver}/{frame}/{serial_id}/{version}.json 
# 4단계 구조를 지원하며, 기체 별칭(Alias) 관리, 동일 기종 내 타 기체 버전 조회, v0.0.0-default 자동 생성 및 삭제 차단 기능을 갖춘 전체 코드입니다.

# backend/param_manager.py
import os
import json
from pathlib import Path
from typing import Dict, Any, List, Optional
import git
from config.param_metadata import OfficialMetadataService

DEFAULT_VERSION_TAG = "v0.0.0-default"

class ParamManager:
    def __init__(self, base_dir: str = "params"):
        self.base_path = Path(base_dir).resolve()
        self.base_path.mkdir(parents=True, exist_ok=True)
        self.alias_file = self.base_path / "serial_aliases.json"
        self.meta_service = OfficialMetadataService()

        try:
            self.repo = git.Repo(self.base_path)
        except git.exc.InvalidGitRepositoryError:
            self.repo = git.Repo.init(self.base_path)
            with self.repo.config_writer() as cw:
                cw.set_value("user", "name", "SUNBEE-GCS")
                cw.set_value("user", "email", "gcs@sunbee.local")

    def _safe(self, text: str) -> str:
        return "".join(c for c in text if c.isalnum() or c in "._-") or "unknown"

    def _get_target_dir(self, autopilot: str, fw_ver: str, frame: str, serial_id: str) -> Path:
        target = (
            self.base_path
            / self._safe(autopilot.lower())
            / self._safe(fw_ver)
            / self._safe(frame)
            / self._safe(serial_id)
        )
        target.mkdir(parents=True, exist_ok=True)
        return target

    # ==========================================================
    # 🏷️ 기체 시리얼 번호 별칭(Alias) 관리 (예: FC_3A8F... -> 소방1호기)
    # ==========================================================
    def get_aliases(self) -> Dict[str, str]:
        if self.alias_file.exists():
            try:
                with open(self.alias_file, "r", encoding="utf-8") as f:
                    return json.load(f)
            except Exception:
                return {}
        return {}

    def set_alias(self, serial_id: str, alias: str) -> Dict[str, Any]:
        aliases = self.get_aliases()
        safe_sid = self._safe(serial_id)
        if alias.strip():
            aliases[safe_sid] = alias.strip()
        else:
            aliases.pop(safe_sid, None)
        with open(self.alias_file, "w", encoding="utf-8") as f:
            json.dump(aliases, f, indent=2, ensure_ascii=False)
        return {"status": "success", "serial_id": safe_sid, "alias": aliases.get(safe_sid, "")}

    # ==========================================================
    # 🛡️ 기체 최초 연동 시 v0.0.0-default 융합 기준 버전 자동 생성
    # ==========================================================
    def ensure_default_snapshot(
        self,
        autopilot: str,
        fw_ver: str,
        frame: str,
        serial_id: str,
        initial_params: Dict[str, float]
    ) -> bool:
        target_dir = self._get_target_dir(autopilot, fw_ver, frame, serial_id)
        default_file = target_dir / f"{DEFAULT_VERSION_TAG}.json"
        if default_file.exists() or not initial_params:
            return False

        mingled_json = self.meta_service.build_mingled_default_snapshot(
            initial_params=initial_params,
            autopilot=autopilot,
            firmware_version=fw_ver,
            frame=frame,
            serial_id=serial_id
        )
        self.save_snapshot(mingled_json)
        return True

    def get_all_meta_profiles(self) -> List[Dict[str, str]]:
        """저장소에 존재하는 모든 (autopilot, firmware_version, frame, serial_id) 조합 스캔"""
        profiles = []
        aliases = self.get_aliases()
        for json_file in self.base_path.glob("*/*/*/*/*.json"):
            parts = json_file.relative_to(self.base_path).parts
            if len(parts) == 5:
                sid = parts[3]
                entry = {
                    "autopilot": parts[0],
                    "firmware_version": parts[1],
                    "frame": parts[2],
                    "serial_id": sid,
                    "alias": aliases.get(sid, "")
                }
                if entry not in profiles:
                    profiles.append(entry)
        return profiles

    def save_snapshot(self, standard_json: Dict[str, Any]) -> Dict[str, Any]:
        meta = standard_json.get("meta", {})
        version = self._safe(meta.get("version", "v1.0.0"))
        autopilot = meta.get("autopilot", "ardupilot")
        fw_ver = meta.get("firmware_version", "unknown")
        frame = meta.get("vehicle_type", "Quadcopter")
        serial_id = meta.get("serial_id", "SITL_DEFAULT")
        desc = meta.get("description", "파라미터 스냅샷 저장")

        target_dir = self._get_target_dir(autopilot, fw_ver, frame, serial_id)
        file_path = target_dir / f"{version}.json"

        with open(file_path, "w", encoding="utf-8") as f:
            json.dump(standard_json, f, indent=2, ensure_ascii=False)

        rel_path = str(file_path.relative_to(self.base_path))
        self.repo.index.add([rel_path])
        self.repo.index.commit(f"[{autopilot}/{fw_ver}/{frame}/{serial_id}] {version}: {desc}")
        return {"status": "success", "version": version, "serial_id": serial_id}

    def list_versions(
        self,
        autopilot: str,
        fw_ver: str,
        frame: str,
        serial_id: str,
        include_peers: bool = False
    ) -> List[Dict[str, Any]]:
        """특정 시리얼 기체의 버전 목록 조회 (include_peers=True 시 동일 기종 내 타 기체 버전도 포함)"""
        versions = []
        aliases = self.get_aliases()
        safe_my_sid = self._safe(serial_id)

        if include_peers:
            frame_dir = self.base_path / self._safe(autopilot.lower()) / self._safe(fw_ver) / self._safe(frame)
            if not frame_dir.exists():
                return []
            scan_files = sorted(frame_dir.glob("*/*.json"), key=os.path.getmtime, reverse=True)
        else:
            target_dir = self._get_target_dir(autopilot, fw_ver, frame, serial_id)
            scan_files = sorted(target_dir.glob("*.json"), key=os.path.getmtime, reverse=True)

        for file_path in scan_files:
            try:
                owner_sid = file_path.parent.name
                with open(file_path, "r", encoding="utf-8") as f:
                    meta = json.load(f).get("meta", {})
                    ver_tag = meta.get("version", file_path.stem)
                    versions.append({
                        "version": ver_tag,
                        "serial_id": owner_sid,
                        "alias": aliases.get(owner_sid, ""),
                        "is_peer": (owner_sid != safe_my_sid),
                        "is_system_default": (ver_tag == DEFAULT_VERSION_TAG or meta.get("is_system_default", False)),
                        "description": meta.get("description", ""),
                        "created_at": meta.get("created_at", "")
                    })
            except Exception:
                continue

        # 내 기체의 v0.0.0-default는 항상 맨 아래 기준점으로 정렬
        versions.sort(key=lambda x: (x["is_peer"], x["version"] == DEFAULT_VERSION_TAG))
        return versions

    def load_version(self, autopilot: str, fw_ver: str, frame: str, serial_id: str, version: str) -> Dict[str, Any]:
        file_path = self._get_target_dir(autopilot, fw_ver, frame, serial_id) / f"{self._safe(version)}.json"
        if not file_path.exists():
            raise FileNotFoundError(f"버전 없음: {serial_id} / {version}")
        with open(file_path, "r", encoding="utf-8") as f:
            return json.load(f)

    def delete_version(self, autopilot: str, fw_ver: str, frame: str, serial_id: str, version: str) -> Dict[str, Any]:
        safe_ver = self._safe(version)
        if safe_ver == DEFAULT_VERSION_TAG:
            raise ValueError("공장 기본값 기준 버전(v0.0.0-default)은 삭제할 수 없습니다.")

        file_path = self._get_target_dir(autopilot, fw_ver, frame, serial_id) / f"{safe_ver}.json"
        if not file_path.exists():
            raise FileNotFoundError(f"삭제할 버전이 존재하지 않습니다: {version}")

        rel_path = str(file_path.relative_to(self.base_path))
        file_path.unlink()

        try:
            self.repo.index.remove([rel_path], working_tree=True)
            self.repo.index.commit(f"[{autopilot}/{fw_ver}/{frame}/{serial_id}] Delete version: {safe_ver}")
        except Exception:
            pass

        return {"status": "success", "deleted_version": safe_ver}
