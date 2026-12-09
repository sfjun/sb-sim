import json
import re
import time
import urllib.request
import urllib.parse
from pathlib import Path

SCHEMA_FILE = Path(__file__).resolve().parent.parent / "frontend/static/data/param_schema_ardupilot.json"


def needs_ko_fix(ko_text: str) -> bool:
    if not ko_text:
        return True
    if len(re.findall(r"[가-힣]", ko_text)) == 0:
        return True
    cleaned = re.sub(r"\b[A-Z0-9_]{2,}\b", "", ko_text)
    return len(re.findall(r"\b[a-z]{2,}\b", cleaned)) >= 2


def translate_batch_google(texts: list[str]) -> list[str]:
    """여러 문장을 구분자( ||| )로 묶어 1회 HTTP 요청으로 초고속 번역"""
    joined = "\n|||\n".join(t.replace("\n", " ").strip() for t in texts)
    url = (
        "https://googleapis.com"
        "?client=gtx&sl=en&tl=ko&dt=t&q=" + urllib.parse.quote(joined)
    )
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        raw = json.loads(resp.read().decode("utf-8"))
        full_ko = "".join(seg[0] for seg in raw[0] if seg and seg[0])
        parts = [p.strip() for p in full_ko.split("|||")]
        if len(parts) == len(texts):
            return parts
    return []


def translate_single_fallback(text: str) -> str:
    """배치 분할이 어긋난 개별 항목 단건 번역"""
    clean = text.replace("\n", " ").strip()[:1000]
    url = (
        "https://googleapis.com"
        "?client=gtx&sl=en&tl=ko&dt=t&q=" + urllib.parse.quote(clean)
    )
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        raw = json.loads(resp.read().decode("utf-8"))
        return "".join(seg[0] for seg in raw[0] if seg and seg[0]).strip()


def main():
    def merge_pairs(pairs):
        merged = {}
        for k, v in pairs:
            if k not in merged:
                merged[k] = v
            elif isinstance(v, dict) and isinstance(merged[k], dict):
                if len(re.findall(r"[가-힣]", v.get("desc_ko", ""))) > len(re.findall(r"[가-힣]", merged[k].get("desc_ko", ""))):
                    merged[k]["desc_ko"] = v["desc_ko"]
        return merged

    bundle = json.loads(SCHEMA_FILE.read_text(encoding="utf-8"), object_pairs_hook=merge_pairs)
    params = bundle["parameters"]

    targets = [(k, v["desc_en"]) for k, v in params.items() if v.get("desc_en") and needs_ko_fix(v.get("desc_ko", ""))]
    print(f"🚀 초고속 배치 번역 시작: 대상 {len(targets)}개 (25개씩 묶음 처리)")

    BATCH_SIZE = 25
    fixed = 0

    for i in range(0, len(targets), BATCH_SIZE):
        batch = targets[i : i + BATCH_SIZE]
        keys = [b[0] for b in batch]
        descs = [b[1] for b in batch]

        results = []
        try:
            results = translate_batch_google(descs)
        except Exception as e:
            print(f"  ⚠️ 배치 요청 제한 감지({e}), 3초 대기 후 단건 모드로 전환...")
            time.sleep(3)

        # 배치 성공 시 일괄 반영, 실패/불일치 시 개별 처리
        if len(results) == len(batch):
            for k, ko_str in zip(keys, results):
                if ko_str and not needs_ko_fix(ko_str):
                    params[k]["desc_ko"] = ko_str
                    fixed += 1
                    if k == "SERIAL2_PROTOCOL" or fixed <= 2:
                        print(f"  ✅ [{k}] {ko_str[:80]}...")
        else:
            for k, desc in batch:
                try:
                    ko_str = translate_single_fallback(desc)
                    if ko_str and not needs_ko_fix(ko_str):
                        params[k]["desc_ko"] = ko_str
                        fixed += 1
                    time.sleep(0.15)
                except Exception:
                    time.sleep(2.0)

        done_cnt = min(i + BATCH_SIZE, len(targets))
        if done_cnt % 250 == 0 or done_cnt == len(targets):
            bundle["parameters"] = {pk: params[pk] for pk in sorted(params.keys())}
            SCHEMA_FILE.write_text(json.dumps(bundle, indent=2, ensure_ascii=False), encoding="utf-8")
            print(f"  ⏳ 진행률: {done_cnt}/{len(targets)} ({done_cnt/len(targets)*100:.1f}%) — 성공 {fixed}개")

        time.sleep(0.4)

    bundle["parameters"] = {pk: params[pk] for pk in sorted(params.keys())}
    SCHEMA_FILE.write_text(json.dumps(bundle, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"🎉 완료! 총 {fixed}개 문장이 한국어로 업데이트되었습니다.")


if __name__ == "__main__":
    main()