import json
import re
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor, as_completed

try:
    from deep_translator import GoogleTranslator
    HAS_TRANSLATOR = True
except ImportError:
    HAS_TRANSLATOR = False

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SCHEMA_PATH = PROJECT_ROOT / "frontend/static/data/param_schema_ardupilot.json"
KO_CACHE_PATH = PROJECT_ROOT / "backend/config/metadata_cache/ardupilot_quadcopter_ko.json"


def _ko_syllables(text: str) -> int:
    return len(re.findall(r"[가-힣]", text or ""))


def is_poor_translation(ko_text: str) -> bool:
    """단순 단어 치환으로 영어가 과도하게 섞였거나 미번역된 문장 판별"""
    if not ko_text or "MYMEMORY WARNING" in ko_text:
        return True
    ko_cnt = _ko_syllables(ko_text)
    if ko_cnt == 0:
        return True
    # 대문자 파라미터/약어(GPS, PWM, Telem2 등) 제외 후 남은 영문 알파벳 비중 검사
    cleaned = re.sub(r"\b[A-Z0-9_]{2,}\b", "", ko_text)
    en_rem = len(re.findall(r"[a-zA-Z]", cleaned))
    return en_rem > (ko_cnt * 0.5)


def translate_en_to_ko(en_desc: str) -> str:
    text = (en_desc or "").strip().replace("\n", " ")
    if not text or not HAS_TRANSLATOR:
        return ""
    try:
        tr = GoogleTranslator(source="en", target="ko")
        if " — " in text:
            head, body = text.split(" — ", 1)
            ko_head = tr.translate(head[:450])
            ko_body = tr.translate(body[:4500])
            return f"{ko_head} — {ko_body}" if ko_head != ko_body else ko_body
        return tr.translate(text[:4800])
    except Exception:
        return ""


def update_schema_all_in_one():
    if not HAS_TRANSLATOR:
        print("❌ 먼저 터미널에서 'pip install deep-translator'를 실행해 주세요.")
        return

    if not SCHEMA_PATH.exists():
        print(f"❌ 파일을 찾을 수 없습니다: {SCHEMA_PATH}")
        return

    # 1. 중복 키 병합하면서 로드
    def merge_pairs(pairs):
        merged = {}
        for k, v in pairs:
            if k not in merged:
                merged[k] = v
            elif isinstance(v, dict) and isinstance(merged[k], dict):
                old = merged[k]
                if _ko_syllables(v.get("desc_ko", "")) > _ko_syllables(old.get("desc_ko", "")):
                    old["desc_ko"] = v["desc_ko"]
                for f in ("default", "min", "max", "unit", "values", "bitmask", "measure_type"):
                    if v.get(f) and not old.get(f):
                        old[f] = v[f]
        return merged

    bundle = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"), object_pairs_hook=merge_pairs)
    params = bundle.get("parameters", {})

    # 2. 불완전 번역 항목 선별
    targets = [(k, p["desc_en"]) for k, p in params.items() if p.get("desc_en") and is_poor_translation(p.get("desc_ko", ""))]
    print(f"🔍 총 {len(params)}개 중 번역 보완 대상: {len(targets)}개")

    # 3. 병렬 번역 및 중간 저장
    updated = 0
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = {pool.submit(translate_en_to_ko, desc): k for k, desc in targets}
        for idx, fut in enumerate(as_completed(futures), 1):
            k = futures[fut]
            ko_new = fut.result()
            if ko_new:
                params[k]["desc_ko"] = ko_new
                updated += 1
            if idx % 100 == 0:
                bundle["parameters"] = {pk: params[pk] for pk in sorted(params.keys())}
                SCHEMA_PATH.write_text(json.dumps(bundle, indent=2, ensure_ascii=False), encoding="utf-8")
                print(f"  ⏳ 진행 중... ({idx}/{len(targets)} 완료)")

    # 4. 최종 정렬 저장 및 백엔드 캐시 동기화
    sorted_params = {pk: params[pk] for pk in sorted(params.keys())}
    bundle["parameters"] = sorted_params
    SCHEMA_PATH.write_text(json.dumps(bundle, indent=2, ensure_ascii=False), encoding="utf-8")

    if KO_CACHE_PATH.parent.exists():
        ko_map = {pk: info.get("desc_ko", "") for pk, info in sorted_params.items() if info.get("desc_ko")}
        KO_CACHE_PATH.write_text(json.dumps(ko_map, indent=2, ensure_ascii=False), encoding="utf-8")

    print(f"🎉 완료! {SCHEMA_PATH} 업데이트 및 중복 제거 완료 (총 {len(sorted_params)}개, {updated}개 문장 개선)")


if __name__ == "__main__":
    update_schema_all_in_one()
