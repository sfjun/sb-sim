// =========================================================================
// weather.js - 실시간 기상 정보 조회 및 상단 바 업데이트 모듈
// =========================================================================

(function () {
    let lastWeatherLat = 37.5665;
    let lastWeatherLon = 126.9780;

    function getDirectionText(degree) {
        if (degree === null || degree === undefined) return '';
        const directions = ['북', '북동', '동', '남동', '남', '남서', '서', '북서', '북'];
        const index = Math.round((degree % 360) / 45);
        return `(${directions[index]})`;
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

    async function fetchWeatherData(lat = lastWeatherLat, lon = lastWeatherLon) {
        lastWeatherLat = lat;
        lastWeatherLon = lon;

        try {
            const response = await fetch(`/api/weather?lat=${lat}&lon=${lon}`);
            if (!response.ok) throw new Error("서버 응답 오류");
            const data = await response.json();

            const speedEl = document.getElementById('w-speed');
            const dirEl = document.getElementById('w-dir');
            const condEl = document.getElementById('w-cond');
            const visEl = document.getElementById('w-vis');
            const statusEl = document.getElementById('w-status');

            if (speedEl) {
                speedEl.innerText = data.wind_speed !== null ? `${data.wind_speed} m/s` : '-- m/s';
            }
            if (dirEl) {
                dirEl.innerText = data.wind_direction !== null
                    ? `${data.wind_direction}° ${getDirectionText(data.wind_direction)}`
                    : '-- °';
            }
            if (condEl) {
                condEl.innerText = getWeatherConditionText(data.weather_code, data.precipitation_type);
            }
            if (visEl) {
                visEl.innerText = data.visibility_km !== undefined && data.visibility_km !== null
                    ? `${data.visibility_km} km`
                    : '-- km';
            }

            if (statusEl && data.risk) {
                statusEl.innerText = data.risk.level;
                statusEl.title = data.risk.action;

                if (data.risk.level === 'HIGH') {
                    statusEl.style.color = '#ef4444';
                } else if (data.risk.level === 'CAUTION') {
                    statusEl.style.color = '#facc15';
                } else {
                    statusEl.style.color = '#10b981';
                }
            }
        } catch (error) {
            console.error("기상 정보를 가져오는데 실패했습니다:", error);
        }
    }

    // 지도 검색/이동 시 외부(map_3d.js 등)에서 바로 호출할 수 있도록 전역 노출
    window.fetchWeatherData = fetchWeatherData;

    document.addEventListener("DOMContentLoaded", () => {
        fetchWeatherData();
        setInterval(() => fetchWeatherData(), 600000);
    });
})();