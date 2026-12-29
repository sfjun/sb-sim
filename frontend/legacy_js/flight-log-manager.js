// =========================================================================
// frontend/js/flight-log-manager.js (Part 1/2)
// DB 기반 비행로그 녹화 · 조회 · 시설배치도 선행 얼라인 · 3D 시뮬레이터 리플레이 모듈
// =========================================================================
(function () {
    'use strict';

    // =========================================================================
    // [신규] 자율 · 수동 · 연동 · 리플레이 전 모드 통합 40칸 세그먼트 상황바 동기화
    // =========================================================================
    window.GCS_40_STAGE_SPECS = [
        { num: 1, name: '시동',     count: 1,  start: 1,  end: 1,  title: '1. 비행 전 점검 및 시동' },
        { num: 2, name: '이륙',     count: 3,  start: 2,  end: 4,  title: '2. 이륙 및 상승 호버링' },
        { num: 3, name: '호버링',   count: 4,  start: 5,  end: 8,  title: '3. H→A 이동 · 정면 5초 정지' },
        { num: 4, name: '직·후진',  count: 2,  start: 9,  end: 10, title: '4. 직진 및 후진 비행' },
        { num: 5, name: '삼각',     count: 4,  start: 11, end: 14, title: '5. 삼각비행 (꼭짓점 정지)' },
        { num: 6, name: '원주',     count: 15, start: 15, end: 29, title: '6. 원주비행 (360도 선회)' },
        { num: 7, name: '비상',     count: 3,  start: 30, end: 32, title: '7. 비상조작 및 자세회복' },
        { num: 8, name: '정상착륙', count: 3,  start: 33, end: 35, title: '8. 정상접근 및 착륙' },
        { num: 9, name: '측풍착륙', count: 5,  start: 36, end: 40, title: '9. 측풍접근 및 최종착륙' }
    ];

    window.ensureUnified40SegmentsUI = function () {
        const bar = document.getElementById('gcs_class1_playback_bar');
        if (!bar) return;

        // 1) 1~9단계 버튼 텍스트에 단계별 칸 수 표기 통일: 예) 1.시동(1) ~ 9.측풍착륙(5)
        bar.querySelectorAll('button').forEach(btn => {
            const txt = (btn.textContent || '').trim();
            const m = txt.match(/^([1-9])\./);
            if (m) {
                const st = window.GCS_40_STAGE_SPECS[parseInt(m[1], 10) - 1];
                if (st) {
                    btn.textContent = `${st.num}.${st.name}(${st.count})`;
                    btn.dataset.stageNum = String(st.num);
                }
            }
        });

        // 2) 기존 구형 range 슬라이더 숨기고 40칸 세그먼트 바(#c1-pb-segments) 생성·교체
        const oldSlider = bar.querySelector('input[type="range"]');
        let segWrap = document.getElementById('c1-pb-segments');

        if (!segWrap) {
            segWrap = document.createElement('div');
            segWrap.id = 'c1-pb-segments';
            segWrap.style.cssText = 'display:grid; grid-template-columns:repeat(40, 1fr); gap:2px; flex:1; height:12px; align-items:center; cursor:pointer;';

            for (let i = 1; i <= 40; i++) {
                const cell = document.createElement('div');
                cell.className = 'c1-seg';
                cell.dataset.step = String(i);
                cell.title = `${i} / 40 단계`;
                cell.style.cssText = 'height:100%; border-radius:2px; background:rgba(148,163,184,0.22); transition:background 0.12s;';
                segWrap.appendChild(cell);
            }

            if (oldSlider && oldSlider.parentElement) {
                oldSlider.style.display = 'none';
                oldSlider.parentElement.insertBefore(segWrap, oldSlider.nextSibling);
            } else {
                const stepNumEl = document.getElementById('c1-pb-step-num');
                if (stepNumEl && stepNumEl.parentElement) {
                    stepNumEl.parentElement.appendChild(segWrap);
                }
            }
        } else if (oldSlider) {
            oldSlider.style.display = 'none';
        }
    };

    // 모든 모드(자율/수동/연동/리플레이)에서 공통으로 호출하는 40단계 UI 갱신 함수
    window.syncManualModeToPlaybackBar = function (step40, customSubText = '') {
        window.ensureUnified40SegmentsUI();
        const s = Math.max(1, Math.min(40, Number(step40) || 1));

        const stepNumEl = document.getElementById('c1-pb-step-num');
        if (stepNumEl) stepNumEl.textContent = `${s} / 40`;

        // 40칸 세그먼트 채우기
        const segs = document.querySelectorAll('#c1-pb-segments .c1-seg');
        segs.forEach((el, idx) => {
            const stepIdx = idx + 1;
            if (stepIdx < s) {
                el.style.background = '#0284c7'; // 완료 구간
            } else if (stepIdx === s) {
                el.style.background = '#38bdf8'; // 현재 진행 칸 하이라이트
            } else {
                el.style.background = 'rgba(148,163,184,0.22)'; // 미진행 구간
            }
        });

        // 현재 단계(1~9) 찾기 및 상단 타이틀·버튼 점등
        const curStage = window.GCS_40_STAGE_SPECS.find(st => s >= st.start && s <= st.end) || window.GCS_40_STAGE_SPECS[0];
        const labelEl = document.getElementById('c1-pb-label');
        if (labelEl) {
            labelEl.textContent = customSubText
                ? `🚁 ${curStage.title} · ${customSubText}`
                : `🚁 ${curStage.title}`;
        }

        const bar = document.getElementById('gcs_class1_playback_bar');
        if (bar) {
            bar.querySelectorAll('button[data-stage-num]').forEach(btn => {
                const num = parseInt(btn.dataset.stageNum, 10);
                if (num === curStage.num) {
                    btn.style.background = '#0284c7';
                    btn.style.color = '#ffffff';
                    btn.style.borderColor = '#38bdf8';
                } else if (num < curStage.num) {
                    btn.style.background = 'rgba(2, 132, 199, 0.25)';
                    btn.style.color = '#bae6fd';
                    btn.style.borderColor = 'rgba(56, 189, 248, 0.4)';
                } else {
                    btn.style.background = '';
                    btn.style.color = '';
                    btn.style.borderColor = '';
                }
            });
        }
    };


    // 현재 상황바의 40단계 번호(1~40)를 읽는 공통 헬퍼
    function getCurrentPlaybackStep40() {
        const txt = (document.getElementById('c1-pb-step-num')?.textContent || '').trim();
        const m = txt.match(/^(\d+)\s*\/\s*40/);
        return m ? Math.max(1, Math.min(40, parseInt(m[1], 10))) : 1;
    }

    // =========================================================================
    // [통합] 연동비행('LIVE') · 자율비행('AUTO') · 수동비행('MANUAL') 단일 설정 모달 제어
    // =========================================================================
    window.UnifiedCourseModal = {
        mode: 'LIVE', // 'LIVE' | 'AUTO' | 'MANUAL'
        baseAlt: 4.0,
        triDir: 'CW',
        useInspectAlt: true,
        onConfirmCallback: null,

        adjustAlt: function (delta) {
            let next = Math.round((this.baseAlt + delta) * 10) / 10;
            this.baseAlt = Math.max(3.0, Math.min(5.0, next));
            const input = document.getElementById('ucm-base-alt');
            if (input) input.value = this.baseAlt.toFixed(1);
        },

        selectDir: function (dir) {
            this.triDir = (dir === 'CCW' || dir === '9OCLOCK') ? 'CCW' : 'CW';
            const cwCard = document.getElementById('ucm-dir-cw');
            const ccwCard = document.getElementById('ucm-dir-ccw');
            if (cwCard) cwCard.style.border = (this.triDir === 'CW') ? '2px solid #38bdf8' : '1.5px solid #334155';
            if (ccwCard) ccwCard.style.border = (this.triDir === 'CCW') ? '2px solid #34d399' : '1.5px solid #334155';
        },

        open: function (options = {}) {
            const modal = document.getElementById('gcs-unified-course-modal');
            if (!modal) return;

            this.mode = options.mode || 'LIVE';
            this.onConfirmCallback = typeof options.onConfirm === 'function' ? options.onConfirm : null;

            const titleEl = document.getElementById('ucm-modal-title');
            const submitBtn = document.getElementById('ucm-submit-btn');
            const inspectWrap = document.getElementById('ucm-inspect-wrap');
            const alignSec = document.getElementById('ucm-align-section');

            if (inspectWrap) inspectWrap.style.display = 'inline-flex';

            // 모드별 헤더·버튼·섹션 자동 전환
            if (this.mode === 'AUTO') {
                if (titleEl) { titleEl.textContent = '🎓 1종 실기 자율비행 코스 설정'; titleEl.style.color = '#38bdf8'; }
                if (submitBtn) { submitBtn.textContent = '▶ 자율비행 시작'; submitBtn.style.background = '#2563eb'; submitBtn.style.borderColor = '#60a5fa'; }
                if (alignSec) alignSec.style.display = 'none';
            } else if (this.mode === 'MANUAL') {
                if (titleEl) { titleEl.textContent = '🎮 1종 실기 수동비행 코스 설정'; titleEl.style.color = '#34d399'; }
                if (submitBtn) { submitBtn.textContent = '🎮 수동비행 시작'; submitBtn.style.background = '#059669'; submitBtn.style.borderColor = '#34d399'; }
                if (inspectWrap) inspectWrap.style.display = 'inline-flex';
                if (alignSec) alignSec.style.display = 'none';
            } else {
                if (titleEl) { titleEl.textContent = '📡 연동비행 코스 및 얼라인 설정'; titleEl.style.color = '#38bdf8'; }
                if (submitBtn) { submitBtn.textContent = '📡 연동 비행 시작'; submitBtn.style.background = '#dc2626'; submitBtn.style.borderColor = '#f87171'; }
                if (inspectWrap) inspectWrap.style.display = 'inline-flex';
                if (alignSec) alignSec.style.display = 'block';
            }

            // 교육장 & 라인 요약 동기화
            const site = window.FlightLogUI ? window.FlightLogUI.getSelectedSiteInfo() : { academy: '기본비행장', line: '#1라인' };
            const acEl = document.getElementById('ucm-academy-label');
            const lnEl = document.getElementById('ucm-line-label');
            if (acEl) acEl.textContent = site.academy;
            if (lnEl) lnEl.textContent = site.line;

            // 고도·방향·기체점검 높이 동기화
            const altInput = document.getElementById('ucm-base-alt');
            if (altInput) altInput.value = this.baseAlt.toFixed(1);
            this.selectDir(this.triDir);

            const inspectChk = document.getElementById('ucm-chk-inspect-alt');
            if (inspectChk) inspectChk.checked = this.useInspectAlt;

            // 연동비행(LIVE) 모드일 때 드론·시설 얼라인 수치 및 SVG 갱신
            if (this.mode === 'LIVE' && window.FlightLogUI) {
                const prevLat = Number(site.align_lat || 0);
                const prevLon = Number(site.align_lon || 0);
                const prevAlt = Math.round(Number(site.align_alt || 0));
                const facilityHeading = Math.round(Number(site.align_heading || 0));

                const liveDrone = window._gcsManualPoseRef;
                const hasLiveDrone = Boolean(liveDrone && liveDrone.active && liveDrone.lat && liveDrone.lon);

                const finalLat = hasLiveDrone ? Number(liveDrone.lat) : prevLat;
                const finalLon = hasLiveDrone ? Number(liveDrone.lon) : prevLon;
                const finalAlt = hasLiveDrone ? Math.round(Number(liveDrone.alt || prevAlt)) : prevAlt;

                window.FlightLogUI._pendingAlignedMeta = {
                    align_lat: finalLat,
                    align_lon: finalLon,
                    align_alt: finalAlt,
                    align_heading: facilityHeading
                };

                const dNorthM = (finalLat - prevLat) * 111320.0;
                const dEastM = (finalLon - prevLon) * 111320.0 * Math.cos((prevLat * Math.PI) / 180);
                const offsetDistM = Math.hypot(dNorthM, dEastM);

                const badgeEl = document.getElementById('ucm-align-badge');
                if (badgeEl) {
                    badgeEl.textContent = hasLiveDrone
                        ? `● 드론 GPS 연동 (${offsetDistM.toFixed(1)}m 보정)`
                        : '○ 드론 연결됨 (시설 기준점 사용)';
                    badgeEl.style.color = hasLiveDrone ? '#34d399' : '#38bdf8';
                    badgeEl.style.borderColor = hasLiveDrone ? '#10b981' : '#0284c7';
                }

                const angleRad = Math.atan2(dEastM, dNorthM);
                const clampedR = Math.min(18, offsetDistM * 2.5);
                const dx = hasLiveDrone ? Math.round(Math.sin(angleRad) * clampedR) : 0;
                const dy = hasLiveDrone ? Math.round(-Math.cos(angleRad) * clampedR) : 0;

                const svgLine = document.getElementById('ucm-align-svg-line');
                const svgMarker = document.getElementById('ucm-align-svg-marker');
                if (svgLine) {
                    svgLine.style.display = offsetDistM > 0.2 ? 'inline' : 'none';
                    svgLine.setAttribute('x2', dx);
                    svgLine.setAttribute('y2', dy);
                }
                if (svgMarker) {
                    svgMarker.setAttribute('transform', `translate(${dx}, ${dy}) rotate(${facilityHeading})`);
                }

                document.getElementById('ucm-align-val-lat').textContent = finalLat.toFixed(5);
                document.getElementById('ucm-align-prev-lat').textContent = `(${prevLat.toFixed(5)})`;
                document.getElementById('ucm-align-val-lon').textContent = finalLon.toFixed(5);
                document.getElementById('ucm-align-prev-lon').textContent = `(${prevLon.toFixed(5)})`;
                document.getElementById('ucm-align-val-alt').textContent = `${finalAlt}m`;
                document.getElementById('ucm-align-prev-alt').textContent = `(${prevAlt}m)`;
                document.getElementById('ucm-align-val-hdg').textContent = `${facilityHeading}°`;
            }

            modal.style.display = 'flex';
        },

        close: function () {
            const modal = document.getElementById('gcs-unified-course-modal');
            if (modal) modal.style.display = 'none';
        },

        confirm: function () {
            this.useInspectAlt = Boolean(document.getElementById('ucm-chk-inspect-alt')?.checked);
            const result = {
                mode: this.mode,
                baseAlt: this.baseAlt,
                triDir: this.triDir,
                triangleDir: (this.triDir === 'CCW') ? '9OCLOCK' : '3OCLOCK',
                useInspectAlt: this.useInspectAlt
            };
            this.close();
            if (this.onConfirmCallback) {
                this.onConfirmCallback(result);
            }
        }
    };


    window.FlightLogUI = {
        isRecording: false,
        isReplaying: false,
        _liveAlignedOnce: false,
        logsCache: [],

        // ▼▼▼ [Part A] logsCache: [], 바로 아래에 붙여넣으세요 ▼▼▼
        getSelectedSiteInfo: function () {
            // 상단 공통 영역 또는 전체 좌측 사이드바에서 #drone-line-select가 아닌 교육장 select 탐색
            const headerEl = document.getElementById('gcs-left-common-header') || document.getElementById('gcs_left_waypoint_sidebar');
            const academySelect = headerEl
                ? Array.from(headerEl.querySelectorAll('select')).find(s => s.id !== 'drone-line-select')
                : null;
            const lineSelect = document.getElementById('drone-line-select');

            const academy = (academySelect && academySelect.selectedIndex >= 0)
                ? academySelect.options[academySelect.selectedIndex].text.trim()
                : '';
            const rawLine = (lineSelect && lineSelect.selectedIndex >= 0)
                ? lineSelect.options[lineSelect.selectedIndex].text.trim()
                : '';
            const line = rawLine.replace(/^🏠\s*/, '').trim();

            const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
            const homeNode = list.find(n => n && String(n.id).toLowerCase() === 'home');

            const headingEl = document.getElementById('gcs_port_cam_heading');
            const alignHeading = headingEl && !isNaN(parseFloat(headingEl.value))
                ? parseFloat(headingEl.value)
                : (homeNode && homeNode.heading_deg !== undefined ? parseFloat(homeNode.heading_deg) : 0);

            return {
                academy: academy || '미지정',
                line: line || '홈카드',
                align_lat: homeNode ? parseFloat(homeNode.lat) || 0 : 0,
                align_lon: homeNode ? parseFloat(homeNode.lon) || 0 : 0,
                align_alt: homeNode ? parseFloat(homeNode.roofBase) || 0 : 0,
                align_heading: alignHeading
            };
        },

        showToast: function (message, type = 'warn') {
            const oldToast = document.getElementById('fl-toast-banner');
            if (oldToast) oldToast.remove();

            const colors = {
                warn: { bg: 'rgba(15, 23, 42, 0.96)', border: '#f59e0b', text: '#fde047' },
                error: { bg: 'rgba(127, 29, 29, 0.96)', border: '#ef4444', text: '#fecaca' },
                ok: { bg: 'rgba(6, 78, 59, 0.96)', border: '#10b981', text: '#a7f3d0' }
            };
            const c = colors[type] || colors.warn;

            const toast = document.createElement('div');
            toast.id = 'fl-toast-banner';
            toast.style.cssText = [
                'position: fixed', 'top: 64px', 'left: 50%',
                'transform: translateX(-50%) translateY(-10px)',
                `background: ${c.bg}`, `border: 1.5px solid ${c.border}`, `color: ${c.text}`,
                'padding: 10px 20px', 'border-radius: 8px',
                'box-shadow: 0 8px 24px rgba(0, 0, 0, 0.65)',
                'font-family: "Malgun Gothic", sans-serif', 'font-size: 13px', 'font-weight: 800',
                'z-index: 1500', 'pointer-events: auto', 'opacity: 0',
                'transition: opacity 0.25s ease, transform 0.25s ease', 'white-space: nowrap'
            ].join(';');

            toast.textContent = message;
            document.body.appendChild(toast);

            requestAnimationFrame(() => {
                toast.style.opacity = '1';
                toast.style.transform = 'translateX(-50%) translateY(0)';
            });

            setTimeout(() => {
                toast.style.opacity = '0';
                toast.style.transform = 'translateX(-50%) translateY(-10px)';
                setTimeout(() => toast.remove(), 260);
            }, 2600);
        },

        // ▼▼▼ [Part B] Part A 바로 아래에 이어서 붙여넣으세요 ▼▼▼
        alignFacilityLayout: async function (academy, line, alignMeta = null) {
            const academySelect = document.querySelector('#gcs-left-common-header select:not(#drone-line-select)');
            const lineSelect = document.getElementById('drone-line-select');

            if (academySelect && academy) {
                for (let i = 0; i < academySelect.options.length; i++) {
                    const optText = academySelect.options[i].text.trim();
                    if (optText.includes(academy) || academySelect.options[i].value === academy) {
                        if (academySelect.selectedIndex !== i) {
                            academySelect.selectedIndex = i;
                            academySelect.dispatchEvent(new Event('change'));
                        }
                        break;
                    }
                }
            }

            await new Promise(resolve => setTimeout(resolve, 120));

            if (lineSelect && line) {
                for (let i = 0; i < lineSelect.options.length; i++) {
                    const optText = lineSelect.options[i].text.trim();
                    if (optText.includes(line) || lineSelect.options[i].value === line) {
                        if (lineSelect.selectedIndex !== i) {
                            lineSelect.selectedIndex = i;
                            lineSelect.dispatchEvent(new Event('change'));
                        } else if (typeof window.onSelectDroneLine === 'function' && lineSelect.value) {
                            window.onSelectDroneLine(lineSelect.value);
                        }
                        break;
                    }
                }
            }

            if (alignMeta && alignMeta.align_lat && alignMeta.align_lon && alignMeta.align_lat !== 0) {
                if (typeof window.focusGcsNodeOnMap === 'function') {
                    window.focusGcsNodeOnMap(
                        parseFloat(alignMeta.align_lon),
                        parseFloat(alignMeta.align_lat),
                        parseFloat(alignMeta.align_alt || 0),
                        parseFloat(alignMeta.align_heading || 0)
                    );
                }
            }

            const gridChk = document.getElementById('chk-exam-course-grid');
            if (gridChk && !gridChk.checked) {
                gridChk.checked = true;
                gridChk.dispatchEvent(new Event('change'));
            }

            if (typeof window.rebuildGcsPipelineAndLabels === 'function') {
                window.rebuildGcsPipelineAndLabels();
            }
        },

        onLiveTelemetryReceived: function (msgType, data) {
            if (!data) return;

            // 1. GPS 수신 시: 3D 시뮬레이터 기체 실시간 생성 및 이동
            if (msgType === 'GPS' && data.lat && data.lon) {
                const lat = parseFloat(data.lat);
                const lon = parseFloat(data.lon);
                if (isNaN(lat) || isNaN(lon) || lat === 0 || lon === 0) return;

                // 최초 GPS 수신 시 현재 선택된 교육장/라인 시설배치도와 1회 선행 얼라인
                if (!this._liveAlignedOnce) {
                    this._liveAlignedOnce = true;
                    const site = this.getSelectedSiteInfo();
                    this.alignFacilityLayout(site.academy, site.line);

                    // 녹화 버튼을 누르지 않고 FC GPS만 먼저 연결된 경우에도 3D 드론 프로펠러가 즉시 회전
                    if (!this._liveAlignedOnce) {
                        this._liveAlignedOnce = true;
                        const site = this.getSelectedSiteInfo();
                        this.alignFacilityLayout(site.academy, site.line);

                        // if (typeof window.setGamepadLiveLinkArmed === 'function') {
                        //     window.setGamepadLiveLinkArmed(true);
                        // }
                    }
                }

                // [수정] 별도 고도 계산/보정 없이 기록된 실제 3D 고도(data.alt)를 있는 그대로 사용
                const targetAlt = parseFloat(data.alt || 0);

                // [연동비행 전용] 상대고도 기준 자동 이륙/착륙 판별 → 시동 & 프로펠러 자동 ON/OFF
                const relAltM = (data.rel_alt !== undefined && !isNaN(parseFloat(data.rel_alt)))
                    ? parseFloat(data.rel_alt)
                    : targetAlt;

                if (relAltM >= 0.35) {
                    if (!this._liveAirborneArmed) {
                        this._liveAirborneArmed = true;
                        if (typeof window.setGamepadLiveLinkArmed === 'function') {
                            window.setGamepadLiveLinkArmed(true);
                        }
                    }
                } else if (relAltM <= 0.15) {
                    if (this._liveAirborneArmed) {
                        this._liveAirborneArmed = false;
                        if (typeof window.setGamepadLiveLinkArmed === 'function') {
                            window.setGamepadLiveLinkArmed(false);
                        }
                    }
                }

                const prevHdg = (window._gcsManualPoseRef && window._gcsManualPoseRef.heading) || 0;
                const hdgRad = (data.heading !== undefined && !isNaN(parseFloat(data.heading)))
                    ? Cesium.Math.toRadians(parseFloat(data.heading))
                    : prevHdg;

                // 전역 포즈 상태 갱신 (5Hz 시뮬레이터 직접 녹화기도 이 값을 읽어감)
                window._gcsManualPoseRef = {
                    active: true,
                    lon: lon,
                    lat: lat,
                    alt: targetAlt,
                    heading: hdgRad
                };

                // 3D 뷰어 내 실시간 드론 엔티티 생성 또는 위치·자세 즉시 이동
                if (typeof ws3d !== 'undefined' && ws3d && ws3d.viewer && typeof Cesium !== 'undefined') {
                    const viewer = ws3d.viewer;
                    const posCart = Cesium.Cartesian3.fromDegrees(lon, lat, targetAlt);
                    const oriQuat = Cesium.Transforms.headingPitchRollQuaternion(
                        posCart,
                        new Cesium.HeadingPitchRoll(hdgRad, 0.0, 0.0)
                    );

                    
                    // 구형 드론 엔티티가 있다면 완전히 제거
                    if (viewer.entities.getById('GCS_FC_LIVE_DRONE_ENTITY')) {
                        viewer.entities.removeById('GCS_FC_LIVE_DRONE_ENTITY');
                    }

                    // 기존 대기 드론 1대를 그대로 표시하고 궤적 좌표·자세로 이동
                    const activeDrone = window.gcsSimulatedDroneEntity
                        || viewer.entities.getById('GCS_HOME_GROUND_DRONE_MODEL')
                        || viewer.entities.getById('gcsSimulatedDroneEntity')
                        || viewer.entities.getById('GCS_MANUAL_DRONE_ENTITY');

                    const curRelAlt = (data.rel_alt !== undefined && !isNaN(parseFloat(data.rel_alt)))
                        ? parseFloat(data.rel_alt)
                        : targetAlt;

                    if (activeDrone) {
                        activeDrone.show = true;
                        activeDrone.position = posCart;
                        activeDrone.orientation = oriQuat;
                        if (activeDrone.label) {
                            activeDrone.label.text = this.isReplaying
                                ? `▶️ 리플레이 [${curRelAlt.toFixed(1)}m]`
                                : `📡 연동비행 [${curRelAlt.toFixed(1)}m]`;
                        }
                        window.gcsSimulatedDroneEntity = activeDrone;
                    }

                    // 리플레이 중에는 기록된 시동 상태(data.armed)가 있을 때만 그대로 반영
                    if (this.isReplaying && typeof data.armed === 'boolean' && typeof window.setGamepadLiveLinkArmed === 'function') {
                        if (this._replayLastArmedState !== data.armed) {
                            this._replayLastArmedState = data.armed;
                            window.setGamepadLiveLinkArmed(data.armed);
                        }
                    }

                    viewer.scene.requestRender();
                }
            }

            // 2. ATTITUDE(자세) 수신 시 기수 방향(Yaw) 정밀 업데이트
            if (msgType === 'ATTITUDE' && window._gcsManualPoseRef && data.yaw !== undefined) {
                const yawVal = parseFloat(data.yaw);
                if (!isNaN(yawVal)) {
                    window._gcsManualPoseRef.heading = Math.abs(yawVal) > 6.3
                        ? Cesium.Math.toRadians(yawVal)
                        : yawVal;
                }
            }
        },

        // ▼▼▼ [1. 여기] toggleRecord 바로 아래, openRecordModal 위에 공통 검증 함수 추가 ▼▼▼
        isValidFlightLineSelected: function () {
            const lineSelect = document.getElementById('drone-line-select');
            const selectedVal = lineSelect ? (lineSelect.value || '').trim() : '';
            const selectedText = (lineSelect && lineSelect.selectedIndex >= 0)
                ? lineSelect.options[lineSelect.selectedIndex].text.trim()
                : '';

            const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
            const homeNode = list.find(n => n && String(n.id).toLowerCase() === 'home');

            if (
                !selectedVal ||
                selectedVal === 'home_unique_slot' ||
                selectedText.includes('홈') ||
                selectedText.includes('선택') ||
                (homeNode && homeNode.isHomeCard === true)
            ) {
                return false;
            }
            return true;
        },



        // ▼▼▼ [Part C] Part B 바로 아래, renderHomeLogBoard 위에 붙여넣으세요 ▼▼▼
        toggleRecord: async function () {
            if (!this.isRecording) {
                this.openRecordModal();
            } else {
                // 바로 저장하지 않고 교육생 이름·전화번호·파일명을 입력받는 저장 확인 모달 오픈
                this.askStopRecord();
            }
        },

        _liveCourseConfig: {
            baseAlt: 4.0,
            triDir: 'CW'
        },

        adjustLiveBaseAlt: function (delta) {
            if (!this._liveCourseConfig) this._liveCourseConfig = { baseAlt: 4.0, triDir: 'CW' };
            let next = Math.round((this._liveCourseConfig.baseAlt + delta) * 10) / 10;
            next = Math.max(3.0, Math.min(5.0, next));
            this._liveCourseConfig.baseAlt = next;
            const input = document.getElementById('fl-live-base-alt');
            if (input) input.value = next.toFixed(1);
        },

        selectLiveTriDir: function (dir) {
            if (!this._liveCourseConfig) this._liveCourseConfig = { baseAlt: 4.0, triDir: 'CW' };
            this._liveCourseConfig.triDir = dir;
            const cwCard = document.getElementById('fl-live-dir-cw');
            const ccwCard = document.getElementById('fl-live-dir-ccw');
            if (cwCard) cwCard.style.border = (dir === 'CW') ? '2px solid #38bdf8' : '1.5px solid #334155';
            if (ccwCard) ccwCard.style.border = (dir === 'CCW') ? '2px solid #34d399' : '1.5px solid #334155';
        },


        openRecordModal: function () {
            if (!this.isValidFlightLineSelected()) {
                this.showToast('⚠️ 홈카드 상태에서는 연동 비행을 시작할 수 없습니다. 먼저 라인(#1~#5)을 선택해 주세요.', 'warn');
                const lineSelect = document.getElementById('drone-line-select');
                if (lineSelect) lineSelect.focus();
                return;
            }
            const bypassConnect = Boolean(document.getElementById('chk-fl-bypass-connect')?.checked);
            if (!bypassConnect) {
                const wsConnected = Boolean(
                    (window.ws && window.ws.readyState === WebSocket.OPEN) ||
                    (typeof isConnected !== 'undefined' && isConnected === true)
                );
                const gpsText = (document.getElementById('status-gps')?.textContent || '').trim();
                if (!wsConnected || !gpsText || gpsText === '대기 중...') {
                    this.showToast('⚠️ 먼저 드론을 연결(연결 시작)한 후 연동비행을 시작해 주세요.', 'error');
                    return;
                }
            }
            window.UnifiedCourseModal.open({
                mode: 'LIVE',
                onConfirm: (cfg) => {
                    this._liveCourseConfig = {
                        baseAlt: cfg.baseAlt,
                        triDir: cfg.triDir,
                        useInspectAlt: cfg.useInspectAlt
                    };
                    this.confirmAndStartRecord();
                }
            });
        },

        closeRecordModal: function () {
            window.UnifiedCourseModal.close();
        },

        /**
         * [신규] 녹화중 깜빡임 스타일 및 실시간 타이머(시:분:초) 제어
         */
        startPlaybackBarRecTimer: function (isLiveLink = false) {
            if (!document.getElementById('fl-rec-blink-style')) {
                const st = document.createElement('style');
                st.id = 'fl-rec-blink-style';
                st.textContent = `
                    @keyframes flRecPulse {
                        0%, 100% { opacity: 1; transform: scale(1); }
                        50%      { opacity: 0.25; transform: scale(0.8); }
                    }
                    @keyframes flCircleGlow {
                        0%, 100% { box-shadow: 0 0 22px rgba(239, 68, 68, 0.8), inset 0 0 12px rgba(0,0,0,0.6); }
                        50%      { box-shadow: 0 0 8px rgba(239, 68, 68, 0.35), inset 0 0 12px rgba(0,0,0,0.6); }
                    }
                    @keyframes flLiveBadgeBlink {
                        0%, 100% { opacity: 1; box-shadow: 0 0 14px rgba(239, 68, 68, 0.75); }
                        50%      { opacity: 0.35; box-shadow: 0 0 4px rgba(239, 68, 68, 0.2); }
                    }
                    .fl-rec-blink-dot {
                        animation: flRecPulse 1s infinite ease-in-out;
                    }
                    #fl-outer-rec-circle {
                        animation: flCircleGlow 1.6s infinite ease-in-out;
                    }
                    #fl-live-link-badge {
                        animation: flLiveBadgeBlink 1.1s infinite ease-in-out;
                    }
                `;
                document.head.appendChild(st);
            }

            // [신규] 연동비행 시작 시 우측 상단 '● 연동비행중' 깜빡임 배지 표시
            if (isLiveLink) {
                let badge = document.getElementById('fl-live-link-badge');
                if (!badge) {
                    badge = document.createElement('div');
                    badge.id = 'fl-live-link-badge';
                    badge.style.cssText = [
                        'position: fixed',
                        'top: 96px',
                        'right: 18px',
                        'z-index: 1600',
                        'display: flex',
                        'align-items: center',
                        'gap: 7px',
                        'padding: 7px 14px',
                        'background: rgba(127, 29, 29, 0.94)',
                        'border: 1.5px solid #f87171',
                        'border-radius: 999px',
                        'color: #ffffff',
                        'font-family: "Malgun Gothic", sans-serif',
                        'font-size: 13px',
                        'font-weight: 900',
                        'letter-spacing: 0.5px',
                        'pointer-events: none'
                    ].join(';');
                    badge.innerHTML = `<span style="width:9px; height:9px; border-radius:50%; background:#ef4444; display:inline-block;"></span><span>연동비행중</span>`;
                    document.body.appendChild(badge);
                }
                badge.style.display = 'flex';
            }

            const circle = document.getElementById('fl-outer-rec-circle');
            const timeEl = document.getElementById('fl-outer-rec-time');
            if (circle) circle.style.display = 'flex';

            const startTimeMs = Date.now();
            if (this._recClockTimer) clearInterval(this._recClockTimer);

            const updateClock = () => {
                const totalSec = Math.floor((Date.now() - startTimeMs) / 1000);
                const hh = String(Math.floor(totalSec / 3600)).padStart(2, '0');
                const mm = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
                const ss = String(totalSec % 60).padStart(2, '0');
                if (timeEl) {
                    timeEl.textContent = `${hh}:${mm}:${ss}`;
                }
            };

            updateClock();
            this._recClockTimer = setInterval(updateClock, 1000);
        },

        stopPlaybackBarRecTimer: function () {
            if (this._recClockTimer) {
                clearInterval(this._recClockTimer);
                this._recClockTimer = null;
            }
            const circle = document.getElementById('fl-outer-rec-circle');
            if (circle) circle.style.display = 'none';

            const badge = document.getElementById('fl-live-link-badge');
            if (badge) badge.style.display = 'none';
        },


        setupInspectAltHook: function (useInspectAlt, targetBaseAlt, triDir, measureLiveAlt = false) {
            const initialGuideAlt = useInspectAlt ? 4.0 : targetBaseAlt;
            window.gcsManualFlightCourse = {
                active: true,
                baseAlt: initialGuideAlt,
                targetBaseAlt: targetBaseAlt,
                useInspectAlt: useInspectAlt,
                triDir: triDir
            };

            if (!useInspectAlt) {
                window._flInspectSuppressPenalty = false;
                return initialGuideAlt;
            }

            window._flInspectSuppressPenalty = true;

            if (typeof window.syncManualModeToPlaybackBar === 'function' && !window._flInspectAltHooked) {
                window._flInspectAltHooked = true;
                const origSyncPb = window.syncManualModeToPlaybackBar;
                window.syncManualModeToPlaybackBar = function (step40, customSubText = '') {
                    const course = window.gcsManualFlightCourse;
                    if (course && course.active && course.useInspectAlt && !course._appliedTargetAlt && Number(step40) >= 5) {
                        course._appliedTargetAlt = true;

                        let confirmedAlt = course.targetBaseAlt;
                        if (measureLiveAlt) {
                            const pose = window._gcsManualPoseRef;
                            if (pose && pose.lat && pose.lon && typeof ws3d !== 'undefined' && ws3d?.viewer?.scene?.globe && typeof Cesium !== 'undefined') {
                                const groundH = ws3d.viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(pose.lon, pose.lat)) || 0;
                                const relAlt = Number(pose.alt || 0) - groundH;
                                if (relAlt >= 2.8 && relAlt <= 5.2) {
                                    confirmedAlt = Math.round(Math.max(3.0, Math.min(5.0, relAlt)) * 10) / 10;
                                }
                            }
                        }

                        course.baseAlt = confirmedAlt;
                        course.targetBaseAlt = confirmedAlt;

                        if (typeof window.applyConfirmedManualBaseAlt === 'function') {
                            window.applyConfirmedManualBaseAlt(confirmedAlt);
                        }

                        setTimeout(() => { window._flInspectSuppressPenalty = false; }, 600);

                        if (window.FlightLogUI) {
                            window.FlightLogUI.showToast(`📏 기준고도 ${confirmedAlt.toFixed(1)}m로 설정되었습니다.`, 'ok');
                        }
                    }
                    return origSyncPb.apply(this, arguments);
                };
            }
            return initialGuideAlt;
        },
        
        /**
         * [수정] 연동(드론 연결) 성공 여부와 무관하게 버튼 클릭 즉시:
         * 1) 왼쪽 패드 접기
         * 2) HUD 창 · 비행 상황바 · 가상조종기 3개 창 활성화
         * 3) 비행 상황바 좌측 녹화중(시:분:초) 타이머 시작
         */
        confirmAndStartRecord: async function () {
            if (!this.isValidFlightLineSelected()) {
                this.showToast('⚠️ 홈카드 상태에서는 연동 비행을 시작할 수 없습니다. 먼저 라인(#1~#5)을 선택해 주세요.', 'warn');
                this.closeRecordModal();
                return;
            }

            const siteInfo = this.getSelectedSiteInfo();
            const academy = (siteInfo.academy && siteInfo.academy !== '미지정' && !siteInfo.academy.includes('선택'))
                ? siteInfo.academy : '';

            if (!academy) {
                this.showToast('⚠️ 선택된 교육장 정보가 없습니다. 먼저 교육장을 선택해 주세요.', 'warn');
                this.closeRecordModal();
                return;
            }

            const line = siteInfo.line || '#1라인';
            const cfg = this._liveCourseConfig || { baseAlt: 4.0, triDir: 'CW' };
            const aligned = this._pendingAlignedMeta || siteInfo;

            const now = new Date();
            const stamp = now.getFullYear().toString() +
                String(now.getMonth() + 1).padStart(2, '0') +
                String(now.getDate()).padStart(2, '0') + '_' +
                String(now.getHours()).padStart(2, '0') +
                String(now.getMinutes()).padStart(2, '0') +
                String(now.getSeconds()).padStart(2, '0');
            const customFilename = `flight_${stamp}.json`;

            this.closeRecordModal();

            // const useInspectAlt = Boolean(document.getElementById('fl-live-chk-inspect-alt')?.checked);
            // this._liveCourseConfig.useInspectAlt = useInspectAlt;

            const useInspectAlt = (cfg.useInspectAlt !== undefined)
                ? Boolean(cfg.useInspectAlt)
                : Boolean(document.getElementById('ucm-chk-inspect-alt')?.checked);
            this._liveCourseConfig.useInspectAlt = useInspectAlt;

            // setupInspectAltHook 내부에서 4.0m 초기 가이드 및 gcsManualFlightCourse를 일괄 설정함
            const initialGuideAlt = this.setupInspectAltHook(useInspectAlt, cfg.baseAlt, cfg.triDir, true);

            ['chk-exam-course-grid', 'chk-guide-gate-ring', 'chk-left-hud-view', 'chk-left-flight-status-bar', 'chk-left-virtual-gamepad'].forEach(chkId => {
                const chk = document.getElementById(chkId);
                if (chk) {
                    chk.checked = true;
                    chk.dispatchEvent(new Event('change'));
                }
            });

            const hudBox = document.getElementById('gcs_internal_hud_container');
            if (hudBox) hudBox.style.display = 'flex';
            if (typeof window.toggleGcsHudVisibility === 'function') window.toggleGcsHudVisibility(true);

            const pbBar = document.getElementById('gcs_class1_playback_bar');
            if (pbBar) pbBar.style.display = 'flex';
            if (typeof window.toggleClass1PlaybackBar === 'function') window.toggleClass1PlaybackBar(true);

            if (typeof window.toggleVirtualGamepadPanel === 'function') window.toggleVirtualGamepadPanel(true);

            // 왼쪽 패널 자동 접기
            const leftSidebar = document.getElementById('gcs_left_waypoint_sidebar');
            const isLeftOpen = leftSidebar && !leftSidebar.classList.contains('collapsed') && leftSidebar.offsetWidth > 60;
            if (isLeftOpen) {
                if (typeof window.gcsToggleLeftWaypointSidebar === 'function') {
                    window.gcsToggleLeftWaypointSidebar();
                } else {
                    leftSidebar.classList.add('collapsed');
                    leftSidebar.style.transform = 'translateX(-365px)';
                    const handle = document.getElementById('gcs_sidebar_drawer_handle');
                    if (handle) handle.textContent = '▶';
                }
            }

            // 좌측 녹화 타이머 + 우측 상단 '● 연동비행중' 깜빡임 배지 동시 시작
            this.isRecording = true;
            this.startPlaybackBarRecTimer(true);


            // 연동비행 시작 시에도 시뮬레이터 5Hz 궤적 캡처 동시 시작
            this.isRecording = true;
            this.startPlaybackBarRecTimer(true);
            // 연동비행에서도 시뮬레이터 5Hz 좌표를 추출해 .json으로 저장하도록 캡처 시작
            this._manualCompletedPrompted = false;
            this.startManualSessionCapture(cfg.baseAlt, cfg.triDir);

            const btn = document.getElementById('btn-fl-record');
            if (btn) {
                btn.innerHTML = '⏹ 연동비행 중지(DB 저장)';
                btn.style.background = '#7f1d1d';
                btn.style.borderColor = '#f87171';
                btn.style.color = '#ffffff';
            }

            // 2) 시설배치도 얼라인 & 3D 실기 코스 세팅
            const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
            const homeNode = list.find(n => n && String(n.id).toLowerCase() === 'home');
            if (homeNode && aligned.align_lat && aligned.align_lon) {
                homeNode.lat = aligned.align_lat;
                homeNode.lon = aligned.align_lon;
                homeNode.roofBase = aligned.align_alt;
                homeNode.heading_deg = aligned.align_heading;
            }
            await this.alignFacilityLayout(academy, line, aligned);

            if (typeof window.startExplicitClass1ManualMode === 'function') {
                window.startExplicitClass1ManualMode(initialGuideAlt, cfg.triDir);
            }  

            

            // 3) 백엔드 DB 녹화 세션 시작
            try {
                const res = await fetch('/api/logs/record/start', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        academy,
                        line,
                        student_name: '연동비행',
                        phone_last4: '0000',
                        custom_filename: customFilename,
                        base_alt: cfg.baseAlt,
                        tri_dir: cfg.triDir,
                        ...aligned
                    })
                });
                const result = await res.json();
                if (res.ok && result.status === 'recording') {
                    this._liveAlignedOnce = false;
                    this._currentLogId = result.meta?.log_id || '';
                    this._currentFilename = result.meta?.filename || customFilename;
                    this.showToast(`📡 [${academy} ${line}] 연동비행 시작 (고도 ${cfg.baseAlt.toFixed(1)}m / ${cfg.triDir === 'CW' ? '3시콘' : '9시콘'})`, 'ok');
                } else {
                    this.showToast(`⚠️ 시뮬레이션 모드 연동비행 시작 (${result.detail || 'FC 미연결'})`, 'warn');
                }
            } catch (err) {
                console.warn('서버 녹화 API 응답 대기/미연결:', err);
            }
        },
       

        saveManualSessionDirect: async function (saveMeta) {
            this._manualCaptureActive = false;
            if (this._manualTimer) {
                clearInterval(this._manualTimer);
                this._manualTimer = null;
            }

            const durationSec = Math.max(1, Math.round((performance.now() - (this._manualStartMs || performance.now())) / 1000));
            const labelText = (document.getElementById('c1-pb-label')?.textContent || '');
            const scoreMatch = labelText.match(/점수\s*(\d+)점/);
            const finalScore = scoreMatch ? Number(scoreMatch[1]) : 100;
            const site = (this._manualMeta && this._manualMeta.site) || this.getSelectedSiteInfo();

            const now = new Date();
            const stamp = now.getFullYear().toString() +
                String(now.getMonth() + 1).padStart(2, '0') +
                String(now.getDate()).padStart(2, '0') + '_' +
                String(now.getHours()).padStart(2, '0') +
                String(now.getMinutes()).padStart(2, '0') +
                String(now.getSeconds()).padStart(2, '0');
            const filename = saveMeta.filename || `sim_manual_${stamp}.json`;

            try {
                const saveRes = await fetch('/api/logs/record/save-sim', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        log_id: `SIM_${stamp}`,
                        filename: filename,
                        academy: saveMeta.academy || site.academy,
                        line: saveMeta.line || site.line,
                        student_name: `${saveMeta.student_name}[시뮬${finalScore}점]`,
                        phone_last4: saveMeta.phone_last4,
                        flight_mode: 'SIM_MANUAL',
                        final_score: finalScore,
                        duration_sec: durationSec,
                        frames: this._manualFrames || []
                    })
                });
                if (saveRes.ok) {
                    this.showToast(`💾 DB 저장 완료: ${saveMeta.student_name}(${saveMeta.phone_last4}) · ${durationSec}초`, 'ok');
                    this._lastBoardAcademy = '';
                    await this.refreshLogList(false);
                    await this.renderHomeLogBoard(true);
                }
            } catch (err) {
                console.error('수동비행 저장 오류:', err);
                this.showToast('저장 중 서버 통신 오류가 발생했습니다.', 'error');
            }
        },



        /**
         * [개선] 홈카드 상태일 때 홈카드 위치 3cm(약 115px) 아래에 일자별 · 라인별 비행로그 테이블 자동 생성
         */
        renderHomeLogBoard: async function (forceRefresh = false) {

            const tourPane = document.getElementById('gcs-sidebar-tour-mode');
            if (tourPane && tourPane.style.display !== 'none') {
                this.hideHomeLogBoard();
                return;
            }

            const lineSelect = document.getElementById('drone-line-select');
            const selectedVal = lineSelect ? (lineSelect.value || '').trim() : '';
            const selectedText = (lineSelect && lineSelect.selectedIndex >= 0)
                ? lineSelect.options[lineSelect.selectedIndex].text.trim()
                : '';

            // ✅ 바로 이 위치(renderHomeLogBoard 안쪽)에 넣으세요!
            const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
            const homeNode = list.find(n => n && String(n.id).toLowerCase() === 'home');
            const isHomeCardActive = Boolean(
                !selectedVal ||
                selectedVal === 'home_unique_slot' ||
                selectedText.includes('홈') ||
                (homeNode && (homeNode.isHomeCard === true || String(homeNode.portName || '').includes('홈')))
            );

            if (!isHomeCardActive) {
                this.hideHomeLogBoard();
                return;
            }

            const site = this.getSelectedSiteInfo();
            if (!site.academy || site.academy === '미지정' || site.academy.includes('선택')) {
                this.hideHomeLogBoard();
                return;
            }
            const mapHost = document.getElementById('gcs-map-window') || document.body;

            let board = document.getElementById('fl-home-summary-board');
            if (!board) {
                board = document.createElement('div');
                board.id = 'fl-home-summary-board';
                mapHost.appendChild(board);
            }

            // 1) 위치 계산: 3D 지도 위 '홈카드' 위치 기준 3cm(약 115px) 아래 배치
            let anchorX = null;
            let anchorY = null;
            if (homeNode && typeof ws3d !== 'undefined' && ws3d && ws3d.viewer && typeof Cesium !== 'undefined') {
                try {
                    const hLon = parseFloat(homeNode.lon);
                    const hLat = parseFloat(homeNode.lat);
                    const hAlt = parseFloat(homeNode.roofBase) || 0;
                    if (!isNaN(hLon) && !isNaN(hLat)) {
                        const cart3 = Cesium.Cartesian3.fromDegrees(hLon, hLat, hAlt);
                        const winPos = Cesium.SceneTransforms.wgs84ToWindowCoordinates(ws3d.viewer.scene, cart3);
                        if (Cesium.defined(winPos)) {
                            anchorX = winPos.x;
                            anchorY = winPos.y;
                        }
                    }
                } catch (_) { }
            }

            const hostW = mapHost.clientWidth || window.innerWidth;
            const hostH = mapHost.clientHeight || window.innerHeight;
            const leftSidebar = document.getElementById('gcs_left_waypoint_sidebar');
            const leftOffset = (leftSidebar && leftSidebar.offsetWidth > 60) ? (leftSidebar.offsetWidth + 16) : 24;

            const topPx = (anchorY !== null)
                ? Math.max(120, Math.min(hostH - 220, Math.round(anchorY + 115)))
                : Math.round(hostH * 0.56);

            const centerX = (anchorX !== null && anchorX > leftOffset)
                ? anchorX
                : Math.round((hostW + leftOffset) * 0.5);

            board.style.cssText = [
                'position: absolute',
                `top: ${topPx}px`,
                `left: ${Math.max(leftOffset, Math.min(hostW - 420, centerX - 360))}px`,
                `max-width: calc(100% - ${leftOffset + 24}px)`,
                'width: 720px',
                'max-height: 245px',
                'background: rgba(15, 23, 42, 0.90)',
                'backdrop-filter: blur(8px)',
                'border: 1.5px solid rgba(56, 189, 248, 0.65)',
                'border-radius: 8px',
                'box-shadow: 0 10px 28px rgba(0, 0, 0, 0.7)',
                'z-index: 1500', // 950 -> 1500 으로 상향 (큰화면 버튼보다 위)
                'pointer-events: auto',
                'display: flex',
                'flex-direction: column',
                'overflow: hidden',
                'font-family: "Malgun Gothic", sans-serif',
                'color: #f8fafc'
            ].join(';');

            // 2) 교육장 변경 시 DB 로그 즉시 재조회
            const cacheKey = `${site.academy}`;
            if (forceRefresh || this._lastBoardAcademy !== cacheKey || !this._boardLogs) {
                this._lastBoardAcademy = cacheKey;
                try {
                    const params = new URLSearchParams({ academy: site.academy });
                    const res = await fetch(`/api/logs/list?${params.toString()}`, { cache: 'no-store' });
                    const data = await res.json();
                    this._boardLogs = data.logs || [];
                    this.logsCache = this._boardLogs;
                } catch (err) {
                    console.error('홈 보드 DB 조회 오류:', err);
                    this._boardLogs = [];
                }
            }

            const logs = this._boardLogs || [];

            // 3) 일자별(YYYY-MM-DD) 그룹핑 (데이터 유무와 무관하게 캘린더 날짜 기준 탐색)
            const now = new Date();
            const todayStr = now.getFullYear() + '-' +
                String(now.getMonth() + 1).padStart(2, '0') + '-' +
                String(now.getDate()).padStart(2, '0');

            const dateGroups = {};
            logs.forEach(item => {
                const dateKey = (item.start_time || '').slice(0, 10) || todayStr;
                if (!dateGroups[dateKey]) dateGroups[dateKey] = [];
                dateGroups[dateKey].push(item);
            });

            // 교육장 전환 시 기본 선택 날짜는 오늘(todayStr)로 설정
            if (!this._selectedBoardDate) {
                this._selectedBoardDate = todayStr;
            }

            // 이전 날짜(◀)는 언제든 탐색 가능, 다음 날짜(▶)는 오늘(todayStr)까지만 허용
            const canGoPrev = true;
            const canGoNext = (this._selectedBoardDate < todayStr);

            const dates = Object.keys(dateGroups).sort().reverse();

            // ✅ 수정 (비어 있을 때만 오늘 날짜로 초기화하고, 사용자가 화살표로 바꾼 날짜는 무조건 유지!)
            if (!this._selectedBoardDate) {
                this._selectedBoardDate = todayStr;
            }

            const curDateIdx = dates.indexOf(this._selectedBoardDate);
            const hasPrevDate = (curDateIdx !== -1 && curDateIdx < dates.length - 1);
            const hasNextDate = (curDateIdx > 0);

            // 4) 선택된 일자의 로그를 라인별(#1라인 ~ #5라인)로 분류
            const dayLogs = dateGroups[this._selectedBoardDate] || [];
            const lineMap = {};
            dayLogs.forEach(log => {
                const ln = log.line || '기타라인';
                if (!lineMap[ln]) lineMap[ln] = [];
                lineMap[ln].push(log);
            });

            const sortedLines = Object.keys(lineMap).sort();

            const linesHtml = sortedLines.length > 0
                ? sortedLines.map(ln => {
                    const cards = lineMap[ln].map(item => {
                        const min = Math.floor((item.duration_sec || 0) / 60);
                        const sec = (item.duration_sec || 0) % 60;
                        const dur = min > 0 ? `${min}분 ${sec}초` : `${sec}초`;
                        const timeOnly = (item.start_time || '').slice(11, 16);

                        return `
                            <div onclick="window.FlightLogUI.playLogFromBoard('${item.filename}')"
                                title="클릭 시 해당 라인으로 얼라인 후 3D 리플레이 재생"
                                style="background: rgba(15, 23, 42, 0.92); border: 1px solid #334155; border-radius: 5px; padding: 5px 7px; cursor: pointer; transition: 0.15s;"
                                onmouseover="this.style.borderColor='#38bdf8'; this.style.background='#1e293b';"
                                onmouseout="this.style.borderColor='#334155'; this.style.background='rgba(15,23,42,0.92)';">
                                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 2px;">
                                    <strong style="color: #f8fafc; font-size: 11.5px;">👤 ${item.student_name} <span style="color:#facc15; font-size:10.5px;">(${item.phone_last4})</span></strong>
                                    <span style="color: #34d399; font-size: 10px; font-weight: 800;">▶ 재생</span>
                                </div>
                                <div style="display: flex; justify-content: space-between; font-size: 10px; color: #94a3b8; font-family: Consolas, monospace;">
                                    <span>🕒 ${timeOnly}</span>
                                    <span style="color: #38bdf8;">⏱ ${dur}</span>
                                </div>
                            </div>
                        `;
                    }).join('');

                    return `
                        <div style="min-width: 128px; flex: 1; background: rgba(2, 6, 23, 0.72); border: 1px solid #1e293b; border-radius: 6px; padding: 6px; display: flex; flex-direction: column; gap: 4px;">
                            <div style="font-size: 11px; font-weight: 800; color: #38bdf8; border-bottom: 1px solid #1e293b; padding-bottom: 3px; display: flex; justify-content: space-between;">
                                <span>🛫 ${ln}</span>
                                <span style="color: #94a3b8; font-size: 10px;">${lineMap[ln].length}건</span>
                            </div>
                            ${cards}
                        </div>
                    `;
                }).join('')
                : `<div style="padding: 16px; text-align: center; color: #94a3b8; font-size: 11.5px; width: 100%;">
                    [${site.academy}] 교육장에 저장된 비행 기록이 없습니다.
                   </div>`;

            board.innerHTML = `
                <div style="background: #1e293b; padding: 6px 10px; border-bottom: 1px solid #334155; display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                    <span style="font-size: 12px; font-weight: 800; color: #facc15; white-space: nowrap;">
                        🏠 ${site.academy} · 일자별 / 라인별 비행기록
                    </span>

                    <!-- 일자별 양쪽 화살표 조회 컨트롤 -->
                    <div style="display: flex; align-items: center; gap: 6px;">
                        <button type="button" id="fl-btn-prev-date" title="하루 전 날짜 보기"
                            style="width: 26px !important; min-width: 26px !important; height: 24px !important; border-radius: 4px; border: 1px solid #38bdf8; background: #0f172a; color: #38bdf8; font-size: 12px; font-weight: bold; cursor: pointer; padding: 0; margin: 0; display: inline-flex; align-items: center; justify-content: center;">
                            ◀
                        </button>
                        <span id="fl-board-date-label" style="font-size: 11.5px; font-weight: 800; color: #f8fafc; min-width: 132px; text-align: center; background: #020617; border: 1px solid #334155; border-radius: 4px; padding: 3px 8px;">
                            📅 ${this._selectedBoardDate} (${dayLogs.length}건)
                        </span>
                        <button type="button" id="fl-btn-next-date" ${canGoNext ? '' : 'disabled'} title="다음 날짜 보기"
                            style="width: 26px !important; min-width: 26px !important; height: 24px !important; border-radius: 4px; border: 1px solid ${canGoNext ? '#38bdf8' : '#334155'}; background: ${canGoNext ? '#0f172a' : '#1e293b'}; color: ${canGoNext ? '#38bdf8' : '#475569'}; font-size: 12px; font-weight: bold; cursor: ${canGoNext ? 'pointer' : 'default'}; padding: 0; margin: 0; display: inline-flex; align-items: center; justify-content: center;">
                            ▶
                        </button>
                    </div>

                    <div style="display: flex; align-items: center; gap: 6px;">
                        <button type="button" id="fl-btn-refresh-board" title="DB 새로고침"
                            style="width: 24px !important; height: 24px !important; background: none; border: none; color: #38bdf8; font-size: 12px; cursor: pointer; padding: 0; margin: 0;">🔄</button>
                        <button type="button" id="fl-btn-close-board" title="현황창 닫기"
                            style="width: 24px !important; height: 24px !important; background: none; border: none; color: #94a3b8; font-size: 14px; font-weight: bold; cursor: pointer; padding: 0; margin: 0;">✕</button>
                    </div>
                </div>
                <div style="padding: 8px; display: flex; gap: 6px; overflow-x: auto; overflow-y: auto;">
                    ${linesHtml}
                </div>
            `;

            // ▼ DOM 삽입 직후 직접 클릭 이벤트 바인딩 (가장 확실한 동작 보장)
            const prevBtn = document.getElementById('fl-btn-prev-date');
            const nextBtn = document.getElementById('fl-btn-next-date');
            const refreshBtn = document.getElementById('fl-btn-refresh-board');
            const closeBtn = document.getElementById('fl-btn-close-board');

            if (prevBtn) {
                prevBtn.onclick = (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    this.changeDateByDays(-1);
                };
            }
            if (nextBtn) {
                nextBtn.onclick = (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    this.changeDateByDays(1);
                };
            }
            if (refreshBtn) {
                refreshBtn.onclick = (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    this.renderHomeLogBoard(true);
                };
            }
            if (closeBtn) {
                closeBtn.onclick = (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    this.hideHomeLogBoard();
                };
            }
        },

        /**
         * 캘린더 기준 일자 이동 (-1: 하루 전, +1: 하루 후)
         */
        changeDateByDays: function (deltaDays) {
            const now = new Date();
            const todayStr = now.getFullYear() + '-' +
                String(now.getMonth() + 1).padStart(2, '0') + '-' +
                String(now.getDate()).padStart(2, '0');

            const baseStr = this._selectedBoardDate || todayStr;
            const [y, m, d] = baseStr.split('-').map(Number);
            const dt = new Date(y, m - 1, d);
            dt.setDate(dt.getDate() + deltaDays);

            const nextStr = dt.getFullYear() + '-' +
                String(dt.getMonth() + 1).padStart(2, '0') + '-' +
                String(dt.getDate()).padStart(2, '0');

            if (nextStr > todayStr) return;

            this._selectedBoardDate = nextStr;
            this.renderHomeLogBoard(false);
        },

        hideHomeLogBoard: function () {
            const board = document.getElementById('fl-home-summary-board');
            if (board) board.style.display = 'none';
        },

        openManualFlightModal: function () {
            if (!this.isValidFlightLineSelected()) {
                this.showToast('⚠️ 홈카드 상태에서는 1종실기 수동비행을 시작할 수 없습니다. 먼저 라인(#1~#5)을 선택해 주세요.', 'warn');
                const lineSelect = document.getElementById('drone-line-select');
                if (lineSelect) lineSelect.focus();
                return;
            }

            window.UnifiedCourseModal.open({
                mode: 'MANUAL',
                onConfirm: (cfg) => {
                    this.startConfirmedManualFlight(cfg.baseAlt, cfg.triDir, cfg.useInspectAlt);
                }
            });
        },

                startConfirmedManualFlight: function (baseAlt = 4.0, triDir = 'CW', useInspectAlt = true) {
            const initAlt = this.setupInspectAltHook(useInspectAlt, baseAlt, triDir, false);

            // 1. 좌측 패널 수동비행 관련 체크박스 활성화 및 창 띄우기
            ['chk-exam-course-grid', 'chk-guide-gate-ring', 'chk-left-hud-view', 'chk-left-flight-status-bar', 'chk-left-virtual-gamepad'].forEach(chkId => {
                const chk = document.getElementById(chkId);
                if (chk) {
                    chk.checked = true;
                    chk.dispatchEvent(new Event('change'));
                }
            });

            const hudBox = document.getElementById('gcs_internal_hud_container');
            if (hudBox) hudBox.style.display = 'flex';
            if (typeof window.toggleGcsHudVisibility === 'function') window.toggleGcsHudVisibility(true);

            const pbBar = document.getElementById('gcs_class1_playback_bar');
            if (pbBar) pbBar.style.display = 'flex';
            if (typeof window.toggleClass1PlaybackBar === 'function') window.toggleClass1PlaybackBar(true);

            if (typeof window.toggleVirtualGamepadPanel === 'function') window.toggleVirtualGamepadPanel(true);

            // 2. 좌측 웨이포인트 사이드바 자동 접기
            const leftSidebar = document.getElementById('gcs_left_waypoint_sidebar');
            const isLeftOpen = leftSidebar && !leftSidebar.classList.contains('collapsed') && leftSidebar.offsetWidth > 60;
            if (isLeftOpen) {
                if (typeof window.gcsToggleLeftWaypointSidebar === 'function') {
                    window.gcsToggleLeftWaypointSidebar();
                } else {
                    leftSidebar.classList.add('collapsed');
                    leftSidebar.style.transform = 'translateX(-365px)';
                    const handle = document.getElementById('gcs_sidebar_drawer_handle');
                    if (handle) handle.textContent = '▶';
                }
            }

            // 3. 1종 실기 코스 40단계 초기화 및 3D 가이드라인·게이트링 즉시 출력
            if (typeof window.startExplicitClass1ManualMode === 'function') {
                window.startExplicitClass1ManualMode(initAlt, triDir);
            }

            // 4. 5Hz 궤적 캡처 및 녹화 타이머 시작
            this._manualCompletedPrompted = false;
            this.startManualSessionCapture(baseAlt, triDir);
            this.startPlaybackBarRecTimer(false);

            const altDesc = useInspectAlt ? `기체점검 4.0m → 호버링 ${Number(baseAlt).toFixed(1)}m` : `기준고도 ${Number(baseAlt).toFixed(1)}m`;
            this.showToast(`🎮 1종 실기 수동비행 시작 (${altDesc} / ${triDir === 'CW' ? '3시콘' : '9시콘'})`, 'ok');
        },

        playLogFromBoard: async function (filename) {
            if (!filename) return;
            const selectEl = document.getElementById('fl-db-log-select');
            if (selectEl) {
                // 드롭다운에 해당 옵션이 없으면 동적으로 추가해 동기화
                let hasOpt = Array.from(selectEl.options).some(o => o.value === filename);
                if (!hasOpt) {
                    const opt = document.createElement('option');
                    opt.value = filename;
                    opt.textContent = filename;
                    selectEl.appendChild(opt);
                }
                selectEl.value = filename;
            }
            this.hideHomeLogBoard();
            await this.startReplay(filename);
        }


    };

    // =========================================================================
    // [누락 방지] DB 목록 조회 · 리플레이 시작/중지 · 다운로드 메서드 안전 등록
    // =========================================================================
    Object.assign(window.FlightLogUI, {
        refreshLogList: async function (filterByCurrentSite = false) {
            const selectEl = document.getElementById('fl-db-log-select');
            if (!selectEl) return;

            const kw = (document.getElementById('fl-prefix-input')?.value || '').trim();
            const site = this.getSelectedSiteInfo ? this.getSelectedSiteInfo() : { academy: '', line: '' };
            const params = new URLSearchParams();

            if (filterByCurrentSite && site.academy) {
                params.set('academy', site.academy);
                if (site.line && !site.line.includes('홈카드')) params.set('line', site.line);
            }
            if (kw) {
                const searchWord = kw.split(/[_\s-]+/)[0];
                params.set('keyword', searchWord);
            }

            try {
                const res = await fetch(`/api/logs/list?${params.toString()}`, { cache: 'no-store' });
                const data = await res.json();
                this.logsCache = data.logs || [];

                selectEl.innerHTML = '';
                if (this.logsCache.length === 0) {
                    selectEl.innerHTML = '<option value="">저장된 비행 로그가 없습니다</option>';
                    return;
                }

                this.logsCache.forEach(item => {
                    const opt = document.createElement('option');
                    opt.value = item.filename;
                    const min = Math.floor((item.duration_sec || 0) / 60);
                    const sec = (item.duration_sec || 0) % 60;
                    const durText = min > 0 ? `${min}분 ${sec}초` : `${sec}초`;
                    const dateShort = (item.start_time || '').slice(5, 16);
                    opt.textContent = `[${item.academy} ${item.line}] ${item.student_name}(${item.phone_last4}) · ${durText} (${dateShort})`;
                    selectEl.appendChild(opt);
                });
            } catch (err) {
                console.error('DB 로그 목록 조회 오류:', err);
                selectEl.innerHTML = '<option value="">로그 목록 조회 실패</option>';
            }
        },

        startReplay: async function (targetFilename = '') {
            const selectEl = document.getElementById('fl-db-log-select');
            const filename = (targetFilename || (selectEl ? selectEl.value : '') || '').trim();
            if (!filename) {
                this.showToast('⚠️ 리플레이할 비행 로그를 먼저 선택해 주세요.', 'warn');
                return;
            }

            if (this._replayLoopTimer) {
                clearInterval(this._replayLoopTimer);
                this._replayLoopTimer = null;
            }

            if (typeof window.stopClass1SimPlayback === 'function') {
                window.stopClass1SimPlayback();
            }
            if (window._gcsManualPoseRef) window._gcsManualPoseRef.active = false;

            const speed = parseFloat(document.getElementById('fl-speed-select')?.value || '1') || 1;
            window._gcsManualSpeedMultiplier = speed;

            const meta = (this.logsCache || []).find(x => x.filename === filename)
                      || (this._boardLogs || []).find(x => x.filename === filename);

            // 1. JSON 데이터 먼저 로드 (시설배치도와 드론을 동시에 띄우기 위함)
            let logJson = null;
            try {
                const res = await fetch(`/api/logs/replay/start?filename=${encodeURIComponent(filename)}&speed=${speed}`, { method: 'POST' });
                if (res.ok) logJson = await res.json();
            } catch (_) {}

            if (!logJson || !logJson.frames || logJson.frames.length === 0) {
                try {
                    const fRes = await fetch(`/api/logs/download/${encodeURIComponent(filename)}`, { cache: 'no-store' });
                    if (fRes.ok) logJson = await fRes.json();
                } catch (_) {}
            }

            const rawFrames = Array.isArray(logJson) ? logJson : (logJson?.frames || []);
            const validFrames = rawFrames.filter(f => {
                const d = f.data || f;
                return Number(d.lat) !== 0 && Number(d.lon) !== 0;
            });

            if (validFrames.length === 0) {
                this.showToast('❌ 로그 파일에 유효한 비행 좌표(frames)가 없습니다.', 'error');
                return;
            }

            // 2. 앞부분 무의미한 지상 대기 구간(이륙 전 정지 프레임) 자동 트리밍 → 클릭 즉시 시동·이륙 시작
            const baseAlt0 = Number((validFrames[0].data || validFrames[0]).alt || 0);
            const baseLat0 = Number((validFrames[0].data || validFrames[0]).lat || 0);
            const baseLon0 = Number((validFrames[0].data || validFrames[0]).lon || 0);

            let firstActionIdx = validFrames.findIndex(f => {
                const d = f.data || f;
                const altDiff = Math.abs(Number(d.alt || 0) - baseAlt0);
                const posDiff = Math.abs(Number(d.lat || 0) - baseLat0) + Math.abs(Number(d.lon || 0) - baseLon0);
                return Boolean(d.armed) || altDiff > 0.12 || posDiff > 0.000003;
            });

            // 실제 동작 시작 1초(5프레임) 전부터 잘라서 불필요한 20초 대기 제거
            const startSliceIdx = firstActionIdx > 5 ? (firstActionIdx - 5) : 0;
            const frames = validFrames.slice(startSliceIdx);

            // 3. 시설배치도 얼라인 + 드론 첫 프레임 즉시 동시 배치
            this._liveAlignedOnce = true;
            this.isReplaying = true;
            this._replayFrames = frames;
            this._replayIdx = 0;
            this._replayMeta = meta || { student_name: filename, phone_last4: '' };
            this._replayLastArmedState = null;

            const firstPayload = frames[0].data ? frames[0].data : frames[0];
            this.onLiveTelemetryReceived(frames[0].type || 'GPS', firstPayload);

            if (meta && typeof this.alignFacilityLayout === 'function') {
                await this.alignFacilityLayout(meta.academy, meta.line, meta);
            }

            // 4. sim-manager.js의 기존 1종 실기 3D 가이드라인 생성 함수를 직접 호출해 단계별 링/선 렌더링
            const baseAlt = Number(logJson?.base_alt || 4.0);
            const triDir = logJson?.tri_dir || 'CW';
            window.gcsManualFlightCourse = { active: true, baseAlt, triDir };

            if (typeof window.startExplicitClass1ManualMode === 'function') {
                window.startExplicitClass1ManualMode(baseAlt, triDir);
            }

            ['chk-exam-course-grid', 'chk-guide-gate-ring', 'chk-left-hud-view'].forEach(id => {
                const el = document.getElementById(id);
                if (el) {
                    el.checked = true;
                    el.dispatchEvent(new Event('change'));
                }
            });

            // 시설배치도 얼라인 직후 드론 위치를 다시 한 번 확정해 함께 표시
            this.onLiveTelemetryReceived(frames[0].type || 'GPS', firstPayload);

            const pbBar = document.getElementById('gcs_class1_playback_bar');
            if (pbBar) pbBar.style.display = 'flex';
            window.ensureUnified40SegmentsUI();

            // 5. 하단 1~9단계 버튼 & 40칸 세그먼트 바 점프 동기화
            const jumpReplayToStep40 = (targetStep40) => {
                if (!this.isReplaying || !Array.isArray(this._replayFrames) || this._replayFrames.length === 0) return;
                const clampedStep = Math.max(1, Math.min(40, targetStep40));

                let foundIdx = this._replayFrames.findIndex(f => Number((f.data || f).step_idx) >= clampedStep);
                if (foundIdx < 0) {
                    foundIdx = Math.min(
                        this._replayFrames.length - 1,
                        Math.floor(((clampedStep - 1) / 40) * this._replayFrames.length)
                    );
                }

                this._replayIdx = foundIdx;
                const targetFrame = this._replayFrames[foundIdx];
                if (targetFrame) {
                    const payload = targetFrame.data ? targetFrame.data : targetFrame;
                    this.onLiveTelemetryReceived(targetFrame.type || 'GPS', payload);
                    if (typeof window.renderReplayStep3DGuide === 'function') {
                        window.renderReplayStep3DGuide(clampedStep);
                    }
                    const tSec = Number(targetFrame.t || (foundIdx * 0.2)).toFixed(1);
                    window.syncManualModeToPlaybackBar(clampedStep, `[리플레이] ${this._replayMeta.student_name || filename} · ${tSec}초`);
                }
            };

            document.querySelectorAll('#gcs_class1_playback_bar button[data-stage-num]').forEach(btn => {
                const stNum = parseInt(btn.dataset.stageNum, 10);
                const spec = window.GCS_40_STAGE_SPECS[stNum - 1];
                btn.onclick = (e) => {
                    if (!this.isReplaying) return;
                    e.preventDefault();
                    e.stopPropagation();
                    jumpReplayToStep40(spec ? spec.start : 1);
                };
            });

            document.querySelectorAll('#c1-pb-segments .c1-seg').forEach(segEl => {
                segEl.onclick = (e) => {
                    if (!this.isReplaying) return;
                    e.preventDefault();
                    e.stopPropagation();
                    jumpReplayToStep40(parseInt(segEl.dataset.step, 10) || 1);
                };
            });

            const stopBtn = document.getElementById('c1-pb-stop-btn');
            if (stopBtn) {
                stopBtn.onclick = (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    this.stopReplay();
                };
            }

            // 6. 5Hz(200ms) 시간순 프레임 재생
            this._replayLoopTimer = setInterval(() => {
                if (!this.isReplaying) {
                    clearInterval(this._replayLoopTimer);
                    this._replayLoopTimer = null;
                    return;
                }

                const curSpeed = Number(window._gcsManualSpeedMultiplier) || speed || 1;
                const step = Math.max(1, Math.round(curSpeed));
                const frame = this._replayFrames[this._replayIdx];

                if (frame) {
                    const payload = frame.data ? frame.data : frame;
                    this.onLiveTelemetryReceived(frame.type || 'GPS', payload);

                    const step40 = Number(payload.step_idx) || Math.max(1, Math.min(40, Math.ceil(((this._replayIdx + 1) / this._replayFrames.length) * 40)));
                    
                    // ▼ 바로 이 위치에 추가하세요!
                    if (typeof window.renderReplayStep3DGuide === 'function') {
                        window.renderReplayStep3DGuide(step40);
                    }

                    const tSec = Number(frame.t || (this._replayIdx * 0.2)).toFixed(1);
                    window.syncManualModeToPlaybackBar(step40, `[리플레이 ${curSpeed}x] ${this._replayMeta.student_name || filename} · ${tSec}초`);
                }

                this._replayIdx += step;
                if (this._replayIdx >= this._replayFrames.length) {
                    this.stopReplay();
                    this.showToast('✅ 비행 로그 리플레이 재생이 완료되었습니다.', 'ok');
                }
            }, 200);
        },

        stopReplay: async function () {
            this.isReplaying = false;
            if (this._replayLoopTimer) {
                clearInterval(this._replayLoopTimer);
                this._replayLoopTimer = null;
            }
            try {
                await fetch('/api/logs/replay/stop', { method: 'POST' });
            } catch (_) { }

            if (typeof window.setGamepadLiveLinkArmed === 'function') {
                window.setGamepadLiveLinkArmed(false);
            }
            if (window._gcsManualPoseRef) window._gcsManualPoseRef.active = false;
            this.showToast('⏹ 비행 로그 리플레이가 중지되었습니다.', 'warn');
        },

        askStopRecord: function () {
            if (!this.isRecording && !this._manualCaptureActive) return;
            const modal = document.getElementById('fl-stop-confirm-modal');
            if (!modal) return;

            const site = this.getSelectedSiteInfo();
            const academyEl = document.getElementById('fl-stop-academy');
            const lineEl = document.getElementById('fl-stop-line');
            const studentEl = document.getElementById('fl-stop-student');
            const phoneEl = document.getElementById('fl-stop-phone');
            const fileEl = document.getElementById('fl-stop-filename');

            if (academyEl) academyEl.value = site.academy || '';
            if (lineEl) lineEl.value = site.line || '';
            if (studentEl) studentEl.value = '';
            if (phoneEl) phoneEl.value = '';

            // 체크박스·버튼 초기화
            const abortChk = document.getElementById('fl-chk-enable-abort');
            const abortBtn = document.getElementById('fl-btn-abort-cancel');
            if (abortChk) abortChk.checked = false;
            if (abortBtn) abortBtn.style.display = 'none';

            if (fileEl) {
                if (this._currentFilename) {
                    fileEl.value = this._currentFilename;
                } else {
                    const now = new Date();
                    const stamp = now.getFullYear().toString() +
                        String(now.getMonth() + 1).padStart(2, '0') +
                        String(now.getDate()).padStart(2, '0') + '_' +
                        String(now.getHours()).padStart(2, '0') +
                        String(now.getMinutes()).padStart(2, '0') +
                        String(now.getSeconds()).padStart(2, '0');
                    fileEl.value = `flight_${stamp}.json`;
                }
            }

            modal.style.display = 'flex';
            if (studentEl) studentEl.focus();
        },

        toggleAbortButtonByCheckbox: function (chkEl) {
            const abortBtn = document.getElementById('fl-btn-abort-cancel');
            if (!chkEl) return;

            if (chkEl.checked) {
                const ok = window.confirm('⚠️ 정말로 삭제하시겠습니까?\n체크 후 [비행중지 (녹화취소)]를 누르면 현재까지의 비행기록이 모두 사라집니다.');
                if (!ok) {
                    chkEl.checked = false;
                    if (abortBtn) abortBtn.style.display = 'none';
                    return;
                }
                if (abortBtn) abortBtn.style.display = 'inline-block';
            } else {
                if (abortBtn) abortBtn.style.display = 'none';
            }
        },


        cancelStopRecord: function () {
            const modal = document.getElementById('fl-stop-confirm-modal');
            if (modal) modal.style.display = 'none';

            //체크박스·버튼 초기화
            const abortChk = document.getElementById('fl-chk-enable-abort');
            const abortBtn = document.getElementById('fl-btn-abort-cancel');
            if (abortChk) abortChk.checked = false;
            if (abortBtn) abortBtn.style.display = 'none';

        },

        confirmStopRecord: async function () {
            const studentName = (document.getElementById('fl-stop-student')?.value || '').trim();
            const phoneLast4 = (document.getElementById('fl-stop-phone')?.value || '').trim();
            const rawFile = (document.getElementById('fl-stop-filename')?.value || '').trim();

            if (!studentName) {
                this.showToast('⚠️ 교육생 이름을 입력해 주세요.', 'warn');
                document.getElementById('fl-stop-student')?.focus();
                return;
            }
            if (!phoneLast4) {
                this.showToast('⚠️ 전화번호 뒷자리(4자리)를 입력해 주세요.', 'warn');
                document.getElementById('fl-stop-phone')?.focus();
                return;
            }

            const jsonFilename = rawFile
                ? (rawFile.replace(/\.(jsonl|json)$/i, '') + '.json')
                : '';

            const isLiveLinkMode = Boolean(this.isRecording);
            const saveMeta = {
                academy: (document.getElementById('fl-stop-academy')?.value || '').trim(),
                line: (document.getElementById('fl-stop-line')?.value || '').trim(),
                student_name: studentName,
                phone_last4: phoneLast4,
                filename: jsonFilename,
                is_live_link: isLiveLinkMode
            };

            this.cancelStopRecord();
            await this.stopRecordAndSaveDb(saveMeta);
        },

        stopRecordAndSaveDb: async function (saveMeta = {}) {
            this.stopPlaybackBarRecTimer();
            this._liveAirborneArmed = false;

            if (typeof window.setGamepadLiveLinkArmed === 'function') {
                window.setGamepadLiveLinkArmed(false);
            }

            // 5Hz 시뮬레이터 궤적 캡처 정지 및 프레임 회수
            this._manualCaptureActive = false;
            if (this._manualTimer) {
                clearInterval(this._manualTimer);
                this._manualTimer = null;
            }

            const durationSec = Math.max(1, Math.round((performance.now() - (this._manualStartMs || performance.now())) / 1000));
            const labelText = (document.getElementById('c1-pb-label')?.textContent || '');
            const scoreMatch = labelText.match(/점수\s*(\d+)점/);
            const finalScore = scoreMatch ? Number(scoreMatch[1]) : 100;
            const site = (this._manualMeta && this._manualMeta.site) || this.getSelectedSiteInfo();

            const now = new Date();
            const stamp = now.getFullYear().toString() +
                String(now.getMonth() + 1).padStart(2, '0') +
                String(now.getDate()).padStart(2, '0') + '_' +
                String(now.getHours()).padStart(2, '0') +
                String(now.getMinutes()).padStart(2, '0') +
                String(now.getSeconds()).padStart(2, '0');

            const isLiveLink = Boolean(saveMeta.is_live_link || this.isRecording);
            const logId = this._currentLogId || `${isLiveLink ? 'LOG' : 'SIM'}_${stamp}`;
            const filename = saveMeta.filename || this._currentFilename || `${isLiveLink ? 'flight' : 'sim_manual'}_${stamp}.json`;
            const displayStudent = isLiveLink
                ? saveMeta.student_name
                : `${saveMeta.student_name}[시뮬${finalScore}점]`;

            this.isRecording = false;
            this._currentLogId = '';
            this._currentFilename = '';

            const btn = document.getElementById('btn-fl-record');
            if (btn) {
                btn.innerHTML = '📡 연동비행 시작';
                btn.style.background = '#1e293b';
                btn.style.borderColor = '#ef4444';
                btn.style.color = '#fca5a5';
            }

            try {
                const saveRes = await fetch('/api/logs/record/save-sim', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        log_id: logId,
                        filename: filename,
                        academy: saveMeta.academy || site.academy,
                        line: saveMeta.line || site.line,
                        student_name: displayStudent,
                        phone_last4: saveMeta.phone_last4,
                        duration_sec: durationSec,
                        frames: this._manualFrames || []
                    })
                });
                this._manualFrames = [];

                if (saveRes.ok) {
                    this.showToast(`✅ JSON 저장 완료: ${saveMeta.student_name}(${saveMeta.phone_last4}) · ${durationSec}초`, 'ok');
                    this._lastBoardAcademy = '';
                    await this.refreshLogList(false);
                    await this.renderHomeLogBoard(true);
                }
            } catch (err) {
                console.error('JSON 로그 저장 오류:', err);
                this.showToast('저장 중 서버 통신 오류가 발생했습니다.', 'error');
            }
        },

        cancelStopRecord: function () {
            const modal = document.getElementById('fl-stop-confirm-modal');
            if (modal) modal.style.display = 'none';
        },


        // ▼▼▼ [여기에 추가] 비행중지 (녹화취소) — DB 저장 없이 즉시 비행 중지 및 녹화 폐기 ▼▼▼
        abortAndCancelRecord: async function () {
            this.cancelStopRecord();
            this.stopPlaybackBarRecTimer();

            // 1) 수동비행 캡처 중이었을 경우: 타이머 및 프레임 폐기 (저장 모달 열지 않음)
            if (this._manualCaptureActive) {
                this._manualCaptureActive = false;
                if (this._manualTimer) {
                    clearInterval(this._manualTimer);
                    this._manualTimer = null;
                }
                this._manualFrames = [];
                // this._pendingManualSaveData = null;
            }

            // 2) 실전 FC 연동비행 녹화 중이었을 경우: 상태 초기화 및 녹화 버튼 복원
            if (this.isRecording) {
                this.isRecording = false;
                this._liveAirborneArmed = false;
                const btn = document.getElementById('btn-fl-record');
                if (btn) {
                    btn.innerHTML = '🔴 비행 로그 녹화 시작';
                    btn.style.background = '#1e293b';
                    btn.style.borderColor = '#ef4444';
                    btn.style.color = '#fca5a5';
                }
                try {
                    await fetch('/api/logs/record/cancel', { method: 'POST' });
                } catch (_) { }
            }

            // 3) 진행 중인 자율비행 · 수동조종 · 3D 가이드/시동 상태 즉시 중지
            if (window._isClass1AutoFlightActive && typeof window.stopClass1AutonomousFlight === 'function') {
                window.stopClass1AutonomousFlight(false);
            }
            if (typeof window.setGamepadLiveLinkArmed === 'function') {
                window.setGamepadLiveLinkArmed(false);
            }
            if (window._gcsManualPoseRef) {
                window._gcsManualPoseRef.active = false;
            }
            if (typeof window.clearGcsSimulationResiduals === 'function') {
                window.clearGcsSimulationResiduals();
            }

            this.showToast('⏹ 비행이 중지되었으며, 녹화 데이터는 저장하지 않고 취소되었습니다.', 'warn');
        },


        downloadSelected: function () {
            const selectEl = document.getElementById('fl-db-log-select');
            const filename = selectEl ? selectEl.value : '';
            if (!filename) {
                if (this.showToast) this.showToast('⚠️ 다운로드할 비행 로그를 먼저 선택해 주세요.', 'warn');
                else alert('다운로드할 비행 로그를 먼저 선택해 주세요.');
                return;
            }
            window.location.href = `/api/logs/download/${encodeURIComponent(filename)}`;
        },

        // 1. 수동비행 시작 시 백그라운드 5Hz 궤적·점수 기록 시작
        startManualSessionCapture: function (baseAlt, triDir) {
            this._manualCaptureActive = true;
            this._manualStartMs = performance.now();
            this._manualFrames = [];
            this._manualMeta = {
                baseAlt: baseAlt || 4.0,
                triDir: triDir || 'CW',
                site: this.getSelectedSiteInfo()
            };

            if (this._manualTimer) clearInterval(this._manualTimer);
            let lastLat = null, lastLon = null, lastAlt = null, lastHdg = null;

            this._manualTimer = setInterval(() => {
                if (!this._manualCaptureActive) return;

                let lat = 0, lon = 0, alt = 0, hdgDeg = 0;

                // [1순위] gamepad.js가 실시간 갱신하는 수동조종 실제 좌표(_gcsManualPoseRef) 최우선 추출
                if (window._gcsManualPoseRef && window._gcsManualPoseRef.lat && window._gcsManualPoseRef.lon) {
                    lat = Number(window._gcsManualPoseRef.lat);
                    lon = Number(window._gcsManualPoseRef.lon);
                    alt = Number(window._gcsManualPoseRef.alt || 0);
                    hdgDeg = ((Number(window._gcsManualPoseRef.heading || 0) * 180 / Math.PI) % 360 + 360) % 360;
                } else if (typeof ws3d !== 'undefined' && ws3d?.viewer && window.gcsSimulatedDroneEntity) {
                    // [2순위] 자율비행/기타 3D 엔티티 좌표 폴백
                    const pos = window.gcsSimulatedDroneEntity.position?.getValue(ws3d.viewer.clock.currentTime);
                    if (typeof Cesium !== 'undefined' && Cesium.defined(pos)) {
                        const c = Cesium.Cartographic.fromCartesian(pos);
                        lat = Cesium.Math.toDegrees(c.latitude);
                        lon = Cesium.Math.toDegrees(c.longitude);
                        alt = c.height;
                        hdgDeg = ((window.gcsSmoothCameraHeading || 0) * 180 / Math.PI + 360) % 360;
                    }
                }

                if (!lat || !lon) return;

                const elapsedSec = (performance.now() - this._manualStartMs) / 1000.0;
                const isSame = (lastLat !== null) &&
                    Math.abs(lat - lastLat) < 0.0000003 &&
                    Math.abs(lon - lastLon) < 0.0000003 &&
                    Math.abs(alt - lastAlt) < 0.03 &&
                    Math.abs(hdgDeg - lastHdg) < 0.5;

                // 정지 중일 때도 0.4초마다 키프레임을 남겨 타임라인 길이를 정확히 유지
                if (isSame && this._manualFrames.length > 0) {
                    const lastT = this._manualFrames[this._manualFrames.length - 1].t;
                    if (elapsedSec - lastT < 0.4) return;
                }

                const groundH = (typeof ws3d !== 'undefined' && ws3d?.viewer?.scene?.globe && typeof Cesium !== 'undefined')
                    ? (ws3d.viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(lon, lat)) || 0)
                    : 0;

                this._manualFrames.push({
                    t: Number(elapsedSec.toFixed(2)),
                    type: 'GPS',
                    data: {
                        lat: Number(lat.toFixed(7)),
                        lon: Number(lon.toFixed(7)),
                        alt: Number(alt.toFixed(2)),
                        rel_alt: Number(Math.max(0, alt - groundH).toFixed(2)),
                        heading: Number(hdgDeg.toFixed(1)),
                        armed: Boolean(window._gcsManualArmedState || window._gcsLiveLinkAutoArmed),
                        step_idx: getCurrentPlaybackStep40() // 40단계 세그먼트 번호 함께 기록
                    }
                });

                lastLat = lat; lastLon = lon; lastAlt = alt; lastHdg = hdgDeg;

                // 40단계 최종 완주 시에만 통합 종료·저장 모달(#fl-stop-confirm-modal) 자동 호출
                const stepText = (document.getElementById('c1-pb-step-num')?.textContent || '').trim();
                if (stepText === '40 / 40' && !this._manualCompletedPrompted) {
                    this._manualCompletedPrompted = true;
                    setTimeout(() => this.askStopRecord(), 1200);
                }
            }, 200);
        },

        // [수정] 중간 착륙(7·8단계)에서는 저장 모달을 띄우지 않고, 40단계 완주 또는 수동 중지 클릭 시에만 통합 저장 모달 오픈
        finishManualSessionAndPromptSave: function (isForceOpen = false) {
            if (!this._manualCaptureActive && !this.isRecording) return;

            const stepText = (document.getElementById('c1-pb-step-num')?.textContent || '1 / 40').trim();
            const isAllStepsCompleted = (stepText === '40 / 40');

            // 코스가 아직 남아 있고(40/40 미만), 사용자가 녹화 써클을 직접 누른 것도 아니면 무시
            if (!isForceOpen && !isAllStepsCompleted) {
                return;
            }

            // 개편된 통합 저장 모달(#fl-stop-confirm-modal) 호출
            this.askStopRecord();
        },

        // closeManualSaveModal: function () {
        //     const modal = document.getElementById('fl-manual-save-modal');
        //     if (modal) modal.style.display = 'none';
        //     this._pendingManualSaveData = null;
        // },

        // // 3. [DB 및 홈화면에 저장] 클릭 시 서버 저장 후 홈화면 대시보드 즉시 갱신
        // confirmSaveManualFlight: async function () {
        //     const d = this._pendingManualSaveData;
        //     if (!d) return;

        //     const studentName = (document.getElementById('fl-ms-student')?.value || '').trim();
        //     const phoneLast4 = (document.getElementById('fl-ms-phone')?.value || '').trim();

        //     if (!studentName) {
        //         this.showToast('⚠️ 교육생 이름을 입력해 주세요.', 'warn');
        //         document.getElementById('fl-ms-student')?.focus();
        //         return;
        //     }
        //     if (!phoneLast4) {
        //         this.showToast('⚠️ 전화번호 뒷자리(4자리)를 입력해 주세요.', 'warn');
        //         document.getElementById('fl-ms-phone')?.focus();
        //         return;
        //     }

        //     const now = new Date();
        //     const stamp = now.getFullYear().toString() +
        //         String(now.getMonth() + 1).padStart(2, '0') +
        //         String(now.getDate()).padStart(2, '0') + '_' +
        //         String(now.getHours()).padStart(2, '0') +
        //         String(now.getMinutes()).padStart(2, '0') +
        //         String(now.getSeconds()).padStart(2, '0');
        //     const logId = `SIM_${stamp}`;
        //     const filename = `sim_manual_${stamp}.json`;

        //     try {
        //         // 시뮬레이터 궤적 .json 파일 및 DB 메타데이터 단일 호출로 저장 (.jsonl 중복 생성 방지)
        //         // 2) 시뮬레이터 궤적 .json 파일 및 비행시간 DB 완료 저장
        //         const saveRes = await fetch('/api/logs/record/save-sim', {
        //             method: 'POST',
        //             headers: { 'Content-Type': 'application/json' },
        //             body: JSON.stringify({
        //                 log_id: logId,
        //                 filename: filename,
        //                 academy: d.site.academy,
        //                 line: d.site.line,
        //                 student_name: `${studentName}[시뮬${d.finalScore}점]`,
        //                 phone_last4: phoneLast4,
        //                 flight_mode: 'SIM_MANUAL',
        //                 final_score: d.finalScore,
        //                 duration_sec: d.durationSec,
        //                 frames: d.frames
        //             })
        //         });

        //         this.closeManualSaveModal();
        //         if (saveRes.ok) {
        //             this.showToast(`💾 수동비행 결과(${d.finalScore}점)가 DB 및 홈화면에 저장되었습니다.`, 'ok');
        //             // 홈화면 일자별/라인별 대시보드 캐시 초기화 및 즉시 갱신
        //             this._lastBoardAcademy = '';
        //             await this.refreshLogList(false);
        //             await this.renderHomeLogBoard(true);
        //         }
        //     } catch (err) {
        //         console.error('수동비행 저장 오류:', err);
        //         this.showToast('저장 중 서버 통신 오류가 발생했습니다.', 'error');
        //     }
        // }

    });

    // =========================================================================
    // 초기화 및 교육장(난곡비행장 <-> 새동드론) 복귀 · 홈카드 상태 자동 감시
    // =========================================================================
    window.addEventListener('DOMContentLoaded', () => {
        // ▼▼▼ [여기] 기존 window.FlightLogUI.refreshLogList(false); 대신 붙여넣으세요 ▼▼▼
        window.addEventListener('beforeunload', () => {
            if (window.FlightLogUI && (window.FlightLogUI.isRecording || window.FlightLogUI._manualCaptureActive)) {
                if (navigator.sendBeacon) {
                    navigator.sendBeacon('/api/logs/record/cancel', '');
                }
            }
        });

        fetch('/api/logs/record/cancel', { method: 'POST', keepalive: true })
            .catch(() => {})
            .finally(() => {
                if (window.FlightLogUI) {
                    window.FlightLogUI.refreshLogList(false);
                    window.FlightLogUI.renderHomeLogBoard(true);
                }
            });
        // ▲▲▲ 여기까지 ▲▲▲

        const prefixInput = document.getElementById('fl-prefix-input');
        if (prefixInput) {
            let searchDebounce = null;
            prefixInput.addEventListener('input', () => {
                clearTimeout(searchDebounce);
                searchDebounce = setTimeout(() => {
                    window.FlightLogUI.refreshLogList(false);
                }, 300);
            });
        }

        const stopBtn = document.getElementById('c1-pb-stop-btn');
        if (stopBtn) {
            stopBtn.addEventListener('click', () => {
                if (window.FlightLogUI && window.FlightLogUI._manualCaptureActive) {
                    window.FlightLogUI.finishManualSessionAndPromptSave(false);
                }
            });
        }

        const academySelect = document.querySelector('#gcs-left-common-header select:not(#drone-line-select)');
        const lineSelect = document.getElementById('drone-line-select');

        if (academySelect) {
            academySelect.addEventListener('change', () => {
                window.FlightLogUI._lastBoardAcademy = '';
                setTimeout(() => window.FlightLogUI.renderHomeLogBoard(true), 250);
            });
        }
        if (lineSelect) {
            lineSelect.addEventListener('change', () => {
                setTimeout(() => window.FlightLogUI.renderHomeLogBoard(false), 150);
            });
        }

        if (typeof window.renderWaypointListUI === 'function') {
            const origRenderWp = window.renderWaypointListUI;
            window.renderWaypointListUI = function (...args) {
                const res = origRenderWp.apply(this, args);
                setTimeout(() => window.FlightLogUI.renderHomeLogBoard(false), 150);
                return res;
            };
        }

        // 다른 비행장 이동 후 복귀 시에도 홈카드가 보이면 자동으로 테이블 유지/복구
        let lastObservedState = '';
        setInterval(() => {
            const acSel = document.querySelector('#gcs-left-common-header select:not(#drone-line-select)');
            const lnSel = document.getElementById('drone-line-select');
            const curAc = acSel ? acSel.value : '';
            const curLn = lnSel ? lnSel.value : '';
            const stateSig = `${curAc}__${curLn}`;

            // 하단 감시 루프 내부 (교육장이 바뀔 때만 날짜를 오늘로 초기화)
            if (stateSig !== lastObservedState) {
                lastObservedState = stateSig;
                window.FlightLogUI._lastBoardAcademy = '';
                window.FlightLogUI._selectedBoardDate = ''; // 교육장/라인 전환 시에만 오늘 날짜로 초기화
                window.FlightLogUI.renderHomeLogBoard(true);
            }
        }, 500);

        setTimeout(() => window.FlightLogUI.renderHomeLogBoard(true), 700);
    });
})();

// =========================================================================
// 1종 실기 수동비행 코스 설정 모달 & 실행 제어
// =========================================================================
window._c1ManualFlyConfig = {
    baseAlt: 4.0,
    triDir: 'CW' // 'CW' = 3시콘(우측 시작), 'CCW' = 9시콘(좌측 시작)
};

// =========================================================================
// 1종 실기 수동비행 코스 설정 모달 & 실행 제어 (통합 모달 연동)
// =========================================================================
window.openClass1ManualFlyModal = function () {
    if (window.FlightLogUI && typeof window.FlightLogUI.isValidFlightLineSelected === 'function') {
        if (!window.FlightLogUI.isValidFlightLineSelected()) {
            window.FlightLogUI.showToast('⚠️ 먼저 상단 [라인] 선택 박스에서 비행할 라인(#1~#5)을 선택해 주세요.', 'warn');
            return;
        }
    }

    if (window.UnifiedCourseModal) {
        window.UnifiedCourseModal.open({
            mode: 'MANUAL',
            onConfirm: (cfg) => {
                if (window.FlightLogUI && typeof window.FlightLogUI.startConfirmedManualFlight === 'function') {
                    window.FlightLogUI.startConfirmedManualFlight(cfg.baseAlt, cfg.triDir, cfg.useInspectAlt);
                }
            }
        });
    }
};

window.closeClass1ManualFlyModal = function () {
    if (window.UnifiedCourseModal) window.UnifiedCourseModal.close();
};

window.adjustManualBaseAlt = function (delta) {
    let next = Math.round((window._c1ManualFlyConfig.baseAlt + delta) * 10) / 10;
    next = Math.max(3.0, Math.min(5.0, next));
    window._c1ManualFlyConfig.baseAlt = next;

    const input = document.getElementById('c1-manual-base-alt');
    if (input) input.value = next.toFixed(1);
};

window.selectManualTriDir = function (dir) {
    window._c1ManualFlyConfig.triDir = dir;
    const cwCard = document.getElementById('c1-manual-dir-cw');
    const ccwCard = document.getElementById('c1-manual-dir-ccw');

    if (cwCard) {
        cwCard.style.border = (dir === 'CW') ? '2px solid #38bdf8' : '1.5px solid #334155';
    }
    if (ccwCard) {
        ccwCard.style.border = (dir === 'CCW') ? '2px solid #34d399' : '1.5px solid #334155';
    }
};

window.startClass1ManualFlight = function () {
    const cfg = window._c1ManualFlyConfig;
    window.closeClass1ManualFlyModal();

    // 1. 선택한 기준고도와 삼각비행 방향 저장
    window.gcsManualFlightCourse = {
        active: true,
        baseAlt: cfg.baseAlt,
        triDir: cfg.triDir
    };

    // 2. 시험장 규격표시 및 게이트링 가이드 자동 켜기
    ['chk-exam-course-grid', 'chk-guide-gate-ring'].forEach(id => {
        const el = document.getElementById(id);
        if (el && !el.checked) {
            el.checked = true;
            el.dispatchEvent(new Event('change'));
        }
    });

    // 3. HUD 창 · 비행 상황바 · 가상조종기 3개 창 동시 활성화
    ['chk-left-hud-view', 'chk-left-flight-status-bar', 'chk-left-virtual-gamepad'].forEach(chkId => {
        const chk = document.getElementById(chkId);
        if (chk) {
            chk.checked = true;
            chk.dispatchEvent(new Event('change'));
        }
    });

    const hudBox = document.getElementById('gcs_internal_hud_container');
    if (hudBox) hudBox.style.display = 'flex';
    if (typeof window.toggleGcsHudVisibility === 'function') window.toggleGcsHudVisibility(true);

    const pbBar = document.getElementById('gcs_class1_playback_bar');
    if (pbBar) pbBar.style.display = 'flex';
    if (typeof window.toggleClass1PlaybackBar === 'function') window.toggleClass1PlaybackBar(true);

    if (typeof window.toggleVirtualGamepadPanel === 'function') window.toggleVirtualGamepadPanel(true);

    // 4. sim-manager.js의 수동비행 상황바 & 3D 가이드라인 시작
    if (typeof window.startExplicitClass1ManualMode === 'function') {
        window.startExplicitClass1ManualMode(cfg.baseAlt, cfg.triDir);
    }

    // 5. 수동비행 5Hz 궤적 캡처 + 상황바 왼쪽 녹화 서클(#fl-outer-rec-circle) 타이머 즉시 시작
    if (window.FlightLogUI) {
        window.FlightLogUI._manualCompletedPrompted = false;
        window.FlightLogUI.startManualSessionCapture(cfg.baseAlt, cfg.triDir);
        window.FlightLogUI.startPlaybackBarRecTimer();
        window.FlightLogUI.showToast(
            `🎮 1종 실기 수동비행 시작 (고도 ${cfg.baseAlt.toFixed(1)}m / ${cfg.triDir === 'CW' ? '3시콘' : '9시콘'})`,
            'ok'
        );
    }

    // 6. 왼쪽 패널 자동 접기
    const leftSidebar = document.getElementById('gcs_left_waypoint_sidebar');
    const isLeftOpen = leftSidebar && !leftSidebar.classList.contains('collapsed') && leftSidebar.offsetWidth > 60;
    if (isLeftOpen) {
        if (typeof window.gcsToggleLeftWaypointSidebar === 'function') {
            window.gcsToggleLeftWaypointSidebar();
        } else {
            leftSidebar.classList.add('collapsed');
            leftSidebar.style.transform = 'translateX(-365px)';
            const handle = document.getElementById('gcs_sidebar_drawer_handle');
            if (handle) handle.textContent = '▶';
        }
    }
};

// gamepad.js(착륙·시동끄기·비상정지)에서 호출 시: 40단계 완주 또는 사용자 직접 중지일 때만 통합 저장 모달 오픈
window.finishManualFlightAndSaveRecord = function (reason) {
    if (!window.FlightLogUI) return;
    const isDirectUserStop = (reason === 'REC_INDICATOR_STOP');
    window.FlightLogUI.finishManualSessionAndPromptSave(isDirectUserStop);
};


