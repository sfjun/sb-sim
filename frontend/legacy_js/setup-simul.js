// ==========================================================
// 🚁 로컬 three.min.js & GLTFLoader.js 순차 로더
// ==========================================================
// setup-simul.js 상단 중복 제거 버전
function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
        if (document.querySelector(`script[src="${src}"]`)) {
            resolve();
            return;
        }
        const script = document.createElement('script');
        script.src = src;
        script.onload = resolve;
        script.onerror = reject;
        document.head.appendChild(script);
    });
}

async function ensureThreeAndGltf() {
    if (typeof THREE === 'undefined') {
        await loadScriptOnce('/static/legacy_js/three.min.js');
    }
    if (!THREE.GLTFLoader) {
        await loadScriptOnce('/static/legacy_js/GLTFLoader.js');
    }
}

// ==========================================================
// 🧩 드론 부위별 이름 분류 및 연관 파라미터 매핑
// ==========================================================
const PART_CONFIG = {
    ALL: {
        title: '📦 전체 기체 핵심 파라미터',
        desc: '시동(ARMING), 비행 모드, 안전 설정 등 핵심 파라미터 목록입니다.',
        prefixes: ['ARMING_', 'COM_', 'FS_', 'SYS_']
    },
    MOTOR: {
        title: '⚙️ 모터 & 프로펠러 (PWM / ESC)',
        desc: '모터 출력, PWM 범위, 스핀 속도 및 추력 관련 파라미터입니다.',
        prefixes: ['MOT_', 'PWM_', 'MC_', 'SERVO']
    },
    BATTERY: {
        title: '🔋 배터리 & 전원 관리 (BATT)',
        desc: '배터리 셀 수, 저전압 경고, 전류 센서 보정 파라미터입니다.',
        prefixes: ['BATT_', 'BAT_']
    },
    GPS: {
        title: '📡 GPS & 나침반 (COMPASS / EKF)',
        desc: '위성 수신, 지자기 보정 및 위치 추정 파라미터입니다.',
        prefixes: ['GPS_', 'COMPASS_', 'EK2_', 'EK3_', 'EKF2_']
    },
    FC: {
        title: '🧠 비행제어기 & 센서 (INS / PID)',
        desc: '자이로/가속도계 보정 및 자세 제어(Roll/Pitch/Yaw) 게인입니다.',
        prefixes: ['INS_', 'SENS_', 'ATC_', 'MPC_']
    }
};

let simInitialized = false;
let simScene, simCamera, simRenderer, droneModel;
let isSpinning = true;
let currentSelectedPart = 'ALL';
let propPivots = [];

const PROP_SOURCE_NAMES = [
    'prop-61', 'prop-62', 'prop-63',
    'prop-64', 'prop-65', 'prop-66'
];


// ==========================================================
// 🗺️ 서창동 실사 정사영상 + DEM 지형 + 3D 건물 로더
// ==========================================================
async function loadSedong3DEnvironment(scene) {
    // 실제 파일이 저장된 정적 경로로 통일
    const BASE_URL = '/static/download/map/sedong';
    const MAP_JSON_URL = `${BASE_URL}/sedong_map_data2.json`;
    const ORTHO_IMG_URL = `${BASE_URL}/sedong_ortho2.jpg`;

    try {
        const res = await fetch(MAP_JSON_URL);
        if (!res.ok) throw new Error(`JSON 로드 실패 (${res.status})`);
        const mapData = await res.json();
        const { width, depth, cols, rows } = mapData.meta;
        console.log(`🗺️ 지형 데이터 로드 성공: ${width}m x ${depth}m (${cols}x${rows})`);

        // 1. DEM 지형 메쉬 생성 (최소 2x2 세그먼트 보장)
        const segX = Math.max(1, cols - 1);
        const segY = Math.max(1, rows - 1);
        const terrainGeo = new THREE.PlaneGeometry(width, depth, segX, segY);
        terrainGeo.rotateX(-Math.PI / 2);

        const posAttr = terrainGeo.attributes.position;
        if (mapData.dem && mapData.dem.length === posAttr.count) {
            for (let i = 0; i < posAttr.count; i++) {
                posAttr.setY(i, mapData.dem[i] || 0);
            }
            terrainGeo.computeVertexNormals();
        }

        // 2. 정사영상 텍스처 로드 (조명 영향 없는 MeshBasicMaterial 사용)
        const texLoader = new THREE.TextureLoader();
        const orthoTex = await new Promise((resolve) => {
            texLoader.load(
                ORTHO_IMG_URL,
                (tex) => {
                    console.log('✅ 정사영상 텍스처 로드 완료');
                    tex.anisotropy = 8;
                    resolve(tex);
                },
                undefined,
                (err) => {
                    console.error('❌ 정사영상 텍스처 로드 실패 (파일 위치 확인):', ORTHO_IMG_URL, err);
                    resolve(null);
                }
            );
        });

        const terrainMat = orthoTex
            ? new THREE.MeshBasicMaterial({ map: orthoTex })
            : new THREE.MeshBasicMaterial({ color: 0x1e293b, wireframe: true }); // 이미지 없을 시 와이어프레임 표시

        const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
        terrainMesh.name = 'Sedong_Terrain';
        scene.add(terrainMesh);

        // 3. 건물 3D 박스 생성
        const bldgGroup = new THREE.Group();
        bldgGroup.name = 'Sedong_Buildings';
        const bldgMat = new THREE.MeshStandardMaterial({
            color: 0xe2e8f0,
            roughness: 0.6,
            metalness: 0.1
        });

        (mapData.buildings || []).forEach((b) => {
            const shape = new THREE.Shape();
            b.points.forEach(([px, pz], idx) => {
                if (idx === 0) shape.moveTo(px, -pz);
                else shape.lineTo(px, -pz);
            });

            const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
                depth: b.height,
                bevelEnabled: false
            });
            extrudeGeo.rotateX(-Math.PI / 2);

            const mesh = new THREE.Mesh(extrudeGeo, bldgMat);
            mesh.position.y = b.baseY;
            bldgGroup.add(mesh);
        });
        scene.add(bldgGroup);

        // 4. 수치지형도 선형 데이터
        const lineMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.7 });
        (mapData.lines || []).forEach((pts) => {
            const vecs = pts.map(([x, y, z]) => new THREE.Vector3(x, y, z));
            const lineGeo = new THREE.BufferGeometry().setFromPoints(vecs);
            scene.add(new THREE.Line(lineGeo, lineMat));
        });

        const centerIdx = Math.floor(rows / 2) * cols + Math.floor(cols / 2);
        return (mapData.dem && mapData.dem[centerIdx]) ? mapData.dem[centerIdx] : 0;
    } catch (err) {
        console.warn('⚠️ 오프라인 지형 로드 실패, 기본 그리드로 대체:', err);
        const gridHelper = new THREE.GridHelper(30, 30, 0x38bdf8, 0x1e293b);
        scene.add(gridHelper);
        return 0;
    }
}
// ==========================================================
// 🚁 시뮬레이터 초기화 함수
// ==========================================================
// ==========================================================
// 🚁 시뮬레이터 초기화 함수 (전역 window 명시 등록)
// ==========================================================
window.initDroneSimulator = async function () {
    const container = document.getElementById('sv-sim-canvas-container');
    const statusEl = document.getElementById('sv-sim-status');
    if (!container) return;

    container.querySelectorAll('.sv-3d-part-label').forEach(el => el.remove());

    if (simInitialized) {
        // ensureCanvasOverlayUI();
        onSimWindowResize();
        svSelectDronePart(currentSelectedPart);
        return;
    }

    try {
        await ensureThreeAndGltf();
    } catch (e) {
        if (statusEl) statusEl.textContent = '❌ GLTFLoader.js 로드 실패 (legacy_js 경로 확인)';
        return;
    }

    const width = container.clientWidth || 350;
    const height = container.clientHeight || 450;

    simScene = new THREE.Scene();
    simScene.background = new THREE.Color(0x0f172a);

    simCamera = new THREE.PerspectiveCamera(45, width / height, 0.1, 5000);

    simRenderer = new THREE.WebGLRenderer({ antialias: true });
    simRenderer.setSize(width, height);
    simRenderer.setPixelRatio(window.devicePixelRatio);
    simRenderer.domElement.style.display = 'block';
    simRenderer.domElement.style.cursor = 'grab';

    container.innerHTML = '';
    container.appendChild(simRenderer.domElement);
    // ensureCanvasOverlayUI();

    simScene.add(new THREE.AmbientLight(0xffffff, 1.0));
    const dirLight = new THREE.DirectionalLight(0xffffff, 1.3);
    dirLight.position.set(5, 10, 7);
    simScene.add(dirLight);

    // const gridHelper = new THREE.GridHelper(6, 12, 0x38bdf8, 0x1e293b);
    const groundY = await loadSedong3DEnvironment(simScene);
    // simScene.asdd(gridHelper);

    setupMouseControlsAndRaycaster(simRenderer.domElement, simCamera, groundY);

    const GLB_PATH = '/static/assets/hexa-sb-logo.glb';
    if (statusEl) statusEl.textContent = '⏳ drone.glb 로딩 중...';

    const loader = new THREE.GLTFLoader();
    loader.load(
        GLB_PATH,
        (gltf) => {
            droneModel = gltf.scene;
            normalizeDroneScale(droneModel);
            droneModel.position.y += groundY;
            classifyAndTagDroneParts(droneModel);
            simScene.add(droneModel);

            svFetchAndRenderSimParams();

            if (statusEl) {
                statusEl.style.color = '#34d399';
                statusEl.textContent = `✅ 로드 완료 (감지된 프롭: ${propPivots.length}개)`;
            }
            svSelectDronePart('ALL');
        },
        undefined,
        (err) => {
            console.error('drone.glb 로드 실패:', err);
            if (statusEl) statusEl.textContent = `❌ ${GLB_PATH} 로드 실패`;
        }
    );

    function animate() {
        requestAnimationFrame(animate);

        if (isSpinning && propPivots.length > 0) {
            propPivots.forEach((pivot, idx) => {
                const dir = idx % 2 === 0 ? 1 : -1;
                pivot.rotation.y += 0.45 * dir;
            });
        }

        simRenderer.render(simScene, simCamera);
    }
    animate();

    window.addEventListener('resize', onSimWindowResize);
    simInitialized = true;
};


// // ==========================================================
// // 🖥️ 3D 캔버스 위 오른쪽 영역에 반투명 파라미터 오버레이(HUD) 생성
// // ==========================================================
// function ensureCanvasOverlayUI() {
//     const canvasContainer = document.getElementById('sv-sim-canvas-container');
//     if (!canvasContainer) return;

//     canvasContainer.style.position = 'relative';
//     if (canvasContainer.clientHeight < 300) {
//         canvasContainer.style.minHeight = '520px';
//     }

//     const oldQuickBar = document.getElementById('sv-sim-quick-bar');
//     if (oldQuickBar) oldQuickBar.remove();

//     if (document.getElementById('sv-sim-overlay-panel')) return;

//     const overlayPanel = document.createElement('div');
//     overlayPanel.id = 'sv-sim-overlay-panel';
//     overlayPanel.style.cssText = `
//         position: absolute;
//         top: 16px;
//         right: 16px;
//         bottom: 16px;
//         width: 440px;
//         max-width: 48%;
//         z-index: 999;
//         display: flex;
//         flex-direction: column;
//         background: rgba(15, 23, 42, 0.88);
//         backdrop-filter: blur(8px);
//         border: 1px solid #38bdf8;
//         border-radius: 10px;
//         padding: 14px;
//         box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6);
//         overflow: hidden;
//     `;
//     overlayPanel.innerHTML = `
//         <div id="sv-sim-part-tabs" style="display: flex; gap: 5px; flex-wrap: wrap; margin-bottom: 12px; padding-bottom: 10px; border-bottom: 1px solid rgba(56, 189, 248, 0.3);">
//             <button class="sv-btn" style="flex:1; padding:6px 6px; font-size:12px; cursor:pointer; white-space:nowrap;" onclick="svSelectDronePart('ALL')">전체</button>
//             <button class="sv-btn" style="flex:1; padding:6px 6px; font-size:12px; cursor:pointer; white-space:nowrap;" onclick="svSelectDronePart('MOTOR')">모터/프롭</button>
//             <button class="sv-btn" style="flex:1; padding:6px 6px; font-size:12px; cursor:pointer; white-space:nowrap;" onclick="svSelectDronePart('BATTERY')">배터리</button>
//             <button class="sv-btn" style="flex:1; padding:6px 6px; font-size:12px; cursor:pointer; white-space:nowrap;" onclick="svSelectDronePart('GPS')">GPS</button>
//             <button class="sv-btn" style="flex:1; padding:6px 6px; font-size:12px; cursor:pointer; white-space:nowrap;" onclick="svSelectDronePart('FC')">FC/자이로</button>
//         </div>

//         <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 10px; padding-bottom: 8px; border-bottom: 1px solid rgba(148, 163, 184, 0.25);">
//             <div>
//                 <h3 id="sv-part-title" style="margin: 0; color: #38bdf8; font-size: 1rem;">📦 전체 기체 핵심 파라미터</h3>
//                 <span id="sv-part-desc" style="color: #cbd5e1; font-size: 0.78rem;">드론 부위를 클릭하거나 상단 탭을 선택하세요.</span>
//             </div>
//             <button class="sv-btn" style="padding: 4px 8px; font-size: 12px; flex-shrink: 0; cursor:pointer;" onclick="svFetchAndRenderSimParams()">🔄 갱신</button>
//         </div>

//         <div id="sv-part-param-list" style="flex: 1; overflow-y: auto; padding-right: 4px;">
//             <div style="text-align: center; padding: 30px; color: #94a3b8; font-size: 0.85rem;">파라미터를 불러오는 중...</div>
//         </div>
//     `;
//     canvasContainer.appendChild(overlayPanel);

//     overlayPanel.addEventListener('mousedown', (e) => e.stopPropagation());
//     overlayPanel.addEventListener('wheel', (e) => e.stopPropagation());
// }

window.svFetchAndRenderSimParams = async function () {
    if (typeof svFetchParams === 'function') {
        await svFetchParams();
    }
    svSelectDronePart(currentSelectedPart || 'ALL');
};

// ==========================================================
// ⚙️ 프로펠러 자동 분리 로직
// ==========================================================
function classifyAndTagDroneParts(root) {
    propPivots = [];
    const sourceMeshes = [];

    root.traverse((child) => {
        if (child.isMesh && child.material) {
            child.material = child.material.clone();
            child.userData.origEmissive = child.material.emissive ? child.material.emissive.getHex() : 0x000000;
            child.userData.isClonedMat = true;
        }
        if (child.isMesh && PROP_SOURCE_NAMES.includes(child.name)) {
            sourceMeshes.push(child);
        }
    });

    if (sourceMeshes.length === 0) return;

    const wholeBox = new THREE.Box3().setFromObject(root);
    const droneCenter = new THREE.Vector3();
    wholeBox.getCenter(droneCenter);

    const baseMat = sourceMeshes[0].material;
    const buckets = Array.from({ length: 6 }, () => ({
        positions: [], normals: [], uvs: [], material: baseMat
    }));
    const staticBucket = {
        positions: [], normals: [], uvs: [], material: baseMat
    };

    const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3();
    const nA = new THREE.Vector3(), nB = new THREE.Vector3(), nC = new THREE.Vector3();
    const triCenter = new THREE.Vector3();

    root.updateMatrixWorld(true);

    sourceMeshes.forEach((mesh) => {
        const geo = mesh.geometry;
        const posAttr = geo.attributes.position;
        const normAttr = geo.attributes.normal;
        const uvAttr = geo.attributes.uv;
        const indexAttr = geo.index;
        const matWorld = mesh.matrixWorld;
        const normalMatrix = new THREE.Matrix3().getNormalMatrix(matWorld);

        const triCount = indexAttr ? indexAttr.count / 3 : posAttr.count / 3;

        for (let i = 0; i < triCount; i++) {
            const i0 = indexAttr ? indexAttr.getX(i * 3) : i * 3;
            const i1 = indexAttr ? indexAttr.getX(i * 3 + 1) : i * 3 + 1;
            const i2 = indexAttr ? indexAttr.getX(i * 3 + 2) : i * 3 + 2;

            vA.fromBufferAttribute(posAttr, i0).applyMatrix4(matWorld);
            vB.fromBufferAttribute(posAttr, i1).applyMatrix4(matWorld);
            vC.fromBufferAttribute(posAttr, i2).applyMatrix4(matWorld);

            triCenter.copy(vA).add(vB).add(vC).divideScalar(3);

            const dx = triCenter.x - droneCenter.x;
            const dz = triCenter.z - droneCenter.z;
            const distFromCenter = Math.hypot(dx, dz);

            const isUpperProp = (triCenter.y > droneCenter.y + 0.02) && (distFromCenter > 0.22);

            let targetBucket;
            if (isUpperProp) {
                let angle = Math.atan2(dz, dx);
                if (angle < 0) angle += Math.PI * 2;
                const sectorIdx = Math.floor((angle / (Math.PI * 2)) * 6) % 6;
                targetBucket = buckets[sectorIdx];
            } else {
                targetBucket = staticBucket;
            }

            targetBucket.positions.push(vA.x, vA.y, vA.z, vB.x, vB.y, vB.z, vC.x, vC.y, vC.z);

            if (normAttr) {
                nA.fromBufferAttribute(normAttr, i0).applyMatrix3(normalMatrix).normalize();
                nB.fromBufferAttribute(normAttr, i1).applyMatrix3(normalMatrix).normalize();
                nC.fromBufferAttribute(normAttr, i2).applyMatrix3(normalMatrix).normalize();
                targetBucket.normals.push(nA.x, nA.y, nA.z, nB.x, nB.y, nB.z, nC.x, nC.y, nC.z);
            }
            if (uvAttr) {
                targetBucket.uvs.push(
                    uvAttr.getX(i0), uvAttr.getY(i0),
                    uvAttr.getX(i1), uvAttr.getY(i1),
                    uvAttr.getX(i2), uvAttr.getY(i2)
                );
            }
        }

        mesh.visible = false;
    });

    if (staticBucket.positions.length > 0) {
        const staticGeo = new THREE.BufferGeometry();
        staticGeo.setAttribute('position', new THREE.Float32BufferAttribute(staticBucket.positions, 3));
        if (staticBucket.normals.length > 0) {
            staticGeo.setAttribute('normal', new THREE.Float32BufferAttribute(staticBucket.normals, 3));
        } else {
            staticGeo.computeVertexNormals();
        }
        const staticMesh = new THREE.Mesh(staticGeo, staticBucket.material);
        staticMesh.name = 'Hexa_Static_Parts';
        simScene.add(staticMesh);
    }

    buckets.forEach((bucket, idx) => {
        if (bucket.positions.length === 0) return;

        const propMat = new THREE.MeshStandardMaterial({
            color: 0xe2e8f0,
            emissive: 0x1e293b,
            metalness: 0.3,
            roughness: 0.35,
            side: THREE.DoubleSide
        });

        const newGeo = new THREE.BufferGeometry();
        newGeo.setAttribute('position', new THREE.Float32BufferAttribute(bucket.positions, 3));
        if (bucket.normals.length > 0) {
            newGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.normals, 3));
        } else {
            newGeo.computeVertexNormals();
        }

        newGeo.computeBoundingBox();
        const propCenter = new THREE.Vector3();
        newGeo.boundingBox.getCenter(propCenter);

        const propSize = new THREE.Vector3();
        newGeo.boundingBox.getSize(propSize);
        const bladeRadius = Math.max(propSize.x, propSize.z) * 0.45;

        newGeo.translate(-propCenter.x, -propCenter.y, -propCenter.z);

        const propMesh = new THREE.Mesh(newGeo, propMat);
        propMesh.name = `Hexa_Prop_${idx + 1}`;
        propMesh.userData.origEmissive = 0x1e293b;
        propMesh.userData.isClonedMat = true;

        const isCW = (idx % 2 === 0);
        const tipMarker = new THREE.Mesh(
            new THREE.SphereGeometry(0.018, 12, 12),
            new THREE.MeshBasicMaterial({ color: isCW ? 0x38bdf8 : 0xf97316 })
        );
        tipMarker.position.set(bladeRadius, 0.01, 0);
        propMesh.add(tipMarker);

        const pivot = new THREE.Group();
        pivot.position.copy(propCenter);
        pivot.add(propMesh);

        simScene.add(pivot);
        propPivots.push(pivot);
    });
}

function formatPartDisplayName(rawName) {
    if (!rawName) return '드론 본체';
    const lower = rawName.toLowerCase();

    const propMatch = rawName.match(/prop[-_]?(\d+)/i);
    if (propMatch) return `프로펠러 ${propMatch[1]}`;

    const motorMatch = rawName.match(/motor[-_]?(\d+)/i);
    if (motorMatch) return `모터 ${motorMatch[1]}`;

    const armMatch = rawName.match(/arm[-_]?(\d+)/i);
    if (armMatch) return `기체 암(Arm) ${armMatch[1]}`;

    if (lower.includes('bat') || lower.includes('pwr')) return `배터리 (${rawName})`;
    if (lower.includes('gps') || lower.includes('comp') || lower.includes('ant')) return `GPS / 나침반 (${rawName})`;
    if (lower.includes('fc') || lower.includes('squid')) return `센서 / 제어 모듈 (${rawName})`;
    if (lower.startsWith('object_')) return `기체 프레임 부품 (${rawName})`;

    return rawName;
}

function mapNameToCategory(rawName) {
    const lower = (rawName || '').toLowerCase();
    if (lower.includes('prop') || lower.includes('motor') || lower.includes('esc')) return 'MOTOR';
    if (lower.includes('bat') || lower.includes('pwr')) return 'BATTERY';
    if (lower.includes('gps') || lower.includes('comp') || lower.includes('ant')) return 'GPS';
    if (lower.includes('fc') || lower.includes('squid') || lower.includes('arm') || lower.includes('body')) return 'FC';
    return 'ALL';
}

let toastTimer = null;

function showPartToast(partName) {
    const container = document.getElementById('sv-sim-canvas-container');
    if (!container) return;

    let toastEl = document.getElementById('sv-sim-part-toast');
    if (!toastEl) {
        toastEl = document.createElement('div');
        toastEl.id = 'sv-sim-part-toast';
        toastEl.style.cssText = `
            position: absolute;
            top: 18px;
            left: 50%;
            transform: translateX(-50%) translateY(-8px);
            background: rgba(15, 23, 42, 0.92);
            color: #38bdf8;
            border: 1px solid #38bdf8;
            border-radius: 20px;
            padding: 6px 16px;
            font-size: 13px;
            font-weight: 700;
            pointer-events: none;
            z-index: 1000;
            box-shadow: 0 4px 14px rgba(0, 0, 0, 0.6);
            opacity: 0;
            transition: opacity 0.2s ease, transform 0.2s ease;
            white-space: nowrap;
        `;
        container.appendChild(toastEl);
    }

    toastEl.textContent = `🔍 ${partName}`;
    toastEl.style.opacity = '1';
    toastEl.style.transform = 'translateX(-50%) translateY(0)';

    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        toastEl.style.opacity = '0';
        toastEl.style.transform = 'translateX(-50%) translateY(-8px)';
    }, 1000);
}

function setMeshHoverHighlight(meshObj, isHighlighted) {
    if (!meshObj || !meshObj.isMesh || !meshObj.material) return;

    if (!meshObj.userData.isClonedMat) {
        meshObj.material = meshObj.material.clone();
        meshObj.userData.origEmissive = meshObj.material.emissive ? meshObj.material.emissive.getHex() : 0x000000;
        meshObj.userData.isClonedMat = true;
    }
    if (meshObj.material.emissive) {
        meshObj.material.emissive.setHex(isHighlighted ? 0x0284c7 : (meshObj.userData.origEmissive || 0x000000));
    }
}


let lastHoveredObj = null;
let selectedMeshObj = null; // 현재 클릭으로 선택된 메쉬 추적

// 메쉬 상태별 발광(Emissive) 제어: 'selected'(클릭 고정) > 'hover'(마우스 오버) > 'none'(원복)
function updateMeshHighlight(meshObj, state) {
    if (!meshObj || !meshObj.isMesh || !meshObj.material) return;

    if (!meshObj.userData.isClonedMat) {
        meshObj.material = meshObj.material.clone();
        meshObj.userData.origEmissive = meshObj.material.emissive ? meshObj.material.emissive.getHex() : 0x000000;
        meshObj.userData.isClonedMat = true;
    }

    if (!meshObj.material.emissive) return;

    if (state === 'selected') {
        meshObj.material.emissive.setHex(0x0ea5e9); // 클릭 선택 시 선명한 시안 블루 고정
    } else if (state === 'hover') {
        meshObj.material.emissive.setHex(0x0369a1); // 마우스 오버 시 은은한 블루
    } else {
        meshObj.material.emissive.setHex(meshObj.userData.origEmissive || 0x000000);
    }
}

// 부위 선택 시 선택된 메쉬만 하이라이트하고 우측 파라미터 필터링
window.svSelectDronePart = function(category, clickedMesh = null, clickedPartLabel = null) {
    currentSelectedPart = category;
    const cfg = PART_CONFIG[category] || PART_CONFIG.ALL;

    // 이전 선택 메쉬 하이라이트 해제 후 새 메쉬 하이라이트 적용
    if (selectedMeshObj && selectedMeshObj !== clickedMesh) {
        updateMeshHighlight(selectedMeshObj, 'none');
    }
    selectedMeshObj = clickedMesh;
    if (selectedMeshObj) {
        updateMeshHighlight(selectedMeshObj, 'selected');
    }

    const titleEl = document.getElementById('sv-part-title');
    const descEl = document.getElementById('sv-part-desc');
    if (titleEl) titleEl.textContent = clickedPartLabel ? `📍 ${clickedPartLabel}` : cfg.title;
    if (descEl) descEl.textContent = cfg.desc;

    renderPartParameters(cfg.prefixes);
};

function renderPartParameters(prefixes) {
    const listEl = document.getElementById('sv-part-param-list');
    if (!listEl) return;

    const allEntries = Object.entries(window.svParams || svParams || {});
    if (allEntries.length === 0) {
        listEl.innerHTML = '<div style="text-align:center; padding:30px; color:#94a3b8;">로드된 파라미터가 없습니다. 상단 [🔄 갱신]을 눌러주세요.</div>';
        return;
    }

    const filtered = allEntries.filter(([key]) =>
        prefixes.some(prefix => key.toUpperCase().startsWith(prefix))
    );

    if (filtered.length === 0) {
        listEl.innerHTML = `<div style="text-align:center; padding:30px; color:#94a3b8;">현재 기체 펌웨어에 해당 접두사(${prefixes.join(', ')}) 파라미터가 없습니다.</div>`;
        return;
    }

    const rowsHtml = filtered.map(([k, v]) => {
        return `
            <tr>
                <td style="font-family:Consolas, monospace; font-weight:700; color:#38bdf8;">${k}</td>
                <td>
                    <input type="number" step="any" id="sv-in-${k}" class="sv-param-input" value="${v}">
                </td>
                <td>
                    <button class="sv-btn sv-btn-save" onclick="svSaveParam('${k}')">적용</button>
                </td>
            </tr>
        `;
    }).join('');

    listEl.innerHTML = `
        <table class="sv-table" style="width:100%;">
            <thead>
                <tr>
                    <th style="width:45%;">Parameter ID</th>
                    <th style="width:35%;">Value</th>
                    <th style="width:20%;">Action</th>
                </tr>
            </thead>
            <tbody>
                ${rowsHtml}
            </tbody>
        </table>
    `;
}


// ▶️ 모터 회전 토글 버튼
// ==========================================================
window.svToggleMotorSpin = function () {
    isSpinning = !isSpinning;
    const btn = document.getElementById('sv-btn-spin-toggle');
    if (btn) {
        btn.textContent = isSpinning ? '⏹️ 모터 정지' : '▶️ 모터 회전';
        btn.style.background = isSpinning ? '#dc2626' : '#059669';
    }
};

// ==========================================================
// 🖱️ 마우스 회전/줌 + 호버 하이라이트/토스트 + 클릭 파라미터 연동
// ==========================================================
function setupMouseControlsAndRaycaster(domElement, camera, groundY = 0) {
    let isDragging = false;
    let isRotating = false;
    let moved = false;
    let prevX = 0, prevY = 0;

    let radius = 35.0; // 초기 시야 거리
    let theta = Math.PI / 4;
    let phi = Math.PI / 3;
    const target = new THREE.Vector3(0, groundY || 0, 0);

    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();

    function updateCamera() {
        phi = Math.max(0.08, Math.min(Math.PI / 2 - 0.03, phi));
        radius = Math.max(0.4, Math.min(450, radius));

        const offsetX = radius * Math.sin(phi) * Math.cos(theta);
        const offsetY = radius * Math.cos(phi);
        const offsetZ = radius * Math.sin(phi) * Math.sin(theta);

        camera.position.set(
            target.x + offsetX,
            target.y + offsetY,
            target.z + offsetZ
        );
        camera.lookAt(target);
    }

    updateCamera();

    function extractHitInfo(hits) {
        if (!hits || hits.length === 0) return null;
        const firstHit = hits[0];
        let targetObj = firstHit.object;
        if (!targetObj) return null;

        let rawName = targetObj.name;
        let curr = targetObj;
        while (!rawName && curr.parent) {
            curr = curr.parent;
            rawName = curr.name;
        }

        const propIdxMatch = rawName && rawName.match(/Hexa_Prop_(\d+)/i);
        if (propIdxMatch) {
            const idx = parseInt(propIdxMatch[1], 10) - 1;
            rawName = `prop-${idx + 1}`;
        }

        return {
            mesh: targetObj,
            point: firstHit.point,
            rawName: rawName || 'Unknown',
            displayName: formatPartDisplayName(rawName),
            category: mapNameToCategory(rawName)
        };
    }

    function raycastDrone(clientX, clientY) {
        if (!droneModel) return null;
        const rect = domElement.getBoundingClientRect();
        mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(mouse, camera);

        const targets = [...droneModel.children, ...propPivots];
        const hits = raycaster.intersectObjects(targets, true);
        return extractHitInfo(hits);
    }

    // 1. 마우스 누름: 좌클릭 = 맵 밀고 당기기(이동), 우클릭/휠클릭 = 시점 회전
    domElement.addEventListener('mousedown', (e) => {
        isDragging = true;
        moved = false;
        prevX = e.clientX;
        prevY = e.clientY;
        isRotating = (e.button === 2 || e.button === 1 || (e.button === 0 && e.ctrlKey));
        domElement.style.cursor = isRotating ? 'alias' : 'grabbing';
    });

    // 2. 마우스 호버: 드론 부위 강조
    domElement.addEventListener('mousemove', (e) => {
        if (isDragging) return;

        const hitInfo = raycastDrone(e.clientX, e.clientY);
        if (hitInfo) {
            domElement.style.cursor = 'pointer';
            if (lastHoveredObj !== hitInfo.mesh) {
                if (lastHoveredObj && lastHoveredObj !== selectedMeshObj) {
                    updateMeshHighlight(lastHoveredObj, 'none');
                }
                if (hitInfo.mesh !== selectedMeshObj) {
                    updateMeshHighlight(hitInfo.mesh, 'hover');
                }
                lastHoveredObj = hitInfo.mesh;
                showPartToast(hitInfo.displayName);
            }
        } else {
            domElement.style.cursor = 'grab';
            if (lastHoveredObj && lastHoveredObj !== selectedMeshObj) {
                updateMeshHighlight(lastHoveredObj, 'none');
            }
            lastHoveredObj = null;
        }
    });

    // 3. 마우스 드래그: 좌클릭(밀고 당기기) / 우클릭(회전)
    window.addEventListener('mousemove', (e) => {
        if (!isDragging) return;
        const dx = e.clientX - prevX;
        const dy = e.clientY - prevY;
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
        prevX = e.clientX;
        prevY = e.clientY;

        if (isRotating) {
            // 마우스를 왼쪽(dx < 0)으로 드래그 시 화면이 왼쪽(시계방향)으로 회전하도록 부호 변경
            theta += dx * 0.007;
            phi -= dy * 0.007;
        } else {
            // 화면에서 잡은 바닥 지점이 마우스를 그대로 따라오도록 밀고 당기기
            const panSpeed = radius * 0.0022;
            const forwardXZ = new THREE.Vector3(-Math.cos(theta), 0, -Math.sin(theta)).normalize();
            const rightXZ = new THREE.Vector3(Math.sin(theta), 0, -Math.cos(theta)).normalize();

            target.addScaledVector(rightXZ, -dx * panSpeed);
            target.addScaledVector(forwardXZ, dy * panSpeed);

            // 비행장 끝 모서리까지 제한 없이 이동 가능하도록 넓게 설정
            target.x = Math.max(-350, Math.min(350, target.x));
            target.z = Math.max(-350, Math.min(350, target.z));
        }
        updateCamera();
    });

    // 4. 마우스 뗌: 드래그 없이 단순 클릭한 경우만 드론 부위 선택
    window.addEventListener('mouseup', (e) => {
        if (isDragging && !moved && e.button === 0 && !e.ctrlKey && droneModel) {
            const hitInfo = raycastDrone(e.clientX, e.clientY);
            if (hitInfo) {
                svSelectDronePart(hitInfo.category, hitInfo.mesh, hitInfo.displayName);
            } else {
                svSelectDronePart('ALL', null);
            }
        }
        isDragging = false;
        isRotating = false;
        domElement.style.cursor = 'grab';
    });

    // 5. 마우스 더블클릭: 중앙 드론 위치로 복귀
    domElement.addEventListener('dblclick', () => {
        radius = 35.0;
        theta = Math.PI / 4;
        phi = Math.PI / 3;
        target.set(0, groundY || 0, 0);
        updateCamera();
    });

    // 6. 마우스 휠: 거리에 비례해 부드럽게 확대/축소
    domElement.addEventListener('wheel', (e) => {
        e.preventDefault();
        const zoomFactor = e.deltaY > 0 ? 1.12 : 0.89;
        radius *= zoomFactor;
        updateCamera();
    }, { passive: false });

    domElement.addEventListener('contextmenu', (e) => e.preventDefault());
}


function normalizeDroneScale(model) {
    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z);
    const scale = maxDim > 0 ? 1.5 / maxDim : 1;
    model.scale.set(scale, scale, scale);
    model.position.set(-center.x * scale, -box.min.y * scale + 0.15, -center.z * scale);
}

function onSimWindowResize() {
    const container = document.getElementById('sv-sim-canvas-container');
    if (!container || !simRenderer || !simCamera) return;
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;
    simCamera.aspect = width / height;
    simCamera.updateProjectionMatrix();
    simRenderer.setSize(width, height);
}
