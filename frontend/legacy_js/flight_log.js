// =========================================================================
// flight_log.js - 비행 로그(.jsonl) 녹화 · 목록/다운로드 · 리플레이 제어 모듈
// =========================================================================

window.FlightLogUI = (function () {
    // [신규] 리플레이 마커 및 궤적선 엔티티 관리
    let replayPositions = [];
    let replayMarkerEntity = null;
    let replayLineEntity = null;
    let replayTimer = null;

    function clearReplayVisuals() {
        if (replayTimer) {
            clearInterval(replayTimer);
            replayTimer = null;
        }
        replayPositions = [];
        if (typeof ws3d !== 'undefined' && ws3d && ws3d.viewer) {
            if (replayMarkerEntity) {
                ws3d.viewer.entities.remove(replayMarkerEntity);
                replayMarkerEntity = null;
            }
            if (replayLineEntity) {
                ws3d.viewer.entities.remove(replayLineEntity);
                replayLineEntity = null;
            }
            ws3d.viewer.scene.requestRender();
        }
    }

    // [신규] 0.1초마다 좌측 상태창의 GPS/ALTITUDE를 읽어 3D 지도 위에 마커·궤적 갱신
    function startReplayVisualTracker() {
        clearReplayVisuals();
        if (typeof ws3d === 'undefined' || !ws3d || !ws3d.viewer) return;

        const viewer = ws3d.viewer;

        replayLineEntity = viewer.entities.add({
            id: 'GCS_REPLAY_TRAIL_LINE',
            polyline: {
                positions: new Cesium.CallbackProperty(() => replayPositions, false),
                width: 4,
                material: Cesium.Color.SPRINGGREEN,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });

        replayMarkerEntity = viewer.entities.add({
            id: 'GCS_REPLAY_DRONE_MARKER',
            position: new Cesium.CallbackProperty(() => {
                return replayPositions.length > 0 ? replayPositions[replayPositions.length - 1] : undefined;
            }, false),
            point: {
                pixelSize: 16,
                color: Cesium.Color.YELLOW,
                outlineColor: Cesium.Color.BLACK,
                outlineWidth: 3,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            },
            label: {
                text: '🛸 REPLAY',
                font: 'bold 13px "Malgun Gothic", sans-serif',
                fillColor: Cesium.Color.YELLOW,
                outlineColor: Cesium.Color.BLACK,
                outlineWidth: 3,
                style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                pixelOffset: new Cesium.Cartesian2(0, -14),
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });

        replayTimer = setInterval(() => {
            const gpsEl = document.getElementById('status-gps');
            const altEl = document.getElementById('status-alt-rel');
            if (!gpsEl) return;

            const gpsTxt = gpsEl.textContent || '';
            const parts = gpsTxt.split(',');
            if (parts.length < 2) return;

            const lat = parseFloat(parts[0].trim());
            const lon = parseFloat(parts[1].trim());
            const alt = altEl ? (parseFloat(altEl.textContent) || 0) : 0;

            if (!isNaN(lat) && !isNaN(lon) && lat !== 0 && lon !== 0) {
                // 건물에 가리지 않도록 지면고도(또는 기본 55m) + 상대고도 반영
                const groundH = viewer.scene.globe
                    ? (viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(lon, lat)) || 55)
                    : 55;
                const pos = Cesium.Cartesian3.fromDegrees(lon, lat, groundH + alt);
                replayPositions.push(pos);
                if (replayPositions.length > 2000) replayPositions.shift();
                viewer.scene.requestRender();
            }
        }, 100);
    }
    let isRecording = false;
    let isReplaying = false;

    function logMsg(msg) {
        if (typeof updateEventLog === 'function') {
            updateEventLog(msg);
        } else {
            console.log(msg);
        }
    }

    function setRecButtonState(recording) {
        isRecording = recording;
        const btn = document.getElementById('btn-fl-record');
        if (!btn) return;
        if (recording) {
            btn.textContent = '⏹ 녹화 중지 (저장)';
            btn.style.background = '#dc2626';
            btn.style.borderColor = '#f87171';
            btn.style.color = '#ffffff';
        } else {
            btn.textContent = '🔴 비행 로그 녹화 시작';
            btn.style.background = '#1e293b';
            btn.style.borderColor = '#ef4444';
            btn.style.color = '#fca5a5';
        }
    }

    async function toggleRecord() {
        try {
            let url = '/api/logs/record/stop';
            if (!isRecording) {
                const prefixInput = document.getElementById('fl-prefix-input');
                const prefixVal = prefixInput ? prefixInput.value.trim() : '';
                url = prefixVal
                    ? `/api/logs/record/start?prefix=${encodeURIComponent(prefixVal)}`
                    : '/api/logs/record/start';
            }

            const res = await fetch(url, { method: 'POST' });
            const data = await res.json();

            if (!isRecording && (data.status === 'started' || data.status === 'already_recording')) {
                setRecButtonState(true);
                logMsg(`🔴 비행 로그 녹화 시작됨: ${data.file || ''}`);
            } else if (isRecording) {
                setRecButtonState(false);
                logMsg(`⏹ 비행 로그 저장 완료: ${data.file || ''}`);
                await refreshList();
            }
        } catch (e) {
            logMsg(`❌ 로그 녹화 요청 실패: ${e.message}`);
        }
    }

    async function refreshList() {
        const sel = document.getElementById('fl-file-select');
        if (!sel) return;

        try {
            const res = await fetch('/api/logs/list');
            const data = await res.json();
            const files = data.files || [];

            if (typeof data.is_recording === 'boolean') {
                setRecButtonState(data.is_recording);
            }

            const prevVal = sel.value;
            sel.innerHTML = '';

            if (files.length === 0) {
                const opt = document.createElement('option');
                opt.value = '';
                opt.textContent = '저장된 로그 없음';
                sel.appendChild(opt);
                return;
            }

            files.forEach((f) => {
                const opt = document.createElement('option');
                opt.value = f.filename;
                opt.textContent = `${f.filename} (${f.size_kb} KB)`;
                sel.appendChild(opt);
            });

            if (prevVal && files.some((f) => f.filename === prevVal)) {
                sel.value = prevVal;
            }
        } catch (e) {
            logMsg(`❌ 로그 목록 조회 실패: ${e.message}`);
        }
    }

    function downloadSelected() {
        const sel = document.getElementById('fl-file-select');
        const filename = sel ? sel.value : '';
        if (!filename) {
            alert('다운로드할 로그 파일을 먼저 선택해 주세요.');
            return;
        }
        window.location.href = `/api/logs/download/${encodeURIComponent(filename)}`;
    }

    // [수정] 파일의 첫 GPS 좌표로 VWorld 3D (ws3d.viewer.camera) 즉시 이동
    async function moveMapToFirstGps(filename) {
        try {
            const res = await fetch(`/api/logs/download/${encodeURIComponent(filename)}`);
            if (!res.ok) return;
            const text = await res.text();
            const lines = text.split('\n');

            for (const line of lines) {
                if (!line.trim()) continue;
                try {
                    const entry = JSON.parse(line);
                    if (entry.type === 'GPS' && entry.data && entry.data.lat && entry.data.lon) {
                        const lat = parseFloat(entry.data.lat);
                        const lon = parseFloat(entry.data.lon);
                        if (lat !== 0 && lon !== 0) {
                            if (typeof ws3d !== 'undefined' && ws3d && ws3d.viewer && ws3d.viewer.camera) {
                                // VWorld 초기 트윈 차단 플래그 해제 후 이동
                                window._gcsAllowVworldTween = true;
                                ws3d.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
                                ws3d.viewer.camera.flyTo({
                                    destination: Cesium.Cartesian3.fromDegrees(lon, lat - 0.0008, 120.0),
                                    orientation: {
                                        heading: Cesium.Math.toRadians(0.0),
                                        pitch: Cesium.Math.toRadians(-45.0),
                                        roll: 0.0
                                    },
                                    duration: 0.8
                                });
                                ws3d.viewer.scene.requestRender();
                                logMsg(`🗺️ 리플레이 시작 위치로 지도 이동: ${lat.toFixed(5)}, ${lon.toFixed(5)}`);
                            }
                            break;
                        }
                    }
                } catch (_) {}
            }
        } catch (e) {
            console.warn('리플레이 초기 좌표 이동 실패:', e);
        }
    }

    async function startReplay() {
        const sel = document.getElementById('fl-file-select');
        const spdEl = document.getElementById('fl-speed-select');
        const filename = sel ? sel.value : '';
        const speed = spdEl ? parseFloat(spdEl.value) : 1.0;

        if (!filename) {
            alert('재생할 로그 파일을 먼저 선택해 주세요.');
            return;
        }

        try {
            // 1) 먼저 지도를 파일의 첫 GPS 좌표로 이동
            await moveMapToFirstGps(filename);

            // 2) 백엔드 리플레이 시작
            const url = `/api/logs/replay/start?filename=${encodeURIComponent(filename)}&speed=${encodeURIComponent(speed)}`;
            const res = await fetch(url, { method: 'POST' });
            const data = await res.json();

            if (data.status === 'playing') {
                startReplayVisualTracker();
                isReplaying = true;
                logMsg(`▶️ [리플레이 시작] ${filename} (${speed}x)`);
            } else {
                logMsg(`⚠️ [리플레이 실패] ${data.message || data.detail || '알 수 없는 오류'}`);
            }
        } catch (e) {
            logMsg(`❌ 리플레이 시작 오류: ${e.message}`);
        }
    }

    async function stopReplay() {
        try {
            await fetch('/api/logs/replay/stop', { method: 'POST' });
            isReplaying = false;
            logMsg('⏹ [리플레이 중지]');
        } catch (e) {
            logMsg(`❌ 리플레이 중지 오류: ${e.message}`);
        }
        clearReplayVisuals();
    }

    document.addEventListener('DOMContentLoaded', () => {
        refreshList();
    });

    return {
        toggleRecord,
        refreshList,
        downloadSelected,
        startReplay,
        stopReplay
    };
})();