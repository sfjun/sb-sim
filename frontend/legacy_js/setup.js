// frontend/static/legacy_js/qgc_setup.js

let svParams = {};
let svDirtyParams = {}; // 아직 기체에 [적용]되지 않은 수정 값 임시 보관
let svOpenGroups = new Set(['STEP0', 'STEP1', 'STEP2']); // 초기 진입 시 핵심 선행 스텝 펼침
let svLoadedOnce = false;
let svToolbarCollapsed = false;

let svParamFilterMode = 'ALL'; // 'ALL' | 'SETTING' | 'MEASURE'

window.svSetParamFilter = function(mode) {
    svParamFilterMode = mode;

    // 버튼 활성화 스타일 갱신
    ['ALL', 'SETTING', 'MEASURE'].forEach(m => {
        const btn = document.getElementById(`sv-filter-btn-${m}`);
        if (!btn) return;
        const isActive = (m === mode);
        btn.style.background = isActive
            ? (m === 'MEASURE' ? '#b45309' : (m === 'SETTING' ? '#047857' : '#0284c7'))
            : '#1e293b';
        btn.style.color = isActive ? '#ffffff' : '#94a3b8';
        btn.style.borderColor = isActive
            ? (m === 'MEASURE' ? '#f59e0b' : (m === 'SETTING' ? '#10b981' : '#38bdf8'))
            : '#334155';
    });

    // 특정 필터 선택 시 전체 그룹을 펼쳐서 결과를 바로 확인 가능하게 처리
    if (mode !== 'ALL') {
        ['STEP0', 'STEP1', 'STEP2', 'STEP3', 'STEP4', 'STEP5', 'GENERAL', 'SYSTEM'].forEach(id => svOpenGroups.add(id));
    }
    svRenderIntegratedTree();
};

let svStaticSchema = null; // /static/data/param_schema_ardupilot.json 캐시 저장소

// 오프라인 정적 스키마 JSON 1회 로드 및 병합
window.svLoadStaticSchema = async function() {
    if (svStaticSchema) return svStaticSchema;
    try {
        const res = await fetch('/static/data/param_schema_ardupilot.json');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        svStaticSchema = await res.json();

        // 백엔드에서 받아온 svOfficialMeta와 정적 JSON 메타데이터 통합
        const staticParams = svStaticSchema.parameters || {};
        Object.entries(staticParams).forEach(([k, sInfo]) => {
            const cur = svOfficialMeta[k] || {};
            svOfficialMeta[k] = {
                ...cur,
                mode: sInfo.mode || 'SETTING',
                measure_type: sInfo.measure_type || null,
                is_system: Boolean(sInfo.is_system),
                default: cur.default ?? sInfo.default,
                min: cur.min ?? sInfo.min,
                max: cur.max ?? sInfo.max,
                unit: cur.unit || sInfo.unit || '',
                values: (cur.values && Object.keys(cur.values).length > 0) ? cur.values : (sInfo.values || {}),
                bitmask: (cur.bitmask && Object.keys(cur.bitmask).length > 0) ? cur.bitmask : (sInfo.bitmask || {}),
                description: cur.description || sInfo.desc_en || '',
                description_ko: cur.description_ko || sInfo.desc_ko || ''
            };
        });
    } catch (e) {
        console.warn('정적 파라미터 스키마 로드 실패 (백엔드 메타 폴백):', e);
    }
    return svStaticSchema;
};


let svRcPollTimer = null;
let svRcCapturing = false;
let svRcCaptured = {}; // { 1: { cur: 1500, min: 1500, max: 1500, trim: 1500 }, ... }

let svBattPollTimer = null;
let svSensorPollTimer = null;
let svFlightPollTimer = null; // 👈 추가


// 기존 svCloseMeasureModal 내부에 svSensorPollTimer 정리 추가
window.svCloseMeasureModal = function() {
    if (svRcPollTimer) { clearInterval(svRcPollTimer); svRcPollTimer = null; }
    if (svBattPollTimer) { clearInterval(svBattPollTimer); svBattPollTimer = null; }
    if (svSensorPollTimer) { clearInterval(svSensorPollTimer); svSensorPollTimer = null; }
    if (svFlightPollTimer) { clearInterval(svFlightPollTimer); svFlightPollTimer = null; } // 👈 추가
    svRcCapturing = false;
    const modal = document.getElementById('sv-measure-guide-modal');
    if (modal) modal.style.display = 'none';
};

// 센서 보정 시작 명령 전송 + 실시간 FC 안내 메시지(STATUSTEXT) 수신 루프
window.svStartSensorCalibWizard = async function(sensorType) {
    // 0) 기존에 돌고 있던 폴링 타이머를 가장 먼저 즉시 중단!
    if (svSensorPollTimer) {
        clearInterval(svSensorPollTimer);
        svSensorPollTimer = null;
    }
    // 1) 상단 4개 센서 탭 버튼 활성화 색상 전환
    document.querySelectorAll('.sv-sensor-tab-btn').forEach(btn => {
        const isTarget = btn.getAttribute('data-sensor') === sensorType;
        btn.style.background = isTarget ? '#0284c7' : '#1e293b';
        btn.style.borderColor = isTarget ? '#38bdf8' : '#334155';
        btn.style.color = isTarget ? '#ffffff' : '#cbd5e1';
    });

    // 2) 가속도계(accel)일 때만 6면 자세 안내 패널 표시
    const poseBox = document.getElementById('sv-accel-pose-box');
    if (poseBox) {
        poseBox.style.display = (sensorType === 'accel') ? 'block' : 'none';
    }

    const msgEl = document.getElementById('sv-sensor-live-msg');
    
    // if (poseBox) poseBox.style.display = (sensorType === 'accel') ? 'block' : 'none';
    // if (msgEl) {
    //     msgEl.textContent = '⏳ FC에 보정 시작 명령을 전송하고 있습니다...';
    //     msgEl.style.color = '#facc15';
    // }

    // 3) 백엔드에 새 보정 시작 명령 전송 (백엔드가 이전 SUCCESSFUL 상태를 초기화할 때까지 대기)
    try {
        const res = await fetch(`/api/web/setup/sensor-calib/start/${sensorType}`, { method: 'POST' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (data.status === 'error') {
            if (msgEl) {
                msgEl.textContent = `❌ ${data.message}`;
                msgEl.style.color = '#f87171';
            }
            return;
        }
    } catch (e) {
        if (msgEl) {
            msgEl.textContent = `❌ 오류: ${e.message}`;
            msgEl.style.color = '#f87171';
        }
        return;
    }

    // if (svSensorPollTimer) clearInterval(svSensorPollTimer);

    // 4) 백엔드 초기화 완료 후 실시간 상태 폴링 시작
    svSensorPollTimer = setInterval(async () => {
        try {
            const res = await fetch('/api/web/telemetry');
            if (!res.ok) return;
            const t = await res.json();
            
            // 현재 선택한 센서 타입과 백엔드 활성 타입이 일치할 때만 처리
            if (t.active_calib_type && t.active_calib_type !== sensorType) return;

            const statusText = t.calib_status;
            if (!statusText || !msgEl) return;
            msgEl.textContent = `📡 FC 응답: ${statusText}`;

            const upperMsg = statusText.toUpperCase();
            const reqPose = Number(t.accel_req_pose || 0);

            if (sensorType === 'accel') {
                for (let i = 1; i <= 6; i++) {
                    const btn = document.getElementById(`sv-pose-btn-${i}`);
                    if (!btn) continue;
                    if (reqPose === 99 || (reqPose >= 1 && reqPose <= 6 && i < reqPose)) {
                        btn.style.background = '#065f46';
                        btn.style.borderColor = '#10b981';
                        btn.style.color = '#ecfdf5';
                    } else if (i === reqPose) {
                        btn.style.background = '#d97706';
                        btn.style.borderColor = '#fbbf24';
                        btn.style.color = '#ffffff';
                    } else {
                        btn.style.background = '#1e293b';
                        btn.style.borderColor = '#334155';
                        btn.style.color = '#cbd5e1';
                    }
                }
            }

            if (t.calib_done || upperMsg.includes('SUCCESS') || upperMsg.includes('완료') || (sensorType === 'accel' && reqPose === 99)) {
                if (sensorType === 'accel') {
                    for (let i = 1; i <= 6; i++) {
                        const btn = document.getElementById(`sv-pose-btn-${i}`);
                        if (btn) {
                            btn.style.background = '#065f46';
                            btn.style.borderColor = '#10b981';
                            btn.style.color = '#ecfdf5';
                        }
                    }
                }
                msgEl.style.color = '#34d399';
                clearInterval(svSensorPollTimer);
                svSensorPollTimer = null;
                // ✅ 완료 즉시 대상 파라미터 Before/After 결과표 + [적용] 버튼 표시
                await svShowCalibResultTable(sensorType, t.calib_before_params || {});
            } else if (upperMsg.includes('FAILED')) {
                msgEl.style.color = '#f87171';
                clearInterval(svSensorPollTimer);
                svSensorPollTimer = null;
            } else {
                msgEl.style.color = '#38bdf8';
            }
        } catch (_) {}
    }, 300);
};

// 6면 가속도계 자세 확인 버튼 클릭 시 FC에 자세 확정 신호 전송
window.svSendAccelPoseConfirm = async function(poseId) {
    try {
        await fetch(`/api/web/setup/sensor-calib/pose/${poseId}`, { method: 'POST' });
    } catch (_) {}
};

window.svCancelSensorCalib = async function() {
    const msgEl = document.getElementById('sv-sensor-live-msg');
    if (svSensorPollTimer) {
        clearInterval(svSensorPollTimer);
        svSensorPollTimer = null;
    }
    try {
        await fetch('/api/web/setup/sensor-calib/cancel', { method: 'POST' });
    } catch (_) {}

    // 1~6번 자세 버튼 색상 초기화
    for (let i = 1; i <= 6; i++) {
        const btn = document.getElementById(`sv-pose-btn-${i}`);
        if (btn) {
            btn.style.background = '#1e293b';
            btn.style.borderColor = '#334155';
            btn.style.color = '#cbd5e1';
        }
    }
    if (msgEl) {
        msgEl.textContent = '⏹ 보정이 초기화되었습니다. 원하시는 탭의 [▶ 보정 시작]을 누르세요.';
        msgEl.style.color = '#facc15';
    }
};

// 멀티미터 실측값 입력 시 새 보정 계수 실시간 역산
window.svCalcBatteryMultiplier = function(paramKey) {
    const curMult = parseFloat(document.getElementById('sv-batt-cur-mult')?.value);
    const gcsVal = parseFloat(document.getElementById('sv-batt-gcs-val')?.value);
    const realVal = parseFloat(document.getElementById('sv-batt-real-val')?.value);
    const outEl = document.getElementById('sv-batt-new-mult');
    const applyBtn = document.getElementById('sv-batt-apply-btn');

    if (!outEl) return;

    if (isNaN(curMult) || isNaN(gcsVal) || gcsVal <= 0 || isNaN(realVal) || realVal <= 0) {
        outEl.textContent = '유효한 수치를 입력하세요';
        outEl.style.color = '#94a3b8';
        if (applyBtn) applyBtn.disabled = true;
        return;
    }

    const newMult = curMult * (realVal / gcsVal);
    const rounded = Math.round(newMult * 10000) / 10000;
    outEl.textContent = rounded;
    outEl.style.color = '#34d399';
    if (applyBtn) {
        applyBtn.disabled = false;
        applyBtn.setAttribute('data-val', rounded);
        applyBtn.setAttribute('data-key', paramKey);
    }
};

// 계산된 배터리 보정 계수 기체 즉시 적용
window.svApplyBatteryMultiplier = async function() {
    const applyBtn = document.getElementById('sv-batt-apply-btn');
    if (!applyBtn) return;

    const paramKey = applyBtn.getAttribute('data-key');
    const newVal = parseFloat(applyBtn.getAttribute('data-val'));
    if (!paramKey || isNaN(newVal)) return;

    try {
        const res = await fetch('/api/web/setup/parameters', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ param_id: paramKey, value: newVal, is_int: false })
        });
        if (res.ok) {
            svParams[paramKey] = newVal;
            delete svDirtyParams[paramKey];
            svRenderIntegratedTree();
            svCloseMeasureModal();
            alert(`✅ [${paramKey}] 보정 계수가 ${newVal}(으)로 적용되었습니다.`);
        } else {
            alert('❌ 파라미터 적용에 실패했습니다.');
        }
    } catch (e) {
        alert('❌ 서버 통신 오류: ' + e.message);
    }
};

// /api/web/telemetry 에서 현재 GCS 표시 전압/전류 실시간 동기화
function svStartBatteryTelemetryLoop(paramKey, isAmpMode) {
    if (svBattPollTimer) clearInterval(svBattPollTimer);

    const pollFn = async () => {
        try {
            const res = await fetch('/api/web/telemetry');
            if (!res.ok) return;
            const t = await res.json();

            // 백엔드 latest_telemetry의 다양한 전압/전류 키 이름 모두 대응
            const liveVal = isAmpMode
                ? (t.battery_current ?? t.current ?? t.bat_current ?? t.amp ?? t.battery?.current)
                : (t.battery_voltage ?? t.voltage ?? t.battery_volt ?? t.bat_volt ?? t.volt ?? t.battery?.voltage);

            const gcsInput = document.getElementById('sv-batt-gcs-val');
            const badge = document.getElementById('sv-batt-live-badge');

            if (liveVal !== undefined && liveVal !== null && !isNaN(Number(liveVal)) && Number(liveVal) > 0) {
                // 사용자가 직접 타이핑 중(포커스 상태)이 아닐 때만 실시간 값 자동 갱신
                if (gcsInput && document.activeElement !== gcsInput) {
                    gcsInput.value = Number(liveVal).toFixed(2);
                    svCalcBatteryMultiplier(paramKey);
                }
                if (badge) {
                    badge.textContent = `🟢 텔레메트리 실시간 수신 중 (${Number(liveVal).toFixed(2)}${isAmpMode ? 'A' : 'V'})`;
                    badge.style.color = '#34d399';
                }
            }
        } catch (_) {}
    };

    pollFn();
    svBattPollTimer = setInterval(pollFn, 500);
}

window.svToggleRcCapture = function() {
    svRcCapturing = !svRcCapturing;
    const btn = document.getElementById('sv-rc-capture-btn');
    if (svRcCapturing) {
        for (let ch = 1; ch <= 8; ch++) {
            const cur = svRcCaptured[ch]?.cur || 1500;
            svRcCaptured[ch] = { cur, min: cur, max: cur, trim: svRcCaptured[ch]?.trim || cur };
        }
        if (btn) {
            btn.textContent = '⏹ 캡처 중지 (스틱을 끝까지 움직이세요)';
            btn.style.background = '#dc2626';
        }
    } else {
        if (btn) {
            btn.textContent = '🔴 MIN/MAX 다시 캡처';
            btn.style.background = '#0284c7';
        }
    }
};

window.svCaptureRcTrim = function() {
    for (let ch = 1; ch <= 8; ch++) {
        if (svRcCaptured[ch]) {
            svRcCaptured[ch].trim = svRcCaptured[ch].cur;
            const trimEl = document.getElementById(`sv-rc-trim-${ch}`);
            if (trimEl) trimEl.textContent = svRcCaptured[ch].trim;
        }
    }
    alert('현재 스틱 위치가 1~8채널 TRIM(중립값)으로 캡처되었습니다.');
};

window.svApplyCapturedRcParams = async function() {
    const updates = [];
    for (let ch = 1; ch <= 8; ch++) {
        const d = svRcCaptured[ch];
        if (!d) continue;
        [['RC' + ch + '_MIN', d.min], ['RC' + ch + '_MAX', d.max], ['RC' + ch + '_TRIM', d.trim]].forEach(([pKey, pVal]) => {
            if (Object.prototype.hasOwnProperty.call(svParams, pKey)) {
                updates.push({ param_id: pKey, value: pVal });
                svDirtyParams[pKey] = { value: pVal, isInt: true };
            }
        });
    }

    const fsRecEl = document.getElementById('sv-rc-fs-rec');
    if (fsRecEl && Object.prototype.hasOwnProperty.call(svParams, 'FS_THR_VALUE')) {
        const fsVal = parseInt(fsRecEl.textContent, 10);
        if (!isNaN(fsVal) && fsVal >= 800 && fsVal <= 1200) {
            updates.push({ param_id: 'FS_THR_VALUE', value: fsVal });
            svDirtyParams['FS_THR_VALUE'] = { value: fsVal, isInt: true };
        }
    }

    if (updates.length === 0) {
        alert('적용할 RC 파라미터가 기체 목록에 없습니다.');
        return;
    }

    try {
        for (const item of updates) {
            await fetch('/api/web/setup/parameters', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ param_id: item.param_id, value: item.value, is_int: true })
            });
            svParams[item.param_id] = item.value;
            delete svDirtyParams[item.param_id];
        }
        svRenderIntegratedTree();
        svCloseMeasureModal();
        alert(`✅ 총 ${updates.length}개의 조종기(RC) 실측 파라미터가 기체에 적용되었습니다.`);
    } catch (e) {
        alert('파라미터 전송 중 오류가 발생했습니다: ' + e.message);
    }
};


// ==========================================================
// [신규] 공통 조종기 메이커 프로필 & USB HID 축 매핑 관리
// ==========================================================
window.GCS_RC_PROFILES = {
    AUTO: {
        label: '🔌 자동 인식 (USB HID 표준)',
        axes: new Array(0, 1, 2, 3, 4, 5, 6, 7),
        inv:  new Array(false, true, false, false, false, false, false, false)
    },
    INTERLINK: {
        label: '🎮 InterLink DX / Spektrum (TAER/HID)',
        axes: new Array(1, 2, 0, 4, 3, 5, 6, 7),
        inv:  new Array(false, true, true, false, false, false, false, false)
    },
    FLYSKY: {
        label: '📡 FlySky (FS-i6X / PL18 - AETR)',
        axes: new Array(0, 1, 2, 3, 4, 5, 6, 7),
        inv:  new Array(false, true, false, false, false, false, false, false)
    },
    RADIOMASTER: {
        label: '📻 RadioMaster / Jumper (EdgeTX/OpenTX)',
        axes: new Array(0, 1, 2, 3, 4, 5, 6, 7),
        inv:  new Array(false, true, true, false, false, false, false, false)
    },
    FRSKY: {
        label: '🛰️ FrSky (Taranis / Horus - AETR)',
        axes: new Array(0, 1, 2, 3, 4, 5, 6, 7),
        inv:  new Array(false, true, true, false, false, false, false, false)
    },
    FUTABA: {
        label: '🎛️ Futaba / JR (TAER 배열)',
        axes: new Array(1, 2, 0, 3, 4, 5, 6, 7),
        inv:  new Array(false, true, true, false, false, false, false, false)
    },
    SIYI: {
        label: '🛸 SIYI / JIYI / Herelink',
        axes: new Array(0, 1, 2, 3, 4, 5, 6, 7),
        inv:  new Array(false, true, false, false, false, false, false, false)
    },
    GAMEPAD: {
        label: '🕹️ 표준 게임패드 (Xbox / PS)',
        axes: new Array(2, 3, 1, 0, 4, 5, 6, 7),
        inv:  new Array(false, true, true, false, false, false, false, false)
    }
};

// 현재 연결된 USB 조종기의 고유 저장 키 생성 헬퍼
function svGetConnectedGamepadDeviceKey() {
    if (!navigator.getGamepads) return '';
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i++) {
        if (pads[i] && pads[i].axes && pads[i].axes.length > 0) {
            const cleanId = String(pads[i].id || '')
                .toLowerCase()
                .replace(/[^a-z0-9]/g, '')
                .slice(0, 28);
            if (cleanId) return `gcs_rc_map_dev_${cleanId}`;
        }
    }
    return '';
}

// 연결된 조종기 장치별 저장된 축/반전 설정 불러오기
function svLoadSavedRcMapForDevice(fallbackProfileKey) {
    const devKey = svGetConnectedGamepadDeviceKey();
    const profKey = `gcs_rc_map_prof_${fallbackProfileKey || svRcProfileKey || 'AUTO'}`;
    try {
        const raw = (devKey && localStorage.getItem(devKey)) || localStorage.getItem(profKey);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && Array.isArray(parsed.axes) && parsed.axes.length >= 6) {
                // 8채널 미만 구형 저장본이면 7, 8번 채널 기본 보완
                while (parsed.axes.length < 8) parsed.axes.push(parsed.axes.length);
                while (parsed.inv.length < 8) parsed.inv.push(false);
                return parsed;
            }
        }
    } catch (_) {}
    return null;
}

let svRcProfileKey = localStorage.getItem('gcs_rc_profile_key') || 'AUTO';
let svRcStickMode = localStorage.getItem('gcs_rc_stick_mode') || 'MODE2';
let svRcChannelMap = svLoadSavedRcMapForDevice(svRcProfileKey) || {
    axes: [...window.GCS_RC_PROFILES.AUTO.axes],
    inv:  [...window.GCS_RC_PROFILES.AUTO.inv]
};

window.svApplyRcProfilePreset = function(profileKey, stickMode) {
    if (profileKey) svRcProfileKey = profileKey;
    if (stickMode) svRcStickMode = stickMode;

    // 프로필을 바꿀 때 해당 프로필에 이전에 저장해 둔 커스텀 매핑이 있으면 우선 복원
    const savedForProf = !stickMode ? svLoadSavedRcMapForDevice(svRcProfileKey) : null;
    if (savedForProf && profileKey) {
        svRcChannelMap = savedForProf;
    } else {
        const base = window.GCS_RC_PROFILES[svRcProfileKey] || window.GCS_RC_PROFILES.AUTO;
        const nextAxes = [...base.axes];
        const nextInv = [...base.inv];

        if (svRcStickMode === 'MODE1') {
            [nextAxes[1], nextAxes[2]] = [nextAxes[2], nextAxes[1]];
            [nextInv[1], nextInv[2]] = [nextInv[2], nextInv[1]];
        }
        svRcChannelMap = { axes: nextAxes, inv: nextInv };
    }

    svSaveRcMapToStorage();

    for (let ch = 1; ch <= 8; ch++) {
        const axSel = document.getElementById(`sv-rc-axis-sel-${ch}`);
        const invChk = document.getElementById(`sv-rc-inv-chk-${ch}`);
        if (axSel) axSel.value = String(svRcChannelMap.axes[ch - 1]);
        if (invChk) invChk.checked = Boolean(svRcChannelMap.inv[ch - 1]);
    }
};

window.svUpdateSingleChannelMap = function(ch) {
    const axSel = document.getElementById(`sv-rc-axis-sel-${ch}`);
    const invChk = document.getElementById(`sv-rc-inv-chk-${ch}`);
    if (axSel) svRcChannelMap.axes[ch - 1] = parseInt(axSel.value, 10);
    if (invChk) svRcChannelMap.inv[ch - 1] = invChk.checked;
    svSaveRcMapToStorage();
};

function svSaveRcMapToStorage() {
    const payloadStr = JSON.stringify(svRcChannelMap);
    localStorage.setItem('gcs_rc_profile_key', svRcProfileKey);
    localStorage.setItem('gcs_rc_stick_mode', svRcStickMode);
    localStorage.setItem('gcs_rc_channel_map', payloadStr);

    // 1) 현재 연결된 USB 조종기 고유 장치 슬롯에 영구 저장
    const devKey = svGetConnectedGamepadDeviceKey();
    if (devKey) {
        localStorage.setItem(devKey, payloadStr);
    }
    // 2) 선택한 조종기 메이커 프로필 슬롯에도 영구 저장
    localStorage.setItem(`gcs_rc_map_prof_${svRcProfileKey}`, payloadStr);

    window.GCS_SHARED_RC_CONFIG = {
        profileKey: svRcProfileKey,
        stickMode: svRcStickMode,
        roll: svRcChannelMap.axes[0],
        pitch: svRcChannelMap.axes[1],
        throttle: svRcChannelMap.axes[2],
        yaw: svRcChannelMap.axes[3],
        ch5: svRcChannelMap.axes[4],
        ch6: svRcChannelMap.axes[5],
        ch8: svRcChannelMap.axes[7] ?? 7,
        invRoll: svRcChannelMap.inv[0],
        invPitch: svRcChannelMap.inv[1],
        invThrottle: svRcChannelMap.inv[2],
        invYaw: svRcChannelMap.inv[3],
        invCh8: Boolean(svRcChannelMap.inv[7])
    };
}


function svStartRcTelemetryLoop() {

    let prevPadAxes = [];
    let prevPadBtns = [];
    let lastChangedLabel = '스위치나 스틱을 하나만 움직여 보세요';
    let lastChangedExpireMs = 0;

    if (svRcPollTimer) clearInterval(svRcPollTimer);

    for (let ch = 1; ch <= 8; ch++) {
        svRcCaptured[ch] = {
            cur: 1500,
            min: Number(svParams[`RC${ch}_MIN`]) || 1100,
            max: Number(svParams[`RC${ch}_MAX`]) || 1900,
            trim: Number(svParams[`RC${ch}_TRIM`]) || 1500
        };
    }

    const updateChannelUi = (ch, val) => {
        if (isNaN(val) || val < 500 || val > 2500) return;
        const st = svRcCaptured[ch];
        st.cur = val;
        if (svRcCapturing) {
            if (val < st.min) st.min = val;
            if (val > st.max) st.max = val;
        }
        const pct = Math.max(0, Math.min(100, ((val - 800) / 1400) * 100));
        const barEl = document.getElementById(`sv-rc-bar-${ch}`);
        const curEl = document.getElementById(`sv-rc-cur-${ch}`);
        const minEl = document.getElementById(`sv-rc-min-${ch}`);
        const maxEl = document.getElementById(`sv-rc-max-${ch}`);

        if (barEl) barEl.style.width = `${pct}%`;
        if (curEl) curEl.textContent = val;
        if (minEl) minEl.textContent = st.min;
        if (maxEl) maxEl.textContent = st.max;
    };

    svRcPollTimer = setInterval(async () => {
        let hasFcRc = false;
        const statusBadge = document.getElementById('sv-rc-conn-badge');

        // 1순위: 실제 FC(MAVLink) 수신기 텔레메트리 조회
        try {
            const res = await fetch('/api/web/telemetry');
            if (res.ok) {
                const tData = await res.json();
                const rcRaw = tData.rc_channels || tData.rc || tData;
                if (rcRaw) {
                    for (let ch = 1; ch <= 8; ch++) {
                        const val = Number(rcRaw[`chan${ch}_raw`] ?? rcRaw[`ch${ch}`] ?? rcRaw[ch - 1]);
                        if (!isNaN(val) && val >= 800 && val <= 2200 && val !== 1500) {
                            hasFcRc = true;
                        }
                        if (!isNaN(val) && val >= 500 && val <= 2500) {
                            updateChannelUi(ch, val);
                        }
                    }
                }
            }
        } catch (_) {}

        // 2순위: PC USB 조종기(Web Gamepad API) 축 매핑 적용
        if (!hasFcRc && navigator.getGamepads) {
            const pads = navigator.getGamepads();
            let activePad = null;
            for (let i = 0; i < pads.length; i++) {
                if (pads[i] && pads[i].axes && pads[i].axes.length > 0) {
                    activePad = pads[i];
                    break;
                }
            }

            if (activePad) {
                const nowMs = performance.now();
                const btnCount = activePad.buttons ? activePad.buttons.length : 0;
                if (statusBadge) {
                    statusBadge.textContent = `🟢 USB 인식됨: ${activePad.id.split('(')[0].trim()} (축 ${activePad.axes.length}개 / 버튼 ${btnCount}개)`;
                    statusBadge.style.color = '#34d399';
                }

                // 1) 이전 프레임과 비교해 방금 변화한 축(Ax) 또는 버튼(Btn) 감지
                activePad.axes.slice(0, 8).forEach((v, idx) => {
                    const prev = prevPadAxes[idx] ?? v;
                    if (Math.abs(v - prev) > 0.25) {
                        lastChangedLabel = `🔥 방금 움직인 축: Ax${idx} (${v.toFixed(2)})`;
                        lastChangedExpireMs = nowMs + 3500;
                    }
                    prevPadAxes[idx] = v;
                });

                if (activePad.buttons) {
                    activePad.buttons.forEach((b, idx) => {
                        const isOn = Boolean(b && (b.pressed || b.value > 0.5));
                        const prevOn = Boolean(prevPadBtns[idx]);
                        if (isOn !== prevOn) {
                            lastChangedLabel = `🔥 방금 전환된 스위치: Btn${idx} → ${isOn ? 'ON (켜짐)' : 'OFF (꺼짐)'}`;
                            lastChangedExpireMs = nowMs + 3500;
                        }
                        prevPadBtns[idx] = isOn;
                    });
                }

                // 2) 하단 모니터 UI 갱신 (방금 움직인 입력 강조 + 전체 Ax/Btn 상태)
                const rawMonitor = document.getElementById('sv-rc-raw-axes');
                if (rawMonitor) {
                    const isFresh = nowMs < lastChangedExpireMs;
                    const highlightStyle = isFresh
                        ? 'background:rgba(250,204,21,0.18); border:1px solid #facc15; color:#fde047; padding:2px 8px; border-radius:4px; font-weight:700; display:inline-block; margin-bottom:4px;'
                        : 'color:#94a3b8; display:inline-block; margin-bottom:4px;';

                    const axText = activePad.axes.slice(0, 8).map((v, idx) => {
                        const activeStyle = Math.abs(v) > 0.15 ? 'color:#38bdf8; font-weight:700;' : 'color:#64748b;';
                        return `<span style="${activeStyle}">Ax${idx}:${v.toFixed(2)}</span>`;
                    }).join(' | ');

                    const activeBtns = [];
                    if (activePad.buttons) {
                        activePad.buttons.forEach((b, idx) => {
                            if (b && (b.pressed || b.value > 0.5)) {
                                activeBtns.push(`Btn${idx}`);
                            }
                        });
                    }
                    const btnSummary = activeBtns.length > 0 ? activeBtns.join(', ') : '없음';

                    rawMonitor.innerHTML = `
                        <div style="${highlightStyle}">${lastChangedLabel}</div><br>
                        <span style="color:#64748b;">AXES:</span> ${axText}<br>
                        <span style="color:#64748b;">현재 ON 상태 버튼:</span> <span style="color:#34d399;">${btnSummary}</span>
                    `;
                }

                // 3) 채널별 PWM 계산 (아날로그 축 / 2단 스위치 / 3단 스위치 페어 모두 지원)
                for (let ch = 1; ch <= 8; ch++) {
                    const sourceCode = svRcChannelMap.axes[ch - 1] ?? (ch - 1);
                    const isInv = Boolean(svRcChannelMap.inv[ch - 1]);
                    let normalized = 0;

                    if (sourceCode >= 200) {
                        // 3단 스위치 모든 연속 쌍 (200 + b1 -> Btn(b1) & Btn(b1 + 1))
                        const b1Idx = sourceCode - 200;
                        const b2Idx = b1Idx + 1;
                        const b1 = activePad.buttons && activePad.buttons[b1Idx];
                        const b2 = activePad.buttons && activePad.buttons[b2Idx];
                        const on1 = Boolean(b1 && (b1.pressed || b1.value > 0.5));
                        const on2 = Boolean(b2 && (b2.pressed || b2.value > 0.5));

                        if (on1 && !on2) normalized = -1.0;      // 1단 (1000μs)
                        else if (!on1 && on2) normalized = 1.0;  // 3단 (2000μs)
                        else normalized = 0.0;                   // 2단 중립 (1500μs)
                    } else if (sourceCode >= 100) {
                        // 2단 스위치 (100 + buttonIndex)
                        const btnObj = activePad.buttons && activePad.buttons[sourceCode - 100];
                        const isPressed = Boolean(btnObj && (btnObj.pressed || btnObj.value > 0.5));
                        normalized = isPressed ? 1.0 : -1.0;
                    } else {
                        // 아날로그 축 (0~7)
                        const rawVal = activePad.axes[sourceCode];
                        if (typeof rawVal === 'number' && !isNaN(rawVal)) {
                            normalized = Math.max(-1, Math.min(1, rawVal));
                        }
                    }

                    const signed = normalized * (isInv ? -1 : 1);
                    const pwm = Math.round(1500 + signed * 500);
                    updateChannelUi(ch, pwm);
                }
            } else if (statusBadge) {
                statusBadge.textContent = '🟡 USB 조종기 대기 중 (스틱을 한 번 움직여 깨워주세요)';
                statusBadge.style.color = '#facc15';
            }
        } else if (hasFcRc && statusBadge) {
            statusBadge.textContent = '🟢 FC 수신기(MAVLink) 실시간 수신 중';
            statusBadge.style.color = '#34d399';
        }

        const fsRecEl = document.getElementById('sv-rc-fs-rec');
        if (fsRecEl && svRcCaptured[3]) {
            fsRecEl.textContent = Math.max(900, svRcCaptured[3].min - 15);
        }
    }, 60);
}



// [📏 측정/보정] 버튼 클릭 시 열리는 전용 측정 안내 모달
window.svOpenMeasureModal = function(key) {
    const upperKey = String(key || '').toUpperCase();
    // svOfficialMeta 미로드 상태에서도 키 이름(RC*, BATT*)으로 정확한 모달 즉시 판별
    let mType = (svOfficialMeta[key] || {}).measure_type;
    if (!mType) {
        if (upperKey.startsWith('RC') || upperKey.startsWith('FS_THR')) mType = 'RC';
        else if (upperKey.startsWith('BATT')) mType = 'BATTERY';
        else mType = 'SENSOR';
    }
    const curVal = svParams[key] !== undefined ? svParams[key] : '-';

    const guideMap = {
        SENSOR: {
            title: '🧭 지상 정적 센서 캘리브레이션',
            summary: '기체를 평지 및 6면 자세로 거치하여 하드웨어 고유 오프셋을 자동 측정합니다.',
            steps: [
                '프로펠러를 제거하고 기체를 진동이 없는 수평 바닥에 놓습니다.',
                '가속도계 보정 시 전/후/좌/우/상/하 6방향 자세 안내에 따라 기체를 고정합니다.',
                '나침반 보정 시 기체를 3축(Roll, Pitch, Yaw) 방향으로 천천히 회전시킵니다.',
                '보정 완료 후 상단 [새로고침]을 누르면 측정된 오프셋 값이 자동 반영됩니다.'
            ]
        },
        RC: {
            title: '🎮 조종기(RC) PWM 범위 및 페일세이프 측정',
            summary: '조종기 스틱의 실제 최소/최대/중립 PWM(μs) 값을 캡처해 기록합니다.',
            steps: [
                '조종기 전원을 켜고 수신기와 바인딩된 상태를 확인합니다.',
                '스로틀·롤·피치·요 스틱과 스위치를 상하좌우 끝까지 움직여 MIN/MAX 값을 기록합니다.',
                '모든 스틱을 중앙(중립)에 둔 상태에서 TRIM 값을 확정합니다.',
                'FS_THR_VALUE는 측정된 RC3_MIN 값보다 15μs 낮게 설정합니다. (예: 1000 → 985)'
            ]
        },
        BATTERY: {
            title: '🔋 배터리 전압 · 전류 실측 보정',
            summary: '멀티미터로 측정한 실제 배터리 전압과 GCS 표시 전압의 비율로 계수를 역산합니다.',
            steps: [
                '배터리를 기체에 연결하고 멀티미터로 배터리 단자의 실제 전압(V_real)을 측정합니다.',
                '현재 GCS 텔레메트리에 표시되는 전압(V_gcs)을 확인합니다.',
                '공식: 새 계수 = 현재 계수 × (실측 전압 ÷ GCS 표시 전압)',
                '계산된 값을 입력창에 넣고 [적용]을 누르면 즉시 전압 오차가 보정됩니다.'
            ]
        },
        FLIGHT: {
            title: '🚁 비행 중 동적 측정 및 제어기 튜닝',
            summary: '실제 호버링 비행 데이터 또는 AutoTune 모드를 통해 기체 물리 특성을 도출합니다.',
            steps: [
                'MOT_THST_HOVER: 바람이 적은 날 AltHold/Loiter 모드로 30초간 제자리 호버링 시 평균 스로틀 출력값을 기록합니다.',
                'ATC_RAT_*: 조종기 비행 모드 스위치에 AUTOTUNE을 할당해 이륙 후 자동 튜닝을 완료합니다.',
                '착륙 후 [Diff 비교] 창에서 비행 전 버전과 비교해 변경된 값을 검증하고 저장합니다.'
            ]
        }
    };

    // ✅ 수정 코드 (상단에 선언된 mType 사용)
    const g = guideMap[mType] || guideMap['SENSOR'];

    let modal = document.getElementById('sv-measure-guide-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'sv-measure-guide-modal';
        modal.style.cssText = 'position:fixed; inset:0; z-index:2147483646; background:rgba(2,6,23,0.78); display:flex; align-items:center; justify-content:center;';
        document.body.appendChild(modal);
    }

    if (mType === 'RC') {
        // 그 조종기에 마지막으로 저장했던 축/반전 설정이 자동으로 채워집니다.
        const restored = svLoadSavedRcMapForDevice(svRcProfileKey);
        if (restored) {
            svRcChannelMap = restored;
        }

        const chLabels = ['CH1 (Roll)', 'CH2 (Pitch)', 'CH3 (Throttle)', 'CH4 (Yaw)', 'CH5 (Mode)', 'CH6 (Aux1)', 'CH7 (Aux2)', 'CH8 (Aux3)'];
        const profileOpts = Object.entries(window.GCS_RC_PROFILES).map(([k, p]) =>
            `<option value="${k}" ${svRcProfileKey === k ? 'selected' : ''}>${p.label}</option>`
        ).join('');

        const rowsHtml = chLabels.map((label, idx) => {
            const ch = idx + 1;
            const initMin = svParams[`RC${ch}_MIN`] ?? 1100;
            const initMax = svParams[`RC${ch}_MAX`] ?? 1900;
            const initTrim = svParams[`RC${ch}_TRIM`] ?? 1500;
            const curAxis = svRcChannelMap.axes[idx] ?? idx;
            const curInv = Boolean(svRcChannelMap.inv[idx]);

            // 1) 아날로그 축(0~7)
            const axGroup = new Array(0, 1, 2, 3, 4, 5, 6, 7).map(ax =>
                `<option value="${ax}" ${curAxis === ax ? 'selected' : ''}>Ax${ax} (아날로그축)</option>`
            ).join('');

            // 2) 2단 토글 스위치(100~123 -> Btn0~Btn23)
            const btnGroup = Array.from({ length: 24 }, (_, bIdx) => {
                const code = 100 + bIdx;
                return `<option value="${code}" ${curAxis === code ? 'selected' : ''}>Btn${bIdx} (2단 스위치)</option>`;
            }).join('');

            // 3) 3단 토글 스위치 모든 연속 쌍 (200~222 -> Btn0/1, Btn1/2, Btn2/3, Btn3/4 ...)
            const triGroup = Array.from({ length: 23 }, (_, b1) => {
                const b2 = b1 + 1;
                const code = 200 + b1;
                return `<option value="${code}" ${curAxis === code ? 'selected' : ''}>3단: Btn${b1}/${b2}</option>`;
            }).join('');

            const axisOpts = axGroup + btnGroup + triGroup;


            // // 아날로그 축(0~7) + 디지털 스위치 버튼(100~119 -> Btn0~Btn19) 통합 옵션 생성
            // const axisOpts = new Array(0, 1, 2, 3, 4, 5, 6, 7).map(ax =>
            //     `<option value="${ax}" ${curAxis === ax ? 'selected' : ''}>Ax${ax} (축)</option>`
            // ).join('') + Array.from({ length: 20 }, (_, bIdx) => {
            //     const code = 100 + bIdx; // 100번대는 buttons 인덱스로 처리
            //     return `<option value="${code}" ${curAxis === code ? 'selected' : ''}>Btn${bIdx} (스위치)</option>`;
            // }).join('');

            return `
                <div style="display:grid; grid-template-columns:105px 62px 42px 1fr 48px 48px 48px; gap:6px; align-items:center; padding:5px 0; border-bottom:1px solid #1e293b; font-size:12px;">
                    <span style="font-weight:600; color:#cbd5e1;">${label}</span>
                    <select id="sv-rc-axis-sel-${ch}" onchange="svUpdateSingleChannelMap(${ch})" style="background:#020617; color:#38bdf8; border:1px solid #334155; border-radius:4px; padding:2px 3px; font-size:11px; font-family:Consolas,monospace;">
                        ${axisOpts}
                    </select>
                    <label style="display:flex; align-items:center; justify-content:center; gap:2px; font-size:11px; color:#facc15; cursor:pointer;" title="축 방향 반전">
                        <input type="checkbox" id="sv-rc-inv-chk-${ch}" ${curInv ? 'checked' : ''} onchange="svUpdateSingleChannelMap(${ch})" style="cursor:pointer;">반전
                    </label>
                    <div style="background:#020617; border:1px solid #334155; border-radius:4px; height:16px; position:relative; overflow:hidden;">
                        <div id="sv-rc-bar-${ch}" style="height:100%; width:50%; background:linear-gradient(90deg, #0284c7, #38bdf8); transition:width 0.06s linear;"></div>
                        <span id="sv-rc-cur-${ch}" style="position:absolute; inset:0; text-align:center; font-family:Consolas,monospace; font-size:11px; line-height:16px; color:#fff; font-weight:700;">1500</span>
                    </div>
                    <span id="sv-rc-min-${ch}" style="font-family:Consolas,monospace; text-align:center; color:#34d399;">${initMin}</span>
                    <span id="sv-rc-trim-${ch}" style="font-family:Consolas,monospace; text-align:center; color:#facc15;">${initTrim}</span>
                    <span id="sv-rc-max-${ch}" style="font-family:Consolas,monospace; text-align:center; color:#f87171;">${initMax}</span>
                </div>
            `;
        }).join('');

        modal.innerHTML = `
            <div style="width:720px; max-width:96vw; background:#0f172a; border:1px solid #38bdf8; border-radius:10px; padding:18px 22px; color:#f1f5f9; box-shadow:0 20px 45px rgba(0,0,0,0.85);">
                <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #1e293b; padding-bottom:10px; margin-bottom:10px;">
                    <div>
                        <div style="font-size:15.5px; font-weight:700; color:#38bdf8;">🎮 조종기(RC) 메이커 매핑 & 실시간 PWM 캘리브레이션</div>
                        <div id="sv-rc-conn-badge" style="font-size:12px; color:#facc15; margin-top:2px;">🟡 USB 조종기 상태 확인 중...</div>
                    </div>
                    <button onclick="svCloseMeasureModal()" style="background:none; border:none; color:#94a3b8; font-size:20px; cursor:pointer;">✕</button>
                </div>

                <!-- 조종기 메이커 & Mode 선택 바 -->
                <div style="display:grid; grid-template-columns:1.5fr 1fr; gap:8px; background:#1e293b; padding:8px 10px; border-radius:6px; margin-bottom:10px; border:1px solid #334155;">
                    <div style="display:flex; align-items:center; gap:6px;">
                        <span style="font-size:11.5px; color:#94a3b8; white-space:nowrap;">조종기 메이커:</span>
                        <select id="sv-rc-profile-select" onchange="svApplyRcProfilePreset(this.value, null)" style="flex:1; background:#0f172a; color:#38bdf8; border:1px solid #475569; border-radius:5px; padding:4px 6px; font-size:12px; font-weight:700;">
                            ${profileOpts}
                        </select>
                    </div>
                    <div style="display:flex; align-items:center; gap:6px;">
                        <span style="font-size:11.5px; color:#94a3b8; white-space:nowrap;">조작 모드:</span>
                        <select id="sv-rc-mode-select" onchange="svApplyRcProfilePreset(null, this.value)" style="flex:1; background:#0f172a; color:#f8fafc; border:1px solid #475569; border-radius:5px; padding:4px 6px; font-size:12px; font-weight:700;">
                            <option value="MODE2" ${svRcStickMode === 'MODE2' ? 'selected' : ''}>Mode 2 (좌:고도/회전)</option>
                            <option value="MODE1" ${svRcStickMode === 'MODE1' ? 'selected' : ''}>Mode 1 (좌:전진/회전)</option>
                        </select>
                    </div>
                </div>

                <div style="display:flex; gap:8px; margin-bottom:10px; flex-wrap:wrap;">
                    <button id="sv-rc-capture-btn" onclick="svToggleRcCapture()" style="background:#0284c7; color:#fff; border:none; border-radius:6px; padding:6px 12px; font-size:12px; font-weight:700; cursor:pointer;">🔴 MIN/MAX 캡처 시작</button>
                    <button onclick="svCaptureRcTrim()" style="background:#334155; color:#facc15; border:1px solid #475569; border-radius:6px; padding:6px 12px; font-size:12px; font-weight:700; cursor:pointer;">🎯 현재 위치를 TRIM(중립)으로 캡처</button>
                </div>

                <div style="display:grid; grid-template-columns:105px 62px 42px 1fr 48px 48px 48px; gap:6px; padding:5px 0; border-bottom:1px solid #334155; font-size:11px; font-weight:700; color:#94a3b8;">
                    <span>채널</span>
                    <span style="text-align:center;">HID 축</span>
                    <span style="text-align:center;">방향</span>
                    <span style="text-align:center;">실시간 PWM (800~2200μs)</span>
                    <span style="text-align:center; color:#34d399;">MIN</span>
                    <span style="text-align:center; color:#facc15;">TRIM</span>
                    <span style="text-align:center; color:#f87171;">MAX</span>
                </div>
                <div style="margin-bottom:10px;">${rowsHtml}</div>

                <!-- 실시간 Raw USB 축 모니터 -->
                <div style="background:#020617; border:1px solid #334155; border-radius:6px; padding:6px 10px; margin-bottom:10px; font-family:Consolas,monospace; font-size:11px;">
                    <span style="color:#64748b;">RAW USB AXES: </span>
                    <span id="sv-rc-raw-axes" style="color:#94a3b8;">스틱을 움직이면 원시 축 번호(Ax0~Ax7)가 표시됩니다</span>
                </div>

                <div style="background:#1e293b; border:1px solid #334155; border-radius:6px; padding:8px 12px; margin-bottom:14px; display:flex; justify-content:space-between; align-items:center; font-size:12px;">
                    <span>🛡️ <b>FS_THR_VALUE</b> 자동 추천값 (RC3_MIN - 15μs):</span>
                    <span id="sv-rc-fs-rec" style="font-family:Consolas,monospace; font-size:14px; font-weight:700; color:#38bdf8;">${Math.max(900, (Number(svParams['RC3_MIN']) || 1000) - 15)}</span>
                </div>

                <div style="display:flex; justify-content:flex-end; gap:8px;">
                    <button onclick="svCloseMeasureModal()" style="background:#334155; color:#f1f5f9; border:none; border-radius:6px; padding:7px 15px; font-size:12.5px; font-weight:600; cursor:pointer;">취소</button>
                    <button onclick="svApplyCapturedRcParams()" style="background:#059669; color:#fff; border:none; border-radius:6px; padding:7px 15px; font-size:12.5px; font-weight:700; cursor:pointer;">💾 측정값 기체에 일괄 적용</button>
                </div>
            </div>
        `;
        modal.style.display = 'flex';
        svStartRcTelemetryLoop();
        return;
    }

    if (mType === 'BATTERY') {
        const isAmp = key.toUpperCase().includes('AMP');
        const unitLabel = isAmp ? 'A (암페어)' : 'V (볼트)';
        const targetLabel = isAmp ? '전류(Current)' : '전압(Voltage)';
        const curMultVal = svParams[key] !== undefined ? svParams[key] : (isAmp ? 17.0 : 10.1);

        modal.innerHTML = `
            <div style="width:520px; max-width:95vw; background:#0f172a; border:1px solid #38bdf8; border-radius:10px; padding:20px 24px; color:#f1f5f9; box-shadow:0 20px 45px rgba(0,0,0,0.85);">
                <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #1e293b; padding-bottom:12px; margin-bottom:14px;">
                    <div>
                        <div style="font-size:15.5px; font-weight:700; color:#38bdf8;">🔋 배터리 ${targetLabel} 멀티미터 실측 역산 계산기</div>
                        <div style="font-family:Consolas,monospace; font-size:12px; color:#94a3b8; margin-top:2px;">대상 파라미터: <b style="color:#facc15;">${key}</b></div>
                    </div>
                    <button onclick="svCloseMeasureModal()" style="background:none; border:none; color:#94a3b8; font-size:20px; cursor:pointer;">✕</button>
                </div>

                <div style="display:flex; justify-content:space-between; align-items:center; background:#1e293b; padding:8px 12px; border-radius:6px; margin-bottom:14px; font-size:12px;">
                    <span>📡 기체 연결 상태</span>
                    <span id="sv-batt-live-badge" style="color:#facc15; font-weight:700;">🟡 수동 입력 대기 (기체 연결 시 자동 수신)</span>
                </div>

                <div style="display:grid; gap:12px; margin-bottom:16px; font-size:13px;">
                    <div style="display:flex; justify-content:space-between; align-items:center;">
                        <label style="color:#cbd5e1;">1. 현재 설정된 보정 계수 (<b>${key}</b>)</label>
                        <input type="number" step="any" id="sv-batt-cur-mult" value="${curMultVal}" oninput="svCalcBatteryMultiplier('${key}')"
                               style="width:140px; padding:6px 10px; background:#020617; border:1px solid #334155; border-radius:5px; color:#facc15; font-family:Consolas,monospace; text-align:right; font-weight:700;">
                    </div>
                    <div style="display:flex; justify-content:space-between; align-items:center;">
                        <label style="color:#cbd5e1;">2. GCS 텔레메트리 표시 ${targetLabel} (${unitLabel})</label>
                        <input type="number" step="any" id="sv-batt-gcs-val" placeholder="예: 24.10" oninput="svCalcBatteryMultiplier('${key}')"
                               style="width:140px; padding:6px 10px; background:#020617; border:1px solid #334155; border-radius:5px; color:#38bdf8; font-family:Consolas,monospace; text-align:right; font-weight:700;">
                    </div>
                    <div style="display:flex; justify-content:space-between; align-items:center;">
                        <label style="color:#f8fafc; font-weight:700;">3. 멀티미터 실측 ${targetLabel} (${unitLabel})</label>
                        <input type="number" step="any" id="sv-batt-real-val" placeholder="실측값 입력" oninput="svCalcBatteryMultiplier('${key}')"
                               style="width:140px; padding:6px 10px; background:#020617; border:1px solid #f59e0b; border-radius:5px; color:#ffffff; font-family:Consolas,monospace; text-align:right; font-weight:700;">
                    </div>
                </div>

                <div style="background:#020617; border:1px solid #334155; border-radius:8px; padding:12px 16px; margin-bottom:16px; display:flex; justify-content:space-between; align-items:center;">
                    <div>
                        <div style="font-size:12px; color:#94a3b8;">계산된 새 보정 계수 (<b>${key}</b>)</div>
                        <div style="font-size:11px; color:#64748b; margin-top:2px;">공식: 현재 계수 × (멀티미터 실측값 ÷ GCS 표시값)</div>
                    </div>
                    <div id="sv-batt-new-mult" style="font-family:Consolas,monospace; font-size:18px; font-weight:700; color:#94a3b8;">-</div>
                </div>

                <div style="display:flex; justify-content:flex-end; gap:8px;">
                    <button onclick="svCloseMeasureModal()" style="background:#334155; color:#f1f5f9; border:none; border-radius:6px; padding:8px 16px; font-size:12.5px; font-weight:600; cursor:pointer;">취소</button>
                    <button id="sv-batt-apply-btn" disabled onclick="svApplyBatteryMultiplier()" style="background:#059669; color:#fff; border:none; border-radius:6px; padding:8px 16px; font-size:12.5px; font-weight:700; cursor:pointer;">💾 보정 계수 기체 적용</button>
                </div>
            </div>
        `;
        modal.style.display = 'flex';
        svStartBatteryTelemetryLoop(key, isAmp);
        return;
    }

    if (mType === 'FLIGHT') {
        const curHoverVal = svParams['MOT_THST_HOVER'] !== undefined ? Number(svParams['MOT_THST_HOVER']).toFixed(3) : '0.350';
        const isAutoTuneParam = upperKey.startsWith('ATC_RAT_') || upperKey.startsWith('AUTOTUNE_');

        modal.innerHTML = `
            <div style="width:580px; max-width:95vw; background:#0f172a; border:1px solid #38bdf8; border-radius:10px; padding:20px 24px; color:#f1f5f9; box-shadow:0 20px 45px rgba(0,0,0,0.85);">
                <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #1e293b; padding-bottom:12px; margin-bottom:14px;">
                    <div>
                        <div style="font-size:15.5px; font-weight:700; color:#38bdf8;">🚁 비행 중 호버링 스로틀 실측 & AutoTune 검증</div>
                        <div style="font-family:Consolas,monospace; font-size:12px; color:#94a3b8; margin-top:2px;">선택 파라미터: <b style="color:#facc15;">${key}</b></div>
                    </div>
                    <button onclick="svCloseMeasureModal()" style="background:none; border:none; color:#94a3b8; font-size:20px; cursor:pointer;">✕</button>
                </div>

                <!-- 1. 실시간 비행 호버링 스로틀 집계 패널 -->
                <div style="background:#020617; border:1px solid #334155; border-radius:8px; padding:14px; margin-bottom:14px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                        <span style="font-size:13px; font-weight:700; color:#34d399;">📊 실시간 호버링 스로틀 자동 실측 (MOT_THST_HOVER)</span>
                        <span id="sv-flight-sample-badge" style="font-size:11.5px; color:#facc15; font-weight:700;">⚪ 비행 대기 중 (이륙 후 자동 수집)</span>
                    </div>

                    <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin-bottom:12px; text-align:center;">
                        <div style="background:#0f172a; border:1px solid #1e293b; border-radius:6px; padding:8px;">
                            <div style="font-size:11px; color:#94a3b8;">현재 기체 설정값</div>
                            <div style="font-family:Consolas,monospace; font-size:16px; font-weight:700; color:#cbd5e1; margin-top:2px;">${curHoverVal}</div>
                        </div>
                        <div style="background:#0f172a; border:1px solid #1e293b; border-radius:6px; padding:8px;">
                            <div style="font-size:11px; color:#94a3b8;">실시간 스로틀 출력</div>
                            <div id="sv-flight-cur-thr" style="font-family:Consolas,monospace; font-size:16px; font-weight:700; color:#38bdf8; margin-top:2px;">0%</div>
                        </div>
                        <div style="background:#0f172a; border:1px solid #334155; border-radius:6px; padding:8px;">
                            <div style="font-size:11px; color:#94a3b8;">실측 평균 추천값</div>
                            <div id="sv-flight-rec-hover" style="font-family:Consolas,monospace; font-size:16px; font-weight:700; color:#34d399; margin-top:2px;">-</div>
                        </div>
                    </div>

                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                        <span id="sv-flight-sample-cnt" style="font-size:11.5px; color:#94a3b8;">누적 샘플: 0개 (Loiter/AltHold 30초 호버링 권장)</span>
                        <div style="display:flex; gap:6px;">
                            <button type="button" onclick="svResetHoverSamples()" style="background:#334155; color:#e2e8f0; border:1px solid #475569; border-radius:5px; padding:5px 10px; font-size:11.5px; cursor:pointer;">🔄 샘플 초기화</button>
                            <button type="button" id="sv-flight-apply-hover-btn" disabled onclick="svApplyRecommendedHover()" style="background:#059669; color:#fff; border:none; border-radius:5px; padding:5px 12px; font-size:11.5px; font-weight:700; cursor:pointer;">💾 MOT_THST_HOVER 적용</button>
                        </div>
                    </div>
                </div>

                <!-- 2. AutoTune 비행 후 PID 변경분 Diff 검증 연동 -->
                <div style="background:${isAutoTuneParam ? 'rgba(56,189,248,0.08)' : '#1e293b'}; border:1px solid ${isAutoTuneParam ? '#38bdf8' : '#334155'}; border-radius:8px; padding:13px 14px; margin-bottom:16px;">
                    <div style="font-size:13px; font-weight:700; color:#c084fc; margin-bottom:6px;">🎛️ AutoTune 자동 PID 튜닝 검증 가이드 (ATC_RAT_*)</div>
                    <ol style="margin:0 0 10px 0; padding-left:18px; font-size:12px; color:#cbd5e1; line-height:1.55;">
                        <li>비행 전 상단 <b>[버전 저장]</b>으로 현재 PID 기준 스냅샷(예: <code>pre-autotune</code>)을 남깁니다.</li>
                        <li>바람이 잔잔한 날 <b>AUTOTUNE</b> 모드로 이륙해 Roll/Pitch/Yaw 자동 튜닝 완료 후 착륙·시동 해제합니다.</li>
                        <li>상단 <b>[새로고침]</b> 후 아래 버튼을 눌러 튜닝 전 버전과 <code>ATC_RAT_*</code> 변경분을 비교·검증합니다.</li>
                    </ol>
                    <div style="display:flex; justify-content:flex-end;">
                        <button type="button" onclick="svLaunchAutoTuneDiffCheck()" style="background:#7c3aed; color:#fff; border:none; border-radius:6px; padding:6px 12px; font-size:12px; font-weight:700; cursor:pointer;">🔍 AutoTune 전/후 PID Diff 비교 열기</button>
                    </div>
                </div>

                <div style="display:flex; justify-content:flex-end;">
                    <button type="button" onclick="svCloseMeasureModal()" style="background:#334155; color:#f1f5f9; border:none; border-radius:6px; padding:8px 16px; font-size:12.5px; font-weight:600; cursor:pointer;">닫기</button>
                </div>
            </div>
        `;
        modal.style.display = 'flex';
        svStartFlightTelemetryLoop();
        return;
    }


    const targetMap = {
            accel:   { title: '📐 가속도계 (6면)', btnText: '▶ 가속도계 6면 보정 시작', params: ['INS_ACCOFFS_X', 'INS_ACCOFFS_Y', 'INS_ACCOFFS_Z', 'INS_ACCSCAL_X', 'INS_ACCSCAL_Y', 'INS_ACCSCAL_Z'] },
            compass: { title: '🧲 나침반 (3축)',   btnText: '▶ 나침반 3축 보정 시작',   params: ['COMPASS_OFS_X', 'COMPASS_OFS_Y', 'COMPASS_OFS_Z', 'COMPASS_DIA_X', 'COMPASS_DIA_Y', 'COMPASS_DIA_Z'] },
            level:   { title: '⚖️ 수평 기준점',    btnText: '▶ 수평 기준점 보정 시작',  params: ['AHRS_TRIM_X', 'AHRS_TRIM_Y', 'AHRS_TRIM_Z'] },
            gyro:    { title: '🌀 자이로 영점',    btnText: '▶ 자이로 영점 보정 시작',  params: ['INS_GYROFFS_X', 'INS_GYROFFS_Y', 'INS_GYROFFS_Z'] }
        };

    // 초기 열릴 때 파라미터 이름에 맞는 탭 자동 선택 (paramKey -> key 로 수정)
    const safeKey = String(key || '').toUpperCase();
    let initTab = 'accel';
    if (safeKey.startsWith('COMPASS')) initTab = 'compass';
    else if (safeKey.startsWith('AHRS_TRIM')) initTab = 'level';
    else if (safeKey.startsWith('INS_GYRO')) initTab = 'gyro';

    // 4개 탭 각각에 독립된 패널 + 전용 시작 버튼 + 전용 대상 파라미터 표 생성
    const panelsHtml = Object.entries(targetMap).map(([tKey, cfg]) => {
        const rowsHtml = cfg.params.map(p => {
            const curV = svParams[p] !== undefined ? Number(svParams[p]).toFixed(4) : '-';
            return `
                <tr style="border-bottom:1px solid #1e293b;">
                    <td style="padding:5px 8px; font-family:Consolas,monospace; font-weight:700; color:#38bdf8;">${p}</td>
                    <td id="sv-res-old-${tKey}-${p}" style="padding:5px 8px; font-family:Consolas,monospace; text-align:right; color:#94a3b8;">${curV}</td>
                    <td id="sv-res-new-${tKey}-${p}" style="padding:5px 8px; font-family:Consolas,monospace; text-align:right; font-weight:700; color:#e2e8f0;">${curV}</td>
                    <td id="sv-res-stat-${tKey}-${p}" style="padding:5px 8px; text-align:center; font-size:11px; color:#64748b;">대기 중</td>
                </tr>
            `;
        }).join('');

        const accelPoseHtml = (tKey === 'accel') ? `
            <div id="sv-accel-pose-box" style="background:#0f172a; border:1px solid #334155; border-radius:7px; padding:10px; margin-bottom:12px;">
                <div style="font-size:11.5px; color:#fbbf24; font-weight:700; margin-bottom:6px;">📐 가속도계 6면 자세 단계 (각 자세 2초 정지 시 자동 인식)</div>
                <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:6px;">
                    <button type="button" id="sv-pose-btn-1" onclick="svSendAccelPoseConfirm(1)" style="background:#1e293b; color:#cbd5e1; border:1px solid #334155; border-radius:5px; padding:7px; font-size:11.5px; font-weight:600; cursor:pointer;">1. 수평 (Level)</button>
                    <button type="button" id="sv-pose-btn-2" onclick="svSendAccelPoseConfirm(2)" style="background:#1e293b; color:#cbd5e1; border:1px solid #334155; border-radius:5px; padding:7px; font-size:11.5px; font-weight:600; cursor:pointer;">2. 좌측면 (Left)</button>
                    <button type="button" id="sv-pose-btn-3" onclick="svSendAccelPoseConfirm(3)" style="background:#1e293b; color:#cbd5e1; border:1px solid #334155; border-radius:5px; padding:7px; font-size:11.5px; font-weight:600; cursor:pointer;">3. 우측면 (Right)</button>
                    <button type="button" id="sv-pose-btn-4" onclick="svSendAccelPoseConfirm(4)" style="background:#1e293b; color:#cbd5e1; border:1px solid #334155; border-radius:5px; padding:7px; font-size:11.5px; font-weight:600; cursor:pointer;">4. 기수 아래 (Nose Down)</button>
                    <button type="button" id="sv-pose-btn-5" onclick="svSendAccelPoseConfirm(5)" style="background:#1e293b; color:#cbd5e1; border:1px solid #334155; border-radius:5px; padding:7px; font-size:11.5px; font-weight:600; cursor:pointer;">5. 기수 위 (Nose Up)</button>
                    <button type="button" id="sv-pose-btn-6" onclick="svSendAccelPoseConfirm(6)" style="background:#1e293b; color:#cbd5e1; border:1px solid #334155; border-radius:5px; padding:7px; font-size:11.5px; font-weight:600; cursor:pointer;">6. 뒤집기 (Back)</button>
                </div>
            </div>
        ` : '';

        return `
            <div id="sv-sensor-panel-${tKey}" class="sv-sensor-panel" style="display:${tKey === initTab ? 'block' : 'none'};">
                ${accelPoseHtml}
                <div style="background:#020617; border:1px solid #334155; border-radius:7px; padding:12px; margin-bottom:12px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                        <span style="font-size:12.5px; font-weight:700; color:#38bdf8;">📊 ${cfg.title} 대상 지표 및 보정 결과</span>
                        <div style="display:flex; gap:6px;">
                            <button type="button" onclick="svStartSensorCalibWizard('${tKey}')" style="background:#0284c7; color:#fff; border:none; border-radius:5px; padding:6px 12px; font-size:12px; font-weight:700; cursor:pointer;">${cfg.btnText}</button>
                            <button type="button" id="sv-apply-btn-${tKey}" onclick="svApplyMeasuredSensorParams('${tKey}')" style="background:#059669; color:#fff; border:none; border-radius:5px; padding:6px 12px; font-size:12px; font-weight:700; cursor:pointer;">💾 기체 파라미터 적용</button>
                        </div>
                    </div>
                    <table style="width:100%; border-collapse:collapse; font-size:12px;">
                        <thead>
                            <tr style="border-bottom:1px solid #334155; color:#94a3b8;">
                                <th style="padding:4px 8px; text-align:left;">대상 파라미터</th>
                                <th style="padding:4px 8px; text-align:right;">보정 전</th>
                                <th style="padding:4px 8px; text-align:right;">측정된 새 값</th>
                                <th style="padding:4px 8px; text-align:center;">상태</th>
                            </tr>
                        </thead>
                        <tbody>${rowsHtml}</tbody>
                    </table>
                </div>
            </div>
        `;
    }).join('');

    modal.innerHTML = `
        <div style="width:580px; max-width:95vw; background:#0f172a; border:1px solid #38bdf8; border-radius:10px; padding:20px 24px; color:#f1f5f9; box-shadow:0 20px 45px rgba(0,0,0,0.85);">
            <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #1e293b; padding-bottom:12px; margin-bottom:14px;">
                <div>
                    <div style="font-size:15px; font-weight:700; color:#38bdf8;">🧭 지상 센서 캘리브레이션 마법사</div>
                    <div style="font-size:12px; color:#94a3b8; margin-top:2px;">각 탭은 독립적으로 동작하며, 측정 완료 후 해당 탭의 [기체 파라미터 적용]으로 반영합니다.</div>
                </div>
                <button onclick="svCloseMeasureModal()" style="background:none; border:none; color:#94a3b8; font-size:20px; cursor:pointer;">✕</button>
            </div>

            <div style="display:grid; grid-template-columns:repeat(4,1fr); gap:8px; margin-bottom:12px;">
                <button type="button" class="sv-sensor-tab-btn" data-sensor="accel" onclick="svSelectSensorTab('accel')" style="background:${initTab==='accel'?'#0284c7':'#1e293b'}; color:#fff; border:1px solid ${initTab==='accel'?'#38bdf8':'#334155'}; border-radius:6px; padding:9px 6px; font-size:12px; font-weight:700; cursor:pointer;">📐 가속도계 (6면)</button>
                <button type="button" class="sv-sensor-tab-btn" data-sensor="compass" onclick="svSelectSensorTab('compass')" style="background:${initTab==='compass'?'#0284c7':'#1e293b'}; color:#fff; border:1px solid ${initTab==='compass'?'#38bdf8':'#334155'}; border-radius:6px; padding:9px 6px; font-size:12px; font-weight:700; cursor:pointer;">🧲 나침반 (3축)</button>
                <button type="button" class="sv-sensor-tab-btn" data-sensor="level" onclick="svSelectSensorTab('level')" style="background:${initTab==='level'?'#0284c7':'#1e293b'}; color:#fff; border:1px solid ${initTab==='level'?'#38bdf8':'#334155'}; border-radius:6px; padding:9px 6px; font-size:12px; font-weight:700; cursor:pointer;">⚖️ 수평 기준점</button>
                <button type="button" class="sv-sensor-tab-btn" data-sensor="gyro" onclick="svSelectSensorTab('gyro')" style="background:${initTab==='gyro'?'#0284c7':'#1e293b'}; color:#fff; border:1px solid ${initTab==='gyro'?'#38bdf8':'#334155'}; border-radius:6px; padding:9px 6px; font-size:12px; font-weight:700; cursor:pointer;">🌀 자이로 영점</button>
            </div>

            <div style="background:#020617; border:1px solid #334155; border-radius:7px; padding:11px 14px; margin-bottom:12px;">
                <div style="font-size:11px; color:#94a3b8; margin-bottom:3px;">실시간 FC 캘리브레이션 상태</div>
                <div id="sv-sensor-live-msg" style="font-family:Consolas,monospace; font-size:12.5px; font-weight:700; color:#e2e8f0;">
                    아래 해당 탭의 [보정 시작] 버튼을 누르면 측정을 시작합니다.
                </div>
            </div>

            ${panelsHtml}

            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-top:6px;">
                <button type="button" onclick="svCancelSensorCalib()" style="background:#991b1b; color:#fecaca; border:1px solid #ef4444; border-radius:6px; padding:8px 14px; font-size:12.5px; font-weight:700; cursor:pointer;">🔄 보정 초기화 / 강제 중단</button>
                <button type="button" onclick="svCloseMeasureModal()" style="background:#334155; color:#f1f5f9; border:none; border-radius:6px; padding:8px 16px; font-size:12.5px; font-weight:600; cursor:pointer;">닫기</button>
    `;    
    modal.style.display = 'flex';
};



// ==========================================================
// 마우스 오버 전용 플로팅 툴팁 (파라미터 On 시에만 설명 표시)
// ==========================================================
function svEnsureHoverTooltip() {
    let tip = document.getElementById('sv-param-hover-tooltip');
    if (!tip) {
        tip = document.createElement('div');
        tip.id = 'sv-param-hover-tooltip';
        tip.style.cssText = [
            'position:fixed', 'left:0px', 'top:0px', 'z-index:2147483647',
            'display:none', 'max-width:440px', 'min-width:240px',
            'background:#0f172a', 'color:#f1f5f9', 'border:1px solid #38bdf8',
            'border-radius:8px', 'padding:11px 14px', 'font-size:12.5px',
            'line-height:1.5', 'box-shadow:0 10px 28px rgba(0,0,0,0.85)',
            'pointer-events:none', 'word-break:keep-all'
        ].join(';');
        document.body.appendChild(tip);
    } else if (tip.parentElement !== document.body) {
        document.body.appendChild(tip);
    }
    return tip;
}


window.svShowParamTooltip = function(e, key) {
    const info = svOfficialMeta[key];
    if (!info || (!info.description && !info.description_ko)) return;

    const tip = svEnsureHoverTooltip();

    // 한글 설명 먼저, 영어 설명 나중 순서로 구성
    const koHtml = info.description_ko
        ? `<div style="color:#f8fafc; font-weight:600; font-size:13px; margin-bottom:${info.description ? '6px' : '0'};">${info.description_ko}</div>`
        : '';
    const enHtml = info.description
        ? `<div style="color:#94a3b8; font-size:11.5px; ${info.description_ko ? 'border-top:1px solid #334155; padding-top:6px;' : ''}">${info.description}</div>`
        : '';

    tip.innerHTML = `
        <div style="font-family:Consolas,monospace; font-weight:700; color:#38bdf8; margin-bottom:5px; font-size:12.5px;">${key}</div>
        ${koHtml}
        ${enHtml}
    `;
    tip.style.display = 'block';
    svMoveParamTooltip(e);
};

window.svMoveParamTooltip = function(e) {
    const tip = document.getElementById('sv-param-hover-tooltip');
    if (!tip || tip.style.display === 'none') return;

    const tipW = tip.offsetWidth || 320;
    const tipH = tip.offsetHeight || 90;
    const margin = 12;

    // 기본 위치: 마우스 커서 바로 위쪽
    let left = e.clientX - 20;
    let top = e.clientY - tipH - margin;

    // 화면 위쪽 공간이 부족하면 마우스 커서 아래쪽에 표시
    if (top < 10) {
        top = e.clientY + margin + 8;
    }
    // 화면 오른쪽 끝을 벗어나지 않도록 보정
    if (left + tipW > window.innerWidth - 12) {
        left = window.innerWidth - tipW - 12;
    }
    if (left < 10) left = 10;

    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
};


window.svHideParamTooltip = function() {
    const tip = document.getElementById('sv-param-hover-tooltip');
    if (tip) tip.style.display = 'none';
};




// [추가] 사용자가 input 숫자를 변경할 때 호출 (미적용 상태 표시)
window.svMarkDirty = function (key, valStr) {
    const numVal = parseFloat(valStr);
    const inputEl = document.getElementById(`sv-in-${key}`);

    if (isNaN(numVal) || numVal === Number(svParams[key])) {
        delete svDirtyParams[key];
        if (inputEl) inputEl.style.borderColor = '#475569';
    } else {
        svDirtyParams[key] = {
            value: numVal,
            isInt: Number.isInteger(numVal) && !valStr.includes('.')
        };
        if (inputEl) inputEl.style.borderColor = '#f59e0b'; // 주황색 테두리 (미적용 알림)
    }
    svValidateSafetyRules();
};

// ==========================================================
// [2순위] ArduPilot 핵심 파라미터 수식·부등식 실시간 안전 검증
// ==========================================================
const SV_SAFETY_RULES = [
    {
        id: 'BATT_VOLT_ORDER',
        params: ['BATT_LOW_VOLT', 'BATT_CRT_VOLT'],
        check: (v) => v.BATT_LOW_VOLT > 0 && v.BATT_CRT_VOLT > 0 && v.BATT_LOW_VOLT <= v.BATT_CRT_VOLT,
        msg: (v) => `1차 경고 전압(BATT_LOW_VOLT: ${v.BATT_LOW_VOLT}V)은 긴급 페일세이프 전압(BATT_CRT_VOLT: ${v.BATT_CRT_VOLT}V)보다 반드시 커야 합니다.`
    },
    {
        id: 'BATT_ARM_VOLT_ORDER',
        params: ['BATT_ARM_VOLT', 'BATT_LOW_VOLT'],
        check: (v) => v.BATT_ARM_VOLT > 0 && v.BATT_LOW_VOLT > 0 && v.BATT_ARM_VOLT <= v.BATT_LOW_VOLT,
        msg: (v) => `시동 허용 최소 전압(BATT_ARM_VOLT: ${v.BATT_ARM_VOLT}V)은 1차 저전압 경고(BATT_LOW_VOLT: ${v.BATT_LOW_VOLT}V)보다 높게 설정해야 합니다.`
    },
    {
        id: 'MOT_SPIN_ORDER',
        params: ['MOT_SPIN_ARM', 'MOT_SPIN_MIN', 'MOT_SPIN_MAX'],
        check: (v) => v.MOT_SPIN_ARM >= v.MOT_SPIN_MIN || v.MOT_SPIN_MIN >= v.MOT_SPIN_MAX,
        msg: (v) => `모터 출력 순서 위반: MOT_SPIN_ARM(${v.MOT_SPIN_ARM}) < MOT_SPIN_MIN(${v.MOT_SPIN_MIN}) < MOT_SPIN_MAX(${v.MOT_SPIN_MAX}) 조건을 만족해야 합니다.`
    },
    {
        id: 'MOT_THST_HOVER_RANGE',
        params: ['MOT_THST_HOVER', 'MOT_SPIN_MIN', 'MOT_SPIN_MAX'],
        check: (v) => v.MOT_THST_HOVER > 0 && (v.MOT_THST_HOVER <= v.MOT_SPIN_MIN || v.MOT_THST_HOVER >= v.MOT_SPIN_MAX),
        msg: (v) => `호버링 스로틀(MOT_THST_HOVER: ${v.MOT_THST_HOVER})은 최소 회전(MOT_SPIN_MIN: ${v.MOT_SPIN_MIN})과 최대 추력(MOT_SPIN_MAX: ${v.MOT_SPIN_MAX}) 사이여야 합니다.`
    },
    {
        id: 'RC3_PWM_ORDER',
        params: ['RC3_MIN', 'RC3_TRIM', 'RC3_MAX'],
        check: (v) => v.RC3_MIN > 0 && v.RC3_MAX > 0 && !(v.RC3_MIN <= v.RC3_TRIM && v.RC3_TRIM <= v.RC3_MAX),
        msg: (v) => `스로틀 PWM 범위 위반: RC3_MIN(${v.RC3_MIN}) ≤ RC3_TRIM(${v.RC3_TRIM}) ≤ RC3_MAX(${v.RC3_MAX}) 순서여야 합니다.`
    },
    {
        id: 'FS_THR_BELOW_RC3_MIN',
        params: ['FS_THR_VALUE', 'RC3_MIN', 'FS_THR_ENABLE'],
        check: (v) => v.FS_THR_ENABLE > 0 && v.FS_THR_VALUE > 0 && v.RC3_MIN > 0 && v.FS_THR_VALUE >= (v.RC3_MIN - 10),
        msg: (v) => `조종기 페일세이프 기준값(FS_THR_VALUE: ${v.FS_THR_VALUE})은 평상시 최소 스로틀(RC3_MIN: ${v.RC3_MIN})보다 최소 10~25µs 낮아야 오작동을 막습니다.`
    },
    {
        id: 'FENCE_ALT_ORDER',
        params: ['FENCE_ALT_MAX', 'FENCE_ALT_MIN', 'FENCE_ENABLE'],
        check: (v) => v.FENCE_ENABLE > 0 && v.FENCE_ALT_MIN > 0 && v.FENCE_ALT_MAX > 0 && v.FENCE_ALT_MAX <= v.FENCE_ALT_MIN,
        msg: (v) => `지오펜스 최대 고도(FENCE_ALT_MAX: ${v.FENCE_ALT_MAX}m)는 최소 고도(FENCE_ALT_MIN: ${v.FENCE_ALT_MIN}m)보다 커야 합니다.`
    },
    {
        id: 'RTL_ALT_VS_FENCE',
        params: ['RTL_ALT', 'FENCE_ALT_MAX', 'FENCE_ENABLE'],
        check: (v) => v.FENCE_ENABLE > 0 && v.FENCE_ALT_MAX > 0 && v.RTL_ALT > 0 && (v.RTL_ALT / 100.0) >= v.FENCE_ALT_MAX,
        msg: (v) => `자동 귀환 고도(RTL_ALT: ${(v.RTL_ALT / 100).toFixed(1)}m)가 지오펜스 상한(FENCE_ALT_MAX: ${v.FENCE_ALT_MAX}m) 이상으로 설정되어 귀환 시 펜스 충돌 위험이 있습니다.`
    }
];

// 현재 화면 입력값(미저장 수정분 포함) 기준 현재 파라미터 값 조회
function svGetEffectiveParamVal(paramKey) {
    const inputEl = document.getElementById(`sv-in-${paramKey}`);
    if (inputEl && inputEl.value !== '') {
        const parsed = parseFloat(inputEl.value);
        if (!isNaN(parsed)) return parsed;
    }
    if (svDirtyParams[paramKey] !== undefined) {
        const raw = typeof svDirtyParams[paramKey] === 'object' ? svDirtyParams[paramKey].value : svDirtyParams[paramKey];
        const parsed = parseFloat(raw);
        if (!isNaN(parsed)) return parsed;
    }
    if (svParams[paramKey] !== undefined) {
        const parsed = parseFloat(svParams[paramKey]);
        if (!isNaN(parsed)) return parsed;
    }
    return 0;
}

// 전체 안전 부등식 검증 실행 및 UI 경고 배지 갱신
window.svValidateSafetyRules = function() {
    const violations = [];
    const violatedParamMsgs = {}; // { PARAM_KEY: [msg1, msg2...] }

    SV_SAFETY_RULES.forEach(rule => {
        // 규칙에 포함된 파라미터 중 하나라도 기체에 존재할 때만 평가
        const hasAnyParam = rule.params.some(p => svParams[p] !== undefined || document.getElementById(`sv-in-${p}`));
        if (!hasAnyParam) return;

        const valMap = {};
        rule.params.forEach(p => { valMap[p] = svGetEffectiveParamVal(p); });

        try {
            if (rule.check(valMap)) {
                const msgText = rule.msg(valMap);
                violations.push({ id: rule.id, params: rule.params, msg: msgText });
                rule.params.forEach(p => {
                    if (!violatedParamMsgs[p]) violatedParamMsgs[p] = [];
                    violatedParamMsgs[p].push(msgText);
                });
            }
        } catch (_) {}
    });

    // 1) 모든 파라미터 행의 경고 배지 및 테두리 초기화 후 위반 항목만 강조
    document.querySelectorAll('.sv-safety-inline-warn').forEach(el => el.remove());
    document.querySelectorAll('.sv-param-input').forEach(el => {
        el.style.boxShadow = '';
    });

    Object.entries(violatedParamMsgs).forEach(([pKey, msgs]) => {
        const inputEl = document.getElementById(`sv-in-${pKey}`);
        if (inputEl) {
            inputEl.style.borderColor = '#ef4444';
            inputEl.style.boxShadow = '0 0 0 2px rgba(239, 68, 68, 0.35)';
            const td = inputEl.closest('td');
            if (td) {
                const warnDiv = document.createElement('div');
                warnDiv.className = 'sv-safety-inline-warn';
                warnDiv.style.cssText = 'margin-top:4px; padding:3px 6px; background:#450a0a; border:1px solid #ef4444; border-radius:4px; color:#fca5a5; font-size:11px; line-height:1.35;';
                warnDiv.innerHTML = `⚠️ <b>수식 위반:</b> ${msgs[0]}`;
                td.appendChild(warnDiv);
            }
        }
    });

    // 2) 관계 그룹 헤더(.sv-group-header) 내 위반 파라미터가 포함된 경우 헤더 우측에 빨간 배지 표시
    document.querySelectorAll('.sv-group-safety-badge').forEach(el => el.remove());
    document.querySelectorAll('.sv-group-header').forEach(hdr => {
        const groupKeysStr = hdr.getAttribute('data-group-keys') || '';
        if (!groupKeysStr) return;
        const groupKeys = groupKeysStr.split(',');
        const groupViolations = violations.filter(v => v.params.some(p => groupKeys.includes(p)));

        if (groupViolations.length > 0) {
            const badge = document.createElement('span');
            badge.className = 'sv-group-safety-badge';
            badge.title = groupViolations.map(v => v.msg).join('\n');
            badge.style.cssText = 'margin-left:8px; padding:2px 8px; background:#991b1b; border:1px solid #ef4444; border-radius:999px; color:#fecaca; font-size:11px; font-weight:700; cursor:help;';
            badge.textContent = `🚨 안전 조건 위반 (${groupViolations.length}건)`;
            hdr.appendChild(badge);
        }
    });

    // 3) 상단 전체 위반 요약 배너 갱신
    let topBanner = document.getElementById('sv-global-safety-banner');
    if (violations.length > 0) {
        if (!topBanner) {
            const treeContainer = document.getElementById('sv-tree-container') || document.querySelector('#sv-param-tbody')?.closest('table')?.parentElement;
            if (treeContainer) {
                topBanner = document.createElement('div');
                topBanner.id = 'sv-global-safety-banner';
                topBanner.style.cssText = 'margin-bottom:10px; padding:10px 14px; background:#450a0a; border:1px solid #ef4444; border-radius:7px; color:#fecaca; font-size:12.5px;';
                treeContainer.prepend(topBanner);
            }
        }
        if (topBanner) {
            topBanner.style.display = 'block';
            topBanner.innerHTML = `
                <div style="font-weight:700; color:#f87171; margin-bottom:4px;">🚨 파라미터 안전 부등식 위반 감지 (${violations.length}건) — 비행 전 반드시 수정하세요!</div>
                <ul style="margin:0; padding-left:18px; line-height:1.5;">
                    ${violations.map(v => `<li>${v.msg}</li>`).join('')}
                </ul>
            `;
        }
    } else if (topBanner) {
        topBanner.style.display = 'none';
    }

    return violations;
};

// ==========================================================
// [신규] 열거형(Values) 드롭다운 & 비트마스크(Bitmask) 편집기
// ==========================================================
window.svOpenBitmaskModal = function(key) {
    const info = svOfficialMeta[key];
    if (!info || !info.bitmask) return;

    const inputEl = document.getElementById(`sv-in-${key}`);
    const curVal = inputEl ? (parseInt(inputEl.value, 10) || 0) : (parseInt(svParams[key], 10) || 0);

    let modal = document.getElementById('sv-bitmask-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'sv-bitmask-modal';
        modal.style.cssText = 'position:fixed; inset:0; z-index:2147483647; background:rgba(2,6,23,0.78); display:flex; align-items:center; justify-content:center;';
        document.body.appendChild(modal);
    }

    const bitEntries = Object.entries(info.bitmask).sort((a, b) => Number(a[0]) - Number(b[0]));
    const checkboxesHtml = bitEntries.map(([bitIdx, label]) => {
        const bit = parseInt(bitIdx, 10);
        const mask = (1 << bit);
        const isChecked = (curVal & mask) !== 0;
        return `
            <label style="display:flex; align-items:center; gap:8px; padding:7px 10px; background:#1e293b; border:1px solid #334155; border-radius:6px; cursor:pointer; font-size:12.5px; color:#e2e8f0;">
                <input type="checkbox" class="sv-bitmask-chk" data-bit="${bit}" ${isChecked ? 'checked' : ''} onchange="svRecalcBitmaskSum()"
                       style="width:15px; height:15px; accent-color:#38bdf8; cursor:pointer;">
                <span style="font-family:Consolas,monospace; color:#38bdf8; font-weight:700; min-width:52px;">Bit ${bit}</span>
                <span>${label}</span>
            </label>
        `;
    }).join('');

    modal.innerHTML = `
        <div style="width:480px; max-width:94vw; background:#0f172a; border:1px solid #c084fc; border-radius:10px; padding:20px 24px; color:#f1f5f9; box-shadow:0 20px 45px rgba(0,0,0,0.85);">
            <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #1e293b; padding-bottom:12px; margin-bottom:14px;">
                <div>
                    <div style="font-size:15px; font-weight:700; color:#c084fc;">🎛️ 비트마스크(Bitmask) 옵션 설정</div>
                    <div style="font-family:Consolas,monospace; font-size:12px; color:#94a3b8; margin-top:2px;">대상 파라미터: <b style="color:#facc15;">${key}</b></div>
                </div>
                <button onclick="document.getElementById('sv-bitmask-modal').style.display='none'" style="background:none; border:none; color:#94a3b8; font-size:20px; cursor:pointer;">✕</button>
            </div>

            <div style="display:flex; gap:8px; margin-bottom:10px;">
                <button type="button" onclick="svSetAllBitmask(true)" style="background:#334155; color:#e2e8f0; border:1px solid #475569; border-radius:5px; padding:4px 10px; font-size:11.5px; cursor:pointer;">전체 선택</button>
                <button type="button" onclick="svSetAllBitmask(false)" style="background:#334155; color:#e2e8f0; border:1px solid #475569; border-radius:5px; padding:4px 10px; font-size:11.5px; cursor:pointer;">전체 해제 (0)</button>
            </div>

            <div style="max-height:310px; overflow-y:auto; display:grid; gap:6px; margin-bottom:14px; padding-right:4px;">
                ${checkboxesHtml}
            </div>

            <div style="background:#020617; border:1px solid #334155; border-radius:7px; padding:10px 14px; margin-bottom:16px; display:flex; justify-content:space-between; align-items:center;">
                <span style="font-size:12.5px; color:#94a3b8;">계산된 비트 합산 값:</span>
                <span id="sv-bitmask-sum-val" style="font-family:Consolas,monospace; font-size:17px; font-weight:700; color:#c084fc;">${curVal}</span>
            </div>

            <div style="display:flex; justify-content:flex-end; gap:8px;">
                <button onclick="document.getElementById('sv-bitmask-modal').style.display='none'" style="background:#334155; color:#f1f5f9; border:none; border-radius:6px; padding:7px 15px; font-size:12.5px; font-weight:600; cursor:pointer;">취소</button>
                <button onclick="svApplyBitmaskModal('${key}')" style="background:#9333ea; color:#fff; border:none; border-radius:6px; padding:7px 15px; font-size:12.5px; font-weight:700; cursor:pointer;">✅ 입력창에 반영</button>
            </div>
        </div>
    `;
    modal.style.display = 'flex';
};

window.svRecalcBitmaskSum = function() {
    let sum = 0;
    document.querySelectorAll('.sv-bitmask-chk:checked').forEach(chk => {
        const bit = parseInt(chk.getAttribute('data-bit'), 10);
        if (!isNaN(bit)) sum |= (1 << bit);
    });
    const sumEl = document.getElementById('sv-bitmask-sum-val');
    if (sumEl) sumEl.textContent = sum;
};

window.svSetAllBitmask = function(checked) {
    document.querySelectorAll('.sv-bitmask-chk').forEach(chk => { chk.checked = checked; });
    svRecalcBitmaskSum();
};

window.svApplyBitmaskModal = function(key) {
    const sumEl = document.getElementById('sv-bitmask-sum-val');
    const inputEl = document.getElementById(`sv-in-${key}`);
    if (!sumEl || !inputEl) return;

    const newVal = sumEl.textContent.trim();
    inputEl.value = newVal;
    svMarkDirty(key, newVal);

    const modal = document.getElementById('sv-bitmask-modal');
    if (modal) modal.style.display = 'none';
};



// 상단 박스 4단 구조(1:메타+접기버튼 / 2:버전·파일툴바 / 3:검색바 / 4:고정테이블헤더) 자동 구성
window.svSetupTopHeaderLayout = function () {
    if (document.getElementById('sv-fixed-table-header')) return;

    const metaEl = document.getElementById('sv-meta-autopilot');
    const verEl = document.getElementById('sv-version-select');
    const searchEl = document.getElementById('sv-search-input');
    if (!metaEl || !verEl || !searchEl) return;

    // 1, 2, 3번 줄을 모두 감싸는 공통 상위 박스 탐색
    let topBox = metaEl.parentElement;
    while (topBox && (!topBox.contains(verEl) || !topBox.contains(searchEl))) {
        topBox = topBox.parentElement;
    }
    if (!topBox) return;

    // 각 요소가 속한 직계 Row 컨테이너 찾기
    const getDirectRow = (el) => {
        let cur = el;
        while (cur && cur.parentElement !== topBox) {
            cur = cur.parentElement;
        }
        return cur;
    };

    const row1 = getDirectRow(metaEl);
    const row2 = getDirectRow(verEl);
    const row3 = getDirectRow(searchEl);

    if (row2) row2.id = 'sv-top-toolbar-row2';

    // 1번 줄 우측 상단에 [▲ 접기] 토글 버튼 추가
    if (row1 && !document.getElementById('sv-btn-collapse-toolbar')) {
       // 👇 [추가] 프리플라이트 점검 버튼
        const preflightBtn = document.createElement('button');
        preflightBtn.id = 'sv-btn-preflight-check';
        preflightBtn.type = 'button';
        preflightBtn.textContent = '🛡️ 프리플라이트 점검';
        preflightBtn.title = '비행 전 파라미터 · 센서 보정 · 안전 조건 최종 점검';
        preflightBtn.style.cssText = 'margin-left:auto; margin-right:6px; background:#065f46; color:#ecfdf5; border:1px solid #10b981; border-radius:6px; padding:5px 12px; font-size:12px; font-weight:700; cursor:pointer; white-space:nowrap;';
        preflightBtn.onclick = window.svOpenPreflightModal;
        row1.appendChild(preflightBtn);       


        const toggleBtn = document.createElement('button');
        toggleBtn.id = 'sv-btn-collapse-toolbar';
        toggleBtn.type = 'button';
        toggleBtn.textContent = '▲ 접기';
        toggleBtn.title = '버전 관리 및 파일 입출력 툴바 접기/펼치기';
        // 👇 preflightBtn이 margin-left:auto를 가지므로 toggleBtn의 margin-left는 제거
        toggleBtn.style.cssText = 'background:#334155; color:#e2e8f0; border:1px solid #475569; border-radius:6px; padding:5px 12px; font-size:12px; font-weight:700; cursor:pointer; white-space:nowrap;';
        toggleBtn.onclick = window.svToggleTopToolbar;
        row1.appendChild(toggleBtn);
    }

    // 3번 줄 검색창 바로 뒤에 [전체 | ⚙️ 셋팅용만 | 📏 측정용만] 필터 버튼 그룹 삽입
    if (row3 && !document.getElementById('sv-filter-group')) {
        const filterGroup = document.createElement('div');
        filterGroup.id = 'sv-filter-group';
        filterGroup.style.cssText = 'display:inline-flex; align-items:center; gap:4px; margin-left:8px; flex-shrink:0;';
        filterGroup.innerHTML = `
            <button type="button" id="sv-filter-btn-ALL" onclick="svSetParamFilter('ALL')"
                    style="padding:5px 10px; font-size:12px; font-weight:700; border-radius:5px; border:1px solid #38bdf8; background:#0284c7; color:#ffffff; cursor:pointer;">
                전체
            </button>
            <button type="button" id="sv-filter-btn-SETTING" onclick="svSetParamFilter('SETTING')"
                    style="padding:5px 10px; font-size:12px; font-weight:700; border-radius:5px; border:1px solid #334155; background:#1e293b; color:#94a3b8; cursor:pointer;">
                ⚙️ 셋팅용만
            </button>
            <button type="button" id="sv-filter-btn-MEASURE" onclick="svSetParamFilter('MEASURE')"
                    style="padding:5px 10px; font-size:12px; font-weight:700; border-radius:5px; border:1px solid #334155; background:#1e293b; color:#94a3b8; cursor:pointer;">
                📏 측정용만
            </button>
        `;
        searchEl.insertAdjacentElement('afterend', filterGroup);
    }


    // 3번 줄 바로 아래(4번째 줄)에 고정 테이블 제목줄 삽입
    if (row3) {
        const row4 = document.createElement('div');
        row4.id = 'sv-fixed-table-header';
        row4.style.cssText = 'margin-top:10px; background:#0f172a; border:1px solid #334155; border-radius:6px; overflow:hidden;';
        row4.innerHTML = `
            <table class="sv-table" style="margin:0; table-layout:fixed; width:100%;">
                <thead>
                    <tr>
                        <th style="width:40%; padding:10px 12px; text-align:left; color:#e2e8f0;">Parameter ID / 설명</th>
                        <th style="width:16%; padding:10px 12px; text-align:left; color:#e2e8f0;">Value</th>
                        <th style="width:14%; padding:10px 12px; text-align:left; color:#e2e8f0;">Default (기본값)</th>
                        <th style="width:18%; padding:10px 12px; text-align:left; color:#e2e8f0;">Range (허용 범위)</th>
                        <th style="width:12%; padding:10px 12px; text-align:left; color:#e2e8f0;">Action</th>
                    </tr>
                </thead>
            </table>
        `;
        row3.insertAdjacentElement('afterend', row4);
    }
};

// 우측 상단 접기/펼치기 토글 함수 (접으면 1번, 3번, 4번 줄만 표시)
window.svToggleTopToolbar = function () {
    svToolbarCollapsed = !svToolbarCollapsed;
    const row2 = document.getElementById('sv-top-toolbar-row2');
    const btn = document.getElementById('sv-btn-collapse-toolbar');

    if (row2) {
        row2.style.display = svToolbarCollapsed ? 'none' : '';
    }
    if (btn) {
        btn.textContent = svToolbarCollapsed ? '▼ 펼치기' : '▲ 접기';
        btn.style.background = svToolbarCollapsed ? '#0284c7' : '#334155';
    }
};

// 1. 외부 setup.html 파일을 비동기로 불러와 마운트하는 함수
async function initQgcSetupUI() {
    if (document.getElementById('sv-setting-fullscreen')) return; // 중복 생성 방지

    try {
        const response = await fetch('/static/setup.html');
        if (!response.ok) throw new Error('setup.html 로드 실패');

        const setupHtml = await response.text();
        document.body.insertAdjacentHTML('beforeend', setupHtml);
        svSetupTopHeaderLayout();
    } catch (error) {
        console.error('QGC Setup UI 초기화 오류:', error);
    }
}


// 2. 상단 탭 전환 (Simulator <-> Tour <-> Setup)
window.svSwitchTab = function (mode) {
    const setScreen = document.getElementById('sv-setting-fullscreen');
    const btnOp = document.getElementById('sv-tab-op');
    const btnTour = document.getElementById('sv-tab-tour');
    const btnSet = document.getElementById('sv-tab-set');

    [btnOp, btnTour, btnSet].forEach(btn => {
        if (btn) btn.classList.remove('active');
    });

    if (mode === 'set') {
        if (window.TourSidebarMgr) window.TourSidebarMgr.stopOrbit();
        if (setScreen) setScreen.style.display = 'block';
        if (btnSet) btnSet.classList.add('active');
        if (!svLoadedOnce) {
            svFetchParams();
            svLoadedOnce = true;
        }
    } else if (mode === 'tour') {
        // 구형 sb-tour.html 대신 단일 3D 워크스페이스 + 좌측 투어모드 패드 실행
        if (typeof window.switchMainView === 'function') {
            window.switchMainView('tour');
        }
    } else {
        // 'op' (Simulator 교육모드) 실행
        if (typeof window.switchMainView === 'function') {
            window.switchMainView('simulator');
        }
    }
};

// 2. 상단 탭 전환 (Simulator <-> Tour <-> Setup <-> 관리자)
window.svSwitchTab = function (mode) {
    const setScreen = document.getElementById('sv-setting-fullscreen');
    const adminScreen = document.getElementById('sv-admin-fullscreen');
    const btnOp = document.getElementById('sv-tab-op');
    const btnTour = document.getElementById('sv-tab-tour');
    const btnSet = document.getElementById('sv-tab-set');
    const btnAdmin = document.getElementById('sv-tab-admin');

    [btnOp, btnTour, btnSet, btnAdmin].forEach(btn => {
        if (btn) btn.classList.remove('active');
    });

    if (setScreen) setScreen.style.display = 'none';
    if (adminScreen) adminScreen.style.display = 'none';

    if (mode === 'set') {
        if (window.TourSidebarMgr) window.TourSidebarMgr.stopOrbit();
        if (setScreen) setScreen.style.display = 'block';
        if (btnSet) btnSet.classList.add('active');
        if (!svLoadedOnce) {
            svFetchParams();
            svLoadedOnce = true;
        }
    } else if (mode === 'admin') {
        if (window.TourSidebarMgr) window.TourSidebarMgr.stopOrbit();
        if (adminScreen) adminScreen.style.display = 'block';
        if (btnAdmin) btnAdmin.classList.add('active');
        svSwitchAdminMenu('airfield');
    } else if (mode === 'tour') {
        if (typeof window.switchMainView === 'function') {
            window.switchMainView('tour');
        }
    } else {
        if (typeof window.switchMainView === 'function') {
            window.switchMainView('simulator');
        }
    }
};

// 관리자 좌측 메뉴 전환 ('비행장관리' 클릭 시 목록만 갱신하고 모달은 자동 오픈하지 않음)
window.svSwitchAdminMenu = function (menu) {
    const btnAirfield = document.getElementById('sv-admin-menu-airfield');
    if (btnAirfield) btnAirfield.classList.add('active');

    if (menu === 'airfield') {
        svRefreshAdminAirfieldList();
    }
};

// 기존 비행장 삭제 핸들러
window.svDeleteAdminAirfield = async function (groupId, groupName) {
    if (!confirm(`🗑️ [${groupName} (${groupId})] 비행장과 해당 비행장의 포트 설정을 모두 삭제하시겠습니까?`)) {
        return;
    }

    try {
        const res = await fetch(`/api/gcs/groups/${encodeURIComponent(groupId)}`, {
            method: 'DELETE'
        });
        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.detail || `HTTP ${res.status}`);
        }

        await svRefreshAdminAirfieldList();

        const mainGroupSel = document.getElementById('drone-group-select');
        if (mainGroupSel) {
            const opt = Array.from(mainGroupSel.options).find(o => o.value === groupId);
            if (opt) opt.remove();
        }
    } catch (e) {
        alert(`❌ 비행장 삭제 실패: ${e.message}`);
    }
};


// 등록된 비행장 목록 동적 조회 및 테이블 행 바인딩 ([✏️ 수정] + [🚁 해당 비행장 이동])
window.svRefreshAdminAirfieldList = async function () {
    const tbody = document.getElementById('sv-admin-airfield-tbody');
    if (!tbody) return;

    try {
        const res = await fetch('/api/gcs/groups');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const groups = await res.json();

        tbody.innerHTML = '';
        if (!Array.isArray(groups) || groups.length === 0) {
            tbody.innerHTML = '<tr><td colspan="3" style="text-align:center; padding:24px; color:#94a3b8;">등록된 비행장이 없습니다.</td></tr>';
            return;
        }

        groups.forEach(g => {
            const tr = document.createElement('tr');
            tr.style.borderBottom = '1px solid #1e293b';

            const tdId = document.createElement('td');
            tdId.style.cssText = 'padding:10px 14px; font-family:Consolas,monospace; font-weight:700; color:#38bdf8;';
            tdId.textContent = g.group_id;

            const tdName = document.createElement('td');
            tdName.style.cssText = 'padding:10px 14px; font-weight:700; color:#f8fafc;';
            tdName.textContent = g.group_name;

            const tdAction = document.createElement('td');
            tdAction.style.cssText = 'padding:10px 14px; text-align:right; display:flex; justify-content:flex-end; gap:6px;';

            const editBtn = document.createElement('button');
            editBtn.type = 'button';
            editBtn.textContent = '✏️ 수정';
            editBtn.style.cssText = 'background:#334155; color:#facc15; border:1px solid #475569; border-radius:4px; padding:5px 10px; font-size:11.5px; font-weight:700; cursor:pointer;';
            editBtn.onclick = () => window.svEditAdminAirfield(g.group_id, g.group_name);

            const moveBtn = document.createElement('button');
            moveBtn.type = 'button';
            moveBtn.textContent = '🚁 해당 비행장 이동';
            moveBtn.style.cssText = 'background:#0284c7; color:#fff; border:none; border-radius:4px; padding:5px 10px; font-size:11.5px; font-weight:700; cursor:pointer;';
            moveBtn.onclick = () => window.switchMainView('simulator', g.group_id);

            tdAction.append(editBtn, moveBtn);
            tr.append(tdId, tdName, tdAction);
            tbody.appendChild(tr);

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.textContent = '🗑️ 삭제';
            delBtn.style.cssText = 'background:#7f1d1d; color:#fecaca; border:1px solid #ef4444; border-radius:4px; padding:5px 10px; font-size:11.5px; font-weight:700; cursor:pointer;';
            delBtn.onclick = () => window.svDeleteAdminAirfield(g.group_id, g.group_name);

            tdAction.append(editBtn, delBtn, moveBtn);
        });
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="3" style="text-align:center; padding:24px; color:#f87171;">목록 로드 실패: ${e.message}</td></tr>`;
    }
    // 백그라운드 초기 런처(index.html iframe) 교육장 목록도 즉시 동기화
    const subFrame = document.getElementById('subpage_frame');
    if (subFrame && subFrame.contentWindow && typeof subFrame.contentWindow.reloadLauncherGroups === 'function') {
        subFrame.contentWindow.reloadLauncherGroups();
    }

};

// 모달 모드 상태 보관 ('add' | 'edit')
window._svAirfieldModalMode = 'add';
window._svEditingOldGroupId = '';

// 모달 내부 제출/닫기 이벤트 바인딩 (최초 1회)
window.svBindAdminGroupModalControls = function () {
    const modal = document.getElementById('gcs_add_group_modal');
    const submitBtn = document.getElementById('btn-submit-add-group');
    const closeBtn = document.getElementById('btn-close-add-group');
    const cancelBtn = document.getElementById('btn-cancel-add-group');
    if (!modal || !submitBtn || modal.dataset.svEditBound === 'true') return;
    modal.dataset.svEditBound = 'true';

    const resetModalToAddMode = () => {
        window._svAirfieldModalMode = 'add';
        window._svEditingOldGroupId = '';
        const titleEl = modal.querySelector('span');
        if (titleEl) titleEl.textContent = '🛫 새 비행장(그룹) 추가';
        submitBtn.textContent = '✅ 등록 및 이동';
        modal.style.display = 'none';
    };

    if (closeBtn) closeBtn.addEventListener('click', resetModalToAddMode);
    if (cancelBtn) cancelBtn.addEventListener('click', resetModalToAddMode);

    // 수정 모드일 때만 기존 등록 핸들러보다 먼저 실행해 PUT 업데이트 수행
    submitBtn.addEventListener('click', async function (e) {
        if (window._svAirfieldModalMode !== 'edit') return;

        e.preventDefault();
        e.stopImmediatePropagation();

        const nameInput = document.getElementById('input-new-group-name');
        const idInput = document.getElementById('input-new-group-id');
        const oldGid = window._svEditingOldGroupId;
        const newGname = (nameInput?.value || '').trim();
        const newGid = (idInput?.value || '').trim().toLowerCase();

        if (!newGname || !newGid) {
            alert('⚠️ 비행장 이름과 그룹 ID를 모두 입력해 주세요.');
            return;
        }
        if (!/^[a-z0-9_-]+$/.test(newGid)) {
            alert('⚠️ 그룹 ID는 영문 소문자, 숫자, 하이픈(-), 언더바(_)만 사용할 수 있습니다.');
            idInput?.focus();
            return;
        }

        try {
            const res = await fetch(`/api/gcs/groups/${encodeURIComponent(oldGid)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ group_id: newGid, group_name: newGname })
            });

            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.detail || errData.message || `HTTP ${res.status}`);
            }

            resetModalToAddMode();
            await svRefreshAdminAirfieldList();

            // 좌측 사이드바 교육장 드롭다운 옵션 값·표시명 동기화
            const mainGroupSel = document.getElementById('drone-group-select');
            if (mainGroupSel) {
                const opt = Array.from(mainGroupSel.options).find(o => o.value === oldGid);
                if (opt) {
                    opt.value = newGid;
                    opt.textContent = newGname;
                }
            }
            if (window.gcsSelectedGroup === oldGid) {
                window.gcsSelectedGroup = newGid;
            }
        } catch (err) {
            alert(`❌ 비행장 수정 실패: ${err.message}`);
        }
    }, true);
};

// [➕ 새 비행장(그룹) 추가] 버튼 클릭 시 추가 모드로 모달 열기
window.svOpenAdminAddGroupModal = function () {
    svBindAdminGroupModalControls();
    const modal = document.getElementById('gcs_add_group_modal');
    if (!modal) return;

    window._svAirfieldModalMode = 'add';
    window._svEditingOldGroupId = '';

    const titleEl = modal.querySelector('span');
    const submitBtn = document.getElementById('btn-submit-add-group');
    const nameInput = document.getElementById('input-new-group-name');
    const idInput = document.getElementById('input-new-group-id');

    if (titleEl) titleEl.textContent = '🛫 새 비행장(그룹) 추가';
    if (submitBtn) submitBtn.textContent = '✅ 등록 및 이동';
    if (nameInput) nameInput.value = '';
    if (idInput) idInput.value = '';

    modal.style.zIndex = '100000';
    modal.style.display = 'flex';
    if (nameInput) nameInput.focus();
};

// [✏️ 수정] 버튼 클릭 시 기존 이름·그룹ID를 채운 상태로 동일 모달 열기
window.svEditAdminAirfield = function (groupId, currentName) {
    svBindAdminGroupModalControls();
    const modal = document.getElementById('gcs_add_group_modal');
    if (!modal) return;

    window._svAirfieldModalMode = 'edit';
    window._svEditingOldGroupId = groupId;

    const titleEl = modal.querySelector('span');
    const submitBtn = document.getElementById('btn-submit-add-group');
    const nameInput = document.getElementById('input-new-group-name');
    const idInput = document.getElementById('input-new-group-id');

    if (titleEl) titleEl.textContent = '✏️ 비행장(그룹) 정보 수정';
    if (submitBtn) submitBtn.textContent = '💾 수정 저장';
    if (nameInput) nameInput.value = currentName || '';
    if (idInput) idInput.value = groupId || '';

    modal.style.zIndex = '100000';
    modal.style.display = 'flex';
    if (nameInput) {
        nameInput.focus();
        nameInput.select();
    }
};

// ==========================================================
// [신규] 펌웨어 기종 선택 · 버전 목록 조회 · 다운로드 · 설치 제어
// ==========================================================
let svSelectedFwFrame = 'Copter';

window.svSelectFwFrame = function (frameType, btnEl) {
    svSelectedFwFrame = frameType;
    document.querySelectorAll('.sv-fw-frame-card').forEach(card => {
        const isTarget = card === btnEl;
        card.style.background = isTarget ? '#0284c7' : '#0f172a';
        card.style.borderColor = isTarget ? '#38bdf8' : '#334155';
        card.style.color = isTarget ? '#ffffff' : '#cbd5e1';
    });
    svRefreshFirmwareCatalog();
};

function svAppendFwLog(msg, color = '#94a3b8') {
    const consoleEl = document.getElementById('sv-fw-log-console');
    if (!consoleEl) return;
    const now = new Date().toTimeString().split(' ')[0];
    const line = document.createElement('div');
    line.style.color = color;
    line.textContent = `[${now}] ${msg}`;
    consoleEl.appendChild(line);
    consoleEl.scrollTop = consoleEl.scrollHeight;
}

window.svScanBootloaderPorts = async function () {
    const portSel = document.getElementById('sv-fw-port-select');
    const badgeEl = document.getElementById('sv-fw-board-badge');
    if (!portSel) return;

    try {
        const res = await fetch('/api/web/connection/ports');
        if (!res.ok) return;
        const data = await res.json();
        const serialPorts = (data.ports || []).filter(p => !String(p.device).startsWith('udp'));

        portSel.innerHTML = `<option value="AUTO">자동 감지 (USB Bootloader)</option>` +
            serialPorts.map(p => `<option value="${p.device}">${p.description}</option>`).join('');

        if (badgeEl) {
            if (serialPorts.length > 0) {
                badgeEl.textContent = `🟢 USB 장치 감지됨 (${serialPorts.length}개 포트 사용 가능)`;
                badgeEl.style.color = '#34d399';
            } else {
                badgeEl.textContent = `🟡 USB 포트 미감지 (설치 시 FC USB 재연결 필요)`;
                badgeEl.style.color = '#facc15';
            }
        }
    } catch (_) {}
};

window.svRefreshFirmwareCatalog = function () {
    const stack = document.getElementById('sv-fw-stack-select')?.value || 'ardupilot';
    const channel = document.getElementById('sv-fw-channel-select')?.value || 'stable';
    const board = document.getElementById('sv-fw-board-select')?.value || 'CubeOrangePlus';
    const verSel = document.getElementById('sv-fw-version-select');
    if (!verSel) return;

    const prefix = stack === 'ardupilot' ? `Ardu${svSelectedFwFrame}` : `PX4-${svSelectedFwFrame}`;
    const catalog = {
        ardupilot: {
            stable: [
                { ver: '4.5.7', label: `${prefix} v4.5.7 [${board}] (Official Stable - 권장)` },
                { ver: '4.5.6', label: `${prefix} v4.5.6 [${board}] (Official Stable)` },
                { ver: '4.4.4', label: `${prefix} v4.4.4 [${board}] (LTS 안정화 구버전)` }
            ],
            beta: [
                { ver: '4.6.0-beta2', label: `${prefix} v4.6.0-beta2 [${board}] (Beta Release)` }
            ],
            dev: [
                { ver: '4.6.0-dev', label: `${prefix} v4.6.0-dev [${board}] (Master Nightly)` }
            ]
        },
        px4: {
            stable: [
                { ver: '1.15.2', label: `${prefix} v1.15.2 [${board}] (PX4 Stable - 권장)` },
                { ver: '1.14.3', label: `${prefix} v1.14.3 [${board}] (PX4 Stable)` }
            ],
            beta: [
                { ver: '1.16.0-rc1', label: `${prefix} v1.16.0-rc1 [${board}] (Release Candidate)` }
            ],
            dev: [
                { ver: '1.16.0-dev', label: `${prefix} v1.16.0-dev [${board}] (Main Branch)` }
            ]
        }
    };

    const list = (catalog[stack] && catalog[stack][channel]) || [];
    verSel.innerHTML = list.map(item => `<option value="${item.ver}">${item.label}</option>`).join('');
};


window.svDownloadFirmwareFile = async function () {
    const stack = document.getElementById('sv-fw-stack-select')?.value || 'ardupilot';
    const board = document.getElementById('sv-fw-board-select')?.value || 'CubeOrangePlus';
    const version = document.getElementById('sv-fw-version-select')?.value || '4.5.7';

    const query = new URLSearchParams({
        stack,
        frame: svSelectedFwFrame,
        board,
        version
    }).toString();

    const url = `/api/web/setup/firmware/download?${query}`;
    svAppendFwLog(`펌웨어 바이너리 다운로드 요청: ${stack.toUpperCase()} / ${svSelectedFwFrame} / ${board} / v${version}`, '#38bdf8');

    try {
        const res = await fetch(url);
        if (!res.ok) {
            let errMsg = `HTTP ${res.status}`;
            try {
                const errData = await res.json();
                errMsg = errData.message || errMsg;
            } catch (_) {}
            svAppendFwLog(`❌ 다운로드 실패: ${errMsg}`, '#f87171');
            return;
        }

        // Content-Disposition 헤더에서 서버가 지정한 파일명 추출
        const disp = res.headers.get('Content-Disposition') || '';
        const match = disp.match(/filename="?([^"]+)"?/i);
        const defaultExt = stack === 'px4' ? 'px4' : 'apj';
        const filename = match ? match[1] : `firmware_${board}_v${version}.${defaultExt}`;

        // Blob으로 변환 후 페이지 이탈 없이 즉시 다운로드 트리거
        const blob = await res.blob();
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = blobUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();

        setTimeout(() => {
            window.URL.revokeObjectURL(blobUrl);
            a.remove();
        }, 1000);

        const sizeKb = (blob.size / 1024).toFixed(1);
        svAppendFwLog(`✅ 다운로드 완료: ${filename} (${sizeKb} KB)`, '#34d399');
    } catch (e) {
        svAppendFwLog(`❌ 다운로드 중 네트워크 오류: ${e.message}`, '#f87171');
    }
};


window.svStartFirmwareFlash = async function () {
    const stack = document.getElementById('sv-fw-stack-select')?.value || 'ardupilot';
    const board = document.getElementById('sv-fw-board-select')?.value || 'CubeOrangePlus';
    const version = document.getElementById('sv-fw-version-select')?.value || '4.5.7';
    const port = document.getElementById('sv-fw-port-select')?.value || 'AUTO';
    const customFile = document.getElementById('sv-fw-custom-file')?.files?.[0];
    const localFile = document.getElementById('sv-fw-local-select')?.value || '';

    if (!customFile && !localFile) {
        alert(
            '⚠️ 설치할 펌웨어 파일이 선택되지 않았습니다.\n\n' +
            '1. 먼저 [⬇️ 파일 다운로드] 버튼으로 펌웨어를 내려받으신 뒤\n' +
            '2. [📁 다운로드 폴더] 목록에서 해당 파일을 선택하거나,\n' +
            '3. [📂 직접 찾기]로 로컬 펌웨어(.apj / .px4 / .bin)를 선택해 주세요.'
        );
        svAppendFwLog('❌ 설치 중단: 설치할 펌웨어 파일을 먼저 다운로드 및 선택해야 합니다.', '#f87171');
        return;
    }

    const targetName = customFile
        ? `직접 업로드 파일 [${customFile.name}]`
        : `다운로드 폴더 파일 [${localFile}]`;

    if (!confirm(`⚠️ 펌웨어 설치(Flashing)를 시작할까요?\n\n• 대상: ${targetName}\n• 포트: ${port}\n\n※ 진행 중에는 USB 케이블을 절대 분리하지 마세요.`)) {
        return;
    }

    const flashBtn = document.getElementById('sv-fw-flash-btn');
    const barEl = document.getElementById('sv-fw-progress-bar');
    const pctEl = document.getElementById('sv-fw-progress-pct');
    const statusEl = document.getElementById('sv-fw-status-label');

    const updateBar = (pct, statusText) => {
        if (barEl) barEl.style.width = `${pct}%`;
        if (pctEl) pctEl.textContent = `${pct}%`;
        if (statusEl && statusText) statusEl.textContent = `상태: ${statusText}`;
    };

    if (flashBtn) {
        flashBtn.disabled = true;
        flashBtn.style.opacity = '0.5';
        flashBtn.style.cursor = 'wait';
    }
    updateBar(3, '플래싱 세션 초기화 중...');
    svAppendFwLog(`설치 시작 → ${targetName}`, '#facc15');

    try {
        const formData = new FormData();
        formData.append('stack', stack);
        formData.append('frame', svSelectedFwFrame);
        formData.append('board', board);
        formData.append('version', version);
        formData.append('port', port);
        if (localFile) formData.append('local_filename', localFile);
        if (customFile) formData.append('file', customFile);

        const res = await fetch('/api/web/setup/firmware/flash', {
            method: 'POST',
            body: formData
        });

        // 초기 유효성 검증 에러(JSONResponse) 처리
        const contentType = res.headers.get('Content-Type') || '';
        if (!res.ok || contentType.includes('application/json')) {
            const errData = await res.json();
            updateBar(0, '❌ 설치 실패');
            svAppendFwLog(`❌ 오류: ${errData.message || '플래싱 요청이 거부되었습니다.'}`, '#f87171');
            return;
        }

        // 실시간 NDJSON 스트리밍 수신 루프
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';

        while (true) {
            const { value, done } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
                if (!line.trim()) continue;
                try {
                    const evt = JSON.parse(line);
                    if (evt.type === 'progress') {
                        updateBar(evt.pct ?? 0, evt.stage || '진행 중...');
                        if (evt.log) {
                            svAppendFwLog(`  [BOOTLOADER] ${evt.log}`, '#94a3b8');
                        }
                     } else if (evt.type === 'done') {
                        if (evt.status === 'success') {
                            updateBar(100, '✅ 펌웨어 설치 및 검증 완료!');
                            svAppendFwLog(`✅ 설치 완료: ${evt.message}`, '#34d399');
                            svAutoRefreshPortsAfterFlash(); // 👈 플래싱 100% 완료 직후 상단 포트 자동 갱신 실행
                        } else {
                            updateBar(0, '❌ 설치 실패');
                            svAppendFwLog(`❌ 오류: ${evt.message}`, '#f87171');
                        }
                    }
                } catch (_) {}
            }
        }
    } catch (e) {
        updateBar(0, '❌ 통신 오류');
        svAppendFwLog(`❌ 스트리밍 통신 오류: ${e.message}`, '#f87171');
    } finally {
        svUpdateFlashButtonState();
    }
};

// 4. 전체 파라미터 조회
svDirtyParams = {};
window.svFetchParams = async function() {
    const statusEl = document.getElementById('sv-status-text');
    if (statusEl) statusEl.textContent = '파라미터 로딩 중...';
    try {
        await svLoadStaticSchema(); // 오프라인 정적 JSON 1회 로드
        const res = await fetch('/api/web/setup/parameters');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        svParams = data.parameters || {};
        if (statusEl) statusEl.textContent = `총 ${data.count}개 로드됨 (${data.source})`;
        
        await svSyncMetaProfiles();
        svRenderIntegratedTree();
    } catch (e) {
        console.error('파라미터 로드 상세 오류:', e);
        if (statusEl) statusEl.textContent = '파라미터 로드 실패';
    }
};

// 전역 상태 변수 상단에 공식 메타데이터 캐시 추가
let svOfficialMeta = {}; // { PARAM_ID: { default, min, max, unit, description } }

// 영문과 한글이 어색하게 섞인 단어 치환 결과 판별 헬퍼
function svIsNaturalKorean(koText) {
    if (!koText) return false;
    const koChars = (koText.match(/[가-힣]/g) || []).length;
    const enChars = (koText.match(/[a-zA-Z]/g) || []).length;
    return koChars >= 3 && koChars >= enChars * 0.7;
}

// 값(숫자)에 해당하는 범례 라벨 조회 헬퍼 (예: 57 -> "57600", 1 -> "All")
function svGetValueLegend(info, val) {
    if (!info || val === null || val === undefined) return '';
    const keyStr = String(Math.round(Number(val) * 10000) / 10000);
    if (info.values && info.values[keyStr]) {
        return info.values[keyStr];
    }
    if (info.bitmask && Object.keys(info.bitmask).length > 0) {
        const num = parseInt(val, 10);
        if (num === 0) return 'Disabled';
        if (num === 1 && info.bitmask['0']) return info.bitmask['0'];
        const activeBits = [];
        Object.entries(info.bitmask).forEach(([bitIdx, label]) => {
            const b = parseInt(bitIdx, 10);
            if (!isNaN(b) && (num & (1 << b))) {
                activeBits.push(label);
            }
        });
        if (activeBits.length > 0) return activeBits.join(', ');
    }
    return '';
}

// ==========================================================
// 파라미터 트리 렌더링 (STEP 0~5 + 함수 관계 그룹핑 + 후행 인덴트 + Hover 설명)
// ==========================================================
window.svRenderIntegratedTree = function () {
    svSetupTopHeaderLayout();

    const container = document.getElementById('sv-tree-container');
    const searchInput = document.getElementById('sv-search-input');
    if (!container || !searchInput) return;

    const query = searchInput.value.trim().toLowerCase();
    const assignedKeys = new Set();

    // ✅ 반드시 stepDefs.forEach 루프보다 위쪽에 선언해야 합니다!
    let htmlBlocks = []; 

    // 1) passesFilter: 정적 JSON의 mode('SETTING' | 'MEASURE')로 즉시 필터링
    const passesFilter = (k) => {
        const info = svOfficialMeta[k] || {};
        if (svParamFilterMode !== 'ALL') {
            const pMode = info.mode || 'SETTING';
            if (svParamFilterMode !== pMode) return false;
        }
        const desc = (info.description || '').toLowerCase();
        const descKo = (info.description_ko || '').toLowerCase();
        if (query && !k.toLowerCase().includes(query) && !desc.includes(query) && !descKo.includes(query)) {
            return false;
        }
        return true;
    };

    // 개별 파라미터 행(Row) HTML 생성 헬퍼
    const renderParamRowHtml = (k, v, role = 'single', isSystem = false) => {
        const isDirty = Object.prototype.hasOwnProperty.call(svDirtyParams, k);
        const displayVal = isDirty ? svDirtyParams[k].value : v;
        const borderStyle = isDirty ? 'border-color: #f59e0b;' : '';

        const info = svOfficialMeta[k] || {};
        const hasDefault = info.default !== undefined && info.default !== null;
        const isModifiedFromDefault = hasDefault && (Math.round(Number(v) * 10000) !== Math.round(Number(info.default) * 10000));

        // 1) Default (공식 기본값 또는 현재 기준값 + 범례 라벨 표시)
        const baseDefaultVal = hasDefault ? info.default : v;
        const defLegend = svGetValueLegend(info, baseDefaultVal);
        const defLabelHtml = defLegend ? ` <span style="font-size:11px; color:#93c5fd;">(${defLegend})</span>` : '';

        let defaultCellHtml = `<span style="color:#64748b; font-size:12px;">-</span>`;
        if (hasDefault) {
            defaultCellHtml = isModifiedFromDefault
                ? `<span style="font-family:Consolas, monospace; font-size:12px; background:rgba(250,204,21,0.12); color:#facc15; border:1px solid rgba(250,204,21,0.4); padding:3px 8px; border-radius:4px; display:inline-block;">${info.default}${defLabelHtml}</span>`
                : `<span style="font-family:Consolas, monospace; font-size:12px; color:#cbd5e1; padding:3px 8px; display:inline-block;">${info.default}${defLabelHtml}</span>`;
        } else if (defLegend) {
            defaultCellHtml = `<span style="font-family:Consolas, monospace; font-size:12px; color:#94a3b8; padding:3px 8px; display:inline-block;" title="현재 설정된 값의 범례입니다">${v}${defLabelHtml}</span>`;
        }

        // 2) Range (허용 범위 + Values/Bitmask 선택 범례 동시 표시)
        const hasRange = info.min !== null && info.min !== undefined && info.max !== null && info.max !== undefined;
        const valEntries = info.values ? Object.entries(info.values) : [];
        const bitEntries = info.bitmask ? Object.entries(info.bitmask) : [];

        const rangeParts = [];
        if (hasRange) {
            const unitBadge = info.unit ? ` <span style="color:#38bdf8; font-size:11px;">[${info.unit}]</span>` : '';
            rangeParts.push(`<span style="font-family:Consolas, monospace; font-size:12px; color:#cbd5e1; background:#0f172a; padding:2px 7px; border-radius:4px; border:1px solid #334155; display:inline-block;">${info.min} ~ ${info.max}${unitBadge}</span>`);
        } else if (info.unit) {
            rangeParts.push(`<span style="color:#38bdf8; font-size:12px;">단위: ${info.unit}</span>`);
        }

        // 4) Value 입력 컨트롤 분기 (Values 드롭다운 / Bitmask 편집기 / 일반 숫자 입력)
        let valueCellHtml = '';
        if (valEntries.length > 0) {
            const numDisplay = Number(displayVal);
            const hasExactOption = valEntries.some(([c]) => Number(c) === numDisplay);
            const fallbackOpt = hasExactOption
                ? ''
                : `<option value="${displayVal}" selected>${displayVal} (사용자 지정)</option>`;

            const optionsHtml = valEntries
                .sort((a, b) => Number(a[0]) - Number(b[0]))
                .map(([code, label]) => {
                    const isSel = Number(code) === numDisplay ? 'selected' : '';
                    return `<option value="${code}" ${isSel}>${code} : ${label}</option>`;
                }).join('');

            valueCellHtml = `
                <select id="sv-in-${k}" class="sv-param-input"
                        style="width:100%; cursor:pointer; ${borderStyle}"
                        onchange="svMarkDirty('${k}', this.value)">
                    ${fallbackOpt}
                    ${optionsHtml}
                </select>
            `;
        } else if (bitEntries.length > 0) {
            valueCellHtml = `
                <div style="display:flex; gap:4px; align-items:center;">
                    <input type="number" step="1" id="sv-in-${k}" class="sv-param-input"
                           style="width:100%; min-width:0; ${borderStyle}"
                           value="${displayVal}"
                           oninput="svMarkDirty('${k}', this.value)">
                    <button type="button" onclick="svOpenBitmaskModal('${k}')" title="비트마스크 체크박스 편집기 열기"
                            style="background:#581c87; color:#e9d5ff; border:1px solid #a855f7; border-radius:4px; padding:5px 7px; font-size:12px; cursor:pointer; flex-shrink:0;">
                        🎛️
                    </button>
                </div>
            `;
        } else {
            valueCellHtml = `
                <input type="number" step="any" id="sv-in-${k}" class="sv-param-input" 
                       style="${borderStyle}"
                       value="${displayVal}" 
                       oninput="svMarkDirty('${k}', this.value)">
            `;
        }


        const rangeCellHtml = rangeParts.length > 0
            ? rangeParts.join('')
            : `<span style="color:#64748b; font-size:12px;">-</span>`;

        // 3) 선행(lead) vs 후행(follow) 들여쓰기 및 배지 스타일
        const isFollow = (role === 'follow');
        const indentStyle = isFollow
            ? 'padding-left:28px; position:relative;'
            : (role === 'lead' ? 'padding-left:10px;' : '');

        const roleBadge = role === 'lead'
            ? `<span style="margin-right:6px; font-size:10.5px; background:rgba(56,189,248,0.15); color:#38bdf8; border:1px solid rgba(56,189,248,0.4); padding:1px 5px; border-radius:4px;">선행</span>`
            : (isFollow
                ? `<span style="margin-right:6px; font-size:10.5px; background:rgba(168,85,247,0.15); color:#c084fc; border:1px solid rgba(168,85,247,0.4); padding:1px 5px; border-radius:4px;">↳ 후행</span>`
                : '');
        
        // ✅ 수정 코드 (정적 JSON 데이터 직접 참조)
        const isMeasure = (info.mode === 'MEASURE');
        const typeBadge = isMeasure
            ? `<span style="margin-left:7px; font-size:10.5px; background:rgba(245,158,11,0.16); color:#fbbf24; border:1px solid rgba(245,158,11,0.45); padding:1px 6px; border-radius:4px;">📏 측정용</span>`
            : `<span style="margin-left:7px; font-size:10.5px; background:rgba(16,185,129,0.14); color:#34d399; border:1px solid rgba(16,185,129,0.35); padding:1px 6px; border-radius:4px;">⚙️ 셋팅용</span>`;

        const actionCellHtml = isMeasure
            ? `<div style="display:flex; gap:4px; align-items:center;">
                <button class="sv-btn" style="background:#b45309; color:#fff; border:1px solid #f59e0b; padding:5px 8px; font-size:11.5px;" onclick="svOpenMeasureModal('${k}')">📏 측정/보정</button>
                <button class="sv-btn sv-btn-save" style="padding:5px 8px; font-size:11.5px;" onclick="svSaveParam('${k}')">적용</button>
            </div>`
            : `<button class="sv-btn sv-btn-save" onclick="svSaveParam('${k}')">적용</button>`;

        const sysBadge = isSystem
            ? `<span style="margin-left:6px; font-size:10.5px; background:rgba(239,68,68,0.15); color:#f87171; border:1px solid rgba(239,68,68,0.4); padding:1px 6px; border-radius:4px;">🔒 수정주의</span>`
            : '';

        const hasDesc = Boolean(info.description) || svIsNaturalKorean(info.description_ko) || valEntries.length > 0 || bitEntries.length > 0;
        const hoverAttrs = hasDesc
            ? `onmouseenter="svShowParamTooltip(event, '${k}')" onmousemove="svMoveParamTooltip(event)" onmouseleave="svHideParamTooltip()"`
            : '';
        const infoIcon = hasDesc ? `<span style="margin-left:6px; font-size:11px; color:#64748b;">ⓘ</span>` : '';

        return `
        <tr style="${isSystem ? 'background:rgba(239,68,68,0.03);' : (isFollow ? 'background:rgba(15,23,42,0.35);' : '')}">
            <td style="width:40%; vertical-align:middle; ${indentStyle}">
                <div ${hoverAttrs}
                     style="display:inline-flex; align-items:center; flex-wrap:wrap; font-family:Consolas, monospace; font-weight:700; color:${isSystem ? '#fca5a5' : '#38bdf8'}; cursor:${hasDesc ? 'help' : 'default'};">
                    ${roleBadge}<span>${k}</span>${infoIcon}${typeBadge}${sysBadge}
                </div>
            </td>

            <td style="width:16%; vertical-align:middle;">
                ${valueCellHtml}
            </td>    
            
            <td style="width:14%; vertical-align:middle;">
                ${defaultCellHtml}
            </td>
            <td style="width:18%; vertical-align:middle;">
                ${rangeCellHtml}
            </td>
            <td style="width:12%; vertical-align:middle;">
                ${actionCellHtml}
            </td>
        </tr>
        `;
    };

    // ✅ 수정 코드 (JSON 로드 실패 시에도 에러 없이 빈 배열로 안전 처리)
    const stepDefs = (svStaticSchema && Array.isArray(svStaticSchema.steps)) ? svStaticSchema.steps : [];
    stepDefs.forEach(step => {
        const matchedRelations = [];
        let stepCount = 0;

        // 각 Step 내부의 함수·의존 관계 그룹(relations) 순회
        (step.relations || []).forEach(rel => {
            const activeItems = [];

            (rel.items || []).forEach(item => {
                const k = item.key;
                // 1. 현재 기체에서 로드된 파라미터(svParams)에 실제 존재하는지 확인
                if (!Object.prototype.hasOwnProperty.call(svParams, k)) return;

                // 2. 하단 '일반/시스템' 보관함에서 중복 출력되지 않도록 할당 목록에 기록
                assignedKeys.add(k);

                // 3. 검색어 및 '전체/셋팅용/측정용' 필터 통과 여부 확인
                if (!passesFilter(k)) return;

                activeItems.push({
                    key: k,
                    val: svParams[k],
                    role: item.role || 'single' // 'lead'(선행) 또는 'follow'(후행)
                });
                stepCount++;
            });

            // 해당 관계 그룹에 표시할 항목이 1개 이상 있을 때만 그룹 박스 추가
            if (activeItems.length > 0) {
                matchedRelations.push({
                    groupTitle: rel.groupTitle,
                    formula: rel.formula,
                    items: activeItems
                });
            }
        });

        // 필터링 결과 이 Step에 표시할 파라미터가 하나도 없으면 Step 헤더 자체를 숨김
        if (stepCount === 0) return;

        // 검색어가 입력되었거나, 사용자가 해당 Step을 펼쳐놓은 경우(svOpenGroups) 본문 렌더링
        const isOpen = query.length > 0 || svOpenGroups.has(step.id);

        const bodyHtml = isOpen ? matchedRelations.map(rel => {
            // 그룹 내 파라미터 행(Row)들을 HTML로 변환 (role에 따라 후행 인덴트 적용)
            const rows = rel.items.map(it => renderParamRowHtml(it.key, it.val, it.role, false)).join('');
            const allGroupKeys = rel.items.map(it => it.key).join(',');

            return `
                <div style="margin:10px 8px; border:1px solid #334155; border-left:3px solid #38bdf8; border-radius:6px; background:rgba(15,23,42,0.5); overflow:hidden;">
                    <div class="sv-group-header" data-group-keys="${allGroupKeys}" style="padding:7px 12px; background:#1e293b; border-bottom:1px solid #334155; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
                        <span style="font-size:12px; font-weight:700; color:#e2e8f0;">🔗 ${rel.groupTitle}</span>
                        <span style="font-size:11px; font-family:Consolas, monospace; color:#93c5fd; background:#0f172a; padding:2px 8px; border-radius:4px; border:1px solid #334155;">ƒ ${rel.formula}</span>
                    </div>
                    <table class="sv-table" style="table-layout:fixed; width:100%; margin:0;">
                        <tbody>${rows}</tbody>
                    </table>
                </div>
            `;
        }).join('') : '';

        // Step 아코디언 카드 블록 조립
        htmlBlocks.push(`
            <div class="sv-tree-group ${isOpen ? 'open' : ''}" id="sv-grp-${step.id}">
                <div class="sv-tree-header" onclick="svToggleGroup('${step.id}')">
                    <div class="sv-tree-title">
                        <span class="sv-tree-arrow">▶</span>
                        <span>${step.title}</span>
                    </div>
                    <span class="sv-tree-badge">${stepCount}개</span>
                </div>
                <div class="sv-tree-body">${bodyHtml}</div>
            </div>
        `);
    });


    // 2) Step에 포함되지 않은 나머지 파라미터 -> 일반(GENERAL) / 시스템(SYSTEM) 분류
    const generalItems = [];
    const systemItems = [];

    // ✅ 수정 코드 (정적 JSON의 is_system 속성 직접 참조)
    Object.entries(svParams).forEach(([k, v]) => {
        if (assignedKeys.has(k) || !passesFilter(k)) return;
        const isSys = Boolean((svOfficialMeta[k] || {}).is_system);
        if (isSys) {
            systemItems.push([k, v]);
        } else {
            generalItems.push([k, v]);
        }
    });

    const renderFallbackGroup = (id, title, items, isSystem) => {
        if (items.length === 0) return;
        // ✅ 수정 코드 (배열의 첫 번째 요소인 파라미터 이름 a[0], b[0] 비교)
        items.sort((a, b) => a[0].localeCompare(b[0]));
        const isOpen = query.length > 0 || svOpenGroups.has(id);
        const rows = isOpen ? items.map(([k, v]) => renderParamRowHtml(k, v, 'single', isSystem)).join('') : '';

        htmlBlocks.push(`
            <div class="sv-tree-group ${isOpen ? 'open' : ''}" id="sv-grp-${id}">
                <div class="sv-tree-header" onclick="svToggleGroup('${id}')">
                    <div class="sv-tree-title">
                        <span class="sv-tree-arrow">▶</span>
                        <span>${title}</span>
                    </div>
                    <span class="sv-tree-badge">${items.length}개</span>
                </div>
                <div class="sv-tree-body">
                    <table class="sv-table" style="table-layout:fixed; width:100%;">
                        <tbody>${rows}</tbody>
                    </table>
                </div>
            </div>
        `);
    };

    renderFallbackGroup('GENERAL', '📦 일반 파라미터 (기본값 유지 · 기타 세부 설정)', generalItems, false);
    renderFallbackGroup('SYSTEM', '🔒 시스템 파라미터 (수정 주의 · 센서/RC 보정 및 하드웨어 고유값)', systemItems, true);

    if (htmlBlocks.length === 0) {
        container.innerHTML = `<div style="text-align:center; padding:40px; color:#94a3b8;">검색 조건에 맞는 파라미터가 없습니다.</div>`;
        return;
    }
    container.innerHTML = htmlBlocks.join('');
    svValidateSafetyRules();
};



// ==========================================================
// 2) 메타정보 + 시리얼 번호 + 별칭(Alias) 동기화
// ==========================================================
function svEnsureSerialOption(serialId, alias = '', isNewFromDrone = false) {
    const el = document.getElementById('sv-meta-serial');
    if (!el || !serialId) return;

    const label = alias ? `🆔 ${serialId} (${alias})` : `🆔 ${serialId}`;
    let opt = Array.from(el.options).find(o => o.value.toLowerCase() === serialId.toLowerCase());

    if (!opt) {
        opt = document.createElement('option');
        opt.value = serialId;
        el.appendChild(opt);
    }
    opt.textContent = isNewFromDrone ? `${label} [연결됨]` : label;
    el.value = opt.value;
}


// 6. 개별 그룹 펼치기/접기 토글
window.svToggleGroup = function (prefix) {
    if (svOpenGroups.has(prefix)) {
        svOpenGroups.delete(prefix);
    } else {
        svOpenGroups.add(prefix);
    }
    svRenderIntegratedTree();
};

// 전체 그룹 펼치기/접기 단일 토글 함수 (STEP 0~5 + 일반 + 시스템)
let svAllExpanded = false;
window.svToggleAllGroups = function() {
svAllExpanded = !svAllExpanded;
const btn = document.getElementById('sv-btn-toggle-all');
const allIds = ['STEP0', 'STEP1', 'STEP2', 'STEP3', 'STEP4', 'STEP5', 'GENERAL', 'SYSTEM'];
if (svAllExpanded) {
allIds.forEach(id => svOpenGroups.add(id));
if (btn) btn.textContent = '📁 모두 접기';
} else {
svOpenGroups.clear();
if (btn) btn.textContent = '📂 모두 펼치기';
}
svRenderIntegratedTree();
};

// 8. 단일 파라미터 값 저장
window.svSaveParam = async function (key) {
    const inputEl = document.getElementById(`sv-in-${key}`);
    const statusEl = document.getElementById('sv-status-text');
    if (!inputEl) return;

    const valStr = inputEl.value;
    const val = parseFloat(valStr);
    const isInt = Number.isInteger(val) && !valStr.includes('.');

    const res = await fetch('/api/web/setup/parameters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ param_id: key, value: val, is_int: isInt })
    });
    if (res.ok) {
        svParams[key] = val;
        delete svDirtyParams[key]; // [추가] 적용 완료되었으므로 미적용 목록에서 제거
        if (statusEl) statusEl.textContent = `✅ [${key}] = ${val} 저장 완료!`;
        inputEl.style.borderColor = '#22c55e';
        setTimeout(() => inputEl.style.borderColor = '#475569', 1500);
    } else {
        if (statusEl) statusEl.textContent = `❌ [${key}] 저장 실패`;
    }
};

// 9. 1순위 즉시 보정 3종 (자이로 / 수평 / 기압계) 통합 실행 함수
window.svRunQuickCalib = async function (type) {
    const config = {
        gyro: {
            name: '자이로스코프 영점',
            url: '/api/web/setup/calibrate/gyro',
            msg: '기체를 평평하고 흔들림 없는 곳에 두고 자이로 보정을 시작할까요?'
        },
        level: {
            name: '수평 기준점(Level Horizon)',
            url: '/api/web/setup/calibrate/level',
            msg: '현재 기체 자세를 수평(Roll/Pitch 0°) 기준점으로 보정할까요?'
        },
        baro: {
            name: '기압계(고도 0m)',
            url: '/api/web/setup/calibrate/baro',
            msg: '현재 지면 기압을 기준으로 상대고도를 0.0m로 초기화할까요?'
        }
    }[type];

    if (!config) return;

    const resBox = document.getElementById(`sv-calib-res-${type}`);
    if (!confirm(config.msg)) return;

    if (resBox) {
        resBox.style.color = '#facc15';
        resBox.textContent = `⏳ ${config.name} 보정 진행 중...`;
    }

    try {
        const res = await fetch(config.url, { method: 'POST' });
        const data = await res.json();
        if (resBox) {
            const isSuccess = String(data.status).toLowerCase().includes('success');
            resBox.style.color = isSuccess ? '#34d399' : '#f87171';
            resBox.textContent = isSuccess ? `✅ 완료: ${data.status}` : `⚠️ 결과: ${data.status}`;
        }
    } catch (e) {
        if (resBox) {
            resBox.style.color = '#f87171';
            resBox.textContent = `❌ ${config.name} 요청 실패`;
        }
    }
};


// ==========================================================
// [업데이트] 메타정보 자동 매칭 및 버전 히스토리 연동
// ==========================================================
function svEnsureSelectOption(selectId, value, isNewFromDrone = false) {
    const el = document.getElementById(selectId);
    if (!el || value === null || value === undefined || typeof value === 'object') return;

    const strVal = String(value);
    const exists = Array.from(el.options).some(opt => opt.value.toLowerCase() === strVal.toLowerCase());
    if (!exists) {
        const opt = document.createElement('option');
        opt.value = strVal;
        opt.textContent = isNewFromDrone ? `🆕 ${strVal} (신규 기체 감지)` : strVal;
        el.appendChild(opt);
    }
    const matched = Array.from(el.options).find(opt => opt.value.toLowerCase() === strVal.toLowerCase());
    if (matched) el.value = matched.value;
}

window.svSyncMetaProfiles = async function () {
    const badgeEl = document.getElementById('sv-meta-badge');
    try {
        const res = await fetch('/api/web/setup/meta');
        const data = await res.json();
        const profiles = data.profiles || [];
        const curr = data.current || {};

        // ✅ 수정 코드: 백엔드 메타데이터와 오프라인 정적 JSON(mode, measure_type, is_system)을 함께 병합
        const backendMeta = data.official_meta || {};
        const staticParams = (svStaticSchema && svStaticSchema.parameters) ? svStaticSchema.parameters : {};
        const mergedMeta = { ...backendMeta };

        Object.entries(staticParams).forEach(([k, sInfo]) => {
            const cur = mergedMeta[k] || {};
            mergedMeta[k] = {
                ...cur,
                mode: sInfo.mode || 'SETTING',
                measure_type: sInfo.measure_type || null,
                is_system: Boolean(sInfo.is_system),
                default: cur.default ?? sInfo.default,
                min: cur.min ?? sInfo.min,
                max: cur.max ?? sInfo.max,
                unit: cur.unit || sInfo.unit || '',
                values: (cur.values && Object.keys(cur.values).length > 0) ? cur.values : (sInfo.values || {}),
                bitmask: (cur.bitmask && Object.keys(cur.bitmask).length > 0) ? cur.bitmask : (sInfo.bitmask || {}),
                description: cur.description || sInfo.desc_en || '',
                description_ko: cur.description_ko || sInfo.desc_ko || ''
            };
        });

        svOfficialMeta = mergedMeta;

        // 파라미터 테이블에 공식 설명/기본값 배지 즉시 반영
        svRenderIntegratedTree();

        profiles.forEach(p => {
            svEnsureSelectOption('sv-meta-autopilot', p.autopilot, false);
            svEnsureSelectOption('sv-meta-fw', p.firmware_version, false);
            svEnsureSelectOption('sv-meta-frame', p.frame, false);
            if (p.serial_id) svEnsureSerialOption(p.serial_id, p.alias || '', false);
        });

        if (curr.autopilot) svEnsureSelectOption('sv-meta-autopilot', curr.autopilot, curr.connected);
        if (curr.firmware_version && curr.firmware_version !== 'unknown') {
            svEnsureSelectOption('sv-meta-fw', curr.firmware_version, curr.connected);
        }
        if (curr.frame) svEnsureSelectOption('sv-meta-frame', curr.frame, curr.connected);
        if (curr.serial_id) svEnsureSerialOption(curr.serial_id, curr.alias || '', curr.connected);

        if (badgeEl) {
            const aliasTag = curr.alias ? ` [${curr.alias}]` : '';
            badgeEl.innerHTML = curr.connected
                ? `<span style="color:#34d399;">🟢 연결 기체 자동 인식 (${curr.serial_id}${aliasTag})</span>`
                : `<span style="color:#94a3b8;">⚪ 미연결 (${curr.serial_id}${aliasTag})</span>`;
        }

        await svFetchVersions();
    } catch (e) {
        console.error('메타정보 동기화 실패:', e);
    }
};

window.svGetSelectedMeta = function () {
    return {
        autopilot: document.getElementById('sv-meta-autopilot')?.value || 'ardupilot',
        firmware_version: document.getElementById('sv-meta-fw')?.value || 'v4.5.0',
        frame: document.getElementById('sv-meta-frame')?.value || 'Quadcopter',
        serial_id: document.getElementById('sv-meta-serial')?.value || 'SITL_DEFAULT'
    };
};

// 시리얼 번호 별칭(Alias) 등록/수정
window.svEditSerialAlias = async function () {
    const meta = svGetSelectedMeta();
    const newAlias = prompt(
        `기체 시리얼 [${meta.serial_id}]에 부여할 별칭을 입력하세요:\n(예: 소방1호기, 정찰용 쿼드 / 비우면 별칭 삭제)`,
        ''
    );
    if (newAlias === null) return;

    try {
        const res = await fetch('/api/web/setup/alias', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ serial_id: meta.serial_id, alias: newAlias.trim() })
        });
        if (res.ok) {
            await svSyncMetaProfiles();
        }
    } catch (e) {
        alert('별칭 저장 실패');
    }
};


// 사용자가 1번째 줄 셀렉트 박스를 직접 변경할 때 2번째 줄 버전 목록 연동
window.svOnMetaChange = async function () {
    await svFetchVersions();
};

// function svGetSelectedMeta() {
//     return {
//         autopilot: document.getElementById('sv-meta-autopilot')?.value || 'ardupilot',
//         firmware_version: document.getElementById('sv-meta-fw')?.value || 'v4.5.0',
//         frame: document.getElementById('sv-meta-frame')?.value || 'Quadcopter'
//     };
// }

// ==========================================================
// 3) 버전 목록 조회 (내 기체 + 선택 시 같은 기종 타 기체 버전 포함)
// ==========================================================
window.svFetchVersions = async function () {
    const selectEl = document.getElementById('sv-version-select');
    const btnDiff = document.getElementById('sv-btn-diff');
    const btnRollback = document.getElementById('sv-btn-rollback');
    const btnDelete = document.getElementById('sv-btn-delete-ver');
    const includePeers = document.getElementById('sv-include-peers')?.checked || false;
    if (!selectEl) return;

    const meta = svGetSelectedMeta();
    const query = new URLSearchParams({ ...meta, include_peers: includePeers }).toString();

    try {
        const res = await fetch(`/api/web/setup/versions?${query}`);
        const data = await res.json();
        const versions = data.versions || [];

        const hasVersions = versions.length > 0;
        if (btnDiff) btnDiff.disabled = !hasVersions;
        if (btnRollback) btnRollback.disabled = !hasVersions;
        if (btnDelete) btnDelete.disabled = !hasVersions;

        if (!hasVersions) {
            selectEl.innerHTML = `<option value="">[${meta.serial_id}] 저장된 버전 없음</option>`;
            return;
        }

        selectEl.innerHTML = versions.map(v => {
            const descText = v.description ? ` - ${v.description}` : '';
            let prefixIcon = v.is_system_default ? '🛡️' : '🏷️';
            let peerTag = '';

            if (v.is_peer) {
                prefixIcon = '🤝';
                const peerName = v.alias ? `${v.alias}(${v.serial_id})` : v.serial_id;
                peerTag = `[타기체: ${peerName}] `;
            }

            return `<option value="${v.version}" data-serial="${v.serial_id}" data-default="${v.is_system_default}">${prefixIcon} ${peerTag}${v.version}${descText}</option>`;
        }).join('');
    } catch (e) {
        console.error('버전 목록 로드 실패:', e);
    }
};

// 선택된 버전 옵션에서 version과 source_serial_id를 함께 추출하는 헬퍼
function svGetSelectedVersionInfo() {
    const selectEl = document.getElementById('sv-version-select');
    if (!selectEl || !selectEl.value) return null;
    const opt = selectEl.options[selectEl.selectedIndex];
    return {
        version: selectEl.value,
        source_serial_id: opt?.getAttribute('data-serial') || svGetSelectedMeta().serial_id,
        is_system_default: opt?.getAttribute('data-default') === 'true'
    };
}



window.svDeleteVersion = async function () {
    const verInfo = svGetSelectedVersionInfo();
    const statusEl = document.getElementById('sv-status-text');
    if (!verInfo) {
        alert('삭제할 버전을 먼저 선택해 주세요.');
        return;
    }
    if (verInfo.is_system_default) {
        alert('🛡️ 공장 기본값 기준 버전(v0.0.0-default)은 삭제할 수 없습니다.');
        return;
    }

    const meta = svGetSelectedMeta();
    if (!confirm(`🗑️ [${verInfo.source_serial_id}]의 [${verInfo.version}] 버전을 영구 삭제하시겠습니까?`)) return;

    try {
        const query = new URLSearchParams({
            ...meta,
            serial_id: verInfo.source_serial_id,
            version: verInfo.version
        }).toString();

        const res = await fetch(`/api/web/setup/versions?${query}`, { method: 'DELETE' });
        const data = await res.json();

        if (res.ok && data.status === 'success') {
            if (statusEl) statusEl.textContent = `🗑️ 버전 [${verInfo.version}] 삭제 완료`;
            await svSyncMetaProfiles();
        } else {
            alert(`❌ 삭제 실패: ${data.message || '오류 발생'}`);
        }
    } catch (e) {
        alert('❌ 버전 삭제 요청 중 오류가 발생했습니다.');
    }
};

// 3) 현재 선택된 메타정보 카테고리로 버전 스냅샷 저장
window.svSaveVersionSnapshot = async function () {
    const statusEl = document.getElementById('sv-status-text');
    const meta = svGetSelectedMeta();

    // 1) 미적용(주황색) 항목이 있는지 먼저 검사
    const dirtyKeys = Object.keys(svDirtyParams);
    if (dirtyKeys.length > 0) {
        const previewList = dirtyKeys.slice(0, 5).join(', ') + (dirtyKeys.length > 5 ? ` 외 ${dirtyKeys.length - 5}개` : '');
        const shouldApply = confirm(
            `⚠️ 아직 기체에 [적용]되지 않은 수정 항목이 ${dirtyKeys.length}개 있습니다.\n` +
            `(${previewList})\n\n` +
            `먼저 기체에 일괄 적용한 후 버전을 저장할까요?\n` +
            `([취소]를 누르면 기존 기체 값 기준으로 저장됩니다)`
        );

        if (shouldApply) {
            if (statusEl) statusEl.textContent = `⏳ 미적용 파라미터 ${dirtyKeys.length}개 기체 반영 중...`;
            for (const key of dirtyKeys) {
                const item = svDirtyParams[key];
                const applyRes = await fetch('/api/web/setup/parameters', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ param_id: key, value: item.value, is_int: item.isInt })
                });
                if (applyRes.ok) {
                    svParams[key] = item.value;
                    delete svDirtyParams[key];
                    const inputEl = document.getElementById(`sv-in-${key}`);
                    if (inputEl) inputEl.style.borderColor = '#22c55e';
                }
            }
        }
    }

    // 2) 버전 태그 입력 및 스냅샷 저장
    const version = prompt(`[${meta.autopilot.toUpperCase()} / ${meta.firmware_version} / ${meta.frame}]\n저장할 버전 태그를 입력하세요 (예: v1.0.1):`, 'v1.0.1');
    if (!version || !version.trim()) return;

    const description = prompt('변경 사유나 메모를 입력하세요:', '') || '';
    if (statusEl) statusEl.textContent = '⏳ 버전 스냅샷 저장 및 Git 커밋 중...';

    try {
        const res = await fetch('/api/web/setup/versions/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ...meta,
                version: version.trim(),
                description: description.trim()
            })
        });
        const data = await res.json();
        if (res.ok && data.status === 'success') {
            if (statusEl) statusEl.textContent = `✅ [${meta.frame}] 버전 [${data.version}] 저장 완료!`;
            await svSyncMetaProfiles();
        }
    } catch (e) {
        if (statusEl) statusEl.textContent = '❌ 버전 저장 중 오류 발생';
    }
};

window.svRollbackVersion = async function () {
    const verInfo = svGetSelectedVersionInfo();
    const statusEl = document.getElementById('sv-status-text');
    if (!verInfo) {
        alert('롤백할 버전을 먼저 선택해 주세요.');
        return;
    }

    const meta = svGetSelectedMeta();
    const isPeer = verInfo.source_serial_id !== meta.serial_id;
    const warnMsg = (isPeer || verInfo.is_system_default)
        ? `⚠️ [${verInfo.version}] 버전을 내 기체(${meta.serial_id})에 적용합니다.\n(센서/RC 캘리브레이션 보호 필터가 자동 적용됩니다)`
        : `⚠️ [${meta.serial_id}]의 [${verInfo.version}] 버전으로 파라미터를 덮어쓰시겠습니까?`;

    if (!confirm(warnMsg)) return;

    try {
        const res = await fetch('/api/web/setup/versions/rollback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ...meta,
                source_serial_id: verInfo.source_serial_id,
                version: verInfo.version,
                allow_calib_override: false
            })
        });
        const data = await res.json();
        if (res.ok && data.status === 'success') {
            const skipMsg = data.skipped_calib_count > 0 ? ` (보정값 ${data.skipped_calib_count}개 보호됨)` : '';
            if (statusEl) statusEl.textContent = `🔄 [${verInfo.version}] 롤백 완료 (${data.applied_count}개 변경됨${skipMsg})`;
            await svFetchParams();
        }
    } catch (e) {
        if (statusEl) statusEl.textContent = '❌ 롤백 적용 실패';
    }
};

// DOM 로드 완료 시 setup.html 자동 마운트
document.addEventListener('DOMContentLoaded', initQgcSetupUI);

// ==========================================================
// 🔌 COM 포트 자동 스캔 및 FC 동적 연결 스크립트
// ==========================================================

let isFcConnected = false;

// 1. 서버로부터 사용 가능한 포트 목록 불러오기
window.svRefreshPorts = async function () {
    try {
        const res = await fetch('/api/web/connection/ports');
        const data = await res.json();

        const selectEl = document.getElementById('sv-port-select');
        const badgeEl = document.getElementById('sv-conn-status-badge');
        const btnAction = document.getElementById('sv-btn-connect-action');

        if (!selectEl) return;

        // 현재 선택되어 있던 값 기억
        const currentVal = selectEl.value;

        // 드롭다운 리스트 갱신
        selectEl.innerHTML = '';
        data.ports.forEach(p => {
            const opt = document.createElement('option');
            opt.value = p.device;
            opt.textContent = p.description;
            if (p.device === currentVal) opt.selected = true;
            selectEl.appendChild(opt);
        });

        // 연결 상태 반영
        isFcConnected = data.connected;
        if (badgeEl && btnAction) {
            if (isFcConnected) {
                badgeEl.textContent = `🟢 연결됨 (${data.vehicle_type || 'Drone'})`;
                badgeEl.style.color = '#34d399';
                btnAction.textContent = '연결 해제';
                btnAction.style.background = '#dc2626'; // Red
            } else {
                badgeEl.textContent = '🔴 미연결';
                badgeEl.style.color = '#f87171';
                btnAction.textContent = '기체 연결';
                btnAction.style.background = '#059669'; // Green
            }
        }
    } catch (e) {
        console.error('포트 목록 스캔 실패:', e);
    }
};

// 2. 기체 연결 / 해제 토글 버튼 함수
window.svToggleConnection = async function () {
    const btnAction = document.getElementById('sv-btn-connect-action');
    const selectEl = document.getElementById('sv-port-select');
    const statusEl = document.getElementById('sv-status-text');

    if (!isFcConnected) {
        // 연결 요청
        const portVal = selectEl ? selectEl.value : 'udpin:0.0.0.0:14550';
        if (btnAction) btnAction.textContent = '연결 중...';

        try {
            const res = await fetch('/api/web/connection/connect', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ port: portVal, baud: 57600 })
            });
            const data = await res.json();

            if (statusEl) statusEl.textContent = `📡 기체 연결 시도 중 (${portVal})...`;

            // 2초 후 상태 동기화
            setTimeout(() => {
                svRefreshPorts();
                if (statusEl) statusEl.textContent = '✅ 기체 연결 완료! 파라미터를 불러옵니다.';
                svFetchParams(); // 연결 성공 시 파라미터 자동 새로고침
            }, 2500);

        } catch (e) {
            alert('기체 연결 요청 실패');
            svRefreshPorts();
        }
    } else {
        // 해제 요청
        try {
            const res = await fetch('/api/web/connection/disconnect', { method: 'POST' });
            await res.json();

            if (statusEl) statusEl.textContent = '🔌 기체 연결이 해제되었습니다.';
            setTimeout(svRefreshPorts, 500);
        } catch (e) {
            console.error('연결 해제 오류:', e);
        }
    }
};

// 페이지 로드 시 포트 목록 자동 갱신 트리거 추가
document.addEventListener('DOMContentLoaded', () => {
    setTimeout(svRefreshPorts, 1000);
});


// ==========================================================
// 4) Diff 모달 (🛡️ 캘리브레이션 강제 보호 잠금 + 타 기체 복사 지원)
// ==========================================================
window.svOpenDiffModal = async function () {
    const verInfo = svGetSelectedVersionInfo();
    if (!verInfo) {
        alert('비교할 버전을 먼저 선택해 주세요.');
        return;
    }

    const meta = svGetSelectedMeta();
    const modal = document.getElementById('sv-diff-modal');
    const titleEl = document.getElementById('sv-diff-title');
    const subEl = document.getElementById('sv-diff-subtitle');
    const bodyEl = document.getElementById('sv-diff-body');
    const applyBtn = document.getElementById('sv-diff-apply-btn');

    if (!modal || !bodyEl) return;

    modal.style.display = 'flex';
    const isPeer = verInfo.source_serial_id !== meta.serial_id;
    titleEl.textContent = isPeer
        ? `🤝 내 기체(${meta.serial_id}) ↔ 타 기체(${verInfo.source_serial_id}) [${verInfo.version}] 비교`
        : `🔍 현재 기체 ↔ [${verInfo.version}] 파라미터 비교`;

    subEl.textContent = `프로파일: ${meta.autopilot.toUpperCase()} / ${meta.firmware_version} / ${meta.frame}`;
    bodyEl.innerHTML = `<div style="text-align:center; padding:40px; color:#94a3b8;">⏳ 차이점 및 보호 항목 분석 중...</div>`;

    try {
        const query = new URLSearchParams({
            ...meta,
            version: verInfo.version,
            source_serial_id: verInfo.source_serial_id
        }).toString();

        const res = await fetch(`/api/web/setup/versions/diff?${query}`);
        const data = await res.json();

        const desc = data.meta?.description ? ` | 메모: ${data.meta.description}` : '';
        subEl.textContent += desc;

        svRenderDiffTable(bodyEl, applyBtn, data, verInfo.version);
    } catch (e) {
        bodyEl.innerHTML = `<div style="text-align:center; padding:40px; color:#f87171;">❌ Diff 데이터를 불러오지 못했습니다.</div>`;
    }
};

// Diff 테이블 및 배지 렌더링 헬퍼 함수
function svRenderDiffTable(bodyEl, applyBtn, data, targetVersion) {
    const snap = data.meta?.telemetry_snapshot;
    let telemetryBadgeHtml = '';
    if (snap && snap.is_connected) {
        const batText = (snap.battery_remaining !== undefined && snap.battery_remaining >= 0) ? `${snap.battery_remaining}%` : 'N/A';
        const ekfColor = snap.ekf_status === 'READY' ? '#34d399' : '#facc15';
        telemetryBadgeHtml = `
            <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; padding:10px 14px; margin-bottom:12px; background:#1e293b; border:1px solid #334155; border-radius:7px; font-size:12.5px;">
                <span style="color:#38bdf8; font-weight:700;">📡 저장 당시 기체 상태:</span>
                <span style="background:#0f172a; padding:3px 8px; border-radius:4px; color:#e2e8f0; border:1px solid #334155;">모드 <b>${snap.flight_mode || 'UNKNOWN'}</b></span>
                <span style="background:#0f172a; padding:3px 8px; border-radius:4px; color:#e2e8f0; border:1px solid #334155;">배터리 <b>${batText}</b></span>
                <span style="background:#0f172a; padding:3px 8px; border-radius:4px; color:${ekfColor}; border:1px solid #334155;">EKF <b>${snap.ekf_status || 'UNKNOWN'}</b></span>
                <span style="background:#0f172a; padding:3px 8px; border-radius:4px; color:#e2e8f0; border:1px solid #334155;">GPS 위성 <b>${snap.gps_satellites ?? 0}개</b></span>
            </div>
        `;
    }

    if (!data.diffs || data.diffs.length === 0) {
        bodyEl.innerHTML = `
            ${telemetryBadgeHtml}
            <div style="text-align:center; padding:45px 20px; color:#34d399; font-weight:700; font-size:15px;">
                ✅ 현재 기체의 파라미터와 [${targetVersion}] 버전이 100% 동일합니다!
            </div>`;
        if (applyBtn) applyBtn.style.display = 'none';
        return;
    }

    if (applyBtn) applyBtn.style.display = 'inline-block';

    const protectedCount = data.diffs.filter(d => d.calib_protected).length;
    const protectionBannerHtml = protectedCount > 0 ? `
        <div style="padding:10px 14px; margin-bottom:12px; background:rgba(217, 119, 6, 0.15); border:1px solid #d97706; border-radius:7px; font-size:12.5px; color:#fbbf24; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <span>🛡️ <b>캘리브레이션 강제 보호 작동 중:</b> 센서/RC 보정값 <b>${protectedCount}개</b> 자동 잠금됨</span>
            <label style="display:inline-flex; align-items:center; gap:5px; cursor:pointer; color:#fff; font-weight:700;">
                <input type="checkbox" id="sv-allow-calib-override" onchange="svToggleCalibLock(this.checked)">
                <span>🔓 보호 잠금 임시 해제</span>
            </label>
        </div>
    ` : '';

    const rowsHtml = data.diffs.map(item => {
        const isAdded = item.status === 'ADDED';
        const isProtected = Boolean(item.calib_protected);
        const canCheck = !isAdded && !isProtected;

        let badge = `<span style="background:#0284c7; color:#fff; padding:2px 7px; border-radius:4px; font-size:11px;">값 변경</span>`;
        if (isAdded) badge = `<span style="background:#16a34a; color:#fff; padding:2px 7px; border-radius:4px; font-size:11px;">현재 추가됨</span>`;
        if (item.status === 'REMOVED') badge = `<span style="background:#dc2626; color:#fff; padding:2px 7px; border-radius:4px; font-size:11px;">현재 삭제됨</span>`;

        const lockBadge = isProtected
            ? `<span style="margin-left:6px; background:#b45309; color:#fff; padding:1px 6px; border-radius:4px; font-size:10.5px;">🛡️ 보정값 보호</span>`
            : '';

        return `
            <tr style="${isProtected ? 'background:rgba(217,119,6,0.06);' : ''}">
                <td style="text-align:center;">
                    <input type="checkbox" class="sv-diff-chk ${isProtected ? 'sv-calib-item' : ''}" 
                           value="${item.param_id}" data-added="${isAdded ? '1' : '0'}"
                           ${canCheck ? 'checked' : 'disabled'} onchange="svUpdateDiffApplyCount()"
                           style="width:16px; height:16px; cursor:${canCheck ? 'pointer' : 'not-allowed'};">
                </td>
                <td style="font-family:Consolas, monospace; font-weight:700; color:#38bdf8;">${item.param_id}${lockBadge}</td>
                <td>${badge}</td>
                <td style="font-family:Consolas, monospace; color:#94a3b8;">${item.target}</td>
                <td style="font-family:Consolas, monospace; color:#facc15; font-weight:700;">${item.current}</td>
            </tr>
        `;
    }).join('');

    bodyEl.innerHTML = `
        ${telemetryBadgeHtml}
        ${protectionBannerHtml}
        <div style="margin-bottom:10px; font-size:13px; color:#facc15; font-weight:700;">
            ⚠️ 총 ${data.diff_count}개 항목이 다릅니다. (체크된 항목만 내 기체에 반영됩니다)
        </div>
        <table class="sv-table">
            <thead>
                <tr>
                    <th style="width:8%; text-align:center;">
                        <input type="checkbox" id="sv-diff-chk-all" checked onchange="svToggleAllDiffChecks(this.checked)" style="width:16px; height:16px; cursor:pointer;">
                    </th>
                    <th style="width:38%;">Parameter ID</th>
                    <th style="width:14%;">상태</th>
                    <th style="width:20%;">비교 버전 값</th>
                    <th style="width:20%;">현재 기체 값</th>
                </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
        </table>
    `;
    svUpdateDiffApplyCount();
}

// 보호 잠금 임시 해제 토글
window.svToggleCalibLock = function (allowOverride) {
    if (allowOverride && !confirm('⚠️ 경고: 센서/RC 보정값을 덮어쓰면 재보정이 필요할 수 있습니다. 잠금을 해제할까요?')) {
        const toggleEl = document.getElementById('sv-allow-calib-override');
        if (toggleEl) toggleEl.checked = false;
        return;
    }
    document.querySelectorAll('.sv-calib-item').forEach(chk => {
        if (chk.getAttribute('data-added') === '1') return;
        chk.disabled = !allowOverride;
        chk.checked = allowOverride;
        chk.style.cursor = allowOverride ? 'pointer' : 'not-allowed';
    });
    svUpdateDiffApplyCount();
};

// 전체 체크박스 토글 및 버튼 카운트 업데이트
window.svToggleAllDiffChecks = function (checked) {
    document.querySelectorAll('.sv-diff-chk:not(:disabled)').forEach(chk => {
        chk.checked = checked;
    });
    svUpdateDiffApplyCount();
};

window.svUpdateDiffApplyCount = function () {
    const applyBtn = document.getElementById('sv-diff-apply-btn');
    const checkedCount = document.querySelectorAll('.sv-diff-chk:checked').length;
    if (applyBtn) {
        applyBtn.textContent = `⏪ 선택한 ${checkedCount}개 항목 롤백 적용`;
        applyBtn.disabled = checkedCount === 0;
    }
};


window.svCloseDiffModal = function () {
    const modal = document.getElementById('sv-diff-modal');
    if (modal) modal.style.display = 'none';
};

// ==========================================================
// 5) 선별 롤백 & 직접 롤백 & 삭제
// ==========================================================
window.svConfirmRollbackFromModal = async function () {
    const verInfo = svGetSelectedVersionInfo();
    const statusEl = document.getElementById('sv-status-text');
    if (!verInfo) return;

    const selectedParams = Array.from(document.querySelectorAll('.sv-diff-chk:checked')).map(chk => chk.value);
    if (selectedParams.length === 0) {
        alert('적용할 파라미터를 최소 1개 이상 선택해 주세요.');
        return;
    }

    const allowCalibOverride = document.getElementById('sv-allow-calib-override')?.checked || false;
    const meta = svGetSelectedMeta();

    if (!confirm(`선택한 ${selectedParams.length}개의 파라미터를 [${verInfo.version}] 값으로 내 기체에 적용할까요?`)) return;

    svCloseDiffModal();
    if (statusEl) statusEl.textContent = `⏳ 선택한 ${selectedParams.length}개 파라미터 적용 중...`;

    try {
        const res = await fetch('/api/web/setup/versions/rollback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ...meta,
                source_serial_id: verInfo.source_serial_id,
                version: verInfo.version,
                selected_params: selectedParams,
                allow_calib_override: allowCalibOverride
            })
        });
        const data = await res.json();
        if (res.ok && data.status === 'success') {
            const skipMsg = data.skipped_calib_count > 0 ? ` / 보호된 보정값 ${data.skipped_calib_count}개 제외됨` : '';
            if (statusEl) statusEl.textContent = `🔄 [${verInfo.version}] 적용 완료 (${data.applied_count}개 반영${skipMsg})`;
            await svFetchParams();
        }
    } catch (e) {
        if (statusEl) statusEl.textContent = '❌ 파라미터 적용 실패';
    }
};


// ==========================================================
// [신규] 로컬 .param / .params / .json 파일 내보내기 및 불러오기
// ==========================================================
window.svExportParamFile = async function () {
    const meta = svGetSelectedMeta();
    const fmt = document.getElementById('sv-export-fmt')?.value || 'param';
    const versionSelect = document.getElementById('sv-version-select');
    const selectedVersion = versionSelect && versionSelect.value ? versionSelect.value : '';

    let targetVersion = '';
    if (selectedVersion) {
        const useSaved = confirm(
            `현재 선택된 저장 버전 [${selectedVersion}]을 내보내시겠습니까?\n\n` +
            `• [확인]: 저장된 [${selectedVersion}] 스냅샷 파일 다운로드\n` +
            `• [취소]: 현재 기체의 실시간 파라미터 다운로드`
        );
        if (useSaved) targetVersion = selectedVersion;
    }

    const query = new URLSearchParams({
        ...meta,
        version: targetVersion,
        fmt: fmt
    }).toString();

    const statusEl = document.getElementById('sv-status-text');
    if (statusEl) statusEl.textContent = `📤 파라미터 파일(.${fmt}) 다운로드 중...`;

    try {
        const res = await fetch(`/api/web/setup/export?${query}`);
        if (!res.ok) {
            let errMsg = `HTTP ${res.status}`;
            try {
                const errData = await res.json();
                errMsg = errData.message || errMsg;
            } catch (_) {}
            if (statusEl) statusEl.textContent = `❌ 내보내기 실패: ${errMsg}`;
            alert(`❌ 파라미터 파일 내보내기 실패: ${errMsg}`);
            return;
        }

        // 서버 응답 헤더(Content-Disposition)에서 파일명 추출
        const disp = res.headers.get('Content-Disposition') || '';
        const match = disp.match(/filename="?([^"]+)"?/i);
        const tag = targetVersion || 'current';
        const filename = match ? match[1] : `${meta.autopilot}_${meta.frame}_${tag}.${fmt}`;

        // 페이지 이탈 없이 Blob으로 즉시 다운로드 실행
        const blob = await res.blob();
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = blobUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();

        setTimeout(() => {
            window.URL.revokeObjectURL(blobUrl);
            a.remove();
        }, 1000);

        if (statusEl) statusEl.textContent = `✅ [${filename}] 내보내기 완료!`;
    } catch (e) {
        if (statusEl) statusEl.textContent = `❌ 내보내기 오류: ${e.message}`;
        alert(`❌ 파일 다운로드 중 네트워크 오류가 발생했습니다: ${e.message}`);
    }
};

window.svImportParamFile = async function (inputEl) {
    const file = inputEl.files?.[0];
    if (!file) return;

    const meta = svGetSelectedMeta();
    const statusEl = document.getElementById('sv-status-text');

    const applyToDrone = confirm(
        `📂 [${file.name}] 파일을 불러옵니다.\n\n` +
        `파싱된 파라미터를 현재 기체에 즉시 적용할까요?\n` +
        `([취소]를 누르면 기체에는 적용하지 않고 버전 히스토리에만 저장할 수 있습니다)`
    );

    const saveVersionTag = prompt(
        `불러온 파일을 Git 버전 히스토리에도 함께 등록할까요?\n` +
        `등록하려면 버전 태그를 입력하세요 (예: v1.1.0-imported)\n` +
        `(건너뛰려면 빈칸으로 두고 확인)`,
        ''
    );

    if (saveVersionTag === null && !applyToDrone) {
        inputEl.value = '';
        return;
    }

    const formData = new FormData();
    formData.append('file', file);
    formData.append('autopilot', meta.autopilot);
    formData.append('firmware_version', meta.firmware_version);
    formData.append('frame', meta.frame);
    formData.append('apply_to_drone', applyToDrone ? 'true' : 'false');
    formData.append('save_as_version', saveVersionTag ? saveVersionTag.trim() : '');

    if (statusEl) statusEl.textContent = `⏳ [${file.name}] 업로드 및 분석 중...`;

    try {
        const res = await fetch('/api/web/setup/import', {
            method: 'POST',
            body: formData
        });
        const data = await res.json();

        if (res.ok && data.status === 'success') {
            let msg = `✅ [${file.name}] 총 ${data.parsed_count}개 읽기 완료`;
            if (applyToDrone) msg += ` / 기체 ${data.applied_count}개 적용됨`;
            if (data.saved_version) msg += ` / 버전 [${data.saved_version}] 저장됨`;

            if (statusEl) statusEl.textContent = msg;
            alert(msg);

            if (applyToDrone) await svFetchParams();
            if (data.saved_version) await svSyncMetaProfiles();
        } else {
            alert(`❌ 불러오기 실패: ${data.message || '파일 형식을 확인해 주세요.'}`);
            if (statusEl) statusEl.textContent = '❌ 파일 불러오기 실패';
        }
    } catch (e) {
        console.error('Import 오류:', e);
        alert('❌ 파일 업로드 중 서버 오류가 발생했습니다.');
    } finally {
        inputEl.value = ''; // 동일 파일 재업로드 가능하도록 초기화
    }
};

let svCurrentSensorTab = 'accel';

window.svSelectSensorTab = function(sensorType) {
    if (svSensorPollTimer) { clearInterval(svSensorPollTimer); svSensorPollTimer = null; }

    // 1) 상단 4개 탭 버튼 강조 전환
    document.querySelectorAll('.sv-sensor-tab-btn').forEach(btn => {
        const isTarget = btn.getAttribute('data-sensor') === sensorType;
        btn.style.background = isTarget ? '#0284c7' : '#1e293b';
        btn.style.borderColor = isTarget ? '#38bdf8' : '#334155';
        btn.style.color = isTarget ? '#ffffff' : '#cbd5e1';
    });

    // 2) 해당 탭 전용 패널만 표시하고 나머지 3개 패널은 완전히 숨김
    document.querySelectorAll('.sv-sensor-panel').forEach(panel => {
        panel.style.display = (panel.id === `sv-sensor-panel-${sensorType}`) ? 'block' : 'none';
    });

    const msgEl = document.getElementById('sv-sensor-live-msg');
    if (msgEl) {
        msgEl.textContent = '아래 해당 탭의 [▶ 보정 시작] 버튼을 누르면 측정을 시작합니다.';
        msgEl.style.color = '#e2e8f0';
    }
};

const SV_SENSOR_TARGET_PARAMS = {
    accel: ['INS_ACCOFFS_X', 'INS_ACCOFFS_Y', 'INS_ACCOFFS_Z', 'INS_ACCSCAL_X', 'INS_ACCSCAL_Y', 'INS_ACCSCAL_Z'],
    compass: ['COMPASS_OFS_X', 'COMPASS_OFS_Y', 'COMPASS_OFS_Z', 'COMPASS_DIA_X', 'COMPASS_DIA_Y', 'COMPASS_DIA_Z'],
    level: ['AHRS_TRIM_X', 'AHRS_TRIM_Y', 'AHRS_TRIM_Z'],
    gyro: ['INS_GYROFFS_X', 'INS_GYROFFS_Y', 'INS_GYROFFS_Z']
};

let svMeasuredResultCache = {}; // { PARAM_ID: newValue }

// 측정 완료 시 해당 탭(sensorType)의 전용 표만 갱신
async function svShowCalibResultTable(sensorType, beforeParams = {}) {
    try {
        const res = await fetch('/api/web/setup/parameters');
        if (res.ok) {
            const data = await res.json();
            svParams = data.parameters || svParams;
        }
    } catch (_) {}

    const keys = SV_SENSOR_TARGET_PARAMS[sensorType] || [];
    svMeasuredResultCache[sensorType] = {};

    keys.forEach(k => {
        const oldVal = beforeParams[k] !== undefined ? Number(beforeParams[k]).toFixed(4) : (svParams[k] !== undefined ? Number(svParams[k]).toFixed(4) : '-');
        const newValRaw = svParams[k] !== undefined ? Number(svParams[k]) : null;
        const newValStr = newValRaw !== null ? newValRaw.toFixed(4) : '-';
        if (newValRaw !== null) svMeasuredResultCache[sensorType][k] = newValRaw;

        const oldCell = document.getElementById(`sv-res-old-${sensorType}-${k}`);
        const newCell = document.getElementById(`sv-res-new-${sensorType}-${k}`);
        const statCell = document.getElementById(`sv-res-stat-${sensorType}-${k}`);
        const changed = (oldVal !== '-' && newValStr !== '-' && oldVal !== newValStr);

        if (oldCell) oldCell.textContent = oldVal;
        if (newCell) {
            newCell.textContent = newValStr;
            newCell.style.color = changed ? '#34d399' : '#facc15';
        }
        if (statCell) {
            statCell.textContent = changed ? '🟢 측정 완료' : '⚪ 유지됨';
            statCell.style.color = changed ? '#34d399' : '#94a3b8';
        }
    });
}

// 해당 탭 전용 파라미터만 기체에 최종 적용
window.svApplyMeasuredSensorParams = async function(sensorType) {
    const tabCache = svMeasuredResultCache[sensorType] || {};
    const entries = Object.entries(tabCache);
    if (entries.length === 0) {
        alert('먼저 해당 탭의 [보정 시작]을 실행해 측정을 완료해 주세요.');
        return;
    }

    try {
        for (const [paramId, val] of entries) {
            await fetch('/api/web/setup/parameters', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ param_id: paramId, value: val, is_int: false })
            });
            svParams[paramId] = val;
            delete svDirtyParams[paramId];
            const statCell = document.getElementById(`sv-res-stat-${sensorType}-${paramId}`);
            if (statCell) statCell.textContent = '✅ 적용 완료';
        }
        svRenderIntegratedTree();
        alert(`✅ [${sensorType.toUpperCase()}] ${entries.length}개 대상 파라미터가 기체에 최종 적용되었습니다.`);
    } catch (e) {
        alert('❌ 적용 중 오류 발생: ' + e.message);
    }
};


// 비행 중 호버링 스로틀 실시간 텔레메트리 폴링
function svStartFlightTelemetryLoop() {
    if (svFlightPollTimer) clearInterval(svFlightPollTimer);

    const pollFn = async () => {
        try {
            const res = await fetch('/api/web/telemetry');
            if (!res.ok) return;
            const t = await res.json();

            const thrEl = document.getElementById('sv-flight-cur-thr');
            const recEl = document.getElementById('sv-flight-rec-hover');
            const cntEl = document.getElementById('sv-flight-sample-cnt');
            const badgeEl = document.getElementById('sv-flight-sample-badge');
            const applyBtn = document.getElementById('sv-flight-apply-hover-btn');

            if (thrEl && t.throttle_pct !== undefined) {
                thrEl.textContent = `${t.throttle_pct}%`;
            }

            if (badgeEl) {
                if (t.hover_is_sampling) {
                    badgeEl.textContent = `🟢 비행 중 자동 수집 중 (${t.flight_mode || 'FLIGHT'})`;
                    badgeEl.style.color = '#34d399';
                } else if ((t.hover_sample_count || 0) > 0) {
                    badgeEl.textContent = `✅ 착륙 완료 (실측 데이터 보유)`;
                    badgeEl.style.color = '#38bdf8';
                } else {
                    badgeEl.textContent = `⚪ 비행 대기 중 (이륙 후 자동 수집)`;
                    badgeEl.style.color = '#facc15';
                }
            }

            const count = Number(t.hover_sample_count || 0);
            if (cntEl) {
                cntEl.textContent = `누적 샘플: ${count}개 (Loiter/AltHold 30초 호버링 권장)`;
            }

            if (t.hover_throttle_avg !== null && t.hover_throttle_avg !== undefined && count > 0) {
                const recVal = Number(t.hover_throttle_avg).toFixed(3);
                if (recEl) recEl.textContent = recVal;
                if (applyBtn) {
                    applyBtn.disabled = false;
                    applyBtn.setAttribute('data-val', recVal);
                }
            } else {
                if (recEl) recEl.textContent = '-';
                if (applyBtn) applyBtn.disabled = true;
            }
        } catch (_) {}
    };

    pollFn();
    svFlightPollTimer = setInterval(pollFn, 400);
}

// 호버링 샘플 초기화
window.svResetHoverSamples = async function() {
    try {
        await fetch('/api/web/setup/hover-throttle/reset', { method: 'POST' });
    } catch (_) {}
};

// 추천된 MOT_THST_HOVER 값 기체에 즉시 적용
window.svApplyRecommendedHover = async function() {
    const btn = document.getElementById('sv-flight-apply-hover-btn');
    const val = parseFloat(btn?.getAttribute('data-val'));
    if (isNaN(val)) return;

    if (!Object.prototype.hasOwnProperty.call(svParams, 'MOT_THST_HOVER')) {
        alert('현재 기체 파라미터 목록에 MOT_THST_HOVER가 없습니다.');
        return;
    }

    try {
        const res = await fetch('/api/web/setup/parameters', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ param_id: 'MOT_THST_HOVER', value: val, is_int: false })
        });
        if (res.ok) {
            svParams['MOT_THST_HOVER'] = val;
            delete svDirtyParams['MOT_THST_HOVER'];
            svRenderIntegratedTree();
            svCloseMeasureModal();
            alert(`✅ [MOT_THST_HOVER] 실측 추천값 ${val}(으)로 적용되었습니다.`);
        } else {
            alert('❌ 파라미터 적용에 실패했습니다.');
        }
    } catch (e) {
        alert('❌ 통신 오류: ' + e.message);
    }
};

// AutoTune 비행 후 최신 파라미터 재조회 및 기존 Diff 모달 즉시 연동
window.svLaunchAutoTuneDiffCheck = async function() {
    svCloseMeasureModal();
    await svFetchParams();
    if (typeof svOpenDiffModal === 'function') {
        svOpenDiffModal();
    }
};

// ==========================================================
// [2순위] 설정 전·후 프리플라이트(Pre-flight) 최종 점검표 모달
// ==========================================================
window.svOpenPreflightModal = async function () {
    let modal = document.getElementById('sv-preflight-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'sv-preflight-modal';
        modal.style.cssText = 'position:fixed; inset:0; z-index:2147483647; background:rgba(2,6,23,0.82); display:flex; align-items:center; justify-content:center;';
        document.body.appendChild(modal);
    }

    modal.innerHTML = `
        <div style="width:680px; max-width:95vw; background:#0f172a; border:1px solid #38bdf8; border-radius:10px; padding:22px 24px; color:#f1f5f9; box-shadow:0 24px 50px rgba(0,0,0,0.9);">
            <div style="text-align:center; padding:30px; color:#94a3b8;">⏳ 기체 파라미터 및 실시간 텔레메트리 종합 진단 중...</div>
        </div>
    `;
    modal.style.display = 'flex';

    let telem = {};
    try {
        const res = await fetch('/api/web/telemetry');
        if (res.ok) telem = await res.json();
    } catch (_) {}

    const report = svEvaluatePreflightStatus(telem);

    const statusBanner = report.isGo
        ? `<div style="background:rgba(6,95,70,0.35); border:1px solid #10b981; border-radius:8px; padding:12px 16px; margin-bottom:14px; display:flex; justify-content:space-between; align-items:center;">
               <div>
                   <div style="font-size:15px; font-weight:800; color:#34d399;">🟢 FLIGHT READY (출동 및 이륙 승인 가능)</div>
                   <div style="font-size:12px; color:#a7f3d0; margin-top:2px;">모든 필수 안전 조건과 하드웨어 보정 항목이 정상 범위입니다.</div>
               </div>
               <span style="font-family:Consolas,monospace; font-size:18px; font-weight:800; color:#34d399;">${report.passCount} / ${report.checks.length} PASS</span>
           </div>`
        : `<div style="background:rgba(127,29,29,0.4); border:1px solid #ef4444; border-radius:8px; padding:12px 16px; margin-bottom:14px; display:flex; justify-content:space-between; align-items:center;">
               <div>
                   <div style="font-size:15px; font-weight:800; color:#f87171;">🔴 NO-GO (비행 전 필수 조치 필요)</div>
                   <div style="font-size:12px; color:#fecaca; margin-top:2px;">치명적 경고(FAIL) 항목을 먼저 해결한 후 다시 점검하세요.</div>
               </div>
               <span style="font-family:Consolas,monospace; font-size:18px; font-weight:800; color:#f87171;">FAIL ${report.failCount}건</span>
           </div>`;

    const stepBarsHtml = report.stepStats.map(st => {
        const pct = st.total > 0 ? Math.round((st.configured / st.total) * 100) : 0;
        const barColor = pct >= 80 ? '#10b981' : (pct >= 40 ? '#38bdf8' : '#f59e0b');
        return `
            <div style="background:#020617; border:1px solid #1e293b; border-radius:6px; padding:7px 10px;">
                <div style="display:flex; justify-content:space-between; font-size:11.5px; margin-bottom:4px;">
                    <span style="color:#cbd5e1; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:75%;">${st.shortTitle}</span>
                    <span style="font-family:Consolas,monospace; color:${barColor}; font-weight:700;">${st.configured}/${st.total} (${pct}%)</span>
                </div>
                <div style="height:5px; background:#1e293b; border-radius:999px; overflow:hidden;">
                    <div style="height:100%; width:${pct}%; background:${barColor};"></div>
                </div>
            </div>
        `;
    }).join('');

    const checkRowsHtml = report.checks.map(chk => {
        const badgeMap = {
            PASS: { bg: '#065f46', border: '#10b981', color: '#34d399', label: 'PASS' },
            WARN: { bg: '#78350f', border: '#f59e0b', color: '#fbbf24', label: 'WARN' },
            FAIL: { bg: '#7f1d1d', border: '#ef4444', color: '#fca5a5', label: 'FAIL' }
        };
        const st = badgeMap[chk.level] || badgeMap.WARN;
        const fixBtnHtml = chk.actionFn
            ? `<button type="button" onclick="${chk.actionFn}" style="background:#334155; color:#f8fafc; border:1px solid #475569; border-radius:4px; padding:3px 8px; font-size:11px; font-weight:700; cursor:pointer; white-space:nowrap;">${chk.actionLabel}</button>`
            : `<span style="color:#64748b; font-size:11px;">-</span>`;

        return `
            <tr style="border-bottom:1px solid #1e293b;">
                <td style="padding:8px 10px; width:72px; text-align:center;">
                    <span style="display:inline-block; min-width:52px; padding:2px 6px; border-radius:4px; font-family:Consolas,monospace; font-size:11px; font-weight:800; background:${st.bg}; border:1px solid ${st.border}; color:${st.color};">${st.label}</span>
                </td>
                <td style="padding:8px 10px;">
                    <div style="font-size:12.5px; font-weight:700; color:#f1f5f9;">${chk.title}</div>
                    <div style="font-size:11.5px; color:#94a3b8; margin-top:2px;">${chk.detail}</div>
                </td>
                <td style="padding:8px 10px; width:110px; text-align:right;">${fixBtnHtml}</td>
            </tr>
        `;
    }).join('');

    modal.innerHTML = `
        <div style="width:720px; max-width:96vw; max-height:90vh; overflow-y:auto; background:#0f172a; border:1px solid #38bdf8; border-radius:10px; padding:20px 24px; color:#f1f5f9; box-shadow:0 24px 50px rgba(0,0,0,0.9);">
            <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #1e293b; padding-bottom:12px; margin-bottom:14px;">
                <div>
                    <div style="font-size:16px; font-weight:800; color:#38bdf8;">🛡️ 프리플라이트(Pre-flight) 최종 출동 점검표</div>
                    <div style="font-size:12px; color:#94a3b8; margin-top:2px;">기체 설정 무결성 · 센서 캘리브레이션 · 안전 부등식 · 실시간 텔레메트리 종합 진단</div>
                </div>
                <button onclick="document.getElementById('sv-preflight-modal').style.display='none'" style="background:none; border:none; color:#94a3b8; font-size:20px; cursor:pointer;">✕</button>
            </div>

            ${statusBanner}

            <div style="margin-bottom:14px;">
                <div style="font-size:12px; font-weight:700; color:#94a3b8; margin-bottom:6px;">📊 단계별(STEP 0~5) 파라미터 구성 현황</div>
                <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:6px;">
                    ${stepBarsHtml}
                </div>
            </div>

            <div style="background:#020617; border:1px solid #334155; border-radius:8px; overflow:hidden; margin-bottom:16px;">
                <table style="width:100%; border-collapse:collapse;">
                    <thead>
                        <tr style="background:#1e293b; border-bottom:1px solid #334155; font-size:11.5px; color:#94a3b8;">
                            <th style="padding:7px 10px; text-align:center;">판정</th>
                            <th style="padding:7px 10px; text-align:left;">점검 항목 및 상세 진단 결과</th>
                            <th style="padding:7px 10px; text-align:right;">바로 조치</th>
                        </tr>
                    </thead>
                    <tbody>${checkRowsHtml}</tbody>
                </table>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                <div style="display:flex; gap:8px;">
                    <button type="button" onclick="svOpenPreflightModal()" style="background:#1e293b; color:#38bdf8; border:1px solid #38bdf8; border-radius:6px; padding:8px 14px; font-size:12.5px; font-weight:700; cursor:pointer;">🔄 재검사 실행</button>
                    <button type="button" onclick="svPrintPreflightReport()" style="background:#0284c7; color:#ffffff; border:none; border-radius:6px; padding:8px 14px; font-size:12.5px; font-weight:700; cursor:pointer;">📄 점검 결과서 출력 / PDF 저장</button>
                </div>
                <div style="display:flex; gap:8px;">
                    <button type="button" onclick="document.getElementById('sv-preflight-modal').style.display='none'; svSaveVersionSnapshot();" style="background:#059669; color:#fff; border:none; border-radius:6px; padding:8px 14px; font-size:12.5px; font-weight:700; cursor:pointer;">🏷️ 점검 완료 스냅샷 저장</button>
                    <button type="button" onclick="document.getElementById('sv-preflight-modal').style.display='none'" style="background:#334155; color:#f1f5f9; border:none; border-radius:6px; padding:8px 16px; font-size:12.5px; font-weight:600; cursor:pointer;">닫기</button>
                </div>
            </div>
        </div>
    `;
};

// 프리플라이트 8대 핵심 항목 및 Step 0~5 진행률 산출 엔진
function svEvaluatePreflightStatus(telem) {
    const checks = [];
    const dirtyKeys = Object.keys(svDirtyParams || {});
    const violations = typeof svValidateSafetyRules === 'function' ? svValidateSafetyRules() : [];

    // 1. 미적용(Dirty) 파라미터 유무
    checks.push({
        level: dirtyKeys.length === 0 ? 'PASS' : 'FAIL',
        title: '1. 파라미터 기체 반영 상태 (미저장 항목 확인)',
        detail: dirtyKeys.length === 0
            ? '수정된 모든 파라미터가 기체 메모리에 정상 적용되었습니다.'
            : `기체에 [적용]되지 않은 수정 항목이 ${dirtyKeys.length}개 있습니다: ${dirtyKeys.slice(0, 4).join(', ')}`,
        actionLabel: dirtyKeys.length > 0 ? '일괄 적용' : '',
        actionFn: dirtyKeys.length > 0 ? "document.getElementById('sv-preflight-modal').style.display='none'; svSaveVersionSnapshot();" : ''
    });

    // 2. 안전 부등식 수식 위반 여부
    const firstViolationMsg = violations.length > 0 ? violations[0].msg : '';
    checks.push({
        level: violations.length === 0 ? 'PASS' : 'FAIL',
        title: '2. 핵심 안전 부등식 · 페일세이프 수식 검증',
        detail: violations.length === 0
            ? '배터리 전압 순서, 모터 추력 범위, 지오펜스/RTL 고도 조건이 모두 안전합니다.'
            : `${violations.length}건 위반 감지: ${firstViolationMsg}`,
        actionLabel: violations.length > 0 ? '위반 항목 보기' : '',
        actionFn: violations.length > 0 ? "document.getElementById('sv-preflight-modal').style.display='none'; document.getElementById('sv-global-safety-banner')?.scrollIntoView({behavior:'smooth'});" : ''
    });

    // 3. 가속도계(Accelerometer) 6면 캘리브레이션 여부
    const accOffs = ['INS_ACCOFFS_X', 'INS_ACCOFFS_Y', 'INS_ACCOFFS_Z'].map(k => Math.abs(Number(svParams[k] || 0)));
    const accelCalibrated = accOffs.some(v => v > 0.0001);
    checks.push({
        level: accelCalibrated ? 'PASS' : 'FAIL',
        title: '3. 가속도계(Accelerometer) 6면 캘리브레이션',
        detail: accelCalibrated
            ? `오프셋 보정 완료 (X:${Number(svParams.INS_ACCOFFS_X || 0).toFixed(3)}, Y:${Number(svParams.INS_ACCOFFS_Y || 0).toFixed(3)}, Z:${Number(svParams.INS_ACCOFFS_Z || 0).toFixed(3)})`
            : '가속도계 오프셋이 모두 0.0입니다. 비행 전 6면 보정이 필수입니다.',
        actionLabel: '보정 마법사',
        actionFn: "document.getElementById('sv-preflight-modal').style.display='none'; svOpenMeasureModal('INS_ACCOFFS_X');"
    });

    // 4. 나침반(Compass) 3축 캘리브레이션 여부
    const compOffs = ['COMPASS_OFS_X', 'COMPASS_OFS_Y', 'COMPASS_OFS_Z'].map(k => Math.abs(Number(svParams[k] || 0)));
    const compCalibrated = compOffs.some(v => v > 0.1);
    checks.push({
        level: compCalibrated ? 'PASS' : 'WARN',
        title: '4. 나침반(Compass) 3축 자기장 오프셋 보정',
        detail: compCalibrated
            ? `보정 완료 (X:${Math.round(svParams.COMPASS_OFS_X || 0)}, Y:${Math.round(svParams.COMPASS_OFS_Y || 0)}, Z:${Math.round(svParams.COMPASS_OFS_Z || 0)})`
            : '나침반 오프셋이 0입니다. 실외 비행 전 3축 회전 보정을 권장합니다.',
        actionLabel: '나침반 보정',
        actionFn: "document.getElementById('sv-preflight-modal').style.display='none'; svOpenMeasureModal('COMPASS_OFS_X');"
    });

    // 5. 조종기(RC) PWM 범위 및 페일세이프(FS_THR_VALUE)
    const rc3Min = Number(svParams.RC3_MIN || 0);
    const rc3Max = Number(svParams.RC3_MAX || 0);
    const fsThr = Number(svParams.FS_THR_VALUE || 0);
    const rcOk = rc3Min >= 800 && rc3Max <= 2200 && rc3Max > rc3Min && (fsThr > 0 && fsThr < rc3Min);
    checks.push({
        level: rcOk ? 'PASS' : 'WARN',
        title: '5. 조종기(RC) PWM 캘리브레이션 및 스로틀 페일세이프',
        detail: rcOk
            ? `RC3 범위 정상 (${rc3Min}~${rc3Max}µs) / FS_THR_VALUE(${fsThr}µs) 안전 설정됨`
            : `RC3 범위(${rc3Min}~${rc3Max}µs) 또는 FS_THR_VALUE(${fsThr}µs) 실측 캡처 점검이 필요합니다.`,
        actionLabel: 'RC 게이지',
        actionFn: "document.getElementById('sv-preflight-modal').style.display='none'; svOpenMeasureModal('RC1_MIN');"
    });

    // 6. 배터리 모니터 및 저전압 페일세이프
    const battMon = Number(svParams.BATT_MONITOR || 0);
    const battLow = Number(svParams.BATT_LOW_VOLT || 0);
    const battCrt = Number(svParams.BATT_CRT_VOLT || 0);
    const battOk = battMon > 0 && battLow > battCrt && battCrt > 0;
    checks.push({
        level: battOk ? 'PASS' : 'WARN',
        title: '6. 배터리 모니터 및 저전압 페일세이프 보호',
        detail: battOk
            ? `모니터 활성(Type ${battMon}) / 1차 경고 ${battLow}V → 긴급 착륙·귀환 ${battCrt}V`
            : 'BATT_MONITOR가 비활성화되었거나 경고 전압이 설정되지 않았습니다.',
        actionLabel: '전압 보정',
        actionFn: "document.getElementById('sv-preflight-modal').style.display='none'; svOpenMeasureModal('BATT_VOLT_MULT');"
    });

    // 7. 비행 모드 스위치(FLTMODE1~6) 구성 확인
    const modes = [1, 2, 3, 4, 5, 6].map(i => Number(svParams[`FLTMODE${i}`] ?? -1));
    const hasRtlOrLand = modes.includes(6) || modes.includes(9);
    checks.push({
        level: hasRtlOrLand ? 'PASS' : 'WARN',
        title: '7. 비상 귀환/착륙 비행 모드(RTL 또는 Land) 할당',
        detail: hasRtlOrLand
            ? '조종기 비행 모드 스위치에 비상 복귀(RTL) 또는 착륙(Land) 모드가 포함되어 있습니다.'
            : 'FLTMODE1~6에 RTL(6) 또는 Land(9) 모드가 할당되지 않았습니다.',
        actionLabel: '모드 확인',
        actionFn: "document.getElementById('sv-preflight-modal').style.display='none'; document.getElementById('sv-search-input').value='FLTMODE'; svRenderIntegratedTree();"
    });

    // 8. 실시간 FC 연결 및 EKF / GPS 상태
    const ekfReady = telem.ekf_status === 'READY';
    const gpsSats = Number(telem.gps_satellites || 0);
    checks.push({
        level: ekfReady ? 'PASS' : 'WARN',
        title: '8. 실시간 FC 텔레메트리 · EKF 자세 추정 및 GPS 수신',
        detail: ekfReady
            ? `EKF 상태 정상(READY) / 수신 GPS 위성 ${gpsSats}개`
            : `현재 EKF 상태: ${telem.ekf_status || '미연결'} / GPS 위성: ${gpsSats}개 (실외 GPS 수신 및 기체 연결 확인)`,
        actionLabel: '',
        actionFn: ''
    });

    // Step 0 ~ Step 5 설정 진행률 집계
    const stepStats = [];
    const stepDefs = (svStaticSchema && Array.isArray(svStaticSchema.steps)) ? svStaticSchema.steps : [];
    stepDefs.forEach(step => {
        let total = 0;
        let configured = 0;
        (step.relations || []).forEach(rel => {
            (rel.items || []).forEach(it => {
                if (!Object.prototype.hasOwnProperty.call(svParams, it.key)) return;
                total++;
                const info = svOfficialMeta[it.key] || {};
                const curVal = Number(svParams[it.key]);
                const defVal = info.default !== undefined && info.default !== null ? Number(info.default) : null;
                if (defVal === null || Math.round(curVal * 1000) !== Math.round(defVal * 1000) || curVal !== 0) {
                    configured++;
                }
            });
        });
        const cleanTitle = step.title.replace(/^STEP\s*\d+\s*[:·-]?\s*/i, '').split('(')[0].trim();
        stepStats.push({ id: step.id, shortTitle: `${step.id}: ${cleanTitle}`, total, configured });
    });

    const failCount = checks.filter(c => c.level === 'FAIL').length;
    const passCount = checks.filter(c => c.level === 'PASS').length;

    return {
        isGo: failCount === 0,
        failCount,
        passCount,
        checks,
        stepStats
    };
}


// ==========================================================
// [2순위] 프리플라이트 점검 결과서 A4 공식 리포트 생성 및 인쇄/PDF 저장
// ==========================================================
window.svPrintPreflightReport = async function () {
    let telem = {};
    try {
        const res = await fetch('/api/web/telemetry');
        if (res.ok) telem = await res.json();
    } catch (_) {}

    const report = svEvaluatePreflightStatus(telem);
    const meta = typeof svGetSelectedMeta === 'function'
        ? svGetSelectedMeta()
        : { autopilot: 'ardupilot', firmware_version: 'v4.5.0', frame: 'Quadcopter', serial_id: 'UNKNOWN' };

    const serialSelect = document.getElementById('sv-meta-serial');
    const serialDisplay = serialSelect && serialSelect.selectedIndex >= 0
        ? serialSelect.options[serialSelect.selectedIndex].text.replace(/^🆔\s*/, '')
        : meta.serial_id;

    const verInfo = typeof svGetSelectedVersionInfo === 'function' ? svGetSelectedVersionInfo() : null;
    const versionTag = verInfo && verInfo.version ? verInfo.version : '실시간 기체 메모리 (미태그)';

    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const timestampStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    const docIdStr = `PRF-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;

    // 핵심 안전·비행 파라미터 10종 추출
    const keyParamSpecs = [
        { key: 'RTL_ALT', label: '자동 귀환 고도 (RTL_ALT)', unit: 'cm' },
        { key: 'RTL_ALT_FINAL', label: '귀환 후 최종 고도 (RTL_ALT_FINAL)', unit: 'cm' },
        { key: 'FENCE_ENABLE', label: '지오펜스 활성화 (FENCE_ENABLE)', unit: 'flag' },
        { key: 'FENCE_ALT_MAX', label: '지오펜스 최대 고도 (FENCE_ALT_MAX)', unit: 'm' },
        { key: 'FENCE_RADIUS', label: '지오펜스 최대 반경 (FENCE_RADIUS)', unit: 'm' },
        { key: 'BATT_LOW_VOLT', label: '1차 저전압 경고 (BATT_LOW_VOLT)', unit: 'V' },
        { key: 'BATT_CRT_VOLT', label: '긴급 저전압 착륙 (BATT_CRT_VOLT)', unit: 'V' },
        { key: 'FS_THR_VALUE', label: '조종기 페일세이프 PWM (FS_THR_VALUE)', unit: 'µs' },
        { key: 'WPNAV_SPEED', label: '자율 순항 속도 (WPNAV_SPEED)', unit: 'cm/s' },
        { key: 'LAND_SPEED', label: '최종 접지 하강 속도 (LAND_SPEED)', unit: 'cm/s' }
    ];

    const keyParamRowsHtml = keyParamSpecs.map(item => {
        const rawVal = svParams && svParams[item.key] !== undefined ? svParams[item.key] : '-';
        let extraNote = '';
        if (item.key === 'RTL_ALT' && rawVal !== '-') {
            extraNote = ` (${(Number(rawVal) / 100).toFixed(1)} m)`;
        } else if (item.key === 'WPNAV_SPEED' && rawVal !== '-') {
            extraNote = ` (${(Number(rawVal) / 100).toFixed(1)} m/s)`;
        } else if (item.key === 'FENCE_ENABLE' && rawVal !== '-') {
            extraNote = Number(rawVal) > 0 ? ' (활성 ON)' : ' (비활성 OFF)';
        }
        return `
            <tr>
                <td style="font-weight:600; color:#1e293b;">${item.label}</td>
                <td style="text-align:right; font-family:Consolas,monospace; font-weight:700; color:#0f172a;">${rawVal} ${rawVal !== '-' ? item.unit : ''}${extraNote}</td>
            </tr>
        `;
    }).join('');

    const checkRowsHtml = report.checks.map(chk => {
        const colorMap = {
            PASS: { bg: '#dcfce7', text: '#166534', border: '#86efac' },
            WARN: { bg: '#fef3c7', text: '#92400e', border: '#fcd34d' },
            FAIL: { bg: '#fee2e2', text: '#991b1b', border: '#fca5a5' }
        };
        const st = colorMap[chk.level] || colorMap.WARN;
        return `
            <tr>
                <td style="text-align:center; width:72px;">
                    <span style="display:inline-block; min-width:48px; padding:2px 6px; border-radius:4px; font-family:Consolas,monospace; font-size:11px; font-weight:800; background:${st.bg}; color:${st.text}; border:1px solid ${st.border};">
                        ${chk.level}
                    </span>
                </td>
                <td style="font-weight:700; color:#0f172a; width:36%;">${chk.title}</td>
                <td style="color:#334155;">${chk.detail}</td>
            </tr>
        `;
    }).join('');

    const verdictBg = report.isGo ? '#ecfdf5' : '#fef2f2';
    const verdictBorder = report.isGo ? '#10b981' : '#ef4444';
    const verdictColor = report.isGo ? '#065f46' : '#991b1b';
    const verdictTitle = report.isGo
        ? '🟢 FLIGHT READY (출동 및 이륙 승인 가능)'
        : '🔴 NO-GO (비행 불가 — 필수 조치 필요)';
    const verdictSub = report.isGo
        ? `전체 ${report.checks.length}개 안전 항목 중 ${report.passCount}개 정상 통과 (치명적 결함 0건)`
        : `치명적 경고(FAIL) ${report.failCount}건 감지 — 조치 완료 후 재점검 요망`;
    const reportHtml = `<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <title>프리플라이트 출동 점검 결과서 (${docIdStr})</title>
    <style>
        @page {
            size: A4 portrait;
            margin: 12mm 14mm;
        }
        * { box-sizing: border-box; }
        body {
            font-family: 'Malgun Gothic', '맑은 고딕', sans-serif;
            color: #0f172a;
            background: #ffffff;
            margin: 0;
            padding: 16px;
            font-size: 11.5px;
            line-height: 1.45;
        }
        .sheet {
            max-width: 780px;
            margin: 0 auto;
        }
        .doc-header {
            display: flex;
            justify-content: space-between;
            align-items: flex-end;
            border-bottom: 2.5px solid #0f172a;
            padding-bottom: 8px;
            margin-bottom: 12px;
        }
        .doc-title {
            font-size: 20px;
            font-weight: 900;
            letter-spacing: -0.3px;
            color: #0f172a;
            margin: 0;
        }
        .doc-sub {
            font-size: 11px;
            color: #475569;
            margin-top: 2px;
        }
        .doc-meta-right {
            text-align: right;
            font-size: 11px;
            color: #334155;
        }
        .section-title {
            font-size: 12.5px;
            font-weight: 800;
            color: #0f172a;
            background: #f1f5f9;
            border-left: 4px solid #0284c7;
            padding: 4px 9px;
            margin: 11px 0 6px 0;
        }
        table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 8px;
        }
        th, td {
            border: 1px solid #cbd5e1;
            padding: 5px 8px;
            vertical-align: middle;
        }
        th {
            background: #f8fafc;
            color: #1e293b;
            font-weight: 700;
            text-align: left;
        }
        .verdict-box {
            background: ${verdictBg};
            border: 1.5px solid ${verdictBorder};
            border-radius: 6px;
            padding: 10px 14px;
            margin: 10px 0;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }
        .sign-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 14px;
            margin-top: 14px;
        }
        .sign-box {
            border: 1px solid #94a3b8;
            border-radius: 4px;
            padding: 8px 12px;
            height: 68px;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
        }
        .no-print-bar {
            background: #0f172a;
            color: #f8fafc;
            padding: 10px 16px;
            border-radius: 6px;
            margin-bottom: 14px;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }
        .print-btn {
            background: #0284c7;
            color: #fff;
            border: none;
            border-radius: 5px;
            padding: 7px 14px;
            font-size: 12px;
            font-weight: 700;
            cursor: pointer;
        }
        @media print {
            body { padding: 0; }
            .no-print-bar { display: none !important; }
        }
    </style>
</head>
<body>
    <div class="sheet">
        <div class="no-print-bar">
            <span>🖨️ <b>A4 공식 점검 결과서 미리보기</b> — 인쇄 창에서 [PDF로 저장] 또는 프린터를 선택하세요.</span>
            <button class="print-btn" onclick="window.print()">🖨️ 인쇄 / PDF 저장 실행</button>
        </div>

        <div class="doc-header">
            <div>
                <h1 class="doc-title">무인비행장치(드론) 출동 전 프리플라이트 점검 결과서</h1>
                <div class="doc-sub">SunBee Systems · 소방 관제 센터(GCS) 표준 비행 안전 점검 기록부</div>
            </div>
            <div class="doc-meta-right">
                <div>문서번호: <b>${docIdStr}</b></div>
                <div>점검일시: <b>${timestampStr}</b></div>
            </div>
        </div>

        <div class="section-title">1. 점검 대상 기체 및 펌웨어 기준 정보</div>
        <table>
            <tr>
                <th style="width:18%;">기체 식별 / 별칭</th>
                <td style="width:32%; font-weight:700;">${serialDisplay}</td>
                <th style="width:18%;">기체 프레임</th>
                <td style="width:32%;">${meta.frame}</td>
            </tr>
            <tr>
                <th>비행제어기(FC)</th>
                <td>${String(meta.autopilot || '').toUpperCase()} (${meta.firmware_version})</td>
                <th>기준 버전 태그</th>
                <td style="font-family:Consolas,monospace; font-weight:700;">${versionTag}</td>
            </tr>
        </table>

        <div class="verdict-box">
            <div>
                <div style="font-size:14px; font-weight:900; color:${verdictColor};">${verdictTitle}</div>
                <div style="font-size:11px; color:#334155; margin-top:2px;">${verdictSub}</div>
            </div>
            <div style="font-family:Consolas,monospace; font-size:15px; font-weight:900; color:${verdictColor};">
                ${report.passCount} / ${report.checks.length} PASS
            </div>
        </div>

        <div class="section-title">2. 8대 핵심 안전 항목 종합 진단 결과</div>
        <table>
            <thead>
                <tr>
                    <th style="text-align:center; width:72px;">판정</th>
                    <th style="width:36%;">점검 항목</th>
                    <th>상세 진단 내용 및 측정 수치</th>
                </tr>
            </thead>
            <tbody>${checkRowsHtml}</tbody>
        </table>

        <div class="section-title">3. 주요 안전 · 페일세이프 · 비행 파라미터 적용 스냅샷</div>
        <table>
            <thead>
                <tr>
                    <th>파라미터 항목</th>
                    <th style="text-align:right;">적용 설정값</th>
                </tr>
            </thead>
            <tbody>${keyParamRowsHtml}</tbody>
        </table>

        <div class="sign-grid">
            <div class="sign-box">
                <div style="font-size:11px; font-weight:700; color:#475569;">점검자 (드론 조종자)</div>
                <div style="text-align:right; font-size:11.5px; color:#1e293b;">성명: ______________________ (서명)</div>
            </div>
            <div class="sign-box">
                <div style="font-size:11px; font-weight:700; color:#475569;">확인자 (현장 지휘관 / 관제 책임자)</div>
                <div style="text-align:right; font-size:11.5px; color:#1e293b;">성명: ______________________ (서명)</div>
            </div>
        </div>
    </div>
    <script>
        window.onload = function () {
            setTimeout(function () { window.print(); }, 250);
        };
    <\/script>
</body>
</html>`;

    // 새 창으로 A4 리포트 오픈 및 자동 인쇄/PDF 저장 호출 (팝업 차단 시 숨김 iframe 폴백)
    const printWin = window.open('', '_blank', 'width=860,height=960');
    if (printWin) {
        printWin.document.open();
        printWin.document.write(reportHtml);
        printWin.document.close();
    } else {
        let iframe = document.getElementById('sv-preflight-print-iframe');
        if (!iframe) {
            iframe = document.createElement('iframe');
            iframe.id = 'sv-preflight-print-iframe';
            iframe.style.cssText = 'position:fixed; width:0; height:0; border:0; visibility:hidden;';
            document.body.appendChild(iframe);
        }
        const doc = iframe.contentWindow.document;
        doc.open();
        doc.write(reportHtml);
        doc.close();
    }
};    



// ==========================================================
// [3순위] 실기체 PX4 / ArduPilot 자동 전환 & 1클릭 안전 롤백 UI 연동
// ==========================================================
window.svExecuteOneClickSafeRollback = async function () {
    const meta = typeof svGetSelectedMeta === 'function'
        ? svGetSelectedMeta()
        : { autopilot: 'ardupilot', firmware_version: 'v4.5.0', frame: 'Quadcopter', serial_id: 'SITL_DEFAULT' };

    const msg = [
        `🛡️ [1클릭 안전 롤백]을 실행하시겠습니까?`,
        ``,
        `• 대상 기체: ${meta.serial_id} (${String(meta.autopilot || '').toUpperCase()})`,
        `• 복구 기준: 직전 안전 스냅샷 버전`,
        `• 보호 항목: 가속도계(INS/CAL_ACC), 나침반(COMPASS/CAL_MAG), 조종기(RC*) 보정값은 덮어쓰지 않고 자동 보존됩니다.`
    ].join('\n');

    if (!confirm(msg)) return;

    try {
        const res = await fetch('/api/web/setup/safe-rollback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                autopilot: meta.autopilot,
                firmware_version: meta.firmware_version,
                frame: meta.frame,
                serial_id: meta.serial_id
            })
        });
        const data = await res.json();
        if (!res.ok || data.status === 'error') {
            alert(`❌ 안전 롤백 실패: ${data.message || '서버 오류'}`);
            return;
        }

        alert(
            `✅ [1클릭 안전 롤백 완료]\n` +
            `• 복구된 버전: ${data.restored_version}\n` +
            `• 적용된 파라미터: ${data.applied_count || 0}개\n` +
            `• 보호(보존)된 센서 보정값: ${data.skipped_calib_count || 0}개`
        );

        if (typeof svLoadParameters === 'function') await svLoadParameters();
    } catch (e) {
        alert(`❌ 안전 롤백 통신 오류: ${e.message}`);
    }
};

// 기체 연결 시 PX4 / ArduPilot 자동 감지 동기화 + 상단 바 [1클릭 안전 롤백] 버튼 자동 주입
(function initPhase3AutoSwitchAndSafeRollback() {
    let lastDetectedAp = null;

    setInterval(async () => {
        // 1) 상단 버전 컨트롤 바에 [⏪ 1클릭 안전 롤백] 버튼 주입 (최초 1회)
        const preflightBtn = Array.from(document.querySelectorAll('button')).find(
            b => (b.textContent || '').includes('프리플라이트 점검')
        );
        if (preflightBtn && !document.getElementById('sv-btn-safe-rollback')) {
            const rbBtn = document.createElement('button');
            rbBtn.id = 'sv-btn-safe-rollback';
            rbBtn.type = 'button';
            rbBtn.textContent = '⏪ 1클릭 안전 롤백';
            rbBtn.title = '캘리브레이션(INS/COMPASS/RC) 보정값은 보호하고 직전 안전 버전으로 즉시 복구';
            rbBtn.style.cssText = 'background:#b45309; color:#fff; border:none; border-radius:6px; padding:6px 12px; font-size:12px; font-weight:700; cursor:pointer; margin-left:6px;';
            rbBtn.onclick = window.svExecuteOneClickSafeRollback;
            preflightBtn.parentElement.insertBefore(rbBtn, preflightBtn);
        }

        // 2) Setting 탭 활성 시 실기체 펌웨어(PX4 vs ArduPilot) 자동 전환 감지
        const setView = document.getElementById('sv-setup-view') || document.getElementById('sv-meta-autopilot');
        if (!setView) return;

        try {
            const res = await fetch('/api/web/setup/meta');
            if (!res.ok) return;
            const metaRes = await res.json();
            const cur = metaRes.current || {};
            if (cur.connected && cur.autopilot && cur.autopilot !== lastDetectedAp) {
                lastDetectedAp = cur.autopilot;
                const apSel = document.getElementById('sv-meta-autopilot');
                if (apSel && apSel.value !== cur.autopilot) {
                    apSel.value = cur.autopilot;
                    apSel.dispatchEvent(new Event('change'));
                }
            }
        } catch (_) {}
    }, 2000);
})();

window.svLaunchMeasureWizardByType = function (measureType, defaultKey) {
    if (!svOfficialMeta[defaultKey]) {
        svOfficialMeta[defaultKey] = {};
    }
    svOfficialMeta[defaultKey].measure_type = measureType;

    if (typeof window.svOpenMeasureModal === 'function') {
        window.svOpenMeasureModal(defaultKey);
    } else {
        alert('측정/보정 모달 모듈을 불러오는 중입니다. 잠시 후 다시 시도해 주세요.');
    }
};

// ==========================================================
// [업데이트] 0. 현 연결된 장치 상황 조회 + 1번 기종/보드 & 2번 스택 자동 연동
// ==========================================================
window.svRefreshConnectedDeviceInfo = async function () {
    const frameEl = document.getElementById('sv-fw-cur-frame');
    const boardEl = document.getElementById('sv-fw-cur-board');
    const verEl = document.getElementById('sv-fw-cur-version');
    if (!frameEl || !boardEl || !verEl) return;

    const setEmpty = () => {
        [frameEl, boardEl, verEl].forEach(el => {
            el.textContent = '없음';
            el.style.color = '#64748b';
        });
    };

    try {
        const res = await fetch('/api/web/setup/meta');
        if (!res.ok) {
            setEmpty();
            return;
        }
        const data = await res.json();
        const cur = data.current || {};

        if (!cur.connected) {
            setEmpty();
            return;
        }

        // 1) 0번 박스: 기종(Airframe) 표시
        const frameText = cur.frame || cur.vehicle_type || '';
        frameEl.textContent = frameText || '없음';
        frameEl.style.color = frameText ? '#34d399' : '#64748b';

        // 2) 0번 박스: 하드웨어 보드(Board) 표시
        const boardText = cur.board || cur.board_type || cur.hardware || '';
        boardEl.textContent = boardText || '없음';
        boardEl.style.color = boardText ? '#38bdf8' : '#64748b';

        // 3) 0번 박스: 설치된 펌웨어 버전 표시
        const apRaw = cur.autopilot ? String(cur.autopilot).toLowerCase() : '';
        const apName = apRaw ? apRaw.toUpperCase() : '';
        const fwVer = (cur.firmware_version && cur.firmware_version !== 'unknown') ? cur.firmware_version : '';
        const verText = fwVer ? (apName ? `${apName} ${fwVer}` : fwVer) : '';
        verEl.textContent = verText || '없음';
        verEl.style.color = verText ? '#facc15' : '#64748b';

        // 4) [자동 연동 A] 1번 기종(Airframe) 카드 자동 선택
        if (frameText) {
            const fUpper = frameText.toUpperCase();
            let mappedFrame = 'Copter';
            if (fUpper.includes('QUADPLANE') || fUpper.includes('VTOL')) mappedFrame = 'QuadPlane';
            else if (fUpper.includes('PLANE') || fUpper.includes('FIXED')) mappedFrame = 'Plane';
            else if (fUpper.includes('ROVER') || fUpper.includes('UGV')) mappedFrame = 'Rover';
            else if (fUpper.includes('HELI')) mappedFrame = 'Heli';
            else if (fUpper.includes('SUB') || fUpper.includes('ROV')) mappedFrame = 'Sub';

            const targetCard = document.querySelector(`.sv-fw-frame-card[data-frame="${mappedFrame}"]`);
            if (targetCard && svSelectedFwFrame !== mappedFrame) {
                svSelectedFwFrame = mappedFrame;
                document.querySelectorAll('.sv-fw-frame-card').forEach(card => {
                    const isTarget = card === targetCard;
                    card.style.background = isTarget ? '#0284c7' : '#0f172a';
                    card.style.borderColor = isTarget ? '#38bdf8' : '#334155';
                    card.style.color = isTarget ? '#ffffff' : '#cbd5e1';
                });
            }
        }

        // 5) [자동 연동 B] 1번 하드웨어 보드(Target Board) 드롭다운 자동 선택 (미등록 보드는 동적 추가)
        const boardSel = document.getElementById('sv-fw-board-select');
        if (boardSel && boardText && boardText !== 'SITL_Simulator') {
            let matchedOpt = Array.from(boardSel.options).find(
                opt => opt.value.toLowerCase() === boardText.toLowerCase()
            );
            if (!matchedOpt) {
                matchedOpt = document.createElement('option');
                matchedOpt.value = boardText;
                matchedOpt.textContent = `${boardText} (자동 감지됨)`;
                boardSel.appendChild(matchedOpt);
            }
            boardSel.value = matchedOpt.value;
        }

        // 6) [자동 연동 C] 2번 펌웨어 스택(ArduPilot / PX4) 드롭다운 자동 선택
        const stackSel = document.getElementById('sv-fw-stack-select');
        if (stackSel && (apRaw === 'ardupilot' || apRaw === 'px4')) {
            stackSel.value = apRaw;
        }

        // 7) 선택된 기종·보드·스택 기준으로 2번 설치할 펌웨어 버전 목록 즉시 갱신
        if (typeof svRefreshFirmwareCatalog === 'function') {
            svRefreshFirmwareCatalog();
        }
    } catch (_) {
        setEmpty();
    }
};


window.svRefreshLocalFirmwareList = async function () {
    const sel = document.getElementById('sv-fw-local-select');
    if (!sel) return;
    try {
        const res = await fetch('/api/web/setup/firmware/local-files');
        if (!res.ok) return;
        const data = await res.json();
        const files = data.files || [];
        sel.innerHTML = `<option value="">📁 다운로드 폴더(${files.length}개 파일)에서 바로 선택...</option>` +
            files.map(f => `<option value="${f.filename}">📄 ${f.filename} (${f.size_kb} KB)</option>`).join('');
    } catch (_) {}
    svUpdateFlashButtonState();
};

// ==========================================================
// [신규] 선택된 펌웨어 파일 유무에 따른 Flash 버튼 활성/비활성 동기화
// ==========================================================
window.svUpdateFlashButtonState = function () {
    const flashBtn = document.getElementById('sv-fw-flash-btn');
    if (!flashBtn) return;

    const customFile = document.getElementById('sv-fw-custom-file')?.files?.[0];
    const localFile = document.getElementById('sv-fw-local-select')?.value || '';
    const hasFile = Boolean(customFile || localFile);

    if (hasFile) {
        flashBtn.disabled = false;
        flashBtn.style.background = '#0284c7';
        flashBtn.style.color = '#ffffff';
        flashBtn.style.border = 'none';
        flashBtn.style.cursor = 'pointer';
        flashBtn.style.opacity = '1';
        flashBtn.title = '선택된 펌웨어 파일을 비행제어기에 설치합니다';
    } else {
        flashBtn.disabled = true;
        flashBtn.style.background = '#1e293b';
        flashBtn.style.color = '#64748b';
        flashBtn.style.border = '1px solid #334155';
        flashBtn.style.cursor = 'not-allowed';
        flashBtn.style.opacity = '0.65';
        flashBtn.title = '먼저 다운로드 폴더 또는 로컬에서 펌웨어 파일을 선택하세요';
    }
};

// 직접 찾기(<input type="file">) 선택 시
window.svOnSelectCustomFwFile = function (inputEl) {
    const file = inputEl.files?.[0];
    const localSel = document.getElementById('sv-fw-local-select');
    if (file && localSel) {
        localSel.value = ''; // 드롭다운 선택 해제
    }
    if (file && typeof svAppendFwLog === 'function') {
        svAppendFwLog(`직접 로컬 펌웨어 파일 선택됨: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`, '#38bdf8');
    }
    svUpdateFlashButtonState();
};

// 다운로드 폴더 드롭다운 선택 시
window.svOnSelectCachedFwFile = function (selEl) {
    const customInput = document.getElementById('sv-fw-custom-file');
    if (selEl.value && customInput) {
        customInput.value = ''; // 직접 업로드 input 초기화
    }
    if (selEl.value && typeof svAppendFwLog === 'function') {
        svAppendFwLog(`다운로드 폴더 파일 선택됨: ${selEl.value}`, '#38bdf8');
    }
    svUpdateFlashButtonState();
};

// ==========================================================
// [신규] 플래싱 완료 후 상단 연결 바 & 펌웨어 탭 COM 포트 자동 갱신
// ==========================================================
window.svAutoRefreshPortsAfterFlash = async function () {
    const rescanOnce = async (attempt) => {
        try {
            // 1) 기존 상단 연결 바의 포트 새로고침 함수가 있으면 우선 호출
            if (typeof window.refreshSerialPorts === 'function') {
                await window.refreshSerialPorts();
            } else if (typeof window.scanPorts === 'function') {
                await window.scanPorts();
            }

            // 2) 펌웨어 탭 포트 목록 갱신
            if (typeof window.svScanBootloaderPorts === 'function') {
                await window.svScanBootloaderPorts();
            }

            // 3) /api/web/connection/ports 직접 조회 후 상단 연결 드롭다운 동기화 및 FC 포트 자동 선택
            const res = await fetch('/api/web/connection/ports');
            if (!res.ok) return false;
            const data = await res.json();
            const ports = data.ports || [];

            // 상단 연결 바의 select 엘리먼트 탐색 (프로젝트 내 주요 ID 후보 대응)
            const topPortSel =
                document.getElementById('conn-port-select') ||
                document.getElementById('serial-port-select') ||
                document.getElementById('port-select') ||
                document.getElementById('sv-top-port-select');

            if (topPortSel && ports.length > 0) {
                topPortSel.innerHTML = ports
                    .map(p => `<option value="${p.device}">${p.description}</option>`)
                    .join('');

                // 새로 인식된 비행제어기(Cube / Pixhawk / ArduPilot / PX4) 포트 자동 선택
                const fcPort = ports.find(p => {
                    const desc = String(p.description || '').toUpperCase();
                    return (
                        desc.includes('CUBE') ||
                        desc.includes('PROFI') ||
                        desc.includes('PIXHAWK') ||
                        desc.includes('ARDUPILOT') ||
                        desc.includes('PX4') ||
                        desc.includes('MATEK')
                    );
                });

                if (fcPort) {
                    topPortSel.value = fcPort.device;
                    svAppendFwLog(
                        `🔌 새 FC 포트 자동 감지 및 상단 선택 완료: ${fcPort.description} → 우측 상단 [기체 연결]을 누르세요.`,
                        '#38bdf8'
                    );
                    return true;
                }
            }
        } catch (_) {}
        return false;
    };

    svAppendFwLog('⏳ FC 재부팅 및 새 COM 포트 인식 대기 중 (약 3초)...', '#94a3b8');

    // FC USB 재열거(Enumeration) 시간(2.5초) 대기 후 1차 스캔
    setTimeout(async () => {
        const found = await rescanOnce(1);
        // 아직 OS 드라이버 로딩 중이면 2.5초 후 1회 추가 스캔
        if (!found) {
            setTimeout(() => rescanOnce(2), 2500);
        }
    }, 2500);
};

// ==========================================================
// [복구] Setup 좌측 사이드바 메뉴 전환 (setup.html 실제 ID 100% 매칭)
// ==========================================================
window.svSwitchLeftMenu = function (menuKey, clickedBtn) {
    // 구형/신규 호출 키 정규화
    const keyAlias = {
        firmware: 'firmware',
        calib: 'calib',
        calibration: 'calib',
        params: 'params',
        sim: 'sim',
        simulator: 'sim'
    };
    const target = keyAlias[menuKey] || 'params';

    const menuConfig = {
        firmware: { btnId: 'sv-menu-firmware', secId: 'sv-section-firmware', display: 'block' },
        calib:    { btnId: 'sv-menu-calib',    secId: 'sv-section-calibration', display: 'block' },
        params:   { btnId: 'sv-menu-params',   secId: 'sv-section-params',   display: 'flex' },
        sim:      { btnId: 'sv-menu-sim',      secId: 'sv-section-sim',      display: 'flex' }
    };

    // 1) 좌측 버튼 active 클래스 및 인라인 스타일 초기화 후 선택 버튼 강조
    document.querySelectorAll('.sv-menu-btn').forEach(btn => {
        btn.classList.remove('active');
        btn.style.background = '';
        btn.style.color = '';
        btn.style.borderColor = '';
    });

    const activeCfg = menuConfig[target];
    const activeBtn = clickedBtn || document.getElementById(activeCfg.btnId);
    if (activeBtn) {
        activeBtn.classList.add('active');
        activeBtn.style.background = '#1e293b';
        activeBtn.style.color = '#38bdf8';
    }

    // 2) 우측 4개 섹션 display 전환 (풀 파라미터·시뮬레이터는 flex 레이아웃 유지)
    Object.entries(menuConfig).forEach(([k, cfg]) => {
        const secEl = document.getElementById(cfg.secId);
        if (secEl) {
            secEl.style.display = (k === target) ? cfg.display : 'none';
        }
    });

    // 3) 선택한 메뉴별 초기 데이터 로드
    if (target === 'firmware') {
        if (typeof window.svRefreshConnectedDeviceInfo === 'function') window.svRefreshConnectedDeviceInfo();
        if (typeof window.svScanBootloaderPorts === 'function') window.svScanBootloaderPorts();
        if (typeof window.svRefreshLocalFirmwareList === 'function') window.svRefreshLocalFirmwareList();
    } else if (target === 'params') {
        if (!svLoadedOnce && typeof window.svFetchParams === 'function') {
            window.svFetchParams();
            svLoadedOnce = true;
        }
    } else if (target === 'sim') {
        if (typeof window.initSetup3DSimulator === 'function') {
            window.initSetup3DSimulator();
        }
    }
};