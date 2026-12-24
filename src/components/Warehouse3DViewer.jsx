import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import Swal from 'sweetalert2';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { escapeHtml, fuzzyMatchItem, getWarehouseList, parseTags } from '../utils.js';
import { updatePositions } from '../api.js';

const SHARED_MATERIALS = new Set();
function registerSharedMaterials() {
  Object.values(MATERIALS).forEach((material) => SHARED_MATERIALS.add(material));
}
// Dispose geometries/textures and non-shared materials. MATERIALS are reused
// across scene rebuilds, so they must survive disposeObject3D().
function disposeObject3D(root) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    const objectMaterials = Array.isArray(object.material) ? object.material : [object.material];
    objectMaterials.filter(Boolean).forEach((material) => {
      if (!SHARED_MATERIALS.has(material)) materials.add(material);
      Object.values(material).forEach((value) => {
        if (value && value.isTexture) textures.add(value);
      });
    });
  });
  textures.forEach((texture) => texture.dispose());
  materials.forEach((material) => material.dispose());
  geometries.forEach((geometry) => geometry.dispose());
}

// 生成地磚貼圖
const createTileFloorTexture = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 3;
    ctx.strokeRect(0, 0, 128, 128);
    ctx.strokeRect(128, 0, 128, 128);
    ctx.strokeRect(0, 128, 128, 128);
    ctx.strokeRect(128, 128, 128, 128);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(14, 12);
    return tex;
};

// 共用 3D 材質庫
const MATERIALS = {
    steelPost: new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.55, roughness: 0.42 }),
    plywood: new THREE.MeshStandardMaterial({ color: 0xcba675, metalness: 0.05, roughness: 0.8 }),
    cardboard: new THREE.MeshStandardMaterial({ color: 0xb88655, roughness: 0.85 }),
    cardboardLight: new THREE.MeshStandardMaterial({ color: 0xd4a373, roughness: 0.8 }),
    equipBlue: new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.45, metalness: 0.2 }),
    equipRed: new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45, metalness: 0.2 }),
    spoolFlange: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6, metalness: 0.2 }),
    cableWhite: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 }),
    cableBlack: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.55 }),
    cableYellow: new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.45 }),
    ghostMaterial: new THREE.MeshStandardMaterial({
        color: 0x64748b,
        transparent: true,
        opacity: 0.14,
        roughness: 0.5,
        depthWrite: false
    }),
    matchHighlightBox: new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.28,
        depthWrite: false
    }),
    selectedHighlightBox: new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.32,
        depthWrite: false
    }),
    hoverHighlightBox: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.16,
        depthWrite: false
    })
};

registerSharedMaterials();

// 根據庫存品項生成寫實 3D 物件 (線軸 Spool / 設備盒 / 瓦楞紙箱)
const createInventoryItem3DMesh = (item, index, totalInSlot, useGhost) => {
    const text = `${item.品名 || ''} ${item.分類 || ''}`;
    const isCableSpool = text.includes('線') || text.includes('捲') || text.includes('光纖') || text.includes('光纜') || text.includes('軸');
    const isLowStock = parseInt(item.數量 || 0) < parseInt(item.警戒值 || 0);
    const xOffset = totalInSlot === 1 ? 0 : (index - (totalInSlot - 1) / 2) * 0.27;

    if (isCableSpool) {
        const spoolGroup = new THREE.Group();
        const radius = 0.21;
        const height = 0.28;

        const flangeGeo = new THREE.CylinderGeometry(radius, radius, 0.022, 20);
        const flangeMat = useGhost ? MATERIALS.ghostMaterial : MATERIALS.spoolFlange;

        const bottomFlange = new THREE.Mesh(flangeGeo, flangeMat);
        bottomFlange.position.y = 0.011;
        bottomFlange.castShadow = !useGhost;
        spoolGroup.add(bottomFlange);

        const topFlange = new THREE.Mesh(flangeGeo, flangeMat);
        topFlange.position.y = height - 0.011;
        topFlange.castShadow = !useGhost;
        spoolGroup.add(topFlange);

        let wireMat = MATERIALS.cableWhite;
        if (text.includes('黑') || text.includes('光纖') || text.includes('光纜')) wireMat = MATERIALS.cableBlack;
        if (text.includes('黃')) wireMat = MATERIALS.cableYellow;
        if (isLowStock) wireMat = MATERIALS.equipRed;
        if (useGhost) wireMat = MATERIALS.ghostMaterial;

        const coreMesh = new THREE.Mesh(
            new THREE.CylinderGeometry(radius * 0.78, radius * 0.78, height - 0.04, 20),
            wireMat
        );
        coreMesh.position.y = height / 2;
        coreMesh.castShadow = !useGhost;
        spoolGroup.add(coreMesh);

        spoolGroup.position.set(xOffset, 0, 0.04);
        return spoolGroup;
    } else {
        const boxW = totalInSlot === 1 ? 0.56 : 0.26;
        const boxH = 0.30 + (index % 2) * 0.08;
        const boxD = 0.48;

        let boxMat = MATERIALS.cardboard;
        if (text.includes('交換器') || text.includes('Juniper') || text.includes('設備') || text.includes('主機')) boxMat = MATERIALS.cardboardLight;
        if (text.includes('電源') || text.includes('UPS') || text.includes('網通')) boxMat = MATERIALS.equipBlue;
        if (isLowStock) boxMat = MATERIALS.equipRed;
        if (useGhost) boxMat = MATERIALS.ghostMaterial;

        const boxMesh = new THREE.Mesh(new THREE.BoxGeometry(boxW, boxH, boxD), boxMat);
        boxMesh.position.set(xOffset, boxH / 2, 0);
        boxMesh.castShadow = !useGhost;
        boxMesh.receiveShadow = !useGhost;

        if (!useGhost) {
            const edges = new THREE.EdgesGeometry(boxMesh.geometry);
            const line = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0x475569, transparent: true, opacity: 0.35 }));
            boxMesh.add(line);
        }
        return boxMesh;
    }
};

// 位置是否沒有明確層格（例如「層架」「五層櫃」或空白）。
// 這類品項不自動分配到層架格位，統一放進「未定位物品箱」。
const isGenericPosition = (posStr) => {
    const pos = String(posStr || '').trim();
    if (!pos) return true;
    const hasLevel = /(?:第\s*\d+\s*層|[Ll]\s*\d+|^\d+\s*[-_])/.test(pos);
    const hasCol = pos.includes('左') || pos.includes('中') || pos.includes('右') || /\d+\s*[-_]\s*\d+/.test(pos);
    return !hasLevel && !hasCol;
};

// =========================================================================
// 3D 倉庫層架視覺化主元件 (整合 Google Sheets 真實庫存資料)
// =========================================================================
const Warehouse3DViewer = ({ inventory, search, setSearch, categoryFilter, onQuickNavigateToForm, rackLayouts, setRackLayouts, crateLayouts = {}, setCrateLayouts = () => {}, wallLayouts = {}, setWallLayouts = () => {}, onInventoryChanged = () => {} }) => {
    const mountRef = useRef(null);
    const labelsOverlayRef = useRef(null);

    const [selectedWarehouse, setSelectedWarehouse] = useState('');
    const [selectedSlot, setSelectedSlot] = useState(null);
    const [isDesignerOpen, setIsDesignerOpen] = useState(false);
    const [isAssignOpen, setIsAssignOpen] = useState(false);
    const [assignSelected, setAssignSelected] = useState(() => new Set());
    const [assignTarget, setAssignTarget] = useState({ location: '', level: 1, col: 0 });
    const [assignFilter, setAssignFilter] = useState('');
    const [assignSaving, setAssignSaving] = useState(false);
    // 未定位物品箱的位置與大小（由 App 管理，同步到雲端）
    const crateLayout = crateLayouts[selectedWarehouse] || { centerX: 7, centerZ: 8.9, scale: 0.72 };
    const updateCrateLayout = (prop, value) => {
        setCrateLayouts(prev => ({
            ...prev,
            [selectedWarehouse]: { ...crateLayout, [prop]: value }
        }));
    };
    // 隔間牆（依倉庫分開保存，同步到雲端布局）
    const partitionWalls = wallLayouts[selectedWarehouse] || [];
    const setPartitionWalls = (updater) => {
        setWallLayouts(prev => {
            const current = prev[selectedWarehouse] || [];
            const next = typeof updater === 'function' ? updater(current) : updater;
            return { ...prev, [selectedWarehouse]: next };
        });
    };
    const handleAddWall = () => {
        setPartitionWalls(prev => [...prev, {
            id: `wall-${Date.now()}`,
            name: `隔間牆 ${prev.length + 1}`,
            x: 4, z: 3, length: 4, height: 2.4, rotation: 0
        }]);
    };
    const updateWall = (id, prop, value) => {
        setPartitionWalls(prev => prev.map(w => w.id === id ? { ...w, [prop]: value } : w));
    };
    const handleDeleteWall = (id) => {
        setPartitionWalls(prev => prev.filter(w => w.id !== id));
    };
    const [isCameraLocked, setIsCameraLocked] = useState(false);

    // 取得所有倉庫清單：庫存倉庫為準，布局倉庫需有未刪除層架才顯示，
    // 避免試算表已改名/移除的舊倉庫被舊布局殘留成分頁。
    const warehouses = useMemo(() => getWarehouseList(inventory, rackLayouts), [inventory, rackLayouts]);

    // 目前倉庫是否只有布局、沒有任何庫存（可整座刪除）
    const selectedHasInventory = inventory.some(i => (i.倉庫 || '預設倉庫') === selectedWarehouse);
    const handleDeleteWarehouse = async () => {
        const res = await Swal.fire({
            title: `確定刪除「${escapeHtml(selectedWarehouse)}」？`,
            text: '此倉庫在試算表裡沒有任何庫存，刪除只會移除它的 3D 層架布局，不會動到試算表資料。',
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#e11d48',
            cancelButtonColor: '#64748b',
            confirmButtonText: '確定刪除倉庫',
            cancelButtonText: '取消'
        });
        if (!res.isConfirmed) return;
        setRackLayouts(prev => {
            const next = { ...prev };
            Object.keys(next).forEach(key => {
                if (key.split('__')[0] === selectedWarehouse) {
                    next[key] = { ...(next[key] || {}), deleted: true };
                }
            });
            return next;
        });
        setCrateLayouts(prev => { const next = { ...prev }; delete next[selectedWarehouse]; return next; });
        setSelectedSlot(null);
    };

    // 確保預設選中第一個倉庫 (或搜尋命中的倉庫)
    useEffect(() => {
        if (!selectedWarehouse || !warehouses.includes(selectedWarehouse)) {
            setSelectedWarehouse(warehouses[0]);
        }
    }, [warehouses, selectedWarehouse]);

    // 當使用者搜尋時，若目前倉庫無命中但其他倉庫有命中，自動切換過去
    useEffect(() => {
        if (!search.trim()) return;
        const currentHasMatch = inventory.some(item => {
            const wh = item.倉庫 || '預設倉庫';
            if (wh !== selectedWarehouse) return false;
            const slotCode = `${item.地點 || ''}-${item.位置 || ''}`;
            return fuzzyMatchItem(item, slotCode, search);
        });
        if (!currentHasMatch) {
            const matchItem = inventory.find(item => {
                const slotCode = `${item.地點 || ''}-${item.位置 || ''}`;
                return fuzzyMatchItem(item, slotCode, search);
            });
            if (matchItem) {
                setSelectedWarehouse(matchItem.倉庫 || '預設倉庫');
            }
        }
    }, [search, inventory, selectedWarehouse]);

    // 取得指定倉庫與地點的預設或自訂 3D 層架配置 (座標以左牆與後牆交界角落為 0,0 原點)
    const getRackConfig = useCallback((whName, locName, indexInWh) => {
        const key = `${whName}__${locName}`;
        if (rackLayouts[key]) {
            return { type: 'rack', widthScale: 1, depthScale: 1, ...rackLayouts[key] };
        }
        // 預設自動擺放模板 (0m 代表緊貼牆壁內側)
        const presets = [
            { x: 0, z: 3.2, rotation: 90, levels: 4, cols: 3 },   // 緊貼左牆
            { x: 3.2, z: 0, rotation: 0, levels: 4, cols: 3 },    // 緊貼後牆 (與第一座呈L型)
            { x: 5.5, z: 4.5, rotation: 90, levels: 4, cols: 2 }, // 中央走道中島
            { x: 8.5, z: 3.2, rotation: 90, levels: 4, cols: 3 }, // 右側區域
            { x: 3.2, z: 7.5, rotation: 0, levels: 3, cols: 3 }   // 前方區域
        ];
        if (indexInWh < presets.length) {
            return presets[indexInWh];
        }
        const extraIdx = indexInWh - presets.length;
        return {
            x: 1.5 + (extraIdx % 3) * 3.2,
            z: 2.0 + Math.floor(extraIdx / 3) * 2.5,
            rotation: 0,
            levels: 4,
            cols: 3
        };
    }, [rackLayouts]);

    const updateRackConfig = (whName, locName, indexInWh, prop, value) => {
        const key = `${whName}__${locName}`;
        const current = getRackConfig(whName, locName, indexInWh);
        setRackLayouts(prev => ({
            ...prev,
            [key]: { ...current, [prop]: value }
        }));
    };

    // 批次更新層架的多個屬性 (用於一鍵靠牆對齊)
    const updateRackMultiProps = (whName, locName, indexInWh, updates) => {
        const key = `${whName}__${locName}`;
        const current = getRackConfig(whName, locName, indexInWh);
        setRackLayouts(prev => ({
            ...prev,
            [key]: { ...current, ...updates }
        }));
    };

    // 新增層架功能
    const handleAddNewRack = async (furnitureType = 'rack') => {
        const { value: rackName } = await Swal.fire({
            title: furnitureType === 'drawer' ? '新增 3D 抽屜櫃' : '新增 3D 層架',
            input: 'text',
            inputLabel: `在「${selectedWarehouse}」中建立新層架（對應地點名稱）`,
            inputPlaceholder: furnitureType === 'drawer' ? '例如：五層櫃、工具抽屜櫃...' : '例如：D架、第2排層架、備品區...',
            showCancelButton: true,
            confirmButtonText: furnitureType === 'drawer' ? '建立抽屜櫃' : '建立層架',
            cancelButtonText: '取消',
            confirmButtonColor: '#f59e0b',
            inputValidator: (value) => {
                if (!value || !value.trim()) return '請輸入層架名稱！';
                const key = `${selectedWarehouse}__${value.trim()}`;
                if (rackLayouts[key] || currentRacks.some(r => r.location === value.trim())) {
                    return '此倉庫已存在相同名稱的層架！';
                }
            }
        });

        if (rackName && rackName.trim()) {
            const cleanName = rackName.trim();
            const key = `${selectedWarehouse}__${cleanName}`;
            const nextIdx = currentRacks.length;
            const defaultCfg = getRackConfig(selectedWarehouse, cleanName, nextIdx);
            setRackLayouts(prev => ({
                ...prev,
                [key]: { ...defaultCfg, type: furnitureType, levels: furnitureType === 'drawer' ? 5 : defaultCfg.levels, widthScale: 1, depthScale: 1 }
            }));
        }
    };

    // 重新命名層架 (支援預設層架如「一般層架區」與自訂層架，並自動映射對應庫存)
    const handleRenameRack = async (rack) => {
        const { value: newName } = await Swal.fire({
            title: '重新命名 3D 層架',
            input: 'text',
            inputLabel: `將「${escapeHtml(rack.location)}」重新命名為：`,
            inputValue: rack.location,
            showCancelButton: true,
            confirmButtonText: '確定修改',
            cancelButtonText: '取消',
            confirmButtonColor: '#f59e0b',
            inputValidator: (value) => {
                if (!value || !value.trim()) return '請輸入層架名稱！';
                const trimmed = value.trim();
                if (trimmed !== rack.location && currentRacks.some(r => r.location === trimmed)) {
                    return '此倉庫已存在相同名稱的層架！';
                }
            }
        });

        if (newName && newName.trim() && newName.trim() !== rack.location) {
            const trimmed = newName.trim();
            const oldKey = `${selectedWarehouse}__${escapeHtml(rack.location)}`;
            const newKey = `${selectedWarehouse}__${trimmed}`;
            const currentCfg = getRackConfig(selectedWarehouse, rack.location, rack.indexInWh);

            setRackLayouts(prev => {
                const next = { ...prev };
                // 只繼承原有層架座標與層數配置。地點完全以試算表為準，
                // 不記錄別名：試算表地點沒改的物品會留在舊名稱層架。
                const { aliases: _legacyAliases, ...cfgWithoutAliases } = currentCfg;
                next[newKey] = { ...cfgWithoutAliases, deleted: false };
                // 隱藏舊層架名稱
                next[oldKey] = { ...(next[oldKey] || {}), deleted: true };
                return next;
            });
        }
    };

    // 刪除層架 (支援刪除自訂層架與預設層架，若有庫存則跳出確認提示)
    const handleDeleteRack = async (rack) => {
        if (rack.items.length > 0) {
            const res = await Swal.fire({
                title: `確定隱藏「${escapeHtml(rack.location)}」？`,
                text: `此層架目前有 ${rack.items.length} 筆庫存紀錄。隱藏只會將此層架從 3D 畫面移除，不會刪除 Google Sheets 中的原始庫存資料。`,
                icon: 'warning',
                showCancelButton: true,
                confirmButtonColor: '#e11d48',
                cancelButtonColor: '#64748b',
                confirmButtonText: '確定移除層架',
                cancelButtonText: '取消'
            });
            if (!res.isConfirmed) return;
        }

        const key = `${selectedWarehouse}__${escapeHtml(rack.location)}`;
        setRackLayouts(prev => {
            const next = { ...prev };
            next[key] = { ...(next[key] || {}), deleted: true };
            return next;
        });
    };

    // 將目前倉庫的庫存資料依「地點 (層架)」與「位置 (層數/分區)」結構化
    const currentRacks = useMemo(() => {
        const whItems = inventory.filter(i => (i.倉庫 || '預設倉庫') === selectedWarehouse);
        const locMap = {};

        // 1. 先載入使用者自訂且未刪除的層架
        Object.keys(rackLayouts).forEach(key => {
            const [wh, loc] = key.split('__');
            const cfg = rackLayouts[key];
            if (wh === selectedWarehouse && loc && !cfg?.deleted) {
                if (!locMap[loc]) locMap[loc] = [];
            }
        });

        // 2. 載入真實庫存資料中的地點，地點完全以試算表為準；
        //    地點空白的品項不進任何層架，集中在未定位物品箱。
        whItems.forEach(item => {
            const loc = (item.地點 || '').trim();
            if (!loc) return;
            if (rackLayouts[`${selectedWarehouse}__${loc}`]?.deleted) return;
            if (!locMap[loc]) locMap[loc] = [];
            locMap[loc].push(item);
        });

        const locNames = Object.keys(locMap);
        if (locNames.length === 0 && !rackLayouts[`${selectedWarehouse}__預設A架`]?.deleted) {
            locMap['預設A架'] = [];
        }

        return Object.entries(locMap).map(([locName, items], idx) => {
            const cfg = getRackConfig(selectedWarehouse, locName, idx);
            const totalSlots = cfg.levels * cfg.cols;

            // 提取該地點內所有不重複的「位置」名稱，並精準映射到 (level 層數, col 左右分區) 格位
            const distinctPositions = [...new Set(items.map(i => i.位置 || '第1層'))].sort();
            const posToCoord = {};
            distinctPositions.forEach((posStr, pIdx) => {
                // 1. 優先解析「第X層」或「L3」或「3-1」等明確層數標記
                const levelMatch = posStr.match(/(?:第\s*(\d+)\s*層|[Ll]\s*(\d+)|^(\d+)\s*[-_])/);
                let lv = levelMatch ? parseInt(levelMatch[1] || levelMatch[2] || levelMatch[3]) : null;
                if (lv !== null) lv = Math.min(cfg.levels, Math.max(1, lv));

                // 2. 解析水平分區「左 / 中 / 右」或「-2」
                const colNumMatch = posStr.match(/\d+\s*[-_]\s*(\d+)/);
                let c = null;
                if (posStr.includes('左')) c = 0;
                else if (posStr.includes('中')) c = Math.floor(cfg.cols / 2);
                else if (posStr.includes('右')) c = cfg.cols - 1;
                else if (colNumMatch) c = Math.min(cfg.cols - 1, Math.max(0, parseInt(colNumMatch[1]) - 1));

                if (lv !== null || c !== null) {
                    posToCoord[posStr] = {
                        level: lv !== null ? lv : 1,
                        col: c !== null ? c : (pIdx % cfg.cols)
                    };
                } else {
                    // 通用位置（例如「層架」「五層櫃」）沒有明確格位，
                    // 後續依品項順序分散到所有格位，避免全部擠在左下角。
                    posToCoord[posStr] = { generic: true };
                }
            });

            // 建立格位映射表 slots[`${lv}_${col}`]
            const slots = {};
            items.forEach(item => {
                const posStr = item.位置 || '';
                // 位置未明確的品項不放上層架，改進未定位物品箱，避免誤判實際格位。
                if (isGenericPosition(posStr)) return;
                const coord = posToCoord[posStr] || { level: 1, col: 0 };
                const slotKey = `${coord.level}_${coord.col}`;
                if (!slots[slotKey]) {
                    slots[slotKey] = {
                        level: coord.level,
                        col: coord.col,
                        positionLabel: posStr,
                        items: []
                    };
                }
                const slotCode = `${locName}-${posStr}`;
                const tags = parseTags(item.分類);
                const isSearchMatch = (search.trim() !== '' || categoryFilter !== '') &&
                                      (search.trim() === '' || fuzzyMatchItem(item, slotCode, search)) &&
                                      (!categoryFilter || tags.includes(categoryFilter));

                slots[slotKey].items.push({
                    ...item,
                    isMatch: isSearchMatch
                });
            });

            return {
                id: `${selectedWarehouse}__${locName}`,
                indexInWh: idx,
                warehouse: selectedWarehouse,
                location: locName,
                ...cfg,
                items,
                slots
            };
        });
    }, [inventory, selectedWarehouse, getRackConfig, rackLayouts, search, categoryFilter]);

    // 地點空白或位置未明確的品項（統一收進未定位物品箱）。
    // 直接從庫存取，不經層架，避免地點空白的品項被漏掉。
    const unlocatedItems = useMemo(() => {
        return inventory
            .filter(item => (item.倉庫 || '預設倉庫') === selectedWarehouse)
            .filter(item => !(item.地點 || '').trim() || isGenericPosition(item.位置))
            .map(item => {
                const tags = parseTags(item.分類);
                const isMatch = (search.trim() !== '' || categoryFilter !== '') &&
                    (search.trim() === '' || fuzzyMatchItem(item, `${item.地點 || ''}-${item.位置 || ''}`, search)) &&
                    (!categoryFilter || tags.includes(categoryFilter));
                return { ...item, rackLocation: (item.地點 || '').trim() || '未指定地點', isMatch };
            });
    }, [inventory, selectedWarehouse, search, categoryFilter]);

    const openUnlocatedBox = () => {
        setSelectedSlot({
            rackId: 'unlocated-box',
            warehouse: selectedWarehouse,
            location: '未定位物品箱',
            positionLabel: '位置未明確',
            level: 0,
            col: 0,
            items: unlocatedItems,
            isMatched: unlocatedItems.some(i => i.isMatch),
            isSelected: true
        });
        setIsDesignerOpen(false);
    };

    // === 位置明確化：把未定位品項批次分配到實際格位 ===
    const assignKeyOf = (item) => [item.品名, item.倉庫 || selectedWarehouse, item.地點 || item.rackLocation || '', item.位置 || '', item.序號 || ''].join('|');
    const assignTargetRack = currentRacks.find(r => r.location === assignTarget.location) || currentRacks[0];
    const assignPositionLabel = () => {
        const cols = assignTargetRack?.cols || 3;
        const colLabel = cols === 3 ? ['左', '中', '右'][assignTarget.col] : String(assignTarget.col + 1);
        return `第${assignTarget.level}層-${colLabel}`;
    };
    const runAssign = async (items) => {
        if (!items.length || !assignTargetRack) return;
        setAssignSaving(true);
        try {
            const payload = items.map(item => ({
                name: item.品名,
                warehouse: item.倉庫 || selectedWarehouse,
                location: item.地點 || item.rackLocation || '',
                position: item.位置 || '',
                serial: item.序號 || '',
                newLocation: assignTargetRack.location,
                newPosition: assignPositionLabel()
            }));
            const json = await updatePositions(payload);
            setAssignSelected(new Set());
            await onInventoryChanged();
            Swal.fire({ icon: 'success', title: `已分配 ${json.updated} 項`, text: `${assignTargetRack.location} · ${assignPositionLabel()}${json.missing?.length ? `（${json.missing.length} 項找不到，已略過）` : ''}`, timer: 1800, showConfirmButton: false });
        } catch (e) {
            Swal.fire({ icon: 'error', title: '分配失敗', text: e.message || '請確認 Apps Script 已重新部署' });
        } finally {
            setAssignSaving(false);
        }
    };

    // 統計目前倉庫的 KPI 與搜尋命中數
    const stats = useMemo(() => {
        let totalSlots = 0;
        let totalQty = 0;
        let matchedSlots = 0;
        let matchedItems = 0;

        currentRacks.forEach(rack => {
            totalSlots += rack.levels * rack.cols;
            rack.items.forEach(i => totalQty += parseInt(i.數量 || 0));
            Object.values(rack.slots).forEach(slot => {
                const hits = slot.items.filter(i => i.isMatch);
                if (hits.length > 0) {
                    matchedSlots++;
                    matchedItems += hits.length;
                }
            });
        });

        const unlocatedMatched = unlocatedItems.filter(i => i.isMatch).length;
        if (unlocatedMatched > 0) {
            matchedSlots += 1;
            matchedItems += unlocatedMatched;
        }

        return {
            rackCount: currentRacks.length,
            totalSlots,
            totalQty,
            matchedSlots,
            matchedItems,
            unlocatedCount: unlocatedItems.length
        };
    }, [currentRacks, unlocatedItems]);

    // Three.js 場景狀態 Refs
    const threeRef = useRef({
        scene: null,
        camera: null,
        renderer: null,
        controls: null,
        warehouseGroup: null,
        interactiveMeshes: [],
        projectedLabels: [],
        cameraAnim: {
            active: false,
            startPos: new THREE.Vector3(),
            endPos: new THREE.Vector3(),
            startTarget: new THREE.Vector3(),
            endTarget: new THREE.Vector3(),
            progress: 0
        }
    });

    // 同步視角上鎖狀態至 OrbitControls
    useEffect(() => {
        const { controls, cameraAnim } = threeRef.current;
        if (controls) {
            controls.enabled = !isCameraLocked;
            if (isCameraLocked) {
                cameraAnim.active = false;
            }
        }
    }, [isCameraLocked]);

    // 鏡頭視角切換
    const setCameraPreset = (preset) => {
        if (isCameraLocked) {
            Swal.fire({ icon: 'info', title: '視角已鎖定', text: '請先點擊左下角「解鎖視角」再切換角度', timer: 1500, showConfirmButton: false });
            return;
        }
        const { camera, controls, cameraAnim } = threeRef.current;
        if (!camera || !controls) return;

        cameraAnim.startPos.copy(camera.position);
        cameraAnim.startTarget.copy(controls.target);
        cameraAnim.progress = 0;
        cameraAnim.active = true;

        if (preset === 'top') {
            cameraAnim.endPos.set(0, 14.5, 0.5);
            cameraAnim.endTarget.set(0, 0, 0);
        } else if (preset === 'designer') {
            cameraAnim.endPos.set(10.5, 10.5, 12.5);
            cameraAnim.endTarget.set(0, 0, 0);
        } else if (preset === 'aisle') {
            cameraAnim.endPos.set(0, 1.85, 5.4);
            cameraAnim.endTarget.set(-0.5, 1.4, -1.5);
        } else {
            cameraAnim.endPos.set(8.5, 7.2, 9.5);
            cameraAnim.endTarget.set(0, 1.4, 0);
        }
    };

    const flyToRack = (rack) => {
        if (isCameraLocked) {
            Swal.fire({ icon: 'info', title: '視角已鎖定', text: '請先點擊左下角「解鎖視角」再移動鏡頭', timer: 1500, showConfirmButton: false });
            return;
        }
        const { camera, controls, cameraAnim } = threeRef.current;
        if (!camera || !controls || !rack) return;

        // 計算層架在 3D 世界中的實際中心點
        const roomW = 14, roomD = 12, wallThickness = 0.12;
        const slotW = 0.95 * (rack.widthScale || 1), rackDepth = 0.72 * (rack.depthScale || 1);
        const rackWidth = rack.cols * slotW;
        const isRotated90 = (rack.rotation % 180) !== 0;
        const spanX = isRotated90 ? rackDepth : rackWidth;
        const spanZ = isRotated90 ? rackWidth : rackDepth;

        const centerX = (-roomW / 2 + wallThickness / 2) + (rack.x || 0) + spanX / 2;
        const centerZ = (-roomD / 2 + wallThickness / 2) + (rack.z || 0) + spanZ / 2;

        const rad = THREE.MathUtils.degToRad(rack.rotation || 0);
        const frontOffset = new THREE.Vector3(0, 1.2, 4.2).applyAxisAngle(new THREE.Vector3(0, 1, 0), rad);

        cameraAnim.startPos.copy(camera.position);
        cameraAnim.startTarget.copy(controls.target);
        cameraAnim.endTarget.set(centerX, 1.3, centerZ);
        cameraAnim.endPos.set(centerX + frontOffset.x, 2.8, centerZ + frontOffset.z);
        cameraAnim.progress = 0;
        cameraAnim.active = true;
    };

    // 1. 初始化 Three.js 基礎環境 (只執行一次)
    useEffect(() => {
        const container = mountRef.current;
        if (!container) return;

        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x0b1120);
        scene.fog = new THREE.FogExp2(0x0b1120, 0.022);

        const camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 120);
        camera.position.set(8.5, 7.2, 9.5);

        const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
        renderer.setSize(container.clientWidth, container.clientHeight);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        container.innerHTML = '';
        container.appendChild(renderer.domElement);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.06;
        controls.maxPolarAngle = Math.PI / 2 - 0.03;
        controls.minDistance = 2.5;
        controls.maxDistance = 28;
        controls.target.set(0, 1.4, 0);
        controls.addEventListener('start', () => {
            threeRef.current.cameraAnim.active = false;
        });

        // 倉庫日光燈照明系統
        const hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x334155, 0.85);
        hemiLight.position.set(0, 15, 0);
        scene.add(hemiLight);

        const dirLight = new THREE.DirectionalLight(0xffffff, 0.95);
        dirLight.position.set(8, 14, 7);
        dirLight.castShadow = true;
        dirLight.shadow.mapSize.width = 2048;
        dirLight.shadow.mapSize.height = 2048;
        dirLight.shadow.camera.near = 1;
        dirLight.shadow.camera.far = 35;
        const d = 11;
        dirLight.shadow.camera.left = -d;
        dirLight.shadow.camera.right = d;
        dirLight.shadow.camera.top = d;
        dirLight.shadow.camera.bottom = -d;
        dirLight.shadow.bias = -0.0005;
        scene.add(dirLight);

        const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.35);
        fillLight.position.set(-8, 6, -6);
        scene.add(fillLight);

        threeRef.current.scene = scene;
        threeRef.current.camera = camera;
        threeRef.current.renderer = renderer;
        threeRef.current.controls = controls;

        // Raycasting 懸停與點擊互動
        const raycaster = new THREE.Raycaster();
        const pointer = new THREE.Vector2();
        let hoveredMesh = null;
        let downX = 0, downY = 0;

        const updatePointer = (e) => {
            const rect = renderer.domElement.getBoundingClientRect();
            pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
            pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        };

        const onPointerDown = (e) => {
            downX = e.clientX;
            downY = e.clientY;
        };

        const onPointerMove = (e) => {
            updatePointer(e);
            raycaster.setFromCamera(pointer, camera);
            const intersects = raycaster.intersectObjects(threeRef.current.interactiveMeshes, false);

            if (hoveredMesh && hoveredMesh !== (intersects[0]?.object)) {
                const ud = hoveredMesh.userData;
                if (ud.isMatched) hoveredMesh.material = MATERIALS.matchHighlightBox;
                else if (ud.isSelected) hoveredMesh.material = MATERIALS.selectedHighlightBox;
                else hoveredMesh.material = new THREE.MeshBasicMaterial({ visible: false });
                hoveredMesh = null;
                renderer.domElement.style.cursor = controls.enabled ? 'grab' : 'default';
            }

            if (intersects.length > 0) {
                const hit = intersects[0].object;
                hoveredMesh = hit;
                if (!hit.userData.isMatched && !hit.userData.isSelected) {
                    hit.material = MATERIALS.hoverHighlightBox;
                }
                renderer.domElement.style.cursor = 'pointer';
            }
        };

        const onPointerUp = (e) => {
            const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
            if (dist < 6) {
                updatePointer(e);
                raycaster.setFromCamera(pointer, camera);
                const intersects = raycaster.intersectObjects(threeRef.current.interactiveMeshes, false);
                if (intersects.length > 0) {
                    const slotData = intersects[0].object.userData;
                    setSelectedSlot(slotData);
                    setIsDesignerOpen(false);
                }
            }
        };

        const domElem = renderer.domElement;
        domElem.addEventListener('pointerdown', onPointerDown);
        domElem.addEventListener('pointermove', onPointerMove);
        domElem.addEventListener('pointerup', onPointerUp);

        const onResize = () => {
            if (!container) return;
            camera.aspect = container.clientWidth / container.clientHeight;
            camera.updateProjectionMatrix();
            renderer.setSize(container.clientWidth, container.clientHeight);
        };
        window.addEventListener('resize', onResize);

        // 主動畫迴圈
        let animId;
        const animate = () => {
            animId = requestAnimationFrame(animate);
            const { cameraAnim } = threeRef.current;

            if (cameraAnim.active) {
                cameraAnim.progress += 0.045;
                const t = Math.min(1, cameraAnim.progress);
                const ease = 1 - Math.pow(1 - t, 3);
                camera.position.lerpVectors(cameraAnim.startPos, cameraAnim.endPos, ease);
                controls.target.lerpVectors(cameraAnim.startTarget, cameraAnim.endTarget, ease);
                if (t >= 1) cameraAnim.active = false;
            }

            controls.update();
            renderer.render(scene, camera);

            // 更新 3D 空間投影 HTML 氣泡標籤座標
            const width = domElem.clientWidth;
            const height = domElem.clientHeight;
            threeRef.current.projectedLabels.forEach(item => {
                const v = item.worldPos.clone().project(camera);
                if (v.z > 1) {
                    item.element.style.display = 'none';
                    return;
                }
                item.element.style.display = 'block';
                const x = (v.x * 0.5 + 0.5) * width;
                const y = (-(v.y * 0.5) + 0.5) * height;
                item.element.style.left = `${x}px`;
                item.element.style.top = `${y}px`;
            });
        };
        animate();

        return () => {
            cancelAnimationFrame(animId);
            domElem.removeEventListener('pointerdown', onPointerDown);
            domElem.removeEventListener('pointermove', onPointerMove);
            domElem.removeEventListener('pointerup', onPointerUp);
            window.removeEventListener('resize', onResize);
            renderer.dispose();
        };
    }, []);

    // 2. 當資料、搜尋關鍵字或層架擺放座標變動時，重建 3D 層架模型與懸浮標籤
    useEffect(() => {
        const { scene } = threeRef.current;
        const labelsOverlay = labelsOverlayRef.current;
        if (!scene || !labelsOverlay) return;

        if (threeRef.current.warehouseGroup) {
            scene.remove(threeRef.current.warehouseGroup);
        }

        const warehouseGroup = new THREE.Group();
        const interactiveMeshes = [];
        const projectedLabels = [];
        labelsOverlay.innerHTML = '';

        const roomW = 14;
        const roomD = 12;
        const wallThickness = 0.12;
        const hasSearch = search.trim() !== '' || categoryFilter !== '';

        // 瓷磚地板
        const floorMesh = new THREE.Mesh(
            new THREE.PlaneGeometry(roomW, roomD),
            new THREE.MeshStandardMaterial({ map: createTileFloorTexture(), roughness: 0.75, metalness: 0.05 })
        );
        floorMesh.rotation.x = -Math.PI / 2;
        floorMesh.receiveShadow = true;
        warehouseGroup.add(floorMesh);

        const borderLine = new THREE.LineSegments(
            new THREE.EdgesGeometry(new THREE.BoxGeometry(roomW, 0.05, roomD)),
            new THREE.LineBasicMaterial({ color: 0x475569 })
        );
        borderLine.position.y = 0.025;
        warehouseGroup.add(borderLine);

        // 半透明建築參考牆面、配電箱與波浪鐵捲門
        const wallHeight = 3.4;
        const wallMat = new THREE.MeshStandardMaterial({
            color: 0xe2e8f0, transparent: true, opacity: 0.22, roughness: 0.9, side: THREE.DoubleSide
        });

        const backWall = new THREE.Mesh(new THREE.BoxGeometry(roomW, wallHeight, wallThickness), wallMat);
        backWall.position.set(0, wallHeight / 2, -roomD / 2);
        warehouseGroup.add(backWall);

        const leftWall = new THREE.Mesh(new THREE.BoxGeometry(wallThickness, wallHeight, roomD), wallMat);
        leftWall.position.set(-roomW / 2, wallHeight / 2, 0);
        warehouseGroup.add(leftWall);

        // 在左牆、後牆與地板夾角加上發光原點標記 (0,0)，方便視覺參考
        const originMarker = new THREE.Mesh(
            new THREE.SphereGeometry(0.14, 16, 16),
            new THREE.MeshBasicMaterial({ color: 0xf59e0b })
        );
        const cornerX = -roomW / 2 + wallThickness / 2;
        const cornerZ = -roomD / 2 + wallThickness / 2;
        originMarker.position.set(cornerX, 0.08, cornerZ);
        warehouseGroup.add(originMarker);

        // 隔間牆：切割空間用，位置以左後牆角 (0,0) 為起點
        partitionWalls.forEach((wall) => {
            const length = Math.max(0.3, wall.length || 4);
            const height = Math.max(0.3, wall.height || 2.4);
            const isVertical = (wall.rotation || 0) === 90;
            const startX = cornerX + Math.max(0, wall.x || 0);
            const startZ = cornerZ + Math.max(0, wall.z || 0);
            const centerX = startX + (isVertical ? 0 : length / 2);
            const centerZ = startZ + (isVertical ? length / 2 : 0);
            const wallGroup = new THREE.Group();
            wallGroup.position.set(centerX, 0, centerZ);
            wallGroup.rotation.y = THREE.MathUtils.degToRad(wall.rotation || 0);

            const panel = new THREE.Mesh(
                new THREE.BoxGeometry(length, height, 0.08),
                new THREE.MeshStandardMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.55, roughness: 0.85, side: THREE.DoubleSide })
            );
            panel.position.y = height / 2;
            panel.castShadow = true;
            panel.receiveShadow = true;
            wallGroup.add(panel);

            const topEdge = new THREE.Mesh(
                new THREE.BoxGeometry(length + 0.04, 0.06, 0.14),
                new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.6, metalness: 0.3 })
            );
            topEdge.position.y = height + 0.03;
            wallGroup.add(topEdge);
            warehouseGroup.add(wallGroup);

            const wallBadgeEl = document.createElement('div');
            wallBadgeEl.className = 'label-3d pointer-events-none';
            const wallInner = document.createElement('div');
            wallInner.className = 'px-2 py-0.5 rounded-lg bg-slate-800/90 text-slate-200 border border-slate-600 shadow flex items-center gap-1.5';
            wallInner.innerHTML = `<i class="fa-solid fa-border-all text-slate-400 text-[10px]"></i><span class="text-[11px] font-bold whitespace-nowrap">${escapeHtml(wall.name || '隔間牆')}</span>`;
            wallBadgeEl.appendChild(wallInner);
            labelsOverlay.appendChild(wallBadgeEl);
            projectedLabels.push({ worldPos: new THREE.Vector3(centerX, height + 0.35, centerZ), element: wallBadgeEl });
        });

        // 建構該倉庫的每座角鋼層架 (自動將外框邊緣對齊牆角原點)
        currentRacks.forEach((rack) => {
            const slotW = 0.95 * (rack.widthScale || 1);
            const rackDepth = 0.72 * (rack.depthScale || 1);
            const isDrawer = rack.type === 'drawer';
            const levelHeight = 0.66;
            const baseOffset = 0.14;
            const rackWidth = rack.cols * slotW;
            const rackTotalHeight = baseOffset + rack.levels * levelHeight;

            // 依據旋轉角度計算層架在 X 軸與 Z 軸上的實際佔用寬度，確保 (0, 0) 永遠緊貼牆壁內側
            const isRotated90 = (rack.rotation % 180) !== 0;
            const spanX = isRotated90 ? rackDepth : rackWidth;
            const spanZ = isRotated90 ? rackWidth : rackDepth;
            const worldCenterX = cornerX + Math.max(0, rack.x || 0) + spanX / 2;
            const worldCenterZ = cornerZ + Math.max(0, rack.z || 0) + spanZ / 2;

            const rackGroup = new THREE.Group();
            rackGroup.position.set(worldCenterX, 0, worldCenterZ);
            rackGroup.rotation.y = THREE.MathUtils.degToRad(rack.rotation || 0);

            if (isDrawer) {
                const cabinetMat = hasSearch ? MATERIALS.ghostMaterial : new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6, metalness: 0.25 });
                const sideGeo = new THREE.BoxGeometry(0.05, rackTotalHeight, rackDepth);
                [-rackWidth / 2, rackWidth / 2].forEach(px => {
                    const side = new THREE.Mesh(sideGeo, cabinetMat);
                    side.position.set(px, rackTotalHeight / 2, 0);
                    side.castShadow = true;
                    rackGroup.add(side);
                });
                const topMesh = new THREE.Mesh(new THREE.BoxGeometry(rackWidth + 0.06, 0.05, rackDepth + 0.06), cabinetMat);
                topMesh.position.set(0, rackTotalHeight + 0.025, 0);
                topMesh.castShadow = true;
                rackGroup.add(topMesh);
                const backMesh = new THREE.Mesh(new THREE.BoxGeometry(rackWidth, rackTotalHeight, 0.04), cabinetMat);
                backMesh.position.set(0, rackTotalHeight / 2, -rackDepth / 2);
                rackGroup.add(backMesh);
            }

            // 四根灰色角鋼立柱（層架）
            const postGeo = new THREE.BoxGeometry(0.055, rackTotalHeight, 0.055);
            [
                [-rackWidth / 2, rackTotalHeight / 2, -rackDepth / 2],
                [rackWidth / 2, rackTotalHeight / 2, -rackDepth / 2],
                [-rackWidth / 2, rackTotalHeight / 2, rackDepth / 2],
                [rackWidth / 2, rackTotalHeight / 2, rackDepth / 2]
            ].forEach(([px, py, pz]) => {
                if (isDrawer) return;
                const post = new THREE.Mesh(postGeo, hasSearch ? MATERIALS.ghostMaterial : MATERIALS.steelPost);
                post.position.set(px, py, pz);
                post.castShadow = true;
                rackGroup.add(post);
            });

            // 貨架頂部懸浮標題牌 (顯示「地點」名稱，點擊可飛向該貨架)
            const rackHeaderWorldPos = new THREE.Vector3(0, rackTotalHeight + 0.35, 0);
            rackHeaderWorldPos.applyAxisAngle(new THREE.Vector3(0, 1, 0), rackGroup.rotation.y);
            rackHeaderWorldPos.add(rackGroup.position);

            const rackBadgeEl = document.createElement('div');
            rackBadgeEl.className = 'label-3d pointer-events-auto cursor-pointer';
            const badgeInner = document.createElement('div');
            badgeInner.className = 'px-2.5 py-1 rounded-lg bg-slate-900/90 hover:bg-amber-500 hover:text-slate-950 text-white border border-slate-600 shadow-lg flex items-center gap-1.5 transition group';
            badgeInner.innerHTML = `<i class="fa-solid ${isDrawer ? 'fa-box-archive' : 'fa-layer-group'} text-amber-400 group-hover:text-slate-950 text-[10px]"></i><span class="text-[11px] font-bold whitespace-nowrap">${escapeHtml(rack.location)}</span>`;
            badgeInner.onclick = () => flyToRack(rack);
            rackBadgeEl.appendChild(badgeInner);
            labelsOverlay.appendChild(rackBadgeEl);
            projectedLabels.push({ worldPos: rackHeaderWorldPos, element: rackBadgeEl });

            // 建構每一層木夾板與各分區儲位
            for (let lv = 1; lv <= rack.levels; lv++) {
                const shelfY = baseOffset + (lv - 1) * levelHeight;

                const boardMesh = new THREE.Mesh(
                    new THREE.BoxGeometry(rackWidth + 0.04, 0.035, rackDepth + 0.04),
                    hasSearch ? MATERIALS.ghostMaterial : MATERIALS.plywood
                );
                boardMesh.position.set(0, shelfY, 0);
                boardMesh.receiveShadow = true;
                boardMesh.castShadow = true;
                if (!isDrawer) rackGroup.add(boardMesh);

                for (let col = 0; col < rack.cols; col++) {
                    const colX = -rackWidth / 2 + (col + 0.5) * slotW;
                    const slotCenterY = shelfY + levelHeight / 2;
                    const slotKey = `${lv}_${col}`;
                    const slotRecord = rack.slots[slotKey];

                    const slotItems = slotRecord ? slotRecord.items : [];
                    const positionLabel = slotRecord ? slotRecord.positionLabel : `L${lv}-${col + 1}`;
                    const slotCode = `${escapeHtml(rack.location)} · ${positionLabel}`;

                    const matchedItems = hasSearch ? slotItems.filter(i => i.isMatch) : [];
                    const isMatched = matchedItems.length > 0;
                    const isSelected = selectedSlot &&
                        selectedSlot.rackId === rack.id &&
                        selectedSlot.level === lv &&
                        selectedSlot.col === col;

                    if (isDrawer) {
                        const frontMat = hasSearch && !isMatched ? MATERIALS.ghostMaterial
                            : new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.55, metalness: 0.2 });
                        const front = new THREE.Mesh(new THREE.BoxGeometry(slotW - 0.06, levelHeight - 0.08, 0.045), frontMat);
                        front.position.set(colX, slotCenterY, rackDepth / 2);
                        front.castShadow = true;
                        rackGroup.add(front);
                        const handle = new THREE.Mesh(
                            new THREE.BoxGeometry(Math.min(0.34, slotW * 0.45), 0.035, 0.035),
                            hasSearch && !isMatched ? MATERIALS.ghostMaterial : MATERIALS.steelPost
                        );
                        handle.position.set(colX, slotCenterY + levelHeight * 0.22, rackDepth / 2 + 0.045);
                        rackGroup.add(handle);
                    }

                    // 可點擊感應盒
                    const slotBoxGeo = new THREE.BoxGeometry(slotW - 0.04, levelHeight - 0.06, rackDepth - 0.04);
                    let slotBoxMat = new THREE.MeshBasicMaterial({ visible: false });
                    if (isMatched) slotBoxMat = MATERIALS.matchHighlightBox;
                    else if (isSelected) slotBoxMat = MATERIALS.selectedHighlightBox;

                    const slotHitMesh = new THREE.Mesh(slotBoxGeo, slotBoxMat);
                    slotHitMesh.position.set(colX, slotCenterY, 0);
                    slotHitMesh.userData = {
                        rackId: rack.id,
                        warehouse: rack.warehouse,
                        location: rack.location,
                        positionLabel,
                        level: lv,
                        col,
                        items: slotItems,
                        isMatched,
                        isSelected
                    };
                    rackGroup.add(slotHitMesh);
                    interactiveMeshes.push(slotHitMesh);

                    if (isMatched || isSelected) {
                        const edges = new THREE.EdgesGeometry(slotBoxGeo);
                        const line = new THREE.LineSegments(
                            edges,
                            new THREE.LineBasicMaterial({ color: isMatched ? 0xfbbf24 : 0x38bdf8, linewidth: 2 })
                        );
                        slotHitMesh.add(line);
                    }

                    // 渲染儲位內的 3D 紙箱 / 線軸 / 設備盒
                    if (slotItems.length > 0) {
                        const itemsGroup = new THREE.Group();
                        itemsGroup.position.set(colX, shelfY + 0.02, isDrawer ? rackDepth / 2 + 0.16 : 0);
                        if (isDrawer) itemsGroup.scale.setScalar(0.72);
                        const useGhost = hasSearch && !isMatched;

                        const renderedItems = slotItems.slice(0, 3);
                        renderedItems.forEach((item, idx) => {
                            itemsGroup.add(createInventoryItem3DMesh(item, idx, renderedItems.length, useGhost));
                        });
                        rackGroup.add(itemsGroup);
                    }

                    // 搜尋命中時，在該 3D 儲位上方投影簡易資訊氣泡卡
                    if (isMatched) {
                        const slotWorldPos = new THREE.Vector3(colX, shelfY + levelHeight * 0.72, 0);
                        slotWorldPos.applyAxisAngle(new THREE.Vector3(0, 1, 0), rackGroup.rotation.y);
                        slotWorldPos.add(rackGroup.position);

                        const primaryItem = matchedItems[0];
                        const extraCount = matchedItems.length > 1 ? ` +${matchedItems.length - 1}項` : '';

                        const matchBadge = document.createElement('div');
                        matchBadge.className = 'label-3d cursor-pointer z-20';
                        const card = document.createElement('div');
                        card.className = 'match-badge-glow bg-amber-400 hover:bg-amber-300 text-slate-950 border-2 border-slate-950 rounded-xl px-2.5 py-1.5 shadow-2xl max-w-[215px] transition transform hover:scale-105';
                        card.innerHTML = `
                            <div class="flex items-center justify-between gap-2 text-[10px] font-mono-code font-black border-b border-slate-950/20 pb-0.5 mb-0.5">
                                <span class="truncate">📍 ${escapeHtml(slotCode)}</span>
                                <span class="bg-slate-950 text-amber-400 px-1.5 rounded flex-shrink-0">x${escapeHtml(primaryItem.數量)}</span>
                            </div>
                            <div class="text-[11px] font-extrabold leading-tight truncate">
                                ${escapeHtml(primaryItem.品名)}${escapeHtml(extraCount)}
                            </div>
                        `;
                        card.onclick = () => {
                            setSelectedSlot(slotHitMesh.userData);
                            setIsDesignerOpen(false);
                        };
                        matchBadge.appendChild(card);

                        const arrow = document.createElement('div');
                        arrow.className = 'w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[7px] border-t-slate-950 mx-auto';
                        matchBadge.appendChild(arrow);

                        labelsOverlay.appendChild(matchBadge);
                        projectedLabels.push({ worldPos: slotWorldPos, element: matchBadge });
                    }
                }
            }

            warehouseGroup.add(rackGroup);
        });

        // 未定位物品箱：位置未明確的品項集中放在大型開放箱，不自動分配到層架
        if (unlocatedItems.length > 0) {
            const crateScale = Math.min(1.2, Math.max(0.45, crateLayout.scale || 0.72));
            const crateW = 3.6 * crateScale, crateD = 2.3 * crateScale, crateH = 0.95 * crateScale;
            const crateWorldX = Math.min(6.2, Math.max(-6.2, (crateLayout.centerX ?? 7) - roomW / 2));
            const crateWorldZ = Math.min(5.2, Math.max(-5.2, (crateLayout.centerZ ?? 8.9) - roomD / 2));
            const crateGroup = new THREE.Group();
            crateGroup.position.set(crateWorldX, 0, crateWorldZ);

            const crateWallMat = new THREE.MeshStandardMaterial({
                color: 0xf59e0b, transparent: true, opacity: 0.22, roughness: 0.7, side: THREE.DoubleSide, depthWrite: false
            });
            const crateBase = new THREE.Mesh(
                new THREE.BoxGeometry(crateW, 0.12, crateD),
                new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.85 })
            );
            crateBase.position.y = 0.06;
            crateBase.receiveShadow = true;
            crateGroup.add(crateBase);

            const wallGeoLong = new THREE.BoxGeometry(crateW, crateH, 0.05);
            const wallGeoShort = new THREE.BoxGeometry(0.05, crateH, crateD);
            [[0, crateH / 2, -crateD / 2, wallGeoLong], [0, crateH / 2, crateD / 2, wallGeoLong],
             [-crateW / 2, crateH / 2, 0, wallGeoShort], [crateW / 2, crateH / 2, 0, wallGeoShort]
            ].forEach(([x, y, z, geo]) => {
                const wall = new THREE.Mesh(geo, crateWallMat);
                wall.position.set(x, y, z);
                crateGroup.add(wall);
            });

            const crateEdges = new THREE.LineSegments(
                new THREE.EdgesGeometry(new THREE.BoxGeometry(crateW, crateH, crateD)),
                new THREE.LineBasicMaterial({ color: 0xf59e0b })
            );
            crateEdges.position.y = crateH / 2;
            crateGroup.add(crateEdges);

            // 箱內代表性物品（最多 18 個，整齊排在箱內）
            const crateGhost = hasSearch && !unlocatedItems.some(i => i.isMatch);
            unlocatedItems.slice(0, 18).forEach((item, idx) => {
                const mesh = createInventoryItem3DMesh(item, 0, 1, crateGhost);
                mesh.scale.setScalar(0.78 * crateScale);
                mesh.position.set((-1.45 + (idx % 6) * 0.58) * crateScale, 0.14 * crateScale, (-0.68 + Math.floor(idx / 6) * 0.68) * crateScale);
                crateGroup.add(mesh);
            });

            const crateMatched = unlocatedItems.filter(i => i.isMatch);
            const crateSelected = selectedSlot?.rackId === 'unlocated-box';
            const crateHit = new THREE.Mesh(
                new THREE.BoxGeometry(crateW, crateH + 0.25, crateD),
                crateMatched.length > 0 ? MATERIALS.matchHighlightBox
                    : crateSelected ? MATERIALS.selectedHighlightBox
                    : new THREE.MeshBasicMaterial({ visible: false })
            );
            crateHit.position.y = (crateH + 0.25) / 2;
            crateHit.userData = {
                rackId: 'unlocated-box',
                warehouse: selectedWarehouse,
                location: '未定位物品箱',
                positionLabel: '位置未明確',
                level: 0,
                col: 0,
                items: unlocatedItems,
                isMatched: crateMatched.length > 0,
                isSelected: crateSelected
            };
            crateGroup.add(crateHit);
            interactiveMeshes.push(crateHit);
            warehouseGroup.add(crateGroup);

            const crateBadgeEl = document.createElement('div');
            crateBadgeEl.className = 'label-3d pointer-events-auto cursor-pointer';
            const crateInner = document.createElement('div');
            crateInner.className = 'px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 border border-amber-300 shadow-lg flex items-center gap-1.5 transition';
            crateInner.innerHTML = `<i class="fa-solid fa-box-open text-[10px]"></i><span class="text-[11px] font-black whitespace-nowrap">未定位物品箱 · ${unlocatedItems.length}項${crateMatched.length > 0 ? ` · 命中${crateMatched.length}` : ''}</span>`;
            crateInner.onclick = () => openUnlocatedBox();
            crateBadgeEl.appendChild(crateInner);
            labelsOverlay.appendChild(crateBadgeEl);
            projectedLabels.push({ worldPos: new THREE.Vector3(crateWorldX, crateH + 0.55, crateWorldZ), element: crateBadgeEl });
        }

        scene.add(warehouseGroup);
        threeRef.current.warehouseGroup = warehouseGroup;
        threeRef.current.interactiveMeshes = interactiveMeshes;
        threeRef.current.projectedLabels = projectedLabels;
    }, [currentRacks, unlocatedItems, crateLayout, partitionWalls, search, categoryFilter, selectedSlot, selectedWarehouse]);

    return (
        <div className="relative flex-1 w-full min-h-[480px] h-full rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 shadow-2xl flex flex-col">

            {/* Three.js 3D 渲染畫布 */}
            <div ref={mountRef} className={`absolute inset-0 w-full h-full ${isCameraLocked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'}`}></div>

            {/* 3D 空間投影懸浮 HTML 標籤圖層 */}
            <div ref={labelsOverlayRef} className="absolute inset-0 pointer-events-none overflow-hidden z-10"></div>

            {/* 左上角懸浮：倉庫切換器 & KPI 資訊卡 */}
            <div className="absolute top-3 left-3 right-3 sm:right-auto sm:w-[440px] z-20 flex flex-col gap-2 pointer-events-none">

                {/* 倉庫分頁切換與擺放設計按鈕 */}
                <div className="flex flex-wrap items-center gap-1.5 pointer-events-auto">
                    <div className="flex items-center bg-slate-900/90 backdrop-blur-md p-1 rounded-xl border border-slate-700/90 shadow-lg overflow-x-auto no-scrollbar max-w-full">
                        {warehouses.map(wh => {
                            const isActive = wh === selectedWarehouse;
                            const matchCount = search.trim() ? inventory.filter(i => (i.倉庫 || '預設倉庫') === wh && fuzzyMatchItem(i, `${i.地點}-${i.位置}`, search)).length : 0;
                            return (
                                <button
                                    key={wh}
                                    onClick={() => { setSelectedWarehouse(wh); setSelectedSlot(null); }}
                                    className={`flex items-center px-3 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition ${
                                        isActive ? 'bg-amber-500 text-slate-950 shadow' : 'text-slate-300 hover:text-white hover:bg-slate-800'
                                    }`}
                                >
                                    <i className="fa-solid fa-warehouse mr-1.5 text-[10px]"></i>
                                    <span>{wh}</span>
                                    {matchCount > 0 && (
                                        <span className="ml-1.5 px-1.5 py-0.2 text-[10px] font-mono-code font-extrabold rounded-full bg-slate-950 text-amber-400">
                                            {matchCount}
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>

                    <button
                        onClick={() => { const next = !isDesignerOpen; setIsDesignerOpen(next); setSelectedSlot(null); if (next && !isCameraLocked) setCameraPreset('designer'); }}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border shadow-lg transition whitespace-nowrap ${
                            isDesignerOpen
                            ? 'bg-amber-500 text-slate-950 border-amber-400'
                            : 'bg-slate-900/90 hover:bg-slate-800 text-slate-200 border-slate-700'
                        }`}
                    >
                        <i className="fa-solid fa-up-down-left-right text-amber-400" style={isDesignerOpen ? { color: '#0f172a' } : {}}></i>
                        <span>擺放設計</span>
                    </button>
                    <button
                        onClick={() => { setIsAssignOpen(!isAssignOpen); setIsDesignerOpen(false); setSelectedSlot(null); }}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border shadow-lg transition whitespace-nowrap ${isAssignOpen ? 'bg-sky-500 text-white border-sky-400' : 'bg-slate-900/90 hover:bg-slate-800 text-slate-200 border-slate-700'}`}
                    >
                        <i className="fa-solid fa-location-dot text-sky-400" style={isAssignOpen ? { color: '#fff' } : {}}></i>
                        <span>位置分配{unlocatedItems.length ? ` (${unlocatedItems.length})` : ''}</span>
                    </button>
                    {!selectedHasInventory && warehouses.length > 1 && (
                        <button
                            onClick={handleDeleteWarehouse}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border shadow-lg transition whitespace-nowrap bg-rose-950/90 hover:bg-rose-900 text-rose-200 border-rose-800"
                            title="此倉庫沒有庫存，只剩舊布局"
                        >
                            <i className="fa-solid fa-trash-can text-rose-400"></i>
                            <span>刪除此倉庫</span>
                        </button>
                    )}
                </div>

                {/* 快篩按鈕列 */}
                <div className="bg-slate-900/85 backdrop-blur-md border border-slate-800 rounded-2xl px-3 py-2 shadow-xl pointer-events-auto space-y-2">
                    <div className="flex items-center justify-between">
                        <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                                <span className="text-[10px] font-mono-code font-bold px-1.5 py-0.5 rounded bg-slate-800 text-amber-400 border border-slate-700">3D 空間</span>
                                <h2 className="text-sm font-bold text-white truncate">{selectedWarehouse}</h2>
                            </div>
                        </div>
                        <div className="flex items-center gap-3 text-right shrink-0 pl-2">
                            <div>
                                <div className="text-[10px] text-slate-400">層架 / 格位</div>
                                <div className="text-xs font-mono-code font-bold text-slate-200">{stats.rackCount}座 / {stats.totalSlots}格</div>
                            </div>
                            <div>
                                <div className="text-[10px] text-slate-400">總庫存數</div>
                                <div className="text-xs font-mono-code font-bold text-emerald-400">{stats.totalQty}</div>
                            </div>
                        </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-800/80">
                        <button
                            onClick={() => setSearch(search === 'LOW_STOCK' ? '' : 'LOW_STOCK')}
                            className={`px-2 py-0.5 text-[11px] rounded-md border transition flex items-center gap-1 ${
                                search === 'LOW_STOCK'
                                ? 'bg-rose-600 text-white border-rose-500 font-bold'
                                : 'bg-rose-950/80 hover:bg-rose-900 text-rose-300 border-rose-800'
                            }`}
                        >
                            <i className="fa-solid fa-triangle-exclamation text-[10px]"></i>
                            <span>低庫存透視</span>
                        </button>
                        {stats.unlocatedCount > 0 && (
                            <button
                                onClick={openUnlocatedBox}
                                className="px-2 py-0.5 text-[11px] rounded-md border transition flex items-center gap-1 bg-amber-950/80 hover:bg-amber-900 text-amber-300 border-amber-800"
                                title="位置未明確、尚未分配到層架格位的品項"
                            >
                                <i className="fa-solid fa-box-open text-[10px]"></i>
                                <span>未定位 {stats.unlocatedCount} 項</span>
                            </button>
                        )}
                        {(search.trim() !== '' || categoryFilter !== '') && (
                            <span className="text-[11px] text-amber-300 font-medium truncate">
                                {stats.matchedItems > 0
                                    ? `命中 ${stats.matchedItems} 項（${stats.matchedSlots} 個儲位）`
                                    : '本倉庫無相符品項'}
                            </span>
                        )}
                    </div>
                </div>
            </div>

            {/* 左下角懸浮：3D 視角切換器與上鎖固定按鈕 */}
            <div className="absolute bottom-3 left-3 z-20 flex flex-col gap-1.5 pointer-events-none">
                <div className="bg-slate-900/90 backdrop-blur-md border border-slate-700/90 rounded-2xl p-1.5 shadow-xl flex flex-wrap items-center gap-1 pointer-events-auto">
                    <button
                        onClick={() => setIsCameraLocked(!isCameraLocked)}
                        className={`px-2.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 border ${
                            isCameraLocked
                            ? 'bg-rose-600 text-white border-rose-500 shadow-md'
                            : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                        }`}
                        title={isCameraLocked ? '點擊解鎖 3D 視角旋轉' : '鎖定目前 3D 視角，防止滑鼠誤觸旋轉'}
                    >
                        <i className={`fa-solid ${isCameraLocked ? 'fa-lock' : 'fa-lock-open'}`}></i>
                        <span>{isCameraLocked ? '視角已鎖定' : '鎖定視角'}</span>
                    </button>

                    <div className="h-4 w-px bg-slate-700 mx-0.5"></div>

                    <button onClick={() => setCameraPreset('isometric')} className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-slate-200 text-xs font-bold transition flex items-center gap-1">
                        <i className="fa-solid fa-compass"></i><span>立體總覽</span>
                    </button>
                    <button onClick={() => setCameraPreset('top')} className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-slate-200 text-xs font-bold transition flex items-center gap-1">
                        <i className="fa-solid fa-border-all"></i><span>俯視平面</span>
                    </button>
                    <button onClick={() => setCameraPreset('aisle')} className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-slate-200 text-xs font-bold transition flex items-center gap-1">
                        <i className="fa-solid fa-eye"></i><span>走道視角</span>
                    </button>
                </div>
                <div className="hidden sm:flex items-center gap-2 text-[11px] text-slate-400 bg-slate-950/80 px-3 py-1 rounded-full border border-slate-800/80 w-fit">
                    <span>{isCameraLocked ? '🔒 畫面已固定（仍可點擊儲位查看明細）' : '🖱️ 左鍵旋轉 ・ 滾輪縮放 ・ 右鍵平移 ・ 點擊儲位格檢視庫存'}</span>
                </div>
            </div>


            {/* 位置明確化面板 */}
            {isAssignOpen && (
                <div className="absolute inset-x-0 bottom-0 z-30 sm:inset-x-auto sm:right-3 sm:top-3 sm:bottom-3 sm:w-[400px] max-h-[72%] sm:max-h-none bg-slate-900/95 backdrop-blur-md border border-slate-700 rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden">
                    <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-800">
                        <span className="text-sm font-bold text-white"><i className="fa-solid fa-location-dot text-sky-400 mr-1.5"></i>位置分配 · 未定位 {unlocatedItems.length} 項</span>
                        <button onClick={() => setIsAssignOpen(false)} className="text-slate-400 hover:text-white px-2"><i className="fa-solid fa-xmark"></i></button>
                    </div>
                    <div className="px-3 py-2 border-b border-slate-800 space-y-2">
                        <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                            <div>
                                <label className="block text-slate-500 mb-0.5">目標地點</label>
                                <select value={assignTargetRack?.location || ''} onChange={e => setAssignTarget(t => ({ ...t, location: e.target.value, level: 1, col: 0 }))} className="w-full bg-slate-800 border border-slate-700 rounded px-1.5 py-1.5 text-slate-100">
                                    {currentRacks.map(r => <option key={r.location} value={r.location}>{r.location}{r.type === 'drawer' ? '（抽屜櫃）' : ''}</option>)}
                                </select>
                            </div>
                            <div>
                                <label className="block text-slate-500 mb-0.5">層</label>
                                <select value={assignTarget.level} onChange={e => setAssignTarget(t => ({ ...t, level: parseInt(e.target.value) }))} className="w-full bg-slate-800 border border-slate-700 rounded px-1.5 py-1.5 text-slate-100">
                                    {Array.from({ length: assignTargetRack?.levels || 4 }, (_, i) => i + 1).map(n => <option key={n} value={n}>第{n}層</option>)}
                                </select>
                            </div>
                            <div>
                                <label className="block text-slate-500 mb-0.5">分區</label>
                                <select value={assignTarget.col} onChange={e => setAssignTarget(t => ({ ...t, col: parseInt(e.target.value) }))} className="w-full bg-slate-800 border border-slate-700 rounded px-1.5 py-1.5 text-slate-100">
                                    {Array.from({ length: assignTargetRack?.cols || 3 }, (_, i) => i).map(i => <option key={i} value={i}>{(assignTargetRack?.cols || 3) === 3 ? ['左', '中', '右'][i] : `第${i + 1}區`}</option>)}
                                </select>
                            </div>
                        </div>
                        <div className="flex gap-1.5">
                            <input value={assignFilter} onChange={e => setAssignFilter(e.target.value)} placeholder="篩選品名…" className="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500" />
                            <button disabled={assignSaving || assignSelected.size === 0} onClick={() => runAssign(unlocatedItems.filter(i => assignSelected.has(assignKeyOf(i))))}
                                className="px-3 py-1.5 bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white rounded-lg text-xs font-bold whitespace-nowrap">
                                分配已選 {assignSelected.size} 項
                            </button>
                        </div>
                        <p className="text-[10px] text-slate-500">勾選多項後一次分配到 {assignTargetRack?.location} · {assignPositionLabel()}；也可按每列右邊按鈕單筆分配。</p>
                    </div>
                    <div className="overflow-y-auto flex-1 divide-y divide-slate-800">
                        {unlocatedItems.filter(i => !assignFilter.trim() || i.品名.includes(assignFilter.trim())).map(item => {
                            const key = assignKeyOf(item);
                            return (
                                <div key={key} className="flex items-center gap-2 px-3 py-2">
                                    <input type="checkbox" checked={assignSelected.has(key)} onChange={e => setAssignSelected(prev => { const next = new Set(prev); e.target.checked ? next.add(key) : next.delete(key); return next; })} className="accent-sky-500 w-4 h-4 shrink-0" />
                                    <div className="flex-1 min-w-0">
                                        <div className="text-xs font-bold text-slate-100 truncate">{item.品名} <span className="text-slate-500 font-normal">x{item.數量}</span></div>
                                        <div className="text-[10px] text-slate-500 truncate">{item.地點 || item.rackLocation} / {item.位置 || '（空白）'}{item.序號 ? ` · ${item.序號}` : ''}</div>
                                    </div>
                                    <button disabled={assignSaving} onClick={() => runAssign([item])} className="px-2 py-1 bg-slate-800 hover:bg-sky-600 text-sky-300 hover:text-white rounded text-[11px] font-bold shrink-0">分配</button>
                                </div>
                            );
                        })}
                        {unlocatedItems.length === 0 && <div className="px-3 py-8 text-center text-sm text-emerald-400 font-bold">全部品項都已定位 🎉</div>}
                    </div>
                </div>
            )}

            {/* 右上角懸浮：3D 層架擺放設計器面板 */}
            {isDesignerOpen && (
                <div className="absolute left-3 right-3 bottom-3 max-h-[40%] sm:left-auto sm:top-3 sm:right-3 sm:bottom-3 sm:w-[350px] sm:max-h-none bg-slate-900/95 backdrop-blur-md border border-amber-500/60 rounded-2xl shadow-2xl z-30 flex flex-col overflow-hidden text-slate-100">
                    <div className="px-4 py-3 bg-amber-500 text-slate-950 flex items-center justify-between">
                        <div className="flex items-center gap-2 font-bold text-sm">
                            <i className="fa-solid fa-up-down-left-right"></i>
                            <span>3D 層架擺放設計器</span>
                        </div>
                        <button onClick={() => setIsDesignerOpen(false)} className="p-1 rounded-lg hover:bg-amber-600/40 transition" title="關閉設計器">
                            <i className="fa-solid fa-xmark"></i>
                        </button>
                    </div>

                    <div className="p-3.5 overflow-y-auto flex-1 space-y-3 custom-scrollbar">
                        <div className="flex items-center justify-between gap-2 bg-slate-950/90 p-2.5 rounded-xl border border-slate-800">
                            <div className="text-xs text-slate-300 truncate">
                                倉庫：<strong className="text-amber-400">{selectedWarehouse}</strong>
                            </div>
                            <div className="flex gap-1.5 flex-shrink-0">
                                <button
                                    onClick={() => handleAddNewRack('rack')}
                                    className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold flex items-center gap-1 shadow transition"
                                >
                                    <i className="fa-solid fa-plus"></i><span>層架</span>
                                </button>
                                <button
                                    onClick={() => handleAddNewRack('drawer')}
                                    className="px-2.5 py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-bold flex items-center gap-1 shadow transition"
                                >
                                    <i className="fa-solid fa-box-archive"></i><span>抽屜櫃</span>
                                </button>
                                <button
                                    onClick={handleAddWall}
                                    className="px-2.5 py-1.5 bg-violet-600 hover:bg-violet-500 text-white rounded-lg text-xs font-bold flex items-center gap-1 shadow transition"
                                >
                                    <i className="fa-solid fa-border-all"></i><span>隔間牆</span>
                                </button>
                            </div>
                        </div>

                        <p className="text-[11px] text-slate-400 bg-slate-950/60 px-2.5 py-2 rounded-xl border border-slate-800/80">
                            已將 <strong className="text-amber-400">左後牆角標記為 (0m, 0m)</strong>。數值設為 <strong className="text-slate-200">0m</strong> 即代表緊貼牆壁，也可使用下方快捷鍵一鍵靠牆！
                        </p>

                        {stats.unlocatedCount > 0 && (
                            <div className="bg-amber-950/60 border border-amber-700/70 rounded-xl p-3 space-y-2.5">
                                <div className="flex items-center gap-1.5">
                                    <span className="px-1.5 py-0.5 font-mono-code text-xs font-black bg-amber-500 text-slate-950 rounded">箱子</span>
                                    <span className="text-xs font-bold text-white">未定位物品箱（{stats.unlocatedCount} 項）</span>
                                </div>
                                <div className="grid grid-cols-2 gap-2 text-[11px]">
                                    <div className="bg-slate-900 p-2 rounded-lg border border-slate-800">
                                        <div className="flex justify-between text-slate-400 mb-1">
                                            <span>距左牆 (X)</span>
                                            <span className="font-mono-code text-amber-400">{crateLayout.centerX.toFixed(1)}m</span>
                                        </div>
                                        <input type="range" min="1.5" max="12.5" step="0.1" value={crateLayout.centerX}
                                            onChange={e => updateCrateLayout('centerX', parseFloat(e.target.value))}
                                            className="w-full accent-amber-500 h-1.5 bg-slate-700 rounded-lg cursor-pointer" />
                                    </div>
                                    <div className="bg-slate-900 p-2 rounded-lg border border-slate-800">
                                        <div className="flex justify-between text-slate-400 mb-1">
                                            <span>距後牆 (Z)</span>
                                            <span className="font-mono-code text-amber-400">{crateLayout.centerZ.toFixed(1)}m</span>
                                        </div>
                                        <input type="range" min="1.2" max="10.8" step="0.1" value={crateLayout.centerZ}
                                            onChange={e => updateCrateLayout('centerZ', parseFloat(e.target.value))}
                                            className="w-full accent-amber-500 h-1.5 bg-slate-700 rounded-lg cursor-pointer" />
                                    </div>
                                </div>
                                <div className="bg-slate-900 p-2 rounded-lg border border-slate-800 text-[11px]">
                                    <div className="flex justify-between text-slate-400 mb-1">
                                        <span>箱子大小</span>
                                        <span className="font-mono-code text-amber-400">{Math.round(crateLayout.scale * 100)}%</span>
                                    </div>
                                    <input type="range" min="0.45" max="1.2" step="0.01" value={crateLayout.scale}
                                        onChange={e => updateCrateLayout('scale', parseFloat(e.target.value))}
                                        className="w-full accent-amber-500 h-1.5 bg-slate-700 rounded-lg cursor-pointer" />
                                </div>
                                <button
                                    onClick={() => setCrateLayouts(prev => { const next = { ...prev }; delete next[selectedWarehouse]; return next; })}
                                    className="text-[11px] text-amber-400 hover:underline"
                                >重設箱子位置與大小</button>
                            </div>
                        )}

                        {partitionWalls.map((wall) => (
                            <div key={wall.id} className="bg-slate-950/90 border border-violet-800/70 rounded-xl p-3 space-y-2.5">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                        <span className="px-1.5 py-0.5 font-mono-code text-xs font-black bg-violet-500 text-white rounded flex-shrink-0">隔間</span>
                                        <input
                                            value={wall.name || ''}
                                            onChange={e => updateWall(wall.id, 'name', e.target.value)}
                                            className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-bold text-white min-w-0 flex-1"
                                            placeholder="隔間牆名稱"
                                        />
                                    </div>
                                    <button onClick={() => handleDeleteWall(wall.id)} className="text-slate-400 hover:text-rose-400 text-xs transition flex-shrink-0" title="刪除此隔間牆">
                                        <i className="fa-solid fa-trash-can"></i>
                                    </button>
                                </div>
                                <div className="grid grid-cols-2 gap-2 text-[11px]">
                                    <div className="bg-slate-900 p-2 rounded-lg border border-slate-800">
                                        <div className="flex justify-between text-slate-400 mb-1"><span>距左牆 (X)</span><span className="font-mono-code text-violet-300">{(wall.x || 0).toFixed(1)}m</span></div>
                                        <input type="range" min="0" max="13.5" step="0.1" value={wall.x || 0}
                                            onChange={e => updateWall(wall.id, 'x', parseFloat(e.target.value))}
                                            className="w-full accent-violet-500 h-1.5 bg-slate-700 rounded-lg cursor-pointer" />
                                    </div>
                                    <div className="bg-slate-900 p-2 rounded-lg border border-slate-800">
                                        <div className="flex justify-between text-slate-400 mb-1"><span>距後牆 (Z)</span><span className="font-mono-code text-violet-300">{(wall.z || 0).toFixed(1)}m</span></div>
                                        <input type="range" min="0" max="11.5" step="0.1" value={wall.z || 0}
                                            onChange={e => updateWall(wall.id, 'z', parseFloat(e.target.value))}
                                            className="w-full accent-violet-500 h-1.5 bg-slate-700 rounded-lg cursor-pointer" />
                                    </div>
                                    <div className="bg-slate-900 p-2 rounded-lg border border-slate-800">
                                        <div className="flex justify-between text-slate-400 mb-1"><span>長度</span><span className="font-mono-code text-violet-300">{(wall.length || 4).toFixed(1)}m</span></div>
                                        <input type="range" min="0.5" max="14" step="0.1" value={wall.length || 4}
                                            onChange={e => updateWall(wall.id, 'length', parseFloat(e.target.value))}
                                            className="w-full accent-violet-500 h-1.5 bg-slate-700 rounded-lg cursor-pointer" />
                                    </div>
                                    <div className="bg-slate-900 p-2 rounded-lg border border-slate-800">
                                        <div className="flex justify-between text-slate-400 mb-1"><span>高度</span><span className="font-mono-code text-violet-300">{(wall.height || 2.4).toFixed(1)}m</span></div>
                                        <input type="range" min="0.5" max="3.4" step="0.1" value={wall.height || 2.4}
                                            onChange={e => updateWall(wall.id, 'height', parseFloat(e.target.value))}
                                            className="w-full accent-violet-500 h-1.5 bg-slate-700 rounded-lg cursor-pointer" />
                                    </div>
                                </div>
                                <div className="text-[11px]">
                                    <label className="block text-[10px] text-slate-500 mb-0.5">方向</label>
                                    <select value={wall.rotation || 0} onChange={e => updateWall(wall.id, 'rotation', parseInt(e.target.value))} className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-slate-200">
                                        <option value={0}>橫向（沿左右延伸）</option>
                                        <option value={90}>縱向（沿前後延伸）</option>
                                    </select>
                                </div>
                            </div>
                        ))}

                        {currentRacks.map((rack) => (
                            <div key={rack.id} className="bg-slate-950/90 border border-slate-800 rounded-xl p-3 space-y-2.5">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                        <span className="px-1.5 py-0.5 font-mono-code text-xs font-black bg-amber-500 text-slate-950 rounded flex-shrink-0">地點</span>
                                        <span className="text-xs font-bold text-white truncate">{rack.location}</span>
                                        <button onClick={() => handleRenameRack(rack)} className="text-slate-400 hover:text-amber-400 text-xs transition flex-shrink-0 p-1" title="重新命名層架">
                                            <i className="fa-solid fa-pen"></i>
                                        </button>
                                    </div>
                                    <div className="flex items-center gap-2.5 flex-shrink-0">
                                        <button onClick={() => flyToRack(rack)} className="text-[11px] text-amber-400 hover:underline">定位</button>
                                        <button onClick={() => handleDeleteRack(rack)} className="text-slate-400 hover:text-rose-400 text-xs transition" title="刪除此層架">
                                            <i className="fa-solid fa-trash-can"></i>
                                        </button>
                                    </div>
                                </div>

                                {/* 一鍵靠牆快捷按鈕 */}
                                <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                                    <button
                                        onClick={() => updateRackMultiProps(selectedWarehouse, rack.location, rack.indexInWh, { x: 0, rotation: 90 })}
                                        className="py-1 px-1.5 rounded bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-slate-200 font-bold border border-slate-700 transition flex items-center justify-center gap-1"
                                        title="自動轉向並緊貼左側牆壁"
                                    >
                                        <i className="fa-solid fa-arrow-left text-[10px]"></i>靠左牆
                                    </button>
                                    <button
                                        onClick={() => updateRackMultiProps(selectedWarehouse, rack.location, rack.indexInWh, { z: 0, rotation: 0 })}
                                        className="py-1 px-1.5 rounded bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-slate-200 font-bold border border-slate-700 transition flex items-center justify-center gap-1"
                                        title="自動轉向並緊貼後方牆壁"
                                    >
                                        <i className="fa-solid fa-arrow-up text-[10px]"></i>靠後牆
                                    </button>
                                    <button
                                        onClick={() => updateRackMultiProps(selectedWarehouse, rack.location, rack.indexInWh, { x: 4.5, z: 3.5, rotation: 90 })}
                                        className="py-1 px-1.5 rounded bg-slate-800 hover:bg-sky-500 hover:text-slate-950 text-slate-200 font-bold border border-slate-700 transition flex items-center justify-center gap-1"
                                        title="移至中央區域作為中島雙面走道架"
                                    >
                                        <i className="fa-solid fa-arrows-to-dot text-[10px]"></i>中島擺放
                                    </button>
                                </div>

                                <div className="grid grid-cols-2 gap-2 text-[11px]">
                                    <div className="bg-slate-900 p-2 rounded-lg border border-slate-800">
                                        <div className="flex justify-between text-slate-400 mb-1">
                                            <span>距左牆 (X)</span>
                                            <span className="font-mono-code text-amber-400">{Math.max(0, rack.x)}m</span>
                                        </div>
                                        <input type="range" min="0" max="11" step="0.1" value={Math.max(0, rack.x)}
                                            onChange={e => updateRackConfig(selectedWarehouse, rack.location, rack.indexInWh, 'x', parseFloat(e.target.value))}
                                            className="w-full accent-amber-500 h-1.5 bg-slate-700 rounded-lg cursor-pointer"
                                        />
                                    </div>
                                    <div className="bg-slate-900 p-2 rounded-lg border border-slate-800">
                                        <div className="flex justify-between text-slate-400 mb-1">
                                            <span>距後牆 (Z)</span>
                                            <span className="font-mono-code text-amber-400">{Math.max(0, rack.z)}m</span>
                                        </div>
                                        <input type="range" min="0" max="9" step="0.1" value={Math.max(0, rack.z)}
                                            onChange={e => updateRackConfig(selectedWarehouse, rack.location, rack.indexInWh, 'z', parseFloat(e.target.value))}
                                            className="w-full accent-amber-500 h-1.5 bg-slate-700 rounded-lg cursor-pointer"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                                    <div>
                                        <label className="block text-[10px] text-slate-500 mb-0.5">家具類型</label>
                                        <select value={rack.type || 'rack'} onChange={e => updateRackConfig(selectedWarehouse, rack.location, rack.indexInWh, 'type', e.target.value)} className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-slate-200">
                                            <option value="rack">層架</option>
                                            <option value="drawer">抽屜櫃</option>
                                        </select>
                                    </div>
                                    <div className="bg-slate-900 p-1.5 rounded-lg border border-slate-800">
                                        <div className="flex justify-between text-slate-400 mb-0.5"><span>寬度</span><span className="font-mono-code text-amber-400">{Math.round((rack.widthScale || 1) * 100)}%</span></div>
                                        <input type="range" min="0.6" max="1.6" step="0.05" value={rack.widthScale || 1}
                                            onChange={e => updateRackConfig(selectedWarehouse, rack.location, rack.indexInWh, 'widthScale', parseFloat(e.target.value))}
                                            className="w-full accent-amber-500 h-1.5 bg-slate-700 rounded-lg cursor-pointer" />
                                    </div>
                                    <div className="bg-slate-900 p-1.5 rounded-lg border border-slate-800">
                                        <div className="flex justify-between text-slate-400 mb-0.5"><span>深度</span><span className="font-mono-code text-amber-400">{Math.round((rack.depthScale || 1) * 100)}%</span></div>
                                        <input type="range" min="0.6" max="1.6" step="0.05" value={rack.depthScale || 1}
                                            onChange={e => updateRackConfig(selectedWarehouse, rack.location, rack.indexInWh, 'depthScale', parseFloat(e.target.value))}
                                            className="w-full accent-amber-500 h-1.5 bg-slate-700 rounded-lg cursor-pointer" />
                                    </div>
                                </div>

                                <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                                    <div>
                                        <label className="block text-[10px] text-slate-500 mb-0.5">擺放方向</label>
                                        <select value={rack.rotation} onChange={e => updateRackConfig(selectedWarehouse, rack.location, rack.indexInWh, 'rotation', parseInt(e.target.value))} className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-slate-200">
                                            <option value={0}>橫向 (0°)</option>
                                            <option value={90}>縱向 (90°)</option>
                                            <option value={180}>反向 (180°)</option>
                                            <option value={270}>側向 (270°)</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block text-[10px] text-slate-500 mb-0.5">{rack.type === 'drawer' ? '抽屜層數' : '層架層數'}</label>
                                        <select value={rack.levels} onChange={e => updateRackConfig(selectedWarehouse, rack.location, rack.indexInWh, 'levels', parseInt(e.target.value))} className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-slate-200">
                                            {[2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n} 層</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block text-[10px] text-slate-500 mb-0.5">水平分區</label>
                                        <select value={rack.cols} onChange={e => updateRackConfig(selectedWarehouse, rack.location, rack.indexInWh, 'cols', parseInt(e.target.value))} className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-slate-200">
                                            {[1, 2, 3, 4].map(n => <option key={n} value={n}>{n} 分區</option>)}
                                        </select>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* 右側滑出抽屜 (Drawer)：點擊 3D 儲位格顯示詳細庫存 */}
            {selectedSlot && (
                <div className="absolute left-3 right-3 bottom-3 max-h-[58%] sm:left-auto sm:top-3 sm:right-3 sm:bottom-3 sm:w-[390px] sm:max-h-none bg-slate-900/95 backdrop-blur-xl border border-slate-700 rounded-2xl shadow-2xl z-30 flex flex-col overflow-hidden text-slate-100">
                    <div className="px-4 py-3.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
                        <div className="min-w-0 pr-2">
                            <div className="flex items-center gap-2">
                                <span className="font-mono-code text-xs font-extrabold bg-amber-500 text-slate-950 px-2 py-0.5 rounded">
                                    {selectedSlot.positionLabel}
                                </span>
                                <h3 className="text-sm font-bold text-white truncate">
                                    {selectedSlot.warehouse} · {selectedSlot.location}
                                </h3>
                            </div>
                            <p className="text-[11px] text-slate-400 mt-0.5">{selectedSlot.rackId === 'unlocated-box' ? '位置未明確，尚未分配到層架格位' : `第 ${selectedSlot.level} 層 / 第 ${selectedSlot.col + 1} 分區`}</p>
                        </div>
                        <button onClick={() => setSelectedSlot(null)} className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition flex-shrink-0">
                            <i className="fa-solid fa-xmark"></i>
                        </button>
                    </div>

                    <div className="p-4 overflow-y-auto flex-1 space-y-3 custom-scrollbar">
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">儲位庫存明細</span>
                            <span className="text-xs font-mono-code text-slate-400">{selectedSlot.items.length} 項</span>
                        </div>

                        {selectedSlot.items.length === 0 ? (
                            <div className="text-center py-8 bg-slate-950/60 rounded-xl border border-dashed border-slate-800 text-xs text-slate-500">
                                此 3D 儲位格目前無存放物品
                            </div>
                        ) : (
                            selectedSlot.items.map((item, idx) => {
                                const isLow = parseInt(item.數量 || 0) < parseInt(item.警戒值 || 0);
                                const tags = parseTags(item.分類);
                                return (
                                    <div key={idx} className={`p-3 rounded-xl border ${item.isMatch ? 'bg-amber-950/40 border-amber-500/80' : isLow ? 'bg-rose-950/30 border-rose-800/80' : 'bg-slate-950/80 border-slate-800'} space-y-1.5`}>
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="font-bold text-sm text-white leading-snug">{item.品名}</div>
                                            <span className={`font-mono-code text-sm font-black px-2 py-0.5 rounded flex-shrink-0 ${isLow ? 'bg-rose-600 text-white' : 'bg-amber-500 text-slate-950'}`}>
                                                x{item.數量}
                                            </span>
                                        </div>

                                        {tags.length > 0 && (
                                            <div className="flex flex-wrap gap-1">
                                                {tags.map(t => <span key={t} className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 border border-slate-700 font-bold">{t}</span>)}
                                                {isLow && <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-950 text-rose-400 border border-rose-800 font-bold">低於警戒 ({item.警戒值})</span>}
                                            </div>
                                        )}

                                        {selectedSlot.rackId === 'unlocated-box' && (
                                            <div className="text-[11px] text-amber-300/90">
                                                原始地點：{item.rackLocation || item.地點 || '未填'} · 位置：{item.位置 || '未填'}
                                            </div>
                                        )}
                                        {item.序號 && (
                                            <div className="text-[11px] font-mono-code text-slate-400 break-all bg-slate-900 p-1.5 rounded border border-slate-800">
                                                <i className="fa-solid fa-barcode mr-1.5 text-slate-500"></i>{item.序號}
                                            </div>
                                        )}
                                        {item.備註 && (
                                            <div className="text-[11px] text-slate-400 break-all">
                                                <i className="fa-solid fa-comment mr-1.5 text-slate-500"></i>{item.備註}
                                            </div>
                                        )}

                                        {/* 快速帶入出入庫按鈕 */}
                                        <div className="pt-1.5 flex gap-2">
                                            <button
                                                onClick={() => onQuickNavigateToForm('IN', item)}
                                                className="flex-1 py-1.5 rounded-lg bg-blue-600/20 hover:bg-blue-600 text-blue-300 hover:text-white border border-blue-500/40 text-xs font-bold transition"
                                            >
                                                <i className="fa-solid fa-plus mr-1"></i>入庫
                                            </button>
                                            <button
                                                onClick={() => onQuickNavigateToForm('OUT', item)}
                                                className="flex-1 py-1.5 rounded-lg bg-orange-600/20 hover:bg-orange-600 text-orange-300 hover:text-white border border-orange-500/40 text-xs font-bold transition"
                                            >
                                                <i className="fa-solid fa-minus mr-1"></i>出庫
                                            </button>
                                        </div>
                                    </div>
                                );
                            })
                        )}

                        <button
                            onClick={() => onQuickNavigateToForm('IN', { 倉庫: selectedSlot.warehouse, 地點: selectedSlot.location, 位置: selectedSlot.positionLabel })}
                            className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl shadow-md transition flex items-center justify-center gap-1.5 mt-2"
                        >
                            <i className="fa-solid fa-plus-circle"></i>
                            <span>新增其他物品到此儲位</span>
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Warehouse3DViewer;
