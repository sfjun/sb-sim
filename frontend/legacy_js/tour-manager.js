// =========================================================================
// tour-manager.js - 3D 항공 투어 코스 관리, 360도 선회 및 하단 진척바 모듈
// =========================================================================


// 360° 자동 선회 도중에도 Ax7 슬라이더로 카메라 각도를 실시간으로 올렸다 내렸다 할 수 있습니다.
function setExternalPitchDeg(deg) {
    const sp = getActiveSpot();
    if (sp) sp.pitch = Math.max(-88, Math.min(-5, deg));
}

window.TourSidebarMgr = (function () {
    const STORAGE_KEY = "sunbee_tour_spots_v1";
    const JSON_DATA_URL = "/static/data/tour-spots.json";
    const BASE_LAP_SEC = 30;

    // JSON 파일 로드 실패 시 사용할 최소 기본 폴백 데이터
    const FALLBACK_SPOTS = [
        {
            id: "seoul_hangang",
            tag: "도심 3D 랜드마크",
            title: "서울 한강 · 성수 권역 UAM 회랑 투어",
            desc: "한강 수변 회랑과 도심 3D 건물군을 따라 저고도 순항 시점으로 비행합니다.",
            lon: 127.04450,
            lat: 37.53480,
            alt: 180,
            pitch: -25,
            radius: 220
        }
    ];

    let spots = [];
    let activeId = null;
    let editMode = "add";
    let orbitTimer = null;
    let orbitAngle = 0;
    let tourSpeedMultiplier = 1;
    let tourElapsedSec = 0;
    let initialized = false;

    function formatSecMMSS(sec) {
        const s = Math.max(0, Math.floor(sec));
        return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
    }

    function updateProgressUI() {
        const statusEl = document.getElementById("tour-pb-status");
        const pctEl = document.getElementById("tour-pb-pct");
        const fillEl = document.getElementById("tour-pb-fill");
        const pct = Math.min(100, Math.round((orbitAngle / 360) * 100));
        const lapSec = Math.round(BASE_LAP_SEC / tourSpeedMultiplier);

        if (statusEl) {
            statusEl.textContent = "⏱ " + formatSecMMSS(tourElapsedSec) + " / " + formatSecMMSS(lapSec) + " (" + tourSpeedMultiplier + "x)";
        }
        if (pctEl) {
            pctEl.textContent = pct + "% (" + Math.round(orbitAngle) + "°)";
        }
        if (fillEl) {
            fillEl.style.width = pct + "%";
        }
    }

    function applyOrbitFrame(spot, angleDeg) {
        if (!spot || typeof ws3d === "undefined" || !ws3d.viewer || typeof Cesium === "undefined") return;
        const mLat = 111320.0;
        const mLon = 111320.0 * Math.cos(Cesium.Math.toRadians(spot.lat));
        const rad = Cesium.Math.toRadians(angleDeg);

        ws3d.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
        ws3d.viewer.camera.setView({
            destination: Cesium.Cartesian3.fromDegrees(
                spot.lon + (spot.radius * Math.sin(rad)) / mLon,
                spot.lat + (spot.radius * Math.cos(rad)) / mLat,
                spot.alt
            ),
            orientation: {
                heading: Cesium.Math.toRadians((angleDeg + 180) % 360),
                pitch: Cesium.Math.toRadians(spot.pitch || -28),
                roll: 0.0
            }
        });
        updateProgressUI();
    }

    async function loadSpots() {
        try {
            const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
            if (Array.isArray(saved) && saved.length > 0) {
                spots = saved;
                if (!activeId) activeId = spots[0].id;
                return;
            }
        } catch (_) { }

        try {
            const res = await fetch(JSON_DATA_URL, { cache: "no-store" });
            if (res.ok) {
                const jsonSpots = await res.json();
                if (Array.isArray(jsonSpots) && jsonSpots.length > 0) {
                    spots = jsonSpots;
                    if (!activeId) activeId = spots[0].id;
                    return;
                }
            }
        } catch (err) {
            console.warn("투어 기본 JSON 로드 실패, 폴백 데이터 사용:", err);
        }

        spots = FALLBACK_SPOTS.slice();
        if (!activeId && spots.length > 0) activeId = spots[0].id;
    }

    function persistSpots() {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(spots));
    }

    function getActiveSpot() {
        return spots.find(function (s) { return s.id === activeId; }) || spots[0] || null;
    }

    function renderList() {
        const listEl = document.getElementById("tour-sidebar-spot-list");
        if (!listEl) return;
        listEl.innerHTML = "";

        spots.forEach(function (sp) {
            const isSel = sp.id === activeId;
            const card = document.createElement("div");
            card.style.cssText = "padding:8px 10px; border-radius:6px; cursor:pointer; background:" +
                (isSel ? "rgba(5,150,105,0.22)" : "#0f172a") + "; border:1px solid " +
                (isSel ? "#34d399" : "#1e293b") + ";";
            card.onclick = function () { selectSpot(sp.id, true); };

            const topRow = document.createElement("div");
            topRow.style.cssText = "display:flex; justify-content:space-between; margin-bottom:3px;";

            const tagSpan = document.createElement("span");
            tagSpan.style.cssText = "font-size:10px; font-weight:800; color:#34d399;";
            tagSpan.textContent = sp.tag || "투어 코스";

            const altSpan = document.createElement("span");
            altSpan.style.cssText = "font-family:Consolas,monospace; font-size:10px; color:#64748b;";
            altSpan.textContent = "ALT " + Math.round(sp.alt) + "m";

            topRow.append(tagSpan, altSpan);

            const titleDiv = document.createElement("div");
            titleDiv.style.cssText = "font-size:12px; font-weight:800; color:" + (isSel ? "#ffffff" : "#cbd5e1") + ";";
            titleDiv.textContent = sp.title;

            const descDiv = document.createElement("div");
            descDiv.style.cssText = "font-size:11px; color:#94a3b8; margin-top:2px;";
            descDiv.textContent = sp.desc || "";

            card.append(topRow, titleDiv, descDiv);
            listEl.appendChild(card);
        });
    }

    function stopOrbit() {
        if (orbitTimer) {
            clearInterval(orbitTimer);
            orbitTimer = null;
        }
        const toggleBtn = document.getElementById("btn-tour-bar-toggle");
        if (toggleBtn) {
            toggleBtn.textContent = "▶️ 현재시점으로 선회";
            toggleBtn.style.background = "linear-gradient(135deg, #059669, #10b981)";
        }
    }

    function startOrbit(keepCamera) {
        stopOrbit();
        const spot = getActiveSpot();
        if (!spot || typeof ws3d === "undefined" || !ws3d.viewer || typeof Cesium === "undefined") return;
        const viewer = ws3d.viewer;

        if (keepCamera) {
            const carto = Cesium.Cartographic.fromCartesian(viewer.camera.position);
            if (carto) {
                spot.alt = Math.max(20, carto.height);
                spot.pitch = Math.max(-88, Math.min(-5, Cesium.Math.toDegrees(viewer.camera.pitch)));
                const mLat = 111320.0;
                const mLon = 111320.0 * Math.cos(Cesium.Math.toRadians(spot.lat));
                const dE = (Cesium.Math.toDegrees(carto.longitude) - spot.lon) * mLon;
                const dN = (Cesium.Math.toDegrees(carto.latitude) - spot.lat) * mLat;
                const dist = Math.hypot(dE, dN);
                if (dist >= 20 && dist <= 3000) {
                    spot.radius = dist;
                    orbitAngle = (Cesium.Math.toDegrees(Math.atan2(dE, dN)) + 360) % 360;
                    tourElapsedSec = (orbitAngle / 360) * (BASE_LAP_SEC / tourSpeedMultiplier);
                }
            }
        }

        const vmapEl = document.getElementById("vmap");
        if (vmapEl && !vmapEl._tourTakeover) {
            vmapEl._tourTakeover = true;
            ["pointerdown", "wheel", "touchstart"].forEach(function (ev) {
                vmapEl.addEventListener(ev, stopOrbit, { passive: true });
            });
        }

        const toggleBtn = document.getElementById("btn-tour-bar-toggle");
        if (toggleBtn) {
            toggleBtn.textContent = "⏸ 일시정지";
            toggleBtn.style.background = "#334155";
        }
        updateProgressUI();

        orbitTimer = setInterval(function () {
            const dtSec = 0.03 * tourSpeedMultiplier;
            tourElapsedSec = (tourElapsedSec + dtSec) % (BASE_LAP_SEC / tourSpeedMultiplier);
            orbitAngle = (orbitAngle + (12.0 * dtSec)) % 360;
            applyOrbitFrame(spot, orbitAngle);
        }, 30);
    }

    function bindPlaybackBarEvents() {
        const bar = document.getElementById("tour-bottom-playback");
        if (!bar || bar.dataset.bound === "true") return;
        bar.dataset.bound = "true";

        bar.querySelectorAll(".tour-spd-btn").forEach(function (btn) {
            btn.onclick = function () {
                tourSpeedMultiplier = parseFloat(btn.dataset.speed) || 1;
                tourElapsedSec = (orbitAngle / 360) * (BASE_LAP_SEC / tourSpeedMultiplier);
                bar.querySelectorAll(".tour-spd-btn").forEach(function (b) {
                    const active = (b === btn);
                    b.classList.toggle("active", active);
                    b.style.background = active ? "#0284c7" : "#1e293b";
                    b.style.color = active ? "#ffffff" : "#94a3b8";
                    b.style.borderColor = active ? "#38bdf8" : "#334155";
                });
                updateProgressUI();
            };
        });

        const trackEl = document.getElementById("tour-pb-track");
        if (trackEl) {
            trackEl.onclick = function (e) {
                const spot = getActiveSpot();
                if (!spot) return;
                const rect = trackEl.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                orbitAngle = ratio * 360;
                tourElapsedSec = ratio * (BASE_LAP_SEC / tourSpeedMultiplier);
                applyOrbitFrame(spot, orbitAngle);
            };
        }

        const toggleBtn = document.getElementById("btn-tour-bar-toggle");
        if (toggleBtn) {
            toggleBtn.onclick = function () {
                if (orbitTimer) stopOrbit();
                else startOrbit(true);
            };
        }

        // 시뮬레이터 드론 이동 속도(WPNAV_SPEED / 전역 simSpeedMultiplier)와 2D HUD 미니맵 추적
        const droneSpdSlider = document.getElementById("tour-drone-speed-slider");
        const droneSpdValEl = document.getElementById("tour-drone-speed-val");
        if (droneSpdSlider) {
            const applyTourSpeed = function () {
                const ms = parseFloat(droneSpdSlider.value) || 20;
                if (droneSpdValEl) droneSpdValEl.textContent = ms + " m/s";
                window.GcsApp = window.GcsApp || { state: {} };
                window.GcsApp.state = window.GcsApp.state || {};
                window.GcsApp.state.manualMaxSpeedMs = ms;
            };
            droneSpdSlider.oninput = applyTourSpeed;
            applyTourSpeed(); // 초기 로드 시 20 m/s 즉시 반영
        }

    }
    function selectSpot(id, autoOrbit) {
        activeId = id;
        orbitAngle = 0;
        tourElapsedSec = 0;
        updateProgressUI();
        renderList();
        const spot = getActiveSpot();
        if (!spot || typeof ws3d === "undefined" || !ws3d.viewer || typeof Cesium === "undefined") return;
        stopOrbit();
        ws3d.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
        ws3d.viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(spot.lon, spot.lat - 0.0012, spot.alt),
            orientation: { heading: 0.0, pitch: Cesium.Math.toRadians(spot.pitch || -28), roll: 0.0 },
            duration: 1.4,
            complete: function () { if (autoOrbit !== false) startOrbit(false); }
        });
    }
    function openEditor(mode) {
        editMode = mode;
        const box = document.getElementById("tour-spot-editor-box");
        const titleEl = document.getElementById("tour-editor-title");
        if (!box) return;
        if (mode === "edit") {
            const sp = getActiveSpot();
            if (!sp) return alert("수정할 코스를 먼저 선택하세요.");
            titleEl.textContent = "✏️ 선택 투어 코스 수정";
            document.getElementById("tour-ed-tag").value = sp.tag || "";
            document.getElementById("tour-ed-title").value = sp.title || "";
            document.getElementById("tour-ed-desc").value = sp.desc || "";
            document.getElementById("tour-ed-lon").value = sp.lon;
            document.getElementById("tour-ed-lat").value = sp.lat;
            document.getElementById("tour-ed-alt").value = Math.round(sp.alt);
            document.getElementById("tour-ed-pitch").value = Math.round(sp.pitch);
            document.getElementById("tour-ed-radius").value = Math.round(sp.radius);
        } else {
            titleEl.textContent = "➕ 새 투어 코스 등록";
            document.getElementById("tour-ed-tag").value = "사용자 지정 투어";
            document.getElementById("tour-ed-title").value = "";
            document.getElementById("tour-ed-desc").value = "";
            captureCurrentCamera();
        }
        box.style.display = "flex";
    }
    function closeEditor() {
        const b = document.getElementById("tour-spot-editor-box");
        if (b) b.style.display = "none";
    }
    function captureCurrentCamera() {
        if (typeof ws3d === "undefined" || !ws3d.viewer || typeof Cesium === "undefined") return;
        const cam = ws3d.viewer.camera;
        const carto = Cesium.Cartographic.fromCartesian(cam.position);
        if (!carto) return;
        document.getElementById("tour-ed-lon").value = Cesium.Math.toDegrees(carto.longitude).toFixed(5);
        document.getElementById("tour-ed-lat").value = Cesium.Math.toDegrees(carto.latitude).toFixed(5);
        document.getElementById("tour-ed-alt").value = Math.max(20, Math.round(carto.height));
        document.getElementById("tour-ed-pitch").value = Math.round(Cesium.Math.toDegrees(cam.pitch));
    }
    function saveEditor() {
        const title = document.getElementById("tour-ed-title").value.trim();
        const lon = parseFloat(document.getElementById("tour-ed-lon").value);
        const lat = parseFloat(document.getElementById("tour-ed-lat").value);
        if (!title || isNaN(lon) || isNaN(lat)) {
            return alert("코스명과 위도·경도 좌표를 입력해 주세요.");
        }
        const payload = {
            id: editMode === "edit" ? activeId : ("tour_" + Date.now()),
            tag: document.getElementById("tour-ed-tag").value.trim() || "사용자 투어",
            title: title,
            desc: document.getElementById("tour-ed-desc").value.trim(),
            lon: lon,
            lat: lat,
            alt: parseFloat(document.getElementById("tour-ed-alt").value) || 180,
            pitch: parseFloat(document.getElementById("tour-ed-pitch").value) || -26,
            radius: parseFloat(document.getElementById("tour-ed-radius").value) || 240
        };
        if (editMode === "edit") {
            const idx = spots.findIndex(function (s) { return s.id === activeId; });
            if (idx >= 0) spots[idx] = payload;
        } else {
            spots.unshift(payload);
            activeId = payload.id;
        }
        persistSpots();
        closeEditor();
        renderList();
        selectSpot(activeId, true);
    }
    function deleteActiveSpot() {
        if (spots.length <= 1) return alert("최소 1개 이상의 투어 코스는 유지되어야 합니다.");
        const sp = getActiveSpot();
        if (!sp || !confirm("🗑️ [" + sp.title + "] 코스를 삭제할까요?")) return;
        spots = spots.filter(function (s) { return s.id !== sp.id; });
        activeId = spots[0].id;
        persistSpots();
        renderList();
        selectSpot(activeId, false);
    }
    function searchLocation() {
        const kw = document.getElementById("tour_search_keyword")?.value || "";
        const mainInput = document.getElementById("gcs_search_keyword");
        if (mainInput && typeof window.executeGcsSearch === "function") {
            mainInput.value = kw;
            window.executeGcsSearch();
        }
    }
    async function init() {
        if (!initialized) {
            await loadSpots();
            initialized = true;
        }
        bindPlaybackBarEvents();
        updateProgressUI();
        renderList();
    }
    return {
        init: init,
        selectSpot: selectSpot,
        startOrbit: startOrbit,
        stopOrbit: stopOrbit,
        openEditor: openEditor,
        closeEditor: closeEditor,
        captureCurrentCamera: captureCurrentCamera,
        saveEditor: saveEditor,
        deleteActiveSpot: deleteActiveSpot,
        searchLocation: searchLocation
    };
})();