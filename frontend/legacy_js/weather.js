// =========================================================================
// weather.js - 실시간 기상 정보 및 드론 방위각 연동 상대 풍향계 모듈
// =========================================================================

(function () {
    let lastWeatherLat = 37.4059;
    let lastWeatherLon = 126.7603;
    let lastFetchedLat = null;
    let lastFetchedLon = null;
    let currentWindFromDeg = null; // 기상청 기준 '바람이 불어오는 방위각(0~360)'
    let weatherMoveDebounceTimer = null;

    // ▼ 바로 이 위치에 추가하세요!
    let lastWeatherSuccessAt = null; // 마지막 정상 수신 시각(ms)
    let isWeatherFetchFailed = false;

    // 경과 시간 자동 계산 및 실패 상태 표시 추가
    function formatRelativeTime(timestampMs) {
        if (!timestampMs) return '대기중';
        const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
        if (diffSec < 60) return '방금 전';
        const diffMin = Math.floor(diffSec / 60);
        if (diffMin < 60) return `${diffMin}분 전`;
        const diffHour = Math.floor(diffMin / 60);
        if (diffHour < 24) return `${diffHour}시간 전`;
        const diffDay = Math.floor(diffHour / 24);
        return `${diffDay}일 전`;
    }

    function updateWeatherAgeLabel() {
        const updatedEl = document.getElementById('w-updated');
        if (!updatedEl) return;

        if (isWeatherFetchFailed) {
            updatedEl.textContent = lastWeatherSuccessAt
                ? `연결실패 (${formatRelativeTime(lastWeatherSuccessAt)})`
                : '연결실패';
            updatedEl.style.color = '#f87171';
            return;
        }

        updatedEl.textContent = formatRelativeTime(lastWeatherSuccessAt);
        const elapsedMin = lastWeatherSuccessAt ? Math.floor((Date.now() - lastWeatherSuccessAt) / 60000) : 0;
        updatedEl.style.color = (elapsedMin >= 30) ? '#facc15' : '#94a3b8';
    }
    // ▲ 여기까지 추가

    function getDirectionText(degree) {
        if (degree === null || degree === undefined) return '';
        const directions = ['북', '북동', '동', '남동', '남', '남서', '서', '북서', '북'];
        const index = Math.round((degree % 360) / 45);
        return directions[index];
    }

    function getWeatherConditionText(weatherCode, ptyCode) {
        if (ptyCode !== undefined && ptyCode !== null && ptyCode > 0) {
            if (ptyCode === 1 || ptyCode === 5) return '비 🌧️';
            if (ptyCode === 2 || ptyCode === 6) return '비/눈 🌨️';
            if (ptyCode === 3 || ptyCode === 7) return '눈 ❄️';
        }
        if (weatherCode !== undefined && weatherCode !== null) {
            if (weatherCode === 0) return '맑음 ☀️';
            if (weatherCode === 1 || weatherCode === 2) return '구름조금 🌤️';
            if (weatherCode === 3) return '흐림 ☁️';
            if ([45, 48].includes(weatherCode)) return '안개 🌫️';
            if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(weatherCode)) return '비 🌧️';
            if ([71, 73, 75, 77, 85, 86].includes(weatherCode)) return '눈 ❄️';
            if ([95, 96, 99].includes(weatherCode)) return '뇌우 ⛈️';
        }
        return '--';
    }

        // 1) 드론/포트 유무 및 현재 화면 거리 판별 후 기준 방위각 반환
    function getActiveDroneHeadingDeg() {
        const viewer = (typeof ws3d !== 'undefined' && ws3d && ws3d.viewer) ? ws3d.viewer : null;

        // 1순위: 실제 자율/수동 비행 중인 드론 기체가 활성화된 경우
        if (window.GcsApp && window.GcsApp.state && window.GcsApp.state.dronePos) {
            const dHdg = parseFloat(window.GcsApp.state.dronePos.heading ?? window.GcsApp.state.dronePos.yaw);
            if (!isNaN(dHdg)) return ((dHdg % 360) + 360) % 360;
        }

        // 2순위: 현재 카메라 화면이 배치된 포트(반경 500m 이내)를 보고 있을 때만 포트 방위각 사용
        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === 'home');
        const hasDroneEntity = Boolean(viewer && viewer.entities && viewer.entities.getById('GCS_HOME_GROUND_DRONE_MODEL'));

        if (homeNode && hasDroneEntity && viewer && viewer.camera) {
            const hLat = parseFloat(homeNode.lat);
            const hLon = parseFloat(homeNode.lon);
            const camCarto = viewer.camera.positionCartographic;
            if (!isNaN(hLat) && !isNaN(hLon) && camCarto) {
                const cLat = Cesium.Math.toDegrees(camCarto.latitude);
                const cLon = Cesium.Math.toDegrees(camCarto.longitude);
                const distM = Math.hypot((cLon - hLon) * 88000, (cLat - hLat) * 111320);
                if (distM < 500) {
                    const hHdg = parseFloat(homeNode.fixedCourseHeading ?? homeNode.heading_deg);
                    if (!isNaN(hHdg)) return ((hHdg % 360) + 360) % 360;
                }
            }
        }

        // 3순위: 서울특별시청 등 다른 지역 탐색·회전 중일 때 -> 화면 12시 정면(카메라 시선 방위각) 실시간 반영
        if (viewer && viewer.camera) {
            return ((Cesium.Math.toDegrees(viewer.camera.heading) % 360) + 360) % 360;
        }
        return 0;
    }

    // 드론 방위각 대비 바람이 불어가는 상대 각도 및 직관 배지 갱신
    function updateRelativeWindGauge() {
        if (currentWindFromDeg === null || isNaN(currentWindFromDeg)) return;

        const arrowEl = document.getElementById('w-wind-arrow');
        const relBadgeEl = document.getElementById('w-rel-wind');
        if (!arrowEl && !relBadgeEl) return;

        const droneHdg = getActiveDroneHeadingDeg();
        // 바람이 불어오는 각도(currentWindFromDeg) -> 실제로 바람이 밀어가는 방향(+180°)
        const windBlowToDeg = (currentWindFromDeg + 180) % 360;
        // 드론 기수(12시=0°) 기준 상대 진행 각도 (0°: 뒤에서 앞으로 밀어줌, 180°: 정면에서 불어옴)
        const relBlowAngle = ((windBlowToDeg - droneHdg) % 360 + 360) % 360;

        if (arrowEl) {
            arrowEl.style.transform = `rotate(${relBlowAngle.toFixed(1)}deg)`;
        }

        if (relBadgeEl) {
            // 바람이 불어오는 상대 각도(0°: 정면 맞바람, 90°: 우측풍, 180°: 뒷바람, 270°: 좌측풍)
            const relFromAngle = ((currentWindFromDeg - droneHdg) % 360 + 360) % 360;
            let label = '정풍';
            let color = '#38bdf8';
            let bg = 'rgba(56, 189, 248, 0.18)';

            if (relFromAngle >= 315 || relFromAngle < 45) {
                label = '정풍 ↓';
                color = '#34d399';
                bg = 'rgba(16, 185, 129, 0.2)';
            } else if (relFromAngle >= 45 && relFromAngle < 135) {
                label = '우측풍 ←';
                color = '#fb923c';
                bg = 'rgba(249, 115, 22, 0.22)';
            } else if (relFromAngle >= 135 && relFromAngle < 225) {
                label = '배풍 ↑';
                color = '#facc15';
                bg = 'rgba(250, 204, 21, 0.2)';
            } else {
                label = '좌측풍 →';
                color = '#fb923c';
                bg = 'rgba(249, 115, 22, 0.22)';
            }

            relBadgeEl.textContent = label;
            relBadgeEl.style.color = color;
            relBadgeEl.style.background = bg;
            const arrowPath = arrowEl ? arrowEl.querySelector('path') : null;
            if (arrowPath) arrowPath.setAttribute('fill', color);
        }
    }

    function getCurrentMapOrPortCoords() {
        const viewer = (typeof ws3d !== 'undefined' && ws3d && ws3d.viewer) ? ws3d.viewer : null;
        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === 'home');
        const hasDroneEntity = Boolean(viewer && viewer.entities && viewer.entities.getById('GCS_HOME_GROUND_DRONE_MODEL'));

        // 포트가 실제로 배치되어 있고 카메라가 해당 포트 반경(500m) 내에 있을 때만 포트 좌표 사용
        if (homeNode && hasDroneEntity && viewer && viewer.camera) {
            const hLat = parseFloat(homeNode.lat);
            const hLon = parseFloat(homeNode.lon);
            const camCarto = viewer.camera.positionCartographic;
            if (!isNaN(hLat) && !isNaN(hLon) && camCarto) {
                const cLat = Cesium.Math.toDegrees(camCarto.latitude);
                const cLon = Cesium.Math.toDegrees(camCarto.longitude);
                const distM = Math.hypot((cLon - hLon) * 88000, (cLat - hLat) * 111320);
                if (distM < 500) {
                    return { lat: hLat, lon: hLon };
                }
            }
        }

        // 그 외(장소 검색 후 다른 지역으로 이동한 경우) -> 현재 화면 중앙 지면 좌표 반환
        if (viewer && viewer.scene) {
            const canvas = viewer.scene.canvas;
            if (canvas && canvas.clientWidth > 0 && canvas.clientHeight > 0) {
                const centerPx = new Cesium.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2);
                const ray = viewer.camera.getPickRay(centerPx);
                const hit = ray ? viewer.scene.globe.pick(ray, viewer.scene) : null;
                if (hit) {
                    const c = Cesium.Cartographic.fromCartesian(hit);
                    return {
                        lat: Cesium.Math.toDegrees(c.latitude),
                        lon: Cesium.Math.toDegrees(c.longitude)
                    };
                }
            }
            const camCarto = viewer.camera.positionCartographic;
            if (camCarto) {
                return {
                    lat: Cesium.Math.toDegrees(camCarto.latitude),
                    lon: Cesium.Math.toDegrees(camCarto.longitude)
                };
            }
        }
        return { lat: lastWeatherLat, lon: lastWeatherLon };
    }

    async function fetchWeatherData(lat, lon, force = false) {
        let targetLat = parseFloat(lat);
        let targetLon = parseFloat(lon);

        if (isNaN(targetLat) || isNaN(targetLon)) {
            const cur = getCurrentMapOrPortCoords();
            targetLat = cur.lat;
            targetLon = cur.lon;
        }

        lastWeatherLat = targetLat;
        lastWeatherLon = targetLon;

        if (!force && lastFetchedLat !== null && lastFetchedLon !== null) {
            const distM = Math.hypot((targetLon - lastFetchedLon) * 88000, (targetLat - lastFetchedLat) * 111320);
            if (distM < 500) return;
        }

        lastFetchedLat = targetLat;
        lastFetchedLon = targetLon;

        try {
            const response = await fetch(`/api/weather?lat=${targetLat.toFixed(6)}&lon=${targetLon.toFixed(6)}`);
            if (!response.ok) throw new Error("서버 응답 오류");
            const data = await response.json();

            const speedEl = document.getElementById('w-speed');
            const dirEl = document.getElementById('w-dir');
            const condEl = document.getElementById('w-cond');

            if (speedEl) speedEl.innerText = data.wind_speed !== null ? `${data.wind_speed} m/s` : '-- m/s';
            if (data.wind_direction !== null && data.wind_direction !== undefined) {
                currentWindFromDeg = parseFloat(data.wind_direction);
                if (dirEl) dirEl.innerText = `${Math.round(currentWindFromDeg)}°(${getDirectionText(currentWindFromDeg)})`;
                updateRelativeWindGauge();
            } else if (dirEl) {
                dirEl.innerText = '--°';
            }
            if (condEl) condEl.innerText = getWeatherConditionText(data.weather_code, data.precipitation_type);
        } catch (error) {
            console.error("기상 정보를 가져오는데 실패했습니다:", error);
        }
    }

    function bindWeatherLocationSync() {
        const lineSelect = document.getElementById('drone-line-select');
        if (lineSelect && !lineSelect.dataset.weatherBound) {
            lineSelect.dataset.weatherBound = 'true';
            lineSelect.addEventListener('change', () => {
                setTimeout(() => {
                    const cur = getCurrentMapOrPortCoords();
                    fetchWeatherData(cur.lat, cur.lon, true);
                    updateRelativeWindGauge();
                }, 150);
            });
        }

        const waitViewer = setInterval(() => {
            if (typeof ws3d === 'undefined' || !ws3d || !ws3d.viewer || !ws3d.viewer.camera) return;
            clearInterval(waitViewer);

            if (!ws3d.viewer.camera._isWeatherSyncBound) {
                ws3d.viewer.camera._isWeatherSyncBound = true;
                ws3d.viewer.camera.moveEnd.addEventListener(() => {
                    clearTimeout(weatherMoveDebounceTimer);
                    weatherMoveDebounceTimer = setTimeout(() => {
                        if (typeof ws3d === 'undefined' || !ws3d || !ws3d.viewer) return;
                        const canvas = ws3d.viewer.scene.canvas;
                        const centerPx = new Cesium.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2);
                        const ray = ws3d.viewer.camera.getPickRay(centerPx);
                        const hit = ray ? ws3d.viewer.scene.globe.pick(ray, ws3d.viewer.scene) : null;
                        if (hit) {
                            const c = Cesium.Cartographic.fromCartesian(hit);
                            fetchWeatherData(Cesium.Math.toDegrees(c.latitude), Cesium.Math.toDegrees(c.longitude), false);
                        }
                    }, 600);
                });
            }
            const initCur = getCurrentMapOrPortCoords();
            fetchWeatherData(initCur.lat, initCur.lon, true);
        }, 300);
        // 비행 중 드론 방위각(Yaw) 회전에 맞춰 상대 풍향계 화살표 실시간 동기화
        setInterval(updateRelativeWindGauge, 200);
    }

    function renderWeatherFallback(statusText) {
      isWeatherFetchFailed = true;
      updateWeatherAgeLabel();

      // 한 번도 수신된 적이 없을 때만 '--'로 초기화 (기존 관측값이 있으면 유지하되 '연결실패 (2시간 전)' 표시)
      if (!lastWeatherSuccessAt) {
          const speedEl = document.getElementById('w-speed');
          const dirEl = document.getElementById('w-dir');
          const condEl = document.getElementById('w-cond');
          const relBadgeEl = document.getElementById('w-rel-wind');

          if (speedEl) speedEl.innerText = '-- m/s';
          if (dirEl) dirEl.innerText = '--°';
          if (condEl) condEl.innerText = statusText || '관측불가';
          if (relBadgeEl) {
              relBadgeEl.textContent = '수신대기';
              relBadgeEl.style.color = '#94a3b8';
              relBadgeEl.style.background = 'rgba(148, 163, 184, 0.16)';
          }
      }
    }

    async function fetchWeatherData(lat, lon, force = false) {
        let targetLat = parseFloat(lat);
        let targetLon = parseFloat(lon);

        if (isNaN(targetLat) || isNaN(targetLon)) {
            const cur = getCurrentMapOrPortCoords();
            targetLat = cur.lat;
            targetLon = cur.lon;
        }

        lastWeatherLat = targetLat;
        lastWeatherLon = targetLon;

        if (!force && lastFetchedLat !== null && lastFetchedLon !== null) {
            const distM = Math.hypot((targetLon - lastFetchedLon) * 88000, (targetLat - lastFetchedLat) * 111320);
            if (distM < 500) return;
        }

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);

        try {
            const response = await fetch(`/api/weather?lat=${targetLat.toFixed(6)}&lon=${targetLon.toFixed(6)}`, {
                signal: controller.signal
            });
            clearTimeout(timeoutId);

            if (!response.ok) throw new Error(`HTTP_${response.status}`);
            const data = await response.json();

            // -90 이하 이상치가 화면에 찍히지 않도록 차단
            const rawWind = Number(data.wind_speed);
            const rawDir = Number(data.wind_direction);
            const isValidWind = (data.wind_speed !== null && data.wind_speed !== undefined && !isNaN(rawWind) && rawWind > -90 && rawWind < 200);
            const isValidDir = (data.wind_direction !== null && data.wind_direction !== undefined && !isNaN(rawDir) && rawDir >= 0 && rawDir <= 360);

            if (!isValidWind && data.weather_code == null && data.temperature == null) {
                lastFetchedLat = null;
                lastFetchedLon = null;
                renderWeatherFallback('관측실패 ⚠️');
                return;
            }

            // 모든 외부 기상 프로바이더가 실패한 경우 폴백 처리
            const hasAnyValidMetric = (data.wind_speed != null || data.weather_code != null || data.temperature != null);
            if (!hasAnyValidMetric) {
                lastFetchedLat = null;
                lastFetchedLon = null;
                renderWeatherFallback('관측실패 ⚠️');
                return;
            }

            // 성공 시에만 좌표 캐시 확정
            lastFetchedLat = targetLat;
            lastFetchedLon = targetLon;
            lastWeatherSuccessAt = Date.now();
            isWeatherFetchFailed = false;
            updateWeatherAgeLabel();


            const speedEl = document.getElementById('w-speed');
            const dirEl = document.getElementById('w-dir');
            const condEl = document.getElementById('w-cond');
            const overlayEl = document.getElementById('gcs_map_weather_overlay');

            const windVal = Number(data.wind_speed);
            if (speedEl) {
                speedEl.innerText = (!isNaN(windVal) && data.wind_speed !== null) ? `${windVal.toFixed(1)} m/s` : '-- m/s';
            }

            if (data.wind_direction !== null && data.wind_direction !== undefined && !isNaN(Number(data.wind_direction))) {
                currentWindFromDeg = parseFloat(data.wind_direction);
                if (dirEl) dirEl.innerText = `${Math.round(currentWindFromDeg)}°(${getDirectionText(currentWindFromDeg)})`;
                updateRelativeWindGauge();
            } else if (dirEl) {
                dirEl.innerText = '--°';
            }

            if (condEl) {
                condEl.innerText = getWeatherConditionText(data.weather_code, data.precipitation_type);
            }

            // 백엔드 risk(HIGH/CAUTION/NORMAL)에 따른 오버레이 테두리 및 툴팁 경고 표시
            if (overlayEl && data.risk) {
                const lvl = data.risk.level;
                overlayEl.style.borderColor = (lvl === 'HIGH') ? '#ef4444' : (lvl === 'CAUTION' ? '#f59e0b' : 'rgba(56, 189, 248, 0.35)');
                overlayEl.title = `[운용판단: ${lvl}] ${data.risk.action || ''}`;
            }
        } catch (error) {
            clearTimeout(timeoutId);
            // 실패 시 캐시를 비워 다음 이동/새로고침 때 즉시 재시도하도록 허용
            lastFetchedLat = null;
            lastFetchedLon = null;
            const isTimeout = (error && error.name === 'AbortError');
            renderWeatherFallback(isTimeout ? '응답지연 ⏳' : '오프라인 ⚠️');
        }
    }


    document.addEventListener("DOMContentLoaded", () => {
        bindWeatherLocationSync();
        fetchWeatherData(undefined, undefined, true);
        setInterval(() => fetchWeatherData(undefined, undefined, true), 600000);
        setInterval(updateWeatherAgeLabel, 30000); // 30초마다 '10분 전', '2시간 전' 자동 갱신
    });
})();