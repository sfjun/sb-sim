// 드론 3D 모델(hexa-sb-logo.glb) 패드 접지 및 허브 오프셋 단일 기준 상수
window.GCS_DRONE_MODEL_CFG = {
    SKID_GROUND_OFFSET_M: 0.0,
    HUB_CENTER_OFFSET_M: 0.35,
    LABEL_PIXEL_OFFSET: [44, -10]
};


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
    const groupSelect = document.getElementById('drone-group-select');
    const group = groupId || (groupSelect && groupSelect.value ? groupSelect.value : 'sejong');

    try {
        const res = await fetch(`/api/gcs/ports/${encodeURIComponent(group)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const serverPorts = await res.json();
        const sorted = sortPortsList(Array.isArray(serverPorts) ? serverPorts : []);

        window._gcsServerPortsCache[group] = sorted;

        // 1순위: 홈카드(isHomeCard), 2순위: 첫 번째 포트
        const initialPort = sorted.find(p => isHomeCardItem(p)) || (sorted.length > 0 ? sorted[0] : null);
        window.updateDroneLineOptions(initialPort ? initialPort.id : '');

        // if (!initialPort) {
        //     if (window.GcsApp && window.GcsApp.state) {
        //         window.GcsApp.state.waypointList = [];
        //         window.waypointList = [];
        //     }
        //     if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
        //     if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
        //     return;
        // }

        // // VWorld 지형 타일 로딩 완료 대기 후 단 1회 정확히 이동 + 2.5초간 세종시 기본 뷰 덮어쓰기 차단
        // let hasLanded = false;
        // let checkCount = 0;
        // const waitTilesAndFly = setInterval(() => {
        //     checkCount++;
        //     if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || !ws3d.viewer.scene) return;

        //     const globe = ws3d.viewer.scene.globe;
        //     const isTilesReady = globe && (globe.tilesLoaded === true || checkCount >= 12);

        //     if (isTilesReady && !hasLanded) {
        //         hasLanded = true;
        //         clearInterval(waitTilesAndFly);

        //         setTimeout(() => {
        //             if (ws3d && ws3d.viewer && ws3d.viewer.camera) {
        //                 const cam = ws3d.viewer.camera;
        //                 if (cam._currentFlight) cam.cancelFlight();

        //                 // 2.5초간 map_3d.js 및 VWorld SDK의 뒤늦은 세종시 기본 flyTo/setView 개입 원천 차단
        //                 if (!cam._origBootFlyTo) {
        //                     cam._origBootFlyTo = cam.flyTo.bind(cam);
        //                     cam._origBootSetView = cam.setView.bind(cam);
        //                 }
        //                 window._gcsInitialHomeLockActive = true;
        //                 cam.flyTo = function (opts) {
        //                     if (window._gcsInitialHomeLockActive && !_isAdjustingPortCamByUI) return;
        //                     return cam._origBootFlyTo(opts);
        //                 };
        //                 cam.setView = function (opts) {
        //                     if (window._gcsInitialHomeLockActive && !_isAdjustingPortCamByUI) return;
        //                     return cam._origBootSetView(opts);
        //                 };
        //                 setTimeout(() => { window._gcsInitialHomeLockActive = false; }, 2500);
        //             }

        //             window._isInitialPortBoot = true;
        //             const lineSelectEl = document.getElementById('drone-line-select');
        //             const targetId = (lineSelectEl && lineSelectEl.value) ? lineSelectEl.value : initialPort.id;
        //             if (targetId && typeof window.onSelectDroneLine === "function") {
        //                 window.onSelectDroneLine(targetId);
        //             }
        //             setTimeout(() => { window._isInitialPortBoot = false; }, 600);
        //         }, 300);
        //     }
        // }, 250);

        if (!initialPort) {
            if (window.GcsApp && window.GcsApp.state) {
                window.GcsApp.state.waypointList = [];
                window.waypointList = [];
            }
            if (typeof window.gcsInitializeVWorldMap === "function") {
                window.gcsInitializeVWorldMap(null);
            }
            if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
            if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
            return;
        }

        // 1) waypointList에 초기 홈카드 데이터 먼저 세팅
        if (typeof window.onSelectDroneLine === "function") {
            window._isInitialPortBoot = true;
            window.onSelectDroneLine(initialPort.id);
            window._isInitialPortBoot = false;
        }

        // 2) 확보된 홈카드 좌표를 초기 카메라로 주입하여 VWorld 지도 단 1회 기동 (다른 비행장 추가 시에도 자동 반영)
        if (!window._gcsVWorldMapStarted && typeof window.gcsInitializeVWorldMap === "function") {
            window.gcsInitializeVWorldMap(initialPort);
        }


    } catch (e) {
        console.error("서버 DB 포트 조회 실패:", e);
        showPortToast("⚠️ 서버 DB에서 포트 목록을 불러오지 못했습니다.", true);
    }
};

document.addEventListener("DOMContentLoaded", () => {
    const lineSelect = document.getElementById('drone-line-select');
    if (lineSelect) {
        lineSelect.addEventListener('change', function () {
            if (this.value) {
                window.onSelectDroneLine(this.value);
            }
        });
    }

    // 상단 드론 그룹(세동드론 외) 변경 시 해당 그룹의 포트 목록을 서버 DB에서 즉시 불러오기
    const groupSelect = document.getElementById('drone-group-select');
    if (groupSelect) {
        groupSelect.addEventListener('change', function () {
            window.fetchAndApplyPortsFromServer(this.value);
        });
    }

    // 초기 부팅 시 select 요소가 렌더링된 직후 서버 DB에서 세동드론 홈카드 로드
    setTimeout(() => {
        const curGroup = (groupSelect && groupSelect.value) ? groupSelect.value : 'sejong';
        window.fetchAndApplyPortsFromServer(curGroup);
    }, 150);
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
    const toast = document.getElementById('gcs_port_toast_msg');
    if (!toast) return;
    toast.style.display = 'block';
    toast.style.background = isError ? 'rgba(220, 38, 38, 0.96)' : 'rgba(5, 150, 105, 0.96)';
    toast.style.border = isError ? '1px solid #f87171' : '1px solid #34d399';
    toast.textContent = message;
    toast.style.opacity = '1';

    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => {
        toast.style.opacity = '0';
        setTimeout(() => { toast.style.display = 'none'; }, 250);
    }, 2600);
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

    // ▼ 바로 이 위치에 추가하세요!
    const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
    const curHome = list.find(n => n && String(n.id).toLowerCase() === "home");
    if (curHome && !isNaN(parseFloat(curHome.cam_lon)) && !isNaN(parseFloat(curHome.cam_lat)) && !isNaN(parseFloat(curHome.cam_alt))) {
        _isAdjustingPortCamByUI = true;
        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
        const savedDest = Cesium.Cartesian3.fromDegrees(
            parseFloat(curHome.cam_lon),
            parseFloat(curHome.cam_lat),
            parseFloat(curHome.cam_alt)
        );
        const savedOri = {
            heading: Cesium.Math.toRadians(parseFloat(curHome.cam_heading_deg || headingDeg || 0)),
            pitch: Cesium.Math.toRadians(parseFloat(curHome.cam_pitch_deg || -Math.abs(camPitchDeg || 27))),
            roll: 0.0
        };
        if (instant) {
            viewer.camera.setView({ destination: savedDest, orientation: savedOri });
            setTimeout(() => { _isAdjustingPortCamByUI = false; }, 150);
        } else {
            viewer.camera.flyTo({
                destination: savedDest,
                orientation: savedOri,
                duration: 0.5,
                complete: () => { setTimeout(() => { _isAdjustingPortCamByUI = false; }, 150); },
                cancel: () => { _isAdjustingPortCamByUI = false; }
            });
        }
        return;
    }
    // ▲ 여기까지 추가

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

    // 현재 3D 뷰어 카메라의 실제 위치와 각도를 그대로 기록 (역산 오차 0%)
    if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.camera) {
        const cam = ws3d.viewer.camera;
        const cCarto = cam.positionCartographic;
        if (cCarto) {
            portPayload.cam_lon = Number(Cesium.Math.toDegrees(cCarto.longitude).toFixed(7));
            portPayload.cam_lat = Number(Cesium.Math.toDegrees(cCarto.latitude).toFixed(7));
            portPayload.cam_alt = Number(cCarto.height.toFixed(2));
            portPayload.cam_heading_deg = Number((((Cesium.Math.toDegrees(cam.heading) % 360) + 360) % 360).toFixed(2));
            portPayload.cam_pitch_deg = Number(Cesium.Math.toDegrees(cam.pitch).toFixed(2));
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
                // homeNode.exactCam = {
                //     lon: Cesium.Math.toDegrees(cPos.longitude),
                //     lat: Cesium.Math.toDegrees(cPos.latitude),
                //     alt: cPos.height
                // };
                // sim-manager.js -> adjustPortCamera & syncCardInputsFromCamera 내부
                homeNode.exactCam = window.captureExactCameraSnapshot();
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
    const savedRoofBase = parseFloat(targetPort.roofBase);

    const baseH = (typeof liveTerrainH === "number" && !isNaN(liveTerrainH) && liveTerrainH > 0)
        ? Math.round(liveTerrainH)
        : (!isNaN(savedRoofBase) ? Math.round(savedRoofBase) : 6);

    if (typeof window.clearGcsSimulationResiduals === "function") {
        window.clearGcsSimulationResiduals();
    }

    // map_3d.js의 '공중부양 유령 좌표 감지' 무효화 간섭 없이 저장된 포트/홈카드를 직접 세팅
    const homeNode = {
        id: "Home",
        portId: targetPort.id,
        portName: targetPort.name,
        isHomeCard: isHomeCardItem(targetPort),
        lon: lon,
        lat: lat,
        roofBase: baseH,
        alt: baseH + 10,
        altitude_Z: baseH + 10,
        camHeight: camH,
        camPitch: camP,
        heading_deg: headingDeg,
        heading_rad: Cesium.Math.toRadians(headingDeg),
        heading_H: Cesium.Math.toRadians(headingDeg),
        fixedCourseHeading: headingDeg,
        address: targetPort.name || "홈",
        isBuilding: false,
        exactCam: targetPort.exactCam ? Object.assign({}, targetPort.exactCam) : null
    };

    const foundPort = loadSavedPorts().find(p => p && String(p.id) === String(portId));
    if (foundPort && homeNode) {
        homeNode.cam_lon = foundPort.cam_lon;
        homeNode.cam_lat = foundPort.cam_lat;
        homeNode.cam_alt = foundPort.cam_alt;
        homeNode.cam_heading_deg = foundPort.cam_heading_deg;
        homeNode.cam_pitch_deg = foundPort.cam_pitch_deg;
    }

    if (window.GcsApp && window.GcsApp.state) {
        window.GcsApp.state.waypointList = [homeNode];
    }
    window.waypointList = [homeNode];

    if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
    if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();

    const hEl = document.getElementById('gcs_port_cam_height');
    const pEl = document.getElementById('gcs_port_cam_pitch');
    const hdgEl = document.getElementById('gcs_port_cam_heading');
    if (hEl) hEl.value = camH;
    if (pEl) pEl.value = camP;
    if (hdgEl) hdgEl.value = headingDeg;


    // 저장된 exactCam 스냅샷이 있으면 그 화면 각도를 100% 그대로 복원 (중복 호출로 인한 회전 방지)
    let isValidExactCam = false;
    if (targetPort.exactCam && !isNaN(targetPort.exactCam.lon) && !isNaN(targetPort.exactCam.lat)) {
        const distFromPortM = Math.hypot(
            (parseFloat(targetPort.exactCam.lon) - lon) * 88000,
            (parseFloat(targetPort.exactCam.lat) - lat) * 111320
        );
        // 포트 위치에서 500m 이내에 있는 정상 스냅샷만 인정 (옆동네 오저장 좌표 자동 무시)
        isValidExactCam = (distFromPortM <= 500.0);
    }

    if (isValidExactCam) {
        window.restoreSavedPortCameraView(true);
    } else {
        // 저장된 정확한 카메라 스냅샷(cam_lon, cam_lat, cam_alt 또는 exactCam)이 있으면 역산 없이 즉시 직결!
        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.camera) {
            const viewer = ws3d.viewer;
            const snapLon = parseFloat(targetPort.cam_lon ?? targetPort.exactCam?.lon);
            const snapLat = parseFloat(targetPort.cam_lat ?? targetPort.exactCam?.lat);
            const snapAlt = parseFloat(targetPort.cam_alt ?? targetPort.exactCam?.alt);
            const snapHdg = parseFloat(targetPort.cam_heading_deg ?? targetPort.exactCam?.heading_deg ?? headingDeg);
            const snapPitch = parseFloat(targetPort.cam_pitch_deg ?? targetPort.exactCam?.pitch_deg ?? -Math.abs(camP));

            if (!isNaN(snapLon) && !isNaN(snapLat) && !isNaN(snapAlt)) {
                const applyExactSnap = () => {
                    if (!ws3d || !ws3d.viewer || !ws3d.viewer.camera) return;
                    if (ws3d.viewer.camera._currentFlight) ws3d.viewer.camera.cancelFlight();
                    ws3d.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
                    ws3d.viewer.camera.setView({
                        destination: Cesium.Cartesian3.fromDegrees(snapLon, snapLat, snapAlt),
                        orientation: {
                            heading: Cesium.Math.toRadians(snapHdg || 0),
                            pitch: Cesium.Math.toRadians(snapPitch < 0 ? snapPitch : -Math.abs(snapPitch || 27)),
                            roll: 0.0
                        }
                    });
                    ws3d.viewer.scene.requestRender();
                };

                _isAdjustingPortCamByUI = true;
                applyExactSnap();

                // VWorld SDK 초기 1.5초 줌아웃(말아 올림) 방지 (사용자 마우스 조작 시 즉시 중단)
                let userTouched = false;
                const canvas = viewer.scene.canvas;
                const onUserTouch = () => { userTouched = true; };
                canvas.addEventListener("pointerdown", onUserTouch, { once: true });
                canvas.addEventListener("wheel", onUserTouch, { once: true });

                [250, 650, 1100, 1500].forEach(delay => {
                    setTimeout(() => {
                        if (!userTouched) applyExactSnap();
                        if (delay === 1500) {
                            _isAdjustingPortCamByUI = false;
                            canvas.removeEventListener("pointerdown", onUserTouch);
                            canvas.removeEventListener("wheel", onUserTouch);
                        }
                    }, delay);
                });
            } else if (typeof applyCameraViewForPort === "function") {
                applyCameraViewForPort(lon, lat, baseH, camH, camP, headingDeg, Boolean(window._isInitialPortBoot));
            }
        }
    }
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

        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.camera) {
            const cam = ws3d.viewer.camera;
            const cCarto = cam.positionCartographic;
            if (cCarto) {
                portPayload.cam_lon = Number(Cesium.Math.toDegrees(cCarto.longitude).toFixed(7));
                portPayload.cam_lat = Number(Cesium.Math.toDegrees(cCarto.latitude).toFixed(7));
                portPayload.cam_alt = Number(cCarto.height.toFixed(2));
                portPayload.cam_heading_deg = Number((((Cesium.Math.toDegrees(cam.heading) % 360) + 360) % 360).toFixed(2));
                portPayload.cam_pitch_deg = Number(Cesium.Math.toDegrees(cam.pitch).toFixed(2));
            }
        }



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

    // [수정] 대기 드론(GCS_HOME_GROUND_DRONE_MODEL)은 어떤 상황에서도 절대 삭제하지 않음
    function clearCustomHomeGroundEntities(viewer) {
        [...ALL_CUSTOM_IDS, 'GCS_HOME_GROUND_DRONE_ARMS_1', 'GCS_HOME_GROUND_DRONE_ARMS_2'].forEach(id => {
            if (id === 'GCS_HOME_GROUND_DRONE_MODEL') return; // 드론 본체는 영구 보존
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

        // ▼ 1200행 부근 (toGroundCartesian 함수보다 위쪽)에 배치 ▼
        if (typeof homeNode._lockedPadGroundAlt !== "number" || isNaN(homeNode._lockedPadGroundAlt)) {
            let measuredH = parseFloat(homeNode.roofBase) || 0;
            if (viewer.scene && viewer.scene.globe) {
                const globeH = viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(lon, lat));
                if (typeof globeH === "number" && !isNaN(globeH) && globeH > 0) {
                    measuredH = globeH;
                }
            }
            homeNode._lockedPadGroundAlt = measuredH;
        }
        const exactGroundAlt = homeNode._lockedPadGroundAlt;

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

        // 1) 실제 지형 표면 높이 조회 (스키드 지면 밀착 및 기수 화살표 띄움 기준)
        const centerCarto = Cesium.Cartographic.fromDegrees(lon, lat);
        const sampledTerrainH = (viewer.scene && viewer.scene.globe)
            ? viewer.scene.globe.getHeight(centerCarto)
            : NaN;
        // const exactGroundAlt = (typeof sampledTerrainH === "number" && !isNaN(sampledTerrainH))
        //     ? sampledTerrainH
        //     : (parseFloat(homeNode.roofBase) || 0);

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


        // 스키드 바닥은 지면(exactGroundAlt)에 정확히 밀착(-0.85m), 화살표·파선 허브는 기체 몸체 정중앙(+0.35m)
        const MODEL_SKID_GROUND_OFFSET = -0.65;
        const HUB_CENTER_FROM_GROUND = 0.35;

        // 1) H 패드 바닥의 기준 지면고도는 homeNode.roofBase(또는 globe.getHeight)로 일관 고정 (sampleHeight 공중 오측정 제거)
        const modelCfg = window.GCS_DRONE_MODEL_CFG || { SKID_GROUND_OFFSET_M: 0.0, HUB_CENTER_OFFSET_M: 0.35 };
        let padSurfaceAlt = parseFloat(homeNode.roofBase);
        if (isNaN(padSurfaceAlt) || padSurfaceAlt <= 0) {
            padSurfaceAlt = (typeof exactGroundAlt === "number" && !isNaN(exactGroundAlt)) ? exactGroundAlt : 0;
        }
        homeNode.roofBase = padSurfaceAlt;
        homeNode._lockedPadGroundAlt = padSurfaceAlt;
        modelCfg.LOCKED_PAD_GROUND_ALT = padSurfaceAlt;
        window.GCS_DRONE_MODEL_CFG = modelCfg;

        const skidGroundedAlt = padSurfaceAlt + (modelCfg.SKID_GROUND_OFFSET_M || 0.0);
        const visualHubAlt = skidGroundedAlt + (modelCfg.HUB_CENTER_OFFSET_M || 0.35);

        // 비행 중(자율 또는 수동)이 아닐 때만 대기 드론 좌표를 현재 H 패드 바닥으로 갱신
        const isFlyingNow = Boolean(
            window._isClass1AutoFlightActive ||
            window.gcsManualFlightOverrideActive ||
            (window._gcsManualPoseRef && window._gcsManualPoseRef.active)
        );

        if (!window._gcsSingleDronePose || !isFlyingNow) {
            window._gcsSingleDronePose = {
                lon: lon,
                lat: lat,
                alt: skidGroundedAlt,
                headingDeg: headingDeg,
                pitchRad: 0.0,
                rollRad: 0.0
            };
        }

        if (viewer.clock) {
            viewer.clock.shouldAnimate = true;
        }

        const actualRelAlt = Math.max(0, skidGroundedAlt - padSurfaceAlt).toFixed(1);
        const actualSeaAlt = skidGroundedAlt.toFixed(1);
        const statusWord = (Number(actualRelAlt) <= 0.1) ? "착륙" : "대기";

        let groundDroneEnt = viewer.entities.getById('GCS_HOME_GROUND_DRONE_MODEL');
        if (!groundDroneEnt) {
            // 최초 1회만 생성하고 position/orientation은 CallbackProperty로 영구 연결
            groundDroneEnt = viewer.entities.add({
                id: 'GCS_HOME_GROUND_DRONE_MODEL',
                show: true,
                position: new Cesium.CallbackProperty(function () {
                    const p = window._gcsSingleDronePose;
                    if (!p) return Cesium.Cartesian3.fromDegrees(lon, lat, skidGroundedAlt);
                    return Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.alt);
                }, false),
                orientation: new Cesium.CallbackProperty(function () {
                    const p = window._gcsSingleDronePose;
                    const pos = p
                        ? Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.alt)
                        : Cesium.Cartesian3.fromDegrees(lon, lat, skidGroundedAlt);
                    const hpr = p
                        ? new Cesium.HeadingPitchRoll(Cesium.Math.toRadians(p.headingDeg || 0), p.pitchRad || 0, p.rollRad || 0)
                        : new Cesium.HeadingPitchRoll(Cesium.Math.toRadians(headingDeg), 0.0, 0.0);
                    return Cesium.Transforms.headingPitchRollQuaternion(pos, hpr);
                }, false),
                model: {
                    uri: "/static/assets/hexa-sb-logo.glb",
                    scale: 0.16,
                    minimumPixelSize: 38,
                    maximumScale: 48,
                    heightReference: Cesium.HeightReference.NONE,
                    runAnimations: true,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                },
                label: {
                    text: `🕹️ 수동 비행 대기 (${actualRelAlt}, ${actualSeaAlt}) ${statusWord}`,
                    font: 'bold 14px "Malgun Gothic", sans-serif',
                    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                    fillColor: Cesium.Color.LIGHTGREEN,
                    outlineColor: Cesium.Color.BLACK,
                    outlineWidth: 3,
                    heightReference: Cesium.HeightReference.NONE,
                    verticalOrigin: Cesium.VerticalOrigin.CENTER,
                    horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
                    pixelOffset: new Cesium.Cartesian2(44, -22),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
            window._gcsActivePropModelEntity = groundDroneEnt;
        } else {
            // 이미 생성된 드론 엔티티는 절대 재생성하지 않고 표시 상태만 보장
            groundDroneEnt.show = true;
            if (groundDroneEnt.model) {
                groundDroneEnt.model.show = true;
                groundDroneEnt.model.disableDepthTestDistance = Number.POSITIVE_INFINITY;
            }
            if (!isFlyingNow && groundDroneEnt.label) {
                groundDroneEnt.label.show = true;
                groundDroneEnt.label.text = `🕹️ 수동 비행 대기 (${actualRelAlt}, ${actualSeaAlt}) ${statusWord}`;
                groundDroneEnt.label.fillColor = Cesium.Color.LIGHTGREEN;
            }
        }

        // 2) 수직 고도 파선 + 노란색 헤딩 화살표를 기체 몸체 정중앙(exactGroundAlt + 0.35m)에 정확히 결합
        // const visualHubAlt = exactGroundAlt + HUB_CENTER_FROM_GROUND;

        const tipLon = lon + (6.0 * Math.sin(headRad)) / mPerDegLon;
        const tipLat = lat + (6.0 * Math.cos(headRad)) / mPerDegLat;

        const initDropPositions = [
            Cesium.Cartesian3.fromDegrees(lon, lat, exactGroundAlt),
            Cesium.Cartesian3.fromDegrees(lon, lat, visualHubAlt)
        ];
        const initHeadingPositions = [
            Cesium.Cartesian3.fromDegrees(lon, lat, visualHubAlt),
            Cesium.Cartesian3.fromDegrees(tipLon, tipLat, visualHubAlt)
        ];

        const existingDropLine = viewer.entities.getById("GCS_MANUAL_DROP_LINE");
        if (!existingDropLine) {
            viewer.entities.add({
                id: "GCS_MANUAL_DROP_LINE",
                polyline: {
                    positions: initDropPositions,
                    width: 2.5,
                    material: new Cesium.PolylineDashMaterialProperty({
                        color: Cesium.Color.CYAN.withAlpha(0.9),
                        dashLength: 10.0
                    }),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
        } else if (!window.gcsManualFlightOverrideActive) {
            existingDropLine.polyline.positions = initDropPositions;
            existingDropLine.show = true;
        }

        const existingHeadingLine = viewer.entities.getById("GCS_MANUAL_HEADING_LINE");
        if (!existingHeadingLine) {
            viewer.entities.add({
                id: "GCS_MANUAL_HEADING_LINE",
                polyline: {
                    positions: initHeadingPositions,
                    width: 9.0,
                    material: new Cesium.PolylineArrowMaterialProperty(Cesium.Color.YELLOW),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
        } else if (!window.gcsManualFlightOverrideActive) {
            existingHeadingLine.polyline.positions = initHeadingPositions;
            existingHeadingLine.show = true;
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

        // 1종 실기코스 모드일 때는 3D 지도 위에 WP_n 공역 박스/라벨이 그려지지 않도록 Home만 전달
        const isCourseMode = Boolean(window.gcsLockFixedCameraDuringCourse);
        const savedFullList = (window.GcsApp && window.GcsApp.state && Array.isArray(window.GcsApp.state.waypointList))
            ? window.GcsApp.state.waypointList
            : null;

        if (isCourseMode && savedFullList) {
            window.GcsApp.state.waypointList = savedFullList.filter(n => n && String(n.id).toLowerCase() === "home");
        }

        origRebuild.apply(this, arguments);

        if (isCourseMode && savedFullList) {
            window.GcsApp.state.waypointList = savedFullList;
        }

        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
        const homeNode = list.find(n => n && n.id === "Home");
        const hLon = homeNode ? parseFloat(homeNode.lon) : NaN;
        const hLat = homeNode ? parseFloat(homeNode.lat) : NaN;
        const toRemove = [];
        const protectedIds = new Set([...ALL_CUSTOM_IDS, "GCS_MANUAL_DROP_LINE", "GCS_MANUAL_HEADING_LINE"]);
        viewer.entities.values.forEach(ent => {
            if (beforeIds.has(ent.id) || protectedIds.has(ent.id)) return;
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
    return; // gamepad.js의 단일 물리 엔진과 카메라 고정을 사용하므로 중복 간섭 차단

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

// // =========================================================================
// // [Part 5] 열십자 조준선 + 시설배치도 전체 실시간 프리뷰 및 동일 각도 확정 모듈
// // =========================================================================
// (function initPortCrosshairPlacement() {
//     let isAiming = false;
//     let pendingMode = "NEWPORT";
//     let lastMouseX = 0;
//     let lastMouseY = 0;
//     let aimedHeadingDeg = 0;

//     let crosshairOverlay = null;
//     let hLine = null;
//     let vLine = null;
//     let centerRing = null;
//     let guideTip = null;
//     let groundPreviewEntities = [];

//     function createCrosshairElements() {
//         if (crosshairOverlay) return;

//         crosshairOverlay = document.createElement("div");
//         crosshairOverlay.id = "gcs_port_crosshair_overlay";
//         crosshairOverlay.style.cssText = "position:fixed; inset:0; pointer-events:none; z-index:99998; display:none;";

//         // 가는 가로 조준선
//         hLine = document.createElement("div");
//         hLine.style.cssText = "position:fixed; left:0; width:100vw; height:1px; background:rgba(250, 204, 21, 0.8); box-shadow:0 0 3px rgba(0,0,0,0.9); transform:translateY(-50%);";

//         // 가는 세로 조준선
//         vLine = document.createElement("div");
//         vLine.style.cssText = "position:fixed; top:0; height:100vh; width:1px; background:rgba(250, 204, 21, 0.8); box-shadow:0 0 3px rgba(0,0,0,0.9); transform:translateX(-50%);";

//         // 마우스 끝 중앙 조준 원
//         centerRing = document.createElement("div");
//         centerRing.style.cssText = "position:fixed; width:14px; height:14px; border:2px solid #ef4444; border-radius:50%; transform:translate(-50%, -50%); box-shadow:0 0 6px rgba(0,0,0,0.9);";

//         guideTip = document.createElement("div");
//         guideTip.style.cssText = "position:fixed; padding:4px 9px; background:rgba(15, 23, 42, 0.92); color:#facc15; border:1px solid #facc15; border-radius:4px; font-size:11.5px; font-weight:700; white-space:nowrap; transform:translate(14px, 14px); box-shadow:0 4px 12px rgba(0,0,0,0.6);";

//         crosshairOverlay.appendChild(hLine);
//         crosshairOverlay.appendChild(vLine);
//         crosshairOverlay.appendChild(centerRing);
//         crosshairOverlay.appendChild(guideTip);
//         document.body.appendChild(crosshairOverlay);
//     }

//     function clearGroundPreview() {
//         if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
//         groundPreviewEntities.forEach(ent => {
//             if (ent && ws3d.viewer.entities.contains(ent)) {
//                 ws3d.viewer.entities.remove(ent);
//             }
//         });
//         groundPreviewEntities = [];
//     }

//     function pickPureGroundCartographic(px, py) {
//         if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return null;
//         const viewer = ws3d.viewer;
//         const scene = viewer.scene;
//         const winPos = new Cesium.Cartesian2(px, py);

//         const ray = viewer.camera.getPickRay(winPos);
//         let cartesian = ray ? scene.globe.pick(ray, scene) : null;
//         if (!cartesian) {
//             cartesian = viewer.camera.pickEllipsoid(winPos, scene.globe.ellipsoid);
//         }
//         return cartesian ? Cesium.Cartographic.fromCartesian(cartesian) : null;
//     }

//     function computeScreenVerticalLineHeadingDeg(px, py, centerCarto) {
//         const upCarto = pickPureGroundCartographic(px, Math.max(5, py - 150));
//         if (!centerCarto || !upCarto) {
//             return window.getCurrentVWorldCamHeading();
//         }

//         const lon1 = Cesium.Math.toDegrees(centerCarto.longitude);
//         const lat1 = Cesium.Math.toDegrees(centerCarto.latitude);
//         const lon2 = Cesium.Math.toDegrees(upCarto.longitude);
//         const lat2 = Cesium.Math.toDegrees(upCarto.latitude);

//         const midLatRad = Cesium.Math.toRadians((lat1 + lat2) * 0.5);
//         const dNorth = (lat2 - lat1) * 111320.0;
//         const dEast = (lon2 - lon1) * 111320.0 * Math.cos(midLatRad);

//         if (Math.hypot(dNorth, dEast) < 0.1) {
//             return window.getCurrentVWorldCamHeading();
//         }

//         const deg = Math.round(Cesium.Math.toDegrees(Math.atan2(dEast, dNorth)) * 10) / 10;
//         return ((deg % 360) + 360) % 360;
//     }

//     // 조준 중 마우스 끝을 따라 시설배치도 전체를 실시간으로 함께 띄움
//     function updateGroundPreviewCourse(lon, lat, headingDeg) {
//         if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
//         const viewer = ws3d.viewer;
//         clearGroundPreview();

//         const headRad = Cesium.Math.toRadians(headingDeg);
//         const mPerDegLat = 111320.0;
//         const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(lat));

//         const toGround = (fwdM, rightM) => {
//             const dN = fwdM * Math.cos(headRad) - rightM * Math.sin(headRad);
//             const dE = fwdM * Math.sin(headRad) + rightM * Math.cos(headRad);
//             return Cesium.Cartesian3.fromDegrees(lon + (dE / mPerDegLon), lat + (dN / mPerDegLat), 0);
//         };

//         const makeBox = (cFwd, cRight) => [
//             toGround(cFwd + 1.0, cRight + 1.0),
//             toGround(cFwd + 1.0, cRight - 1.0),
//             toGround(cFwd - 1.0, cRight - 1.0),
//             toGround(cFwd - 1.0, cRight + 1.0),
//             toGround(cFwd + 1.0, cRight + 1.0)
//         ];

//         // 홈카드 모드일 때는 H 중심 십자축만 표시
//         if (pendingMode === "HOMECARD") {
//             groundPreviewEntities.push(
//                 viewer.entities.add({ polyline: { positions: [toGround(-15.0, 0.0), toGround(47.5, 0.0)], width: 2.5, clampToGround: true, material: Cesium.Color.YELLOW } }),
//                 viewer.entities.add({ polyline: { positions: [toGround(0.0, -15.0), toGround(0.0, 15.0)], width: 2.5, clampToGround: true, material: Cesium.Color.CYAN } })
//             );
//             viewer.scene.requestRender();
//             return;
//         }

//         // 1) 시설배치도 외곽 프레임
//         groundPreviewEntities.push(
//             viewer.entities.add({
//                 polyline: {
//                     positions: [
//                         toGround(52.0, 15.0), toGround(52.0, -15.0),
//                         toGround(-17.0, -15.0), toGround(-17.0, 15.0),
//                         toGround(52.0, 15.0)
//                     ],
//                     width: 2.5, clampToGround: true, material: Cesium.Color.YELLOW.withAlpha(0.9)
//                 }
//             })
//         );

//         // 2) 세로 중심축 (P[-15m] ~ E[+47.5m]) 및 가로축 (B ~ D)
//         groundPreviewEntities.push(
//             viewer.entities.add({ polyline: { positions: [toGround(-15.0, 0.0), toGround(47.5, 0.0)], width: 2.5, clampToGround: true, material: Cesium.Color.WHITE } }),
//             viewer.entities.add({ polyline: { positions: [toGround(7.5, -7.5), toGround(7.5, 7.5)], width: 2.5, clampToGround: true, material: Cesium.Color.WHITE } })
//         );

//         // 3) 반경 7.5m 원주비행 원
//         const circlePts = [];
//         for (let deg = 0; deg <= 360; deg += 10) {
//             const r = Cesium.Math.toRadians(deg);
//             circlePts.push(toGround(7.5 + 7.5 * Math.cos(r), 7.5 * Math.sin(r)));
//         }
//         groundPreviewEntities.push(
//             viewer.entities.add({ polyline: { positions: circlePts, width: 2.5, clampToGround: true, material: Cesium.Color.LIGHTGRAY } })
//         );

//         // 4) 삼각비행 파선 (B - C - D)
//         groundPreviewEntities.push(
//             viewer.entities.add({
//                 polyline: {
//                     positions: [toGround(7.5, -7.5), toGround(15.0, 0.0), toGround(7.5, 7.5), toGround(7.5, -7.5)],
//                     width: 2.5, clampToGround: true,
//                     material: new Cesium.PolylineDashMaterialProperty({ color: Cesium.Color.CYAN, dashLength: 12.0 })
//                 }
//             })
//         );

//         // 5) H 패드, 조종자 위치 P, 좌우 비상착륙장 F
//         groundPreviewEntities.push(
//             viewer.entities.add({ polyline: { positions: makeBox(0.0, 0.0), width: 3.5, clampToGround: true, material: Cesium.Color.YELLOW } }),
//             viewer.entities.add({ polyline: { positions: makeBox(-15.0, 0.0), width: 2.5, clampToGround: true, material: Cesium.Color.LIMEGREEN } }),
//             viewer.entities.add({ polyline: { positions: makeBox(0.0, -7.5), width: 2.5, clampToGround: true, material: Cesium.Color.ORANGERED } }),
//             viewer.entities.add({ polyline: { positions: makeBox(0.0, 7.5), width: 2.5, clampToGround: true, material: Cesium.Color.ORANGERED } })
//         );

//         viewer.scene.requestRender();
//     }

//     function refreshAimingAt(x, y) {
//         if (!isAiming || !crosshairOverlay) return;
//         lastMouseX = x;
//         lastMouseY = y;

//         hLine.style.top = y + "px";
//         vLine.style.left = x + "px";
//         centerRing.style.left = x + "px";
//         centerRing.style.top = y + "px";
//         guideTip.style.left = x + "px";
//         guideTip.style.top = y + "px";

//         const vmap = document.getElementById("vmap");
//         if (vmap) {
//             const rect = vmap.getBoundingClientRect();
//             const px = x - rect.left;
//             const py = y - rect.top;
//             const centerCarto = pickPureGroundCartographic(px, py);
//             if (centerCarto) {
//                 const lon = Cesium.Math.toDegrees(centerCarto.longitude);
//                 const lat = Cesium.Math.toDegrees(centerCarto.latitude);
//                 aimedHeadingDeg = computeScreenVerticalLineHeadingDeg(px, py, centerCarto);
//                 guideTip.textContent = `🎯 배치 방위 ${Math.round(aimedHeadingDeg)}° (${window.getCompassDirText(aimedHeadingDeg)}) | 좌클릭 확정 (ESC 취소)`;
//                 updateGroundPreviewCourse(lon, lat, aimedHeadingDeg);
//             }
//         }
//     }

//     function bindCameraRotateSync() {
//         if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || !ws3d.viewer.camera) {
//             setTimeout(bindCameraRotateSync, 300);
//             return;
//         }
//         if (ws3d.viewer.camera._isCrosshairRotateBound) return;

//         ws3d.viewer.camera.changed.addEventListener(function () {
//             if (isAiming) {
//                 refreshAimingAt(lastMouseX, lastMouseY);
//             }
//         });
//         ws3d.viewer.camera._isCrosshairRotateBound = true;
//     }

//     bindCameraRotateSync();
//     function startCrosshairAiming(mode, startX, startY) {
//         createCrosshairElements();
//         isAiming = true;
//         pendingMode = mode;
//         crosshairOverlay.style.display = "block";
//         document.body.style.cursor = "crosshair";
//         const vmap = document.getElementById("vmap");
//         if (vmap) vmap.style.cursor = "crosshair";
//         refreshAimingAt(startX, startY);
//     }
//     function stopCrosshairAiming() {
//         isAiming = false;
//         if (crosshairOverlay) crosshairOverlay.style.display = "none";
//         document.body.style.cursor = "";
//         clearGroundPreview();
//         const vmap = document.getElementById("vmap");
//         if (vmap) vmap.style.cursor = "";
//     }


// =========================================================================
// [Part 5] 열십자 조준선 + 시설배치도 전체 실시간 프리뷰 및 동일 각도 확정 모듈
// =========================================================================
(function initPortCrosshairPlacement() {
    let isAiming = false;
    let pendingMode = "NEWPORT";
    let lastMouseX = 0;
    let lastMouseY = 0;
    let aimedHeadingDeg = 0;
    let groundPreviewEntities = [];

    function getCrosshairElements() {
        return {
            overlay: document.getElementById("gcs_port_crosshair_overlay"),
            hLine: document.getElementById("gcs_crosshair_hline"),
            vLine: document.getElementById("gcs_crosshair_vline"),
            centerRing: document.getElementById("gcs_crosshair_ring"),
            guideTip: document.getElementById("gcs_crosshair_tip")
        };
    }

    // ... (중간의 clearGroundPreview, pickPureGroundCartographic, computeScreenVerticalLineHeadingDeg, updateGroundPreviewCourse 함수는 기존과 동일) ...

    function refreshAimingAt(x, y) {
        const els = getCrosshairElements();
        if (!isAiming || !els.overlay) return;
        lastMouseX = x;
        lastMouseY = y;

        if (els.hLine) els.hLine.style.top = y + "px";
        if (els.vLine) els.vLine.style.left = x + "px";
        if (els.centerRing) {
            els.centerRing.style.left = x + "px";
            els.centerRing.style.top = y + "px";
        }
        if (els.guideTip) {
            els.guideTip.style.left = x + "px";
            els.guideTip.style.top = y + "px";
        }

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
                if (els.guideTip) {
                    els.guideTip.textContent = `🎯 배치 방위 ${Math.round(aimedHeadingDeg)}° (${window.getCompassDirText(aimedHeadingDeg)}) | 좌클릭 확정 (ESC 취소)`;
                }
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
        const els = getCrosshairElements();
        isAiming = true;
        pendingMode = mode;
        if (els.overlay) els.overlay.style.display = "block";
        document.body.style.cursor = "crosshair";
        const vmap = document.getElementById("vmap");
        if (vmap) vmap.style.cursor = "crosshair";
        refreshAimingAt(startX, startY);
    }

    function stopCrosshairAiming() {
        const els = getCrosshairElements();
        isAiming = false;
        if (els.overlay) els.overlay.style.display = "none";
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

        const baseH = Math.round(liveTerrainH);

        // 이동 완료 전까지 현재(세종시) 카메라 좌표가 exactCam을 덮어쓰지 못하도록 즉시 잠금
        _isAdjustingPortCamByUI = true;
        clearTimeout(_camLockReleaseTimer);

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
                homeNode.exactCam = targetPort.exactCam ? Object.assign({}, targetPort.exactCam) : null;

                if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
                if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();

                const hEl = document.getElementById('gcs_port_cam_height');
                const pEl = document.getElementById('gcs_port_cam_pitch');
                const hdgEl = document.getElementById('gcs_port_cam_heading');
                if (hEl) hEl.value = camH;
                if (pEl) pEl.value = camP;
                if (hdgEl) hdgEl.value = headingDeg;
            }
        }
        // 기존에 예약된 세종시 기본 flyTo 애니메이션이 있으면 강제 취소
        if (ws3d.viewer.camera._currentFlight) {
            ws3d.viewer.camera.cancelFlight();
        }

        const hasExactCam = targetPort.exactCam && !isNaN(targetPort.exactCam.lon) && !isNaN(targetPort.exactCam.lat);
        if (hasExactCam) {
            window.restoreSavedPortCameraView(true);
        } else {
            applyCameraViewForPort(lon, lat, baseH, camH, camP, headingDeg, true);
        }

    }, true);
})();

const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];

// // =========================================================================
// // [Part 6] 1종 실기평가 표준 코스(1~9단계) 자동비행 경로 생성기
// // =========================================================================
// window.generateClass1TestCourseWaypoints = function () {
//     const state = window.GcsApp && window.GcsApp.state;
//     const list = (state && Array.isArray(state.waypointList)) ? state.waypointList : (window.waypointList || []);
//     const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");

//     if (!homeNode) {
//         showPortToast("⚠️ 먼저 포트(Home)를 선택하거나 지도에 포트를 설정해 주세요.", true);
//         return;
//     }

//     if (homeNode.isHomeCard === true || homeNode.portId === "home_unique_slot") {
//         showPortToast("⚠️ 전경 홈카드가 아닌 실제 비행 포트(#1라인 등)를 선택한 뒤 실행해 주세요.", true);
//         return;
//     }

//     let lockedCamDest = null;
//     let lockedCamOri = null;
//     if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.camera) {
//         const cam = ws3d.viewer.camera;
//         lockedCamDest = Cesium.Cartesian3.clone(cam.position);
//         lockedCamOri = { heading: cam.heading, pitch: cam.pitch, roll: cam.roll };
//     }

//     if (typeof window.clearGcsSimulationResiduals === "function") {
//         window.clearGcsSimulationResiduals();
//     }

//     const baseLon = parseFloat(homeNode.lon);
//     const baseLat = parseFloat(homeNode.lat);
//     const cfg = window.GCS_DRONE_MODEL_CFG || {};
//     const groundH = (typeof cfg.LOCKED_PAD_GROUND_ALT === "number" && !isNaN(cfg.LOCKED_PAD_GROUND_ALT))
//         ? cfg.LOCKED_PAD_GROUND_ALT
//         : (parseFloat(homeNode.roofBase) || 0);

//     let courseHeadingDeg = parseFloat(homeNode.fixedCourseHeading);
//     if (isNaN(courseHeadingDeg)) {
//         const lineSelect = document.getElementById('drone-line-select');
//         const activePortId = homeNode.portId || (lineSelect ? lineSelect.value : "");
//         const savedPort = activePortId ? loadSavedPorts().find(p => p.id === activePortId) : null;
//         courseHeadingDeg = savedPort ? parseFloat(savedPort.heading_deg) : (parseFloat(homeNode.heading_deg) || 0);
//     }

//     const headingDeg = ((parseFloat(courseHeadingDeg) % 360) + 360) % 360;
//     const headRad = Cesium.Math.toRadians(headingDeg);

//     const mPerDegLat = 111320.0;
//     const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(baseLat));

//     function toCourseLonLat(fwdMeters, rightMeters) {
//         const dNorth = fwdMeters * Math.cos(headRad) - rightMeters * Math.sin(headRad);
//         const dEast = fwdMeters * Math.sin(headRad) + rightMeters * Math.cos(headRad);
//         return {
//             lon: baseLon + (dEast / mPerDegLon),
//             lat: baseLat + (dNorth / mPerDegLat)
//         };
//     }

//     const stdAlt = groundH + 4.0;       // 기준 고도: +4.0m
//     const emergUpAlt = groundH + 6.0;   // 7단계 비상 상승 고도: +6.0m (+2.0m 상승)
//     const triPeakAlt = groundH + 11.5;  // 5단계 삼각 상공 목표 고도: +11.5m (+7.5m 상승)
//     const landAlt = groundH;            // 지면 접지: 0.0m

//     const ptH = { lon: baseLon, lat: baseLat };     // H (0, 0)
//     const ptA = toCourseLonLat(7.5, 0.0);           // A (7.5, 0)
//     const ptB = toCourseLonLat(7.5, -7.5);          // B (7.5, -7.5)
//     const ptC = toCourseLonLat(15.0, 0.0);          // C (15.0, 0)
//     const ptD = toCourseLonLat(7.5, 7.5);           // D (7.5, +7.5)
//     const ptE = toCourseLonLat(47.5, 0.0);          // E (47.5, 0)
//     const ptFL = toCourseLonLat(0.0, -7.5);         // F (0, -7.5)

//     // [6단계 원주 비행 (러더 턴)] H(-90°) -> B(0°) -> C(90°) -> D(180°) -> H(270°) 시계방향 선회
//     const circleWaypoints = [];
//     const circleSegments = [
//         { angDeg: 210, yawOff: -60, label: "6. 원주비행 (H→B 구간)" },
//         { angDeg: 240, yawOff: -30, label: "6. 원주비행 (H→B 구간)" },
//         { angDeg: 270, yawOff: 0, label: "6. 원주 좌측 B 통과 (기수 0°)" },
//         { angDeg: 300, yawOff: 30, label: "6. 원주비행 (B→C 구간)" },
//         { angDeg: 330, yawOff: 60, label: "6. 원주비행 (B→C 구간)" },
//         { angDeg: 0, yawOff: 90, label: "6. 원주 상단 C 통과 (기수 90°)" },
//         { angDeg: 30, yawOff: 120, label: "6. 원주비행 (C→D 구간)" },
//         { angDeg: 60, yawOff: 150, label: "6. 원주비행 (C→D 구간)" },
//         { angDeg: 90, yawOff: 180, label: "6. 원주 우측 D 통과 (기수 180°)" },
//         { angDeg: 120, yawOff: 210, label: "6. 원주비행 (D→H 구간)" },
//         { angDeg: 150, yawOff: 240, label: "6. 원주비행 (D→H 구간)" },
//         { angDeg: 180, yawOff: 270, label: "6. 원주 완료 H 도착 (5초 정지)", hoverSec: 5 }
//     ];

//     circleSegments.forEach(seg => {
//         const rad = Cesium.Math.toRadians(seg.angDeg);
//         const pos = toCourseLonLat(7.5 + 7.5 * Math.cos(rad), 7.5 * Math.sin(rad));
//         circleWaypoints.push({
//             pos: pos,
//             alt: stdAlt,
//             addr: seg.label,
//             stageKey: "STAGE_6",
//             stageToast: "6단계: 원주 비행 (러더 턴) 실시",
//             mode: "GPS",
//             speed: 2.2,
//             hoverSec: seg.hoverSec || 0,
//             yawOff: seg.yawOff,
//             turnDir: 1
//         });
//     });
//     const rawCourseSequence = [
//         // [1. 비행 전 점검 및 시동] 시동 후 3초 대기
//         {
//             pos: ptH, alt: landAlt,
//             addr: "1. 비행 전 점검 및 시동 (3초 대기)",
//             stageKey: "STAGE_1", stageToast: "1단계: 비행 전 점검 및 시동 (3초 대기)",
//             mode: "GPS", speed: 1.5, hoverSec: 3, yawOff: 0, armOnStart: true
//         },

//         // [2. 이륙 및 조작 점검] 4m 이륙 후 5초 정지 -> 피치(전·후)·롤(좌·우)·요(좌·우턴) 점검 -> 기수 정면 5초 정지
//         {
//             pos: ptH, alt: stdAlt,
//             addr: "2. H 수직 이륙(4m) · 5초 정지",
//             stageKey: "STAGE_2", stageToast: "2단계: 이륙 및 조작 점검 (4m 이륙 후 5초 정지)",
//             mode: "GPS", speed: 1.8, hoverSec: 5, yawOff: 0
//         },
//         {
//             pos: ptH, alt: stdAlt,
//             addr: "2. 피치(전·후)·롤(좌·우)·요(좌·우턴) 반응 점검",
//             stageKey: "STAGE_2", mode: "GPS", speed: 1.8, hoverSec: 0, yawOff: 0, twitchCheck: true
//         },
//         {
//             pos: ptH, alt: stdAlt,
//             addr: "2. 기수 정면 정렬 · 5초 호버링",
//             stageKey: "STAGE_2", mode: "GPS", speed: 1.8, hoverSec: 5, yawOff: 0
//         },

//         // [3. 공중 정지비행 (좌·우 호버링)]
//         {
//             pos: ptA, alt: stdAlt,
//             addr: "3. H→A 이동 · 정면 5초 정지",
//             stageKey: "STAGE_3", stageToast: "3단계: 공중 정지비행 (좌·우 호버링)",
//             mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
//         },
//         {
//             pos: ptA, alt: stdAlt,
//             addr: "3. A 기수 좌 90°(반시계) 회전 · 5초 정지",
//             stageKey: "STAGE_3", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: -90, turnDir: -1
//         },
//         {
//             pos: ptA, alt: stdAlt,
//             addr: "3. A 반대편 180°(시계) 회전 · 5초 정지",
//             stageKey: "STAGE_3", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 90, turnDir: 1
//         },
//         {
//             pos: ptA, alt: stdAlt,
//             addr: "3. A 기수 정면 복귀 · 5초 정지",
//             stageKey: "STAGE_3", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0, turnDir: -1
//         },

//         // [4. 직진 및 후진 수평비행]
//         {
//             pos: ptE, alt: stdAlt,
//             addr: "4. A→E(40m) 직진 비행 (5초 정지)",
//             stageKey: "STAGE_4", stageToast: "4단계: 직진 및 후진 수평비행",
//             mode: "GPS", speed: 3.5, hoverSec: 5, yawOff: 0
//         },
//         {
//             pos: ptA, alt: stdAlt,
//             addr: "4. E→A 후진 복귀 · 기수정면 (5초 정지)",
//             stageKey: "STAGE_4", mode: "GPS", speed: 3.5, hoverSec: 5, yawOff: 0
//         },

//         // [5. 삼각 비행]
//         {
//             pos: ptD, alt: stdAlt,
//             addr: "5. 삼각 A→D 수평 이동 (5초 정지)",
//             stageKey: "STAGE_5", stageToast: "5단계: 삼각 비행 (45° 대각선 상승·하강)",
//             mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
//         },
//         {
//             pos: ptA, alt: triPeakAlt,
//             addr: "5. 삼각 D→A상공(+7.5m) 45° 상승 (5초 정지)",
//             stageKey: "STAGE_5", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
//         },
//         {
//             pos: ptB, alt: stdAlt,
//             addr: "5. 삼각 A상공→B 45° 하강 (5초 정지)",
//             stageKey: "STAGE_5", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
//         },
//         {
//             pos: ptA, alt: stdAlt,
//             addr: "5. 삼각 B→A 복귀 (5초 정지)",
//             stageKey: "STAGE_5", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
//         },

//         // [6. 원주 비행 (러더 턴)] A -> H 이동 -> 반시계 90° 회전(5초 정지) -> 원주 360° -> 정면 복귀(5초)
//         {
//             pos: ptH, alt: stdAlt,
//             addr: "6. A→H 이동",
//             stageKey: "STAGE_6", stageToast: "6단계: 원주 비행 (러더 턴)",
//             mode: "GPS", speed: 2.5, hoverSec: 0, yawOff: 0
//         },
//         {
//             pos: ptH, alt: stdAlt,
//             addr: "6. H 기수 좌 90°(반시계) 회전 (5초 정지)",
//             stageKey: "STAGE_6", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: -90, turnDir: -1
//         },
//         ...circleWaypoints,
//         {
//             pos: ptH, alt: stdAlt,
//             addr: "6. H 기수 정면 정렬 (5초 정지)",
//             stageKey: "STAGE_6", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0, turnDir: 1
//         },

//         // [7. 비상조작 (비상착륙)]
//         {
//             pos: ptH, alt: emergUpAlt,
//             addr: "7. H +2m 상승(6m) · '비상!' 구령 (5초 정지)",
//             stageKey: "STAGE_7", stageToast: "7단계: 비상조작 — '비상!' 구령 · 좌측 F 비상착륙",
//             isEmergencyToast: true,
//             mode: "GPS", speed: 2.0, hoverSec: 5, yawOff: 0
//         },
//         {
//             pos: ptFL, alt: groundH + 1.5,
//             addr: "7. 좌측 F(+1.5m) 최단 강하 (2초 정지)",
//             stageKey: "STAGE_7", mode: "GPS", speed: 3.5, hoverSec: 2, yawOff: 0
//         },
//         {
//             pos: ptFL, alt: landAlt,
//             addr: "7. 좌측 F 최종 접지 착륙 · 시동정지",
//             stageKey: "STAGE_7", mode: "GPS", speed: 1.5, hoverSec: 3, yawOff: 0, disarm: true
//         },

//         // [8. 정상접근 및 착륙]
//         {
//             pos: ptFL, alt: stdAlt,
//             addr: "8. [ATTI전환·시동] F 기준고도 이륙 (5초 정지)",
//             stageKey: "STAGE_8", stageToast: "8단계: 정상접근 및 착륙 (ATTI 모드 전환)",
//             mode: "ATTI", speed: 1.8, hoverSec: 5, yawOff: 0, armOnStart: true
//         },
//         {
//             pos: ptH, alt: stdAlt,
//             addr: "8. [ATTI] F→H 상공 수평 접근 (5초 정지)",
//             stageKey: "STAGE_8", mode: "ATTI", speed: 2.2, hoverSec: 5, yawOff: 0
//         },
//         {
//             pos: ptH, alt: landAlt,
//             addr: "8. [ATTI] H 수직 착륙 · 시동정지",
//             stageKey: "STAGE_8", mode: "ATTI", speed: 1.5, hoverSec: 3, yawOff: 0, disarm: true
//         },

//         // [9. 측풍접근 및 착륙]
//         {
//             pos: ptH, alt: stdAlt,
//             addr: "9. [GPS전환·시동] H 기준고도 이륙 (5초 정지)",
//             stageKey: "STAGE_9", stageToast: "9단계: 측풍접근 및 착륙 (GPS 모드 복귀)",
//             mode: "GPS", speed: 1.8, hoverSec: 5, yawOff: 0, armOnStart: true
//         },
//         {
//             pos: ptD, alt: stdAlt,
//             addr: "9. H→D 이동 (5초 정지)",
//             stageKey: "STAGE_9", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
//         },
//         {
//             pos: ptD, alt: stdAlt,
//             addr: "9. D 기수 우 90° 회전 (5초 정지)",
//             stageKey: "STAGE_9", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 90, turnDir: 1
//         },
//         {
//             pos: ptH, alt: stdAlt,
//             addr: "9. 기수 90° 유지 · D→H 최단 측풍 이동 (5초 정지)",
//             stageKey: "STAGE_9", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 90
//         }
//     ];

//     const updatedHome = Object.assign({}, homeNode, {
//         id: "Home",
//         alt: groundH,
//         altitude_Z: groundH,
//         roofBase: groundH,
//         heading_deg: headingDeg,
//         heading_rad: headRad,
//         heading_H: headRad,
//         fixedCourseHeading: headingDeg
//     });

//     const newWaypointList = [updatedHome];

//     rawCourseSequence.forEach((step, idx) => {
//         const wpHdgDeg = ((headingDeg + (step.yawOff || 0)) % 360 + 360) % 360;
//         const wpHdgRad = Cesium.Math.toRadians(wpHdgDeg);
//         newWaypointList.push({
//             id: `WP_${idx + 1}`,
//             lon: step.pos.lon,
//             lat: step.pos.lat,
//             alt: step.alt,
//             altitude_Z: step.alt,
//             roofBase: groundH,
//             address: step.addr,
//             stageKey: step.stageKey || "",
//             stageToast: step.stageToast || "",
//             isEmergencyToast: Boolean(step.isEmergencyToast),
//             flightMode: step.mode,
//             stepSpeed: step.speed || 2.5,
//             hoverSec: step.hoverSec || 0,
//             turnDir: step.turnDir || 0,
//             twitchCheck: Boolean(step.twitchCheck),
//             armOnStart: Boolean(step.armOnStart),
//             disarmOnArrive: Boolean(step.disarm),
//             isBuilding: false,
//             heading_deg: wpHdgDeg,
//             heading_H: wpHdgRad
//         });
//     });

//     const finalCrosswindHdgDeg = ((headingDeg + 90) % 360 + 360) % 360;
//     newWaypointList.push({
//         id: "Destination",
//         lon: baseLon,
//         lat: baseLat,
//         alt: groundH,
//         altitude_Z: groundH,
//         roofBase: groundH,
//         address: "9. H 기수 90° 유지 수직 착륙 · 시동정지",
//         stageKey: "STAGE_9",
//         flightMode: "GPS",
//         stepSpeed: 1.5,
//         hoverSec: 2,
//         disarmOnArrive: true,
//         isBuilding: false,
//         heading_deg: finalCrosswindHdgDeg,
//         heading_H: Cesium.Math.toRadians(finalCrosswindHdgDeg)
//     });

//     if (window.GcsApp && window.GcsApp.state) {
//         window.GcsApp.state.waypointList = newWaypointList;
//     }
//     window.waypointList = newWaypointList;

//     window.gcsAutoNodesPreparedGuard = true;
//     window.gcsUserManualAltOverrideLock = true;
//     window.gcsLockFixedCameraDuringCourse = true;

//     // 좌측 패널 WP 카드 정상 렌더링
//     if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
//     if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();

//     if (lockedCamDest && lockedCamOri && typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
//         const viewer = ws3d.viewer;
//         if (viewer.camera._currentFlight) viewer.camera.cancelFlight();
//         viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
//         viewer.camera.setView({ destination: lockedCamDest, orientation: lockedCamOri });
//         viewer.scene.requestRender();
//     }
// };

// =========================================================================
// [Part 6] 1종 실기평가 표준 코스(1~9단계) 자동비행 경로 생성기 (기준고도 & 3시콘/9시콘 반영)
// =========================================================================
window.generateClass1TestCourseWaypoints = function (options) {
    const opts = options || window._gcsClass1FlightConfig || { stdAltOffset: 4.0, triangleDir: "3OCLOCK" };
    const rawStdAlt = parseFloat(opts.stdAltOffset);
    const stdAltOffset = (!isNaN(rawStdAlt)) ? Math.max(3.0, Math.min(5.0, Math.round(rawStdAlt * 2) / 2)) : 4.0;
    const triangleDir = (opts.triangleDir === "9OCLOCK") ? "9OCLOCK" : "3OCLOCK";
    window._gcsClass1FlightConfig = { stdAltOffset, triangleDir };

    const state = window.GcsApp && window.GcsApp.state;
    const list = (state && Array.isArray(state.waypointList)) ? state.waypointList : (window.waypointList || []);
    const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");

    if (!homeNode) {
        showPortToast("⚠️ 먼저 포트(Home)를 선택하거나 지도에 포트를 설정해 주세요.", true);
        return false;
    }

    if (homeNode.isHomeCard === true || homeNode.portId === "home_unique_slot") {
        showPortToast("⚠️ 전경 홈카드가 아닌 실제 비행 포트(#1라인 등)를 선택한 뒤 실행해 주세요.", true);
        return false;
    }

    let lockedCamDest = null;
    let lockedCamOri = null;
    if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.camera) {
        const cam = ws3d.viewer.camera;
        lockedCamDest = Cesium.Cartesian3.clone(cam.position);
        lockedCamOri = { heading: cam.heading, pitch: cam.pitch, roll: cam.roll };
    }

    if (typeof window.clearGcsSimulationResiduals === "function") {
        window.clearGcsSimulationResiduals();
    }

    const baseLon = parseFloat(homeNode.lon);
    const baseLat = parseFloat(homeNode.lat);
    const cfg = window.GCS_DRONE_MODEL_CFG || {};
    let groundH = parseFloat(homeNode.roofBase);
    if (isNaN(groundH) || groundH <= 0) {
        groundH = (typeof cfg.LOCKED_PAD_GROUND_ALT === "number" && !isNaN(cfg.LOCKED_PAD_GROUND_ALT))
            ? cfg.LOCKED_PAD_GROUND_ALT
            : 0;
    }
    cfg.LOCKED_PAD_GROUND_ALT = groundH;
    window.GCS_DRONE_MODEL_CFG = cfg;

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

    // 선택된 기준고도(3.0 ~ 5.0m) 반영
    const stdAlt = groundH + stdAltOffset;          // 기준 고도: +3.0 ~ +5.0m
    const emergUpAlt = stdAlt + 2.0;                // 7단계 비상 상승 고도: 기준고도 +2.0m
    const triPeakAlt = stdAlt + 7.5;                // 5단계 삼각 상공 목표 고도: 기준고도 +7.5m
    const landAlt = groundH;                        // 지면 접지: 0.0m

    const ptH = { lon: baseLon, lat: baseLat };     // H (0, 0)
    const ptA = toCourseLonLat(7.5, 0.0);           // A (7.5, 0)
    const ptB = toCourseLonLat(7.5, -7.5);          // B (7.5, -7.5)
    const ptC = toCourseLonLat(15.0, 0.0);          // C (15.0, 0)
    const ptD = toCourseLonLat(7.5, 7.5);           // D (7.5, +7.5)
    const ptE = toCourseLonLat(47.5, 0.0);          // E (47.5, 0)
    const ptFL = toCourseLonLat(0.0, -7.5);         // F (0, -7.5)

    // [5단계 삼각 비행] 3시콘(A→D→A상공→B→A) vs 9시콘(A→B→A상공→D→A) 분기
    const triangleSteps = (triangleDir === "9OCLOCK")
        ? [
            {
                pos: ptB, alt: stdAlt,
                addr: "5. [9시콘] 삼각 A→B 수평 이동 (5초 정지)",
                stageKey: "STAGE_5", stageToast: `5단계: 삼각 비행 [9시콘: A→B→A상공→D→A] (기준고도 ${stdAltOffset.toFixed(1)}m)`,
                mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
            },
            {
                pos: ptA, alt: triPeakAlt,
                addr: "5. [9시콘] 삼각 B→A상공(+7.5m) 45° 상승 (5초 정지)",
                stageKey: "STAGE_5", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
            },
            {
                pos: ptD, alt: stdAlt,
                addr: "5. [9시콘] 삼각 A상공→D 45° 하강 (5초 정지)",
                stageKey: "STAGE_5", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
            },
            {
                pos: ptA, alt: stdAlt,
                addr: "5. [9시콘] 삼각 D→A 복귀 (5초 정지)",
                stageKey: "STAGE_5", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
            }
        ]
        : [
            {
                pos: ptD, alt: stdAlt,
                addr: "5. [3시콘] 삼각 A→D 수평 이동 (5초 정지)",
                stageKey: "STAGE_5", stageToast: `5단계: 삼각 비행 [3시콘: A→D→A상공→B→A] (기준고도 ${stdAltOffset.toFixed(1)}m)`,
                mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
            },
            {
                pos: ptA, alt: triPeakAlt,
                addr: "5. [3시콘] 삼각 D→A상공(+7.5m) 45° 상승 (5초 정지)",
                stageKey: "STAGE_5", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
            },
            {
                pos: ptB, alt: stdAlt,
                addr: "5. [3시콘] 삼각 A상공→B 45° 하강 (5초 정지)",
                stageKey: "STAGE_5", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
            },
            {
                pos: ptA, alt: stdAlt,
                addr: "5. [3시콘] 삼각 B→A 복귀 (5초 정지)",
                stageKey: "STAGE_5", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
            }
        ];

    // [6단계 원주 비행 (러더 턴)]
    const circleWaypoints = [];
    const circleSegments = [
        { angDeg: 210, yawOff: -60, label: "6. 원주비행 (H→B 구간)" },
        { angDeg: 240, yawOff: -30, label: "6. 원주비행 (H→B 구간)" },
        { angDeg: 270, yawOff: 0, label: "6. 원주 좌측 B 통과 (기수 0°)" },
        { angDeg: 300, yawOff: 30, label: "6. 원주비행 (B→C 구간)" },
        { angDeg: 330, yawOff: 60, label: "6. 원주비행 (B→C 구간)" },
        { angDeg: 0, yawOff: 90, label: "6. 원주 상단 C 통과 (기수 90°)" },
        { angDeg: 30, yawOff: 120, label: "6. 원주비행 (C→D 구간)" },
        { angDeg: 60, yawOff: 150, label: "6. 원주비행 (C→D 구간)" },
        { angDeg: 90, yawOff: 180, label: "6. 원주 우측 D 통과 (기수 180°)" },
        { angDeg: 120, yawOff: 210, label: "6. 원주비행 (D→H 구간)" },
        { angDeg: 150, yawOff: 240, label: "6. 원주비행 (D→H 구간)" },
        { angDeg: 180, yawOff: 270, label: "6. 원주 완료 H 도착 (5초 정지)", hoverSec: 5 }
    ];

    circleSegments.forEach(seg => {
        const rad = Cesium.Math.toRadians(seg.angDeg);
        const pos = toCourseLonLat(7.5 + 7.5 * Math.cos(rad), 7.5 * Math.sin(rad));
        circleWaypoints.push({
            pos: pos,
            alt: stdAlt,
            addr: seg.label,
            stageKey: "STAGE_6",
            stageToast: "6단계: 원주 비행 (러더 턴) 실시",
            mode: "GPS",
            speed: 2.2,
            hoverSec: seg.hoverSec || 0,
            yawOff: seg.yawOff,
            turnDir: 1
        });
    });

    const rawCourseSequence = [
        // [1. 비행 전 점검 및 시동]
        {
            pos: ptH, alt: landAlt,
            addr: "1. 비행 전 점검 및 시동 (3초 대기)",
            stageKey: "STAGE_1", stageToast: `1단계: 비행 전 점검 및 시동 (기준고도 ${stdAltOffset.toFixed(1)}m 설정)`,
            mode: "GPS", speed: 1.5, hoverSec: 3, yawOff: 0, armOnStart: true
        },

        // [2. 이륙 및 조작 점검]
        {
            pos: ptH, alt: stdAlt,
            addr: `2. H 수직 이륙(${stdAltOffset.toFixed(1)}m) · 5초 정지`,
            stageKey: "STAGE_2", stageToast: `2단계: 이륙 및 조작 점검 (${stdAltOffset.toFixed(1)}m 이륙 후 5초 정지)`,
            mode: "GPS", speed: 1.8, hoverSec: 5, yawOff: 0
        },
        {
            pos: ptH, alt: stdAlt,
            addr: "2. 피치(전·후)·롤(좌·우)·요(좌·우턴) 반응 점검",
            stageKey: "STAGE_2", mode: "GPS", speed: 1.8, hoverSec: 0, yawOff: 0, twitchCheck: true
        },
        {
            pos: ptH, alt: stdAlt,
            addr: "2. 기수 정면 정렬 · 5초 호버링",
            stageKey: "STAGE_2", mode: "GPS", speed: 1.8, hoverSec: 5, yawOff: 0
        },

        // [3. 공중 정지비행 (좌·우 호버링)]
        {
            pos: ptA, alt: stdAlt,
            addr: "3. H→A 이동 · 정면 5초 정지",
            stageKey: "STAGE_3", stageToast: "3단계: 공중 정지비행 (좌·우 호버링)",
            mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
        },
        {
            pos: ptA, alt: stdAlt,
            addr: "3. A 기수 좌 90°(반시계) 회전 · 5초 정지",
            stageKey: "STAGE_3", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: -90, turnDir: -1
        },
        {
            pos: ptA, alt: stdAlt,
            addr: "3. A 반대편 180°(시계) 회전 · 5초 정지",
            stageKey: "STAGE_3", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 90, turnDir: 1
        },
        {
            pos: ptA, alt: stdAlt,
            addr: "3. A 기수 정면 복귀 · 5초 정지",
            stageKey: "STAGE_3", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0, turnDir: -1
        },

        // [4. 직진 및 후진 수평비행]
        {
            pos: ptE, alt: stdAlt,
            addr: "4. A→E(40m) 직진 비행 (5초 정지)",
            stageKey: "STAGE_4", stageToast: "4단계: 직진 및 후진 수평비행",
            mode: "GPS", speed: 3.5, hoverSec: 5, yawOff: 0
        },
        {
            pos: ptA, alt: stdAlt,
            addr: "4. E→A 후진 복귀 · 기수정면 (5초 정지)",
            stageKey: "STAGE_4", mode: "GPS", speed: 3.5, hoverSec: 5, yawOff: 0
        },

        // [5. 삼각 비행 (선택한 3시콘 / 9시콘 반영)]
        ...triangleSteps,

        // [6. 원주 비행 (러더 턴)]
        {
            pos: ptH, alt: stdAlt,
            addr: "6. A→H 이동",
            stageKey: "STAGE_6", stageToast: "6단계: 원주 비행 (러더 턴)",
            mode: "GPS", speed: 2.5, hoverSec: 0, yawOff: 0
        },
        {
            pos: ptH, alt: stdAlt,
            addr: "6. H 기수 좌 90°(반시계) 회전 (5초 정지)",
            stageKey: "STAGE_6", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: -90, turnDir: -1
        },
        ...circleWaypoints,
        {
            pos: ptH, alt: stdAlt,
            addr: "6. H 기수 정면 정렬 (5초 정지)",
            stageKey: "STAGE_6", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0, turnDir: 1
        },
        // [7. 비상조작 (비상착륙)]
        {
            pos: ptH, alt: emergUpAlt,
            addr: `7. H + 2m 상승(${(stdAltOffset + 2.0).toFixed(1)}m) · '비상!' 구령(5초 정지)`,
                stageKey: "STAGE_7", stageToast: "7단계: 비상조작 — '비상!' 구령 · 좌측 F 비상착륙",
                    isEmergencyToast: true,
                        mode: "GPS", speed: 2.0, hoverSec: 5, yawOff: 0
        },
        {
            pos: ptFL, alt: groundH + 1.5,
                addr: "7. 좌측 F(+1.5m) 최단 강하 (2초 정지)",
                    stageKey: "STAGE_7", mode: "GPS", speed: 3.5, hoverSec: 2, yawOff: 0
        },
        {
            pos: ptFL, alt: landAlt,
                addr: "7. 좌측 F 최종 접지 착륙 · 시동정지",
                    stageKey: "STAGE_7", mode: "GPS", speed: 1.5, hoverSec: 3, yawOff: 0, disarm: true
        },
        // [8. 정상접근 및 착륙]
        {
            pos: ptFL, alt: stdAlt,
                addr: "8. [ATTI전환·시동] F 기준고도 이륙 (5초 정지)",
                    stageKey: "STAGE_8", stageToast: "8단계: 정상접근 및 착륙 (ATTI 모드 전환)",
                        mode: "ATTI", speed: 1.8, hoverSec: 5, yawOff: 0, armOnStart: true
        },
        {
            pos: ptH, alt: stdAlt,
                addr: "8. [ATTI] F→H 상공 수평 접근 (5초 정지)",
                    stageKey: "STAGE_8", mode: "ATTI", speed: 2.2, hoverSec: 5, yawOff: 0
        },
        {
            pos: ptH, alt: landAlt,
                addr: "8. [ATTI] H 수직 착륙 · 시동정지",
                    stageKey: "STAGE_8", mode: "ATTI", speed: 1.5, hoverSec: 3, yawOff: 0, disarm: true
        },
        // [9. 측풍접근 및 착륙]
        {
            pos: ptH, alt: stdAlt,
                addr: "9. [GPS전환·시동] H 기준고도 이륙 (5초 정지)",
                    stageKey: "STAGE_9", stageToast: "9단계: 측풍접근 및 착륙 (GPS 모드 복귀)",
                        mode: "GPS", speed: 1.8, hoverSec: 5, yawOff: 0, armOnStart: true
        },
        {
            pos: ptD, alt: stdAlt,
                addr: "9. H→D 이동 (5초 정지)",
                    stageKey: "STAGE_9", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 0
        },
        {
            pos: ptD, alt: stdAlt,
                addr: "9. D 기수 우 90° 회전 (5초 정지)",
                    stageKey: "STAGE_9", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 90, turnDir: 1
        },
        {
            pos: ptH, alt: stdAlt,
                addr: "9. 기수 90° 유지 · D→H 최단 측풍 이동 (5초 정지)",
                    stageKey: "STAGE_9", mode: "GPS", speed: 2.5, hoverSec: 5, yawOff: 90
        }
        ];
    const updatedHome = Object.assign({}, homeNode, {
        id: "Home",
        alt: groundH,
        altitude_Z: groundH,
        roofBase: groundH,
        heading_deg: headingDeg,
        heading_rad: headRad,
        heading_H: headRad,
        fixedCourseHeading: headingDeg
    });
    const newWaypointList = [updatedHome];
    rawCourseSequence.forEach((step, idx) => {
        const wpHdgDeg = ((headingDeg + (step.yawOff || 0)) % 360 + 360) % 360;
        const wpHdgRad = Cesium.Math.toRadians(wpHdgDeg);
        newWaypointList.push({
            id: `WP_${ idx + 1}`,
        lon: step.pos.lon,
        lat: step.pos.lat,
        alt: step.alt,
        altitude_Z: step.alt,
        roofBase: groundH,
        address: step.addr,
        stageKey: step.stageKey || "",
        stageToast: step.stageToast || "",
        isEmergencyToast: Boolean(step.isEmergencyToast),
        flightMode: step.mode,
        stepSpeed: step.speed || 2.5,
        hoverSec: step.hoverSec || 0,
        turnDir: step.turnDir || 0,
        twitchCheck: Boolean(step.twitchCheck),
        armOnStart: Boolean(step.armOnStart),
        disarmOnArrive: Boolean(step.disarm),
        isBuilding: false,
        heading_deg: wpHdgDeg,
        heading_H: wpHdgRad
    });
    });
    const finalCrosswindHdgDeg = ((headingDeg + 90) % 360 + 360) % 360;
    newWaypointList.push({
        id: "Destination",
        lon: baseLon,
        lat: baseLat,
        alt: groundH,
        altitude_Z: groundH,
        roofBase: groundH,
        address: "9. H 기수 90° 유지 수직 착륙 · 시동정지",
        stageKey: "STAGE_9",
        flightMode: "GPS",
        stepSpeed: 1.5,
        hoverSec: 2,
        disarmOnArrive: true,
        isBuilding: false,
        heading_deg: finalCrosswindHdgDeg,
        heading_H: Cesium.Math.toRadians(finalCrosswindHdgDeg)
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
    if (lockedCamDest && lockedCamOri && typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
        const viewer = ws3d.viewer;
        if (viewer.camera._currentFlight) viewer.camera.cancelFlight();
        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
        viewer.camera.setView({ destination: lockedCamDest, orientation: lockedCamOri });
        viewer.scene.requestRender();
    }
    return true;
};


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

                // 바닥 대기 드론(GCS_HOME_GROUND_DRONE_MODEL) 1대만 단일 기체로 사용
                const singleDrone = viewer.entities.getById("GCS_HOME_GROUND_DRONE_MODEL");
                if (singleDrone) {
                    singleDrone.show = true;
                    window.gcsSimulatedDroneEntity = singleDrone;
                }

                // 백업해둔 고도 웨이포인트 즉시 복원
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

                    const curTime = viewer.clock.currentTime;
                    const groundDrone = viewer.entities.getById("GCS_HOME_GROUND_DRONE_MODEL");
                    if (!groundDrone) return;
                    groundDrone.show = true;

                    // 2) 자율비행 내부 가상 궤적 엔티티에서 좌표/자세만 추출하고 중복 모델은 숨김
                    const virtualSimEnt = viewer.entities.getById("GCS_VIRTUAL_3D_SITL_DRONE") ||
                        viewer.entities.values.find(e => e && e !== groundDrone && e.model);

                    let livePos = null;
                    let liveOri = null;

                    if (virtualSimEnt) {
                        if (virtualSimEnt.model) virtualSimEnt.model.show = false;
                        if (virtualSimEnt.label) virtualSimEnt.label = undefined;
                        if (virtualSimEnt.position) livePos = virtualSimEnt.position.getValue(curTime);
                        if (virtualSimEnt.orientation) liveOri = virtualSimEnt.orientation.getValue(curTime);
                    }

                    // 외부 SITL 텍스트 잔여 엔티티 정리
                    const extraLabels = [];
                    viewer.entities.values.forEach(ent => {
                        if (!ent || ent === groundDrone || !ent.label || !ent.label.text) return;
                        const txt = String(ent.label.text.getValue(curTime) || "");
                        if (txt.includes("SITL") || txt.includes("16.8V") || txt.includes("UAV")) {
                            extraLabels.push(ent);
                        }
                    });
                    extraLabels.forEach(ent => {
                        if (ent.model) ent.label = undefined;
                        else viewer.entities.remove(ent);
                    });

                    // 3) 추출된 자율비행 좌표/자세를 바닥 대기 드론(GCS_HOME_GROUND_DRONE_MODEL)에 직접 동기화
                    if (Cesium.defined(livePos)) {
                        const c = Cesium.Cartographic.fromCartesian(livePos);
                        const dLon = Cesium.Math.toDegrees(c.longitude);
                        const dLat = Cesium.Math.toDegrees(c.latitude);
                        const dAlt = c.height;
                        const relAlt = Math.max(0, dAlt - baseGroundH);

                        const cfg = window.GCS_DRONE_MODEL_CFG || { SKID_GROUND_OFFSET_M: 0.0, HUB_CENTER_OFFSET_M: 0.35 };
                        const renderPos = Cesium.Cartesian3.fromDegrees(dLon, dLat, dAlt + (cfg.SKID_GROUND_OFFSET_M || 0.0));
                        groundDrone.position = renderPos;
                        if (Cesium.defined(liveOri)) {
                            groundDrone.orientation = liveOri;
                        }

                        // 수직 파선 & 기수 화살표도 동일 기체 허브 중심에 결합
                        const hubPos = Cesium.Cartesian3.fromDegrees(dLon, dLat, dAlt + (cfg.HUB_CENTER_OFFSET_M || 0.35));
                        const dropEnt = viewer.entities.getById("GCS_MANUAL_DROP_LINE");
                        if (dropEnt) {
                            dropEnt.show = true;
                            dropEnt.polyline.positions = [
                                Cesium.Cartesian3.fromDegrees(dLon, dLat, baseGroundH),
                                hubPos
                            ];
                        }

                        // 현재 수행 중인 1종 실기 코스명 & 고도 라벨 표기
                        let activeCourseName = "1종 실기평가 자율비행";
                        let minDistM = Infinity;
                        for (let i = 1; i < backupList.length; i++) {
                            const wp = backupList[i];
                            const distM = Math.hypot((parseFloat(wp.lon) - dLon) * 88000, (parseFloat(wp.lat) - dLat) * 111320);
                            if (distM < minDistM) {
                                minDistM = distM;
                                activeCourseName = String(wp.address || wp.id).replace(/^\d+\.\s*/, "");
                            }
                        }

                        if (groundDrone.label) {
                            groundDrone.label.show = true;
                            groundDrone.label.text = `🎓 ${activeCourseName} (${relAlt.toFixed(1)}, ${Math.round(dAlt)})`;
                            groundDrone.label.fillColor = Cesium.Color.SPRINGGREEN;
                        }
                    }
                };
                viewer.scene.postRender.addEventListener(window._class1FixedCamPostRender);

                // 자율비행 종료/정지/중단 시 동일 기체(GCS_HOME_GROUND_DRONE_MODEL)를 H 패드 바닥 대기 상태로 복귀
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
                    if (typeof window.rebuildGcsPipelineAndLabels === "function") {
                        window.rebuildGcsPipelineAndLabels();
                    }
                };

                return res;
            }
            return origSim.apply(this, arguments);
        };
        window.startGcsDroneSimulation._isCamLocked = true;
    }, 300);
})();

// // 좌측 웨이포인트 패널 상단에 [🎓 1종 실기코스 자동생성] 버튼 자동 삽입 및 바인딩
// (function mountClass1CourseButton() {
//     const injectTimer = setInterval(() => {
//         if (document.getElementById("btn_generate_class1_course")) {
//             clearInterval(injectTimer);
//             return;
//         }

//         const optimizeBtn = Array.from(document.querySelectorAll("button")).find(b => {
//             const t = (b.textContent || "").trim();
//             return t.includes("최적화") || t.includes("시뮬레이션") || t.includes("자율비행");
//         });

//         const hostContainer = optimizeBtn ? optimizeBtn.parentElement : (document.getElementById("waypoint-list-container")?.parentElement);
//         if (!hostContainer) return;

//         clearInterval(injectTimer);

//         const btn = document.createElement("button");
//         btn.id = "btn_generate_class1_course";
//         btn.type = "button";
//         btn.textContent = "🎓 1종 실기코스 자동생성";
//         btn.title = "선택된 포트 기준으로 이륙(5m)→호버링→삼각→원주→직진→착륙 경로를 자동 생성합니다";
//         btn.style.cssText = [
//             "width:100%", "margin:6px 0", "padding:8px 10px",
//             "background:linear-gradient(135deg, #059669, #10b981)",
//             "color:#ffffff", "border:1px solid #34d399", "border-radius:6px",
//             "font-size:12.5px", "font-weight:800", "cursor:pointer",
//             "box-shadow:0 3px 10px rgba(16, 185, 129, 0.35)"
//         ].join(";");

//         btn.addEventListener("click", function (e) {
//             e.stopPropagation();
//             window.generateClass1TestCourseWaypoints();
//         });

//         if (optimizeBtn && optimizeBtn.parentElement === hostContainer) {
//             hostContainer.insertBefore(btn, optimizeBtn);
//         } else {
//             hostContainer.prepend(btn);
//         }
//     }, 300);
// })();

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
            { code: "A", fwd: 7.5, right: 0.0, name: "A(호버링)" },
            { code: "B", fwd: 7.5, right: -7.5, name: "B(삼각좌측)" },
            { code: "C", fwd: 15.0, right: 0.0, name: "C(삼각정점)" },
            { code: "D", fwd: 7.5, right: 7.5, name: "D(삼각우측)" },
            { code: "E", fwd: 47.5, right: 0.0, name: "E(40m직진)" }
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


// =========================================================================
// [Part 9] 3D 지도 'H (#N라인)' 포트 마커/라벨 클릭 시 해당 라인 카드로 즉시 이동
// =========================================================================
(function initMapLineLabelClickNavigator() {
    let isBound = false;

    function extractLineInfo(pickedObj) {
        if (!pickedObj || !pickedObj.id) return null;
        const ent = pickedObj.id;
        const now = (typeof ws3d !== "undefined" && ws3d?.viewer) ? ws3d.viewer.clock.currentTime : undefined;

        const labelText = (ent.label && ent.label.text && typeof ent.label.text.getValue === "function")
            ? String(ent.label.text.getValue(now) || "")
            : String(ent.name || ent.id || "");

        // "H (#1라인)", "#2라인", "PORT_3" 등에서 라인 번호 추출
        const lineMatch = labelText.match(/#?(\d+)\s*라인/) || String(ent.id || "").match(/(\d+)/);
        if (!lineMatch && !labelText.includes("라인")) return null;

        return {
            lineNum: lineMatch ? lineMatch[1] : null,
            rawText: labelText.trim(),
            entity: ent
        };
    }

    function navigateToPortLineCard(info) {
        const keyword = info.lineNum ? `#${info.lineNum}라인` : info.rawText;
        const numOnly = info.lineNum;

        // 1순위: 전역 포트 선택/전환 함수가 등록되어 있으면 직접 호출
        if (typeof window.selectGcsPortByLine === "function") {
            window.selectGcsPortByLine(keyword, numOnly);
            return true;
        }
        if (typeof window.switchGcsPortCard === "function") {
            window.switchGcsPortCard(keyword, numOnly);
            return true;
        }

        // 2순위: 화면 내 포트 카드 탭 / 버튼 / 리스트 아이템에서 해당 라인 텍스트 찾아 클릭 트리거
        const candidates = Array.from(document.querySelectorAll(
            "[data-port-line], [data-line], .port-card-tab, .port-item, .line-btn, button, [role='tab']"
        ));
        const targetEl = candidates.find(el => {
            if (el.closest("#cesiumContainer") || el.closest("#ws3d_map")) return false;
            const txt = (el.textContent || "").trim();
            const dataVal = (el.getAttribute("data-port-line") || el.getAttribute("data-line") || "").trim();
            if (numOnly && (dataVal === numOnly || dataVal === `#${numOnly}라인`)) return true;
            return txt.includes(keyword) || (numOnly && txt.includes(`${numOnly}라인`));
        });

        if (targetEl) {
            targetEl.click();
            targetEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
            return true;
        }

        // 3순위: 포트 선택 <select> 드롭다운이 있는 경우 해당 옵션 선택 후 change 이벤트 발생
        const selects = Array.from(document.querySelectorAll("select"));
        for (const sel of selects) {
            const opt = Array.from(sel.options).find(o =>
                (o.text || "").includes(keyword) || (numOnly && (o.text || "").includes(`${numOnly}라인`))
            );
            if (opt) {
                sel.value = opt.value;
                sel.dispatchEvent(new Event("change", { bubbles: true }));
                return true;
            }
        }

        return false;
    }

    function tryBindCesiumClickHandler() {
        if (isBound || typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || !ws3d.viewer.scene) return;
        const viewer = ws3d.viewer;
        const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);

        // 마우스 호버 시 'H (#N라인)' 위에서 포인터 커서 표시
        handler.setInputAction(function (movement) {
            const picked = viewer.scene.pick(movement.endPosition);
            const info = extractLineInfo(picked);
            viewer.scene.canvas.style.cursor = info ? "pointer" : "";
        }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

        // 좌클릭 시 해당 라인 카드로 즉시 이동
        handler.setInputAction(function (click) {
            const picked = viewer.scene.pick(click.position);
            const info = extractLineInfo(picked);
            if (!info) return;

            navigateToPortLineCard(info);
        }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

        isBound = true;
    }

    const bindTimer = setInterval(() => {
        tryBindCesiumClickHandler();
        if (isBound) clearInterval(bindTimer);
    }, 500);
})();

// =========================================================================
// [Part 9-2] 단계별 3D 공중 가이드라인 생성기 (자율비행 & 수동비행 공용)
// =========================================================================
window.clearStage3DGuideLines = function () {
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
    const viewer = ws3d.viewer;
    if (Array.isArray(window._gcsStageGuideEntities)) {
        window._gcsStageGuideEntities.forEach(ent => {
            if (ent && viewer.entities.contains(ent)) viewer.entities.remove(ent);
        });
    }
    window._gcsStageGuideEntities = [];
    window._gcsActiveGuideSegments = []; // 향후 수동비행 오차 측정용 3D 선분 데이터
};

// [Part 9-2] renderStage3DGuideLine: 실시간 지형 표고 동기화 & 드론 궤적 100% 일치
window.renderStage3DGuideLine = function (stageKey) {
    window.clearStage3DGuideLines();
    if (!stageKey || typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;

    const viewer = ws3d.viewer;
    const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
    const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");
    if (!homeNode) return;

    const baseLon = parseFloat(homeNode.lon);
    const baseLat = parseFloat(homeNode.lat);

    // 1순위: 현재 웨이포인트(homeNode.roofBase)에 실제 반영된 기준 지면고도 사용 (드론 고도와 100% 동일 기준)
    // 2순위: globe.getHeight 실시간 조회
    let groundH = parseFloat(homeNode.roofBase);
    if (isNaN(groundH) || groundH <= 0) {
        const cfg = window.GCS_DRONE_MODEL_CFG || {};
        if (typeof cfg.LOCKED_PAD_GROUND_ALT === "number" && !isNaN(cfg.LOCKED_PAD_GROUND_ALT)) {
            groundH = cfg.LOCKED_PAD_GROUND_ALT;
        } else if (viewer.scene && viewer.scene.globe) {
            const gH = viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(baseLon, baseLat));
            groundH = (typeof gH === "number" && !isNaN(gH)) ? gH : 0;
        } else {
            groundH = 0;
        }
    }

    let courseHeadingDeg = parseFloat(homeNode.fixedCourseHeading);
    if (isNaN(courseHeadingDeg)) courseHeadingDeg = parseFloat(homeNode.heading_deg) || 0;
    const headRad = Cesium.Math.toRadians(((courseHeadingDeg % 360) + 360) % 360);

    const mPerDegLat = 111320.0;
    const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(baseLat));

    // 드론 허브 중심 오프셋(+0.35m)과 일치시켜 선이 드론 기체 중심을 정확히 관통하도록 보정
    const hubOffset = (window.GCS_DRONE_MODEL_CFG && typeof window.GCS_DRONE_MODEL_CFG.HUB_CENTER_OFFSET_M === "number")
        ? window.GCS_DRONE_MODEL_CFG.HUB_CENTER_OFFSET_M
        : 0.35;

    const to3D = (fwdM, rightM, relAlt) => {
        const dN = fwdM * Math.cos(headRad) - rightM * Math.sin(headRad);
        const dE = fwdM * Math.sin(headRad) + rightM * Math.cos(headRad);
        const zOffset = (relAlt <= 0.01) ? 0.05 : (relAlt + hubOffset);
        return Cesium.Cartesian3.fromDegrees(
            baseLon + (dE / mPerDegLon),
            baseLat + (dN / mPerDegLat),
            groundH + zOffset
        );
    };

    const addGuidePolyline = (pts3D, color, width = 5.0, dashed = false) => {
        const mat = dashed
            ? new Cesium.PolylineDashMaterialProperty({ color: color, dashLength: 12.0 })
            : color;

        const ent = viewer.entities.add({
            polyline: {
                positions: pts3D,
                width: width,
                material: mat,
                arcType: Cesium.ArcType.NONE,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });
        window._gcsStageGuideEntities.push(ent);

        for (let i = 0; i < pts3D.length - 1; i++) {
            window._gcsActiveGuideSegments.push({ a: pts3D[i], b: pts3D[i + 1] });
        }
    };

    const addVerticalPillar = (fwdM, rightM, topRelAlt, color) => {
        const ent = viewer.entities.add({
            polyline: {
                positions: [to3D(fwdM, rightM, 0.0), to3D(fwdM, rightM, topRelAlt)],
                width: 2.0,
                material: new Cesium.PolylineDashMaterialProperty({ color: color.withAlpha(0.55), dashLength: 8.0 }),
                arcType: Cesium.ArcType.NONE,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });
        window._gcsStageGuideEntities.push(ent);
    };

    const flightCfg = window._gcsClass1FlightConfig || { stdAltOffset: 4.0, triangleDir: "3OCLOCK" };
    const STD = parseFloat(flightCfg.stdAltOffset) || 4.0;
    const PEAK = STD + 7.5;

    if (stageKey === "STAGE_1" || stageKey === "STAGE_2") {
        addGuidePolyline([to3D(0, 0, 0), to3D(0, 0, STD)], Cesium.Color.SPRINGGREEN, 5.0);
    } else if (stageKey === "STAGE_3") {
        addGuidePolyline([to3D(0, 0, STD), to3D(7.5, 0, STD)], Cesium.Color.CYAN, 5.0);
        addVerticalPillar(7.5, 0, STD, Cesium.Color.CYAN);
    } else if (stageKey === "STAGE_4") {
        addGuidePolyline([to3D(7.5, 0, STD), to3D(47.5, 0, STD)], Cesium.Color.YELLOW, 6.0);
        addVerticalPillar(7.5, 0, STD, Cesium.Color.YELLOW);
        addVerticalPillar(47.5, 0, STD, Cesium.Color.YELLOW);
    } else if (stageKey === "STAGE_5") {
        const triPts = (flightCfg.triangleDir === "9OCLOCK")
            ? [to3D(7.5, 0, STD), to3D(7.5, -7.5, STD), to3D(7.5, 0, PEAK), to3D(7.5, 7.5, STD), to3D(7.5, 0, STD)]
            : [to3D(7.5, 0, STD), to3D(7.5, 7.5, STD), to3D(7.5, 0, PEAK), to3D(7.5, -7.5, STD), to3D(7.5, 0, STD)];
        addGuidePolyline(triPts, Cesium.Color.AQUA, 6.0);
        addVerticalPillar(7.5, 0, PEAK, Cesium.Color.AQUA);
        addVerticalPillar(7.5, 7.5, STD, Cesium.Color.AQUA);
        addVerticalPillar(7.5, -7.5, STD, Cesium.Color.AQUA);
    } else if (stageKey === "STAGE_6") {
        addGuidePolyline([to3D(7.5, 0, STD), to3D(0, 0, STD)], Cesium.Color.SPRINGGREEN, 4.0, true);
        const ringPts = [];
        for (let deg = 0; deg <= 360; deg += 10) {
            const rad = Cesium.Math.toRadians(deg);
            ringPts.push(to3D(7.5 + 7.5 * Math.cos(rad), 7.5 * Math.sin(rad), STD));
        }
        addGuidePolyline(ringPts, Cesium.Color.SPRINGGREEN, 5.5);
    } else if (stageKey === "STAGE_7") {
        addGuidePolyline([
            to3D(0, 0, STD),
            to3D(0, 0, STD + 2.0),
            to3D(0, -7.5, 1.5),
            to3D(0, -7.5, 0.0)
        ], Cesium.Color.ORANGERED, 6.0);
    } else if (stageKey === "STAGE_8") {
        addGuidePolyline([
            to3D(0, -7.5, 0.0),
            to3D(0, -7.5, STD),
            to3D(0, 0, STD),
            to3D(0, 0, 0.0)
        ], Cesium.Color.GOLD, 5.5);
    } else if (stageKey === "STAGE_9") {
        // H 이륙(0 -> STD) -> D(7.5, 7.5) 이동 -> D->H 측풍 접근 -> H 수직 착륙
        addGuidePolyline([
            to3D(0, 0, 0.0),
            to3D(0, 0, STD),
            to3D(7.5, 7.5, STD),
            to3D(0, 0, STD),
            to3D(0, 0, 0.0)
        ], Cesium.Color.DEEPSKYBLUE, 5.5);
        addVerticalPillar(7.5, 7.5, STD, Cesium.Color.DEEPSKYBLUE);
    }

    viewer.scene.requestRender();
};

// // =========================================================================
// // [Part 10] '🎓 1종실기 자율비행 실시' 버튼 & 단일 드론 실행기 (패널 자동접기 · 타임라인 점프 · X1/X2/X5 배속)
// // =========================================================================
// (function initClass1AutoFlightButtonAndRunner() {
//     let isAutoRunning = false;
//     let stopRequested = false;
//     let runnerRafId = null;
//     let propSpinTimer = null;
//     let propSpinAngle = 0;

//     let simSpeedMultiplier = 1;
//     let jumpTargetIndex = null;
//     let didAutoCollapseLeft = false;
//     let didAutoCollapseRight = false;

//     // 1. 기존 '비행경로 최적화' 버튼을 '🎓 1종실기 자율비행 실시'로 전환
//     setInterval(() => {
//         const btns = Array.from(document.querySelectorAll("button"));
//         const courseGenBtn = btns.find(b => (b.textContent || "").includes("1종 실기코스 자동생성"));
//         const optBtn = btns.find(b => {
//             const t = (b.textContent || "").trim();
//             return t.includes("비행경로 최적화") || b.id === "btn_run_class1_autofly";
//         });
//         if (!optBtn) return;

//         // 첫 번째 버튼(1종 실기코스 자동생성)의 실제 높이를 기준으로 3개 버튼 높이 통일
//         const refHeight = (courseGenBtn && courseGenBtn.offsetHeight > 24) ? courseGenBtn.offsetHeight : 36;
//         const uniformBtnCss = `width:100% !important; height:${refHeight}px !important; min-height:${refHeight}px !important; max-height:${refHeight}px !important; padding:0 12px !important; margin:0 !important; display:flex !important; align-items:center !important; justify-content:center !important; font-size:12.5px !important; font-weight:800 !important; border-radius:6px !important; box-sizing:border-box !important; flex:none !important;`;

//         if (courseGenBtn) {
//             courseGenBtn.style.cssText += ";" + uniformBtnCss;
//             if (courseGenBtn.parentElement) {
//                 courseGenBtn.parentElement.style.display = "flex";
//                 courseGenBtn.parentElement.style.flexDirection = "column";
//                 courseGenBtn.parentElement.style.gap = "6px";
//             }
//         }

//         if (!optBtn._isClass1RunnerBound) {
//             optBtn._isClass1RunnerBound = true;
//             optBtn.id = "btn_run_class1_autofly";
//             optBtn.textContent = "🎓 1종실기 자율비행 실시";
//             optBtn.title = "1종 실기시험 1~9단계 전 과정을 단일 대기 드론으로 자율비행 실시합니다";

//             optBtn.addEventListener("click", function (e) {
//                 e.stopImmediatePropagation();
//                 e.preventDefault();

//                 if (isAutoRunning) {
//                     window.stopClass1AutonomousFlight(false);
//                 } else {
//                     window.runClass1AutonomousFlight();
//                 }
//             }, true);
//         }

//         optBtn.style.cssText = uniformBtnCss + (isAutoRunning
//             ? "background:linear-gradient(135deg, #dc2626, #b91c1c) !important; border:1px solid #f87171 !important; color:#ffffff !important;"
//             : "background:linear-gradient(135deg, #2563eb, #1d4ed8) !important; border:1px solid #60a5fa !important; color:#ffffff !important;");

//         // [비행경로 다운로드] 버튼을 [1종실기 자율비행 실시] 바로 아래에 동일한 높이로 배치
//         const downBtn = document.getElementById("btn-download-mission");
//         if (downBtn) {
//             if (optBtn.parentElement && downBtn.parentElement !== optBtn.parentElement) {
//                 optBtn.insertAdjacentElement("afterend", downBtn);
//             }
//             downBtn.style.cssText = uniformBtnCss + "background:#1e293b !important; border:1px solid #475569 !important; color:#e2e8f0 !important;";
//         }
//     }, 300);

//     // 좌측·우측 패널 자동 접기/복원 및 HUD·가상조종기 자동 활성화
//     function setAutoFlightPanelsAndHud(isStarting) {
//         const findLeftArrowBtn = () => Array.from(document.querySelectorAll("button, div, span, a")).find(el => {
//             if (el.id === "btn-right-panel-side-tab") return false;
//             const t = (el.textContent || "").trim();
//             if (t !== "◀" && t !== "▶" && t !== "◁" && t !== "▷") return false;
//             const r = el.getBoundingClientRect();
//             return r.width > 0 && r.width <= 50 && r.left >= 0 && r.left < 480;
//         });

//         const findLeftRootContainer = () => {
//             const inner = typeof window.getGcsLeftPanelElement === "function" ? window.getGcsLeftPanelElement() : null;
//             if (!inner) return null;
//             let cur = inner;
//             while (cur && cur.parentElement && cur.parentElement !== document.body) {
//                 const r = cur.parentElement.getBoundingClientRect();
//                 if (r.width >= 260 && r.width <= 460 && r.left <= 30 && r.height > 300) {
//                     cur = cur.parentElement;
//                 } else {
//                     break;
//                 }
//             }
//             return cur;
//         };

//         if (isStarting) {
//             didAutoCollapseLeft = false;
//             didAutoCollapseRight = false;

//             // 1) 좌측 패널 접기
//             const leftArrow = findLeftArrowBtn();
//             const leftRoot = findLeftRootContainer();
//             if (leftArrow && ((leftArrow.textContent || "").trim() === "◀" || (leftArrow.textContent || "").trim() === "◁")) {
//                 leftArrow.click();
//                 didAutoCollapseLeft = true;
//             } else if (leftRoot && leftRoot.offsetWidth > 80) {
//                 leftRoot.dataset.prevDisplay = leftRoot.style.display || "";
//                 leftRoot.style.setProperty("display", "none", "important");
//                 didAutoCollapseLeft = true;
//             }

//             // 2) 우측 패널 접기
//             const rightSideBtn = document.getElementById("btn-right-panel-side-tab");
//             if (rightSideBtn && !window._isRightPanelCollapsed) {
//                 rightSideBtn.click();
//                 didAutoCollapseRight = true;
//             }

//             // 3) ✅ 자율비행 시작 시 가상 조종기 자동 오픈 (gamepad.js 연동)
//             if (typeof window.setVirtualGamepadAutoDisplayMode === "function") {
//                 window.setVirtualGamepadAutoDisplayMode(true);
//             }

//             // 4) HUD 창 우측 상단 컴팩트 배치 및 강제 유지
//             window._isClass1CompactHudActive = true;
//             const hudContainer = document.getElementById("gcs_internal_hud_container");
//             const hudChk = document.getElementById("gcs_hud_use_toggle");
//             if (hudChk) hudChk.checked = true;
//             if (hudContainer) {
//                 hudContainer.style.setProperty("display", "flex", "important");
//                 if (typeof window.switchGcsMainWindowAndHud === "function") {
//                     window.switchGcsMainWindowAndHud(Boolean(window.isGcsLayoutSwapped));
//                 }
//                 setTimeout(() => {
//                     if (!window._isClass1CompactHudActive) return;
//                     const compactW = 340;
//                     const compactH = 255;
//                     const rightTopLeft = Math.max(12, window.innerWidth - compactW - 16);
//                     hudContainer.style.setProperty("width", compactW + "px", "important");
//                     hudContainer.style.setProperty("height", compactH + "px", "important");
//                     hudContainer.style.setProperty("min-height", compactH + "px", "important");
//                     hudContainer.style.setProperty("max-height", compactH + "px", "important");
//                     hudContainer.style.setProperty("left", rightTopLeft + "px", "important");
//                     hudContainer.style.setProperty("top", "58px", "important");
//                     if (window.GcsThreeRadar && typeof window.GcsThreeRadar.resize === "function") {
//                         window.GcsThreeRadar.resize();
//                     }
//                 }, 220);
//             }
//             if (typeof window.updateSitlToggleButtonsUI === "function") {
//                 window.updateSitlToggleButtonsUI();
//             }
//         } else {
//             // 자율비행 종료 시 좌·우 패널 원복
//             if (didAutoCollapseLeft) {
//                 const leftArrow = findLeftArrowBtn();
//                 const leftRoot = findLeftRootContainer();
//                 if (leftRoot && getComputedStyle(leftRoot).display === "none") {
//                     leftRoot.style.display = leftRoot.dataset.prevDisplay || "";
//                 } else if (leftArrow && ((leftArrow.textContent || "").trim() === "▶" || (leftArrow.textContent || "").trim() === "▷")) {
//                     leftArrow.click();
//                 }
//                 didAutoCollapseLeft = false;
//             }

//             if (didAutoCollapseRight) {
//                 const rightSideBtn = document.getElementById("btn-right-panel-side-tab");
//                 if (rightSideBtn && window._isRightPanelCollapsed) {
//                     rightSideBtn.click();
//                 }
//                 didAutoCollapseRight = false;
//             }

//             // ✅ 자율비행 종료 시 가상 조종기 자동 닫기 (gamepad.js 연동)
//             if (typeof window.setVirtualGamepadAutoDisplayMode === "function") {
//                 window.setVirtualGamepadAutoDisplayMode(false);
//             }
//         }
//     }

//     // 1~9단계 메타 정의
//     const CLASS1_STAGE_TABS = [
//         { key: "STAGE_1", label: "1.시동" },
//         { key: "STAGE_2", label: "2.이륙" },
//         { key: "STAGE_3", label: "3.호버링" },
//         { key: "STAGE_4", label: "4.직·후진" },
//         { key: "STAGE_5", label: "5.삼각" },
//         { key: "STAGE_6", label: "6.원주" },
//         { key: "STAGE_7", label: "7.비상" },
//         { key: "STAGE_8", label: "8.정상착륙" },
//         { key: "STAGE_9", label: "9.측풍착륙" }
//     ];

//     // 자율비행 전용 하단 중앙 9단계 점프 + 타임라인 스크롤 바 & X1/X2/X5 배속 컨트롤
//     function showClass1PlaybackBar(list) {
//         let bar = document.getElementById("gcs_class1_playback_bar");
//         if (!bar) {
//             bar = document.createElement("div");
//             bar.id = "gcs_class1_playback_bar";
//             bar.style.cssText = [
//                 "position:fixed", "bottom:18px", "left:50%", "transform:translateX(-50%)",
//                 "width:min(740px, 92vw)", "background:rgba(15, 23, 42, 0.95)",
//                 "border:1.5px solid #38bdf8", "border-radius:10px", "padding:9px 14px",
//                 "box-shadow:0 8px 28px rgba(0,0,0,0.75)", "z-index:1150",
//                 "display:flex", "flex-direction:column", "gap:7px",
//                 "font-family:'Malgun Gothic', sans-serif", "user-select:none"
//             ].join(";");

//             const stageButtonsHtml = CLASS1_STAGE_TABS.map(st =>
//                 `<button type="button" class="c1-stage-jump-btn" data-stage="${st.key}" style="flex:1; padding:3px 2px; font-size:10.5px; font-weight:700; border-radius:4px; border:1px solid #334155; background:#1e293b; color:#94a3b8; cursor:pointer; white-space:nowrap; transition:0.15s;">${st.label}</button>`
//             ).join("");

//             bar.innerHTML = `
//                 <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
//                     <span id="c1-pb-label" style="color:#38bdf8; font-size:12px; font-weight:800; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
//                         🎓 1. 비행 전 점검 및 시동
//                     </span>
//                     <div style="display:flex; align-items:center; gap:4px; flex-shrink:0;">
//                         <button type="button" class="c1-spd-btn" data-spd="1" style="padding:2px 8px; font-size:11px; font-weight:800; border-radius:4px; border:1px solid #38bdf8; background:#0284c7; color:#fff; cursor:pointer;">X1</button>
//                         <button type="button" class="c1-spd-btn" data-spd="2" style="padding:2px 8px; font-size:11px; font-weight:800; border-radius:4px; border:1px solid #475569; background:#1e293b; color:#cbd5e1; cursor:pointer;">X2</button>
//                         <button type="button" class="c1-spd-btn" data-spd="5" style="padding:2px 8px; font-size:11px; font-weight:800; border-radius:4px; border:1px solid #475569; background:#1e293b; color:#cbd5e1; cursor:pointer;">X5</button>
//                         <button type="button" id="c1-pb-stop-btn" style="margin-left:4px; padding:2px 8px; font-size:11px; font-weight:800; border-radius:4px; border:1px solid #f87171; background:#dc2626; color:#fff; cursor:pointer;">⏹ 중지</button>
//                     </div>
//                 </div>
//                 <div id="c1-stage-tabs-row" style="display:flex; align-items:center; gap:4px; width:100%;">
//                     ${stageButtonsHtml}
//                 </div>
//                 <div style="display:flex; align-items:center; gap:10px;">
//                     <span id="c1-pb-step-num" style="color:#facc15; font-size:11px; font-weight:700; min-width:46px;">1 / 1</span>
//                     <input type="range" id="c1-pb-slider" min="1" max="10" value="1" step="1" style="flex:1; accent-color:#38bdf8; cursor:pointer; height:6px;">
//                 </div>
//             `;
//             document.body.appendChild(bar);

//             // 9단계 버튼 클릭 -> 해당 단계 첫 번째 웨이포인트로 즉시 점프
//             bar.querySelectorAll(".c1-stage-jump-btn").forEach(btn => {
//                 btn.addEventListener("click", () => {
//                     const targetStage = btn.getAttribute("data-stage");
//                     const curList = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
//                     const foundIdx = curList.findIndex(w => w && w.stageKey === targetStage);
//                     if (foundIdx >= 1) {
//                         jumpTargetIndex = foundIdx;
//                     }
//                 });
//             });

//             bar.querySelectorAll(".c1-spd-btn").forEach(btn => {
//                 btn.addEventListener("click", () => {
//                     simSpeedMultiplier = parseInt(btn.getAttribute("data-spd"), 10) || 1;
//                     bar.querySelectorAll(".c1-spd-btn").forEach(b => {
//                         const active = parseInt(b.getAttribute("data-spd"), 10) === simSpeedMultiplier;
//                         b.style.background = active ? "#0284c7" : "#1e293b";
//                         b.style.borderColor = active ? "#38bdf8" : "#475569";
//                         b.style.color = active ? "#ffffff" : "#cbd5e1";
//                     });
//                 });
//             });

//             const stopBtn = bar.querySelector("#c1-pb-stop-btn");
//             if (stopBtn) {
//                 stopBtn.addEventListener("click", () => window.stopClass1AutonomousFlight(false));
//             }

//             const slider = bar.querySelector("#c1-pb-slider");
//             if (slider) {
//                 slider.addEventListener("input", () => {
//                     jumpTargetIndex = parseInt(slider.value, 10);
//                 });
//             }
//         }

//         simSpeedMultiplier = 1;
//         bar.querySelectorAll(".c1-spd-btn").forEach(b => {
//             const active = parseInt(b.getAttribute("data-spd"), 10) === 1;
//             b.style.background = active ? "#0284c7" : "#1e293b";
//             b.style.borderColor = active ? "#38bdf8" : "#475569";
//             b.style.color = active ? "#ffffff" : "#cbd5e1";
//         });
//         const slider = bar.querySelector("#c1-pb-slider");
//         if (slider && Array.isArray(list)) {
//             slider.min = "1";
//             slider.max = String(Math.max(1, list.length - 1));
//             slider.value = "1";
//         }

//         // 비행 상황바 마우스 드래그 이동 지원 (슬라이더·버튼 클릭은 제외)
//         if (!bar.dataset.dragBound) {
//             bar.dataset.dragBound = "true";
//             bar.style.cursor = "move";
//             let isBarDragging = false, startX = 0, startY = 0, origLeft = 0, origTop = 0;

//             bar.addEventListener("mousedown", (e) => {
//                 if (e.target.tagName === "INPUT" || e.target.tagName === "BUTTON") return;
//                 isBarDragging = true;
//                 const r = bar.getBoundingClientRect();
//                 startX = e.clientX;
//                 startY = e.clientY;
//                 origLeft = r.left;
//                 origTop = r.top;
//                 bar.style.transform = "none";
//                 bar.style.left = origLeft + "px";
//                 bar.style.top = origTop + "px";
//                 bar.style.bottom = "auto";
//                 e.preventDefault();
//             });

//             document.addEventListener("mousemove", (e) => {
//                 if (!isBarDragging) return;
//                 const nextL = Math.max(8, Math.min(window.innerWidth - bar.offsetWidth - 8, origLeft + (e.clientX - startX)));
//                 const nextT = Math.max(48, Math.min(window.innerHeight - bar.offsetHeight - 8, origTop + (e.clientY - startY)));
//                 bar.style.left = nextL + "px";
//                 bar.style.top = nextT + "px";
//             });

//             document.addEventListener("mouseup", () => {
//                 isBarDragging = false;
//             });
//         }
//         bar.style.display = "flex";
//     }

// // =========================================================================
// // [Part 10] '🎓 1종실기 자율비행 실시' 통합 버튼 & 설정 모달 · 단일 드론 실행기
// // =========================================================================
// (function initClass1AutoFlightButtonAndRunner() {
//     let isAutoRunning = false;
//     let stopRequested = false;
//     let runnerRafId = null;
//     let propSpinTimer = null;
//     let propSpinAngle = 0;

//     let simSpeedMultiplier = 1;
//     let jumpTargetIndex = null;
//     let didAutoCollapseLeft = false;
//     let didAutoCollapseRight = false;

//     window._gcsClass1FlightConfig = window._gcsClass1FlightConfig || {
//         stdAltOffset: 4.0,
//         triangleDir: "3OCLOCK"
//     };

//     // 1. 좌측 패널 통합 버튼 바인딩
//     document.addEventListener("DOMContentLoaded", () => {
//         const optBtn = document.getElementById("btn_run_class1_autofly");
//         if (optBtn) {
//             optBtn.addEventListener("click", (e) => {
//                 e.preventDefault();
//                 e.stopPropagation();
//                 if (isAutoRunning) {
//                     window.stopClass1AutonomousFlight(false);
//                 } else {
//                     window.openClass1AutoFlightConfigModal();
//                 }
//             });
//         }
//     });

//     // 2. index.html 정적 모달창(#gcs_class1_config_modal) 열기 및 이벤트 바인딩
//     window.openClass1AutoFlightConfigModal = function () {
//         const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
//         const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");
//         if (!homeNode) {
//             showPortToast("⚠️ 먼저 포트(Home)를 선택하거나 지도에 포트를 설정해 주세요.", true);
//             return;
//         }
//         if (homeNode.isHomeCard === true || homeNode.portId === "home_unique_slot") {
//             showPortToast("⚠️ 전경 홈카드가 아닌 실제 비행 포트(#1라인 등)를 선택한 뒤 실행해 주세요.", true);
//             return;
//         }

//         const modal = document.getElementById("gcs_class1_config_modal");
//         if (!modal) return;

//         const curCfg = window._gcsClass1FlightConfig || { stdAltOffset: 4.0, triangleDir: "3OCLOCK" };
//         let selectedAlt = Math.max(3.0, Math.min(5.0, parseFloat(curCfg.stdAltOffset) || 4.0));
//         let selectedTri = (curCfg.triangleDir === "9OCLOCK") ? "9OCLOCK" : "3OCLOCK";

//         const altInput = modal.querySelector("#c1-alt-input");
//         const card3 = modal.querySelector("#c1-tri-card-3");
//         const card9 = modal.querySelector("#c1-tri-card-9");

//         const syncAltValue = (nextVal) => {
//             const clamped = Math.max(3.0, Math.min(5.0, Math.round(nextVal * 2) / 2));
//             selectedAlt = clamped;
//             if (altInput) altInput.value = clamped.toFixed(1);
//         };

//         const syncTriCardUI = () => {
//             if (!card3 || !card9) return;
//             const is3 = (selectedTri === "3OCLOCK");
//             card3.style.border = is3 ? "2px solid #38bdf8" : "1.5px solid #334155";
//             card3.style.background = is3 ? "rgba(2, 132, 199, 0.22)" : "#0f172a";
//             card9.style.border = !is3 ? "2px solid #34d399" : "1.5px solid #334155";
//             card9.style.background = !is3 ? "rgba(5, 150, 105, 0.22)" : "#0f172a";
//         };

//         syncAltValue(selectedAlt);
//         syncTriCardUI();

//         if (!modal.dataset.bound) {
//             modal.dataset.bound = "true";
//             modal.querySelector("#c1-alt-down").onclick = () => syncAltValue((parseFloat(altInput.value) || 4.0) - 0.5);
//             modal.querySelector("#c1-alt-up").onclick = () => syncAltValue((parseFloat(altInput.value) || 4.0) + 0.5);
//             altInput.onchange = () => syncAltValue(parseFloat(altInput.value) || 4.0);

//             card3.onclick = () => { selectedTri = "3OCLOCK"; syncTriCardUI(); };
//             card9.onclick = () => { selectedTri = "9OCLOCK"; syncTriCardUI(); };

//             const closeModal = () => { modal.style.display = "none"; };
//             modal.querySelector("#c1-cfg-close").onclick = closeModal;
//             modal.querySelector("#c1-cfg-cancel").onclick = closeModal;
//             modal.onclick = (e) => { if (e.target === modal) closeModal(); };

//             modal.querySelector("#c1-cfg-start").onclick = () => {
//                 syncAltValue(parseFloat(altInput.value) || 4.0);
//                 window._gcsClass1FlightConfig = {
//                     stdAltOffset: selectedAlt,
//                     triangleDir: selectedTri
//                 };
//                 closeModal();
//                 window.runClass1AutonomousFlight(window._gcsClass1FlightConfig);
//             };
//         }

//         modal.style.display = "flex";
//     };

//     // 3. index.html 정적 비행 상황바(#gcs_class1_playback_bar) 표시 및 이벤트 바인딩
//     function showClass1PlaybackBar(list) {
//         const bar = document.getElementById("gcs_class1_playback_bar");
//         if (!bar) return;

//         if (!bar.dataset.bound) {
//             bar.dataset.bound = "true";

//             bar.querySelectorAll(".c1-stage-jump-btn").forEach(btn => {
//                 btn.addEventListener("click", () => {
//                     const targetStage = btn.getAttribute("data-stage");
//                     const curList = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
//                     const foundIdx = curList.findIndex(w => w && w.stageKey === targetStage);
//                     if (foundIdx >= 1) jumpTargetIndex = foundIdx;
//                 });
//             });

//             bar.querySelectorAll(".c1-spd-btn").forEach(btn => {
//                 btn.addEventListener("click", () => {
//                     simSpeedMultiplier = parseInt(btn.getAttribute("data-spd"), 10) || 1;
//                     bar.querySelectorAll(".c1-spd-btn").forEach(b => {
//                         const active = parseInt(b.getAttribute("data-spd"), 10) === simSpeedMultiplier;
//                         b.style.background = active ? "#0284c7" : "#1e293b";
//                         b.style.borderColor = active ? "#38bdf8" : "#475569";
//                         b.style.color = active ? "#ffffff" : "#cbd5e1";
//                     });
//                 });
//             });

//             const stopBtn = bar.querySelector("#c1-pb-stop-btn");
//             if (stopBtn) stopBtn.addEventListener("click", () => window.stopClass1AutonomousFlight(false));

//             const slider = bar.querySelector("#c1-pb-slider");
//             if (slider) slider.addEventListener("input", () => { jumpTargetIndex = parseInt(slider.value, 10); });

//             // 마우스 드래그 이동
//             let isBarDragging = false, startX = 0, startY = 0, origLeft = 0, origTop = 0;
//             bar.addEventListener("mousedown", (e) => {
//                 if (e.target.tagName === "INPUT" || e.target.tagName === "BUTTON") return;
//                 isBarDragging = true;
//                 const r = bar.getBoundingClientRect();
//                 startX = e.clientX; startY = e.clientY;
//                 origLeft = r.left; origTop = r.top;
//                 bar.style.transform = "none";
//                 bar.style.left = origLeft + "px";
//                 bar.style.top = origTop + "px";
//                 bar.style.bottom = "auto";
//                 e.preventDefault();
//             });
//             document.addEventListener("mousemove", (e) => {
//                 if (!isBarDragging) return;
//                 bar.style.left = Math.max(8, Math.min(window.innerWidth - bar.offsetWidth - 8, origLeft + (e.clientX - startX))) + "px";
//                 bar.style.top = Math.max(48, Math.min(window.innerHeight - bar.offsetHeight - 8, origTop + (e.clientY - startY))) + "px";
//             });
//             document.addEventListener("mouseup", () => { isBarDragging = false; });
//         }

//         simSpeedMultiplier = 1;
//         bar.querySelectorAll(".c1-spd-btn").forEach(b => {
//             const active = parseInt(b.getAttribute("data-spd"), 10) === 1;
//             b.style.background = active ? "#0284c7" : "#1e293b";
//             b.style.borderColor = active ? "#38bdf8" : "#475569";
//             b.style.color = active ? "#ffffff" : "#cbd5e1";
//         });

//         const slider = bar.querySelector("#c1-pb-slider");
//         if (slider && Array.isArray(list)) {
//             slider.min = "1";
//             slider.max = String(Math.max(1, list.length - 1));
//             slider.value = "1";
//         }
//         bar.style.display = "flex";
//     }

//     function hideClass1PlaybackBar() {
//         const bar = document.getElementById("gcs_class1_playback_bar");
//         if (bar) bar.style.display = "none";
//         if (typeof window.updateSitlToggleButtonsUI === "function") {
//             window.updateSitlToggleButtonsUI();
//         }
//     }

//     // 좌측 패널 [비행 상황바] 체크박스 연동 토글 함수
//     window.toggleClass1PlaybackBar = function (forceShow) {
//         const bar = document.getElementById("gcs_class1_playback_bar");
//         const isCurrentlyOpen = Boolean(bar && bar.style.display !== "none" && getComputedStyle(bar).display !== "none");
//         const nextShow = (typeof forceShow === "boolean") ? forceShow : !isCurrentlyOpen;

//         if (nextShow) {
//             const curList = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
//             showClass1PlaybackBar(curList);
//         } else {
//             hideClass1PlaybackBar();
//         }
//         if (typeof window.updateSitlToggleButtonsUI === "function") {
//             window.updateSitlToggleButtonsUI();
//         }
//     };

//     function updateClass1PlaybackBar(wpIdx, totalSteps, labelText, activeStageKey) {
//         const bar = document.getElementById("gcs_class1_playback_bar");
//         if (!bar || bar.style.display === "none") return;
//         const lbl = bar.querySelector("#c1-pb-label");
//         const num = bar.querySelector("#c1-pb-step-num");
//         const slider = bar.querySelector("#c1-pb-slider");
//         if (lbl) lbl.textContent = `🎓 ${ labelText }`;
//         if (num) num.textContent = `${ wpIdx } / ${totalSteps}`;
//         if (slider && document.activeElement !== slider) {
//             slider.value = String(wpIdx);
//         }
//         // 현재 진행 중인 단계 버튼 하이라이트
//         bar.querySelectorAll(".c1-stage-jump-btn").forEach(btn => {
//             const isCurrent = btn.getAttribute("data-stage") === activeStageKey;
//             btn.style.background = isCurrent ? "#0284c7" : "#1e293b";
//             btn.style.borderColor = isCurrent ? "#38bdf8" : "#334155";
//             btn.style.color = isCurrent ? "#ffffff" : "#94a3b8";
//         });
//     }



//     // 단일 드론 프로펠러 실제 회전/정지 제어
//     function setSingleDroneRotorState(viewer, droneEnt, isSpinning) {
//         const spin = Boolean(isSpinning);
//         window._gcsPropSpinActive = spin;
//         if (viewer && viewer.clock) {
//             viewer.clock.shouldAnimate = spin;
//         }
//         if (droneEnt && droneEnt.model) {
//             droneEnt.model.runAnimations = spin;
//             if (!droneEnt.model.nodeTransformations) {
//                 droneEnt.model.nodeTransformations = new Cesium.PropertyBag();
//             }
//             ["prop-61", "prop-62", "prop-63", "prop-64", "prop-65", "prop-66"].forEach((nodeName, idx) => {
//                 const dir = (idx % 2 === 0) ? 1 : -1;
//                 if (!droneEnt.model.nodeTransformations.hasProperty(nodeName)) {
//                     droneEnt.model.nodeTransformations.addProperty(
//                         nodeName,
//                         new Cesium.NodeTransformationProperty({
//                             rotation: new Cesium.CallbackProperty(() => {
//                                 if (!window._gcsPropSpinActive) return Cesium.Quaternion.IDENTITY;
//                                 return Cesium.Quaternion.fromAxisAngle(Cesium.Cartesian3.UNIT_Z, propSpinAngle * dir);
//                             }, false)
//                         })
//                     );
//                 }
//             });
//         }
//         if (propSpinTimer) {
//             clearInterval(propSpinTimer);
//             propSpinTimer = null;
//         }
//         if (spin) {
//             propSpinTimer = setInterval(() => {
//                 if (!window._gcsPropSpinActive) return;
//                 propSpinAngle = (propSpinAngle + 1.05) % (Math.PI * 2);
//             }, 25);
//         } else {
//             propSpinAngle = 0;
//         }
//     }

//     window.runClass1AutonomousFlight = function () {
//         window.generateClass1TestCourseWaypoints(flightConfig || window._gcsClass1FlightConfig)
//         // runClass1AutonomousFlight 내부 초기 설정에 추가
//         window._isClass1AutoFlightActive = true;


//         if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
//         const viewer = ws3d.viewer;

//         const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
//         const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");
//         if (!homeNode || list.length < 2) {
//             showPortToast("⚠️ 먼저 비행 포트(#1라인 등)를 선택해 주세요.", true);
//             return;
//         }

//         if (typeof window.generateClass1TestCourseWaypoints === "function") {
//             window.generateClass1TestCourseWaypoints();
//         }

//         // 드론 엔티티가 없으면 즉시 1회 강제 생성 보장
//         if (!viewer.entities.getById("GCS_HOME_GROUND_DRONE_MODEL") && typeof window.rebuildGcsPipelineAndLabels === "function") {
//             window.rebuildGcsPipelineAndLabels();
//         }

//         const groundDrone = viewer.entities.getById("GCS_HOME_GROUND_DRONE_MODEL");
//         if (!groundDrone) {
//             showPortToast("⚠️ 대기 드론 모델을 찾을 수 없습니다.", true);
//             return;
//         }
//         groundDrone.show = true;
//         if (groundDrone.model) groundDrone.model.show = true;

//         // 중복 SITL 엔티티 제거
//         const toDel = [];
//         viewer.entities.values.forEach(ent => {
//             if (!ent || ent === groundDrone) return;
//             const idStr = String(ent.id || "");
//             if (ent.model || idStr.includes("SITL")) toDel.push(ent);
//         });
//         toDel.forEach(ent => viewer.entities.remove(ent));

//         const fixedPos = Cesium.Cartesian3.clone(viewer.camera.position);
//         const fixedOri = { heading: viewer.camera.heading, pitch: viewer.camera.pitch, roll: viewer.camera.roll };

//         // 삼각비행(STAGE_5) 자동 줌아웃 & 원복용 카메라 좌표 계산 (반드시 fixedPos 선언 아래에 위치)
//         let camZoomBlend = 0.0; // 0.0 = 기본 세팅 카메라, 1.0 = 삼각비행(STAGE_5) 줌아웃 구도
//         // 기본 세팅 카메라와 삼각비행 줌아웃 카메라 좌표 미리 산출
//         const baseCarto = Cesium.Cartographic.fromCartesian(fixedPos);
//         const baseLonDeg = Cesium.Math.toDegrees(baseCarto.longitude);
//         const baseLatDeg = Cesium.Math.toDegrees(baseCarto.latitude);
//         const baseAltM = baseCarto.height;

//         const mPerDegLatInit = 111320.0;
//         const mPerDegLonInit = 111320.0 * Math.cos(Cesium.Math.toRadians(baseLatDeg));
//         // 삼각비행 시 뒤로 11m 물러나고 위로 +9.5m 상승 + 피치 12° 하향
//         const zoomOutLon = baseLonDeg - (11.0 * Math.sin(fixedOri.heading)) / mPerDegLonInit;
//         const zoomOutLat = baseLatDeg - (11.0 * Math.cos(fixedOri.heading)) / mPerDegLatInit;
//         const zoomOutAlt = baseAltM + 9.5;
//         const zoomOutPitch = fixedOri.pitch - Cesium.Math.toRadians(12.0);

//         const cfg = window.GCS_DRONE_MODEL_CFG || { SKID_GROUND_OFFSET_M: 0.0, HUB_CENTER_OFFSET_M: 0.35 };
//         const baseGroundH = (typeof cfg.LOCKED_PAD_GROUND_ALT === "number" && !isNaN(cfg.LOCKED_PAD_GROUND_ALT))
//             ? cfg.LOCKED_PAD_GROUND_ALT
//             : (parseFloat(homeNode.roofBase) || 0);

//         let curLon = parseFloat(homeNode.lon);
//         let curLat = parseFloat(homeNode.lat);
//         let curAlt = baseGroundH;
//         let curHdgDeg = parseFloat(homeNode.heading_deg) || 0;

//         isAutoRunning = true;
//         stopRequested = false;
//         jumpTargetIndex = null;
//         window.gcsManualFlightOverrideActive = true;

//         // 좌측·우측 패널 닫고 HUD 활성화 + 하단 스크롤/배속 바 표시
//         setAutoFlightPanelsAndHud(true);
//         showClass1PlaybackBar(list);

//         const btn = document.getElementById("btn_run_class1_autofly");
//         if (btn) {
//             btn.textContent = "⏹ 자율비행 중지";
//             btn.style.background = "linear-gradient(135deg, #dc2626, #b91c1c)";
//             btn.style.borderColor = "#f87171";
//         }

//         // 1단계 시작: 시동 ON (프로펠러 즉시 회전)
//         setSingleDroneRotorState(viewer, groundDrone, true);

//         let wpIdx = 1;
//         let hoverRemainSec = 0;
//         let twitchElapsedSec = 0;
//         let isDisarmWaiting = false;
//         let lastAnnouncedStep = -1;
//         let lastAnnouncedStageKey = "";
//         let lastFrameTime = performance.now();

//         function stepFlight(now) {
//             if (stopRequested || !isAutoRunning) return;

//             const rawDt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000.0));
//             lastFrameTime = now;
//             const dt = rawDt * simSpeedMultiplier;

//             viewer.trackedEntity = undefined;
//             viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);

//             // 5단계(삼각비행: +11.5m 고도) 구간일 때 부드럽게 줌아웃, 벗어나면 원래 구도로 부드럽게 원복
//             const activeStage = (list[wpIdx] && list[wpIdx].stageKey) || "";
//             const targetBlend = (activeStage === "STAGE_5") ? 1.0 : 0.0;
//             camZoomBlend += (targetBlend - camZoomBlend) * Math.min(1.0, rawDt * 2.2);

//             const curCamLon = baseLonDeg + (zoomOutLon - baseLonDeg) * camZoomBlend;
//             const curCamLat = baseLatDeg + (zoomOutLat - baseLatDeg) * camZoomBlend;
//             const curCamAlt = baseAltM + (zoomOutAlt - baseAltM) * camZoomBlend;
//             const curCamPitch = fixedOri.pitch + (zoomOutPitch - fixedOri.pitch) * camZoomBlend;

//             viewer.trackedEntity = undefined;
//             viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
//             viewer.camera.setView({
//                 destination: Cesium.Cartesian3.fromDegrees(curCamLon, curCamLat, curCamAlt),
//                 orientation: {
//                     heading: fixedOri.heading,
//                     pitch: curCamPitch,
//                     roll: fixedOri.roll
//                 }
//             });

//             // 타임라인 슬라이더 점프 요청 즉시 반영
//             if (jumpTargetIndex !== null && jumpTargetIndex >= 1 && jumpTargetIndex < list.length) {
//                 wpIdx = jumpTargetIndex;
//                 jumpTargetIndex = null;
//                 lastAnnouncedStep = -1;
//                 lastAnnouncedStageKey = "";

//                 const prevNode = list[Math.max(0, wpIdx - 1)];
//                 if (prevNode) {
//                     curLon = parseFloat(prevNode.lon);
//                     curLat = parseFloat(prevNode.lat);
//                     curAlt = parseFloat(prevNode.alt);
//                     curHdgDeg = parseFloat(prevNode.heading_deg) || curHdgDeg;
//                 }
//                 setSingleDroneRotorState(viewer, groundDrone, true);
//             }

//             const targetWp = list[wpIdx];
//             if (!targetWp) {
//                 window.stopClass1AutonomousFlight(true);
//                 return;
//             }

//             // 새 구간 진입 시 1회 초기화
//             if (lastAnnouncedStep !== wpIdx) {
//                 lastAnnouncedStep = wpIdx;
//                 isDisarmWaiting = false;
//                 twitchElapsedSec = 0;
//                 hoverRemainSec = targetWp.hoverSec || 0;

//                 if (targetWp.armOnStart) {
//                     setSingleDroneRotorState(viewer, groundDrone, true);
//                 }
//                 if (targetWp.flightMode && typeof window.setGcsFlightMode === "function") {
//                     window.setGcsFlightMode(targetWp.flightMode, false);
//                 }
//                 const modeEl = document.getElementById("sitl-m-mode");
//                 if (modeEl && targetWp.flightMode) {
//                     modeEl.textContent = targetWp.flightMode === "ATTI" ? "ALT_HOLD(ATTI)" : "LOITER(GPS)";
//                     modeEl.style.color = targetWp.flightMode === "ATTI" ? "#facc15" : "#38bdf8";
//                 }

//                 if (targetWp.stageKey && targetWp.stageKey !== lastAnnouncedStageKey) {
//                     lastAnnouncedStageKey = targetWp.stageKey;
//                     if (typeof window.renderStage3DGuideLine === "function") {
//                         window.renderStage3DGuideLine(targetWp.stageKey);
//                     }
//                     if (targetWp.stageToast) {
//                         showPortToast(targetWp.stageToast, Boolean(targetWp.isEmergencyToast));
//                     }
//                 }
//             }

//             updateClass1PlaybackBar(wpIdx, list.length - 1, String(targetWp.address || targetWp.id), targetWp.stageKey || "");

//             const tLon = parseFloat(targetWp.lon);
//             const tLat = parseFloat(targetWp.lat);
//             const tAlt = parseFloat(targetWp.alt);
//             const tHdgDeg = (targetWp.heading_deg !== undefined && !isNaN(parseFloat(targetWp.heading_deg)))
//                 ? parseFloat(targetWp.heading_deg)
//                 : curHdgDeg;

//             const mPerDegLat = 111320.0;
//             const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(curLat));
//             const dEast = (tLon - curLon) * mPerDegLon;
//             const dNorth = (tLat - curLat) * mPerDegLat;
//             const dUp = tAlt - curAlt;
//             const dist3D = Math.hypot(dEast, dNorth, dUp);

//             // 회전 방향(turnDir: -1 반시계 / +1 시계 / 0 최단) 반영 각도 차이 계산
//             let hdgDiff = ((tHdgDeg - curHdgDeg + 540) % 360) - 180;
//             if (targetWp.turnDir === -1 && hdgDiff > 0.5) {
//                 hdgDiff -= 360;
//             } else if (targetWp.turnDir === 1 && hdgDiff < -0.5) {
//                 hdgDiff += 360;
//             }

//             const turnRateDeg = String(targetWp.address || "").includes("원주") ? 45.0 : 80.0;
//             const moveSpeed = targetWp.stepSpeed || 2.5;

//             let pitchAnimRad = 0.0;
//             let rollAnimRad = 0.0;
//             let yawTwitchDeg = 0.0;

//             if (dist3D > 0.05) {
//                 const stepDist = Math.min(dist3D, moveSpeed * dt);
//                 const ratio = stepDist / dist3D;
//                 curLon += (dEast * ratio) / mPerDegLon;
//                 curLat += (dNorth * ratio) / mPerDegLat;
//                 curAlt += dUp * ratio;

//                 if (Math.abs(hdgDiff) > 0.5) {
//                     const maxTurn = turnRateDeg * dt;
//                     curHdgDeg = (curHdgDeg + Math.sign(hdgDiff) * Math.min(Math.abs(hdgDiff), maxTurn) + 360) % 360;
//                 } else {
//                     curHdgDeg = tHdgDeg;
//                 }
//             } else {
//                 curLon = tLon;
//                 curLat = tLat;
//                 curAlt = tAlt;

//                 if (Math.abs(hdgDiff) > 0.8) {
//                     const maxTurn = turnRateDeg * dt;
//                     curHdgDeg = (curHdgDeg + Math.sign(hdgDiff) * Math.min(Math.abs(hdgDiff), maxTurn) + 360) % 360;
//                 } else {
//                     curHdgDeg = tHdgDeg;

//                     // 2) 2단계 피치(전·후) -> 롤(좌·우) -> 요(좌턴·우턴) 3.0초 순차 반응 점검
//                     if (targetWp.twitchCheck && twitchElapsedSec < 3.0) {
//                         twitchElapsedSec += dt;
//                         const phase = twitchElapsedSec;
//                         if (phase < 1.0) {
//                             // 0~1.0초: 피치 전(앞숙임) -> 후(뒤들림)
//                             pitchAnimRad = Math.sin((phase / 1.0) * Math.PI * 2) * Cesium.Math.toRadians(16);
//                         } else if (phase < 2.0) {
//                             // 1.0~2.0초: 롤 좌 -> 우
//                             rollAnimRad = Math.sin(((phase - 1.0) / 1.0) * Math.PI * 2) * Cesium.Math.toRadians(16);
//                         } else {
//                             // 2.0~3.0초: 요 좌턴(-20°) -> 우턴(+20°)
//                             yawTwitchDeg = -Math.sin(((phase - 2.0) / 1.0) * Math.PI * 2) * 20.0;
//                         }
//                     } else {
//                         if (targetWp.disarmOnArrive && !isDisarmWaiting) {
//                             isDisarmWaiting = true;
//                             setSingleDroneRotorState(viewer, groundDrone, false);
//                         }

//                         if (hoverRemainSec > 0) {
//                             hoverRemainSec = Math.max(0, hoverRemainSec - dt);
//                         } else {
//                             wpIdx++;
//                         }
//                     }
//                 }
//             }

//             const renderHdgDeg = (curHdgDeg + yawTwitchDeg + 360) % 360;
//             const finalRenderAlt = curAlt + (cfg.SKID_GROUND_OFFSET_M || 0.0);

//             // CallbackProperty가 참조하는 단일 드론 포즈만 갱신 (깜빡임/소멸 원천 차단)
//             window._gcsSingleDronePose = {
//                 lon: curLon,
//                 lat: curLat,
//                 alt: finalRenderAlt,
//                 headingDeg: renderHdgDeg,
//                 pitchRad: pitchAnimRad,
//                 rollRad: rollAnimRad
//             };
//             groundDrone.show = true;
//             if (groundDrone.model) groundDrone.model.show = true;

//             // HUD 시설뷰·2D맵 실시간 헤딩 & 위치 동기화 (active: true 필수)
//             if (window._gcsManualPoseRef) {
//                 window._gcsManualPoseRef.active = true;
//                 window._gcsManualPoseRef.lon = curLon;
//                 window._gcsManualPoseRef.lat = curLat;
//                 window._gcsManualPoseRef.alt = curAlt;
//                 window._gcsManualPoseRef.heading = Cesium.Math.toRadians(renderHdgDeg);
//             }
//             window._gcsLiveAutoPose = {
//                 active: true,
//                 lon: curLon,
//                 lat: curLat,
//                 alt: curAlt,
//                 heading: Cesium.Math.toRadians(renderHdgDeg)
//             };
//             const relAlt = Math.max(0, curAlt - baseGroundH);
//             const hubPos = Cesium.Cartesian3.fromDegrees(curLon, curLat, curAlt + (cfg.HUB_CENTER_OFFSET_M || 0.35));
//             const dropEnt = viewer.entities.getById("GCS_MANUAL_DROP_LINE");
//             if (dropEnt) {
//                 dropEnt.show = true;
//                 dropEnt.polyline.positions = [Cesium.Cartesian3.fromDegrees(curLon, curLat, baseGroundH), hubPos];
//             }
//             const headRad = Cesium.Math.toRadians(renderHdgDeg);
//             const tipLon = curLon + (6.0 * Math.sin(headRad)) / mPerDegLon;
//             const tipLat = curLat + (6.0 * Math.cos(headRad)) / mPerDegLat;
//             const hdgEnt = viewer.entities.getById("GCS_MANUAL_HEADING_LINE");
//             if (hdgEnt) {
//                 hdgEnt.show = true;
//                 hdgEnt.polyline.positions = [hubPos, Cesium.Cartesian3.fromDegrees(tipLon, tipLat, curAlt + (cfg.HUB_CENTER_OFFSET_M || 0.35))];
//             }
//             const altEl = document.getElementById("sitl-m-alt");
//             if (altEl) altEl.textContent = `${curAlt.toFixed(1)} m(+${relAlt.toFixed(1)}m)`;
//             const spdEl = document.getElementById("sitl-m-speed");

//             if (spdEl) spdEl.textContent = dist3D > 0.05 ? `${(moveSpeed * simSpeedMultiplier).toFixed(1)} m/s` : "0.0 m/s";

//             // 기체 기수(curHdgDeg) 기준 로컬 이동량(전후·좌우·상하·회전)을 계산해 가상조종기에 실시간 표시
//             const bodyRad = Cesium.Math.toRadians(curHdgDeg);
//             let rcFwd = 0, rcRight = 0, rcClimb = 0, rcYaw = 0;

//             if (dist3D > 0.05) {
//                 const dirE = dEast / dist3D;
//                 const dirN = dNorth / dist3D;
//                 const dirU = dUp / dist3D;
//                 rcFwd = dirN * Math.cos(bodyRad) + dirE * Math.sin(bodyRad);
//                 rcRight = -dirN * Math.sin(bodyRad) + dirE * Math.cos(bodyRad);
//                 rcClimb = dirU;
//             }
//             if (Math.abs(hdgDiff) > 0.8) {
//                 rcYaw = Math.sign(hdgDiff) * Math.min(1.0, Math.abs(hdgDiff) / 30.0);
//             }
//             // 2단계 깔짝 반응 점검(피치·롤·요) 중에는 스틱도 동일하게 왕복 표시
//             if (pitchAnimRad !== 0) rcFwd = -Math.sin(pitchAnimRad) * 3.5;
//             if (rollAnimRad !== 0) rcRight = Math.sin(rollAnimRad) * 3.5;
//             if (yawTwitchDeg !== 0) rcYaw = Math.max(-1, Math.min(1, yawTwitchDeg / 16.0));

//             if (typeof window.renderVirtualGamepadAutoInput === "function") {
//                 window.renderVirtualGamepadAutoInput(rcFwd, rcRight, rcClimb, rcYaw, !isDisarmWaiting, targetWp.flightMode || "GPS");
//             }

//             if (groundDrone.label) {
//                 const stepTitle = String(targetWp.address || targetWp.id);
//                 let stateBadge = "";
//                 if (dist3D <= 0.05 && Math.abs(hdgDiff) <= 0.8 && hoverRemainSec > 0.1) {
//                     stateBadge = isDisarmWaiting
//                         ? `[시동정지 ${hoverRemainSec.toFixed(1)}s]`
//                         : `[정지 ${hoverRemainSec.toFixed(1)}s]`;
//                 }
//                 groundDrone.label.text = `🎓 ${stepTitle}${stateBadge} (${relAlt.toFixed(1)}, ${curAlt.toFixed(1)})`;
//                 groundDrone.label.fillColor = isDisarmWaiting
//                     ? Cesium.Color.LIGHTGRAY
//                     : (targetWp.flightMode === "ATTI" ? Cesium.Color.YELLOW : Cesium.Color.SPRINGGREEN);
//             }
//             viewer.scene.requestRender();
//             runnerRafId = requestAnimationFrame(stepFlight);
//         }
//         runnerRafId = requestAnimationFrame(stepFlight);
//     };
//     window.stopClass1AutonomousFlight = function (completed = false) {

//         stopRequested = true;
//         isAutoRunning = false;
//         window._isClass1AutoFlightActive = false;
//         window._isClass1CompactHudActive = false;

//         if (window._gcsManualPoseRef) {
//             window._gcsManualPoseRef.active = false;
//         }
//         // 종료 후 불필요한 WP_1~WP_38 제거하고 홈(Home) 노드만 유지
//         if (window.GcsApp && window.GcsApp.state && Array.isArray(window.GcsApp.state.waypointList)) {
//             const onlyHome = window.GcsApp.state.waypointList.filter(n => n && String(n.id).toLowerCase() === "home");
//             window.GcsApp.state.waypointList = onlyHome;
//             window.waypointList = onlyHome;
//         }
//         if (typeof window.renderWaypointListUI === "function") {
//             window.renderWaypointListUI();
//         }

//         window.gcsManualFlightOverrideActive = false;
//         window._gcsLiveAutoPose = null;
//         if (runnerRafId) {
//             cancelAnimationFrame(runnerRafId);
//             runnerRafId = null;
//         }
//         // hideClass1PlaybackBar();
//         // [유지] 실기비행이 종료되어도 비행 상황바는 닫지 않고 화면에 그대로 유지
//         setAutoFlightPanelsAndHud(false);
//         if (typeof window.updateSitlToggleButtonsUI === "function") {
//             window.updateSitlToggleButtonsUI();
//         }

//         if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
//             const groundDrone = ws3d.viewer.entities.getById("GCS_HOME_GROUND_DRONE_MODEL");
//             setSingleDroneRotorState(ws3d.viewer, groundDrone, false);
//         }
//         const btn = document.getElementById("btn_run_class1_autofly");
//         if (btn) {
//             btn.textContent = "🎓 1종실기 자율비행 실시";
//             btn.style.background = "linear-gradient(135deg, #2563eb, #1d4ed8)";
//             btn.style.borderColor = "#60a5fa";
//         }
//         if (typeof window.rebuildGcsPipelineAndLabels === "function") {
//             window.rebuildGcsPipelineAndLabels();
//         }
//         if (completed) {
//             showPortToast("🏁 1종 실기평가 표준 코스(1~9단계) 자율비행이 완료되었습니다!");
//         } else {
//             showPortToast("⏹ 1종 실기코스 자율비행이 중지되었습니다.", true);
//         }

//         if (typeof window.clearStage3DGuideLines === "function") {
//             window.clearStage3DGuideLines();
//         }
//         window.gcsLockFixedCameraDuringCourse = false;

//     };
// })();

// =========================================================================
// [Part 10] '🎓 1종실기 자율비행 실시' 통합 버튼 & 설정 모달 · 단일 드론 실행기
// =========================================================================
(function initClass1AutoFlightButtonAndRunner() {
    let isAutoRunning = false;
    let stopRequested = false;
    let runnerRafId = null;
    let propSpinTimer = null;
    let propSpinAngle = 0;

    let simSpeedMultiplier = 1;
    let jumpTargetIndex = null;
    let didAutoCollapseLeft = false;
    let didAutoCollapseRight = false;

    window._gcsClass1FlightConfig = window._gcsClass1FlightConfig || {
        stdAltOffset: 4.0,
        triangleDir: "3OCLOCK"
    };

    // 1. 기존 초록색 자동생성 버튼 잔재 제거 + '🎓 1종실기 자율비행 실시' 통합 버튼 즉시 바인딩
    function bindClass1MainButton() {
        const legacyGenBtn = document.getElementById("btn_generate_class1_course");
        if (legacyGenBtn) legacyGenBtn.remove();

        Array.from(document.querySelectorAll("button")).forEach(b => {
            if (b.id !== "btn_run_class1_autofly" && (b.textContent || "").includes("1종 실기코스 자동생성")) {
                b.remove();
            }
        });

        const optBtn = document.getElementById("btn_run_class1_autofly") ||
            Array.from(document.querySelectorAll("button")).find(b => (b.textContent || "").includes("비행경로 최적화"));

        if (!optBtn) return;

        if (!optBtn._isClass1RunnerBound) {
            optBtn._isClass1RunnerBound = true;
            optBtn.id = "btn_run_class1_autofly";
            optBtn.textContent = "🎓 1종실기 자율비행 실시";
            optBtn.title = "기준고도 및 삼각비행(3시콘/9시콘) 설정 후 1종 실기 자율비행을 실시합니다";

            optBtn.addEventListener("click", function (e) {
                e.stopImmediatePropagation();
                e.preventDefault();

                if (isAutoRunning) {
                    window.stopClass1AutonomousFlight(false);
                } else {
                    window.openClass1AutoFlightConfigModal();
                }
            }, true);
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", bindClass1MainButton);
    } else {
        bindClass1MainButton();
    }
    setTimeout(bindClass1MainButton, 500);

    // 2. index.html 정적 모달창(#gcs_class1_config_modal) 열기 및 이벤트 바인딩
    window.openClass1AutoFlightConfigModal = function () {
        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");
        if (!homeNode) {
            showPortToast("⚠️ 먼저 포트(Home)를 선택하거나 지도에 포트를 설정해 주세요.", true);
            return;
        }
        if (homeNode.isHomeCard === true || homeNode.portId === "home_unique_slot") {
            showPortToast("⚠️ 전경 홈카드가 아닌 실제 비행 포트(#1라인 등)를 선택한 뒤 실행해 주세요.", true);
            return;
        }

        const modal = document.getElementById("gcs_class1_config_modal");
        if (!modal) {
            // 모달 HTML이 없을 경우 기본값으로 바로 실행
            window.runClass1AutonomousFlight(window._gcsClass1FlightConfig);
            return;
        }

        const curCfg = window._gcsClass1FlightConfig || { stdAltOffset: 4.0, triangleDir: "3OCLOCK" };
        let selectedAlt = Math.max(3.0, Math.min(5.0, parseFloat(curCfg.stdAltOffset) || 4.0));
        let selectedTri = (curCfg.triangleDir === "9OCLOCK") ? "9OCLOCK" : "3OCLOCK";

        const altInput = modal.querySelector("#c1-alt-input");
        const card3 = modal.querySelector("#c1-tri-card-3");
        const card9 = modal.querySelector("#c1-tri-card-9");

        const syncAltValue = (nextVal) => {
            const clamped = Math.max(3.0, Math.min(5.0, Math.round(nextVal * 2) / 2));
            selectedAlt = clamped;
            if (altInput) altInput.value = clamped.toFixed(1);
        };

        const syncTriCardUI = () => {
            if (!card3 || !card9) return;
            const is3 = (selectedTri === "3OCLOCK");
            card3.style.border = is3 ? "2px solid #38bdf8" : "1.5px solid #334155";
            card3.style.background = is3 ? "rgba(2, 132, 199, 0.22)" : "#0f172a";
            card9.style.border = !is3 ? "2px solid #34d399" : "1.5px solid #334155";
            card9.style.background = !is3 ? "rgba(5, 150, 105, 0.22)" : "#0f172a";
        };

        syncAltValue(selectedAlt);
        syncTriCardUI();

        if (!modal.dataset.bound) {
            modal.dataset.bound = "true";
            const btnDown = modal.querySelector("#c1-alt-down");
            const btnUp = modal.querySelector("#c1-alt-up");
            if (btnDown) btnDown.onclick = () => syncAltValue((parseFloat(altInput.value) || 4.0) - 0.5);
            if (btnUp) btnUp.onclick = () => syncAltValue((parseFloat(altInput.value) || 4.0) + 0.5);
            if (altInput) altInput.onchange = () => syncAltValue(parseFloat(altInput.value) || 4.0);

            if (card3) card3.onclick = () => { selectedTri = "3OCLOCK"; syncTriCardUI(); };
            if (card9) card9.onclick = () => { selectedTri = "9OCLOCK"; syncTriCardUI(); };

            const closeModal = () => { modal.style.display = "none"; };
            const btnClose = modal.querySelector("#c1-cfg-close");
            const btnCancel = modal.querySelector("#c1-cfg-cancel");
            const btnStart = modal.querySelector("#c1-cfg-start");

            if (btnClose) btnClose.onclick = closeModal;
            if (btnCancel) btnCancel.onclick = closeModal;
            modal.onclick = (e) => { if (e.target === modal) closeModal(); };

            if (btnStart) {
                btnStart.onclick = () => {
                    syncAltValue(parseFloat(altInput ? altInput.value : 4.0) || 4.0);
                    window._gcsClass1FlightConfig = {
                        stdAltOffset: selectedAlt,
                        triangleDir: selectedTri
                    };
                    closeModal();
                    window.runClass1AutonomousFlight(window._gcsClass1FlightConfig);
                };
            }
        }

        modal.style.display = "flex";
    };

    // 3. 좌측·우측 패널 자동 접기/복원 및 HUD·가상조종기 자동 활성화
    function setAutoFlightPanelsAndHud(isStarting) {
        const findLeftArrowBtn = () => Array.from(document.querySelectorAll("button, div, span, a")).find(el => {
            if (el.id === "btn-right-panel-side-tab") return false;
            const t = (el.textContent || "").trim();
            if (t !== "◀" && t !== "▶" && t !== "◁" && t !== "▷") return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.width <= 50 && r.left >= 0 && r.left < 480;
        });

        const findLeftRootContainer = () => {
            const inner = typeof window.getGcsLeftPanelElement === "function" ? window.getGcsLeftPanelElement() : null;
            if (!inner) return null;
            let cur = inner;
            while (cur && cur.parentElement && cur.parentElement !== document.body) {
                const r = cur.parentElement.getBoundingClientRect();
                if (r.width >= 260 && r.width <= 460 && r.left <= 30 && r.height > 300) {
                    cur = cur.parentElement;
                } else {
                    break;
                }
            }
            return cur;
        };

        if (isStarting) {
            didAutoCollapseLeft = false;
            didAutoCollapseRight = false;

            // 1) 좌측 패널 접기
            const leftArrow = findLeftArrowBtn();
            const leftRoot = findLeftRootContainer();
            if (leftArrow && ((leftArrow.textContent || "").trim() === "◀" || (leftArrow.textContent || "").trim() === "◁")) {
                leftArrow.click();
                didAutoCollapseLeft = true;
            } else if (leftRoot && leftRoot.offsetWidth > 80) {
                leftRoot.dataset.prevDisplay = leftRoot.style.display || "";
                leftRoot.style.setProperty("display", "none", "important");
                didAutoCollapseLeft = true;
            }

            // 2) 우측 패널 접기
            const rightSideBtn = document.getElementById("btn-right-panel-side-tab");
            if (rightSideBtn && !window._isRightPanelCollapsed) {
                rightSideBtn.click();
                didAutoCollapseRight = true;
            }

            // 3) 자율비행 시작 시 가상 조종기 자동 오픈
            if (typeof window.setVirtualGamepadAutoDisplayMode === "function") {
                window.setVirtualGamepadAutoDisplayMode(true);
            }

            // 4) HUD 창 우측 상단 컴팩트 배치 유지 (right: 14px 고정으로 큰화면 전환 시 자동 우측 정렬)
            window._isClass1CompactHudActive = true;
            window.isGcsHudCollapsed = false;
            window.gcsHudUserDragged = false;

            const hudContainer = document.getElementById("gcs_internal_hud_container");
            const hudChk = document.getElementById("gcs_hud_use_toggle");
            if (hudChk) hudChk.checked = true;

            if (hudContainer) {
                hudContainer.style.setProperty("display", "flex", "important");
                if (typeof window.switchGcsMainWindowAndHud === "function") {
                    window.switchGcsMainWindowAndHud(Boolean(window.isGcsLayoutSwapped));
                }
            }

            if (typeof window.updateSitlToggleButtonsUI === "function") {
                window.updateSitlToggleButtonsUI();
            }
        } else {
            // 자율비행 종료 시 좌·우 패널 원복
            if (didAutoCollapseLeft) {
                const leftArrow = findLeftArrowBtn();
                const leftRoot = findLeftRootContainer();
                if (leftRoot && getComputedStyle(leftRoot).display === "none") {
                    leftRoot.style.display = leftRoot.dataset.prevDisplay || "";
                } else if (leftArrow && ((leftArrow.textContent || "").trim() === "▶" || (leftArrow.textContent || "").trim() === "▷")) {
                    leftArrow.click();
                }
                didAutoCollapseLeft = false;
            }

            if (didAutoCollapseRight) {
                const rightSideBtn = document.getElementById("btn-right-panel-side-tab");
                if (rightSideBtn && window._isRightPanelCollapsed) {
                    rightSideBtn.click();
                }
                didAutoCollapseRight = false;
            }

            // 자율비행 종료 시 가상 조종기 자동 닫기
            if (typeof window.setVirtualGamepadAutoDisplayMode === "function") {
                window.setVirtualGamepadAutoDisplayMode(false);
            }
        }
    }


    function showClass1PlaybackBar(list) {
        const bar = document.getElementById("gcs_class1_playback_bar");
        if (!bar) return;

        // 비행 종료 후에도 리플레이할 수 있도록 마지막 생성 코스 백업 유지
        if (Array.isArray(list) && list.length > 2) {
            window._lastClass1CourseBackup = list.map(n => Object.assign({}, n));
        }

        const triggerReplayAtStageOrIndex = (targetStage, targetSliderIdx) => {
            // 1) 이미 자율비행 중이면 해당 인덱스로 즉시 점프
            if (isAutoRunning) {
                const curList = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
                if (targetStage) {
                    const foundIdx = curList.findIndex(w => w && w.stageKey === targetStage);
                    if (foundIdx >= 1) jumpTargetIndex = foundIdx;
                } else if (typeof targetSliderIdx === "number" && targetSliderIdx >= 1) {
                    jumpTargetIndex = targetSliderIdx;
                }
                return;
            }

            // 2) 비행이 이미 종료된 상태에서 눌렀다면 코스를 복원해 해당 단계부터 즉시 리플레이 시작
            const backup = window._lastClass1CourseBackup;
            if (!Array.isArray(backup) || backup.length < 2) {
                if (typeof window.generateClass1TestCourseWaypoints === "function") {
                    const ok = window.generateClass1TestCourseWaypoints(window._gcsClass1FlightConfig);
                    if (!ok) return;
                }
            } else if (window.GcsApp && window.GcsApp.state) {
                window.GcsApp.state.waypointList = backup.map(n => Object.assign({}, n));
                window.waypointList = window.GcsApp.state.waypointList;
            }

            const restoredList = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
            let startIdx = 1;
            if (targetStage) {
                const foundIdx = restoredList.findIndex(w => w && w.stageKey === targetStage);
                if (foundIdx >= 1) startIdx = foundIdx;
            } else if (typeof targetSliderIdx === "number" && targetSliderIdx >= 1) {
                startIdx = Math.min(restoredList.length - 1, targetSliderIdx);
            }

            window.runClass1AutonomousFlight(window._gcsClass1FlightConfig);
            setTimeout(() => {
                jumpTargetIndex = startIdx;
            }, 30);
        };

        if (!bar.dataset.bound) {
            bar.dataset.bound = "true";
            bar.querySelectorAll(".c1-stage-jump-btn").forEach(btn => {
                btn.addEventListener("click", () => {
                    const targetStage = btn.getAttribute("data-stage");
                    triggerReplayAtStageOrIndex(targetStage, null);
                });
            });

            bar.querySelectorAll(".c1-spd-btn").forEach(btn => {
                btn.addEventListener("click", () => {
                    simSpeedMultiplier = parseInt(btn.getAttribute("data-spd"), 10) || 1;
                    bar.querySelectorAll(".c1-spd-btn").forEach(b => {
                        const active = parseInt(b.getAttribute("data-spd"), 10) === simSpeedMultiplier;
                        b.style.background = active ? "#0284c7" : "#1e293b";
                        b.style.borderColor = active ? "#38bdf8" : "#475569";
                        b.style.color = active ? "#ffffff" : "#cbd5e1";
                    });
                });
            });

            const stopBtn = bar.querySelector("#c1-pb-stop-btn");
            if (stopBtn) stopBtn.addEventListener("click", () => window.stopClass1AutonomousFlight(false));

            const slider = bar.querySelector("#c1-pb-slider");
            if (slider) {
                slider.addEventListener("input", () => {
                    triggerReplayAtStageOrIndex(null, parseInt(slider.value, 10));
                });
            }

            let isBarDragging = false, startX = 0, startY = 0, origLeft = 0, origTop = 0;
            bar.addEventListener("mousedown", (e) => {
                if (e.target.tagName === "INPUT" || e.target.tagName === "BUTTON") return;
                isBarDragging = true;
                const host = bar.parentElement || document.body;
                const hostRect = host.getBoundingClientRect();
                const r = bar.getBoundingClientRect();

                startX = e.clientX;
                startY = e.clientY;
                origLeft = r.left - hostRect.left;
                origTop = r.top - hostRect.top;

                bar.style.setProperty("position", "absolute", "important");
                bar.style.setProperty("transform", "none", "important");
                bar.style.setProperty("left", origLeft + "px", "important");
                bar.style.setProperty("top", origTop + "px", "important");
                bar.style.setProperty("bottom", "auto", "important");
                e.preventDefault();
            });

            document.addEventListener("mousemove", (e) => {
                if (!isBarDragging) return;
                const host = bar.parentElement || document.body;
                const minGripX = 48;
                const minGripY = 38;
                const minX = -(bar.offsetWidth - minGripX);
                const maxX = host.clientWidth - minGripX;
                const minY = 0;
                const maxY = host.clientHeight - minGripY;

                const nextL = Math.max(minX, Math.min(maxX, origLeft + (e.clientX - startX)));
                const nextT = Math.max(minY, Math.min(maxY, origTop + (e.clientY - startY)));
                bar.style.setProperty("left", nextL + "px", "important");
                bar.style.setProperty("top", nextT + "px", "important");
            });
            document.addEventListener("mouseup", () => { isBarDragging = false; });
        }

        simSpeedMultiplier = 1;
        bar.querySelectorAll(".c1-spd-btn").forEach(b => {
            const active = parseInt(b.getAttribute("data-spd"), 10) === 1;
            b.style.background = active ? "#0284c7" : "#1e293b";
            b.style.borderColor = active ? "#38bdf8" : "#475569";
            b.style.color = active ? "#ffffff" : "#cbd5e1";
        });

        const slider = bar.querySelector("#c1-pb-slider");
        const refList = (Array.isArray(list) && list.length > 2) ? list : (window._lastClass1CourseBackup || []);
        if (slider && refList.length > 1) {
            slider.min = "1";
            slider.max = String(Math.max(1, refList.length - 1));
            slider.value = "1";
        }
        bar.style.display = "flex";
    }

    function hideClass1PlaybackBar() {
        const bar = document.getElementById("gcs_class1_playback_bar");
        if (bar) bar.style.display = "none";
        if (typeof window.updateSitlToggleButtonsUI === "function") {
            window.updateSitlToggleButtonsUI();
        }
    }
    window.toggleClass1PlaybackBar = function (forceShow) {
        const bar = document.getElementById("gcs_class1_playback_bar");
        const isCurrentlyOpen = Boolean(bar && bar.style.display !== "none" && getComputedStyle(bar).display !== "none");
        const nextShow = (typeof forceShow === "boolean") ? forceShow : !isCurrentlyOpen;
        if (nextShow) {
            const curList = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
            showClass1PlaybackBar(curList);
        } else {
            hideClass1PlaybackBar();
        }
        if (typeof window.updateSitlToggleButtonsUI === "function") {
            window.updateSitlToggleButtonsUI();
        }
    };
    function updateClass1PlaybackBar(wpIdx, totalSteps, labelText, activeStageKey) {
        const bar = document.getElementById("gcs_class1_playback_bar");
        if (!bar || bar.style.display === "none") return;
        const lbl = bar.querySelector("#c1-pb-label");
        const num = bar.querySelector("#c1-pb-step-num");
        const slider = bar.querySelector("#c1-pb-slider");
        if (lbl) lbl.textContent = `🎓 ${labelText}`;
        if (num) num.textContent = `${wpIdx} / ${totalSteps}`;
        if (slider && document.activeElement !== slider) {
            slider.value = String(wpIdx);
        }
        bar.querySelectorAll(".c1-stage-jump-btn").forEach(btn => {
            const isCurrent = btn.getAttribute("data-stage") === activeStageKey;
            btn.style.background = isCurrent ? "#0284c7" : "#1e293b";
            btn.style.borderColor = isCurrent ? "#38bdf8" : "#334155";
            btn.style.color = isCurrent ? "#ffffff" : "#94a3b8";
        });
    }
    // 5. 단일 드론 프로펠러 실제 회전/정지 제어
    function setSingleDroneRotorState(viewer, droneEnt, isSpinning) {
        const spin = Boolean(isSpinning);
        window._gcsPropSpinActive = spin;
        if (viewer && viewer.clock) {
            viewer.clock.shouldAnimate = spin;
        }
        if (droneEnt && droneEnt.model) {
            droneEnt.model.runAnimations = spin;
            if (!droneEnt.model.nodeTransformations) {
                droneEnt.model.nodeTransformations = new Cesium.PropertyBag();
            }
            ["prop-61", "prop-62", "prop-63", "prop-64", "prop-65", "prop-66"].forEach((nodeName, idx) => {
                const dir = (idx % 2 === 0) ? 1 : -1;
                if (!droneEnt.model.nodeTransformations.hasProperty(nodeName)) {
                    droneEnt.model.nodeTransformations.addProperty(
                        nodeName,
                        new Cesium.NodeTransformationProperty({
                            rotation: new Cesium.CallbackProperty(() => {
                                if (!window._gcsPropSpinActive) return Cesium.Quaternion.IDENTITY;
                                return Cesium.Quaternion.fromAxisAngle(Cesium.Cartesian3.UNIT_Z, propSpinAngle * dir);
                            }, false)
                        })
                    );
                }
            });
        }
        if (propSpinTimer) {
            clearInterval(propSpinTimer);
            propSpinTimer = null;
        }
        if (spin) {
            propSpinTimer = setInterval(() => {
                if (!window._gcsPropSpinActive) return;
                propSpinAngle = (propSpinAngle + 1.05) % (Math.PI * 2);
            }, 25);
        } else {
            propSpinAngle = 0;
        }
    }
    // 6. 1종 실기 자율비행 메인 실행 함수
    window.runClass1AutonomousFlight = function (flightConfig) {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) {
            showPortToast("⚠️ 3D 지도가 아직 초기화되지 않았습니다.", true);
            return;
        }
        const viewer = ws3d.viewer;
        // 1) 설정값 반영하여 1~9단계 웨이포인트 생성
        const activeCfg = flightConfig || window._gcsClass1FlightConfig || { stdAltOffset: 4.0, triangleDir: "3OCLOCK" };
        if (typeof window.generateClass1TestCourseWaypoints === "function") {
            const ok = window.generateClass1TestCourseWaypoints(activeCfg);
            if (ok === false) return;
        }
        // 2) 생성된 최신 웨이포인트 목록 조회
        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");
        if (!homeNode || list.length < 2) {
            showPortToast("⚠️ 1종 실기코스 웨이포인트 생성에 실패했습니다.", true);
            return;
        }
        window._isClass1AutoFlightActive = true;
        // 드론 엔티티가 없으면 즉시 1회 강제 생성 보장
        if (!viewer.entities.getById("GCS_HOME_GROUND_DRONE_MODEL") && typeof window.rebuildGcsPipelineAndLabels === "function") {
            window.rebuildGcsPipelineAndLabels();
        }
        const groundDrone = viewer.entities.getById("GCS_HOME_GROUND_DRONE_MODEL");
        if (!groundDrone) {
            showPortToast("⚠️ 대기 드론 모델을 찾을 수 없습니다.", true);
            return;
        }
        groundDrone.show = true;
        if (groundDrone.model) groundDrone.model.show = true;
        // 중복 SITL 엔티티 제거
        const toDel = [];
        viewer.entities.values.forEach(ent => {
            if (!ent || ent === groundDrone) return;
            const idStr = String(ent.id || "");
            if (ent.model || idStr.includes("SITL")) toDel.push(ent);
        });
        toDel.forEach(ent => viewer.entities.remove(ent));
        const fixedPos = Cesium.Cartesian3.clone(viewer.camera.position);
        const fixedOri = { heading: viewer.camera.heading, pitch: viewer.camera.pitch, roll: viewer.camera.roll };
        // 삼각비행(STAGE_5) 자동 줌아웃 & 원복용 카메라 좌표 계산
        let camZoomBlend = 0.0;
        const baseCarto = Cesium.Cartographic.fromCartesian(fixedPos);
        const baseLonDeg = Cesium.Math.toDegrees(baseCarto.longitude);
        const baseLatDeg = Cesium.Math.toDegrees(baseCarto.latitude);
        const baseAltM = baseCarto.height;
        const mPerDegLatInit = 111320.0;
        const mPerDegLonInit = 111320.0 * Math.cos(Cesium.Math.toRadians(baseLatDeg));
        const zoomOutLon = baseLonDeg - (11.0 * Math.sin(fixedOri.heading)) / mPerDegLonInit;
        const zoomOutLat = baseLatDeg - (11.0 * Math.cos(fixedOri.heading)) / mPerDegLatInit;
        const zoomOutAlt = baseAltM + 9.5;
        const zoomOutPitch = fixedOri.pitch - Cesium.Math.toRadians(12.0);
        const cfg = window.GCS_DRONE_MODEL_CFG || { SKID_GROUND_OFFSET_M: 0.0, HUB_CENTER_OFFSET_M: 0.35 };
        const baseGroundH = (typeof cfg.LOCKED_PAD_GROUND_ALT === "number" && !isNaN(cfg.LOCKED_PAD_GROUND_ALT))
            ? cfg.LOCKED_PAD_GROUND_ALT
            : (parseFloat(homeNode.roofBase) || 0);
        let curLon = parseFloat(homeNode.lon);
        let curLat = parseFloat(homeNode.lat);
        let curAlt = baseGroundH;
        let curHdgDeg = parseFloat(homeNode.heading_deg) || 0;
        isAutoRunning = true;
        stopRequested = false;
        jumpTargetIndex = null;
        window.gcsManualFlightOverrideActive = true;
        setAutoFlightPanelsAndHud(true);
        showClass1PlaybackBar(list);
        const btn = document.getElementById("btn_run_class1_autofly");
        if (btn) {
            btn.textContent = "⏹ 자율비행 중지";
            btn.style.background = "linear-gradient(135deg, #dc2626, #b91c1c)";
            btn.style.borderColor = "#f87171";
        }
        // 1단계 시작: 시동 ON (프로펠러 즉시 회전)
        setSingleDroneRotorState(viewer, groundDrone, true);
        let wpIdx = 1;
        let hoverRemainSec = 0;
        let twitchElapsedSec = 0;
        let isDisarmWaiting = false;
        let lastAnnouncedStep = -1;
        let lastAnnouncedStageKey = "";
        let lastFrameTime = performance.now();
        function stepFlight(now) {
            if (stopRequested || !isAutoRunning) return;
            const rawDt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000.0));
            lastFrameTime = now;
            const dt = rawDt * simSpeedMultiplier;
            // 5단계(삼각비행) 구간일 때 부드럽게 줌아웃, 벗어나면 원래 구도로 부드럽게 원복
            const activeStage = (list[wpIdx] && list[wpIdx].stageKey) || "";
            const targetBlend = (activeStage === "STAGE_5") ? 1.0 : 0.0;
            camZoomBlend += (targetBlend - camZoomBlend) * Math.min(1.0, rawDt * 2.2);
            const curCamLon = baseLonDeg + (zoomOutLon - baseLonDeg) * camZoomBlend;
            const curCamLat = baseLatDeg + (zoomOutLat - baseLatDeg) * camZoomBlend;
            const curCamAlt = baseAltM + (zoomOutAlt - baseAltM) * camZoomBlend;
            const curCamPitch = fixedOri.pitch + (zoomOutPitch - fixedOri.pitch) * camZoomBlend;
            viewer.trackedEntity = undefined;
            viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
            viewer.camera.setView({
                destination: Cesium.Cartesian3.fromDegrees(curCamLon, curCamLat, curCamAlt),
                orientation: {
                    heading: fixedOri.heading,
                    pitch: curCamPitch,
                    roll: fixedOri.roll
                }
            });
            // 타임라인 슬라이더 / 단계 버튼 점프 요청 즉시 반영
            if (jumpTargetIndex !== null && jumpTargetIndex >= 1 && jumpTargetIndex < list.length) {
                wpIdx = jumpTargetIndex;
                jumpTargetIndex = null;
                lastAnnouncedStep = -1;
                lastAnnouncedStageKey = "";
                const prevNode = list[Math.max(0, wpIdx - 1)];
                if (prevNode) {
                    curLon = parseFloat(prevNode.lon);
                    curLat = parseFloat(prevNode.lat);
                    curAlt = parseFloat(prevNode.alt);
                    curHdgDeg = parseFloat(prevNode.heading_deg) || curHdgDeg;
                }
                setSingleDroneRotorState(viewer, groundDrone, true);
            }
            const targetWp = list[wpIdx];
            if (!targetWp) {
                window.stopClass1AutonomousFlight(true);
                return;
            }
            // 새 구간 진입 시 1회 초기화
            if (lastAnnouncedStep !== wpIdx) {
                lastAnnouncedStep = wpIdx;
                isDisarmWaiting = false;
                twitchElapsedSec = 0;
                hoverRemainSec = targetWp.hoverSec || 0;
                if (targetWp.armOnStart) {
                    setSingleDroneRotorState(viewer, groundDrone, true);
                }
                if (targetWp.flightMode && typeof window.setGcsFlightMode === "function") {
                    window.setGcsFlightMode(targetWp.flightMode, false);
                }
                const modeEl = document.getElementById("sitl-m-mode");
                if (modeEl && targetWp.flightMode) {
                    modeEl.textContent = targetWp.flightMode === "ATTI" ? "ALT_HOLD(ATTI)" : "LOITER(GPS)";
                    modeEl.style.color = targetWp.flightMode === "ATTI" ? "#facc15" : "#38bdf8";
                }
                if (targetWp.stageKey && targetWp.stageKey !== lastAnnouncedStageKey) {
                    lastAnnouncedStageKey = targetWp.stageKey;
                    if (typeof window.renderStage3DGuideLine === "function") {
                        window.renderStage3DGuideLine(targetWp.stageKey);
                    }
                    if (targetWp.stageToast) {
                        showPortToast(targetWp.stageToast, Boolean(targetWp.isEmergencyToast));
                    }
                }
            }
            updateClass1PlaybackBar(wpIdx, list.length - 1, String(targetWp.address || targetWp.id), targetWp.stageKey || "");
            const tLon = parseFloat(targetWp.lon);
            const tLat = parseFloat(targetWp.lat);
            const tAlt = parseFloat(targetWp.alt);
            const tHdgDeg = (targetWp.heading_deg !== undefined && !isNaN(parseFloat(targetWp.heading_deg)))
                ? parseFloat(targetWp.heading_deg)
                : curHdgDeg;
            const mPerDegLat = 111320.0;
            const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(curLat));
            const dEast = (tLon - curLon) * mPerDegLon;
            const dNorth = (tLat - curLat) * mPerDegLat;
            const dUp = tAlt - curAlt;
            const dist3D = Math.hypot(dEast, dNorth, dUp);
            let hdgDiff = ((tHdgDeg - curHdgDeg + 540) % 360) - 180;
            if (targetWp.turnDir === -1 && hdgDiff > 0.5) {
                hdgDiff -= 360;
            } else if (targetWp.turnDir === 1 && hdgDiff < -0.5) {
                hdgDiff += 360;
            }
            const turnRateDeg = String(targetWp.address || "").includes("원주") ? 45.0 : 80.0;
            const moveSpeed = targetWp.stepSpeed || 2.5;
            let pitchAnimRad = 0.0;
            let rollAnimRad = 0.0;
            let yawTwitchDeg = 0.0;
            if (dist3D > 0.05) {
                const stepDist = Math.min(dist3D, moveSpeed * dt);
                const ratio = stepDist / dist3D;
                curLon += (dEast * ratio) / mPerDegLon;
                curLat += (dNorth * ratio) / mPerDegLat;
                curAlt += dUp * ratio;
                if (Math.abs(hdgDiff) > 0.5) {
                    const maxTurn = turnRateDeg * dt;
                    curHdgDeg = (curHdgDeg + Math.sign(hdgDiff) * Math.min(Math.abs(hdgDiff), maxTurn) + 360) % 360;
                } else {
                    curHdgDeg = tHdgDeg;
                }
            } else {
                curLon = tLon;
                curLat = tLat;
                curAlt = tAlt;
                if (Math.abs(hdgDiff) > 0.8) {
                    const maxTurn = turnRateDeg * dt;
                    curHdgDeg = (curHdgDeg + Math.sign(hdgDiff) * Math.min(Math.abs(hdgDiff), maxTurn) + 360) % 360;
                } else {
                    curHdgDeg = tHdgDeg;
                    if (targetWp.twitchCheck && twitchElapsedSec < 3.0) {
                        twitchElapsedSec += dt;
                        const phase = twitchElapsedSec;
                        if (phase < 1.0) {
                            pitchAnimRad = Math.sin((phase / 1.0) * Math.PI * 2) * Cesium.Math.toRadians(16);
                        } else if (phase < 2.0) {
                            rollAnimRad = Math.sin(((phase - 1.0) / 1.0) * Math.PI * 2) * Cesium.Math.toRadians(16);
                        } else {
                            yawTwitchDeg = -Math.sin(((phase - 2.0) / 1.0) * Math.PI * 2) * 20.0;
                        }
                    } else {
                        if (targetWp.disarmOnArrive && !isDisarmWaiting) {
                            isDisarmWaiting = true;
                            setSingleDroneRotorState(viewer, groundDrone, false);
                        }
                        if (hoverRemainSec > 0) {
                            hoverRemainSec = Math.max(0, hoverRemainSec - dt);
                        } else {
                            wpIdx++;
                        }
                    }
                }
            }
            const renderHdgDeg = (curHdgDeg + yawTwitchDeg + 360) % 360;
            const finalRenderAlt = curAlt + (cfg.SKID_GROUND_OFFSET_M || 0.0);
            window._gcsSingleDronePose = {
                lon: curLon,
                lat: curLat,
                alt: finalRenderAlt,
                headingDeg: renderHdgDeg,
                pitchRad: pitchAnimRad,
                rollRad: rollAnimRad
            };
            groundDrone.show = true;
            if (groundDrone.model) groundDrone.model.show = true;
            if (window._gcsManualPoseRef) {
                window._gcsManualPoseRef.active = true;
                window._gcsManualPoseRef.lon = curLon;
                window._gcsManualPoseRef.lat = curLat;
                window._gcsManualPoseRef.alt = curAlt;
                window._gcsManualPoseRef.heading = Cesium.Math.toRadians(renderHdgDeg);
            }
            window._gcsLiveAutoPose = {
                active: true,
                lon: curLon,
                lat: curLat,
                alt: curAlt,
                heading: Cesium.Math.toRadians(renderHdgDeg)
            };
            const relAlt = Math.max(0, curAlt - baseGroundH);
            const hubPos = Cesium.Cartesian3.fromDegrees(curLon, curLat, curAlt + (cfg.HUB_CENTER_OFFSET_M || 0.35));
            const dropEnt = viewer.entities.getById("GCS_MANUAL_DROP_LINE");
            if (dropEnt) {
                dropEnt.show = true;
                dropEnt.polyline.positions = [Cesium.Cartesian3.fromDegrees(curLon, curLat, baseGroundH), hubPos];
            }
            const headRad = Cesium.Math.toRadians(renderHdgDeg);
            const tipLon = curLon + (6.0 * Math.sin(headRad)) / mPerDegLon;
            const tipLat = curLat + (6.0 * Math.cos(headRad)) / mPerDegLat;
            const hdgEnt = viewer.entities.getById("GCS_MANUAL_HEADING_LINE");
            if (hdgEnt) {
                hdgEnt.show = true;
                hdgEnt.polyline.positions = [hubPos, Cesium.Cartesian3.fromDegrees(tipLon, tipLat, curAlt + (cfg.HUB_CENTER_OFFSET_M || 0.35))];
            }
            const altEl = document.getElementById("sitl-m-alt");
            if (altEl) altEl.textContent = `${curAlt.toFixed(1)} m(+${relAlt.toFixed(1)}m)`;
            const spdEl = document.getElementById("sitl-m-speed");
            if (spdEl) spdEl.textContent = dist3D > 0.05 ? `${(moveSpeed * simSpeedMultiplier).toFixed(1)} m / s` : "0.0 m/s";
            const bodyRad = Cesium.Math.toRadians(curHdgDeg);
            let rcFwd = 0, rcRight = 0, rcClimb = 0, rcYaw = 0;
            if (dist3D > 0.05) {
                const dirE = dEast / dist3D;
                const dirN = dNorth / dist3D;
                const dirU = dUp / dist3D;
                rcFwd = dirN * Math.cos(bodyRad) + dirE * Math.sin(bodyRad);
                rcRight = -dirN * Math.sin(bodyRad) + dirE * Math.cos(bodyRad);
                rcClimb = dirU;
            }
            if (Math.abs(hdgDiff) > 0.8) {
                rcYaw = Math.sign(hdgDiff) * Math.min(1.0, Math.abs(hdgDiff) / 30.0);
            }
            if (pitchAnimRad !== 0) rcFwd = -Math.sin(pitchAnimRad) * 3.5;
            if (rollAnimRad !== 0) rcRight = Math.sin(rollAnimRad) * 3.5;
            if (yawTwitchDeg !== 0) rcYaw = Math.max(-1, Math.min(1, yawTwitchDeg / 16.0));
            if (typeof window.renderVirtualGamepadAutoInput === "function") {
                window.renderVirtualGamepadAutoInput(rcFwd, rcRight, rcClimb, rcYaw, !isDisarmWaiting, targetWp.flightMode || "GPS");
            }
            if (groundDrone.label) {
                const stepTitle = String(targetWp.address || targetWp.id);
                let stateBadge = "";

                if (dist3D <= 0.05 && Math.abs(hdgDiff) <= 0.8 && hoverRemainSec > 0.1) {
                    stateBadge = isDisarmWaiting
                        ? ` [시동정지 ${hoverRemainSec.toFixed(1)}s]`
                        : ` [정지 ${hoverRemainSec.toFixed(1)}s]`;
                }

                groundDrone.label.text = `🎓 ${stepTitle}${stateBadge} (${relAlt.toFixed(1)}, ${curAlt.toFixed(1)})`;
                groundDrone.label.fillColor = isDisarmWaiting
                    ? Cesium.Color.LIGHTGRAY
                    : (targetWp.flightMode === "ATTI" ? Cesium.Color.YELLOW : Cesium.Color.SPRINGGREEN);
            }
            viewer.scene.requestRender();
            runnerRafId = requestAnimationFrame(stepFlight);
        }
        runnerRafId = requestAnimationFrame(stepFlight);
    };
    // 7. 자율비행 중지 및 복귀
    // 7. 자율비행 중지 및 복귀
    window.stopClass1AutonomousFlight = function (completed = false) {
        stopRequested = true;
        isAutoRunning = false;
        window._isClass1AutoFlightActive = false;
        window._isClass1CompactHudActive = false;

        if (window._gcsManualPoseRef) {
            window._gcsManualPoseRef.active = false;
        }

        // 리플레이용 코스 백업은 유지하고 좌측 패널 카드만 Home으로 정리
        if (window.GcsApp && window.GcsApp.state && Array.isArray(window.GcsApp.state.waypointList)) {
            if (window.GcsApp.state.waypointList.length > 2) {
                window._lastClass1CourseBackup = window.GcsApp.state.waypointList.map(n => Object.assign({}, n));
            }
            const onlyHome = window.GcsApp.state.waypointList.filter(n => n && String(n.id).toLowerCase() === "home");
            window.GcsApp.state.waypointList = onlyHome;
            window.waypointList = onlyHome;
        }
        if (typeof window.renderWaypointListUI === "function") {
            window.renderWaypointListUI();
        }

        window.gcsManualFlightOverrideActive = false;
        window._gcsLiveAutoPose = null;
        if (runnerRafId) {
            cancelAnimationFrame(runnerRafId);
            runnerRafId = null;
        }
        setAutoFlightPanelsAndHud(false);
        if (typeof window.updateSitlToggleButtonsUI === "function") {
            window.updateSitlToggleButtonsUI();
        }

        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
            const groundDrone = ws3d.viewer.entities.getById("GCS_HOME_GROUND_DRONE_MODEL");
            setSingleDroneRotorState(ws3d.viewer, groundDrone, false);
        }

        const btn = document.getElementById("btn_run_class1_autofly");
        if (btn) {
            btn.textContent = "🎓 1종실기 자율비행 실시";
            btn.style.background = "linear-gradient(135deg, #2563eb, #1d4ed8)";
            btn.style.borderColor = "#60a5fa";
        }
        if (typeof window.rebuildGcsPipelineAndLabels === "function") {
            window.rebuildGcsPipelineAndLabels();
        }
        if (completed) {
            showPortToast("🏁 1종 실기평가 표준 코스(1~9단계) 자율비행이 완료되었습니다!");
        } else {
            showPortToast("⏹ 1종 실기코스 자율비행이 중지되었습니다.", true);
        }

        if (typeof window.clearStage3DGuideLines === "function") {
            window.clearStage3DGuideLines();
        }
        window.gcsLockFixedCameraDuringCourse = false;
    };
})();


// =========================================================================
// [Part 11] 구형 SITL [AUTO] 라벨 차단 + 부팅 완료 후 1라인 바닥 접지 재정렬
// =========================================================================
(function fixInitialLine1PadGroundingAndLegacySitl() {
    // 1) 구형 SITL [AUTO] 엔티티 차단
    const hookTimer = setInterval(() => {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || !ws3d.viewer.entities) return;
        clearInterval(hookTimer);

        const entities = ws3d.viewer.entities;
        if (!entities._isLegacySitlBlocked) {
            const origAdd = entities.add.bind(entities);
            entities.add = function (opt) {
                if (opt && opt.id !== "GCS_HOME_GROUND_DRONE_MODEL") {
                    const idStr = String(opt.id || "");
                    const lblText = (opt.label && typeof opt.label.text === "string") ? opt.label.text : "";
                    if (idStr.includes("SITL") || lblText.includes("SITL") || lblText.includes("16.8V")) {
                        return null;
                    }
                }
                return origAdd(opt);
            };
            entities._isLegacySitlBlocked = true;
        }

        // 이미 떠 있는 구형 SITL 엔티티 제거
        const legacy = [];
        entities.values.forEach(ent => {
            if (!ent || ent.id === "GCS_HOME_GROUND_DRONE_MODEL") return;
            const idStr = String(ent.id || "");
            const txt = (ent.label && ent.label.text && typeof ent.label.text.getValue === "function")
                ? String(ent.label.text.getValue(ws3d.viewer.clock.currentTime) || "") : "";
            if (idStr.includes("SITL") || txt.includes("SITL") || txt.includes("16.8V")) {
                legacy.push(ent);
            }
        });
        legacy.forEach(ent => entities.remove(ent));
    }, 100);

    // 2) 초기 부팅 시 VWorld 지형 타일이 완전히 안착된 뒤 현재 선택된 라인의 바닥 접지를 1회 갱신
    window.addEventListener("load", () => {
        setTimeout(() => {
            const lineSelect = document.getElementById("drone-line-select");
            if (lineSelect && lineSelect.value && typeof window.onSelectDroneLine === "function") {
                window.onSelectDroneLine(lineSelect.value);
            }
        }, 1800);
    });
})();