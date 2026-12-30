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

    // =========================================================================
    // [통합] 자율 · 수동 · 연동 · 리플레이 전 모드 단일 40칸 세그먼트 바(#c1-pb-40-segments) 동기화
    // =========================================================================
    window.ensureUnified40SegmentsUI = function () {
        const bar = document.getElementById('gcs_class1_playback_bar');
        if (!bar) return;

        // 1) 구형 중복 세그먼트 바(#c1-pb-segments) 완전 삭제 (투어 모드 미사용)
        const legacySeg = bar.querySelector('#c1-pb-segments');
        if (legacySeg) legacySeg.remove();

        // 2) 1~9단계 버튼 텍스트에 단계별 칸 수 표기 통일: 예) 1.시동(1) ~ 9.측풍착륙(5)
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

        // 3) sim-manager.js의 단일 40칸 바(#c1-pb-40-segments)가 있으면 재사용하고, 없을 때만 동일 규격으로 생성
        if (typeof window.ensurePlaybackBar40Segments === 'function') {
            window.ensurePlaybackBar40Segments(bar);
            return;
        }

        const slider = bar.querySelector('#c1-pb-slider');
        if (!slider) return;

        let segWrap = bar.querySelector('#c1-pb-40-segments');
        if (!segWrap) {
            const row = slider.parentElement;
            row.style.position = 'relative';

            segWrap = document.createElement('div');
            segWrap.id = 'c1-pb-40-segments';
            segWrap.style.cssText = 'flex:1; display:flex; align-items:center; gap:1.5px; height:10px; pointer-events:none;';

            for (let i = 1; i <= 40; i++) {
                const cell = document.createElement('div');
                cell.className = 'c1-seg-cell';
                cell.dataset.step = String(i);
                cell.title = `${i} / 40 단계`;
                cell.style.cssText = 'flex:1; height:100%; background:#1e293b; border-radius:1.5px; transition:background 0.12s;';
                segWrap.appendChild(cell);
            }

            slider.style.cssText = 'position:absolute; left:56px; right:0; width:calc(100% - 56px); height:14px; opacity:0; cursor:pointer; z-index:2; margin:0;';
            row.appendChild(segWrap);
        }
    };

    // 모든 모드(자율/수동/연동/리플레이)에서 공통으로 호출하는 40단계 단일 UI 갱신 함수
    window.syncManualModeToPlaybackBar = function (step40, customSubText = '') {
        window.ensureUnified40SegmentsUI();
        const s = Math.max(1, Math.min(40, Number(step40) || 1));

        const stepNumEl = document.getElementById('c1-pb-step-num');
        if (stepNumEl) stepNumEl.textContent = `${s} / 40`;

        const sliderEl = document.getElementById('c1-pb-slider');
        if (sliderEl && document.activeElement !== sliderEl) {
            sliderEl.max = '40';
            sliderEl.value = String(s);
        }

        // 단일 40칸 세그먼트 바(#c1-pb-40-segments .c1-seg-cell) 채우기
        const segs = document.querySelectorAll('#c1-pb-40-segments .c1-seg-cell');
        segs.forEach((el, idx) => {
            const stepIdx = idx + 1;
            if (stepIdx < s) {
                el.style.background = '#0284c7'; // 완료 구간
            } else if (stepIdx === s) {
                el.style.background = '#38bdf8'; // 현재 진행 칸 하이라이트
            } else {
                el.style.background = '#1e293b'; // 미진행 구간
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
            // 리플레이 중 다른 비행모드(연동/자율/수동) 설정 창을 열면 리플레이 즉시 클리어
            if (window.FlightLogUI && window.FlightLogUI.isReplaying) {
                window.FlightLogUI.stopReplay(true);
            }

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
            this.updateVirtualGamepadFromTelemetry(msgType, data);
        },

        // ▼ [추가 위치 2] onLiveTelemetryReceived 바로 아래에 메서드 정의 추가
        updateVirtualGamepadFromTelemetry: function (msgType, payload) {
            if (typeof window.renderVirtualGamepadAutoInput !== 'function') return;
            const pad = document.getElementById('virtual-gamepad');
            if (!pad) return;

            // 연동비행 또는 리플레이 중에는 가상조종기가 접혀 있더라도 펼쳐서 스틱 움직임을 표시
            if (this.isReplaying || this.isRecording) {
                if (pad.classList.contains('collapsed')) {
                    pad.classList.remove('collapsed');
                    const colBtn = pad.querySelector('#btn-pad-collapse');
                    if (colBtn) colBtn.textContent = '−';
                    const hwBar = pad.querySelector('.hw-gamepad-bar');
                    if (hwBar) hwBar.style.display = 'flex';
                    const bodyEl = pad.querySelector('.gamepad-body');
                    if (bodyEl) bodyEl.style.setProperty('display', 'flex', 'important');
                }
            } else if (pad.classList.contains('collapsed') || getComputedStyle(pad).display === 'none') {
                return;
            }

            const isArmed = Boolean(payload.armed ?? window._gcsLiveLinkAutoArmed ?? this.isReplaying);
            const rawMode = String(payload.flight_mode || payload.mode || 'GPS').toUpperCase();
            const flightMode = rawMode.includes('STAB') ? 'STABILIZE' : (rawMode.includes('ALT') || rawMode.includes('ATTI') ? 'ATTI' : 'GPS');

            // 1순위: 실전 FC에서 RC_CHANNELS(PWM 1000~2000)가 수신된 경우 직접 매핑
            if (payload.chan1_raw && payload.chan2_raw && payload.chan3_raw && payload.chan4_raw) {
                const toNorm = (pwm) => Math.max(-1, Math.min(1, (Number(pwm) - 1500) / 500));
                const rightNorm = toNorm(payload.chan1_raw);
                const fwdNorm = -toNorm(payload.chan2_raw);
                const climbNorm = toNorm(payload.chan3_raw);
                const yawNorm = toNorm(payload.chan4_raw);
                window.renderVirtualGamepadAutoInput(fwdNorm, rightNorm, climbNorm, yawNorm, isArmed, flightMode);
                return;
            }

            // 2순위: 위경도·고도·기수 변화량으로 전후·좌우·상하·회전 스틱 입력 역산 (연동비행 & 리플레이 공통)
            const lat = Number(payload.lat);
            const lon = Number(payload.lon);
            const alt = Number(payload.alt ?? payload.rel_alt ?? 0);
            const hdgDeg = Number(payload.heading ?? 0);
            if (!lat || !lon) return;

            const nowMs = performance.now();
            const prev = this._prevPadSyncState;
            this._prevPadSyncState = { lat, lon, alt, hdgDeg, ts: nowMs };

            if (!prev) {
                window.renderVirtualGamepadAutoInput(0, 0, 0, 0, isArmed, flightMode);
                return;
            }

            const dt = Math.max(0.05, Math.min(0.8, (nowMs - prev.ts) / 1000.0));
            const dNorth = (lat - prev.lat) * 111320.0;
            const dEast = (lon - prev.lon) * 111320.0 * Math.cos((lat * Math.PI) / 180.0);
            const hdgRad = (hdgDeg * Math.PI) / 180.0;

            // 비정상 점프 프레임(초기 위치 이동 등 25m 초과)은 스틱 튐 방지
            if (Math.hypot(dNorth, dEast) > 25.0) {
                window.renderVirtualGamepadAutoInput(0, 0, 0, 0, isArmed, flightMode);
                return;
            }

            const fwdVel = (dNorth * Math.cos(hdgRad) + dEast * Math.sin(hdgRad)) / dt;
            const rightVel = (-dNorth * Math.sin(hdgRad) + dEast * Math.cos(hdgRad)) / dt;
            const climbVel = (alt - prev.alt) / dt;

            let dHdg = hdgDeg - prev.hdgDeg;
            while (dHdg > 180) dHdg -= 360;
            while (dHdg < -180) dHdg += 360;
            const yawRateRad = ((dHdg * Math.PI) / 180.0) / dt;

            // 수동비행 최대 속도(2.5 m/s) 기준으로 정규화해 스틱 움직임이 선명히 보이도록 스케일링
            const norm = (val, maxVal, dead) => (Math.abs(val) < dead ? 0 : Math.max(-1, Math.min(1, val / maxVal)));
            const fwdNorm = norm(fwdVel, 2.2, 0.08);
            const rightNorm = norm(rightVel, 2.2, 0.08);
            const climbNorm = norm(climbVel, 1.8, 0.06);
            const yawNorm = norm(yawRateRad, 0.55, 0.03);

            window.renderVirtualGamepadAutoInput(fwdNorm, rightNorm, climbNorm, yawNorm, isArmed, flightMode);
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
                    // [수정] stopRecordAndSaveDb 내부 fetch('/api/logs/record/save-sim') body 부분
                    // (기존 stopRecordAndSaveDb 내 body JSON.stringify 부분을 아래처럼 flight_mode 포함해 유지)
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
                        base_alt: Number(this._manualMeta?.baseAlt || 4.0),
                        tri_dir: this._manualMeta?.triDir || 'CW',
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
         * [개편] index-sim.html 정적 대시보드(#fl-home-summary-board) & <template> 바인딩 (Part 1/2)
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

            const board = document.getElementById('fl-home-summary-board');
            if (!board) return;

            const mapHost = document.getElementById('gcs-map-window') || document.body;

            // 1) 3D 지도 위 홈카드 기준 위치 산출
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
                ? Math.max(120, Math.min(hostH - 230, Math.round(anchorY + 115)))
                : Math.round(hostH * 0.56);
            const centerX = (anchorX !== null && anchorX > leftOffset)
                ? anchorX
                : Math.round((hostW + leftOffset) * 0.5);

            board.style.top = `${topPx}px`;
            board.style.left = `${Math.max(leftOffset, Math.min(hostW - 420, centerX - 370))}px`;
            board.style.maxWidth = `calc(100% - ${leftOffset + 24}px)`;
            board.style.display = 'flex';

            // 2) DB 로그 조회
            if (forceRefresh || this._lastBoardAcademy !== site.academy || !this._boardLogs) {
                this._lastBoardAcademy = site.academy;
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

            if (!this._selectedBoardDate) {
                this._selectedBoardDate = todayStr;
            }
            const canGoNext = (this._selectedBoardDate < todayStr);
            const dayLogs = dateGroups[this._selectedBoardDate] || [];

            // 3) 비행종류별 분류 (연동비행 vs 수동비행)
            const liveLogs = [];
            const manualLogs = [];
            dayLogs.forEach(log => {
                const modeStr = String(log.flight_mode || '').toUpperCase();
                const fname = String(log.filename || '').toLowerCase();
                const sname = String(log.student_name || '');
                const isManual = (
                    modeStr === 'SIM_MANUAL' ||
                    modeStr === 'MANUAL' ||
                    fname.startsWith('sim_manual_') ||
                    sname.includes('[시뮬')
                );
                if (isManual) manualLogs.push(log);
                else liveLogs.push(log);
            });

            // 4) 헤더 텍스트 및 버튼 상태 업데이트
            const titleEl = document.getElementById('fl-board-academy-title');
            const dateLabelEl = document.getElementById('fl-board-date-label');
            const nextBtn = document.getElementById('fl-btn-next-date');
            const liveCntEl = document.getElementById('fl-live-count-badge');
            const manualCntEl = document.getElementById('fl-manual-count-badge');

            if (titleEl) titleEl.textContent = `🏠 ${site.academy} · 일자별 비행기록 (연동 / 수동)`;
            if (dateLabelEl) dateLabelEl.textContent = `📅 ${this._selectedBoardDate} (${dayLogs.length}건)`;
            if (liveCntEl) liveCntEl.textContent = `${liveLogs.length}건`;
            if (manualCntEl) manualCntEl.textContent = `${manualLogs.length}건`;

            if (nextBtn) {
                nextBtn.disabled = !canGoNext;
                nextBtn.style.borderColor = canGoNext ? '#38bdf8' : '#334155';
                nextBtn.style.background = canGoNext ? '#0f172a' : '#1e293b';
                nextBtn.style.color = canGoNext ? '#38bdf8' : '#475569';
                nextBtn.style.cursor = canGoNext ? 'pointer' : 'default';
            }
            // 5) <template id="fl-log-item-template"> 복제하여 좌/우 리스트 채우기 (Part 2/2)
            const formatFromToTime = (item) => {
                const startRaw = String(item.start_time || '');
                const fromTime = startRaw.length >= 16 ? startRaw.slice(11, 16) : '--:--';
                let toTime = '';
                if (item.end_time && String(item.end_time).length >= 16) {
                    toTime = String(item.end_time).slice(11, 16);
                } else if (startRaw.length >= 16) {
                    const parsed = new Date(startRaw.replace(' ', 'T'));
                    if (!isNaN(parsed.getTime())) {
                        parsed.setSeconds(parsed.getSeconds() + (Number(item.duration_sec) || 0));
                        toTime = String(parsed.getHours()).padStart(2, '0') + ':' +
                                 String(parsed.getMinutes()).padStart(2, '0');
                    }
                }
                const durSec = Number(item.duration_sec) || 0;
                const min = Math.floor(durSec / 60);
                const sec = durSec % 60;
                const durText = min > 0 ? `${min}분 ${sec}초` : `${sec}초`;
                return `🕒 ${fromTime} ~ ${toTime || fromTime} (${durText})`;
            };

            const populateColumn = (containerId, items, hoverColor, emptyText) => {
                const container = document.getElementById(containerId);
                const tpl = document.getElementById('fl-log-item-template');
                if (!container) return;
                container.innerHTML = '';

                if (!items || items.length === 0 || !tpl) {
                    const emptyDiv = document.createElement('div');
                    emptyDiv.style.cssText = 'padding: 18px 8px; text-align: center; color: #64748b; font-size: 11px;';
                    emptyDiv.textContent = emptyText;
                    container.appendChild(emptyDiv);
                    return;
                }

                items.forEach(item => {
                    const clone = tpl.content.cloneNode(true);
                    const card = clone.querySelector('.fl-log-card-item');
                    const lineEl = clone.querySelector('.tpl-log-line');
                    const nameEl = clone.querySelector('.tpl-log-student');
                    const phoneEl = clone.querySelector('.tpl-log-phone');
                    const scoreEl = clone.querySelector('.tpl-log-score');
                    const timeEl = clone.querySelector('.tpl-log-time');

                    const cleanName = String(item.student_name || '미입력').replace(/\[시뮬\d+점\]/, '').trim();
                    const scoreMatch = String(item.student_name || '').match(/\[(시뮬\d+점)\]/);

                    if (lineEl) lineEl.textContent = item.line || '#1라인';
                    if (nameEl) nameEl.textContent = cleanName;
                    if (phoneEl) phoneEl.textContent = `(${item.phone_last4 || '0000'})`;
                    if (scoreEl && scoreMatch) {
                        scoreEl.textContent = `[${scoreMatch[1]}]`;
                        scoreEl.style.display = 'inline';
                    }
                    if (timeEl) timeEl.textContent = formatFromToTime(item);

                    if (card) {
                        card.onmouseover = () => { card.style.borderColor = hoverColor; card.style.background = '#1e293b'; };
                        card.onmouseout = () => { card.style.borderColor = '#334155'; card.style.background = 'rgba(15, 23, 42, 0.92)'; };
                        card.onclick = () => this.playLogFromBoard(item.filename);
                    }
                    container.appendChild(clone);
                });
            };

            populateColumn('fl-board-live-list', liveLogs, '#38bdf8', '연동비행 기록이 없습니다.');
            populateColumn('fl-board-manual-list', manualLogs, '#34d399', '수동비행 기록이 없습니다.');

            // 6) 버튼 이벤트 1회 바인딩
            if (!board.dataset.eventsBound) {
                board.dataset.eventsBound = 'true';
                document.getElementById('fl-btn-prev-date')?.addEventListener('click', (e) => {
                    e.preventDefault(); e.stopPropagation();
                    this.changeDateByDays(-1);
                });
                document.getElementById('fl-btn-next-date')?.addEventListener('click', (e) => {
                    e.preventDefault(); e.stopPropagation();
                    this.changeDateByDays(1);
                });
                document.getElementById('fl-btn-refresh-board')?.addEventListener('click', (e) => {
                    e.preventDefault(); e.stopPropagation();
                    this.renderHomeLogBoard(true);
                });
                document.getElementById('fl-btn-close-board')?.addEventListener('click', (e) => {
                    e.preventDefault(); e.stopPropagation();
                    this.hideHomeLogBoard();
                });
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
            // ▼▼▼ [위치 3] 함수 첫 줄에 추가 ▼▼▼
            this.resetDroneToHomePadGround();
            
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

            this._prevPadSyncState = null;
            if (typeof window.renderVirtualGamepadAutoInput === 'function') {
                window.renderVirtualGamepadAutoInput(0, 0, 0, 0, false, 'GPS');
            }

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

            // 1) 왼쪽 큰 제어 패널 자동 닫기 (버튼 클릭 + 직접 접힘 이중 보장)
            const leftSidebar = document.getElementById('gcs_left_waypoint_sidebar') ||
                document.getElementById('gcs-left-panel') ||
                document.getElementById('gcs_control_panel');

            const isLeftOpen = leftSidebar &&
                getComputedStyle(leftSidebar).display !== 'none' &&
                leftSidebar.offsetWidth > 100;

            if (isLeftOpen) {
                const collapseTab = document.getElementById('btn-collapse-left-sidebar') ||
                    document.getElementById('btn-toggle-left-sidebar') ||
                    leftSidebar.parentElement?.querySelector('button[title*="접기"], button[title*="닫기"], button[title*="토글"]') ||
                    Array.from(document.querySelectorAll('button, div, span')).find(el => {
                        if (el.closest('#gcs_internal_hud_container') || el.closest('#gcs_class1_playback_bar') || el.closest('#fl-home-summary-board')) return false;
                        const t = (el.textContent || '').trim();
                        const r = el.getBoundingClientRect();
                        return (t === '◀' || t === '◁') && r.left >= 180 && r.left <= 520 && r.height >= 20 && r.height <= 90;
                    });

                if (collapseTab) {
                    collapseTab.click();
                } else {
                    // 토글 버튼을 못 찾은 경우에도 직접 슬라이드/접힘 처리
                    leftSidebar.classList.add('collapsed');
                    leftSidebar.style.setProperty('display', 'none', 'important');
                }

                // HUD 창이 열려 있다면 왼쪽 패널이 닫힌 자리에 맞춰 위치 재정렬
                setTimeout(() => {
                    if (typeof window.switchGcsMainWindowAndHud === 'function') {
                        window.switchGcsMainWindowAndHud(Boolean(window.isGcsLayoutSwapped));
                    }
                }, 80);
            }

            // 2) 가상 조종기 패널 자동 펼치기 (스틱 실시간 움직임 표시용)
            this._prevPadSyncState = null;
            if (typeof window.toggleVirtualGamepadPanel === 'function') {
                window.toggleVirtualGamepadPanel(true);
            }
            const vPad = document.getElementById('virtual-gamepad');
            if (vPad) {
                vPad.classList.remove('collapsed');
                vPad.style.setProperty('display', 'flex', 'important');
                const colBtn = vPad.querySelector('#btn-pad-collapse');
                if (colBtn) colBtn.textContent = '−';
                const hwBar = vPad.querySelector('.hw-gamepad-bar');
                if (hwBar) hwBar.style.display = 'flex';
                const bodyEl = vPad.querySelector('.gamepad-body');
                if (bodyEl) bodyEl.style.setProperty('display', 'flex', 'important');
            }

            this._replayFrames = frames;
            this._replayIdx = 0;
            this._replayMeta = meta || { student_name: filename, phone_last4: '' };
            this._replayLastArmedState = null;

            const firstPayload = frames[0].data ? frames[0].data : frames[0];
            this.onLiveTelemetryReceived(frames[0].type || 'GPS', firstPayload);

            if (meta && typeof this.alignFacilityLayout === 'function') {
                await this.alignFacilityLayout(meta.academy, meta.line, meta);
            }

            // 4. 리플레이용 단계별 3D 가이드라인 초기 렌더링 (STAGE_1)
            const baseAlt = Number(logJson?.base_alt || 4.0);
            const triDir = logJson?.tri_dir || 'CW';
            window._gcsClass1FlightConfig = {
                stdAltOffset: baseAlt,
                triangleDir: (triDir === 'CCW' || triDir === '9OCLOCK') ? '9OCLOCK' : '3OCLOCK'
            };
            window.gcsManualFlightCourse = { active: true, baseAlt, triDir };
            window._isManualStepGuideActive = false;
            this._lastReplayStageKey = 'STAGE_1';

            if (typeof window.renderStage3DGuideLine === 'function') {
                window.renderStage3DGuideLine('STAGE_1');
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

            // 단계별 가이드라인 동기화 헬퍼 (단계가 변경될 때만 재렌더링)
            const syncReplayStageGuide = (step40) => {
                const s = Math.max(1, Math.min(40, Number(step40) || 1));
                const spec = window.GCS_40_STAGE_SPECS.find(st => s >= st.start && s <= st.end) || window.GCS_40_STAGE_SPECS[0];
                const nextStageKey = `STAGE_${spec.num}`;
                if (this._lastReplayStageKey !== nextStageKey) {
                    this._lastReplayStageKey = nextStageKey;
                    if (typeof window.renderStage3DGuideLine === 'function') {
                        window.renderStage3DGuideLine(nextStageKey);
                    }
                }
            };

            // 5. 하단 1~9단계 버튼 & 40칸 세그먼트 바(슬라이더) 점프 동기화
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
                    syncReplayStageGuide(clampedStep);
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

            const sliderEl = document.getElementById('c1-pb-slider');
            if (sliderEl) {
                sliderEl.style.pointerEvents = 'auto';
                sliderEl.oninput = (e) => {
                    if (!this.isReplaying) return;
                    jumpReplayToStep40(parseInt(e.target.value, 10) || 1);
                };
            }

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
                    syncReplayStageGuide(step40);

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

        // ▼▼▼ [위치 1] stopReplay 바로 위에 붙여넣으세요 ▼▼▼
        resetDroneToHomePadGround: function () {
            const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
            const homeNode = list.find(n => n && String(n.id).toLowerCase() === 'home');
            if (!homeNode || typeof ws3d === 'undefined' || !ws3d?.viewer || typeof Cesium === 'undefined') return;

            const viewer = ws3d.viewer;
            const hLon = parseFloat(homeNode.lon);
            const hLat = parseFloat(homeNode.lat);
            if (isNaN(hLon) || isNaN(hLat)) return;

            const cfg = window.GCS_DRONE_MODEL_CFG || {};
            const terrainH = viewer.scene.globe
                ? (viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(hLon, hLat)) || 0)
                : 0;
            const padGroundH = (typeof cfg.LOCKED_PAD_GROUND_ALT === 'number' && !isNaN(cfg.LOCKED_PAD_GROUND_ALT))
                ? cfg.LOCKED_PAD_GROUND_ALT
                : (parseFloat(homeNode.roofBase) || terrainH);

            let courseHdgDeg = parseFloat(homeNode.fixedCourseHeading);
            if (isNaN(courseHdgDeg)) courseHdgDeg = parseFloat(homeNode.heading_deg) || 0;
            const hdgRad = Cesium.Math.toRadians(courseHdgDeg);

            const groundPos = Cesium.Cartesian3.fromDegrees(hLon, hLat, padGroundH + (cfg.SKID_GROUND_OFFSET_M || 0));
            const groundOri = Cesium.Transforms.headingPitchRollQuaternion(
                groundPos,
                new Cesium.HeadingPitchRoll(hdgRad, 0.0, 0.0)
            );

            window._gcsManualPoseRef = {
                active: false,
                lon: hLon,
                lat: hLat,
                alt: padGroundH,
                heading: hdgRad
            };
            if (typeof window.resetGamepadManualOverride === 'function') {
                window.resetGamepadManualOverride();
            }

            [
                window.gcsSimulatedDroneEntity,
                viewer.entities.getById('GCS_HOME_GROUND_DRONE_MODEL'),
                viewer.entities.getById('GCS_MANUAL_DRONE_ENTITY')
            ].forEach(ent => {
                if (!ent) return;
                ent.show = true;
                ent.position = groundPos;
                ent.orientation = groundOri;
                if (ent.label) {
                    ent.label.text = '🛸 비행 대기 (0.0m) 착륙';
                    ent.label.fillColor = Cesium.Color.LIGHTGRAY;
                }
            });

            viewer.scene.requestRender();
        },
        // ▲▲▲ 여기까지 ▲▲▲

        stopReplay: async function (silent = false) {
            const wasReplaying = Boolean(this.isReplaying);
            this.isReplaying = false;
            this._lastReplayStageKey = '';
            this._prevPadSyncState = null;

            if (this._replayLoopTimer) {
                clearInterval(this._replayLoopTimer);
                this._replayLoopTimer = null;
            }
            try {
                await fetch('/api/logs/replay/stop', { method: 'POST' });
            } catch (_) { }

            // 1) 가상조종기 시동 및 스틱 중앙 복귀
            if (typeof window.setGamepadLiveLinkArmed === 'function') {
                window.setGamepadLiveLinkArmed(false);
            }
            if (typeof window.renderVirtualGamepadAutoInput === 'function') {
                window.renderVirtualGamepadAutoInput(0, 0, 0, 0, false, 'GPS');
            }

            // 2) 3D 가이드라인 및 게이트링 완전 소거
            if (typeof window.clearStage3DGuideLines === 'function') {
                window.clearStage3DGuideLines();
            }

            // 3) 상황바 40칸 세그먼트 및 버튼 핸들러 초기화
            if (typeof window.resetPlaybackBarToCleanStart === 'function') {
                window.resetPlaybackBarToCleanStart();
            }
            const sliderEl = document.getElementById('c1-pb-slider');
            if (sliderEl) {
                sliderEl.oninput = null;
                sliderEl.style.pointerEvents = 'none';
            }
            document.querySelectorAll('#gcs_class1_playback_bar button[data-stage-num]').forEach(btn => {
                btn.onclick = null;
            });

            // 4) 드론 위치를 현재 라인 H 패드로 복귀
            if (window._gcsManualPoseRef) {
                window._gcsManualPoseRef.active = false;
            }
            if (typeof window.resetGamepadManualOverride === 'function') {
                window.resetGamepadManualOverride();
            }

            // ▼▼▼ [위치 2] 이 한 줄 추가 ▼▼▼
            this.resetDroneToHomePadGround();


            if (typeof ws3d !== 'undefined' && ws3d?.viewer?.scene) {
                ws3d.viewer.scene.requestRender();
            }

            if (wasReplaying && !silent) {
                this.showToast('⏹ 비행 로그 리플레이가 종료 및 초기화되었습니다.', 'warn');
            }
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
            const courseMeta = this._manualMeta || this._liveCourseConfig || { baseAlt: 4.0, triDir: 'CW' };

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

            const capturedFrames = Array.isArray(this._manualFrames) ? [...this._manualFrames] : [];
            this._manualFrames = [];

            if (capturedFrames.length === 0) {
                this.showToast('⚠️ 기록된 비행 좌표 프레임이 없어 저장을 건너뛰었습니다.', 'warn');
                return;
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
                        flight_mode: isLiveLink ? 'LIVE_LINK' : 'SIM_MANUAL',
                        final_score: finalScore,
                        duration_sec: durationSec,
                        base_alt: Number(courseMeta.baseAlt || 4.0),
                        tri_dir: courseMeta.triDir || 'CW',
                        frames: capturedFrames
                    })
                });

                if (saveRes.ok) {
                    this.showToast(`✅ JSON 저장 완료: ${saveMeta.student_name}(${saveMeta.phone_last4}) · ${durationSec}초 (${capturedFrames.length}프레임)`, 'ok');
                    this._lastBoardAcademy = '';
                    await this.refreshLogList(false);
                    await this.renderHomeLogBoard(true);
                } else {
                    const errData = await saveRes.json().catch(() => ({}));
                    this.showToast(`❌ DB 저장 실패: ${errData.detail || saveRes.status}`, 'error');
                }
            } catch (err) {
                console.error('JSON 로그 저장 오류:', err);
                this.showToast('저장 중 서버 통신 오류가 발생했습니다.', 'error');
            }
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

        // 1. 수동/연동비행 시작 시 백그라운드 5Hz 궤적 기록 + 착륙 후 10초 무반응 시 저장 확인
        startManualSessionCapture: function (baseAlt, triDir) {
            this._manualCaptureActive = true;
            this._manualStartMs = performance.now();
            this._manualFrames = [];
            this._manualMeta = {
                baseAlt: baseAlt || 4.0,
                triDir: triDir || 'CW',
                site: this.getSelectedSiteInfo()
            };

            // 조종기(키보드·가상패드) 조작 시각 추적 리스너 1회 등록
            if (!this._idleInputHookBound) {
                this._idleInputHookBound = true;
                this._lastControlActivityMs = performance.now();
                const markActivity = () => { this._lastControlActivityMs = performance.now(); };
                window.addEventListener('keydown', markActivity, true);
                document.addEventListener('pointerdown', (e) => {
                    if (e.target && e.target.closest('#virtual-gamepad')) markActivity();
                }, true);
            }
            this._lastControlActivityMs = performance.now();

            if (this._manualTimer) clearInterval(this._manualTimer);
            let lastLat = null, lastLon = null, lastAlt = null, lastHdg = null;
            let hasEverTakenOff = false;
            let landedIdleStartMs = 0;

            this._manualTimer = setInterval(() => {
                if (!this._manualCaptureActive) return;

                let lat = 0, lon = 0, alt = 0, hdgDeg = 0;

                if (window._gcsManualPoseRef && window._gcsManualPoseRef.lat && window._gcsManualPoseRef.lon) {
                    lat = Number(window._gcsManualPoseRef.lat);
                    lon = Number(window._gcsManualPoseRef.lon);
                    alt = Number(window._gcsManualPoseRef.alt || 0);
                    hdgDeg = ((Number(window._gcsManualPoseRef.heading || 0) * 180 / Math.PI) % 360 + 360) % 360;
                } else if (typeof ws3d !== 'undefined' && ws3d?.viewer && window.gcsSimulatedDroneEntity) {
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

                const nowMs = performance.now();
                const elapsedSec = (nowMs - this._manualStartMs) / 1000.0;
                const groundH = (typeof ws3d !== 'undefined' && ws3d?.viewer?.scene?.globe && typeof Cesium !== 'undefined')
                    ? (ws3d.viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(lon, lat)) || 0)
                    : 0;
                const relAlt = Math.max(0, alt - groundH);

                if (relAlt >= 0.4) {
                    hasEverTakenOff = true;
                }

                // 물리 USB 조종기(FlySky 등) 스틱 움직임 감지
                let hasStickInput = false;
                if (navigator.getGamepads) {
                    const pads = navigator.getGamepads();
                    for (let i = 0; i < pads.length; i++) {
                        const gp = pads[i];
                        if (gp && gp.axes && gp.axes.some(v => Math.abs(v) > 0.15)) {
                            hasStickInput = true;
                            this._lastControlActivityMs = nowMs;
                            break;
                        }
                    }
                }

                const isDroneMoving = (lastLat !== null) && (
                    Math.abs(lat - lastLat) >= 0.0000003 ||
                    Math.abs(lon - lastLon) >= 0.0000003 ||
                    Math.abs(alt - lastAlt) >= 0.03 ||
                    Math.abs(hdgDeg - lastHdg) >= 0.5
                );

                // 착륙 상태(relAlt <= 0.15m) + 드론 무이동 + 조종기 무반응(10초 경과) 판정
                const isLandedNow = (relAlt <= 0.15);
                const isInputIdle = !hasStickInput && ((nowMs - (this._lastControlActivityMs || nowMs)) >= 10000);

                if (hasEverTakenOff && isLandedNow && !isDroneMoving && !hasStickInput) {
                    if (landedIdleStartMs === 0) {
                        landedIdleStartMs = nowMs;
                    }
                    const idleDurationSec = (nowMs - landedIdleStartMs) / 1000.0;
                    if (idleDurationSec >= 10.0 && isInputIdle && !this._manualCompletedPrompted) {
                        this._manualCompletedPrompted = true;
                        setTimeout(() => {
                            if (window.confirm('🛬 착륙 후 10초간 조작이 없습니다.\n비행 기록을 DB에 저장할까요?')) {
                                this.askStopRecord();
                            }
                        }, 100);
                    }
                } else {
                    landedIdleStartMs = 0;
                }

                // 정지 중일 때도 0.4초마다 키프레임을 남겨 타임라인 길이를 정확히 유지
                if (!isDroneMoving && this._manualFrames.length > 0) {
                    const lastT = this._manualFrames[this._manualFrames.length - 1].t;
                    if (elapsedSec - lastT < 0.4) return;
                }

                this._manualFrames.push({
                    t: Number(elapsedSec.toFixed(2)),
                    type: 'GPS',
                    data: {
                        lat: Number(lat.toFixed(7)),
                        lon: Number(lon.toFixed(7)),
                        alt: Number(alt.toFixed(2)),
                        rel_alt: Number(relAlt.toFixed(2)),
                        heading: Number(hdgDeg.toFixed(1)),
                        armed: Boolean(window._gcsManualArmedState || window._gcsLiveLinkAutoArmed),
                        step_idx: getCurrentPlaybackStep40()
                    }
                });

                lastLat = lat; lastLon = lon; lastAlt = alt; lastHdg = hdgDeg;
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

        // ▼▼▼ [여기에 붙여넣으세요] 모드·탭 전환 시 리플레이 자동 클리어 가드 ▼▼▼
    document.addEventListener('click', function (e) {
        if (!window.FlightLogUI || !window.FlightLogUI.isReplaying) return;
        const target = e.target;
        if (!target) return;

        // 1) 리플레이 중에도 즉시 반영되어야 하는 속성·시점·재생 컨트롤은 제외 (클리어 안 함)
        if (
            target.closest('#gcs_class1_playback_bar') ||      // 상황바 배속(X1/X2/X5)·구간 점프·중지
            target.closest('#gcs-left-layer-toggles') ||       // 가이드라인·게이트링·3D입체·드론사이즈·음량
            target.closest('#gcs_internal_hud_container') ||   // HUD 뷰 전환(시설뷰/2D맵/위성뷰/스위칭)
            target.closest('#gcs-third-panel-expand-bar') ||   // 큰화면/패드화면 전환
            target.closest('#btn-right-panel-side-tab') ||     // 우측 패널 슬라이드
            target.closest('#fl-home-summary-board')           // 홈 보드 날짜/새로고침
        ) {
            return;
        }

        // 2) 그 외 비행모드 버튼, 사이드바 탭(비행/투어/설정), 시동/자율/수동/연동 실행 버튼 클릭 시 즉시 클리어
        const actionBtn = target.closest('button, [role="tab"], .gcs-tab-btn, .sidebar-tab');
        if (actionBtn) {
            const btnId = String(actionBtn.id || '');
            const btnTxt = String(actionBtn.textContent || '');
            const isModeOrTabSwitch =
                btnId.includes('tab') ||
                btnId.includes('mode') ||
                btnId.includes('start') ||
                btnId.includes('manual') ||
                btnId.includes('auto') ||
                btnId.includes('live') ||
                btnId.includes('record') ||
                btnId === 'drone-line-select' ||
                /수동|자율|연동|투어|시동|초기화|Setup|설정/i.test(btnTxt);

            if (isModeOrTabSwitch) {
                window.FlightLogUI.stopReplay(true);
            }
        }
    }, true);
    // ▲▲▲ 여기까지 ▲▲▲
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


