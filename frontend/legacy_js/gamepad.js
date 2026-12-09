// =========================================================================
// gamepad.js - 가상 조종기 + FlySky 물리 조종기(조종기 모드 선택 시 활성화)
// =========================================================================

(function () {
    let jogInterval = null;
    let joyInterval = null;
    let manual3dTimer = null;
    let hwPollRafId = null;

    const joyState = { vx: 0, vy: 0, vz: 0, yaw: 0 };
    const jogState = { vx: 0, vy: 0, vz: 0, yaw: 0 };
    const hwState  = { vx: 0, vy: 0, vz: 0, yaw: 0, connected: false, name: "" };

    const FLYSKY_MODES = {
        OFF:        { label: "🕹️ 물리조종: OFF", enabled: false },
        MODE2_AETR: { label: "🕹️ Mode2 (AETR)", enabled: true, roll: 0, pitch: 1, throttle: 2, yaw: 3, invPitch: true, invThrottle: false },
        MODE2_TAER: { label: "🕹️ Mode2 (TAER)", enabled: true, throttle: 0, roll: 1, pitch: 2, yaw: 3, invPitch: true, invThrottle: false },
        MODE1_AETR: { label: "🕹️ Mode1 (AETR)", enabled: true, roll: 0, throttle: 1, pitch: 2, yaw: 3, invPitch: true, invThrottle: true }
    };
    let currentFlySkyModeKey = "OFF";
    const DEADZONE = 0.12;
    const MANUAL_SPEED_BOOST = 2.5; // 3D 광역 지도 체감 속도 보정 배율

    const manualPose = {
        active: false,
        lon: 0,
        lat: 0,
        alt: 0,
        heading: 0
    };

    window._gcsManualPoseRef = manualPose;
    window._gcsManualVelRef = { vx: 0, vy: 0, vz: 0 };

    let isAutoFlightLocked = false;
    let hasPromptedManualSwitch = false; // confirm 창 2번 호출 원천 차단 플래그

    // 1. 자율비행/RTL 시작 시 조종기 물리모드 자동 OFF 및 잠금
    window.lockGamepadForAutonomous = function () {
        isAutoFlightLocked = true;
        hasPromptedManualSwitch = false; // 새 비행 시작 시 팝업 플래그 초기화
        manualPose.active = false;
        currentFlySkyModeKey = "OFF";
        hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
        jogState.vx = 0; jogState.vy = 0; jogState.vz = 0; jogState.yaw = 0;
        joyState.vx = 0; joyState.vy = 0; joyState.vz = 0; joyState.yaw = 0;

        if (manual3dTimer) {
            clearInterval(manual3dTimer);
            manual3dTimer = null;
        }

        const modeSelect = document.getElementById("select-flysky-mode");
        if (modeSelect) {
            modeSelect.value = "OFF";
            modeSelect.disabled = true;
            modeSelect.style.opacity = "0.55";
        }
    };

    // 2. 자율비행 목적지 도착(호버링) 후 조종기 잠금 해제 + 1회만 수동 전환 확인창 표시
    window.unlockGamepadAfterAutonomous = function () {
        isAutoFlightLocked = false;
        const modeSelect = document.getElementById("select-flysky-mode");
        if (modeSelect) {
            modeSelect.disabled = false;
            modeSelect.style.opacity = "1";
        }

        if (hasPromptedManualSwitch) return;
        hasPromptedManualSwitch = true;

        setTimeout(function () {
            const wantManual = confirm("🛸 목적지에 도착하여 호버링 중입니다.\n수동 운전으로 전환하시겠습니까?");
            if (wantManual) {
                window.openAndActivateManualGamepad("MODE2_AETR");
            }
        }, 200);
    };

    // 조종기 패드 강제 펼치기 및 수동 조종 모드 활성화
    window.openAndActivateManualGamepad = function (preferredMode = "MODE2_AETR") {
        const pad = document.getElementById("virtual-gamepad");
        if (pad) {
            pad.classList.remove("collapsed");
            const collapseBtn = pad.querySelector("#btn-pad-collapse");
            if (collapseBtn) collapseBtn.textContent = "−";
            const hwBar = pad.querySelector(".hw-gamepad-bar");
            if (hwBar) hwBar.style.display = "flex";
            const bodyEl = pad.querySelector(".gamepad-body");
            if (bodyEl) bodyEl.style.removeProperty("display");
        }

        isAutoFlightLocked = false;
        currentFlySkyModeKey = preferredMode;
        const modeSelect = document.getElementById("select-flysky-mode");
        if (modeSelect) {
            modeSelect.disabled = false;
            modeSelect.style.opacity = "1";
            modeSelect.value = preferredMode;
        }

        takeOver3DManualControl();
    };

    window.releaseGcsCameraAndManualLock = function () {
        window._gcsForceCancelCameraLock = true;
        manualPose.active = false;
        window.gcsCameraTrackingModeActive = false;

        if (manual3dTimer) { clearInterval(manual3dTimer); manual3dTimer = null; }
        if (jogInterval) { clearInterval(jogInterval); jogInterval = null; }
        if (joyInterval) { clearInterval(joyInterval); joyInterval = null; }

        hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
        jogState.vx = 0; jogState.vy = 0; jogState.vz = 0; jogState.yaw = 0;
        joyState.vx = 0; joyState.vy = 0; joyState.vz = 0; joyState.yaw = 0;
        window.gcsLiveSpeedMps = 0.0;

        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
            const viewer = ws3d.viewer;
            if (manualPostRenderListener) {
                viewer.scene.postRender.removeEventListener(manualPostRenderListener);
                manualPostRenderListener = null;
            }
            if (window.gcsMultiCamRenderListener) {
                viewer.scene.postRender.removeEventListener(window.gcsMultiCamRenderListener);
            }
            viewer.clock.shouldAnimate = false;
            viewer.trackedEntity = undefined;
            viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);

            // 마우스 줌·회전·팬 컨트롤러 강제 활성화
            const ssc = viewer.scene.screenSpaceCameraController;
            if (ssc) {
                ssc.enableInputs = true;
                ssc.enableRotate = true;
                ssc.enableZoom = true;
                ssc.enableTilt = true;
                ssc.enableLook = true;
            }
            viewer.scene.requestRender();
        }

        const speedEl = document.getElementById("sitl-m-speed");
        if (speedEl) speedEl.textContent = "0.0 m/s";
        const badge = document.getElementById("sitl-3d-badge");
        if (badge && !isAutoFlightLocked) {
            badge.textContent = "🔵 자유 관제 시점";
            badge.style.color = "#38bdf8";
        }
        const modeEl = document.getElementById("sitl-m-mode");
        if (modeEl && !isAutoFlightLocked) {
            modeEl.textContent = "STANDBY";
        }
    };


    function getSitlConfiguredSpeeds() {
        const readMps = (id, defCm) => {
            const el = document.getElementById("sitl-p-" + id);
            const raw = el ? parseFloat(el.value) : (window.svParams ? parseFloat(window.svParams[id]) : NaN);
            const cm = (!isNaN(raw) && raw > 0) ? raw : defCm;
            return Math.max(1.0, (cm / 100.0) * MANUAL_SPEED_BOOST);
        };
        return {
            cruise: readMps("WPNAV_SPEED", 500),
            climb: readMps("WPNAV_SPEED_UP", 250),
            descend: readMps("WPNAV_SPEED_DN", 150),
            yawRate: 0.55 // 정밀 조종을 위한 부드러운 회전 각속도 (rad/s)
        };
    }

    function applyDefaultDockPosition(pad) {
        pad.style.setProperty("position", "fixed", "important");
        pad.style.setProperty("left", "auto", "important");
        pad.style.setProperty("top", "auto", "important");
        pad.style.setProperty("right", "18px", "important");
        pad.style.setProperty("bottom", "18px", "important");
        pad.style.setProperty("z-index", "10010", "important");
    }

    // 드론 3축(X/Y/Z) 벡터 화살표 + 지면 수직축(고도 가이드선) 생성
    function ensureManualVisualGuides(viewer) {
        // 1) 기존 단일 기수 화살표 및 지면 수직선 정리
        ["GCS_DRONE_LIVE_HEADING_ARROW", "GCS_DRONE_VERTICAL_LINE"].forEach(id => {
            const old = viewer.entities.getById(id);
            if (old) viewer.entities.remove(old);
        });

        // 2) X(전후) · Y(좌우) · Z(상하) 3축 동적 하이라이트 화살표 생성
        if (typeof window.createOrUpdateDrone3AxisGizmo === "function") {
            window.createOrUpdateDrone3AxisGizmo(viewer);
        }

        // 3) 드론 현재 고도 -> 직하방 지면 수직축 점선 (기존 유지)
        viewer.entities.add({
            id: "GCS_DRONE_VERTICAL_LINE",
            polyline: {
                positions: new Cesium.CallbackProperty(function () {
                    if (!manualPose.active) return [];
                    const topPos = Cesium.Cartesian3.fromDegrees(manualPose.lon, manualPose.lat, manualPose.alt);
                    const groundH = viewer.scene.globe
                        ? (viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(manualPose.lon, manualPose.lat)) || 0)
                        : 0;
                    const botPos = Cesium.Cartesian3.fromDegrees(manualPose.lon, manualPose.lat, Math.min(manualPose.alt, groundH));
                    return [topPos, botPos];
                }, false),
                width: 3.0,
                material: new Cesium.PolylineDashMaterialProperty({
                    color: Cesium.Color.CYAN.withAlpha(0.9),
                    dashLength: 12.0
                }),
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });
    }

    function ensureDroneEntityForManualFlight() {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return false;
        const viewer = ws3d.viewer;
        if (window.gcsSimulatedDroneEntity && viewer.entities.contains(window.gcsSimulatedDroneEntity)) {
            return true;
        }

        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home") || list[0];

        manualPose.lon = homeNode ? parseFloat(homeNode.lon) : 126.9194;
        manualPose.lat = homeNode ? parseFloat(homeNode.lat) : 37.4605;
        manualPose.alt = homeNode ? (parseFloat(homeNode.roofBase) || 50.0) : 50.0;
        manualPose.heading = (homeNode && !isNaN(parseFloat(homeNode.heading_deg)))
            ? Cesium.Math.toRadians(parseFloat(homeNode.heading_deg))
            : viewer.camera.heading;

        window.gcsSimulatedDroneEntity = viewer.entities.add({
            id: "GCS_MANUAL_FLYSKY_DRONE",
            position: new Cesium.CallbackProperty(() => Cesium.Cartesian3.fromDegrees(manualPose.lon, manualPose.lat, manualPose.alt), false),
            orientation: new Cesium.CallbackProperty(() => {
                const c = Cesium.Cartesian3.fromDegrees(manualPose.lon, manualPose.lat, manualPose.alt);
                return Cesium.Transforms.headingPitchRollQuaternion(c, new Cesium.HeadingPitchRoll(manualPose.heading, 0.0, 0.0));
            }, false),
            model: { uri: "/static/assets/drone.glb", scale: 0.15, minimumPixelSize: 35, maximumScale: 50, runAnimations: true },
            label: {
                text: "🕹️ 수동 비행 대기",
                font: 'bold 14px "Malgun Gothic", sans-serif',
                style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                fillColor: Cesium.Color.GOLD,
                outlineColor: Cesium.Color.BLACK,
                outlineWidth: 3,
                verticalOrigin: Cesium.VerticalOrigin.CENTER,
                horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
                pixelOffset: new Cesium.Cartesian2(40, 10),
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });
        return true;
    }

    let manualPostRenderListener = null;
    let lastManualFrameMs = 0;

    function takeOver3DManualControl() {
        if (!ensureDroneEntityForManualFlight()) return false;
        const viewer = ws3d.viewer;

        if (!manualPose.active) {
            const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
            const destNode = list.find(n => n && n.id === "Destination") || list[list.length - 1];

            if (window.gcsDroneLiveState && window.gcsDroneLiveState.currentStageString === "hover_ready" && destNode) {
                manualPose.lon = parseFloat(destNode.lon);
                manualPose.lat = parseFloat(destNode.lat);
                manualPose.alt = parseFloat(destNode.alt) || 150.0;
                manualPose.heading = viewer.camera.heading || 0.0;
            } else {
                const refTime = (viewer.clock.stopTime && Cesium.JulianDate.greaterThan(viewer.clock.currentTime, viewer.clock.stopTime))
                    ? viewer.clock.stopTime
                    : viewer.clock.currentTime;
                const pos = window.gcsSimulatedDroneEntity.position.getValue(refTime);
                if (!Cesium.defined(pos)) return false;

                const carto = Cesium.Cartographic.fromCartesian(pos);
                manualPose.lon = Cesium.Math.toDegrees(carto.longitude);
                manualPose.lat = Cesium.Math.toDegrees(carto.latitude);
                manualPose.alt = carto.height;
                manualPose.heading = (typeof window.gcsSmoothCameraHeading === "number" && !isNaN(window.gcsSmoothCameraHeading))
                    ? window.gcsSmoothCameraHeading
                    : (window.gcsLiveHeadingRef || viewer.camera.heading || 0.0);
            }

            // 1) 기존 자율비행 / RTL 리스너와 시계 애니메이션 완전 중단 (요동 원인 제거)
            viewer.clock.shouldAnimate = false;
            viewer.trackedEntity = undefined;
            viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);

            if (window.gcsMultiCamRenderListener) {
                viewer.scene.postRender.removeEventListener(window.gcsMultiCamRenderListener);
            }
            if (window._sitlActiveRtlListener) {
                viewer.scene.postRender.removeEventListener(window._sitlActiveRtlListener);
                window._sitlActiveRtlListener = null;
            }
            window.gcsCameraTrackingModeActive = false;
            window._sitlFenceBreached = false;
            if (window.gcsDroneLiveState) {
                window.gcsDroneLiveState.currentStageString = "manual_gamepad";
            }

            // 2) 중복 SITL 엔티티 및 RTL 잔여 라벨 정리
            ["GCS_VIRTUAL_3D_SITL_DRONE", "GCS_RTL_EMERGENCY_PATH"].forEach(id => {
                const ent = viewer.entities.getById(id);
                if (ent && ent !== window.gcsSimulatedDroneEntity) {
                    viewer.entities.remove(ent);
                }
            });

            // 3) 드론 엔티티 수동 좌표 콜백 고정
            window.gcsSimulatedDroneEntity.show = true;
            window.gcsSimulatedDroneEntity.availability = undefined;
            window.gcsSimulatedDroneEntity.position = new Cesium.CallbackProperty(function () {
                return Cesium.Cartesian3.fromDegrees(manualPose.lon, manualPose.lat, manualPose.alt);
            }, false);
            window.gcsSimulatedDroneEntity.orientation = new Cesium.CallbackProperty(function () {
                const c = Cesium.Cartesian3.fromDegrees(manualPose.lon, manualPose.lat, manualPose.alt);
                return Cesium.Transforms.headingPitchRollQuaternion(c, new Cesium.HeadingPitchRoll(manualPose.heading, 0.0, 0.0));
            }, false);

            ensureManualVisualGuides(viewer);

            const badge = document.getElementById("sitl-3d-badge");
            if (badge) {
                badge.textContent = FLYSKY_MODES[currentFlySkyModeKey]?.enabled ? "🕹️ FlySky 수동 조종" : "🟡 수동 조종 (가상)";
                badge.style.color = "#facc15";
            }
            const modeEl = document.getElementById("sitl-m-mode");
            if (modeEl) modeEl.textContent = "LOITER(수동)";

            manualPose.active = true;
            lastManualFrameMs = performance.now();
        }

        // setInterval 대신 Cesium 렌더링 파이프라인(postRender)에 단일 동기화 등록
        if (!manualPostRenderListener) {
            manualPostRenderListener = function () {
                stepManual3DPhysics();
            };
            viewer.scene.postRender.addEventListener(manualPostRenderListener);
        }
        return true;
    }

    // 지면 + 3D 건물 옥상(하강) + 전방 3D 건물(수평) 통합 충돌 감지 헬퍼
    function checkManualFlightSafety(viewer, nextLon, nextLat, nextAlt, dEast, dNorth) {
        const result = {
            safeAlt: nextAlt,
            groundBlocked: false,
            buildingBlocked: false,
            roofBlocked: false,
            groundHeight: 0
        };

        // 1) 순수 지면 고도(Terrain) 조회
        const carto = Cesium.Cartographic.fromDegrees(nextLon, nextLat);
        let terrainH = 0;
        if (viewer.scene.globe) {
            const sampledH = viewer.scene.globe.getHeight(carto);
            if (typeof sampledH === "number" && !isNaN(sampledH)) {
                terrainH = sampledH;
            }
        }
        result.groundHeight = terrainH;

        // 2) 드론 직하방 3D 건물 옥상 표고 감지 (수직 Ray + 깊이 버퍼)
        let surfaceMaxAlt = terrainH;
        const excludeList = [];
        if (window.gcsSimulatedDroneEntity) excludeList.push(window.gcsSimulatedDroneEntity);
        [
            "GCS_DRONE_VERTICAL_LINE",
            "GCS_DRONE_LIVE_HEADING_ARROW",
            "GCS_DRONE_AXIS_X", "GCS_DRONE_AXIS_X_HEAD",
            "GCS_DRONE_AXIS_Y", "GCS_DRONE_AXIS_Y_HEAD",
            "GCS_DRONE_AXIS_Z", "GCS_DRONE_AXIS_Z_HEAD"
        ].forEach(id => {
            const ent = viewer.entities.getById(id);
            if (ent) excludeList.push(ent);
        });

        try {
            if (typeof viewer.scene.pickFromRay === "function") {
                const rayStart = Cesium.Cartesian3.fromDegrees(nextLon, nextLat, Math.max(manualPose.alt, terrainH) + 30.0);
                const rayEnd = Cesium.Cartesian3.fromDegrees(nextLon, nextLat, terrainH - 5.0);
                const rayDir = Cesium.Cartesian3.normalize(
                    Cesium.Cartesian3.subtract(rayEnd, rayStart, new Cesium.Cartesian3()),
                    new Cesium.Cartesian3()
                );
                const hit = viewer.scene.pickFromRay(new Cesium.Ray(rayStart, rayDir), excludeList);
                if (Cesium.defined(hit) && Cesium.defined(hit.position)) {
                    const hitCarto = Cesium.Cartographic.fromCartesian(hit.position);
                    if (hitCarto && !isNaN(hitCarto.height) && hitCarto.height > surfaceMaxAlt && hitCarto.height <= manualPose.alt + 2.0) {
                        surfaceMaxAlt = hitCarto.height;
                    }
                }
            }
        } catch (_) { }

        // 보조: pickFromRay 미지원/미검출 시 현재 발아래 좌표의 화면 깊이 버퍼(pickPosition)로 옥상 확인
        if (surfaceMaxAlt <= terrainH + 0.5 && viewer.scene.pickPositionSupported) {
            try {
                const footProbe = Cesium.Cartesian3.fromDegrees(nextLon, nextLat, manualPose.alt - 2.0);
                const footWin = Cesium.SceneTransforms.wgs84ToWindowCoordinates(viewer.scene, footProbe);
                if (Cesium.defined(footWin)) {
                    const pickedFoot = viewer.scene.pickPosition(footWin);
                    if (Cesium.defined(pickedFoot)) {
                        const fCarto = Cesium.Cartographic.fromCartesian(pickedFoot);
                        if (fCarto && !isNaN(fCarto.height) && fCarto.height > surfaceMaxAlt && fCarto.height <= manualPose.alt + 1.0) {
                            surfaceMaxAlt = fCarto.height;
                        }
                    }
                }
            } catch (_) { }
        }

        // 3) 하한선 보호: 지면 또는 건물 옥상 표면 + 1.5m 이하 하강 차단
        const minSafeAlt = surfaceMaxAlt + 1.5;
        if (nextAlt <= minSafeAlt) {
            result.safeAlt = minSafeAlt;
            if (surfaceMaxAlt > terrainH + 2.0) {
                result.roofBlocked = true; // 3D 건물 옥상 충돌 방지 정지
            } else {
                result.groundBlocked = true; // 일반 지면 근접 하강 제한
            }
        }

        // 4) 수평 이동 시 진행 방향 전방 12m 지점의 3D 건물 측면 충돌 검사 (기존 유지)
        const horizDist = Math.hypot(dEast, dNorth);
        if (horizDist > 0.001 && viewer.scene.pickPositionSupported) {
            const dirEast = dEast / horizDist;
            const dirNorth = dNorth / horizDist;
            const lookAheadM = 12.0;

            const metersPerDegLat = 111320.0;
            const metersPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(nextLat));
            const probeLon = nextLon + (dirEast * lookAheadM) / metersPerDegLon;
            const probeLat = nextLat + (dirNorth * lookAheadM) / metersPerDegLat;
            const probeCart = Cesium.Cartesian3.fromDegrees(probeLon, probeLat, result.safeAlt);

            const winPos = Cesium.SceneTransforms.wgs84ToWindowCoordinates(viewer.scene, probeCart);
            if (Cesium.defined(winPos)) {
                const pickedCartesian = viewer.scene.pickPosition(winPos);
                if (Cesium.defined(pickedCartesian)) {
                    const pickedCarto = Cesium.Cartographic.fromCartesian(pickedCartesian);
                    const obstacleAlt = pickedCarto.height;
                    if (obstacleAlt > terrainH + 3.0 && result.safeAlt < obstacleAlt + 2.0) {
                        result.buildingBlocked = true;
                    }
                }
            }
        }

        return result;
    }


    // 20Hz / postRender 수동 조종 물리 적분 + 충돌 방지 + 기수(12시 방향) 동기화
    function stepManual3DPhysics() {
        if (!manualPose.active || typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;

        const now = performance.now();
        const dt = Math.min(0.1, Math.max(0.005, (now - lastManualFrameMs) / 1000.0));
        lastManualFrameMs = now;

        const vx = Math.abs(hwState.vx) > 0 ? hwState.vx : (joyState.vx !== 0 ? joyState.vx : jogState.vx);
        const vy = Math.abs(hwState.vy) > 0 ? hwState.vy : (joyState.vy !== 0 ? joyState.vy : jogState.vy);
        const vz = Math.abs(hwState.vz) > 0 ? hwState.vz : (joyState.vz !== 0 ? joyState.vz : jogState.vz);
        const yawRate = Math.abs(hwState.yaw) > 0 ? hwState.yaw : (joyState.yaw !== 0 ? joyState.yaw : jogState.yaw);

        window._gcsManualVelRef = { vx, vy, vz };

        const speedMps = Math.hypot(vx, vy, vz);
        window.gcsLiveSpeedMps = speedMps;

        const speedEl = document.getElementById("sitl-m-speed");
        if (speedEl) speedEl.textContent = `${speedMps.toFixed(1)} m/s`;

        // 스틱/키 조작이 없으면 카메라를 절대 건드리지 않음 (정지 시 완벽한 고정)
        if (vx === 0 && vy === 0 && vz === 0 && yawRate === 0) return;

        manualPose.heading += yawRate * dt;

        const forwardEast = Math.sin(manualPose.heading);
        const forwardNorth = Math.cos(manualPose.heading);
        const rightEast = Math.cos(manualPose.heading);
        const rightNorth = -Math.sin(manualPose.heading);

        const dEast = (vx * forwardEast + vy * rightEast) * dt;
        const dNorth = (vx * forwardNorth + vy * rightNorth) * dt;
        const dUp = (-vz) * dt;

        const metersPerDegLat = 111320.0;
        const metersPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(manualPose.lat));

        const candidateLon = manualPose.lon + dEast / metersPerDegLon;
        const candidateLat = manualPose.lat + dNorth / metersPerDegLat;
        const candidateAlt = manualPose.alt + dUp;

        const viewer = ws3d.viewer;
        const safety = checkManualFlightSafety(viewer, candidateLon, candidateLat, candidateAlt, dEast, dNorth);

        // 건물 충돌 우려 시 수평 이동 차단(제자리 정지), 이상 없으면 이동 허용
        if (!safety.buildingBlocked) {
            manualPose.lon = candidateLon;
            manualPose.lat = candidateLat;
        }
        manualPose.alt = safety.safeAlt;

        // 상단 텔레메트리 요약 바 고도 실시간 갱신
        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home") || list[0];
        const baseH = homeNode ? (parseFloat(homeNode.roofBase) || 0) : 0;
        const relAlt = Math.max(0, manualPose.alt - baseH);
        const altEl = document.getElementById("sitl-m-alt");
        if (altEl) altEl.textContent = `${manualPose.alt.toFixed(1)}m (+${relAlt.toFixed(1)}m)`;

        // 기체 라벨에 충돌/옥상/지면 경고 및 현재 고도 표시
        if (window.gcsSimulatedDroneEntity && window.gcsSimulatedDroneEntity.label) {
            if (safety.buildingBlocked) {
                window.gcsSimulatedDroneEntity.label.text = `⚠️ 건물 측면 충돌 방지 정지 (${Math.round(manualPose.alt)}m)`;
                window.gcsSimulatedDroneEntity.label.fillColor = Cesium.Color.ORANGERED;
            } else if (safety.roofBlocked) {
                window.gcsSimulatedDroneEntity.label.text = `⚠️ 건물 옥상 충돌 방지 정지 (${Math.round(manualPose.alt)}m)`;
                window.gcsSimulatedDroneEntity.label.fillColor = Cesium.Color.ORANGERED;
            } else if (safety.groundBlocked) {
                window.gcsSimulatedDroneEntity.label.text = `⚠️ 지면 근접 하강 제한 (${Math.round(manualPose.alt)}m)`;
                window.gcsSimulatedDroneEntity.label.fillColor = Cesium.Color.ORANGE;
            } else {
                const prefix = FLYSKY_MODES[currentFlySkyModeKey]?.enabled ? "🕹️ FlySky 수동" : "🎮 수동 조종";
                window.gcsSimulatedDroneEntity.label.text = `${prefix} (${Math.round(manualPose.alt)}m)`;
                window.gcsSimulatedDroneEntity.label.fillColor = Cesium.Color.GOLD;
            }
        }

        // 기수가 항상 화면 상단(12시)을 향하도록 postRender 프레임에 맞춰 부드럽게 카메라 이동
        const lookDist = 35.0;
        const altOffset = 20.0;
        viewer.camera.setView({
            destination: Cesium.Cartesian3.fromDegrees(
                manualPose.lon - (lookDist * Math.sin(manualPose.heading)) / metersPerDegLon,
                manualPose.lat - (lookDist * Math.cos(manualPose.heading)) / metersPerDegLat,
                manualPose.alt + altOffset
            ),
            orientation: {
                heading: manualPose.heading,
                pitch: Cesium.Math.toRadians(-30.0),
                roll: 0.0
            }
        });
    }



    function applyDeadzone(val) {
        if (Math.abs(val) < DEADZONE) return 0;
        const sign = Math.sign(val);
        return sign * ((Math.abs(val) - DEADZONE) / (1.0 - DEADZONE));
    }

    let lastHwMoveSentMs = 0;
    let wasHwMoving = false;
    let prevBtnStates = {};

    function pollPhysicalGamepad() {
        const pads = navigator.getGamepads ? navigator.getGamepads() : [];
        let activePad = null;
        for (let i = 0; i < pads.length; i++) {
            if (pads[i] && pads[i].connected) {
                activePad = pads[i];
                break;
            }
        }

        const modeCfg = FLYSKY_MODES[currentFlySkyModeKey] || FLYSKY_MODES.OFF;
        const hwInfoEl = document.getElementById("hw-gamepad-status-line");

        if (!activePad) {
            hwState.connected = false;
            hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
            if (hwInfoEl) {
                hwInfoEl.textContent = "⚪ USB 조종기 미연결";
                hwInfoEl.style.color = "#94a3b8";
            }
            hwPollRafId = requestAnimationFrame(pollPhysicalGamepad);
            return;
        }

        hwState.connected = true;
        hwState.name = activePad.id.split("(")[0].trim();
        if (hwInfoEl) {
            hwInfoEl.textContent = modeCfg.enabled
                ? `🟢 ${hwState.name} (활성)`
                : `🟡 ${hwState.name} (대기 - 모드 선택)`;
            hwInfoEl.style.color = modeCfg.enabled ? "#34d399" : "#facc15";
        }

        if (!modeCfg.enabled) {
            hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
            hwPollRafId = requestAnimationFrame(pollPhysicalGamepad);
            return;
        }

        const axes = activePad.axes || [];
        const spd = getSitlConfiguredSpeeds();

        // 중앙(0.0) 기준 데드존 적용 -> 위로 올리면 상승(+), 아래로 내리면 하강(-)
        const rawRoll = applyDeadzone(axes[modeCfg.roll] || 0);
        const rawPitch = applyDeadzone(axes[modeCfg.pitch] || 0) * (modeCfg.invPitch ? -1 : 1);
        const rawThrottle = applyDeadzone((axes[modeCfg.throttle] || 0) * (modeCfg.invThrottle ? -1 : 1));
        const rawYaw = applyDeadzone(axes[modeCfg.yaw] || 0);

        hwState.vy = Number((rawRoll * spd.cruise).toFixed(2));
        hwState.vx = Number((rawPitch * spd.cruise).toFixed(2));
        hwState.vz = rawThrottle >= 0
            ? Number((-rawThrottle * spd.climb).toFixed(2))
            : Number((-rawThrottle * spd.descend).toFixed(2));
        hwState.yaw = Number((rawYaw * spd.yawRate).toFixed(2));

        const leftStick = document.querySelector("#joy-left .joy-stick-mini");
        const rightStick = document.querySelector("#joy-right .joy-stick-mini");
        if (leftStick) leftStick.style.transform = `translate(${rawYaw * 10}px, ${-rawThrottle * 10}px)`;
        if (rightStick) rightStick.style.transform = `translate(${rawRoll * 10}px, ${-rawPitch * 10}px)`;

        const isMoving = (hwState.vx !== 0 || hwState.vy !== 0 || hwState.vz !== 0 || hwState.yaw !== 0);
        const now = performance.now();

        if (isMoving) {
            takeOver3DManualControl();
            if (now - lastHwMoveSentMs >= 100) {
                lastHwMoveSentMs = now;
                if (typeof window.sendCommand === "function") {
                    window.sendCommand(`JOY_MOVE:${hwState.vx},${hwState.vy},${hwState.vz},${hwState.yaw}`);
                }
            }
            wasHwMoving = true;
        } else if (wasHwMoving) {
            wasHwMoving = false;
            if (typeof window.sendCommand === "function") {
                window.sendCommand("RC_STOP");
            }
        }

        const btns = activePad.buttons || [];
        const btnActionMap = { 0: "TAKEOFF", 1: "RC_STOP", 2: "RTH", 3: "LAND" };
        Object.entries(btnActionMap).forEach(([idxStr, act]) => {
            const idx = Number(idxStr);
            const pressed = Boolean(btns[idx] && (btns[idx].pressed || btns[idx].value > 0.7));
            if (pressed && !prevBtnStates[idx]) {
                emitCommand(act);
            }
            prevBtnStates[idx] = pressed;
        });

        hwPollRafId = requestAnimationFrame(pollPhysicalGamepad);
    }
    
    function applyJogVector(cmd) {
        const spd = getSitlConfiguredSpeeds();
        jogState.vx = 0; jogState.vy = 0; jogState.vz = 0; jogState.yaw = 0;
        if (cmd === "RC_THROTTLE_UP") jogState.vz = -spd.climb;
        else if (cmd === "RC_THROTTLE_DOWN") jogState.vz = spd.descend;
        else if (cmd === "RC_YAW_LEFT") jogState.yaw = -spd.yawRate;
        else if (cmd === "RC_YAW_RIGHT") jogState.yaw = spd.yawRate;
        else if (cmd === "RC_PITCH_DOWN") jogState.vx = spd.cruise;
        else if (cmd === "RC_PITCH_UP") jogState.vx = -spd.cruise;
        else if (cmd === "RC_ROLL_LEFT") jogState.vy = -spd.cruise;
        else if (cmd === "RC_ROLL_RIGHT") jogState.vy = spd.cruise;
    }

    function emitCommand(cmd) {
        if (typeof window.sendCommand === "function") {
            window.sendCommand(cmd);
        }

        if (cmd === "TAKEOFF") {
            if (takeOver3DManualControl()) {
                const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
                const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home") || list[0];
                const baseH = homeNode ? (parseFloat(homeNode.roofBase) || 0) : 0;
                if (manualPose.alt < baseH + 10.0) {
                    manualPose.alt = baseH + 15.0;
                }
            }
            return;
        }
        if (cmd === "RTH") {
            manualPose.active = false;
            const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
            const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home") || list[0];
            if (homeNode && typeof window.sitl3dTriggerNativeMap3dRtl === "function") {
                window.sitl3dTriggerNativeMap3dRtl(
                    manualPose.lat, manualPose.lon, manualPose.alt,
                    parseFloat(homeNode.lat), parseFloat(homeNode.lon), parseFloat(homeNode.roofBase) || 50,
                    "조종기 RTH 복귀"
                );
            }
            return;
        }
        if (cmd === "LAND") {
            manualPose.active = false;
            if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && typeof window.sitl3dTriggerNativeMap3dRtl === "function") {
                const groundH = ws3d.viewer.scene.globe
                    ? (ws3d.viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(manualPose.lon, manualPose.lat)) || 50)
                    : 50;
                window.sitl3dTriggerNativeMap3dRtl(
                    manualPose.lat, manualPose.lon, manualPose.alt,
                    manualPose.lat, manualPose.lon, Math.max(5, Math.round(groundH)),
                    "조종기 수직 착륙"
                );
            }
            return;
        }
        if (cmd === "RC_STOP" || cmd === "EMERGENCY_KILL") {
            jogState.vx = 0; jogState.vy = 0; jogState.vz = 0; jogState.yaw = 0;
            joyState.vx = 0; joyState.vy = 0; joyState.vz = 0; joyState.yaw = 0;
            hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
            window.gcsLiveSpeedMps = 0.0;
            const speedEl = document.getElementById("sitl-m-speed");
            if (speedEl) speedEl.textContent = "0.0 m/s";
            return;
        }

        if (cmd.startsWith("RC_") || cmd.startsWith("JOY_MOVE:")) {
            takeOver3DManualControl();
            if (cmd.startsWith("RC_")) {
                applyJogVector(cmd);
            }
        }
    }

    function createGamepadDOM() {
        if (document.getElementById("virtual-gamepad")) return;

        const pad = document.createElement("div");
        pad.id = "virtual-gamepad";
        pad.className = "virtual-gamepad collapsed";
        applyDefaultDockPosition(pad);

        pad.innerHTML = `
            <div class="gamepad-header" id="gamepad-drag-header">
                <span class="gamepad-title">🎮 가상 조종기</span>
                <div class="gamepad-header-actions">
                    <button type="button" class="gamepad-btn" id="btn-pad-reset" title="원위치로 복귀">↺</button>
                    <button type="button" class="gamepad-btn" id="btn-pad-collapse" title="펼치기/접기">+</button>
                </div>
            </div>
            <div class="hw-gamepad-bar" style="display:flex; justify-content:space-between; align-items:center; padding:5px 10px; background:rgba(2,6,23,0.92); border-bottom:1px solid #1e293b; font-size:11px; gap:6px;">
                <span id="hw-gamepad-status-line" style="color:#94a3b8; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">⚪ USB 조종기 미연결</span>
                <select id="select-flysky-mode" style="background:#1e293b; color:#38bdf8; border:1px solid #334155; border-radius:4px; padding:2px 5px; font-size:10.5px; font-weight:700; cursor:pointer;">
                    <option value="OFF" selected>🕹️ 물리조종: OFF</option>
                    <option value="MODE2_AETR">🕹️ Mode2 (AETR)</option>
                    <option value="MODE2_TAER">🕹️ Mode2 (TAER)</option>
                    <option value="MODE1_AETR">🕹️ Mode1 (AETR)</option>
                </select>
            </div>
            <div class="gamepad-body">
                <div class="pad-container">
                    <div class="pad-label">고도 / 회전 (WASD)</div>
                    <div class="d-pad">
                        <div></div>
                        <button type="button" class="pad-btn" data-cmd="RC_THROTTLE_UP" title="상승 (W)">▲</button>
                        <div></div>

                        <button type="button" class="pad-btn" data-cmd="RC_YAW_LEFT" title="좌회전 (A)">◀</button>
                        <div class="joy-container-mini" id="joy-left" title="드래그: 고도/회전">
                            <div class="joy-stick-mini"></div>
                        </div>
                        <button type="button" class="pad-btn" data-cmd="RC_YAW_RIGHT" title="우회전 (D)">▶</button>

                        <div></div>
                        <button type="button" class="pad-btn" data-cmd="RC_THROTTLE_DOWN" title="하강 (S)">▼</button>
                        <div></div>
                    </div>
                </div>

                <div class="pad-center-controls">
                    <button type="button" class="btn-green" data-action="TAKEOFF">이륙</button>
                    <button type="button" class="btn-red" data-action="RC_STOP">정지</button>
                    <button type="button" class="btn-orange" data-action="RTH">복귀(RTH)</button>
                    <button type="button" class="btn-blue" data-action="LAND">착륙</button>
                    <button type="button" class="btn-kill" data-action="EMERGENCY_KILL">🚨 비상정지</button>
                </div>

                <div class="pad-container">
                    <div class="pad-label">전후 / 좌우 (방향키)</div>
                    <div class="d-pad">
                        <div></div>
                        <button type="button" class="pad-btn" data-cmd="RC_PITCH_DOWN" title="전진 (↑)">▲</button>
                        <div></div>

                        <button type="button" class="pad-btn" data-cmd="RC_ROLL_LEFT" title="좌측 이동 (←)">◀</button>
                        <div class="joy-container-mini" id="joy-right" title="드래그: 전후/좌우">
                            <div class="joy-stick-mini"></div>
                        </div>
                        <button type="button" class="pad-btn" data-cmd="RC_ROLL_RIGHT" title="우측 이동 (→)">▶</button>

                        <div></div>
                        <button type="button" class="pad-btn" data-cmd="RC_PITCH_UP" title="후진 (↓)">▼</button>
                        <div></div>
                    </div>
                </div>
            </div>
        `;

        const rightPanel = document.querySelector(".panel.right") || document.body;
        rightPanel.appendChild(pad);
        bindGamepadEvents(pad);

        if (!hwPollRafId) {
            hwPollRafId = requestAnimationFrame(pollPhysicalGamepad);
        }
    }    

    function startJog(cmd) {
        stopJog(false);
        emitCommand(cmd);
        jogInterval = setInterval(() => emitCommand(cmd), 200);
    }

    function stopJog(sendStop = true) {
        if (jogInterval) {
            clearInterval(jogInterval);
            jogInterval = null;
            if (sendStop) emitCommand("RC_STOP");
        }
    }

    function initMiniJoystick(containerId, mode) {
        const container = document.getElementById(containerId);
        if (!container) return;
        const stick = container.querySelector(".joy-stick-mini");
        const maxRadius = 10;
        let dragging = false;

        function updateStick(clientX, clientY) {
            const rect = container.getBoundingClientRect();
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            let dx = clientX - cx;
            let dy = clientY - cy;

            const dist = Math.hypot(dx, dy);
            if (dist > maxRadius) {
                dx = (dx / dist) * maxRadius;
                dy = (dy / dist) * maxRadius;
            }

            stick.style.transform = `translate(${dx}px, ${dy}px)`;

            const nx = dx / maxRadius;
            const ny = dy / maxRadius;
            const spd = getSitlConfiguredSpeeds();

            if (mode === "left") {
                joyState.vz = ny >= 0 ? Number((ny * spd.descend).toFixed(2)) : Number((ny * spd.climb).toFixed(2));
                joyState.yaw = Number((nx * spd.yawRate).toFixed(2));
            } else {
                joyState.vx = Number((-ny * spd.cruise).toFixed(2));
                joyState.vy = Number((nx * spd.cruise).toFixed(2));
            }
        }

        function startJoyLoop() {
            if (joyInterval) return;
            joyInterval = setInterval(() => {
                emitCommand(`JOY_MOVE:${joyState.vx},${joyState.vy},${joyState.vz},${joyState.yaw}`);
            }, 100);
        }

        function resetStick() {
            if (!dragging) return;
            dragging = false;
            stick.style.transform = "translate(0px, 0px)";
            if (mode === "left") {
                joyState.vz = 0;
                joyState.yaw = 0;
            } else {
                joyState.vx = 0;
                joyState.vy = 0;
            }
            if (joyState.vx === 0 && joyState.vy === 0 && joyState.vz === 0 && joyState.yaw === 0) {
                clearInterval(joyInterval);
                joyInterval = null;
                emitCommand("RC_STOP");
            }
        }

        container.addEventListener("pointerdown", (e) => {
            e.preventDefault();
            dragging = true;
            container.setPointerCapture(e.pointerId);
            updateStick(e.clientX, e.clientY);
            startJoyLoop();
        });

        container.addEventListener("pointermove", (e) => {
            if (!dragging) return;
            updateStick(e.clientX, e.clientY);
        });

        container.addEventListener("pointerup", resetStick);
        container.addEventListener("pointercancel", resetStick);
    }

    function bindGamepadEvents(pad) {
        pad.querySelectorAll(".pad-btn[data-cmd]").forEach((btn) => {
            const cmd = btn.getAttribute("data-cmd");
            btn.addEventListener("pointerdown", (e) => {
                e.preventDefault();
                btn.classList.add("active");
                startJog(cmd);
            });
            const release = () => {
                btn.classList.remove("active");
                stopJog(true);
            };
            btn.addEventListener("pointerup", release);
            btn.addEventListener("pointerleave", release);
            btn.addEventListener("pointercancel", release);
        });

        pad.querySelectorAll(".pad-center-controls button[data-action]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const action = btn.getAttribute("data-action");
                if (action === "EMERGENCY_KILL") {
                    if (!confirm("⚠️ 모터를 즉시 강제 차단(EMERGENCY KILL)하시겠습니까?")) return;
                }
                emitCommand(action);
            });
        });

        initMiniJoystick("joy-left", "left");
        initMiniJoystick("joy-right", "right");

        // 조종기 모드 드롭다운 선택 시 활성화 및 현재 스로틀 영점 캘리브레이션
        const modeSelect = pad.querySelector("#select-flysky-mode");
        const hwBar = pad.querySelector(".hw-gamepad-bar");
        if (hwBar) hwBar.style.display = "none"; // 접혀있을 때는 바도 숨김

        if (modeSelect) {
            modeSelect.addEventListener("change", (e) => {
                if (isAutoFlightLocked) {
                    e.target.value = "OFF";
                    return;
                }
                currentFlySkyModeKey = e.target.value;
                if (currentFlySkyModeKey === "OFF") {
                    // 물리조종 OFF 선택 즉시 수동 조종 및 카메라 잠금 완전 해제
                    window.releaseGcsCameraAndManualLock();
                    if (typeof window.sendCommand === "function") {
                        window.sendCommand("RC_STOP");
                    }
                } else {
                    takeOver3DManualControl();
                }
            });
        }

        // 접기 / 펼치기 공통 토글 함수
        const collapseBtn = pad.querySelector("#btn-pad-collapse");
        const togglePadCollapse = () => {
            const willExpand = pad.classList.contains("collapsed");
            if (willExpand) {
                pad.classList.remove("collapsed");
                collapseBtn.textContent = "−";
                if (hwBar) hwBar.style.display = "flex";
            } else {
                pad.classList.add("collapsed");
                collapseBtn.textContent = "+";
                if (hwBar) hwBar.style.display = "none";
            }
        };

        collapseBtn.addEventListener("mousedown", (e) => e.stopPropagation());
        collapseBtn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            togglePadCollapse();
        });

        // 원위치 복귀
        const resetBtn = pad.querySelector("#btn-pad-reset");
        resetBtn.addEventListener("mousedown", (e) => e.stopPropagation());
        resetBtn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            pad.classList.add("collapsed");
            collapseBtn.textContent = "+";
            if (hwBar) hwBar.style.display = "none";
            applyDefaultDockPosition(pad);
        });

        // 헤더 드래그 이동 + 제목 클릭 시 펼치기/접기 동시 지원
        const header = pad.querySelector("#gamepad-drag-header");
        let isDragging = false;
        let hasDragged = false;
        let startX = 0, startY = 0;
        let offsetX = 0, offsetY = 0;

        header.style.cursor = "pointer";
        header.addEventListener("mousedown", (e) => {
            if (e.target.closest("button")) return;
            isDragging = true;
            hasDragged = false;
            startX = e.clientX;
            startY = e.clientY;

            const rect = pad.getBoundingClientRect();
            offsetX = e.clientX - rect.left;
            offsetY = e.clientY - rect.top;
        });

        window.addEventListener("mousemove", (e) => {
            if (!isDragging) return;
            if (!hasDragged && Math.hypot(e.clientX - startX, e.clientY - startY) < 5) {
                return;
            }
            hasDragged = true;

            pad.style.setProperty("position", "fixed", "important");
            pad.style.setProperty("bottom", "auto", "important");
            pad.style.setProperty("right", "auto", "important");

            const maxX = Math.max(0, window.innerWidth - pad.offsetWidth);
            const maxY = Math.max(0, window.innerHeight - pad.offsetHeight);
            const nextX = Math.min(maxX, Math.max(0, e.clientX - offsetX));
            const nextY = Math.min(maxY, Math.max(0, e.clientY - offsetY));

            pad.style.setProperty("left", `${nextX}px`, "important");
            pad.style.setProperty("top", `${nextY}px`, "important");
        });

        window.addEventListener("mouseup", (e) => {
            if (isDragging && !hasDragged && e.target.closest("#gamepad-drag-header") && !e.target.closest("button")) {
                togglePadCollapse();
            }
            isDragging = false;
            hasDragged = false;
        });


        const keyMap = {
            KeyW: "RC_THROTTLE_UP",
            KeyS: "RC_THROTTLE_DOWN",
            KeyA: "RC_YAW_LEFT",
            KeyD: "RC_YAW_RIGHT",
            ArrowUp: "RC_PITCH_DOWN",
            ArrowDown: "RC_PITCH_UP",
            ArrowLeft: "RC_ROLL_LEFT",
            ArrowRight: "RC_ROLL_RIGHT"
        };
        let activeKey = null;
        window.addEventListener("keydown", (e) => {
            if (pad.classList.contains("collapsed")) return;
            if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) return;
            if (e.code === "Space") {
                e.preventDefault();
                stopJog(false);
                emitCommand("RC_STOP");
                return;
            }
            if (keyMap[e.code] && activeKey !== e.code) {
                e.preventDefault();
                activeKey = e.code;
                startJog(keyMap[e.code]);
            }
        });
        window.addEventListener("keyup", (e) => {
            if (activeKey === e.code) {
                activeKey = null;
                stopJog(true);
            }
        });
    }

    window.resetGamepadManualOverride = function () {
        manualPose.active = false;
        jogState.vx = 0; jogState.vy = 0; jogState.vz = 0; jogState.yaw = 0;
        joyState.vx = 0; joyState.vy = 0; joyState.vz = 0; joyState.yaw = 0;
        hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", createGamepadDOM);
    } else {
        createGamepadDOM();
    }
})();    