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
    const hwState = { vx: 0, vy: 0, vz: 0, yaw: 0, connected: false, name: "" };

    function getActiveControllerLabel() {
        const modeCfg = getResolvedAxisMapping();
        if (!modeCfg || !modeCfg.enabled) return "🎮 가상 조종기";
        if (hwState.connected && hwState.name) {
            return `🕹️ ${hwState.name} 수동`;
        }
        return "🕹️ 물리조종 수동";
    }

    // 조종기 프로필(메이커/축배열) 정의 (new Array 사용)
    // axes 순서: [CH1(Roll), CH2(Pitch), CH3(Throttle), CH4(Yaw), CH5(Mode), CH6(Arm), CH7(Aux2), CH8(Aux3-카메라각도)]
    const CONTROLLER_PROFILES = {
        OFF:         { label: "🕹️ 물리조종: OFF", enabled: false },
        AUTO:        { label: "🔌 자동 인식 (USB HID)", enabled: true, axes: new Array(0, 1, 2, 3, 4, 5, 6, 7), inv: new Array(false, true, false, false, false, false, false, false) },
        INTERLINK:   { label: "🎮 InterLink DX / Spektrum", enabled: true, axes: new Array(1, 2, 0, 4, 203, 100, 6, 7), inv: new Array(false, true, true, false, false, false, false, false) },
        FLYSKY_STD:  { label: "📡 FlySky (FS-i6X / PL18)", enabled: true, axes: new Array(0, 1, 2, 3, 4, 5, 6, 7), inv: new Array(false, true, false, false, false, false, false, false) },
        RADIOMASTER: { label: "📻 RadioMaster / Jumper", enabled: true, axes: new Array(0, 1, 2, 3, 4, 5, 6, 7), inv: new Array(false, true, true, false, false, false, false, false) },
        FRSKY:       { label: "🛰️ FrSky (Taranis / Horus)", enabled: true, axes: new Array(0, 1, 2, 3, 4, 5, 6, 7), inv: new Array(false, true, true, false, false, false, false, false) },
        FUTABA:      { label: "🎛️ Futaba / JR (TAER)", enabled: true, axes: new Array(1, 2, 0, 3, 4, 5, 6, 7), inv: new Array(false, true, true, false, false, false, false, false) },
        SIYI:        { label: "🛸 SIYI / JIYI / Herelink", enabled: true, axes: new Array(0, 1, 2, 3, 4, 5, 6, 7), inv: new Array(false, true, false, false, false, false, false, false) },
        GAMEPAD:     { label: "🎮 표준 게임패드 (Xbox/PS)", enabled: true, axes: new Array(2, 3, 1, 0, 4, 5, 6, 7), inv: new Array(false, true, true, false, false, false, false, false) },
        CUSTOM:      { label: "⚙️ Setup 매핑 동기화 (커스텀)", enabled: true, axes: new Array(0, 1, 2, 3, 4, 5, 6, 7), inv: new Array(false, true, false, false, false, false, false, false) }
    };

    let currentControllerKey = localStorage.getItem("gcs_rc_profile_key") || "OFF";
    if (!CONTROLLER_PROFILES[currentControllerKey]) currentControllerKey = "OFF";
    let currentStickMode = localStorage.getItem("gcs_rc_stick_mode") || "MODE2";

    // 아날로그 축(0~7), 2단 버튼(100+idx), 3단 스위치 쌍(200+b1) 모두에서 정규화(-1.0 ~ +1.0) 값 추출
    function readUnifiedInputChannel(pad, sourceCode, isInv) {
        if (!pad) return 0;
        let norm = 0;

        if (sourceCode >= 200) {
            // 3단 스위치 연속 쌍 (예: 203 -> Btn3 & Btn4)
            const b1Idx = sourceCode - 200;
            const b2Idx = b1Idx + 1;
            const b1 = pad.buttons && pad.buttons[b1Idx];
            const b2 = pad.buttons && pad.buttons[b2Idx];
            const on1 = Boolean(b1 && (b1.pressed || b1.value > 0.5));
            const on2 = Boolean(b2 && (b2.pressed || b2.value > 0.5));

            if (on1 && !on2) norm = -1.0;
            else if (!on1 && on2) norm = 1.0;
            else norm = 0.0;
        } else if (sourceCode >= 100) {
            // 2단 토글 스위치 (예: 100 -> Btn0)
            const bObj = pad.buttons && pad.buttons[sourceCode - 100];
            const isOn = Boolean(bObj && (bObj.pressed || bObj.value > 0.5));
            norm = isOn ? 1.0 : -1.0;
        } else {
            // 일반 아날로그 축 (0~7)
            const raw = pad.axes && pad.axes[sourceCode];
            if (typeof raw === "number" && !isNaN(raw)) {
                norm = Math.max(-1.0, Math.min(1.0, raw));
            }
        }
        return norm * (isInv ? -1 : 1);
    }

    // 조종기별 고유 저장 키 생성 헬퍼
    function getControllerStorageKey(padId, profileKey) {
        const cleanPad = String(padId || "")
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "")
            .slice(0, 28);
        return cleanPad
            ? `gcs_rc_map_dev_${cleanPad}`
            : `gcs_rc_map_prof_${profileKey || "CUSTOM"}`;
    }

    // Setup 모달(localStorage) 또는 현재 연결된 조종기 장치(activePad.id)별 매핑 반환
    function getResolvedAxisMapping(activePad) {
        const prof = CONTROLLER_PROFILES[currentControllerKey] || CONTROLLER_PROFILES.OFF;
        if (!prof.enabled) return { enabled: false };

        let savedMap = null;
        try {
            // ▼ 바로 이 위치에 들어갑니다! (연결된 USB 조종기 장치 ID 및 프로필별 저장 슬롯 우선 조회)
            const cleanId = activePad
                ? String(activePad.id || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 28)
                : "";
            const devKey = cleanId ? `gcs_rc_map_dev_${cleanId}` : "";
            const profKey = `gcs_rc_map_prof_${currentControllerKey}`;

            savedMap = JSON.parse(
                (devKey && localStorage.getItem(devKey)) ||
                localStorage.getItem(profKey) ||
                localStorage.getItem("gcs_rc_channel_map") ||
                "null"
            );
        } catch (_) {}

        const hasValidSavedMap = savedMap && Array.isArray(savedMap.axes) && savedMap.axes.length >= 6;

        if (hasValidSavedMap) {
            return {
                enabled: true,
                roll: savedMap.axes[0],
                pitch: savedMap.axes[1],
                throttle: savedMap.axes[2],
                yaw: savedMap.axes[3],
                ch5: savedMap.axes[4],
                ch6: savedMap.axes[5],
                ch8: typeof savedMap.axes[7] === "number" ? savedMap.axes[7] : 7,
                invRoll: Boolean(savedMap.inv[0]),
                invPitch: Boolean(savedMap.inv[1]),
                invThrottle: Boolean(savedMap.inv[2]),
                invYaw: Boolean(savedMap.inv[3]),
                invCh5: Boolean(savedMap.inv[4]),
                invCh6: Boolean(savedMap.inv[5]),
                invCh8: Boolean(savedMap.inv[7])
            };
        }

        // 저장된 커스텀 매핑이 없을 때는 선택한 메이커 프리셋 사용
        const baseAxes = [...prof.axes];
        const baseInv  = [...prof.inv];

        if (currentStickMode === "MODE1") {
            [baseAxes[1], baseAxes[2]] = [baseAxes[2], baseAxes[1]];
            [baseInv[1], baseInv[2]]   = [baseInv[2], baseInv[1]];
        }

        return {
            enabled: true,
            roll: baseAxes[0],
            pitch: baseAxes[1],
            throttle: baseAxes[2],
            yaw: baseAxes[3],
            ch5: baseAxes[4],
            ch6: baseAxes[5],
            ch8: typeof baseAxes[7] === "number" ? baseAxes[7] : 7,
            invRoll: Boolean(baseInv[0]),
            invPitch: Boolean(baseInv[1]),
            invThrottle: Boolean(baseInv[2]),
            invYaw: Boolean(baseInv[3]),
            invCh5: Boolean(baseInv[4]),
            invCh6: Boolean(baseInv[5]),
            invCh8: Boolean(baseInv[7])
        };
    }


    function getActiveControllerLabel() {
        const prof = CONTROLLER_PROFILES[currentControllerKey];
        if (!prof || !prof.enabled) return "🎮 가상 조종기";
        if (hwState.connected && hwState.name) return `🕹️ ${hwState.name} (${currentStickMode})`;
        return `🕹️ 물리조종 (${currentStickMode})`;
    }




    // 비행모드(GPS / ATTI / STABILIZE) 통합 전환 함수 (물리 CH5 스위치 & 가상 드롭다운 양방향 동기화)
    window.setGcsFlightMode = function (nextMode, sendToFc = true) {
        if (!FLIGHT_MODE_SPECS[nextMode] || nextMode === currentFlightMode) return;
        currentFlightMode = nextMode;
        const spec = FLIGHT_MODE_SPECS[currentFlightMode];

        const modeEl = document.getElementById("sitl-m-mode");
        if (modeEl) {
            modeEl.textContent = spec.label;
            modeEl.style.color = spec.badgeColor;
        }
        const padModeSel = document.getElementById("select-flight-mode");
        if (padModeSel && padModeSel.value !== currentFlightMode) {
            padModeSel.value = currentFlightMode;
        }
        if (sendToFc && typeof window.sendCommand === "function") {
            window.sendCommand(`MODE:${currentFlightMode}`);
        }
    };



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

    // 조종기 3단 스위치 비행모드 ("GPS" | "ATTI" | "STABILIZE")
    let currentFlightMode = "GPS";
    const FLIGHT_MODE_SPECS = {
        GPS: {
            label: "LOITER(GPS)",
            badgeColor: "#38bdf8",
            drag: 0.88,       // 스틱 중립 시 즉각 정지 (GPS 위치 고정)
            driftEast: 0.0,   // 바람 드리프트 없음
            driftNorth: 0.0,
            altHold: true,
            tiltScale: 0.14
        },
        ATTI: {
            label: "ALT_HOLD(ATTI)",
            badgeColor: "#facc15",
            drag: 0.982,      // 관성으로 길게 미끄러짐 (GPS 위치 고정 해제)
            driftEast: 0.45,  // 초당 0.45m 바람 흘러감 (실기 비상조작 훈련용)
            driftNorth: 0.25,
            altHold: true,
            tiltScale: 0.22
        },
        STABILIZE: {
            label: "STABILIZE(수동)",
            badgeColor: "#f87171",
            drag: 0.99,       // 관성 극대화
            driftEast: 0.65,
            driftNorth: 0.35,
            altHold: false,   // 고도 자동유지 해제 (스로틀 중립 시 미세 하강)
            tiltScale: 0.32
        }
    };

    let lastCh6ArmSwitchState = null;

    // CH5(3단 스위치, Ax4 또는 버튼): GPS / ATTI / STABILIZE 비행모드 전환
    // CH6(2단 스위치, Ax5 또는 버튼): 시동 ON / OFF 연동
    function updateFlightModeFromSwitch(activePad, modeCfg) {
        if (!activePad || !modeCfg) return;

        // 1. CH5: 아날로그 축(Ax4=4 등)과 버튼/스위치(100 이상) 모두 지원하여 비행모드 전환
        if (typeof modeCfg.ch5 === "number" && modeCfg.ch5 >= 0) {
            const ch5Val = readUnifiedInputChannel(activePad, modeCfg.ch5, modeCfg.invCh5);
            let nextMode = "GPS";
            if (ch5Val < -0.35) nextMode = "GPS";
            else if (ch5Val <= 0.35) nextMode = "ATTI";
            else nextMode = "STABILIZE";

            if (nextMode !== currentFlightMode && typeof window.setGcsFlightMode === "function") {
                window.setGcsFlightMode(nextMode, true);
            }
        }

        // 2. CH6: 아날로그 축(Ax5=5 등)과 버튼/스위치(100 이상) 모두 지원하여 시동 ON / OFF 연동
        if (typeof modeCfg.ch6 === "number" && modeCfg.ch6 >= 0) {
            const ch6Val = readUnifiedInputChannel(activePad, modeCfg.ch6, modeCfg.invCh6);
            // 히스테리시스 적용 (+0.30 초과 시 시동 ON, -0.30 미만 시 시동 OFF)
            let wantArmed = lastCh6ArmSwitchState;
            if (ch6Val > 0.30) wantArmed = true;
            else if (ch6Val < -0.30) wantArmed = false;

            if (wantArmed !== null && lastCh6ArmSwitchState !== wantArmed) {
                lastCh6ArmSwitchState = wantArmed;
                if (isMotorArmed !== wantArmed) {
                    isMotorArmed = wantArmed;
                    hasTakenOffInSession = false;
                    groundHoldStartMs = 0;
                    setDronePropellersSpinning(isMotorArmed);
                    updateArmingLockUI();

                    if (isMotorArmed) {
                        takeOver3DManualControl();
                        // gamepad.js 내 startManualFlightEvaluation 호출부 3곳 모두 아래처럼 수정
                        if (!window._isTourFreeCameraMode && typeof window.startManualFlightEvaluation === "function") {
                            window.startManualFlightEvaluation();
                        }
                    } else {
                        jogState.vx = 0; jogState.vy = 0; jogState.vz = 0; jogState.yaw = 0;
                        joyState.vx = 0; joyState.vy = 0; joyState.vz = 0; joyState.yaw = 0;
                        hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
                    }
                }
            }
        }
    }

    let lastCh8CameraNorm = null;

    function updateCameraPitchFromCh8(activePad, modeCfg) {
        if (!activePad || !modeCfg || typeof modeCfg.ch8 !== "number" || modeCfg.ch8 < 0) return;
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || typeof Cesium === "undefined") return;

        const ch8Val = readUnifiedInputChannel(activePad, modeCfg.ch8, modeCfg.invCh8);
        if (isNaN(ch8Val)) return;

        if (lastCh8CameraNorm !== null && Math.abs(ch8Val - lastCh8CameraNorm) < 0.02) return;
        lastCh8CameraNorm = ch8Val;

        // ch8Val(-1.0 ~ +1.0) -> 오프셋(-40° 하향 ~ +35° 상향)
        // gamepad.js -> updateCameraPitchFromCh8 내부 오프셋 계산 줄 수정
window._gcsCameraGimbalPitchOffsetDeg = ch8Val >= 0 ? (ch8Val * 90.0) : (ch8Val * 40.0);

        if (window._gcsViewpointMode === "FOLLOW_45" && typeof window.applyFollow45CameraPose === "function") {
            window.applyFollow45CameraPose();
            ws3d.viewer.scene.requestRender();
            return;
        }
        if (window._gcsViewpointMode === "FPV" && typeof window.applyFpvCameraPose === "function") {
            window.applyFpvCameraPose();
            ws3d.viewer.scene.requestRender();
            return;
        }

        // 조종자 고정 시점 / 투어 선회 중일 때 카메라 Pitch 직접 조절
        const ratio = Math.max(0, Math.min(1, (ch8Val + 1.0) * 0.5));
        const targetPitchDeg = -85.0 + (ratio * 80.0);

        if (window.TourSidebarMgr && typeof window.TourSidebarMgr.setExternalPitchDeg === "function") {
            window.TourSidebarMgr.setExternalPitchDeg(targetPitchDeg);
        }

        const cam = ws3d.viewer.camera;
        cam.setView({
            destination: cam.position,
            orientation: {
                heading: cam.heading,
                pitch: Cesium.Math.toRadians(targetPitchDeg),
                roll: cam.roll
            }
        });
        ws3d.viewer.scene.requestRender();
    }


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
        currentControllerKey = "OFF";
        hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
        jogState.vx = 0; jogState.vy = 0; jogState.vz = 0; jogState.yaw = 0;
        joyState.vx = 0; joyState.vy = 0; joyState.vz = 0; joyState.yaw = 0;

        if (manual3dTimer) {
            clearInterval(manual3dTimer);
            manual3dTimer = null;
        }

        const modeSelect = document.getElementById("select-hw-controller");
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
    window.openAndActivateManualGamepad = function (preferredMode = "AUTO") {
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
        currentControllerKey = preferredMode;
        const modeSelect = document.getElementById("select-hw-controller");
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
        if (window._isTourFreeCameraMode) {
            const ms = Math.max(2.0, Number(window.GcsApp?.state?.manualMaxSpeedMs) || 20);
            return {
                cruise: ms,
                climb: Math.max(2.0, ms * 0.6),
                descend: Math.max(2.0, ms * 0.5),
                yawRate: 1.1
            };
        }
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
            yawRate: 0.55
        };
    }

    // =========================================================================
    // [gamepad.js] 1) applyDefaultDockPosition & createGamepadDOM 부착 위치
    // =========================================================================
    function applyDefaultDockPosition(pad) {
        if (!pad) return;
        const mapHost = window._gcsOriginalMapHost || document.getElementById("gcs-map-panel-host") || document.getElementById("vmap")?.parentElement || document.body;
        if (pad.parentElement !== mapHost) {
            mapHost.appendChild(pad);
        }
        pad.style.setProperty("position", "absolute", "important");
        pad.style.setProperty("left", "auto", "important");
        pad.style.setProperty("top", "auto", "important");
        pad.style.setProperty("right", "12px", "important");
        pad.style.setProperty("bottom", "12px", "important");
        pad.style.setProperty("width", "376px", "important");
        pad.style.setProperty("height", "auto", "important");
        pad.style.setProperty("min-height", "0", "important");
        pad.style.setProperty("max-height", "none", "important");
        pad.style.setProperty("max-width", "calc(100% - 24px)", "important");
        pad.style.setProperty("box-sizing", "border-box", "important");
        pad.style.setProperty("z-index", "90", "important");
    }

    // hexa-sb-logo.glb의 시각적 허브 중심 반환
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
    // 드론 바닥 지상 투영 점(큼직한 파란 원형 점) + 기수 방향 노란색 화살표
    function ensureManualVisualGuides(viewer) {
        const groundDotPos = new Cesium.CallbackProperty(() => {
            const groundH = getUnifiedGroundHeight(viewer, manualPose.lon, manualPose.lat);
            return Cesium.Cartesian3.fromDegrees(manualPose.lon, manualPose.lat, groundH + 0.08);
        }, false);

        let dropEnt = viewer.entities.getById("GCS_MANUAL_DROP_LINE");
        if (dropEnt && dropEnt.polyline) {
            viewer.entities.remove(dropEnt);
            dropEnt = null;
        }

        if (!dropEnt) {
            viewer.entities.add({
                id: "GCS_MANUAL_DROP_LINE",
                position: groundDotPos,
                point: {
                    pixelSize: 16,
                    color: Cesium.Color.DEEPSKYBLUE.withAlpha(0.95),
                    outlineColor: Cesium.Color.WHITE,
                    outlineWidth: 2.5,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
        } else {
            dropEnt.position = groundDotPos;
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
        
        const shouldShowHeadingArrow = !window._isTourFreeCameraMode && window._gcsViewpointMode !== "FPV";
        
        if (!headingEnt) {
            viewer.entities.add({
                id: "GCS_MANUAL_HEADING_LINE",
                show: shouldShowHeadingArrow,
                polyline: {
                    positions: headingPositions,
                    width: 9.0,
                    material: new Cesium.PolylineArrowMaterialProperty(Cesium.Color.YELLOW),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
        } else {
            headingEnt.polyline.positions = headingPositions;
            headingEnt.show = shouldShowHeadingArrow;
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

            // [승계부] groundIdleDrone.model 블록 내부
            if (window.gcsSimulatedDroneEntity.model) {
                const cfg = getDroneModelCfg();
                const mult = window._gcsDroneSizeMultiplier || 1.0;
                window.gcsSimulatedDroneEntity.model.show = true;
                window.gcsSimulatedDroneEntity.model.scale = Number(((cfg.BASE_SCALE || 0.24) * mult).toFixed(3));
                window.gcsSimulatedDroneEntity.model.minimumPixelSize = Math.round((cfg.BASE_MIN_PIXEL_SIZE || 57) * mult);
                window.gcsSimulatedDroneEntity.model.maximumScale = Math.round((cfg.BASE_MAX_SCALE || 72) * mult);
                window.gcsSimulatedDroneEntity.model.disableDepthTestDistance = Number.POSITIVE_INFINITY;
                window.gcsSimulatedDroneEntity.model.distanceDisplayCondition = undefined;
            }

            if (!window.gcsSimulatedDroneEntity.label) {
                window.gcsSimulatedDroneEntity.label = new Cesium.LabelGraphics({
                    text: "🕹️ 비행 대기",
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

        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home") || list[0];

        const hdgInput = document.getElementById("gcs_port_cam_heading");
        const initHeadingDeg = (hdgInput && !isNaN(parseFloat(hdgInput.value)))
            ? parseFloat(hdgInput.value)
            : ((homeNode && !isNaN(parseFloat(homeNode.heading_deg))) ? parseFloat(homeNode.heading_deg) : Cesium.Math.toDegrees(viewer.camera.heading));

        const camCarto = viewer.camera.positionCartographic;
        manualPose.lon = homeNode ? parseFloat(homeNode.lon) : Cesium.Math.toDegrees(camCarto.longitude);
        manualPose.lat = homeNode ? parseFloat(homeNode.lat) : Cesium.Math.toDegrees(camCarto.latitude);
        manualPose.alt = getUnifiedGroundHeight(viewer, manualPose.lon, manualPose.lat);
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
            // [폴백 생성부] viewer.entities.add 내부 model 속성
            model: {
                uri: "/static/assets/hexa-sb-logo.glb",
                scale: Number(((getDroneModelCfg().BASE_SCALE || 0.24) * (window._gcsDroneSizeMultiplier || 1.0)).toFixed(3)),
                minimumPixelSize: Math.round((getDroneModelCfg().BASE_MIN_PIXEL_SIZE || 57) * (window._gcsDroneSizeMultiplier || 1.0)),
                maximumScale: Math.round((getDroneModelCfg().BASE_MAX_SCALE || 72) * (window._gcsDroneSizeMultiplier || 1.0)),
                runAnimations: true
            },            
            label: {
                text: "🕹️ 비행 대기",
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

            if (window.gcsDroneLiveState && window.gcsDroneLiveState.currentStageString === "hover_ready" && destNode) {
                manualPose.lon = parseFloat(destNode.lon);
                manualPose.lat = parseFloat(destNode.lat);
                manualPose.alt = parseFloat(destNode.alt) || 150.0;
                manualPose.heading = viewer.camera.heading || 0.0;
            // } else {
            //     // 현재 H 패드 바닥에 서 있는 대기 드론(GCS_HOME_GROUND_DRONE_MODEL)의 정확한 3D 좌표 그대로 승계
            //     const groundDrone = viewer.entities.getById("GCS_HOME_GROUND_DRONE_MODEL");
            //     const groundPos = groundDrone && groundDrone.position
            //         ? groundDrone.position.getValue(viewer.clock.currentTime)
            //         : null;

            //     if (Cesium.defined(groundPos)) {
            //         const gCarto = Cesium.Cartographic.fromCartesian(groundPos);
            //         const cfg = getDroneModelCfg();
            //         manualPose.lon = Cesium.Math.toDegrees(gCarto.longitude);
            //         manualPose.lat = Cesium.Math.toDegrees(gCarto.latitude);
            //         manualPose.alt = gCarto.height - (cfg.SKID_GROUND_OFFSET_M || 0.0);
            //     } else {
            //         const camCarto = viewer.camera.positionCartographic;
            //         manualPose.lon = homeNode ? parseFloat(homeNode.lon) : Cesium.Math.toDegrees(camCarto.longitude);
            //         manualPose.lat = homeNode ? parseFloat(homeNode.lat) : Cesium.Math.toDegrees(camCarto.latitude);
            //         const baseGroundH = getUnifiedGroundHeight(viewer, manualPose.lon, manualPose.lat);
            //         manualPose.alt = baseGroundH;
            //     }

            //     // 포트카드에 기록된 기체헤딩 그대로 적용
            //     const savedCourseHdg = (homeNode && homeNode.fixedCourseHeading !== undefined)
            //         ? parseFloat(homeNode.fixedCourseHeading)
            //         : ((homeNode && !isNaN(parseFloat(homeNode.heading_deg)))
            //             ? parseFloat(homeNode.heading_deg)
            //             : ((hdgInput && !isNaN(parseFloat(hdgInput.value))) ? parseFloat(hdgInput.value) : Cesium.Math.toDegrees(viewer.camera.heading)));

            //     manualPose.heading = Cesium.Math.toRadians(savedCourseHdg || 0);
            // }



            // 수동 조종 전환 시 현재 화면(카메라 위치/각도) 절대 유지
            
            
             } else {
                // [핵심] 항상 현재 선택된 라인카드(homeNode)의 정확한 좌표·지면고도·방위각 기준으로 드론과 화살표 시작
                if (homeNode && !isNaN(parseFloat(homeNode.lon)) && !isNaN(parseFloat(homeNode.lat))) {
                    manualPose.lon = parseFloat(homeNode.lon);
                    manualPose.lat = parseFloat(homeNode.lat);
                    manualPose.alt = getUnifiedGroundHeight(viewer, manualPose.lon, manualPose.lat);
                } else {
                    const camCarto = viewer.camera.positionCartographic;
                    manualPose.lon = Cesium.Math.toDegrees(camCarto.longitude);
                    manualPose.lat = Cesium.Math.toDegrees(camCarto.latitude);
                    manualPose.alt = getUnifiedGroundHeight(viewer, manualPose.lon, manualPose.lat);
                }

                const savedCourseHdg = (homeNode && homeNode.fixedCourseHeading !== undefined)
                    ? parseFloat(homeNode.fixedCourseHeading)
                    : ((homeNode && !isNaN(parseFloat(homeNode.heading_deg)))
                        ? parseFloat(homeNode.heading_deg)
                        : ((hdgInput && !isNaN(parseFloat(hdgInput.value))) ? parseFloat(hdgInput.value) : Cesium.Math.toDegrees(viewer.camera.heading)));

                manualPose.heading = Cesium.Math.toRadians(savedCourseHdg || 0);
            }
            
            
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

            window.gcsCameraTrackingModeActive = false;
            window._sitlFenceBreached = false;
            window.gcsManualFlightOverrideActive = true;
            window.gcsAutoNodesPreparedGuard = true;
            window.gcsUserManualAltOverrideLock = true;
            window._gcsForceCancelCameraLock = true;

            if (window.gcsDroneLiveState) {
                window.gcsDroneLiveState.currentStageString = "manual_gamepad";
                window.gcsDroneLiveState.isTakeoffConfirmedGuard = false;
                window.gcsDroneLiveState.isFlying = false;
            }

            // 중복 SITL 엔티티 및 RTL 잔여 라벨 정리
            ["GCS_VIRTUAL_3D_SITL_DRONE", "GCS_RTL_EMERGENCY_PATH"].forEach(id => {
                const ent = viewer.entities.getById(id);
                if (ent && ent !== window.gcsSimulatedDroneEntity) {
                    viewer.entities.remove(ent);
                }
            });

            // 드론 엔티티 수동 좌표 콜백 고정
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

        if (!manualPostRenderListener) {
            manualPostRenderListener = function () {
                stepManual3DPhysics();
            };
            viewer.scene.postRender.addEventListener(manualPostRenderListener);
        }
        return true;
    }

    // 순수 지면 바닥 보호만 수행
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
        const maxSafeAlt = window._isTourFreeCameraMode ? (terrainH + 1500.0) : (terrainH + 50.0);

        return {
            safeAlt: Math.max(minSafeAlt, Math.min(maxSafeAlt, nextAlt)),
            groundHeight: terrainH
        };
    }


    let hasTakenOffInSession = false;
    let groundHoldStartMs = 0;

    function triggerAutoLandingDisarm(groundH) {
        // 투어모드 착륙 시 1종 실기 채점/DB 저장 모달이 뜨는 것도 방지
        if (window._isTourFreeCameraMode) { hasTakenOffInSession = false; groundHoldStartMs = 0; return; }
        // 1종 실기 코스(40단계) 중 40단계 미만 중간 착륙(7·8단계)에서는 강제 시동 락킹 및 종료 생략
        const stepTxt = (document.getElementById("c1-pb-step-num")?.textContent || "").trim();
        if (stepTxt && stepTxt !== "40 / 40" && (window.gcsManualFlightCourse?.active || window.FlightLogUI?.isRecording)) {
            hasTakenOffInSession = false;
            groundHoldStartMs = 0;
            return;
        }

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
            window.gcsSimulatedDroneEntity.label.text = `(0.0m, ${seaAlt}m) 착륙`;
            window.gcsSimulatedDroneEntity.label.fillColor = Cesium.Color.LIGHTGREEN;
        }

        // 실기평가 채점 및 10Hz 궤적 서버 DB 자동 저장
        if (typeof window.finishManualFlightAndSaveRecord === "function") {
            window.finishManualFlightAndSaveRecord("AUTO_LAND");
        }
    }

    function stepManual3DPhysics() {
        if (!manualPose.active || typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;

        // [안전 잠금] 시동(isMotorArmed)이 꺼져 있으면 기체 이동 및 물리 연산 완전 차단
        if (!isMotorArmed) {
            jogState.vx = 0; jogState.vy = 0; jogState.vz = 0; jogState.yaw = 0;
            joyState.vx = 0; joyState.vy = 0; joyState.vz = 0; joyState.yaw = 0;
            hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
            window._gcsManualVelRef = { vx: 0, vy: 0, vz: 0 };
            window.gcsLiveSpeedMps = 0.0;
            const speedEl = document.getElementById("sitl-m-speed");
            if (speedEl) speedEl.textContent = "0.0 m/s";
            return;
        }

        const now = performance.now();
        const rawDt = (now - lastManualFrameMs) / 1000.0;
        lastManualFrameMs = now;
        if (rawDt <= 0) return;
        const speedMult = Math.max(1, Number(window._gcsManualSpeedMultiplier) || 1);
        const dt = Math.min(rawDt, 0.05) * speedMult;

        const viewer = ws3d.viewer;
        const cfg = getDroneModelCfg();
        const currentGroundH = getUnifiedGroundHeight(viewer, manualPose.lon, manualPose.lat);
        const currentSkidAlt = manualPose.alt + (cfg.SKID_GROUND_OFFSET_M || 0.0);
        const currentAgl = Math.max(0, currentSkidAlt - currentGroundH);

        const cmdVx = Math.abs(hwState.vx) > 0 ? hwState.vx : (joyState.vx !== 0 ? joyState.vx : jogState.vx);
        const cmdVy = Math.abs(hwState.vy) > 0 ? hwState.vy : (joyState.vy !== 0 ? joyState.vy : jogState.vy);
        const cmdVz = Math.abs(hwState.vz) > 0 ? hwState.vz : (joyState.vz !== 0 ? joyState.vz : jogState.vz);
        const yawRate = Math.abs(hwState.yaw) > 0 ? hwState.yaw : (joyState.yaw !== 0 ? joyState.yaw : jogState.yaw);

        const modeSpec = FLIGHT_MODE_SPECS[currentFlightMode] || FLIGHT_MODE_SPECS.GPS;

        window._gcsManualVelRef = window._gcsManualVelRef || { vx: 0, vy: 0, vz: 0 };
        const vx = (Math.abs(cmdVx) > 0.05) ? cmdVx : (window._gcsManualVelRef.vx * modeSpec.drag);
        const vy = (Math.abs(cmdVy) > 0.05) ? cmdVy : (window._gcsManualVelRef.vy * modeSpec.drag);
        let vz = cmdVz;
        if (!modeSpec.altHold && Math.abs(cmdVz) < 0.05 && currentAgl > 0.05) {
            vz = 0.45; // STABILIZE 모드에서 스로틀 중립 시 서서히 고도 침하
        }
        window._gcsManualVelRef = { vx, vy, vz };

        const speedMps = Math.hypot(vx, vy, vz);
        window.gcsLiveSpeedMps = speedMps;

        const speedEl = document.getElementById("sitl-m-speed");
        if (speedEl) speedEl.textContent = `${speedMps.toFixed(1)} m/s`;

        // 이륙 여부 감지 (상대고도 0.35m 이상 상승 시 이륙 완료로 간주)
        if (isMotorArmed && currentAgl >= 0.35) {
            hasTakenOffInSession = true;
            groundHoldStartMs = 0;
        }

        // 이륙 후 지면(0.03m 이하) 접지 상태 2초 유지 시 자동 착륙 & 시동 끄기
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

        // 공중 부양 상태에서만 ATTI/STABILIZE 바람 드리프트 적용
        const airDriftE = (currentAgl > 0.1) ? modeSpec.driftEast : 0.0;
        const airDriftN = (currentAgl > 0.1) ? modeSpec.driftNorth : 0.0;

        const dEast = (vx * forwardEast + vy * rightEast + airDriftE) * dt;
        const dNorth = (vx * forwardNorth + vy * rightNorth + airDriftN) * dt;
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

        // ["GCS_MANUAL_DROP_LINE", "GCS_MANUAL_HEADING_LINE"].forEach(guideId => {
        //     const gEnt = viewer.entities.getById(guideId);
        //     if (gEnt) gEnt.show = true;
        // });

        const dropEnt = viewer.entities.getById("GCS_MANUAL_DROP_LINE");
        if (dropEnt) dropEnt.show = true;

        const headingEnt = viewer.entities.getById("GCS_MANUAL_HEADING_LINE");
        if (headingEnt) {
            headingEnt.show = !window._isTourFreeCameraMode && window._gcsViewpointMode !== "FPV";
        }

        const groundH = (safety.groundHeight !== undefined && !isNaN(safety.groundHeight)) ? safety.groundHeight : baseH;
        const actualSkidAlt = manualPose.alt + (cfg.SKID_GROUND_OFFSET_M || 0.0);
        const seaAlt = Math.max(0, actualSkidAlt).toFixed(1);
        const rawAgl = Math.max(0, actualSkidAlt - groundH);
        const aglAltStr = rawAgl.toFixed(1);
        const isLandedState = (rawAgl <= 0.03);

        if (window.gcsSimulatedDroneEntity && window.gcsSimulatedDroneEntity.label) {
            let statusSuffix = "";
            if (isLandedState && hasTakenOffInSession && groundHoldStartMs > 0) {
                const remainSec = Math.max(0, 2.0 - (now - groundHoldStartMs) / 1000.0).toFixed(1);
                statusSuffix = ` 착륙 판정중(${remainSec}s)`;
            } else if (isLandedState) {
                statusSuffix = " 착륙";
            }
            window.gcsSimulatedDroneEntity.label.text = `(${aglAltStr}m, ${seaAlt})${statusSuffix}m`;
            window.gcsSimulatedDroneEntity.label.fillColor = isLandedState ? Cesium.Color.LIGHTGREEN : Cesium.Color.GOLD;
        }

         // ▼ [추가] 수동조종 좌표 갱신 직후 1인칭(FPV) 카메라 즉시 동기화
        if (window._gcsViewpointMode === "FPV" && typeof window.applyFpvCameraPose === "function") {
            window.applyFpvCameraPose();
        }

        // 수동조종 좌표 갱신 직후 현재 선택된 추적 관점(45도 상공뷰 / 1인칭 FPV) 즉시 동기화
        if (window._gcsViewpointMode === "FOLLOW_45" && typeof window.applyFollow45CameraPose === "function") {
            window.applyFollow45CameraPose();
        } else if (window._gcsViewpointMode === "FPV" && typeof window.applyFpvCameraPose === "function") {
            window.applyFpvCameraPose();
        }
        viewer.scene.requestRender();
    }


    function applyDeadzone(val) {
        if (Math.abs(val) < DEADZONE) return 0;
        const sign = Math.sign(val);
        return sign * ((Math.abs(val) - DEADZONE) / (1.0 - DEADZONE));
    }

    // 스틱 중앙 부근 정밀 제어를 위한 Expo(지수 곡선) 적용 (expo: 0.0 ~ 0.7)
    function applyStickExpo(val, expo = 0.45) {
        const dz = applyDeadzone(val);
        if (dz === 0) return 0;
        return dz * (1 - expo) + Math.pow(dz, 3) * expo;
    }

    let lastHwMoveSentMs = 0;
    let wasHwMoving = false;
    let prevBtnStates = {};

    function pollPhysicalGamepad() {
        const pads = navigator.getGamepads ? navigator.getGamepads() : [];
        let activePad = null;
        for (let i = 0; i < pads.length; i++) {
            if (pads[i] && pads[i].axes && pads[i].axes.length >= 4) {
                activePad = pads[i];
                break;
            }
        }

        // ▼ activePad를 인자로 전달해야 현재 연결된 조종기(InterLinkDX vs FlySky)의 저장 슬롯을 정확히 읽습니다!
        const modeCfg = getResolvedAxisMapping(activePad);
        const hwInfoEl = document.getElementById("hw-gamepad-status-line");

        if (!activePad) {
            hwState.connected = false;
            if (!isMotorArmed) {
                hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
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

        // Setup 캘리브레이션 모달이 열려 있으면 기체 주행은 대기
        const setupModal = document.getElementById("sv-measure-guide-modal");
        const isSetupCalibrating = setupModal && setupModal.style.display !== "none";

        if (!modeCfg.enabled || isSetupCalibrating) {
            hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
            hwPollRafId = requestAnimationFrame(pollPhysicalGamepad);
            return;
        }

        const spd = getSitlConfiguredSpeeds();
        updateFlightModeFromSwitch(activePad, modeCfg);
        updateCameraPitchFromCh8(activePad, modeCfg); // ◀ 바로 이 줄을 추가하세요!


        // [안전 잠금] 시동이 걸려 있지 않으면 물리 조종기 스틱 조작 전면 차단
        if (!isMotorArmed) {
            hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;
            wasHwMoving = false;
            const leftStick = document.querySelector("#joy-left .joy-stick-mini");
            const rightStick = document.querySelector("#joy-right .joy-stick-mini");
            if (leftStick) leftStick.style.transform = "translate(0px, 0px)";
            if (rightStick) rightStick.style.transform = "translate(0px, 0px)";
            hwPollRafId = requestAnimationFrame(pollPhysicalGamepad);
            return;
        }

        const readStickAxis = (sourceCode, isInv, applyTrim) => {
            let val = readUnifiedInputChannel(activePad, sourceCode, isInv);
            if (applyTrim && sourceCode < 100 && Array.isArray(window._gamepadTrimOffset)) {
                const rawBase = window._gamepadTrimOffset[sourceCode] ?? 0;
                const base = rawBase * (isInv ? -1 : 1);
                if (Math.abs(base) < 0.25) {
                    val = Math.max(-1.0, Math.min(1.0, val - base));
                }
            }
            return val;
        };

        // 좌·우 스틱 모두 동일한 Expo 곡선을 적용해 중앙 부근 미세 조작감 통일
        const rawRoll = applyStickExpo(readStickAxis(modeCfg.roll, modeCfg.invRoll, true), 0.50);
        const rawPitch = applyStickExpo(readStickAxis(modeCfg.pitch, modeCfg.invPitch, true), 0.50);
        const rawYaw = applyStickExpo(readStickAxis(modeCfg.yaw, modeCfg.invYaw, true), 0.40);
        const rawThrottleAxis = readStickAxis(modeCfg.throttle, modeCfg.invThrottle, false);

        if (!window._throttleSafeArmed && rawThrottleAxis <= 0.20) {
            window._throttleSafeArmed = true;
        }

        const safeThrottleInput = window._throttleSafeArmed ? rawThrottleAxis : Math.min(0, rawThrottleAxis);
        const smoothThrottle = applyStickExpo(safeThrottleInput, 0.35);

        // 투어모드에서는 속도 슬라이더(2 ~ 50 m/s) 반영, 교육모드(1종실기)는 기존 정밀 속도(2.5 m/s) 유지
        const sliderSpeedMs = Number(window.GcsApp?.state?.manualMaxSpeedMs) || 20;
        const isTourMode = Boolean(window._isTourFreeCameraMode);

        const manualClimbMax   = isTourMode ? Math.max(2.5, sliderSpeedMs * 0.6) : 2.5;
        const manualDescendMax = isTourMode ? Math.max(2.0, sliderSpeedMs * 0.5) : 2.0;
        const manualHorizMax   = isTourMode ? Math.max(2.5, sliderSpeedMs) : 2.5;
        const manualYawMax     = isTourMode ? 1.1 : 0.65;

        const cfg = getDroneModelCfg();
        const padGroundH = getUnifiedGroundHeight(ws3d?.viewer, manualPose.lon, manualPose.lat);
        const skidAgl = (manualPose.alt + (cfg.SKID_GROUND_OFFSET_M || 0.0)) - padGroundH;
        const isOnGround = (skidAgl <= 0.02);

        if (isOnGround && smoothThrottle < 0.15) {
            hwState.vx = 0;
            hwState.vy = 0;
            hwState.yaw = 0;
            hwState.vz = smoothThrottle < 0 ? Number((-smoothThrottle * manualDescendMax).toFixed(2)) : 0;
        } else {
            hwState.vy = Number((rawRoll * manualHorizMax).toFixed(2));
            hwState.vx = Number((rawPitch * manualHorizMax).toFixed(2));
            hwState.vz = smoothThrottle >= 0
                ? Number((-smoothThrottle * manualClimbMax).toFixed(2))
                : Number((-smoothThrottle * manualDescendMax).toFixed(2));
            hwState.yaw = Number((rawYaw * manualYawMax).toFixed(2));
        }


        const leftStick = document.querySelector("#joy-left .joy-stick-mini");
        const rightStick = document.querySelector("#joy-right .joy-stick-mini");
        if (leftStick) leftStick.style.transform = `translate(${rawYaw * 19}px, ${-smoothThrottle * 19}px)`;
        if (rightStick) rightStick.style.transform = `translate(${rawRoll * 19}px, ${-rawPitch * 19}px)`;

        const isMoving = (hwState.vx !== 0 || hwState.vy !== 0 || hwState.vz !== 0 || hwState.yaw !== 0);
        if (isMoving) {
            takeOver3DManualControl();
            wasHwMoving = true;
        } else if (wasHwMoving) {
            wasHwMoving = false;
            if (typeof window.sendCommand === "function") {
                window.sendCommand("RC_STOP");
            }
        }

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
            hasTakenOffInSession = false;
            groundHoldStartMs = 0;
            setDronePropellersSpinning(isMotorArmed);
            updateArmingLockUI();

            if (isMotorArmed) {
                takeOver3DManualControl();
                // gamepad.js 내 startManualFlightEvaluation 호출부 3곳 모두 아래처럼 수정
                if (!window._isTourFreeCameraMode && typeof window.startManualFlightEvaluation === "function") {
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

                // gamepad.js 내 startManualFlightEvaluation 호출부 3곳 모두 아래처럼 수정
                if (!window._isTourFreeCameraMode && typeof window.startManualFlightEvaluation === "function") {
                    window.startManualFlightEvaluation();
                }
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

    
    // index-sim.html에 정적 선언된 #virtual-gamepad 요소 초기화 및 이벤트 바인딩
    function initVirtualGamepad() {
        const pad = document.getElementById("virtual-gamepad");
        if (!pad || pad.dataset.eventsBound === "true") return;
        pad.dataset.eventsBound = "true";

        applyDefaultDockPosition(pad);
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
        const maxRadius = 19; // 기존 28 -> 19로 2배 이상 확대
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
            if (!isMotorArmed) return; // 시동 OFF 시 가상 조이스틱 드래그 차단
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
        const ctrlSelect = pad.querySelector("#select-hw-controller");
        const stickSelect = pad.querySelector("#select-stick-mode");
        const flightModeSelect = pad.querySelector("#select-flight-mode");
        const hwBar = pad.querySelector(".hw-gamepad-bar");
        if (hwBar) hwBar.style.display = "none";

        // 1) 조종기 메이커 드롭다운 동적 채우기 & 이벤트 바인딩
        if (ctrlSelect) {
            ctrlSelect.innerHTML = Object.entries(CONTROLLER_PROFILES).map(([key, prof]) =>
                `<option value="${key}" ${currentControllerKey === key ? "selected" : ""}>${prof.label}</option>`
            ).join("");

            ctrlSelect.addEventListener("change", (e) => {
                if (isAutoFlightLocked) {
                    e.target.value = "OFF";
                    return;
                }
                currentControllerKey = e.target.value;
                localStorage.setItem("gcs_rc_profile_key", currentControllerKey);
                window._gamepadTrimOffset = null;
                lastCh6ArmSwitchState = null;

                if (currentControllerKey === "OFF") {
                    isMotorArmed = false;
                    hasTakenOffInSession = false;
                    groundHoldStartMs = 0;
                    setDronePropellersSpinning(false);
                    updateArmingLockUI();
                    window.releaseGcsCameraAndManualLock();
                    if (typeof window.sendCommand === "function") window.sendCommand("RC_STOP");
                } else {
                    // 조종기 프로필만 준비하고, 실제 시동/녹화/평가는 사용자가 시동을 켤 때 시작
                    isMotorArmed = false;
                    hasTakenOffInSession = false;
                    groundHoldStartMs = 0;
                    setDronePropellersSpinning(false);
                    updateArmingLockUI();
                }
            });
        }

        // 2) 조작 모드 선택 (Mode 2 / Mode 1)
        if (stickSelect) {
            stickSelect.value = currentStickMode;
            stickSelect.addEventListener("change", (e) => {
                currentStickMode = e.target.value;
                localStorage.setItem("gcs_rc_stick_mode", currentStickMode);
                window._gamepadTrimOffset = null;
            });
        }

        // 3) 비행 모드 선택 (GPS / ATTI / STABILIZE)
        if (flightModeSelect) {
            flightModeSelect.addEventListener("change", (e) => {
                window.setGcsFlightMode(e.target.value, true);
            });
        }

        // 4) [⚙️축설정] 버튼 클릭 시 RC 캘리브레이션 & 스위치 매핑 모달 즉시 오픈
        const calibBtn = pad.querySelector("#btn-calibrate-gamepad");
        if (calibBtn) {
            calibBtn.addEventListener("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (typeof window.svOpenMeasureModal === "function") {
                    window.svOpenMeasureModal("RC1_MIN");
                    // 축설정 후 모달을 닫으면 가상조종기 프로필도 CUSTOM(동기화)으로 자동 전환
                    currentControllerKey = "CUSTOM";
                    localStorage.setItem("gcs_rc_profile_key", "CUSTOM");
                    if (ctrlSelect) ctrlSelect.value = "CUSTOM";
                } else {
                    alert("qgc_setup.js가 로드되지 않았습니다.");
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
        // =========================================================================
        // [gamepad.js] 2) bindGamepadEvents 내 드래그 경계 (부모 창 기준 48px 손잡이)
        // =========================================================================
        header.addEventListener("mousedown", (e) => {
            if (e.target.closest("button")) return;
            isDragging = true;
            hasDragged = false;
            startX = e.clientX;
            startY = e.clientY;

            const host = pad.parentElement || document.body;
            const hostRect = host.getBoundingClientRect();
            const rect = pad.getBoundingClientRect();
            offsetX = e.clientX - (rect.left - hostRect.left);
            offsetY = e.clientY - (rect.top - hostRect.top);
        });

        window.addEventListener("mousemove", (e) => {
            if (!isDragging) return;
            if (!hasDragged && Math.hypot(e.clientX - startX, e.clientY - startY) < 5) {
                return;
            }
            hasDragged = true;

            const host = pad.parentElement || document.body;
            pad.style.setProperty("position", "absolute", "important");
            pad.style.setProperty("bottom", "auto", "important");
            pad.style.setProperty("right", "auto", "important");

            const minGripX = 48;
            const minGripY = 38;
            const minX = -(pad.offsetWidth - minGripX);
            const maxX = host.clientWidth - minGripX;
            const minY = 0;
            const maxY = host.clientHeight - minGripY;

            const nextX = Math.min(maxX, Math.max(minX, e.clientX - offsetX));
            const nextY = Math.min(maxY, Math.max(minY, e.clientY - offsetY));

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
        hasTakenOffInSession = false;
        groundHoldStartMs = 0;
        jogState.vx = 0; jogState.vy = 0; jogState.vz = 0; jogState.yaw = 0;
        joyState.vx = 0; joyState.vy = 0; joyState.vz = 0; joyState.yaw = 0;
        hwState.vx = 0; hwState.vy = 0; hwState.vz = 0; hwState.yaw = 0;

        // [핵심] 수동조종 종료·뷰복귀 시 manualPose의 좌표와 헤딩까지 원본 Home 노드로 즉시 초기화
        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");
        if (homeNode) {
            const lon = parseFloat(homeNode.lon);
            const lat = parseFloat(homeNode.lat);
            if (!isNaN(lon)) manualPose.lon = lon;
            if (!isNaN(lat)) manualPose.lat = lat;
            manualPose.alt = getUnifiedGroundHeight(typeof ws3d !== "undefined" ? ws3d.viewer : null, manualPose.lon, manualPose.lat);

            const origHdg = parseFloat(homeNode.fixedCourseHeading ?? homeNode.heading_deg) || 0;
            manualPose.heading = Cesium.Math.toRadians(origHdg);
        }
    };


    // [신규] 연동비행 전용 자동 시동 상태 동기화 (FC에서 Arming 신호 미수신 시 자동 처리)
    window.setGamepadLiveLinkArmed = function (armed) {
        const shouldArm = Boolean(armed);
        window._gcsLiveLinkAutoArmed = shouldArm;
        setDronePropellersSpinning(shouldArm);

        const pad = document.getElementById("virtual-gamepad");
        if (pad) {
            const armBtn = pad.querySelector('button[data-action="ARM_TOGGLE"]');
            if (armBtn) {
                armBtn.textContent = shouldArm ? "🔴 시동 끄기" : "🟢 시동";
                armBtn.style.background = shouldArm ? "#dc2626" : "#16a34a";
            }
        }
    };


    // =========================================================================
    // [자율비행 전용] 가상조종기 패드 자동 펼치기/닫기 및 스틱·버튼 실시간 디스플레이
    // =========================================================================
    // 자율비행 시작 시 가상 조종기 우측 맨 하단 자동 오픈 (수동 호출과 동일한 컴팩트 사이즈)
    window.setVirtualGamepadAutoDisplayMode = function (enable) {
        const pad = document.getElementById("virtual-gamepad");
        if (!pad) return;
        initVirtualGamepad();

        const collapseBtn = pad.querySelector("#btn-pad-collapse");
        const hwBar = pad.querySelector(".hw-gamepad-bar");
        const bodyEl = pad.querySelector(".gamepad-body");

        if (enable) {
            isAutoFlightLocked = true;
            manualPose.active = false;

            pad.classList.remove("collapsed");
            applyDefaultDockPosition(pad);
            pad.style.setProperty("display", "flex", "important");
            pad.style.setProperty("flex-direction", "column", "important");
            pad.style.setProperty("z-index", "9999", "important");

            if (collapseBtn) collapseBtn.textContent = "−";
            if (hwBar) hwBar.style.display = "flex";
            if (bodyEl) bodyEl.style.setProperty("display", "flex", "important");

            pad.querySelectorAll(".pad-btn[data-cmd], .pad-center-controls button, #joy-left, #joy-right").forEach(el => {
                el.style.opacity = "1";
                el.style.pointerEvents = "none";
            });
        } else {
            isAutoFlightLocked = false;
            window.renderVirtualGamepadAutoInput(0, 0, 0, 0, false, "GPS");

            pad.querySelectorAll(".pad-btn[data-cmd], .pad-center-controls button, #joy-left, #joy-right").forEach(el => {
                el.style.pointerEvents = "";
            });
            updateArmingLockUI();

            pad.classList.add("collapsed");
            pad.style.setProperty("display", "none", "important");
            if (collapseBtn) collapseBtn.textContent = "+";
            if (hwBar) hwBar.style.display = "none";
        }
    };

        window.renderVirtualGamepadAutoInput = function (fwdNorm, rightNorm, climbNorm, yawNorm, isArmed, flightMode) {
        const pad = document.getElementById("virtual-gamepad");
        if (!pad || pad.classList.contains("collapsed")) return;

        const clamp = (v) => Math.max(-1, Math.min(1, v));
        const f = clamp(fwdNorm);
        const r = clamp(rightNorm);
        const c = clamp(climbNorm);
        const y = clamp(yawNorm);

        // Mode 1 / Mode 2 현재 선택된 조작 모드에 맞춰 좌·우 스틱 위치 자동 계산
        const leftStick = pad.querySelector("#joy-left .joy-stick-mini");
        const rightStick = pad.querySelector("#joy-right .joy-stick-mini");
        
        if (currentStickMode === "MODE1") {
            if (leftStick) leftStick.style.transform = `translate(${(y * 19).toFixed(1)}px, ${(-f * 19).toFixed(1)}px)`;
            if (rightStick) rightStick.style.transform = `translate(${(r * 19).toFixed(1)}px, ${(-c * 19).toFixed(1)}px)`;
        } else {
            if (leftStick) leftStick.style.transform = `translate(${(y * 19).toFixed(1)}px, ${(-c * 19).toFixed(1)}px)`;
            if (rightStick) rightStick.style.transform = `translate(${(r * 19).toFixed(1)}px, ${(-f * 19).toFixed(1)}px)`;
        }

        // 십자 방향키 하이라이트 점등
        const setPadBtnHighlight = (cmd, active) => {
            const btn = pad.querySelector(`.pad-btn[data-cmd="${cmd}"]`);
            if (!btn) return;
            if (active) {
                btn.classList.add("active");
                btn.style.background = "#0284c7";
                btn.style.borderColor = "#38bdf8";
                btn.style.color = "#ffffff";
            } else {
                btn.classList.remove("active");
                btn.style.background = "";
                btn.style.borderColor = "";
                btn.style.color = "";
            }
        };

        setPadBtnHighlight("RC_THROTTLE_UP", c > 0.15);
        setPadBtnHighlight("RC_THROTTLE_DOWN", c < -0.15);
        setPadBtnHighlight("RC_YAW_LEFT", y < -0.15);
        setPadBtnHighlight("RC_YAW_RIGHT", y > 0.15);
        setPadBtnHighlight("RC_PITCH_DOWN", f > 0.15);
        setPadBtnHighlight("RC_PITCH_UP", f < -0.15);
        setPadBtnHighlight("RC_ROLL_LEFT", r < -0.15);
        setPadBtnHighlight("RC_ROLL_RIGHT", r > 0.15);

        // 시동 버튼 및 비행모드 드롭다운 실시간 동기화
        const armBtn = pad.querySelector('button[data-action="ARM_TOGGLE"]');
        if (armBtn) {
            armBtn.textContent = isArmed ? "🔴 시동 끄기" : "🟢 시동";
            armBtn.style.background = isArmed ? "#dc2626" : "#16a34a";
        }
        const modeSel = pad.querySelector("#select-flight-mode");
        if (modeSel && flightMode && modeSel.value !== flightMode) {
            modeSel.value = flightMode;
        }
    };

    // 상황바 배속 버튼(.c1-spd-btn) 클릭 시 수동조종 반응 속도 배속 실시간 반영
    document.addEventListener("click", function (e) {
        const spdBtn = e.target.closest(".c1-spd-btn");
        if (!spdBtn) return;
        const nextSpd = parseInt(spdBtn.getAttribute("data-spd"), 10) || 1;
        window._gcsManualSpeedMultiplier = nextSpd;

        const bar = document.getElementById("gcs_class1_playback_bar");
        if (bar) {
            bar.querySelectorAll(".c1-spd-btn").forEach(b => {
                const active = parseInt(b.getAttribute("data-spd"), 10) === nextSpd;
                b.style.background = active ? "#0284c7" : "#1e293b";
                b.style.borderColor = active ? "#38bdf8" : "#475569";
                b.style.color = active ? "#ffffff" : "#cbd5e1";
            });
        }
    }, true);

    lastCh6ArmSwitchState = null;

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initVirtualGamepad);
    } else {
        initVirtualGamepad();
    }
})();