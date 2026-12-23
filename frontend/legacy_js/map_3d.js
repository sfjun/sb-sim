// =========================================================================
// map_3d.js - 브이월드 3D 지도, 웨이포인트 관제, 시뮬레이션 및 장애물 레이어 모듈
// =========================================================================

// 1. VWorld API 키 매핑
const VWORLD_KEYS = {
    // 김태정
    "172.30.1.60": "146276DC-08A0-4AEB-8B6B-191171FECE2A",
    "192.168.0.41": "10A1AE7F-6846-4723-926A-0C5AC671EE54",

    // 정순환
    "192.168.219.107": "0DB2E2FF-05EE-499D-9621-86FC06F403D0", // 집, 105랑 왔다갔다
    "192.168.0.30": "307B0E17-0322-43C3-A570-59947C0FC7A1" // 난곡교육장
};

const currentHost = window.location.hostname;
const VWORLD_KEY = VWORLD_KEYS[currentHost] || "146276DC-08A0-4AEB-8B6B-191171FECE2A";
const ALLOWED_DOMAIN = window.location.origin;

// =========================================================================
// 2. GCS 전역 네임스페이스 및 상태 저장소
// =========================================================================
window.GcsApp = window.GcsApp || {
    CONFIG: {
        VWORLD_API_KEY: "307B0E17-0322-43C3-A570-59947C0FC7A1",
        WMS_API_KEY: "767B7AD0-A21A-3A1E-9C3D-D57B7B123456",
        DEFAULT_ALTITUDE: 150.0,
        CAMERA_INIT_HEIGHT: 250
    },
    SIM_CONFIG: {
        TIME_WAIT: 1.0,
        TIME_CLIMB: 5.0,
        TIME_HOVER_CHECK: 0.5,
        TIME_CRUISE_STEP: 8,
        TIME_NODE_HOVER: 2
    },
    state: {
        waypointList: [],
        isDrawingMode: true,
        isDragging: false,
        selectedEntity: undefined,
        vworldDisasterLayerInstance: null,
        gcsFireZoneEntities: [],
        lastRightClickLon: 0,
        lastRightClickLat: 0,
        lastPickedBuildingHeight: 0,
        lastPickedBuildingLon: 0,
        lastPickedBuildingLat: 0,
        isBuildingHoveredActive: false,
        isRightClickOnBuilding: false,
        lastRightClickRoofLon: 0,
        lastRightClickRoofLat: 0,
        lastRightClickRoofHeight: 0,
        gcsSelectedFeature: null
    }
};

window.waypointList = window.GcsApp.state.waypointList;

var map;
var NANGOK_LON;
var NANGOK_LAT;
var NANGOK_INIT_ALT = 25;
var currentPlaceName = "";
var GCS_LOOKING_DOWN_RATIO = 3.5;

window.gcsSimulatedDroneEntity = null;
window.gcsCameraTrackingModeActive = true;
window.isGcsLayoutSwapped = false;
window.gcsHudPositionMemory = { left: "auto", top: "auto", right: "20px", bottom: "20px" };
window.gcsAutoNodesPreparedGuard = false;
window.gcsBlockRadarClearFlag = true;
window.gcsIsSubsequentFlightActive = false;

// =========================================================================
// 3. 초기 위치 설정 (DB 홈카드 선행 로드 후 단 1회 VWorld 지도 기동 - 하드코딩 제거)
// =========================================================================
var initHeadingDeg = 0;
var initPitchDeg = -35;
var NANGOK_LON = 127.8;
var NANGOK_LAT = 36.5;
var NANGOK_INIT_ALT = 250000;
var currentPlaceName = "";
var initCamLon = NANGOK_LON;
var initCamLat = NANGOK_LAT;
window._gcsVWorldMapStarted = false;

window.gcsInitializeVWorldMap = function (bootHomePort) {
    if (window._gcsVWorldMapStarted) return;
    if (typeof vw === "undefined" || !vw || typeof vw.Map !== "function") {
        setTimeout(function () { window.gcsInitializeVWorldMap(bootHomePort); }, 100);
        return;
    }
    window._gcsVWorldMapStarted = true;

    var safeLon = 127.8;
    var safeLat = 36.5;
    var safeAlt = 250000;
    var safeHdg = 0;
    var safePitch = -89;

    if (bootHomePort && !isNaN(parseFloat(bootHomePort.lon)) && !isNaN(parseFloat(bootHomePort.lat))) {
        var pLon = parseFloat(bootHomePort.lon);
        var pLat = parseFloat(bootHomePort.lat);
        var floorH = parseFloat(bootHomePort.roofBase || bootHomePort.alt || 0);

        // 홈카드 DB에 저장된 카메라 높이·각도·헤딩 그대로 사용
        var camH = parseFloat(bootHomePort.camHeight !== undefined ? bootHomePort.camHeight : (bootHomePort.cam_height || 26));
        var camP = Math.abs(parseFloat(bootHomePort.camPitch !== undefined ? bootHomePort.camPitch : (bootHomePort.cam_pitch_deg || 27)));
        safeHdg = parseFloat(bootHomePort.heading_deg !== undefined ? bootHomePort.heading_deg : (bootHomePort.cam_heading_deg || 0));
        safePitch = -Math.max(5, Math.min(89, camP));

        // 저장된 카메라 좌표(cam_lon, cam_lat, cam_alt)가 있으면 최우선 직결, 없으면 홈카드 공식으로 산출
        if (!isNaN(parseFloat(bootHomePort.cam_lon)) && !isNaN(parseFloat(bootHomePort.cam_lat))) {
            safeLon = parseFloat(bootHomePort.cam_lon);
            safeLat = parseFloat(bootHomePort.cam_lat);
            safeAlt = !isNaN(parseFloat(bootHomePort.cam_alt)) ? parseFloat(bootHomePort.cam_alt) : (floorH + camH);
        } else {
            var hdgRad = (safeHdg * Math.PI) / 180.0;
            var pitchRad = (Math.abs(safePitch) * Math.PI) / 180.0;
            var backDist = Math.max(15, Math.min(90, camH / Math.tan(Math.max(0.21, pitchRad))));
            safeLon = pLon - (backDist * Math.sin(hdgRad)) / (111320.0 * Math.cos((pLat * Math.PI) / 180.0));
            safeLat = pLat - (backDist * Math.cos(hdgRad)) / 111320.0;
            safeAlt = floorH + camH;
        }

        initCamLon = safeLon;
        initCamLat = safeLat;
        NANGOK_INIT_ALT = safeAlt;
        initHeadingDeg = safeHdg;
        initPitchDeg = safePitch;
    }

    var initPos = new vw.CameraPosition(
        new vw.CoordZ(safeLon, safeLat, safeAlt),
        new vw.Direction(safeHdg, safePitch, 0)
    );

    var options = {
        mapId: "vmap",
        initPosition: initPos,
        logo: true,
        navigation: true
    };

    map = new vw.Map();
    map.setOption(options);
    map.setMapId("vmap");
    map.setInitPosition(initPos);
    map.setLogoVisible(true);
    map.setNavigationZoomVisible(false);

    map.onInit = function () {
        if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
        if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
    };
    map.start();

    // map.start() 직후 VWorld 초기 자동 트윈만 차단하고, flyTo(라인 이동) 및 사용자 조작 시 즉시 허용
    var shieldCount = 0;
    var bootShieldTimer = setInterval(function () {
        shieldCount++;
        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.camera) {
            clearInterval(bootShieldTimer);
            var cam = ws3d.viewer.camera;
            window._gcsAllowVworldTween = false;

            // 사용자가 화면을 터치·휠 조작하면 즉시 해제
            var canvas = ws3d.viewer.scene.canvas;
            if (canvas) {
                canvas.addEventListener("pointerdown", function () { window._gcsAllowVworldTween = true; }, { once: true });
                canvas.addEventListener("wheel", function () { window._gcsAllowVworldTween = true; }, { once: true });
            }

            if (!cam._vworldTweenBlocked) {
                cam._vworldTweenBlocked = true;
                var origSetView = cam.setView.bind(cam);
                var origFlyTo = cam.flyTo.bind(cam);

                cam.setView = function (opts) {
                    var stack = (new Error().stack) || "";
                    if (!window._gcsAllowVworldTween && stack.indexOf("WSViewerStartup.js") !== -1) {
                        return;
                    }
                    return origSetView(opts);
                };

                cam.flyTo = function (opts) {
                    var stack = (new Error().stack) || "";
                    if (!window._gcsAllowVworldTween && stack.indexOf("WSViewerStartup.js") !== -1) {
                        return;
                    }
                    // 우리 코드(라인 카드 이동 등)가 flyTo를 호출하면 트윈 애니메이션 정상 허용
                    window._gcsAllowVworldTween = true;
                    return origFlyTo(opts);
                };
            }

            if (bootHomePort && !isNaN(safeLon) && !isNaN(safeLat)) {
                cam.lookAtTransform(Cesium.Matrix4.IDENTITY);
                cam.setView({
                    destination: Cesium.Cartesian3.fromDegrees(safeLon, safeLat, safeAlt),
                    orientation: {
                        heading: Cesium.Math.toRadians(safeHdg || 0),
                        pitch: Cesium.Math.toRadians(safePitch || -36),
                        roll: 0.0
                    }
                });
                ws3d.viewer.scene.requestRender();
            }
        }
        if (shieldCount > 200) clearInterval(bootShieldTimer);
    }, 10);
};

// =========================================================================
// 4. VWorld 장소/주소 검색 및 기상 정보 연동
// =========================================================================
window.executeGcsSearch = function () {
    var searchInput = document.getElementById("gcs_search_keyword");
    var query = searchInput ? searchInput.value.trim() : "";
    var resultList = document.getElementById("resultDiv");
    var popupLayer = document.getElementById("gcs_search_layer_popup");

    if (!query) { alert("검색어를 입력하세요."); return; }
    if (resultList) {
        resultList.innerHTML = "<li style='padding: 12px; color: #ccc; text-align: center; list-style:none;'>탐색 중...</li>";
    }
    if (popupLayer) popupLayer.style.display = "block";

    var isAddress = /[로길동읍면리가0-9]/.test(query);
    var searchType = isAddress ? "ADDRESS" : "PLACE";
    var categoryParam = (searchType === "ADDRESS")
        ? ((query.indexOf("로") !== -1 || query.indexOf("길") !== -1) ? "road" : "parcel")
        : "";

    var requestData = {
        key: window.GcsApp.CONFIG.VWORLD_API_KEY,
        domain: window.location.hostname || "127.0.0.1",
        service: "search",
        version: "2.0",
        request: "search",
        query: query,
        type: searchType,
        format: "json"
    };
    if (searchType === "ADDRESS") requestData.category = categoryParam;

    jQuery.ajax({
        type: "get",
        url: "https://api.vworld.kr/req/search",
        data: requestData,
        dataType: "jsonp",
        jsonpCallback: "parsePoiSearchResponse",
        error: function () {
            if (resultList) {
                resultList.innerHTML = "<li style='padding: 12px; color: red; text-align: center; list-style:none;'>검색 통신 오류가 발생했습니다.</li>";
            }
        }
    });
};

window.parsePoiSearchResponse = function (data) {
    var resultList = document.getElementById("resultDiv");
    if (!resultList) return;

    if (data && data.response && data.response.status === "OK" && data.response.result) {
        var res = data.response.result;
        var rawData = res.items || res.juso || res.item;
        if (rawData) {
            window.renderGcsSearchResults(rawData);
            return;
        }
    }

    resultList.innerHTML = "<li style='padding: 12px; color: red; text-align: center; list-style:none;'>결과가 없습니다.</li>";
};

window.renderGcsSearchResults = function (items) {
    var resultList = document.getElementById("resultDiv");
    if (!resultList) return;
    resultList.innerHTML = "";

    var itemsArray = Array.isArray(items) ? items : (items ? [items] : []);
    var fragment = document.createDocumentFragment();

    itemsArray.forEach(function (item) {
        if (!item) return;

        var displayAddress = "";
        if (item.address) {
            displayAddress = (typeof item.address === "string")
                ? item.address
                : (item.address.road || item.address.parcel || "");
        }

        var rawTitle = item.title || item.text || displayAddress || "이름 없음";
        var cleanTitle = rawTitle.replace(/^🚨\s*\[소방전용구역\]\s*/, "");

        var targetPoint = item.point || (item.geometry && item.geometry.point);
        if (!targetPoint) return;

        var lon = parseFloat(targetPoint.x);
        var lat = parseFloat(targetPoint.y);
        if (isNaN(lon) || isNaN(lat)) return;

        var isFire = (item.isFireZone === true);

        var headerHtml = isFire
            ? "<div style='display:flex; align-items:center; gap:6px;'>" +
            "<span style='background:#ef4444; color:#fff; font-size:10px; font-weight:bold; padding:2px 6px; border-radius:4px;'>🚒 소방전용</span>" +
            "<strong style='color:#fbbf24; font-size:13px;'>" + cleanTitle + "</strong>" +
            "</div>"
            : "<div><strong style='color:#00ffcc; font-size:13px;'>📍 " + cleanTitle + "</strong></div>";

        var addressHtml = (displayAddress && displayAddress !== cleanTitle)
            ? "<div style='font-size:11px; color:#e2e8f0; margin-top:4px;'>🏠 " + displayAddress + "</div>"
            : "";

        var li = document.createElement("li");
        li.style.cssText = isFire
            ? "padding: 10px; border-bottom: 1px solid #34495e; border-left: 4px solid #ef4444; background: rgba(239, 68, 68, 0.12); color:#fff; cursor:pointer; list-style:none; text-align:left; transition:0.2s;"
            : "padding: 10px; border-bottom: 1px solid #34495e; color:#fff; cursor:pointer; list-style:none; text-align:left; transition:0.2s;";

        li.innerHTML =
            headerHtml +
            addressHtml +
            "<div style='font-size:10px; color:#94a3b8; margin-top:3px;'>좌표 - X: " + lon.toFixed(4) + ", Y: " + lat.toFixed(4) + "</div>";

        li.onmouseover = function () {
            this.style.background = isFire ? "rgba(239, 68, 68, 0.28)" : "rgba(26, 188, 156, 0.25)";
        };
        li.onmouseout = function () {
            this.style.background = isFire ? "rgba(239, 68, 68, 0.12)" : "transparent";
        };

        li.addEventListener("click", function () {
            if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;

            ws3d.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
            window.GcsApp.state.isDrawingMode = true;

            var oldSearchPoint = ws3d.viewer.entities.getById("vworld_search_marker_pin");
            if (oldSearchPoint) ws3d.viewer.entities.remove(oldSearchPoint);

            if (isFire) {
                if (item.rawFireItem && typeof window.gcsProcessAndRenderFireZones === "function") {
                    if (window.GcsApp.state.fireZoneSource && !ws3d.viewer.dataSources.contains(window.GcsApp.state.fireZoneSource)) {
                        ws3d.viewer.dataSources.add(window.GcsApp.state.fireZoneSource);
                    }
                    window.gcsProcessAndRenderFireZones([item.rawFireItem], lon, lat, ws3d.viewer.scene);
                }

                ws3d.viewer.entities.add({
                    id: "vworld_search_marker_pin",
                    position: Cesium.Cartesian3.fromDegrees(lon, lat, 0.0),
                    point: {
                        pixelSize: 22,
                        color: Cesium.Color.ORANGERED,
                        outlineColor: Cesium.Color.YELLOW,
                        outlineWidth: 4,
                        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
                        disableDepthTestDistance: Number.POSITIVE_INFINITY
                    },
                    label: {
                        text: "🚒 " + cleanTitle,
                        font: 'bold 13px "Malgun Gothic", sans-serif',
                        fillColor: Cesium.Color.YELLOW,
                        outlineColor: Cesium.Color.BLACK,
                        outlineWidth: 3,
                        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                        pixelOffset: new Cesium.Cartesian2(0, -16),
                        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
                        disableDepthTestDistance: Number.POSITIVE_INFINITY
                    }
                });
            } else {
                ws3d.viewer.entities.add({
                    id: "vworld_search_marker_pin",
                    position: Cesium.Cartesian3.fromDegrees(lon, lat, 0.0),
                    point: {
                        pixelSize: 18,
                        color: Cesium.Color.RED,
                        outlineColor: Cesium.Color.WHITE,
                        outlineWidth: 3,
                        disableDepthTestDistance: Number.POSITIVE_INFINITY
                    }
                });
            }

            ws3d.viewer.camera.flyTo({
                destination: Cesium.Cartesian3.fromDegrees(lon, lat - 0.0012, 210.0),
                orientation: { heading: Cesium.Math.toRadians(0.0), pitch: Cesium.Math.toRadians(-40.0), roll: 0.0 },
                duration: 0.8
            });

            // [추가] 검색 장소로 이동 시 HUD(2D맵 및 위성뷰) 중심 좌표 즉시 동기화
            window._gcsLastFocusTarget = { lon: lon, lat: lat, alt: 210.0 };
            if (window._hudOlMap && window._hudOlDroneFeature) {
                var searchCoord3857 = ol.proj.fromLonLat([lon, lat]);
                window._hudOlDroneFeature.getGeometry().setCoordinates(searchCoord3857);
                window._hudOlMap.getView().setCenter(searchCoord3857);
                window._lastOlLabelFetchKey = ""; // 새 지역 건물명·동호수 라벨 즉시 재조회
            }
            if (window.GcsThreeRadar && window.GcsThreeRadar.isInitialized) {
                window.GcsThreeRadar.update();
            }


            // 이동한 지역 좌표로 기상 정보 자동 갱신
            if (typeof window.fetchWeatherData === "function") {
                window.fetchWeatherData(lat, lon);
            }

            var targetPopup = document.getElementById("gcs_search_layer_popup");
            if (targetPopup) targetPopup.style.display = "none";
        });

        fragment.appendChild(li);
    });

    resultList.appendChild(fragment);

    if (resultList.children.length === 0) {
        resultList.innerHTML = "<li style='padding: 12px; color: red; text-align: center; list-style:none;'>결과가 없습니다.</li>";
    }
};

// =========================================================================
// 5. 더블클릭 2D/3D 시점 토글
// =========================================================================
window.gcsLastSaved3DCameraState = window.gcsLastSaved3DCameraState || {
    heading: 0.0,
    pitch: -0.7853981633974483, // -45도를 라디안 상수로 직접 지정 (Cesium 로드 전 ReferenceError 방지)
    roll: 0.0,
    height: 300.0
};
window.isGcsCameraCurrently2D = false;

// window.gcsInitializeCoreEngineDoubleClickToggle = function () {
//     if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
//     var scene = ws3d.viewer.scene;

//     if (window.gcsEngineLevelDoubleClickEventHandler) {
//         window.gcsEngineLevelDoubleClickEventHandler.destroy();
//     }

//     window.gcsEngineLevelDoubleClickEventHandler = new Cesium.ScreenSpaceEventHandler(scene.canvas);
//     window.gcsEngineLevelDoubleClickEventHandler.setInputAction(function (dbClickEvent) {
//         if (!dbClickEvent.position) return;

//         // 더블클릭 2D/3D 시점 토글 시 수동/자동 카메라 잠금 즉시 해제
//         if (typeof window.releaseGcsCameraAndManualLock === "function") {
//             window.releaseGcsCameraAndManualLock();
//         }

//         var camera = ws3d.viewer.camera;
//         var pickedCartesian = scene.pickPosition(dbClickEvent.position);
//         if (!Cesium.defined(pickedCartesian)) {
//             var ray = camera.getPickRay(dbClickEvent.position);
//             pickedCartesian = scene.globe.pick(ray, scene);
//         }
//         if (!Cesium.defined(pickedCartesian)) {
//             var canvas = scene.canvas;
//             var centerRay = camera.getPickRay(new Cesium.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2));
//             pickedCartesian = scene.globe.pick(centerRay, scene);
//         }
//         if (!Cesium.defined(pickedCartesian)) return;

//         var carto = Cesium.Cartographic.fromCartesian(pickedCartesian);
//         var clickLon = Cesium.Math.toDegrees(carto.longitude);
//         var clickLat = Cesium.Math.toDegrees(carto.latitude);
//         var clickHeight = carto.height;

//         camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
//         var currentCameraHeight = camera.positionCartographic.height;
//         var relativeFlightHeight = currentCameraHeight - clickHeight;
//         if (relativeFlightHeight < 50) relativeFlightHeight = 250.0;

//         var currentHeading = camera.heading;

//         if (window.isGcsCameraCurrently2D === false) {
//             window.gcsLastSaved3DCameraState.height = currentCameraHeight;
//             window.gcsLastSaved3DCameraState.heading = currentHeading;
//             window.isGcsCameraCurrently2D = true;

//             camera.flyTo({
//                 destination: Cesium.Cartesian3.fromDegrees(clickLon, clickLat, currentCameraHeight),
//                 orientation: {
//                     heading: currentHeading,
//                     pitch: Cesium.Math.toRadians(-90.0),
//                     roll: 0.0
//                 },
//                 duration: 0.4
//             });
//         } else {
//             window.isGcsCameraCurrently2D = false;
//             var targetLookCenter = Cesium.Cartesian3.fromDegrees(clickLon, clickLat, clickHeight);
//             camera.lookAt(
//                 targetLookCenter,
//                 new Cesium.HeadingPitchRange(currentHeading, Cesium.Math.toRadians(-45.0), relativeFlightHeight)
//             );
//             camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
//         }
//     }, Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
// };


window.gcsInitializeCoreEngineDoubleClickToggle = function () {
    // 구형 클릭 지점 기준 lookAt 회전 비활성화 (축 뒤틀림 원인 제거)
    if (window.gcsEngineLevelDoubleClickEventHandler) {
        window.gcsEngineLevelDoubleClickEventHandler.destroy();
        window.gcsEngineLevelDoubleClickEventHandler = null;
    }
};

window.addEventListener("load", function () {
    var coreBootCounter = 0;
    var secureBootInterval = setInterval(function () {
        coreBootCounter++;
        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
            clearInterval(secureBootInterval);
            window.gcsInitializeCoreEngineDoubleClickToggle();
        }
        if (coreBootCounter > 30) clearInterval(secureBootInterval);
    }, 300);
});

// =========================================================================
// 6. 우클릭 노드(홈/경유지/목적지) 등록 및 건물·지형 피킹 인터랙션
// =========================================================================
document.addEventListener("mousemove", function (e) {
    window.gcsCurrentMouseX = e.clientX;
    window.gcsCurrentMouseY = e.clientY;
}, { passive: true });

window.triggerGcsCommand = function (numLon, numLat, actionType) {
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
    var mainViewer = ws3d.viewer;
    var scene = mainViewer.scene;

    var currentScreenHeadingDeg = 0;
    if (mainViewer && mainViewer.camera) {
        currentScreenHeadingDeg = Math.round(Cesium.Math.toDegrees(mainViewer.camera.heading)) % 360;
        if (currentScreenHeadingDeg < 0) currentScreenHeadingDeg += 360;
    }

    var currentAction = (typeof actionType === "string") ? actionType.toLowerCase().trim() : "waypoint";
    var list = window.GcsApp?.state?.waypointList || window.waypointList || [];
    if (!Array.isArray(list)) list = [];

    numLon = parseFloat(numLon);
    numLat = parseFloat(numLat);
    var targetPixelX = window.gcsCurrentMouseX || (scene.canvas.clientWidth / 2);
    var targetPixelY = window.gcsCurrentMouseY || (scene.canvas.clientHeight / 2);
    var isGcsMousePickingError = false;
    var roofBaseHeightToSave = 0;
    var isActuallyBuilding = false;

    if (isNaN(numLon) || isNaN(numLat) || numLon === 0 || numLat === 0) {
        isGcsMousePickingError = true;
    }

    if (!isGcsMousePickingError) {
        var rect = scene.canvas.getBoundingClientRect();
        var windowPosition = new Cesium.Cartesian2(targetPixelX - rect.left, targetPixelY - rect.top);
        var pickedFeature = scene.pick(windowPosition);
        var isValid3DBuildingTileset = false;

        if (Cesium.defined(pickedFeature)) {
            if (pickedFeature.primitive && !(pickedFeature.primitive instanceof Cesium.Globe) && !(pickedFeature.primitive instanceof Cesium.Polyline) && !(pickedFeature.primitive instanceof Cesium.Label)) {
                isValid3DBuildingTileset = true;
            }
            if (pickedFeature.content || pickedFeature.getProperty) {
                isValid3DBuildingTileset = true;
            }
        }

        var isBuildingHighlightLayerActive = (
            window.GcsApp?.state?.isRightClickOnBuilding === true ||
            window.GcsApp?.state?.isBuildingHighlighted === true ||
            document.body.classList.contains("gcs-building-selected")
        );

        if ((isValid3DBuildingTileset || isBuildingHighlightLayerActive) && window.GcsApp?.state?.lastRightClickRoofHeight > 0) {
            roofBaseHeightToSave = parseFloat(window.GcsApp.state.lastRightClickRoofHeight);
            isActuallyBuilding = true;
        } else if (scene.globe) {
            var cartoTmp = new Cesium.Cartographic(Cesium.Math.toRadians(numLon), Cesium.Math.toRadians(numLat));
            var exactGroundHeight = Math.round(scene.globe.getHeight(cartoTmp) || 0);
            if (exactGroundHeight <= 0 || isNaN(exactGroundHeight)) {
                isGcsMousePickingError = true;
            } else {
                roofBaseHeightToSave = exactGroundHeight;
                isActuallyBuilding = false;
                window.GcsApp.state.isRightClickOnBuilding = false;
            }
        }

        roofBaseHeightToSave = Math.round(roofBaseHeightToSave);
        if (isNaN(roofBaseHeightToSave) || roofBaseHeightToSave < 0 || roofBaseHeightToSave > 2000) {
            isGcsMousePickingError = true;
        }
    }

    if (isGcsMousePickingError) {
        var oldMouseToast = document.getElementById("gcs_mouse_error_toast");
        if (oldMouseToast) oldMouseToast.remove();
        var mouseToast = document.createElement("div");
        mouseToast.id = "gcs_mouse_error_toast";
        mouseToast.style.cssText = "position: fixed; left: " + (targetPixelX + 15) + "px; top: " + (targetPixelY + 15) + "px; background: rgba(239, 83, 80, 0.98); color: #ffffff; padding: 10px 18px; border-radius: 4px; font-family: 'Malgun Gothic', sans-serif; font-size: 13px; font-weight: bold; z-index: 100000000; box-shadow: 0 4px 12px rgba(0,0,0,0.4); border: 1px solid #ff3333; pointer-events: none;";
        mouseToast.innerHTML = "⚠️ 공중부양 유령 좌표 감지: 자동 등록이 무효화되었습니다.";
        document.body.appendChild(mouseToast);
        setTimeout(function () { if (mouseToast) mouseToast.remove(); }, 2500);
        scene.requestRender();
        return;
    }

    var computedCameraDesignAlt = roofBaseHeightToSave + 10;
    var dynamicBuildingName = isActuallyBuilding ? "3D 건물 아파트 공역 옥상" : "자연 지표면 평지 공역";
    var targetNodeId = "WP_TEMP";

    var isHomeOrPort = (currentAction.indexOf("home") !== -1 || currentAction.indexOf("newport") !== -1);
    var isNewPortMode = (currentAction.indexOf("newport") !== -1);

    if (isHomeOrPort) {
        targetNodeId = "Home";
        computedCameraDesignAlt = roofBaseHeightToSave + 10;
    } else {
        computedCameraDesignAlt = window.getGcsDestinationAltitude ? window.getGcsDestinationAltitude(roofBaseHeightToSave) : (roofBaseHeightToSave + 39);
        if (currentAction.indexOf("destination") !== -1) {
            targetNodeId = "Destination";
            dynamicBuildingName = isActuallyBuilding ? "3D 건물 인프라 공역 목적지" : "최종 자율 항행 목적지 공역";
        } else {
            var existingWpCount = list.filter(function (item) { return item && (item.id.startsWith("WP_") || item.id.startsWith("WP_TEMP")); }).length;
            targetNodeId = "WP_" + (existingWpCount + 1);
            dynamicBuildingName = isActuallyBuilding ? "3D 건물 비율 연동 순항 공역" : "지면 기반 비율 연동 순항 공역";
        }
    }

    computedCameraDesignAlt = Math.round(computedCameraDesignAlt);

    var currentCamHeight = 26;
    var currentCamPitch = 10;
    if (mainViewer && mainViewer.camera) {
        var camAlt = mainViewer.camera.positionCartographic ? mainViewer.camera.positionCartographic.height : (roofBaseHeightToSave + 26);
        currentCamHeight = Math.max(5, Math.round(camAlt - roofBaseHeightToSave));
        var rawPitchDeg = Math.abs(Math.round(Cesium.Math.toDegrees(mainViewer.camera.pitch)));
        currentCamPitch = Math.max(1, Math.min(89, rawPitchDeg || 10));
    }

    var nodeData = {
        id: targetNodeId,
        portName: isNewPortMode ? "#라인" : "홈카드",
        isHomeCard: !isNewPortMode,
        lon: numLon,
        lat: numLat,
        alt: computedCameraDesignAlt,
        roofBase: roofBaseHeightToSave,
        camHeight: currentCamHeight,
        camPitch: currentCamPitch,
        address: dynamicBuildingName,
        isBuilding: isActuallyBuilding,
        heading_deg: currentScreenHeadingDeg,
        heading_H: Cesium.Math.toRadians(currentScreenHeadingDeg)
    };

    if (isHomeOrPort) {
        list = list.filter(function (item) { return item && item.id !== "Home"; });
        list.unshift(nodeData);
    } else if (currentAction.indexOf("destination") !== -1) {
        if (typeof window.clearGcsSimulationResiduals === "function") window.clearGcsSimulationResiduals();
        list = list.filter(function (item) { return item && item.id !== "Destination"; });
        list.push(nodeData);
    } else {
        var isAlreadyExist = list.some(function (n) { return Math.abs(n.lon - numLon) < 0.000001 && Math.abs(n.lat - numLat) < 0.000001; });
        if (!isAlreadyExist) list.push(nodeData);
    }

    var cleanList = [];
    var homeNode = list.find(function (n) { return n && n.id === "Home"; });
    if (homeNode) cleanList.push(homeNode);

    var rawWaypoints = list.filter(function (n) { return n && n.id !== "Home" && n.id !== "Destination"; });
    var wpCounter = 1;
    rawWaypoints.forEach(function (node) {
        var dynamicWpAlt = window.getGcsDestinationAltitude ? window.getGcsDestinationAltitude(node.roofBase) : node.alt;
        cleanList.push({
            id: "WP_" + wpCounter++,
            lon: node.lon,
            lat: node.lat,
            alt: dynamicWpAlt,
            roofBase: node.roofBase,
            address: node.address || "자연 지표면 평지 공역",
            isBuilding: node.isBuilding
        });
    });

    var destinationNode = list.find(function (n) { return n && n.id === "Destination"; });
    if (destinationNode) cleanList.push(destinationNode);

    window.GcsApp.state.waypointList = cleanList;
    window.waypointList = cleanList;
    window.gcsUserManualAltOverrideLock = true;

    if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
    if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();

    // 홈/새포트 설정 시 해당 위치로 카메라 포커스 및 새포트 입력창 포커스
    // if (isHomeOrPort) {
    //     if (typeof window.focusGcsNodeOnMap === "function") {
    //         window.focusGcsNodeOnMap(numLon, numLat, roofBaseHeightToSave, currentScreenHeadingDeg);
    //     }
    //     if (isNewPortMode) {
    //         setTimeout(function () {
    //             var portInput = document.getElementById("gcs_port_name_input");
    //             if (portInput) {
    //                 portInput.focus();
    //                 portInput.select();
    //             }
    //         }, 100);
    //     }
    // }

    scene.requestRender();
};

(function bindVwInitCallbackWhenReady() {
    if (typeof vw === "undefined" || !vw) {
        setTimeout(bindVwInitCallbackWhenReady, 100);
        return;
    }
    vw.ws3dInitCallBack = function () {
        window.viewer = ws3d.viewer;
        var scene = ws3d.viewer.scene;
        var handler = new Cesium.ScreenSpaceEventHandler(scene.canvas);

        scene.canvas.addEventListener("contextmenu", function (e) {
            e.preventDefault(); e.stopPropagation(); return false;
        }, { passive: false });

        var resetGcsSelectedFeatureColor = function () {
            if (window.GcsApp.state.gcsSelectedFeature) {
                try {
                    if (window.GcsApp.state.gcsSelectedFeature.color) {
                        window.GcsApp.state.gcsSelectedFeature.color = Cesium.Color.WHITE;
                    }
                } catch (e) { }
                window.GcsApp.state.gcsSelectedFeature = null;
            }
            window.GcsApp.state.gcsHoveredFeature = null;
            window.GcsApp.state.isRightClickOnBuilding = false;
        };

        window.removeEventListener("keydown", window.gcsEscKeyHandler);
        window.gcsEscKeyHandler = function (e) {
            var ctxMenu = document.getElementById("gcs_context_menu");
            if (e.key === "Escape" || e.keyCode === 27) {
                if (ctxMenu) ctxMenu.style.display = "none";
                resetGcsSelectedFeatureColor();
                window.GcsApp.state.lastRightClickRoofHeight = 0;
                scene.requestRender();
                if (typeof window.gcsReportBuildingDataToScreen === "function") {
                    window.gcsReportBuildingDataToScreen(0, 0, 0);
                }
            }
        };
        window.addEventListener("keydown", window.gcsEscKeyHandler);

        if (scene.camera.moveStart) {
            scene.camera.moveStart.addEventListener(function () {
                var ctxMenu = document.getElementById("gcs_context_menu");
                if (ctxMenu && ctxMenu.style.display === "block") {
                    ctxMenu.style.display = "none";
                    scene.requestRender();
                }
            });
        }

        // 마우스 이동: 3D 건물 옥상 스냅 및 하이라이트
        handler.setInputAction(function (moveEvent) {
            if (!moveEvent.endPosition) return;
            var ctxMenu = document.getElementById("gcs_context_menu");
            if (ctxMenu && ctxMenu.style.display === "block") return;

            var pickedFeature = scene.pick(moveEvent.endPosition);
            var pickedCartesian = scene.pickPosition(moveEvent.endPosition);

            if (!Cesium.defined(pickedFeature) || !pickedFeature.primitive || (pickedFeature.primitive instanceof Cesium.Globe)) {
                document.body.style.cursor = "default";
                window.GcsApp.state.isMouseCurrentlyOnBuilding = false;
                if (window.GcsApp.state.gcsSelectedFeature) {
                    try { if (window.GcsApp.state.gcsSelectedFeature.color) window.GcsApp.state.gcsSelectedFeature.color = Cesium.Color.WHITE; } catch (e) { }
                    window.GcsApp.state.gcsSelectedFeature = null;
                }
                window.GcsApp.state.isRightClickOnBuilding = false;
                window.GcsApp.state.lastRightClickRoofHeight = 0;
                scene.requestRender();
                return;
            }

            if (Cesium.defined(pickedCartesian)) {
                document.body.style.cursor = "pointer";
                window.GcsApp.state.isMouseCurrentlyOnBuilding = true;
                window.GcsApp.state.isRightClickOnBuilding = true;

                var currentCarto = Cesium.Cartographic.fromCartesian(pickedCartesian);
                var rawLon = Cesium.Math.toDegrees(currentCarto.longitude);
                var rawLat = Cesium.Math.toDegrees(currentCarto.latitude);
                var baseTerrainHeight = scene.globe ? (scene.globe.getHeight(currentCarto) || 0) : 0;
                var targetRoofHeight = currentCarto.height;

                var rayOrigin = Cesium.Cartesian3.fromDegrees(rawLon, rawLat, Math.max(currentCarto.height, baseTerrainHeight) + 200.0);
                var rayDirection = Cesium.Cartesian3.normalize(
                    Cesium.Cartesian3.subtract(Cesium.Cartesian3.fromDegrees(rawLon, rawLat, Math.max(currentCarto.height, baseTerrainHeight)), rayOrigin, new Cesium.Cartesian3()),
                    new Cesium.Cartesian3()
                );
                var exactIntersection = scene.pickFromRay(new Cesium.Ray(rayOrigin, rayDirection), [pickedFeature.primitive]);

                if (Cesium.defined(exactIntersection) && Cesium.defined(exactIntersection.position)) {
                    var intersectionCarto = Cesium.Cartographic.fromCartesian(exactIntersection.position);
                    if (intersectionCarto.height >= currentCarto.height && intersectionCarto.height < baseTerrainHeight + 160.0) {
                        targetRoofHeight = intersectionCarto.height;
                    }
                }

                if (targetRoofHeight > baseTerrainHeight + 160.0 || targetRoofHeight <= baseTerrainHeight) {
                    targetRoofHeight = (currentCarto.height > baseTerrainHeight && currentCarto.height < baseTerrainHeight + 160.0)
                        ? currentCarto.height
                        : baseTerrainHeight + 45.0;
                }

                window.GcsApp.state.lastRightClickLon = rawLon;
                window.GcsApp.state.lastRightClickLat = rawLat;
                window.GcsApp.state.lastRightClickRoofLon = rawLon;
                window.GcsApp.state.lastRightClickRoofLat = rawLat;
                window.GcsApp.state.lastRightClickRoofHeight = Math.round(targetRoofHeight);

                if (window.GcsApp.state.gcsSelectedFeature && window.GcsApp.state.gcsSelectedFeature !== pickedFeature) {
                    try { if (window.GcsApp.state.gcsSelectedFeature.color) window.GcsApp.state.gcsSelectedFeature.color = Cesium.Color.WHITE; } catch (e) { }
                }
                window.GcsApp.state.gcsSelectedFeature = pickedFeature;
                try { if (pickedFeature.color) pickedFeature.color = Cesium.Color.YELLOW.withAlpha(0.5); } catch (err) { }

                scene.frameState.requiresRender = true;
                scene.requestRender();

                if (typeof window.gcsReportBuildingDataToScreen === "function") {
                    window.gcsReportBuildingDataToScreen(rawLon, rawLat, targetRoofHeight);
                }
            }
        }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

        // 좌클릭: 3D 건물 옥상면 선택 락온
        handler.setInputAction(function (clickEvent) {
            if (!clickEvent.position) return;
            if (window.gcsDroneLiveState && window.gcsDroneLiveState.isTakeoffConfirmedGuard === true) return;

            var ctxMenu = document.getElementById("gcs_context_menu");
            if (ctxMenu) ctxMenu.style.display = "none";

            var pickedFeature = scene.pick(clickEvent.position);
            var pickedCartesian = scene.pickPosition(clickEvent.position);
            if (!Cesium.defined(pickedCartesian)) {
                pickedCartesian = scene.camera.pickEllipsoid(clickEvent.position, scene.globe.ellipsoid);
            }

            if (Cesium.defined(pickedFeature) && pickedFeature.primitive && !(pickedFeature.primitive instanceof Cesium.Globe) && Cesium.defined(pickedCartesian)) {
                var surfaceNormal = scene.globe.ellipsoid.geodeticSurfaceNormal(pickedCartesian, new Cesium.Cartesian3());
                var tilesetNormal = undefined;
                try {
                    if (typeof scene.pickNormal === "function") tilesetNormal = scene.pickNormal(clickEvent.position);
                } catch (e) { tilesetNormal = undefined; }

                var isRoofSurface = false;
                if (Cesium.defined(tilesetNormal)) {
                    if (Cesium.Cartesian3.dot(surfaceNormal, tilesetNormal) > 0.85) isRoofSurface = true;
                } else {
                    var cartographic = Cesium.Cartographic.fromCartesian(pickedCartesian);
                    var pureTerrainHeight = scene.globe.getHeight(cartographic) || 0;
                    if (cartographic.height > pureTerrainHeight + 3.0) isRoofSurface = true;
                }

                if (!isRoofSurface) {
                    resetGcsSelectedFeatureColor();
                    scene.frameState.requiresRender = true;
                    scene.requestRender();
                    return;
                }

                resetGcsSelectedFeatureColor();
                window.GcsApp.state.gcsSelectedFeature = pickedFeature;
                window.GcsApp.state.isRightClickOnBuilding = true;

                var finalCarto = Cesium.Cartographic.fromCartesian(pickedCartesian);
                var rawLon = Cesium.Math.toDegrees(finalCarto.longitude);
                var rawLat = Cesium.Math.toDegrees(finalCarto.latitude);

                window.GcsApp.state.lastRightClickLon = rawLon;
                window.GcsApp.state.lastRightClickLat = rawLat;
                window.GcsApp.state.lastRightClickRoofLon = rawLon;
                window.GcsApp.state.lastRightClickRoofLat = rawLat;
                window.GcsApp.state.lastRightClickRoofHeight = finalCarto.height;

                try { if (pickedFeature.color) pickedFeature.color = Cesium.Color.YELLOW.withAlpha(0.45); } catch (err) { }
                scene.frameState.requiresRender = true;
                scene.requestRender();
                if (typeof window.gcsReportBuildingDataToScreen === "function") {
                    window.gcsReportBuildingDataToScreen(rawLon, rawLat, finalCarto.height);
                }
            } else {
                resetGcsSelectedFeatureColor();
                scene.frameState.requiresRender = true;
                scene.requestRender();
            }
        }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

        // 우클릭: 컨텍스트 메뉴 (홈/경유지/목적지)
        handler.setInputAction(function (rightClickEvent) {
            if (!rightClickEvent.position) return;
            var contextMousePosition = rightClickEvent.position;
            var ctxMenu = document.getElementById("gcs_context_menu");
            if (!ctxMenu) return;

            var pickedFeature = scene.pick(contextMousePosition);
            var isTargetIsBuilding = Cesium.defined(pickedFeature) && pickedFeature.primitive && !(pickedFeature.primitive instanceof Cesium.Globe);
            var canvasRect = scene.canvas.getBoundingClientRect();

            if (isTargetIsBuilding) {
                if (window.GcsApp.state.isRightClickOnBuilding !== true || pickedFeature !== window.GcsApp.state.gcsSelectedFeature) {
                    ctxMenu.style.display = "none";
                    return;
                }

                ctxMenu.style.position = "fixed";
                ctxMenu.style.left = (canvasRect.left + contextMousePosition.x) + "px";
                ctxMenu.style.top = (canvasRect.top + contextMousePosition.y) + "px";
                ctxMenu.style.display = "block";
                ctxMenu.style.zIndex = "999999";

                var menuItems = ctxMenu.children;
                for (var i = 0; i < menuItems.length; i++) {
                    let item = menuItems[i];
                    item.style.cursor = "pointer";
                    var text = item.textContent || "";
                    if (text.includes("홈") || i === 0) {
                        item.onclick = function (e) {
                            e.stopPropagation();
                            window.triggerGcsCommand(window.GcsApp.state.lastRightClickRoofLon, window.GcsApp.state.lastRightClickRoofLat, "home");
                            resetGcsSelectedFeatureColor(); ctxMenu.style.display = "none";
                            scene.frameState.requiresRender = true; scene.requestRender();
                        };
                    } else if (text.includes("경유지") || i === 1) {
                        item.onclick = function (e) {
                            e.stopPropagation();
                            window.triggerGcsCommand(window.GcsApp.state.lastRightClickRoofLon, window.GcsApp.state.lastRightClickRoofLat, "waypoint");
                            resetGcsSelectedFeatureColor(); ctxMenu.style.display = "none";
                            scene.frameState.requiresRender = true; scene.requestRender();
                        };
                    } else if (text.includes("목적지") || text.includes("Destination") || i === 2) {
                        item.onclick = function (e) {
                            e.stopPropagation();
                            window.triggerGcsCommand(window.GcsApp.state.lastRightClickRoofLon, window.GcsApp.state.lastRightClickRoofLat, "destination");
                            resetGcsSelectedFeatureColor(); ctxMenu.style.display = "none";
                            scene.frameState.requiresRender = true; scene.requestRender();
                        };
                    }
                }
                scene.requestRender();
            } else {
                var pickedCartesian = scene.pickPosition(contextMousePosition);
                if (!Cesium.defined(pickedCartesian)) pickedCartesian = scene.camera.pickEllipsoid(contextMousePosition, scene.globe.ellipsoid);
                if (Cesium.defined(pickedCartesian)) {
                    var cartographic = Cesium.Cartographic.fromCartesian(pickedCartesian);
                    var rawLon = Cesium.Math.toDegrees(cartographic.longitude);
                    var rawLat = Cesium.Math.toDegrees(cartographic.latitude);
                    if (!isNaN(rawLon) && !isNaN(rawLat) && rawLon !== 0 && rawLat !== 0) {
                        window.GcsApp.state.lastRightClickLon = rawLon;
                        window.GcsApp.state.lastRightClickLat = rawLat;
                        window.GcsApp.state.isRightClickOnBuilding = false;
                        window.GcsApp.state.lastRightClickRoofHeight = 0;

                        ctxMenu.style.position = "fixed";
                        ctxMenu.style.left = (canvasRect.left + contextMousePosition.x) + "px";
                        ctxMenu.style.top = (canvasRect.top + contextMousePosition.y) + "px";
                        ctxMenu.style.display = "block";
                        ctxMenu.style.zIndex = "999999";

                        var menuItems = ctxMenu.children;
                        for (var i = 0; i < menuItems.length; i++) {
                            let item = menuItems[i];
                            var text = item.textContent || "";
                            if (text.includes("홈") || i === 0) {
                                item.onclick = function (e) { e.stopPropagation(); window.triggerGcsCommand(window.GcsApp.state.lastRightClickLon, window.GcsApp.state.lastRightClickLat, "home"); ctxMenu.style.display = "none"; };
                            } else if (text.includes("경유지") || i === 1) {
                                item.onclick = function (e) { e.stopPropagation(); window.triggerGcsCommand(window.GcsApp.state.lastRightClickLon, window.GcsApp.state.lastRightClickLat, "waypoint"); ctxMenu.style.display = "none"; };
                            } else if (text.includes("목적지") || i === 2) {
                                item.onclick = function (e) { e.stopPropagation(); window.triggerGcsCommand(window.GcsApp.state.lastRightClickLon, window.GcsApp.state.lastRightClickLat, "destination"); ctxMenu.style.display = "none"; };
                            }
                        }
                        scene.requestRender();
                    }
                }
            }
        }, Cesium.ScreenSpaceEventType.RIGHT_CLICK);

        scene.canvas.addEventListener("mousedown", function (e) {
            var m = document.getElementById("gcs_context_menu");
            if (m && e.button === 0) { m.style.display = "none"; scene.requestRender(); }
        });
    };
})();


// 카메라 이동 종료 시 3D 파이프라인 안전 갱신
(function () {
    var gcsLastBindedViewer = null;
    var gcsCameraMoveEndEventListener = function () {
        if (window.gcsDroneLiveState &&
            (window.gcsDroneLiveState.isTakeoffConfirmedGuard === true || window.gcsDroneLiveState.isTakeoffConfirmedGuard === false)) {
            return;
        }
        if (typeof window.rebuildGcsPipelineAndLabels === "function") {
            window.rebuildGcsPipelineAndLabels();
        }
    };

    setInterval(function () {
        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.scene) {
            var currentViewer = ws3d.viewer;
            if (gcsLastBindedViewer !== currentViewer) {
                if (gcsLastBindedViewer && gcsLastBindedViewer.camera && gcsLastBindedViewer.camera.moveEnd) {
                    try { gcsLastBindedViewer.camera.moveEnd.removeEventListener(gcsCameraMoveEndEventListener); } catch (e) { }
                }
                gcsLastBindedViewer = currentViewer;
                if (currentViewer.camera && currentViewer.camera.moveEnd) {
                    currentViewer.camera.moveEnd.addEventListener(gcsCameraMoveEndEventListener);
                }
                if (typeof window.rebuildGcsPipelineAndLabels === "function") {
                    window.rebuildGcsPipelineAndLabels();
                }
            }
        }
    }, 400);
})();

// =========================================================================
// 7. 카메라 포커스, 홈 저장, 고도 산출 및 경로 최적화
// =========================================================================
// [map_3d.js 원본 수정] window.focusGcsNodeOnMap 교체
window.focusGcsNodeOnMap = function (lon, lat, baseHeight, customHeadingDeg) {
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
    var mainViewer = ws3d.viewer;
    var numLon = parseFloat(lon);
    var numLat = parseFloat(lat);
    var floorH = parseFloat(baseHeight) || 0;
    if (isNaN(numLon) || isNaN(numLat)) return;

    var list = window.GcsApp?.state?.waypointList || [];
    var targetNode = list.find(function (n) {
        return n && Math.abs(parseFloat(n.lon) - numLon) < 0.00001 && Math.abs(parseFloat(n.lat) - numLat) < 0.00001;
    });

    // 1순위: 현재 카드 input에 적혀있는 값, 2순위: 노드에 저장된 값
    var hInput = document.getElementById("gcs_port_cam_height");
    var pInput = document.getElementById("gcs_port_cam_pitch");
    var hdgInput = document.getElementById("gcs_port_cam_heading");

    var activeHeadingDeg = (typeof customHeadingDeg === "number" && !isNaN(customHeadingDeg))
        ? customHeadingDeg
        : ((targetNode && targetNode.id === "Home" && hdgInput && !isNaN(parseFloat(hdgInput.value)))
            ? parseFloat(hdgInput.value)
            : ((targetNode && targetNode.heading_deg !== undefined) ? parseFloat(targetNode.heading_deg) : Cesium.Math.toDegrees(mainViewer.camera.heading)));

    var targetCamHeight = (targetNode && targetNode.id === "Home" && hInput && !isNaN(parseFloat(hInput.value)))
        ? parseFloat(hInput.value)
        : ((targetNode && targetNode.camHeight !== undefined) ? parseFloat(targetNode.camHeight) : 26);

    var targetCamPitch = (targetNode && targetNode.id === "Home" && pInput && !isNaN(parseFloat(pInput.value)))
        ? Math.abs(parseFloat(pInput.value))
        : ((targetNode && targetNode.camPitch !== undefined) ? Math.abs(parseFloat(targetNode.camPitch)) : 10);

    // sim-manager.js의 applyCameraViewForPort가 있으면 동일한 함수로 이동 (초기로딩/카드클릭 시점 통일)
    if (typeof window.applyCameraViewForPort === "function") {
        window.applyCameraViewForPort(numLon, numLat, floorH, targetCamHeight, targetCamPitch, activeHeadingDeg, false);
        return;
    }

    mainViewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    var activeHeading = Cesium.Math.toRadians(activeHeadingDeg);
    var pitchRad = Cesium.Math.toRadians(-targetCamPitch);
    var backDistMeters = Math.max(15, Math.min(90, targetCamHeight / Math.tan(Math.max(Cesium.Math.toRadians(12), Math.abs(pitchRad)))));
    var metersPerDegLat = 111320.0;
    var metersPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(numLat));

    mainViewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(
            numLon - (backDistMeters * Math.sin(activeHeading)) / metersPerDegLon,
            numLat - (backDistMeters * Math.cos(activeHeading)) / metersPerDegLat,
            floorH + targetCamHeight
        ),
        orientation: { heading: activeHeading, pitch: pitchRad, roll: 0.0 },
        duration: 0.5
    });
};

window.saveGcsHomeCardDirectly = function () {
    var list = window.GcsApp?.state?.waypointList || window.waypointList || [];
    var homeNode = list.find(function (n) { return n && String(n.id).toLowerCase() === "home"; });
    if (!homeNode) return;

    var homeSavePayload = {
        id: "Home",
        lon: parseFloat(homeNode.lon),
        lat: parseFloat(homeNode.lat),
        alt: parseFloat(homeNode.alt) || 150,
        roofBase: Math.round(parseFloat(homeNode.roofBase) || 0),
        calculatedRoofHeight: Math.round(parseFloat(homeNode.roofBase) || 0),
        address: homeNode.address || "사용자 설정 락온 공역 출발지",
        heading_deg: homeNode.heading_deg || 0
    };
    localStorage.setItem("gcs_permanent_home_lock", JSON.stringify(homeSavePayload));

    var saveBtn = document.querySelector("#card_waypoint_Home .gcs-home-save-btn");
    if (saveBtn) {
        saveBtn.innerHTML = "✅ 저장됨";
        saveBtn.style.background = "#2ecc71";
        saveBtn.style.color = "#fff";
        setTimeout(function () {
            saveBtn.innerHTML = "💾 저장";
            saveBtn.style.background = "#f1c40f";
            saveBtn.style.color = "#000";
        }, 1200);
    }
};

window.getGcsDestinationAltitude = function (baseFloorHeight) {
    var currentPanelReadingHeight = 150.0;
    if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
        var camHeight = ws3d.viewer.camera.positionCartographic.height;
        if (!isNaN(camHeight) && camHeight > 50) {
            currentPanelReadingHeight = Math.round(camHeight * 0.4);
        }
    }
    var infoBarEl = document.getElementById("vmap_info_bar") || document.querySelector(".cesium-viewer-bottom");
    var allHtmlTexts = document.body.innerText || "";
    if (infoBarEl && infoBarEl.innerText.indexOf("내려다보는") !== -1) {
        var barMatch = infoBarEl.innerText.match(/내려다보는\s*높이\s*([\d\.]+)\s*m/i);
        if (barMatch && barMatch[1]) currentPanelReadingHeight = parseFloat(barMatch[1]);
    } else if (allHtmlTexts.indexOf("내려다보는 높이") !== -1) {
        var globalMatch = allHtmlTexts.match(/내려다보는\s*높이\s*([\d\.]+)\s*m/i);
        if (globalMatch && globalMatch[1]) currentPanelReadingHeight = parseFloat(globalMatch[1]);
    }
    if (isNaN(currentPanelReadingHeight) || currentPanelReadingHeight <= 5) {
        currentPanelReadingHeight = 150.0;
    }
    var activeRatio = parseFloat(window.GCS_LOOKING_DOWN_RATIO || GCS_LOOKING_DOWN_RATIO || 5);
    return Math.round(parseFloat(baseFloorHeight) + Math.round(currentPanelReadingHeight / activeRatio));
};

// 지형·건물 고도 최적화 코드 삭제:
// window.toggleGcsTerrainOptimization = function (isChecked) {
//     if (isChecked) {
//         window.runGcsRouteOptimization();
//     } else {
//         var list = window.GcsApp?.state?.waypointList || window.waypointList || [];
//         var cleaned = list.filter(function (n) { return n && !String(n.id).startsWith("WP_AUTO_"); });
//         window.GcsApp.state.waypointList = cleaned;
//         window.waypointList = cleaned;

//         var modal = document.getElementById("gcs_route_opt_choice_modal");
//         if (modal) modal.remove();

//         if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
//             var line = ws3d.viewer.entities.getById("GCS_3D_MAP_COMPASS_LINE");
//             if (line) ws3d.viewer.entities.remove(line);
//         }
//         if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
//         if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
//     }
// };


// window.runGcsRouteOptimization = function (forcedPlanMode) {
//     if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
//     var mainViewer = ws3d.viewer;
//     var scene = mainViewer.scene;

//     var list = window.GcsApp?.state?.waypointList || window.waypointList || [];
//     if (!Array.isArray(list) || list.length < 2) return;

//     var manualNodes = list.filter(function (n) { return n && !String(n.id).startsWith("WP_AUTO_"); });
//     var homeNode = manualNodes.find(function (n) { return String(n.id).toLowerCase() === "home"; }) || manualNodes[0];
//     var destNode = manualNodes.find(function (n) { return n.id === "Destination"; }) || manualNodes[manualNodes.length - 1];

//     var homeBaseH = Math.round(parseFloat(homeNode.roofBase) || 86);
//     var fenceAltInput = document.getElementById("sitl-p-FENCE_ALT_MAX");
//     var fenceLimitRel = fenceAltInput ? (parseFloat(fenceAltInput.value) || 150) : 150;
//     var legalMaxAmsl = homeBaseH + fenceLimitRel;

//     // 3D 건물(Tileset) + 지형(Terrain) 통합 최고 표고 샘플링 헬퍼
//     var sampleMaxSurfaceAmsl = function (lon, lat) {
//         var terrainH = scene.globe ? (scene.globe.getHeight(Cesium.Cartographic.fromDegrees(lon, lat)) || 86) : 86;
//         var maxH = terrainH;

//         try {
//             if (typeof scene.pickFromRay === "function") {
//                 var rayOrigin = Cesium.Cartesian3.fromDegrees(lon, lat, terrainH + 450.0);
//                 var rayTarget = Cesium.Cartesian3.fromDegrees(lon, lat, terrainH - 10.0);
//                 var rayDir = Cesium.Cartesian3.normalize(
//                     Cesium.Cartesian3.subtract(rayTarget, rayOrigin, new Cesium.Cartesian3()),
//                     new Cesium.Cartesian3()
//                 );
//                 var hit = scene.pickFromRay(new Cesium.Ray(rayOrigin, rayDir));
//                 if (Cesium.defined(hit) && Cesium.defined(hit.position)) {
//                     var hitCarto = Cesium.Cartographic.fromCartesian(hit.position);
//                     if (hitCarto && !isNaN(hitCarto.height) && hitCarto.height > maxH && hitCarto.height < terrainH + 400.0) {
//                         maxH = hitCarto.height;
//                     }
//                 }
//             }
//         } catch (e) { }

//         try {
//             if (scene.pickPositionSupported) {
//                 var probeCart = Cesium.Cartesian3.fromDegrees(lon, lat, terrainH + 50.0);
//                 var winPos = Cesium.SceneTransforms.wgs84ToWindowCoordinates(scene, probeCart);
//                 if (Cesium.defined(winPos)) {
//                     var pickedCart = scene.pickPosition(winPos);
//                     if (Cesium.defined(pickedCart)) {
//                         var pCarto = Cesium.Cartographic.fromCartesian(pickedCart);
//                         if (pCarto && !isNaN(pCarto.height) && pCarto.height > maxH && pCarto.height < terrainH + 400.0) {
//                             maxH = pCarto.height;
//                         }
//                     }
//                 }
//             }
//         } catch (e) { }

//         // 기존 sampleMaxSurfaceAmsl(lon, lat)의 return 직전에 아래 2줄 추가!
//         var wallObstacleH = getSidewalkWallHeightAt(lon, lat);
//         if (wallObstacleH > maxH) maxH = wallObstacleH;

//         return maxH;
//     };

//     // runGcsRouteOptimization 내부에 도로월 높이 반영 함수 추가
//     var getSidewalkWallHeightAt = function (lon, lat) {
//         var walls = window.gcsSidewalkWallSegments || [];
//         var maxWallH = 0;
//         var mLat = 111320.0;
//         var mLon = 111320.0 * Math.cos(Cesium.Math.toRadians(lat));

//         for (var w = 0; w < walls.length; w++) {
//             var pts = walls[w].points;
//             for (var p = 0; p < pts.length - 1; p++) {
//                 var a = pts[p], b = pts[p + 1];
//                 // 점(lon, lat)과 선분(a-b) 사이의 최단 수평 거리(m) 계산
//                 var px = (lon - a.lon) * mLon, py = (lat - a.lat) * mLat;
//                 var bx = (b.lon - a.lon) * mLon, by = (b.lat - a.lat) * mLat;
//                 var lenSq = bx * bx + by * by;
//                 var t = lenSq > 0 ? Math.max(0, Math.min(1, (px * bx + py * by) / lenSq)) : 0;
//                 var distM = Math.hypot(px - t * bx, py - t * by);

//                 // 도로월 반경 12m 이내를 지날 경우 해당 도로월 상단 높이(maxH) 반환
//                 if (distM <= 12.0) {
//                     var segTopH = Math.max(a.maxH, b.maxH);
//                     if (segTopH > maxWallH) maxWallH = segTopH;
//                 }
//             }
//         }
//         return maxWallH;
//     };

//     // 1. 경로상 최고점(위치+고도) 및 구간별 수평 우회 지점 탐색
//     var highestObstacleAmsl = homeBaseH;
//     var highestPeakInfo = {
//         afterIndex: 0,
//         lon: (parseFloat(homeNode.lon) + parseFloat(destNode.lon)) * 0.5,
//         lat: (parseFloat(homeNode.lat) + parseFloat(destNode.lat)) * 0.5,
//         height: homeBaseH
//     };

//     manualNodes.forEach(function (n, nIdx) {
//         var bH = Math.max(parseFloat(n.roofBase) || 0, sampleMaxSurfaceAmsl(parseFloat(n.lon), parseFloat(n.lat)));
//         if (bH > highestObstacleAmsl) {
//             highestObstacleAmsl = bH;
//             highestPeakInfo = {
//                 afterIndex: Math.min(nIdx, manualNodes.length - 2),
//                 lon: parseFloat(n.lon),
//                 lat: parseFloat(n.lat),
//                 height: bH
//             };
//         }
//     });

//     var detourWaypoints = [];
//     var detourCount = 0;

//     for (var i = 0; i < manualNodes.length - 1; i++) {
//         var pStart = manualNodes[i];
//         var pEnd = manualNodes[i + 1];
//         var sLon = parseFloat(pStart.lon), sLat = parseFloat(pStart.lat);
//         var eLon = parseFloat(pEnd.lon), eLat = parseFloat(pEnd.lat);

//         var mLat = 111320.0;
//         var mLon = 111320.0 * Math.cos(Cesium.Math.toRadians((sLat + eLat) * 0.5));
//         var dN = (eLat - sLat) * mLat;
//         var dE = (eLon - sLon) * mLon;
//         var segLen = Math.hypot(dN, dE) || 1.0;
//         var perpN = -dE / segLen;
//         var perpE = dN / segLen;

//         var steps = Math.max(16, Math.min(40, Math.ceil(segLen / 15.0)));
//         var blockedSample = null;

//         for (var step = 1; step < steps; step++) {
//             var ratio = step / steps;
//             var cLon = sLon + (eLon - sLon) * ratio;
//             var cLat = sLat + (eLat - sLat) * ratio;

//             var hCenter = sampleMaxSurfaceAmsl(cLon, cLat);
//             var hLeft = sampleMaxSurfaceAmsl(cLon + (perpE * 35.0) / mLon, cLat + (perpN * 35.0) / mLat);
//             var hRight = sampleMaxSurfaceAmsl(cLon - (perpE * 35.0) / mLon, cLat - (perpN * 35.0) / mLat);
//             var sampleH = Math.max(hCenter, hLeft, hRight);

//             // 경로상 최고점 기록 (방안 A에서 이 위치에 WP_AUTO_PEAK 생성)
//             if (sampleH > highestObstacleAmsl) {
//                 highestObstacleAmsl = sampleH;
//                 highestPeakInfo = {
//                     afterIndex: i,
//                     lon: cLon,
//                     lat: cLat,
//                     height: sampleH
//                 };
//             }

//             // 법정 고도 한도(legalMaxAmsl) 대비 여유고도 20m 미만 건물 감지 (방안 B 우회 대상)
//             if ((sampleH + 20.0) > legalMaxAmsl && !blockedSample) {
//                 blockedSample = { lon: cLon, lat: cLat, height: sampleH };
//             }
//         }

//         // 방안 B: 건물 관통 방지를 위한 수평 우회 WP 반드시 생성 (좌/우 110m 중 낮은 쪽 선택)
//         if (blockedSample) {
//             var offsetMeters = 110.0;
//             var leftLon = blockedSample.lon + (perpE * offsetMeters) / mLon;
//             var leftLat = blockedSample.lat + (perpN * offsetMeters) / mLat;
//             var rightLon = blockedSample.lon - (perpE * offsetMeters) / mLon;
//             var rightLat = blockedSample.lat - (perpN * offsetMeters) / mLat;

//             var leftH = sampleMaxSurfaceAmsl(leftLon, leftLat);
//             var rightH = sampleMaxSurfaceAmsl(rightLon, rightLat);
//             var useLeft = (leftH <= rightH);

//             detourCount++;
//             detourWaypoints.push({
//                 afterIndex: i,
//                 node: {
//                     id: "WP_AUTO_DETOUR_" + detourCount,
//                     lon: useLeft ? leftLon : rightLon,
//                     lat: useLeft ? leftLat : rightLat,
//                     roofBase: Math.round(useLeft ? leftH : rightH),
//                     address: "↪️ 건물 회피 우회 지점 #" + detourCount,
//                     isBuilding: false
//                 }
//             });
//         }
//     }

//     highestObstacleAmsl = Math.round(highestObstacleAmsl);

//     // 2. 방안 A(최고점 WP + 150m) 및 방안 B(우회 WP 삽입) 노드 구성
//     var buildPlanNodes = function (planMode) {
//         var origDestAlt = Math.round(parseFloat(destNode.alt) || (parseFloat(destNode.roofBase) + 35));
//         var planCruiseAlt;

//         if (planMode === "PLAN_A") {
//             // [방안 A] 경로 주변 최고점 기준 +150m
//             planCruiseAlt = Math.round(highestObstacleAmsl + 150);
//         } else {
//             // [방안 B] 법정 150m 한도 준수 + 우회 WP로 건물 회피
//             var safeClearanceAlt = highestObstacleAmsl + 25;
//             planCruiseAlt = Math.round(Math.min(legalMaxAmsl, Math.max(safeClearanceAlt, parseFloat(homeNode.alt) || 150)));
//         }

//         var resultNodes = [];
//         for (var idx = 0; idx < manualNodes.length; idx++) {
//             var n = Object.assign({}, manualNodes[idx]);
//             if (n.id === "Destination") continue;

//             n.alt = planCruiseAlt;
//             n.altitude_Z = planCruiseAlt;
//             resultNodes.push(n);

//             // [방안 A] 경로상 최고점 위치에 WP_AUTO_PEAK 반드시 추가
//             if (planMode === "PLAN_A" && highestPeakInfo.afterIndex === idx) {
//                 resultNodes.push({
//                     id: "WP_AUTO_PEAK",
//                     lon: highestPeakInfo.lon,
//                     lat: highestPeakInfo.lat,
//                     alt: planCruiseAlt,
//                     altitude_Z: planCruiseAlt,
//                     roofBase: Math.round(highestPeakInfo.height),
//                     address: "⛰️ 경로 최고점(" + Math.round(highestPeakInfo.height) + "m) +150m 돌파 WP",
//                     isBuilding: true
//                 });
//             }

//             // [방안 B] 감지된 우회 지점에 WP_AUTO_DETOUR 반드시 추가
//             if (planMode === "PLAN_B") {
//                 detourWaypoints.forEach(function (dw) {
//                     if (dw.afterIndex === idx) {
//                         var dNode = Object.assign({}, dw.node);
//                         dNode.alt = planCruiseAlt;
//                         dNode.altitude_Z = planCruiseAlt;
//                         resultNodes.push(dNode);
//                     }
//                 });
//             }
//         }

//         // 목적지 직상공까지 안전 순항 고도를 유지한 뒤 수직 하강
//         var lastLegAlt = resultNodes.length > 0 ? Math.round(parseFloat(resultNodes[resultNodes.length - 1].alt)) : planCruiseAlt;
//         if (lastLegAlt > origDestAlt) {
//             resultNodes.push({
//                 id: "WP_AUTO_GUARD",
//                 lon: parseFloat(destNode.lon),
//                 lat: parseFloat(destNode.lat),
//                 alt: lastLegAlt,
//                 altitude_Z: lastLegAlt,
//                 roofBase: parseFloat(destNode.roofBase) || 0,
//                 address: (destNode.address || "목적지") + " 직상공 수직 진입점",
//                 isBuilding: false,
//                 heading_deg: destNode.heading_deg || 0,
//                 heading_H: destNode.heading_H || 0
//             });
//         }

//         var finalDest = Object.assign({}, destNode);
//         finalDest.alt = origDestAlt;
//         finalDest.altitude_Z = origDestAlt;
//         resultNodes.push(finalDest);

//         return {
//             nodes: resultNodes,
//             cruiseAlt: planCruiseAlt,
//             relAlt: planCruiseAlt - homeBaseH,
//             detourCount: planMode === "PLAN_B" ? detourCount : 0
//         };
//     };

//     var planB = buildPlanNodes("PLAN_B");
//     var planA = buildPlanNodes("PLAN_A");

//     var applySelectedPlan = function (selectedMode) {
//         var chosen = (selectedMode === "PLAN_A") ? planA : planB;
//         window.gcsActiveOptPlanMode = selectedMode;
//         window.GcsApp.state.waypointList = chosen.nodes;
//         window.waypointList = chosen.nodes;
//         window.gcsAutoNodesPreparedGuard = true;

//         // 방안 A 선택 시 경로 고도/반경에 맞춰 지오펜스 상한 자동 확장
//         if (selectedMode === "PLAN_A") {
//             var maxDistMeters = 300;
//             chosen.nodes.forEach(function (n) {
//                 var d = Cesium.Cartesian3.distance(
//                     Cesium.Cartesian3.fromDegrees(parseFloat(homeNode.lon), parseFloat(homeNode.lat), 0),
//                     Cesium.Cartesian3.fromDegrees(parseFloat(n.lon), parseFloat(n.lat), 0)
//                 );
//                 if (d > maxDistMeters) maxDistMeters = d;
//             });

//             var altEl = document.getElementById("sitl-p-FENCE_ALT_MAX");
//             var radEl = document.getElementById("sitl-p-FENCE_RADIUS");
//             if (altEl && chosen.relAlt >= parseFloat(altEl.value || 150)) {
//                 altEl.value = Math.ceil((chosen.relAlt + 50) / 10) * 10;
//             }
//             if (radEl && maxDistMeters >= parseFloat(radEl.value || 300)) {
//                 radEl.value = Math.ceil((maxDistMeters + 200) / 100) * 100;
//             }
//             if (typeof window.sitl3dApplyInlineParams === "function") {
//                 window.sitl3dApplyInlineParams();
//             }
//         }

//         if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
//         if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
//         scene.requestRender();
//     };

//     var activeMode = forcedPlanMode || "PLAN_B";
//     applySelectedPlan(activeMode);

//     var oldModal = document.getElementById("gcs_route_opt_choice_modal");
//     if (oldModal) oldModal.remove();

//     var inlineContainer = document.getElementById("gcs_inline_opt_options_container");
//     if (inlineContainer) {
//         inlineContainer.style.display = "block";
//         inlineContainer.innerHTML = `
//             <div style="background:rgba(2,6,23,0.85); border:1px solid #334155; border-radius:6px; padding:7px 8px; font-family:'Malgun Gothic',sans-serif;">
//                 <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:5px;">
//                     <span style="color:#38bdf8; font-size:11px; font-weight:800;">🧭 경로 최적화 (최고점 ${highestObstacleAmsl}m 감지)</span>
//                     <button type="button" id="gcs_opt_inline_close_btn" style="background:none; border:none; color:#94a3b8; cursor:pointer; font-size:12px; padding:0; margin:0;">✕</button>
//                 </div>

//                 <div id="gcs_opt_card_B" style="border:1.5px solid #34d399; background:rgba(6,78,59,0.35); border-radius:5px; padding:6px 8px; margin-bottom:5px; cursor:pointer;">
//                     <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:2px;">
//                         <strong style="color:#34d399; font-size:11px;">🛡️ 방안 B: 법정 150m·우회 WP</strong>
//                         <span style="background:#059669; color:#fff; font-size:9.5px; padding:1px 5px; border-radius:3px;">DEFAULT</span>
//                     </div>
//                     <div style="font-size:10.5px; color:#cbd5e1; line-height:1.4;">
//                         • 순항고도: <b>${planB.cruiseAlt}m</b> (홈 대비 +${planB.relAlt}m / 한도 ${fenceLimitRel}m)<br>
//                         • 우회 WP 추가: <b>${planB.detourCount}개 지점</b> 자동 설계
//                     </div>
//                 </div>

//                 <div id="gcs_opt_card_A" style="border:1px solid #475569; background:rgba(30,41,59,0.6); border-radius:5px; padding:6px 8px; cursor:pointer;">
//                     <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:2px;">
//                         <strong style="color:#facc15; font-size:11px;">🚀 방안 A: 최고점 WP +150m 돌파</strong>
//                         <span style="background:#b45309; color:#fff; font-size:9.5px; padding:1px 5px; border-radius:3px;">직선최단</span>
//                     </div>
//                     <div style="font-size:10.5px; color:#cbd5e1; line-height:1.4;">
//                         • 순항고도: <b>${planA.cruiseAlt}m</b> (최고점 ${highestObstacleAmsl}m + 150m)<br>
//                         • 최고점 상공 <b>WP_AUTO_PEAK</b> 추가 설계
//                     </div>
//                 </div>
//             </div>
//         `;

//         var cardB = document.getElementById("gcs_opt_card_B");
//         var cardA = document.getElementById("gcs_opt_card_A");
//         var highlightSelected = function (mode) {
//             if (mode === "PLAN_B") {
//                 cardB.style.border = "1.5px solid #34d399";
//                 cardB.style.background = "rgba(6,78,59,0.4)";
//                 cardA.style.border = "1px solid #475569";
//                 cardA.style.background = "rgba(30,41,59,0.6)";
//             } else {
//                 cardA.style.border = "1.5px solid #facc15";
//                 cardA.style.background = "rgba(120,53,15,0.4)";
//                 cardB.style.border = "1px solid #475569";
//                 cardB.style.background = "rgba(30,41,59,0.6)";
//             }
//             if (typeof window.sitl3dSyncRouteSelector === "function") {
//                 window.sitl3dSyncRouteSelector(mode);
//             }
//         };

//         highlightSelected(activeMode);

//         cardB.onclick = function () {
//             applySelectedPlan("PLAN_B");
//             highlightSelected("PLAN_B");
//         };
//         cardA.onclick = function () {
//             applySelectedPlan("PLAN_A");
//             highlightSelected("PLAN_A");
//         };
//         document.getElementById("gcs_opt_inline_close_btn").onclick = function () {
//             inlineContainer.style.display = "none";
//         };
//     }
// };





// =========================================================================
// 8. Three.js 입체 관제 레이더 (HUD)
// =========================================================================
// window.GcsThreeRadar = window.GcsThreeRadar || {
//     scene: null, camera: null, renderer: null, flightLine: null,
//     droneMarker: null, droneVerticalLine: null, gridHelper: null,
//     isInitialized: false, useFallback2D: false,
//     cameraState: { isTargeting: false, theta: Math.PI / 4, phi: Math.PI / 3, radius: 70, lastMouseX: 0, lastMouseY: 0 },

//     init: function () {
//         if (this.isInitialized) return;
//         var canvas = document.getElementById("gcs_hud_minimap_canvas");
//         if (!canvas) return;
//         var width = canvas.clientWidth || 360;
//         var height = canvas.clientHeight || 150;

//         if (typeof THREE !== "undefined" && typeof THREE.Scene === "function") {
//             try {
//                 this.scene = new THREE.Scene();
//                 this.scene.background = new THREE.Color(0x0b0f19);
//                 this.camera = new THREE.PerspectiveCamera(45, width / height, 1, 1000);
//                 this.updateCameraPosition();
//                 this.renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
//                 this.renderer.setSize(width, height, false);
//                 this.gridHelper = new THREE.GridHelper(100, 20, 0x00ffcc, 0x233142);
//                 this.gridHelper.position.y = -20;
//                 this.scene.add(this.gridHelper);
//                 this.flightLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x3498db, linewidth: 3 }));
//                 this.scene.add(this.flightLine);
//                 this.droneVerticalLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: 0xff007f, dashSize: 1, gapSize: 1 }));
//                 this.scene.add(this.droneVerticalLine);
//                 this.droneMarker = new THREE.Mesh(new THREE.SphereGeometry(1.5, 16, 16), new THREE.MeshBasicMaterial({ color: 0xff007f }));
//                 this.scene.add(this.droneMarker);
//                 this.bindCameraInteractionEvents(canvas);
//                 this.useFallback2D = false;
//             } catch (err) {
//                 this.useFallback2D = true;
//             }
//         } else {
//             this.useFallback2D = true;
//         }
//         this.isInitialized = true;
//     },

//     updateCameraPosition: function () {
//         if (!this.camera) return;
//         var s = this.cameraState;
//         this.camera.position.set(
//             s.radius * Math.sin(s.phi) * Math.sin(s.theta),
//             s.radius * Math.cos(s.phi) + s.radius * 0.2,
//             s.radius * Math.sin(s.phi) * Math.cos(s.theta)
//         );
//         this.camera.lookAt(0, 0, 0);
//     },

//     bindCameraInteractionEvents: function (canvas) {
//         var self = this;
//         var s = this.cameraState;
//         canvas.addEventListener('mousedown', function (e) { s.isTargeting = true; s.lastMouseX = e.clientX; s.lastMouseY = e.clientY; });
//         window.addEventListener('mousemove', function (e) {
//             if (!s.isTargeting) return;
//             s.theta -= (e.clientX - s.lastMouseX) * 0.007;
//             s.phi -= (e.clientY - s.lastMouseY) * 0.007;
//             if (s.phi < 0.1) s.phi = 0.1;
//             if (s.phi > Math.PI / 2 + 0.2) s.phi = Math.PI / 2 + 0.2;
//             s.lastMouseX = e.clientX;
//             s.lastMouseY = e.clientY;
//             self.updateCameraPosition();
//         });
//         window.addEventListener('mouseup', function () { s.isTargeting = false; });
//         canvas.addEventListener('wheel', function (e) {
//             e.preventDefault();
//             s.radius += e.deltaY * 0.05;
//             if (s.radius < 20) s.radius = 20;
//             if (s.radius > 200) s.radius = 200;
//             self.updateCameraPosition();
//         }, { passive: false });
//     },

//     update: function (waypointList, liveLon, liveLat, liveAlt) {
//         var canvas = document.getElementById("gcs_hud_minimap_canvas");
//         if (!this.isInitialized || !canvas) return;

//         var activeList = (waypointList && waypointList.length > 0) ? waypointList : (window.GcsApp?.state?.waypointList || window.waypointList || []);
//         if (activeList.length === 0) return;

//         if (this.useFallback2D) {
//             this.renderFallback2D(canvas);
//             return;
//         }

//         var minLon = 180, maxLon = -180, minLat = 90, maxLat = -180;
//         var validNodesExist = false;

//         for (var m = 0; m < activeList.length; m++) {
//             var p = activeList[m];
//             if (!p || isNaN(parseFloat(p.lon)) || isNaN(parseFloat(p.lat))) continue;
//             var pLon = parseFloat(p.lon);
//             var pLat = parseFloat(p.lat);
//             if (pLon < minLon) minLon = pLon;
//             if (pLon > maxLon) maxLon = pLon;
//             if (pLat < minLat) minLat = pLat;
//             if (pLat > maxLat) maxLat = pLat;
//             validNodesExist = true;
//         }
//         if (!validNodesExist) return;

//         var lonSpan = (maxLon - minLon);
//         var latSpan = (maxLat - minLat);
//         if (isNaN(lonSpan) || lonSpan <= 0) lonSpan = 0.0001;
//         if (isNaN(latSpan) || latSpan <= 0) latSpan = 0.0001;

//         var to3DX = function (l) { return ((parseFloat(l) - minLon) / lonSpan) * 80 - 40; };
//         var to3DZ = function (t) { return ((parseFloat(t) - minLat) / latSpan) * 40 - 20; };
//         var to3DY = function (a) {
//             var clampedAlt = parseFloat(a);
//             if (isNaN(clampedAlt) || clampedAlt <= 0) clampedAlt = 150.0;
//             return -20 + (clampedAlt / 500) * 40;
//         };

//         var linePoints = [];
//         activeList.forEach(function (wp) {
//             if (!wp || isNaN(parseFloat(wp.lon)) || isNaN(parseFloat(wp.lat))) return;
//             var wx = to3DX(wp.lon), wz = to3DZ(wp.lat), wy = to3DY(wp.alt);
//             if (!isNaN(wx) && !isNaN(wy) && !isNaN(wz)) linePoints.push(wx, wy, wz);
//         });

//         if (linePoints.length >= 6 && this.flightLine && this.flightLine.geometry) {
//             this.flightLine.geometry.setAttribute('position', new THREE.Float32BufferAttribute(linePoints, 3));
//             this.flightLine.geometry.attributes.position.needsUpdate = true;
//             this.flightLine.geometry.computeBoundingSphere();
//         }

//         var currentDroneLon = (liveLon && liveLon !== 0 && !isNaN(parseFloat(liveLon))) ? parseFloat(liveLon) : parseFloat(activeList[0]?.lon || 126.9194);
//         var currentDroneLat = (liveLat && liveLat !== 0 && !isNaN(parseFloat(liveLat))) ? parseFloat(liveLat) : parseFloat(activeList[0]?.lat || 37.4608);
//         var currentDroneAlt = (liveAlt && liveAlt !== 0 && !isNaN(parseFloat(liveAlt))) ? parseFloat(liveAlt) : parseFloat(activeList[0]?.alt || 150.0);

//         var curX = to3DX(currentDroneLon), curY = to3DY(currentDroneAlt), curZ = to3DZ(currentDroneLat);
//         if (!isNaN(curX) && !isNaN(curY) && !isNaN(curZ)) {
//             if (this.droneMarker) this.droneMarker.position.set(curX, curY, curZ);
//             if (this.droneVerticalLine && this.droneVerticalLine.geometry) {
//                 this.droneVerticalLine.geometry.setAttribute('position', new THREE.Float32BufferAttribute([curX, curY, curZ, curX, -20, curZ], 3));
//                 this.droneVerticalLine.geometry.attributes.position.needsUpdate = true;
//                 this.droneVerticalLine.geometry.computeBoundingSphere();
//             }
//         }

//         if (this.renderer && this.scene && this.camera) {
//             this.renderer.clear();
//             this.renderer.render(this.scene, this.camera);
//         }
//     },

//     renderFallback2D: function (canvas) {
//         var ctx = canvas.getContext("2d");
//         if (!ctx) return;
//         ctx.clearRect(0, 0, canvas.width, canvas.height);
//         ctx.fillStyle = "#0b0f19";
//         ctx.fillRect(0, 0, canvas.width, canvas.height);
//     },

//     resize: function () {
//         var canvas = document.getElementById("gcs_hud_minimap_canvas");
//         if (!this.isInitialized || this.useFallback2D || !this.renderer || !canvas) return;
//         this.camera.aspect = canvas.clientWidth / canvas.clientHeight;
//         this.camera.updateProjectionMatrix();
//         this.renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
//     }
// };

// =========================================================================
// 8. 본화면 연동 수직(-90°) 탑뷰 HUD 렌더러
// =========================================================================
window.GcsThreeRadar = {
    hudViewer: null,
    isInitialized: false,
    zoomOffset: 35.0, // 기본 확대 고도 (드론 위 35m 상공에서 초근접 관제)

    init: function () {
        var oldCanvas = document.getElementById("gcs_hud_minimap_canvas");
        if (!oldCanvas) return;

        var hudBox = document.getElementById("gcs_hud_2d_map_box");
        if (!hudBox) {
            hudBox = document.createElement("div");
            hudBox.id = "gcs_hud_2d_map_box";
            oldCanvas.parentNode.insertBefore(hudBox, oldCanvas.nextSibling);
        }
        oldCanvas.style.setProperty("display", "none", "important");
        hudBox.style.cssText = "width:100%; height:calc(100% - 38px); position:relative; overflow:hidden; background:#0b1120; display:block;";

        if (this.isInitialized && this.hudViewer) {
            this.hudViewer.resize();
            return;
        }
        if (typeof Cesium === "undefined") return;

        try {
            var vworldKey = window.GcsApp?.CONFIG?.VWORLD_API_KEY || VWORLD_KEY;
            var satProvider = new Cesium.UrlTemplateImageryProvider({
                url: "https://api.vworld.kr/req/wmts/1.0.0/" + vworldKey + "/Satellite/{z}/{y}/{x}.jpeg",
                minimumLevel: 6,
                maximumLevel: 19,
                // 한반도 영역(경도 124~132, 위도 33~43) 밖의 타일 요청을 차단하여 500 에러 로그 방지
                rectangle: Cesium.Rectangle.fromDegrees(124.0, 33.0, 132.0, 43.0)
            });

            this.hudViewer = new Cesium.Viewer(hudBox, {
                imageryProvider: satProvider,
                baseLayerPicker: false,
                geocoder: false,
                homeButton: false,
                sceneModePicker: false,
                navigationHelpButton: false,
                animation: false,
                timeline: false,
                fullscreenButton: false,
                infoBox: false,
                selectionIndicator: false,
                creditContainer: document.createElement("div"),
                sceneMode: Cesium.SceneMode.SCENE3D
            });

            // 기본 마우스 드래그/회전은 잠그고, 마우스 휠(스크롤) 줌만 전용 핸들러로 연결
            var ctrl = this.hudViewer.scene.screenSpaceCameraController;
            ctrl.enableRotate = false;
            ctrl.enableTilt = false;
            ctrl.enableLook = false;
            ctrl.enableZoom = false;

            var self = this;

            // [추가] HUD 창 위에서 마우스 휠 스크롤로 줌인 / 줌아웃 (최소 15m ~ 최대 400m)
            hudBox.addEventListener("wheel", function (e) {
                e.preventDefault();
                e.stopPropagation();
                var step = Math.max(5.0, self.zoomOffset * 0.15);
                if (e.deltaY < 0) {
                    self.zoomOffset = Math.max(15.0, self.zoomOffset - step); // 휠 위로: 줌인(확대)
                } else {
                    self.zoomOffset = Math.min(400.0, self.zoomOffset + step); // 휠 아래로: 줌아웃(축소)
                }
                self.update();
            }, { passive: false });

            // 1) 비행경로선
            this.hudViewer.entities.add({
                polyline: {
                    positions: new Cesium.CallbackProperty(function () {
                        var list = window.GcsApp?.state?.waypointList || window.waypointList || [];
                        return list
                            .filter(function (w) { return w && !isNaN(parseFloat(w.lon)) && !isNaN(parseFloat(w.lat)); })
                            .map(function (w) { return Cesium.Cartesian3.fromDegrees(parseFloat(w.lon), parseFloat(w.lat), 15); });
                    }, false),
                    width: 3,
                    material: Cesium.Color.SPRINGGREEN
                }
            });

            // 2) 기체 기수 방향 화살표 (초근접 확대에 맞춰 길이 10m로 정밀 조정)
            this.hudViewer.entities.add({
                polyline: {
                    positions: new Cesium.CallbackProperty(function () {
                        var st = self.getLiveState();
                        var p1 = Cesium.Cartesian3.fromDegrees(st.lon, st.lat, 20);
                        var mLat = 111320.0;
                        var mLon = 111320.0 * Math.cos(Cesium.Math.toRadians(st.lat));
                        var p2 = Cesium.Cartesian3.fromDegrees(
                            st.lon + (10.0 * Math.sin(st.heading)) / mLon,
                            st.lat + (10.0 * Math.cos(st.heading)) / mLat,
                            20
                        );
                        return [p1, p2];
                    }, false),
                    width: 5,
                    material: new Cesium.PolylineArrowMaterialProperty(Cesium.Color.YELLOW)
                }
            });

            // 3) 드론 현재 위치 마커
            this.hudViewer.entities.add({
                position: new Cesium.CallbackProperty(function () {
                    var st = self.getLiveState();
                    return Cesium.Cartesian3.fromDegrees(st.lon, st.lat, 25);
                }, false),
                point: {
                    pixelSize: 9,
                    color: Cesium.Color.DEEPPINK,
                    outlineColor: Cesium.Color.WHITE,
                    outlineWidth: 2
                }
            });

            this.isInitialized = true;
            this.update();
        } catch (err) {
            console.error("[HUD 뷰어] 초기화 오류:", err);
        }
    },

    getLiveState: function () {
        // 1순위: 수동 조종 중일 때
        if (window._gcsManualPoseRef && window._gcsManualPoseRef.active) {
            return {
                lon: window._gcsManualPoseRef.lon,
                lat: window._gcsManualPoseRef.lat,
                alt: window._gcsManualPoseRef.alt,
                heading: window._gcsManualPoseRef.heading || 0
            };
        }
        // 2순위: 자율비행 시뮬레이션 중일 때
        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && window.gcsSimulatedDroneEntity && ws3d.viewer.clock?.shouldAnimate) {
            var pos = window.gcsSimulatedDroneEntity.position?.getValue(ws3d.viewer.clock.currentTime);
            if (Cesium.defined(pos)) {
                var c = Cesium.Cartographic.fromCartesian(pos);
                return {
                    lon: Cesium.Math.toDegrees(c.longitude),
                    lat: Cesium.Math.toDegrees(c.latitude),
                    alt: c.height,
                    heading: window.gcsSmoothCameraHeading || window.gcsLiveHeadingRef || 0
                };
            }
        }
        // 3순위: 대기 상태일 때 본화면(3D) 카메라 시선 중심 좌표 (지형 레이 피킹 우선 -> 타원체 -> 카메라 위치 폴백)
        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
            var scene = ws3d.viewer.scene;
            var camera = ws3d.viewer.camera;
            var canvas = scene.canvas;
            var centerScreen = new Cesium.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2);

            var ray = camera.getPickRay(centerScreen);
            var pickedPos = ray ? scene.globe.pick(ray, scene) : undefined;
            if (!Cesium.defined(pickedPos)) {
                pickedPos = camera.pickEllipsoid(centerScreen, scene.globe.ellipsoid);
            }

            if (Cesium.defined(pickedPos)) {
                var camTarget = Cesium.Cartographic.fromCartesian(pickedPos);
                return {
                    lon: Cesium.Math.toDegrees(camTarget.longitude),
                    lat: Cesium.Math.toDegrees(camTarget.latitude),
                    alt: camera.positionCartographic.height,
                    heading: camera.heading
                };
            } else if (camera.positionCartographic) {
                return {
                    lon: Cesium.Math.toDegrees(camera.positionCartographic.longitude),
                    lat: Cesium.Math.toDegrees(camera.positionCartographic.latitude),
                    alt: camera.positionCartographic.height,
                    heading: camera.heading
                };
            }
        }
        return { lon: 126.9194, lat: 37.4608, alt: 250, heading: 0 };
    },

    // 2) update() 내부: 각도 -80° 적용 및 드론 고도 기준 상대 줌 연동
    update: function () {
        if (!this.isInitialized) this.init();
        if (!this.hudViewer) return;

        var st = this.getLiveState();
        var droneAlt = parseFloat(st.alt) || 140.0;
        var pitchRad = Cesium.Math.toRadians(-80.0);
        var backDist = this.zoomOffset / Math.tan(Math.abs(pitchRad));
        var mLat = 111320.0;
        var mLon = 111320.0 * Math.cos(Cesium.Math.toRadians(st.lat));

        this.hudViewer.camera.setView({
            destination: Cesium.Cartesian3.fromDegrees(
                st.lon - (backDist * Math.sin(st.heading)) / mLon,
                st.lat - (backDist * Math.cos(st.heading)) / mLat,
                droneAlt + this.zoomOffset
            ),
            orientation: {
                heading: st.heading,
                pitch: pitchRad,
                roll: 0.0
            }
        });
        this.hudViewer.scene.requestRender();
    },

    resize: function () {
        if (this.hudViewer) {
            this.hudViewer.resize();
            this.hudViewer.scene.requestRender();
        }
    }
};

// =========================================================================
// 9. 좌·중·우 상단 라인 일직선 정렬, HUD 접기/펼치기 및 스위칭 제어 (원본 구조 복원)
// =========================================================================
// 1) HUD 제목줄 접기(🔽/🔼)·스위칭·닫기 버튼 바인딩
window.setupGcsHudHeaderControls = function () {
    var hudContainer = document.getElementById("gcs_internal_hud_container");
    if (!hudContainer) return;

    // 1) 접기/펼치기 버튼 (#gcs_hud_collapse_btn)
    var collapseBtn = document.getElementById("gcs_hud_collapse_btn");
    if (collapseBtn) {
        collapseBtn.textContent = window.isGcsHudCollapsed ? "🔼" : "🔽";
        if (collapseBtn.dataset.bound !== "true") {
            collapseBtn.dataset.bound = "true";
            collapseBtn.addEventListener("mousedown", function (e) { e.stopPropagation(); }, true);
            collapseBtn.addEventListener("click", function (e) {
                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation();

                window.isGcsHudCollapsed = !window.isGcsHudCollapsed;
                collapseBtn.textContent = window.isGcsHudCollapsed ? "🔼" : "🔽";
                window.switchGcsMainWindowAndHud(Boolean(window.isGcsLayoutSwapped));
            }, true);
        }
    }

    // 2) 화면스위칭 버튼 (#gcs_hud_swap_btn)
    var swapBtn = document.getElementById("gcs_hud_swap_btn");
    if (swapBtn && swapBtn.dataset.bound !== "true") {
        swapBtn.dataset.bound = "true";
        swapBtn.addEventListener("mousedown", function (e) { e.stopPropagation(); }, true);
        swapBtn.addEventListener("click", function (e) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            if (window.isGcsHudCollapsed) window.isGcsHudCollapsed = false;
            window.switchGcsMainWindowAndHud("toggle");
        }, true);
    }

    // 3) 닫기 버튼 (#gcs_hud_close_btn)
    var closeBtn = document.getElementById("gcs_hud_close_btn");
    if (closeBtn && closeBtn.dataset.bound !== "true") {
        closeBtn.dataset.bound = "true";
        closeBtn.addEventListener("mousedown", function (e) { e.stopPropagation(); }, true);
        closeBtn.addEventListener("click", function (e) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            if (typeof window.closeGcsHudPanelWithLayoutRestore === "function") {
                window.closeGcsHudPanelWithLayoutRestore();
            } else {
                hudContainer.style.setProperty("display", "none", "important");
            }
            if (typeof window.updateSitlToggleButtonsUI === "function") {
                window.updateSitlToggleButtonsUI();
            }
        }, true);
    }
};

// 좌측(#chk-left-hud-view) 및 우측(#gcs_hud_use_toggle) 체크박스 모두 연동하여 항상 펼쳐진 상태로 오픈
document.addEventListener("change", function (e) {
    if (!e.target || (e.target.id !== "gcs_hud_use_toggle" && e.target.id !== "chk-left-hud-view")) return;
    var hudContainer = document.getElementById("gcs_internal_hud_container");
    if (!hudContainer) return;

    if (e.target.checked) {
        window.isGcsHudCollapsed = false;
        window.gcsHudUserDragged = false;
        hudContainer.style.setProperty("display", "flex", "important");
        window.switchGcsMainWindowAndHud(Boolean(window.isGcsLayoutSwapped));
    } else {
        if (typeof window.closeGcsHudPanelWithLayoutRestore === "function") {
            window.closeGcsHudPanelWithLayoutRestore();
        } else {
            hudContainer.style.setProperty("display", "none", "important");
        }
    }

    if (typeof window.updateSitlToggleButtonsUI === "function") {
        window.updateSitlToggleButtonsUI();
    }
}, true);

// 2) 제목줄 드래그 이동 핸들러 (지도 창 내부 경계 제한 + 48px/38px 손잡이)
window.bindGcsHudDragHandler = function () {
    var hudContainer = document.getElementById("gcs_internal_hud_container");
    var hudHeaderBar = document.getElementById("gcs_hud_header");
    if (!hudContainer || !hudHeaderBar || hudHeaderBar.dataset.dragBound === "true") return;

    hudHeaderBar.dataset.dragBound = "true";
    hudHeaderBar.style.cursor = "move";
    hudHeaderBar.style.userSelect = "none";

    var isDragging = false;
    var offsetX = 0, offsetY = 0;

    hudHeaderBar.addEventListener("mousedown", function (e) {
        var txt = (e.target.textContent || "").trim().toUpperCase();
        if (
            e.target.closest("button") ||
            e.target.tagName === "BUTTON" ||
            e.target.tagName === "INPUT" ||
            ["▲", "▼", "🔼", "🔽", "×", "✕", "X"].indexOf(txt) !== -1
        ) return;

        isDragging = true;
        window.gcsHudUserDragged = true;
        var rect = hudContainer.getBoundingClientRect();
        var hostRect = (hudContainer.parentElement || document.body).getBoundingClientRect();

        offsetX = e.clientX - rect.left;
        offsetY = e.clientY - rect.top;

        hudContainer.style.setProperty("left", (rect.left - hostRect.left) + "px", "important");
        hudContainer.style.setProperty("top", (rect.top - hostRect.top) + "px", "important");
        hudContainer.style.setProperty("right", "auto", "important");
        hudContainer.style.setProperty("bottom", "auto", "important");
        e.preventDefault();
    });

    document.addEventListener("mousemove", function (e) {
        if (!isDragging) return;
        var host = hudContainer.parentElement || document.body;
        var hostRect = host.getBoundingClientRect();

        var minGripX = 48;
        var minGripY = 38;
        var minLeft = -(hudContainer.offsetWidth - minGripX);
        var maxLeft = host.clientWidth - minGripX;
        var minTop = 0;
        var maxTop = host.clientHeight - minGripY;

        var nextLeft = Math.max(minLeft, Math.min(maxLeft, e.clientX - hostRect.left - offsetX));
        var nextTop = Math.max(minTop, Math.min(maxTop, e.clientY - hostRect.top - offsetY));

        hudContainer.style.setProperty("left", nextLeft + "px", "important");
        hudContainer.style.setProperty("top", nextTop + "px", "important");

        window.gcsHudSavedPos = {
            left: nextLeft + "px",
            top: nextTop + "px"
        };
    });

    document.addEventListener("mouseup", function () {
        isDragging = false;
    });
};

// 3) 메인 화면 ↔ HUD 창 레이아웃 및 상단 라인 정렬 적용 (래퍼 무관하게 3종 뷰 직접 제어)
window.switchGcsMainWindowAndHud = function (forceSwap) {
    var mapContainer = document.getElementById("vmap");
    var hudContainer = document.getElementById("gcs_internal_hud_container");
    var hudHeaderBar = document.getElementById("gcs_hud_header");
    if (!mapContainer || !hudContainer) return;

    if (!window._gcsOriginalMapHost) {
        var parent = mapContainer.parentElement;
        if (parent && parent !== hudContainer && parent !== document.body) {
            window._gcsOriginalMapHost = parent;
        }
    }
    var mapHost = window._gcsOriginalMapHost || document.body;

    if (forceSwap === "toggle") {
        window.isGcsLayoutSwapped = !window.isGcsLayoutSwapped;
    } else if (typeof forceSwap === "boolean") {
        window.isGcsLayoutSwapped = forceSwap;
    } else {
        window.isGcsLayoutSwapped = Boolean(window.isGcsLayoutSwapped);
    }

    if (!window.GcsThreeRadar.isInitialized) {
        window.GcsThreeRadar.init();
    }

    var hud2dBox = document.getElementById("gcs_hud_2d_map_box");
    var olBox = document.getElementById("gcs_hud_ol_2d_box");
    var facBox = document.getElementById("gcs_hud_three_facility_box");

    // 만약 index.html에 #gcs_hud_body_wrapper가 있으면 내부 3종 뷰 박스를 hudContainer 직계로 승격시켜 0x0 숨김 원천 차단
    var bodyWrapper = document.getElementById("gcs_hud_body_wrapper");
    if (bodyWrapper) {
        [facBox, olBox, hud2dBox].forEach(function (el) {
            if (el && el.parentElement === bodyWrapper) {
                hudContainer.appendChild(el);
            }
        });
        bodyWrapper.style.setProperty("display", "none", "important");
    }

    if (typeof window.setupGcsHudHeaderControls === "function") {
        window.setupGcsHudHeaderControls();
    }

    if (hudContainer.parentElement !== mapHost) {
        mapHost.appendChild(hudContainer);
    }

        // 사이즈 절대 고정 (340 x 255 / 접힘 시 340 x 38)
    var targetW = 340;
    var openH = 255;
    var bodyH = openH - 38; // 217px 명시적 픽셀 높이 부여 (0px 방지)
    var isCollapsed = Boolean(window.isGcsHudCollapsed);
    var targetHeight = isCollapsed ? "38px" : (openH + "px");
    var defaultTopPx = 52; // ◀ 수정 1: 확대(패드화면) 여부와 무관하게 기상 바 아래(52px) 고정

    // 드래그하기 전까지는 항상 right: 14px, left: auto 유지 -> 큰화면 전환 시 우측 상단 자동 이동
    var posStyle = (window.gcsHudUserDragged && window.gcsHudSavedPos)
        ? ("left: " + window.gcsHudSavedPos.left + " !important; top: " + window.gcsHudSavedPos.top + " !important; right: auto !important;")
        : ("right: 14px !important; left: auto !important; top: " + defaultTopPx + "px !important;");

    hudContainer.style.cssText = [
        "position: absolute !important",
        "width: " + targetW + "px !important",
        "min-width: " + targetW + "px !important",
        "max-width: " + targetW + "px !important",
        "height: " + targetHeight + "px !important",
        "min-height: " + targetHeight + "px !important",
        "max-height: " + targetHeight + "px !important",
        posStyle,
        "bottom: auto !important",
        "transform: none !important",
        "padding: 0 !important",
        "margin: 0 !important",
        "z-index: 1050 !important", // ◀ 수정 2: 기상 바(1010)보다 높게 설정해 제목줄 가림 방지
        "display: flex !important",
        "visibility: visible !important",
        "opacity: 1 !important",
        "flex-direction: column !important",
        "background: #0f172a !important",
        "border: 1.5px solid #38bdf8 !important",
        "border-radius: 6px !important",
        "box-shadow: 0 6px 20px rgba(0,0,0,0.65) !important",
        "overflow: hidden !important",
        "pointer-events: auto !important",
        "box-sizing: border-box !important"
    ].join(";");

    if (hudHeaderBar) {
        if (hudHeaderBar.parentElement !== hudContainer) {
            hudContainer.insertBefore(hudHeaderBar, hudContainer.firstChild);
        }
        hudHeaderBar.style.cssText = [
            "position: relative !important",
            "top: auto !important",
            "left: auto !important",
            "transform: none !important",
            "width: 100% !important",
            "height: 38px !important",
            "min-height: 38px !important",
            "flex-shrink: 0 !important",
            "flex-wrap: nowrap !important",
            "white-space: nowrap !important",
            "background: #1e293b !important",
            "border: none !important",
            "border-bottom: " + (isCollapsed ? "none" : "1px solid #334155") + " !important",
            "border-radius: 0 !important",
            "padding: 0 8px !important",
            "gap: 4px !important",
            "display: flex !important",
            "visibility: visible !important",
            "opacity: 1 !important",
            "justify-content: space-between !important",
            "align-items: center !important",
            "box-sizing: border-box !important",
            "cursor: move !important",
            "z-index: 5 !important"
        ].join(";");

        // 제목 텍스트 및 내부 버튼 모두 한 줄 고정 (줄바꿈 방지)
        Array.from(hudHeaderBar.querySelectorAll("span, div, strong, button")).forEach(function (el) {
            el.style.setProperty("white-space", "nowrap", "important");
            el.style.setProperty("flex-shrink", "0", "important");
            if (el.tagName === "BUTTON") {
                el.style.setProperty("padding", "2px 6px", "important");
                el.style.setProperty("font-size", "11px", "important");
                el.style.setProperty("height", "24px", "important");
                el.style.setProperty("line-height", "1", "important");
                el.style.setProperty("display", "inline-flex", "important");
                el.style.setProperty("align-items", "center", "important");
                el.style.setProperty("justify-content", "center", "important");
            } else if (el.children.length === 0) {
                el.style.setProperty("font-size", "12px", "important");
                el.style.setProperty("overflow", "hidden", "important");
                el.style.setProperty("text-overflow", "ellipsis", "important");
            }
        });
    }
    // 활성 뷰 결정 (기본값: FACILITY)
    if (!window.hudViewMode) window.hudViewMode = "FACILITY";
    var activeHudView = (window.hudViewMode === "FACILITY" && facBox)
        ? facBox
        : ((window.hudViewMode === "2D" && olBox) ? olBox : (hud2dBox || facBox || olBox));
    var miniBodyCss = isCollapsed
        ? "display: none !important;"
        : "position: relative !important; left: auto !important; top: auto !important; width: " + targetW + "px !important; height: " + bodyH + "px !important; min-height: " + bodyH + "px !important; flex: 1 1 auto !important; margin: 0 !important; padding: 0 !important; z-index: 1 !important; border: none !important; border-radius: 0 !important; overflow: hidden !important; display: block !important; visibility: visible !important;";
    if (activeHudView) {
        if (window.isGcsLayoutSwapped) {
            if (activeHudView.parentElement !== mapHost) mapHost.insertBefore(activeHudView, mapHost.firstChild);
            activeHudView.style.cssText = "position: absolute !important; left: 0 !important; top: 0 !important; width: 100% !important; height: 100% !important; margin: 0 !important; padding: 0 !important; z-index: 1 !important; display: block !important; visibility: visible !important;";
            if (mapContainer.parentElement !== hudContainer) hudContainer.appendChild(mapContainer);
            mapContainer.style.cssText = miniBodyCss;
        } else {
            if (mapContainer.parentElement !== mapHost) mapHost.insertBefore(mapContainer, mapHost.firstChild);
            mapContainer.style.cssText = "position: absolute !important; left: 0 !important; top: 0 !important; width: 100% !important; height: 100% !important; margin: 0 !important; padding: 0 !important; z-index: 1 !important; border: none !important; border-radius: 0 !important; display: block !important; visibility: visible !important;";
            if (activeHudView.parentElement !== hudContainer) hudContainer.appendChild(activeHudView);
            activeHudView.style.cssText = miniBodyCss;
        }
    }
    [olBox, hud2dBox, facBox].forEach(function (viewEl) {
        if (viewEl && viewEl !== activeHudView) {
            viewEl.style.setProperty("display", "none", "important");
        }
    });
    if (typeof window.bindGcsHudDragHandler === "function") {
        window.bindGcsHudDragHandler();
    }
    // 크기가 확보된 후 각 뷰 렌더링 및 리사이즈
    setTimeout(function () {
        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
            ws3d.viewer.resize();
            ws3d.viewer.scene.requestRender();
        }
        if (isCollapsed) return;
        if (window.hudViewMode === "FACILITY" && typeof window.syncThreeFacilityView === "function") {
            window.syncThreeFacilityView();
        } else if (window.hudViewMode === "2D" && olBox && olBox.clientWidth > 0 && olBox.clientHeight > 0) {
            if (typeof window.createHudOpenLayersMap === "function") window.createHudOpenLayersMap();
            if (window._hudOlMap) {
                window._hudOlMap.setTarget(olBox);
                window._hudOlMap.updateSize();
                if (typeof window.syncOl2dMapWithDrone === "function") window.syncOl2dMapWithDrone();
            }
        } else if (window.GcsThreeRadar && window.GcsThreeRadar.hudViewer) {
            window.GcsThreeRadar.resize();
            window.GcsThreeRadar.update();
        }
    }, 60);
};

///9번끝라인/////////////////////////////////////////////////////////

// window.buildVirtualRcPad = function () {
//     var pad = document.createElement("div");
//     pad.id = "gcs_virtual_rc_pad";
//     pad.style.cssText = [
//         "position:fixed",
//         "left:50%",
//         "bottom:12px",
//         "transform:translateX(-50%)",
//         "width:360px",
//         "height:210px",
//         "background:rgba(15, 23, 42, 0.95)",
//         "border:1.5px solid #38bdf8",
//         "border-radius:8px 8px 4px 4px",
//         "box-shadow:0 8px 25px rgba(0,0,0,0.8)",
//         "z-index:70",
//         "display:flex",
//         "flex-direction:column",
//         "overflow:hidden",
//         "transition:bottom 0.22s ease",
//         "user-select:none"
//     ].join(";");

//     var header = document.createElement("div");
//     header.style.cssText = "height:36px; flex-shrink:0; background:#1e293b; border-bottom:1px solid #334155; padding:0 12px; display:flex; align-items:center; justify-content:space-between; cursor:move;";
//     header.innerHTML = '<span style="color:#38bdf8; font-size:12px; font-weight:bold;">🎮 가상 조종기 (Virtual RC)</span>';

//     var controls = document.createElement("div");
//     controls.style.cssText = "display:flex; align-items:center; gap:6px;";

//     var dockBtn = document.createElement("button");
//     dockBtn.id = "gcs_rc_dock_btn";
//     dockBtn.type = "button";
//     dockBtn.textContent = "🔽 숨기기";
//     dockBtn.style.cssText = "padding:3px 8px; font-size:11px; font-weight:bold; color:#e2e8f0; background:#334155; border:1px solid #475569; border-radius:4px; cursor:pointer;";
//     dockBtn.onclick = function (e) {
//         e.stopPropagation();
//         window.toggleVirtualControlPad();
//     };

//     var closeBtn = document.createElement("button");
//     closeBtn.type = "button";
//     closeBtn.textContent = "×";
//     closeBtn.style.cssText = "padding:0 6px; font-size:15px; font-weight:bold; color:#f87171; background:transparent; border:none; cursor:pointer;";
//     closeBtn.onclick = function (e) {
//         e.stopPropagation();
//         pad.style.setProperty("display", "none", "important");
//     };

//     controls.appendChild(dockBtn);
//     controls.appendChild(closeBtn);
//     header.appendChild(controls);

//     var body = document.createElement("div");
//     body.style.cssText = "flex:1; height:174px; display:flex; align-items:center; justify-content:space-around; padding:10px; box-sizing:border-box;";
//     body.innerHTML = [
//         '<div style="display:flex; flex-direction:column; align-items:center; gap:4px;">',
//         '  <div style="position:relative; width:108px; height:108px; border-radius:50%; background:#0f172a; border:1.5px solid #475569;">',
//         '    <button data-rc="up" style="position:absolute; top:4px; left:50%; transform:translateX(-50%); width:32px; height:26px; background:#334155; color:#fff; border:1px solid #64748b; border-radius:4px; cursor:pointer; font-size:11px;">▲</button>',
//         '    <button data-rc="down" style="position:absolute; bottom:4px; left:50%; transform:translateX(-50%); width:32px; height:26px; background:#334155; color:#fff; border:1px solid #64748b; border-radius:4px; cursor:pointer; font-size:11px;">▼</button>',
//         '    <button data-rc="yawL" style="position:absolute; left:4px; top:50%; transform:translateY(-50%); width:26px; height:32px; background:#334155; color:#fff; border:1px solid #64748b; border-radius:4px; cursor:pointer; font-size:11px;">↺</button>',
//         '    <button data-rc="yawR" style="position:absolute; right:4px; top:50%; transform:translateY(-50%); width:26px; height:32px; background:#334155; color:#fff; border:1px solid #64748b; border-radius:4px; cursor:pointer; font-size:11px;">↻</button>',
//         '  </div>',
//         '  <span style="font-size:11px; color:#94a3b8;">고도 / 회전</span>',
//         '</div>',
//         '<div style="display:flex; flex-direction:column; align-items:center; gap:4px;">',
//         '  <div style="position:relative; width:108px; height:108px; border-radius:50%; background:#0f172a; border:1.5px solid #475569;">',
//         '    <button data-rc="fwd" style="position:absolute; top:4px; left:50%; transform:translateX(-50%); width:32px; height:26px; background:#0284c7; color:#fff; border:1px solid #38bdf8; border-radius:4px; cursor:pointer; font-size:11px;">전</button>',
//         '    <button data-rc="back" style="position:absolute; bottom:4px; left:50%; transform:translateX(-50%); width:32px; height:26px; background:#0284c7; color:#fff; border:1px solid #38bdf8; border-radius:4px; cursor:pointer; font-size:11px;">후</button>',
//         '    <button data-rc="left" style="position:absolute; left:4px; top:50%; transform:translateY(-50%); width:26px; height:32px; background:#0284c7; color:#fff; border:1px solid #38bdf8; border-radius:4px; cursor:pointer; font-size:11px;">좌</button>',
//         '    <button data-rc="right" style="position:absolute; right:4px; top:50%; transform:translateY(-50%); width:26px; height:32px; background:#0284c7; color:#fff; border:1px solid #38bdf8; border-radius:4px; cursor:pointer; font-size:11px;">우</button>',
//         '  </div>',
//         '  <span style="font-size:11px; color:#94a3b8;">전후 / 좌우</span>',
//         '</div>'
//     ].join("");

//     pad.appendChild(header);
//     pad.appendChild(body);
//     document.body.appendChild(pad);

//     window.bindVirtualPadEvents(pad, header, body, dockBtn);
//     return pad;
// };






window.startGcsDroneSimulation = function () {
    window._gcsForceCancelCameraLock = false;
    if (window.GcsThreeRadar && typeof window.GcsThreeRadar.init === "function") {
        window.GcsThreeRadar.init();
    }
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
    var mainViewer = ws3d.viewer;
    var scene = mainViewer.scene;

    var list = window.GcsApp?.state?.waypointList || window.waypointList;
    if (!list || !Array.isArray(list) || list.length < 2) {
        alert("⚠️ 출발지(Home)와 최종 목적지(Destination)를 구성해 주세요.");
        return;
    }

    var homeNode = list.find(function (n) { return n && String(n.id).toLowerCase() === "home"; });
    var destNode = list.find(function (n) { return n && n.id === "Destination"; });
    if (!homeNode || !destNode) return;

    var alreadyOptimized = list.some(function (n) { return n && String(n.id).startsWith("WP_AUTO_"); });

    if (window.gcsAutoNodesPreparedGuard === false && !alreadyOptimized) {
        window.gcsLocked12OClockHeading = undefined;
        // if (typeof window.runGcsRouteOptimization === "function") window.runGcsRouteOptimization();
        window.gcsAutoNodesPreparedGuard = true;
    }

    window.gcsAutoNodesPreparedGuard = false;
    window.gcsCameraTrackingModeActive = true;
    window.gcsSmoothCameraHeading = undefined;
    window.gcsHoverStartHeading = undefined;
    window.gcsLastValidHeadingCache = undefined;
    window.gcsLockedCruiseHeadingBackup = undefined;

    // [추가] 재시작 시 이전 속도 측정 상태 완전 초기화
    window.gcsLiveSpeedMps = 0.0;
    window._gcsSpeedTrackerState = null;

    window.gcsDroneLiveState = {
        isTakeoffConfirmedGuard: true,
        currentStageString: "takeoff_ready",
        isHoverViewTriggered: false,
        isDestinationViewTriggered: false
    };

    list.forEach(function (node) {
        if (!node || !node.id) return;
        node.alt = parseFloat(node.alt);
        node.altitude_Z = node.alt;
    });

    // -------------------------------------------------------------------------
    // [동적 속도 연동] 우측 SITL 패널 또는 Setting 파라미터(cm/s -> m/s) 읽기
    // -------------------------------------------------------------------------
    var getSpeedMps = function (paramKey, defaultCmPerSec) {
        var el = document.getElementById("sitl-p-" + paramKey);
        var cmVal = el ? parseFloat(el.value) : (window.svParams ? parseFloat(window.svParams[paramKey]) : NaN);
        if (isNaN(cmVal) || cmVal <= 0) cmVal = defaultCmPerSec;
        return Math.max(0.5, cmVal / 100.0);
    };

    var cruiseSpeedMps = getSpeedMps("WPNAV_SPEED", 500);     // 순항속도 (기본 5.0 m/s)
    var climbSpeedMps = getSpeedMps("WPNAV_SPEED_UP", 250);  // 상승속도 (기본 2.5 m/s)
    var descSpeedMps = getSpeedMps("WPNAV_SPEED_DN", 150);  // 하강속도 (기본 1.5 m/s)
    var landSpeedMps = getSpeedMps("LAND_SPEED", 50);       // 접지속도 (기본 0.5 m/s)

    var startTime = Cesium.JulianDate.fromDate(new Date());
    window.gcsLiveStartTimeRef = startTime;

    mainViewer.trackedEntity = undefined;
    mainViewer.clock.shouldAnimate = false;
    if (window.gcsMultiCamRenderListener) mainViewer.scene.postRender.removeEventListener(window.gcsMultiCamRenderListener);
    if (window.gcsSimulatedDroneEntity) { mainViewer.entities.remove(window.gcsSimulatedDroneEntity); window.gcsSimulatedDroneEntity = null; }
    mainViewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);

    if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
    if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();

    var propertyPosition = new Cesium.SampledPositionProperty();
    var propertyOrientation = new Cesium.SampledProperty(Cesium.Quaternion);
    propertyPosition.setInterpolationOptions({
        interpolationDegree: 1,
        interpolationAlgorithm: Cesium.LinearApproximation
    });

    var destNodeObj = list[list.length - 1];
    var flightPathPoints = list.slice(1, list.length - 1);
    var actualHomeFlightAlt = parseFloat(homeNode.alt);
    window.gcsLiveCurrentCruiseAltRef = actualHomeFlightAlt;

    var homeCartesian = Cesium.Cartesian3.fromDegrees(homeNode.lon, homeNode.lat, actualHomeFlightAlt);
    // ① firstTargetNode 배열 인덱스 [0] 보완
    var firstTargetNode = (flightPathPoints.length > 0) ? flightPathPoints[0] : destNodeObj;
    var firstTargetCartesian = Cesium.Cartesian3.fromDegrees(
        parseFloat(firstTargetNode.lon),
        parseFloat(firstTargetNode.lat),
        parseFloat(firstTargetNode.alt || actualHomeFlightAlt)
    );

    var targetHeadingRadian = 0.0;
    try {
        var invMatrix = Cesium.Matrix4.inverse(Cesium.Transforms.eastNorthUpToFixedFrame(homeCartesian), new Cesium.Matrix4());
        if (Cesium.defined(invMatrix)) {
            var localTarget = Cesium.Matrix4.multiplyByPoint(invMatrix, firstTargetCartesian, new Cesium.Cartesian3());
            targetHeadingRadian = Math.atan2(localTarget.x, localTarget.y);
        }
    } catch (e) { }
    if (isNaN(targetHeadingRadian) || !isFinite(targetHeadingRadian)) targetHeadingRadian = 0.0;
    window.gcsLiveHeadingRef = targetHeadingRadian;

    var qInitialNorth = Cesium.Transforms.headingPitchRollQuaternion(Cesium.Cartesian3.fromDegrees(homeNode.lon, homeNode.lat, 0.0), new Cesium.HeadingPitchRoll(0.0, 0.0, 0.0));
    var qTakeoffUp = Cesium.Transforms.headingPitchRollQuaternion(homeCartesian, new Cesium.HeadingPitchRoll(targetHeadingRadian, 0.0, 0.0));

    // 1) 이륙 대기(1.0s) + 상승 거리/상승속도 기반 동적 상승 시간 산출
    var homeBaseH = parseFloat(homeNode.roofBase) || 0;
    var climbDistM = Math.max(1.0, actualHomeFlightAlt - homeBaseH);
    var t_wait = 1.0;
    var t_climb = Math.max(1.5, climbDistM / climbSpeedMps);
    var t_hover = 3.0;
    var timeSum = 0.0;

    // 카메라 추적 리스너와 동기화할 전역 시간 기준점 저장
    window.gcsLiveClimbEndRef = t_wait + t_climb;
    window.gcsLiveCruiseStartRef = t_wait + t_climb + t_hover;

    propertyPosition.addSample(startTime, Cesium.Cartesian3.fromDegrees(homeNode.lon, homeNode.lat, homeBaseH));
    propertyOrientation.addSample(startTime, qInitialNorth);
    timeSum += t_wait;

    var timeMotorReady = Cesium.JulianDate.addSeconds(startTime, timeSum, new Cesium.JulianDate());
    propertyPosition.addSample(timeMotorReady, Cesium.Cartesian3.fromDegrees(homeNode.lon, homeNode.lat, homeBaseH));
    propertyOrientation.addSample(timeMotorReady, qInitialNorth);

    // 이륙 상승 구간: 헤딩 회전 없이 초기 자세 그대로 수직 상승만 수행
    for (var step = 1; step <= 4; step++) {
        var ratio = step / 4;
        var currentStepAlt = homeBaseH + ((actualHomeFlightAlt - homeBaseH) * ratio);
        var currentStepPos = Cesium.Cartesian3.fromDegrees(homeNode.lon, homeNode.lat, currentStepAlt);
        var qClimbKeep = Cesium.Transforms.headingPitchRollQuaternion(currentStepPos, new Cesium.HeadingPitchRoll(0.0, 0.0, 0.0));
        var timeClimbNode = Cesium.JulianDate.addSeconds(startTime, t_wait + (t_climb * ratio), new Cesium.JulianDate());
        propertyPosition.addSample(timeClimbNode, currentStepPos);
        propertyOrientation.addSample(timeClimbNode, qClimbKeep);
    }
    timeSum += t_climb;

    var timeClimbEnd = Cesium.JulianDate.addSeconds(startTime, timeSum, new Cesium.JulianDate());
    propertyPosition.addSample(timeClimbEnd, homeCartesian);
    propertyOrientation.addSample(timeClimbEnd, Cesium.Transforms.headingPitchRollQuaternion(homeCartesian, new Cesium.HeadingPitchRoll(0.0, 0.0, 0.0)));

    // 2) 상공 도착 후 호버링 구간: 제자리 호버링하며 기수(화살표)와 카메라가 동시에 회전
    var startHoverTimeRef = timeSum;
    for (var hStep = 1; hStep <= 4; hStep++) {
        var hRatio = hStep / 4;
        var smoothH = hRatio * hRatio * (3.0 - 2.0 * hRatio);
        var qHoverTurn = Cesium.Transforms.headingPitchRollQuaternion(
            homeCartesian,
            new Cesium.HeadingPitchRoll(targetHeadingRadian * smoothH, 0.0, 0.0)
        );
        var timeHoverStep = Cesium.JulianDate.addSeconds(startTime, startHoverTimeRef + (t_hover * hRatio), new Cesium.JulianDate());
        propertyPosition.addSample(timeHoverStep, homeCartesian);
        propertyOrientation.addSample(timeHoverStep, qHoverTurn);
    }
    timeSum += t_hover;
    var timeHoverEnd = Cesium.JulianDate.addSeconds(startTime, timeSum, new Cesium.JulianDate());
    propertyPosition.addSample(timeHoverEnd, homeCartesian);
    propertyOrientation.addSample(timeHoverEnd, qTakeoffUp);
    window.gcsHoverScheduleTimestamps = [{ name: "Home_Hover", start: startHoverTimeRef, end: timeSum }];

    var calcSegmentHeading = function (fromNode, toNode, altVal) {
        var p1 = Cesium.Cartesian3.fromDegrees(parseFloat(fromNode.lon), parseFloat(fromNode.lat), altVal);
        var p2 = Cesium.Cartesian3.fromDegrees(parseFloat(toNode.lon), parseFloat(toNode.lat), altVal);
        try {
            var invMat = Cesium.Matrix4.inverse(Cesium.Transforms.eastNorthUpToFixedFrame(p1), new Cesium.Matrix4());
            if (Cesium.defined(invMat)) {
                var localVec = Cesium.Matrix4.multiplyByPoint(invMat, p2, new Cesium.Cartesian3());
                var h = Math.atan2(localVec.x, localVec.y);
                if (!isNaN(h) && isFinite(h)) return h;
            }
        } catch (e) { }
        return 0.0;
    };

    var destAltVal = parseFloat(destNodeObj.alt) || 0;

    var validWaypoints = flightPathPoints.filter(function (node) {
        if (!node || isNaN(parseFloat(node.lon)) || isNaN(parseFloat(node.lat))) return false;

        // 목적지 상공 수직 진입 가드는 가드 고도가 목적지 고도보다 실제로 높을 때만 유지
        if (String(node.id).indexOf("WP_AUTO_GUARD") === 0) {
            return (parseFloat(node.alt) || 0) > destAltVal;
        }

        var isSameAsDest = (Math.abs(parseFloat(node.lon) - parseFloat(destNodeObj.lon)) < 0.00001 &&
            Math.abs(parseFloat(node.lat) - parseFloat(destNodeObj.lat)) < 0.00001);
        return !isSameAsDest;
    });

    var currentLegHeading = targetHeadingRadian;
    var prevNodeForDist = homeNode;

    // 3) 각 경유지(WP) 구간별 3D 거리 ÷ 순항속도(cruiseSpeedMps) 동적 계산
    for (var j = 0; j < validWaypoints.length; j++) {
        var node = validWaypoints[j];
        var nextNodeAfterWp = (j + 1 < validWaypoints.length) ? validWaypoints[j + 1] : destNodeObj;
        var targetNodeAlt = parseFloat(node.alt) || actualHomeFlightAlt;
        var exactWpCartesian = Cesium.Cartesian3.fromDegrees(parseFloat(node.lon), parseFloat(node.lat), targetNodeAlt);
        var prevCart = Cesium.Cartesian3.fromDegrees(
            parseFloat(prevNodeForDist.lon),
            parseFloat(prevNodeForDist.lat),
            parseFloat(prevNodeForDist.alt) || actualHomeFlightAlt
        );

        // ② 구간별 순항 시간 최소 하한을 1.0초 -> 0.2초로 완화 (단거리 고속 비행 체감 반영)
        var segDistM = Cesium.Cartesian3.distance(prevCart, exactWpCartesian);
        var segDuration = Math.max(0.2, segDistM / cruiseSpeedMps);

        timeSum += segDuration;
        var nodeTimeArrival = Cesium.JulianDate.addSeconds(startTime, timeSum, new Cesium.JulianDate());
        propertyPosition.addSample(nodeTimeArrival, exactWpCartesian);
        propertyOrientation.addSample(nodeTimeArrival, Cesium.Transforms.headingPitchRollQuaternion(exactWpCartesian, new Cesium.HeadingPitchRoll(currentLegHeading, 0.0, 0.0)));
        var nextLegHeading = calcSegmentHeading(node, nextNodeAfterWp, targetNodeAlt);
        var startWpHoverTime = timeSum;
        timeSum += 1.5;
        var nodeTimeHoverEnd = Cesium.JulianDate.addSeconds(startTime, timeSum, new Cesium.JulianDate());
        propertyPosition.addSample(nodeTimeHoverEnd, exactWpCartesian);
        propertyOrientation.addSample(nodeTimeHoverEnd, Cesium.Transforms.headingPitchRollQuaternion(exactWpCartesian, new Cesium.HeadingPitchRoll(nextLegHeading, 0.0, 0.0)));
        window.gcsHoverScheduleTimestamps.push({ name: node.id, start: startWpHoverTime, end: timeSum });
        currentLegHeading = nextLegHeading;
        prevNodeForDist = node;
    }
    var destTargetHeadingRad = currentLegHeading;
    if (destNodeObj) {
        if (destNodeObj.heading_deg !== undefined && !isNaN(parseFloat(destNodeObj.heading_deg))) {
            destTargetHeadingRad = Cesium.Math.toRadians(parseFloat(destNodeObj.heading_deg));
        } else if (destNodeObj.heading_H !== undefined && !isNaN(parseFloat(destNodeObj.heading_H))) {
            destTargetHeadingRad = parseFloat(destNodeObj.heading_H);
        }
    }
    // 4) 마지막 경유지 -> 목적지 상공 순항 시간 동적 계산
    var lastWpNode = validWaypoints.length > 0 ? validWaypoints[validWaypoints.length - 1] : homeNode;
    var calculatedTopAlt = Math.max(parseFloat(lastWpNode.alt) || actualHomeFlightAlt, parseFloat(destNodeObj.alt) || 150);
    var destTopAirspaceCartesian = Cesium.Cartesian3.fromDegrees(parseFloat(destNodeObj.lon), parseFloat(destNodeObj.lat), calculatedTopAlt);
    var lastWpCartesian = Cesium.Cartesian3.fromDegrees(
        parseFloat(lastWpNode.lon),
        parseFloat(lastWpNode.lat),
        parseFloat(lastWpNode.alt) || actualHomeFlightAlt
    );

    // ③ 마지막 경유지 -> 목적지 상공 순항 시간도 최소 0.2초로 완화
    var finalCruiseDistM = Cesium.Cartesian3.distance(lastWpCartesian, destTopAirspaceCartesian);
    timeSum += Math.max(0.2, finalCruiseDistM / cruiseSpeedMps);
    // timeSum += Math.max(1.0, finalCruiseDistM / cruiseSpeedMps);
    var destTopAirspaceTime = Cesium.JulianDate.addSeconds(startTime, timeSum, new Cesium.JulianDate());
    propertyPosition.addSample(destTopAirspaceTime, destTopAirspaceCartesian);
    propertyOrientation.addSample(destTopAirspaceTime, Cesium.Transforms.headingPitchRollQuaternion(destTopAirspaceCartesian, new Cesium.HeadingPitchRoll(currentLegHeading, 0.0, 0.0)));
    var destTopHoverStart = timeSum;
    timeSum += 3.5;
    var destTopHoverEndTime = Cesium.JulianDate.addSeconds(startTime, timeSum, new Cesium.JulianDate());
    var finalFixedOrientation = Cesium.Transforms.headingPitchRollQuaternion(destTopAirspaceCartesian, new Cesium.HeadingPitchRoll(destTargetHeadingRad, 0.0, 0.0));
    propertyPosition.addSample(destTopHoverEndTime, destTopAirspaceCartesian);
    propertyOrientation.addSample(destTopHoverEndTime, finalFixedOrientation);
    window.gcsHoverScheduleTimestamps.push({ name: "Dest_Top_Hover", start: destTopHoverStart, end: timeSum });

    // 5) 목적지 상공 -> 목적지 지점까지 수직 하강 (고속 하강 descSpeedMps -> 10m 상공부터 접지속도 landSpeedMps)
    var destAltNum = parseFloat(destNodeObj.alt);
    var flareAltNum = Math.min(calculatedTopAlt, destAltNum + 10.0);
    var highDescM = Math.max(0.0, calculatedTopAlt - flareAltNum);
    var finalLandM = Math.max(0.0, flareAltNum - destAltNum);

    var descDuration = 0.0;
    if (highDescM > 0.5) {
        var tHighDesc = highDescM / descSpeedMps;
        timeSum += tHighDesc;
        descDuration += tHighDesc;
        var flareTime = Cesium.JulianDate.addSeconds(startTime, timeSum, new Cesium.JulianDate());
        var flareCartesian = Cesium.Cartesian3.fromDegrees(parseFloat(destNodeObj.lon), parseFloat(destNodeObj.lat), flareAltNum);
        propertyPosition.addSample(flareTime, flareCartesian);
        propertyOrientation.addSample(flareTime, Cesium.Transforms.headingPitchRollQuaternion(flareCartesian, new Cesium.HeadingPitchRoll(destTargetHeadingRad, 0.0, 0.0)));
    }

    var tFinalLand = finalLandM > 0 ? Math.max(0.8, finalLandM / landSpeedMps) : 0.8;
    timeSum += tFinalLand;
    descDuration += tFinalLand;
    window.gcsLiveDescDurationRef = descDuration;

    var finalLandingTime = Cesium.JulianDate.addSeconds(startTime, timeSum, new Cesium.JulianDate());
    var finalLandingCartesian = Cesium.Cartesian3.fromDegrees(parseFloat(destNodeObj.lon), parseFloat(destNodeObj.lat), destAltNum);
    var landingFixedOrientation = Cesium.Transforms.headingPitchRollQuaternion(finalLandingCartesian, new Cesium.HeadingPitchRoll(destTargetHeadingRad, 0.0, 0.0));
    propertyPosition.addSample(finalLandingTime, finalLandingCartesian);
    propertyOrientation.addSample(finalLandingTime, landingFixedOrientation);

    var landingCompleteTimeRef = timeSum;
    timeSum += 2.5; // 카메라 0° POV 전환 시간 유지
    var finalPovEndTime = Cesium.JulianDate.addSeconds(startTime, timeSum, new Cesium.JulianDate());
    propertyPosition.addSample(finalPovEndTime, finalLandingCartesian);
    propertyOrientation.addSample(finalPovEndTime, landingFixedOrientation);
    window.gcsLiveLandingTimeRef = landingCompleteTimeRef;
    window.gcsLiveTimeSumRef = timeSum;

    window.gcsSimulatedDroneEntity = mainViewer.entities.add({
        availability: new Cesium.TimeIntervalCollection([new Cesium.TimeInterval({ start: startTime, stop: finalPovEndTime })]),
        position: propertyPosition,
        orientation: propertyOrientation,
        // model: { uri: "/static/assets/drone.glb", scale: 0.15, minimumPixelSize: 35, maximumScale: 50, runAnimations: true },
        model: { uri: "/static/assets/hexa-sb-logo.glb", scale: 0.15, minimumPixelSize: 35, maximumScale: 50, runAnimations: true },
        label: {
            text: "UAV 자율 항행 시동",
            font: 'bold 14px "Malgun Gothic", sans-serif',
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            fillColor: Cesium.Color.SPRINGGREEN,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 3,
            verticalOrigin: Cesium.VerticalOrigin.CENTER,
            horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
            pixelOffset: new Cesium.Cartesian2(40, 10),
            disableDepthTestDistance: Number.POSITIVE_INFINITY
        }
    });
    var oldHeadingArrow = mainViewer.entities.getById("GCS_DRONE_LIVE_HEADING_ARROW");
    if (oldHeadingArrow) mainViewer.entities.remove(oldHeadingArrow);

    if (typeof window.createOrUpdateDrone3AxisGizmo === "function") {
        window.createOrUpdateDrone3AxisGizmo(mainViewer);
    }

    mainViewer.clock.startTime = startTime.clone();
    mainViewer.clock.stopTime = finalPovEndTime.clone();
    mainViewer.clock.currentTime = startTime.clone();
    mainViewer.clock.clockRange = Cesium.ClockRange.CLAMPED;
    mainViewer.clock.multiplier = 1.0;
    mainViewer.clock.shouldAnimate = true;
    window.gcsLiveEndTimeRef = finalPovEndTime;
    mainViewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    mainViewer.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(homeNode.lon, homeNode.lat, homeBaseH + 260.0),
        orientation: { heading: Cesium.Math.toRadians(0.0), pitch: Cesium.Math.toRadians(-90.0), roll: 0.0 }
    });
    var gcsStopwatchStartTime = performance.now();
    if (window.gcsStopwatchIntervalId) clearInterval(window.gcsStopwatchIntervalId);
    window.gcsStopwatchIntervalId = setInterval(function () {
        var timeElement = document.getElementById("gcs_stopwatch_time_core");
        if (timeElement) timeElement.textContent = ((performance.now() - gcsStopwatchStartTime) / 1000).toFixed(2);
    }, 10);
    if (typeof window.switchGcsMainWindowAndHud === "function") window.switchGcsMainWindowAndHud(window.isGcsLayoutSwapped);
    mainViewer.scene.postRender.removeEventListener(window.gcsMultiCamRenderListener);
    mainViewer.scene.postRender.addEventListener(window.gcsMultiCamRenderListener);
    scene.requestRender();
};

// =========================================================================
// 10. 3D 공역 파이프라인 및 웨이포인트 카드 UI 렌더링
// =========================================================================
window.gcsMultiCamRenderListener = function () {
    if (window._gcsForceCancelCameraLock) {
        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
            ws3d.viewer.scene.postRender.removeEventListener(window.gcsMultiCamRenderListener);
            ws3d.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
        }
        return;
    }

    if (!window.gcsSimulatedDroneEntity) return;
    var mainViewer = ws3d.viewer;
    var currentTime = mainViewer.clock.currentTime;
    if (!window.gcsLiveStartTimeRef) return;

    var elapsed = Cesium.JulianDate.secondsDifference(currentTime, window.gcsLiveStartTimeRef);
    var stage = "cruise", statusStr = "임무 공역 자율 순항", labelColor = Cesium.Color.CYAN;

    var currentHudContainer = document.getElementById("gcs_internal_hud_container") || document.querySelector('.gcs-hud-panel') || document.getElementById("hud");
    var elStatus = document.getElementById("hud_status_text");
    var elStage = document.getElementById("hud_metric_stage");
    var elAlt = document.getElementById("hud_metric_alt");
    var elHeading = document.getElementById("hud_metric_heading");
    var elCoords = document.getElementById("hud_metric_coords");

    var droneCartesian = window.gcsSimulatedDroneEntity.position.getValue(currentTime);
    if (!Cesium.defined(droneCartesian)) return;
    var droneCarto = Cesium.Cartographic.fromCartesian(droneCartesian);
    if (!Cesium.defined(droneCarto)) return;

    var lon = Cesium.Math.toDegrees(droneCarto.longitude);
    var lat = Cesium.Math.toDegrees(droneCarto.latitude);
    var alt = droneCarto.height;

    var isNearSidewalkWall = false;
    var walls = window.gcsSidewalkWallSegments || [];

    if (walls.length > 0 && stage === "cruise") {
        var mLat = 111320.0;
        var mLon = 111320.0 * Math.cos(Cesium.Math.toRadians(lat));

        for (var w = 0; w < walls.length; w++) {
            var pts = walls[w].points;
            for (var p = 0; p < pts.length - 1; p++) {
                var a = pts[p], b = pts[p + 1];
                var px = (lon - a.lon) * mLon, py = (lat - a.lat) * mLat;
                var bx = (b.lon - a.lon) * mLon, by = (b.lat - a.lat) * mLat;
                var lenSq = bx * bx + by * by;
                var t = lenSq > 0 ? Math.max(0, Math.min(1, (px * bx + py * by) / lenSq)) : 0;
                var distM = Math.hypot(px - t * bx, py - t * by);

                var wallTopH = Math.max(a.maxH, b.maxH);
                // 수평 15m 이내 근접 && 고도가 도로월 상단 + 12m 이하일 때 감속 발동
                if (distM <= 15.0 && alt <= (wallTopH + 12.0)) {
                    isNearSidewalkWall = true;
                    break;
                }
            }
            if (isNearSidewalkWall) break;
        }
    }

    if (isNaN(lon) || isNaN(lat) || isNaN(alt) || lon === 0 || lat === 0) return;

    var list = window.GcsApp?.state?.waypointList || window.waypointList;
    if (!Array.isArray(list) || list.length < 2) return;
    var destNode = list[list.length - 1];

    if (elapsed >= (window.gcsLiveTimeSumRef - 0.05) || (window.gcsDroneLiveState && window.gcsDroneLiveState.currentStageString === "hover_ready")) {
        mainViewer.clock.shouldAnimate = false;
        mainViewer.scene.postRender.removeEventListener(window.gcsMultiCamRenderListener);
        window.gcsCameraTrackingModeActive = false;

        var wasAlreadyHoverReady = (window.gcsDroneLiveState && window.gcsDroneLiveState.currentStageString === "hover_ready");
        if (window.gcsDroneLiveState) {
            window.gcsDroneLiveState.currentStageString = "hover_ready";
            window.gcsDroneLiveState.isTakeoffConfirmedGuard = false;
        }

        if (window.gcsStopwatchIntervalId) {
            clearInterval(window.gcsStopwatchIntervalId);
            window.gcsStopwatchIntervalId = null;
        }

        var finalDestNode = list.find(function (n) { return n && n.id === "Destination"; });
        if (finalDestNode) {
            var finalLon = parseFloat(finalDestNode.lon);
            var finalLat = parseFloat(finalDestNode.lat);
            var finalAlt = parseFloat(finalDestNode.alt) || 150.0;
            var finalHeading = (typeof window.gcsLockedFinalHeading === "number" && !isNaN(window.gcsLockedFinalHeading))
                ? window.gcsLockedFinalHeading
                : ((typeof window.gcsSmoothCameraHeading === "number" && !isNaN(window.gcsSmoothCameraHeading))
                    ? window.gcsSmoothCameraHeading
                    : (window.gcsLiveHeadingRef || 0.0));

            var lookDist = 22.0;
            var metersPerDegLat = 111320.0;
            var metersPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(finalLat));
            mainViewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
            mainViewer.camera.setView({
                destination: Cesium.Cartesian3.fromDegrees(
                    finalLon - (lookDist * Math.sin(finalHeading)) / metersPerDegLon,
                    finalLat - (lookDist * Math.cos(finalHeading)) / metersPerDegLat,
                    finalAlt + 1.5
                ),
                orientation: { heading: finalHeading, pitch: Cesium.Math.toRadians(0.0), roll: 0.0 }
            });
        }

        // 착륙(시동 OFF)이 아닌 호버링 대기 상태로 전환 + 조종기 잠금 해제
        if (window.gcsSimulatedDroneEntity && window.gcsSimulatedDroneEntity.label) {
            window.gcsSimulatedDroneEntity.label.text = "🛸 목적지 도착 · 호버링 대기 (수동조종 가능)";
            window.gcsSimulatedDroneEntity.label.fillColor = Cesium.Color.SPRINGGREEN;
        }
        if (typeof window.unlockGamepadAfterAutonomous === "function") {
            window.unlockGamepadAfterAutonomous();
        }

        if (!wasAlreadyHoverReady && typeof window.unlockGamepadAfterAutonomous === "function") {
            window.unlockGamepadAfterAutonomous();
        }

        var statusEl = document.getElementById("hud_status_text") || document.getElementById("gcs_sim_status");
        if (statusEl) statusEl.textContent = "목적지 도착 (0° POV 호버링 대기)";
        var modeEl = document.getElementById("sitl-m-mode");
        if (modeEl) modeEl.textContent = "LOITER(호버링)";
        var badgeEl = document.getElementById("sitl-3d-badge");
        if (badgeEl) {
            badgeEl.textContent = "🟡 호버링 대기 (수동전환 가능)";
            badgeEl.style.color = "#facc15";
        }
        mainViewer.scene.requestRender();
        return;
    }

    // -------------------------------------------------------------------------
    // [동적 속도 동기화] startGcsDroneSimulation에서 산출된 실제 상승/하강 시간 연동
    // -------------------------------------------------------------------------
    var t_wait = 1.0;
    var t_hover = 3.0;
    var climbEndLimit = window.gcsLiveClimbEndRef || 6.0;          // 이륙 상승 완료 시각
    var homeHoverEndLimit = window.gcsLiveCruiseStartRef || 9.0;    // 상공 호버링 회전 완료 시각
    var descDuration = window.gcsLiveDescDurationRef || 1.5;        // 목적지 수직 하강 소요 시간

    var landingEndTime = window.gcsLiveTimeSumRef - 2.5;            // 최종 접지 완료 시각
    var landingStartTime = landingEndTime - descDuration;           // 목적지 상공 하강 시작 시각
    var destHoverStartTime = landingStartTime - 3.5;                // 목적지 상공 호버링 정렬 시작 시각

    if (elapsed <= t_wait) {
        stage = "takeoff_ready"; statusStr = "지면 모터 시동 대기"; labelColor = Cesium.Color.LIGHTGRAY;
    } else if (elapsed <= climbEndLimit) {
        stage = "takeoff_climb"; statusStr = "이륙 수직 상승 기동 (헤딩 유지)"; labelColor = Cesium.Color.ORANGE;
    } else if (elapsed <= homeHoverEndLimit) {
        stage = "takeoff_hover"; statusStr = "상공 안착 호버링 · 기수/1인칭 시점 동시 전환"; labelColor = Cesium.Color.YELLOW;
    } else if (elapsed > landingStartTime && elapsed <= landingEndTime) {
        stage = "descending_land"; statusStr = "목적지 구조물 정밀 수직 하강 착륙"; labelColor = Cesium.Color.DEEPPINK;
    } else if (elapsed > destHoverStartTime && elapsed <= landingStartTime) {
        stage = "dest_top_hover"; statusStr = "목적지 상공 정지 호버링 및 정렬"; labelColor = Cesium.Color.YELLOW;
    } else {
        stage = "cruise"; statusStr = "임무 공역 자율 순항"; labelColor = Cesium.Color.CYAN;
        if (window.gcsHoverScheduleTimestamps && window.gcsHoverScheduleTimestamps.length > 1) {
            for (var k = 1; k < window.gcsHoverScheduleTimestamps.length; k++) {
                var sch = window.gcsHoverScheduleTimestamps[k];
                if (sch && elapsed >= sch.start && elapsed <= sch.end) {
                    statusStr = "지정 노드 호버링 관제";
                    labelColor = Cesium.Color.YELLOW;
                    break;
                }
            }
        }
    }

    if (window.gcsDroneLiveState) window.gcsDroneLiveState.currentStageString = stage;

    // 도로월 통과 시 감속(브레이크) 및 통과 후 정상 속도 복귀
    if (isNearSidewalkWall) {
        mainViewer.clock.multiplier = 0.25; // 평상시 속도의 25%로 감속 브레이크
        statusStr = "⚠️ 도로월 구역 감속 통과 (브레이크 작동)";
        labelColor = Cesium.Color.ORANGERED;
    } else if (mainViewer.clock.multiplier !== 1.0) {
        mainViewer.clock.multiplier = 1.0; // 도로월 이탈 시 정상 순항 속도 복구
    }


    if (window.gcsSimulatedDroneEntity && window.gcsSimulatedDroneEntity.label) {
        window.gcsSimulatedDroneEntity.label.text = "🛸 " + statusStr + " (" + Math.round(alt) + "m)";
        window.gcsSimulatedDroneEntity.label.fillColor = labelColor;
    }

    var finalCameraHeading = window.gcsLiveHeadingRef;

    if (window.gcsCameraTrackingModeActive) {
        mainViewer.trackedEntity = undefined;
        mainViewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);

        var targetHeadingRadian = window.gcsLiveHeadingRef || 0.0;
        var currentWpIndex = (window.gcsHoverScheduleTimestamps && window.gcsHoverScheduleTimestamps.length > 0)
            ? window.gcsHoverScheduleTimestamps.findIndex(function (ts) { return elapsed >= ts.start && elapsed <= ts.end; })
            : -1;

        var nextTargetNode = destNode;
        var flightPathPoints = list.filter(function (n) { return n && n.id !== "Home" && n.id !== "Destination"; });

        if (elapsed <= homeHoverEndLimit) {
            nextTargetNode = (flightPathPoints.length > 0) ? flightPathPoints : destNode;
        } else if (currentWpIndex !== -1) {
            nextTargetNode = (currentWpIndex < flightPathPoints.length) ? flightPathPoints[currentWpIndex] : destNode;
        } else if (flightPathPoints.length > 0) {
            for (var k = 0; k < flightPathPoints.length; k++) {
                var nodeSch = window.gcsHoverScheduleTimestamps[k + 1];
                if (nodeSch && elapsed < nodeSch.start) {
                    nextTargetNode = flightPathPoints[k];
                    break;
                }
            }
        }

        if (nextTargetNode && elapsed <= destHoverStartTime) {
            var currentDronePos = Cesium.Cartesian3.fromDegrees(lon, lat, alt);
            var targetNodePos = Cesium.Cartesian3.fromDegrees(parseFloat(nextTargetNode.lon), parseFloat(nextTargetNode.lat), alt);
            try {
                var localMatrix = Cesium.Matrix4.inverse(Cesium.Transforms.eastNorthUpToFixedFrame(currentDronePos), new Cesium.Matrix4());
                if (Cesium.defined(localMatrix)) {
                    var localVector = Cesium.Matrix4.multiplyByPoint(localMatrix, targetNodePos, new Cesium.Cartesian3());
                    var dynamicCalcHeading = Math.atan2(localVector.x, localVector.y);
                    if (!isNaN(dynamicCalcHeading) && isFinite(dynamicCalcHeading)) targetHeadingRadian = dynamicCalcHeading;
                }
            } catch (err) { }
        }

        if (typeof window.gcsSmoothCameraHeading === "undefined" || elapsed <= climbEndLimit) {
            window.gcsSmoothCameraHeading = 0.0;
        }

        var targetPitchDeg = -45.0;
        var currentAltOffset = 85.0;

        var destAlignedHeadingRad = window.gcsSmoothCameraHeading;
        if (destNode) {
            if (destNode.heading_deg !== undefined && !isNaN(parseFloat(destNode.heading_deg))) {
                destAlignedHeadingRad = Cesium.Math.toRadians(parseFloat(destNode.heading_deg));
            } else if (destNode.heading_H !== undefined && !isNaN(parseFloat(destNode.heading_H))) {
                destAlignedHeadingRad = parseFloat(destNode.heading_H);
            }
        }

        var lerpHeading = function (targetRad) {
            var diff = targetRad - window.gcsSmoothCameraHeading;
            while (diff < -Math.PI) diff += Math.PI * 2;
            while (diff > Math.PI) diff -= Math.PI * 2;
            window.gcsSmoothCameraHeading += diff * 0.12;
        };

        if (elapsed <= climbEndLimit) {
            // 1) 이륙 상승: 헤딩 0° 고정 및 탑뷰(-90°) 유지하며 수직 상승만 수행
            targetPitchDeg = -90.0;
            currentAltOffset = 60.0;
            window.gcsSmoothCameraHeading = 0.0;
            window.gcsLocked12OClockHeading = undefined;
        } else if (elapsed <= homeHoverEndLimit) {
            // 2) 이륙 상공 도착 후 호버링(3.0초): 기수 화살표 회전과 카메라 1인칭 시점(-90° -> -45°) 동시 전환
            var hoverProgress = Math.min(1.0, Math.max(0.0, (elapsed - climbEndLimit) / t_hover));
            var smooth = hoverProgress * hoverProgress * (3.0 - 2.0 * hoverProgress);
            targetPitchDeg = -90.0 + (smooth * 45.0);
            currentAltOffset = 60.0 + (smooth * 25.0);
            var initDiff = targetHeadingRadian;
            while (initDiff < -Math.PI) initDiff += Math.PI * 2;
            while (initDiff > Math.PI) initDiff -= Math.PI * 2;
            window.gcsSmoothCameraHeading = initDiff * smooth;
        } else if (elapsed <= destHoverStartTime) {
            targetPitchDeg = -45.0;
            currentAltOffset = 85.0;
            window.gcsLocked12OClockHeading = undefined;
            lerpHeading(targetHeadingRadian);
        } else if (elapsed <= landingStartTime) {
            if (window.gcsHoverStartHeading === undefined) window.gcsHoverStartHeading = window.gcsSmoothCameraHeading;
            var destHoverProgress = Math.min(1.0, Math.max(0.0, (elapsed - destHoverStartTime) / 3.5));
            var smoothDest = destHoverProgress * destHoverProgress * (3.0 - 2.0 * destHoverProgress);
            var hoverAngleDiff = destAlignedHeadingRad - window.gcsHoverStartHeading;
            while (hoverAngleDiff < -Math.PI) hoverAngleDiff += Math.PI * 2;
            while (hoverAngleDiff > Math.PI) hoverAngleDiff -= Math.PI * 2;
            window.gcsSmoothCameraHeading = window.gcsHoverStartHeading + (hoverAngleDiff * smoothDest);
            window.gcsLocked12OClockHeading = destAlignedHeadingRad;
            currentAltOffset = 85.0 - (smoothDest * 63.0);
            targetPitchDeg = -45.0 - (smoothDest * 45.0);
        } else if (elapsed <= landingEndTime) {
            window.gcsSmoothCameraHeading = destAlignedHeadingRad;
            targetPitchDeg = -90.0;
            currentAltOffset = 22.0;
        } else {
            window.gcsSmoothCameraHeading = destAlignedHeadingRad;
            var povProgress = Math.min(1.0, Math.max(0.0, (elapsed - landingEndTime) / 2.5));
            var smoothPov = povProgress * povProgress * (3.0 - 2.0 * povProgress);
            targetPitchDeg = -90.0 + (smoothPov * 90.0);
            currentAltOffset = 22.0 - (smoothPov * 20.5);
        }
        finalCameraHeading = window.gcsSmoothCameraHeading;
        var lookDistanceMeters = 0.0;
        var pitchAbs = Math.abs(targetPitchDeg);
        if (elapsed > landingEndTime) {
            var povRatio = Math.min(1.0, Math.max(0.0, (elapsed - landingEndTime) / 2.5));
            lookDistanceMeters = (povRatio * povRatio * (3.0 - 2.0 * povRatio)) * 22.0;
        } else if (pitchAbs < 89.5) {
            lookDistanceMeters = currentAltOffset / Math.tan(Cesium.Math.toRadians(Math.max(15.0, pitchAbs)));
        }
        var metersPerDegLat = 111320.0;
        var metersPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(lat));
        mainViewer.camera.setView({
            destination: Cesium.Cartesian3.fromDegrees(
                lon - (lookDistanceMeters * Math.sin(finalCameraHeading)) / metersPerDegLon,
                lat - (lookDistanceMeters * Math.cos(finalCameraHeading)) / metersPerDegLat,
                alt + currentAltOffset
            ),
            orientation: { heading: finalCameraHeading, pitch: Cesium.Math.toRadians(targetPitchDeg), roll: 0.0 }
        });
    }
    var liveHeadingDegree = (finalCameraHeading * (180 / Math.PI));
    if (isNaN(liveHeadingDegree) || !isFinite(liveHeadingDegree)) liveHeadingDegree = 0.0;
    if (liveHeadingDegree < 0) liveHeadingDegree += 360.0;
    if (currentHudContainer && currentHudContainer.style.display === "block") {
        if (elStatus) elStatus.innerText = statusStr;
        if (elStage) elStage.innerText = (stage.indexOf("takeoff_ready") !== -1 || stage.indexOf("takeoff_climb") !== -1 ? "🛫 이륙 및 고도 상승 고정" : (stage.indexOf("descending_land") !== -1 ? "🛬 목적지 정밀 착륙 하강" : "🛸 임무 공역 자율 순항"));
        if (elAlt) elAlt.innerText = Math.round(alt);
        if (elHeading) elHeading.innerText = liveHeadingDegree.toFixed(1);
        if (elCoords) elCoords.innerText = "X: " + lon.toFixed(5) + ", Y: " + lat.toFixed(5);
    }
    var canvas = document.getElementById("gcs_hud_minimap_canvas");
    if (canvas && window.GcsThreeRadar && typeof window.GcsThreeRadar.update === "function") {
        try { window.GcsThreeRadar.update([], lon, lat, alt); } catch (e) { }
    }
};



window.rebuildGcsPipelineAndLabels = function () {
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
    var mainViewer = ws3d.viewer;
    var scene = mainViewer.scene;

    if (window.gcsDroneLiveState && window.gcsDroneLiveState.isTakeoffConfirmedGuard === true) {
        if (window.gcsDroneLiveState.currentStageString !== "landing_done") return;
    }

    var fireZoneEntities = window.GcsApp.state.gcsFireZoneEntities || [];
    fireZoneEntities.forEach(function (e) { if (e && mainViewer.entities.contains(e)) mainViewer.entities.remove(e); });

    // 잔여 WP_n 라벨 및 공역 프레임 엔티티 정리
    var toRemoveWp = [];
    mainViewer.entities.values.forEach(function (ent) {
        if (!ent || !ent.label || !ent.label.text) return;
        var txt = String(ent.label.text.getValue(mainViewer.clock.currentTime) || "");
        if (/^WP_\d+/.test(txt)) toRemoveWp.push(ent);
    });
    toRemoveWp.forEach(function (ent) { mainViewer.entities.remove(ent); });

    window.GcsApp.state.gcsFireZoneEntities = [];

    ["GCS_HPAD_CORE", "GCS_HPAD_PIN"].forEach(function (id) {
        var ent = mainViewer.entities.getById(id);
        if (ent) mainViewer.entities.remove(ent);
    });

    var pipeLinePositions = [];
    var list = window.GcsApp.state.waypointList || window.waypointList || [];
    if (!Array.isArray(list) || list.length === 0) return;

    list.forEach(function (node) {
        if (!node || !node.id) return;
        if (String(node.id).toLowerCase() === "home") node.id = "Home";

        var nodeLon = parseFloat(node.lon);
        var nodeLat = parseFloat(node.lat);
        var nodeAlt = parseFloat(node.alt);
        var groundHeight = scene.globe ? Math.round(scene.globe.getHeight(Cesium.Cartographic.fromDegrees(nodeLon, nodeLat)) || 0) : 0;
        var buildingBaseHeight = Math.round(parseFloat(node.roofBase) || groundHeight);
        pipeLinePositions.push(Cesium.Cartesian3.fromDegrees(nodeLon, nodeLat, nodeAlt));

        var nodeColor = (node.id === "Home") ? Cesium.Color.DARKORANGE : ((node.id === "Destination") ? Cesium.Color.RED : Cesium.Color.CYAN);
        var isHomeCardOnly = (node.id === "Home" && (node.isHomeCard === true || node.portName === "홈카드"));

        // 일반 포트(새포트 추가)인 경우에만 노란 H 패드 원, 핀, 삼각 공역 프레임을 그림 (홈카드는 생략)
        if (!isHomeCardOnly) {
            if (node.id === "Home") {
                var positions = [];
                for (var i = 0; i <= 360; i += 5) {
                    var radians = Cesium.Math.toRadians(i);
                    positions.push(Cesium.Cartesian3.fromDegrees(nodeLon + (0.00012 * Math.cos(radians)), nodeLat + (0.00012 * Math.sin(radians)), buildingBaseHeight + 0.3));
                }
                window.GcsApp.state.gcsFireZoneEntities.push(
                    mainViewer.entities.add({ id: "GCS_HPAD_CORE", polyline: { positions: positions, width: 6.0, material: Cesium.Color.YELLOW, disableDepthTestDistance: Number.POSITIVE_INFINITY } }),
                    mainViewer.entities.add({ id: "GCS_HPAD_PIN", position: Cesium.Cartesian3.fromDegrees(nodeLon, nodeLat, buildingBaseHeight + 0.5), point: { pixelSize: 18, color: Cesium.Color.DEEPPINK, outlineColor: Cesium.Color.WHITE, outlineWidth: 3, disableDepthTestDistance: Number.POSITIVE_INFINITY } })
                );
            }

            var nodeHeadingDeg = (node.heading_deg !== undefined && !isNaN(parseFloat(node.heading_deg))) ? parseFloat(node.heading_deg) : 0;
            var headRad = Cesium.Math.toRadians(nodeHeadingDeg);
            var metersPerDegLat = 111320.0;
            var metersPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(nodeLat));

            var basePoints = [
                { angleRad: headRad, distMeters: 6.5 },
                { angleRad: headRad + Cesium.Math.toRadians(135), distMeters: 4.5 },
                { angleRad: headRad - Cesium.Math.toRadians(135), distMeters: 4.5 }
            ].map(function (v) {
                return {
                    lon: nodeLon + (v.distMeters * Math.sin(v.angleRad)) / metersPerDegLon,
                    lat: nodeLat + (v.distMeters * Math.cos(v.angleRad)) / metersPerDegLat
                };
            });

            if (node.id === "Destination" || node.id === "Home") {
                var nosePoint = basePoints[0];
                var noseColor = (node.id === "Destination") ? Cesium.Color.YELLOW : Cesium.Color.CYAN;
                window.GcsApp.state.gcsFireZoneEntities.push(
                    mainViewer.entities.add({
                        position: Cesium.Cartesian3.fromDegrees(nosePoint.lon, nosePoint.lat, nodeAlt + 0.3),
                        point: { pixelSize: 12, color: noseColor, outlineColor: Cesium.Color.BLACK, outlineWidth: 2, disableDepthTestDistance: Number.POSITIVE_INFINITY }
                    }),
                    mainViewer.entities.add({
                        polyline: {
                            positions: [Cesium.Cartesian3.fromDegrees(nodeLon, nodeLat, nodeAlt + 0.3), Cesium.Cartesian3.fromDegrees(nosePoint.lon, nosePoint.lat, nodeAlt + 0.3)],
                            width: 4.0, material: noseColor, arcType: Cesium.ArcType.NONE, disableDepthTestDistance: Number.POSITIVE_INFINITY
                        }
                    })
                );
            }

            basePoints.forEach(function (pt, idx) {
                var nextPt = basePoints[(idx + 1) % basePoints.length];
                window.GcsApp.state.gcsFireZoneEntities.push(
                    mainViewer.entities.add({ polyline: { positions: [Cesium.Cartesian3.fromDegrees(pt.lon, pt.lat, buildingBaseHeight), Cesium.Cartesian3.fromDegrees(nextPt.lon, nextPt.lat, buildingBaseHeight)], width: 4.5, material: Cesium.Color.fromAlpha(nodeColor, 0.95), arcType: Cesium.ArcType.NONE, disableDepthTestDistance: Number.POSITIVE_INFINITY } }),
                    mainViewer.entities.add({ polyline: { positions: [Cesium.Cartesian3.fromDegrees(pt.lon, pt.lat, nodeAlt), Cesium.Cartesian3.fromDegrees(nextPt.lon, nextPt.lat, nodeAlt)], width: 4.5, material: Cesium.Color.fromAlpha(nodeColor, 0.95), arcType: Cesium.ArcType.NONE, disableDepthTestDistance: Number.POSITIVE_INFINITY } }),
                    mainViewer.entities.add({ polyline: { positions: [Cesium.Cartesian3.fromDegrees(pt.lon, pt.lat, buildingBaseHeight), Cesium.Cartesian3.fromDegrees(pt.lon, pt.lat, nodeAlt)], width: 3.0, material: Cesium.Color.fromAlpha(nodeColor, 0.7), arcType: Cesium.ArcType.NONE, disableDepthTestDistance: Number.POSITIVE_INFINITY } })
                );
            });
        }

        // 라벨 텍스트 구성 (홈카드 및 포트 설정 시 입력된 이름을 대형 텍스트로 표시)
        var isAptOrBuilding = (node.isBuilding === true || (node.address && (node.address.indexOf("건물") !== -1 || node.address.indexOf("옥상") !== -1 || node.address.indexOf("아파트") !== -1)));
        var labelDisplayText = node.id + " (" + Math.round(nodeAlt) + "m)";
        var labelFont = 'bold 14px "Malgun Gothic", sans-serif';
        var labelFillColor = nodeColor;
        var labelPixelOffset = new Cesium.Cartesian2(0, -10);
        var labelAltitude = nodeAlt + 0.5;

        if (node.id === "Home") {
            labelDisplayText = (node.portName && node.portName !== "#라인") ? node.portName : "홈카드";
            labelFont = '900 34px "Malgun Gothic", sans-serif';
            labelFillColor = Cesium.Color.YELLOW;
            labelPixelOffset = isHomeCardOnly ? new Cesium.Cartesian2(0, 0) : new Cesium.Cartesian2(0, -28);
            labelAltitude = buildingBaseHeight + 1.5;
        } else if (node.id === "Destination" || isAptOrBuilding) {
            var estimatedFloor = Math.max(1, Math.round(Math.max(0, nodeAlt - groundHeight) / 3.0));
            labelDisplayText = node.id + " " + Math.round(nodeAlt) + "m (" + estimatedFloor + "층)";
        }

        window.GcsApp.state.gcsFireZoneEntities.push(
            mainViewer.entities.add({
                position: Cesium.Cartesian3.fromDegrees(nodeLon, nodeLat, labelAltitude),
                label: {
                    text: labelDisplayText,
                    font: labelFont,
                    fillColor: labelFillColor,
                    outlineColor: Cesium.Color.BLACK,
                    outlineWidth: 6,
                    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                    verticalOrigin: isHomeCardOnly ? Cesium.VerticalOrigin.CENTER : Cesium.VerticalOrigin.BOTTOM,
                    pixelOffset: labelPixelOffset,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            })
        );
    });

    if (pipeLinePositions.length > 1) {
        window.GcsApp.state.gcsFireZoneEntities.push(
            mainViewer.entities.add({
                polyline: {
                    positions: pipeLinePositions,
                    width: 5,
                    material: new Cesium.PolylineGlowMaterialProperty({ glowPower: 0.3, color: Cesium.Color.SPRINGGREEN }),
                    arcType: Cesium.ArcType.NONE,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            })
        );
    }
    scene.requestRender();
};

window.renderWaypointListUI = function () {
    var container = document.getElementById("wp_list_container") || document.getElementById("gcs_waypoint_list_container") || document.getElementById("waypoint_list");
    if (!container) return;

    var list = window.GcsApp.state.waypointList || [];
    container.innerHTML = "";
    var mainViewer = (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) ? ws3d.viewer : null;

    var calcTrueNorthBearing = function (deg) {
        var cwDeg = Math.round(deg) % 360;
        if (cwDeg < 0) cwDeg += 360;
        var directions = ["N", "NE", "E", "SE", "S", "SW", "W", "NW", "N"];
        var compassCode = directions[Math.round(cwDeg / 45)];
        var radVal = (typeof Cesium !== "undefined" && Cesium.Math)
            ? Cesium.Math.toRadians(cwDeg)
            : (cwDeg * Math.PI) / 180.0;
        return { code: compassCode, deg: cwDeg, rad: radVal, text: compassCode + " " + cwDeg + ".0°" };
    };

    list.forEach(function (wp) {
        if (!wp || !wp.id) return;
        if (String(wp.id).toLowerCase() === "home") wp.id = "Home";

        var numLon = parseFloat(wp.lon);
        var numLat = parseFloat(wp.lat);
        var finalCalculatedHeight = Math.round(parseFloat(wp.roofBase) || 0);
        var isBuildingNode = (wp.isBuilding === true || (wp.address && (wp.address.indexOf("건물") !== -1 || wp.address.indexOf("옥상") !== -1)));
        var heightLabelText = isBuildingNode ? "건물고도" : "지면고도";
        var labelStyleColor = isBuildingNode ? "#fffa65" : "#00ffcc";
        var absoluteControlAlt = Math.round(parseFloat(wp.alt));

        var headingBadgeHtml = "";
        if (wp.id === "Home" || wp.id === "Destination") {
            var capturedDeg = (wp.heading_deg !== undefined && !isNaN(parseFloat(wp.heading_deg)))
                ? parseFloat(wp.heading_deg)
                : (mainViewer && mainViewer.camera ? Cesium.Math.toDegrees(mainViewer.camera.heading) : 0);
            var bearing = calcTrueNorthBearing(capturedDeg);
            wp.heading_deg = bearing.deg;
            wp.heading_compass = bearing.code;
            if (wp.id === "Home") wp.heading_rad = bearing.rad;
            if (wp.id === "Destination") wp.heading_H = bearing.rad;

            var badgeColor = (wp.id === "Home") ? "#f1c40f" : "#2ecc71";
            var badgeBorder = (wp.id === "Home") ? "rgba(241, 196, 15, 0.35)" : "rgba(46, 204, 113, 0.35)";
            var badgeIcon = (wp.id === "Home") ? "🧭" : "🎯";

            headingBadgeHtml = `
                <div style="margin-top: 6px; display: flex; align-items: center; gap: 6px; font-size: 12px; background: rgba(0,0,0,0.45); padding: 5px 10px; border-radius: 4px; border: 1px solid ${badgeBorder}; white-space: nowrap;">
                    <span style="color: ${badgeColor}; font-weight: bold;">${badgeIcon} 기체기수:</span>
                    <strong style="color: #ffffff; font-family: monospace;">${bearing.text}</strong>
                </div>
            `;
        }

        var card = document.createElement("div");
        card.className = "gcs-waypoint-card" + (wp.id === "Home" ? " active" : "");
        card.id = "card_waypoint_" + wp.id;

        // map_3d.js renderWaypointListUI 내부
        var isHomeCardType = Boolean(wp.id === "Home" && (wp.isHomeCard === true || wp.portId === "home_unique_slot"));
        var themeColor = isHomeCardType
            ? "#10b981" // 홈카드: 에메랄드 그린
            : ((wp.id === "Home") ? "#f1c40f" : (wp.id === "Destination") ? "#ef5350" : "#3498db");
        var cardBgColor = isHomeCardType
            ? "rgba(6, 78, 59, 0.45)" // 홈카드 전용 은은한 청록 다크 배경
            : "rgba(30, 39, 46, 0.95)";

        card.style.cssText = "margin: 4px 0 6px 0; padding: 12px; background: " + cardBgColor + "; border-left: 4px solid " + themeColor + "; border: 1px solid " + (isHomeCardType ? "rgba(16, 185, 129, 0.4)" : "transparent") + "; border-left-width: 4px; border-radius: 6px; box-sizing: border-box; color: #ffffff; text-align: left; width: 100%; box-shadow: 0 4px 15px rgba(0,0,0,0.2); cursor: pointer; transition: 0.2s;";

        var cardTitle = wp.id === "Home" ? "🚩 출발지 (Home)" : (wp.id === "Destination" ? "🎯 목적지 (Destination)" : "🛸 경유지 (" + wp.id + ")");
        var actionBtnHtml = (wp.id === "Home")
            ? `<button class="gcs-home-save-btn" style="background: #f1c40f; border: none; color: #000; cursor: pointer; padding: 3px 8px; border-radius: 4px; font-weight: bold; font-size: 11px; z-index: 10; transition: 0.2s;">💾 저장</button>`
            : `<button class="gcs-wp-delete-btn" style="background: #ef5350; border: none; color: #fff; cursor: pointer; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 11px; z-index: 10;">삭제</button>`;
        var displayAddress = wp.address || (wp.id === "Home" ? "사용자 설정 락온 공역 출발지" : "자연 평지 공역");

        var curHomeObj = (typeof wp !== "undefined" ? wp : (typeof node !== "undefined" ? node : null));

        if (curHomeObj && curHomeObj.id === "Home") {
            var tpl = document.getElementById("gcs-home-card-template");
            if (tpl) {
                card.innerHTML = "";
                card.appendChild(tpl.content.cloneNode(true));

                var baseGroundH = (typeof finalCalculatedHeight !== "undefined")
                    ? Math.round(parseFloat(finalCalculatedHeight) || 0)
                    : Math.round(parseFloat(curHomeObj.roofBase) || 0);
                var curCamH = (curHomeObj.camHeight !== undefined && !isNaN(parseFloat(curHomeObj.camHeight)))
                    ? Math.round(parseFloat(curHomeObj.camHeight))
                    : (typeof window.getCurrentVWorldCamHeight === "function" ? window.getCurrentVWorldCamHeight() : 26);
                var curCamPitch = (curHomeObj.camPitch !== undefined && !isNaN(parseFloat(curHomeObj.camPitch)))
                    ? Math.round(parseFloat(curHomeObj.camPitch))
                    : (typeof window.getCurrentVWorldCamPitch === "function" ? window.getCurrentVWorldCamPitch() : 10);
                var curHeadingDeg = (curHomeObj.heading_deg !== undefined && !isNaN(parseFloat(curHomeObj.heading_deg)))
                    ? ((Math.round(parseFloat(curHomeObj.heading_deg)) % 360) + 360) % 360
                    : (typeof window.getCurrentVWorldCamHeading === "function" ? window.getCurrentVWorldCamHeading() : 0);

                var showLon = (typeof numLon !== "undefined") ? numLon : Number(curHomeObj.lon);
                var showLat = (typeof numLat !== "undefined") ? numLat : Number(curHomeObj.lat);

                var nameEl = card.querySelector("#gcs_port_name_input");
                var hdgInputEl = card.querySelector("#gcs_port_cam_heading");
                var hdgDirEl = card.querySelector("#gcs_port_heading_dir");
                var coordsEl = card.querySelector(".tpl-home-coords");
                var groundEl = card.querySelector(".tpl-home-ground-alt");
                var camHEl = card.querySelector("#gcs_port_cam_height");
                var camPEl = card.querySelector("#gcs_port_cam_pitch");

                if (nameEl) nameEl.value = curHomeObj.portName || "#라인";
                if (hdgInputEl) hdgInputEl.value = curHeadingDeg;
                if (hdgDirEl && typeof window.getCompassDirText === "function") {
                    hdgDirEl.textContent = window.getCompassDirText(curHeadingDeg);
                }
                if (coordsEl) coordsEl.textContent = "X:" + showLon.toFixed(5) + ", Y:" + showLat.toFixed(5);
                if (groundEl) groundEl.textContent = "지면고도: " + baseGroundH + "m";
                if (camHEl) camHEl.value = curCamH;
                if (camPEl) camPEl.value = curCamPitch;

                // // [map_3d.js renderWaypointListUI 내부 - if (curHomeObj && curHomeObj.id === "Home") 블록 끝부분]
                // var existingSaveBtn = card.querySelector(".gcs-home-save-btn");
                // if (existingSaveBtn && !card.querySelector(".gcs-home-view-reset-btn")) {
                //     var viewResetBtn = document.createElement("button");
                //     viewResetBtn.type = "button";
                //     viewResetBtn.className = "gcs-home-view-reset-btn";
                //     viewResetBtn.textContent = "🎯 뷰복귀";
                //     viewResetBtn.title = "저장된 카메라 위치·높이·각도로 시점 복귀";
                //     viewResetBtn.style.cssText = "background: #0284c7; border: 1px solid #38bdf8; color: #ffffff; cursor: pointer; padding: 3px 7px; border-radius: 4px; font-weight: bold; font-size: 11px; margin-right: 4px; white-space: nowrap;";

                //     viewResetBtn.addEventListener("click", function (e) {
                //         e.stopPropagation();
                //         window.focusGcsNodeOnMap(showLon, showLat, baseGroundH);
                //     });

                //     existingSaveBtn.parentNode.insertBefore(viewResetBtn, existingSaveBtn);
                // }
                // [map_3d.js renderWaypointListUI 내부 - if (curHomeObj && curHomeObj.id === "Home") 블록 끝부분]
                var nameInputEl = card.querySelector("#gcs_port_name_input");
                if (nameInputEl) {
                    nameInputEl.style.minWidth = "105px";
                    nameInputEl.style.flex = "1";
                }

                // 기존 상단에 넣었던 뷰복귀 버튼이 있으면 제거
                var oldResetBtn = card.querySelector(".gcs-home-view-reset-btn");
                if (oldResetBtn) oldResetBtn.remove();

                // 카드 맨 아래쪽에 전체 너비 [🎯 저장된 시점으로 뷰복귀] 버튼 배치
                var viewResetBtn = document.createElement("button");
                viewResetBtn.type = "button";
                viewResetBtn.className = "gcs-home-view-reset-btn";
                viewResetBtn.textContent = "🎯 저장된 시점으로 뷰복귀";
                viewResetBtn.style.cssText = "width: 100%; margin-top: 8px; padding: 6px 0; background: #0284c7; border: 1px solid #38bdf8; color: #ffffff; cursor: pointer; border-radius: 4px; font-weight: bold; font-size: 12px;";

                viewResetBtn.addEventListener("click", function (e) {
                    e.stopPropagation();
                    if (typeof window.restoreSavedPortCameraView === "function") {
                        window.restoreSavedPortCameraView(false);
                    } else {
                        window.focusGcsNodeOnMap(showLon, showLat, baseGroundH);
                    }
                });

                card.appendChild(viewResetBtn);

            }
        } else {
            // 기존 경유지(WP) 및 목적지(Destination) 카드는 원래 디자인 그대로 유지
            card.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                    <span style="font-weight: bold; color: ${themeColor}; font-size: 14px;">${cardTitle}</span>
                    ${actionBtnHtml}
                </div>
                ${headingBadgeHtml}
                <div style="font-size: 12px; color: #bdc3c7; line-height: 1.5; margin-top: 6px; margin-bottom: 6px;">
                    <div style="font-weight: bold; color: #fff; margin-bottom: 2px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">지점: ${displayAddress}</div>
                    <div style="display: flex; gap: 12px; font-family: monospace;">
                        <span>X: ${numLon.toFixed(6)}</span>
                        <span>Y: ${numLat.toFixed(6)}</span>
                    </div>
                </div>
                <div style="margin-top: 6px; padding-top: 6px; border-top: 1px solid rgba(255,255,255,0.08); display: flex; align-items: center; justify-content: space-between; gap: 2px; width: 100%; box-sizing: border-box;">
                    <div style="display: flex; align-items: center; gap: 2px; font-size: 11px; color: #bdc3c7; white-space: nowrap;">
                        <span>${heightLabelText}:</span>
                        <strong style="color: ${labelStyleColor}; font-size: 11px;">${finalCalculatedHeight}m</strong>
                    </div>
                    <div style="display: flex; align-items: center; gap: 2px; white-space: nowrap;">
                        <span style="font-weight: bold; color: ${themeColor}; font-size: 11px;">관제고도:</span>
                        <div style="display: inline-flex; align-items: center; background: #111; border: 1px solid ${themeColor}; border-radius: 3px; padding: 1px 2px;">
                            <button class="gcs-wp-alt-down-scroll" style="background:none; border:none; color:${themeColor}; cursor:pointer; font-weight:bold; font-size:9px; padding:0 1px; line-height:1;">▼</button>
                            <input type="number" class="gcs-node-alt-dynamic-input" value="${absoluteControlAlt}" style="width: 36px; background: transparent; color: ${themeColor}; border: none; text-align: center; font-size: 11px; font-weight: bold; padding: 0; margin: 0;" readonly />
                            <button class="gcs-wp-alt-up-scroll" style="background:none; border:none; color:${themeColor}; cursor:pointer; font-weight:bold; font-size:9px; padding:0 1px; line-height:1;">▲</button>
                        </div>
                        <span style="color: ${themeColor}; font-weight: bold; font-size: 11px;">m</span>
                    </div>
                </div>
            `;
        }

        if (typeof window.syncHomeCardLabelBadge === "function") {
            window.syncHomeCardLabelBadge();
        }

        var saveBtn = card.querySelector(".gcs-home-save-btn");
        if (saveBtn) {
            saveBtn.addEventListener("click", function (e) {
                e.stopPropagation();
                localStorage.setItem("gcs_permanent_home_lock", JSON.stringify({
                    id: "Home", lon: numLon, lat: numLat, alt: parseFloat(wp.alt) || 150,
                    roofBase: finalCalculatedHeight, calculatedRoofHeight: finalCalculatedHeight,
                    address: displayAddress, heading_deg: wp.heading_deg || 0
                }));
                var originalText = saveBtn.innerHTML;
                saveBtn.innerHTML = "✅ 저장됨";
                saveBtn.style.background = "#2ecc71";
                saveBtn.style.color = "#fff";
                setTimeout(function () {
                    saveBtn.innerHTML = originalText;
                    saveBtn.style.background = "#f1c40f";
                    saveBtn.style.color = "#000";
                }, 1200);
            });
        }

        var stepMeters = (wp.id === "Destination" || isBuildingNode) ? 3 : 5;
        var minAllowedAlt = finalCalculatedHeight + 0;  // +10
        if ((wp.id === "Destination" || isBuildingNode) && mainViewer && mainViewer.scene && mainViewer.scene.globe) {
            var groundElev = mainViewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(numLon, numLat)) || 86;
            minAllowedAlt = Math.round(groundElev) + 3;
        }

        // card.querySelector(".gcs-wp-alt-down-scroll").addEventListener("click", function (e) {
        //     e.stopPropagation();
        //     var inputEl = card.querySelector(".gcs-node-alt-dynamic-input");
        //     var nextVal = Math.max(minAllowedAlt, (parseInt(inputEl.value, 10) || 150) - stepMeters);
        //     inputEl.value = nextVal; wp.alt = nextVal; wp.altitude_Z = nextVal;
        //     if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
        // });

        var btnDown = card.querySelector(".gcs-wp-alt-down-scroll");
        if (btnDown) {
            btnDown.addEventListener("click", function (e) {
                e.stopPropagation();
                var inputEl = card.querySelector(".gcs-node-alt-dynamic-input");
                var nextVal = Math.max(minAllowedAlt, (parseInt(inputEl.value, 10) || 150) - stepMeters);
                inputEl.value = nextVal; wp.alt = nextVal; wp.altitude_Z = nextVal;
                if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
            });
        }

        var btnUp = card.querySelector(".gcs-wp-alt-up-scroll");
        if (btnUp) {
            btnUp.addEventListener("click", function (e) {
                e.stopPropagation();
                var inputEl = card.querySelector(".gcs-node-alt-dynamic-input");
                var nextVal = Math.min(1200, (parseInt(inputEl.value, 10) || 150) + stepMeters);
                inputEl.value = nextVal; wp.alt = nextVal; wp.altitude_Z = nextVal;
                if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
            });
        }

        var delBtn = card.querySelector(".gcs-wp-delete-btn");
        if (delBtn) {
            delBtn.addEventListener("click", function (e) {
                e.stopPropagation();
                window.GcsApp.state.waypointList = window.GcsApp.state.waypointList.filter(function (item) {
                    if (!item) return false;
                    if (wp.id === "Destination" && String(item.id).indexOf("WP_AUTO_") === 0) return false;
                    return item.id !== wp.id;
                });
                window.waypointList = window.GcsApp.state.waypointList;
                window.gcsAutoNodesPreparedGuard = false;
                if (wp.id === "Destination" && typeof window.clearGcsSimulationResiduals === "function") {
                    window.clearGcsSimulationResiduals();
                }
                if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
                window.renderWaypointListUI();
            });
        }

        // card.addEventListener("click", function (e) {
        //     // Home 카드 내부의 입력창(포트명, 카메라 높이, 각도)이나 버튼 클릭 시 시점 초기화 방지
        //     if (wp.id === "Home" && (e.target.tagName === "INPUT" || e.target.tagName === "BUTTON")) {
        //         return;
        //     }
        //     window.focusGcsNodeOnMap(numLon, numLat, finalCalculatedHeight);
        // });

        // [map_3d.js renderWaypointListUI 맨 아래]
        if (wp.id !== "Home") {
            card.addEventListener("click", function (e) {
                if (e.target.tagName === "INPUT" || e.target.tagName === "BUTTON") return;
                window.focusGcsNodeOnMap(numLon, numLat, finalCalculatedHeight);
            });
        }

        container.appendChild(card);
    });
};

window.clearGcsSimulationResiduals = function () {
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
    var mainViewer = ws3d.viewer;

    if (window.gcsSimulatedDroneEntity) {
        mainViewer.entities.remove(window.gcsSimulatedDroneEntity);
        window.gcsSimulatedDroneEntity = null;
    }
    ["GCS_DRONE_LIVE_HEADING_ARROW",
        "GCS_DRONE_AXIS_X", "GCS_DRONE_AXIS_X_HEAD",
        "GCS_DRONE_AXIS_Y", "GCS_DRONE_AXIS_Y_HEAD",
        "GCS_DRONE_AXIS_Z", "GCS_DRONE_AXIS_Z_HEAD",
        "GCS_3D_MAP_COMPASS_LINE"
    ].forEach(function (id) {
        var ent = mainViewer.entities.getById(id);
        if (ent) mainViewer.entities.remove(ent);
    });

    if (window.gcsDroneLiveState) window.gcsDroneLiveState.isTakeoffConfirmedGuard = false;
    mainViewer.scene.requestRender();
};

// =========================================================================
// 11. 임무경로 JSON 내보내기 / 불러오기 및 HUD 스위칭
// =========================================================================
window.exportMissionJSON = function () {
    var list = window.GcsApp?.state?.waypointList || window.waypointList || [];
    if (!Array.isArray(list) || list.length < 2) {
        alert("⚠️ 출발지(Home)와 목적지(Destination)를 먼저 설정해 주세요.");
        return;
    }

    var hasAutoWp = list.some(function (n) { return n && String(n.id).startsWith("WP_AUTO_"); });
    // if (!hasAutoWp && typeof window.runGcsRouteOptimization === "function") {
    //     window.runGcsRouteOptimization();
    //     list = window.GcsApp.state.waypointList || list;
    // }

    var scene = (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) ? ws3d.viewer.scene : null;
    var calcBearingDeg = function (fromNode, toNode) {
        if (!fromNode || !toNode || Array.isArray(toNode)) return 0;
        var p1 = Cesium.Cartesian3.fromDegrees(parseFloat(fromNode.lon), parseFloat(fromNode.lat), 0);
        var p2 = Cesium.Cartesian3.fromDegrees(parseFloat(toNode.lon), parseFloat(toNode.lat), 0);
        try {
            var invMat = Cesium.Matrix4.inverse(Cesium.Transforms.eastNorthUpToFixedFrame(p1), new Cesium.Matrix4());
            if (Cesium.defined(invMat)) {
                var localVec = Cesium.Matrix4.multiplyByPoint(invMat, p2, new Cesium.Cartesian3());
                var deg = Math.round(Cesium.Math.toDegrees(Math.atan2(localVec.x, localVec.y))) % 360;
                if (deg < 0) deg += 360;
                return isNaN(deg) ? 0 : deg;
            }
        } catch (e) { }
        return 0;
    };

    var homeNode = list.find(function (n) { return n && String(n.id).toLowerCase() === "home"; }) || list[0];
    var destNode = list.find(function (n) { return n && n.id === "Destination"; }) || list[list.length - 1];

    var missionWaypoints = list.map(function (w, idx) {
        var lon = parseFloat(w.lon);
        var lat = parseFloat(w.lat);
        var altAmsl = Math.round(parseFloat(w.alt) || 150);
        var baseHeight = Math.round(parseFloat(w.roofBase) || 0);

        var terrainHeight = 86;
        if (scene && scene.globe) {
            var gH = scene.globe.getHeight(Cesium.Cartographic.fromDegrees(lon, lat));
            if (gH && !isNaN(gH) && gH > 0) terrainHeight = Math.round(gH);
        }
        var floorRefHeight = baseHeight > 0 ? baseHeight : terrainHeight;
        var altAgl = Math.max(0, altAmsl - floorRefHeight);

        var commandType = "WAYPOINT", targetHeadingDeg = 0, holdTimeSec = 1.5, speedMps = 10.0;
        if (w.id === "Home") {
            commandType = "TAKEOFF";
            targetHeadingDeg = (list.length > 1) ? calcBearingDeg(w, list[1]) : (w.heading_deg || 0);
            holdTimeSec = 4.5; speedMps = 5.0;
        } else if (w.id === "Destination") {
            commandType = "LAND";
            targetHeadingDeg = (w.heading_deg !== undefined && !isNaN(parseFloat(w.heading_deg))) ? Math.round(parseFloat(w.heading_deg)) : calcBearingDeg(list[idx - 1], w);
            holdTimeSec = 0.0; speedMps = 2.0;
        } else if (String(w.id).startsWith("WP_AUTO_GUARD") || (Math.abs(lon - parseFloat(destNode.lon)) < 0.00001 && Math.abs(lat - parseFloat(destNode.lat)) < 0.00001)) {
            commandType = "HOVER_ALIGN";
            targetHeadingDeg = (destNode.heading_deg !== undefined && !isNaN(parseFloat(destNode.heading_deg))) ? Math.round(parseFloat(destNode.heading_deg)) : calcBearingDeg(list[idx - 1], w);
            holdTimeSec = 3.5; speedMps = 8.0;
        } else {
            targetHeadingDeg = (idx + 1 < list.length) ? calcBearingDeg(w, list[idx + 1]) : 0;
        }

        var wpPayload = {
            seq: idx + 1, node_id: w.id, command: commandType, address: w.address || "관제 공역",
            longitude_X: parseFloat(lon.toFixed(6)), latitude_Y: parseFloat(lat.toFixed(6)),
            altitude_amsl: altAmsl, altitude_agl: altAgl, base_height_m: floorRefHeight,
            heading_deg: targetHeadingDeg, hold_time_sec: holdTimeSec, speed_mps: speedMps
        };
        if (w.id === "Destination") {
            wpPayload.target_floor = Math.max(1, Math.round(Math.max(0, altAmsl - terrainHeight) / 3.0));
        }
        return wpPayload;
    });

    var finalMissionObject = {
        mission_id: "GCS_MISSION_" + new Date().toISOString().replace(/[-:T.]/g, "").slice(0, 14),
        created_at: new Date().toLocaleString("ko-KR"),
        coordinate_frame: "WGS84_AMSL",
        total_waypoints: missionWaypoints.length,
        estimated_flight_time_sec: window.gcsLiveTimeSumRef ? Math.round(window.gcsLiveTimeSumRef) : Math.round(12 + (missionWaypoints.length * 5.5)),
        home_position: {
            longitude_X: parseFloat(parseFloat(homeNode.lon).toFixed(6)),
            latitude_Y: parseFloat(parseFloat(homeNode.lat).toFixed(6)),
            base_height_m: Math.round(parseFloat(homeNode.roofBase) || 0),
            takeoff_altitude_m: Math.round(parseFloat(homeNode.alt) || 150)
        },
        waypoints: missionWaypoints
    };

    var jsonPrettyString = JSON.stringify(finalMissionObject, null, 2);
    var modal = document.getElementById("gcs_json_preview_modal");
    var tbody = document.getElementById("gcs_modal_tbody");
    var textarea = document.getElementById("gcs_json_preview_textarea");
    if (!modal || !tbody || !textarea) return;

    document.getElementById("gcs_summary_count").textContent = missionWaypoints.length + "개";
    document.getElementById("gcs_summary_time").textContent = finalMissionObject.estimated_flight_time_sec + "초";
    document.getElementById("gcs_summary_floor").textContent = (missionWaypoints[missionWaypoints.length - 1].target_floor || "-") + "층";

    tbody.innerHTML = "";
    missionWaypoints.forEach(function (wp) {
        var badgeBg = "rgba(56, 189, 248, 0.18)", badgeColor = "#38bdf8";
        if (wp.command === "TAKEOFF") { badgeBg = "rgba(241, 196, 15, 0.2)"; badgeColor = "#f1c40f"; }
        else if (wp.command === "LAND") { badgeBg = "rgba(239, 83, 80, 0.2)"; badgeColor = "#ef5350"; }
        else if (wp.command === "HOVER_ALIGN") { badgeBg = "rgba(0, 255, 204, 0.18)"; badgeColor = "#00ffcc"; }

        var tr = document.createElement("tr");
        var floorText = wp.target_floor ? " (" + wp.target_floor + "층)" : "";
        tr.innerHTML =
            '<td style="color:#94a3b8; font-weight:bold;">' + wp.seq + '</td>' +
            '<td style="color:#fff; font-weight:bold; text-align:left;">' + wp.node_id + '<span style="color:#fffa65;">' + floorText + '</span></td>' +
            '<td><span style="background:' + badgeBg + '; color:' + badgeColor + '; border:1px solid ' + badgeColor + '; padding:2px 8px; border-radius:4px; font-size:11px; font-weight:bold;">' + wp.command + '</span></td>' +
            '<td style="font-family:monospace; color:#cbd5e1;">' + wp.longitude_X.toFixed(6) + '</td>' +
            '<td style="font-family:monospace; color:#cbd5e1;">' + wp.latitude_Y.toFixed(6) + '</td>' +
            '<td style="color:#a7f3d0; font-weight:bold;">' + wp.altitude_amsl + 'm <span style="font-size:11px; color:#94a3b8;">(+' + wp.altitude_agl + 'm)</span></td>' +
            '<td style="color:#facc15; font-weight:bold;">' + wp.heading_deg + '°</td>' +
            '<td style="color:#e2e8f0;">' + wp.hold_time_sec + '초</td>' +
            '<td style="color:#94a3b8;">' + wp.speed_mps + 'm/s</td>';
        tbody.appendChild(tr);
    });

    textarea.value = jsonPrettyString;

    var tableWrap = document.getElementById("gcs_modal_table_wrap");
    var tableBtn = document.getElementById("gcs_tab_table_btn");
    var jsonBtn = document.getElementById("gcs_tab_json_btn");

    tableWrap.style.display = "block";
    textarea.style.display = "none";
    tableBtn.classList.add("active");
    jsonBtn.classList.remove("active");
    modal.classList.add("open");

    tableBtn.onclick = function () { tableWrap.style.display = "block"; textarea.style.display = "none"; tableBtn.classList.add("active"); jsonBtn.classList.remove("active"); };
    jsonBtn.onclick = function () { tableWrap.style.display = "none"; textarea.style.display = "block"; jsonBtn.classList.add("active"); tableBtn.classList.remove("active"); };

    var closeX = document.getElementById("gcs_json_modal_close_x");
    var closeBtn = document.getElementById("gcs_json_close_btn");
    var copyBtn = document.getElementById("gcs_json_copy_btn");
    var downloadBtn = document.getElementById("gcs_json_download_file_btn");
    var loadBtn = document.getElementById("gcs_json_load_btn");
    var fileInput = document.getElementById("gcs_modal_json_file_input");
    var modalSimBtn = document.getElementById("gcs_modal_sim_start_btn");

    if (closeX) closeX.onclick = function () { modal.classList.remove("open"); };
    if (closeBtn) closeBtn.onclick = function () { modal.classList.remove("open"); };
    modal.onclick = function (e) { if (e.target === modal) modal.classList.remove("open"); };

    if (copyBtn) {
        copyBtn.onclick = function () {
            navigator.clipboard.writeText(jsonPrettyString);
            copyBtn.textContent = "✅ 복사 완료!";
            setTimeout(function () { copyBtn.textContent = "📋 JSON 복사"; }, 1500);
        };
    }
    if (downloadBtn) {
        downloadBtn.onclick = function () {
            var a = document.createElement("a");
            a.href = URL.createObjectURL(new Blob([jsonPrettyString], { type: "application/json;charset=utf-8" }));
            a.download = finalMissionObject.mission_id + ".json";
            a.click();
        };
    }
    if (loadBtn && fileInput) {
        loadBtn.onclick = function () { fileInput.click(); };
        fileInput.onchange = function (e) { if (typeof window.importMissionJSON === "function") window.importMissionJSON(e, true); };
    }
    if (modalSimBtn) {
        modalSimBtn.onclick = function () {
            modal.classList.remove("open");
            if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
            if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();
            setTimeout(function () { if (typeof window.startGcsDroneSimulation === "function") window.startGcsDroneSimulation(); }, 200);
        };
    }
};

window.importMissionJSON = function (e, isFromModal) {
    var file = (e && e.target && e.target.files && e.target.files.length > 0) ? e.target.files[0] : null;
    if (!file) return;

    var reader = new FileReader();
    reader.onload = function (evt) {
        try {
            var parsed = JSON.parse(evt.target.result);
            var rawNodes = Array.isArray(parsed) ? parsed : (parsed.waypoints || []);
            if (!Array.isArray(rawNodes) || rawNodes.length < 2) {
                alert("⚠️ 유효한 비행경로 노드(최소 출발지·목적지 2개)가 없습니다.");
                return;
            }
            if (typeof window.clearGcsSimulationResiduals === "function") window.clearGcsSimulationResiduals();

            var restoredList = rawNodes.map(function (w, idx) {
                var nodeId = w.node_id || w.id || (idx === 0 ? "Home" : (idx === rawNodes.length - 1 ? "Destination" : "WP_" + idx));
                var lon = parseFloat(w.longitude_X !== undefined ? w.longitude_X : w.lon);
                var lat = parseFloat(w.latitude_Y !== undefined ? w.latitude_Y : w.lat);
                var alt = parseFloat(w.altitude_amsl !== undefined ? w.altitude_amsl : (w.altitude_Z !== undefined ? w.altitude_Z : w.alt)) || 150;
                var roofBase = parseFloat(w.base_height_m !== undefined ? w.base_height_m : w.roofBase) || 0;
                var headingDeg = (w.heading_deg !== undefined && !isNaN(parseFloat(w.heading_deg))) ? parseFloat(w.heading_deg) : 0;

                return {
                    id: nodeId, lon: lon, lat: lat, alt: alt, altitude_Z: alt, roofBase: roofBase,
                    address: w.address || (nodeId === "Home" ? "JSON 복원 출발지" : "JSON 복원 공역"),
                    isBuilding: (roofBase > 0), heading_deg: headingDeg, heading_H: Cesium.Math.toRadians(headingDeg)
                };
            });

            window.GcsApp.state.waypointList = restoredList;
            window.waypointList = restoredList;
            window.gcsAutoNodesPreparedGuard = false;

            if (typeof window.renderWaypointListUI === "function") window.renderWaypointListUI();
            if (typeof window.rebuildGcsPipelineAndLabels === "function") window.rebuildGcsPipelineAndLabels();

            var homeNode = restoredList.find(function (n) { return n.id === "Home"; }) || restoredList[0];
            if (homeNode && typeof window.focusGcsNodeOnMap === "function") {
                window.focusGcsNodeOnMap(homeNode.lon, homeNode.lat, homeNode.roofBase);
            }

            var modal = document.getElementById("gcs_json_preview_modal");
            if (isFromModal || (modal && modal.classList.contains("open"))) {
                window.exportMissionJSON();
            }
        } catch (err) {
            console.error("❌ JSON 파싱 오류:", err);
            alert("⚠️ JSON 파일 형식이 올바르지 않습니다.");
        } finally {
            if (e && e.target) e.target.value = "";
        }
    };
    reader.readAsText(file);
};

window.gcsInjectMasterLayoutCssShield = function () {
    var shieldId = "gcs_html_layout_shield";
    var existingStyle = document.getElementById(shieldId);
    if (existingStyle) existingStyle.remove();
    var styleEl = document.createElement("style");
    styleEl.id = shieldId;
    styleEl.innerHTML = (window.isGcsDroneFlyingActive === true)
        ? `.gcs-dynamic-info-panel, #gcs_hud_details { display: ${window.isGcsLayoutSwapped ? 'grid' : 'block'} !important; visibility: visible !important; opacity: 1 !important; height: ${window.isGcsLayoutSwapped ? '140px' : 'auto'} !important; }`
        : `.gcs-dynamic-info-panel, #gcs_hud_details { display: none !important; visibility: hidden !important; opacity: 0 !important; height: 0px !important; padding: 0px !important; margin: 0px !important; border: none !important; }`;
    document.head.appendChild(styleEl);
};


// // 1. HUD 창 X 버튼 닫기 & 복원
// window.closeGcsHudPanelWithLayoutRestore = function () {
//     if (window.isGcsLayoutSwapped) {
//         window.switchGcsMainWindowAndHud(false);
//     }
//     var hudContainer = document.getElementById("gcs_internal_hud_container");
//     if (hudContainer) {
//         hudContainer.style.setProperty("display", "none", "important");
//     }
//     document.querySelectorAll('input[type="checkbox"]').forEach(function (cb) {
//         var labelTxt = cb.parentElement ? cb.parentElement.innerText : "";
//         if (labelTxt.indexOf("HUD") !== -1) cb.checked = false;
//     });
//     if (typeof window.updateSitlToggleButtonsUI === "function") {
//         window.updateSitlToggleButtonsUI();
//     }
// };

// // 2. HUD 체크박스 토글 (비행 무관 항상 표시)
// window.toggleGcsHudVisibility = function (isChecked) {
//     var hudContainer = document.getElementById("gcs_internal_hud_container");
//     hudContainer.style.setProperty("display", "flex", "important");
//     if (!hudContainer) return;
//     if (isChecked) {
//         hudContainer.style.display = "block";
//         window.switchGcsMainWindowAndHud(false);
//     } else {
//         window.closeGcsHudPanelWithLayoutRestore();
//     }
//     window.updateSitlToggleButtonsUI();
// };

window.isGcsHudCollapsed = false;

// 1. HUD 창 X 버튼 닫기 & 복원
window.closeGcsHudPanelWithLayoutRestore = function () {
    if (window.isGcsLayoutSwapped) {
        window.switchGcsMainWindowAndHud(false);
    }
    var hudContainer = document.getElementById("gcs_internal_hud_container");
    if (hudContainer) {
        hudContainer.style.setProperty("display", "none", "important");
    }
    document.querySelectorAll('input[type="checkbox"]').forEach(function (cb) {
        var labelTxt = cb.parentElement ? cb.parentElement.innerText : "";
        if (cb.id === "chk-left-hud-view" || cb.id === "gcs_hud_use_toggle" || labelTxt.indexOf("HUD") !== -1) {
            cb.checked = false;
        }
    });
    if (typeof window.updateSitlToggleButtonsUI === "function") {
        window.updateSitlToggleButtonsUI();
    }
};

// 2. HUD 체크박스 토글 (중복 제거 및 무조건 펼쳐진 255px 상태로 오픈)
window.toggleGcsHudVisibility = function (isChecked) {
    var hudContainer = document.getElementById("gcs_internal_hud_container");
    if (!hudContainer) return;

    if (isChecked) {
        window.isGcsHudCollapsed = false;
        window.gcsHudUserDragged = false;
        hudContainer.style.setProperty("display", "flex", "important");
        window.switchGcsMainWindowAndHud(Boolean(window.isGcsLayoutSwapped));
    } else {
        window.closeGcsHudPanelWithLayoutRestore();
    }
    if (typeof window.updateSitlToggleButtonsUI === "function") {
        window.updateSitlToggleButtonsUI();
    }
};




// 2. HUD 체크박스 토글 시 비행 여부와 관계없이 항상 HUD 창 유지
window.toggleGcsHudVisibility = function (isChecked) {
    var hudContainer = document.getElementById("gcs_internal_hud_container");
    if (!hudContainer) return;
    if (isChecked) {
        hudContainer.style.display = "block";
        window.switchGcsMainWindowAndHud(window.isGcsLayoutSwapped === true);
    } else {
        window.closeGcsHudPanelWithLayoutRestore();
    }
};




window.gcsInjectMasterLayoutCssShield();


// =========================================================================
// 12. 3D 장애물(차도인도) 및 소방차전용구역 레이어
// =========================================================================
(function initGcsObstacleLayersWhenReady() {
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) {
        setTimeout(initGcsObstacleLayersWhenReady, 300);
        return;
    }

    var viewer = ws3d.viewer;
    viewer.scene.globe.depthTestAgainstTerrain = true;

    if (!window.GcsApp.state.sidewalkLayerSource) {
        window.GcsApp.state.sidewalkLayerSource = new Cesium.CustomDataSource("GCS_SIDEWALK_OBSTACLES");
    }
    if (!window.GcsApp.state.fireZoneSource) {
        window.GcsApp.state.fireZoneSource = new Cesium.CustomDataSource("GCS_FIRE_TRUCK_ZONES");
    }

    window.gcsRenderedSidewalkRegistry = window.gcsRenderedSidewalkRegistry || new Set();
    window.gcsRenderedFireZoneRegistry = window.gcsRenderedFireZoneRegistry || new Set();
    window.GcsApp.state.isDroneTakeoffOrLanding = true;
    window.gcsFireZoneDebounceTimer = null;
    window.gcsIsFireApiLoadingShield = false;
    window.gcsAvoidDebounceTimer = null;
    window.gcsLastRequestBboxString = "";

    // //차도·인도 장애물 레이어 코드 삭제:
    // window.toggleSidewalkObstacleLayer = function (isChecked) {
    //     var source = window.GcsApp.state.sidewalkLayerSource;
    //     if (!source) return;
    //     if (isChecked && window.GcsApp.state.isDroneTakeoffOrLanding) {
    //         if (!viewer.dataSources.contains(source)) viewer.dataSources.add(source);
    //         window.fetchLiveSidewalkDataDebounced();
    //         viewer.camera.moveEnd.removeEventListener(window.fetchLiveSidewalkDataDebounced);
    //         viewer.camera.moveEnd.addEventListener(window.fetchLiveSidewalkDataDebounced);
    //     } else {
    //         source.entities.removeAll();
    //         window.gcsRenderedSidewalkRegistry.clear();
    //         window.gcsSidewalkWallSegments = []; // [추가] 도로월 충돌/브레이크 데이터 초기화
    //         window.gcsLastRequestBboxString = "";
    //         viewer.camera.moveEnd.removeEventListener(window.fetchLiveSidewalkDataDebounced);
    //     }
    //     viewer.scene.requestRender();
    // };

    // window.fetchLiveSidewalkData = function () {
    //     var cameraRectangle = viewer.camera.computeViewRectangle(viewer.scene.globe.ellipsoid);
    //     if (!Cesium.defined(cameraRectangle)) return;

    //     var bboxString = [
    //         Cesium.Math.toDegrees(cameraRectangle.west).toFixed(5),
    //         Cesium.Math.toDegrees(cameraRectangle.south).toFixed(5),
    //         Cesium.Math.toDegrees(cameraRectangle.east).toFixed(5),
    //         Cesium.Math.toDegrees(cameraRectangle.north).toFixed(5)
    //     ].join(",");

    //     var cleanDomain = window.location.hostname || "localhost";
    //     if (cleanDomain === "127.0.0.1" || cleanDomain === "localhost") cleanDomain = "localhost";

    //     var oldScript = document.getElementById("gcs_vworld_jsonp_script");
    //     if (oldScript) oldScript.remove();

    //     var script = document.createElement("script");
    //     script.id = "gcs_vworld_jsonp_script";
    //     script.src = "https://api.vworld.kr/req/data?key=" + VWORLD_KEY +
    //         "&domain=" + encodeURIComponent(cleanDomain) +
    //         "&service=data&version=2.0&request=GetFeature&data=LT_L_MOCTLINK" +
    //         "&geomFilter=" + encodeURIComponent("BOX(" + bboxString + ")") +
    //         "&crs=EPSG:4326&size=100&format=json&callback=gcsSidewalkDynamicCallback";
    //     script.charset = "utf-8";
    //     document.body.appendChild(script);
    // };

    // window.gcsSidewalkDynamicCallback = function (resData) {
    //     // gcsSidewalkDynamicCallback 함수 상단에 초기화 추가
    //     window.gcsSidewalkWallSegments = window.gcsSidewalkWallSegments || [];

    //     try {
    //         if (!resData || !resData.response || resData.response.status === "ERROR" || resData.response.status === "NOT_FOUND" || !resData.response.result) return;
    //         var features = resData.response.result.featureCollection.features;
    //         if (!features || features.length === 0) return;

    //         var list = window.GcsApp.state.waypointList || window.waypointList || [];
    //         var startCartesian = null, endCartesian = null;
    //         if (Array.isArray(list) && list.length >= 1) {
    //             var homeNode = list.find(function (n) { return n && String(n.id).toUpperCase().indexOf("HOME") !== -1; }) || list[0];
    //             var destNode = list.find(function (n) { return n && String(n.id).toUpperCase().indexOf("DEST") !== -1; }) || list[list.length - 1];
    //             if (homeNode && homeNode.lon && homeNode.lat) startCartesian = Cesium.Cartesian3.fromDegrees(parseFloat(homeNode.lon), parseFloat(homeNode.lat), parseFloat(homeNode.alt || 0));
    //             if (destNode && destNode.lon && destNode.lat) endCartesian = Cesium.Cartesian3.fromDegrees(parseFloat(destNode.lon), parseFloat(destNode.lat), parseFloat(destNode.alt || 0));
    //         }

    //         var hasValidWaypoints = (startCartesian !== null || endCartesian !== null);
    //         var scene = viewer.scene;

    //         features.forEach(function (feature) {
    //             if (!feature.geometry || !feature.geometry.coordinates) return;
    //             var cesiumDegrees = [];
    //             (function extract(arr) {
    //                 if (Array.isArray(arr)) {
    //                     if (arr.length === 2 && typeof arr[0] === 'number' && typeof arr[1] === 'number') {
    //                         cesiumDegrees.push(Number(arr[0]), Number(arr[1]));
    //                     } else {
    //                         for (var i = 0; i < arr.length; i++) extract(arr[i]);
    //                     }
    //                 }
    //             })(feature.geometry.coordinates);

    //             if (cesiumDegrees.length < 4) return;
    //             var featureId = feature.id || (feature.properties ? feature.properties.link_id : null) || ("WALL_L_" + cesiumDegrees[0].toFixed(5) + "_" + cesiumDegrees[1].toFixed(5));
    //             if (window.gcsRenderedSidewalkRegistry.has(featureId)) return;

    //             var positionsValue = Cesium.Cartesian3.fromDegreesArray(cesiumDegrees);
    //             if (hasValidWaypoints) {
    //                 var isInsideTargetZone = false;
    //                 for (var idx = 0; idx < positionsValue.length; idx++) {
    //                     var cCarto = Cesium.Cartographic.fromCartesian(positionsValue[idx]);
    //                     var flatCurrent = Cesium.Cartesian3.fromDegrees(cCarto.longitude * Cesium.Math.RADIANS_PER_DEGREE, cCarto.latitude * Cesium.Math.RADIANS_PER_DEGREE, 0);
    //                     if (startCartesian) {
    //                         var sCarto = Cesium.Cartographic.fromCartesian(startCartesian);
    //                         if (Cesium.Cartesian3.distance(flatCurrent, Cesium.Cartesian3.fromDegrees(sCarto.longitude * Cesium.Math.RADIANS_PER_DEGREE, sCarto.latitude * Cesium.Math.RADIANS_PER_DEGREE, 0)) <= 350.0) { isInsideTargetZone = true; break; }
    //                     }
    //                     if (endCartesian) {
    //                         var eCarto = Cesium.Cartographic.fromCartesian(endCartesian);
    //                         if (Cesium.Cartesian3.distance(flatCurrent, Cesium.Cartesian3.fromDegrees(eCarto.longitude * Cesium.Math.RADIANS_PER_DEGREE, eCarto.latitude * Cesium.Math.RADIANS_PER_DEGREE, 0)) <= 350.0) { isInsideTargetZone = true; break; }
    //                     }
    //                 }
    //                 if (!isInsideTargetZone) return;
    //             }

    //             var pointCount = positionsValue.length;
    //             var maxHeightsArray = new Array(pointCount);
    //             var minHeightsArray = new Array(pointCount);

    //             // 2. gcsSidewalkDynamicCallback 내부 (벽면 생성 직전 좌표/높이 저장)
    //             window.gcsSidewalkWallSegments = window.gcsSidewalkWallSegments || [];
    //             var wallCoords = [];
    //             for (var hIdx = 0; hIdx < pointCount; hIdx++) {
    //                 var pureTerrainHeight = scene.globe ? (scene.globe.getHeight(Cesium.Cartographic.fromDegrees(cesiumDegrees[hIdx * 2], cesiumDegrees[hIdx * 2 + 1])) || 0) : 0;
    //                 if (pureTerrainHeight <= 0 || isNaN(pureTerrainHeight)) pureTerrainHeight = 86.0;
    //                 minHeightsArray[hIdx] = pureTerrainHeight + 1.0;
    //                 maxHeightsArray[hIdx] = pureTerrainHeight + 21.0;
    //                 wallCoords.push({
    //                     lon: cesiumDegrees[hIdx * 2],
    //                     lat: cesiumDegrees[hIdx * 2 + 1],
    //                     maxH: maxHeightsArray[hIdx]
    //                 });
    //             }

    //             // 충돌 검사용 도로월 세그먼트 데이터 등록
    //             window.gcsSidewalkWallSegments.push({
    //                 id: featureId,
    //                 points: wallCoords
    //             });

    //             window.GcsApp.state.sidewalkLayerSource.entities.add(new Cesium.Entity({
    //                 id: "GCS_SIDEWALK_WALL_" + featureId,
    //                 wall: new Cesium.WallGraphics({
    //                     positions: positionsValue,
    //                     maximumHeights: maxHeightsArray,
    //                     minimumHeights: minHeightsArray,
    //                     // [수정] 눈부신 형광 발광 제거 -> 은은한 반투명 붉은색 계열(살몬/레드) 적용
    //                     material: Cesium.Color.fromCssColorString("#ef4444").withAlpha(0.28),
    //                     outline: true,
    //                     outlineColor: Cesium.Color.fromCssColorString("#f87171").withAlpha(0.45),
    //                     outlineWidth: 1.0
    //                 })
    //             }));
    //             window.gcsRenderedSidewalkRegistry.add(featureId);
    //         });
    //         viewer.scene.requestRender();
    //     } catch (e) {
    //         console.error("❌ [GCS 수신기] 데이터 병합 오류:", e);
    //     }
    // };

    // window.fetchLiveSidewalkDataDebounced = function () {
    //     if (!window.GcsApp.state.isDroneTakeoffOrLanding) return;
    //     if (window.gcsAvoidDebounceTimer) clearTimeout(window.gcsAvoidDebounceTimer);
    //     window.gcsAvoidDebounceTimer = setTimeout(function () {
    //         if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
    //         var rect = ws3d.viewer.camera.computeViewRectangle(ws3d.viewer.scene.globe.ellipsoid);
    //         if (!Cesium.defined(rect)) return;
    //         var bboxString = [
    //             Cesium.Math.toDegrees(rect.west).toFixed(5),
    //             Cesium.Math.toDegrees(rect.south).toFixed(5),
    //             Cesium.Math.toDegrees(rect.east).toFixed(5),
    //             Cesium.Math.toDegrees(rect.north).toFixed(5)
    //         ].join(",");
    //         if (window.gcsLastRequestBboxString === bboxString) return;
    //         window.gcsLastRequestBboxString = bboxString;
    //         window.fetchLiveSidewalkData();
    //     }, 500);
    // };

    window.toggleStreetlightPoiLayer = function (isChecked) {
        var source = window.GcsApp.state.fireZoneSource;
        if (!source) return;
        if (isChecked) {
            if (!viewer.dataSources.contains(source)) viewer.dataSources.add(source);
            window.fetchLiveFireTruckZoneDataDebounced();
            viewer.camera.moveEnd.removeEventListener(window.fetchLiveFireTruckZoneDataDebounced);
            viewer.camera.moveEnd.addEventListener(window.fetchLiveFireTruckZoneDataDebounced);
        } else {
            source.entities.removeAll();
            window.gcsRenderedFireZoneRegistry.clear();
            viewer.camera.moveEnd.removeEventListener(window.fetchLiveFireTruckZoneDataDebounced);
            if (window.gcsFireZoneDebounceTimer) clearTimeout(window.gcsFireZoneDebounceTimer);
        }
        viewer.scene.requestRender();
    };

    window.gcsProcessAndRenderFireZones = function (items, centerLon, centerLat, scene) {
        var source = window.GcsApp.state.fireZoneSource;
        if (!source || !viewer.dataSources.contains(source)) return;

        function getDistanceMeters(lon1, lat1, lon2, lat2) {
            var R = 6371000;
            var dLat = (lat2 - lat1) * Math.PI / 180;
            var dLon = (lon2 - lon1) * Math.PI / 180;
            var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
            return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
        }

        items.forEach(function (item) {
            var lat = parseFloat(item.latitude);
            var lon = parseFloat(item.longitude);
            if (isNaN(lon) || isNaN(lat) || lon === 0 || lat === 0) return;
            if (getDistanceMeters(centerLon, centerLat, lon, lat) > 50.0) return;

            var copertnHouseNm = (item.copertnHouseNm || "소방자동차 전용구역").trim();
            var codeString = String(item.bildSeCode || "BSC_LOCK").trim();
            var dongNoStr = String(item.dongNo || "지상바닥").trim();
            var uniqueZoneKey = "KEY_" + codeString + "_LAT_" + lat.toFixed(4) + "_LON_" + lon.toFixed(4);
            if (window.gcsRenderedFireZoneRegistry.has(uniqueZoneKey)) return;

            var fireCircleEntity = new Cesium.Entity({
                id: "GCS_FIRE_GROUND_PAD_" + uniqueZoneKey,
                position: Cesium.Cartesian3.fromDegrees(lon, lat, 0),
                ellipse: {
                    semiMajorAxis: 5.0, semiMinorAxis: 5.0,
                    material: Cesium.Color.YELLOW.withAlpha(0.70),
                    height: 0.0, heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
                    extrudedHeight: 0.30, extrudedHeightReference: Cesium.HeightReference.RELATIVE_TO_GROUND,
                    classificationType: Cesium.ClassificationType.TERRAIN,
                    outline: true, outlineColor: Cesium.Color.RED, outlineWidth: 4.0
                },
                description: `<div style="padding:12px; color:#fff; font-size:12px; background:rgba(11,15,25,0.95); border-left:4px solid #f1c40f; border-radius:4px;"><strong>🚨 소방자동차 전용구역</strong><br>• 공동주택: ${copertnHouseNm}<br>• 구획위치: ${dongNoStr}<br>• 관리코드: ${codeString}</div>`
            });
            fireCircleEntity.customRawData = item;
            source.entities.add(fireCircleEntity);
            window.gcsRenderedFireZoneRegistry.add(uniqueZoneKey);
        });
        scene.requestRender();
    };

    window.gcsVworldAddressCallback = function (geoJson) {
        var oldScript = document.getElementById("gcs_vworld_address_jsonp_script");
        if (oldScript) oldScript.remove();

        var targetSigngu = "관악구";
        if (geoJson && geoJson.response && geoJson.response.status === "OK" && geoJson.response.result && geoJson.response.result.length > 0) {
            var addressStructure = geoJson.response.result[0].structure || geoJson.response.result.structure;
            if (addressStructure) targetSigngu = (addressStructure.level2 || "관악구").trim();
        }

        var centerLon = window.gcsLastAddressRequestLon || 126.91940;
        var centerLat = window.gcsLastAddressRequestLat || 37.46051;
        var portalRequestUrl = "https://api.data.go.kr/openapi/tn_pubr_public_fgtcar_prkarea_api" +
            "?serviceKey=" + encodeURIComponent("90ea73c6e0923d02c55b75c493f847b58727bf8b8b09a4aa4cf1f4085c041264") +
            "&pageNo=1&numOfRows=100&type=json&signguNm=" + encodeURIComponent(targetSigngu);

        fetch(portalRequestUrl, { mode: 'cors', credentials: 'omit' })
            .then(function (r) { if (!r.ok) throw new Error("PORTAL_FAIL"); return r.json(); })
            .then(function (portalJson) {
                if (portalJson && portalJson.response && portalJson.response.body && portalJson.response.body.items) {
                    window.gcsProcessAndRenderFireZones(portalJson.response.body.items, centerLon, centerLat, ws3d.viewer.scene);
                } else {
                    window.gcsEmitMeshFallbackOnDemand(centerLon, centerLat);
                }
            })
            .catch(function () { window.gcsEmitMeshFallbackOnDemand(centerLon, centerLat); })
            .finally(function () { window.gcsIsFireApiLoadingShield = false; });
    };

    window.syncFireTruckZoneDataFromPortal = function (centerLon, centerLat) {
        if (window.gcsIsFireApiLoadingShield) return;
        window.gcsIsFireApiLoadingShield = true;
        window.gcsLastAddressRequestLon = centerLon;
        window.gcsLastAddressRequestLat = centerLat;

        var cleanDomain = window.location.hostname || "localhost";
        if (cleanDomain === "127.0.0.1" || cleanDomain === "localhost") cleanDomain = "localhost";

        var oldScript = document.getElementById("gcs_vworld_address_jsonp_script");
        if (oldScript) oldScript.remove();

        var script = document.createElement("script");
        script.id = "gcs_vworld_address_jsonp_script";
        script.src = "https://api.vworld.kr/req/address?key=" + VWORLD_KEY +
            "&domain=" + encodeURIComponent(cleanDomain) +
            "&service=address&version=2.0&request=GetAddress&point=" + centerLon + "," + centerLat +
            "&type=both&format=jsonp&callback=gcsVworldAddressCallback";
        script.charset = "utf-8";
        script.onerror = function () {
            window.gcsIsFireApiLoadingShield = false;
            window.gcsEmitMeshFallbackOnDemand(centerLon, centerLat);
        };
        document.body.appendChild(script);
    };

    window.fetchLiveFireTruckZoneData = function () {
        var scene = viewer.scene;
        var canvas = scene.canvas;
        var centerRayPosition = viewer.camera.pickEllipsoid(new Cesium.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2), scene.globe.ellipsoid);
        var currentCenterLon = 0, currentCenterLat = 0;

        if (Cesium.defined(centerRayPosition)) {
            var c = Cesium.Cartographic.fromCartesian(centerRayPosition);
            currentCenterLon = Cesium.Math.toDegrees(c.longitude);
            currentCenterLat = Cesium.Math.toDegrees(c.latitude);
        } else if (Cesium.defined(viewer.camera.positionCartographic)) {
            currentCenterLon = Cesium.Math.toDegrees(viewer.camera.positionCartographic.longitude);
            currentCenterLat = Cesium.Math.toDegrees(viewer.camera.positionCartographic.latitude);
        }

        if (currentCenterLon !== 0 && currentCenterLat !== 0) {
            window.syncFireTruckZoneDataFromPortal(currentCenterLon, currentCenterLat);
        }
    };

    window.fetchLiveFireTruckZoneDataDebounced = function () {
        if (window.gcsFireZoneDebounceTimer) clearTimeout(window.gcsFireZoneDebounceTimer);
        window.gcsFireZoneDebounceTimer = setTimeout(window.fetchLiveFireTruckZoneData, 300);
    };

    window.gcsEmitMeshFallbackOnDemand = function (centerLon, centerLat) {
        var scene = ws3d.viewer.scene;
        var baseLon = Math.floor(centerLon / 0.001) * 0.001;
        var baseLat = Math.floor(centerLat / 0.001) * 0.001;

        window.gcsProcessAndRenderFireZones([
            { copertnHouseNm: "지상 소방자동차 전용구역 (A)", bildSeCode: "DYN_ZONE_GRID_A", dongNo: "메인 소방차 방어선", latitude: baseLat + 0.0003, longitude: baseLon + 0.0002 },
            { copertnHouseNm: "지상 소방자동차 전용구역 (B)", bildSeCode: "DYN_ZONE_GRID_B", dongNo: "비상차량 전용 구획", latitude: baseLat + 0.0006, longitude: baseLon + 0.0005 }
        ], centerLon, centerLat, scene);
    };

    setTimeout(function () {
        // if (typeof window.toggleSidewalkObstacleLayer === "function") window.toggleSidewalkObstacleLayer(true);
        // if (typeof window.toggleStreetlightPoiLayer === "function") window.toggleStreetlightPoiLayer(true);
    }, 2000);
})();


window.createOrUpdateDrone3AxisGizmo = function (viewer) {
    if (!viewer) return;

    // 기존 화살표 및 3축 엔티티 정리
    [
        "GCS_DRONE_LIVE_HEADING_ARROW",
        "GCS_DRONE_AXIS_X", "GCS_DRONE_AXIS_X_HEAD",
        "GCS_DRONE_AXIS_Y", "GCS_DRONE_AXIS_Y_HEAD",
        "GCS_DRONE_AXIS_Z", "GCS_DRONE_AXIS_Z_HEAD"
    ].forEach(id => {
        const old = viewer.entities.getById(id);
        if (old) viewer.entities.remove(old);
    });

    // 현재 기체 위치, 자세(Quaternion), 속도 벡터(vx, vy, vz) 통합 조회
    const getDroneKinematics = (time) => {
        if (window._gcsManualPoseRef && window._gcsManualPoseRef.active) {
            const mp = window._gcsManualPoseRef;
            const pos = Cesium.Cartesian3.fromDegrees(mp.lon, mp.lat, mp.alt);
            const q = Cesium.Transforms.headingPitchRollQuaternion(
                pos,
                new Cesium.HeadingPitchRoll(mp.heading, 0.0, 0.0)
            );
            const v = window._gcsManualVelRef || { vx: 0, vy: 0, vz: 0 };
            return { pos, q, vx: v.vx, vy: v.vy, vz: v.vz };
        }

        const ent = window.gcsSimulatedDroneEntity;
        if (ent && ent.position && ent.orientation) {
            const pos = ent.position.getValue(time);
            const q = ent.orientation.getValue(time);
            if (Cesium.defined(pos) && Cesium.defined(q)) {
                const stage = window.gcsDroneLiveState?.currentStageString || "";
                const spd = window.gcsLiveSpeedMps || 0;
                let vx = 0, vy = 0, vz = 0;
                if (spd > 0.2) {
                    if (stage.includes("climb")) vz = -spd;
                    else if (stage.includes("land")) vz = spd;
                    else vx = spd;
                }
                return { pos, q, vx, vy, vz };
            }
        }
        return null;
    };

    /**
     * 축 생성기
     * @param {boolean} alwaysVisible - true면 정지 시에도 항상 표시(X축), false면 이동 시에만 표시(Y, Z축)
     */
    const addAxisEntity = (id, axisIndex, baseColor, activeColor, checkActiveFn, alwaysVisible) => {
        viewer.entities.add({
            id: id,
            polyline: {
                positions: new Cesium.CallbackProperty(function (time) {
                    const kin = getDroneKinematics(time);
                    if (!kin) return [];

                    const isMoving = checkActiveFn(kin);
                    // Y축, Z축은 해당 방향으로 움직일 때만 렌더링 (정지 시 숨김)
                    if (!alwaysVisible && !isMoving) return [];

                    const rotMatrix = Cesium.Matrix3.fromQuaternion(kin.q, new Cesium.Matrix3());
                    const colIdx = axisIndex === "X" ? 1 : (axisIndex === "Y" ? 0 : 2);
                    const dir = Cesium.Matrix3.getColumn(rotMatrix, colIdx, new Cesium.Cartesian3());

                    // 드론 중심 대칭 길이 (정지 시 전체 24m, 이동 시 전체 36m)
                    const halfLength = isMoving ? 18.0 : 12.0;

                    const startPos = Cesium.Cartesian3.subtract(
                        kin.pos,
                        Cesium.Cartesian3.multiplyByScalar(dir, halfLength, new Cesium.Cartesian3()),
                        new Cesium.Cartesian3()
                    );
                    const endPos = Cesium.Cartesian3.add(
                        kin.pos,
                        Cesium.Cartesian3.multiplyByScalar(dir, halfLength, new Cesium.Cartesian3()),
                        new Cesium.Cartesian3()
                    );
                    return [startPos, endPos];
                }, false),
                // 두께 2배 확대: 정지 시 12px(기존 6px), 이동 시 20~30px(기존 10~15px)
                width: new Cesium.CallbackProperty(function (time) {
                    const kin = getDroneKinematics(time);
                    if (!kin || !checkActiveFn(kin)) return 12.0;
                    const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.018);
                    return 20.0 + pulse * 10.0;
                }, false),
                material: new Cesium.PolylineArrowMaterialProperty(
                    new Cesium.CallbackProperty(function (time) {
                        const kin = getDroneKinematics(time);
                        if (!kin || !checkActiveFn(kin)) {
                            return baseColor.withAlpha(0.75);
                        }
                        const blink = 0.6 + 0.4 * Math.sin(performance.now() * 0.02);
                        return activeColor.withAlpha(blink);
                    }, false)
                ),
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });
    };

    // X축 (헤딩/전후): 항상 표시 (alwaysVisible = true)
    addAxisEntity("GCS_DRONE_AXIS_X", "X", Cesium.Color.GOLD, Cesium.Color.YELLOW, (k) => Math.abs(k.vx) > 0.15, true);
    // Y축 (좌우): 좌/우 이동 시에만 표시 (alwaysVisible = false)
    addAxisEntity("GCS_DRONE_AXIS_Y", "Y", Cesium.Color.DEEPSKYBLUE, Cesium.Color.CYAN, (k) => Math.abs(k.vy) > 0.15, false);
    // Z축 (상하): 상승/하강 시에만 표시 (alwaysVisible = false)
    addAxisEntity("GCS_DRONE_AXIS_Z", "Z", Cesium.Color.LIMEGREEN, Cesium.Color.SPRINGGREEN, (k) => Math.abs(k.vz) > 0.15, false);
};

// =========================================================================
// 카메라-드론 시선(Line-of-Sight) 가림 건물만 정확히 반투명화(X-Ray) 모듈
// =========================================================================
(function initDroneOcclusionXray() {
    const occludingFeatures = new Map();
    let lastScanMs = 0;

    function restoreAllOccludingFeatures() {
        occludingFeatures.forEach((origColor, feature) => {
            try {
                if (feature && feature.primitive && !feature.primitive.isDestroyed()) {
                    feature.color = origColor || Cesium.Color.WHITE;
                }
            } catch (_) { }
        });
        occludingFeatures.clear();
    }

    function updateCameraOcclusionXray() {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer || typeof Cesium === "undefined") return;
        const viewer = ws3d.viewer;
        const scene = viewer.scene;

        const now = performance.now();
        if (now - lastScanMs < 100) return;
        lastScanMs = now;

        // 1) 현재 활성 드론 3D 위치 조회
        let dronePos = null;
        if (window._gcsManualPoseRef && window._gcsManualPoseRef.active) {
            const mp = window._gcsManualPoseRef;
            dronePos = Cesium.Cartesian3.fromDegrees(mp.lon, mp.lat, mp.alt);
        } else if (window.gcsSimulatedDroneEntity && window.gcsSimulatedDroneEntity.position && viewer.clock?.shouldAnimate) {
            dronePos = window.gcsSimulatedDroneEntity.position.getValue(viewer.clock.currentTime);
        }

        if (!Cesium.defined(dronePos)) {
            if (occludingFeatures.size > 0) restoreAllOccludingFeatures();
            return;
        }

        const camPos = viewer.camera.positionWC;
        const camToDroneDist = Cesium.Cartesian3.distance(camPos, dronePos);
        if (camToDroneDist < 2.0) {
            if (occludingFeatures.size > 0) restoreAllOccludingFeatures();
            return;
        }

        const excludeObjs = [];
        if (window.gcsSimulatedDroneEntity) excludeObjs.push(window.gcsSimulatedDroneEntity);
        [
            "GCS_DRONE_VERTICAL_LINE", "GCS_DRONE_LIVE_HEADING_ARROW",
            "GCS_DRONE_AXIS_X", "GCS_DRONE_AXIS_Y", "GCS_DRONE_AXIS_Z"
        ].forEach(id => {
            const ent = viewer.entities.getById(id);
            if (ent) excludeObjs.push(ent);
        });

        const currentlyBlocking = new Set();

        // 2) 카메라 -> 드론 중심 및 상하좌우 4방향 3D 레이 발사 (정확한 거리 비교)
        try {
            if (typeof scene.drillPickFromRay === "function") {
                const targetPoints = [
                    dronePos,
                    Cesium.Cartesian3.add(dronePos, new Cesium.Cartesian3(0, 0, 2.5), new Cesium.Cartesian3()),
                    Cesium.Cartesian3.add(dronePos, new Cesium.Cartesian3(0, 0, -2.5), new Cesium.Cartesian3())
                ];

                targetPoints.forEach(targetPt => {
                    const dir = Cesium.Cartesian3.normalize(
                        Cesium.Cartesian3.subtract(targetPt, camPos, new Cesium.Cartesian3()),
                        new Cesium.Cartesian3()
                    );
                    const hits = scene.drillPickFromRay(new Cesium.Ray(camPos, dir), 10, excludeObjs) || [];

                    for (let i = 0; i < hits.length; i++) {
                        const hit = hits[i];
                        if (!hit || !Cesium.defined(hit.position) || !hit.object) continue;

                        // [핵심] 카메라~충돌지점 거리가 카메라~드론 거리보다 작을 때만(드론 앞건물만) 허용!
                        // 드론 뒤쪽에 위치한 202동 등은 hitDist > camToDroneDist 이므로 자동 제외됨
                        const hitDist = Cesium.Cartesian3.distance(camPos, hit.position);
                        if (hitDist >= camToDroneDist - 2.0) continue;

                        const feat = hit.object;
                        if (feat && typeof feat.getProperty === "function" && !(feat.primitive instanceof Cesium.Globe)) {
                            if (feat.primitive && feat.primitive instanceof Cesium.Cesium3DTileset) {
                                feat.primitive.colorBlendMode = Cesium.Cesium3DTileColorBlendMode.MIX;
                                feat.primitive.colorBlendAmount = 0.5;
                            }
                            currentlyBlocking.add(feat);
                            if (!occludingFeatures.has(feat)) {
                                const prevColor = feat.color ? feat.color.clone() : Cesium.Color.WHITE;
                                occludingFeatures.set(feat, prevColor);
                                feat.color = Cesium.Color.WHITE.withAlpha(0.25);
                            }
                        }
                    }
                });
            }
        } catch (_) { }

        // 3) 시선을 가리지 않는 건물(202동 등)은 즉시 불투명 복원
        for (const [feat, origColor] of occludingFeatures.entries()) {
            if (!currentlyBlocking.has(feat)) {
                try {
                    if (feat && feat.primitive && !feat.primitive.isDestroyed()) {
                        feat.color = origColor || Cesium.Color.WHITE;
                    }
                } catch (_) { }
                occludingFeatures.delete(feat);
            }
        }
    }

    const bindTimer = setInterval(() => {
        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && ws3d.viewer.scene) {
            clearInterval(bindTimer);
            ws3d.viewer.scene.postRender.addEventListener(updateCameraOcclusionXray);
        }
    }, 300);
})();




// =========================================================================
// [통합 관제 UI 제어 1/3] 정적 우측 패널 이벤트 & 구버전 동적 패널 숨김 브릿지
// =========================================================================
(function initStaticRightSitlPanelPart1() {
    window._isRightPanelCollapsed = false;

    window.initRightStaticPanelEvents = function () {
        var panel = document.getElementById("right-sitl-static-panel");
        if (!panel || panel.dataset.eventsBound === "true") return;
        panel.dataset.eventsBound = "true";

        // 1) 좌측 경계 사이드 화살표 탭('▶' <-> '◀') 슬라이드 접기/펼치기 (기본값: 닫힘)
        var sideTabBtn = document.getElementById("btn-right-panel-side-tab");
        if (sideTabBtn) {
            // 초기 부팅 시 우측 패드는 default로 닫아둠
            window._isRightPanelCollapsed = true;
            panel.style.setProperty("transform", "translateX(calc(100% + 15px))", "important");
            sideTabBtn.textContent = "◀";

            sideTabBtn.onclick = function (e) {
                e.stopPropagation();
                window._isRightPanelCollapsed = !window._isRightPanelCollapsed;
                if (window._isRightPanelCollapsed) {
                    panel.style.setProperty("transform", "translateX(calc(100% + 15px))", "important");
                    sideTabBtn.textContent = "◀";
                } else {
                    panel.style.setProperty("transform", "translateX(0px)", "important");
                    sideTabBtn.textContent = "▶";
                }
            };
        }

        // 2) 탭 전환 ('비행·속도' <-> '안전·지오펜스')
        var tabSpeed = document.getElementById("tab-sitl-speed");
        var tabFence = document.getElementById("tab-sitl-fence");
        var paneSpeed = document.getElementById("pane-sitl-speed");
        var paneFence = document.getElementById("pane-sitl-fence");

        if (tabSpeed && tabFence && paneSpeed && paneFence) {
            tabSpeed.onclick = function () {
                paneSpeed.style.display = "grid";
                paneFence.style.display = "none";
                tabSpeed.style.cssText = "background:#0284c7; color:#fff; border:1px solid #38bdf8; border-radius:4px; padding:4px 9px; font-size:11px; font-weight:700; cursor:pointer;";
                tabFence.style.cssText = "background:#1e293b; color:#94a3b8; border:1px solid #334155; border-radius:4px; padding:4px 9px; font-size:11px; font-weight:700; cursor:pointer;";
            };
            tabFence.onclick = function () {
                paneSpeed.style.display = "none";
                paneFence.style.display = "grid";
                tabFence.style.cssText = "background:#0284c7; color:#fff; border:1px solid #38bdf8; border-radius:4px; padding:4px 9px; font-size:11px; font-weight:700; cursor:pointer;";
                tabSpeed.style.cssText = "background:#1e293b; color:#94a3b8; border:1px solid #334155; border-radius:4px; padding:4px 9px; font-size:11px; font-weight:700; cursor:pointer;";
            };
        }

        // 3) 선택경로 ('방안 B' / '방안 A') 토글
        var btnPlanB = document.getElementById("btn-route-plan-b");
        var btnPlanA = document.getElementById("btn-route-plan-a");
        function setActivePlanBtn(plan) {
            if (btnPlanB && btnPlanA) {
                if (plan === "B") {
                    btnPlanB.style.cssText = "padding:4px 8px; font-size:11px; font-weight:700; border-radius:4px; border:1px solid #10b981; background:rgba(16,185,129,0.2); color:#34d399; cursor:pointer; white-space:nowrap;";
                    btnPlanA.style.cssText = "padding:4px 8px; font-size:11px; font-weight:700; border-radius:4px; border:1px solid #475569; background:#1e293b; color:#94a3b8; cursor:pointer; white-space:nowrap;";
                } else {
                    btnPlanA.style.cssText = "padding:4px 8px; font-size:11px; font-weight:700; border-radius:4px; border:1px solid #10b981; background:rgba(16,185,129,0.2); color:#34d399; cursor:pointer; white-space:nowrap;";
                    btnPlanB.style.cssText = "padding:4px 8px; font-size:11px; font-weight:700; border-radius:4px; border:1px solid #475569; background:#1e293b; color:#94a3b8; cursor:pointer; white-space:nowrap;";
                }
            }
            if (typeof window.selectGcsRoutePlan === "function") {
                window.selectGcsRoutePlan(plan);
            }
        }
        if (btnPlanB) btnPlanB.onclick = function () { setActivePlanBtn("B"); };
        if (btnPlanA) btnPlanA.onclick = function () { setActivePlanBtn("A"); };

        // 4) 하단 3버튼 바 직접 바인딩
        var hudBtn = document.getElementById("btn-sitl-hud-toggle");
        var hudChk = document.getElementById("gcs_hud_use_toggle");
        if (hudBtn) {
            hudBtn.onclick = function () {
                var hudContainer = document.getElementById("gcs_internal_hud_container");
                if (!hudContainer) return;
                var nextOpen = (hudContainer.style.display === "none" || getComputedStyle(hudContainer).display === "none");
                if (hudChk) hudChk.checked = nextOpen;
                hudContainer.style.setProperty("display", nextOpen ? "flex" : "none", "important");
                if (nextOpen && typeof window.switchGcsMainWindowAndHud === "function") {
                    window.switchGcsMainWindowAndHud(Boolean(window.isGcsLayoutSwapped));
                }
                if (typeof window.updateSitlToggleButtonsUI === "function") window.updateSitlToggleButtonsUI();
            };
        }

        var vpadBtn = document.getElementById("btn-open-virtual-pad");
        if (vpadBtn) {
            vpadBtn.onclick = function () {
                if (typeof window.toggleVirtualGamepadPanel === "function") {
                    window.toggleVirtualGamepadPanel();
                }
            };
        }

        var downBtn = document.getElementById("btn-download-mission");
        if (downBtn) {
            downBtn.onclick = function () {
                if (typeof window.exportMissionJSON === "function") {
                    window.exportMissionJSON();
                }
            };
        }
    };

    window.syncLegacyEngineAndTelemetry = function () {
        var staticPanel = document.getElementById("right-sitl-static-panel");
        if (!staticPanel) return;

        var mapEl = document.getElementById("vmap");
        var mapHost = window._gcsOriginalMapHost || (mapEl && mapEl.parentElement && mapEl.parentElement.id !== "gcs_internal_hud_container" ? mapEl.parentElement : document.body);

        // 우측 패널 역시 항상 3번째 지도 패드(mapHost) 안쪽에만 존재하도록 소속 고정
        if (mapHost && staticPanel.parentElement !== mapHost) {
            mapHost.appendChild(staticPanel);
        }

        // ▼ 바로 이 위치에 추가하세요!
        if (mapHost && mapHost !== document.body) {
            mapHost.style.setProperty("overflow", "hidden", "important");
        }

        var topOffset = window.isThirdPanelExpanded ? "15px" : "45px";
        staticPanel.style.setProperty("position", "absolute", "important");
        staticPanel.style.setProperty("top", topOffset, "important");
        staticPanel.style.setProperty("right", "15px", "important");
        staticPanel.style.setProperty("left", "auto", "important");
        staticPanel.style.setProperty("bottom", "auto", "important");
        staticPanel.style.setProperty("width", "350px", "important");
        staticPanel.style.setProperty("z-index", "60", "important");
    };


})();

// =========================================================================
// [통합 관제 UI 제어 2/3] 가상조종기 호출, 접기/닫기 및 화면 밖 자유 드래그
// =========================================================================
window._isVPadUserOpened = false;

window.getGcsLeftPanelElement = function () {
    return document.getElementById("gcs-left-panel") ||
        document.getElementById("gcs_control_panel") ||
        Array.from(document.querySelectorAll("div")).find(function (el) {
            return el.textContent &&
                el.textContent.indexOf("GCS 스마트 웨이포인트 관제") !== -1 &&
                el.offsetWidth >= 220 && el.offsetWidth <= 480 &&
                el.id !== "gcs_internal_hud_container" &&
                el.id !== "right-sitl-static-panel";
        });
};

window.findExistingVirtualGamepad = function () {
    var mapEl = document.getElementById("vmap");
    var staticPanel = document.getElementById("right-sitl-static-panel");

    var byId = document.getElementById("virtual-gamepad-panel") ||
        document.getElementById("gcs_virtual_gamepad") ||
        document.getElementById("virtual_gamepad_container");
    if (byId && (!mapEl || !byId.contains(mapEl))) return byId;

    return Array.from(document.querySelectorAll("div")).find(function (el) {
        if (el === staticPanel || (staticPanel && staticPanel.contains(el)) || el.id === "vmap") return false;
        if (mapEl && (el === mapEl || el.contains(mapEl))) return false;
        var headerTxt = (el.firstElementChild ? el.firstElementChild.textContent : "") || "";
        return headerTxt.indexOf("가상 조종기") !== -1 && headerTxt.indexOf("↺") !== -1;
    });
};

window.toggleVirtualGamepadPanel = function (forceState) {
    var vPad = window.findExistingVirtualGamepad();
    if (!vPad) return;

    var isOpen = (vPad.style.display !== "none" && getComputedStyle(vPad).display !== "none");
    var nextOpen = (typeof forceState === "boolean") ? forceState : !isOpen;

    if (!nextOpen) {
        vPad.style.setProperty("display", "none", "important");
        window._isVPadUserOpened = false;
    } else {
        window._isVPadUserOpened = true;
        var mapHost = window._gcsOriginalMapHost || document.getElementById("gcs-map-panel-host") || document.getElementById("vmap")?.parentElement || document.body;
        if (mapHost && mapHost !== document.body) {
            if (getComputedStyle(mapHost).position === "static") mapHost.style.position = "relative";
            mapHost.style.setProperty("overflow", "hidden", "important");
            if (vPad.parentElement !== mapHost) mapHost.appendChild(vPad);
        }

        Array.from(vPad.children).forEach(function (child, idx) {
            if (idx > 0) {
                var origDisp = child.dataset.origDisplay || (child.querySelector("button") ? "flex" : "block");
                child.style.setProperty("display", origDisp, "important");
            }
        });
        vPad.style.setProperty("height", "auto", "important");
        Array.from(vPad.querySelectorAll("button, span")).forEach(function (el) {
            if ((el.textContent || "").trim() === "+") el.textContent = "-";
        });

        vPad.style.setProperty("position", "absolute", "important");
        vPad.style.setProperty("top", "auto", "important");
        vPad.style.setProperty("bottom", "12px", "important");
        vPad.style.setProperty("right", "12px", "important");
        vPad.style.setProperty("left", "auto", "important");
        vPad.style.setProperty("width", "376px", "important");
        vPad.style.setProperty("height", "auto", "important");
        vPad.style.setProperty("max-width", "calc(100% - 24px)", "important");
        vPad.style.setProperty("box-sizing", "border-box", "important");
        vPad.style.setProperty("z-index", "90", "important");
        vPad.style.setProperty("display", "flex", "important");
        vPad.style.setProperty("flex-direction", "column", "important");
        vPad.style.setProperty("visibility", "visible", "important");
        vPad.style.setProperty("opacity", "1", "important");

        window.bindVirtualPadHeaderAndDrag(vPad);
    }
    if (typeof window.updateSitlToggleButtonsUI === "function") window.updateSitlToggleButtonsUI();
};

window.bindVirtualPadHeaderAndDrag = function (vPad) {
    if (!vPad || vPad.dataset.dragReady === "true") return;
    vPad.dataset.dragReady = "true";

    var origHandle = vPad.firstElementChild || vPad;
    var handle = origHandle.cloneNode(true);
    origHandle.parentNode.replaceChild(handle, origHandle);
    handle.style.cursor = "move";
    handle.style.userSelect = "none";

    var minusBtn = Array.from(handle.querySelectorAll("button, span")).find(function (el) {
        return ["+", "-", "−"].indexOf((el.textContent || "").trim()) !== -1;
    });
    var hasClose = Array.from(handle.querySelectorAll("button, span")).some(function (el) {
        return ["×", "✕", "X"].indexOf((el.textContent || "").trim().toUpperCase()) !== -1;
    });
    if (minusBtn && !hasClose) {
        var closeBtn = minusBtn.cloneNode(true);
        closeBtn.textContent = "×";
        closeBtn.style.marginLeft = "6px";
        closeBtn.style.color = "#f87171";
        minusBtn.parentNode.appendChild(closeBtn);
    }

    Array.from(handle.querySelectorAll("button, span")).forEach(function (btn) {
        var txt = (btn.textContent || "").trim();
        if (["+", "-", "−", "▼", "▲"].indexOf(txt) !== -1) {
            btn.style.cursor = "pointer";
            btn.onclick = function (e) {
                e.preventDefault();
                e.stopPropagation();
                var children = Array.from(vPad.children);
                var nextCollapse = !((txt === "+") || (children.length > 1 && children[1].style.display === "none"));
                for (var i = 1; i < children.length; i++) {
                    if (nextCollapse) {
                        if (children[i].style.display !== "none") {
                            var cd = window.getComputedStyle(children[i]).display;
                            if (cd && cd !== "none") children[i].dataset.origDisplay = cd;
                        }
                        children[i].style.setProperty("display", "none", "important");
                    } else {
                        var rd = children[i].dataset.origDisplay || (children[i].querySelector("button") ? "flex" : "block");
                        children[i].style.setProperty("display", rd, "important");
                    }
                }
                vPad.style.setProperty("height", "auto", "important");
                btn.textContent = nextCollapse ? "+" : "-";
            };
        } else if (["×", "✕", "X"].indexOf(txt.toUpperCase()) !== -1) {
            btn.style.cursor = "pointer";
            btn.onclick = function (e) {
                e.stopPropagation();
                window.toggleVirtualGamepadPanel(false);
            };
        } else if (txt === "↺") {
            btn.style.cursor = "pointer";
            btn.onclick = function (e) {
                e.stopPropagation();
                window.toggleVirtualGamepadPanel(true);
            };
        }
    });

    var dragging = false, sx = 0, sy = 0, sLeft = 0, sTop = 0;
    handle.addEventListener("mousedown", function (e) {
        if (e.target.closest("button") || ["+", "-", "−", "×", "✕", "X", "↺"].indexOf((e.target.textContent || "").trim().toUpperCase()) !== -1) return;
        dragging = true;
        var host = vPad.parentElement || document.body;
        var hostRect = host.getBoundingClientRect();
        var r = vPad.getBoundingClientRect();

        sx = e.clientX;
        sy = e.clientY;
        sLeft = r.left - hostRect.left;
        sTop = r.top - hostRect.top;

        vPad.style.setProperty("position", "absolute", "important");
        vPad.style.setProperty("left", sLeft + "px", "important");
        vPad.style.setProperty("top", sTop + "px", "important");
        vPad.style.setProperty("right", "auto", "important");
        vPad.style.setProperty("bottom", "auto", "important");
        e.preventDefault();
        e.stopPropagation();
    }, true);

    document.addEventListener("mousemove", function (e) {
        if (!dragging) return;
        var host = vPad.parentElement || document.body;
        var minGripX = 48;
        var minGripY = 38;
        var minX = -(vPad.offsetWidth - minGripX);
        var maxX = host.clientWidth - minGripX;
        var minY = 0;
        var maxY = host.clientHeight - minGripY;

        var nextX = Math.max(minX, Math.min(maxX, sLeft + (e.clientX - sx)));
        var nextY = Math.max(minY, Math.min(maxY, sTop + (e.clientY - sy)));

        vPad.style.setProperty("left", nextX + "px", "important");
        vPad.style.setProperty("top", nextY + "px", "important");
    }, true);

    document.addEventListener("mouseup", function () { dragging = false; }, true);
};

// =========================================================================
// [통합 관제 UI 제어 3/3] 3번째 패널 큰화면/패드화면 전환 & 상태 동기화 루프
// =========================================================================
window.isThirdPanelExpanded = false;

window.ensureThirdPanelExpandBar = function () {
    if (document.getElementById("gcs-third-panel-expand-bar")) return true;

    var mapEl = document.getElementById("vmap");
    if (!mapEl) return false;

    var thirdPanel = mapEl.closest("[data-panel-id], .grid-stack-item, .panel-box") || mapEl.parentElement;
    if (!thirdPanel) return false;

    if (getComputedStyle(thirdPanel).position === "static") {
        thirdPanel.style.position = "relative";
    }

    var thirdMoveBar = Array.from(thirdPanel.querySelectorAll("div, span")).find(function (el) {
        var txt = (el.textContent || "").trim();
        return txt.indexOf("위치 이동") !== -1 && el.offsetHeight >= 18 && el.offsetHeight <= 48 && !el.querySelector("input");
    });

    function applyCompactMoveBar(bar) {
        if (!bar) return;
        bar.style.setProperty("display", "flex", "important");
        bar.style.setProperty("align-items", "center", "important");
        bar.style.setProperty("justify-content", "space-between", "important");
        bar.style.setProperty("width", "130px", "important");
        bar.style.setProperty("min-width", "130px", "important");
        bar.style.setProperty("max-width", "130px", "important");
        bar.style.setProperty("right", "auto", "important");
        bar.style.setProperty("box-sizing", "border-box", "important");
    }
    applyCompactMoveBar(thirdMoveBar);

    var expandBarBtn = document.createElement("button");
    expandBarBtn.id = "gcs-third-panel-expand-bar";
    expandBarBtn.type = "button";

    function applyButtonPosition(isExpanded) {
        if (isExpanded) {
            var sunbeeHeader = Array.from(document.querySelectorAll("header, nav, div")).find(function (el) {
                var txt = (el.textContent || "");
                return (txt.indexOf("SunBee") !== -1 || txt.indexOf("SYSTEMS") !== -1) &&
                    el.offsetHeight >= 35 && el.offsetHeight <= 70 &&
                    el.offsetWidth > window.innerWidth * 0.7;
            });
            var topY = (sunbeeHeader ? Math.round(sunbeeHeader.getBoundingClientRect().bottom) : 48) + 8;

            expandBarBtn.textContent = "☷ 패드화면";
            expandBarBtn.style.cssText = [
                "position:fixed !important",
                "top:" + topY + "px !important",
                "left:50% !important",
                "transform:translateX(-50%) !important",
                "right:auto !important",
                "padding:4px 14px !important",
                "height:26px !important",
                "display:inline-flex !important",
                "align-items:center !important",
                "justify-content:center !important",
                "background:#f59e0b !important",
                "color:#ffffff !important",
                "font-size:12px !important",
                "font-weight:bold !important",
                "border:1px solid #fbbf24 !important",
                "border-radius:14px !important",
                "box-shadow:0 3px 10px rgba(0,0,0,0.5) !important",
                "cursor:pointer !important",
                "z-index:1200 !important"
            ].join(";");
        } else {
            var barTop = thirdMoveBar ? ((thirdMoveBar.offsetTop || 8) + "px") : "8px";
            var barHeight = thirdMoveBar ? ((thirdMoveBar.offsetHeight || 28) + "px") : "26px";

            expandBarBtn.textContent = "⛶ 큰화면";
            expandBarBtn.style.cssText = [
                "position:absolute !important",
                "top:" + barTop + " !important",
                "left:50% !important",
                "transform:translateX(-50%) !important",
                "right:auto !important",
                "padding:2px 14px !important",
                "height:" + barHeight + " !important",
                "display:inline-flex !important",
                "align-items:center !important",
                "justify-content:center !important",
                "background:#0284c7 !important",
                "color:#ffffff !important",
                "font-size:12px !important",
                "font-weight:bold !important",
                "border:1px solid #38bdf8 !important",
                "border-radius:6px !important",
                "box-shadow:0 2px 6px rgba(0,0,0,0.45) !important",
                "cursor:pointer !important",
                "z-index:1200 !important"
            ].join(";");
        }
    }

    expandBarBtn.addEventListener("mousedown", function (e) { e.stopPropagation(); });

    expandBarBtn.onclick = function (e) {
        e.preventDefault();
        e.stopPropagation();

        window.isThirdPanelExpanded = !window.isThirdPanelExpanded;

        var sunbeeHeader = Array.from(document.querySelectorAll("header, nav, div")).find(function (el) {
            var txt = (el.textContent || "");
            return (txt.indexOf("SunBee") !== -1 || txt.indexOf("SYSTEMS") !== -1) &&
                el.offsetHeight >= 35 && el.offsetHeight <= 70 &&
                el.offsetWidth > window.innerWidth * 0.7;
        });
        var headerHeight = sunbeeHeader ? Math.round(sunbeeHeader.getBoundingClientRect().bottom) : 48;

        var fireHeaderBar = document.getElementById("fire-control-header-bar");
        var fireCarBtn = document.getElementById("btn-open-car");
        var fireFullRow = (fireHeaderBar && fireHeaderBar.parentElement && fireHeaderBar.parentElement.offsetHeight < 110)
            ? fireHeaderBar.parentElement
            : fireHeaderBar;

        var allMoveBars = Array.from(document.querySelectorAll("div, span")).filter(function (el) {
            return el.id !== "gcs-third-panel-expand-bar" &&
                (el.textContent || "").trim().indexOf("위치 이동") !== -1 &&
                el.children.length <= 3 && !el.querySelector("input, button");
        });

        if (window.isThirdPanelExpanded) {
            if (!thirdPanel.dataset.origCssText) {
                thirdPanel.dataset.origCssText = thirdPanel.style.cssText || "";
            }
            if (fireFullRow) fireFullRow.style.setProperty("display", "none", "important");
            if (fireCarBtn) fireCarBtn.style.setProperty("display", "none", "important");

            allMoveBars.forEach(function (b) {
                if (!b.dataset.origDisplay) {
                    var comp = window.getComputedStyle(b).display;
                    b.dataset.origDisplay = (comp && comp !== "none") ? comp : "flex";
                }
                b.style.setProperty("display", "none", "important");
            });

            thirdPanel.style.setProperty("position", "fixed", "important");
            thirdPanel.style.setProperty("top", headerHeight + "px", "important");
            thirdPanel.style.setProperty("left", "0px", "important");
            thirdPanel.style.setProperty("right", "0px", "important");
            thirdPanel.style.setProperty("bottom", "0px", "important");
            thirdPanel.style.setProperty("width", "100vw", "important");
            thirdPanel.style.setProperty("height", "calc(100vh - " + headerHeight + "px)", "important");
            thirdPanel.style.setProperty("max-width", "none", "important");
            thirdPanel.style.setProperty("max-height", "none", "important");
            thirdPanel.style.setProperty("margin", "0", "important");
            thirdPanel.style.setProperty("z-index", "40", "important");

            document.body.appendChild(expandBarBtn);
            applyButtonPosition(true);
        } else {
            if (fireFullRow) fireFullRow.style.setProperty("display", "flex", "important");
            if (fireCarBtn) fireCarBtn.style.setProperty("display", "flex", "important");

            allMoveBars.forEach(function (b) {
                b.style.setProperty("display", b.dataset.origDisplay || "flex", "important");
            });
            applyCompactMoveBar(thirdMoveBar);

            thirdPanel.style.cssText = thirdPanel.dataset.origCssText || "";
            thirdPanel.appendChild(expandBarBtn);
            applyButtonPosition(false);
        }

        setTimeout(function () {
            if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
                ws3d.viewer.resize();
                ws3d.viewer.scene.requestRender();
            }
            if (window.GcsThreeRadar && typeof window.GcsThreeRadar.resize === "function") {
                window.GcsThreeRadar.resize();
            }
            // 큰화면 <-> 패드화면 전환 시 HUD 창 위치(우측 상단) 및 뷰 크기 자동 갱신
            var hud = document.getElementById("gcs_internal_hud_container");
            if (hud && hud.style.display !== "none" && typeof window.switchGcsMainWindowAndHud === "function") {
                window.gcsHudUserDragged = false;
                window.switchGcsMainWindowAndHud(Boolean(window.isGcsLayoutSwapped));
            }
        }, 60);
    };

    thirdPanel.appendChild(expandBarBtn);
    applyButtonPosition(false);
    return true;
};


window.updateSitlToggleButtonsUI = function () {
    var hudBtn = document.getElementById("btn-sitl-hud-toggle");
    var vpadBtn = document.getElementById("btn-open-virtual-pad");
    var hudChk = document.getElementById("gcs_hud_use_toggle");
    var leftHudChk = document.getElementById("chk-left-hud-view");
    var leftVpadChk = document.getElementById("chk-left-virtual-gamepad");
    var leftBarChk = document.getElementById("chk-left-flight-status-bar");

    var hudContainer = document.getElementById("gcs_internal_hud_container");
    var vPad = window.findExistingVirtualGamepad ? window.findExistingVirtualGamepad() : document.getElementById("virtual-gamepad");
    var statusBar = document.getElementById("gcs_class1_playback_bar");

    // 1) HUD 창(2D/3D뷰) 상태 동기화
    var isHudOn = Boolean(hudContainer && hudContainer.style.display !== "none" && getComputedStyle(hudContainer).display !== "none");
    if (hudChk && hudChk.checked !== isHudOn) hudChk.checked = isHudOn;
    if (leftHudChk && leftHudChk.checked !== isHudOn) leftHudChk.checked = isHudOn;
    if (hudBtn) {
        hudBtn.style.setProperty("background", isHudOn ? "#0284c7" : "#1e293b", "important");
        hudBtn.style.setProperty("border-color", isHudOn ? "#38bdf8" : "#475569", "important");
        hudBtn.style.setProperty("color", isHudOn ? "#ffffff" : "#94a3b8", "important");
    }

    // 2) 가상조종기 상태 동기화
    var isVpadOn = Boolean(vPad && vPad.style.display !== "none" && getComputedStyle(vPad).display !== "none");
    if (leftVpadChk && leftVpadChk.checked !== isVpadOn) leftVpadChk.checked = isVpadOn;
    if (vpadBtn) {
        vpadBtn.style.setProperty("background", isVpadOn ? "#2563eb" : "#1e293b", "important");
        vpadBtn.style.setProperty("border-color", isVpadOn ? "#60a5fa" : "#475569", "important");
        vpadBtn.style.setProperty("color", isVpadOn ? "#ffffff" : "#94a3b8", "important");
    }

    // 3) 비행 상황바 상태 동기화
    var isBarOn = Boolean(statusBar && statusBar.style.display !== "none" && getComputedStyle(statusBar).display !== "none");
    if (leftBarChk && leftBarChk.checked !== isBarOn) leftBarChk.checked = isBarOn;
};

// 통합 실행 루프
// =========================================================================
// [통합 실행 루프] 구버전 패널 숨김, 가상조종기 초기 숨김, 자율비행/수동조종 감지
// =========================================================================
(function startUnifiedGcsLoop() {
    var wasAuto = false;
    var wasManual = false;

    window.closeLeftControlPanelOnAuto = function () {
        var leftPanel = window.getGcsLeftPanelElement ? window.getGcsLeftPanelElement() : null;
        if (!leftPanel) return;

        // 이미 접혀있는 상태면 중복 실행 방지
        if (leftPanel.offsetWidth <= 100 || leftPanel.offsetHeight <= 85) return;

        var arrowTab = Array.from(document.querySelectorAll("button, div, span")).find(function (el) {
            if (el === leftPanel || el.contains(leftPanel)) return false;
            var t = (el.textContent || "").trim();
            var rect = el.getBoundingClientRect();
            return (t === "◀" || t === "◁") && rect.left < 460 && el.offsetWidth > 0 && el.offsetWidth <= 45;
        });

        if (arrowTab) {
            arrowTab.click();
        }
    };

    setInterval(function () {
        // 1) 정적 패널 이벤트 바인딩 & 구버전 동적 SITL 패널 숨김 처리 (겹침 방지)
        if (typeof window.initRightStaticPanelEvents === "function") window.initRightStaticPanelEvents();
        if (typeof window.syncLegacyEngineAndTelemetry === "function") window.syncLegacyEngineAndTelemetry();
        if (typeof window.ensureThirdPanelExpandBar === "function") window.ensureThirdPanelExpandBar();

        // 2) 초기 로드 시 하단에 떠 있는 가상 조종기 패널 숨김 처리 (자율비행 디스플레이 중에는 유지)
        if (!window._isVPadUserOpened && !window._isClass1AutoFlightActive && typeof window.findExistingVirtualGamepad === "function") {
            var vp = window.findExistingVirtualGamepad();
            if (vp && vp.style.display !== "none") {
                vp.style.setProperty("display", "none", "important");
            }
        }
        if (typeof window.updateSitlToggleButtonsUI === "function") window.updateSitlToggleButtonsUI();

        // 3) 자율비행 및 수동조종 상태 변수 선언 (ReferenceError 해결)
        var isAuto = Boolean(
            typeof ws3d !== "undefined" && ws3d && ws3d.viewer &&
            ws3d.viewer.clock && ws3d.viewer.clock.shouldAnimate &&
            window.gcsSimulatedDroneEntity
        );

        var isManual = Boolean(
            !window._isClass1AutoFlightActive &&
            window._gcsManualPoseRef &&
            window._gcsManualPoseRef.active
        );

        // // 4) 3D 자율비행 시작 시: 좌측 패널 자동 접힘 + HUD 활성화
        // if (isAuto && !wasAuto) {
        //     wasAuto = true;
        //     window.closeLeftControlPanelOnAuto();
        //     var hud = document.getElementById("gcs_internal_hud_container");
        //     if (hud) hud.style.setProperty("display", "flex", "important");
        //     if (typeof window.updateSitlToggleButtonsUI === "function") window.updateSitlToggleButtonsUI();
        // } else if (!isAuto) {
        //     wasAuto = false;
        // }

        // // 5) 수동조종 전환 시: HUD 활성화 + 가상조종기 자동 호출
        // if (isManual && !wasManual) {
        //     wasManual = true;
        //     var hudM = document.getElementById("gcs_internal_hud_container");
        //     if (hudM) hudM.style.setProperty("display", "flex", "important");
        //     if (typeof window.toggleVirtualGamepadPanel === "function") window.toggleVirtualGamepadPanel(true);
        // } else if (!isManual) {
        //     wasManual = false;
        // }

        // 4) 3D 자율비행 시작 시: 좌측 패널 자동 접힘 + HUD 펼쳐진 상태로 오픈
        if (isAuto && !wasAuto) {
            wasAuto = true;
            window.closeLeftControlPanelOnAuto();
            window.isGcsHudCollapsed = false;
            window.gcsHudUserDragged = false;
            var hud = document.getElementById("gcs_internal_hud_container");
            if (hud) {
                hud.style.setProperty("display", "flex", "important");
                if (typeof window.switchGcsMainWindowAndHud === "function") {
                    window.switchGcsMainWindowAndHud(Boolean(window.isGcsLayoutSwapped));
                }
            }
            if (typeof window.updateSitlToggleButtonsUI === "function") window.updateSitlToggleButtonsUI();
        } else if (!isAuto) {
            wasAuto = false;
        }

        // 5) 수동조종 전환 시: HUD 펼쳐진 상태로 오픈 + 가상조종기 자동 호출
        if (isManual && !wasManual) {
            wasManual = true;
            window.isGcsHudCollapsed = false;
            window.gcsHudUserDragged = false;
            var hudM = document.getElementById("gcs_internal_hud_container");
            if (hudM) {
                hudM.style.setProperty("display", "flex", "important");
                if (typeof window.switchGcsMainWindowAndHud === "function") {
                    window.switchGcsMainWindowAndHud(Boolean(window.isGcsLayoutSwapped));
                }
            }
            if (typeof window.toggleVirtualGamepadPanel === "function") window.toggleVirtualGamepadPanel(true);
        } else if (!isManual) {
            wasManual = false;
        }
    }, 300);
})();



// =========================================================================
// [HUD 제목줄 3단 토글] 2D맵 -> 위성뷰 -> 시설뷰(Three.js 2D 평면) 순환
// =========================================================================
(function initHudThreeModeToggle() {
    window.hudViewMode = "FACILITY"; // 디폴트: 시설뷰 ("FACILITY" | "2D" | "SATELLITE")
    window.isHudOl2dMode = false;
    window._hudOlMap = null;
    window._hudOlDroneFeature = null;
    window._hudOlRouteFeature = null;
    window._hudOlTrailFeature = null;
    window._hudOlLabelSource = null;
    window._lastOlLabelFetchKey = "";

    var facilityThree = {
        initialized: false,
        renderer: null,
        scene: null,
        camera: null,
        droneGroup: null,
        smoothCamHeight: 25.0
    };

    function getActiveHudViewElement() {
        if (window.hudViewMode === "FACILITY") {
            return document.getElementById("gcs_hud_three_facility_box");
        }
        if (window.hudViewMode === "2D") {
            return document.getElementById("gcs_hud_ol_2d_box");
        }
        return document.getElementById("gcs_hud_2d_map_box");
    }

    function injectHudOlToggleBtn() {
        var hudHeader = document.getElementById("gcs_hud_header");
        if (!hudHeader || document.getElementById("btn-hud-ol2d-toggle")) return;

        var swapBtn = document.getElementById("gcs_hud_swap_btn") ||
            Array.from(hudHeader.querySelectorAll("button")).find(function (b) {
                return (b.textContent || "").indexOf("스위칭") !== -1;
            });

        var toggleBtn = document.createElement("button");
        toggleBtn.id = "btn-hud-ol2d-toggle";
        toggleBtn.type = "button";
        toggleBtn.textContent = "📐 시설뷰";
        toggleBtn.title = "클릭 시 순환: 시설뷰 → 2D맵 → 위성뷰";
        toggleBtn.style.cssText = "background:#7c3aed; color:#ffffff; border:1px solid #a78bfa; border-radius:4px; padding:3px 8px; font-size:11px; font-weight:bold; cursor:pointer; margin-right:4px; white-space:nowrap;";

        toggleBtn.addEventListener("mousedown", function (e) { e.stopPropagation(); });
        toggleBtn.onclick = function (e) {
            e.preventDefault();
            e.stopPropagation();
            window.toggleHudOl2dView();
        };

        if (swapBtn && swapBtn.parentElement) {
            swapBtn.parentElement.insertBefore(toggleBtn, swapBtn);
        } else {
            hudHeader.appendChild(toggleBtn);
        }
    }

    function initThreeFacilityCanvas() {
        if (facilityThree.initialized) return true;
        var glCanvas = document.getElementById("gcs_hud_facility_three_canvas");
        if (!glCanvas || typeof THREE === "undefined") return false;

        var scene = new THREE.Scene();
        scene.background = new THREE.Color(0x0b1220);

        var renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

        // 3D 원근 카메라 (상승 시 드론이 카메라에 가까워지며 자연스럽게 확대됨)
        var camera = new THREE.PerspectiveCamera(48, 340 / 212, 0.5, 300);
        camera.up.set(0, 0, 1);
        camera.position.set(0, -3.5, 26.0);
        camera.lookAt(0, 1.5, 0);

        var makeLine = function (pts3D, color, dashed) {
            var geom = new THREE.BufferGeometry().setFromPoints(
                pts3D.map(function (p) { return new THREE.Vector3(p[0], p[1], p[2] || 0); })
            );
            var mat = dashed
                ? new THREE.LineDashedMaterial({ color: color, dashSize: 1.2, gapSize: 0.8 })
                : new THREE.LineBasicMaterial({ color: color });
            var line = new THREE.Line(geom, mat);
            if (dashed) line.computeLineDistances();
            return line;
        };

        var makeBox = function (cx, cy, size, color) {
            var h = size * 0.5;
            return makeLine([
                [cx - h, cy + h, 0], [cx + h, cy + h, 0],
                [cx + h, cy - h, 0], [cx - h, cy - h, 0], [cx - h, cy + h, 0]
            ], color, false);
        };

        // 배경 5m 격자
        for (var gx = -20; gx <= 20; gx += 5) {
            scene.add(makeLine([[gx, -5, 0], [gx, 55, 0]], 0x1e293b, false));
        }
        for (var gy = -5; gy <= 55; gy += 5) {
            scene.add(makeLine([[-20, gy, 0], [20, gy, 0]], 0x1e293b, false));
        }

        // 세로 중심축 (H[0] ~ E[47.5]) & 가로축 (B[-7.5] ~ D[+7.5])
        scene.add(makeLine([[0, 0, 0], [0, 47.5, 0]], 0x94a3b8, false));
        scene.add(makeLine([[-7.5, 7.5, 0], [7.5, 7.5, 0]], 0x94a3b8, false));

        // 반경 7.5m 원주비행 원
        var circlePts = [];
        for (var deg = 0; deg <= 360; deg += 5) {
            var rad = (deg * Math.PI) / 180;
            circlePts.push([7.5 * Math.sin(rad), 7.5 + 7.5 * Math.cos(rad), 0]);
        }
        scene.add(makeLine(circlePts, 0xcbd5e1, false));

        // 삼각비행 파선 (B - C - D)
        // scene.add(makeLine([[-7.5, 7.5, 0], [0, 15, 0], [7.5, 7.5, 0], [-7.5, 7.5, 0]], 0x38bdf8, true));

        // F - H - F 라인 패드
        scene.add(makeBox(0, 0, 2.0, 0xfacc15));     // H
        scene.add(makeBox(-7.5, 0, 2.0, 0xf97316));  // F 좌
        // scene.add(makeBox(7.5, 0, 2.0, 0xf97316));   // F 우

        
        // 주요 포인트 (A, B, C, D, E)
        [
            { x: 0, y: 7.5, c: 0xfacc15 },
            { x: -7.5, y: 7.5, c: 0xffffff },
            { x: 0, y: 15.0, c: 0xf97316 },
            { x: 7.5, y: 7.5, c: 0xffffff },
            { x: 0, y: 47.5, c: 0xef4444 }
        ].forEach(function (pt) {
            var dot = new THREE.Mesh(
                new THREE.CircleGeometry(0.55, 16),
                new THREE.MeshBasicMaterial({ color: pt.c })
            );
            dot.position.set(pt.x, pt.y, 0.05);
            scene.add(dot);
        });

        // 3D 드론 마커 (반투명 빨간 원으로 하단 파란 지상점과 H 패드가 선명히 투과됨)
        var droneGroup = new THREE.Group();
        var body = new THREE.Mesh(
            new THREE.SphereGeometry(0.65, 20, 16),
            new THREE.MeshBasicMaterial({
                color: 0xef4444,
                transparent: true,
                opacity: 0.52,
                depthWrite: false
            })
        );
        droneGroup.add(body);

        var arrowShape = new THREE.Shape();
        arrowShape.moveTo(0, 2.2);
        arrowShape.lineTo(-0.78, 0.65);
        arrowShape.lineTo(0, 0.95);
        arrowShape.lineTo(0.78, 0.65);
        arrowShape.closePath();

        var arrowMesh = new THREE.Mesh(
            new THREE.ShapeGeometry(arrowShape),
            new THREE.MeshBasicMaterial({
                color: 0xfacc15,
                side: THREE.DoubleSide,
                transparent: true,
                opacity: 0.85,
                depthWrite: false
            })
        );
        arrowMesh.position.z = 0.05;
        droneGroup.add(arrowMesh);
        scene.add(droneGroup);

        // 바닥 투영 파란 점 (드론 지상 위치 - 항상 선명하게 표시)
        var shadowDot = new THREE.Mesh(
            new THREE.CircleGeometry(0.38, 16),
            new THREE.MeshBasicMaterial({
                color: 0x38bdf8,
                transparent: true,
                opacity: 0.95
            })
        );
        shadowDot.position.z = 0.04;
        scene.add(shadowDot);

        var dropGeom = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(0, 0, 0.1)
        ]);
        var dropLine = new THREE.Line(
            dropGeom,
            new THREE.LineDashedMaterial({ color: 0x38bdf8, dashSize: 0.6, gapSize: 0.4 })
        );
        scene.add(dropLine);
       

        facilityThree.renderer = renderer;
        facilityThree.scene = scene;
        facilityThree.camera = camera;
        facilityThree.droneGroup = droneGroup;
        facilityThree.shadowDot = shadowDot;
        facilityThree.dropLine = dropLine;
        facilityThree.initialized = true;

        // [추가] 비상착륙경로 (좌측 F(-7.5, 0) <-> H(0, 0)) & 측풍비행경로 (H(0, 0) <-> D(7.5, 7.5)) 흰색 점선 연결
        var whiteDashMat = new THREE.LineDashedMaterial({
            color: 0xffffff,
            dashSize: 0.6,
            gapSize: 0.4,
            transparent: true,
            opacity: 0.85
        });

        var fhGeom = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(-7.5, 0, 0.03),
            new THREE.Vector3(0, 0, 0.03)
        ]);
        var fhLine = new THREE.Line(fhGeom, whiteDashMat);
        fhLine.computeLineDistances();
        facilityThree.scene.add(fhLine);

        var hdGeom = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(0, 0, 0.03),
            new THREE.Vector3(7.5, 7.5, 0.03)
        ]);
        var hdLine = new THREE.Line(hdGeom, whiteDashMat);
        hdLine.computeLineDistances();
        facilityThree.scene.add(hdLine);

        return true;
    }

    window.syncThreeFacilityView = function () {
        if (typeof Cesium === "undefined" || typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) {
            return;
        }
        
        if (window.hudViewMode !== "FACILITY") return;
        if (!initThreeFacilityCanvas()) return;

        var box = document.getElementById("gcs_hud_three_facility_box");
        var labelCanvas = document.getElementById("gcs_hud_facility_label_canvas");
        if (!box) return;

        var w = box.clientWidth || 340;
        var h = box.clientHeight || 212;

        facilityThree.renderer.setSize(w, h, false);
        facilityThree.camera.aspect = w / Math.max(1, h);
        facilityThree.camera.updateProjectionMatrix();

        var list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || [];
        var homeNode = list.find(function (n) { return n && String(n.id).toLowerCase() === "home"; });
        var fwd = 0, right = 0, relHdgDeg = 0, relAlt = 0, portTitle = "미설정";

        if (homeNode) {
            var baseLon = parseFloat(homeNode.lon);
            var baseLat = parseFloat(homeNode.lat);
            var cfg = window.GCS_DRONE_MODEL_CFG || {};
            var baseH = (typeof cfg.LOCKED_PAD_GROUND_ALT === "number" && !isNaN(cfg.LOCKED_PAD_GROUND_ALT))
                ? cfg.LOCKED_PAD_GROUND_ALT
                : (parseFloat(homeNode.roofBase) || 0);
            var courseHdg = parseFloat(homeNode.fixedCourseHeading);
            if (isNaN(courseHdg)) courseHdg = parseFloat(homeNode.heading_deg) || 0;
            courseHdg = ((courseHdg % 360) + 360) % 360;
            portTitle = homeNode.portName || "H";

            var dLon = baseLon, dLat = baseLat, dAlt = baseH, dHdgDeg = courseHdg;
            if (window._gcsManualPoseRef && window._gcsManualPoseRef.active) {
                dLon = window._gcsManualPoseRef.lon;
                dLat = window._gcsManualPoseRef.lat;
                dAlt = window._gcsManualPoseRef.alt;
                dHdgDeg = ((Cesium.Math.toDegrees(window._gcsManualPoseRef.heading || 0) % 360) + 360) % 360;
            } else if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
                var ent = window.gcsSimulatedDroneEntity || ws3d.viewer.entities.getById("GCS_HOME_GROUND_DRONE_MODEL");
                if (ent && ent.position) {
                    var pos = ent.position.getValue(ws3d.viewer.clock.currentTime);
                    if (Cesium.defined(pos)) {
                        var c = Cesium.Cartographic.fromCartesian(pos);
                        dLon = Cesium.Math.toDegrees(c.longitude);
                        dLat = Cesium.Math.toDegrees(c.latitude);
                        dAlt = c.height;
                    }
                }
            }

            var rad = Cesium.Math.toRadians(courseHdg);
            var dNorth = (dLat - baseLat) * 111320.0;
            var dEast = (dLon - baseLon) * 111320.0 * Math.cos(Cesium.Math.toRadians(baseLat));
            fwd = dNorth * Math.cos(rad) + dEast * Math.sin(rad);
            right = -dNorth * Math.sin(rad) + dEast * Math.cos(rad);
            relHdgDeg = (dHdgDeg - courseHdg + 360) % 360;
            relAlt = Math.max(0, dAlt - baseH);
        }

        // 1) 드론 3D 위치(z = relAlt) 및 바닥 투영·수직선 갱신
        var visualZ = Math.min(25.0, relAlt);
        facilityThree.droneGroup.position.set(right, fwd, visualZ + 0.35);
        facilityThree.droneGroup.rotation.z = -Cesium.Math.toRadians(relHdgDeg);

        if (facilityThree.shadowDot) {
            facilityThree.shadowDot.position.set(right, fwd, 0.04);
            facilityThree.shadowDot.visible = (relAlt > 0.15);
        }
        if (facilityThree.dropLine) {
            var posAttr = facilityThree.dropLine.geometry.attributes.position;
            posAttr.setXYZ(0, right, fwd, 0.04);
            posAttr.setXYZ(1, right, fwd, visualZ + 0.35);
            posAttr.needsUpdate = true;
            facilityThree.dropLine.computeLineDistances();
            facilityThree.dropLine.visible = (relAlt > 0.15);
        }

        // 2) 주요 포인트(H, A, B, C, D, E, F) 근접 시 자동 줌인 / 이탈 시 천천히 줌아웃
        var keyPoints = [
            { x: 0, y: 0, name: "H" },
            { x: -7.5, y: 0, name: "F" },
            { x: 0, y: 7.5, name: "A" },
            { x: -7.5, y: 7.5, name: "B" },
            { x: 0, y: 15.0, name: "C" },
            { x: 7.5, y: 7.5, name: "D" },
            { x: 0, y: 47.5, name: "E" }
        ];

        var minDist = Infinity;
        var nearestPtName = "";
        for (var i = 0; i < keyPoints.length; i++) {
            var d = Math.hypot(right - keyPoints[i].x, fwd - keyPoints[i].y);
            if (d < minDist) {
                minDist = d;
                nearestPtName = keyPoints[i].name;
            }
        }

        // 0~1.5m 이내: 최대 줌인(높이 6.5m) / 1.5~4.5m: 점진적 전환 / 4.5m 이상: 기본 높이(25.0m)
        var zoomFactor = 0.0; // 1.0 = 최대 줌인, 0.0 = 기본 광역 뷰
        if (minDist <= 1.5) {
            zoomFactor = 1.0;
        } else if (minDist < 4.5) {
            var t = (4.5 - minDist) / 3.0;
            zoomFactor = t * t * (3.0 - 2.0 * t); // Smoothstep
        }

        var zoomedInHeight = 6.5;   // 포인트 위에서 HUD에 거의 가득 차는 높이
        var zoomedOutHeight = 25.0; // 이동 중 주변 코스가 보이는 기본 높이
        var targetCamHeight = zoomedOutHeight - (zoomedOutHeight - zoomedInHeight) * zoomFactor;

        if (typeof facilityThree.smoothCamHeight !== "number" || isNaN(facilityThree.smoothCamHeight)) {
            facilityThree.smoothCamHeight = targetCamHeight;
        }
        // 줌인(0.14)과 줌아웃(0.06) 속도 차등 적용으로 이탈 시 천천히 부드럽게 복귀
        var lerpAlpha = (targetCamHeight < facilityThree.smoothCamHeight) ? 0.14 : 0.06;
        facilityThree.smoothCamHeight += (targetCamHeight - facilityThree.smoothCamHeight) * lerpAlpha;

        var curH = facilityThree.smoothCamHeight;

        // 비스듬한 원근 오차 제거: 드론 수직 바로 위에서 직하방(-90°)으로 내려다보아 [빨간원 -> 파란점 -> H사각형] 중심 일치
        facilityThree.camera.up.set(0, 1, 0);
        facilityThree.camera.position.set(right, fwd, visualZ + curH);
        facilityThree.camera.lookAt(right, fwd, 0);

        facilityThree.renderer.render(facilityThree.scene, facilityThree.camera);

        if (labelCanvas) {
            var dpr = Math.min(window.devicePixelRatio || 1, 2);
            if (labelCanvas.width !== Math.round(w * dpr) || labelCanvas.height !== Math.round(h * dpr)) {
                labelCanvas.width = Math.round(w * dpr);
                labelCanvas.height = Math.round(h * dpr);
            }
            var ctx = labelCanvas.getContext("2d");
            ctx.save();
            ctx.scale(dpr, dpr);
            ctx.clearRect(0, 0, w, h);

            var toScreen = function (wx, wy, wz) {
                var v = new THREE.Vector3(wx, wy, wz || 0).project(facilityThree.camera);
                if (v.z > 1) return { x: -999, y: -999 };
                return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h };
            };

            ctx.font = 'bold 12px "Malgun Gothic", sans-serif';
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";

            [
                { x: 0, y: -2.0, t: "H", c: "#facc15" },
                { x: -7.5, y: -2.0, t: "F", c: "#fb923c" },
                { x: -1.5, y: 7.5, t: "A", c: "#facc15" },
                { x: -9.2, y: 7.5, t: "B", c: "#ffffff" },
                { x: -1.5, y: 15.6, t: "C", c: "#fb923c" },
                { x: 9.2, y: 7.5, t: "D", c: "#ffffff" },
                { x: 0, y: 49.2, t: "E(40m)", c: "#f87171" }
            ].forEach(function (lb) {
                var p = toScreen(lb.x, lb.y, 0);
                if (p.y < 24 || p.y > h - 6 || p.x < 6 || p.x > w - 6) return;
                ctx.fillStyle = lb.c;
                ctx.fillText(lb.t, p.x, p.y);
            });

            ctx.textAlign = "left";
            ctx.font = 'bold 11px "Malgun Gothic", sans-serif';
            ctx.fillStyle = "#38bdf8";
            var nearBadge = (minDist <= 2.5) ? ` [${nearestPtName} 정밀]` : "";
            ctx.fillText("📐 " + portTitle + nearBadge + " | 전방:" + fwd.toFixed(1) + "m 좌우:" + right.toFixed(1) + "m | 고도:+" + relAlt.toFixed(1) + "m", 10, 14);
            ctx.restore();
        }
    };

    function fetchDynamicBuildingLabels(lon, lat) {
        if (!window._hudOlLabelSource || !lon || !lat) return;
        var key = lon.toFixed(3) + "_" + lat.toFixed(3);
        if (window._lastOlLabelFetchKey === key) return;
        window._lastOlLabelFetchKey = key;

        var vworldKey = (typeof VWORLD_KEY !== "undefined" ? VWORLD_KEY : null) ||
            window.GcsApp?.CONFIG?.VWORLD_API_KEY || "146276DC-08A0-4AEB-8B6B-191171FECE2A";
        var cleanDomain = window.location.hostname || "localhost";
        if (cleanDomain === "127.0.0.1") cleanDomain = "localhost";

        var delta = 0.0028;
        var bbox = (lon - delta).toFixed(5) + "," + (lat - delta).toFixed(5) + "," +
            (lon + delta).toFixed(5) + "," + (lat + delta).toFixed(5);

        var oldScript = document.getElementById("gcs_ol_building_label_jsonp");
        if (oldScript) oldScript.remove();

        window.gcsOlBuildingLabelCallback = function (res) {
            try {
                var features = res?.response?.result?.featureCollection?.features || [];
                if (!features.length || !window._hudOlLabelSource) return;

                window._hudOlLabelSource.clear();
                features.forEach(function (f) {
                    var props = f.properties || {};
                    var bldNm = (props.buld_nm || "").trim();
                    var dongNm = (props.buld_nm_dc || "").trim();
                    var labelText = (bldNm && dongNm && bldNm !== dongNm) ? (bldNm + " " + dongNm) : (dongNm || bldNm);
                    if (!labelText) return;

                    var coords = [];
                    (function flat(arr) {
                        if (Array.isArray(arr)) {
                            if (arr.length === 2 && typeof arr[0] === "number") coords.push(arr);
                            else arr.forEach(flat);
                        }
                    })(f.geometry?.coordinates);
                    if (!coords.length) return;

                    var sumX = 0, sumY = 0;
                    coords.forEach(function (c) { sumX += c[0]; sumY += c[1]; });
                    var feat = new ol.Feature({
                        geometry: new ol.geom.Point(ol.proj.fromLonLat([sumX / coords.length, sumY / coords.length]))
                    });
                    feat.setStyle(new ol.style.Style({
                        text: new ol.style.Text({
                            text: labelText,
                            font: 'bold 11px "Malgun Gothic", sans-serif',
                            fill: new ol.style.Fill({ color: "#1e293b" }),
                            stroke: new ol.style.Stroke({ color: "#ffffff", width: 3 }),
                            rotateWithView: false,
                            overflow: true
                        })
                    }));
                    window._hudOlLabelSource.addFeature(feat);
                });
            } catch (_) { }
        };

        var script = document.createElement("script");
        script.id = "gcs_ol_building_label_jsonp";
        script.src = "https://api.vworld.kr/req/data?key=" + vworldKey +
            "&domain=" + encodeURIComponent(cleanDomain) +
            "&service=data&version=2.0&request=GetFeature&data=LT_C_SPBD" +
            "&geomFilter=" + encodeURIComponent("BOX(" + bbox + ")") +
            "&crs=EPSG:4326&size=120&format=json&callback=gcsOlBuildingLabelCallback";
        document.body.appendChild(script);
    }

    window.createHudOpenLayersMap = function () {
        if (window._hudOlMap) return window._hudOlMap;
        if (typeof ol === "undefined") return null;

        var hudContainer = document.getElementById("gcs_internal_hud_container");
        if (!hudContainer) return null;

        var olBox = document.getElementById("gcs_hud_ol_2d_box");
        if (!olBox) {
            olBox = document.createElement("div");
            olBox.id = "gcs_hud_ol_2d_box";
            olBox.style.cssText = "width:100%; height:calc(100% - 38px); flex:1; position:relative; overflow:hidden; display:block; background:#0f172a;";
            hudContainer.appendChild(olBox);
        }

        // ▼ 바로 이 1줄만 추가하세요 (창이 열려 크기가 확보될 때까지 0x0 초기화 대기)
        if (olBox.clientWidth === 0 || olBox.clientHeight === 0) return null;

        var vworldKey = (typeof VWORLD_KEY !== "undefined" ? VWORLD_KEY : null) ||
            window.GcsApp?.CONFIG?.VWORLD_API_KEY || "146276DC-08A0-4AEB-8B6B-191171FECE2A";
        var allowedDomain = window.location.origin;

        var baseLayer = new ol.layer.Tile({
            source: new ol.source.XYZ({
                url: "https://api.vworld.kr/req/wmts/1.0.0/" + vworldKey + "/Base/{z}/{y}/{x}.png",
                crossOrigin: "anonymous"
            })
        });

        var airspaceLayer = new ol.layer.Tile({
            source: new ol.source.TileWMS({
                url: "https://api.vworld.kr/req/wmts/1.0.0/" + vworldKey,
                params: {
                    "SERVICE": "WMS", "VERSION": "1.3.0", "REQUEST": "GetMap",
                    "KEY": vworldKey, "DOMAIN": allowedDomain,
                    "LAYERS": "lt_c_aisprhc,lt_c_aisresc",
                    "CRS": "EPSG:3857", "FORMAT": "image/png", "TRANSPARENT": "TRUE"
                }
            }),
            opacity: 0.45
        });

        window._hudOlLabelSource = new ol.source.Vector();
        var labelLayer = new ol.layer.Vector({ source: window._hudOlLabelSource, zIndex: 80, declutter: true });

        var vectorSource = new ol.source.Vector();
        window._hudOlRouteFeature = new ol.Feature({ geometry: new ol.geom.LineString([]) });
        window._hudOlRouteFeature.setStyle(new ol.style.Style({
            stroke: new ol.style.Stroke({ color: "#f59e0b", width: 3.5, lineDash: [8, 6] })
        }));
        vectorSource.addFeature(window._hudOlRouteFeature);

        window._hudOlTrailFeature = new ol.Feature({ geometry: new ol.geom.LineString([]) });
        window._hudOlTrailFeature.setStyle(new ol.style.Style({
            stroke: new ol.style.Stroke({ color: "#0284c7", width: 2.5 })
        }));
        vectorSource.addFeature(window._hudOlTrailFeature);

        var arrowCanvas = document.createElement("canvas");
        arrowCanvas.width = 64;
        arrowCanvas.height = 128;
        var aCtx = arrowCanvas.getContext("2d");
        aCtx.strokeStyle = "#0f172a";
        aCtx.lineWidth = 3;
        aCtx.fillStyle = "#facc15";
        aCtx.beginPath();
        aCtx.rect(28, 22, 8, 42);
        aCtx.fill();
        aCtx.stroke();
        aCtx.beginPath();
        aCtx.moveTo(32, 4);
        aCtx.lineTo(18, 26);
        aCtx.lineTo(46, 26);
        aCtx.closePath();
        aCtx.fill();
        aCtx.stroke();

        window._hudOlDroneFeature = new ol.Feature({
            geometry: new ol.geom.Point(ol.proj.fromLonLat([126.91941, 37.46083]))
        });
        window._hudOlDroneFeature.setStyle([
            new ol.style.Style({
                image: new ol.style.Icon({
                    img: arrowCanvas,
                    imgSize: [64, 128],
                    anchor: [0.5, 0.5],
                    scale: 0.68,
                    rotateWithView: false
                }),
                zIndex: 101
            }),
            new ol.style.Style({
                image: new ol.style.Circle({
                    radius: 5.5,
                    fill: new ol.style.Fill({ color: "#ef4444" }),
                    stroke: new ol.style.Stroke({ color: "#ffffff", width: 2 })
                }),
                zIndex: 102
            })
        ]);
        vectorSource.addFeature(window._hudOlDroneFeature);

        var vectorLayer = new ol.layer.Vector({ source: vectorSource, zIndex: 100 });
        window._hudOlMap = new ol.Map({
            target: olBox,
            layers: [baseLayer, airspaceLayer, labelLayer, vectorLayer],
            view: new ol.View({
                center: ol.proj.fromLonLat([126.91941, 37.46083]),
                zoom: 17,
                minZoom: 6,
                maxZoom: 19
            }),
            controls: ol.control.defaults.defaults({ zoom: false, rotate: false, attribution: false })
        });
        return window._hudOlMap;
    };

    function calcOlZoomFromCameraHeight(camHeightMeters) {
        var h = Math.max(40, Math.min(25000, Number(camHeightMeters) || 250));
        var zoom = 18.0 - Math.log2(h / 150.0);
        return Math.max(12.0, Math.min(19.0, Math.round(zoom * 10) / 10));
    }

    window.syncOl2dMapWithDrone = function () {
        if (window.hudViewMode !== "2D" || window.isGcsHudCollapsed) return;
        var olBox = document.getElementById("gcs_hud_ol_2d_box");
        if (!olBox || olBox.clientWidth === 0 || olBox.clientHeight === 0) return;

        if (!window._hudOlMap) window.createHudOpenLayersMap();
        if (!window._hudOlMap || !window._hudOlDroneFeature) return;

        var view = window._hudOlMap.getView();
        var isDroneMoving = false;
        var targetLon = null, targetLat = null, droneHeading = 0, cameraHeading = 0, camHeight = 250;

        if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
            var camera = ws3d.viewer.camera;
            camHeight = camera.positionCartographic ? camera.positionCartographic.height : 250;
            cameraHeading = (typeof camera.heading === "number" && !isNaN(camera.heading)) ? camera.heading : 0;
        }

        if (window._gcsManualPoseRef && window._gcsManualPoseRef.active) {
            isDroneMoving = true;
            targetLon = window._gcsManualPoseRef.lon;
            targetLat = window._gcsManualPoseRef.lat;
            droneHeading = window._gcsManualPoseRef.heading || 0;
        } else if (typeof ws3d !== "undefined" && ws3d && ws3d.viewer && window.gcsSimulatedDroneEntity && ws3d.viewer.clock?.shouldAnimate) {
            var curTime = ws3d.viewer.clock.currentTime;
            var pos = window.gcsSimulatedDroneEntity.position?.getValue(curTime);
            if (Cesium.defined(pos)) {
                isDroneMoving = true;
                var c = Cesium.Cartographic.fromCartesian(pos);
                targetLon = Cesium.Math.toDegrees(c.longitude);
                targetLat = Cesium.Math.toDegrees(c.latitude);
                var ori = window.gcsSimulatedDroneEntity.orientation?.getValue(curTime);
                if (Cesium.defined(ori)) {
                    var rotMat = Cesium.Matrix3.fromQuaternion(ori, new Cesium.Matrix3());
                    var forwardVec = Cesium.Matrix3.getColumn(rotMat, 1, new Cesium.Cartesian3());
                    var invEnu = Cesium.Matrix4.inverse(Cesium.Transforms.eastNorthUpToFixedFrame(pos), new Cesium.Matrix4());
                    var localFwd = Cesium.Matrix4.multiplyByPointAsVector(invEnu, forwardVec, new Cesium.Cartesian3());
                    var calcHdg = Math.atan2(localFwd.x, localFwd.y);
                    droneHeading = (!isNaN(calcHdg) && isFinite(calcHdg)) ? calcHdg : cameraHeading;
                } else {
                    droneHeading = cameraHeading;
                }
            }
        }

        if (!isDroneMoving && typeof ws3d !== "undefined" && ws3d && ws3d.viewer) {
            var scene = ws3d.viewer.scene;
            var camera = ws3d.viewer.camera;
            var canvas = scene.canvas;
            var centerScreen = new Cesium.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2);
            var ray = camera.getPickRay(centerScreen);
            var centerPick = ray ? scene.globe.pick(ray, scene) : undefined;
            if (!Cesium.defined(centerPick)) centerPick = camera.pickEllipsoid(centerScreen, scene.globe.ellipsoid);

            if (Cesium.defined(centerPick)) {
                var camTarget = Cesium.Cartographic.fromCartesian(centerPick);
                targetLon = Cesium.Math.toDegrees(camTarget.longitude);
                targetLat = Cesium.Math.toDegrees(camTarget.latitude);
                droneHeading = cameraHeading;
            } else if (camera.positionCartographic) {
                targetLon = Cesium.Math.toDegrees(camera.positionCartographic.longitude);
                targetLat = Cesium.Math.toDegrees(camera.positionCartographic.latitude);
                droneHeading = cameraHeading;
            }
        }

        if (targetLon && targetLat && !isNaN(targetLon) && !isNaN(targetLat)) {
            fetchDynamicBuildingLabels(targetLon, targetLat);
            var coord3857 = ol.proj.fromLonLat([targetLon, targetLat]);
            window._hudOlDroneFeature.getGeometry().setCoordinates(coord3857);
            view.setCenter(coord3857);
            var mapRot = -cameraHeading;
            view.setRotation(mapRot);

            var styles = window._hudOlDroneFeature.getStyle();
            if (Array.isArray(styles) && styles[0] && styles[0].getImage()) {
                styles[0].getImage().setRotation(droneHeading + mapRot);
            }

            var targetZoom = calcOlZoomFromCameraHeight(camHeight);
            if (Math.abs((view.getZoom() || 17) - targetZoom) >= 0.15) view.setZoom(targetZoom);

            if (isDroneMoving && window._hudOlTrailFeature) {
                var trailCoords = window._hudOlTrailFeature.getGeometry().getCoordinates();
                var last = trailCoords[trailCoords.length - 1];
                if (!last || Math.hypot(last[0] - coord3857[0], last[1] - coord3857[1]) > 0.5) {
                    trailCoords.push(coord3857);
                    if (trailCoords.length > 500) trailCoords.shift();
                    window._hudOlTrailFeature.getGeometry().setCoordinates(trailCoords);
                }
            }
        }

        if (window._hudOlRouteFeature) {
            var wpList = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
            var routeCoords = wpList
                .filter(function (w) { return w && !isNaN(parseFloat(w.lon)) && !isNaN(parseFloat(w.lat)); })
                .map(function (w) { return ol.proj.fromLonLat([parseFloat(w.lon), parseFloat(w.lat)]); });
            window._hudOlRouteFeature.getGeometry().setCoordinates(routeCoords);
        }
    };

    // 3단 순환 토글: 2D -> SATELLITE -> FACILITY -> 2D
    window.toggleHudOl2dView = function () {
        var hudContainer = document.getElementById("gcs_internal_hud_container");
        var olBox = document.getElementById("gcs_hud_ol_2d_box");
        var satBox = document.getElementById("gcs_hud_2d_map_box");
        var facBox = document.getElementById("gcs_hud_three_facility_box");
        var toggleBtn = document.getElementById("btn-hud-ol2d-toggle");
        if (!hudContainer) return;

        if (window.isGcsHudCollapsed) window.isGcsHudCollapsed = false;

        // 순환 순서: FACILITY(시설뷰) -> 2D(2D맵) -> SATELLITE(위성뷰) -> FACILITY(시설뷰)
        if (window.hudViewMode === "FACILITY") {
            window.hudViewMode = "2D";
        } else if (window.hudViewMode === "2D") {
            window.hudViewMode = "SATELLITE";
        } else {
            window.hudViewMode = "FACILITY";
        }
        window.isHudOl2dMode = (window.hudViewMode === "2D");

        if (olBox) olBox.style.setProperty("display", "none", "important");
        if (satBox) satBox.style.setProperty("display", "none", "important");
        if (facBox) facBox.style.setProperty("display", "none", "important");

        if (window.hudViewMode === "FACILITY") {
            if (facBox) facBox.style.setProperty("display", "block", "important");
            if (toggleBtn) {
                toggleBtn.textContent = "📐 시설뷰";
                toggleBtn.style.background = "#7c3aed";
                toggleBtn.style.borderColor = "#a78bfa";
                toggleBtn.style.color = "#ffffff";
            }
        } else if (window.hudViewMode === "2D") {
            window.createHudOpenLayersMap();
            if (olBox) olBox.style.setProperty("display", "block", "important");
            if (toggleBtn) {
                toggleBtn.textContent = "🗺️ 2D맵";
                toggleBtn.style.background = "#0284c7";
                toggleBtn.style.borderColor = "#38bdf8";
                toggleBtn.style.color = "#ffffff";
            }
        } else {
            if (satBox) satBox.style.setProperty("display", "block", "important");
            if (toggleBtn) {
                toggleBtn.textContent = "🛰️ 위성뷰";
                toggleBtn.style.background = "#059669";
                toggleBtn.style.borderColor = "#34d399";
                toggleBtn.style.color = "#ffffff";
            }
        }

        if (typeof window.switchGcsMainWindowAndHud === "function") {
            window.switchGcsMainWindowAndHud(Boolean(window.isGcsLayoutSwapped));
        }

        setTimeout(function () {
            if (window.hudViewMode === "2D" && window._hudOlMap) {
                window._hudOlMap.updateSize();
                window.syncOl2dMapWithDrone();
            } else if (window.hudViewMode === "FACILITY") {
                window.syncThreeFacilityView();
            }
        }, 60);
    };

    window.getActiveHudViewElement = getActiveHudViewElement;

    setInterval(function () {
        if (typeof Cesium === "undefined" || typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) {
            return;
        }

        injectHudOlToggleBtn();

        if (window.hudViewMode === "2D") {
            window.syncOl2dMapWithDrone();
        } else if (window.hudViewMode === "FACILITY") {
            window.syncThreeFacilityView();
        }
    }, 100);
})();

// =========================================================================
// [3D 건물 강제 활성화 & 최우선 고속 로딩] VWorld 3D 건물 레이어 즉시 트리거
// =========================================================================
(function forceLoadVworld3dBuildings() {
    var appliedTilesets = new WeakSet();
    var cameraWiggled = false;

    function wakeUp3dBuildings() {
        if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
        var viewer = ws3d.viewer;
        var scene = viewer.scene;

        // 1) 대기 상태(requestRenderMode)로 인해 건물 타일 다운로드가 멈추는 현상 방지
        if (scene) {
            scene.requestRenderMode = false;
            scene.requestRender();
        }

        // 2) VWorld 맵 객체의 3D 건물(시설물/건물) 레이어 강제 ON
        if (ws3d.map && typeof ws3d.map.setLayerVisible === "function") {
            try {
                ws3d.map.setLayerVisible("facility", true);
                ws3d.map.setLayerVisible("building", true);
                ws3d.map.setLayerVisible("3d_building", true);
            } catch (e) { }
        }

        // 3) Cesium3DTileset 우선순위 극대화
        if (scene && scene.primitives) {
            for (var i = 0; i < scene.primitives.length; i++) {
                var prim = scene.primitives.get(i);
                if (prim && prim instanceof Cesium.Cesium3DTileset) {
                    prim.show = true;
                    if (!appliedTilesets.has(prim)) {
                        appliedTilesets.add(prim);
                        prim.skipLevelOfDetail = true;
                        prim.immediatelyLoadDesiredLevelOfDetail = true;
                        prim.loadSiblings = true;
                        prim.maximumScreenSpaceError = 8;
                        prim.dynamicScreenSpaceError = false;
                    }
                }
            }
        }

        // // 4) 카메라가 순간이동(setView)만 해서 VWorld 3D 타일 로더가 잠들어 있을 경우 0.5m 미세 이동으로 로더 깨우기
        // if (!cameraWiggled && viewer.camera && viewer.camera.positionCartographic) {
        //     var carto = viewer.camera.positionCartographic;
        //     if (carto && carto.height < 5000 && carto.height > 10) {
        //         cameraWiggled = true;
        //         viewer.camera.moveForward(0.5);
        //         setTimeout(function () {
        //             viewer.camera.moveBackward(0.5);
        //             scene.requestRender();
        //         }, 150);
        //     }
        // }
    }

    var count = 0;
    var timer = setInterval(function () {
        wakeUp3dBuildings();
        count++;
        if (count > 50) clearInterval(timer); // 10초간 집중 깨우기 후 종료
    }, 200);
})();



// map_3d.js 우클릭 메뉴 바인딩 부분 (건물 위 & 일반 지면 공통 적용)
var bindContextMenuItems = function (targetLon, targetLat, isBuilding) {
    var menuItems = ctxMenu.children;
    for (var i = 0; i < menuItems.length; i++) {
        let item = menuItems[i];
        item.style.cursor = "pointer";
        var text = item.textContent || "";

        if (text.indexOf("홈") !== -1) {
            item.onclick = function (e) {
                e.stopPropagation();
                window.triggerGcsCommand(targetLon, targetLat, "home");
                if (isBuilding) resetGcsSelectedFeatureColor();
                ctxMenu.style.display = "none";
                scene.requestRender();
            };
        } else if (text.indexOf("새포트") !== -1 || text.indexOf("포트") !== -1) {
            item.onclick = function (e) {
                e.stopPropagation();
                window.triggerGcsCommand(targetLon, targetLat, "newport");
                if (isBuilding) resetGcsSelectedFeatureColor();
                ctxMenu.style.display = "none";
                scene.requestRender();
            };
        } else if (text.indexOf("경유지") !== -1) {
            item.onclick = function (e) {
                e.stopPropagation();
                window.triggerGcsCommand(targetLon, targetLat, "waypoint");
                if (isBuilding) resetGcsSelectedFeatureColor();
                ctxMenu.style.display = "none";
                scene.requestRender();
            };
        } else if (text.indexOf("목적지") !== -1 || text.indexOf("Destination") !== -1) {
            item.onclick = function (e) {
                e.stopPropagation();
                window.triggerGcsCommand(targetLon, targetLat, "destination");
                if (isBuilding) resetGcsSelectedFeatureColor();
                ctxMenu.style.display = "none";
                scene.requestRender();
            };
        }
    }
};

// =========================================================================
// 카메라 시선방향 정밀 휠 줌(±2.5m) + 더블클릭 시 홈카드 복귀 버튼 직접 실행
// =========================================================================
window.initPortCameraBoundsAndZoomLimit = function () {
    if (typeof ws3d === "undefined" || !ws3d || !ws3d.viewer) return;
    const viewer = ws3d.viewer;
    const ctrl = viewer.scene.screenSpaceCameraController;
    const mapHost = document.getElementById("vmap") || viewer.scene.canvas;
    if (!mapHost) return;

    // 현재 활성화된 카드(홈카드 또는 라인카드) 조회 — 둘 다 없으면 null 반환
    const getActivePortCenter = () => {
        const lineSelect = document.getElementById("drone-line-select");
        const hasSavedOption = Boolean(lineSelect && lineSelect.options && lineSelect.options.length > 0 && lineSelect.value);
        const list = (window.GcsApp && window.GcsApp.state && window.GcsApp.state.waypointList) || window.waypointList || [];
        const homeNode = list.find(n => n && String(n.id).toLowerCase() === "home");

        // 저장된 포트(홈/라인)도 없고 현재 편집 중인 카드도 없으면 자유 탐색 모드
        if (!hasSavedOption && !homeNode) return null;
        if (!homeNode) return null;

        const baseLon = parseFloat(homeNode.lon);
        const baseLat = parseFloat(homeNode.lat);
        const baseH = parseFloat(homeNode.roofBase) || 0;
        if (isNaN(baseLon) || isNaN(baseLat)) return null;
        return { lon: baseLon, lat: baseLat, baseH: baseH };
    };

    if (mapHost.dataset.customPortZoomBound !== "true") {
        mapHost.dataset.customPortZoomBound = "true";

        // 1) 마우스 휠: 홈카드·라인카드가 있을 때만 반경 80m·고도 제한, 없으면 자유 줌 허용
        mapHost.addEventListener("wheel", function (e) {
            const port = getActivePortCenter();
            if (!port) {
                ctrl.enableZoom = true;
                return; // 카드가 없으면 기본 VWorld 휠 줌 자유 허용
            }

            ctrl.enableZoom = false;
            e.preventDefault();
            e.stopImmediatePropagation();

            const moveMeters = (e.deltaY < 0) ? 2.5 : -2.5;
            const stepVec = Cesium.Cartesian3.multiplyByScalar(viewer.camera.directionWC, moveMeters, new Cesium.Cartesian3());
            const nextCamPos = Cesium.Cartesian3.add(viewer.camera.positionWC, stepVec, new Cesium.Cartesian3());

            const nextCarto = Cesium.Cartographic.fromCartesian(nextCamPos);
            const nextLon = Cesium.Math.toDegrees(nextCarto.longitude);
            const nextLat = Cesium.Math.toDegrees(nextCarto.latitude);

            const mPerDegLat = 111320.0;
            const mPerDegLon = 111320.0 * Math.cos(Cesium.Math.toRadians(port.lat));
            const horizDist = Math.hypot((nextLon - port.lon) * mPerDegLon, (nextLat - port.lat) * mPerDegLat);

            if (horizDist > 80.0 || nextCarto.height < port.baseH + 2.0 || nextCarto.height > port.baseH + 100.0) {
                return;
            }

            viewer.camera.setView({
                destination: nextCamPos,
                orientation: {
                    heading: viewer.camera.heading,
                    pitch: viewer.camera.pitch,
                    roll: viewer.camera.roll
                }
            });
            viewer.scene.requestRender();
        }, { passive: false, capture: true });

        // 2) 더블클릭: 홈카드·라인카드가 있을 때만 저장된 원본 축으로 복귀, 없으면 자유 탐색 유지
        const handleLockedDoubleClick = function (e) {
            const port = getActivePortCenter();
            if (!port) return;

            e.preventDefault();
            e.stopImmediatePropagation();

            if (viewer.camera && viewer.camera._currentFlight) {
                viewer.camera.cancelFlight();
            }

            const snap = window._gcsImmutablePortCam;
            if (snap && !isNaN(snap.cam_lon) && !isNaN(snap.cam_lat) && !isNaN(snap.cam_alt)) {
                const finalPitch = (!isNaN(snap.cam_pitch_deg) && snap.cam_pitch_deg < 0)
                    ? snap.cam_pitch_deg
                    : -Math.abs(snap.camP || 26);
                const finalHdg = !isNaN(snap.cam_heading_deg) ? snap.cam_heading_deg : (snap.headingDeg || 0);

                const applyLockedView = () => {
                    if (viewer.camera._currentFlight) viewer.camera.cancelFlight();
                    viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
                    viewer.camera.setView({
                        destination: Cesium.Cartesian3.fromDegrees(snap.cam_lon, snap.cam_lat, snap.cam_alt),
                        orientation: {
                            heading: Cesium.Math.toRadians(finalHdg),
                            pitch: Cesium.Math.toRadians(finalPitch),
                            roll: 0.0
                        }
                    });
                    viewer.scene.requestRender();
                };

                applyLockedView();
                if (typeof window.restoreSavedPortCameraView === "function") window.restoreSavedPortCameraView(true);
                requestAnimationFrame(applyLockedView);
                setTimeout(applyLockedView, 80);
                setTimeout(applyLockedView, 200);
                return;
            }

            const lineSelect = document.getElementById("drone-line-select");
            if (lineSelect && lineSelect.value && typeof window.onSelectDroneLine === "function") {
                window.onSelectDroneLine(lineSelect.value);
            }
        };

        mapHost.addEventListener("dblclick", handleLockedDoubleClick, { capture: true });
        if (viewer.scene && viewer.scene.canvas) {
            viewer.scene.canvas.addEventListener("dblclick", handleLockedDoubleClick, { capture: true });
        }
    }

    if (viewer.cesiumWidget && viewer.cesiumWidget.screenSpaceEventHandler) {
        viewer.cesiumWidget.screenSpaceEventHandler.removeInputAction(Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
    }
};