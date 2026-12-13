// 기존 소방차 전용구역 레이어(toggleStreetlightPoiLayer) 강제 비활성화
window.toggleStreetlightPoiLayer = function () { return false; };

// =========================================================================
// [Part 1] 포트(Home) & 홈카드 100% FastAPI 서버 DB 연동 모듈 (localStorage 제거)
// =========================================================================
window._gcsServerPortsCache = window._gcsServerPortsCache || {};

function getCurrentDroneGroupId() {
    const groupSelect = document.getElementById('drone-group-select');
    return groupSelect ? groupSelect.value : 'sejong';
}

function isHomeCardItem(item) {
    if (!item) return false;
    return item.isHomeCard === true || item.id === "home_unique_slot";
}

function sortPortsList(portArray) {
    if (!Array.isArray(portArray)) return [];
    return [...portArray].sort((a, b) => {
        const aHome = isHomeCardItem(a) ? 0 : 1;
        const bHome = isHomeCardItem(b) ? 0 : 1;
        if (aHome !== bHome) return aHome - bHome;

        const nameA = String(a.name || a.portName || "");
        const nameB = String(b.name || b.portName || "");
        return nameA.localeCompare(nameB, 'ko', { numeric: true });
    });
}

// 메모리 캐시에서 현재 그룹의 포트 목록 동기 조회 (UI 즉각 반응용)
function loadSavedPorts() {
    const group = getCurrentDroneGroupId();
    const list = window._gcsServerPortsCache[group];
    return sortPortsList(Array.isArray(list) ? list : []);
}

// 메모리 캐시 갱신 및 FastAPI 서버 DB(/api/gcs/ports/{group})에 즉시 영구 저장
function savePortsToStorage(portArray) {
    const group = getCurrentDroneGroupId();
    const sorted = sortPortsList(portArray);
    window._gcsServerPortsCache[group] = sorted;

    fetch(`/api/gcs/ports/${encodeURIComponent(group)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sorted)
    })
    .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
    })
    .catch(err => {
        console.error("서버 DB 포트 저장 오류:", err);
        showPortToast("⚠️ 서버 DB 저장에 실패했습니다. FastAPI 서버 연결을 확인해 주세요.", true);
    });
}

// FastAPI 서버 DB에서 해당 그룹의 포트 목록을 불러와 UI 및 3D 지도 초기 안착
window.fetchAndApplyPortsFromServer = async function (groupId) {
    const group = groupId || getCurrentDroneGroupId();
    try {
        const res = await fetch(`/api/gcs/ports/${encodeURIComponent(group)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const serverPorts = await res.json();
        const sorted = sortPortsList(Array.isArray(serverPorts) ? serverPorts : []);

        window._gcsServerPortsCache[group] = sorted;

        const initialPort = sorted.find(p => isHomeCardItem(p)) || (sorted.length > 0 ? sorted[0] : null);
        window.updateDroneLineOptions(initialPort ? initialPort.id : '');

        if (!initialPort) {
            // 해당 그룹에 저장된 포트가 없으면 카드와 마커 비우기
            if (window.GcsApp && window.GcsApp.state) {
                window.GcsApp.state.waypointList = [];
                window.waypointList = [];
            }
            if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
            if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
            return;
        }

        // VWorld 지형 타일 로딩 완료 대기 후 단 1회 정확히 이동
        let hasLanded = false;
        let checkCount = 0;
        const waitTilesAndFly = setInterval(() => {
            checkCount++;
            if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || !ws3d.viewer.scene) return;

            const globe = ws3d.viewer.scene.globe;
            const isTilesReady = globe && (globe.tilesLoaded === true || checkCount >= 12);

            if (isTilesReady && !hasLanded) {
                hasLanded = true;
                clearInterval(waitTilesAndFly);

                setTimeout(() => {
                    const lineSelectEl = document.getElementById('drone-line-select');
                    const targetId = (lineSelectEl && lineSelectEl.value) ? lineSelectEl.value : initialPort.id;
                    if (targetId && typeof window.onSelectDroneLine === "function") {
                        window.onSelectDroneLine(targetId);
                    }
                }, 300);
            }
        }, 250);
    } catch (e) {
        console.error("서버 DB 포트 조회 실패:", e);
        showPortToast("⚠️ 서버 DB에서 포트 목록을 불러오지 못했습니다.", true);
    }
};


// 포트명 입력창 타이핑 즉시 3D 지도 대형 텍스트 실시간 렌더링
document.addEventListener("input", function (e) {
    if (!e.target || e.target.id !== "gcs_port_name_input") return;

    const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
    const homeNode = list.find(n => n && n.id === "Home");
    if (!homeNode) return;

    const typedVal = e.target.value.trim();
    homeNode.portName = typedVal || (homeNode.isHomeCard ? "홈카드" : "#라인");

    if (typeof window.rebuildGcsPipelineAndLabels === "function") {
        window.rebuildGcsPipelineAndLabels();
    }
});

// 페이지 초기 로딩 시 서버에서 포트 목록을 먼저 가져와 localStorage 갱신
window.syncPortsFromServerOnBoot = async function () {
    const groupSelect = document.getElementById('drone-group-select');
    const group = groupSelect ? groupSelect.value : 'sejong';
    try {
        const res = await fetch(`/api/gcs/ports/${encodeURIComponent(group)}`);
        if (!res.ok) return;
        const serverPorts = await res.json();
        if (Array.isArray(serverPorts) && serverPorts.length > 0) {
            localStorage.setItem(getPortListStorageKey(), JSON.stringify(serverPorts));
            const initialPort = serverPorts.find(p => isHomeCardItem(p)) || serverPorts[0];
            window.updateDroneLineOptions(initialPort ? initialPort.id : '');
            if (initialPort && typeof window.onSelectDroneLine === "function") {
                window.onSelectDroneLine(initialPort.id);
            }
        }
    } catch (e) {
        console.warn("오프라인/로컬 캐시 모드로 동작합니다.");
    }
};

function showPortToast(message, isError = false) {
    let toast = document.getElementById('gcs_port_toast_msg');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'gcs_port_toast_msg';
        toast.style.cssText = [
            'position:fixed', 'top:68px', 'left:50%', 'transform:translateX(-50%)',
            'z-index:99999', 'padding:10px 18px', 'border-radius:6px',
            'font-size:12.5px', 'font-weight:700', 'color:#fff',
            'box-shadow:0 6px 20px rgba(0,0,0,0.65)', 'transition:opacity 0.25s ease'
        ].join(';');
        document.body.appendChild(toast);
    }
    toast.style.background = isError ? 'rgba(220, 38, 38, 0.96)' : 'rgba(5, 150, 105, 0.96)';
    toast.style.border = isError ? '1px solid #f87171' : '1px solid #34d399';
    toast.textContent = message;
    toast.style.opacity = '1';

    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => { toast.style.opacity = '0'; }, 2600);
}

window.getCurrentVWorldCamHeight = function () {
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return 26;
    const camPos = ws3d.viewer.camera.positionCartographic;
    const terrainH = ws3d.viewer.scene.globe.getHeight(camPos) || 0;
    return Math.max(5, Math.round(camPos.height - terrainH));
};

window.getCurrentVWorldCamPitch = function () {
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return 10;
    const deg = Math.round(Math.abs(Cesium.Math.toDegrees(ws3d.viewer.camera.pitch)));
    return Math.max(1, Math.min(90, deg));
};

window.getCurrentVWorldCamHeading = function () {
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return 0;
    const deg = Math.round(Cesium.Math.toDegrees(ws3d.viewer.camera.heading));
    return ((deg % 360) + 360) % 360;
};

window.getCompassDirText = function (deg) {
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const norm = ((Math.round(deg) % 360) + 360) % 360;
    return dirs[Math.round(norm / 45) % 8];
};

// sim-manager.js 내 applyCameraViewForPort 교체
let _isAdjustingPortCamByUI = false;
let _camLockReleaseTimer = null;

// sim-manager.js 내 window.applyCameraViewForPort 교체
function applyCameraViewForPort(lon, lat, baseHeight, camHeight, camPitchDeg, headingDeg, instant = false) {
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;

    const viewer = ws3d.viewer;
    const headRad = Cesium.Math.toRadians(headingDeg || 0);
    const clampedPitch = Math.max(2, Math.min(89, parseFloat(camPitchDeg) || 10));
    const pitchRad = Cesium.Math.toRadians(-clampedPitch);
    const heightOffset = Math.max(5, parseFloat(camHeight) || 26);

    const minRefAngle = Math.max(Cesium.Math.toRadians(12), Math.abs(pitchRad));
    const backDistMeters = Math.max(15, Math.min(90, heightOffset / Math.tan(minRefAngle)));

    const metersPerDegLat = 111320.0;
    const metersPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(lat));
    const offsetLat = (backDistMeters * Math.cos(headRad)) / metersPerDegLat;
    const offsetLon = (backDistMeters * Math.sin(headRad)) / metersPerDegLon;

    _isAdjustingPortCamByUI = true;
    viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    const dest = Cesium.Cartesian3.fromDegrees(lon - offsetLon, lat - offsetLat, baseHeight + heightOffset);
    const ori = { heading: headRad, pitch: pitchRad, roll: 0.0 };

    if (instant) {
        viewer.camera.setView({ destination: dest, orientation: ori });
        setTimeout(() => { _isAdjustingPortCamByUI = false; }, 150);
    } else {
        viewer.camera.flyTo({
            destination: dest,
            orientation: ori,
            duration: 0.5,
            complete: () => { setTimeout(() => { _isAdjustingPortCamByUI = false; }, 150); },
            cancel: () => { _isAdjustingPortCamByUI = false; }
        });
    }
}
window.applyCameraViewForPort = applyCameraViewForPort;


// [sim-manager.js] 카메라의 실제 3D 좌표와 각도를 Degree 단위로 정확히 캡처
window.captureExactCameraSnapshot = function () {
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || !ws3d.viewer.camera) return null;
    const cam = ws3d.viewer.camera;
    const cPos = cam.positionCartographic;
    if (!cPos) return null;

    return {
        lon: Cesium.Math.toDegrees(cPos.longitude),
        lat: Cesium.Math.toDegrees(cPos.latitude),
        alt: cPos.height,
        headingDeg: Cesium.Math.toDegrees(cam.heading),
        pitchDeg: Cesium.Math.toDegrees(cam.pitch)
    };
};

// [sim-manager.js] 저장된 카메라 화면으로 100% 동일하게 이동
window.restoreSavedPortCameraView = function (instant = false) {
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;

    const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
    const homeNode = list.find(n => n && n.id === "Home");
    const ports = loadSavedPorts();
    const lineSelect = document.getElementById('drone-line-select');
    const activeId = (lineSelect && lineSelect.value) ? lineSelect.value : (homeNode ? homeNode.portId : "");
    const savedPort = ports.find(p => p.id === activeId) || (homeNode ? ports.find(p => p.name === homeNode.portName) : null);

    const snap = (homeNode && homeNode.exactCam) ? homeNode.exactCam : (savedPort && savedPort.exactCam ? savedPort.exactCam : null);
    if (!snap || isNaN(snap.lon) || isNaN(snap.lat) || isNaN(snap.alt)) return;

    const viewer = ws3d.viewer;
    _isAdjustingPortCamByUI = true;
    clearTimeout(_camLockReleaseTimer);

    if (viewer.camera._currentFlight) viewer.camera.cancelFlight();
    viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);

    const dest = Cesium.Cartesian3.fromDegrees(parseFloat(snap.lon), parseFloat(snap.lat), parseFloat(snap.alt));
    const hdgRad = (snap.headingDeg !== undefined)
        ? Cesium.Math.toRadians(parseFloat(snap.headingDeg))
        : (snap.heading !== undefined ? parseFloat(snap.heading) : 0);
    const pitchRad = (snap.pitchDeg !== undefined)
        ? Cesium.Math.toRadians(parseFloat(snap.pitchDeg))
        : (snap.pitch !== undefined ? parseFloat(snap.pitch) : Cesium.Math.toRadians(-15));

    const ori = { heading: hdgRad, pitch: pitchRad, roll: 0.0 };

    if (instant) {
        viewer.camera.setView({ destination: dest, orientation: ori });
        _camLockReleaseTimer = setTimeout(() => { _isAdjustingPortCamByUI = false; }, 350);
    } else {
        viewer.camera.flyTo({
            destination: dest,
            orientation: ori,
            duration: 0.5,
            complete: () => { _camLockReleaseTimer = setTimeout(() => { _isAdjustingPortCamByUI = false; }, 200); },
            cancel: () => { _isAdjustingPortCamByUI = false; }
        });
    }
};


// sim-manager.js -> window.adjustPortCamera 교체
window.adjustPortCamera = function (type, delta, directValue) {
    const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
    const homeNode = list.find(n => n && n.id === "Home");
    if (!homeNode) return;

    const hInput = document.getElementById('gcs_port_cam_height');
    const pInput = document.getElementById('gcs_port_cam_pitch');
    const hdgInput = document.getElementById('gcs_port_cam_heading');
    const hdgDirEl = document.getElementById('gcs_port_heading_dir');

    let newH = hInput ? parseFloat(hInput.value) : (homeNode.camHeight || 26);
    let newP = pInput ? parseFloat(pInput.value) : (homeNode.camPitch || 10);
    let newHdg = hdgInput ? parseFloat(hdgInput.value) : (homeNode.heading_deg || window.getCurrentVWorldCamHeading());

    if (isNaN(newH)) newH = 26;
    if (isNaN(newP)) newP = 10;
    if (isNaN(newHdg)) newHdg = 0;

    if (type === 'height') {
        newH = (directValue !== undefined) ? parseFloat(directValue) : (newH + delta);
        newH = Math.max(5, Math.min(500, Math.round(newH || 26)));
        if (hInput) hInput.value = newH;
    } else if (type === 'pitch') {
        newP = (directValue !== undefined) ? parseFloat(directValue) : (newP + delta);
        newP = Math.max(2, Math.min(89, Math.round(newP || 10)));
        if (pInput) pInput.value = newP;
    } else if (type === 'heading') {
        newHdg = (directValue !== undefined) ? parseFloat(directValue) : (newHdg + delta);
        newHdg = ((Math.round(newHdg || 0) % 360) + 360) % 360;
        if (hdgInput) hdgInput.value = newHdg;
        if (hdgDirEl) hdgDirEl.textContent = window.getCompassDirText(newHdg);
        homeNode.fixedCourseHeading = newHdg;
    }

    homeNode.camHeight = newH;
    homeNode.camPitch = newP;
    homeNode.heading_deg = newHdg;
    homeNode.heading_rad = Cesium.Math.toRadians(newHdg);
    homeNode.heading_H = homeNode.heading_rad;
    homeNode.exactCam = window.captureExactCameraSnapshot();

    if (typeof window.rebuildGcsPipelineAndLabels === "function") {
        window.rebuildGcsPipelineAndLabels();
    }

    // 버튼 조절 시에는 계산된 새 구도로 즉시 이동 후, 갱신된 실제 카메라 3D 좌표를 exactCam에 반영
    const baseH = parseFloat(homeNode.roofBase) || 0;
    window.applyCameraViewForPort(parseFloat(homeNode.lon), parseFloat(homeNode.lat), baseH, newH, newP, newHdg, true, null);

    if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.camera) {
        const cPos = ws3d.viewer.camera.positionCartographic;
        if (cPos) {
            homeNode.exactCam = {
                lon: Cesium.Math.toDegrees(cPos.longitude),
                lat: Cesium.Math.toDegrees(cPos.latitude),
                alt: cPos.height
            };
        }
    }

};
(function bindLiveCameraSyncToPortCard() {
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || !ws3d.viewer.camera) {
        setTimeout(bindLiveCameraSyncToPortCard, 300);
        return;
    }
    if (ws3d.viewer.camera._isPortCardSyncBound) return;

    const syncCardInputsFromCamera = function () {
        if (_isAdjustingPortCamByUI) return;

        const hInput = document.getElementById('gcs_port_cam_height');
        const pInput = document.getElementById('gcs_port_cam_pitch');
        const hdgInput = document.getElementById('gcs_port_cam_heading');
        const hdgDirEl = document.getElementById('gcs_port_heading_dir');
        if (!hInput && !pInput && !hdgInput) return;

        const liveH = window.getCurrentVWorldCamHeight();
        const liveP = window.getCurrentVWorldCamPitch();
        const liveHdg = window.getCurrentVWorldCamHeading();

        if (hInput && document.activeElement !== hInput) hInput.value = liveH;
        if (pInput && document.activeElement !== pInput) pInput.value = liveP;
        if (hdgInput && document.activeElement !== hdgInput) {
            hdgInput.value = liveHdg;
            if (hdgDirEl) hdgDirEl.textContent = window.getCompassDirText(liveHdg);
        }

        // sim-manager.js -> syncCardInputsFromCamera 내부 (homeNode 갱신 부분)
        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
        const homeNode = list.find(n => n && n.id === "Home");
        if (homeNode) {
            homeNode.camHeight = liveH;
            homeNode.camPitch = liveP;
            homeNode.heading_deg = liveHdg;
            homeNode.heading_rad = Cesium.Math.toRadians(liveHdg);

            const cPos = ws3d.viewer.camera.positionCartographic;
            if (cPos) {
                homeNode.exactCam = {
                    lon: Cesium.Math.toDegrees(cPos.longitude),
                    lat: Cesium.Math.toDegrees(cPos.latitude),
                    alt: cPos.height
                };
            }
        }
    };

    ws3d.viewer.camera.changed.addEventListener(syncCardInputsFromCamera);
    ws3d.viewer.camera.moveEnd.addEventListener(syncCardInputsFromCamera);
    ws3d.viewer.camera.percentageChanged = 0.02;
    ws3d.viewer.camera._isPortCardSyncBound = true;
})();

// =========================================================================
// [Part 2] 우클릭(🏠홈 설정 / 🛸새포트 추가) 및 Select Box 연동
// =========================================================================
// (function bindContextMenuHomeAndPortActions() {
//     document.addEventListener("click", function (e) {
//         const ctxMenu = document.getElementById("gcs_context_menu");
//         if (!ctxMenu || !ctxMenu.contains(e.target)) return;

//         const txt = (e.target.textContent || "").trim();
//         const isHomeBtn = txt.indexOf("홈") !== -1;
//         const isNewPortBtn = txt.indexOf("새포트") !== -1;
//         if (!isHomeBtn && !isNewPortBtn) return;

//         e.stopImmediatePropagation();
//         e.preventDefault();

//         const st = window.GcsApp && window.GcsApp.state;
//         const targetLon = (st && st.isRightClickOnBuilding && st.lastRightClickRoofLon) ? st.lastRightClickRoofLon : (st ? st.lastRightClickLon : 0);
//         const targetLat = (st && st.isRightClickOnBuilding && st.lastRightClickRoofLat) ? st.lastRightClickRoofLat : (st ? st.lastRightClickLat : 0);

//         ctxMenu.style.display = "none";
//         if (!targetLon || !targetLat) return;

//         window._pendingHomeCardMode = isHomeBtn ? "HOMECARD" : "NEWPORT";
//         if (typeof window.triggerGcsCommand === "function") {
//             window.triggerGcsCommand(targetLon, targetLat, "home");
//         }
//     }, true);
// })();

(function hookPortCommand() {
    if (typeof window.triggerGcsCommand !== "function") {
        setTimeout(hookPortCommand, 100);
        return;
    }
    if (window.triggerGcsCommand._isPortHooked) return;

    const origTrigger = window.triggerGcsCommand;
    window.triggerGcsCommand = function (numLon, numLat, actionType) {
        const snapHeight = window.getCurrentVWorldCamHeight();
        const snapPitch = window.getCurrentVWorldCamPitch();
        const snapHeading = window.getCurrentVWorldCamHeading();

        origTrigger.apply(this, arguments);

        if (window._isLoadingSavedPort) return;

        const act = (typeof actionType === "string") ? actionType.toLowerCase().trim() : "";
        if (act.indexOf("home") !== -1 || act.indexOf("포트") !== -1) {
            const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
            const homeNode = list.find(n => n && n.id === "Home");
            if (homeNode) {
                const isHomeMode = (window._pendingHomeCardMode === "HOMECARD");
                window._pendingHomeCardMode = null;

                homeNode.portId = "";
                homeNode.isHomeCard = isHomeMode;
                homeNode.portName = isHomeMode ? "홈카드" : "#라인";
                homeNode.camHeight = snapHeight;
                homeNode.camPitch = snapPitch;
                homeNode.heading_deg = snapHeading;

                if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
                if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();

                setTimeout(() => {
                    const card = document.getElementById("card_waypoint_Home");
                    if (card && isHomeMode) {
                        // '포트명:' 라벨 텍스트를 '홈카드:'로 시각적 구분
                        const lblSpan = Array.from(card.querySelectorAll("span, label, div")).find(el =>
                            el.children.length === 0 && (el.textContent || "").trim() === "포트명:"
                        );
                        if (lblSpan) lblSpan.textContent = "홈카드:";
                    }

                    const nameInput = document.getElementById('gcs_port_name_input');
                    if (nameInput) {
                        nameInput.value = homeNode.portName;
                        nameInput.focus();
                        nameInput.select();
                    }
                }, 30);
            }
        }
    };
    window.triggerGcsCommand._isPortHooked = true;
})();


// '-- 포트 설정 --' 제거 + 홈카드 항상 최상단 배치
window.updateDroneLineOptions = function (selectTargetId = "") {
    const lineSelect = document.getElementById('drone-line-select');
    if (!lineSelect) return;

    const ports = loadSavedPorts();
    lineSelect.innerHTML = '';

    ports.forEach(port => {
        const option = document.createElement('option');
        option.value = port.id;
        option.textContent = isHomeCardItem(port) ? `🏠 ${port.name}` : port.name;
        lineSelect.appendChild(option);
    });

    if (selectTargetId && ports.some(p => p.id === selectTargetId)) {
        lineSelect.value = selectTargetId;
    } else if (ports.length > 0) {
        lineSelect.value = ports[0].id;
    }
};

window.onSelectDroneLine = function (portId) {
    if (!portId) return;

    const ports = loadSavedPorts();
    const targetPort = ports.find(p => p.id === portId);
    if (!targetPort) return;

    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || !ws3d.viewer.scene || !ws3d.viewer.scene.globe) {
        setTimeout(() => window.onSelectDroneLine(portId), 300);
        return;
    }

    const lon = parseFloat(targetPort.lon);
    const lat = parseFloat(targetPort.lat);
    const camH = parseFloat(targetPort.camHeight) || 26;
    const camP = parseFloat(targetPort.camPitch) || 10;
    const headingDeg = parseFloat(targetPort.heading_deg) || 0;

    // sim-manager.js -> window.onSelectDroneLine 내부
    const carto = new Cesium.Cartographic(Cesium.Math.toRadians(lon), Cesium.Math.toRadians(lat));
    const liveTerrainH = ws3d.viewer.scene.globe.getHeight(carto);

    // 지형 타일이 아직 로딩 중이면 카메라를 건드리지 않고 대기 후 재시도
    if (typeof liveTerrainH !== "number" || isNaN(liveTerrainH) || liveTerrainH <= 1) {
        setTimeout(() => window.onSelectDroneLine(portId), 300);
        return;
    }

    const baseH = Math.round(liveTerrainH);

    if (typeof window.clearGcsSimulationResiduals === "function") {
        window.clearGcsSimulationResiduals();
    }

    if (typeof window.triggerGcsCommand === "function") {
        window._isLoadingSavedPort = true;
        window.triggerGcsCommand(lon, lat, "home");
        window._isLoadingSavedPort = false;

        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
        const homeNode = list.find(n => n && n.id === "Home");
        if (homeNode) {
            homeNode.portId = targetPort.id;
            homeNode.portName = targetPort.name;
            homeNode.isHomeCard = isHomeCardItem(targetPort);
            homeNode.alt = baseH + 10;
            homeNode.altitude_Z = homeNode.alt;
            homeNode.camHeight = camH;
            homeNode.camPitch = camP;
            homeNode.heading_deg = headingDeg;
            homeNode.heading_rad = Cesium.Math.toRadians(headingDeg);
            homeNode.fixedCourseHeading = headingDeg;
            homeNode.exactCam = targetPort.exactCam || null;

            if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
            if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();

            // 카드 DOM에 저장된 높이와 각도를 즉시 확정
            const hEl = document.getElementById('gcs_port_cam_height');
            const pEl = document.getElementById('gcs_port_cam_pitch');
            const hdgEl = document.getElementById('gcs_port_cam_heading');
            if (hEl) hEl.value = camH;
            if (pEl) pEl.value = camP;
            if (hdgEl) hdgEl.value = headingDeg;
        }
    }
    // applyCameraViewForPort(lon, lat, baseH, camH, camP, headingDeg, false);
    applyCameraViewForPort(lon, lat, baseH, camH, camP, headingDeg, Boolean(window._isInitialPortBoot));
    window.restoreSavedPortCameraView(Boolean(window._isInitialPortBoot));
};

document.addEventListener("click", function (e) {
    // ▼▼▼ [여기에 넣어주세요] 0) [🎯뷰복귀] 버튼 클릭 -> Select Box에서 해당 라인을 다시 선택한 것과 동일하게 복귀 ▼▼▼
    const resetBtn = e.target.closest(".gcs-home-view-reset-btn");
    if (resetBtn) {
        e.stopImmediatePropagation();
        e.preventDefault();

        const lineSelect = document.getElementById('drone-line-select');
        const activePortId = lineSelect ? lineSelect.value : "";
        if (activePortId && typeof window.onSelectDroneLine === "function") {
            window.onSelectDroneLine(activePortId);
        }
        return;
    }
    // ▲▲▲ 여기까지 ▲▲▲   

    // 1) [💾 저장] 버튼 클릭 (홈카드 1장 유니크 보장 + 확인 후 대체 저장)
    const saveBtn = e.target.closest(".gcs-home-save-btn");
    if (saveBtn) {
        e.stopImmediatePropagation();

        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
        const homeNode = list.find(n => n && n.id === "Home");
        if (!homeNode) return;

        const nameInput = document.getElementById('gcs_port_name_input');
        const hInput = document.getElementById('gcs_port_cam_height');
        const pInput = document.getElementById('gcs_port_cam_pitch');
        const hdgInput = document.getElementById('gcs_port_cam_heading');

        const inputName = nameInput ? nameInput.value.trim() : "";
        if (!inputName || inputName === "#라인") {
            showPortToast("⚠️ '#라인' 대신 고유한 이름을 입력한 후 저장해 주세요.", true);
            if (nameInput) { nameInput.focus(); nameInput.select(); }
            return;
        }

        let ports = loadSavedPorts();
        const lineSelect = document.getElementById('drone-line-select');
        const selectedPortId = (lineSelect && lineSelect.value) ? lineSelect.value : (homeNode.portId || "");
        const selectedPortObj = ports.find(p => p.id === selectedPortId);
        // [saveBtn 클릭 핸들러 내부]
        // 문자열 "홈카드" 비교 제거 -> 오직 우클릭 메뉴 구분자(homeNode.isHomeCard)로만 판단
        const isHomeCardSave = Boolean(homeNode.isHomeCard === true || homeNode.portId === "home_unique_slot");

        // 일반 포트 저장 시 기존 포트명 중복 검사 (홈카드 슬롯 제외)
        const sameNamePort = ports.find(p => !isHomeCardItem(p) && p.name === inputName);
        if (sameNamePort && !isHomeCardSave && (!selectedPortObj || sameNamePort.id !== selectedPortObj.id)) {
            showPortToast(`⚠️ '${inputName}'은(는) 이미 등록된 포트명입니다. 다른 이름으로 변경해 주세요.`, true);
            if (nameInput) { nameInput.focus(); nameInput.select(); }
            return;
        }

        // 홈카드는 무조건 1장만 유지: 기존 홈카드가 이미 있으면 삭제 후 대체 여부 확인
        const existingHomeList = ports.filter(p => isHomeCardItem(p));
        if (isHomeCardSave && existingHomeList.length > 0) {
            const prevHomeName = existingHomeList[0].name || "홈카드";
            const isSameHomeId = (homeNode.portId && existingHomeList[0].id === homeNode.portId);
            const confirmMsg = isSameHomeId
                ? `기존 홈카드('${prevHomeName}') 정보를 현재 설정으로 덮어쓰시겠습니까?`
                : `홈카드는 1개만 등록할 수 있습니다.\n기존 홈카드('${prevHomeName}')를 삭제하고 '${inputName}'(으)로 대체하시겠습니까?`;

            if (!window.confirm(confirmMsg)) {
                return;
            }
            // 기존 홈카드 전부 제거 (유니크 보장)
            ports = ports.filter(p => !isHomeCardItem(p));
        }

        const camH = hInput ? Math.max(5, Math.round(parseFloat(hInput.value) || 26)) : window.getCurrentVWorldCamHeight();
        const camP = pInput ? Math.max(2, Math.min(89, Math.round(parseFloat(pInput.value) || 10))) : window.getCurrentVWorldCamPitch();
        const curHeading = hdgInput
            ? (((Math.round(parseFloat(hdgInput.value) || 0) % 360) + 360) % 360)
            : window.getCurrentVWorldCamHeading();
        const baseH = Math.round(parseFloat(homeNode.roofBase) || 0);

        const isUpdatingSamePort = (!isHomeCardSave && selectedPortObj && selectedPortObj.name === inputName);
        const targetId = isHomeCardSave
            ? "home_unique_slot"
            : (isUpdatingSamePort ? selectedPortObj.id : `port_${Date.now()}`);

        // sim-manager.js -> saveBtn 핸들러 내부
        let exactCamLon = homeNode.exactCam ? homeNode.exactCam.lon : null;
        let exactCamLat = homeNode.exactCam ? homeNode.exactCam.lat : null;
        let exactCamAlt = homeNode.exactCam ? homeNode.exactCam.alt : null;

        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.camera) {
            const cPos = ws3d.viewer.camera.positionCartographic;
            if (cPos) {
                exactCamLon = Cesium.Math.toDegrees(cPos.longitude);
                exactCamLat = Cesium.Math.toDegrees(cPos.latitude);
                exactCamAlt = cPos.height;
            }
        }

        // sim-manager.js -> saveBtn 핸들러 내부
        const exactCamSnapshot = window.captureExactCameraSnapshot() || homeNode.exactCam || null;

        const portPayload = {
            id: targetId,
            name: inputName,
            portName: inputName,
            isHomeCard: isHomeCardSave,
            lon: parseFloat(homeNode.lon),
            lat: parseFloat(homeNode.lat),
            roofBase: baseH,
            alt: baseH + 10,
            camHeight: camH,
            camPitch: camP,
            heading_deg: curHeading,
            exactCam: exactCamSnapshot
        };

        if (isHomeCardSave) {
            // 홈카드는 무조건 배열 최상단(0번)에 1장만 삽입
            ports.unshift(portPayload);
        } else if (isUpdatingSamePort) {
            const idx = ports.findIndex(p => p.id === targetId);
            if (idx >= 0) ports[idx] = portPayload;
        } else {
            ports.push(portPayload);
        }

        savePortsToStorage(ports);

        homeNode.portId = targetId;
        homeNode.portName = inputName;
        homeNode.isHomeCard = isHomeCardSave;
        homeNode.camHeight = camH;
        homeNode.camPitch = camP;
        homeNode.heading_deg = curHeading;

        window.updateDroneLineOptions(targetId);
        if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
        if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();

        showPortToast(isHomeCardSave
            ? `🏠 홈카드 '${inputName}'이(가) 최상단에 저장되었습니다.`
            : (isUpdatingSamePort ? `✅ '${inputName}' 포트 설정이 업데이트되었습니다.` : `✅ 새 포트 '${inputName}'이(가) 추가되었습니다.`));
        return;
    }
    // 2) [🗑️ 삭제] 버튼 클릭 (작업 중인 카드만 정확히 삭제, 미저장 작업 시 기존 Select Box 포트 보호)
    const delBtn = e.target.closest(".gcs-home-delete-btn");
    if (delBtn) {
        e.stopImmediatePropagation();

        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
        const homeNode = list.find(n => n && n.id === "Home");
        const targetPortId = (homeNode && homeNode.portId) ? homeNode.portId : "";

        // 현재 작업 중인 Home 카드 및 지도의 마커 제거
        if (window.GcsApp && window.GcsApp.state && Array.isArray(window.GcsApp.state.waypointList)) {
            window.GcsApp.state.waypointList = window.GcsApp.state.waypointList.filter(n => n && n.id !== "Home");
            window.waypointList = window.GcsApp.state.waypointList;
        }
        if (typeof window.clearGcsSimulationResiduals === "function") {
            window.clearGcsSimulationResiduals();
        }
        if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
        if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();

        // 케이스 A: 저장 전 작업 중이던 미저장 카드인 경우 -> 기존 저장 포트는 건드리지 않음
        if (!targetPortId) {
            const lineSelect = document.getElementById('drone-line-select');
            const prevSelectedId = lineSelect ? lineSelect.value : "";
            if (prevSelectedId && typeof window.onSelectDroneLine === "function") {
                window.onSelectDroneLine(prevSelectedId);
            }
            showPortToast("🗑️ 작업 중인 임시 카드를 취소했습니다.", true);
            return;
        }

        // 케이스 B: 이미 저장된 포트를 삭제하는 경우 -> 해당 targetPortId만 정확히 삭제
        const ports = loadSavedPorts().filter(p => p.id !== targetPortId);
        savePortsToStorage(ports);

        const nextPortId = ports.length > 0 ? ports[0].id : '';
        window.updateDroneLineOptions(nextPortId);

        if (nextPortId && typeof window.onSelectDroneLine === "function") {
            window.onSelectDroneLine(nextPortId);
        }

        showPortToast("🗑️ 선택한 포트가 삭제되었습니다.", true);
        return;
    }
}, true);
if (typeof window.handleLogin !== 'function') {
    window.handleLogin = function () { alert('로그인 창을 호출합니다.'); };
}


document.addEventListener("DOMContentLoaded", () => {
    const lineSelect = document.getElementById('drone-line-select');
    if (lineSelect) {
        lineSelect.addEventListener('change', function () {
            if (this.value) {
                window.onSelectDroneLine(this.value);
            }
        });
    }

    // 상단 드론 그룹(세종드론 외) 변경 시 해당 그룹의 포트 목록을 서버 DB에서 즉시 불러오기
    const groupSelect = document.getElementById('drone-group-select');
    if (groupSelect) {
        groupSelect.addEventListener('change', function () {
            window.fetchAndApplyPortsFromServer(this.value);
        });
    }

    // 초기 부팅 시 FastAPI 서버 DB에서 포트 목록 로드
    window.fetchAndApplyPortsFromServer();
});


// =========================================================================
// [Part 3] 1종 실기시험장 규격 작도 (홈카드일 때는 H패드 생략 & 대형 텍스트만 표시)
// =========================================================================
(function hookHomeGroundMarkerRender() {
    if (typeof window.rebuildGcsPipelineAndLabels !== "function") {
        setTimeout(hookHomeGroundMarkerRender, 100);
        return;
    }
    if (window.rebuildGcsPipelineAndLabels._isGroundMarkerHooked) return;

    const PORT_CORE_IDS = [
        'GCS_HOME_GROUND_TRIANGLE',
        'GCS_HOME_GROUND_SQUARE_2X2',
        'GCS_HOME_GROUND_HEADING_DOT',
        'GCS_HOME_GROUND_HEADING_LINE',
        // 'GCS_HOME_GROUND_CENTER_DOT',
        'GCS_HOME_GROUND_PORT_TITLE',
        'GCS_HOME_GROUND_DRONE_MODEL'
    ];

    const COURSE_ONLY_IDS = [
        'GCS_TS1_OUTER_FRAME',
        'GCS_TS1_VERTICAL_AXIS',
        'GCS_TS1_HORIZONTAL_AXIS',
        'GCS_TS1_CIRCLE_R75',
        'GCS_TS1_TRIANGLE_FLIGHT',
        'GCS_TS1_BOX_P',
        'GCS_TS1_BOX_F_LEFT',
        'GCS_TS1_BOX_F_RIGHT',
        'GCS_TS1_POINT_A',
        'GCS_TS1_POINT_B',
        'GCS_TS1_POINT_C',
        'GCS_TS1_POINT_D',
        'GCS_TS1_POINT_E'
    ];

    const ALL_CUSTOM_IDS = [...PORT_CORE_IDS, ...COURSE_ONLY_IDS];

    window.toggleTestCourseLayer = function (isChecked) {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
        COURSE_ONLY_IDS.forEach(id => {
            const ent = ws3d.viewer.entities.getById(id);
            if (ent) ent.show = !!isChecked;
        });
        ws3d.viewer.scene.requestRender();
    };

    // sim-manager.js -> [Part 3] clearCustomHomeGroundEntities 내부 교체
    function clearCustomHomeGroundEntities(viewer) {
        const isManualFlying = Boolean(window._gcsManualPoseRef && window._gcsManualPoseRef.active);

        [...ALL_CUSTOM_IDS, 'GCS_HOME_GROUND_DRONE_ARMS_1', 'GCS_HOME_GROUND_DRONE_ARMS_2'].forEach(id => {
            // 수동비행 중일 때는 비행 중인 단일 드론 모델을 절대 삭제하지 않음
            if (isManualFlying && id === 'GCS_HOME_GROUND_DRONE_MODEL') return;

            const ent = viewer.entities.getById(id);
            if (ent) viewer.entities.remove(ent);
        });
    }

    function renderCustomHomeGroundMarkers(viewer, homeNode) {
        clearCustomHomeGroundEntities(viewer);
        if (!homeNode) return;

        const lon = parseFloat(homeNode.lon);
        const lat = parseFloat(homeNode.lat);
        if (isNaN(lon) || isNaN(lat)) return;

        // [3. renderCustomHomeGroundMarkers 내부]
        // 문자열 "홈카드" 비교 제거 -> 오직 구분자 플래그로만 판단
        const isHomeCardOnly = Boolean(homeNode.isHomeCard === true || homeNode.portId === "home_unique_slot");
        const displayTitle = (homeNode.portName && homeNode.portName !== "#라인") ? homeNode.portName : "홈";

        // 1) 이전에 그려진 전체 포트 일괄 마커 정리
        if (Array.isArray(window._gcsAllPortsOverviewEntities)) {
            window._gcsAllPortsOverviewEntities.forEach(ent => {
                if (ent && viewer.entities.contains(ent)) viewer.entities.remove(ent);
            });
        }
        window._gcsAllPortsOverviewEntities = [];

        // 2) 홈카드인 경우: 홈카드 대형 제목 + 저장된 모든 포트(H패드, 방향, 포트명)를 지도에 모두 표시
        if (isHomeCardOnly) {
            viewer.entities.add({
                id: 'GCS_HOME_GROUND_PORT_TITLE',
                position: Cesium.Cartesian3.fromDegrees(lon, lat, 0),
                label: {
                    text: displayTitle,
                    font: '900 34px "Malgun Gothic", sans-serif',
                    fillColor: Cesium.Color.YELLOW,
                    outlineColor: Cesium.Color.BLACK,
                    outlineWidth: 6,
                    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                    heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
                    verticalOrigin: Cesium.VerticalOrigin.CENTER,
                    horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });

            // 저장된 모든 일반 포트 목록 순회 렌더링
            const allPorts = loadSavedPorts().filter(p => p && !isHomeCardItem(p));
            allPorts.forEach(port => {
                const pLon = parseFloat(port.lon);
                const pLat = parseFloat(port.lat);
                if (isNaN(pLon) || isNaN(pLat)) return;

                const pHdg = ((Math.round(parseFloat(port.heading_deg) || 0) % 360) + 360) % 360;
                const pRad = Cesium.Math.toRadians(pHdg);
                const pLatScale = 111320.0;
                const pLonScale = 111320.0 * Math.cos(Cesium.Math.toRadians(pLat));

                const pToGround = (fwdM, rightM) => {
                    const dN = fwdM * Math.cos(pRad) - rightM * Math.sin(pRad);
                    const dE = fwdM * Math.sin(pRad) + rightM * Math.cos(pRad);
                    return Cesium.Cartesian3.fromDegrees(pLon + (dE / pLonScale), pLat + (dN / pLatScale), 0);
                };

                // 2m x 2m 노란색 H 패드 사각형
                window._gcsAllPortsOverviewEntities.push(
                    viewer.entities.add({
                        polyline: {
                            positions: [
                                pToGround(1.0, 1.0), pToGround(1.0, -1.0),
                                pToGround(-1.0, -1.0), pToGround(-1.0, 1.0),
                                pToGround(1.0, 1.0)
                            ],
                            width: 3.5,
                            clampToGround: true,
                            material: Cesium.Color.YELLOW
                        }
                    })
                );

                // 주황색 기수 방향 삼각형
                const pTip = pToGround(0.85, 0.0);
                const pRearL = pToGround(-0.65, -0.65);
                const pRearR = pToGround(-0.65, 0.65);
                window._gcsAllPortsOverviewEntities.push(
                    viewer.entities.add({
                        polyline: {
                            positions: [pTip, pRearL, pRearR, pTip],
                            width: 3.0,
                            clampToGround: true,
                            material: Cesium.Color.ORANGE
                        }
                    })
                );

                // 중심 핑크 포인트
                window._gcsAllPortsOverviewEntities.push(
                    viewer.entities.add({
                        position: pToGround(0.0, 0.0),
                        point: {
                            pixelSize: 9,
                            color: Cesium.Color.DEEPPINK,
                            outlineColor: Cesium.Color.WHITE,
                            outlineWidth: 2,
                            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
                            disableDepthTestDistance: Number.POSITIVE_INFINITY
                        }
                    })
                );

                // 패드 하단 대형 포트명 라벨
                const pTitle = (port.name && port.name !== "#라인") ? `H (${port.name})` : "H";
                window._gcsAllPortsOverviewEntities.push(
                    viewer.entities.add({
                        position: pToGround(-1.45, 0.0),
                        label: {
                            text: pTitle,
                            font: '900 22px "Malgun Gothic", sans-serif',
                            fillColor: Cesium.Color.YELLOW,
                            outlineColor: Cesium.Color.BLACK,
                            outlineWidth: 5,
                            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
                            verticalOrigin: Cesium.VerticalOrigin.TOP,
                            horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
                            pixelOffset: new Cesium.Cartesian2(0, 6),
                            disableDepthTestDistance: Number.POSITIVE_INFINITY
                        }
                    })
                );
            });

            return;
        }

        // sim-manager.js -> [Part 3] renderCustomHomeGroundMarkers 내부
        let courseFixedHeadingDeg = 0;
        const lineSelect = document.getElementById('drone-line-select');
        const activePortId = homeNode.portId || (lineSelect && !homeNode._isFreshAimedPort ? lineSelect.value : "");

        if (homeNode._isFreshAimedPort && homeNode.fixedCourseHeading !== undefined) {
            // 조준선으로 방금 클릭 배치한 포트는 조준 당시 각도를 최우선 고정
            courseFixedHeadingDeg = parseFloat(homeNode.fixedCourseHeading) || 0;
        } else if (activePortId) {
            const savedPort = loadSavedPorts().find(p => p.id === activePortId);
            if (savedPort && savedPort.heading_deg !== undefined) {
                courseFixedHeadingDeg = parseFloat(savedPort.heading_deg) || 0;
            }
        } else if (homeNode.fixedCourseHeading !== undefined) {
            courseFixedHeadingDeg = parseFloat(homeNode.fixedCourseHeading) || 0;
        } else {
            courseFixedHeadingDeg = parseFloat(homeNode.heading_deg) || 0;
        }

        const headingDeg = ((parseFloat(courseFixedHeadingDeg) % 360) + 360) % 360;
        const headRad = Cesium.Math.toRadians(headingDeg);

        const mPerDegLat = 111320.0;
        const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(lat));

        const toGroundCartesian = (fwdMeters, rightMeters) => {
            const dNorth = fwdMeters * Math.cos(headRad) - rightMeters * Math.sin(headRad);
            const dEast = fwdMeters * Math.sin(headRad) + rightMeters * Math.cos(headRad);
            return Cesium.Cartesian3.fromDegrees(lon + (dEast / mPerDegLon), lat + (dNorth / mPerDegLat), 0);
        };

        const create2x2BoxPositions = (centerFwd, centerRight) => [
            toGroundCartesian(centerFwd + 1.0, centerRight + 1.0),
            toGroundCartesian(centerFwd + 1.0, centerRight - 1.0),
            toGroundCartesian(centerFwd - 1.0, centerRight - 1.0),
            toGroundCartesian(centerFwd - 1.0, centerRight + 1.0),
            toGroundCartesian(centerFwd + 1.0, centerRight + 1.0)
        ];

        const courseCheckEl = document.getElementById('gcs_test_course_check');
        const isCourseVisible = courseCheckEl ? courseCheckEl.checked : true;

        viewer.entities.add({
            id: 'GCS_TS1_OUTER_FRAME',
            show: isCourseVisible,
            polyline: {
                positions: [
                    toGroundCartesian(52.0, 15.0), toGroundCartesian(52.0, -15.0),
                    toGroundCartesian(-17.0, -15.0), toGroundCartesian(-17.0, 15.0),
                    toGroundCartesian(52.0, 15.0)
                ],
                width: 2.5, clampToGround: true, material: Cesium.Color.WHITE.withAlpha(0.85)
            }
        });

        viewer.entities.add({
            id: 'GCS_TS1_VERTICAL_AXIS',
            show: isCourseVisible,
            polyline: {
                positions: [toGroundCartesian(-15.0, 0.0), toGroundCartesian(47.5, 0.0)],
                width: 2.5, clampToGround: true, material: Cesium.Color.WHITE.withAlpha(0.9)
            }
        });

        viewer.entities.add({
            id: 'GCS_TS1_HORIZONTAL_AXIS',
            show: isCourseVisible,
            polyline: {
                positions: [toGroundCartesian(7.5, -7.5), toGroundCartesian(7.5, 7.5)],
                width: 2.5, clampToGround: true, material: Cesium.Color.WHITE.withAlpha(0.9)
            }
        });

        const circlePoints = [];
        for (let deg = 0; deg <= 360; deg += 5) {
            const rad = Cesium.Math.toRadians(deg);
            circlePoints.push(toGroundCartesian(7.5 + 7.5 * Math.cos(rad), 7.5 * Math.sin(rad)));
        }
        viewer.entities.add({
            id: 'GCS_TS1_CIRCLE_R75',
            show: isCourseVisible,
            polyline: {
                positions: circlePoints, width: 3.0, clampToGround: true, material: Cesium.Color.LIGHTGRAY.withAlpha(0.95)
            }
        });

        // 5. 삼각비행 경로 (밑변: 좌측 B[전방 7.5m, -7.5m] <-> 우측 D[전방 7.5m, +7.5m], 꼭짓점: 상단 C[전방 15m, 0m])
        viewer.entities.add({
            id: 'GCS_TS1_TRIANGLE_FLIGHT',
            show: isCourseVisible,
            polyline: {
                positions: [
                    toGroundCartesian(7.5, -7.5),  // B (좌측)
                    toGroundCartesian(15.0, 0.0),  // C (상단 꼭짓점)
                    toGroundCartesian(7.5, 7.5),   // D (우측)
                    toGroundCartesian(7.5, -7.5)   // B (밑변 닫기)
                ],
                width: 3.0,
                clampToGround: true,
                material: new Cesium.PolylineDashMaterialProperty({
                    color: Cesium.Color.CYAN.withAlpha(0.95),
                    dashLength: 14.0
                })
            }
        });

        viewer.entities.add({
            id: 'GCS_TS1_BOX_P',
            show: isCourseVisible,
            position: toGroundCartesian(-15.0, 0.0),
            polyline: { positions: create2x2BoxPositions(-15.0, 0.0), width: 3.0, clampToGround: true, material: Cesium.Color.LIMEGREEN },
            label: {
                text: 'P (조종자 위치)', font: 'bold 13px "Malgun Gothic", sans-serif', fillColor: Cesium.Color.LIMEGREEN,
                outlineColor: Cesium.Color.BLACK, outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                heightReference: Cesium.HeightReference.CLAMP_TO_GROUND, verticalOrigin: Cesium.VerticalOrigin.TOP,
                pixelOffset: new Cesium.Cartesian2(0, 12), disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });

        // 7. 비상착륙장 F (좌 -7.5m, 우 +7.5m) -> 'F' 만 표기
        [
            { id: 'GCS_TS1_BOX_F_LEFT', right: -7.5, text: 'F' },
            { id: 'GCS_TS1_BOX_F_RIGHT', right: 7.5, text: 'F' }
        ].forEach(f => {
            viewer.entities.add({
                id: f.id, show: isCourseVisible, position: toGroundCartesian(0.0, f.right),
                polyline: { positions: create2x2BoxPositions(0.0, f.right), width: 3.0, clampToGround: true, material: Cesium.Color.ORANGERED },
                label: {
                    text: f.text, font: 'bold 13px "Malgun Gothic", sans-serif', fillColor: Cesium.Color.ORANGERED,
                    outlineColor: Cesium.Color.BLACK, outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                    heightReference: Cesium.HeightReference.CLAMP_TO_GROUND, verticalOrigin: Cesium.VerticalOrigin.TOP,
                    pixelOffset: new Cesium.Cartesian2(0, 12), disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
        });

        // 8. 주요 코스 포인트 (A 표기용 점은 유지하고 텍스트는 'A'만 표기)
        const coursePoints = [
            { id: 'GCS_TS1_POINT_A', fwd: 7.5, right: 0.0, text: 'A', color: Cesium.Color.YELLOW, offset: new Cesium.Cartesian2(-18, 10) },
            { id: 'GCS_TS1_POINT_B', fwd: 7.5, right: -7.5, text: 'B', color: Cesium.Color.BLACK, outline: Cesium.Color.WHITE, offset: new Cesium.Cartesian2(-18, 8) },
            { id: 'GCS_TS1_POINT_C', fwd: 15.0, right: 0.0, text: 'C', color: Cesium.Color.ORANGERED, offset: new Cesium.Cartesian2(-18, -8) },
            { id: 'GCS_TS1_POINT_D', fwd: 7.5, right: 7.5, text: 'D', color: Cesium.Color.BLACK, outline: Cesium.Color.WHITE, offset: new Cesium.Cartesian2(18, 8) },
            { id: 'GCS_TS1_POINT_E', fwd: 47.5, right: 0.0, text: 'E (40m)', color: Cesium.Color.ORANGERED, offset: new Cesium.Cartesian2(0, -14) }
        ];

        coursePoints.forEach(pt => {
            viewer.entities.add({
                id: pt.id, show: isCourseVisible, position: toGroundCartesian(pt.fwd, pt.right),
                point: {
                    pixelSize: 13, color: pt.color, outlineColor: pt.outline || Cesium.Color.BLACK, outlineWidth: 2,
                    heightReference: Cesium.HeightReference.CLAMP_TO_GROUND, disableDepthTestDistance: Number.POSITIVE_INFINITY
                },
                label: {
                    text: pt.text, font: '900 13px "Malgun Gothic", sans-serif',
                    fillColor: pt.color === Cesium.Color.BLACK ? Cesium.Color.WHITE : pt.color,
                    outlineColor: Cesium.Color.BLACK, outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                    heightReference: Cesium.HeightReference.CLAMP_TO_GROUND, pixelOffset: pt.offset,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
        });
        viewer.entities.add({
            id: 'GCS_HOME_GROUND_SQUARE_2X2',
            polyline: { positions: create2x2BoxPositions(0.0, 0.0), width: 3.5, clampToGround: true, material: Cesium.Color.YELLOW }
        });
        const triTip = toGroundCartesian(0.85, 0.0);
        const triRearLeft = toGroundCartesian(-0.65, -0.65);
        const triRearRight = toGroundCartesian(-0.65, 0.65);
        viewer.entities.add({
            id: 'GCS_HOME_GROUND_TRIANGLE',
            polyline: { positions: [triTip, triRearLeft, triRearRight, triTip], width: 3.0, clampToGround: true, material: Cesium.Color.ORANGE }
        });

        // viewer.entities.add({
        //     id: 'GCS_HOME_GROUND_CENTER_DOT',
        //     position: toGroundCartesian(0.0, 0.0),
        //     point: {
        //         pixelSize: 10, color: Cesium.Color.DEEPPINK, outlineColor: Cesium.Color.WHITE, outlineWidth: 2,
        //         heightReference: Cesium.HeightReference.CLAMP_TO_GROUND, disableDepthTestDistance: Number.POSITIVE_INFINITY
        //     }
        // });

        // 1) 실제 지형 표면 높이 조회 (스키드 지면 밀착 및 기수 화살표 띄움 기준)
        const centerCarto = Cesium.Cartographic.fromDegrees(lon, lat);
        const sampledTerrainH = (viewer.scene && viewer.scene.globe)
            ? viewer.scene.globe.getHeight(centerCarto)
            : NaN;
        const exactGroundAlt = (typeof sampledTerrainH === "number" && !isNaN(sampledTerrainH))
            ? sampledTerrainH
            : (parseFloat(homeNode.roofBase) || 0);

        // 2) 기수 방향 화살표 복구 (지형에 묻히지 않도록 지면 +0.15m 위에 시안색 화살표 출력)
        const arrowStart = toGroundCartesian(0.4, 0.0);
        const arrowEnd = toGroundCartesian(2.6, 0.0);
        const startCarto = Cesium.Cartographic.fromCartesian(arrowStart);
        const endCarto = Cesium.Cartographic.fromCartesian(arrowEnd);

        viewer.entities.add({
            id: 'GCS_HOME_GROUND_HEADING_LINE',
            polyline: {
                positions: [
                    Cesium.Cartesian3.fromRadians(startCarto.longitude, startCarto.latitude, exactGroundAlt + 0.15),
                    Cesium.Cartesian3.fromRadians(endCarto.longitude, endCarto.latitude, exactGroundAlt + 0.15)
                ],
                width: 8.0,
                material: new Cesium.PolylineArrowMaterialProperty(Cesium.Color.CYAN),
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });

        viewer.entities.add({
            id: 'GCS_HOME_GROUND_HEADING_DOT',
            position: Cesium.Cartesian3.fromRadians(endCarto.longitude, endCarto.latitude, exactGroundAlt + 0.18),
            point: {
                pixelSize: 8,
                color: Cesium.Color.CYAN,
                outlineColor: Cesium.Color.BLACK,
                outlineWidth: 2,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });

        // 3) 스키드가 지면에 딱 닿도록 모델 수직 오프셋(-0.85m) 보정 + 프로펠러 노드 회전 연결
        const skidGroundedAlt = exactGroundAlt - 0.60;
        const droneOrigin = Cesium.Cartesian3.fromDegrees(lon, lat, skidGroundedAlt);
        const hpr = new Cesium.HeadingPitchRoll(Cesium.Math.toRadians(headingDeg), 0.0, 0.0);
        const droneOrientation = Cesium.Transforms.headingPitchRollQuaternion(droneOrigin, hpr);
        const isFlying = !!(window.gcsSimulatedDroneEntity || (window._gcsManualPoseRef && window._gcsManualPoseRef.active));

        if (viewer.clock) {
            viewer.clock.shouldAnimate = true;
        }

        // sim-manager.js -> [Part 3] renderCustomHomeGroundMarkers 내부 (GCS_HOME_GROUND_DRONE_MODEL 생성 직전)
        if (!viewer.entities.getById('GCS_HOME_GROUND_DRONE_MODEL')) {
            const groundDroneEnt = viewer.entities.add({
                id: 'GCS_HOME_GROUND_DRONE_MODEL',
                show: !isFlying,
                position: droneOrigin,
                orientation: droneOrientation,
                model: {
                    uri: "/static/assets/hexa-sb-logo.glb",
                    scale: 0.15,
                    minimumPixelSize: 35,
                    maximumScale: 50,
                    runAnimations: true
                }
            });
            window._gcsActivePropModelEntity = groundDroneEnt;
        }


        const bigPortName = (homeNode.portName && homeNode.portName !== "#라인")
            ? "H (" + homeNode.portName + ")"
            : "H";

        viewer.entities.add({
            id: 'GCS_HOME_GROUND_PORT_TITLE',
            position: toGroundCartesian(-1.45, 0.0),
            label: {
                text: bigPortName,
                font: '900 28px "Malgun Gothic", sans-serif',
                fillColor: Cesium.Color.YELLOW,
                outlineColor: Cesium.Color.BLACK,
                outlineWidth: 5,
                style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
                verticalOrigin: Cesium.VerticalOrigin.TOP,
                horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
                pixelOffset: new Cesium.Cartesian2(0, 6),
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });
    }

    const origRebuild = window.rebuildGcsPipelineAndLabels;
    window.rebuildGcsPipelineAndLabels = function () {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) {
            return origRebuild.apply(this, arguments);
        }
        const viewer = ws3d.viewer;
        const beforeIds = new Set(viewer.entities.values.map(e => e.id));
        origRebuild.apply(this, arguments);
        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
        const homeNode = list.find(n => n && n.id === "Home");
        const hLon = homeNode ? parseFloat(homeNode.lon) : NaN;
        const hLat = homeNode ? parseFloat(homeNode.lat) : NaN;
        const toRemove = [];
        viewer.entities.values.forEach(ent => {
            if (beforeIds.has(ent.id) || ALL_CUSTOM_IDS.includes(ent.id)) return;
            const idStr = String(ent.id || "").toLowerCase();
            if (idStr.includes("home")) {
                toRemove.push(ent);
                return;
            }
            if (!isNaN(hLon) && !isNaN(hLat)) {
                let samplePos = null;
                if (ent.position && typeof ent.position.getValue === "function") {
                    samplePos = ent.position.getValue(Cesium.JulianDate.now());
                } else if (ent.polyline && ent.polyline.positions) {
                    const posArr = typeof ent.polyline.positions.getValue === "function"
                        ? ent.polyline.positions.getValue(Cesium.JulianDate.now())
                        : ent.polyline.positions;
                    if (Array.isArray(posArr) && posArr.length > 0) samplePos = posArr[0];
                }
                if (samplePos) {
                    const c = Cesium.Cartographic.fromCartesian(samplePos);
                    const eLon = Cesium.Math.toDegrees(c.longitude);
                    const eLat = Cesium.Math.toDegrees(c.latitude);
                    const distApprox = Math.hypot((eLon - hLon) * 88000, (eLat - hLat) * 111320);
                    if (distApprox < 25.0) {
                        toRemove.push(ent);
                    }
                }
            }
        });
        toRemove.forEach(ent => viewer.entities.remove(ent));
        renderCustomHomeGroundMarkers(viewer, homeNode);
        viewer.scene.requestRender();
    };
    window.rebuildGcsPipelineAndLabels._isGroundMarkerHooked = true;
})();


// =========================================================================
// [Part 4] 가상조종기(FlySky 수동비행) 헤딩 일치화 & 카메라 급변 방지
// =========================================================================
(function syncManualFlightHeadingAndSmoothCamera() {
    let wasManualFlying = false;
    let lastDronePos = null;
    document.addEventListener("click", function (e) {
        const btnText = (e.target && e.target.textContent) ? e.target.textContent.trim() : "";
        if (btnText === "이륙") {
            const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
            const homeNode = list.find(n => n && n.id === "Home");
            if (!homeNode) return;
            let padHeadingDeg = parseFloat(homeNode.fixedCourseHeading);
            if (isNaN(padHeadingDeg)) {
                const lineSelect = document.getElementById('drone-line-select');
                const activePortId = lineSelect ? lineSelect.value : (homeNode.portId || "");
                const savedPort = activePortId ? loadSavedPorts().find(p => p.id === activePortId) : null;
                padHeadingDeg = savedPort ? parseFloat(savedPort.heading_deg) : (parseFloat(homeNode.heading_deg) || 0);
            }
            padHeadingDeg = ((Math.round(padHeadingDeg) % 360) + 360) % 360;
            const padHeadingRad = Cesium.Math.toRadians(padHeadingDeg);
            homeNode.heading_deg = padHeadingDeg;
            homeNode.heading_rad = padHeadingRad;
            homeNode.heading_H = padHeadingRad;
            homeNode.fixedCourseHeading = padHeadingDeg;
            window._manualFlightInitHeadingDeg = padHeadingDeg;
            window._manualFlightInitHeadingRad = padHeadingRad;
            if (window.GcsApp && window.GcsApp.state) {
                window.GcsApp.state.droneHeadingDeg = padHeadingDeg;
                window.GcsApp.state.droneHeadingRad = padHeadingRad;
            }
        }
    }, true);
    setInterval(() => {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
        const viewer = ws3d.viewer;
        const manualDrone = viewer.entities.values.find(ent =>
            ent && ent.label && ent.label.text && String(ent.label.text.getValue(Cesium.JulianDate.now())).includes("FlySky")
        );
        if (manualDrone) {
            const now = Cesium.JulianDate.now();
            const curPos = manualDrone.position ? manualDrone.position.getValue(now) : null;
            if (!wasManualFlying) {
                wasManualFlying = true;
                lastDronePos = curPos ? Cesium.Cartesian3.clone(curPos) : null;
                if (viewer.camera._currentFlight) viewer.camera.cancelFlight();
                viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
                if (curPos && window._manualFlightInitHeadingDeg !== undefined) {
                    // 수정 (- 90 제거):
                    const hpr = new Cesium.HeadingPitchRoll(Cesium.Math.toRadians(headingDeg), 0.0, 0.0);
                    manualDrone.orientation = Cesium.Transforms.headingPitchRollQuaternion(curPos, hpr);
                }
                return;
            }
            if (curPos && lastDronePos) {
                const delta = Cesium.Cartesian3.subtract(curPos, lastDronePos, new Cesium.Cartesian3());
                const moveDist = Cesium.Cartesian3.magnitude(delta);
                if (moveDist > 0.01 && moveDist < 5.0) {
                    viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
                    Cesium.Cartesian3.add(viewer.camera.position, delta, viewer.camera.position);
                }
                lastDronePos = Cesium.Cartesian3.clone(curPos);
            }
        } else {
            wasManualFlying = false;
            lastDronePos = null;
        }
    }, 30);
})();

// =========================================================================
// [Part 5] 열십자 조준선 + 시설배치도 전체 실시간 프리뷰 및 동일 각도 확정 모듈
// =========================================================================
(function initPortCrosshairPlacement() {
    let isAiming = false;
    let pendingMode = "NEWPORT";
    let lastMouseX = 0;
    let lastMouseY = 0;
    let aimedHeadingDeg = 0;

    let crosshairOverlay = null;
    let hLine = null;
    let vLine = null;
    let centerRing = null;
    let guideTip = null;
    let groundPreviewEntities = [];

    function createCrosshairElements() {
        if (crosshairOverlay) return;

        crosshairOverlay = document.createElement("div");
        crosshairOverlay.id = "gcs_port_crosshair_overlay";
        crosshairOverlay.style.cssText = "position:fixed; inset:0; pointer-events:none; z-index:99998; display:none;";

        // 가는 가로 조준선
        hLine = document.createElement("div");
        hLine.style.cssText = "position:fixed; left:0; width:100vw; height:1px; background:rgba(250, 204, 21, 0.8); box-shadow:0 0 3px rgba(0,0,0,0.9); transform:translateY(-50%);";

        // 가는 세로 조준선
        vLine = document.createElement("div");
        vLine.style.cssText = "position:fixed; top:0; height:100vh; width:1px; background:rgba(250, 204, 21, 0.8); box-shadow:0 0 3px rgba(0,0,0,0.9); transform:translateX(-50%);";

        // 마우스 끝 중앙 조준 원
        centerRing = document.createElement("div");
        centerRing.style.cssText = "position:fixed; width:14px; height:14px; border:2px solid #ef4444; border-radius:50%; transform:translate(-50%, -50%); box-shadow:0 0 6px rgba(0,0,0,0.9);";

        guideTip = document.createElement("div");
        guideTip.style.cssText = "position:fixed; padding:4px 9px; background:rgba(15, 23, 42, 0.92); color:#facc15; border:1px solid #facc15; border-radius:4px; font-size:11.5px; font-weight:700; white-space:nowrap; transform:translate(14px, 14px); box-shadow:0 4px 12px rgba(0,0,0,0.6);";

        crosshairOverlay.appendChild(hLine);
        crosshairOverlay.appendChild(vLine);
        crosshairOverlay.appendChild(centerRing);
        crosshairOverlay.appendChild(guideTip);
        document.body.appendChild(crosshairOverlay);
    }

    function clearGroundPreview() {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
        groundPreviewEntities.forEach(ent => {
            if (ent && ws3d.viewer.entities.contains(ent)) {
                ws3d.viewer.entities.remove(ent);
            }
        });
        groundPreviewEntities = [];
    }

    function pickPureGroundCartographic(px, py) {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return null;
        const viewer = ws3d.viewer;
        const scene = viewer.scene;
        const winPos = new Cesium.Cartesian2(px, py);

        const ray = viewer.camera.getPickRay(winPos);
        let cartesian = ray ? scene.globe.pick(ray, scene) : null;
        if (!cartesian) {
            cartesian = viewer.camera.pickEllipsoid(winPos, scene.globe.ellipsoid);
        }
        return cartesian ? Cesium.Cartographic.fromCartesian(cartesian) : null;
    }

    function computeScreenVerticalLineHeadingDeg(px, py, centerCarto) {
        const upCarto = pickPureGroundCartographic(px, Math.max(5, py - 150));
        if (!centerCarto || !upCarto) {
            return window.getCurrentVWorldCamHeading();
        }

        const lon1 = Cesium.Math.toDegrees(centerCarto.longitude);
        const lat1 = Cesium.Math.toDegrees(centerCarto.latitude);
        const lon2 = Cesium.Math.toDegrees(upCarto.longitude);
        const lat2 = Cesium.Math.toDegrees(upCarto.latitude);

        const midLatRad = Cesium.Math.toRadians((lat1 + lat2) * 0.5);
        const dNorth = (lat2 - lat1) * 111320.0;
        const dEast = (lon2 - lon1) * 111320.0 * Math.cos(midLatRad);

        if (Math.hypot(dNorth, dEast) < 0.1) {
            return window.getCurrentVWorldCamHeading();
        }

        const deg = Math.round(Cesium.Math.toDegrees(Math.atan2(dEast, dNorth)) * 10) / 10;
        return ((deg % 360) + 360) % 360;
    }

    // 조준 중 마우스 끝을 따라 시설배치도 전체를 실시간으로 함께 띄움
    function updateGroundPreviewCourse(lon, lat, headingDeg) {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
        const viewer = ws3d.viewer;
        clearGroundPreview();

        const headRad = Cesium.Math.toRadians(headingDeg);
        const mPerDegLat = 111320.0;
        const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(lat));

        const toGround = (fwdM, rightM) => {
            const dN = fwdM * Math.cos(headRad) - rightM * Math.sin(headRad);
            const dE = fwdM * Math.sin(headRad) + rightM * Math.cos(headRad);
            return Cesium.Cartesian3.fromDegrees(lon + (dE / mPerDegLon), lat + (dN / mPerDegLat), 0);
        };

        const makeBox = (cFwd, cRight) => [
            toGround(cFwd + 1.0, cRight + 1.0),
            toGround(cFwd + 1.0, cRight - 1.0),
            toGround(cFwd - 1.0, cRight - 1.0),
            toGround(cFwd - 1.0, cRight + 1.0),
            toGround(cFwd + 1.0, cRight + 1.0)
        ];

        // 홈카드 모드일 때는 H 중심 십자축만 표시
        if (pendingMode === "HOMECARD") {
            groundPreviewEntities.push(
                viewer.entities.add({ polyline: { positions: [toGround(-15.0, 0.0), toGround(47.5, 0.0)], width: 2.5, clampToGround: true, material: Cesium.Color.YELLOW } }),
                viewer.entities.add({ polyline: { positions: [toGround(0.0, -15.0), toGround(0.0, 15.0)], width: 2.5, clampToGround: true, material: Cesium.Color.CYAN } })
            );
            viewer.scene.requestRender();
            return;
        }

        // 1) 시설배치도 외곽 프레임
        groundPreviewEntities.push(
            viewer.entities.add({
                polyline: {
                    positions: [
                        toGround(52.0, 15.0), toGround(52.0, -15.0),
                        toGround(-17.0, -15.0), toGround(-17.0, 15.0),
                        toGround(52.0, 15.0)
                    ],
                    width: 2.5, clampToGround: true, material: Cesium.Color.YELLOW.withAlpha(0.9)
                }
            })
        );

        // 2) 세로 중심축 (P[-15m] ~ E[+47.5m]) 및 가로축 (B ~ D)
        groundPreviewEntities.push(
            viewer.entities.add({ polyline: { positions: [toGround(-15.0, 0.0), toGround(47.5, 0.0)], width: 2.5, clampToGround: true, material: Cesium.Color.WHITE } }),
            viewer.entities.add({ polyline: { positions: [toGround(7.5, -7.5), toGround(7.5, 7.5)], width: 2.5, clampToGround: true, material: Cesium.Color.WHITE } })
        );

        // 3) 반경 7.5m 원주비행 원
        const circlePts = [];
        for (let deg = 0; deg <= 360; deg += 10) {
            const r = Cesium.Math.toRadians(deg);
            circlePts.push(toGround(7.5 + 7.5 * Math.cos(r), 7.5 * Math.sin(r)));
        }
        groundPreviewEntities.push(
            viewer.entities.add({ polyline: { positions: circlePts, width: 2.5, clampToGround: true, material: Cesium.Color.LIGHTGRAY } })
        );

        // 4) 삼각비행 파선 (B - C - D)
        groundPreviewEntities.push(
            viewer.entities.add({
                polyline: {
                    positions: [toGround(7.5, -7.5), toGround(15.0, 0.0), toGround(7.5, 7.5), toGround(7.5, -7.5)],
                    width: 2.5, clampToGround: true,
                    material: new Cesium.PolylineDashMaterialProperty({ color: Cesium.Color.CYAN, dashLength: 12.0 })
                }
            })
        );

        // 5) H 패드, 조종자 위치 P, 좌우 비상착륙장 F
        groundPreviewEntities.push(
            viewer.entities.add({ polyline: { positions: makeBox(0.0, 0.0), width: 3.5, clampToGround: true, material: Cesium.Color.YELLOW } }),
            viewer.entities.add({ polyline: { positions: makeBox(-15.0, 0.0), width: 2.5, clampToGround: true, material: Cesium.Color.LIMEGREEN } }),
            viewer.entities.add({ polyline: { positions: makeBox(0.0, -7.5), width: 2.5, clampToGround: true, material: Cesium.Color.ORANGERED } }),
            viewer.entities.add({ polyline: { positions: makeBox(0.0, 7.5), width: 2.5, clampToGround: true, material: Cesium.Color.ORANGERED } })
        );

        viewer.scene.requestRender();
    }

    function refreshAimingAt(x, y) {
        if (!isAiming || !crosshairOverlay) return;
        lastMouseX = x;
        lastMouseY = y;

        hLine.style.top = y + "px";
        vLine.style.left = x + "px";
        centerRing.style.left = x + "px";
        centerRing.style.top = y + "px";
        guideTip.style.left = x + "px";
        guideTip.style.top = y + "px";

        const vmap = document.getElementById("vmap");
        if (vmap) {
            const rect = vmap.getBoundingClientRect();
            const px = x - rect.left;
            const py = y - rect.top;
            const centerCarto = pickPureGroundCartographic(px, py);
            if (centerCarto) {
                const lon = Cesium.Math.toDegrees(centerCarto.longitude);
                const lat = Cesium.Math.toDegrees(centerCarto.latitude);
                aimedHeadingDeg = computeScreenVerticalLineHeadingDeg(px, py, centerCarto);
                guideTip.textContent = `🎯 배치 방위 ${Math.round(aimedHeadingDeg)}° (${window.getCompassDirText(aimedHeadingDeg)}) | 좌클릭 확정 (ESC 취소)`;
                updateGroundPreviewCourse(lon, lat, aimedHeadingDeg);
            }
        }
    }

    function bindCameraRotateSync() {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || !ws3d.viewer.camera) {
            setTimeout(bindCameraRotateSync, 300);
            return;
        }
        if (ws3d.viewer.camera._isCrosshairRotateBound) return;

        ws3d.viewer.camera.changed.addEventListener(function () {
            if (isAiming) {
                refreshAimingAt(lastMouseX, lastMouseY);
            }
        });
        ws3d.viewer.camera._isCrosshairRotateBound = true;
    }

    bindCameraRotateSync();
    function startCrosshairAiming(mode, startX, startY) {
        createCrosshairElements();
        isAiming = true;
        pendingMode = mode;
        crosshairOverlay.style.display = "block";
        document.body.style.cursor = "crosshair";
        const vmap = document.getElementById("vmap");
        if (vmap) vmap.style.cursor = "crosshair";
        refreshAimingAt(startX, startY);
    }
    function stopCrosshairAiming() {
        isAiming = false;
        if (crosshairOverlay) crosshairOverlay.style.display = "none";
        document.body.style.cursor = "";
        clearGroundPreview();
        const vmap = document.getElementById("vmap");
        if (vmap) vmap.style.cursor = "";
    }
    document.addEventListener("click", function (e) {
        const ctxMenu = document.getElementById("gcs_context_menu");
        if (!ctxMenu || !ctxMenu.contains(e.target)) return;
        const txt = (e.target.textContent || "").trim();
        const isHomeBtn = txt.indexOf("홈") !== -1;
        const isNewPortBtn = txt.indexOf("새포트") !== -1;
        if (!isHomeBtn && !isNewPortBtn) return;
        e.stopImmediatePropagation();
        e.preventDefault();
        ctxMenu.style.display = "none";
        startCrosshairAiming(isHomeBtn ? "HOMECARD" : "NEWPORT", e.clientX, e.clientY);
    }, true);
    document.addEventListener("mousemove", function (e) {
        if (!isAiming) return;
        refreshAimingAt(e.clientX, e.clientY);
    }, true);
    document.addEventListener("keydown", function (e) {
        if (isAiming && e.key === "Escape") {
            stopCrosshairAiming();
            if (typeof showPortToast === "function") showPortToast("취소되었습니다.", true);
        }
    }, true);
    document.addEventListener("click", function (e) {
        if (!isAiming || e.button !== 0) return;
        const vmap = document.getElementById("vmap");
        if (!vmap || !vmap.contains(e.target)) {
            stopCrosshairAiming();
            return;
        }
        e.stopImmediatePropagation();
        e.preventDefault();
        const rect = vmap.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const centerCarto = pickPureGroundCartographic(px, py);
        // 프리뷰에서 보고 있던 방위각(aimedHeadingDeg)을 그대로 확정
        const finalHeading = aimedHeadingDeg;
        stopCrosshairAiming();
        if (!centerCarto) return;
        const pickedLon = Cesium.Math.toDegrees(centerCarto.longitude);
        const pickedLat = Cesium.Math.toDegrees(centerCarto.latitude);
        _isAdjustingPortCamByUI = true;
        window._pendingHomeCardMode = pendingMode;
        if (typeof window.triggerGcsCommand === "function") {
            window.triggerGcsCommand(pickedLon, pickedLat, "home");
            const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
            const homeNode = list.find(n => n && n.id === "Home");
            if (homeNode) {
                homeNode._isFreshAimedPort = true;
                homeNode.heading_deg = finalHeading;
                homeNode.heading_rad = Cesium.Math.toRadians(finalHeading);
                homeNode.heading_H = homeNode.heading_rad;
                homeNode.fixedCourseHeading = finalHeading;
                if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
                if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
                setTimeout(() => {
                    const hdgInput = document.getElementById('gcs_port_cam_heading');
                    const hdgDirEl = document.getElementById('gcs_port_heading_dir');
                    if (hdgInput) hdgInput.value = Math.round(finalHeading);
                    if (hdgDirEl) hdgDirEl.textContent = window.getCompassDirText(finalHeading);
                    const nameInput = document.getElementById('gcs_port_name_input');
                    if (nameInput) {
                        nameInput.focus();
                        nameInput.select();
                    }
                    _isAdjustingPortCamByUI = false;
                }, 80);
            } else {
                _isAdjustingPortCamByUI = false;
            }
        } else {
            _isAdjustingPortCamByUI = false;
        }
    }, true);
})();

const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];

// =========================================================================
// [Part 6] 1종 실기평가 자동비행 경로 생성기 (지면 +5m 고도 & 화면 고정)
// =========================================================================
window.generateClass1TestCourseWaypoints = function () {
    const state = window.GcsApp && window.GcsApp.state;
    const list = (state && Array.isArray(state.waypointList)) ? state.waypointList : (window.waypointList || []);
    const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");

    if (!homeNode) {
        showPortToast("⚠️ 먼저 포트(Home)를 선택하거나 지도에 포트를 설정해 주세요.", true);
        return;
    }

    if (homeNode.isHomeCard === true || homeNode.portId === "home_unique_slot") {
        showPortToast("⚠️ 전경 홈카드가 아닌 실제 비행 포트(#1라인 등)를 선택한 뒤 실행해 주세요.", true);
        return;
    }

    // 현재 카메라 시점 스냅샷 보존 (코스 생성 및 시뮬레이션 중 화면 고정용)
    let lockedCamDest = null;
    let lockedCamOri = null;
    if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.camera) {
        const cam = ws3d.viewer.camera;
        lockedCamDest = Cesium.Cartesian3.clone(cam.position);
        lockedCamOri = { heading: cam.heading, pitch: cam.pitch, roll: cam.roll };
    }

    // 기존 시뮬레이션 잔여물 정리
    if (typeof window.clearGcsSimulationResiduals === "function") {
        window.clearGcsSimulationResiduals();
    }

    const baseLon = parseFloat(homeNode.lon);
    const baseLat = parseFloat(homeNode.lat);
    const groundH = Math.round(parseFloat(homeNode.roofBase) || 0);

    // 시설배치도([Part 3])와 동일한 방위각 우선순위 적용
    let courseHeadingDeg = parseFloat(homeNode.fixedCourseHeading);
    if (isNaN(courseHeadingDeg)) {
        const lineSelect = document.getElementById('drone-line-select');
        const activePortId = homeNode.portId || (lineSelect ? lineSelect.value : "");
        const savedPort = activePortId ? loadSavedPorts().find(p => p.id === activePortId) : null;
        courseHeadingDeg = savedPort ? parseFloat(savedPort.heading_deg) : (parseFloat(homeNode.heading_deg) || 0);
    }

    const headingDeg = ((parseFloat(courseHeadingDeg) % 360) + 360) % 360;
    const headRad = Cesium.Math.toRadians(headingDeg);

    const mPerDegLat = 111320.0;
    const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(baseLat));

    function toCourseLonLat(fwdMeters, rightMeters) {
        const dNorth = fwdMeters * Math.cos(headRad) - rightMeters * Math.sin(headRad);
        const dEast = fwdMeters * Math.sin(headRad) + rightMeters * Math.cos(headRad);
        return {
            lon: baseLon + (dEast / mPerDegLon),
            lat: baseLat + (dNorth / mPerDegLat)
        };
    }

    // 지면 기준 5m 실기 표준 비행고도 (삼각 정점은 7.5m)
    const cruiseAlt = groundH + 5.0;
    const apexAlt = groundH + 7.5;

    const ptH = { lon: baseLon, lat: baseLat };
    const ptA = toCourseLonLat(7.5, 0.0);    // A (호버링 / 원주 중심)
    const ptB = toCourseLonLat(7.5, -7.5);   // B (삼각 좌측)
    const ptC = toCourseLonLat(15.0, 0.0);   // C (삼각 상단 정점)
    const ptD = toCourseLonLat(7.5, 7.5);    // D (삼각 우측)
    const ptE = toCourseLonLat(47.5, 0.0);   // E (직진 40m 끝점)

    const circleWaypoints = [];
    const circleSteps = [
        { deg: 180, label: "원주비행 진입 (6시)" },
        { deg: 135, label: "원주비행 (4시반)" },
        { deg: 90, label: "원주비행 D (3시)" },
        { deg: 45, label: "원주비행 (1시반)" },
        { deg: 0, label: "원주비행 C (12시)" },
        { deg: 315, label: "원주비행 (10시반)" },
        { deg: 270, label: "원주비행 B (9시)" },
        { deg: 225, label: "원주비행 (7시반)" },
        { deg: 180, label: "원주비행 완료 (6시)" }
    ];
    circleSteps.forEach(st => {
        const rad = Cesium.Math.toRadians(st.deg);
        const pos = toCourseLonLat(7.5 + 7.5 * Math.cos(rad), 7.5 * Math.sin(rad));
        circleWaypoints.push({ pos: pos, alt: cruiseAlt, addr: st.label });
    });

    const rawCourseSequence = [
        { pos: ptH, alt: cruiseAlt, addr: "1. 수직 이륙 (H +5m)" },
        { pos: ptA, alt: cruiseAlt, addr: "2. 전진 호버링 (A 지점)" },
        { pos: ptB, alt: cruiseAlt, addr: "3. 삼각비행 좌측 (B 지점)" },
        { pos: ptC, alt: apexAlt, addr: "4. 삼각비행 상단 정점 (C +7.5m)" },
        { pos: ptD, alt: cruiseAlt, addr: "5. 삼각비행 우측 (D 지점)" },
        { pos: ptB, alt: cruiseAlt, addr: "6. 삼각비행 밑변 복귀 (B 지점)" },
        { pos: ptA, alt: cruiseAlt, addr: "7. 원주 중심 이동 (A 지점)" },
        ...circleWaypoints.map((cw, idx) => ({
            pos: cw.pos,
            alt: cw.alt,
            addr: `${8 + idx}. ${cw.label}`
        })),
        { pos: ptA, alt: cruiseAlt, addr: "17. 원주 중심 복귀 (A 지점)" },
        { pos: ptE, alt: cruiseAlt, addr: "18. 전방 직진비행 (E 40m)" },
        { pos: ptA, alt: cruiseAlt, addr: "19. 후진 직진복귀 (A 지점)" },
        { pos: ptH, alt: cruiseAlt, addr: "20. H 패드 상공 정렬 (+5m)" }
    ];

    const updatedHome = Object.assign({}, homeNode, {
        id: "Home",
        alt: cruiseAlt,
        altitude_Z: cruiseAlt,
        roofBase: groundH,
        heading_deg: headingDeg,
        heading_rad: headRad,
        heading_H: headRad,
        fixedCourseHeading: headingDeg
    });

    const newWaypointList = [updatedHome];

    rawCourseSequence.forEach((step, idx) => {
        newWaypointList.push({
            id: `WP_${idx + 1}`,
            lon: step.pos.lon,
            lat: step.pos.lat,
            alt: step.alt,
            altitude_Z: step.alt,
            roofBase: groundH,
            address: step.addr,
            isBuilding: false,
            heading_deg: headingDeg,
            heading_H: headRad
        });
    });

    newWaypointList.push({
        id: "Destination",
        lon: baseLon,
        lat: baseLat,
        alt: groundH,
        altitude_Z: groundH,
        roofBase: groundH,
        address: "21. H 패드 정중앙 수직 착륙",
        isBuilding: false,
        heading_deg: headingDeg,
        heading_H: headRad
    });

    if (window.GcsApp && window.GcsApp.state) {
        window.GcsApp.state.waypointList = newWaypointList;
    }
    window.waypointList = newWaypointList;

    window.gcsAutoNodesPreparedGuard = true;
    window.gcsUserManualAltOverrideLock = true;
    window.gcsLockFixedCameraDuringCourse = true;

    if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
    if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();

    // 코스 생성 직후 카메라가 움직이지 않도록 현재 시점 고정 복원
    if (lockedCamDest && lockedCamOri && typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
        const viewer = ws3d.viewer;
        if (viewer.camera._currentFlight) viewer.camera.cancelFlight();
        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
        viewer.camera.setView({ destination: lockedCamDest, orientation: lockedCamOri });
        viewer.scene.requestRender();
    }

    showPortToast("🎓 1종 실기코스(지면 +5m) 생성 완료! 현재 화면 고정 상태로 [자율비행 시작]이 가능합니다.");
};

// 자율비행 실행(startGcsDroneSimulation) 시 비행 전체 구간 동안 현재 세팅 화면 고정 & 5m 고도 유지
// 자율비행 실행(startGcsDroneSimulation) 시 비행 전체 구간 동안 현재 세팅 화면 고정 & 코스명·고도 실시간 표기
(function lockCameraOnClass1Simulation() {
    const hookTimer = setInterval(() => {
        if (typeof window.startGcsDroneSimulation !== "function") return;
        clearInterval(hookTimer);
        if (window.startGcsDroneSimulation._isCamLocked) return;

        const origSim = window.startGcsDroneSimulation;
        window.startGcsDroneSimulation = function () {
            if (window.gcsLockFixedCameraDuringCourse && typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
                const viewer = ws3d.viewer;

                // 1) 자율비행 시작 직전의 세팅 카메라 위치·각도 고정 저장
                const fixedPos = Cesium.Cartesian3.clone(viewer.camera.position);
                const fixedOri = {
                    heading: viewer.camera.heading,
                    pitch: viewer.camera.pitch,
                    roll: viewer.camera.roll
                };

                // 2) 5m 실기코스 웨이포인트 백업 (내부 고도 덮어쓰기 방지)
                const backupList = (window.GcsApp?.state?.waypointList || []).map(n => Object.assign({}, n));
                const homeNode = backupList.find(n => n && String(n.id).toLowerCase() === "home") || backupList[0];
                const baseGroundH = homeNode ? (parseFloat(homeNode.roofBase) || 0) : 0;

                // 3) 기존 자율비행 카메라 추적 플래그 비활성화
                window.gcsCameraTrackingModeActive = false;
                window._gcsForceCancelCameraLock = true;

                if (!viewer.camera._origFlyTo) {
                    viewer.camera._origFlyTo = viewer.camera.flyTo.bind(viewer.camera);
                    viewer.camera._origSetView = viewer.camera.setView.bind(viewer.camera);
                    viewer.camera._origLookAt = viewer.camera.lookAt.bind(viewer.camera);
                }

                viewer.camera.flyTo = function () { return; };
                viewer.camera.setView = function () { return; };
                viewer.camera.lookAt = function () { return; };

                const res = origSim.apply(this, arguments);

                // 백업해둔 5m 고도 웨이포인트 즉시 복원
                if (backupList.length > 0 && window.GcsApp && window.GcsApp.state) {
                    window.GcsApp.state.waypointList = backupList;
                    window.waypointList = backupList;
                }

                if (window.gcsMultiCamRenderListener) {
                    viewer.scene.postRender.removeEventListener(window.gcsMultiCamRenderListener);
                }

                if (window._class1FixedCamPostRender) {
                    viewer.scene.postRender.removeEventListener(window._class1FixedCamPostRender);
                }

                window._class1FixedCamPostRender = function () {
                    // 수동 조종(gamepad.js)이 활성화된 경우 즉시 고정 해제
                    if (window._gcsManualPoseRef && window._gcsManualPoseRef.active) {
                        window.releaseClass1FixedCameraLock();
                        return;
                    }

                    // 1) 카메라 시점 고정 유지
                    viewer.trackedEntity = undefined;
                    viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
                    viewer.camera._origSetView({ destination: fixedPos, orientation: fixedOri });

                    // 2) 기체 라벨에 'UAV 자율 항행' 대신 현재 수행 중인 코스명 + 실시간 고도 표기
                    const simDrone = window.gcsSimulatedDroneEntity ||
                        viewer.entities.getById("GCS_VIRTUAL_3D_SITL_DRONE") ||
                        viewer.entities.values.find(e => e && e.label && String(e.label.text?.getValue(viewer.clock.currentTime) || "").includes("UAV"));

                    if (simDrone && simDrone.position && simDrone.label) {
                        // 2) 'SITL [AUTO] +1.4m (16.8V)' 중복 텍스트 엔티티 완전 삭제 (숨김 아님)
                    const curTime = viewer.clock.currentTime;
                    const sitlLabelsToRemove = [];
                    viewer.entities.values.forEach(ent => {
                        if (!ent || !ent.label || !ent.label.text) return;
                        const rawTxt = String(ent.label.text.getValue(curTime) || "");
                        if (rawTxt.includes("SITL") || rawTxt.includes("16.8V")) {
                            sitlLabelsToRemove.push(ent);
                        }
                    });
                    sitlLabelsToRemove.forEach(ent => {
                        if (ent.model || ent === window.gcsSimulatedDroneEntity) {
                            // 기체 모델 자체에 붙은 라벨이라면 라벨 속성만 완전히 삭제
                            ent.label = undefined;
                        } else {
                            // 별도 텍스트 전용 엔티티라면 엔티티 자체를 영구 삭제
                            viewer.entities.remove(ent);
                        }
                    });
                        
                    const curPos = simDrone.position.getValue(curTime);
                    if (Cesium.defined(curPos)) {
                        const c = Cesium.Cartographic.fromCartesian(curPos);
                        const dLon = Cesium.Math.toDegrees(c.longitude);
                        const dLat = Cesium.Math.toDegrees(c.latitude);
                        const dAlt = c.height;
                        const relAlt = Math.max(0, dAlt - baseGroundH);

                        // 현재 기체 위치에서 가장 가까운 1종 실기 코스 구간 탐색
                        let activeCourseName = "1종 실기평가 자율비행";
                        let minDistM = Infinity;
                        for (let i = 1; i < backupList.length; i++) {
                            const wp = backupList[i];
                            const distM = Math.hypot((parseFloat(wp.lon) - dLon) * 88000, (parseFloat(wp.lat) - dLat) * 111320);
                            if (distM < minDistM) {
                                minDistM = distM;
                                // 앞번호("1. ", "4. " 등) 제거 후 깔끔한 코스명 추출
                                activeCourseName = String(wp.address || wp.id).replace(/^\d+\.\s*/, "");
                            }
                        }

                        const labelText = `🎓 ${activeCourseName} | 고도 +${relAlt.toFixed(1)}m (해발 ${Math.round(dAlt)}m)`;
                        simDrone.label.text = labelText;
                        simDrone.label.fillColor = Cesium.Color.SPRINGGREEN;
                    }
                }
                };
                viewer.scene.postRender.addEventListener(window._class1FixedCamPostRender);

                // 자율비행 종료/정지/중단 시 잠금 자동 해제용 전역 함수
                window.releaseClass1FixedCameraLock = function () {
                    if (window._class1FixedCamPostRender && viewer.scene) {
                        viewer.scene.postRender.removeEventListener(window._class1FixedCamPostRender);
                        window._class1FixedCamPostRender = null;
                    }
                    if (viewer.camera._origFlyTo) {
                        viewer.camera.flyTo = viewer.camera._origFlyTo;
                        viewer.camera.setView = viewer.camera._origSetView;
                        viewer.camera.lookAt = viewer.camera._origLookAt;
                    }
                    window.gcsLockFixedCameraDuringCourse = false;
                };

                return res;
            }
            return origSim.apply(this, arguments);
        };
        window.startGcsDroneSimulation._isCamLocked = true;
    }, 300);
})();

// 좌측 웨이포인트 패널 상단에 [🎓 1종 실기코스 자동생성] 버튼 자동 삽입 및 바인딩
(function mountClass1CourseButton() {
    const injectTimer = setInterval(() => {
        if (document.getElementById("btn_generate_class1_course")) {
            clearInterval(injectTimer);
            return;
        }

        const optimizeBtn = Array.from(document.querySelectorAll("button")).find(b => {
            const t = (b.textContent || "").trim();
            return t.includes("최적화") || t.includes("시뮬레이션") || t.includes("자율비행");
        });

        const hostContainer = optimizeBtn ? optimizeBtn.parentElement : (document.getElementById("waypoint-list-container")?.parentElement);
        if (!hostContainer) return;

        clearInterval(injectTimer);

        const btn = document.createElement("button");
        btn.id = "btn_generate_class1_course";
        btn.type = "button";
        btn.textContent = "🎓 1종 실기코스 자동생성";
        btn.title = "선택된 포트 기준으로 이륙(5m)→호버링→삼각→원주→직진→착륙 경로를 자동 생성합니다";
        btn.style.cssText = [
            "width:100%", "margin:6px 0", "padding:8px 10px",
            "background:linear-gradient(135deg, #059669, #10b981)",
            "color:#ffffff", "border:1px solid #34d399", "border-radius:6px",
            "font-size:12.5px", "font-weight:800", "cursor:pointer",
            "box-shadow:0 3px 10px rgba(16, 185, 129, 0.35)"
        ].join(";");

        btn.addEventListener("click", function (e) {
            e.stopPropagation();
            window.generateClass1TestCourseWaypoints();
        });

        if (optimizeBtn && optimizeBtn.parentElement === hostContainer) {
            hostContainer.insertBefore(btn, optimizeBtn);
        } else {
            hostContainer.prepend(btn);
        }
    }, 300);
})();

// =========================================================================
// [Part 7] 2단계: 단일 드론 전환 · 실기 지오펜스 이탈 감지 · 채점 DB 저장
// =========================================================================
(function initManualFlightEvaluatorAndGroundDroneSync() {
    const evalSession = {
        active: false,
        startTimeMs: 0,
        portName: "",
        baseLon: 0,
        baseLat: 0,
        groundH: 0,
        headingDeg: 0,
        score: 100,
        breachCount: 0,
        isCurrentlyBreached: false,
        passedPoints: new Set(),
        telemetryFrames: [],
        monitorTimer: null
    };

    function toLocalCourseMeters(lon, lat, baseLon, baseLat, headingDeg) {
        const headRad = Cesium.Math.toRadians(headingDeg || 0);
        const mPerDegLat = 111320.0;
        const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(baseLat));

        const dNorth = (lat - baseLat) * mPerDegLat;
        const dEast = (lon - baseLon) * mPerDegLon;

        const fwd = dNorth * Math.cos(headRad) + dEast * Math.sin(headRad);
        const right = -dNorth * Math.sin(headRad) + dEast * Math.cos(headRad);
        return { fwd, right };
    }

    // 1) 수동비행 이륙 시 평가 세션 & 지오펜스 감시 시작
    window.startManualFlightEvaluation = function () {
        if (evalSession.active) return;

        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
        const homeNode = list.find(n => n && n.id === "Home");
        if (!homeNode) return;

        let hdg = parseFloat(homeNode.fixedCourseHeading);
        if (isNaN(hdg)) {
            const lineSelect = document.getElementById('drone-line-select');
            const activePortId = homeNode.portId || (lineSelect ? lineSelect.value : "");
            const savedPort = activePortId ? loadSavedPorts().find(p => p.id === activePortId) : null;
            hdg = savedPort ? parseFloat(savedPort.heading_deg) : (parseFloat(homeNode.heading_deg) || 0);
        }

        evalSession.active = true;
        evalSession.startTimeMs = performance.now();
        evalSession.portName = homeNode.portName || "미지정 포트";
        evalSession.baseLon = parseFloat(homeNode.lon);
        evalSession.baseLat = parseFloat(homeNode.lat);
        evalSession.groundH = Math.round(parseFloat(homeNode.roofBase) || 0);
        evalSession.headingDeg = ((parseFloat(hdg) % 360) + 360) % 360;
        evalSession.score = 100;
        evalSession.breachCount = 0;
        evalSession.isCurrentlyBreached = false;
        evalSession.passedPoints.clear();
        evalSession.telemetryFrames = [];

        showPortToast(`🛫 [${evalSession.portName}] 수동비행 실기평가 및 지오펜스 감시를 시작합니다.`);

        if (evalSession.monitorTimer) clearInterval(evalSession.monitorTimer);
        evalSession.monitorTimer = setInterval(stepEvaluationAndGeofence, 100);
    };

    // 2) 10Hz 실시간 지오펜스 이탈 감지 · 포인트 통과 체크 · 궤적 기록
    function stepEvaluationAndGeofence() {
        if (!evalSession.active) return;
        const pose = window._gcsManualPoseRef;
        if (!pose || !pose.active) return;

        const now = performance.now();
        const elapsedSec = Number(((now - evalSession.startTimeMs) / 1000.0).toFixed(2));
        const relAlt = Math.max(0, pose.alt - evalSession.groundH);
        const hdgDeg = Math.round(((Cesium.Math.toDegrees(pose.heading || 0) % 360) + 360) % 360);

        evalSession.telemetryFrames.push({
            t: elapsedSec,
            lon: Number(pose.lon.toFixed(7)),
            lat: Number(pose.lat.toFixed(7)),
            alt: Number(pose.alt.toFixed(2)),
            rel_alt: Number(relAlt.toFixed(2)),
            heading: hdgDeg
        });

        const local = toLocalCourseMeters(pose.lon, pose.lat, evalSession.baseLon, evalSession.baseLat, evalSession.headingDeg);

        const isOutHoriz = (local.fwd > 52.0 || local.fwd < -17.0 || Math.abs(local.right) > 15.0);
        const isOutAlt = (relAlt > 20.0);
        const breachedNow = isOutHoriz || isOutAlt;

        if (breachedNow) {
            if (!evalSession.isCurrentlyBreached) {
                evalSession.isCurrentlyBreached = true;
                evalSession.breachCount += 1;
                evalSession.score = Math.max(0, evalSession.score - 10);

                const reason = isOutAlt ? "고도 제한(+20m) 초과" : "시험장 외곽 지오펜스 이탈";
                showPortToast(`🚨 경고: ${reason}! (-10점 | 현재 점수: ${evalSession.score}점)`, true);
            }
            if (window.gcsSimulatedDroneEntity && window.gcsSimulatedDroneEntity.label) {
                window.gcsSimulatedDroneEntity.label.text = `🚨 지오펜스 이탈 경고! (${evalSession.score}점)`;
                window.gcsSimulatedDroneEntity.label.fillColor = Cesium.Color.RED;
            }
        } else {
            evalSession.isCurrentlyBreached = false;
        }

        const checkTargets = [
            { code: "A", fwd: 7.5,  right: 0.0,  name: "A(호버링)" },
            { code: "B", fwd: 7.5,  right: -7.5, name: "B(삼각좌측)" },
            { code: "C", fwd: 15.0, right: 0.0,  name: "C(삼각정점)" },
            { code: "D", fwd: 7.5,  right: 7.5,  name: "D(삼각우측)" },
            { code: "E", fwd: 47.5, right: 0.0,  name: "E(40m직진)" }
        ];

        checkTargets.forEach(pt => {
            if (evalSession.passedPoints.has(pt.code)) return;
            const dist = Math.hypot(local.fwd - pt.fwd, local.right - pt.right);
            if (dist <= 2.5 && relAlt >= 2.0) {
                evalSession.passedPoints.add(pt.code);
                showPortToast(`🎯 실기 포인트 [${pt.name}] 통과! (${evalSession.passedPoints.size}/5)`);
            }
        });
    }

    // 3) 착륙(LAND) / 복귀(RTH) 완료 시 단일 드론 원위치 복귀 · 서버 DB 기록 전송
    window.finishManualFlightAndSaveRecord = function (endReason = "MANUAL") {
        if (!evalSession.active) return;

        evalSession.active = false;
        if (evalSession.monitorTimer) {
            clearInterval(evalSession.monitorTimer);
            evalSession.monitorTimer = null;
        }

        const durationSec = Number(((performance.now() - evalSession.startTimeMs) / 1000.0).toFixed(1));
        const passedCount = evalSession.passedPoints.size;
        const missedCount = Math.max(0, 5 - passedCount);
        const finalScore = Math.max(0, evalSession.score - (missedCount * 5));

        // 단일 드론 엔티티를 삭제하지 않고 라벨 제거 후 H 패드 정중앙 바닥 상태로 원복
        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
            const viewer = ws3d.viewer;
            if (window.gcsSimulatedDroneEntity && viewer.entities.contains(window.gcsSimulatedDroneEntity)) {
                window.gcsSimulatedDroneEntity.label = undefined;
            }
            window.gcsSimulatedDroneEntity = null;
            window._lastGroundRenderSignature = "";
            if (typeof window.rebuildGcsPipelineAndLabels === "function") {
                window.rebuildGcsPipelineAndLabels();
            }
        }

        const currentUserId = window._gcsLoggedInUserId || "guest";
        const groupId = getCurrentDroneGroupId();

        const recordPayload = {
            user_id: currentUserId,
            group_id: groupId,
            port_name: evalSession.portName,
            flight_mode: `MANUAL_${endReason}`,
            duration_sec: durationSec,
            score: finalScore,
            breach_count: evalSession.breachCount,
            telemetry_frames: evalSession.telemetryFrames
        };

        fetch("/api/gcs/flights", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(recordPayload)
        })
        .then(res => res.ok ? res.json() : null)
        .then(saved => {
            const idBadge = saved && saved.record_id ? ` (기록 #${saved.record_id})` : "";
            showPortToast(
                `🏁 비행 종료${idBadge} | 점수: ${finalScore}점 | 이탈: ${evalSession.breachCount}회 | 통과: ${passedCount}/5 | 시간: ${durationSec}초`
            );
        })
        .catch(() => {
            showPortToast(`🏁 비행 종료 | 점수: ${finalScore}점 (서버 기록 전송 대기)`, true);
        });
    };
})();