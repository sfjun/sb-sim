// =========================================================================
// sitl_3d_bridge.js - VWorld 3D 지도 <-> 내장 가상 SITL(Setting 파라미터 연동) 브릿지
// 기존 map_3d.js 코드를 전혀 수정하지 않고 독립적으로 3D 기체·궤적·지오펜스를 렌더링합니다.
// =========================================================================

(function () {
    let sitlPollTimer = null;
    let sitlDroneEntity = null;
    let sitlTrailEntity = null;
    let sitlFenceEntity = null;
    let sitlRtlGuideEntity = null;
    let sitlTrailPositions = [];
    let sitlAutoFollow = true;
    let sitlActiveTab = 'flight'; // 'flight' | 'safety'

    const SITL_INLINE_KEYS = [
        'WPNAV_SPEED', 'WPNAV_SPEED_UP', 'WPNAV_SPEED_DN', 'WPNAV_RADIUS', 'RTL_ALT', 'BATT_LOW_VOLT',
        'FENCE_ENABLE', 'FENCE_ALT_MAX', 'FENCE_RADIUS', 'BATT_CRT_VOLT', 'LAND_SPEED', 'RTL_ALT_FINAL'
    ];

    // // 1. 관제 화면 우측 상단에 내장 3D SITL 전용 컨트롤 패널 자동 삽입 (2탭 구조)
    // // 1. 관제 화면 우측 상단에 내장 3D SITL 전용 컨트롤 패널 자동 삽입 (2탭 구조)
    // function injectSitlControlPanel() {
    //     if (document.getElementById('sv-3d-sitl-panel')) return;

    //     const mapContainer = document.getElementById('vmap') || document.body;
    //     if (mapContainer !== document.body && getComputedStyle(mapContainer).position === 'static') {
    //         mapContainer.style.position = 'relative';
    //     }

    //     const panel = document.createElement('div');
    //     panel.id = 'sv-3d-sitl-panel';
    //     panel.style.cssText = [
    //         'position:absolute', 'right:16px', 'top:48px', 'z-index:1005',
    //         'width:325px', 'background:rgba(15, 23, 42, 0.93)',
    //         'backdrop-filter:blur(6px)',
    //         'border:1px solid rgba(56, 189, 248, 0.75)', 'border-radius:8px',
    //         'padding:10px 12px', 'color:#f1f5f9',
    //         'box-shadow:0 8px 24px rgba(0,0,0,0.65)',
    //         'font-family:"Malgun Gothic", sans-serif', 'font-size:11.5px',
    //         'transition:transform 0.28s ease'
    //     ].join(';');

    //     panel.innerHTML = `
    //         <!-- 우측 SITL 패널 서랍식 열기/닫기 손잡이 버튼 -->
    //         <button type="button" id="sitl-panel-drawer-handle" onclick="window.sitl3dToggleRightPanel()" title="3D SITL 패널 접기/펼치기"
    //                 style="position:absolute; left:-22px; top:50%; transform:translateY(-50%); width:22px; height:56px; background:rgba(15,23,42,0.95); color:#38bdf8; border:1px solid rgba(56,189,248,0.75); border-right:none; border-radius:8px 0 0 8px; cursor:pointer; font-size:11px; font-weight:900; display:flex; align-items:center; justify-content:center; box-shadow:-4px 0 12px rgba(0,0,0,0.5); padding:0; margin:0;">
    //             ▶
    //         </button>
    //         <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid rgba(51,65,85,0.8); padding-bottom:6px; margin-bottom:7px;">
    //             <span style="font-weight:800; color:#38bdf8; font-size:12px;">🌐 3D SITL 파라미터 튜닝 & 비행</span>
    //             <span id="sitl-3d-badge" style="font-size:10.5px; color:#94a3b8; font-weight:700;">⚪ 대기</span>
    //         </div>

    //         <!-- 선택 경로 한 줄 스위처 (방안 B <-> 방안 A 즉시 전환, 실행은 우측 [3D 자율비행 실행]과 연동) -->
    //         <div style="display:flex; justify-content:space-between; align-items:center; background:rgba(15,23,42,0.95); border:1px solid #334155; border-radius:5px; padding:4px 7px; margin-bottom:7px; font-size:10.5px; gap:4px;">
    //             <span style="color:#94a3b8; font-weight:700; white-space:nowrap;">🧭 선택경로</span>
    //             <div style="display:flex; gap:4px; flex:1; justify-content:flex-end;">
    //                 <button type="button" id="sitl-route-btn-B" onclick="window.sitl3dSelectOptRoute('PLAN_B')"
    //                         style="background:#059669; color:#fff; border:1px solid #34d399; border-radius:4px; padding:3px 7px; font-size:10px; font-weight:700; cursor:pointer; white-space:nowrap;">
    //                     🛡️ 방안 B (150m)
    //                 </button>
    //                 <button type="button" id="sitl-route-btn-A" onclick="window.sitl3dSelectOptRoute('PLAN_A')"
    //                         style="background:#1e293b; color:#94a3b8; border:1px solid #334155; border-radius:4px; padding:3px 7px; font-size:10px; font-weight:700; cursor:pointer; white-space:nowrap;">
    //                     🚀 방안 A (고고도)
    //                 </button>
    //             </div>
    //         </div>

    //         <!-- 실시간 텔레메트리 요약 바 (4칸 고정 그리드) -->
    //         <div style="background:rgba(2,6,23,0.9); border:1px solid #1e293b; border-radius:5px; padding:6px 6px; margin-bottom:7px; font-family:Consolas,monospace; display:grid; grid-template-columns:0.9fr 0.95fr 1.35fr 0.8fr; gap:4px; text-align:center;">
    //             <div style="background:#0f172a; border-radius:4px; padding:3px 3px;">
    //                 <div style="font-size:9px; color:#94a3b8; margin-bottom:2px;">비행 모드</div>
    //                 <div id="sitl-m-mode" style="font-size:10.5px; font-weight:800; color:#facc15; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">STANDBY</div>
    //             </div>
    //             <div style="background:#0f172a; border-radius:4px; padding:3px 3px;">
    //                 <div style="font-size:9px; color:#94a3b8; margin-bottom:2px;">현재 속도</div>
    //                 <div id="sitl-m-speed" style="font-size:10.5px; font-weight:800; color:#00ffcc; white-space:nowrap;">0.0 m/s</div>
    //             </div>
    //             <div style="background:#0f172a; border-radius:4px; padding:3px 3px;">
    //                 <div style="font-size:9px; color:#94a3b8; margin-bottom:2px;">고도 (해발/상대)</div>
    //                 <div id="sitl-m-alt" style="font-size:10.5px; font-weight:800; color:#34d399; white-space:nowrap;">0.0m (+0.0m)</div>
    //             </div>
    //             <div style="background:#0f172a; border-radius:4px; padding:3px 3px;">
    //                 <div style="font-size:9px; color:#94a3b8; margin-bottom:2px;">배터리</div>
    //                 <div id="sitl-m-volt" style="font-size:10.5px; font-weight:800; color:#38bdf8; white-space:nowrap;">16.8V</div>
    //             </div>
    //         </div>



    //         <div style="background:rgba(2,6,23,0.78); border:1px solid #334155; border-radius:6px; padding:7px 8px; margin-bottom:7px;">
    //             <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px; gap:4px;">
    //                 <div style="display:flex; gap:4px;">
    //                     <button type="button" id="sitl-tab-btn-flight" onclick="window.sitl3dSwitchTab('flight')"
    //                             style="background:#0284c7; color:#fff; border:1px solid #38bdf8; border-radius:4px; padding:3px 7px; font-size:10.5px; font-weight:700; cursor:pointer;">
    //                         🚀 비행·속도
    //                     </button>
    //                     <button type="button" id="sitl-tab-btn-safety" onclick="window.sitl3dSwitchTab('safety')"
    //                             style="background:#1e293b; color:#94a3b8; border:1px solid #334155; border-radius:4px; padding:3px 7px; font-size:10.5px; font-weight:700; cursor:pointer;">
    //                         🛡️ 안전·지오펜스
    //                     </button>
    //                 </div>
    //                 <button type="button" onclick="window.sitl3dApplyInlineParams()"
    //                         style="background:#2563eb; color:#fff; border:none; border-radius:4px; padding:3px 9px; font-size:10.5px; font-weight:700; cursor:pointer;">
    //                     💾 적용
    //                 </button>
    //             </div>

    //             <!-- TAB 1: 기존 6대 비행·속도 파라미터 -->
    //             <div id="sitl-tab-pane-flight" style="display:grid; grid-template-columns:1fr 1fr; gap:5px; font-size:10.5px;">
    //                 <label style="display:flex; justify-content:space-between; align-items:center; background:#0f172a; padding:3px 6px; border-radius:4px; border:1px solid #1e293b;">
    //                     <span title="WPNAV_SPEED (cm/s)">순항속도</span>
    //                     <input id="sitl-p-WPNAV_SPEED" type="number" step="100" value="500" style="width:54px; background:#020617; color:#38bdf8; border:1px solid #334155; border-radius:3px; text-align:right; font-family:Consolas,monospace; font-size:11px; padding:1px 3px;">
    //                 </label>
    //                 <label style="display:flex; justify-content:space-between; align-items:center; background:#0f172a; padding:3px 6px; border-radius:4px; border:1px solid #1e293b;">
    //                     <span title="WPNAV_SPEED_UP (cm/s)">상승속도</span>
    //                     <input id="sitl-p-WPNAV_SPEED_UP" type="number" step="50" value="250" style="width:54px; background:#020617; color:#38bdf8; border:1px solid #334155; border-radius:3px; text-align:right; font-family:Consolas,monospace; font-size:11px; padding:1px 3px;">
    //                 </label>
    //                 <label style="display:flex; justify-content:space-between; align-items:center; background:#0f172a; padding:3px 6px; border-radius:4px; border:1px solid #1e293b;">
    //                     <span title="WPNAV_SPEED_DN (cm/s)">하강속도</span>
    //                     <input id="sitl-p-WPNAV_SPEED_DN" type="number" step="50" value="150" style="width:54px; background:#020617; color:#38bdf8; border:1px solid #334155; border-radius:3px; text-align:right; font-family:Consolas,monospace; font-size:11px; padding:1px 3px;">
    //                 </label>
    //                 <label style="display:flex; justify-content:space-between; align-items:center; background:#0f172a; padding:3px 6px; border-radius:4px; border:1px solid #1e293b;">
    //                     <span title="WPNAV_RADIUS (cm)">선회반경</span>
    //                     <input id="sitl-p-WPNAV_RADIUS" type="number" step="100" value="200" style="width:54px; background:#020617; color:#38bdf8; border:1px solid #334155; border-radius:3px; text-align:right; font-family:Consolas,monospace; font-size:11px; padding:1px 3px;">
    //                 </label>
    //                 <label style="display:flex; justify-content:space-between; align-items:center; background:#0f172a; padding:3px 6px; border-radius:4px; border:1px solid #1e293b;">
    //                     <span title="RTL_ALT (cm)">귀환고도</span>
    //                     <input id="sitl-p-RTL_ALT" type="number" step="500" value="1500" style="width:54px; background:#020617; color:#facc15; border:1px solid #334155; border-radius:3px; text-align:right; font-family:Consolas,monospace; font-size:11px; padding:1px 3px;">
    //                 </label>
    //                 <label style="display:flex; justify-content:space-between; align-items:center; background:#0f172a; padding:3px 6px; border-radius:4px; border:1px solid #1e293b;">
    //                     <span title="BATT_LOW_VOLT (V)">저전압(V)</span>
    //                     <input id="sitl-p-BATT_LOW_VOLT" type="number" step="0.2" value="14.2" style="width:54px; background:#020617; color:#f87171; border:1px solid #334155; border-radius:3px; text-align:right; font-family:Consolas,monospace; font-size:11px; padding:1px 3px;">
    //                 </label>
    //             </div>

    //             <!-- TAB 2: 신규 6대 안전·지오펜스·착륙 파라미터 -->
    //             <!-- TAB 2: 신규 6대 안전·지오펜스·착륙 파라미터 -->
    //             <div id="sitl-tab-pane-safety" style="display:none; grid-template-columns:1fr 1fr; gap:5px; font-size:10.5px;">
    //                 <label style="display:flex; justify-content:space-between; align-items:center; background:#0f172a; padding:3px 6px; border-radius:4px; border:1px solid #1e293b;">
    //                     <span title="FENCE_ENABLE (0:끔, 1:켬)">펜스활성</span>
    //                     <select id="sitl-p-FENCE_ENABLE" style="width:62px; background:#020617; color:#34d399; border:1px solid #334155; border-radius:3px; font-family:Consolas,monospace; font-size:11px; padding:1px 2px;">
    //                         <option value="1" selected>1 (ON)</option>
    //                         <option value="0">0 (OFF)</option>
    //                     </select>
    //                 </label>
    //                 <label style="display:flex; justify-content:space-between; align-items:center; background:#0f172a; padding:3px 6px; border-radius:4px; border:1px solid #1e293b;">
    //                     <span title="FENCE_ALT_MAX (m)">최대고도</span>
    //                     <input id="sitl-p-FENCE_ALT_MAX" type="number" step="10" value="150" style="width:54px; background:#020617; color:#f87171; border:1px solid #334155; border-radius:3px; text-align:right; font-family:Consolas,monospace; font-size:11px; padding:1px 3px;">
    //                 </label>
    //                 <label style="display:flex; justify-content:space-between; align-items:center; background:#0f172a; padding:3px 6px; border-radius:4px; border:1px solid #1e293b;">
    //                     <span title="FENCE_RADIUS (m)">최대반경</span>
    //                     <input id="sitl-p-FENCE_RADIUS" type="number" step="50" value="300" style="width:54px; background:#020617; color:#f87171; border:1px solid #334155; border-radius:3px; text-align:right; font-family:Consolas,monospace; font-size:11px; padding:1px 3px;">
    //                 </label>
    //                 <label style="display:flex; justify-content:space-between; align-items:center; background:#0f172a; padding:3px 6px; border-radius:4px; border:1px solid #1e293b;">
    //                     <span title="BATT_CRT_VOLT (V)">긴급전압</span>
    //                     <input id="sitl-p-BATT_CRT_VOLT" type="number" step="0.2" value="13.5" style="width:54px; background:#020617; color:#ef4444; border:1px solid #334155; border-radius:3px; text-align:right; font-family:Consolas,monospace; font-size:11px; padding:1px 3px;">
    //                 </label>
    //                 <label style="display:flex; justify-content:space-between; align-items:center; background:#0f172a; padding:3px 6px; border-radius:4px; border:1px solid #1e293b;">
    //                     <span title="LAND_SPEED (cm/s)">접지속도</span>
    //                     <input id="sitl-p-LAND_SPEED" type="number" step="10" value="50" style="width:54px; background:#020617; color:#38bdf8; border:1px solid #334155; border-radius:3px; text-align:right; font-family:Consolas,monospace; font-size:11px; padding:1px 3px;">
    //                 </label>
    //                 <label style="display:flex; justify-content:space-between; align-items:center; background:#0f172a; padding:3px 6px; border-radius:4px; border:1px solid #1e293b;">
    //                     <span title="RTL_ALT_FINAL (cm)">귀환대기</span>
    //                     <input id="sitl-p-RTL_ALT_FINAL" type="number" step="100" value="0" style="width:54px; background:#020617; color:#facc15; border:1px solid #334155; border-radius:3px; text-align:right; font-family:Consolas,monospace; font-size:11px; padding:1px 3px;">
    //                 </label>
    //                 <button type="button" onclick="window.sitl3dSendCmd('DRAIN_BATT')"
    //                         style="grid-column:span 2; background:#7f1d1d; color:#fecaca; border:1px solid #ef4444; border-radius:4px; padding:4px 6px; font-size:10.5px; font-weight:700; cursor:pointer; margin-top:2px;">
    //                     ⚡ 배터리 급방전 시뮬레이션 (저전압 페일세이프 테스트)
    //                 </button>
    //             </div>
    //         </div>

    //         <div style="display:grid; grid-template-columns:1fr 1fr; gap:5px; margin-bottom:5px;">
    //             <button type="button" onclick="window.sitl3dConnectAndSync()" style="background:#0284c7; color:#fff; border:none; border-radius:4px; padding:5px 6px; font-size:11px; font-weight:700; cursor:pointer;">🔌 SITL 연결·동기화</button>
    //             <button type="button" onclick="window.sitl3dRunIntegratedFlight()" style="background:#059669; color:#fff; border:none; border-radius:4px; padding:5px 6px; font-size:11px; font-weight:700; cursor:pointer;">🚀 3D 자율비행 실행</button>
    //         </div>

    //         <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:4px;">
    //             <button type="button" onclick="window.sitl3dSendCmd('RTL')" style="background:#1e293b; color:#facc15; border:1px solid #334155; border-radius:4px; padding:4px 2px; font-size:10.5px; font-weight:700; cursor:pointer;">🏠 RTL 귀환</button>
    //             <button type="button" onclick="window.sitl3dSendCmd('LAND')" style="background:#1e293b; color:#f87171; border:1px solid #334155; border-radius:4px; padding:4px 2px; font-size:10.5px; font-weight:700; cursor:pointer;">🛬 즉시 착륙</button>
    //             <button type="button" onclick="window.sitl3dStopIntegratedFlight()" style="background:#1e293b; color:#94a3b8; border:1px solid #334155; border-radius:4px; padding:4px 2px; font-size:10.5px; cursor:pointer;">⏹ 초기화</button>
    //         </div>
    //     `;
    //     mapContainer.appendChild(panel);
    // }

    window.isSitlRightPanelCollapsed = false;

    window.sitl3dToggleRightPanel = function () {
        const panel = document.getElementById('sv-3d-sitl-panel');
        const handle = document.getElementById('sitl-panel-drawer-handle');
        if (!panel) return;

        window.isSitlRightPanelCollapsed = !window.isSitlRightPanelCollapsed;
        if (window.isSitlRightPanelCollapsed) {
            const w = panel.offsetWidth || 325;
            panel.style.transform = `translateX(${w + 16}px)`;
            if (handle) handle.textContent = '◀';
        } else {
            panel.style.transform = 'translateX(0px)';
            if (handle) handle.textContent = '▶';
        }
    };

    // 탭 전환 핸들러 ('flight' <-> 'safety')
    window.sitl3dSwitchTab = function (tabName) {
        sitlActiveTab = tabName;
        const flightPane = document.getElementById('sitl-tab-pane-flight');
        const safetyPane = document.getElementById('sitl-tab-pane-safety');
        const flightBtn = document.getElementById('sitl-tab-btn-flight');
        const safetyBtn = document.getElementById('sitl-tab-btn-safety');

        if (!flightPane || !safetyPane) return;

        if (tabName === 'flight') {
            flightPane.style.display = 'grid';
            safetyPane.style.display = 'none';
            if (flightBtn) { flightBtn.style.background = '#0284c7'; flightBtn.style.color = '#fff'; flightBtn.style.borderColor = '#38bdf8'; }
            if (safetyBtn) { safetyBtn.style.background = '#1e293b'; safetyBtn.style.color = '#94a3b8'; safetyBtn.style.borderColor = '#334155'; }
        } else {
            flightPane.style.display = 'none';
            safetyPane.style.display = 'grid';
            if (safetyBtn) { safetyBtn.style.background = '#b45309'; safetyBtn.style.color = '#fff'; safetyBtn.style.borderColor = '#f59e0b'; }
            if (flightBtn) { flightBtn.style.background = '#1e293b'; flightBtn.style.color = '#94a3b8'; flightBtn.style.borderColor = '#334155'; }
        }
    };

    window.sitl3dSyncRouteSelector = function (mode) {
        const btnB = document.getElementById('sitl-route-btn-B');
        const btnA = document.getElementById('sitl-route-btn-A');
        if (!btnB || !btnA) return;
        if (mode === 'PLAN_A') {
            btnA.style.background = '#b45309'; btnA.style.color = '#fff'; btnA.style.borderColor = '#f59e0b';
            btnB.style.background = '#1e293b'; btnB.style.color = '#94a3b8'; btnB.style.borderColor = '#334155';
        } else {
            btnB.style.background = '#059669'; btnB.style.color = '#fff'; btnB.style.borderColor = '#34d399';
            btnA.style.background = '#1e293b'; btnA.style.color = '#94a3b8'; btnA.style.borderColor = '#334155';
        }
    };

    window.sitl3dSelectOptRoute = function (mode) {
        window.sitl3dSyncRouteSelector(mode);
        if (typeof window.runGcsRouteOptimization === 'function') {
            window.runGcsRouteOptimization(mode);
            const modal = document.getElementById('gcs_route_opt_choice_modal');
            if (modal) modal.remove();
        }
    };




    // 백엔드 파라미터 값을 우측 패널 12개 입력창에 채우기
    window.sitl3dSyncInputsFromParams = async function () {
        try {
            const res = await fetch('/api/web/setup/parameters');
            if (!res.ok) return;
            const data = await res.json();
            const pMap = data.parameters || {};
            SITL_INLINE_KEYS.forEach(k => {
                const el = document.getElementById(`sitl-p-${k}`);
                if (el && pMap[k] !== undefined) {
                    el.value = pMap[k];
                }
            });
        } catch (_) { }
    };

    // 우측 패널에서 수정한 12개 파라미터를 백엔드 및 Setting 탭에 즉시 [적용]
    window.sitl3dApplyInlineParams = async function () {
        let appliedCount = 0;
        for (const k of SITL_INLINE_KEYS) {
            const el = document.getElementById(`sitl-p-${k}`);
            if (!el) continue;
            const val = parseFloat(el.value);
            if (isNaN(val)) continue;

            const res = await fetch('/api/web/setup/parameters', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ param_id: k, value: val, is_int: false })
            });
            if (res.ok) {
                appliedCount++;
                if (window.svParams) window.svParams[k] = val;
            }
        }
        if (typeof window.svRenderIntegratedTree === 'function') {
            window.svRenderIntegratedTree();
        }
        const badge = document.getElementById('sitl-3d-badge');
        if (badge) {
            badge.textContent = `✅ ${appliedCount}개 파라미터 적용됨`;
            badge.style.color = '#34d399';
        }
    };

    function getActive3dWaypoints() {
        if (window.GcsApp && window.GcsApp.state && Array.isArray(window.GcsApp.state.waypointList) && window.GcsApp.state.waypointList.length > 0) {
            return window.GcsApp.state.waypointList;
        }
        if (Array.isArray(window.waypointList) && window.waypointList.length > 0) {
            return window.waypointList;
        }
        return [];
    }

    // 2. 내장 3D SITL 연결 + 현재 VWorld 지도의 웨이포인트(waypointList) 자동 업로드
    window.sitl3dConnectAndSync = async function () {
        try {
            const connRes = await fetch('/api/web/connection/connect', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ port: 'virtual:3d-sitl', baud: 115200 })
            });
            if (!connRes.ok) throw new Error(`연결 API 오류 (${connRes.status})`);

            if (typeof window.svRefreshPorts === 'function') {
                await window.svRefreshPorts();
                const portSel = document.getElementById('sv-port-select');
                if (portSel) portSel.value = 'virtual:3d-sitl';
            }
            if (typeof window.svFetchParams === 'function') {
                await window.svFetchParams();
            }

            const wpList = getActive3dWaypoints();
            if (wpList.length === 0) {
                alert('⚠️ 3D 지도에서 출발지(Home)와 목적지(Destination)를 먼저 우클릭으로 등록해 주세요.');
            } else {
                const upRes = await fetch('/api/web/sitl/upload-mission', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ waypoints: wpList })
                });
                if (!upRes.ok) throw new Error(`경로 업로드 오류 (${upRes.status})`);
            }

            sitlTrailPositions = [];
            startSitl3dLoop();
        } catch (e) {
            console.error('SITL 연결/동기화 실패:', e);
            alert('❌ SITL 연결/동기화 실패: ' + e.message);
        }
        await window.sitl3dSyncInputsFromParams();
    };

    // 3. SITL 제어 명령 전송 (백엔드 전송 + 3D 뷰어 비행 드론 즉시 반응 연동)
    window.sitl3dSendCmd = async function (cmd) {
        try {
            if (cmd === 'MISSION_START') {
                const wpList = getActive3dWaypoints();
                if (wpList.length < 2) {
                    alert('⚠️ 출발지(Home)와 목적지(Destination) 최소 2개 지점을 먼저 설정해 주세요.');
                    return;
                }
                await fetch('/api/web/sitl/upload-mission', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ waypoints: wpList })
                });
            }

            // [추가] 수동 [RTL 귀환] 또는 [즉시 착륙] 버튼 클릭 시 3D 화면 드론 즉시 제어
            if ((cmd === 'RTL' || cmd === 'LAND') && typeof ws3d !== 'undefined' && ws3d && ws3d.viewer) {
                const viewer = ws3d.viewer;
                const simDrone = window.gcsSimulatedDroneEntity;

                if (simDrone && viewer.clock && viewer.clock.shouldAnimate) {
                    const simCart = simDrone.position.getValue(viewer.clock.currentTime);
                    if (simCart) {
                        const simGeo = Cesium.Cartographic.fromCartesian(simCart);
                        const curLat = Cesium.Math.toDegrees(simGeo.latitude);
                        const curLon = Cesium.Math.toDegrees(simGeo.longitude);
                        const curAmsl = simGeo.height;

                        window._sitlFenceBreached = true; // 중복 트리거 방지

                        if (cmd === 'RTL') {
                            const origList = window._sitlSavedOriginalWaypoints || getActive3dWaypoints();
                            const homeNode = origList.find(n => n && String(n.id).toLowerCase() === 'home') || origList[0] || {};
                            const hLat = Number(homeNode.lat || curLat);
                            const hLon = Number(homeNode.lon || curLon);
                            const hAlt = Number(homeNode.roofBase || homeNode.base_height_m || 50);

                            if (typeof window.sitl3dTriggerNativeMap3dRtl === 'function') {
                                window.sitl3dTriggerNativeMap3dRtl(curLat, curLon, curAmsl, hLat, hLon, hAlt, '수동 RTL 명령');
                            }
                        } else if (cmd === 'LAND') {
                            // 현재 위치 바로 아래 지형/건물 고도로 수직 즉시 착륙
                            const groundH = viewer.scene.globe ? (viewer.scene.globe.getHeight(simGeo) || 50) : 50;
                            const landTargetAmsl = Math.max(5, Math.round(groundH));

                            if (typeof window.sitl3dTriggerNativeMap3dRtl === 'function') {
                                window.sitl3dTriggerNativeMap3dRtl(curLat, curLon, curAmsl, curLat, curLon, landTargetAmsl, '즉시 수직 착륙');
                            }
                            const badge = document.getElementById('sitl-3d-badge');
                            const modeEl = document.getElementById('sitl-m-mode');
                            if (badge) { badge.textContent = '🛬 즉시 수직 착륙 중'; badge.style.color = '#f87171'; }
                            if (modeEl) { modeEl.textContent = 'LAND (즉시착륙)'; modeEl.style.color = '#f87171'; }
                        }
                    }
                }
            }

            const ws = window.droneSocket || window.wsDrone;
            if (ws && ws.readyState === WebSocket.OPEN) {
                ws.send(cmd);
            } else {
                const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
                const tmpWs = new WebSocket(`${proto}//${window.location.host}/ws/drone`);
                tmpWs.onopen = () => {
                    tmpWs.send(cmd);
                    setTimeout(() => tmpWs.close(), 300);
                };
            }
        } catch (e) {
            console.error('SITL 명령 전송 실패:', e);
        }
    };

    // 4. VWorld 3D(CesiumJS) 뷰어에 실시간 3D 기체 · 궤적 · 지오펜스 · RTL 예상 복귀선 갱신
    function updateCesiumSitlVisuals(t) {
        if (typeof ws3d === 'undefined' || !ws3d || !ws3d.viewer || typeof Cesium === 'undefined') return;
        const viewer = ws3d.viewer;

        const lat = Number(t.lat);
        const lon = Number(t.lon);
        const amslAlt = Number(t.amsl_alt);
        const relAlt = Number(t.rel_alt || 0);
        const headingDeg = Number(t.heading || 0);

        if (!lat || !lon || isNaN(amslAlt)) return;

        const posCartesian = Cesium.Cartesian3.fromDegrees(lon, lat, amslAlt);
        const hpr = new Cesium.HeadingPitchRoll(Cesium.Math.toRadians(headingDeg), 0.0, 0.0);
        const orientation = Cesium.Transforms.headingPitchRollQuaternion(posCartesian, hpr);
        const isEmergencyMode = (t.flight_mode === 'RTL' || t.flight_mode === 'LAND');

        const _dSpec = (typeof window.getUnifiedDroneModelScaleSpec === 'function')
            ? window.getUnifiedDroneModelScaleSpec()
            : { scale: 0.24, minimumPixelSize: 57, maximumScale: 72 };

        // 1) 3D 드론 엔티티 업데이트
        if (!sitlDroneEntity || !viewer.entities.contains(sitlDroneEntity)) {
            sitlDroneEntity = viewer.entities.add({
                id: 'GCS_VIRTUAL_3D_SITL_DRONE',
                position: posCartesian,
                orientation: orientation,
                model: {
                    uri: '/static/assets/drone.glb',
                    scale: _dSpec.scale,
                    minimumPixelSize: _dSpec.minimumPixelSize,
                    maximumScale: _dSpec.maximumScale
                },
                point: {
                    pixelSize: 12,
                    color: Cesium.Color.YELLOW,
                    outlineColor: Cesium.Color.BLACK,
                    outlineWidth: 2,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                },
                label: {
                    text: `🌐 SITL [${t.flight_mode}] +${relAlt.toFixed(1)}m`,
                    font: 'bold 14px "Malgun Gothic", sans-serif',
                    fillColor: Cesium.Color.YELLOW,
                    outlineColor: Cesium.Color.BLACK,
                    outlineWidth: 3,
                    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                    verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                    pixelOffset: new Cesium.Cartesian2(0, -32),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
        } else {
            sitlDroneEntity.position = posCartesian;
            sitlDroneEntity.orientation = orientation;
            if (sitlDroneEntity.label) {
                sitlDroneEntity.label.text = `🌐 SITL [${t.flight_mode}] +${relAlt.toFixed(1)}m (${t.battery_voltage || 16.8}V)`;
                sitlDroneEntity.label.fillColor = isEmergencyMode ? Cesium.Color.ORANGERED : Cesium.Color.YELLOW;
            }
        }

        // 2) 비행 궤적 업데이트 (RTL/LAND 시 주황색으로 시각 강조)
        if (t.armed && relAlt > 0.2) {
            sitlTrailPositions.push(posCartesian);
            if (sitlTrailPositions.length > 600) sitlTrailPositions.shift();
        }

        if (!sitlTrailEntity || !viewer.entities.contains(sitlTrailEntity)) {
            sitlTrailEntity = viewer.entities.add({
                id: 'GCS_VIRTUAL_3D_SITL_TRAIL',
                polyline: {
                    positions: new Cesium.CallbackProperty(() => sitlTrailPositions, false),
                    width: 4.5,
                    material: new Cesium.PolylineGlowMaterialProperty({
                        glowPower: 0.25,
                        color: Cesium.Color.DEEPSKYBLUE
                    }),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
        } else if (sitlTrailEntity.polyline) {
            sitlTrailEntity.polyline.material = new Cesium.PolylineGlowMaterialProperty({
                glowPower: 0.3,
                color: isEmergencyMode ? Cesium.Color.ORANGERED : Cesium.Color.DEEPSKYBLUE
            });
        }

        // 3) 지오펜스 3D 원통형 보호막 렌더링 (FENCE_ENABLE == 1)
        const fenceEnable = Number(document.getElementById('sitl-p-FENCE_ENABLE')?.value || 0);
        const fenceAltMax = Number(document.getElementById('sitl-p-FENCE_ALT_MAX')?.value || 150);
        const fenceRadius = Number(document.getElementById('sitl-p-FENCE_RADIUS')?.value || 300);

        const wpList = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = wpList[0] || {};
        const hLat = Number(homeNode.lat || t.home_lat || lat);
        const hLon = Number(homeNode.lon || t.home_lon || lon);
        const hAlt = Number(homeNode.roofBase || homeNode.base_height_m || t.home_alt || 50);

        if (sitlFenceEntity && viewer.entities.contains(sitlFenceEntity)) {
            viewer.entities.remove(sitlFenceEntity);
            sitlFenceEntity = null;
        }

        const topRingId = 'GCS_VIRTUAL_3D_SITL_FENCE_TOP_RING';
        const botRingId = 'GCS_VIRTUAL_3D_SITL_FENCE_BOT_RING';
        const fenceKey = `${fenceEnable}_${fenceAltMax}_${fenceRadius}_${hLat.toFixed(5)}_${hLon.toFixed(5)}`;


        if (fenceEnable > 0 && fenceRadius > 0 && fenceAltMax > 0) {
            if (window._lastSitlFenceKey !== fenceKey || !viewer.entities.getById(topRingId)) {
                window._lastSitlFenceKey = fenceKey;
                const oldTop = viewer.entities.getById(topRingId);
                const oldBot = viewer.entities.getById(botRingId);
                if (oldTop) viewer.entities.remove(oldTop);
                if (oldBot) viewer.entities.remove(oldBot);

                const mLat = 111320.0;
                const mLon = 111320.0 * Math.cos(Cesium.Math.toRadians(hLat));
                const topPositions = [];
                const botPositions = [];

                for (let deg = 0; deg <= 360; deg += 6) {
                    const rad = Cesium.Math.toRadians(deg);
                    const pLat = hLat + (fenceRadius * Math.cos(rad)) / mLat;
                    const pLon = hLon + (fenceRadius * Math.sin(rad)) / mLon;
                    topPositions.push(Cesium.Cartesian3.fromDegrees(pLon, pLat, hAlt + fenceAltMax));
                    botPositions.push(Cesium.Cartesian3.fromDegrees(pLon, pLat, hAlt + 1.0));
                }

                viewer.entities.add({
                    id: topRingId,
                    polyline: {
                        positions: topPositions,
                        width: 2.5,
                        material: Cesium.Color.RED.withAlpha(0.85)
                    }
                });
                viewer.entities.add({
                    id: botRingId,
                    polyline: {
                        positions: botPositions,
                        width: 2.0,
                        material: new Cesium.PolylineDashMaterialProperty({
                            color: Cesium.Color.RED.withAlpha(0.75),
                            dashLength: 14.0
                        })
                    }
                });
            }
        } else {
            window._lastSitlFenceKey = '';
            const oldTop = viewer.entities.getById(topRingId);
            const oldBot = viewer.entities.getById(botRingId);
            if (oldTop) viewer.entities.remove(oldTop);
            if (oldBot) viewer.entities.remove(oldBot);
        }


        // 4) [자동 RTL 해제] 순항 중 고도·반경 모니터링 (자동 RTL 강제 복귀 비활성화)
        const simDrone = window.gcsSimulatedDroneEntity;
        const elapsedSec = (window.gcsLiveStartTimeRef && viewer.clock)
            ? Cesium.JulianDate.secondsDifference(viewer.clock.currentTime, window.gcsLiveStartTimeRef)
            : 0;

        if (simDrone && viewer.clock && viewer.clock.shouldAnimate && elapsedSec > 7.5) {
            const simCart = simDrone.position.getValue(viewer.clock.currentTime);
            if (simCart) {
                const simGeo = Cesium.Cartographic.fromCartesian(simCart);
                const simAmsl = simGeo.height;
                const simRelAlt = Math.max(0, simAmsl - hAlt);

                const altEl = document.getElementById('sitl-m-alt');
                if (altEl) altEl.textContent = `${simAmsl.toFixed(1)}m (+${simRelAlt.toFixed(1)}m)`;
            }
        }

        viewer.scene.requestRender();
    }

    // 5) [map_3d.js 순정 비행·카메라 엔진 그대로 재사용 + Home 카드 heading_deg 정밀 호버링 정렬]
    // window.sitl3dTriggerNativeMap3dRtl = function (curLat, curLon, curAmsl, hLat, hLon, hAlt, reasonText) {
    //     if (typeof ws3d === 'undefined' || !ws3d || !ws3d.viewer) return;
    //     const viewer = ws3d.viewer;

    //     const origList = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
    //     if (!window._sitlSavedOriginalWaypoints && origList.length >= 2) {
    //         window._sitlSavedOriginalWaypoints = JSON.parse(JSON.stringify(origList));
    //     }

    //     // 원래 출발지(Home) 카드에 저장된 기체기수(heading_deg) 추출 (예: N 0.0° -> 0)
    //     const srcList = window._sitlSavedOriginalWaypoints || origList;
    //     const origHomeNode = srcList.find(n => n && String(n.id).toLowerCase() === 'home') || srcList[0] || {};
    //     const homeCardHeadingDeg = (origHomeNode.heading_deg !== undefined && !isNaN(parseFloat(origHomeNode.heading_deg)))
    //         ? parseFloat(origHomeNode.heading_deg)
    //         : 0;

    //     const rtlAltCm = Number(document.getElementById('sitl-p-RTL_ALT')?.value || 1500);
    //     const rtlFinalCm = Number(document.getElementById('sitl-p-RTL_ALT_FINAL')?.value || 0);
    //     const rtlCruiseAmsl = Math.round(Math.max(curAmsl, hAlt + rtlAltCm / 100.0));
    //     const finalLandingAmsl = Math.round(hAlt + rtlFinalCm / 100.0);

    //     // 홈 방향 순항 방위각 산출
    //     const dNorth = (hLat - curLat) * 111320.0;
    //     const dEast = (hLon - curLon) * 111320.0 * Math.cos(Cesium.Math.toRadians(curLat));
    //     let returnHeadingDeg = Math.round(Cesium.Math.toDegrees(Math.atan2(dEast, dNorth))) % 360;
    //     if (returnHeadingDeg < 0) returnHeadingDeg += 360;

    //     // 3D 예상 복귀 점선 궤적 (금색 점선) 표시
    //     const oldGuide = viewer.entities.getById('GCS_VIRTUAL_3D_SITL_RTL_GUIDE');
    //     if (oldGuide) viewer.entities.remove(oldGuide);
    //     sitlRtlGuideEntity = viewer.entities.add({
    //         id: 'GCS_VIRTUAL_3D_SITL_RTL_GUIDE',
    //         polyline: {
    //             positions: [
    //                 Cesium.Cartesian3.fromDegrees(curLon, curLat, curAmsl),
    //                 Cesium.Cartesian3.fromDegrees(curLon, curLat, rtlCruiseAmsl),
    //                 Cesium.Cartesian3.fromDegrees(hLon, hLat, rtlCruiseAmsl),
    //                 Cesium.Cartesian3.fromDegrees(hLon, hLat, finalLandingAmsl)
    //             ],
    //             width: 4.5,
    //             material: new Cesium.PolylineDashMaterialProperty({
    //                 color: Cesium.Color.GOLD,
    //                 dashLength: 16.0
    //             }),
    //             disableDepthTestDistance: Number.POSITIVE_INFINITY
    //         }
    //     });

    //     // [Home(이탈지점) -> Destination(원래 출발지, Home 카드 기수각도 적용)] 구성
    //     // map_3d.js가 Destination 직상공에서 3.5초간 정지 호버링하며 homeCardHeadingDeg 각도로 정확히 회전 정렬!
    //     const rtlWaypoints = [
    //         {
    //             id: 'Home',
    //             lon: curLon,
    //             lat: curLat,
    //             alt: rtlCruiseAmsl,
    //             altitude_Z: rtlCruiseAmsl,
    //             roofBase: Math.round(curAmsl),
    //             address: `🚨 비상 RTL 전환 지점 (${reasonText})`,
    //             isBuilding: false,
    //             heading_deg: returnHeadingDeg,
    //             heading_H: Cesium.Math.toRadians(returnHeadingDeg)
    //         },
    //         {
    //             id: 'Destination',
    //             lon: hLon,
    //             lat: hLat,
    //             alt: finalLandingAmsl,
    //             altitude_Z: finalLandingAmsl,
    //             roofBase: Math.round(hAlt),
    //             address: `🏠 원래 출발지(Home) 복귀 · 기수 ${homeCardHeadingDeg}° 정렬`,
    //             isBuilding: true,
    //             heading_deg: homeCardHeadingDeg,
    //             heading_H: Cesium.Math.toRadians(homeCardHeadingDeg)
    //         }
    //     ];

    //     if (window.GcsApp && window.GcsApp.state) {
    //         window.GcsApp.state.waypointList = rtlWaypoints;
    //     }
    //     window.waypointList = rtlWaypoints;

    //     const badge = document.getElementById('sitl-3d-badge');
    //     const modeEl = document.getElementById('sitl-m-mode');
    //     if (badge) { badge.textContent = '🚨 비상 RTL 귀환 중'; badge.style.color = '#f87171'; }
    //     if (modeEl) { modeEl.textContent = 'RTL 귀환'; modeEl.style.color = '#f87171'; }

    //     // RTL 전환 직전 카메라가 보고 있던 각도 백업 (순간이동 화면 전환 방지)
    //     const prevCamHeading = (typeof window.gcsSmoothCameraHeading === 'number' && !isNaN(window.gcsSmoothCameraHeading))
    //         ? window.gcsSmoothCameraHeading
    //         : viewer.camera.heading;

    //     if (typeof window.startGcsDroneSimulation === 'function') {
    //         window.gcsAutoNodesPreparedGuard = true;
    //         window.startGcsDroneSimulation();

    //         // 1) 기존 시선 각도를 복원하여 호버링 중 부드럽게(lerp) 홈 방향으로 선회하도록 연결
    //         window.gcsSmoothCameraHeading = prevCamHeading;

    //         // 2) 지면 이륙을 건너뛰고 공중 이탈 지점(8.5초: 호버링 선회 구간)부터 자연스럽게 시작
    //         if (window.gcsLiveStartTimeRef && viewer.clock) {
    //             viewer.clock.currentTime = Cesium.JulianDate.addSeconds(
    //                 window.gcsLiveStartTimeRef,
    //                 6.2,
    //                 new Cesium.JulianDate()
    //             );
    //         }
    //     }
    // };

    window.sitl3dTriggerNativeMap3dRtl = function (curLat, curLon, curAmsl, hLat, hLon, hAlt, reasonText) {
        window._gcsForceCancelCameraLock = false;
        if (typeof ws3d === 'undefined' || !ws3d || !ws3d.viewer || !window.gcsSimulatedDroneEntity) return false;
        const mainViewer = ws3d.viewer;

        // 1) 사용자 설정 귀환고도(RTL_ALT, cm -> m) 및 속도 파라미터 읽기
        const getSpdMps = (id, defCm) => {
            const v = Number(document.getElementById('sitl-p-' + id)?.value || window.svParams?.[id] || defCm);
            return Math.max(0.5, (isNaN(v) || v <= 0 ? defCm : v) / 100.0);
        };
        const cruiseSpd = getSpdMps('WPNAV_SPEED', 500);
        const climbSpd = getSpdMps('WPNAV_SPEED_UP', 250);
        const descSpd = getSpdMps('WPNAV_SPEED_DN', 150);
        const landSpd = getSpdMps('LAND_SPEED', 50);

        const rtlAltCm = Number(document.getElementById('sitl-p-RTL_ALT')?.value || window.svParams?.RTL_ALT || 1500);
        const rtlFinalCm = Number(document.getElementById('sitl-p-RTL_ALT_FINAL')?.value || window.svParams?.RTL_ALT_FINAL || 0);
        const configuredRtlAmsl = hAlt + Math.max(5.0, rtlAltCm / 100.0);
        const finalLandAmsl = hAlt + Math.max(0.0, rtlFinalCm / 100.0);

        // 2) [상황별 안전보정] 현재 비행 경로(Home / WP / Guard / Destination)의 최고 장애물 안전고도 산출
        const savedList = window._sitlSavedOriginalWaypoints || window.GcsApp?.state?.waypointList || window.waypointList || [];
        let maxRouteObstacleAlt = 0;
        savedList.forEach(n => {
            if (!n) return;
            const nAlt = parseFloat(n.alt) || 0;
            const nRoof = parseFloat(n.roofBase) || 0;
            if (nAlt > maxRouteObstacleAlt) maxRouteObstacleAlt = nAlt;
            if (nRoof > 0 && (nRoof + 15.0) > maxRouteObstacleAlt) {
                maxRouteObstacleAlt = nRoof + 15.0; // 건물 옥상 기준 최소 15m 안전 여유 확보
            }
        });

        // 3) 설정 귀환고도, 경로 최고 장애물 안전고도, 현재 고도 중 최댓값으로 안전 귀환고도 확정
        const safeRtlAmsl = Math.max(curAmsl, configuredRtlAmsl, maxRouteObstacleAlt);
        const isAutoRaised = safeRtlAmsl > (configuredRtlAmsl + 1.0);

        // 홈 카드에 저장된 기수 방위각 읽기
        const homeNode = savedList.find(n => n && String(n.id).toLowerCase() === 'home') || savedList;
        let homeTargetHeadingRad = 0.0;
        if (homeNode) {
            if (homeNode.heading_deg !== undefined && !isNaN(parseFloat(homeNode.heading_deg))) {
                homeTargetHeadingRad = Cesium.Math.toRadians(parseFloat(homeNode.heading_deg));
            } else if (homeNode.heading_H !== undefined && !isNaN(parseFloat(homeNode.heading_H))) {
                homeTargetHeadingRad = parseFloat(homeNode.heading_H);
            }
        }

        // 기존 자율비행 리스너 및 애니메이션 중단
        mainViewer.clock.shouldAnimate = false;
        if (window.gcsMultiCamRenderListener) {
            mainViewer.scene.postRender.removeEventListener(window.gcsMultiCamRenderListener);
        }
        window.gcsCameraTrackingModeActive = false;

        const startTime = Cesium.JulianDate.fromDate(new Date());
        const posProp = new Cesium.SampledPositionProperty();
        const oriProp = new Cesium.SampledProperty(Cesium.Quaternion);
        posProp.setInterpolationOptions({ interpolationDegree: 1, interpolationAlgorithm: Cesium.LinearApproximation });

        const pCur = Cesium.Cartesian3.fromDegrees(curLon, curLat, curAmsl);
        const pClimb = Cesium.Cartesian3.fromDegrees(curLon, curLat, safeRtlAmsl);
        const pHomeTop = Cesium.Cartesian3.fromDegrees(hLon, hLat, safeRtlAmsl);
        const pHomeLand = Cesium.Cartesian3.fromDegrees(hLon, hLat, finalLandAmsl);

        // 이탈/호출 지점 -> 홈 방향 방위각 계산
        let returnHeadingRad = homeTargetHeadingRad;
        try {
            const invMat = Cesium.Matrix4.inverse(Cesium.Transforms.eastNorthUpToFixedFrame(pClimb), new Cesium.Matrix4());
            if (Cesium.defined(invMat)) {
                const vec = Cesium.Matrix4.multiplyByPoint(invMat, pHomeTop, new Cesium.Cartesian3());
                const h = Math.atan2(vec.x, vec.y);
                if (!isNaN(h) && isFinite(h)) returnHeadingRad = h;
            }
        } catch (_) { }

        const curHeadingRad = (typeof window.gcsSmoothCameraHeading === 'number' && !isNaN(window.gcsSmoothCameraHeading))
            ? window.gcsSmoothCameraHeading
            : returnHeadingRad;

        // 단계별 소요 시간 계산
        const tHold = 1.2;
        const tClimb = Math.max(1.2, Math.abs(safeRtlAmsl - curAmsl) / climbSpd);
        const cruiseDist = Cesium.Cartesian3.distance(pClimb, pHomeTop);
        const tCruise = Math.max(1.5, cruiseDist / cruiseSpd);
        const tHomeAlign = 2.0;
        const effDescSpd = Math.max(0.5, (descSpd + landSpd) * 0.5);
        const tDesc = Math.max(1.5, Math.abs(safeRtlAmsl - finalLandAmsl) / effDescSpd);

        let t = 0.0;
        // ① 현재 위치 정지 호버링
        posProp.addSample(startTime, pCur);
        oriProp.addSample(startTime, Cesium.Transforms.headingPitchRollQuaternion(pCur, new Cesium.HeadingPitchRoll(curHeadingRad, 0, 0)));
        t += tHold;
        posProp.addSample(Cesium.JulianDate.addSeconds(startTime, t, new Cesium.JulianDate()), pCur);
        oriProp.addSample(Cesium.JulianDate.addSeconds(startTime, t, new Cesium.JulianDate()), Cesium.Transforms.headingPitchRollQuaternion(pCur, new Cesium.HeadingPitchRoll(curHeadingRad, 0, 0)));

        // ② 안전 귀환고도(safeRtlAmsl)까지 수직 상승
        t += tClimb;
        const tClimbEnd = t;
        posProp.addSample(Cesium.JulianDate.addSeconds(startTime, t, new Cesium.JulianDate()), pClimb);
        oriProp.addSample(Cesium.JulianDate.addSeconds(startTime, t, new Cesium.JulianDate()), Cesium.Transforms.headingPitchRollQuaternion(pClimb, new Cesium.HeadingPitchRoll(returnHeadingRad, 0, 0)));

        // ③ 홈 상공까지 안전고도 수평 복귀
        t += tCruise;
        const tCruiseEnd = t;
        posProp.addSample(Cesium.JulianDate.addSeconds(startTime, t, new Cesium.JulianDate()), pHomeTop);
        oriProp.addSample(Cesium.JulianDate.addSeconds(startTime, t, new Cesium.JulianDate()), Cesium.Transforms.headingPitchRollQuaternion(pHomeTop, new Cesium.HeadingPitchRoll(returnHeadingRad, 0, 0)));

        // ④ 홈 상공 호버링 및 Home 카드 기수 정렬
        t += tHomeAlign;
        const tAlignEnd = t;
        posProp.addSample(Cesium.JulianDate.addSeconds(startTime, t, new Cesium.JulianDate()), pHomeTop);
        oriProp.addSample(Cesium.JulianDate.addSeconds(startTime, t, new Cesium.JulianDate()), Cesium.Transforms.headingPitchRollQuaternion(pHomeTop, new Cesium.HeadingPitchRoll(homeTargetHeadingRad, 0, 0)));

        // ⑤ 홈 옥상 정밀 수직 착륙 (2단계: 설정 하강속도(descSpd) 구간 -> 옥상 10m 위부터 설정 접지속도(landSpd) 구간)
        const totalDescDist = Math.max(0.0, safeRtlAmsl - finalLandAmsl);
        const flareAltAmsl = Math.min(safeRtlAmsl, finalLandAmsl + 10.0); // 옥상 위 10m 지점에서 감속 전환
        const highDescDist = Math.max(0.0, safeRtlAmsl - flareAltAmsl);
        const finalLandDist = Math.max(0.0, flareAltAmsl - finalLandAmsl);

        if (highDescDist > 0.5) {
            const pFlare = Cesium.Cartesian3.fromDegrees(hLon, hLat, flareAltAmsl);
            t += (highDescDist / descSpd); // 설정한 하강속도(5.5 m/s) 그대로 하강
            posProp.addSample(Cesium.JulianDate.addSeconds(startTime, t, new Cesium.JulianDate()), pFlare);
            oriProp.addSample(Cesium.JulianDate.addSeconds(startTime, t, new Cesium.JulianDate()), Cesium.Transforms.headingPitchRollQuaternion(pFlare, new Cesium.HeadingPitchRoll(homeTargetHeadingRad, 0, 0)));
        }

        const tLandStep = finalLandDist > 0 ? Math.max(0.8, finalLandDist / landSpd) : 0.8; // 설정한 접지속도(0.5 m/s)로 안착
        t += tLandStep;
        const tTotalEnd = t;
        const stopTime = Cesium.JulianDate.addSeconds(startTime, tTotalEnd, new Cesium.JulianDate());
        posProp.addSample(stopTime, pHomeLand);
        oriProp.addSample(stopTime, Cesium.Transforms.headingPitchRollQuaternion(pHomeLand, new Cesium.HeadingPitchRoll(homeTargetHeadingRad, 0, 0)));
        // 3D RTL 복귀 경로 가이드라인 시각화
        const oldRtlLine = mainViewer.entities.getById('SITL_EMERGENCY_RTL_LINE');
        if (oldRtlLine) mainViewer.entities.remove(oldRtlLine);
        mainViewer.entities.add({
            id: 'SITL_EMERGENCY_RTL_LINE',
            polyline: {
                positions: [pCur, pClimb, pHomeTop, pHomeLand],
                width: 4,
                material: new Cesium.PolylineDashMaterialProperty({ color: Cesium.Color.ORANGE, dashLength: 14 })
            }
        });

        // 드론 엔티티에 RTL 궤적 바인딩
        window.gcsSimulatedDroneEntity.availability = new Cesium.TimeIntervalCollection([
            new Cesium.TimeInterval({ start: startTime, stop: stopTime })
        ]);
        window.gcsSimulatedDroneEntity.position = posProp;
        window.gcsSimulatedDroneEntity.orientation = oriProp;

        const statusPrefix = isAutoRaised
            ? `🟠 안전고도(${Math.round(safeRtlAmsl)}m) 자동상향 RTL`
            : `🟠 ${reasonText || '비상 RTL 귀환'}`;

        const badge = document.getElementById('sitl-3d-badge');
        if (badge) {
            badge.textContent = statusPrefix;
            badge.style.color = '#fbbf24';
        }

        // RTL 카메라 추적 및 실시간 속도·고도 UI 동기화 리스너
        let prevRtlTime = startTime.clone();
        let prevRtlPos = pCur.clone();

        const rtlRenderListener = function () {
            if (window._gcsForceCancelCameraLock) {
                mainViewer.scene.postRender.removeEventListener(rtlRenderListener);
                mainViewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
                return;
            }

            if (!window.gcsSimulatedDroneEntity) return;
            const now = mainViewer.clock.currentTime;
            const el = Cesium.JulianDate.secondsDifference(now, startTime);
            const pos = window.gcsSimulatedDroneEntity.position.getValue(now);
            if (!Cesium.defined(pos)) return;

            // 1) 실시간 3D 이동 속도(m/s) 계산 및 전역 변수 동기화
            const dtSec = Cesium.JulianDate.secondsDifference(now, prevRtlTime);
            if (dtSec > 0.01) {
                const movedDist = Cesium.Cartesian3.distance(prevRtlPos, pos);
                window.gcsLiveSpeedMps = movedDist / dtSec;
                prevRtlTime = now.clone();
                prevRtlPos = pos.clone();
            }

            const carto = Cesium.Cartographic.fromCartesian(pos);
            const dLon = Cesium.Math.toDegrees(carto.longitude);
            const dLat = Cesium.Math.toDegrees(carto.latitude);
            const dAlt = carto.height;
            const relAlt = dAlt - hAlt;

            // 2) 상단 텔레메트리 요약 바([현재 속도], [고도], [비행 모드]) & 좌측 상태창 즉시 갱신
            const speedEl = document.getElementById('sitl-m-speed');
            if (speedEl) speedEl.textContent = `${(window.gcsLiveSpeedMps || 0).toFixed(1)} m/s`;

            const altEl = document.getElementById('sitl-m-alt');
            if (altEl) altEl.textContent = `${dAlt.toFixed(1)}m (${relAlt >= 0 ? '+' : ''}${relAlt.toFixed(1)}m)`;

            const leftAltEl = document.getElementById('status-alt-rel');
            if (leftAltEl) leftAltEl.textContent = `${Math.max(0, relAlt).toFixed(1)} m`;

            const modeEl = document.getElementById('sitl-m-mode');
            if (modeEl) modeEl.textContent = 'RTL';

            let stageTxt = statusPrefix;
            if (el <= tHold) stageTxt = `${statusPrefix} · 정지 호버링`;
            else if (el <= tClimbEnd) stageTxt = `${statusPrefix} · 안전고도(${Math.round(safeRtlAmsl)}m) 수직 상승`;
            else if (el <= tCruiseEnd) stageTxt = `${statusPrefix} · 홈 옥상 수평 복귀`;
            else if (el <= tAlignEnd) stageTxt = `${statusPrefix} · 홈 상공 기수 정렬`;
            else stageTxt = `${statusPrefix} · 홈 옥상 정밀 착륙`;

            if (window.gcsSimulatedDroneEntity.label) {
                window.gcsSimulatedDroneEntity.label.text = `${stageTxt} (${Math.round(dAlt)}m)`;
                window.gcsSimulatedDroneEntity.label.fillColor = Cesium.Color.ORANGE;
            }

            const camHdg = el <= tCruiseEnd ? returnHeadingRad : homeTargetHeadingRad;
            const metersPerDegLat = 111320.0;
            const metersPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(dLat));
            mainViewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
            mainViewer.camera.setView({
                destination: Cesium.Cartesian3.fromDegrees(
                    dLon - (45.0 * Math.sin(camHdg)) / metersPerDegLon,
                    dLat - (45.0 * Math.cos(camHdg)) / metersPerDegLon,
                    dAlt + 35.0
                ),
                orientation: { heading: camHdg, pitch: Cesium.Math.toRadians(-38.0), roll: 0.0 }
            });

            if (el >= tTotalEnd - 0.05) {
                mainViewer.clock.shouldAnimate = false;
                mainViewer.scene.postRender.removeEventListener(rtlRenderListener);
                mainViewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
                window.gcsLiveSpeedMps = 0.0;

                if (window.gcsSimulatedDroneEntity.label) {
                    window.gcsSimulatedDroneEntity.label.text = `🟢 RTL 홈 복귀 착륙 완료 (${Math.round(finalLandAmsl)}m)`;
                    window.gcsSimulatedDroneEntity.label.fillColor = Cesium.Color.SPRINGGREEN;
                }
                if (badge) {
                    badge.textContent = '🟢 홈 복귀 착륙 완료';
                    badge.style.color = '#34d399';
                }
                if (speedEl) speedEl.textContent = '0.0 m/s';
                if (altEl) altEl.textContent = `${finalLandAmsl.toFixed(1)}m (+0.0m)`;
                if (modeEl) modeEl.textContent = 'LAND';
            }
        };
        mainViewer.clock.startTime = startTime.clone();
        mainViewer.clock.stopTime = stopTime.clone();
        mainViewer.clock.currentTime = startTime.clone();
        mainViewer.clock.clockRange = Cesium.ClockRange.CLAMPED;
        mainViewer.clock.multiplier = 1.0;
        mainViewer.clock.shouldAnimate = true;

        window._sitlActiveRtlListener = rtlRenderListener;
        mainViewer.scene.postRender.addEventListener(rtlRenderListener);
        mainViewer.scene.requestRender();
        return true;
    };

    // 6. 실시간 3D 기체 변위 기반 통합 속도 계측 + 텔레메트리 폴링
    let unifiedSpeedTimer = null;

    function startUnified3dSpeedTracker() {
        if (unifiedSpeedTimer) clearInterval(unifiedSpeedTimer);
        window._gcsSpeedTrackerState = null;

        unifiedSpeedTimer = setInterval(() => {
            const speedEl = document.getElementById('sitl-m-speed');
            if (!speedEl) return;

            if (typeof ws3d === 'undefined' || !ws3d || !ws3d.viewer || typeof Cesium === 'undefined') {
                window.gcsLiveSpeedMps = 0.0;
                speedEl.textContent = '0.0 m/s';
                return;
            }

            const viewer = ws3d.viewer;
            const entity = window.gcsSimulatedDroneEntity;

            // 기체 엔티티가 없거나 숨겨진 대기 상태면 0.0 m/s
            if (!entity || !viewer.entities.contains(entity)) {
                window._gcsSpeedTrackerState = null;
                window.gcsLiveSpeedMps = 0.0;
                speedEl.textContent = '0.0 m/s';
                return;
            }

            // clock이 멈춰있더라도 수동 조작(gamepad)으로 position이 바뀔 수 있으므로 currentTime과 wallClock 모두 추적
            const curSimTime = viewer.clock ? viewer.clock.currentTime : Cesium.JulianDate.now();
            const curPos = entity.position ? entity.position.getValue(curSimTime) : null;
            const nowWallMs = performance.now();

            if (!Cesium.defined(curPos)) {
                window._gcsSpeedTrackerState = null;
                window.gcsLiveSpeedMps = 0.0;
                speedEl.textContent = '0.0 m/s';
                return;
            }

            const prev = window._gcsSpeedTrackerState;
            if (!prev) {
                window._gcsSpeedTrackerState = {
                    pos: curPos.clone(),
                    simTime: curSimTime.clone(),
                    wallMs: nowWallMs,
                    emaSpeed: 0.0
                };
                speedEl.textContent = '0.0 m/s';
                return;
            }

            // 시뮬레이션 시간 경과 우선 사용, 일시정지(수동조작 등) 시 실제 경과 시간(wallMs) 사용
            let dt = Math.abs(Cesium.JulianDate.secondsDifference(curSimTime, prev.simTime));
            if (dt < 0.02) {
                dt = (nowWallMs - prev.wallMs) / 1000.0;
            }

            if (dt >= 0.05) {
                const distMeters = Cesium.Cartesian3.distance(prev.pos, curPos);
                const rawSpeed = distMeters / dt;

                // 지수이동평균(EMA)으로 순간 튐 방지 및 정지 시 즉시 0.0 스냅
                const smoothed = rawSpeed < 0.05 ? 0.0 : (prev.emaSpeed * 0.35 + rawSpeed * 0.65);
                window.gcsLiveSpeedMps = smoothed;
                speedEl.textContent = `${smoothed.toFixed(1)} m/s`;

                window._gcsSpeedTrackerState = {
                    pos: curPos.clone(),
                    simTime: curSimTime.clone(),
                    wallMs: nowWallMs,
                    emaSpeed: smoothed
                };
            }
        }, 100); // 10Hz(100ms) 주기로 부드럽고 즉각적인 속도 갱신
    }

    // sitl_3d_bridge.js 내부 startSitl3dLoop 교체
    function startSitl3dLoop() {
        startUnified3dSpeedTracker();
        if (sitlPollTimer) clearInterval(sitlPollTimer);

        let isFetchingTelemetry = false; // 중복 요청 방지 잠금 플래그

        sitlPollTimer = setInterval(async () => {
            // 1. 브라우저 탭이 숨겨져 있거나 이전 fetch가 아직 응답 대기 중이면 스킵 (소켓 고갈 방지)
            if (document.hidden || isFetchingTelemetry) return;

            isFetchingTelemetry = true;
            try {
                const res = await fetch('/api/web/telemetry', { cache: 'no-store' });
                if (!res.ok) return;
                const t = await res.json();
                if (!t.is_virtual_sitl) return;

                const badge = document.getElementById('sitl-3d-badge');
                const modeEl = document.getElementById('sitl-m-mode');
                const voltEl = document.getElementById('sitl-m-volt');

                if (badge && !window._sitlFenceBreached) {
                    badge.textContent = t.armed ? '🟢 비행 중 (20Hz)' : '🔵 연결됨 (대기)';
                    badge.style.color = t.armed ? '#34d399' : '#38bdf8';
                }
                if (modeEl && !window._sitlFenceBreached) {
                    modeEl.textContent = t.flight_mode || 'STANDBY';
                    modeEl.style.color = (t.flight_mode === 'RTL' || t.flight_mode === 'LAND') ? '#f87171' : '#facc15';
                }
                if (voltEl) {
                    const v = Number(t.battery_voltage || 16.8);
                    voltEl.textContent = `${v.toFixed(1)}V`;
                    voltEl.style.color = v <= 14.2 ? '#f87171' : '#38bdf8';
                }

                // 비상 RTL 착륙 완료 감지 시 원래 웨이포인트 복원 및 패널 상태 초기화
                if (window._sitlFenceBreached && window.gcsDroneLiveState && window.gcsDroneLiveState.currentStageString === 'landing_done') {
                    window._sitlFenceBreached = false;
                    if (window._sitlSavedOriginalWaypoints) {
                        if (window.GcsApp && window.GcsApp.state) {
                            window.GcsApp.state.waypointList = window._sitlSavedOriginalWaypoints;
                        }
                        window.waypointList = window._sitlSavedOriginalWaypoints;
                        window._sitlSavedOriginalWaypoints = null;
                        if (typeof window.renderWaypointListUI === 'function') window.renderWaypointListUI();
                        if (typeof window.rebuildGcsPipelineAndLabels === 'function') window.rebuildGcsPipelineAndLabels();
                    }
                    window.sitl3dSendCmd('DISARM');
                    if (badge) { badge.textContent = '✅ 복귀·착륙 완료'; badge.style.color = '#34d399'; }
                    if (modeEl) { modeEl.textContent = 'STANDBY'; modeEl.style.color = '#34d399'; }
                }

                updateCesiumSitlVisuals(t);
            } catch (_) {
                // 네트워크 일시 지연 시 무시
            } finally {
                isFetchingTelemetry = false; // 응답 완료 후 잠금 해제
            }
        }, 600); // 250ms -> 600ms 로 완화
    }

    window.addEventListener('load', () => {
        setTimeout(() => {
            // injectSitlControlPanel();
            startSitl3dLoop();
        }, 1200);
    });
})();

window.sitl3dRunIntegratedFlight = async function () {
    const wpList = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
    if (wpList.length < 2) {
        alert('⚠️ 3D 지도에서 출발지(Home)와 목적지(Destination)를 먼저 설정해 주세요.');
        return;
    }

    const optModal = document.getElementById('gcs_route_opt_choice_modal');
    if (optModal) optModal.remove();

    window._sitlFenceBreached = false;
    window._sitlSavedOriginalWaypoints = JSON.parse(JSON.stringify(wpList));

    // 1) map_3d.js 순정 시뮬레이션(이륙 -> 3초 호버링 기수/카메라 동시 회전 -> 순항)을 지체 없이 즉시 실행!
    if (typeof window.startGcsDroneSimulation === 'function') {
        window.gcsAutoNodesPreparedGuard = true;
        window.startGcsDroneSimulation();
    }

    const badge = document.getElementById('sitl-3d-badge');
    if (badge) {
        badge.textContent = '🟢 3D 자율비행 실행 중';
        badge.style.color = '#34d399';
    }

    // 2) 백엔드 가상 SITL 파라미터 및 경로 동기화는 비동기로 병렬 처리
    window.sitl3dApplyInlineParams()
        .then(() => window.sitl3dConnectAndSync())
        .then(() => window.sitl3dSendCmd('MISSION_START'))
        .catch(() => { });
};



window.sitl3dStopIntegratedFlight = function () {
    window._sitlFenceBreached = false;
    window.gcsLiveSpeedMps = 0.0;
    window._gcsSpeedTrackerState = null;
    const speedEl = document.getElementById('sitl-m-speed');
    if (speedEl) speedEl.textContent = '0.0 m/s';

    if (window._sitlSavedOriginalWaypoints) {
        if (window.GcsApp && window.GcsApp.state) {
            window.GcsApp.state.waypointList = window._sitlSavedOriginalWaypoints;
        }
        window.waypointList = window._sitlSavedOriginalWaypoints;
        window._sitlSavedOriginalWaypoints = null;
        if (typeof window.renderWaypointListUI === 'function') window.renderWaypointListUI();
        if (typeof window.rebuildGcsPipelineAndLabels === 'function') window.rebuildGcsPipelineAndLabels();
    }
    if (typeof ws3d !== 'undefined' && ws3d && ws3d.viewer) {
        const guide = ws3d.viewer.entities.getById('GCS_VIRTUAL_3D_SITL_RTL_GUIDE');
        if (guide) ws3d.viewer.entities.remove(guide);
    }
    if (typeof window.clearGcsSimulationResiduals === 'function') {
        window.clearGcsSimulationResiduals();
    }
    window.sitl3dSendCmd('DISARM');
    const badge = document.getElementById('sitl-3d-badge');
    const modeEl = document.getElementById('sitl-m-mode');
    if (badge) { badge.textContent = '⚪ 대기'; badge.style.color = '#94a3b8'; }
    if (modeEl) modeEl.textContent = 'STANDBY';
};