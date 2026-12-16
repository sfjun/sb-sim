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

    function getActiveControllerLabel() {
        const modeCfg = FLYSKY_MODES[currentFlySkyModeKey];
        if (!modeCfg || !modeCfg.enabled) return "🎮 가상 조종기";
        if (hwState.connected && hwState.name) {
            return `🕹️ ${hwState.name} 수동`;
        }
        return "🕹️ 물리조종 수동";
    }

    const FLYSKY_MODES = {
        OFF:        { label: "🕹️ 물리조종: OFF", enabled: false },
        MODE2_AETR: { label: "🕹️ FlySky Mode2 (AETR)", enabled: true, roll: 0, pitch: 1, throttle: 2, yaw: 3, invRoll: false, invPitch: true, invThrottle: false, invYaw: false },
        MODE2_TAER: { label: "🕹️ FlySky Mode2 (TAER)", enabled: true, throttle: 0, roll: 1, pitch: 2, yaw: 3, invRoll: false, invPitch: true, invThrottle: false, invYaw: false },
        STD_PAD_M2: { label: "🎮 표준패드/조종기 Mode2", enabled: true, yaw: 0, throttle: 1, roll: 2, pitch: 3, invRoll: false, invPitch: true, invThrottle: true, invYaw: false },
        MODE1_AETR: { label: "🕹️ Mode1 (AETR)", enabled: true, roll: 0, throttle: 1, pitch: 2, yaw: 3, invRoll: false, invPitch: true, invThrottle: true, invYaw: false },
        CUSTOM:     { label: "⚙️ 사용자 맞춤 설정", enabled: true, yaw: 0, throttle: 1, roll: 2, pitch: 3, invRoll: false, invPitch: true, invThrottle: true, invYaw: false }
    };

    // 페이지 시작 시 FastAPI 서버 DB에서 저장된 조종기 맞춤 설정 불러오기
    fetch("/api/gcs/gamepad-config")
        .then(res => res.ok ? res.json() : null)
        .then(serverCfg => {
            if (serverCfg && typeof serverCfg === "object") {
                FLYSKY_MODES.CUSTOM = serverCfg;
            }
        })
        .catch(() => {});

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

    let isMotorArmed = false;
    let _propSpinTimerId = null;
    let _propSpinAngleRad = 0;
    const PROP_NODE_NAMES = ["prop-61", "prop-62", "prop-63", "prop-64", "prop-65", "prop-66"];

    function setDronePropellersSpinning(spin) {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
        const viewer = ws3d.viewer;
        const shouldSpin = Boolean(spin);

        viewer.clock.shouldAnimate = shouldSpin;
        window._gcsPropSpinActive = shouldSpin;

        const droneEnt = window.gcsSimulatedDroneEntity || viewer.entities.getById("GCS_HOME_GROUND_DRONE_MODEL");
        if (!droneEnt || !droneEnt.model) return;

        droneEnt.model.runAnimations = shouldSpin;

        // 1) Cesium Entity ModelGraphics 공식 nodeTransformations 바인딩 (prop-61 ~ prop-66)
        if (!droneEnt.model.nodeTransformations) {
            droneEnt.model.nodeTransformations = new Cesium.PropertyBag();
        }

        PROP_NODE_NAMES.forEach((nodeName, idx) => {
            const dir = (idx % 2 === 0) ? 1 : -1;
            if (!droneEnt.model.nodeTransformations.hasProperty(nodeName)) {
                droneEnt.model.nodeTransformations.addProperty(
                    nodeName,
                    new Cesium.NodeTransformationProperty({
                        rotation: new Cesium.CallbackProperty(() => {
                            if (!window._gcsPropSpinActive) return Cesium.Quaternion.IDENTITY;
                            return Cesium.Quaternion.fromAxisAngle(Cesium.Cartesian3.UNIT_Z, _propSpinAngleRad * dir);
                        }, false)
                    })
                );
            }
        });

        // 2) 회전 각도 업데이트 루프 (시동 ON 시 고속 회전, OFF 시 즉시 정지)
        if (_propSpinTimerId) {
            clearInterval(_propSpinTimerId);
            _propSpinTimerId = null;
        }

        if (shouldSpin) {
            _propSpinTimerId = setInterval(() => {
                if (!window._gcsPropSpinActive || !ws3d || !ws3d.viewer) return;
                _propSpinAngleRad = (_propSpinAngleRad + 0.95) % (Math.PI * 2);
                ws3d.viewer.scene.requestRender();
            }, 25);
        } else {
            _propSpinAngleRad = 0;
            viewer.scene.requestRender();
        }
    }

    function updateArmingLockUI() {
        const pad = document.getElementById("virtual-gamepad");
        if (!pad) return;

        const armBtn = pad.querySelector('button[data-action="ARM_TOGGLE"]');
        if (armBtn) {
            armBtn.textContent = isMotorArmed ? "🔴 시동 끄기" : "🟢 시동";
            armBtn.style.background = isMotorArmed ? "#dc2626" : "#16a34a";
        }

        // 시동(isMotorArmed)이 꺼져 있으면 정지·복귀·착륙·비상정지 및 십자키/조이스틱 전부 락킹
        pad.querySelectorAll(".pad-btn[data-cmd]").forEach(btn => {
            btn.disabled = !isMotorArmed;
            btn.style.opacity = isMotorArmed ? "1" : "0.4";
            btn.style.pointerEvents = isMotorArmed ? "auto" : "none";
        });

        pad.querySelectorAll(".pad-center-controls button[data-action]").forEach(btn => {
            const act = btn.getAttribute("data-action");
            if (act === "ARM_TOGGLE") return;
            btn.disabled = !isMotorArmed;
            btn.style.opacity = isMotorArmed ? "1" : "0.4";
            btn.style.pointerEvents = isMotorArmed ? "auto" : "none";
        });

        ["joy-left", "joy-right"].forEach(id => {
            const joy = document.getElementById(id);
            if (joy) {
                joy.style.opacity = isMotorArmed ? "1" : "0.4";
                joy.style.pointerEvents = isMotorArmed ? "auto" : "none";
            }
        });
    }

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

    // hexa-sb-logo.glb의 시각적 허브 중심(기준점 + 3.8m) 반환
    const DRONE_VISUAL_HUB_OFFSET_M = 0.35;
    
    function getDroneModelCfg() {
        return window.GCS_DRONE_MODEL_CFG || {
            SKID_GROUND_OFFSET_M: 0.0,
            HUB_CENTER_OFFSET_M: 0.35,
            LABEL_PIXEL_OFFSET: [44, -10]
        };
    }

    function getDroneModelRenderCartesian() {
        const cfg = getDroneModelCfg();
        return Cesium.Cartesian3.fromDegrees(
            manualPose.lon,
            manualPose.lat,
            manualPose.alt + cfg.SKID_GROUND_OFFSET_M
        );
    }

    function getDroneVisualCenterCartesian() {
        const cfg = getDroneModelCfg();
        return Cesium.Cartesian3.fromDegrees(
            manualPose.lon,
            manualPose.lat,
            manualPose.alt + cfg.HUB_CENTER_OFFSET_M
        );
    }

    // 드론 수직 고도 가이드 파선 + 기수 방향 노란색 화살표 (기체 시각 정중앙에 100% 고정)
    function ensureManualVisualGuides(viewer) {
        const dropPositions = new Cesium.CallbackProperty(() => {
            const groundH = viewer.scene.globe
                ? (viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(manualPose.lon, manualPose.lat)) || 0)
                : 0;
            return [
                Cesium.Cartesian3.fromDegrees(manualPose.lon, manualPose.lat, groundH),
                getDroneVisualCenterCartesian()
            ];
        }, false);

        let dropEnt = viewer.entities.getById("GCS_MANUAL_DROP_LINE");
        if (!dropEnt) {
            viewer.entities.add({
                id: "GCS_MANUAL_DROP_LINE",
                polyline: {
                    positions: dropPositions,
                    width: 2.5,
                    material: new Cesium.PolylineDashMaterialProperty({
                        color: Cesium.Color.CYAN.withAlpha(0.9),
                        dashLength: 10.0
                    }),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
        } else {
            dropEnt.polyline.positions = dropPositions;
            dropEnt.show = true;
        }

        const headingPositions = new Cesium.CallbackProperty(() => {
            const centerPos = getDroneVisualCenterCartesian();
            const lineLenM = 6.0;
            const mPerDegLat = 111320.0;
            const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(manualPose.lat));
            const tipLon = manualPose.lon + (lineLenM * Math.sin(manualPose.heading)) / mPerDegLon;
            const tipLat = manualPose.lat + (lineLenM * Math.cos(manualPose.heading)) / mPerDegLat;

            return [
                centerPos,
                Cesium.Cartesian3.fromDegrees(tipLon, tipLat, manualPose.alt + DRONE_VISUAL_HUB_OFFSET_M)
            ];
        }, false);

        let headingEnt = viewer.entities.getById("GCS_MANUAL_HEADING_LINE");
        if (!headingEnt) {
            viewer.entities.add({
                id: "GCS_MANUAL_HEADING_LINE",
                polyline: {
                    positions: headingPositions,
                    width: 9.0,
                    material: new Cesium.PolylineArrowMaterialProperty(Cesium.Color.YELLOW),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
        } else {
            headingEnt.polyline.positions = headingPositions;
            headingEnt.show = true;
        }
    }

    function ensureDroneEntityForManualFlight() {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return false;
        const viewer = ws3d.viewer;

        // 1순위: H 패드 위에 이미 배치된 바닥 대기 드론(GCS_HOME_GROUND_DRONE_MODEL)을 그대로 승계하여 단일화
        const groundIdleDrone = viewer.entities.getById("GCS_HOME_GROUND_DRONE_MODEL");
        if (groundIdleDrone && viewer.entities.contains(groundIdleDrone)) {
            window.gcsSimulatedDroneEntity = groundIdleDrone;
            window.gcsSimulatedDroneEntity.show = true;
            window.gcsSimulatedDroneEntity.availability = undefined;

            // 어떠한 카메라 각도/줌에서도 지형에 파묻히거나 사라지지 않도록 모델 속성 강제 고정
            if (window.gcsSimulatedDroneEntity.model) {
                window.gcsSimulatedDroneEntity.model.show = true;
                window.gcsSimulatedDroneEntity.model.minimumPixelSize = 56;
                window.gcsSimulatedDroneEntity.model.maximumScale = 80;
                window.gcsSimulatedDroneEntity.model.disableDepthTestDistance = Number.POSITIVE_INFINITY;
                window.gcsSimulatedDroneEntity.model.distanceDisplayCondition = undefined;
            }

            if (!window.gcsSimulatedDroneEntity.label) {
                window.gcsSimulatedDroneEntity.label = new Cesium.LabelGraphics({
                    text: "🕹️ 수동 비행 대기",
                    font: 'bold 14px "Malgun Gothic", sans-serif',
                    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                    fillColor: Cesium.Color.GOLD,
                    outlineColor: Cesium.Color.BLACK,
                    outlineWidth: 3,
                    verticalOrigin: Cesium.VerticalOrigin.CENTER,
                    horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
                    pixelOffset: new Cesium.Cartesian2(44, -22),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                });
            } else {
                window.gcsSimulatedDroneEntity.label.pixelOffset = new Cesium.Cartesian2(48, -28);
            }

            return true;
        }

        if (window.gcsSimulatedDroneEntity && viewer.entities.contains(window.gcsSimulatedDroneEntity)) {
            return true;
        }

        // 바닥 대기 드론이 없을 때만 새로 생성 (동일 ID 사용으로 중복 생성 방지)
        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home") || list[0];

        const hdgInput = document.getElementById("gcs_port_cam_heading");
        const initHeadingDeg = (hdgInput && !isNaN(parseFloat(hdgInput.value)))
            ? parseFloat(hdgInput.value)
            : ((homeNode && !isNaN(parseFloat(homeNode.heading_deg))) ? parseFloat(homeNode.heading_deg) : Cesium.Math.toDegrees(viewer.camera.heading));

        const camCarto = viewer.camera.positionCartographic;
        manualPose.lon = homeNode ? parseFloat(homeNode.lon) : Cesium.Math.toDegrees(camCarto.longitude);
        manualPose.lat = homeNode ? parseFloat(homeNode.lat) : Cesium.Math.toDegrees(camCarto.latitude);
        manualPose.alt = homeNode ? (parseFloat(homeNode.roofBase) || 0) : 0;
        manualPose.heading = Cesium.Math.toRadians(initHeadingDeg);

        window.gcsSimulatedDroneEntity = viewer.entities.add({
            id: "GCS_HOME_GROUND_DRONE_MODEL",
            position: new Cesium.CallbackProperty(getDroneModelRenderCartesian, false),
            orientation: new Cesium.CallbackProperty(function () {
                return Cesium.Transforms.headingPitchRollQuaternion(
                    getDroneModelRenderCartesian(),
                    new Cesium.HeadingPitchRoll(manualPose.heading, 0.0, 0.0)
                );
            }, false),
            model: { uri: "/static/assets/hexa-sb-logo.glb", scale: 0.15, minimumPixelSize: 35, maximumScale: 50, runAnimations: true },
            label: {
                text: "🕹️ 수동 비행 대기",
                font: 'bold 14px "Malgun Gothic", sans-serif',
                style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                fillColor: Cesium.Color.GOLD,
                outlineColor: Cesium.Color.BLACK,
                outlineWidth: 3,
                verticalOrigin: Cesium.VerticalOrigin.CENTER,
                horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
                pixelOffset: new Cesium.Cartesian2(44, -22),
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });
        return true;
    }

    let manualPostRenderListener = null;
    let lastManualFrameMs = 0;

    function takeOver3DManualControl() {
        window.gcsManualFlightOverrideActive = true;
        if (!ensureDroneEntityForManualFlight()) return false;
        const viewer = ws3d.viewer;

        if (!manualPose.active) {
            const hdgInput = document.getElementById("gcs_port_cam_heading");
            const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
            const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home") || list[0];
            const destNode = list.find(n => n && n.id === "Destination") || list[list.length - 1];

            // ▼▼▼ [여기에 붙여넣으세요] const destNode = ... 바로 아래 ▼▼▼
            if (window.gcsDroneLiveState && window.gcsDroneLiveState.currentStageString === "hover_ready" && destNode) {
                manualPose.lon = parseFloat(destNode.lon);
                manualPose.lat = parseFloat(destNode.lat);
                manualPose.alt = parseFloat(destNode.alt) || 150.0;
                manualPose.heading = viewer.camera.heading || 0.0;
            } else {
                // 현재 H 패드 바닥에 서 있는 대기 드론(GCS_HOME_GROUND_DRONE_MODEL)의 정확한 3D 좌표 그대로 승계
                const groundDrone = viewer.entities.getById("GCS_HOME_GROUND_DRONE_MODEL");
                const groundPos = groundDrone && groundDrone.position
                    ? groundDrone.position.getValue(viewer.clock.currentTime)
                    : null;

                if (Cesium.defined(groundPos)) {
                    const gCarto = Cesium.Cartographic.fromCartesian(groundPos);
                    const cfg = getDroneModelCfg();
                    manualPose.lon = Cesium.Math.toDegrees(gCarto.longitude);
                    manualPose.lat = Cesium.Math.toDegrees(gCarto.latitude);
                    manualPose.alt = gCarto.height - cfg.SKID_GROUND_OFFSET_M;
                } else {
                    const camCarto = viewer.camera.positionCartographic;
                    manualPose.lon = homeNode ? parseFloat(homeNode.lon) : Cesium.Math.toDegrees(camCarto.longitude);
                    manualPose.lat = homeNode ? parseFloat(homeNode.lat) : Cesium.Math.toDegrees(camCarto.latitude);
                    const baseGroundH = getUnifiedGroundHeight(viewer, manualPose.lon, manualPose.lat);
                    manualPose.alt = baseGroundH;
                }

                // 포트카드에 기록된 기체헤딩 그대로 적용
                const savedCourseHdg = (homeNode && homeNode.fixedCourseHeading !== undefined)
                    ? parseFloat(homeNode.fixedCourseHeading)
                    : ((homeNode && !isNaN(parseFloat(homeNode.heading_deg)))
                        ? parseFloat(homeNode.heading_deg)
                        : ((hdgInput && !isNaN(parseFloat(hdgInput.value))) ? parseFloat(hdgInput.value) : Cesium.Math.toDegrees(viewer.camera.heading)));

                manualPose.heading = Cesium.Math.toRadians(savedCourseHdg || 0);
            }
            // ▲▲▲ 여기까지 ▲▲▲

            // 수동 조종 전환 시 현재 화면(카메라 위치/각도) 절대 유지
            const keepCamPos = Cesium.Cartesian3.clone(viewer.camera.position);
            const keepCamOri = {
                heading: viewer.camera.heading,
                pitch: viewer.camera.pitch,
                roll: viewer.camera.roll
            };

            viewer.clock.shouldAnimate = true;
            viewer.trackedEntity = undefined;

            if (window.gcsMultiCamRenderListener) {
                viewer.scene.postRender.removeEventListener(window.gcsMultiCamRenderListener);
            }
            if (window._sitlActiveRtlListener) {
                viewer.scene.postRender.removeEventListener(window._sitlActiveRtlListener);
                window._sitlActiveRtlListener = null;
            }

            // 화면이 돌아가지 않도록 전환 직전 카메라 시점 즉시 복원
            viewer.camera.setView({ destination: keepCamPos, orientation: keepCamOri });

            // gamepad.js -> takeOver3DManualControl() 내부
            window.gcsCameraTrackingModeActive = false;
            window._sitlFenceBreached = false;
            window.gcsManualFlightOverrideActive = true;
            window.gcsAutoNodesPreparedGuard = true;
            window.gcsUserManualAltOverrideLock = true;
            window._gcsForceCancelCameraLock = true;

            if (window.gcsDroneLiveState) {
                window.gcsDroneLiveState.currentStageString = "manual_gamepad";
                window.gcsDroneLiveState.isTakeoffConfirmedGuard = false;
                window.gcsDroneLiveState.isFlying = false; // map_3d.js 자율비행 고도 보정 루프 비활성화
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

            if (window.gcsSimulatedDroneEntity.model) {
                window.gcsSimulatedDroneEntity.model.heightReference = Cesium.HeightReference.NONE;
            }
            if (window.gcsSimulatedDroneEntity.label) {
                window.gcsSimulatedDroneEntity.label.heightReference = Cesium.HeightReference.NONE;
            }

            window.gcsSimulatedDroneEntity.position = new Cesium.CallbackProperty(getDroneModelRenderCartesian, false);

            window.gcsSimulatedDroneEntity.orientation = new Cesium.CallbackProperty(function () {
                return Cesium.Transforms.headingPitchRollQuaternion(
                    getDroneModelRenderCartesian(),
                    new Cesium.HeadingPitchRoll(manualPose.heading, 0.0, 0.0)
                );
            }, false);

            ensureManualVisualGuides(viewer);

            const badge = document.getElementById("sitl-3d-badge");
            if (badge) {
                badge.textContent = getActiveControllerLabel();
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
    

    // 순수 지면 바닥 보호만 수행 (건물 충돌방지 코드 완전 제거)
    function getUnifiedGroundHeight(viewer, lon, lat) {
        const cfg = getDroneModelCfg();
        if (typeof cfg.LOCKED_PAD_GROUND_ALT === "number" && !isNaN(cfg.LOCKED_PAD_GROUND_ALT)) {
            return cfg.LOCKED_PAD_GROUND_ALT;
        }
        if (viewer && viewer.scene && viewer.scene.globe) {
            const h = viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(lon, lat));
            if (typeof h === "number" && !isNaN(h)) return h;
        }
        return 0;
    }

    function checkManualFlightSafety(viewer, nextLon, nextLat, nextAlt) {
        const terrainH = getUnifiedGroundHeight(viewer, nextLon, nextLat);
        const cfg = getDroneModelCfg();
        const minSafeAlt = terrainH - (cfg.SKID_GROUND_OFFSET_M || 0.0);
        const maxSafeAlt = terrainH + 50.0;

        return {
            safeAlt: Math.max(minSafeAlt, Math.min(maxSafeAlt, nextAlt)),
            groundHeight: terrainH
        };
    }

    // 20Hz / postRender 수동 조종 물리 적분 + 충돌 방지 + 기수(12시 방향) 동기화
    let hasTakenOffInSession = false;
    let groundHoldStartMs = 0;

    function triggerAutoLandingDisarm(groundH) {
        const cfg = getDroneModelCfg();
        manualPose.alt = groundH - (cfg.SKID_GROUND_OFFSET_M || 0.0);
        hasTakenOffInSession = false;
        groundHoldStartMs = 0;

        jogState.vx = 0; jogState.vy = 0; jogState.vz = 0; jogState.yaw = 0;
        joyState.vx = 0; joyState.vy = 0; joyState.vz = 0; joyState.yaw = 0;
        hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
        window.gcsLiveSpeedMps = 0.0;

        isMotorArmed = false;
        setDronePropellersSpinning(false);
        updateArmingLockUI();

        if (window.gcsSimulatedDroneEntity && window.gcsSimulatedDroneEntity.label) {
            const seaAlt = Math.max(0, groundH).toFixed(1);
            window.gcsSimulatedDroneEntity.label.text = `🕹️ 수동 비행 대기 (0.0, ${seaAlt}) 착륙`;
            window.gcsSimulatedDroneEntity.label.fillColor = Cesium.Color.LIGHTGREEN;
        }

        if (typeof window.finishManualFlightAndSaveRecord === "function") {
            window.finishManualFlightAndSaveRecord("AUTO_LAND");
        }
    }

    function stepManual3DPhysics() {
        if (!manualPose.active || typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;

        const now = performance.now();
        const rawDt = (now - lastManualFrameMs) / 1000.0;
        lastManualFrameMs = now;
        if (rawDt <= 0) return;
        const dt = Math.min(rawDt, 0.05);

        const vx = Math.abs(hwState.vx) > 0 ? hwState.vx : (joyState.vx !== 0 ? joyState.vx : jogState.vx);
        const vy = Math.abs(hwState.vy) > 0 ? hwState.vy : (joyState.vy !== 0 ? joyState.vy : jogState.vy);
        const vz = Math.abs(hwState.vz) > 0 ? hwState.vz : (joyState.vz !== 0 ? joyState.vz : jogState.vz);
        const yawRate = Math.abs(hwState.yaw) > 0 ? hwState.yaw : (joyState.yaw !== 0 ? joyState.yaw : jogState.yaw);

        window._gcsManualVelRef = { vx, vy, vz };

        const speedMps = Math.hypot(vx, vy, vz);
        window.gcsLiveSpeedMps = speedMps;

        const speedEl = document.getElementById("sitl-m-speed");
        if (speedEl) speedEl.textContent = `${speedMps.toFixed(1)} m/s`;

        const viewer = ws3d.viewer;
        const cfg = getDroneModelCfg();
        const currentGroundH = getUnifiedGroundHeight(viewer, manualPose.lon, manualPose.lat);
        const currentSkidAlt = manualPose.alt + (cfg.SKID_GROUND_OFFSET_M || 0.0);
        const currentAgl = Math.max(0, currentSkidAlt - currentGroundH);

        if (isMotorArmed && currentAgl >= 0.35) {
            hasTakenOffInSession = true;
            groundHoldStartMs = 0;
        }

        if (isMotorArmed && hasTakenOffInSession && currentAgl <= 0.03 && vz >= 0) {
            if (groundHoldStartMs === 0) {
                groundHoldStartMs = now;
            } else if ((now - groundHoldStartMs) >= 2000) {
                triggerAutoLandingDisarm(currentGroundH);
                return;
            }
        } else if (currentAgl > 0.03 || vz < 0) {
            groundHoldStartMs = 0;
        }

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

        const safety = checkManualFlightSafety(viewer, candidateLon, candidateLat, candidateAlt);

        manualPose.lon = candidateLon;
        manualPose.lat = candidateLat;
        manualPose.alt = safety.safeAlt;

        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home") || list[0];
        const baseH = homeNode ? (parseFloat(homeNode.roofBase) || 0) : 0;
        const relAlt = Math.max(0, manualPose.alt - baseH);
        const altEl = document.getElementById("sitl-m-alt");
        if (altEl) altEl.textContent = `${manualPose.alt.toFixed(1)}m (+${relAlt.toFixed(1)}m)`;

        if (!window.gcsSimulatedDroneEntity || !viewer.entities.contains(window.gcsSimulatedDroneEntity)) {
            window.gcsSimulatedDroneEntity = null;
            ensureDroneEntityForManualFlight();
            if (window.gcsSimulatedDroneEntity) {
                window.gcsSimulatedDroneEntity.position = new Cesium.CallbackProperty(getDroneModelRenderCartesian, false);
                window.gcsSimulatedDroneEntity.orientation = new Cesium.CallbackProperty(function () {
                    return Cesium.Transforms.headingPitchRollQuaternion(
                        getDroneModelRenderCartesian(),
                        new Cesium.HeadingPitchRoll(manualPose.heading, 0.0, 0.0)
                    );
                }, false);
            }
        }

        if (window.gcsSimulatedDroneEntity) {
            window.gcsSimulatedDroneEntity.show = true;
            if (window.gcsSimulatedDroneEntity.model) {
                window.gcsSimulatedDroneEntity.model.show = true;
                window.gcsSimulatedDroneEntity.model.heightReference = Cesium.HeightReference.NONE;
                window.gcsSimulatedDroneEntity.model.disableDepthTestDistance = Number.POSITIVE_INFINITY;
            }
            if (window.gcsSimulatedDroneEntity.label) {
                window.gcsSimulatedDroneEntity.label.show = true;
                window.gcsSimulatedDroneEntity.label.heightReference = Cesium.HeightReference.NONE;
                window.gcsSimulatedDroneEntity.label.disableDepthTestDistance = Number.POSITIVE_INFINITY;
            }
        }

        ["GCS_MANUAL_DROP_LINE", "GCS_MANUAL_HEADING_LINE"].forEach(guideId => {
            const gEnt = viewer.entities.getById(guideId);
            if (gEnt) gEnt.show = true;
        });

        const groundH = (safety.groundHeight !== undefined && !isNaN(safety.groundHeight)) ? safety.groundHeight : baseH;
        const actualSkidAlt = manualPose.alt + (cfg.SKID_GROUND_OFFSET_M || 0.0);
        const seaAlt = Math.max(0, actualSkidAlt).toFixed(1);
        const rawAgl = Math.max(0, actualSkidAlt - groundH);
        const aglAltStr = rawAgl.toFixed(1);
        const isLandedState = (rawAgl <= 0.03);

        if (window.gcsSimulatedDroneEntity && window.gcsSimulatedDroneEntity.label) {
            const prefix = getActiveControllerLabel();
            let statusSuffix = "";
            if (isLandedState && hasTakenOffInSession && groundHoldStartMs > 0) {
                const remainSec = Math.max(0, 2.0 - (now - groundHoldStartMs) / 1000.0).toFixed(1);
                statusSuffix = ` 착륙 판정중(${remainSec}s)`;
            } else if (isLandedState) {
                statusSuffix = " 착륙";
            }
            window.gcsSimulatedDroneEntity.label.text = `${prefix} (${aglAltStr}, ${seaAlt})${statusSuffix}`;
            window.gcsSimulatedDroneEntity.label.fillColor = isLandedState ? Cesium.Color.LIGHTGREEN : Cesium.Color.GOLD;
        }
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
            // axes가 2개 이상 있는 실제 조종기 우선 선택 (마우스/가상장치 제외)
            if (pads[i] && pads[i].axes && pads[i].axes.length >= 4) {
                activePad = pads[i];
                break;
            }
        }

        const modeCfg = FLYSKY_MODES[currentFlySkyModeKey] || FLYSKY_MODES.OFF;
        const hwInfoEl = document.getElementById("hw-gamepad-status-line");

        if (!activePad) {
            hwState.connected = false;

            if (!isMotorArmed) {
                hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
                hwPollRafId = requestAnimationFrame(pollPhysicalGamepad);
                return;
            }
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

        const rawAxes = activePad.axes || [];

        if (!window._gamepadTrimOffset || window._gamepadTrimMode !== currentFlySkyModeKey) {
            window._gamepadTrimOffset = [...rawAxes];
            window._gamepadTrimMode = currentFlySkyModeKey;
            window._throttleSafeArmed = false; // 모드 전환 시 안전 잠금 초기화
        }

        const getCenteredAxis = (axisIdx) => {
            const cur = rawAxes[axisIdx] || 0;
            const base = (window._gamepadTrimOffset && window._gamepadTrimOffset[axisIdx] !== undefined)
                ? window._gamepadTrimOffset[axisIdx]
                : 0;
            const trim = Math.abs(base) < 0.25 ? base : 0;
            return Math.max(-1.0, Math.min(1.0, cur - trim));
        };

        const rawRoll = applyDeadzone(getCenteredAxis(modeCfg.roll)) * (modeCfg.invRoll ? -1 : 1);
        const rawPitch = applyDeadzone(getCenteredAxis(modeCfg.pitch)) * (modeCfg.invPitch ? -1 : 1);
        const rawYaw = applyDeadzone(getCenteredAxis(modeCfg.yaw)) * (modeCfg.invYaw ? -1 : 1);

        // 새 조종기(FlySky FS-i6XCN) 정방향: 스틱 위 = 상승(+), 스틱 아래 = 하강(-), 중앙 = 정지(0)
        const throttleSign = (currentFlySkyModeKey === "CUSTOM")
            ? (modeCfg.invThrottle ? -1 : 1)
            : 1;

        const rawThrottleAxis = (rawAxes[modeCfg.throttle] || 0) * throttleSign;

        // [안전 잠금] 처음 모드를 켰을 때 스틱이 위로 올라가 있으면 바로 날아가지 않도록,
        // 스틱을 한 번 중앙(0.20 이하)이나 아래로 내리기 전까지 상승 차단
        if (!window._throttleSafeArmed) {
            if (rawThrottleAxis <= 0.20) {
                window._throttleSafeArmed = true;
            }
        }

        const safeThrottleInput = window._throttleSafeArmed ? rawThrottleAxis : Math.min(0, rawThrottleAxis);
        const linearThrottle = applyDeadzone(safeThrottleInput);
        // 상승·하강은 지수 감쇠 없이 1:1 선형 반응 + 충분한 속도 확보 (상승 5.5m/s, 하강 4.0m/s)
        const smoothThrottle = linearThrottle;
        const manualClimbMax = Math.max(5.5, spd.climb);
        const manualDescendMax = Math.max(4.0, spd.descend);

        // 좌우·전후 수평 이동은 2.5배 부스트를 빼고 정밀 실기 조작 속도(최대 4.5m/s)로 안정화
        const manualHorizMax = Math.min(4.5, spd.cruise / MANUAL_SPEED_BOOST);

        // 지면(0.02m 이내)에 완전히 닿아 있을 때만 수평 이동을 잠그고, 하강 스틱 입력은 0.0m까지 끝까지 허용
        const cfg = getDroneModelCfg();
        const padGroundH = getUnifiedGroundHeight(ws3d?.viewer, manualPose.lon, manualPose.lat);
        const skidAgl = (manualPose.alt + (cfg.SKID_GROUND_OFFSET_M || 0.0)) - padGroundH;
        const isOnGround = (skidAgl <= 0.02);

        if (isOnGround && smoothThrottle < 0.15) {
            hwState.vx = 0;
            hwState.vy = 0;
            hwState.yaw = 0;
            // 하강 스틱(smoothThrottle < 0)은 그대로 통과시켜 0.0m 접지 및 2초 유지 판정 작동
            hwState.vz = smoothThrottle < 0 ? Number((-smoothThrottle * manualDescendMax).toFixed(2)) : 0;
        } else {
            hwState.vy = Number((rawRoll * manualHorizMax).toFixed(2));
            hwState.vx = Number((rawPitch * manualHorizMax).toFixed(2));
            hwState.vz = smoothThrottle >= 0
                ? Number((-smoothThrottle * manualClimbMax).toFixed(2))
                : Number((-smoothThrottle * manualDescendMax).toFixed(2));
            hwState.yaw = Number((rawYaw * spd.yawRate).toFixed(2));
        }

        let hasTakenOffInSession = false;
        let groundHoldStartMs = 0;

        function triggerAutoLandingDisarm(groundH) {
            const cfg = getDroneModelCfg();
            manualPose.alt = groundH - (cfg.SKID_GROUND_OFFSET_M || 0.0);
            hasTakenOffInSession = false;
            groundHoldStartMs = 0;

            // 조작 벡터 즉시 초기화
            jogState.vx = 0; jogState.vy = 0; jogState.vz = 0; jogState.yaw = 0;
            joyState.vx = 0; joyState.vy = 0; joyState.vz = 0; joyState.yaw = 0;
            hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
            window.gcsLiveSpeedMps = 0.0;

            // 자동 시동 해제 + 프로펠러 정지 + 조작 락킹
            isMotorArmed = false;
            setDronePropellersSpinning(false);
            updateArmingLockUI();

            if (window.gcsSimulatedDroneEntity && window.gcsSimulatedDroneEntity.label) {
                const seaAlt = Math.max(0, groundH).toFixed(1);
                window.gcsSimulatedDroneEntity.label.text = `🕹️ 수동 비행 대기 (0.0, ${seaAlt}) 착륙`;
                window.gcsSimulatedDroneEntity.label.fillColor = Cesium.Color.LIGHTGREEN;
            }

            // 실기평가 채점 및 10Hz 궤적 서버 DB 자동 저장
            if (typeof window.finishManualFlightAndSaveRecord === "function") {
                window.finishManualFlightAndSaveRecord("AUTO_LAND");
            }
        }
        // const btns = activePad.buttons || [];

        const leftStick = document.querySelector("#joy-left .joy-stick-mini");
        const rightStick = document.querySelector("#joy-right .joy-stick-mini");
        if (leftStick) leftStick.style.transform = `translate(${rawYaw * 10}px, ${-smoothThrottle * 10}px)`;
        if (rightStick) rightStick.style.transform = `translate(${rawRoll * 10}px, ${-rawPitch * 10}px)`;
        
        
        const isMoving = (hwState.vx !== 0 || hwState.vy !== 0 || hwState.vz !== 0 || hwState.yaw !== 0);
        const now = performance.now();

        if (isMoving) {
            takeOver3DManualControl();
            // 3D 로컬 수동 시뮬레이션 중에는 백엔드 SITL 텔레메트리 간섭 방지를 위해 JOY_MOVE 전송 생략
            wasHwMoving = true;
        } else if (wasHwMoving) {
            wasHwMoving = false;
            if (typeof window.sendCommand === "function") {
                window.sendCommand("RC_STOP");
            }
        }

        // const btns = activePad.buttons || [];
        // const btnActionMap = { 0: "TAKEOFF", 1: "RC_STOP", 2: "RTH", 3: "LAND" };
        
        // Object.entries(btnActionMap).forEach(([idxStr, act]) => {
        //     const idx = Number(idxStr);
        //     const pressed = Boolean(btns[idx] && (btns[idx].pressed || btns[idx].value > 0.7));
        //     if (pressed && !prevBtnStates[idx]) {
        //         emitCommand(act);
        //     }
        //     prevBtnStates[idx] = pressed;
        // });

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

        if (cmd === "ARM_TOGGLE") {
            isMotorArmed = !isMotorArmed;
            setDronePropellersSpinning(isMotorArmed);
            updateArmingLockUI();

            if (isMotorArmed) {
                takeOver3DManualControl();
                if (typeof window.startManualFlightEvaluation === "function") {
                    window.startManualFlightEvaluation();
                }
            } else {
                jogState.vx = 0; jogState.vy = 0; jogState.vz = 0; jogState.yaw = 0;
                joyState.vx = 0; joyState.vy = 0; joyState.vz = 0; joyState.yaw = 0;
                hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
            }
            return;
        }

        // 시동이 걸려있지 않으면 모든 명령 실행 락킹
        if (!isMotorArmed) return;

        if (typeof window.sendCommand === "function") {
            window.sendCommand(cmd);
        }

        if (cmd === "TAKEOFF") {
            if (takeOver3DManualControl()) {
                const viewer = ws3d.viewer;
                const liveGroundH = (viewer && viewer.scene && viewer.scene.globe)
                    ? viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(manualPose.lon, manualPose.lat))
                    : NaN;
                const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
                const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home") || list[0];
                const baseH = (typeof liveGroundH === "number" && !isNaN(liveGroundH) && liveGroundH > 0)
                    ? liveGroundH
                    : (homeNode ? (parseFloat(homeNode.roofBase) || 0) : 0);

                if (manualPose.alt < baseH + 4.5) {
                    manualPose.alt = baseH + 5.0; // 지면 위 5m 호버링 이륙
                }

                // ▼▼▼ [기존 코드는 그대로 두고, 이 부분만 추가해 주세요] ▼▼▼
                if (typeof window.startManualFlightEvaluation === "function") {
                    window.startManualFlightEvaluation();
                }
                // ▲▲▲ 여기까지 ▲▲▲
            }
            return;
        }
        
        if (cmd === "RTH") {
            manualPose.active = false;
            const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
            const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home") || list[0];
            if (homeNode && typeof window.sitl3dTriggerNativeMap3dRtl === "function") {
                const cfg = getDroneModelCfg();
                const padGroundH = (typeof cfg.LOCKED_PAD_GROUND_ALT === "number")
                    ? cfg.LOCKED_PAD_GROUND_ALT
                    : (parseFloat(homeNode.roofBase) || 0);
                const targetLandingRenderAlt = padGroundH + cfg.SKID_GROUND_OFFSET_M;

                window.sitl3dTriggerNativeMap3dRtl(
                    manualPose.lat, manualPose.lon, manualPose.alt + cfg.SKID_GROUND_OFFSET_M,
                    parseFloat(homeNode.lat), parseFloat(homeNode.lon), targetLandingRenderAlt,
                    "조종기 RTH 복귀"
                );
                if (typeof window.finishManualFlightAndSaveRecord === "function") {
                    setTimeout(() => window.finishManualFlightAndSaveRecord("RTH"), 2500);
                }
            }
            return;
        }
        if (cmd === "LAND") {
            manualPose.active = false;
            if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && typeof window.sitl3dTriggerNativeMap3dRtl === "function") {
                const cfg = getDroneModelCfg();
                const groundH = getUnifiedGroundHeight(ws3d.viewer, manualPose.lon, manualPose.lat);
                const targetLandingRenderAlt = groundH + cfg.SKID_GROUND_OFFSET_M;

                window.sitl3dTriggerNativeMap3dRtl(
                    manualPose.lat, manualPose.lon, manualPose.alt + cfg.SKID_GROUND_OFFSET_M,
                    manualPose.lat, manualPose.lon, targetLandingRenderAlt,
                    "조종기 수직 착륙"
                );
                if (typeof window.finishManualFlightAndSaveRecord === "function") {
                    setTimeout(() => window.finishManualFlightAndSaveRecord("LAND"), 1800);
                }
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
                    <option value="MODE2_AETR">🕹️ FlySky Mode2 (AETR)</option>
                    <option value="MODE2_TAER">🕹️ FlySky Mode2 (TAER)</option>
                    <option value="STD_PAD_M2">🎮 표준패드/조종기 Mode2</option>
                    <option value="MODE1_AETR">🕹️ Mode1 (AETR)</option>
                    <option value="CUSTOM">⚙️ 사용자 맞춤 설정</option>
                </select>
                <button type="button" id="btn-calibrate-gamepad" title="새 조종기 스틱 축 자동 감지" style="background:#334155; color:#facc15; border:1px solid #475569; border-radius:4px; padding:2px 6px; font-size:10px; font-weight:700; cursor:pointer;">⚙️축설정</button>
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
                    <button type="button" class="btn-green" data-action="ARM_TOGGLE">🟢 시동</button>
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
                    isMotorArmed = false;
                    setDronePropellersSpinning(false);
                    updateArmingLockUI();
                    window.releaseGcsCameraAndManualLock();
                    if (typeof window.sendCommand === "function") {
                        window.sendCommand("RC_STOP");
                    }
                } else {
                    isMotorArmed = true;
                    setDronePropellersSpinning(true);
                    updateArmingLockUI();
                    takeOver3DManualControl();
                }
            });
        }

        // ▼▼▼ [여기에 새로 추가해 주세요] [⚙️축설정] 버튼 클릭 시 4단계 스틱 자동 감지 + 서버 DB 저장 ▼▼▼
        const calibBtn = pad.querySelector("#btn-calibrate-gamepad");
        if (calibBtn) {
            calibBtn.addEventListener("click", () => {
                const pads = navigator.getGamepads ? navigator.getGamepads() : [];
                let activePad = null;
                for (let i = 0; i < pads.length; i++) {
                    if (pads[i] && pads[i].connected) { activePad = pads[i]; break; }
                }
                if (!activePad) {
                    alert("⚠️ 먼저 USB 조종기를 연결하고 스틱을 한 번 움직여 인식시켜 주세요.");
                    return;
                }

                const baseAxes = [...activePad.axes];
                const steps = [
                    { key: "throttle", invKey: "invThrottle", msg: "1/4단계: 드론을 [상승(위로)] 올릴 스틱을 끝까지 밀고 확인을 누르세요." },
                    { key: "yaw",      invKey: "invYaw",      msg: "2/4단계: 드론을 [우회전(시계방향)] 시킬 스틱을 끝까지 밀고 확인을 누르세요." },
                    { key: "pitch",    invKey: "invPitch",    msg: "3/4단계: 드론을 [전진(앞으로)] 시킬 스틱을 끝까지 밀고 확인을 누르세요." },
                    { key: "roll",     invKey: "invRoll",     msg: "4/4단계: 드론을 [우측 이동] 시킬 스틱을 끝까지 밀고 확인을 누르세요." }
                ];

                const newCfg = {
                    label: "⚙️ 사용자 맞춤 설정",
                    enabled: true,
                    roll: 0, pitch: 1, throttle: 2, yaw: 3,
                    invRoll: false, invPitch: false, invThrottle: false, invYaw: false
                };

                for (let s = 0; s < steps.length; s++) {
                    const st = steps[s];
                    if (!confirm(st.msg)) return;

                    const curPad = navigator.getGamepads()[activePad.index];
                    let bestIdx = 0;
                    let maxDiff = 0;
                    let signedVal = 0;

                    curPad.axes.forEach((val, idx) => {
                        const diff = Math.abs(val - (baseAxes[idx] || 0));
                        if (diff > maxDiff) {
                            maxDiff = diff;
                            bestIdx = idx;
                            signedVal = val;
                        }
                    });

                    if (maxDiff < 0.35) {
                        alert("⚠️ 스틱 움직임이 감지되지 않았습니다. 다시 시도해 주세요.");
                        return;
                    }

                    newCfg[st.key] = bestIdx;
                    newCfg[st.invKey] = (signedVal < 0);
                }

                FLYSKY_MODES.CUSTOM = newCfg;
                currentFlySkyModeKey = "CUSTOM";
                if (modeSelect) modeSelect.value = "CUSTOM";

                // FastAPI 서버 DB에 영구 저장
                fetch("/api/gcs/gamepad-config", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(newCfg)
                })
                .then(res => {
                    if (!res.ok) throw new Error("서버 저장 실패");
                    alert(`✅ 새 조종기 축 매핑이 서버 DB에 저장되었습니다!\n(상승:축${newCfg.throttle}, 회전:축${newCfg.yaw}, 전진:축${newCfg.pitch}, 좌우:축${newCfg.roll})`);
                })
                .catch(() => {
                    alert("⚠️ 서버 저장에 실패했습니다. FastAPI 서버 연결 상태를 확인해 주세요.");
                });
            });
        }
        // ▲▲▲ 여기까지 추가 ▲▲▲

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
            if (!isMotorArmed) return;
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
        updateArmingLockUI();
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