// =========================================================================
// gcs_client.js - 메인 관제 웹소켓, 텔레메트리 및 영상/출동 제어 모듈
// =========================================================================

let ws = null;
let isConnected = false;
window.pendingFlyTo = false;
window.mobileStreamUrl = "http://172.30.1.31:8080/video";

function updateEventLog(message) {
    const logElement = document.getElementById('single-event-log');
    if (!logElement) return;

    const now = new Date();
    const time = String(now.getHours()).padStart(2, '0') + ':' +
                 String(now.getMinutes()).padStart(2, '0') + ':' +
                 String(now.getSeconds()).padStart(2, '0');

    logElement.textContent = `[${time}] ${message}`;
    logElement.style.color = '#ffffff';
    setTimeout(() => { logElement.style.color = '#38bdf8'; }, 300);
}

function connectWebSocket() {
    if (isConnected) return;

    let ipVal = "udpin:0.0.0.0:14550";
    const ipInput = document.getElementById("ip-input");
    if (ipInput) {
        ipVal = ipInput.value.trim();
        if (!ipVal) return updateEventLog("⚠️ 연결 주소를 입력하세요.");
    }

    updateEventLog("📡 서버로 웹소켓 연결 시도 중...");

    if (ws !== null) {
        ws.close();
        ws = null;
    }

    const wsPath = window.location.pathname.includes('/car') ? '/ws/car/drone' : '/ws/drone';
    
    ws = new WebSocket(`ws://${window.location.host}${wsPath}`);

    ws.onopen = function () {
        isConnected = true;
        updateEventLog("🟢 백엔드 웹소켓 연결 완료! 드론 연결을 시도합니다...");

        const statusLabel = document.getElementById("status-label");
        if (statusLabel) {
            statusLabel.innerText = "상태: 서버 연결됨 🟢";
            statusLabel.style.color = "#a6e3a1";
        }

        const btnConnect = document.getElementById("btn-connect");
        const btnDisconnect = document.getElementById("btn-disconnect");
        if (btnConnect) btnConnect.disabled = true;
        if (btnDisconnect) btnDisconnect.disabled = false;

        ws.send("CONNECT:" + ipVal);
    };

    ws.onmessage = function (event) {
        try {
            const msg = JSON.parse(event.data);

            // ▼ 바로 이 위치(메시지 파싱 직후)에 한 줄을 추가하시면 됩니다!
            // 비행로그 수집을 위해
            if (window.FlightLogUI) {
                window.FlightLogUI.onLiveTelemetryReceived(msg.type, msg.data);
            }

            updateEventLog("🟢 백엔드 웹소켓 연결 완료! 드론 연결을 시도합니다...");


            if (msg.type === "LOG") {
                updateEventLog(`[DRONE] ${msg.data}`);
            }
            else if (msg.type === "CHAT" || msg.type === "VIDEO_CHAT") {
                if (typeof window.appendChatMessage === "function") {
                    window.appendChatMessage(msg.data.message, 'received', msg.data.name || 'User');
                }
            }
            else if (msg.type === "SYSTEM_MESSAGE") {
                if (typeof window.appendChatMessage === "function") {
                    const prefix = msg.data.level ? `[${msg.data.level}] ` : '';
                    window.appendChatMessage(`${prefix}${msg.data.message}`, 'system', 'SYSTEM');
                }
            }
            else if (msg.type === "CHAT_ALERT") {
                if (typeof window.appendChatMessage === "function") {
                    window.appendChatMessage(`🚨 [ALERT] ${msg.data.message}`, 'system', 'ALERT');
                }
            }
            else if (msg.type === "MODE") {
                const modeEl = document.getElementById("status-mode");
                if (modeEl) modeEl.innerText = msg.data;
            }
            else if (msg.type === "GPS_SAT") {
                const satsEl = document.getElementById("status-sats");
                if (satsEl) {
                    if (msg.data === 255) {
                        satsEl.innerText = "수신 불가 (0 개)";
                        satsEl.style.color = "#ef4444";
                    } else {
                        satsEl.innerText = msg.data + " 개";
                        satsEl.style.color = msg.data >= 8 ? "#10b981" : "#facc15";
                    }
                }
            }
            else if (msg.type === "GPS") {
                const altRelEl = document.getElementById("status-alt-rel");
                if (altRelEl) {
                    let currentAlt = msg.data.alt;
                    if (currentAlt < 0 && currentAlt > -0.5) currentAlt = 0.0;
                    altRelEl.innerText = currentAlt.toFixed(1) + " m";
                }

                const coordText = `${msg.data.lat.toFixed(5)}, ${msg.data.lon.toFixed(5)}`;
                const gpsText = document.getElementById("status-gps");
                if (gpsText) gpsText.innerText = coordText;

                const liveCoords = document.getElementById("live-coordinates");
                if (liveCoords) liveCoords.innerText = coordText;

                if (msg.data.lat !== 0 && msg.data.lon !== 0 && typeof moveMarker === "function") {
                    moveMarker(msg.data.lat, msg.data.lon, msg.data.hdg);
                }

                if (window.pendingFlyTo && msg.data.alt >= 2.5) {
                    window.pendingFlyTo = false;
                    if (window.targetWaypoint && window.targetWaypoint.lat) {
                        const { lat, lon } = window.targetWaypoint;
                        updateEventLog(`🎯 [출동 3단계] 고도(3m) 확보 완료! 목표 지점(${lat.toFixed(5)}, ${lon.toFixed(5)})으로 자동 비행합니다!`);
                        sendCommand(`FLY_TO:${lat},${lon}`);
                    }
                }
            }
            else if (msg.type === "BATTERY") {
                const batteryText = document.getElementById("status-battery");
                if (batteryText) batteryText.innerText = msg.data + "%";
            }
            else if (msg.type === "EKF_STATUS") {
                const sysStatusEl = document.getElementById("telemetry-sys-status");
                if (sysStatusEl) {
                    sysStatusEl.innerText = msg.data;
                    sysStatusEl.style.color = msg.data === "READY" ? "#10b981" : "#FFC107";
                }
            }
            else if (msg.type === "AI_EVENT") {
                const aiData = msg.data;
                const hudAlert = document.getElementById('hud-alert');
                const hudText = document.getElementById('hud-alert-text');

                if (hudAlert && hudText) {
                    hudText.innerText = aiData.msg;
                    hudAlert.classList.add('active');
                    if (window.hudTimer) clearTimeout(window.hudTimer);
                    window.hudTimer = setTimeout(() => hudAlert.classList.remove('active'), 3000);
                }

                const videoContainer = document.querySelector('.video-container');
                document.querySelectorAll('.ai-person-tag').forEach(el => el.remove());

                if (videoContainer && aiData.coordinates && aiData.coordinates.length > 0) {
                    const canvas = document.getElementById('video-canvas');
                    if (canvas) {
                        const rect = canvas.getBoundingClientRect();
                        const scaleX = rect.width / 640;
                        const scaleY = rect.height / 480;

                        aiData.coordinates.forEach((person) => {
                            let posX = 320;
                            let posY = 240;

                            if (person.center && person.center.length === 2) {
                                posX = person.center[0] * scaleX;
                                posY = person.center[1] * scaleY - 15;
                            } else if (person.box_2d && person.box_2d.length === 4) {
                                posX = ((person.box_2d[0] + person.box_2d[2]) / 2) * scaleX;
                                posY = person.box_2d[1] * scaleY;
                            }

                            const tag = document.createElement('div');
                            tag.className = 'ai-person-tag';
                            tag.style.left = `${posX}px`;
                            tag.style.top = `${posY}px`;
                            tag.innerText = `👤 사람 (${(person.confidence * 100).toFixed(0)}%)`;
                            videoContainer.appendChild(tag);
                        });

                        setTimeout(() => {
                            document.querySelectorAll('.ai-person-tag').forEach(el => el.remove());
                        }, 3000);
                    }
                }
            }
            else if (msg.type === "VIDEO" || msg.type === "VIDEO_FRAME") {
                const canvas = document.getElementById('video-canvas');
                if (!canvas) return;

                const ctx = canvas.getContext('2d');
                const img = new Image();
                img.onload = () => {
                    if (canvas.width !== canvas.clientWidth) canvas.width = canvas.clientWidth;
                    if (canvas.height !== canvas.clientHeight) canvas.height = canvas.clientHeight;

                    ctx.fillStyle = '#000000';
                    ctx.fillRect(0, 0, canvas.width, canvas.height);

                    const ratio = Math.min(canvas.width / img.width, canvas.height / img.height);
                    const centerShiftX = (canvas.width - img.width * ratio) / 2;
                    const centerShiftY = (canvas.height - img.height * ratio) / 2;

                    ctx.drawImage(
                        img, 0, 0, img.width, img.height,
                        centerShiftX, centerShiftY, img.width * ratio, img.height * ratio
                    );
                };
                img.src = "data:image/jpeg;base64," + msg.data;
            }
            else if (msg.type === "AI_RISK") {
                const fields = ['fire', 'smoke', 'person', 'hotspot'];
                fields.forEach((key) => {
                    const el = document.getElementById(`risk-${key}`);
                    if (el && msg.data[key] !== undefined) el.style.width = msg.data[key] + '%';
                });
            }
        } catch (e) {}
    };

    ws.onerror = () => updateEventLog("❌ 웹소켓 에러 발생.");

    ws.onclose = () => {
        isConnected = false;
        ws = null;

        const statusLabel = document.getElementById("status-label");
        if (statusLabel) {
            statusLabel.innerText = "상태: 연결 끊김 🔴";
            statusLabel.style.color = "#f38ba8";
        }

        const btnConnect = document.getElementById("btn-connect");
        const btnDisconnect = document.getElementById("btn-disconnect");
        if (btnConnect) btnConnect.disabled = false;
        if (btnDisconnect) btnDisconnect.disabled = true;

        updateEventLog("🔴 서버와의 웹소켓 연결이 해제되었습니다.");
        drawStandbyFrame("WAITING FOR SIGNAL...");
    };
}

function disconnectWebSocket() {
    if (!ws || !isConnected) return;

    updateEventLog("🔌 드론 연결 해제를 요청했습니다.");
    ws.send("DISCONNECT");

    setTimeout(() => {
        if (ws) {
            ws.close();
            ws = null;
        }
    }, 100);
}

function sendCommand(command) {
    if (!isConnected || !ws) return updateEventLog("명령 불가: 서버와 연결되지 않았습니다.");
    ws.send(command);
}

function drawStandbyFrame(text) {
    const canvas = document.getElementById('video-canvas');
    if (!canvas) return;

    if (canvas.width !== canvas.clientWidth) canvas.width = canvas.clientWidth;
    if (canvas.height !== canvas.clientHeight) canvas.height = canvas.clientHeight;

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px "Consolas"';
    ctx.textAlign = 'center';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);
}

function initAutoConnect() {
    drawStandbyFrame("WAITING FOR SIGNAL...");
    if (window.location.pathname.includes('/car')) {
        setTimeout(() => {
            console.log("🚒 소방차 화면 자동 연결 실행");
            connectWebSocket();
        }, 1000);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener("DOMContentLoaded", initAutoConnect);
} else {
    initAutoConnect();
}

// =========================================================================
// 자동 출동 (ARM -> TAKEOFF -> 고도 도달 시 FLY_TO)
// =========================================================================
window.dispatchDrone = function () {
    if (!isConnected || !ws) {
        updateEventLog("⚠️ 기체와 연결되지 않았습니다. '연결 시작'을 먼저 눌러주세요.");
        return;
    }
    if (!window.targetWaypoint || !window.targetWaypoint.lat) {
        updateEventLog("⚠️ 목표 지점이 설정되지 않았습니다.");
        return;
    }

    const altEl = document.getElementById("status-alt-rel");
    const currentAlt = altEl ? parseFloat(altEl.innerText) : 0;

    if (currentAlt > 1.5) {
        if (currentAlt < 2.5) {
            updateEventLog("🎯 [재출동] 제자리에서 안전 고도(3m)로 먼저 수직 상승합니다.");
            const gpsText = document.getElementById("status-gps")?.innerText || "";
            const curCoords = gpsText.split(",");
            if (curCoords.length === 2) {
                sendCommand(`FLY_TO:${parseFloat(curCoords[0])},${parseFloat(curCoords[1])}`);
            }
            window.pendingFlyTo = true;
        } else {
            updateEventLog("🎯 [재출동] 안전 고도 확보됨. 새 목표 지점으로 즉시 이동합니다.");
            sendCommand(`FLY_TO:${window.targetWaypoint.lat},${window.targetWaypoint.lon}`);
        }
        return;
    }

    updateEventLog("⚙️ [출동 준비] 비행 모드를 GUIDED로 변경합니다.");
    sendCommand('GUIDED');

    setTimeout(() => {
        updateEventLog("🚀 [출동 1단계] 기체 시동(ARM) 명령을 전송합니다.");
        sendCommand('ARM');
    }, 1500);

    setTimeout(() => {
        updateEventLog("🚁 [출동 2단계] 이륙(TAKEOFF 3m) 명령을 전송합니다.");
        sendCommand('TAKEOFF');
        window.pendingFlyTo = true;
        updateEventLog("⏳ 이륙 중... 목표 고도(3m) 도달을 대기합니다.");
    }, 5000);
};

// =========================================================================
// 비디오 탭 전환 (라즈베리파이 <-> 무선 모바일 AI 카메라)
// =========================================================================
window.switchVideoTab = function (mode, btnEl) {
    document.querySelectorAll('.tabs .tab-btn').forEach(btn => btn.classList.remove('active'));
    if (btnEl) btnEl.classList.add('active');

    if (!isConnected || !ws) {
        updateEventLog("⚠️ 먼저 좌측의 '연결 시작' 버튼을 눌러 서버와 연결해주세요.");
        return;
    }

    if (mode === 'AI_OVERLAY') {
        const savedUrl = localStorage.getItem('sv_mobile_stream_url');
        const hostIp = window.location.hostname;
        const targetUrl = savedUrl
            || window.mobileStreamUrl
            || (hostIp && hostIp !== '127.0.0.1' && hostIp !== 'localhost'
                ? `http://${hostIp}:8080/video`
                : "http://192.168.0.35:8080/video");

        localStorage.setItem('sv_mobile_stream_url', targetUrl);
        window.mobileStreamUrl = targetUrl;
        updateEventLog(`📱 [AI OVERLAY] 모바일 스트림 연결 요청: ${targetUrl}`);
        sendCommand(`VIDEO_MOBILE:${targetUrl}`);
    } else if (mode === 'RGB') {
        updateEventLog("🎥 [RGB LIVE] 기본 드론(라즈베리 파이) 영상 모드로 전환합니다.");
        sendCommand("VIDEO_RPI");
    }
};