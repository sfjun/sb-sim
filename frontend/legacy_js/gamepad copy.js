// =========================================================================
// gamepad.js - 가상 조종기 모듈 (접힌 상태 시작 + 비상정지 + 미니 스틱 + WASD)
// =========================================================================

(function () {
    let jogInterval = null;
    let joyInterval = null;

    const joyState = { vx: 0, vy: 0, vz: 0, yaw: 0 };
    const MAX_V_SPEED = 2.0;
    const MAX_Z_SPEED = 1.0;
    const MAX_YAW_RATE = 0.5;

    function emitCommand(cmd) {
        if (typeof window.sendCommand === "function") {
            window.sendCommand(cmd);
        } else {
            console.warn("[Gamepad] sendCommand 함수를 찾을 수 없습니다:", cmd);
        }
    }

    // =====================================================================
    // 1. DOM 생성 (초기 상태: 좌측 하단, 접힌 상태)
    // =====================================================================
    function createGamepadDOM() {
        if (document.getElementById("virtual-gamepad")) return;

        const pad = document.createElement("div");
        pad.id = "virtual-gamepad";
        pad.className = "virtual-gamepad collapsed"; // 접힌 채로 시작
        pad.innerHTML = `
            <div class="gamepad-header" id="gamepad-drag-header">
                <span class="gamepad-title">🎮 가상 조종기</span>
                <div class="gamepad-header-actions">
                    <button type="button" class="gamepad-btn" id="btn-pad-reset" title="원위치로 복귀">↺</button>
                    <button type="button" class="gamepad-btn" id="btn-pad-collapse" title="펼치기/접기">+</button>
                </div>
            </div>
            <div class="gamepad-body">
                <!-- 좌측: 고도(Throttle) & 회전(Yaw) -->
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

                <!-- 중앙: 비행 제어 버튼 -->
                <div class="pad-center-controls">
                    <button type="button" class="btn-green" data-action="TAKEOFF">이륙</button>
                    <button type="button" class="btn-red" data-action="RC_STOP">정지</button>
                    <button type="button" class="btn-orange" data-action="RTH">복귀(RTH)</button>
                    <button type="button" class="btn-blue" data-action="LAND">착륙</button>
                    <button type="button" class="btn-kill" data-action="EMERGENCY_KILL">🚨 비상정지</button>
                </div>

                <!-- 우측: 전후(Pitch) & 좌우(Roll) -->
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

        document.body.appendChild(pad);
        bindGamepadEvents(pad);
    }

    // =====================================================================
    // 2. Jog 버튼 (누르는 동안 연속 전송, 떼면 RC_STOP)
    // =====================================================================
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

    // =====================================================================
    // 3. 중앙 미니 조이스틱 (JOY_MOVE:vx,vy,vz,yaw_rate 연속 전송)
    // =====================================================================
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

            if (mode === "left") {
                joyState.vz = Number((ny * MAX_Z_SPEED).toFixed(2));
                joyState.yaw = Number((nx * MAX_YAW_RATE).toFixed(2));
            } else {
                joyState.vx = Number((-ny * MAX_V_SPEED).toFixed(2));
                joyState.vy = Number((nx * MAX_V_SPEED).toFixed(2));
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

    // =====================================================================
    // 4. 이벤트 바인딩
    // =====================================================================
    function bindGamepadEvents(pad) {
        // 십자패드 Jog 버튼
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

        // 중앙 비행 제어 버튼
        pad.querySelectorAll(".pad-center-controls button[data-action]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const action = btn.getAttribute("data-action");
                if (action === "EMERGENCY_KILL") {
                    if (!confirm("⚠️ 모터를 즉시 강제 차단(EMERGENCY KILL)하시겠습니까?")) return;
                }
                emitCommand(action);
            });
        });

        // 미니 조이스틱
        initMiniJoystick("joy-left", "left");
        initMiniJoystick("joy-right", "right");

        // 접기 / 펼치기
        const collapseBtn = pad.querySelector("#btn-pad-collapse");
        collapseBtn.addEventListener("click", () => {
            pad.classList.toggle("collapsed");
            collapseBtn.textContent = pad.classList.contains("collapsed") ? "+" : "−";
        });

        // 원위치 복귀 (드래그로 옮겼던 좌표를 초기화해 좌측 하단으로 복귀)
        const resetBtn = pad.querySelector("#btn-pad-reset");
        resetBtn.addEventListener("click", () => {
            pad.style.top = "";
            pad.style.right = "";
            pad.style.left = "";
            pad.style.bottom = "";
            pad.classList.add("collapsed");
            collapseBtn.textContent = "+";
        });

        // 헤더 드래그 이동
        const header = pad.querySelector("#gamepad-drag-header");
        let isDragging = false;
        let offsetX = 0, offsetY = 0;

        header.addEventListener("mousedown", (e) => {
            if (e.target.closest("button")) return;
            isDragging = true;
            const rect = pad.getBoundingClientRect();
            offsetX = e.clientX - rect.left;
            offsetY = e.clientY - rect.top;
            pad.style.bottom = "auto";
            pad.style.right = "auto";
            pad.style.left = `${rect.left}px`;
            pad.style.top = `${rect.top}px`;
        });

        window.addEventListener("mousemove", (e) => {
            if (!isDragging) return;
            pad.style.left = `${e.clientX - offsetX}px`;
            pad.style.top = `${e.clientY - offsetY}px`;
        });

        window.addEventListener("mouseup", () => {
            isDragging = false;
        });

        // 키보드 WASD / 방향키 (펼쳐져 있을 때만 동작)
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

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", createGamepadDOM);
    } else {
        createGamepadDOM();
    }
})();