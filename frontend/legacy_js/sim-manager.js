const DRONE_LINE_MAP = {
    sejong: ['1라인', '2라인', '3라인', '4라인', '5라인']
};

// 1. 각 라인별 기본 좌표 (초기 화면에 WP가 없을 때 사용할 좌표 - 실제 현장 좌표로 수정 가능)
const SEJONG_LINE_PRESETS = {
    line_1: { lon: 126.75985979639863, lat: 37.40585020244508, name: '세종드론 1라인' }, // 현재 뷰 Home
    line_2: { lon: 126.76016191932028, lat: 37.40573738416584, name: '세종드론 2라인' }, // WP 1 위치
    line_3: { lon: 126.76052250013656, lat: 37.40561364759677, name: '세종드론 3라인' }, // WP 2 위치
    line_4: { lon: 126.76084420785085, lat: 37.40546411317746, name: '세종드론 4라인' }, // WP 3 위치
    line_5: { lon: 126.75946762431398, lat: 37.40523996636276, name: '세종드론 5라인' }
};


function getLineStorageKey(lineKey) {
    const groupSelect = document.getElementById('drone-group-select');
    const group = groupSelect ? groupSelect.value : 'sejong';
    return `gcs_home_${group}_${lineKey}`;
}

// 기체 기수(headingDeg)가 화면 상단 12시 방향을 향하도록 카메라 시점 정렬 (첨부 이미지 구도: 높이 26m, 각도 10°)
function flyCameraToHeading12OClock(lon, lat, baseHeight, headingDeg, instant = false) {
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;

    const viewer = ws3d.viewer;
    const headRad = Cesium.Math.toRadians(headingDeg || 0);
    const currentPitchDeg = Cesium.Math.toDegrees(viewer.camera.pitch);
    const is2DTopView = (window.isGcsCameraCurrently2D === true || currentPitchDeg <= -75.0);

    viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);

    if (is2DTopView) {
        const dest2D = Cesium.Cartesian3.fromDegrees(lon, lat, baseHeight + 50.0);
        const ori2D = { heading: headRad, pitch: Cesium.Math.toRadians(-90.0), roll: 0.0 };
        instant ? viewer.camera.setView({ destination: dest2D, orientation: ori2D })
                : viewer.camera.flyTo({ destination: dest2D, orientation: ori2D, duration: 0.6 });
    } else {
        // 첨부 이미지 기준: 우측 하단 '내려다보는 높이 26m', '각도 10°'
        const camHeightOffset = 18.0;
        const pitchDeg = -10.0;
        const backDistMeters = 55.0;

        const metersPerDegLat = 111320.0;
        const metersPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(lat));

        const offsetLat = (backDistMeters * Math.cos(headRad)) / metersPerDegLat;
        const offsetLon = (backDistMeters * Math.sin(headRad)) / metersPerDegLon;

        const dest3D = Cesium.Cartesian3.fromDegrees(lon - offsetLon, lat - offsetLat, baseHeight + camHeightOffset);
        const ori3D = { heading: headRad, pitch: Cesium.Math.toRadians(pitchDeg), roll: 0.0 };

        instant ? viewer.camera.setView({ destination: dest3D, orientation: ori3D })
                : viewer.camera.flyTo({ destination: dest3D, orientation: ori3D, duration: 0.6 });
    }
}
// 라인 선택 시 저장된 개별 Home(고도, Heading 포함)을 불러와 12시 방향으로 표시
window.onSelectDroneLine = function (lineKey, isInitialBoot = false) {
    const lineSelect = document.getElementById('drone-line-select');
    if (lineSelect && lineSelect.value !== lineKey) {
        lineSelect.value = lineKey;
    }

    let targetData = null;
    const savedRaw = localStorage.getItem(getLineStorageKey(lineKey));
    if (savedRaw) {
        try { targetData = JSON.parse(savedRaw); } catch (e) { }
    }
    if (!targetData) targetData = SEJONG_LINE_PRESETS[lineKey];
    if (!targetData) return;

    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || !ws3d.viewer.scene || !ws3d.viewer.scene.globe) {
        setTimeout(() => window.onSelectDroneLine(lineKey, isInitialBoot), 300);
        return;
    }

    const scene = ws3d.viewer.scene;
    const lon = parseFloat(targetData.lon);
    const lat = parseFloat(targetData.lat);
    const savedHeadingDeg = (targetData.heading_deg !== undefined && !isNaN(parseFloat(targetData.heading_deg)))
        ? parseFloat(targetData.heading_deg)
        : 0;

    const carto = new Cesium.Cartographic(Cesium.Math.toRadians(lon), Cesium.Math.toRadians(lat));
    const terrainH = scene.globe.getHeight(carto) || 0;

    if (terrainH <= 1) {
        flyCameraToHeading12OClock(lon, lat, 10, savedHeadingDeg, true);
        setTimeout(() => window.onSelectDroneLine(lineKey, isInitialBoot), 450);
        return;
    }

    if (typeof window.clearGcsSimulationResiduals === "function") {
        window.clearGcsSimulationResiduals();
    }

    if (typeof window.triggerGcsCommand === "function") {
        window.triggerGcsCommand(lon, lat, "home");

        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
        const homeNode = list.find(n => n && n.id === "Home");
        if (homeNode) {
            if (targetData.alt) {
                homeNode.alt = parseFloat(targetData.alt);
                homeNode.altitude_Z = homeNode.alt;
            }
            homeNode.heading_deg = savedHeadingDeg;
            homeNode.heading_rad = Cesium.Math.toRadians(savedHeadingDeg);

            if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
            if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
        }
    }

    // 즉시 카메라 정렬 + 초기 로딩 시 map_3d.js의 지연 초기화가 덮어쓰지 못하도록 0.7초 뒤 재확정
    flyCameraToHeading12OClock(lon, lat, terrainH, savedHeadingDeg, isInitialBoot);
    if (isInitialBoot) {
        setTimeout(() => {
            flyCameraToHeading12OClock(lon, lat, terrainH, savedHeadingDeg, true);
        }, 700);
    }
};

// 좌측 Home 카드의 [💾 저장] 버튼 클릭 시 라인별로 독립 저장
document.addEventListener("click", function (e) {
    const saveBtn = e.target.closest(".gcs-home-save-btn");
    if (!saveBtn) return;

    const lineSelect = document.getElementById('drone-line-select');
    const currentLineKey = lineSelect ? lineSelect.value : 'line_1';
    const currentLineText = lineSelect ? lineSelect.options[lineSelect.selectedIndex].text : '1라인';

    const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
    const homeNode = list.find(n => n && n.id === "Home");
    if (!homeNode) return;

    let currentCamHeadingDeg = (homeNode.heading_deg !== undefined && !isNaN(parseFloat(homeNode.heading_deg)))
        ? parseFloat(homeNode.heading_deg)
        : 0;

    if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.camera) {
        currentCamHeadingDeg = Math.round(Cesium.Math.toDegrees(ws3d.viewer.camera.heading)) % 360;
        if (currentCamHeadingDeg < 0) currentCamHeadingDeg += 360;
    }

    homeNode.heading_deg = currentCamHeadingDeg;
    homeNode.heading_rad = Cesium.Math.toRadians(currentCamHeadingDeg);

    const baseH = Math.round(parseFloat(homeNode.roofBase) || 0);
    const payload = {
        id: "Home",
        line: currentLineKey,
        lon: parseFloat(homeNode.lon),
        lat: parseFloat(homeNode.lat),
        alt: parseFloat(homeNode.alt) || (baseH + 10),
        roofBase: baseH,
        address: homeNode.address || `${currentLineText} 출발지`,
        heading_deg: currentCamHeadingDeg
    };

    localStorage.setItem(getLineStorageKey(currentLineKey), JSON.stringify(payload));
    if (currentLineKey === 'line_1') {
        localStorage.setItem("gcs_permanent_home_lock", JSON.stringify(payload));
    }

    if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
    if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();

    setTimeout(() => {
        const refreshedBtn = document.querySelector("#card_waypoint_Home .gcs-home-save-btn");
        if (refreshedBtn) {
            refreshedBtn.innerHTML = `✅ ${currentLineText} 저장됨`;
            refreshedBtn.style.background = "#2ecc71";
            refreshedBtn.style.color = "#fff";
            setTimeout(() => {
                refreshedBtn.innerHTML = "💾 저장";
                refreshedBtn.style.background = "#f1c40f";
                refreshedBtn.style.color = "#000";
            }, 1500);
        }
    }, 30);
}, true);

window.updateDroneLineOptions = function () {
    const groupSelect = document.getElementById('drone-group-select');
    const lineSelect = document.getElementById('drone-line-select');
    if (!groupSelect || !lineSelect) return;

    const lines = DRONE_LINE_MAP[groupSelect.value] || [];
    lineSelect.innerHTML = '';

    lines.forEach((lineName, index) => {
        const option = document.createElement('option');
        option.value = `line_${index + 1}`;
        option.textContent = lineName;
        lineSelect.appendChild(option);
    });

    lineSelect.selectedIndex = 0;
    lineSelect.value = 'line_1';
};

if (typeof window.handleLogin !== 'function') {
    window.handleLogin = function () {
        alert('로그인 창을 호출합니다.');
    };
}

document.addEventListener("DOMContentLoaded", () => {
    window.updateDroneLineOptions();

    const lineSelect = document.getElementById('drone-line-select');
    if (lineSelect) {
        lineSelect.addEventListener('change', function () {
            window._bootForceCorrectDone = true; // 수동 전환 시 부팅 보정 종료
            window.onSelectDroneLine(this.value, false);
        });
    }

    window._bootForceCorrectDone = false;

    const bootGuardTimer = setInterval(() => {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || !ws3d.viewer.scene || !ws3d.viewer.scene.globe) {
            return;
        }
        clearInterval(bootGuardTimer);

        // 1) 초기 1라인 Home 생성 및 1차 시점 정렬
        window.onSelectDroneLine('line_1', false);

        // 2) map_3d.js가 뒤늦게 각도 38도(높이 103m)로 덮어쓸 때마다 감지해서 26m / 10도로 즉시 재정렬
        let fixCount = 0;
        const bootWatcher = setInterval(() => {
            fixCount++;
            if (window._bootForceCorrectDone || fixCount > 25) { // 최대 5초간 감시 후 자동 종료
                clearInterval(bootWatcher);
                return;
            }

            const curPitch = Math.abs(Cesium.Math.toDegrees(ws3d.viewer.camera.pitch));
            // 현재 카메라 각도가 10도(오차 ±3도)가 아니라 38도나 90도로 튀어 있다면 즉시 1라인 시점으로 복구
            if (Math.abs(curPitch - 10.0) > 3.0) {
                window.onSelectDroneLine('line_1', true);
            }
        }, 200);
    }, 200);
});


window.addEventListener('beforeunload', function (event) {
    event.preventDefault();
    event.returnValue = '';
});