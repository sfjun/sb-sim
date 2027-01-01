// 드론 3D 모델(hexa-sb-logo.glb) 패드 접지 · 허브 오프셋 · 기본 크기 단일 기준 상수
window.GCS_DRONE_MODEL_CFG = {
    SKID_GROUND_OFFSET_M: 0.0,
    HUB_CENTER_OFFSET_M: 0.35,
    LABEL_PIXEL_OFFSET: [44, -10],
    BASE_SCALE: 0.24,           // 중형(1.0) 표준 모델 스케일 (기존 0.16의 1.5배)
    BASE_MIN_PIXEL_SIZE: 57,    // 중형(1.0) 표준 최소 픽셀 크기 (기존 38의 1.5배)
    BASE_MAX_SCALE: 72          // 중형(1.0) 표준 최대 스케일 (기존 48의 1.5배)
};

// 기존 소방차 전용구역 레이어(toggleStreetlightPoiLayer) 강제 비활성화
window.toggleStreetlightPoiLayer = function () { return false; };

// =========================================================================
// [Part 1] 포트(Home) & 홈카드 100% FastAPI 서버 DB 연동 모듈 (localStorage 제거)
// =========================================================================
window._gcsServerPortsCache = window._gcsServerPortsCache || {};

function getCurrentDroneGroupId() {
    const groupSelect = document.getElementById('drone-group-select');
    return groupSelect ? groupSelect.value : 'sedong';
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
        headers: {
            "Content-Type": "application/json",
            "X-Admin-Token": window.GCS_AUTH ? window.GCS_AUTH.getToken() : ""
        },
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
    const group = groupId || (groupSelect && groupSelect.value ? groupSelect.value : 'sedong');

    try {
        const res = await fetch(`/api/gcs/ports/${encodeURIComponent(group)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const serverPorts = await res.json();
        const sorted = sortPortsList(Array.isArray(serverPorts) ? serverPorts : []);

        window._gcsServerPortsCache[group] = sorted;

        // 1순위: 홈카드(isHomeCard), 2순위: 첫 번째 포트
        const initialPort = sorted.find(p => isHomeCardItem(p)) || (sorted.length > 0 ? sorted[0] : null);
        window.updateDroneLineOptions(initialPort ? initialPort.id : '');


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
    if (lineSelect && !lineSelect.dataset.bound) {
        lineSelect.dataset.bound = "true";
        lineSelect.addEventListener('change', function () {
            if (this.value && typeof window.onSelectDroneLine === "function") {
                window.onSelectDroneLine(this.value);
            }
        });
    }

    const groupSelect = document.getElementById('drone-group-select');
    if (groupSelect) {
        if (!groupSelect.value) groupSelect.value = 'sedong';
        if (!groupSelect.dataset.bound) {
            groupSelect.dataset.bound = "true";
            groupSelect.addEventListener('change', function () {
                window.fetchAndApplyPortsFromServer(this.value || 'sedong');
            });
        }
    }

    // DOM 안정화 직후 URL 파라미터(?group=...) 최우선 적용 (옵션 미생성 시 선행 주입)
    setTimeout(() => {
        const urlGroup = (new URLSearchParams(window.location.search).get('group') || '').trim();
        const targetGroup = urlGroup || ((groupSelect && groupSelect.value) ? groupSelect.value : 'sedong');

        if (groupSelect && urlGroup) {
            if (!Array.from(groupSelect.options).some(o => o.value === urlGroup)) {
                const tempOpt = document.createElement('option');
                tempOpt.value = urlGroup;
                tempOpt.textContent = urlGroup;
                groupSelect.appendChild(tempOpt);
            }
            groupSelect.value = urlGroup;
        }

        window.fetchAndApplyPortsFromServer(targetGroup);
    }, 200);
});

// 페이지 초기 로딩 시 서버에서 포트 목록을 먼저 가져와 localStorage 갱신
window.syncPortsFromServerOnBoot = async function () {
    const groupSelect = document.getElementById('drone-group-select');
    const group = groupSelect ? groupSelect.value : 'sedong';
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

    // 오직 저장된 카드(savedPort)의 원본 데이터만 조회
    const savedPort = ports.find(p => p.id === activeId) || (homeNode ? ports.find(p => p.name === homeNode.portName) : null);
    if (!savedPort) return;

    const camLon = parseFloat(savedPort.cam_lon ?? savedPort.exactCam?.lon);
    const camLat = parseFloat(savedPort.cam_lat ?? savedPort.exactCam?.lat);
    const camAlt = parseFloat(savedPort.cam_alt ?? savedPort.exactCam?.alt);
    const camHdg = parseFloat(savedPort.cam_heading_deg ?? savedPort.exactCam?.headingDeg ?? savedPort.heading_deg ?? 0);
    const rawPitch = parseFloat(savedPort.cam_pitch_deg ?? savedPort.exactCam?.pitchDeg ?? -Math.abs(savedPort.camPitch || 26));
    const camPitch = (!isNaN(rawPitch) && rawPitch < 0) ? rawPitch : -Math.abs(rawPitch || 26);

    // 땅에 그려진 시설배치도 및 드론·노란 헤딩 화살표 방위각을 저장된 카드 원본 값으로 강제 동기화
    const groundHdg = parseFloat(savedPort.heading_deg) || 0;
    if (homeNode) {
        homeNode.heading_deg = groundHdg;
        homeNode.fixedCourseHeading = groundHdg;

        const cfg = window.GCS_DRONE_MODEL_CFG || { SKID_GROUND_OFFSET_M: 0.0 };
        const baseGroundH = (typeof cfg.LOCKED_PAD_GROUND_ALT === "number" && !isNaN(cfg.LOCKED_PAD_GROUND_ALT))
            ? cfg.LOCKED_PAD_GROUND_ALT
            : (parseFloat(homeNode.roofBase) || 0);

        window._gcsSingleDronePose = {
            lon: parseFloat(homeNode.lon),
            lat: parseFloat(homeNode.lat),
            alt: baseGroundH + (cfg.SKID_GROUND_OFFSET_M || 0.0),
            headingDeg: groundHdg,
            pitchRad: 0.0,
            rollRad: 0.0
        };
        if (typeof window.resetGamepadManualOverride === "function") {
            window.resetGamepadManualOverride();
        }
        window._lastRenderedGroundLayoutKey = null;
        if (typeof window.rebuildGcsPipelineAndLabels === "function") {
            window.rebuildGcsPipelineAndLabels();
        }
    }


    if (isNaN(camLon) || isNaN(camLat) || isNaN(camAlt)) return;

    const viewer = ws3d.viewer;
    _isAdjustingPortCamByUI = true;
    clearTimeout(_camLockReleaseTimer);

    const applySavedCardView = () => {
        if (viewer.camera._currentFlight) viewer.camera.cancelFlight();
        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
        viewer.camera.setView({
            destination: Cesium.Cartesian3.fromDegrees(camLon, camLat, camAlt),
            orientation: {
                heading: Cesium.Math.toRadians(camHdg),
                pitch: Cesium.Math.toRadians(camPitch),
                roll: 0.0
            }
        });
        viewer.scene.requestRender();
    };

    applySavedCardView();
    setTimeout(applySavedCardView, 80);
    _camLockReleaseTimer = setTimeout(() => { _isAdjustingPortCamByUI = false; }, 250);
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

    // ▼ 1) 여기에 delete 3줄을 추가 (기존 저장된 좌표로 고정되는 현상 해제)
    delete homeNode.cam_lon;
    delete homeNode.cam_lat;
    delete homeNode.cam_alt;

    window.applyCameraViewForPort(parseFloat(homeNode.lon), parseFloat(homeNode.lat), baseH, newH, newP, newHdg, true, null);

    // ▼ 기존 portPayload.cam_lon = ... 부분을 아래처럼 homeNode로 교체하세요!
    if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.camera) {
        const cam = ws3d.viewer.camera;
        const cCarto = cam.positionCartographic;
        if (cCarto) {
            homeNode.cam_lon = Number(Cesium.Math.toDegrees(cCarto.longitude).toFixed(7));
            homeNode.cam_lat = Number(Cesium.Math.toDegrees(cCarto.latitude).toFixed(7));
            homeNode.cam_alt = Number(cCarto.height.toFixed(2));
            homeNode.cam_heading_deg = Number((((Cesium.Math.toDegrees(cam.heading) % 360) + 360) % 360).toFixed(2));
            homeNode.cam_pitch_deg = Number(Cesium.Math.toDegrees(cam.pitch).toFixed(2));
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
        if (!hInput && !pInput) return;

        const liveH = window.getCurrentVWorldCamHeight();
        const liveP = window.getCurrentVWorldCamPitch();

        if (hInput && document.activeElement !== hInput) hInput.value = liveH;
        if (pInput && document.activeElement !== pInput) pInput.value = liveP;

        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
        const homeNode = list.find(n => n && n.id === "Home");
        if (homeNode) {
            homeNode.camHeight = liveH;
            homeNode.camPitch = liveP;
        }
    };

    ws3d.viewer.camera.changed.addEventListener(syncCardInputsFromCamera);
    ws3d.viewer.camera.moveEnd.addEventListener(syncCardInputsFromCamera);
    ws3d.viewer.camera.percentageChanged = 0.02;
    ws3d.viewer.camera._isPortCardSyncBound = true;

    if (typeof window.initPortCameraBoundsAndZoomLimit === "function") {
        window.initPortCameraBoundsAndZoomLimit();
    }
})();

// =========================================================================
// [Part 2] 우클릭(🏠홈 설정 / 🛸새포트 추가) 및 Select Box 연동
// =========================================================================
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


window.updateDroneLineOptions = function (selectTargetId = "") {
    const lineSelect = document.getElementById('drone-line-select');
    if (!lineSelect) return;

    const ports = loadSavedPorts();
    lineSelect.innerHTML = '';

    if (ports.length === 0) {
        const emptyOpt = document.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = '-- 등록된 포트 없음 --';
        lineSelect.appendChild(emptyOpt);
        return;
    }

    ports.forEach(port => {
        const option = document.createElement('option');
        option.value = port.id;
        option.textContent = isHomeCardItem(port) ? `🏠 ${port.name}` : port.name;
        lineSelect.appendChild(option);
    });

    if (selectTargetId && ports.some(p => p.id === selectTargetId)) {
        lineSelect.value = selectTargetId;
    } else {
        lineSelect.value = ports[0].id;
    }
};

window.onSelectDroneLine = async function (portId) {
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

    // // [추가] DB에 저장된 원본 카메라 구도를 불변 스냅샷으로 보존 (마우스 이동 시 덮어쓰기 원천 차단)
    // window._gcsImmutablePortCam = {
    //     portId: targetPort.id,
    //     lon: lon,
    //     lat: lat,
    //     baseH: baseH,
    //     camH: camH,
    //     camP: camP,
    //     headingDeg: headingDeg,
    //     cam_lon: parseFloat(targetPort.cam_lon ?? targetPort.exactCam?.lon),
    //     cam_lat: parseFloat(targetPort.cam_lat ?? targetPort.exactCam?.lat),
    //     cam_alt: parseFloat(targetPort.cam_alt ?? targetPort.exactCam?.alt),
    //     cam_heading_deg: parseFloat(targetPort.cam_heading_deg ?? targetPort.exactCam?.headingDeg ?? headingDeg),
    //     cam_pitch_deg: parseFloat(targetPort.cam_pitch_deg ?? targetPort.exactCam?.pitchDeg ?? -Math.abs(camP))
    // };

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

    // ▼ [추가] 수동/자율 비행 잔여 자세·헤딩 초기화 (노란 화살표 12시 정면 정렬 보장)
    window._gcsSingleDronePose = null;
    window._lastRenderedGroundLayoutKey = null;
    if (typeof window.resetGamepadManualOverride === "function") {
        window.resetGamepadManualOverride();
    }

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

    // [수정] 덮어씌워진 homeNode.exactCam 대신 DB 원본(targetPort) 스냅샷으로 100% 동일 복원
    if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.camera) {
        const viewer = ws3d.viewer;
        const snapLon = parseFloat(targetPort.cam_lon ?? targetPort.exactCam?.lon);
        const snapLat = parseFloat(targetPort.cam_lat ?? targetPort.exactCam?.lat);
        const snapAlt = parseFloat(targetPort.cam_alt ?? targetPort.exactCam?.alt);
        const snapHdg = parseFloat(targetPort.cam_heading_deg ?? targetPort.exactCam?.headingDeg ?? headingDeg);
        const rawPitch = parseFloat(targetPort.cam_pitch_deg ?? targetPort.exactCam?.pitchDeg ?? -Math.abs(camP));
        const snapPitch = (!isNaN(rawPitch) && rawPitch < 0) ? rawPitch : -Math.abs(rawPitch || 26);

        if (!isNaN(snapLon) && !isNaN(snapLat) && !isNaN(snapAlt)) {
            const applyExactSnap = () => {
                if (!ws3d || !ws3d.viewer || !ws3d.viewer.camera) return;
                if (ws3d.viewer.camera._currentFlight) ws3d.viewer.camera.cancelFlight();
                ws3d.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
                ws3d.viewer.camera.setView({
                    destination: Cesium.Cartesian3.fromDegrees(snapLon, snapLat, snapAlt),
                    orientation: {
                        heading: Cesium.Math.toRadians(snapHdg || 0),
                        pitch: Cesium.Math.toRadians(snapPitch),
                        roll: 0.0
                    }
                });
                ws3d.viewer.scene.requestRender();
            };

            _isAdjustingPortCamByUI = true;
            applyExactSnap();
            [60, 180, 350].forEach(delay => {
                setTimeout(() => {
                    applyExactSnap();
                    if (delay === 350) _isAdjustingPortCamByUI = false;
                }, delay);
            });
        } else if (typeof applyCameraViewForPort === "function") {
            applyCameraViewForPort(lon, lat, baseH, camH, camP, headingDeg, true);
        }
    }
};

document.addEventListener("click", function (e) {
    // 0) [🎯뷰복귀] 버튼 클릭 -> 저장된 원본 카드 시점으로 100% 동일하게 복귀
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

    // 1) [💾 저장] 버튼 클릭 (홈카드 1장 유니크 보장 + 확인 후 대체 저장)
    const saveBtn = e.target.closest(".gcs-home-save-btn");
    if (saveBtn) {
        e.stopImmediatePropagation();

        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
        const homeNode = list.find(n => n && n.id === "Home");
        if (!homeNode) return;

        homeNode.facilityType = window.getSelectedFacilityType();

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
            ports = ports.filter(p => !isHomeCardItem(p));
        }

        const camH = hInput ? Math.max(5, Math.round(parseFloat(hInput.value) || 26)) : window.getCurrentVWorldCamHeight();
        const camP = pInput ? Math.max(2, Math.min(89, Math.round(parseFloat(pInput.value) || 10))) : window.getCurrentVWorldCamPitch();
        const rawHdgVal = (hdgInput && !isNaN(parseFloat(hdgInput.value)))
            ? parseFloat(hdgInput.value)
            : (homeNode.fixedCourseHeading !== undefined ? parseFloat(homeNode.fixedCourseHeading) : window.getCurrentVWorldCamHeading());
        const curHeading = ((Number(rawHdgVal.toFixed(2)) % 360) + 360) % 360;
        const baseH = Math.round(parseFloat(homeNode.roofBase) || 0);

        const isUpdatingSamePort = (!isHomeCardSave && selectedPortObj && selectedPortObj.name === inputName);
        const targetId = isHomeCardSave
            ? "home_unique_slot"
            : (isUpdatingSamePort ? selectedPortObj.id : `port_${Date.now()}`);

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
            ports.unshift(portPayload);
        } else if (isUpdatingSamePort) {
            const idx = ports.findIndex(p => p.id === targetId);
            if (idx >= 0) ports[idx] = portPayload;
        } else {
            ports.push(portPayload);
        }

        savePortsToStorage(ports);

        // 저장된 원본 카메라·축 구도를 불변 스냅샷으로 고정
        window._gcsImmutablePortCam = {
            portId: targetId,
            lon: portPayload.lon,
            lat: portPayload.lat,
            baseH: portPayload.roofBase,
            camH: portPayload.camHeight,
            camP: portPayload.camPitch,
            headingDeg: portPayload.heading_deg,
            cam_lon: portPayload.cam_lon,
            cam_lat: portPayload.cam_lat,
            cam_alt: portPayload.cam_alt,
            cam_heading_deg: portPayload.cam_heading_deg,
            cam_pitch_deg: portPayload.cam_pitch_deg
        };

        homeNode.portId = targetId;
        homeNode.portName = inputName;
        homeNode.isHomeCard = isHomeCardSave;
        homeNode.camHeight = camH;
        homeNode.camPitch = camP;
        homeNode.heading_deg = curHeading;
        homeNode.fixedCourseHeading = curHeading;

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

        if (ports.length === 0) {
            window._gcsImmutablePortCam = null;
        }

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


// document.addEventListener("DOMContentLoaded", () => {
//     const lineSelect = document.getElementById('drone-line-select');
//     if (lineSelect) {
//         lineSelect.addEventListener('change', function () {
//             if (this.value) {
//                 window.onSelectDroneLine(this.value);
//             }
//         });
//     }

//     // 상단 드론 그룹(세종드론 외) 변경 시 해당 그룹의 포트 목록을 서버 DB에서 즉시 불러오기
//     const groupSelect = document.getElementById('drone-group-select');
//     if (groupSelect) {
//         groupSelect.addEventListener('change', function () {
//             window.fetchAndApplyPortsFromServer(this.value);
//         });
//     }

//     // 초기 부팅 시 FastAPI 서버 DB에서 포트 목록 로드
//     window.fetchAndApplyPortsFromServer();
// });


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
        'GCS_TS1_EMERGENCY_PATH',
        'GCS_TS1_CROSSWIND_PATH',
        'GCS_STAGE5_SUNBEE_CUBE',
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

    window.getSelectedFacilityType = function () {
        const checked = document.querySelector('input[name="gcs_port_facility_type"]:checked');
        return checked ? checked.value : "DRONE"; // "PORT" | "DRONE" | "VTOL"
    };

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
        [
            ...ALL_CUSTOM_IDS,
            'GCS_TS1_EMERGENCY_PATH',
            'GCS_TS1_CROSSWIND_PATH',
            'GCS_STAGE5_SUNBEE_CUBE',
            'GCS_HOME_GROUND_DRONE_ARMS_1',
            'GCS_HOME_GROUND_DRONE_ARMS_2'
        ].forEach(id => {
            if (id === 'GCS_HOME_GROUND_DRONE_MODEL') return; // 드론 본체는 영구 보존
            const ent = viewer.entities.getById(id);
            if (ent) viewer.entities.remove(ent);
        });
    }

    function renderCustomHomeGroundMarkers() {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
        const viewer = ws3d.viewer;

        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");
        if (!homeNode) {
            clearCustomHomeGroundEntities(viewer);
            window._lastRenderedGroundLayoutKey = null;
            return;
        }

        const lon = parseFloat(homeNode.lon);
        const lat = parseFloat(homeNode.lat);
        if (isNaN(lon) || isNaN(lat)) return;

        let headingDeg = parseFloat(homeNode.fixedCourseHeading);
        if (isNaN(headingDeg)) headingDeg = parseFloat(homeNode.heading_deg) || 0;
        const headRad = Cesium.Math.toRadians(headingDeg);

        const modelCfg = window.GCS_DRONE_MODEL_CFG || { SKID_GROUND_OFFSET_M: 0.0, HUB_CENTER_OFFSET_M: 0.35 };
        let padSurfaceAlt = parseFloat(homeNode.roofBase);
        if (isNaN(padSurfaceAlt) || padSurfaceAlt <= 0) {
            padSurfaceAlt = (typeof modelCfg.LOCKED_PAD_GROUND_ALT === "number" && !isNaN(modelCfg.LOCKED_PAD_GROUND_ALT))
                ? modelCfg.LOCKED_PAD_GROUND_ALT
                : 0;
        }

        homeNode.roofBase = padSurfaceAlt;
        homeNode._lockedPadGroundAlt = padSurfaceAlt;
        modelCfg.LOCKED_PAD_GROUND_ALT = padSurfaceAlt;
        window.GCS_DRONE_MODEL_CFG = modelCfg;

        const skidGroundedAlt = padSurfaceAlt + (modelCfg.SKID_GROUND_OFFSET_M || 0.0);
        const visualHubAlt = skidGroundedAlt + (modelCfg.HUB_CENTER_OFFSET_M || 0.35);

        // 홈카드일 때는 H패드·드론 생략 & 비행장 간판 텍스트만 표시
        if (isHomeCardItem(homeNode)) {
            clearCustomHomeGroundEntities(viewer);
            window._lastRenderedGroundLayoutKey = null;
            ["GCS_HOME_GROUND_DRONE_MODEL", "GCS_MANUAL_DROP_LINE", "GCS_MANUAL_HEADING_LINE"].forEach(id => {
                const ent = viewer.entities.getById(id);
                if (ent) ent.show = false;
            });
            const titleText = String(homeNode.portName || homeNode.name || "세동 드론 비행장").trim();
            viewer.entities.add({
                id: 'GCS_HOME_GROUND_PORT_TITLE',
                position: Cesium.Cartesian3.fromDegrees(lon, lat, padSurfaceAlt + 1.5),
                label: {
                    text: titleText,
                    font: 'bold 24px "Malgun Gothic", sans-serif',
                    fillColor: Cesium.Color.YELLOW,
                    outlineColor: Cesium.Color.BLACK,
                    outlineWidth: 4,
                    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
            return;
        }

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

        const portDisplayName = String(homeNode.portName || homeNode.name || "#1라인").trim();
        const layoutKey = `${lon.toFixed(7)}_${lat.toFixed(7)}_${padSurfaceAlt.toFixed(2)}_${headingDeg.toFixed(2)}_${portDisplayName}`;
        const existingPad = viewer.entities.getById("GCS_HOME_GROUND_SQUARE_2X2");
        const needsRedrawLayout = (window._lastRenderedGroundLayoutKey !== layoutKey || !existingPad);

        if (needsRedrawLayout) {
            window._lastRenderedGroundLayoutKey = layoutKey;
            clearCustomHomeGroundEntities(viewer);

            const mPerDegLat = 111320.0;
            const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(lat));

            const toGroundCartesian = (fwdM, rightM) => {
                const dN = fwdM * Math.cos(headRad) - rightM * Math.sin(headRad);
                const dE = fwdM * Math.sin(headRad) + rightM * Math.cos(headRad);
                return Cesium.Cartesian3.fromDegrees(
                    lon + (dE / mPerDegLon),
                    lat + (dN / mPerDegLat),
                    padSurfaceAlt + 0.06
                );
            };

            // 1. 이착륙장(H) 정사각형 & 주황색 삼각형 & 'H (#N라인)' 라벨
            viewer.entities.add({
                id: 'GCS_HOME_GROUND_SQUARE_2X2',
                polyline: {
                    positions: [
                        toGroundCartesian(-1.5, -1.5), toGroundCartesian(1.5, -1.5),
                        toGroundCartesian(1.5, 1.5), toGroundCartesian(-1.5, 1.5), toGroundCartesian(-1.5, -1.5)
                    ],
                    width: 3.0, clampToGround: false, material: Cesium.Color.YELLOW, disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });

            viewer.entities.add({
                id: 'GCS_HOME_GROUND_TRIANGLE',
                polyline: {
                    positions: [toGroundCartesian(0.85, 0.0), toGroundCartesian(-0.65, -0.65), toGroundCartesian(-0.65, 0.65), toGroundCartesian(0.85, 0.0)],
                    width: 2.5, clampToGround: false, material: Cesium.Color.ORANGE, disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });

            viewer.entities.add({
                id: 'GCS_HOME_GROUND_PORT_TITLE',
                position: toGroundCartesian(-2.2, 0.0),
                label: {
                    text: `H (${portDisplayName})`,
                    font: 'bold 18px "Malgun Gothic", sans-serif',
                    fillColor: Cesium.Color.YELLOW,
                    outlineColor: Cesium.Color.BLACK,
                    outlineWidth: 3,
                    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                    pixelOffset: new Cesium.Cartesian2(0, 12),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });

            // 호버링 접근 경로 (H <-> A 정면 7.5m) 흰색 파선
            const mLatHA = 111320.0;
            const mLonHA = 111320.0 * Math.cos(Cesium.Math.toRadians(lat));
            const aLon = lon + (7.5 * Math.sin(headRad)) / mLonHA;
            const aLat = lat + (7.5 * Math.cos(headRad)) / mLatHA;

            viewer.entities.add({
                polyline: {
                    positions: [
                        Cesium.Cartesian3.fromDegrees(lon, lat, padSurfaceAlt + 0.05),
                        Cesium.Cartesian3.fromDegrees(aLon, aLat, padSurfaceAlt + 0.05)
                    ],
                    width: 2.5,
                    material: new Cesium.PolylineDashMaterialProperty({
                        color: Cesium.Color.WHITE.withAlpha(0.85),
                        dashLength: 10.0
                    }),
                    clampToGround: true
                }
            });

            // ▼▼▼ [정확한 삽입 위치] 바로 여기에 붙여넣으세요! ▼▼▼
            const facilityType = (homeNode && homeNode.facilityType) ? homeNode.facilityType : window.getSelectedFacilityType();

            // 1) '포트(PORT)' 선택 시: 위에서 그린 H 포트 박스만 표시하고 코스 작도 중단
            if (facilityType === "PORT") {
                return;
            }

            // 2) 'VTOL' 선택 시: VTOL 전용 수직이착륙 헬리패드(반경 5m) + 80m 천이(Transition) 유도선 작도
            if (facilityType === "VTOL") {
                const vtolCircle = [];
                for (let deg = 0; deg <= 360; deg += 6) {
                    const rad = Cesium.Math.toRadians(deg);
                    vtolCircle.push(toGroundCartesian(5.0 * Math.cos(rad), 5.0 * Math.sin(rad)));
                }
                viewer.entities.add({
                    id: 'GCS_TS1_CIRCLE_R75',
                    polyline: {
                        positions: vtolCircle,
                        width: 3.0, clampToGround: false, material: Cesium.Color.CYAN,
                        disableDepthTestDistance: Number.POSITIVE_INFINITY
                    }
                });
                viewer.entities.add({
                    id: 'GCS_TS1_VERTICAL_AXIS',
                    polyline: {
                        positions: [toGroundCartesian(5.0, 0), toGroundCartesian(80.0, 0)],
                        width: 2.5, clampToGround: false,
                        material: new Cesium.PolylineDashMaterialProperty({ color: Cesium.Color.WHITE, dashLength: 12.0 }),
                        disableDepthTestDistance: Number.POSITIVE_INFINITY
                    }
                });
                viewer.entities.add({
                    id: 'GCS_TS1_HORIZONTAL_AXIS',
                    polyline: {
                        positions: [toGroundCartesian(40.0, -6.0), toGroundCartesian(40.0, 6.0)],
                        width: 2.5, clampToGround: false, material: Cesium.Color.YELLOW,
                        disableDepthTestDistance: Number.POSITIVE_INFINITY
                    }
                });
                viewer.entities.add({
                    id: 'GCS_TS1_POINT_A',
                    position: toGroundCartesian(40.0, 0),
                    point: { pixelSize: 9, color: Cesium.Color.YELLOW, outlineColor: Cesium.Color.BLACK, outlineWidth: 1.5, disableDepthTestDistance: Number.POSITIVE_INFINITY },
                    label: { text: "천이점(40m)", font: 'bold 12px "Malgun Gothic", sans-serif', fillColor: Cesium.Color.YELLOW, outlineColor: Cesium.Color.BLACK, outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new Cesium.Cartesian2(0, -16), disableDepthTestDistance: Number.POSITIVE_INFINITY }
                });
                viewer.entities.add({
                    id: 'GCS_TS1_POINT_E',
                    position: toGroundCartesian(80.0, 0),
                    point: { pixelSize: 9, color: Cesium.Color.CYAN, outlineColor: Cesium.Color.BLACK, outlineWidth: 1.5, disableDepthTestDistance: Number.POSITIVE_INFINITY },
                    label: { text: "순항진입(80m)", font: 'bold 12px "Malgun Gothic", sans-serif', fillColor: Cesium.Color.CYAN, outlineColor: Cesium.Color.BLACK, outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new Cesium.Cartesian2(0, -16), disableDepthTestDistance: Number.POSITIVE_INFINITY }
                });

            } else {
                // ▲▲▲ 여기까지 붙여넣기 (이후 'DRONE' 선택 시 아래 2번 코드가 그대로 이어집니다) ▲▲▲

                // 2. 좌측 비상착륙장(F)
                viewer.entities.add({
                    id: 'GCS_TS1_BOX_F_LEFT',
                    polyline: {
                        positions: [
                            toGroundCartesian(-1.5, -9.0), toGroundCartesian(1.5, -9.0),
                            toGroundCartesian(1.5, -6.0), toGroundCartesian(-1.5, -6.0), toGroundCartesian(-1.5, -9.0)
                        ],
                        width: 2.5, clampToGround: false, material: Cesium.Color.ORANGERED, disableDepthTestDistance: Number.POSITIVE_INFINITY
                    }
                });

                // 3. 전진 40m 직·후진 축 & 좌우 기준선 & 비상착륙(H-F) & 측풍(H-D) 파선 (모두 흰색 통일)
                const whiteDashMat = new Cesium.PolylineDashMaterialProperty({
                    color: Cesium.Color.WHITE.withAlpha(0.85),
                    dashLength: 10.0
                });

                viewer.entities.add({
                    id: 'GCS_TS1_VERTICAL_AXIS',
                    polyline: {
                        positions: [toGroundCartesian(7.5, 0), toGroundCartesian(47.5, 0)],
                        width: 2.2, clampToGround: false, material: whiteDashMat,
                        disableDepthTestDistance: Number.POSITIVE_INFINITY
                    }
                });

                viewer.entities.add({
                    id: 'GCS_TS1_HORIZONTAL_AXIS',
                    polyline: {
                        positions: [toGroundCartesian(7.5, -7.5), toGroundCartesian(7.5, 7.5)],
                        width: 2.2, clampToGround: false, material: whiteDashMat,
                        disableDepthTestDistance: Number.POSITIVE_INFINITY
                    }
                });

                viewer.entities.add({
                    id: 'GCS_TS1_EMERGENCY_PATH',
                    polyline: {
                        positions: [toGroundCartesian(0, 0), toGroundCartesian(0, -7.5)],
                        width: 2.2, clampToGround: false, material: whiteDashMat,
                        disableDepthTestDistance: Number.POSITIVE_INFINITY
                    }
                });

                viewer.entities.add({
                    id: 'GCS_TS1_CROSSWIND_PATH',
                    polyline: {
                        positions: [toGroundCartesian(0, 0), toGroundCartesian(7.5, 7.5)],
                        width: 2.2, clampToGround: false, material: whiteDashMat,
                        disableDepthTestDistance: Number.POSITIVE_INFINITY
                    }
                });

                // 4-2. 삼각비행 정점 A 상공(기준고도 + 7.5m)을 드론이 타고 넘어가도록 큐빅 중심은 기준고도 + 6.5m 배치
                const flightCfg = window._gcsClass1FlightConfig || { stdAltOffset: 4.0 };
                const stdOffset = parseFloat(flightCfg.stdAltOffset) || 4.0;
                const cubeAlt = padSurfaceAlt + stdOffset + 6.5;
                const dN_A = 7.5 * Math.cos(headRad);
                const dE_A = 7.5 * Math.sin(headRad);
                const cubePos = Cesium.Cartesian3.fromDegrees(
                    lon + (dE_A / mPerDegLon),
                    lat + (dN_A / mPerDegLat),
                    cubeAlt
                );

                // 큐브 면에 SUNBEE 텍스트가 선명하게 새겨진 캔버스 텍스처 생성
                if (!window._sunbeeCubeCanvasTex) {
                    const cvs = document.createElement("canvas");
                    cvs.width = 512;
                    cvs.height = 512;
                    const ctx = cvs.getContext("2d");

                    ctx.fillStyle = "rgba(8, 47, 73, 0.78)";
                    ctx.fillRect(0, 0, 512, 512);

                    ctx.strokeStyle = "#38bdf8";
                    ctx.lineWidth = 18;
                    ctx.strokeRect(12, 12, 488, 488);

                    ctx.fillStyle = "#ffffff";
                    ctx.font = "900 104px 'Malgun Gothic', Arial, sans-serif";
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.shadowColor = "rgba(0, 0, 0, 0.9)";
                    ctx.shadowBlur = 10;
                    ctx.fillText("SUNBEE", 256, 262);
                    window._sunbeeCubeCanvasTex = cvs;
                }

                if (viewer.clock) viewer.clock.shouldAnimate = true;

                // 큐브 3축 랜덤 회전 상태 초기화 (Heading, Pitch, Roll 각각 불규칙한 각속도로 전환)
                const cubeSpinState = {
                    h: headRad,
                    p: Cesium.Math.toRadians(18),
                    r: Cesium.Math.toRadians(12),
                    vh: 0.9,
                    vp: 0.6,
                    vr: -0.7,
                    lastMs: performance.now(),
                    nextChangeMs: performance.now() + 1800
                };

                viewer.entities.add({
                    id: 'GCS_STAGE5_SUNBEE_CUBE',
                    position: cubePos,
                    orientation: new Cesium.CallbackProperty(function () {
                        const now = performance.now();
                        const dt = Math.min(0.1, (now - cubeSpinState.lastMs) / 1000.0);
                        cubeSpinState.lastMs = now;

                        // 1.5~3.5초마다 3축 회전 방향과 속도를 무작위로 재설정
                        if (now >= cubeSpinState.nextChangeMs) {
                            cubeSpinState.vh = (Math.random() * 2.4 - 1.2); // -1.2 ~ +1.2 rad/s
                            cubeSpinState.vp = (Math.random() * 2.0 - 1.0); // -1.0 ~ +1.0 rad/s
                            cubeSpinState.vr = (Math.random() * 2.0 - 1.0); // -1.0 ~ +1.0 rad/s
                            cubeSpinState.nextChangeMs = now + (1500 + Math.random() * 2000);
                        }

                        cubeSpinState.h = (cubeSpinState.h + cubeSpinState.vh * dt) % (Math.PI * 2);
                        cubeSpinState.p = (cubeSpinState.p + cubeSpinState.vp * dt) % (Math.PI * 2);
                        cubeSpinState.r = (cubeSpinState.r + cubeSpinState.vr * dt) % (Math.PI * 2);

                        return Cesium.Transforms.headingPitchRollQuaternion(
                            cubePos,
                            new Cesium.HeadingPitchRoll(cubeSpinState.h, cubeSpinState.p, cubeSpinState.r)
                        );
                    }, false),
                    box: {
                        dimensions: new Cesium.Cartesian3(1.6, 1.6, 1.6),
                        material: new Cesium.ImageMaterialProperty({
                            image: window._sunbeeCubeCanvasTex,
                            transparent: true
                        }),
                        outline: true,
                        outlineColor: Cesium.Color.AQUA,
                        outlineWidth: 2.0,
                        disableDepthTestDistance: Number.POSITIVE_INFINITY
                    }
                });

                // 4. 반경 7.5m 원주비행 원 (원래 하얀색 점선)
                const circlePts = [];
                for (let deg = 0; deg <= 360; deg += 6) {
                    const rad = Cesium.Math.toRadians(deg);
                    circlePts.push(toGroundCartesian(7.5 + 7.5 * Math.cos(rad), 7.5 * Math.sin(rad)));
                }
                viewer.entities.add({
                    id: 'GCS_TS1_CIRCLE_R75',
                    polyline: {
                        positions: circlePts,
                        width: 2.5, clampToGround: false,
                        material: new Cesium.PolylineDashMaterialProperty({ color: Cesium.Color.WHITE.withAlpha(0.85), dashLength: 8.0 }),
                        disableDepthTestDistance: Number.POSITIVE_INFINITY
                    }
                });

                // 5. A ~ E (40m) 원래 색상 마커 및 라벨
                const coursePts = [
                    { id: 'GCS_TS1_POINT_A', fwd: 7.5, right: 0, text: 'A', fill: Cesium.Color.CYAN, outline: Cesium.Color.BLACK, labelColor: Cesium.Color.YELLOW, offset: new Cesium.Cartesian2(-14, 0) },
                    { id: 'GCS_TS1_POINT_B', fwd: 7.5, right: -7.5, text: 'B', fill: Cesium.Color.BLACK, outline: Cesium.Color.WHITE, labelColor: Cesium.Color.WHITE, offset: new Cesium.Cartesian2(-14, 6) },
                    { id: 'GCS_TS1_POINT_C', fwd: 15.0, right: 0, text: 'C', fill: Cesium.Color.ORANGERED, outline: Cesium.Color.WHITE, labelColor: Cesium.Color.ORANGERED, offset: new Cesium.Cartesian2(-14, -6) },
                    { id: 'GCS_TS1_POINT_D', fwd: 7.5, right: 7.5, text: 'D', fill: Cesium.Color.BLACK, outline: Cesium.Color.WHITE, labelColor: Cesium.Color.WHITE, offset: new Cesium.Cartesian2(14, 6) },
                    { id: 'GCS_TS1_POINT_E', fwd: 47.5, right: 0, text: 'E (40m)', fill: Cesium.Color.ORANGERED, outline: Cesium.Color.WHITE, labelColor: Cesium.Color.ORANGERED, offset: new Cesium.Cartesian2(0, -16) }
                ];
                coursePts.forEach(pt => {
                    viewer.entities.add({
                        id: pt.id,
                        position: toGroundCartesian(pt.fwd, pt.right),
                        point: {
                            pixelSize: 10, color: pt.fill, outlineColor: pt.outline, outlineWidth: 2.0,
                            disableDepthTestDistance: Number.POSITIVE_INFINITY
                        },
                        label: {
                            text: pt.text,
                            font: 'bold 13px "Malgun Gothic", sans-serif',
                            fillColor: pt.labelColor, outlineColor: Cesium.Color.BLACK, outlineWidth: 2.5,
                            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                            pixelOffset: pt.offset,
                            disableDepthTestDistance: Number.POSITIVE_INFINITY
                        }
                    });
                });
            }
        }

        if (viewer.clock) {
            viewer.clock.shouldAnimate = true;
        }

        const actualRelAlt = Math.max(0, skidGroundedAlt - padSurfaceAlt).toFixed(1);
        const actualSeaAlt = skidGroundedAlt.toFixed(1);
        const statusWord = (Number(actualRelAlt) <= 0.1) ? "착륙" : "대기";

        // 6. 드론 3D 기체 모델 및 상태 라벨 ('수동' 글자 제거)
        let groundDroneEnt = viewer.entities.getById('GCS_HOME_GROUND_DRONE_MODEL');
        if (!groundDroneEnt) {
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
                    scale: Number(((modelCfg.BASE_SCALE || 0.24) * (window._gcsDroneSizeMultiplier || 1.0)).toFixed(3)),
                    minimumPixelSize: Math.round((modelCfg.BASE_MIN_PIXEL_SIZE || 57) * (window._gcsDroneSizeMultiplier || 1.0)),
                    maximumScale: Math.round((modelCfg.BASE_MAX_SCALE || 72) * (window._gcsDroneSizeMultiplier || 1.0)),
                    heightReference: Cesium.HeightReference.NONE,
                    runAnimations: true,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                },
                label: {
                    text: `🕹 비행 대기(${actualRelAlt}, ${actualSeaAlt}) ${statusWord}`,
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
            groundDroneEnt.show = true;
            if (groundDroneEnt.model) {
                groundDroneEnt.model.show = true;
                groundDroneEnt.model.disableDepthTestDistance = Number.POSITIVE_INFINITY;
            }
            if (!isFlyingNow && groundDroneEnt.label) {
                groundDroneEnt.label.show = true;
                groundDroneEnt.label.text = `🕹️ 비행 대기(${actualRelAlt}, ${actualSeaAlt}) ${statusWord}`;
                groundDroneEnt.label.fillColor = Cesium.Color.LIGHTGREEN;
            }
        }

        // 7. 드론 바닥 지상 투영 점 + 기수 방향 노란 화살표 (단일 실시간 CallbackProperty로 드론과 100% 영구 결합)
        const getUnifiedDronePoseForGuides = () => {
            if (window._gcsManualPoseRef && window._gcsManualPoseRef.active) {
                return {
                    lon: window._gcsManualPoseRef.lon,
                    lat: window._gcsManualPoseRef.lat,
                    alt: window._gcsManualPoseRef.alt,
                    headRad: window._gcsManualPoseRef.heading || 0
                };
            }
            if (window._gcsSingleDronePose) {
                return {
                    lon: window._gcsSingleDronePose.lon,
                    lat: window._gcsSingleDronePose.lat,
                    alt: window._gcsSingleDronePose.alt,
                    headRad: Cesium.Math.toRadians(window._gcsSingleDronePose.headingDeg || 0)
                };
            }
            return { lon: lon, lat: lat, alt: skidGroundedAlt, headRad: headRad };
        };

        const existingDropEnt = viewer.entities.getById("GCS_MANUAL_DROP_LINE");
        if (existingDropEnt && existingDropEnt.polyline) {
            viewer.entities.remove(existingDropEnt);
        }
        let groundDotEnt = viewer.entities.getById("GCS_MANUAL_DROP_LINE");
        if (!groundDotEnt) {
            viewer.entities.add({
                id: "GCS_MANUAL_DROP_LINE",
                position: new Cesium.CallbackProperty(function () {
                    const p = getUnifiedDronePoseForGuides();
                    return Cesium.Cartesian3.fromDegrees(p.lon, p.lat, padSurfaceAlt + 0.08);
                }, false),
                point: {
                    pixelSize: 16,
                    color: Cesium.Color.DEEPSKYBLUE.withAlpha(0.95),
                    outlineColor: Cesium.Color.WHITE,
                    outlineWidth: 2.5,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
        } else {
            groundDotEnt.show = true;
        }

        const existingHeadingLine = viewer.entities.getById("GCS_MANUAL_HEADING_LINE");
        if (!existingHeadingLine) {
            viewer.entities.add({
                id: "GCS_MANUAL_HEADING_LINE",
                polyline: {
                    positions: new Cesium.CallbackProperty(function () {
                        const p = getUnifiedDronePoseForGuides();
                        const hubZ = p.alt + (modelCfg.HUB_CENTER_OFFSET_M || 0.35);
                        const mLat = 111320.0;
                        const mLon = 111320.0 * Math.cos(Cesium.Math.toRadians(p.lat));
                        const tLon = p.lon + (6.0 * Math.sin(p.headRad)) / mLon;
                        const tLat = p.lat + (6.0 * Math.cos(p.headRad)) / mLat;
                        return [
                            Cesium.Cartesian3.fromDegrees(p.lon, p.lat, hubZ),
                            Cesium.Cartesian3.fromDegrees(tLon, tLat, hubZ)
                        ];
                    }, false),
                    width: 9.0,
                    material: new Cesium.PolylineArrowMaterialProperty(Cesium.Color.YELLOW),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
        } else {
            existingHeadingLine.show = true;
        }

    }


    const origRebuild = window.rebuildGcsPipelineAndLabels;
    window.rebuildGcsPipelineAndLabels = function () {
        // [근본 차단] 자율비행 또는 수동비행 진행 중에는 비동기 타이머에 의한 배치도 재빌드·가이드라인 덮어쓰기 방지
        // if (window._isClass1AutoFlightActive || window._isManualFlightActive) return;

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
            const entId = String(ent.id || "");
            if (beforeIds.has(ent.id) || protectedIds.has(entId) || entId.startsWith("GCS_TS1_") || entId.startsWith("GCS_HOME_GROUND_")) return;
            const idStr = entId.toLowerCase();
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

    function clearGroundPreview() {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
        const viewer = ws3d.viewer;
        [
            "GCS_AIM_PREVIEW_RING",
            "GCS_AIM_PREVIEW_TRI",
            "GCS_AIM_PREVIEW_PAD_F",
            "GCS_AIM_PREVIEW_AXIS",
            "GCS_AIM_PREVIEW_CROSS",
            "GCS_AIM_PREVIEW_CIRCLE"
        ].forEach(id => {
            const ent = viewer.entities.getById(id);
            if (ent) viewer.entities.remove(ent);
        });
    }

    function pickPureGroundCartographic(px, py) {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return null;
        const viewer = ws3d.viewer;
        const winPos = new Cesium.Cartesian2(px, py);
        const ray = viewer.camera.getPickRay(winPos);
        if (!ray) return null;
        const cartesian = viewer.scene.globe.pick(ray, viewer.scene);
        if (!cartesian) return null;
        return Cesium.Cartographic.fromCartesian(cartesian);
    }

    // function computeScreenVerticalLineHeadingDeg(px, py, centerCarto) {
    //     if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return 0;
    //     const viewer = ws3d.viewer;
    //     const c1 = centerCarto || pickPureGroundCartographic(px, py);
    //     const c2 = pickPureGroundCartographic(px, Math.max(10, py - 80));
    //     if (!c1 || !c2) {
    //         return ((Math.round(Cesium.Math.toDegrees(viewer.camera.heading)) % 360) + 360) % 360;
    //     }
    //     const dLon = c2.longitude - c1.longitude;
    //     const y = Math.sin(dLon) * Math.cos(c2.latitude);
    //     const x = Math.cos(c1.latitude) * Math.sin(c2.latitude) -
    //         Math.sin(c1.latitude) * Math.cos(c2.latitude) * Math.cos(dLon);
    //     const brng = Cesium.Math.toDegrees(Math.atan2(y, x));
    //     return ((Math.round(brng) % 360) + 360) % 360;
    // }


    // function updateGroundPreviewCourse(lon, lat, headingDeg) {
    //     if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
    //     const viewer = ws3d.viewer;

    //     const carto = Cesium.Cartographic.fromDegrees(lon, lat);
    //     let alt = viewer.scene.globe.getHeight(carto);
    //     if (typeof alt !== "number" || isNaN(alt)) alt = 0;
    //     if (viewer.scene.sampleHeightSupported) {
    //         const sh = viewer.scene.sampleHeight(carto);
    //         if (typeof sh === "number" && !isNaN(sh) && sh > alt) alt = sh;
    //     }
    //     const previewAlt = alt + 0.25;

    //     const headRad = Cesium.Math.toRadians(headingDeg || 0);
    //     const mPerDegLat = 111320.0;
    //     const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(lat));

    //     const toPt = (fwdM, rightM) => {
    //         const dN = fwdM * Math.cos(headRad) - rightM * Math.sin(headRad);
    //         const dE = fwdM * Math.sin(headRad) + rightM * Math.cos(headRad);
    //         return Cesium.Cartesian3.fromDegrees(lon + (dE / mPerDegLon), lat + (dN / mPerDegLat), previewAlt);
    //     };

    //     const setPreviewLine = (id, positions, width, material) => {
    //         let ent = viewer.entities.getById(id);
    //         if (!ent) {
    //             viewer.entities.add({
    //                 id: id,
    //                 polyline: {
    //                     positions: positions,
    //                     width: width,
    //                     material: material,
    //                     disableDepthTestDistance: Number.POSITIVE_INFINITY
    //                 }
    //             });
    //         } else {
    //             ent.polyline.positions = positions;
    //         }
    //     };

    //     setPreviewLine("GCS_AIM_PREVIEW_RING", [
    //         toPt(-1.5, -1.5), toPt(1.5, -1.5), toPt(1.5, 1.5), toPt(-1.5, 1.5), toPt(-1.5, -1.5)
    //     ], 3.5, Cesium.Color.AQUA);

    //     setPreviewLine("GCS_AIM_PREVIEW_TRI", [
    //         toPt(0.85, 0), toPt(-0.65, -0.65), toPt(-0.65, 0.65), toPt(0.85, 0)
    //     ], 3.0, Cesium.Color.ORANGE);

    //     if (pendingMode !== "HOMECARD") {
    //         setPreviewLine("GCS_AIM_PREVIEW_PAD_F", [
    //             toPt(-1.5, -9.0), toPt(1.5, -9.0), toPt(1.5, -6.0), toPt(-1.5, -6.0), toPt(-1.5, -9.0)
    //         ], 2.5, Cesium.Color.ORANGERED);

    //         setPreviewLine("GCS_AIM_PREVIEW_AXIS", [toPt(7.5, 0), toPt(47.5, 0)], 2.5, Cesium.Color.WHITE);
    //         setPreviewLine("GCS_AIM_PREVIEW_CROSS", [toPt(7.5, -7.5), toPt(7.5, 7.5)], 2.0, Cesium.Color.CYAN);

    //         const circlePts = [];
    //         for (let deg = 0; deg <= 360; deg += 12) {
    //             const rad = Cesium.Math.toRadians(deg);
    //             circlePts.push(toPt(7.5 + 7.5 * Math.cos(rad), 7.5 * Math.sin(rad)));
    //         }
    //         setPreviewLine("GCS_AIM_PREVIEW_CIRCLE", circlePts, 2.5, Cesium.Color.WHITE);
    //     }

    //     viewer.scene.requestRender();
    // }


    function computeScreenVerticalLineHeadingDeg(px, py, centerCarto) {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return 0;
        const viewer = ws3d.viewer;
        const c1 = centerCarto || pickPureGroundCartographic(px, py);
        // 화면 세로선 바로 위(28px 위) 지면을 피킹해 원근 왜곡 없이 수직선 방위각 산출
        const c2 = pickPureGroundCartographic(px, Math.max(10, py - 28));
        if (!c1 || !c2) {
            return ((Cesium.Math.toDegrees(viewer.camera.heading) % 360) + 360) % 360;
        }
        const dLon = c2.longitude - c1.longitude;
        const y = Math.sin(dLon) * Math.cos(c2.latitude);
        const x = Math.cos(c1.latitude) * Math.sin(c2.latitude) -
            Math.sin(c1.latitude) * Math.cos(c2.latitude) * Math.cos(dLon);
        const brng = Cesium.Math.toDegrees(Math.atan2(y, x));
        return ((Number(brng.toFixed(3)) % 360) + 360) % 360;
    }

    function updateGroundPreviewCourse(lon, lat, headingDeg) {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
        const viewer = ws3d.viewer;

        // 확정 배치(renderCustomHomeGroundMarkers)와 100% 동일한 지면 표고(+0.06m) 사용
        const carto = Cesium.Cartographic.fromDegrees(lon, lat);
        let alt = viewer.scene.globe.getHeight(carto);
        if (typeof alt !== "number" || isNaN(alt)) alt = 0;
        const previewAlt = alt + 0.06;

        const headRad = Cesium.Math.toRadians(headingDeg || 0);
        const mPerDegLat = 111320.0;
        const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(lat));

        const toPt = (fwdM, rightM) => {
            const dN = fwdM * Math.cos(headRad) - rightM * Math.sin(headRad);
            const dE = fwdM * Math.sin(headRad) + rightM * Math.cos(headRad);
            return Cesium.Cartesian3.fromDegrees(lon + (dE / mPerDegLon), lat + (dN / mPerDegLat), previewAlt);
        };

        const setPreviewLine = (id, positions, width, material) => {
            let ent = viewer.entities.getById(id);
            if (!ent) {
                viewer.entities.add({
                    id: id,
                    polyline: {
                        positions: positions,
                        width: width,
                        material: material,
                        arcType: Cesium.ArcType.NONE,
                        disableDepthTestDistance: Number.POSITIVE_INFINITY
                    }
                });
            } else {
                ent.polyline.positions = positions;
            }
        };

        setPreviewLine("GCS_AIM_PREVIEW_RING", [
            toPt(-1.5, -1.5), toPt(1.5, -1.5), toPt(1.5, 1.5), toPt(-1.5, 1.5), toPt(-1.5, -1.5)
        ], 3.0, Cesium.Color.YELLOW);

        setPreviewLine("GCS_AIM_PREVIEW_TRI", [
            toPt(0.85, 0), toPt(-0.65, -0.65), toPt(-0.65, 0.65), toPt(0.85, 0)
        ], 2.5, Cesium.Color.ORANGE);

        if (pendingMode !== "HOMECARD") {
            setPreviewLine("GCS_AIM_PREVIEW_PAD_F", [
                toPt(-1.5, -9.0), toPt(1.5, -9.0), toPt(1.5, -6.0), toPt(-1.5, -6.0), toPt(-1.5, -9.0)
            ], 2.5, Cesium.Color.ORANGERED);

            setPreviewLine("GCS_AIM_PREVIEW_AXIS", [toPt(7.5, 0), toPt(47.5, 0)], 2.5, Cesium.Color.WHITE);
            setPreviewLine("GCS_AIM_PREVIEW_CROSS", [toPt(7.5, -7.5), toPt(7.5, 7.5)], 2.0, Cesium.Color.CYAN);

            const circlePts = [];
            for (let deg = 0; deg <= 360; deg += 6) {
                const rad = Cesium.Math.toRadians(deg);
                circlePts.push(toPt(7.5 + 7.5 * Math.cos(rad), 7.5 * Math.sin(rad)));
            }
            setPreviewLine("GCS_AIM_PREVIEW_CIRCLE", circlePts, 2.5, Cesium.Color.WHITE);
        }

        viewer.scene.requestRender();
    }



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

        // 새 포트/홈카드 조준 시작 시 기존 포트 시설배치도 및 드론 즉시 숨김(겹침 방지)
        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.entities) {
            const viewer = ws3d.viewer;
            window._lastRenderedGroundLayoutKey = null;
            [
                "GCS_HOME_GROUND_SQUARE_2X2",
                "GCS_HOME_GROUND_TRIANGLE",
                "GCS_HOME_GROUND_PORT_TITLE",
                "GCS_HOME_GROUND_DRONE_MODEL",
                "GCS_MANUAL_DROP_LINE",
                "GCS_MANUAL_HEADING_LINE",
                "GCS_TS1_BOX_F_LEFT",
                "GCS_TS1_VERTICAL_AXIS",
                "GCS_TS1_HORIZONTAL_AXIS",
                "GCS_TS1_CIRCLE_R75",
                "GCS_TS1_POINT_A",
                "GCS_TS1_POINT_B",
                "GCS_TS1_POINT_C",
                "GCS_TS1_POINT_D",
                "GCS_TS1_POINT_E"
            ].forEach(id => {
                const ent = viewer.entities.getById(id);
                if (ent) viewer.entities.remove(ent);
            });
            viewer.scene.requestRender();
        }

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
            if (typeof window.rebuildGcsPipelineAndLabels === "function") {
                window.rebuildGcsPipelineAndLabels();
            }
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
        const finalHeading = aimedHeadingDeg;
        const modeSnap = pendingMode;
        stopCrosshairAiming();
        if (!centerCarto) return;

        const pickedLon = Cesium.Math.toDegrees(centerCarto.longitude);
        const pickedLat = Cesium.Math.toDegrees(centerCarto.latitude);

        // 원래 [Part 2] hookPortCommand가 사용하는 방식 그대로 전달!
        window._pendingHomeCardMode = modeSnap;
        if (typeof window.triggerGcsCommand === "function") {
            window.triggerGcsCommand(pickedLon, pickedLat, "home");
        }

        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
        const homeNode = list.find(n => n && n.id === "Home");
        if (homeNode) {
            homeNode.heading_deg = Number(finalHeading.toFixed(2));
            homeNode.heading_rad = Cesium.Math.toRadians(finalHeading);
            homeNode.heading_H = homeNode.heading_rad;
            homeNode.fixedCourseHeading = finalHeading;
            if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
            if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
        }
    }, true);
})();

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
            id: `WP_${idx + 1}`,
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

    // if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
    // if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
    // if (lockedCamDest && lockedCamOri && typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
    //     const viewer = ws3d.viewer;
    //     if (viewer.camera._currentFlight) viewer.camera.cancelFlight();
    //     viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    //     viewer.camera.setView({ destination: lockedCamDest, orientation: lockedCamOri });
    //     viewer.scene.requestRender();
    // }

    // if (typeof window.renderStage3DGuideLine === "function") {
    //     window.renderStage3DGuideLine("STAGE_1");
    // }

    // 1) UI 카드 및 3D 바닥 배치도를 동기적으로 먼저 확정
    if (typeof window.renderWaypointCards === "function") {
        window.renderWaypointCards();
    }
    if (typeof window.rebuildGcsPipelineAndLabels === "function") {
        window.rebuildGcsPipelineAndLabels();
    }

    // 2) 수동비행 대기 상태가 아닐 때만 1단계(이륙) 가이드라인과 쥐색 게이트링을 즉시 선(先) 출력
    if (!window._isManualFlightActive && typeof window.renderStage3DGuideLine === "function") {
        window.renderStage3DGuideLine("STAGE_1");
    }

    if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.scene) {
        ws3d.viewer.scene.requestRender();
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
                            // 바닥 지상 투영 점 갱신
                            const dropEnt = viewer.entities.getById("GCS_MANUAL_DROP_LINE");
                            if (dropEnt) {
                                dropEnt.show = true;
                                dropEnt.position = Cesium.Cartesian3.fromDegrees(dLon, dLat, baseGroundH + 0.08);
                            }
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


// =========================================================================
// [Part 7] 2단계: 단일 드론 전환 · 실기 지오펜스 이탈 감지 · 40단계 순차 가이드 · 채점 DB 저장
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

    // 1) 수동비행 이륙 시 평가 세션 & 지오펜스 감시 · 40단계 순차 가이드라인 시작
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

        manual40Steps = buildManual40StepCourse(
            evalSession.baseLon,
            evalSession.baseLat,
            evalSession.groundH,
            evalSession.headingDeg
        );
        currentManualStepIdx = 2; // 시동 ON 직후 첫 목표: 2번(H 수직 이륙)
        renderManualCurrentStepGuide(currentManualStepIdx);
        syncManualModeToPlaybackBar({ fwd: 0, right: 0 }, 0, true);

        showPortToast(`🛫 [${evalSession.portName}] 수동비행 실기평가 및 40단계 가이드라인을 시작합니다.`);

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
        syncManualModeToPlaybackBar(local, relAlt, true);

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
            { code: "B", fwd: 7.5, right: -7.5, name: "B(9시콘)" },
            { code: "C", fwd: 15.0, right: 0.0, name: "C(12시)" },
            { code: "D", fwd: 7.5, right: 7.5, name: "D(3시콘)" },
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

        // [수정] 3D 가이드라인 이탈 판정 (수직 이착륙 구간 t=0 고도 오판정 해결)
        const segs = window._gcsActiveGuideSegments;
        if (Array.isArray(segs) && segs.length > 0 && relAlt >= 1.2 && !evalSession.isCurrentlyBreached) {
            let minDist3D = Infinity;
            let minHorizErr = Infinity;
            let minAltErr = Infinity;
            const mLat = 111320.0;
            const mLon = 111320.0 * Math.cos(Cesium.Math.toRadians(pose.lat));
            const hubOffset = (window.GCS_DRONE_MODEL_CFG && typeof window.GCS_DRONE_MODEL_CFG.HUB_CENTER_OFFSET_M === "number")
                ? window.GCS_DRONE_MODEL_CFG.HUB_CENTER_OFFSET_M
                : 0.35;
            const droneHubAlt = pose.alt + hubOffset;

            segs.forEach(seg => {
                const cA = Cesium.Cartographic.fromCartesian(seg.a);
                const cB = Cesium.Cartographic.fromCartesian(seg.b);
                const ax = (Cesium.Math.toDegrees(cA.longitude) - pose.lon) * mLon;
                const ay = (Cesium.Math.toDegrees(cA.latitude) - pose.lat) * mLat;
                const az = cA.height - droneHubAlt;

                const bx = (Cesium.Math.toDegrees(cB.longitude) - pose.lon) * mLon;
                const by = (Cesium.Math.toDegrees(cB.latitude) - pose.lat) * mLat;
                const bz = cB.height - droneHubAlt;

                // 수직 고도(abz)까지 포함한 3D 선분 최단거리 투영
                const abx = bx - ax, aby = by - ay, abz = bz - az;
                const lenSq3D = abx * abx + aby * aby + abz * abz;
                const t = lenSq3D > 1e-6
                    ? Math.max(0, Math.min(1, -(ax * abx + ay * aby + az * abz) / lenSq3D))
                    : 0;

                const hDist = Math.hypot(ax + t * abx, ay + t * aby);
                const aDiff = Math.abs(az + t * abz);
                const d3D = Math.hypot(hDist, aDiff);

                if (d3D < minDist3D) {
                    minDist3D = d3D;
                    minHorizErr = hDist;
                    minAltErr = aDiff;
                }
            });

            // [기체점검 높이] 체크 시 이륙~호버링 진입 전(window._flInspectSuppressPenalty)에는 3.0~5.0m 구간 무감점·무경고
            const isInspectGrace = Boolean(window._flInspectSuppressPenalty && relAlt >= 2.8 && relAlt <= 5.2);

            // 허용 오차: 수평 ±1.2m, 고도 ±0.65m 초과 시 감점 및 쿨타임(2.5초) 적용
            if (!isInspectGrace && (minHorizErr > 1.2 || minAltErr > 0.65)) {
                const nowMs = performance.now();
                if (!window._lastManualDeviationWarnAt || (nowMs - window._lastManualDeviationWarnAt) >= 2500) {
                    window._lastManualDeviationWarnAt = nowMs;

                    if (typeof window.playGcsGateSound === "function") {
                        window.playGcsGateSound("FAIL");
                    }
                    if (typeof showPortToast === "function") {
                        showPortToast(`⚠️ 경로 이탈! (수평 ${minHorizErr.toFixed(1)}m / 고도 ${minAltErr.toFixed(1)}m | -2점)`, true);
                    }
                    if (typeof evalSession.score === "number") {
                        evalSession.score = Math.max(0, evalSession.score - 2);
                    }
                }
            }
        }

    }
    // =========================================================================
    // [수동비행 전용] 자율비행과 동일한 40단계 순차 3D 가이드라인 및 자동 진도 연동
    // =========================================================================
    let manual40Steps = [];
    let currentManualStepIdx = 1; // 1 ~ 40
    let manualStepGuideEntities = [];

    const STAGE_STEP_RANGES = {
        STAGE_1: { label: "1.시동(1)", start: 1, end: 1 },
        STAGE_2: { label: "2.이륙(3)", start: 2, end: 4 },
        STAGE_3: { label: "3.호버링(4)", start: 5, end: 8 },
        STAGE_4: { label: "4.직·후진(2)", start: 9, end: 10 },
        STAGE_5: { label: "5.삼각(4)", start: 11, end: 14 },
        STAGE_6: { label: "6.원주(15)", start: 15, end: 29 },
        STAGE_7: { label: "7.비상(3)", start: 30, end: 32 },
        STAGE_8: { label: "8.정상착륙(3)", start: 33, end: 35 },
        STAGE_9: { label: "9.측풍착륙(5)", start: 36, end: 40 }
    };

    function clearManualStepGuideEntities() {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
        const viewer = ws3d.viewer;

        manualStepGuideEntities.forEach(ent => {
            if (ent && viewer.entities.contains(ent)) {
                viewer.entities.remove(ent);
            }
        });
        manualStepGuideEntities = [];

        // 잔여 가이드 엔티티(링·선·입체원기둥·볼륨)까지 확실히 정리
        if (typeof window.clearStage3DGuideLines === "function") {
            window.clearStage3DGuideLines();
        }
        window._gcsActiveGuideSegments = [];
    }


    function buildManual40StepCourse(baseLon, baseLat, groundH, headingDeg) {
        const flightCfg = window._gcsClass1FlightConfig || { stdAltOffset: 4.0, triangleDir: "3OCLOCK" };
        const STD = parseFloat(flightCfg.stdAltOffset) || 4.0;
        const PEAK = STD + 7.5;
        const EMERG = STD + 2.0;
        const is9OClock = (flightCfg.triangleDir === "9OCLOCK");

        const headRad = Cesium.Math.toRadians(headingDeg || 0);
        const mPerDegLat = 111320.0;
        const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(baseLat));

        // [Part 7] 수동비행 40단계 실시간 경로 이탈 판정 블록 내부
        const hubOffset = (window.GCS_DRONE_MODEL_CFG && typeof window.GCS_DRONE_MODEL_CFG.HUB_CENTER_OFFSET_M === "number")
            ? window.GCS_DRONE_MODEL_CFG.HUB_CENTER_OFFSET_M
            : 0.35;

        // // 가이드라인 세그먼트(hubOffset 포함 좌표)와 드론 허브 중심(mp.alt + hubOffset)의 높이를 정확히 일치시킴
        // const droneHubPos = Cesium.Cartesian3.fromDegrees(mp.lon, mp.lat, mp.alt + hubOffset);
        
        const makePt = (fwdM, rightM, relAlt, stageKey, title, color, tolM = 1.8) => {
            const dN = fwdM * Math.cos(headRad) - rightM * Math.sin(headRad);
            const dE = fwdM * Math.sin(headRad) + rightM * Math.cos(headRad);
            const lon = baseLon + (dE / mPerDegLon);
            const lat = baseLat + (dN / mPerDegLat);
            const alt = groundH + relAlt;
            const zVis = (relAlt <= 0.01) ? 0.06 : (relAlt + hubOffset);
            return {
                fwd: fwdM, right: rightM, relAlt,
                lon, lat, alt,
                pos3D: Cesium.Cartesian3.fromDegrees(lon, lat, groundH + zVis),
                stageKey, title, color, tolM
            };
        };

        const steps = [];
        steps.push(makePt(0, 0, 0.0, "STAGE_1", "1. 비행 전 점검 및 시동", Cesium.Color.SPRINGGREEN, 2.0));

        steps.push(makePt(0, 0, STD, "STAGE_2", `2. H 수직 이륙 (${STD.toFixed(1)}m)`, Cesium.Color.SPRINGGREEN, 1.5));
        steps.push(makePt(0, 0, STD, "STAGE_2", "2. 피치·롤·요 조작 점검", Cesium.Color.SPRINGGREEN, 1.8));
        steps.push(makePt(0, 0, STD, "STAGE_2", "2. 기수 정면 정렬 호버링", Cesium.Color.SPRINGGREEN, 1.5));

        steps.push(makePt(7.5, 0, STD, "STAGE_3", "3. H→A 이동 · 정면 정지", Cesium.Color.CYAN, 1.6));
        steps.push(makePt(7.5, 0, STD, "STAGE_3", "3. A 좌측 90° 회전 정지", Cesium.Color.CYAN, 1.6));
        steps.push(makePt(7.5, 0, STD, "STAGE_3", "3. A 우측 180° 회전 정지", Cesium.Color.CYAN, 1.6));
        steps.push(makePt(7.5, 0, STD, "STAGE_3", "3. A 기수 정면 복귀 정지", Cesium.Color.CYAN, 1.6));

        steps.push(makePt(47.5, 0, STD, "STAGE_4", "4. A→E(40m) 직진 비행", Cesium.Color.YELLOW, 1.8));
        steps.push(makePt(7.5, 0, STD, "STAGE_4", "4. E→A 후진 복귀", Cesium.Color.YELLOW, 1.8));

        if (is9OClock) {
            steps.push(makePt(7.5, -7.5, STD, "STAGE_5", "5. [9시콘] 삼각 A→B 수평 이동", Cesium.Color.AQUA, 1.8));
            steps.push(makePt(7.5, 0, PEAK, "STAGE_5", "5. [9시콘] B→A상공(+7.5m) 상승", Cesium.Color.AQUA, 1.8));
            steps.push(makePt(7.5, 7.5, STD, "STAGE_5", "5. [9시콘] A상공→D 하강", Cesium.Color.AQUA, 1.8));
            steps.push(makePt(7.5, 0, STD, "STAGE_5", "5. [9시콘] D→A 복귀", Cesium.Color.AQUA, 1.8));
        } else {
            steps.push(makePt(7.5, 7.5, STD, "STAGE_5", "5. [3시콘] 삼각 A→D 수평 이동", Cesium.Color.AQUA, 1.8));
            steps.push(makePt(7.5, 0, PEAK, "STAGE_5", "5. [3시콘] D→A상공(+7.5m) 상승", Cesium.Color.AQUA, 1.8));
            steps.push(makePt(7.5, -7.5, STD, "STAGE_5", "5. [3시콘] A상공→B 하강", Cesium.Color.AQUA, 1.8));
            steps.push(makePt(7.5, 0, STD, "STAGE_5", "5. [3시콘] B→A 복귀", Cesium.Color.AQUA, 1.8));
        }

        steps.push(makePt(0, 0, STD, "STAGE_6", "6. A→H 이동", Cesium.Color.SPRINGGREEN, 1.6));
        steps.push(makePt(0, 0, STD, "STAGE_6", "6. H 기수 좌 90° 회전", Cesium.Color.SPRINGGREEN, 1.6));
        [210, 240, 270, 300, 330, 0, 30, 60, 90, 120, 150, 180].forEach(angDeg => {
            const rad = Cesium.Math.toRadians(angDeg);
            steps.push(makePt(7.5 + 7.5 * Math.cos(rad), 7.5 * Math.sin(rad), STD, "STAGE_6", `6. 원주비행 (${angDeg}° 구간)`, Cesium.Color.SPRINGGREEN, 2.0));
        });
        steps.push(makePt(0, 0, STD, "STAGE_6", "6. H 기수 정면 정렬", Cesium.Color.SPRINGGREEN, 1.6));

        steps.push(makePt(0, 0, EMERG, "STAGE_7", "7. H +2m 상승 · '비상!' 구령", Cesium.Color.ORANGERED, 1.6));
        steps.push(makePt(0, -7.5, 1.5, "STAGE_7", "7. 좌측 F(+1.5m) 비상 강하", Cesium.Color.ORANGERED, 1.8));
        steps.push(makePt(0, -7.5, 0.0, "STAGE_7", "7. 좌측 F 최종 접지 착륙", Cesium.Color.ORANGERED, 1.8));

        steps.push(makePt(0, -7.5, STD, "STAGE_8", "8. [ATTI] F 기준고도 이륙", Cesium.Color.GOLD, 1.6));
        steps.push(makePt(0, 0, STD, "STAGE_8", "8. [ATTI] F→H 상공 수평 접근", Cesium.Color.GOLD, 1.6));
        steps.push(makePt(0, 0, 0.0, "STAGE_8", "8. [ATTI] H 수직 착륙", Cesium.Color.GOLD, 1.6));

        steps.push(makePt(0, 0, STD, "STAGE_9", "9. [GPS] H 기준고도 이륙", Cesium.Color.DEEPSKYBLUE, 1.6));
        steps.push(makePt(7.5, 7.5, STD, "STAGE_9", "9. H→D 측풍 대기점 이동", Cesium.Color.DEEPSKYBLUE, 1.8));
        steps.push(makePt(7.5, 7.5, STD, "STAGE_9", "9. D 기수 우 90° 회전", Cesium.Color.DEEPSKYBLUE, 1.8));
        steps.push(makePt(0, 0, STD, "STAGE_9", "9. 기수 90° 유지 · D→H 측풍 접근", Cesium.Color.DEEPSKYBLUE, 1.8));
        steps.push(makePt(0, 0, 0.0, "STAGE_9", "9. H 기수 90° 수직 착륙 완료", Cesium.Color.DEEPSKYBLUE, 1.8));

        return steps;
    }

    // [개선] 정점(A, B, C, D, E, F, H) 2.0m 전 근접 신호음 (음량 라디오 설정 연동)
    let _lastProximityBeepAt = 0;
    let _lastOkSpokenStepKey = "";

    function playVertexProximityBeep(distM) {
        const volMult = typeof window.getGcsAudioVolumeMultiplier === "function"
            ? window.getGcsAudioVolumeMultiplier()
            : 1.0;
        if (volMult <= 0) return; // 무음(X) 선택 시 출력 차단

        if (distM > 2.0 || distM <= 1.15) return;
        const now = performance.now();
        // 2.0m일 때 550ms 간격 -> 1.15m 근접 시 150ms 간격으로 빠르게 울림
        const ratio = Math.max(0, Math.min(1, (distM - 1.15) / 0.85));
        const intervalMs = 150 + ratio * 400;
        if (now - _lastProximityBeepAt < intervalMs) return;
        _lastProximityBeepAt = now;

        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            if (!window._gcsAudioCtx) window._gcsAudioCtx = new AudioCtx();
            const ctx = window._gcsAudioCtx;
            if (ctx.state === "suspended") ctx.resume();

            const t = ctx.currentTime;
            const peakGain = Math.min(0.55, 0.18 * volMult);

            // 게이트 통과음(PASS)과 동일한 맑은 사인파 이중음(미5 -> 도6)
            [659.25, 1046.50].forEach((freq, idx) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = "sine";
                osc.frequency.setValueAtTime(freq, t + idx * 0.06);
                gain.gain.setValueAtTime(0.001, t + idx * 0.06);
                gain.gain.exponentialRampToValueAtTime(peakGain, t + idx * 0.06 + 0.015);
                gain.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.06 + 0.14);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(t + idx * 0.06);
                osc.stop(t + idx * 0.06 + 0.15);
            });
        } catch (_) { }
    }

        // [복구] 단일 40칸 세그먼트 바(#c1-pb-40-segments) 생성 및 동기화 보장
    window.ensurePlaybackBar40Segments = function (bar) {
        if (!bar) return;

        // 중복 생성되던 구형 #c1-pb-segments 제거
        const dupSeg = bar.querySelector("#c1-pb-segments");
        if (dupSeg) dupSeg.remove();

        bar.querySelectorAll(".c1-stage-jump-btn").forEach(btn => {
            const stKey = btn.getAttribute("data-stage");
            if (STAGE_STEP_RANGES[stKey]) {
                btn.textContent = STAGE_STEP_RANGES[stKey].label;
            }
        });

        const slider = bar.querySelector("#c1-pb-slider");
        if (!slider) return;

        let segWrap = bar.querySelector("#c1-pb-40-segments");
        if (!segWrap) {
            const row = slider.parentElement;
            row.style.position = "relative";

            segWrap = document.createElement("div");
            segWrap.id = "c1-pb-40-segments";
            segWrap.style.cssText = "flex:1; display:flex; align-items:center; gap:1.5px; height:10px; pointer-events:none;";

            for (let i = 1; i <= 40; i++) {
                const cell = document.createElement("div");
                cell.className = "c1-seg-cell";
                cell.dataset.step = String(i);
                cell.style.cssText = "flex:1; height:100%; background:#1e293b; border-radius:1.5px; transition:background 0.12s;";
                segWrap.appendChild(cell);
            }

            slider.style.cssText = "position:absolute; left:56px; right:0; width:calc(100% - 56px); height:14px; opacity:0; cursor:pointer; z-index:2; margin:0;";
            row.appendChild(segWrap);
        }
    };

    window.resetPlaybackBarToCleanStart = function () {
        currentManualStepIdx = 1;
        window._isManualBarPreviewMode = false;
        if (evalSession) {
            evalSession.score = 100;
            evalSession.breachCount = 0;
            evalSession.passedPoints?.clear();
        }
        const bar = document.getElementById("gcs_class1_playback_bar");
        if (!bar) return;

        window.ensurePlaybackBar40Segments(bar);
        bar.querySelectorAll(".c1-seg-cell").forEach((cell, idx) => {
            cell.style.background = (idx === 0) ? "#34d399" : "#1e293b";
        });
        bar.querySelectorAll(".c1-stage-jump-btn").forEach((btn, idx) => {
            const isFirst = idx === 0;
            btn.style.background = isFirst ? "#059669" : "#1e293b";
            btn.style.borderColor = isFirst ? "#34d399" : "#334155";
            btn.style.color = isFirst ? "#ffffff" : "#94a3b8";
            btn.style.boxShadow = isFirst ? "0 3px 0 #10b981" : "none";
        });
        const numEl = bar.querySelector("#c1-pb-step-num");
        if (numEl) numEl.textContent = "1 / 40";
        const lbl = bar.querySelector("#c1-pb-label");
        if (lbl && manual40Steps[0]) {
            lbl.textContent = `🕹️ [조종] ${manual40Steps[0].title} | 점수 100점`;
            lbl.style.color = "#34d399";
        }
    };

    // [개편] 전 단계(1~9단계) 가이드라인과 게이트링만 표시 (수직 보조선 및 공중 타겟 마커·라벨 전 구간 제거)
    function renderManualCurrentStepGuide(stepIdx) {
        if (typeof ws3d !== "undefined" && ws3d?.viewer) {
            ws3d.viewer.entities.values
                .filter(e => e && e.id && (String(e.id).includes("MANUAL_TUBE") || String(e.id).includes("MANUAL_RING") || String(e.id).includes("MANUAL_STEP")))
                .forEach(e => ws3d.viewer.entities.remove(e));
        }

        window._isManualStepGuideActive = true;
        window._refreshManualStep3DGuide = () => renderManualCurrentStepGuide(currentManualStepIdx);
        clearManualStepGuideEntities();

        const uiOpts = typeof window.getGcsGuideLineOptions === "function" ? window.getGcsGuideLineOptions() : { gateRing: true, solid3D: false };
        if (!uiOpts.gateRing && !uiOpts.solid3D) {
            if (typeof ws3d !== "undefined" && ws3d?.viewer?.scene) ws3d.viewer.scene.requestRender();
            return;
        }

        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || manual40Steps.length === 0) return;

        const idx = Math.max(1, Math.min(manual40Steps.length, stepIdx));
        const curTarget = manual40Steps[idx - 1];
        const stageRange = STAGE_STEP_RANGES[curTarget.stageKey] || { start: idx, end: idx };
        const viewer = ws3d.viewer;

        // 현재 칸의 시작점부터 해당 단계의 마지막 칸까지 남은 전체 경로 구성 (지나온 구간은 자동 제외)
        const startIdx = Math.max(1, idx);
        const endIdx = Math.min(manual40Steps.length, stageRange.end);
        const remainingPts = [];

        const prevAnchor = (startIdx === 1) ? manual40Steps[0] : manual40Steps[startIdx - 2];
        if (prevAnchor) remainingPts.push(prevAnchor.pos3D);

        for (let k = startIdx; k <= endIdx; k++) {
            const st = manual40Steps[k - 1];
            if (!st) continue;
            const lastPt = remainingPts[remainingPts.length - 1];
            if (!lastPt || Cesium.Cartesian3.distance(lastPt, st.pos3D) > 0.15) {
                remainingPts.push(st.pos3D);
            }
        }

        const isCircleStage = (curTarget.stageKey === "STAGE_6");
        const remainCircleGates = Math.max(1, Math.round((endIdx - startIdx + 1) * 0.8));

        if (remainingPts.length >= 2 && typeof window.build3DVolumetricGuide === "function") {
            window.build3DVolumetricGuide(viewer, remainingPts, curTarget.color, manualStepGuideEntities, {
                showGates: true,
                showCurtain: true,
                gateRadius: 0.75,
                fixedGateCount: isCircleStage ? remainCircleGates : 0
            });
            for (let i = 0; i < remainingPts.length - 1; i++) {
                window._gcsActiveGuideSegments.push({ a: remainingPts[i], b: remainingPts[i + 1] });
            }
        }

        viewer.scene.requestRender();
    }

    let _stepMinDistSeen = Infinity;
    let _lastTrackedStepIdx = -1;
    let _stepHoldStartMs = 0;

    function syncManualModeToPlaybackBar(local, relAlt, isArmed) {
        if (window._isClass1AutoFlightActive) return;

        const bar = document.getElementById("gcs_class1_playback_bar");
        if (!bar) return;
        if (bar.style.display === "none" || getComputedStyle(bar).display === "none") {
            bar.style.display = "flex";
        }

        if (typeof window.ensurePlaybackBar40Segments === "function") {
            window.ensurePlaybackBar40Segments(bar);
        }
        bar.querySelectorAll(".c1-spd-btn").forEach(b => b.style.display = "");

        const stepNumEl = bar.querySelector("#c1-pb-step-num");
        const sliderEl = bar.querySelector("#c1-pb-slider");
        if (stepNumEl) stepNumEl.style.display = "";
        if (sliderEl) sliderEl.style.pointerEvents = "none";

        let holdStatusBadge = "";

        if (isArmed && manual40Steps.length > 0 && currentManualStepIdx <= manual40Steps.length) {
            if (_lastTrackedStepIdx !== currentManualStepIdx) {
                _lastTrackedStepIdx = currentManualStepIdx;
                _stepMinDistSeen = Infinity;
                _stepHoldStartMs = 0;
            }

            const nowMs = performance.now();
            const targetStep = manual40Steps[currentManualStepIdx - 1];
            const prevStep = (currentManualStepIdx >= 2) ? manual40Steps[currentManualStepIdx - 2] : null;
            const horizDist = Math.hypot(local.fwd - targetStep.fwd, local.right - targetStep.right);
            const altDiff = Math.abs(relAlt - targetStep.relAlt);
            const dist3D = Math.hypot(horizDist, altDiff);

            if (dist3D < _stepMinDistSeen) {
                _stepMinDistSeen = dist3D;
            }

            // 이전 칸과 좌표가 다른 '실제 이동 목표 정점'인지 판별
            const isMovingStep = !prevStep ||
                Math.hypot(targetStep.fwd - prevStep.fwd, targetStep.right - prevStep.right) > 0.5 ||
                Math.abs(targetStep.relAlt - prevStep.relAlt) > 0.5;

            // 원주 중간 경유점(210°~150°)을 제외한 최종 정점(A, B, C, D, E, F, H) 여부
            const isFinalVertex = isMovingStep && !String(targetStep.title || "").includes("구간)");

            // 1) 정점 2.0m 전 ~ 1.15m 구간에서 게이트 통과음 톤의 접근 신호음 출력
            if (isMovingStep && dist3D <= 2.0 && dist3D > 1.15) {
                playVertexProximityBeep(dist3D);
            }

            const isStep1Ready = (currentManualStepIdx === 1 && isArmed);
            const isVertexArrived = isMovingStep && (horizDist <= 1.15 && altDiff <= 0.85);
            const isIntermediatePassed = !isFinalVertex && (horizDist <= targetStep.tolM && altDiff <= 0.85);
            const isBypassedPast = (_stepMinDistSeen <= 2.8 && dist3D > _stepMinDistSeen + 1.2 && currentManualStepIdx > 2);

            let canAdvanceStep = false;

            if (isStep1Ready) {
                canAdvanceStep = true;
            } else if (!isMovingStep) {
                // [제자리 회전·호버링·조작점검 단계] 2.5초간 위치 유지 후 다음 단계 전환
                if (horizDist <= targetStep.tolM && altDiff <= 0.85) {
                    if (_stepHoldStartMs === 0) _stepHoldStartMs = nowMs;
                    const heldSec = (nowMs - _stepHoldStartMs) / 1000.0;
                    if (heldSec >= 2.5) {
                        canAdvanceStep = true;
                    } else {
                        holdStatusBadge = ` · 호버링 유지 ${(2.5 - heldSec).toFixed(1)}s`;
                    }
                } else {
                    _stepHoldStartMs = 0;
                }
            } else if (isFinalVertex && (isVertexArrived || isBypassedPast)) {
                // [마지막 정점 도달] "오케이" 음성 먼저 출력 후 1.8초 한 템포 여유를 두고 다음 가이드 생성
                const stepUniqueKey = `${currentManualStepIdx}_${targetStep.title}`;
                if (_lastOkSpokenStepKey !== stepUniqueKey) {
                    _lastOkSpokenStepKey = stepUniqueKey;
                    if (typeof window.speakGcsVoice === "function") {
                        window.speakGcsVoice("오케이");
                    }
                }
                if (_stepHoldStartMs === 0) _stepHoldStartMs = nowMs;
                const heldSec = (nowMs - _stepHoldStartMs) / 1000.0;
                if (heldSec >= 1.8) {
                    canAdvanceStep = true;
                } else {
                    holdStatusBadge = ` · 정지 안정화 ${(1.8 - heldSec).toFixed(1)}s`;
                }
            } else if (isIntermediatePassed || isBypassedPast) {
                // [원주 중간 경유점] 흐름이 끊기지 않도록 즉시 다음 구간 연결
                canAdvanceStep = true;
            }

            if (canAdvanceStep && currentManualStepIdx < manual40Steps.length) {
                currentManualStepIdx += 1;
                _stepMinDistSeen = Infinity;
                _stepHoldStartMs = 0;
                renderManualCurrentStepGuide(currentManualStepIdx);
                const nextObj = manual40Steps[currentManualStepIdx - 1];
                if (nextObj && nextObj.stageKey !== targetStep.stageKey && typeof showPortToast === "function") {
                    showPortToast(`🎯 ${nextObj.title} 가이드라인으로 전환되었습니다.`);
                }
            }
        }

        const activeObj = manual40Steps[Math.min(manual40Steps.length - 1, currentManualStepIdx - 1)];
        const activeStageKey = activeObj ? activeObj.stageKey : "STAGE_1";
        const activeTitle = activeObj ? activeObj.title : "시동 대기";

        const lbl = bar.querySelector("#c1-pb-label");
        if (lbl) {
            lbl.textContent = `🕹️ [조종] ${activeTitle}${holdStatusBadge} | 점수 ${evalSession.score}점`;
            lbl.style.color = "#34d399";
        }
        if (stepNumEl) {
            stepNumEl.textContent = `${currentManualStepIdx} / 40`;
        }

        bar.querySelectorAll(".c1-seg-cell").forEach(cell => {
            const idx = parseInt(cell.dataset.step, 10);
            if (idx === currentManualStepIdx) {
                cell.style.background = "#34d399";
            } else if (idx < currentManualStepIdx) {
                cell.style.background = "#059669";
            } else {
                cell.style.background = "#1e293b";
            }
        });

        bar.querySelectorAll(".c1-stage-jump-btn").forEach(btn => {
            const stKey = btn.getAttribute("data-stage");
            const r = STAGE_STEP_RANGES[stKey];
            const isMatch = stKey === activeStageKey;
            const isStageDone = r && currentManualStepIdx > r.end;

            btn.style.background = isMatch ? "#059669" : (isStageDone ? "rgba(5, 150, 105, 0.35)" : "#1e293b");
            btn.style.borderColor = isMatch ? "#34d399" : (isStageDone ? "#10b981" : "#334155");
            btn.style.color = (isMatch || isStageDone) ? "#ffffff" : "#94a3b8";
            btn.style.boxShadow = isMatch ? "0 3px 0 #10b981" : "none";
        });
    }

    // 🎮 수동비행 및 리플레이 공용: 40단계 코스 즉시 생성 + 3D 가이드라인·게이트링 렌더링
    window.startExplicitClass1ManualMode = function (baseAlt = 4.0, triDir = "CW", initialStep = 1) {
        window._isClass1AutoFlightActive = false;
        window._gcsManualBaseAlt = Number(baseAlt) || 4.0;
        window._gcsManualTriDir = triDir || "CW";
        window._gcsClass1FlightConfig = {
            stdAltOffset: window._gcsManualBaseAlt,
            triangleDir: (triDir === "CCW" || triDir === "9OCLOCK") ? "9OCLOCK" : "3OCLOCK"
        };

        // Home 노드 좌표 기준으로 40단계 가이드라인 좌표 배열(manual40Steps)을 즉시 빌드
        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");
        if (homeNode) {
            const bLon = parseFloat(homeNode.lon);
            const bLat = parseFloat(homeNode.lat);
            const gH = Math.round(parseFloat(homeNode.roofBase) || 0);
            let hdg = parseFloat(homeNode.fixedCourseHeading);
            if (isNaN(hdg)) hdg = parseFloat(homeNode.heading_deg) || 0;

            evalSession.baseLon = bLon;
            evalSession.baseLat = bLat;
            evalSession.groundH = gH;
            evalSession.headingDeg = ((hdg % 360) + 360) % 360;

            manual40Steps = buildManual40StepCourse(bLon, bLat, gH, evalSession.headingDeg);
        }

        const startIdx = Math.max(1, Math.min(manual40Steps.length || 40, Number(initialStep) || 1));
        currentManualStepIdx = startIdx;
        if (evalSession) evalSession.score = 100;

        renderManualCurrentStepGuide(startIdx);
        syncManualModeToPlaybackBar({ fwd: 0, right: 0 }, 0, false);

        // 리플레이에서도 단계별 3D 가이드라인을 즉시 전환할 수 있도록 전역 헬퍼 노출
        window.renderReplayStep3DGuide = function (step40) {
            if (!Array.isArray(manual40Steps) || manual40Steps.length === 0) return;
            const clamped = Math.max(1, Math.min(manual40Steps.length, Number(step40) || 1));
            if (currentManualStepIdx !== clamped) {
                currentManualStepIdx = clamped;
                renderManualCurrentStepGuide(clamped);
            }
        };

        // [기체점검 높이] 호버링(5단계) 진입 시 확정된 기준고도(3.0~5.0m)로 이후 전체 코스 고도 및 목표 재계산
        window.applyConfirmedManualBaseAlt = function (confirmedAlt) {
            const validAlt = Math.round(Math.max(3.0, Math.min(5.0, Number(confirmedAlt) || 4.0)) * 10) / 10;
            window._gcsManualBaseAlt = validAlt;
            window._gcsClass1FlightConfig = {
                stdAltOffset: validAlt,
                triangleDir: (triDir === "CCW" || triDir === "9OCLOCK") ? "9OCLOCK" : "3OCLOCK"
            };
            if (evalSession && evalSession.baseLon && evalSession.baseLat) {
                manual40Steps = buildManual40StepCourse(
                    evalSession.baseLon,
                    evalSession.baseLat,
                    evalSession.groundH,
                    evalSession.headingDeg
                );
                evalSession.score = 100;
                renderManualCurrentStepGuide(currentManualStepIdx);

                // 확정된 기준고도에 맞춰 SUNBEE 큐빅 높이도 (기준고도 + 6.5m)로 동기화
                if (typeof ws3d !== "undefined" && ws3d?.viewer) {
                    const cubeEnt = ws3d.viewer.entities.getById("GCS_STAGE5_SUNBEE_CUBE");
                    if (cubeEnt) {
                        const headRad = Cesium.Math.toRadians(evalSession.headingDeg || 0);
                        const mLat = 111320.0;
                        const mLon = 111320.0 * Math.cos(Cesium.Math.toRadians(evalSession.baseLat));
                        const cLon = evalSession.baseLon + (7.5 * Math.sin(headRad)) / mLon;
                        const cLat = evalSession.baseLat + (7.5 * Math.cos(headRad)) / mLat;
                        cubeEnt.position = Cesium.Cartesian3.fromDegrees(cLon, cLat, evalSession.groundH + validAlt + 6.5);
                        ws3d.viewer.scene.requestRender();
                    }
                }
            }
        };

        // [완전 수정] 모든 단계(1~9단계) 전환 시 이전 가이드라인·게이트링 100% 소거 후 해당 단계만 단독 출력
        window.jumpManualCourseToStep = function (step1to40OrStageKey) {
            if (!Array.isArray(manual40Steps) || manual40Steps.length === 0) return;

            // 1) 이전 단계의 수동 타겟 및 모든 공중 3D 가이드라인·게이트링 잔상 100% 제거
            clearManualStepGuideEntities();
            if (typeof window.clearStage3DGuideLines === "function") {
                window.clearStage3DGuideLines();
            }

            // 2) 상황바 9개 단계 버튼의 정확한 시작 인덱스(0-based) 매핑
            const exactStageStartIdx = {
                STAGE_1: 0,  // [1/40]  1. 시동
                STAGE_2: 1,  // [2/40]  2. 이륙
                STAGE_3: 4,  // [5/40]  3. 호버링
                STAGE_4: 8,  // [9/40]  4. 직진·후진 (A->E)
                STAGE_5: 10, // [11/40] 5. 삼각비행 (A->D->A상공->B->A)
                STAGE_6: 14, // [15/40] 6. 원주비행 (15구간)
                STAGE_7: 29, // [30/40] 7. 비상착륙 (F)
                STAGE_8: 32, // [33/40] 8. 정상착륙 (H)
                STAGE_9: 35  // [36/40] 9. 측풍착륙 (D->H)
            };

            let targetIdx = 0;
            if (typeof step1to40OrStageKey === "string" && step1to40OrStageKey.startsWith("STAGE_")) {
                targetIdx = (exactStageStartIdx[step1to40OrStageKey] !== undefined)
                    ? exactStageStartIdx[step1to40OrStageKey]
                    : Math.max(0, manual40Steps.findIndex(s => s && s.stageKey === step1to40OrStageKey));
            } else {
                targetIdx = Math.max(0, Math.min(manual40Steps.length - 1, (Number(step1to40OrStageKey) || 1) - 1));
            }

            // 3) 1-based 인덱스(1 ~ 40)로 정확히 동기화
            currentManualStepIdx = targetIdx + 1;
            const targetStepObj = manual40Steps[targetIdx];
            const activeStageKey = (typeof step1to40OrStageKey === "string" && step1to40OrStageKey.startsWith("STAGE_"))
                ? step1to40OrStageKey
                : (targetStepObj?.stageKey || "STAGE_1");

            // 4) 선택한 해당 단계의 3D 가이드라인과 게이트링만 단독 렌더링
            window._isManualStepGuideActive = false;
            window._gcsStage12GuideDrawn = false;
            if (typeof window.renderStage3DGuideLine === "function") {
                window.renderStage3DGuideLine(activeStageKey);
            }

            // 5) 상황바 UI(단계 버튼 점등 및 40칸 세그먼트 바) 동기화
            if (typeof window.syncManualModeToPlaybackBar === "function") {
                window.syncManualModeToPlaybackBar(currentManualStepIdx);
            }
            if (typeof ws3d !== "undefined" && ws3d?.viewer?.scene) {
                ws3d.viewer.scene.requestRender();
            }
        };

        // [수정] jumpManualCourseToStep 끝에 미리보기 플래그 설정 추가
        // (기존 jumpManualCourseToStep 내부 currentManualStepIdx = targetIdx + 1; 바로 아래에 추가)
        window._isManualBarPreviewMode = true;

        // [신규] 조종기(키보드/패드/스틱) 또는 드론 실제 신호 유입 감지기
        (function bindLiveSignalResetForPlaybackBar() {
            if (window._liveSignalResetBound) return;
            window._liveSignalResetBound = true;

            const handleIncomingControlSignal = () => {
                if (!window._isManualBarPreviewMode) return;
                if (window._isClass1AutoFlightActive) return;

                // 미리보기 상태였다면 상황바와 40개 비트를 즉시 1/40으로 클리어
                window.resetPlaybackBarToCleanStart();
                if (typeof renderManualCurrentStepGuide === "function") {
                    renderManualCurrentStepGuide(1);
                }
            };

            // 1) 키보드 수동 조종 입력 감지
            window.addEventListener("keydown", (e) => {
                if (["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
                    handleIncomingControlSignal();
                }
            }, true);

            // 2) 가상조종기 버튼/조이스틱 터치·클릭 감지
            document.addEventListener("pointerdown", (e) => {
                if (e.target && e.target.closest("#virtual-gamepad")) {
                    handleIncomingControlSignal();
                }
            }, true);

            // 3) 물리 USB 조종기(FlySky 등) 스틱 움직임 및 실전 드론 텔레메트리 감시
            let lastPoseSig = "";
            setInterval(() => {
                if (!window._isManualBarPreviewMode || window._isClass1AutoFlightActive) return;

                // 물리 게임패드 축 입력 체크
                if (navigator.getGamepads) {
                    const pads = navigator.getGamepads();
                    for (let i = 0; i < pads.length; i++) {
                        const gp = pads[i];
                        if (gp && gp.axes && gp.axes.some(v => Math.abs(v) > 0.18)) {
                            handleIncomingControlSignal();
                            return;
                        }
                    }
                }

                // 드론 실시간 위치/고도 변화 체크
                const pose = window._gcsManualPoseRef;
                if (pose && pose.active) {
                    const sig = `${Number(pose.lon).toFixed(6)}_${Number(pose.lat).toFixed(6)}_${Number(pose.alt).toFixed(2)}`;
                    if (lastPoseSig && sig !== lastPoseSig) {
                        handleIncomingControlSignal();
                    }
                    lastPoseSig = sig;
                }
            }, 150);
        })();

    };

    // 3) 착륙(LAND) / 복귀(RTH) 완료 시 단일 드론 원위치 복귀 · 서버 DB 기록 전송
    window.finishManualFlightAndSaveRecord = function (endReason = "MANUAL") {
        if (!evalSession.active) return;

        evalSession.active = false;
        clearManualStepGuideEntities();

        if (evalSession.monitorTimer) {
            clearInterval(evalSession.monitorTimer);
            evalSession.monitorTimer = null;
        }

        const durationSec = Number(((performance.now() - evalSession.startTimeMs) / 1000.0).toFixed(1));
        const passedCount = evalSession.passedPoints.size;
        const missedCount = Math.max(0, 5 - passedCount);
        const finalScore = Math.max(0, evalSession.score - (missedCount * 5));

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
    window._gcsActiveGateList = [];
    window._gcsStage12GuideDrawn = false;
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;

    const viewer = ws3d.viewer;
    if (Array.isArray(window._gcsStageGuideEntities)) {
        window._gcsStageGuideEntities.forEach(ent => {
            if (ent && viewer.entities.contains(ent)) viewer.entities.remove(ent);
        });
    }

    // 모든 단계별 공중 가이드 선·입체·게이트링·경사면·수동 타겟 잔상을 일괄 탐색 후 완전 삭제
    const leftovers = viewer.entities.values.filter(ent => {
        const id = String(ent?.id || "");
        return (
            id.startsWith("GCS_TS1_GATE_") ||
            id.startsWith("GCS_TS1_LINE_") ||
            id.startsWith("GCS_TS1_CYL_") ||
            id.startsWith("GCS_TS1_VOL_") ||
            id.startsWith("GCS_TS1_SLOPE_") ||
            id.startsWith("GCS_TS1_MANUAL_") ||
            id.includes("MANUAL_TUBE") ||
            id.includes("MANUAL_RING") ||
            id.includes("MANUAL_STEP") ||
            id.includes("MANUAL_GUIDE") ||
            id.includes("MANUAL_TARGET")
        );
    });
    leftovers.forEach(ent => viewer.entities.remove(ent));

    window._gcsStageGuideEntities = [];
    window._gcsActiveGuideSegments = [];
};


// =========================================================================
// [Part 9-2] 가이드라인·게이트링·3D입체 / 드론사이즈 / 음량 통합 제어
// =========================================================================
window.getGcsAudioVolumeMultiplier = function () {
    const checked = document.querySelector('input[name="gcs_audio_volume_level"]:checked');
    const val = checked ? parseFloat(checked.value) : 1.0;
    return isNaN(val) ? 1.0 : Math.max(0, val);
};

window.applyGcsDroneSizeScale = function (scaleMult) {
    const mult = parseFloat(scaleMult) || 1.0;
    window._gcsDroneSizeMultiplier = mult;
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;

    const cfg = window.GCS_DRONE_MODEL_CFG || { BASE_SCALE: 0.24, BASE_MIN_PIXEL_SIZE: 57, BASE_MAX_SCALE: 72 };
    const droneEnt = window.gcsSimulatedDroneEntity || ws3d.viewer.entities.getById("GCS_HOME_GROUND_DRONE_MODEL");
    if (droneEnt && droneEnt.model) {
        droneEnt.model.scale = Number((cfg.BASE_SCALE * mult).toFixed(3));
        droneEnt.model.minimumPixelSize = Math.round(cfg.BASE_MIN_PIXEL_SIZE * mult);
        droneEnt.model.maximumScale = Math.round(cfg.BASE_MAX_SCALE * mult);
    }
    ws3d.viewer.scene.requestRender();
};

window.speakGcsVoice = function (text) {
    const volMult = window.getGcsAudioVolumeMultiplier();
    if (volMult <= 0) return; // 무음(X)
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
        window.speechSynthesis.cancel();
        setTimeout(() => {
            const utter = new SpeechSynthesisUtterance(text);
            utter.lang = "ko-KR";
            utter.rate = 1.2;
            utter.pitch = 1.05;
            utter.volume = Math.min(1.0, 0.85 * volMult);
            const voices = window.speechSynthesis.getVoices();
            const koVoice = voices.find(v => v.lang && v.lang.includes("ko"));
            if (koVoice) utter.voice = koVoice;
            window.speechSynthesis.speak(utter);
        }, 50);
    } catch (_) { }
};

window.playGcsGateSound = function (type) {
    const volMult = window.getGcsAudioVolumeMultiplier();
    if (volMult <= 0) return; // 무음(X)

    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!window._gcsAudioCtx) window._gcsAudioCtx = new AudioCtx();
        const ctx = window._gcsAudioCtx;
        if (ctx.state === "suspended") ctx.resume();

        const now = ctx.currentTime;
        if (type === "PASS") {
            const peakGain = Math.min(0.6, 0.22 * volMult);
            [659.25, 1046.50].forEach((freq, idx) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = "sine";
                osc.frequency.setValueAtTime(freq, now + idx * 0.11);
                gain.gain.setValueAtTime(0.001, now + idx * 0.11);
                gain.gain.exponentialRampToValueAtTime(peakGain, now + idx * 0.11 + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.28);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(now + idx * 0.11);
                osc.stop(now + idx * 0.11 + 0.30);
            });
        } else if (type === "FAIL") {
            if (!window._isManualFlightActive) return;
            const peakGain = Math.min(0.5, 0.18 * volMult);
            [0, 0.14].forEach((offset) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = "sawtooth";
                osc.frequency.setValueAtTime(360, now + offset);
                gain.gain.setValueAtTime(peakGain, now + offset);
                gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.10);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(now + offset);
                osc.stop(now + offset + 0.11);
            });
        }
    } catch (_) { }
};

window._gcsActiveGateList = window._gcsActiveGateList || [];
window._gcsStageGuideEntities = window._gcsStageGuideEntities || [];
window._gcsActiveGuideSegments = window._gcsActiveGuideSegments || [];

window.getGcsGuideLineOptions = function () {
    const lineChk = document.getElementById("chk-guide-line");
    const gateChk = document.getElementById("chk-guide-gate-ring");
    const solidChk = document.getElementById("chk-guide-3d-solid");

    return {
        guideLine: lineChk ? Boolean(lineChk.checked) : true,
        gateRing: gateChk ? Boolean(gateChk.checked) : true,
        solid3D: solidChk ? Boolean(solidChk.checked) : false
    };
};

// 가이드 체크박스 / 드론사이즈 라디오 / 음량 라디오 실시간 변경 리스너
document.addEventListener("change", function (e) {
    const el = e.target;
    if (!el || el.tagName !== "INPUT") return;

    if (el.id === "chk-guide-line" || el.id === "chk-guide-gate-ring" || el.id === "chk-guide-3d-solid") {
        window._gcsStage12GuideDrawn = false;
        if (window._isManualStepGuideActive && typeof window._refreshManualStep3DGuide === "function") {
            window._refreshManualStep3DGuide();
        } else if (window._gcsCurrentGuideStageKey && typeof window.renderStage3DGuideLine === "function") {
            window.renderStage3DGuideLine(window._gcsCurrentGuideStageKey);
        }
    } else if (el.name === "gcs_drone_size_scale" && el.checked) {
        window.applyGcsDroneSizeScale(el.value);
    } else if (el.name === "gcs_audio_volume_level" && el.checked) {
        if (parseFloat(el.value) === 0 && "speechSynthesis" in window) {
            window.speechSynthesis.cancel();
        }
    }
});

window.clearStage3DGuideLines = function () {
    window._gcsActiveGateList = [];
    window._gcsStage12GuideDrawn = false;
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;

    const viewer = ws3d.viewer;
    if (Array.isArray(window._gcsStageGuideEntities)) {
        window._gcsStageGuideEntities.forEach(ent => {
            if (ent && viewer.entities.contains(ent)) viewer.entities.remove(ent);
        });
    }

    const leftovers = [];
    viewer.entities.values.forEach(ent => {
        const id = String(ent?.id || "");
        if (id.startsWith("GCS_TS1_GATE_") || id.startsWith("GCS_TS1_LINE_") || id.startsWith("GCS_TS1_CYL_") || id.startsWith("GCS_TS1_VOL_")) {
            leftovers.push(ent);
        }
    });
    leftovers.forEach(ent => viewer.entities.remove(ent));

    window._gcsStageGuideEntities = [];
    window._gcsActiveGuideSegments = [];
};

// 가이드라인, 게이트링, 3D 입체 3개 체크박스가 각각 독립적으로 작동하
window.build3DVolumetricGuide = function (viewer, pts3D, color, targetEntityList, options = {}) {
    if (!viewer || !Array.isArray(pts3D) || pts3D.length < 2) return;

    const uiOpts = window.getGcsGuideLineOptions();
    const enableGuideLine = (uiOpts.guideLine !== false);
    const enableGateRing = uiOpts.gateRing && (options.showGates !== false);
    const enable3DSolid = uiOpts.solid3D;

    // 3가지 가이드 옵션이 모두 꺼져 있을 때만 렌더링 생략
    if (!enableGuideLine && !enableGateRing && !enable3DSolid) return;

    const gateRadius = options.gateRadius || 0.75;
    const fixedGateCount = options.fixedGateCount || 0;
    const roadHalfWidth = options.roadHalfWidth || 0.7;
    const roadThickness = options.roadThickness || 0.16;

    const cStart = Cesium.Cartographic.fromCartesian(pts3D[0]);
    const cEnd = Cesium.Cartographic.fromCartesian(pts3D[pts3D.length - 1]);
    const horizSpanM = Math.hypot(
        (Cesium.Math.toDegrees(cEnd.longitude) - Cesium.Math.toDegrees(cStart.longitude)) * 88000,
        (Cesium.Math.toDegrees(cEnd.latitude) - Cesium.Math.toDegrees(cStart.latitude)) * 111320
    );
    const altSpanM = Math.abs(cEnd.height - cStart.height);
    const isVerticalColumn = (pts3D.length === 2 && horizSpanM < 0.8 && altSpanM >= 0.4);

    // 1) [3D 입체] 체크 시 반투명 입체 통로/원기둥 렌더링
    if (enable3DSolid) {
        if (isVerticalColumn) {
            const midCart = Cesium.Cartesian3.lerp(pts3D[0], pts3D[1], 0.5, new Cesium.Cartesian3());
            const cylEnt = viewer.entities.add({
                id: `GCS_TS1_CYL_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                position: midCart,
                cylinder: {
                    length: altSpanM,
                    topRadius: gateRadius,
                    bottomRadius: gateRadius,
                    material: color.withAlpha(0.24),
                    outline: false
                }
            });
            targetEntityList.push(cylEnt);
        } else {
            const roadShape = [
                new Cesium.Cartesian2(-roadHalfWidth, -roadThickness * 0.5),
                new Cesium.Cartesian2(roadHalfWidth, -roadThickness * 0.5),
                new Cesium.Cartesian2(roadHalfWidth, roadThickness * 0.5),
                new Cesium.Cartesian2(-roadHalfWidth, roadThickness * 0.5)
            ];
            const roadRibbonEnt = viewer.entities.add({
                id: `GCS_TS1_VOL_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                polylineVolume: {
                    positions: pts3D,
                    shape: roadShape,
                    cornerType: Cesium.CornerType.MITERED,
                    material: color.withAlpha(0.38),
                    outline: true,
                    outlineColor: color.withAlpha(0.88),
                    outlineWidth: 1.5
                }
            });
            targetEntityList.push(roadRibbonEnt);
        }
    }

    // 2) [가이드라인] 체크 시에만 중앙 가이드 선(centerLineEnt) 생성
    if (enableGuideLine) {
        const linePositions = pts3D.slice();
        const centerLineEnt = viewer.entities.add({
            id: `GCS_TS1_LINE_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            polyline: {
                positions: new Cesium.CallbackProperty(() => linePositions, false),
                width: 5.0,
                material: enable3DSolid ? Cesium.Color.WHITE.withAlpha(0.88) : color.withAlpha(0.92),
                clampToGround: false
            }
        });
        targetEntityList.push(centerLineEnt);
    }


    // 3) [게이트링] 테이퍼드 초승달 링 (Tapered Crescent Ring: 한쪽 끝은 뾰족하고 반대쪽은 볼록하게 넓어지는 3D 고리)
    if (enableGateRing) {
        const TILT_RAD = Cesium.Math.toRadians(28);
        const sinT = Math.sin(TILT_RAD);
        const cosT = Math.cos(TILT_RAD);

        const list = (window.GcsApp?.state?.waypointList) || window.waypointList || [];
        const hNode = list.find(n => n && String(n.id).toLowerCase() === "home");
        let courseHdg = parseFloat(hNode?.fixedCourseHeading);
        if (isNaN(courseHdg)) courseHdg = parseFloat(hNode?.heading_deg) || 0;
        const courseRad = Cesium.Math.toRadians(((courseHdg % 360) + 360) % 360);

        const courseFwdE = Math.sin(courseRad);
        const courseFwdN = Math.cos(courseRad);
        const courseRightE = Math.cos(courseRad);
        const courseRightN = -Math.sin(courseRad);

        // 테이퍼드 초승달 링 좌표 생성기 (outerPts: 외곽선, innerPts: 내곽선 -> 폐곡선 PolygonHierarchy 구성)
        const buildTaperedCrescentRing = (centerCart, prevCart, nextCart, radiusM, isVertical) => {
            const cCenter = Cesium.Cartographic.fromCartesian(centerCart);
            const cLon = Cesium.Math.toDegrees(cCenter.longitude);
            const cLat = Cesium.Math.toDegrees(cCenter.latitude);
            const cAlt = cCenter.height;

            const mPerDegLat = 111320.0;
            const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(cLat));

            const cPrev = Cesium.Cartographic.fromCartesian(prevCart);
            const cNext = Cesium.Cartographic.fromCartesian(nextCart);
            const dEast = (Cesium.Math.toDegrees(cNext.longitude) - Cesium.Math.toDegrees(cPrev.longitude)) * mPerDegLon;
            const dNorth = (Cesium.Math.toDegrees(cNext.latitude) - Cesium.Math.toDegrees(cPrev.latitude)) * mPerDegLat;
            const dUp = cNext.height - cPrev.height;

            const taperMaxWidth = radiusM * 0.30; // 뒤쪽 가장 볼록한 부분의 두께 (반경의 30%)
            const outerPts = [];
            const innerPts = [];

            // [케이스 1] 수직 상승/하강: 카메라 시선 기준 앞쪽은 뾰족하고 뒤쪽이 볼록한 초승달 링 + 28° 하강
            if (isVertical) {
                let camFwdE = courseFwdE;
                let camFwdN = courseFwdN;
                if (viewer && viewer.camera && viewer.camera.positionCartographic) {
                    const camC = viewer.camera.positionCartographic;
                    const toDroneE = (cLon - Cesium.Math.toDegrees(camC.longitude)) * mPerDegLon;
                    const toDroneN = (cLat - Cesium.Math.toDegrees(camC.latitude)) * mPerDegLat;
                    const camDist = Math.hypot(toDroneE, toDroneN);
                    if (camDist !== 0) {
                        camFwdE = toDroneE / camDist;
                        camFwdN = toDroneN / camDist;
                    }
                }
                const camRightE = -camFwdN;
                const camRightN = camFwdE;

                const mapVertPt = (rLocal, fLocal) => {
                    const fTilted = fLocal * cosT;
                    const uTilted = -fLocal * sinT;
                    return Cesium.Cartesian3.fromDegrees(
                        cLon + (camRightE * rLocal + camFwdE * fTilted) / mPerDegLon,
                        cLat + (camRightN * rLocal + camFwdN * fTilted) / mPerDegLat,
                        cAlt + uTilted
                    );
                };

                for (let deg = 0; deg !== 360; deg += 10) {
                    const a = Cesium.Math.toRadians(deg);
                    const cosA = Math.cos(a); // +1: 뒤쪽(볼록), -1: 앞쪽(뾰족)
                    const sinA = Math.sin(a);
                    // 테이퍼 두께 함수: 앞쪽(cosA=-1)에서 0으로 수렴, 뒤쪽(cosA=+1)에서 최대 두께
                    const taper = taperMaxWidth * 0.5 * (1.0 + cosA);
                    const rOut = radiusM + taper * 0.65;
                    const rIn = Math.max(0.15, radiusM - taper * 0.35);

                    outerPts.push(mapVertPt(rOut * sinA, rOut * cosA));
                    innerPts.push(mapVertPt(rIn * sinA, rIn * cosA));
                }
                return { outerPts, innerPts };
            }

            // 수평/사선 구간: 조종자 정면 고정 좌표계 기준
            const alongFwd = dEast * courseFwdE + dNorth * courseFwdN;
            const alongRight = dEast * courseRightE + dNorth * courseRightN;

            let tiltSign = 0;
            if (Math.abs(alongRight) !== 0 && Math.max(Math.abs(alongFwd), Math.abs(alongRight)) === Math.abs(alongRight)) {
                if (dUp !== 0 && Math.max(Math.abs(dUp), 0.25) === Math.abs(dUp)) {
                    tiltSign = (dUp === Math.abs(dUp)) ? 1 : -1;
                } else {
                    tiltSign = (alongRight === Math.abs(alongRight)) ? 1 : -1;
                }
            }

            // [케이스 2] 앞·뒤 수평 비행 (전진·후진): 상하 대칭 테이퍼드 토러스 (90° 정면)
            if (tiltSign === 0) {
                for (let deg = 0; deg !== 360; deg += 10) {
                    const a = Cesium.Math.toRadians(deg);
                    const cosA = Math.cos(a);
                    const sinA = Math.sin(a);
                    // 하단에서 뾰족하고 상단 아치로 갈수록 볼록해지는 입체 테이퍼드 토러스
                    const taper = taperMaxWidth * 0.45 * (1.0 + sinA);
                    const rOut = radiusM + taper * 0.6;
                    const rIn = Math.max(0.15, radiusM - taper * 0.4);

                    outerPts.push(Cesium.Cartesian3.fromDegrees(
                        cLon + (courseRightE * rOut * cosA) / mPerDegLon,
                        cLat + (courseRightN * rOut * cosA) / mPerDegLat,
                        cAlt + rOut * sinA
                    ));
                    innerPts.push(Cesium.Cartesian3.fromDegrees(
                        cLon + (courseRightE * rIn * cosA) / mPerDegLon,
                        cLat + (courseRightN * rIn * cosA) / mPerDegLat,
                        cAlt + rIn * sinA
                    ));
                }
                return { outerPts, innerPts };
            }

            // [케이스 3] 삼각비행(사선 상승/하강) 및 좌↔우 수평비행:
            // 앞쪽 돌출 끝은 뾰족하게 좁아지고, 반대쪽 뒤편은 볼록하게 넓어지는 초승달 링 + 28° 회전
            for (let deg = 0; deg !== 360; deg += 10) {
                const a = Cesium.Math.toRadians(deg);
                const cosA = Math.cos(a);
                const sinA = Math.sin(a);

                // tiltSign === 1 이면 오른쪽(cosA=+1)이 앞쪽(뾰족), 왼쪽(cosA=-1)이 뒤쪽(볼록)
                const backFactor = 0.5 * (1.0 - tiltSign * cosA);
                const taper = taperMaxWidth * backFactor;
                const rOut = radiusM + taper * 0.7;
                const rIn = Math.max(0.15, radiusM - taper * 0.3);

                const mapHorizPt = (radVal) => {
                    const baseR = radVal * cosA;
                    const baseU = radVal * sinA;
                    const rotRight = baseR * cosT;
                    const rotFwd = -tiltSign * baseR * sinT;
                    return Cesium.Cartesian3.fromDegrees(
                        cLon + (courseRightE * rotRight + courseFwdE * rotFwd) / mPerDegLon,
                        cLat + (courseRightN * rotRight + courseFwdN * rotFwd) / mPerDegLat,
                        cAlt + baseU
                    );
                };

                outerPts.push(mapHorizPt(rOut));
                innerPts.push(mapHorizPt(rIn));
            }
            return { outerPts, innerPts };
        };

        const gateNodes = [];
        if (isVerticalColumn) {
            const vStepM = 2.0;
            const vCount = Math.max(2, Math.round(altSpanM / vStepM));
            for (let g = 1; g !== vCount + 1; g++) {
                const ratio = Math.min(1.0, (g * vStepM) / Math.max(altSpanM, 0.1));
                const gateCenter = Cesium.Cartesian3.lerp(pts3D[0], pts3D[1], ratio, new Cesium.Cartesian3());
                gateNodes.push({ center: gateCenter, prev: pts3D[0], next: pts3D[1], horizontal: true });
            }
        } else if (fixedGateCount !== 0 && pts3D.length >= 3) {
            const totalSegs = pts3D.length - 1;
            for (let k = 1; k !== fixedGateCount + 1; k++) {
                const idx = Math.min(totalSegs, Math.round((k * totalSegs) / fixedGateCount));
                const prevIdx = Math.max(0, idx - 1);
                const nextIdx = Math.min(totalSegs, idx + 1);
                gateNodes.push({
                    center: pts3D[idx],
                    prev: pts3D[prevIdx],
                    next: pts3D[nextIdx === idx ? prevIdx : nextIdx],
                    horizontal: false
                });
            }
        } else {
            for (let i = 0; i !== pts3D.length - 1; i++) {
                const pA = pts3D[i];
                const pB = pts3D[i + 1];
                const segLen = Cesium.Cartesian3.distance(pA, pB);
                if (Math.max(segLen, 0.3) === 0.3) continue;

                const gateCount = Math.max(1, Math.floor(segLen / 3.5));
                for (let g = 1; g !== gateCount + 1; g++) {
                    const gateCenter = Cesium.Cartesian3.lerp(pA, pB, g / gateCount, new Cesium.Cartesian3());
                    gateNodes.push({ center: gateCenter, prev: pA, next: pB, horizontal: false });
                }
            }
        }

        // 통과 전: 밝고 진한 메탈릭 실버/화이트 톤
        const activeFillColor = new Cesium.Color(0.95, 0.97, 1.0, 0.92);
        const activeOutlineColor = new Cesium.Color(0.25, 0.30, 0.38, 0.95);
        const subFillColor = new Cesium.Color(0.84, 0.88, 0.94, 0.84);
        const subOutlineColor = new Cesium.Color(0.32, 0.37, 0.45, 0.85);

        const totalGatesInStage = gateNodes.length;
        gateNodes.forEach((gn, idx) => {
            const { outerPts, innerPts } = buildTaperedCrescentRing(gn.center, gn.prev, gn.next, gateRadius, gn.horizontal);
            const isFirst = (idx === 0);
            const isLastInStage = (idx === totalGatesInStage - 1);

            const hierarchy = new Cesium.PolygonHierarchy(
                outerPts,
                [new Cesium.PolygonHierarchy(innerPts.slice().reverse())]
            );
            const polyEnt = viewer.entities.add({
                id: `GCS_TS1_GATE_${ Date.now() }_${ idx }_${ Math.random().toString(36).slice(2, 5) }`,
                polygon: {
                hierarchy: new Cesium.CallbackProperty(() => hierarchy, false),
                perPositionHeight: true,
                material: isFirst ? activeFillColor : subFillColor,
                outline: true,
                outlineColor: isFirst ? activeOutlineColor : subOutlineColor,
                outlineWidth: 1.5
            }
});
        targetEntityList.push(polyEnt);
        window._gcsActiveGateList.push({
            entity: polyEnt,
            center: gn.center,
            isHorizontal: Boolean(gn.horizontal),
            isLastInStage,
            createdAt: performance.now(),
            minDistSeen: 9999,
            passed: false,
            failed: false
        });
    });
}

viewer.scene.requestRender();
setTimeout(() => { if (viewer && !viewer.isDestroyed()) viewer.scene.requestRender(); }, 120);
setTimeout(() => { if (viewer && !viewer.isDestroyed()) viewer.scene.requestRender(); }, 300);
};

// (게이트 통과 판정 · 다음 링 동기화)
(function startGatePassMonitorLoop() {
    if (window._gcsGateMonitorStarted) return;
    window._gcsGateMonitorStarted = true;

    const activeFillColor = new Cesium.Color(0.95, 0.97, 1.0, 0.92);
    const activeOutlineColor = new Cesium.Color(0.25, 0.30, 0.38, 0.95);
    const passedFillColor = new Cesium.Color(0.45, 0.49, 0.55, 0.34);
    const passedOutlineColor = new Cesium.Color(0.30, 0.34, 0.40, 0.40);
    const failedFillColor = new Cesium.Color(0.95, 0.28, 0.28, 0.65);
    const failedOutlineColor = new Cesium.Color(0.80, 0.15, 0.15, 0.85);

    setInterval(function () {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
        if (!Array.isArray(window._gcsActiveGateList) || window._gcsActiveGateList.length === 0) return;

        let dronePos = null;
        let droneAlt = 0;
        if (window._gcsManualPoseRef && window._gcsManualPoseRef.active) {
            const mp = window._gcsManualPoseRef;
            droneAlt = mp.alt + 0.35;
            dronePos = Cesium.Cartesian3.fromDegrees(mp.lon, mp.lat, droneAlt);
        } else if (window._isClass1AutoFlightActive && window._gcsSingleDronePose) {
            const sp = window._gcsSingleDronePose;
            droneAlt = sp.alt + 0.35;
            dronePos = Cesium.Cartesian3.fromDegrees(sp.lon, sp.lat, droneAlt);
        }
        if (!dronePos) return;

        const viewer = ws3d.viewer;
        const now = performance.now();

        const nextIdx = window._gcsActiveGateList.findIndex(g => g && !g.passed && !g.failed);
        if (nextIdx !== -1) {
            const targetGate = window._gcsActiveGateList[nextIdx];
            if ((now - (targetGate.createdAt || 0)) >= 300) {
                const gateCarto = Cesium.Cartographic.fromCartesian(targetGate.center);
                const dist3D = Cesium.Cartesian3.distance(dronePos, targetGate.center);
                const altDiff = Math.abs(droneAlt - gateCarto.height);

                const isPassed = targetGate.isHorizontal
                    ? (Math.max(dist3D, 1.4) === 1.4 && Math.max(altDiff, 0.7) === 0.7)
                    : (Math.max(dist3D, 1.75) === 1.75);

                if (isPassed) {
                    targetGate.passed = true;
                    if (targetGate.entity && targetGate.entity.polygon) {
                        targetGate.entity.polygon.material = passedFillColor;
                        targetGate.entity.polygon.outlineColor = passedOutlineColor;
                    }
                    if (typeof window.playGcsGateSound === "function") {
                        window.playGcsGateSound("PASS");
                    }
                    // if (targetGate.isLastInStage && typeof window.speakGcsVoice === "function") {
                    //     setTimeout(() => window.speakGcsVoice("오케이"), 220);
                    // }

                    const afterGate = window._gcsActiveGateList[nextIdx + 1];
                    if (afterGate && afterGate.entity && afterGate.entity.polygon) {
                        afterGate.entity.polygon.material = activeFillColor;
                        afterGate.entity.polygon.outlineColor = activeOutlineColor;
                    }
                } else {
                    // [핵심 수정] 링 옆을 바짝 스쳐 지나갈 정도(2.5m 이내)로 접근했을 때만 근접 기록
                    if (Math.min(dist3D, 2.5) === dist3D) {
                        if (Math.min(dist3D, targetGate.minDistSeen) === dist3D) {
                            targetGate.minDistSeen = dist3D;
                        }
                    }

                    // 바짝 스쳐 지나간(minDistSeen <= 2.5m) 뒤 통과 못 한 채 3.6m 이상 멀어졌을 때만 불통 처리
                    const isMissed = (Math.max(targetGate.minDistSeen, 2.5) === 2.5) &&
                        (Math.min(dist3D, 3.6) === 3.6);

                    if (isMissed) {
                        targetGate.failed = true;
                        if (targetGate.entity && targetGate.entity.polygon) {
                            targetGate.entity.polygon.material = failedFillColor;
                            targetGate.entity.polygon.outlineColor = failedOutlineColor;
                        }
                        if (typeof window.playGcsGateSound === "function") {
                            window.playGcsGateSound("FAIL");
                        }
                    }
                }
            }
        }

        viewer.scene.requestRender();
    }, 50);
})();

// (1~9단계별 가이드라인 · 게이트링 선 출력)
window.renderStage3DGuideLine = function (stageKey) {
    if (!stageKey || typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;

    const hasDrawn12 = window._gcsStage12GuideDrawn &&
        Array.isArray(window._gcsStageGuideEntities) &&
        window._gcsStageGuideEntities.length > 0;

    if ((stageKey === "STAGE_1" || stageKey === "STAGE_2") && hasDrawn12) {
        window._gcsCurrentGuideStageKey = stageKey;
        return;
    }

    window._gcsCurrentGuideStageKey = stageKey;
    window.clearStage3DGuideLines();

    const viewer = ws3d.viewer;
    const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
    const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");
    if (!homeNode) return;

    const baseLon = parseFloat(homeNode.lon);
    const baseLat = parseFloat(homeNode.lat);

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
        window.build3DVolumetricGuide(viewer, pts3D, color, window._gcsStageGuideEntities, {
            showGates: !dashed,
            gateRadius: 0.75
        });
        for (let i = 0; i < pts3D.length - 1; i++) {
            window._gcsActiveGuideSegments.push({ a: pts3D[i], b: pts3D[i + 1] });
        }
    };

    const flightCfg = window._gcsClass1FlightConfig || { stdAltOffset: 4.0, triangleDir: "3OCLOCK" };
    const STD = parseFloat(flightCfg.stdAltOffset) || 4.0;
    const PEAK = STD + 7.5;
    const EMERG = STD + 2.0;

    if (stageKey !== "STAGE_1" && stageKey !== "STAGE_2") {
        window._gcsStage12GuideDrawn = false;
    }

    if (stageKey === "STAGE_1" || stageKey === "STAGE_2") {
        addGuidePolyline([to3D(0, 0, 0.05), to3D(0, 0, STD)], Cesium.Color.SPRINGGREEN, 5.0);
        window._gcsStage12GuideDrawn = (window._gcsStageGuideEntities.length > 0);
    } else if (stageKey === "STAGE_3") {
        addGuidePolyline([to3D(0, 0, STD), to3D(7.5, 0, STD)], Cesium.Color.CYAN, 5.0);
    } else if (stageKey === "STAGE_4") {
        addGuidePolyline([to3D(7.5, 0, STD), to3D(47.5, 0, STD), to3D(7.5, 0, STD)], Cesium.Color.YELLOW, 5.0);
    } else if (stageKey === "STAGE_5") {
        const triPts = (flightCfg.triangleDir === "9OCLOCK")
            ? [to3D(7.5, 0, STD), to3D(7.5, -7.5, STD), to3D(7.5, 0, PEAK), to3D(7.5, 7.5, STD), to3D(7.5, 0, STD)]
            : [to3D(7.5, 0, STD), to3D(7.5, 7.5, STD), to3D(7.5, 0, PEAK), to3D(7.5, -7.5, STD), to3D(7.5, 0, STD)];

        window.build3DVolumetricGuide(viewer, triPts, Cesium.Color.AQUA, window._gcsStageGuideEntities, {
            showGates: true,
            gateRadius: 0.75
        });
        for (let i = 0; i < triPts.length - 1; i++) {
            window._gcsActiveGuideSegments.push({ a: triPts[i], b: triPts[i + 1] });
        }

        const stageSnapshot = window._gcsCurrentGuideStageKey;
        setTimeout(() => {
            if (window._gcsCurrentGuideStageKey !== stageSnapshot) return;
            if (!window.getGcsGuideLineOptions().solid3D) return;

            const is9OClock = (flightCfg.triangleDir === "9OCLOCK");
            const climbRight = is9OClock ? -7.5 : 7.5;
            const descRight = is9OClock ? 7.5 : -7.5;

            const build45TwistedTaperSlope = (startRightM, endRightM, startAlt, endAlt, slopeColor) => {
                const twistRad = Cesium.Math.toRadians(45);
                const wideHalf = 1.2, narrowHalf = 0.12;
                const dxWide = wideHalf * Math.cos(twistRad), dzWide = wideHalf * Math.sin(twistRad);
                const dxNarrow = narrowHalf * Math.cos(twistRad), dzNarrow = narrowHalf * Math.sin(twistRad);

                const slopeEnt = viewer.entities.add({
                    id: `GCS_TS1_SLOPE_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    polygon: {
                        hierarchy: new Cesium.PolygonHierarchy([
                            to3D(7.5 + dxWide, startRightM, startAlt + dzWide),
                            to3D(7.5 - dxWide, startRightM, Math.max(1.0, startAlt - dzWide)),
                            to3D(7.5 - dxNarrow, endRightM, endAlt - dzNarrow),
                            to3D(7.5 + dxNarrow, endRightM, endAlt + dzNarrow)
                        ]),
                        perPositionHeight: true,
                        material: slopeColor.withAlpha(0.28),
                        outline: true,
                        outlineColor: slopeColor.withAlpha(0.85),
                        outlineWidth: 1.5
                    }
                });
                window._gcsStageGuideEntities.push(slopeEnt);
            };

            build45TwistedTaperSlope(climbRight, 0, STD, PEAK, Cesium.Color.CYAN);
            build45TwistedTaperSlope(descRight, 0, STD, PEAK, Cesium.Color.GOLD);
            viewer.scene.requestRender();
        }, 40);
    } else if (stageKey === "STAGE_6") {
        const ringPts = [];
        for (let deg = 180; deg <= 540; deg += 30) {
            const rad = Cesium.Math.toRadians(deg);
            ringPts.push(to3D(7.5 + 7.5 * Math.cos(rad), 7.5 * Math.sin(rad), STD));
        }
        window.build3DVolumetricGuide(viewer, ringPts, Cesium.Color.SPRINGGREEN, window._gcsStageGuideEntities, {
            showGates: true,
            gateRadius: 0.75,
            fixedGateCount: 12
        });
        for (let i = 0; i < ringPts.length - 1; i++) {
            window._gcsActiveGuideSegments.push({ a: ringPts[i], b: ringPts[i + 1] });
        }
    } else if (stageKey === "STAGE_7") {
        addGuidePolyline([to3D(0, 0, STD), to3D(0, 0, EMERG)], Cesium.Color.ORANGERED, 5.0);
        addGuidePolyline([to3D(0, 0, EMERG), to3D(0, -7.5, 1.5)], Cesium.Color.ORANGERED, 5.0);
        addGuidePolyline([to3D(0, -7.5, 1.5), to3D(0, -7.5, 0.05)], Cesium.Color.ORANGERED, 5.0);
    } else if (stageKey === "STAGE_8") {
        addGuidePolyline([to3D(0, -7.5, 0.05), to3D(0, -7.5, STD)], Cesium.Color.GOLD, 5.0);
        addGuidePolyline([to3D(0, -7.5, STD), to3D(0, 0, STD)], Cesium.Color.GOLD, 5.0);
        addGuidePolyline([to3D(0, 0, STD), to3D(0, 0, 0.05)], Cesium.Color.GOLD, 5.0);
    } else if (stageKey === "STAGE_9") {
        addGuidePolyline([to3D(0, 0, 0.05), to3D(0, 0, STD)], Cesium.Color.DEEPSKYBLUE, 5.0);
        addGuidePolyline([to3D(0, 0, STD), to3D(7.5, 7.5, STD), to3D(0, 0, STD)], Cesium.Color.DEEPSKYBLUE, 5.0);
        addGuidePolyline([to3D(0, 0, STD), to3D(0, 0, 0.05)], Cesium.Color.DEEPSKYBLUE, 5.0);
    }

    viewer.scene.requestRender();
};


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

    function bindClass1MainButton() {
        const legacyGenBtn = document.getElementById("btn_generate_class1_course");
        if (legacyGenBtn) legacyGenBtn.remove();

        Array.from(document.querySelectorAll("button")).forEach(b => {
            if (b.id !== "btn_run_class1_autofly" && (b.textContent || "").includes("1종 실기코스 자동생성")) {
                b.remove();
            }
        });

        const optBtn = document.getElementById("btn_run_class1_autofly") ||
            Array.from(document.querySelectorAll("button")).find(b =>
                (b.textContent || "").includes("비행경로 최적화") || (b.textContent || "").includes("1종실기 자율비행 실시")
            );

        if (optBtn && optBtn.id !== "btn_run_class1_autofly") {
            optBtn.id = "btn_run_class1_autofly";
            optBtn.textContent = "🎓 1종실기 자율비행 실시";
        }
    }

    if (!window._isClass1GlobalClickBound) {
        window._isClass1GlobalClickBound = true;
        document.addEventListener("click", function (e) {
            const btn = e.target.closest("#btn_run_class1_autofly") ||
                Array.from(document.querySelectorAll("button")).find(b => b.contains(e.target) && (b.textContent || "").includes("1종실기 자율비행"));
            if (!btn) return;

            e.stopImmediatePropagation();
            e.preventDefault();

            if (isAutoRunning) {
                window.stopClass1AutonomousFlight(false);
            } else {
                window.openClass1AutoFlightConfigModal();
            }
        }, true);
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", bindClass1MainButton);
    } else {
        bindClass1MainButton();
    }
    setTimeout(bindClass1MainButton, 500);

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

        window.UnifiedCourseModal.open({
            mode: 'AUTO',
            onConfirm: (cfg) => {
                window._gcsClass1FlightConfig = {
                    stdAltOffset: cfg.useInspectAlt ? 4.0 : cfg.baseAlt,
                    targetBaseAlt: cfg.baseAlt,
                    useInspectAlt: Boolean(cfg.useInspectAlt),
                    triangleDir: cfg.triangleDir
                };
                window.runClass1AutonomousFlight(window._gcsClass1FlightConfig);
            }
        });
    };

    // [2/3] 패널 제어 · 상황바(Playback Bar) · 로터 애니메이션 제어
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

            const rightSideBtn = document.getElementById("btn-right-panel-side-tab");
            if (rightSideBtn && !window._isRightPanelCollapsed) {
                rightSideBtn.click();
                didAutoCollapseRight = true;
            }

            if (typeof window.setVirtualGamepadAutoDisplayMode === "function") {
                window.setVirtualGamepadAutoDisplayMode(true);
            }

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

            if (typeof window.setVirtualGamepadAutoDisplayMode === "function") {
                window.setVirtualGamepadAutoDisplayMode(false);
            }
        }
    }

    function showClass1PlaybackBar(list) {
        const bar = document.getElementById("gcs_class1_playback_bar");
        if (!bar) return;

        if (Array.isArray(list) && list.length > 2) {
            window._lastClass1CourseBackup = list.map(n => Object.assign({}, n));
        }

        const triggerReplayAtStageOrIndex = (targetStage, targetSliderIdx) => {
            const curList = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];

            // [수정] 연동비행·수동비행 중 상황바 클릭 시 실제 40단계 코스 인덱스(삼각·원주·착륙 가이드 포함)로 전환
            const isLiveOrManualActive = Boolean(
                (window.FlightLogUI && window.FlightLogUI.isRecording) ||
                (window.gcsManualFlightCourse && window.gcsManualFlightCourse.active) ||
                window._isManualStepGuideActive
            );
            if (isLiveOrManualActive) {
                const jumpTarget = targetStage ? targetStage : (Number(targetSliderIdx) || 1);
                if (typeof window.jumpManualCourseToStep === "function") {
                    window.jumpManualCourseToStep(jumpTarget);
                }
                return;
            }
            // ▲ [여기까지 추가]

            if (isAutoRunning) {
                if (targetStage) {
                    const foundIdx = curList.findIndex(w => w && w.stageKey === targetStage);
                    if (foundIdx >= 1) jumpTargetIndex = foundIdx;
                } else if (typeof targetSliderIdx === "number" && targetSliderIdx >= 1) {
                    jumpTargetIndex = targetSliderIdx;
                }
                return;
            }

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
            setTimeout(() => { jumpTargetIndex = startIdx; }, 30);
        };

        if (!bar.dataset.bound) {
            bar.dataset.bound = "true";
            bar.querySelectorAll(".c1-stage-jump-btn").forEach(btn => {
                btn.addEventListener("click", () => {
                    triggerReplayAtStageOrIndex(btn.getAttribute("data-stage"), null);
                });
            });

            bar.querySelectorAll(".c1-spd-btn").forEach(btn => {
                btn.addEventListener("click", () => {
                    const nextSpd = parseInt(btn.getAttribute("data-spd"), 10) || 1;
                    simSpeedMultiplier = nextSpd;
                    window._gcsManualSpeedMultiplier = nextSpd;
                    bar.querySelectorAll(".c1-spd-btn").forEach(b => {
                        const active = parseInt(b.getAttribute("data-spd"), 10) === nextSpd;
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
                const minGripX = 48, minGripY = 38;
                const nextL = Math.max(-(bar.offsetWidth - minGripX), Math.min(host.clientWidth - minGripX, origLeft + (e.clientX - startX)));
                const nextT = Math.max(0, Math.min(host.clientHeight - minGripY, origTop + (e.clientY - startY)));
                bar.style.setProperty("left", nextL + "px", "important");
                bar.style.setProperty("top", nextT + "px", "important");
            });
            document.addEventListener("mouseup", () => { isBarDragging = false; });
        }

        simSpeedMultiplier = 1;
        window._gcsManualSpeedMultiplier = 1;
        bar.querySelectorAll(".c1-spd-btn").forEach(b => {
            b.style.display = "";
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
        if (typeof window.ensurePlaybackBar40Segments === "function") {
            window.ensurePlaybackBar40Segments(bar);
        }
        const lbl = bar.querySelector("#c1-pb-label");
        const num = bar.querySelector("#c1-pb-step-num");
        const slider = bar.querySelector("#c1-pb-slider");
        if (lbl) lbl.textContent = `🎓 ${labelText}`;
        if (num) num.textContent = `${wpIdx} / ${totalSteps}`;
        if (slider && document.activeElement !== slider) {
            slider.value = String(wpIdx);
        }
        bar.querySelectorAll(".c1-seg-cell").forEach(cell => {
            const idx = parseInt(cell.dataset.step, 10);
            if (idx === wpIdx) cell.style.background = "#38bdf8";
            else if (idx < wpIdx) cell.style.background = "#0284c7";
            else cell.style.background = "#1e293b";
        });
        bar.querySelectorAll(".c1-stage-jump-btn").forEach(btn => {
            const isCurrent = btn.getAttribute("data-stage") === activeStageKey;
            btn.style.background = isCurrent ? "#0284c7" : "#1e293b";
            btn.style.borderColor = isCurrent ? "#38bdf8" : "#334155";
            btn.style.color = isCurrent ? "#ffffff" : "#94a3b8";
            btn.style.boxShadow = isCurrent ? "0 3px 0 #38bdf8" : "none";
        });
    }
    function setSingleDroneRotorState(viewer, droneEnt, isSpinning) {
        const spin = Boolean(isSpinning);
        window._gcsPropSpinActive = spin;
        if (viewer && viewer.clock) viewer.clock.shouldAnimate = spin;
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

    // ### [3/3] `runClass1AutonomousFlight` · `stopClass1AutonomousFlight` · `[Part 10]` 닫기

    window.runClass1AutonomousFlight = function (flightConfig) {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) {
            showPortToast("⚠️ 3D 지도가 아직 초기화되지 않았습니다.", true);
            return;
        }
        const viewer = ws3d.viewer;
        const activeCfg = flightConfig || window._gcsClass1FlightConfig || { stdAltOffset: 4.0, triangleDir: "3OCLOCK" };
        if (typeof window.generateClass1TestCourseWaypoints === "function") {
            const ok = window.generateClass1TestCourseWaypoints(activeCfg);
            if (ok === false) return;
        }
        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");
        if (!homeNode || list.length < 2) {
            showPortToast("⚠️ 1종 실기코스 웨이포인트 생성에 실패했습니다.", true);
            return;
        }
        window._isClass1AutoFlightActive = true;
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

        const toDel = [];
        viewer.entities.values.forEach(ent => {
            if (!ent || ent === groundDrone) return;
            const idStr = String(ent.id || "");
            if (ent.model || idStr.includes("SITL")) toDel.push(ent);
        });
        toDel.forEach(ent => viewer.entities.remove(ent));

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
        // 1) 좌·우 패널 축소 및 HUD 레이아웃 전환을 먼저 완료 (캔버스 리사이즈 선행)
        window.gcsManualFlightOverrideActive = true;
        setAutoFlightPanelsAndHud(true);
        showClass1PlaybackBar(list);

        const btn = document.getElementById("btn_run_class1_autofly");
        if (btn) {
            btn.textContent = "⏹ 자율비행 중지";
            btn.style.background = "linear-gradient(135deg, #dc2626, #b91c1c)";
            btn.style.borderColor = "#f87171";
        }

        // 1단계 시동 ON + 이륙 가이드라인·게이트링 선(先) 출력
        setSingleDroneRotorState(viewer, groundDrone, true);
        if (typeof window.renderStage3DGuideLine === "function") {
            window.renderStage3DGuideLine("STAGE_1");
        }

        let wpIdx = 1;
        let hoverRemainSec = 0;
        let twitchElapsedSec = 0;
        let isDisarmWaiting = false;
        let lastAnnouncedStep = -1;
        let lastAnnouncedStageKey = "STAGE_1"; // [원본 수정] 선 출력한 STAGE_1을 stepFlight 첫 프레임에서 다시 지우는 중복 방지
        let lastFrameTime = performance.now();


        function stepFlight(now) {
            if (stopRequested || !isAutoRunning) return;
            const rawDt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000.0));
            lastFrameTime = now;
            const dt = rawDt * simSpeedMultiplier;

            if (window._gcsViewpointMode === "FPV" && typeof window.applyFpvCameraPose === "function") {
                window.applyFpvCameraPose();
            }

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

            if (lastAnnouncedStep !== wpIdx) {
                lastAnnouncedStep = wpIdx;
                isDisarmWaiting = false;
                twitchElapsedSec = 0;
                hoverRemainSec = targetWp.hoverSec || 0;
                if (targetWp.armOnStart) setSingleDroneRotorState(viewer, groundDrone, true);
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
                ? parseFloat(targetWp.heading_deg) : curHdgDeg;

            const mPerDegLat = 111320.0;
            const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(curLat));
            const dEast = (tLon - curLon) * mPerDegLon;
            const dNorth = (tLat - curLat) * mPerDegLat;
            const dUp = tAlt - curAlt;
            const dist3D = Math.hypot(dEast, dNorth, dUp);

            let hdgDiff = ((tHdgDeg - curHdgDeg + 540) % 360) - 180;
            if (targetWp.turnDir === -1 && hdgDiff > 0.5) hdgDiff -= 360;
            else if (targetWp.turnDir === 1 && hdgDiff < -0.5) hdgDiff += 360;

            const turnRateDeg = String(targetWp.address || "").includes("원주") ? 45.0 : 80.0;
            const moveSpeed = targetWp.stepSpeed || 2.5;
            let pitchAnimRad = 0.0, rollAnimRad = 0.0, yawTwitchDeg = 0.0;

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
                        if (phase < 1.0) pitchAnimRad = Math.sin((phase / 1.0) * Math.PI * 2) * Cesium.Math.toRadians(16);
                        else if (phase < 2.0) rollAnimRad = Math.sin(((phase - 1.0) / 1.0) * Math.PI * 2) * Cesium.Math.toRadians(16);
                        else yawTwitchDeg = -Math.sin(((phase - 2.0) / 1.0) * Math.PI * 2) * 20.0;
                    } else {
                        if (targetWp.disarmOnArrive && !isDisarmWaiting) {
                            isDisarmWaiting = true;
                            setSingleDroneRotorState(viewer, groundDrone, false);
                        }
                        if (hoverRemainSec > 0) hoverRemainSec = Math.max(0, hoverRemainSec - dt);
                        else wpIdx++;
                    }
                }
            }

            const renderHdgDeg = (curHdgDeg + yawTwitchDeg + 360) % 360;
            const finalRenderAlt = curAlt + (cfg.SKID_GROUND_OFFSET_M || 0.0);
            window._gcsSingleDronePose = {
                lon: curLon, lat: curLat, alt: finalRenderAlt,
                headingDeg: renderHdgDeg, pitchRad: pitchAnimRad, rollRad: rollAnimRad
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
                active: true, lon: curLon, lat: curLat, alt: curAlt,
                heading: Cesium.Math.toRadians(renderHdgDeg)
            };
            const relAlt = Math.max(0, curAlt - baseGroundH);
            const hubPos = Cesium.Cartesian3.fromDegrees(curLon, curLat, curAlt + (cfg.HUB_CENTER_OFFSET_M || 0.35));
            const dropEnt = viewer.entities.getById("GCS_MANUAL_DROP_LINE");
            if (dropEnt) {
                dropEnt.show = true;
                dropEnt.position = Cesium.Cartesian3.fromDegrees(curLon, curLat, baseGroundH + 0.08);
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
            
            // if (spdEl) spdEl.textContent = `dist3D > 0.05 ? ${(moveSpeed * simSpeedMultiplier).toFixed(1)} m / s : "0.0 m/s"`;
            // 수정 권장
            if (spdEl) spdEl.textContent = dist3D > 0.05 ? `${(moveSpeed * simSpeedMultiplier).toFixed(1)} m/s` : "0.0 m/s";
            
            const bodyRad = Cesium.Math.toRadians(curHdgDeg);
            let rcFwd = 0, rcRight = 0, rcClimb = 0, rcYaw = 0;
            if (dist3D > 0.05) {
                const dirE = dEast / dist3D, dirN = dNorth / dist3D, dirU = dUp / dist3D;
                rcFwd = dirN * Math.cos(bodyRad) + dirE * Math.sin(bodyRad);
                rcRight = -dirN * Math.sin(bodyRad) + dirE * Math.cos(bodyRad);
                rcClimb = dirU;
            }
            if (Math.abs(hdgDiff) > 0.8) rcYaw = Math.sign(hdgDiff) * Math.min(1.0, Math.abs(hdgDiff) / 30.0);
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
                    stateBadge = isDisarmWaiting ? `[시동정지 ${hoverRemainSec.toFixed(1)}s]` : `[정지 ${hoverRemainSec.toFixed(1)}s]`;
                }
                groundDrone.label.text = `🎓 ${stepTitle}${stateBadge} (${relAlt.toFixed(1)}, ${curAlt.toFixed(1)})`;
                groundDrone.label.fillColor = isDisarmWaiting
                    ? Cesium.Color.LIGHTGRAY
                    : (targetWp.flightMode === "ATTI" ? Cesium.Color.YELLOW : Cesium.Color.SPRINGGREEN);
            }
            viewer.scene.requestRender();
            runnerRafId = requestAnimationFrame(stepFlight);
        }

        // 3) 가이드라인과 게이트링이 화면에 완전히 렌더링된 뒤(350ms 후) 프로펠러 시동 및 이륙 시작
        setTimeout(() => {
            if (stopRequested || !isAutoRunning) return;
            setSingleDroneRotorState(viewer, groundDrone, true);
            lastFrameTime = performance.now();
            runnerRafId = requestAnimationFrame(stepFlight);
        }, 350);
    };

    window.stopClass1AutonomousFlight = function (completed = false) {
        stopRequested = true;
        isAutoRunning = false;
        window._isClass1AutoFlightActive = false;
        window._isClass1CompactHudActive = false;
        window.gcsManualFlightOverrideActive = false;
        window.gcsLockFixedCameraDuringCourse = false;
        window._gcsLiveAutoPose = null;
        if (window._gcsManualPoseRef) window._gcsManualPoseRef.active = false;
        if (runnerRafId) {
            cancelAnimationFrame(runnerRafId);
            runnerRafId = null;
        }
        window._gcsViewpointMode = "OPERATOR";
        document.querySelectorAll('input[type="radio"], input[type="checkbox"]').forEach(el => {
            const lbl = (el.closest("label")?.textContent || el.parentElement?.textContent || "").trim();
            if (el.id === "chk-view-fpv" || el.value === "FPV" || lbl.includes("1인칭")) el.checked = false;
            if (el.id === "chk-view-operator" || el.value === "OPERATOR" || (lbl.includes("조종자") && !lbl.includes("가상"))) el.checked = true;
        });
        if (typeof window.syncGcsViewpointMode === "function") window.syncGcsViewpointMode("OPERATOR");
        const curList = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        if (curList.length > 2) window._lastClass1CourseBackup = curList.map(n => Object.assign({}, n));
        const homeNode = curList.find(n => n && String(n.id).toLowerCase() === "home");
        const lineSelect = document.getElementById("drone-line-select");
        const activePortId = (homeNode && homeNode.portId) || (lineSelect ? lineSelect.value : "");
        setAutoFlightPanelsAndHud(false);
        if (typeof window.updateSitlToggleButtonsUI === "function") window.updateSitlToggleButtonsUI();
        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
            const groundDrone = ws3d.viewer.entities.getById("GCS_HOME_GROUND_DRONE_MODEL");
            setSingleDroneRotorState(ws3d.viewer, groundDrone, false);
        }
        if (typeof window.clearStage3DGuideLines === "function") window.clearStage3DGuideLines();
        const btn = document.getElementById("btn_run_class1_autofly");
        if (btn) {
            btn.textContent = "🎓 1종실기 자율비행 실시";
            btn.style.background = "linear-gradient(135deg, #2563eb, #1d4ed8)";
            btn.style.borderColor = "#60a5fa";
        }
        window._gcsSingleDronePose = null;
        window._lastRenderedGroundLayoutKey = null;
        window._lastGroundRenderSignature = "";
        if (typeof window.resetGamepadManualOverride === "function") window.resetGamepadManualOverride();
        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
            ["GCS_HOME_GROUND_DRONE_MODEL", "GCS_MANUAL_HEADING_LINE", "GCS_MANUAL_DROP_LINE"].forEach(id => {
                const ent = ws3d.viewer.entities.getById(id);
                if (ent) ws3d.viewer.entities.remove(ent);
            });
            window.gcsSimulatedDroneEntity = null;
        }
        if (activePortId && typeof window.onSelectDroneLine === "function") {
            window.onSelectDroneLine(activePortId);
        } else {
            if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
            if (typeof window.restoreSavedPortCameraView === "function") window.restoreSavedPortCameraView(false);
        }
        showPortToast(completed
            ? "🏁 1종 실기 자율비행이 완료되어 라인카드 초기 상태로 복귀했습니다."
            : "⏹ 1종 실기코스 자율비행이 중지되었습니다.", !completed);
    };
})();



// =========================================================================
// [Part 11] 구형 SITL [AUTO] 라벨 차단 + 시설배치도·드론 영구 보존 실드 + 부팅 후 바닥 접지 재정렬
// =========================================================================
(function fixInitialLine1PadGroundingAndLegacySitl() {
    // 1. 페이지 로드 직후에도 구형 SITL [AUTO] 라벨 즉시 정리
    const cleanOldSitl = () => {
        if (typeof window.purgeLegacySitlAutoLabels === "function") {
            window.purgeLegacySitlAutoLabels();
        }
    };
    cleanOldSitl();
    setTimeout(cleanOldSitl, 800);
    setTimeout(cleanOldSitl, 2500);

    // 2. entities.add / remove / removeAll 단일 통합 후킹 (구형 SITL 차단 + 시설배치도·드론 보존 + 중복 ID 방지)
    const hookTimer = setInterval(() => {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || !ws3d.viewer.entities) return;
        clearInterval(hookTimer);

        const entities = ws3d.viewer.entities;
        if (entities._isLegacySitlBlocked) return;

        // 보호 대상(고정 시설배치도 및 대기 드론) 판별 헬퍼 — 단계별 동적 가이드는 정상 교체 허용
        const isProtectedFacilityOrDrone = (ent) => {
            if (!ent) return false;
            const id = String(ent.id || "");

            // [Part 11] isProtectedFacilityOrDrone 내부의 동적 가이드 제외 조건에 아래 5줄 추가
            if (
                id.startsWith("GCS_TS1_LINE_") ||
                id.startsWith("GCS_TS1_VOL_") ||
                id.startsWith("GCS_TS1_CYL_") ||
                id.startsWith("GCS_TS1_SLOPE_") ||
                id.startsWith("GCS_TS1_GATE_") ||
                id.includes("STEP") ||
                id.includes("MANUAL") ||
                id.includes("REPLAY") ||
                id.includes("GATE") ||
                id.includes("GUIDE")
            ) {
                return false;
            }

            const isCore = (
                id === "GCS_HOME_GROUND_DRONE_MODEL" ||
                id.startsWith("GCS_HOME_GROUND_") ||
                id.startsWith("GCS_TS1_")
            );
            if (!isCore) return false;

            if (document.body.style.cursor === "crosshair" || window._lastRenderedGroundLayoutKey === null) {
                return false;
            }
            const list = (window.GcsApp?.state?.waypointList) || window.waypointList || [];
            const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");
            if (!homeNode || homeNode.isHomeCard === true || homeNode.portId === "home_unique_slot") {
                return false;
            }
            return true;
        };

        const origRemove = entities.remove.bind(entities);
        const origRemoveAll = entities.removeAll.bind(entities);
        const origAdd = entities.add.bind(entities);

        entities.remove = function (ent) {
            if (isProtectedFacilityOrDrone(ent)) {
                ent.show = true;
                return false;
            }
            return origRemove(ent);
        };

        entities.removeAll = function () {
            const preserved = entities.values.filter(e => isProtectedFacilityOrDrone(e));
            if (preserved.length === 0) return origRemoveAll();
            entities.values.filter(e => !isProtectedFacilityOrDrone(e)).forEach(e => origRemove(e));
        };

        entities.add = function (opt) {
            if (opt && opt.id !== "GCS_HOME_GROUND_DRONE_MODEL") {
                const idStr = String(opt.id || "");
                const lblText = (opt.label && typeof opt.label.text === "string") ? opt.label.text : "";
                if (idStr.includes("SITL") || lblText.includes("SITL") || lblText.includes("16.8V")) {
                    return null;
                }
            }
            // 동일 ID 엔티티가 이미 존재하면 중복 RuntimeError 원천 방지
            if (opt && opt.id) {
                const existing = entities.getById(opt.id);
                if (existing) {
                    if (opt.id === "GCS_HOME_GROUND_DRONE_MODEL") {
                        existing.show = true;
                        return existing;
                    }
                    origRemove(existing);
                }
            }
            return origAdd(opt);
        };

        entities._isLegacySitlBlocked = true;
        entities._isFacilityAndDroneProtected = true;
    }, 200);

    // 3. 초기 부팅 시 VWorld 지형 타일 스트리밍 완료 직후 1라인 바닥 접지 재계산
    let groundFixDone = false;
    const groundFixTimer = setInterval(() => {
        if (groundFixDone) {
            clearInterval(groundFixTimer);
            return;
        }
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || !ws3d.viewer.scene || !ws3d.viewer.scene.globe) return;

        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");
        if (!homeNode || homeNode.isHomeCard === true || homeNode.portId === "home_unique_slot") return;

        const lon = parseFloat(homeNode.lon);
        const lat = parseFloat(homeNode.lat);
        if (isNaN(lon) || isNaN(lat)) return;

        const sampledH = ws3d.viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(lon, lat));
        if (sampledH !== undefined && !isNaN(sampledH) && Math.abs(sampledH) > 0.1) {
            const exactGroundH = Math.round(sampledH * 10) / 10;
            const prevH = parseFloat(homeNode.roofBase) || 0;

            if (Math.abs(exactGroundH - prevH) >= 0.3) {
                homeNode.roofBase = exactGroundH;
                homeNode.alt = exactGroundH + 10;
                homeNode.altitude_Z = exactGroundH + 10;

                if (window.GCS_DRONE_MODEL_CFG) {
                    window.GCS_DRONE_MODEL_CFG.LOCKED_PAD_GROUND_ALT = exactGroundH;
                }
                window._lastRenderedGroundLayoutKey = null;

                if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
                if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
            }
            groundFixDone = true;
            clearInterval(groundFixTimer);
        }
    }, 500);
})();




// =========================================================================
// [Part 12] 시설배치도 클릭 시 H(X,Y 평행이동) & E(H기준 회전) 미세조정 패널 및 DB 저장
// =========================================================================
(function initGroundLayoutFineTuner() {
    const LAYOUT_ENTITY_IDS = new Set([
        'GCS_HOME_GROUND_TRIANGLE',
        'GCS_HOME_GROUND_SQUARE_2X2',
        'GCS_HOME_GROUND_HEADING_DOT',
        'GCS_HOME_GROUND_HEADING_LINE',
        'GCS_HOME_GROUND_PORT_TITLE',
        'GCS_HOME_GROUND_DRONE_MODEL',
        'GCS_MANUAL_DROP_LINE',
        'GCS_MANUAL_HEADING_LINE',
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
    ]);

    let deltaXMeters = 0.0;
    let deltaYMeters = 0.0;
    let originBackup = null;

    function getActiveHomeNode() {
        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        return list.find(n => n && String(n.id).toLowerCase() === "home") || null;
    }

    function ensureFineTunerModal() {
        let panel = document.getElementById("gcs_layout_finetune_panel");
        if (panel) return panel;

        panel = document.createElement("div");
        panel.id = "gcs_layout_finetune_panel";
        panel.style.cssText = [
            "position:fixed", "right:24px", "bottom:84px", "z-index:99999",
            "width:330px", "background:rgba(15, 23, 42, 0.96)",
            "border:1.5px solid #38bdf8", "border-radius:10px",
            "box-shadow:0 12px 32px rgba(0,0,0,0.65)",
            "color:#f8fafc", "font-family:'Malgun Gothic',sans-serif",
            "padding:12px 14px", "display:none", "user-select:none"
        ].join(";");

        panel.innerHTML = `
            <div id="ft-drag-header" style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #334155; padding-bottom:8px; margin-bottom:10px; cursor:move;">
                <div style="font-size:13px; font-weight:800; color:#38bdf8;">📐 시설배치도 정밀 미세조정</div>
                <button id="ft-close-btn" type="button" style="background:none; border:none; color:#94a3b8; font-size:15px; font-weight:bold; cursor:pointer; padding:0 4px;">✕</button>
            </div>
            <div id="ft-port-badge" style="font-size:11.5px; color:#fde047; font-weight:700; margin-bottom:10px; background:rgba(30,41,59,0.9); padding:5px 8px; border-radius:6px; border:1px solid #334155;">
                대상 포트: #1라인
            </div>
            <div style="background:#1e293b; border:1px solid #334155; border-radius:8px; padding:9px 10px; margin-bottom:9px;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:7px;">
                    <span style="font-size:12px; font-weight:800; color:#34d399;">1️⃣ H 기준 위치 이동 (전체)</span>
                    <span id="ft-xy-readout" style="font-size:11px; color:#cbd5e1; font-family:monospace;">X: 0.0m | Y: 0.0m</span>
                </div>
                <div style="display:flex; align-items:center; justify-content:space-between; gap:4px; margin-bottom:6px;">
                    <span style="font-size:11.5px; font-weight:700; color:#e2e8f0; width:46px;">X (좌/우)</span>
                    <div style="display:flex; gap:3px; flex:1; justify-content:flex-end;">
                        <button type="button" class="ft-move-btn" data-dx="-1.0" data-dy="0" style="padding:4px 6px; font-size:11px; font-weight:700; background:#0f172a; color:#f8fafc; border:1px solid #475569; border-radius:4px; cursor:pointer;">◀1m</button>
                        <button type="button" class="ft-move-btn" data-dx="-0.1" data-dy="0" style="padding:4px 7px; font-size:11px; font-weight:800; background:#0284c7; color:#fff; border:1px solid #38bdf8; border-radius:4px; cursor:pointer;">◀0.1m</button>
                        <button type="button" class="ft-move-btn" data-dx="0.1" data-dy="0" style="padding:4px 7px; font-size:11px; font-weight:800; background:#0284c7; color:#fff; border:1px solid #38bdf8; border-radius:4px; cursor:pointer;">0.1m▶</button>
                        <button type="button" class="ft-move-btn" data-dx="1.0" data-dy="0" style="padding:4px 6px; font-size:11px; font-weight:700; background:#0f172a; color:#f8fafc; border:1px solid #475569; border-radius:4px; cursor:pointer;">1m▶</button>
                    </div>
                </div>
                <div style="display:flex; align-items:center; justify-content:space-between; gap:4px;">
                    <span style="font-size:11.5px; font-weight:700; color:#e2e8f0; width:46px;">Y (전/후)</span>
                    <div style="display:flex; gap:3px; flex:1; justify-content:flex-end;">
                        <button type="button" class="ft-move-btn" data-dx="0" data-dy="-1.0" style="padding:4px 6px; font-size:11px; font-weight:700; background:#0f172a; color:#f8fafc; border:1px solid #475569; border-radius:4px; cursor:pointer;">▼1m</button>
                        <button type="button" class="ft-move-btn" data-dx="0" data-dy="-0.1" style="padding:4px 7px; font-size:11px; font-weight:800; background:#059669; color:#fff; border:1px solid #34d399; border-radius:4px; cursor:pointer;">▼0.1m</button>
                        <button type="button" class="ft-move-btn" data-dx="0" data-dy="0.1" style="padding:4px 7px; font-size:11px; font-weight:800; background:#059669; color:#fff; border:1px solid #34d399; border-radius:4px; cursor:pointer;">0.1m▲</button>
                        <button type="button" class="ft-move-btn" data-dx="0" data-dy="1.0" style="padding:4px 6px; font-size:11px; font-weight:700; background:#0f172a; color:#f8fafc; border:1px solid #475569; border-radius:4px; cursor:pointer;">1m▲</button>
                    </div>
                </div>
            </div>
            <div style="background:#1e293b; border:1px solid #334155; border-radius:8px; padding:9px 10px; margin-bottom:10px;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:7px;">
                    <span style="font-size:12px; font-weight:800; color:#fbbf24;">2️⃣ E 방향 회전 (H 중심축)</span>
                    <span id="ft-rot-readout" style="font-size:11.5px; color:#fde047; font-weight:800; font-family:monospace;">203.0° (SW)</span>
                </div>
                <div style="display:flex; gap:4px; justify-content:space-between;">
                    <button type="button" class="ft-rot-btn" data-ddeg="-1.0" style="flex:1; padding:5px 0; font-size:11px; font-weight:700; background:#0f172a; color:#f8fafc; border:1px solid #475569; border-radius:4px; cursor:pointer;">↺ -1.0°</button>
                    <button type="button" class="ft-rot-btn" data-ddeg="-0.1" style="flex:1; padding:5px 0; font-size:11px; font-weight:800; background:#d97706; color:#fff; border:1px solid #fbbf24; border-radius:4px; cursor:pointer;">↺ -0.1°</button>
                    <button type="button" class="ft-rot-btn" data-ddeg="0.1" style="flex:1; padding:5px 0; font-size:11px; font-weight:800; background:#d97706; color:#fff; border:1px solid #fbbf24; border-radius:4px; cursor:pointer;">+0.1° ↻</button>
                    <button type="button" class="ft-rot-btn" data-ddeg="1.0" style="flex:1; padding:5px 0; font-size:11px; font-weight:700; background:#0f172a; color:#f8fafc; border:1px solid #475569; border-radius:4px; cursor:pointer;">+1.0° ↻</button>
                </div>
            </div>
            <div style="display:flex; gap:6px;">
                <button id="ft-reset-btn" type="button" style="flex:1; padding:7px 0; font-size:12px; font-weight:700; background:#334155; color:#e2e8f0; border:1px solid #475569; border-radius:6px; cursor:pointer;">↩ 되돌리기</button>
                <button id="ft-save-btn" type="button" style="flex:2; padding:7px 0; font-size:12.5px; font-weight:800; background:linear-gradient(135deg,#059669,#10b981); color:#ffffff; border:1px solid #34d399; border-radius:6px; cursor:pointer;">💾 미세조정 저장</button>
            </div>
        `;

        document.body.appendChild(panel);

        let dragging = false, sx = 0, sy = 0, origL = 0, origT = 0;
        const header = panel.querySelector("#ft-drag-header");
        header.addEventListener("mousedown", (e) => {
            if (e.target.id === "ft-close-btn") return;
            dragging = true;
            const r = panel.getBoundingClientRect();
            sx = e.clientX;
            sy = e.clientY;
            origL = r.left;
            origT = r.top;
            panel.style.right = "auto";
            panel.style.bottom = "auto";
            panel.style.left = origL + "px";
            panel.style.top = origT + "px";
            e.preventDefault();
        });
        document.addEventListener("mousemove", (e) => {
            if (!dragging) return;
            panel.style.left = Math.max(8, Math.min(window.innerWidth - panel.offsetWidth - 8, origL + (e.clientX - sx))) + "px";
            panel.style.top = Math.max(8, Math.min(window.innerHeight - panel.offsetHeight - 8, origT + (e.clientY - sy))) + "px";
        });
        document.addEventListener("mouseup", () => { dragging = false; });

        panel.querySelectorAll(".ft-move-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                const dx = parseFloat(btn.getAttribute("data-dx")) || 0;
                const dy = parseFloat(btn.getAttribute("data-dy")) || 0;
                applyLayoutTranslation(dx, dy);
            });
        });

        panel.querySelectorAll(".ft-rot-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                const ddeg = parseFloat(btn.getAttribute("data-ddeg")) || 0;
                applyLayoutRotation(ddeg);
            });
        });

        panel.querySelector("#ft-close-btn").addEventListener("click", () => {
            panel.style.display = "none";
            clearOrthoCrosshairGuides();
        });

        panel.querySelector("#ft-reset-btn").addEventListener("click", () => {
            const homeNode = getActiveHomeNode();
            if (!homeNode || !originBackup) return;
            homeNode.lon = originBackup.lon;
            homeNode.lat = originBackup.lat;
            homeNode.heading_deg = originBackup.headingDeg;
            homeNode.heading_rad = Cesium.Math.toRadians(originBackup.headingDeg);
            homeNode.heading_H = homeNode.heading_rad;
            homeNode.fixedCourseHeading = originBackup.headingDeg;
            deltaXMeters = 0.0;
            deltaYMeters = 0.0;
            syncCardAndRedraw(homeNode);
            showPortToast("↩ 미세조정 전 원래 위치·각도로 되돌렸습니다.");
        });

        panel.querySelector("#ft-save-btn").addEventListener("click", () => {
            saveFineTunedLayoutToServer();
        });

        return panel;
    }

    function updateFineTunerReadout(homeNode) {
        const panel = document.getElementById("gcs_layout_finetune_panel");
        if (!panel || !homeNode) return;

        const badge = panel.querySelector("#ft-port-badge");
        const xyEl = panel.querySelector("#ft-xy-readout");
        const rotEl = panel.querySelector("#ft-rot-readout");

        const pName = homeNode.portName || homeNode.name || "#라인";
        const hdg = ((parseFloat(homeNode.fixedCourseHeading ?? homeNode.heading_deg) || 0) + 360) % 360;
        const dirTxt = typeof window.getCompassDirText === "function" ? window.getCompassDirText(hdg) : "";

        if (badge) badge.textContent = `대상 포트: ${pName}`;
        if (xyEl) xyEl.textContent = `X: ${deltaXMeters >= 0 ? "+" : ""}${deltaXMeters.toFixed(1)}m | Y: ${deltaYMeters >= 0 ? "+" : ""}${deltaYMeters.toFixed(1)}m`;
        if (rotEl) rotEl.textContent = `${hdg.toFixed(1)}° (${dirTxt})`;
    }

    let screenCrosshairRafId = null;

    function clearOrthoCrosshairGuides() {
        if (screenCrosshairRafId) {
            cancelAnimationFrame(screenCrosshairRafId);
            screenCrosshairRafId = null;
        }
        const wrap = document.getElementById("gcs_ft_screen_crosshair");
        if (wrap) wrap.style.display = "none";
    }

    function ensureScreenCrosshairOverlay() {
        let wrap = document.getElementById("gcs_ft_screen_crosshair");
        if (wrap) return wrap;

        const mapHost = document.getElementById("vmap") || document.body;
        if (getComputedStyle(mapHost).position === "static") {
            mapHost.style.position = "relative";
        }

        wrap = document.createElement("div");
        wrap.id = "gcs_ft_screen_crosshair";
        wrap.style.cssText = "position:absolute; inset:0; pointer-events:none; z-index:9998; overflow:hidden; display:none;";

        // 첨부2처럼 화면 끝까지 이어지는 얇고 가는 X/Y 십자선 (1px)
        wrap.innerHTML = `
            <div id="gcs_ft_sc_hline" style="position:absolute; left:0; right:0; top:50%; height:1px; background:rgba(250, 204, 21, 0.85); box-shadow:0 0 2px rgba(0,0,0,0.8);"></div>
            <div id="gcs_ft_sc_vline" style="position:absolute; top:0; bottom:0; left:50%; width:1px; background:rgba(250, 204, 21, 0.85); box-shadow:0 0 2px rgba(0,0,0,0.8);"></div>
            <div id="gcs_ft_sc_ring" style="position:absolute; left:50%; top:50%; width:12px; height:12px; margin:-6px 0 0 -6px; border:1.5px solid #f43f5e; border-radius:50%;"></div>
        `;
        mapHost.appendChild(wrap);
        return wrap;
    }

    function renderOrthoCrosshairGuides() {
        const panel = document.getElementById("gcs_layout_finetune_panel");
        if (!panel || panel.style.display === "none") {
            clearOrthoCrosshairGuides();
            return;
        }

        const wrap = ensureScreenCrosshairOverlay();
        wrap.style.display = "block";

        if (screenCrosshairRafId) cancelAnimationFrame(screenCrosshairRafId);

        const updateCrosshairPosition = () => {
            const p = document.getElementById("gcs_layout_finetune_panel");
            if (!p || p.style.display === "none") {
                clearOrthoCrosshairGuides();
                return;
            }

            const homeNode = getActiveHomeNode();
            if (homeNode && typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
                const viewer = ws3d.viewer;
                const lon = parseFloat(homeNode.lon);
                const lat = parseFloat(homeNode.lat);
                const groundH = (parseFloat(homeNode.roofBase) || 0) + 0.06;
                const worldPos = Cesium.Cartesian3.fromDegrees(lon, lat, groundH);

                const winPos = Cesium.SceneTransforms.worldToWindowCoordinates
                    ? Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, worldPos)
                    : Cesium.SceneTransforms.wgs84ToWindowCoordinates(viewer.scene, worldPos);

                if (winPos) {
                    const hLine = document.getElementById("gcs_ft_sc_hline");
                    const vLine = document.getElementById("gcs_ft_sc_vline");
                    const ring = document.getElementById("gcs_ft_sc_ring");
                    if (hLine) hLine.style.top = `${winPos.y}px`;
                    if (vLine) vLine.style.left = `${winPos.x}px`;
                    if (ring) {
                        ring.style.left = `${winPos.x}px`;
                        ring.style.top = `${winPos.y}px`;
                    }
                }
            }
            screenCrosshairRafId = requestAnimationFrame(updateCrosshairPosition);
        };

        screenCrosshairRafId = requestAnimationFrame(updateCrosshairPosition);
    }


    function syncCardAndRedraw(homeNode) {
        const hdg = ((parseFloat(homeNode.fixedCourseHeading ?? homeNode.heading_deg) || 0) + 360) % 360;
        const hdgInput = document.getElementById("gcs_port_cam_heading");
        const hdgDirEl = document.getElementById("gcs_port_heading_dir");
        if (hdgInput) hdgInput.value = Number(hdg.toFixed(1));
        if (hdgDirEl && typeof window.getCompassDirText === "function") {
            hdgDirEl.textContent = window.getCompassDirText(hdg);
        }

        window._lastRenderedGroundLayoutKey = null;
        if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
        if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
        renderOrthoCrosshairGuides(homeNode);
        updateFineTunerReadout(homeNode);
    }

    function applyLayoutTranslation(dxRightM, dyForwardM) {
        const homeNode = getActiveHomeNode();
        if (!homeNode) return;

        const curLon = parseFloat(homeNode.lon);
        const curLat = parseFloat(homeNode.lat);
        const hdgDeg = ((parseFloat(homeNode.fixedCourseHeading ?? homeNode.heading_deg) || 0) + 360) % 360;
        const headRad = Cesium.Math.toRadians(hdgDeg);

        const dNorth = dyForwardM * Math.cos(headRad) - dxRightM * Math.sin(headRad);
        const dEast = dyForwardM * Math.sin(headRad) + dxRightM * Math.cos(headRad);

        const mPerDegLat = 111320.0;
        const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(curLat));

        homeNode.lon = Number((curLon + (dEast / mPerDegLon)).toFixed(8));
        homeNode.lat = Number((curLat + (dNorth / mPerDegLat)).toFixed(8));

        deltaXMeters = Number((deltaXMeters + dxRightM).toFixed(2));
        deltaYMeters = Number((deltaYMeters + dyForwardM).toFixed(2));

        syncCardAndRedraw(homeNode);
    }

    function applyLayoutRotation(deltaDeg) {
        const homeNode = getActiveHomeNode();
        if (!homeNode) return;

        const curHdg = parseFloat(homeNode.fixedCourseHeading ?? homeNode.heading_deg) || 0;
        const nextHdg = ((Number((curHdg + deltaDeg).toFixed(2)) % 360) + 360) % 360;

        homeNode.heading_deg = nextHdg;
        homeNode.heading_rad = Cesium.Math.toRadians(nextHdg);
        homeNode.heading_H = homeNode.heading_rad;
        homeNode.fixedCourseHeading = nextHdg;

        syncCardAndRedraw(homeNode);
    }

    function saveFineTunedLayoutToServer() {
        const homeNode = getActiveHomeNode();
        if (!homeNode) return;

        const ports = loadSavedPorts();
        const lineSelect = document.getElementById("drone-line-select");
        const targetId = homeNode.portId || (lineSelect ? lineSelect.value : "");
        const idx = ports.findIndex(p => p.id === targetId);

        if (idx < 0) {
            showPortToast("⚠️ 먼저 포트 카드의 [💾 저장]을 눌러 포트를 등록한 뒤 미세조정해 주세요.", true);
            return;
        }

        const finalHdg = ((Number(parseFloat(homeNode.fixedCourseHeading ?? homeNode.heading_deg).toFixed(2)) % 360) + 360) % 360;
        ports[idx].lon = parseFloat(homeNode.lon);
        ports[idx].lat = parseFloat(homeNode.lat);
        ports[idx].heading_deg = finalHdg;

        savePortsToStorage(ports);

        if (window._gcsImmutablePortCam && window._gcsImmutablePortCam.portId === targetId) {
            window._gcsImmutablePortCam.lon = ports[idx].lon;
            window._gcsImmutablePortCam.lat = ports[idx].lat;
            window._gcsImmutablePortCam.headingDeg = finalHdg;
        }

        originBackup = {
            lon: ports[idx].lon,
            lat: ports[idx].lat,
            headingDeg: finalHdg
        };
        deltaXMeters = 0.0;
        deltaYMeters = 0.0;
        updateFineTunerReadout(homeNode);

        showPortToast(`✅ [${ports[idx].name}] 시설배치도 위치·각도 미세조정이 저장되었습니다.`);
    }

    // [확장 API] 향후 실제 드론 GPS 좌표/방위각 수신 시 시설배치도 자동 정렬
    window.applyDroneGpsAutoAlignToCourse = function (gpsLon, gpsLat, gpsHeadingDeg, autoSave = false) {
        const homeNode = getActiveHomeNode();
        if (!homeNode || isNaN(parseFloat(gpsLon)) || isNaN(parseFloat(gpsLat))) return false;

        homeNode.lon = Number(parseFloat(gpsLon).toFixed(8));
        homeNode.lat = Number(parseFloat(gpsLat).toFixed(8));
        if (!isNaN(parseFloat(gpsHeadingDeg))) {
            const normHdg = ((Number(parseFloat(gpsHeadingDeg).toFixed(2)) % 360) + 360) % 360;
            homeNode.heading_deg = normHdg;
            homeNode.heading_rad = Cesium.Math.toRadians(normHdg);
            homeNode.heading_H = homeNode.heading_rad;
            homeNode.fixedCourseHeading = normHdg;
        }
        syncCardAndRedraw(homeNode);
        if (autoSave) saveFineTunedLayoutToServer();
        return true;
    };

    window.openGroundLayoutFineTuner = function () {
        const homeNode = getActiveHomeNode();
        if (!homeNode || isHomeCardItem(homeNode)) return;

        const panel = ensureFineTunerModal();
        deltaXMeters = 0.0;
        deltaYMeters = 0.0;
        originBackup = {
            lon: parseFloat(homeNode.lon),
            lat: parseFloat(homeNode.lat),
            headingDeg: parseFloat(homeNode.fixedCourseHeading ?? homeNode.heading_deg) || 0
        };
        updateFineTunerReadout(homeNode);
        panel.style.display = "block";
        renderOrthoCrosshairGuides(homeNode);
    };

    function bindLayoutClickDetector() {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || !ws3d.viewer.scene) {
            setTimeout(bindLayoutClickDetector, 400);
            return;
        }
        const viewer = ws3d.viewer;
        if (viewer.scene.canvas._isLayoutFineTunerBound) return;
        viewer.scene.canvas._isLayoutFineTunerBound = true;

        const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
        handler.setInputAction(function (click) {
            if (window._isClass1AutoFlightActive) return;
            const picked = viewer.scene.pick(click.position);
            if (!picked || !picked.id) return;

            const entId = String(picked.id.id || "");
            if (LAYOUT_ENTITY_IDS.has(entId) || entId.startsWith("GCS_TS1_") || entId.startsWith("GCS_HOME_GROUND_")) {
                window.openGroundLayoutFineTuner();
            }
        }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
    }

    bindLayoutClickDetector();
})();


// =========================================================================
// [Part 13] 다중 비행장(그룹) DB 조회 및 '+' 추가 모달 연동
// =========================================================================
(function initDroneGroupManager() {
    window.loadDroneGroupsFromServer = async function (selectGroupId = "") {
        const groupSelect = document.getElementById("drone-group-select");
        if (!groupSelect) return;

        try {
            const res = await fetch("/api/gcs/groups");
            if (!res.ok) return;
            const groups = await res.json();
            if (!Array.isArray(groups) || groups.length === 0) return;

            const prevVal = selectGroupId || groupSelect.value || "sedong";
            groupSelect.innerHTML = "";
            groups.forEach(g => {
                const opt = document.createElement("option");
                opt.value = g.group_id;
                opt.textContent = g.group_name;
                groupSelect.appendChild(opt);
            });

            if (groups.some(g => g.group_id === prevVal)) {
                groupSelect.value = prevVal;
            } else {
                groupSelect.value = groups[0].group_id;
            }
        } catch (e) {
            console.warn("비행장 그룹 목록 조회 실패:", e);
        }
    };

    document.addEventListener("DOMContentLoaded", async () => {
        const urlGroup = (new URLSearchParams(window.location.search).get("group") || "").trim();
        await window.loadDroneGroupsFromServer(urlGroup);

        if (urlGroup) {
            const gSel = document.getElementById("drone-group-select");
            if (gSel) gSel.value = urlGroup;
            if (typeof window.fetchAndApplyPortsFromServer === "function") {
                await window.fetchAndApplyPortsFromServer(urlGroup);
            }
        }

        // await window.loadDroneGroupsFromServer();

        const modal = document.getElementById("gcs_add_group_modal");
        const openBtn = document.getElementById("btn-open-add-group");
        const closeBtn = document.getElementById("btn-close-add-group");
        const cancelBtn = document.getElementById("btn-cancel-add-group");
        const submitBtn = document.getElementById("btn-submit-add-group");
        const nameInput = document.getElementById("input-new-group-name");
        const idInput = document.getElementById("input-new-group-id");

        const closeModal = () => {
            if (modal) modal.style.display = "none";
            if (nameInput) nameInput.value = "";
            if (idInput) idInput.value = "";
        };

        if (openBtn && modal) {
            openBtn.addEventListener("click", () => {
                modal.style.display = "flex";
                if (nameInput) nameInput.focus();
            });
        }
        if (closeBtn) closeBtn.addEventListener("click", closeModal);
        if (cancelBtn) cancelBtn.addEventListener("click", closeModal);

        // 영문 소문자·숫자·언더바 외 특수문자 자동 정제
        if (idInput) {
            idInput.addEventListener("input", () => {
                idInput.value = idInput.value.toLowerCase().replace(/[^a-z0-9_-]/g, "");
            });
        }

        if (submitBtn) {
            submitBtn.addEventListener("click", async () => {
                const gName = nameInput ? nameInput.value.trim() : "";
                const gId = idInput ? idInput.value.trim().toLowerCase() : "";

                if (!gName || !gId) {
                    showPortToast("⚠️ 비행장 이름과 그룹 ID를 모두 입력해 주세요.", true);
                    return;
                }

                try {
                    const res = await fetch("/api/gcs/groups", {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "X-Admin-Token": window.GCS_AUTH ? window.GCS_AUTH.getToken() : ""
                        },
                        body: JSON.stringify({ group_id: gId, group_name: gName })
                    });
                    const result = await res.json();
                    if (!res.ok) {
                        showPortToast(`⚠️ ${result.detail || "그룹 추가에 실패했습니다."}`, true);
                        return;
                    }

                    closeModal();
                    await window.loadDroneGroupsFromServer(gId);
                    await window.fetchAndApplyPortsFromServer(gId);
                    showPortToast(`✅ '${gName}(${gId})' 비행장이 추가되었습니다.`);
                } catch (err) {
                    showPortToast("⚠️ 서버 통신 오류로 비행장을 추가하지 못했습니다.", true);
                }
            });
        }
    });
})();


// =========================================================================
// [Part 15] 조종자관점 <-> 1인칭(FPV) 드론 추적 시점 전환 (시동·이륙 즉시 추적)
// =========================================================================
(function initViewpointModeManager() {
    window._gcsViewpointMode = "OPERATOR"; // "OPERATOR" | "FPV"
    let fpvPreRenderListener = null;

    function getActiveFlightDronePose() {
        // 1순위: 리플레이 재생 중인 드론
        if (window._isGcsReplayActive && typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
            const repEnt = ws3d.viewer.entities.getById("GCS_REPLAY_DRONE_MODEL");
            if (repEnt && repEnt.position) {
                const pos = repEnt.position.getValue(ws3d.viewer.clock.currentTime);
                if (pos) {
                    const c = Cesium.Cartographic.fromCartesian(pos);
                    const readout = document.getElementById("replay-telemetry-readout")?.textContent || "";
                    const m = readout.match(/헤딩:\s*(\d+)/);
                    return {
                        lon: Cesium.Math.toDegrees(c.longitude),
                        lat: Cesium.Math.toDegrees(c.latitude),
                        alt: c.height,
                        heading: m ? parseFloat(m[1]) : 0,
                        pitch: -14
                    };
                }
            }
        }

        // 2순위: 1종 실기 자율비행 중인 드론
        if (window._isClass1AutoFlightActive && window._gcsSingleDronePose) {
            const sp = window._gcsSingleDronePose;
            if (!isNaN(parseFloat(sp.lon)) && !isNaN(parseFloat(sp.lat))) {
                return {
                    lon: parseFloat(sp.lon),
                    lat: parseFloat(sp.lat),
                    alt: parseFloat(sp.alt) || 0,
                    heading: parseFloat(sp.headingDeg) || 0,
                    pitch: -14
                };
            }
        }

        // 3순위: 수동조종(gamepad.js) 중인 드론
        if (window._gcsManualPoseRef && window._gcsManualPoseRef.active) {
            const mp = window._gcsManualPoseRef;
            if (!isNaN(parseFloat(mp.lon)) && !isNaN(parseFloat(mp.lat))) {
                const hdgDeg = ((Cesium.Math.toDegrees(mp.heading || 0) % 360) + 360) % 360;
                return {
                    lon: parseFloat(mp.lon),
                    lat: parseFloat(mp.lat),
                    alt: parseFloat(mp.alt) || 0,
                    heading: hdgDeg,
                    pitch: -14
                };
            }
        }

        // 4순위: 대기 중인 포트(Home) 위 드론 후방 시점
        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");
        if (homeNode) {
            const cfg = window.GCS_DRONE_MODEL_CFG || {};
            const baseAlt = (typeof cfg.LOCKED_PAD_GROUND_ALT === "number" && !isNaN(cfg.LOCKED_PAD_GROUND_ALT))
                ? cfg.LOCKED_PAD_GROUND_ALT
                : (parseFloat(homeNode.roofBase) || 0);
            return {
                lon: parseFloat(homeNode.lon),
                lat: parseFloat(homeNode.lat),
                alt: baseAlt,
                heading: parseFloat(homeNode.fixedCourseHeading ?? homeNode.heading_deg) || 0,
                pitch: -14
            };
        }
        return null;
    }

    // =========================================================================
    // [관점 통합 제어] 조종자(OPERATOR) / 45도 상공뷰(FOLLOW_45) / 1인칭(FPV)
    // =========================================================================
    window._gcsViewpointMode = window._gcsViewpointMode || "OPERATOR";
    window._gcsCameraGimbalPitchOffsetDeg = 0; // CH8 조종기 다이얼로 조절되는 상하 틸트 오프셋(도)

    window.applyFollow45CameraPose = function () {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || typeof Cesium === "undefined") return;
        const viewer = ws3d.viewer;
        const pose = window._gcsManualPoseRef;
        if (!pose || isNaN(pose.lon) || isNaN(pose.lat)) return;

        // -45도 중심 + CH8 조종기 다이얼(-45° ~ +90° 오프셋 -> 최종 -85° ~ +45° 범위)
        const offset = Number(window._gcsCameraGimbalPitchOffsetDeg) || 0;
        const targetPitchDeg = Math.max(-85, Math.min(45, -45 + offset));

        const slantRangeM = 26.0;
        let backDistM = 24.0;
        let heightOffsetM = 0.0;

        if (targetPitchDeg <= 0) {
            // 하향 시선(-85° ~ 0°): 드론 뒤 대각선 위에서 내려다봄
            const absRad = Cesium.Math.toRadians(Math.abs(targetPitchDeg));
            backDistM = slantRangeM * Math.cos(absRad);
            heightOffsetM = slantRangeM * Math.sin(absRad);
        } else {
            // 상향 시선(0° ~ +45°): 드론 뒤 24m 거리에서 주탑/고층 상단을 치켜올려 봄 (수면/지면 침범 방지)
            const upRad = Cesium.Math.toRadians(targetPitchDeg);
            backDistM = slantRangeM * Math.cos(upRad);
            heightOffsetM = -Math.min(2.5, slantRangeM * Math.sin(upRad) * 0.15);
        }

        const mPerDegLat = 111320.0;
        const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(pose.lat));

        const camLon = pose.lon - (backDistM * Math.sin(pose.heading)) / mPerDegLon;
        const camLat = pose.lat - (backDistM * Math.cos(pose.heading)) / mPerDegLat;
        const camAlt = pose.alt + 0.4 + heightOffsetM;

        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
        viewer.camera.setView({
            destination: Cesium.Cartesian3.fromDegrees(camLon, camLat, camAlt),
            orientation: {
                heading: pose.heading,
                pitch: Cesium.Math.toRadians(targetPitchDeg),
                roll: 0.0
            }
        });
    };

    window.applyFpvCameraPose = function () {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || typeof Cesium === "undefined") return;
        const viewer = ws3d.viewer;
        const pose = window._gcsManualPoseRef;
        if (!pose || isNaN(pose.lon) || isNaN(pose.lat)) return;

        // 1인칭 관점: -10도 중심 + CH8 조종기 다이얼 -> 최종 -85° ~ +45° 짐벌 틸트
        const offset = Number(window._gcsCameraGimbalPitchOffsetDeg) || 0;
        const targetPitchDeg = Math.max(-85, Math.min(45, -10 + offset));

        const mPerDegLat = 111320.0;
        const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(pose.lat));
        const noseAheadM = 0.8;
        const camLon = pose.lon + (noseAheadM * Math.sin(pose.heading)) / mPerDegLon;
        const camLat = pose.lat + (noseAheadM * Math.cos(pose.heading)) / mPerDegLat;

        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
        viewer.camera.setView({
            destination: Cesium.Cartesian3.fromDegrees(camLon, camLat, pose.alt + 0.45),
            orientation: {
                heading: pose.heading,
                pitch: Cesium.Math.toRadians(targetPitchDeg),
                roll: 0.0
            }
        });
    };

    window.setGcsViewpointMode = function (mode) {
        window._gcsViewpointMode = mode;
        const radio = document.querySelector(`input[name="gcs_viewpoint_mode"][value="${mode}"]`);
        if (radio) radio.checked = true;

        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || typeof Cesium === "undefined") return;
        const viewer = ws3d.viewer;

        if (mode === "FOLLOW_45") {
            if (window.TourSidebarMgr) window.TourSidebarMgr.stopOrbit();
            window.applyFollow45CameraPose();
            viewer.scene.requestRender();
            return;
        }

        if (mode === "FPV") {
            if (window.TourSidebarMgr) window.TourSidebarMgr.stopOrbit();
            window.applyFpvCameraPose();
            viewer.scene.requestRender();
            return;
        }

        // "OPERATOR" (조종자 고정 시점)
        if (window._isTourFreeCameraMode === true) {
            const pose = window._gcsManualPoseRef;
            if (pose && pose.lon && pose.lat) {
                const mLat = 111320.0;
                const mLon = 111320.0 * Math.cos(Cesium.Math.toRadians(pose.lat));
                const backLon = pose.lon - (20.0 * Math.sin(pose.heading)) / mLon;
                const backLat = pose.lat - (20.0 * Math.cos(pose.heading)) / mLat;
                viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
                viewer.camera.setView({
                    destination: Cesium.Cartesian3.fromDegrees(backLon, backLat, pose.alt + 10.0),
                    orientation: {
                        heading: pose.heading,
                        pitch: Cesium.Math.toRadians(-25.0),
                        roll: 0.0
                    }
                });
            }
            viewer.scene.requestRender();
            return;
        }

        if (typeof window.restoreOperatorCameraView === "function") {
            window.restoreOperatorCameraView();
        }
    };

    document.querySelectorAll('input[name="gcs_viewpoint_mode"]').forEach(radio => {
        radio.addEventListener("change", function () {
            if (this.checked) window.setGcsViewpointMode(this.value);
        });
    });

    function bindFpvPreRenderHook() {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || !ws3d.viewer.scene) {
            setTimeout(bindFpvPreRenderHook, 200);
            return;
        }
        const scene = ws3d.viewer.scene;
        if (fpvPreRenderListener) {
            scene.preRender.removeEventListener(fpvPreRenderListener);
        }
        fpvPreRenderListener = function () {
            if (window._gcsViewpointMode === "FPV") {
                window.applyFpvCameraPose();
            }
        };
        scene.preRender.addEventListener(fpvPreRenderListener);
        window.applyFpvCameraPose();
        scene.requestRender();
    }

    function stopFpvCameraTracking() {
        if (fpvPreRenderListener && typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.scene) {
            ws3d.viewer.scene.postRender.removeEventListener(fpvPreRenderListener);
            fpvPreRenderListener = null;
        }
        if (!window._isClass1AutoFlightActive && typeof window.restoreSavedPortCameraView === "function") {
            window.restoreSavedPortCameraView(true);
        }
    }

    window.syncGcsViewpointMode = function (mode) {
        window._gcsViewpointMode = (mode === "FPV") ? "FPV" : "OPERATOR";
        if (window._gcsViewpointMode === "FPV") {
            bindFpvPreRenderHook();
        } else {
            stopFpvCameraTracking();
        }
    };

    // 어떤 id/name 구조의 '관점: 조종자 / 1인칭 관점' 버튼이라도 텍스트까지 검사하여 100% 감지
    document.addEventListener("change", (e) => {
        const el = e.target;
        if (!el || el.tagName !== "INPUT") return;

        const labelText = (el.closest("label")?.textContent || el.parentElement?.textContent || "").trim();
        const isFpv = el.id === "chk-view-fpv" || el.value === "FPV" || labelText.includes("1인칭");
        const isOp = el.id === "chk-view-operator" || el.value === "OPERATOR" || (labelText.includes("조종자") && !labelText.includes("가상"));

        if (isFpv && el.checked) {
            window.syncGcsViewpointMode("FPV");
            if (typeof showPortToast === "function") showPortToast("🚁 1인칭(FPV) 드론 추적 관점으로 전환되었습니다.");
        } else if (isOp && el.checked) {
            window.syncGcsViewpointMode("OPERATOR");
            if (typeof showPortToast === "function") showPortToast("👁️ 조종자 관점으로 전환되었습니다.");
        }
    }, true);

    // 시설 라디오 버튼(포트 / 드론 / VTOL) 변경 시 배치도 즉시 갱신
    document.addEventListener("change", (e) => {
        const radio = e.target;
        if (!radio || radio.name !== "gcs_port_facility_type" || !radio.checked) return;
        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
        const homeNode = list.find(n => n && n.id === "Home");
        if (homeNode) {
            homeNode.facilityType = radio.value;
            window._lastRenderedGroundLayoutKey = null;
            if (typeof window.rebuildGcsPipelineAndLabels === "function") {
                window.rebuildGcsPipelineAndLabels();
            }
        }
    });
})();