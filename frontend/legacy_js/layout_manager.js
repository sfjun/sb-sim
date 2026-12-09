// =========================================================================
// layout_manager.js - 좌/중/우 패널 드래그 위치 이동 및 테두리 리사이즈 모듈
// =========================================================================

(function initDirectPanelResizeAndDrag() {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initDirectPanelResizeAndDrag);
        return;
    }

    const content = document.querySelector('.content');
    const leftPanel = document.querySelector('.panel.left');
    const centerPanel = document.querySelector('.panel.center');
    const rightPanel = document.querySelector('.panel.right');

    if (!content || !leftPanel || !centerPanel || !rightPanel) return;

    document.querySelectorAll('.gcs-custom-resizer, .panel-resizer, .gcs-panel-drag-handle').forEach(el => el.remove());

    const panels = [leftPanel, centerPanel, rightPanel];
    const EDGE_ZONE = 10;

    // CSS(style.css)에 정의된 gap과 우측 패널 초기 너비를 그대로 읽어옴
    const computedGap = parseFloat(getComputedStyle(content).gap) || 12;
    const gapTotal = computedGap * 2;
    const initialRightWidth = rightPanel.getBoundingClientRect().width || 430;
    
    // [기능 1] 패널 상단 드래그 위치 이동
    let draggedPanel = null;

    panels.forEach(panel => {
        const dragBar = document.createElement('div');
        dragBar.className = 'gcs-panel-drag-handle';
        dragBar.title = '드래그하여 패널 위치 변경';
        dragBar.innerHTML = '<span>⋮⋮</span><span style="font-size:10px; opacity:0.7;">위치 이동</span>';
        dragBar.style.cssText = `
            width: 100%;
            height: 22px;
            background: #1e293b;
            border: 1px solid #334155;
            border-radius: 4px;
            margin-bottom: 8px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 0 8px;
            box-sizing: border-box;
            cursor: grab;
            color: #94a3b8;
            font-size: 12px;
            font-weight: bold;
            user-select: none;
            flex-shrink: 0;
            position: relative;
            z-index: 100;
            transition: background 0.2s, color 0.2s;
        `;

        dragBar.addEventListener('mouseenter', () => {
            dragBar.style.background = '#334155';
            dragBar.style.color = '#38bdf8';
        });
        dragBar.addEventListener('mouseleave', () => {
            dragBar.style.background = '#1e293b';
            dragBar.style.color = '#94a3b8';
        });

        dragBar.addEventListener('mousedown', (e) => {
            e.stopPropagation();
            panel.setAttribute('draggable', 'true');
        });
        dragBar.addEventListener('mouseup', () => {
            panel.removeAttribute('draggable');
        });

        panel.addEventListener('dragstart', (e) => {
            draggedPanel = panel;
            panel.style.opacity = '0.45';
            e.dataTransfer.effectAllowed = 'move';
        });

        panel.addEventListener('dragend', () => {
            panel.style.opacity = '1';
            panel.removeAttribute('draggable');
            panels.forEach(p => p.style.outline = 'none');
            draggedPanel = null;
        });

        panel.addEventListener('dragover', (e) => {
            e.preventDefault();
            if (draggedPanel && draggedPanel !== panel) {
                panel.style.outline = '2px dashed #38bdf8';
            }
        });

        panel.addEventListener('dragleave', () => {
            panel.style.outline = 'none';
        });

        panel.addEventListener('drop', (e) => {
            e.preventDefault();
            panel.style.outline = 'none';
            if (!draggedPanel || draggedPanel === panel) return;

            const currentPanels = Array.from(content.querySelectorAll('.panel'));
            const idx1 = currentPanels.indexOf(draggedPanel);
            const idx2 = currentPanels.indexOf(panel);

            if (idx1 !== -1 && idx2 !== -1) {
                [currentPanels[idx1], currentPanels[idx2]] = [currentPanels[idx2], currentPanels[idx1]];
                currentPanels.forEach(p => content.appendChild(p));
                window.dispatchEvent(new Event('resize'));
            }
        });

        panel.insertBefore(dragBar, panel.firstChild);
    });

    // [기능 2] 패널 오른쪽 테두리 직접 드래그하여 크기 조절
    let resizingIndex = null;
    let startX = 0;
    let startW1 = 0;
    let startW2 = 0;

    content.addEventListener('mousemove', (e) => {
        if (resizingIndex !== null) return;

        const ordered = Array.from(content.querySelectorAll('.panel'));
        let hoveredEdge = false;

        ordered.forEach((p, idx) => {
            if (idx === 2) return;
            const rect = p.getBoundingClientRect();
            const isNearRightEdge = (e.clientX >= rect.right - EDGE_ZONE && e.clientX <= rect.right + 4 && e.clientY >= rect.top && e.clientY <= rect.bottom);

            if (isNearRightEdge) {
                p.style.setProperty('border-right', '2px solid #38bdf8', 'important');
                hoveredEdge = true;
            } else {
                p.style.removeProperty('border-right');
            }
        });

        document.body.style.cursor = hoveredEdge ? 'col-resize' : '';
    });

    content.addEventListener('mousedown', (e) => {
        const ordered = Array.from(content.querySelectorAll('.panel'));

        for (let idx = 0; idx < 2; idx++) {
            const p = ordered[idx];
            const rect = p.getBoundingClientRect();
            if (e.clientX >= rect.right - EDGE_ZONE && e.clientX <= rect.right + 4 && e.clientY >= rect.top && e.clientY <= rect.bottom) {
                e.preventDefault();
                e.stopPropagation();

                resizingIndex = idx;
                startX = e.clientX;
                startW1 = ordered[0].getBoundingClientRect().width;
                startW2 = ordered[1].getBoundingClientRect().width;

                document.body.style.cursor = 'col-resize';
                ordered.forEach(panel => panel.style.pointerEvents = 'none');
                break;
            }
        }
    }, { capture: true });

    window.addEventListener('mousemove', (e) => {
        if (resizingIndex === null) return;
        e.preventDefault();

        const ordered = Array.from(content.querySelectorAll('.panel'));
        const p1 = ordered[0];
        const p2 = ordered[1];
        const p3 = ordered[2];

        const dx = e.clientX - startX;
        const containerW = content.getBoundingClientRect().width;
        const dropThreshold = initialRightWidth * 0.5;

        if (resizingIndex === 0) {
            const newW1 = startW1 + dx;
            const isDropped = content.style.flexWrap === 'wrap';

            if (isDropped) {
                if (newW1 >= 200 && (containerW - newW1) >= 250) {
                    p1.style.setProperty('width', newW1 + 'px', 'important');
                    p2.style.setProperty('flex', '1 1 0%', 'important');
                    p2.style.setProperty('width', 'auto', 'important');
                }
            } else {
                const currentW3 = p3.getBoundingClientRect().width;
                const newW2 = containerW - newW1 - currentW3 - gapTotal;
                if (newW1 >= 200 && newW2 >= 220) {
                    p1.style.setProperty('width', newW1 + 'px', 'important');
                    p2.style.setProperty('flex', 'none', 'important');
                    p2.style.setProperty('width', newW2 + 'px', 'important');
                }
            }
        } else if (resizingIndex === 1) {
            const currentW1 = p1.getBoundingClientRect().width;
            const newW2 = startW2 + dx;
            const newW3 = containerW - currentW1 - newW2 - gapTotal;

            if (newW2 < 220) return;

            if (newW3 < dropThreshold) {
                document.body.style.setProperty('overflow-y', 'auto', 'important');
                document.body.style.setProperty('height', 'auto', 'important');

                content.style.setProperty('flex-wrap', 'wrap', 'important');
                content.style.setProperty('height', 'auto', 'important');
                content.style.setProperty('overflow-y', 'visible', 'important');

                p1.style.setProperty('height', 'calc(100vh - 80px)', 'important');
                p2.style.setProperty('flex', '1 1 0%', 'important');
                p2.style.setProperty('width', 'auto', 'important');
                p2.style.setProperty('height', 'calc(100vh - 80px)', 'important');

                p3.style.setProperty('flex', '0 0 100%', 'important');
                p3.style.setProperty('width', '100%', 'important');
                p3.style.setProperty('height', '600px', 'important');
            } else {
                document.body.style.setProperty('overflow', 'hidden', 'important');
                document.body.style.setProperty('height', '100vh', 'important');
                content.style.setProperty('flex-wrap', 'nowrap', 'important');
                content.style.setProperty('height', 'calc(100% - 40px)', 'important');
                content.style.setProperty('overflow', 'hidden', 'important');
                window.scrollTo(0, 0);
                document.documentElement.scrollTop = 0;
                document.body.scrollTop = 0;
                content.scrollTop = 0;
                p1.style.setProperty('height', '100%', 'important');
                p2.style.setProperty('flex', 'none', 'important');
                p2.style.setProperty('width', newW2 + 'px', 'important');
                p2.style.setProperty('height', '100%', 'important');
                p3.style.setProperty('flex', 'none', 'important');
                p3.style.setProperty('width', newW3 + 'px', 'important');
                p3.style.setProperty('height', '100%', 'important');
            }
        }
    }, { capture: true });

    window.addEventListener('mouseup', () => {
        if (resizingIndex === null) return;
        resizingIndex = null;
        document.body.style.cursor = '';
        Array.from(content.querySelectorAll('.panel')).forEach(p => {
            p.style.pointerEvents = '';
            p.style.removeProperty('border-right');
        });
        window.dispatchEvent(new Event('resize'));
    }, { capture: true });
})();