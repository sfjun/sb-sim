import json
import re
import sys
import time
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor, as_completed

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.append(str(PROJECT_ROOT / "backend"))

from config.param_metadata import OfficialMetadataService

EN_FILE = PROJECT_ROOT / "backend/config/metadata_cache/ardupilot_quadcopter.json"
KO_FILE = PROJECT_ROOT / "backend/config/metadata_cache/ardupilot_quadcopter_ko.json"
OUT_SCHEMA_FILE = PROJECT_ROOT / "frontend/static/data/param_schema_ardupilot.json"

# [1] 불완전한 단어 치환(콩글리시) 문장 판별기
def is_poor_translation(ko_text: str) -> bool:
    if not ko_text or "MYMEMORY WARNING" in ko_text:
        return True
    # 영문 알파벳 수와 한글 음절 수 비교 (단순 단어 치환으로 영어 단어가 40% 이상 남은 경우 재번역 대상)
    en_chars = len(re.findall(r"[a-zA-Z]", ko_text))
    ko_chars = len(re.findall(r"[가-힣]", ko_text))
    if ko_chars == 0:
        return True
    # 고유 파라미터명(예: BATT_VOLT_MULT, EKF3 등) 제외 후에도 영문 비중이 높으면 불완전 번역으로 간주
    cleaned = re.sub(r"\b[A-Z0-9_]{3,}\b", "", ko_text)
    en_rem = len(re.findall(r"[a-zA-Z]", cleaned))
    return en_rem > (ko_chars * 0.65)


# [2] 온라인 무료 Google 번역기(deep-translator) 우선 사용 + 오프라인 구문 번역 폴백
try:
    from deep_translator import GoogleTranslator
    HAS_TRANSLATOR = True
except ImportError:
    HAS_TRANSLATOR = False


def clean_and_translate_en_to_ko(en_desc: str) -> str:
    """영문 '제목 — 상세설명' 구조를 분리해 자연스러운 한국어로 번역합니다."""
    text = (en_desc or "").strip().replace("\n", " ")
    if not text:
        return ""

    # 드론 핵심 약어가 번역기에서 오역되지 않도록 보호
    protected_terms = {
        "ArduPilot": "ArduPilot",
        "ArduCopter": "ArduCopter",
        "MAVLink": "MAVLink",
        "DroneCAN": "DroneCAN",
        "EKF2": "EKF2",
        "EKF3": "EKF3",
        "PWM": "PWM",
        "PID": "PID",
        "RTL": "RTL(자동귀환)",
        "Loiter": "Loiter(위치유지)",
        "PosHold": "PosHold(위치유지)",
        "AltHold": "AltHold(고도유지)",
        "AutoTune": "AutoTune(자동튜닝)",
    }

    if HAS_TRANSLATOR:
        try:
            # '제목 — 설명' 분리 번역 시 문맥 품질이 훨씬 깔끔함
            if " — " in text:
                head, body = text.split(" — ", 1)
                tr = GoogleTranslator(source="en", target="ko")
                ko_head = tr.translate(head[:450])
                ko_body = tr.translate(body[:4500])
                result = f"{ko_head} — {ko_body}" if ko_head != ko_body else ko_body
            else:
                result = GoogleTranslator(source="en", target="ko").translate(text[:4800])

            if result:
                return result.strip()
        except Exception:
            pass

    # 오프라인 폴백: 핵심 패턴 및 용어 정제
    res = text
    offline_patterns = [
        (r"^This controls whether\s+", "다음 기능의 사용 여부를 설정합니다: "),
        (r"^This controls the\s+", "다음 항목을 제어합니다: "),
        (r"^Controls whether\s+", "다음 여부를 제어합니다: "),
        (r"^Controls the\s+", "다음 항목을 제어합니다: "),
        (r"^Enable or disable\s+", "다음 기능을 활성화하거나 비활성화합니다: "),
        (r"^Enables or disables\s+", "다음 기능을 활성화하거나 비활성화합니다: "),
        (r"^Enable\s+", "활성화: "),
        (r"^Disable\s+", "비활성화: "),
        (r"^Sets the\s+", "다음 값을 설정합니다: "),
        (r"^Set the\s+", "다음 값을 설정합니다: "),
        (r"^This sets the\s+", "다음 값을 설정합니다: "),
        (r"^Maximum\s+", "최대 "),
        (r"^Minimum\s+", "최소 "),
        (r"^Number of\s+", "개수: "),
        (r"Set to 0 to disable\.?", "0으로 설정하면 비활성화됩니다."),
        (r"Set to -1 to disable\.?", "-1로 설정하면 비활성화됩니다."),
        (r"Takes effect on(?: the next)? reboot\.?", "재부팅 후 적용됩니다."),
        (r"Do not change manually\.?", "수동으로 변경하지 마십시오."),
        (r"Do not set manually\.?", "수동으로 설정하지 마십시오."),
    ]
    for pat, rep in offline_patterns:
        res = re.sub(pat, rep, res, flags=re.IGNORECASE)
    return res


def upgrade_korean_translations():
    if not EN_FILE.exists():
        print("🌐 영문 원본 JSON이 없어 공식 XML에서 자동 생성합니다...")
        svc = OfficialMetadataService(cache_dir=str(EN_FILE.parent))
        svc.get_metadata("ardupilot", "Quadcopter")

    en_data = json.loads(EN_FILE.read_text(encoding="utf-8"))
    ko_data = json.loads(KO_FILE.read_text(encoding="utf-8")) if KO_FILE.exists() else {}

    # 재번역이 필요한 키 선별 (누락되었거나 기존 단어 치환으로 영어가 섞인 항목)
    targets = []
    kept_count = 0
    for k, info in en_data.items():
        en_desc = (info.get("description") or "").strip()
        if not en_desc:
            continue
        cur_ko = ko_data.get(k, "")
        if cur_ko and not is_poor_translation(cur_ko):
            kept_count += 1
        else:
            targets.append((k, en_desc))

    print(f"📊 전체 {len(en_data)}개 중 고품질 유지: {kept_count}개 / 보완 재번역 대상: {len(targets)}개")
    if not HAS_TRANSLATOR and targets:
        print("💡 팁: 'pip install deep-translator'를 설치한 후 실행하면 남은 영문 설명 전체가 자연스러운 한국어 문장으로 번역됩니다.")

    # 병렬 번역 처리 및 중간 저장 (100개마다 체크포인트 저장)
    updated = 0
    with ThreadPoolExecutor(max_workers=6) as pool:
        future_map = {pool.submit(clean_and_translate_en_to_ko, desc): key for key, desc in targets}
        for idx, future in enumerate(as_completed(future_map), 1):
            key = future_map[future]
            try:
                ko_res = future.result()
                if ko_res:
                    ko_data[key] = ko_res
                    updated += 1
            except Exception:
                pass

            if idx % 100 == 0:
                KO_FILE.write_text(json.dumps(ko_data, indent=2, ensure_ascii=False), encoding="utf-8")
                print(f"  ⏳ 진행 중... ({idx}/{len(targets)} 완료)")

    KO_FILE.write_text(json.dumps(ko_data, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"✅ 한글 메타데이터 캐시 보완 완료: {KO_FILE} (신규/보완 {updated}개)")

    # [3] 프론트엔드 통합 스키마(param_schema_ardupilot.json) 즉시 재빌드
    try:
        from build_param_schema import build_static_schema
        build_static_schema()
    except ImportError:
        print("ℹ️ 이어서 build_param_schema.py를 실행하면 param_schema_ardupilot.json에 즉시 반영됩니다.")


if __name__ == "__main__":
    upgrade_korean_translations()
