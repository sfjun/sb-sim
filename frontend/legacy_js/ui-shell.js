// =========================================================================
// ui-shell.js - 뷰 전환, 사이드바 제어, 초기 DB 부팅, 상황바 연동 및 로고 모션
// =========================================================================

window.gcsSelectedGroup = "baseport";
window.isGcsLeftSidebarCollapsed = false;

window.showGcsToast = function (msg, bg = "#0284c7") {
    const toast = document.getElementById("gcs_port_toast_msg");
    if (!toast) {
        alert(msg);
        return;
    }
    toast.textContent = msg;
    toast.style.background = bg;
    toast.style.display = "block";
    toast.style.opacity = "1";
    clearTimeout(window._gcsToastTimer);
    window._gcsToastTimer = setTimeout(function () {
        toast.style.opacity = "0";
        setTimeout(function () {
            toast.style.display = "none";
        }, 260);
    }, 2600);
};

// -------------------------------------------------------------------------
// 1. 메인 뷰 전환 (launcher / simulator / tour) 및 브라우저 히스토리 보호
// -------------------------------------------------------------------------
window.switchMainView = function (viewType, group = "") {
    const subViewport = document.getElementById("subpage_viewport");
    const subFrame = document.getElementById("subpage_frame");
    const mainWorkspace = document.getElementById("gcs-main-workspace");
    const setScreen = document.getElementById("sv-setting-fullscreen");
    const adminScreen = document.getElementById("sv-admin-fullscreen");

    const btnOp = document.getElementById("sv-tab-op");
    const btnTour = document.getElementById("sv-tab-tour");
    const btnSet = document.getElementById("sv-tab-set");
    const btnAdmin = document.getElementById("sv-tab-admin");
    [btnOp, btnTour, btnSet, btnAdmin].forEach(function (b) {
        if (b) b.classList.remove("active");
    });

    if (setScreen) setScreen.style.display = "none";
    if (adminScreen) adminScreen.style.display = "none";

    if (viewType === "launcher") {
        if (window.TourSidebarMgr) window.TourSidebarMgr.stopOrbit();
        const tourBar = document.getElementById("tour-bottom-playback");
        if (tourBar) tourBar.style.display = "none";

        document.documentElement.classList.add("is-subview-mode");
        if (subFrame) {
            const curSrc = subFrame.getAttribute("src") || "";
            if (!curSrc.startsWith("/index.html")) {
                subFrame.src = "/index.html?_t=" + Date.now();
            } else if (subFrame.contentWindow && typeof subFrame.contentWindow.reloadLauncherGroups === "function") {
                subFrame.contentWindow.reloadLauncherGroups();
            }
        }
        if (subViewport) subViewport.style.display = "flex";
    } else {
        document.documentElement.classList.remove("is-subview-mode");
        if (subViewport) subViewport.style.display = "none";
        if (mainWorkspace) {
            mainWorkspace.style.display = "flex";
            mainWorkspace.style.position = "relative";
            mainWorkspace.style.left = "0";
            mainWorkspace.style.visibility = "visible";
            mainWorkspace.style.pointerEvents = "auto";
        }

        if (viewType === "tour") {
            if (btnTour) btnTour.classList.add("active");
            if (typeof window.switchSidebarMode === "function") window.switchSidebarMode("tour");
        } else {
            const groupSelect = document.getElementById("drone-group-select") || document.getElementById("academy_select");
            const resolvedGroup = (group || window.gcsSelectedGroup || (groupSelect && groupSelect.value) || "baseport").trim();
            window.gcsSelectedGroup = resolvedGroup;

            if (btnOp) btnOp.classList.add("active");
            if (typeof window.switchSidebarMode === "function") window.switchSidebarMode("edu");

            if (groupSelect) {
                if (!Array.from(groupSelect.options).some(function (o) { return o.value === resolvedGroup; })) {
                    const opt = document.createElement("option");
                    opt.value = resolvedGroup;
                    opt.textContent = resolvedGroup === "baseport" ? "기본비행장" : resolvedGroup;
                    groupSelect.appendChild(opt);
                }
                groupSelect.value = resolvedGroup;
                groupSelect.dispatchEvent(new Event("change"));
            }
        }
        window.dispatchEvent(new Event("resize"));
    }

    const targetUrl = viewType === "simulator" && group
        ? "/index-sim.html?group=" + encodeURIComponent(group)
        : (viewType === "tour" ? "/index-sim.html?mode=tour" : "/index-sim.html");
    if (!history.state || history.state.view !== viewType || history.state.group !== group) {
        history.pushState({ view: viewType, group: group }, "", targetUrl);
    }
};

window.goHomeLauncher = function () {
    window.switchMainView("launcher");
};


window.unlockTourCameraControls = function () {
    window._isTourFreeCameraMode = true;
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;

    const viewer = ws3d.viewer;
    const ctrl = viewer.scene && viewer.scene.screenSpaceCameraController;
    if (ctrl) {
        ctrl.enableInputs = true;
        ctrl.enableRotate = true;
        ctrl.enableTranslate = true;
        ctrl.enableZoom = true;
        ctrl.enableTilt = true;
        ctrl.enableLook = true;
        ctrl.minimumZoomDistance = 5.0;
        ctrl.maximumZoomDistance = 5000000.0;
    }
    // 교육장 기준좌표(lookAtTransform) 고정 해제
    if (typeof Cesium !== "undefined") {
        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    }
};

// -------------------------------------------------------------------------
// 2. 좌측 사이드바 모드 전환 (교육모드 / 투어모드) 및 서랍 토글
// -------------------------------------------------------------------------
window.switchSidebarMode = function (mode) {
    const eduPane = document.getElementById("gcs-sidebar-edu-mode");
    const tourPane = document.getElementById("gcs-sidebar-tour-mode");
    const btnEdu = document.getElementById("btn-sidebar-mode-edu");
    const btnTour = document.getElementById("btn-sidebar-mode-tour");
    const tourBar = document.getElementById("tour-bottom-playback");
    const eduBar = document.getElementById("gcs_class1_playback_bar");

    if (!eduPane || !tourPane) return;

    // ui-shell.js -> switchSidebarMode의 if (mode === "tour") 내부에 적용
    if (mode === "tour") {
        window._isTourFreeCameraMode = true;
        document.body.classList.add("is-tour-mode");
        if (typeof window.unlockTourCameraControls === "function") {
            window.unlockTourCameraControls();
        }
        if (eduBar) eduBar.style.display = "none";

        eduPane.style.display = "none";
        tourPane.style.display = "flex";
        if (tourBar) {
            tourBar.style.left = window.isGcsLeftSidebarCollapsed ? "24px" : "392px";
            tourBar.style.display = "flex";
        }

        // 1) 비행옵션 자동 세팅: 시설 -> 포트(PORT), 가이드 3종 -> 모두 해제
        const portRadio = document.getElementById("radio-facility-port") || document.querySelector('input[name="gcs_port_facility_type"][value="PORT"]');
        if (portRadio && !portRadio.checked) {
            portRadio.checked = true;
            portRadio.dispatchEvent(new Event("change", { bubbles: true }));
        }

        ["chk-guide-line", "chk-guide-gate-ring", "chk-guide-3d-solid"].forEach(function (gId) {
            const chk = document.getElementById(gId);
            if (chk && chk.checked) {
                chk.checked = false;
                chk.dispatchEvent(new Event("change", { bubbles: true }));
            }
        });
        if (typeof window.clearStage3DGuideLines === "function") {
            window.clearStage3DGuideLines();
        }

        // 2) 관점 -> 45도 상공뷰 기본 설정
        if (typeof window.setGcsViewpointMode === "function") {
            window.setGcsViewpointMode("FOLLOW_45");
        }

        // 3) HUD 창 열기 후 시설뷰(3D) 대신 2D 위성지도 탭으로 강제 전환
        if (typeof window.toggleGcsHudVisibility === "function") {
            window.toggleGcsHudVisibility(true);
        }
        const hudChk = document.getElementById("chk-left-hud-view");
        if (hudChk) hudChk.checked = true;

        setTimeout(function () {
            if (typeof window.switchGcsHudMode === "function") {
                window.switchGcsHudMode("2D");
            }
            const btn2d = document.getElementById("btn-hud-mode-2d") || Array.from(document.querySelectorAll("#gcs_internal_hud_container button")).find(b => (b.textContent || "").includes("2D"));
            if (btn2d) btn2d.click();

            const hud2dBox = document.getElementById("gcs_hud_2d_map_box");
            const hud3dBox = document.getElementById("gcs_hud_three_facility_box");
            if (hud2dBox) hud2dBox.style.display = "block";
            if (hud3dBox) hud3dBox.style.display = "none";

            if (typeof window.toggleExamCourseGrid === "function") {
                window.toggleExamCourseGrid(false);
            }
        }, 80);

        if (window.FlightLogUI && typeof window.FlightLogUI.hideHomeLogBoard === "function") {
            window.FlightLogUI.hideHomeLogBoard();
        }
        if (btnEdu) { btnEdu.style.background = "transparent"; btnEdu.style.color = "#94a3b8"; }
        if (btnTour) { btnTour.style.background = "#059669"; btnTour.style.color = "#ffffff"; }
        if (window.TourSidebarMgr) window.TourSidebarMgr.init();
    } else {
        // ▼ 현재 투어모드가 활성화된 상태에서 교육모드로 넘어갈 때만 확인 팝업 표시
        const isCurrentlyTour = (window._isTourFreeCameraMode === true) || (tourPane.style.display !== "none");
        if (isCurrentlyTour) {
            const ok = confirm("⚠️ 교육모드로 전환하시겠습니까?\n\n투어모드에서 작업한 위치 및 임시 새포트 내용이 초기화됩니다.");
            if (!ok) return; // 취소 시 현재 투어모드 상태와 위치 그대로 유지
        }
        document.body.classList.add("is-tour-mode");
        // 1) 투어 모드 종료 및 교육모드 제한/시험장 격자 복원
        window._isTourFreeCameraMode = false;
        
        if (window.TourSidebarMgr) window.TourSidebarMgr.stopOrbit();
        if (tourBar) tourBar.style.display = "none";

        if (typeof window.toggleExamCourseGrid === "function") {
            window.toggleExamCourseGrid(true);
        }

        tourPane.style.display = "none";
        eduPane.style.display = "flex";

        const groupSelect = document.getElementById("drone-group-select") || document.getElementById("academy_select");
        const resolvedGroup = (window.gcsSelectedGroup || (groupSelect && groupSelect.value) || "baseport").trim();
        window.gcsSelectedGroup = resolvedGroup;
        if (groupSelect && groupSelect.value !== resolvedGroup) {
            groupSelect.value = resolvedGroup;
            groupSelect.dispatchEvent(new Event("change"));
        }

        const btnOp = document.getElementById("sv-tab-op");
        const btnTourTab = document.getElementById("sv-tab-tour");
        if (btnTourTab) btnTourTab.classList.remove("active");
        if (btnOp) btnOp.classList.add("active");

        if (btnTour) {
            btnTour.style.background = "transparent";
            btnTour.style.color = "#94a3b8";
        }
        if (btnEdu) {
            btnEdu.style.background = "#0284c7";
            btnEdu.style.color = "#ffffff";
        }

        // else (교육모드 복귀) 내부에 추가
        if (typeof window.setGcsViewpointMode === "function") {
            window.setGcsViewpointMode("OPERATOR");
        }
    }
};


window.gcsToggleLeftWaypointSidebar = function () {
    const sidebar = document.getElementById("gcs_left_waypoint_sidebar");
    const handle = document.getElementById("gcs_sidebar_drawer_handle");
    const tourBar = document.getElementById("tour-bottom-playback");
    if (!sidebar) return;

    window.isGcsLeftSidebarCollapsed = !window.isGcsLeftSidebarCollapsed;
    if (window.isGcsLeftSidebarCollapsed) {
        const w = sidebar.offsetWidth || 365;
        sidebar.style.transform = "translateX(-" + (w + 16) + "px)";
        if (handle) handle.textContent = "▶";
        if (tourBar) tourBar.style.left = "24px";
    } else {
        sidebar.style.transform = "translateX(0px)";
        if (handle) handle.textContent = "◀";
        if (tourBar) tourBar.style.left = "392px";
    }
};

window.gcsRunInlineRouteOptimization = function () {
    const wpList = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
    if (!Array.isArray(wpList) || wpList.length < 2) {
        alert("⚠️ 출발지(Home)와 목적지(Destination)를 먼저 설정해 주세요.");
        return;
    }
    const optChk = document.getElementById("gcs_use_optimize_check");
    if (optChk) optChk.checked = true;
    if (typeof window.runGcsRouteOptimization === "function") {
        window.runGcsRouteOptimization();
    }
};

// -------------------------------------------------------------------------
// 3. 비행 상황바 X 닫기 및 좌측 체크박스 양방향 동기화
// -------------------------------------------------------------------------
window.closeClass1PlaybackBarWithSync = function () {
    const bar = document.getElementById("gcs_class1_playback_bar");
    const chk = document.getElementById("chk-left-flight-status-bar");
    if (bar) bar.style.display = "none";
    if (chk) chk.checked = false;
    if (typeof window.toggleClass1PlaybackBar === "function") {
        window.toggleClass1PlaybackBar(false);
    }
};

// -------------------------------------------------------------------------
// 4. 초기 DB 부팅 및 3D 지도 초기화
// -------------------------------------------------------------------------
async function bootstrapGcsFromDatabase() {
    try {
        const urlParams = new URLSearchParams(window.location.search);
        const initialGroup = (urlParams.get("group") || "").trim();
        const groupSelect = document.getElementById("drone-group-select");
        const grpRes = await fetch("/api/gcs/groups");
        if (grpRes.ok && groupSelect) {
            const groups = await grpRes.json();
            if (Array.isArray(groups)) {
                groupSelect.innerHTML = '-- 교육장 선택 --' +
                    groups.map(function (g) {
                        return '' + g.group_name + "";
                    }).join("");
            }
        }
        if (initialGroup) {
            window.gcsSelectedGroup = initialGroup;
            if (groupSelect) groupSelect.value = initialGroup;
            const portRes = await fetch("/api/gcs/ports/" + encodeURIComponent(initialGroup));
            const ports = portRes.ok ? await portRes.json() : [];
            const homeCard = Array.isArray(ports) ? (ports.find(function (p) { return p && p.isHomeCard; }) || ports[0] || null) : null;
            window._gcsPreloadedPorts = { group: initialGroup, ports: ports, homeCard: homeCard };
            if (typeof window.gcsInitializeVWorldMap === "function") {
                window.gcsInitializeVWorldMap(homeCard);
            }
        } else {
            window._gcsPreloadedPorts = { group: "", ports: [], homeCard: null };
            if (typeof window.gcsInitializeVWorldMap === "function") {
                window.gcsInitializeVWorldMap(null);
            }
        }
    } catch (e) {
        console.error("초기 DB 부팅 실패:", e);
        if (typeof window.gcsInitializeVWorldMap === "function") {
            window.gcsInitializeVWorldMap(null);
        }
    }
}
// -------------------------------------------------------------------------
// 5. 상단 SUNBEE 로고 다이나믹 애니메이션
// -------------------------------------------------------------------------
function initSunbeeLogoMotion() {
    const svgWords = document.querySelectorAll(".sunbee-logo-svg .svg-role-word");
    if (svgWords.length) {
        let wordIdx = 0;
        setInterval(function () {
            const prev = svgWords[wordIdx];
            wordIdx = (wordIdx + 1) % svgWords.length;
            const next = svgWords[wordIdx];
            prev.classList.remove("active");
            prev.classList.add("exit");
            next.classList.remove("exit");
            next.classList.add("active");
            setTimeout(function () {
                prev.classList.remove("exit");
            }, 600);
        }, 2800);
    }
    const brandTextEl = document.getElementById("sunbee-brand-text");
    if (brandTextEl) {
        const BRAND_VARIANTS = [
            { text: "SUNBEE", size: "26", spacing: "1.5" },
            { text: "선비", size: "25", spacing: "4.0" },
            { text: "船 飛", size: "24", spacing: "2.0" },
            { text: "ㅅ ㅓ ㄴ ㅂ ㅣ", size: "18", spacing: "0.5" },
            { text: "SunBee", size: "26", spacing: "1.2" }
        ];
        const TEXT_EFFECTS = ["TYPING", "FLY", "SPIN", "BOUNCE", "SPACING"];
        let bIdx = 0;
        let eIdx = 0;
        let typingTimer = null;
        setInterval(function () {
            const item = BRAND_VARIANTS[bIdx % BRAND_VARIANTS.length];
            const effect = TEXT_EFFECTS[eIdx % TEXT_EFFECTS.length];
            if (typingTimer) clearInterval(typingTimer);
            brandTextEl.classList.remove("sb-anim-fly", "sb-anim-spin", "sb-anim-bounce", "sb-anim-spacing");
            void brandTextEl.offsetWidth;
            brandTextEl.setAttribute("font-size", item.size);
            brandTextEl.setAttribute("letter-spacing", item.spacing);
            if (effect === "TYPING") {
                brandTextEl.textContent = "";
                let charPos = 0;
                const fullStr = item.text;
                typingTimer = setInterval(function () {
                    charPos++;
                    brandTextEl.textContent = fullStr.slice(0, charPos);
                    if (charPos >= fullStr.length) clearInterval(typingTimer);
                }, 95);
            } else {
                brandTextEl.textContent = item.text;
                if (effect === "FLY") brandTextEl.classList.add("sb-anim-fly");
                if (effect === "SPIN") brandTextEl.classList.add("sb-anim-spin");
                if (effect === "BOUNCE") brandTextEl.classList.add("sb-anim-bounce");
                if (effect === "SPACING") brandTextEl.classList.add("sb-anim-spacing");
            }
            bIdx++;
            eIdx = (bIdx + Math.floor(bIdx / BRAND_VARIANTS.length)) % TEXT_EFFECTS.length;
        }, 3200);
    }
    const grad = document.getElementById("sunbee-dynamic-grad");
    const stop0 = document.getElementById("sb-stop-0");
    const stop1 = document.getElementById("sb-stop-1");
    const stop2 = document.getElementById("sb-stop-2");
    if (!grad || !stop0 || !stop1 || !stop2) return;
    const COLORS_10 = ["#38bdf8", "#34d399", "#facc15", "#fb923c", "#f87171", "#f472b6", "#a78bfa", "#60a5fa", "#a3e635", "#ffffff"];
    const COLOR_MODES = ["POUR_DOWN", "SWEEP_RIGHT", "SWEEP_LEFT", "DIAGONAL_PRISM", "FILL_UP"];
    let colorIdx = 0;
    let modeIdx = 0;
    let startTime = null;
    const DURATION = 2400;
    function animateSunbeeColor(timestamp) {
        if (!startTime) startTime = timestamp;
        const progress = Math.min((timestamp - startTime) / DURATION, 1);
        const currentColor = COLORS_10[colorIdx % COLORS_10.length];
        const nextColor = COLORS_10[(colorIdx + 1) % COLORS_10.length];
        const accentColor = COLORS_10[(colorIdx + 2) % COLORS_10.length];
        const mode = COLOR_MODES[modeIdx % COLOR_MODES.length];
        if (mode === "POUR_DOWN") {
            grad.setAttribute("x1", "0"); grad.setAttribute("y1", "6");
            grad.setAttribute("x2", "0"); grad.setAttribute("y2", "32");
            const p = Math.round(progress * 100);
            stop0.setAttribute("offset", "0%"); stop0.setAttribute("stop-color", nextColor);
            stop1.setAttribute("offset", p + "%"); stop1.setAttribute("stop-color", nextColor);
            stop2.setAttribute("offset", Math.min(p + 12, 100) + "%"); stop2.setAttribute("stop-color", currentColor);
        } else if (mode === "SWEEP_RIGHT") {
            grad.setAttribute("x1", "0"); grad.setAttribute("y1", "0");
            grad.setAttribute("x2", "120"); grad.setAttribute("y2", "0");
            const p = Math.round(progress * 100);
            stop0.setAttribute("offset", Math.max(0, p - 25) + "%"); stop0.setAttribute("stop-color", nextColor);
            stop1.setAttribute("offset", p + "%"); stop1.setAttribute("stop-color", "#ffffff");
            stop2.setAttribute("offset", Math.min(100, p + 25) + "%"); stop2.setAttribute("stop-color", currentColor);
        } else if (mode === "SWEEP_LEFT") {
            grad.setAttribute("x1", "120"); grad.setAttribute("y1", "0");
            grad.setAttribute("x2", "0"); grad.setAttribute("y2", "0");
            const p = Math.round(progress * 100);
            stop0.setAttribute("offset", "0%"); stop0.setAttribute("stop-color", nextColor);
            stop1.setAttribute("offset", p + "%"); stop1.setAttribute("stop-color", nextColor);
            stop2.setAttribute("offset", Math.min(100, p + 15) + "%"); stop2.setAttribute("stop-color", currentColor);
        } else if (mode === "DIAGONAL_PRISM") {
            grad.setAttribute("x1", "0"); grad.setAttribute("y1", "0");
            grad.setAttribute("x2", "110"); grad.setAttribute("y2", "35");
            const wave = Math.round(Math.sin(progress * Math.PI) * 60 + 20);
            stop0.setAttribute("offset", "0%"); stop0.setAttribute("stop-color", currentColor);
            stop1.setAttribute("offset", wave + "%"); stop1.setAttribute("stop-color", accentColor);
            stop2.setAttribute("offset", "100%"); stop2.setAttribute("stop-color", nextColor);
        } else if (mode === "FILL_UP") {
            grad.setAttribute("x1", "0"); grad.setAttribute("y1", "32");
            grad.setAttribute("x2", "0"); grad.setAttribute("y2", "6");
            const p = Math.round(progress * 100);
            stop0.setAttribute("offset", "0%"); stop0.setAttribute("stop-color", nextColor);
            stop1.setAttribute("offset", p + "%"); stop1.setAttribute("stop-color", nextColor);
            stop2.setAttribute("offset", Math.min(100, p + 10) + "%"); stop2.setAttribute("stop-color", currentColor);
        }
        if (progress >= 1) {
            startTime = timestamp;
            colorIdx = (colorIdx + 1) % COLORS_10.length;
            modeIdx = (modeIdx + 1) % COLOR_MODES.length;
        }
        requestAnimationFrame(animateSunbeeColor);
    }
    requestAnimationFrame(animateSunbeeColor);
}
// -------------------------------------------------------------------------
// 6. 통합 DOMContentLoaded 및 브라우저 이탈/뒤로가기 방어
// -------------------------------------------------------------------------
document.addEventListener("DOMContentLoaded", function () {
    // 1) 좌측 2단 탭 전환
    const tabBtns = document.querySelectorAll(".gcs-lp-tab-btn");
    const tabPanes = document.querySelectorAll(".gcs-lp-tab-pane");
    tabBtns.forEach(function (btn) {
        btn.addEventListener("click", function () {
            const targetId = this.getAttribute("data-target");
            tabBtns.forEach(function (b) {
                const isActive = (b === btn);
                b.classList.toggle("active", isActive);
                b.style.color = isActive ? "#38bdf8" : "#94a3b8";
                b.style.background = isActive ? "#1e293b" : "transparent";
                b.style.borderBottom = isActive ? "2px solid #38bdf8" : "2px solid transparent";
            });
            tabPanes.forEach(function (pane) {
                pane.style.display = (pane.id === targetId) ? "block" : "none";
            });
        });
    });
    // 2) 비행 상황바 표시 여부 감시 -> 체크박스 동기화
    // ui-shell.js -> DOMContentLoaded 내부 기존 observer 교체
    const bar = document.getElementById("gcs_class1_playback_bar");
    const chk = document.getElementById("chk-left-flight-status-bar");
    if (bar && chk) {
        const observer = new MutationObserver(function () {
            if (window._isTourFreeCameraMode === true && bar.style.display !== "none") {
                bar.style.display = "none";
                chk.checked = false;
                return;
            }
            const isVisible = window.getComputedStyle(bar).display !== "none";
            if (chk.checked !== isVisible) chk.checked = isVisible;
        });
        observer.observe(bar, { attributes: true, attributeFilter: ["style", "class"] });
    }
    // 3) URL 파라미터 기반 초기 뷰 라우팅
    const p = new URLSearchParams(window.location.search);
    const groupParam = p.get("group");
    const modeParam = p.get("mode");
    if (!history.state) {
        history.replaceState({ view: modeParam || (groupParam ? "simulator" : "launcher"), group: groupParam }, "", window.location.href);
    }
    window.addEventListener("popstate", function (event) {
        const st = event.state;
        if (!st || st.view === "launcher") {
            window.switchMainView("launcher");
        } else if (st.view === "tour") {
            window.switchMainView("tour");
        } else if (st.view === "setup" && typeof window.svSwitchTab === "function") {
            window.svSwitchTab("set");
        } else {
            window.switchMainView("simulator", st.group);
        }
    });
    if (modeParam === "tour") {
        window.switchMainView("tour");
    } else if (modeParam === "setup") {
        window.switchMainView("simulator");
        setTimeout(function () {
            if (typeof window.svSwitchTab === "function") window.svSwitchTab("set");
        }, 150);
    } else if (groupParam) {
        window.switchMainView("simulator", groupParam);
    } else {
        window.switchMainView("launcher");
    }
    if (typeof window.renderWaypointListUI === "function") {
        window.renderWaypointListUI();
    }
    initSunbeeLogoMotion();
    setTimeout(function () {
        if (window.ws3d && window.ws3d.viewer) {
            window.ws3d.viewer.resize();
            window.ws3d.viewer.scene.requestRender();
        }
    }, 150);
});
window.addEventListener("beforeunload", function (event) {
    event.preventDefault();
    event.returnValue = "";
});
// 초기 DB 부팅 즉시 실행
bootstrapGcsFromDatabase();