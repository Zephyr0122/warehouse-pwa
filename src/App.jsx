import React, { Suspense, lazy, useState, useEffect, useMemo, useRef } from 'react';
import Swal from 'sweetalert2';
import Sortable from 'sortablejs';
import { RACK_LAYOUT_STORAGE_KEY } from './config.js';
import { getInventory, getLogs, getTempScans, postBatchUpdate, getLayouts, saveLayouts } from './api.js';
import { getCurrentDateTime, parseTags, fuzzyMatchItem } from './utils.js';
import TagEditor from './components/TagEditor.jsx';

const Warehouse3DViewer = lazy(() => import('./components/Warehouse3DViewer.jsx'));
const Scanner = lazy(() => import('./components/Scanner.jsx'));

// === 主應用程式 ===
const App = () => {
    const [page, setPage] = useState('list');
    const [viewMode, setViewMode] = useState('3d'); // '3d' 層架視圖 或 'card' 卡片清單
    const [inventory, setInventory] = useState([]);
    const [logs, setLogs] = useState([]);
    const [loading, setLoading] = useState(false);
    const [syncStatus, setSyncStatus] = useState('idle');
    const [search, setSearch] = useState('');
    const [scanning, setScanning] = useState(false);

    // 將層架配置提升至 App 層級，讓出入庫表單的地點下拉選單能即時讀取各層架的層數
    const [rackLayouts, setRackLayouts] = useState(() => {
        try {
            const saved = localStorage.getItem(RACK_LAYOUT_STORAGE_KEY);
            return saved ? JSON.parse(saved) : {};
        } catch (e) {
            return {};
        }
    });

    const [crateLayouts, setCrateLayouts] = useState(() => {
        try { return JSON.parse(localStorage.getItem('inventory_3d_unlocated_box_layout_v1') || '{}'); }
        catch (e) { return {}; }
    });
    // 隔間牆布局：{ 倉庫: [{ id, name, x, z, length, height, rotation }] }
    const [wallLayouts, setWallLayouts] = useState(() => {
        try { return JSON.parse(localStorage.getItem('inventory_3d_partition_walls_v1') || '{}'); }
        catch (e) { return {}; }
    });
    const layoutsLoadedRef = useRef(false);
    const layoutsSaveTimerRef = useRef(null);

    useEffect(() => {
        try {
            localStorage.setItem(RACK_LAYOUT_STORAGE_KEY, JSON.stringify(rackLayouts));
            localStorage.setItem('inventory_3d_unlocated_box_layout_v1', JSON.stringify(crateLayouts));
            localStorage.setItem('inventory_3d_partition_walls_v1', JSON.stringify(wallLayouts));
        } catch (e) {}
    }, [rackLayouts, crateLayouts, wallLayouts]);

    // 布局雲端同步：啟動時雲端優先；雲端空白時把本機布局上傳；之後變更自動存雲端
    useEffect(() => {
        (async () => {
            try {
                const json = await getLayouts();
                if (json.status === 'success' && json.data) {
                    // 合併雲端與本機，避免雲端空白欄位覆蓋本機既有布局；同名以雲端為準
                    const mergedRack = { ...rackLayouts, ...(json.data.rackLayouts || {}) };
                    const mergedCrate = { ...crateLayouts, ...(json.data.crateLayouts || {}) };
                    const mergedWall = { ...wallLayouts, ...(json.data.wallLayouts || {}) };
                    setRackLayouts(mergedRack);
                    setCrateLayouts(mergedCrate);
                    setWallLayouts(mergedWall);
                    if (JSON.stringify(mergedRack) !== JSON.stringify(json.data.rackLayouts || {}) ||
                        JSON.stringify(mergedCrate) !== JSON.stringify(json.data.crateLayouts || {}) ||
                        JSON.stringify(mergedWall) !== JSON.stringify(json.data.wallLayouts || {})) {
                        await saveLayouts({ rackLayouts: mergedRack, crateLayouts: mergedCrate, wallLayouts: mergedWall });
                    }
                } else if (json.status === 'success') {
                    await saveLayouts({ rackLayouts, crateLayouts, wallLayouts });
                }
            } catch (e) {
                // 後端尚未重新部署或離線時，維持本機布局
            } finally {
                layoutsLoadedRef.current = true;
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (!layoutsLoadedRef.current) return undefined;
        clearTimeout(layoutsSaveTimerRef.current);
        layoutsSaveTimerRef.current = setTimeout(() => {
            saveLayouts({ rackLayouts, crateLayouts, wallLayouts }).catch(() => {});
        }, 900);
        return () => clearTimeout(layoutsSaveTimerRef.current);
    }, [rackLayouts, crateLayouts, wallLayouts]);

    const [logFilter, setLogFilter] = useState({ keyword: '', date: '', type: '', category: '' });
    const [categoryFilter, setCategoryFilter] = useState('');

    const [customOrder, setCustomOrder] = useState(() => {
        const saved = localStorage.getItem('inventory_sort_order');
        return saved ? JSON.parse(saved) : [];
    });
    const [batchCart, setBatchCart] = useState(() => {
        const savedCart = localStorage.getItem('inventory_cart');
        return savedCart ? JSON.parse(savedCart) : [];
    });
    const [globalSettings, setGlobalSettings] = useState(() => {
        const savedSettings = localStorage.getItem('inventory_settings');
        return savedSettings ? JSON.parse(savedSettings) : { type: 'IN', modifier: '', customDate: getCurrentDateTime() };
    });
    const [isTimeManual, setIsTimeManual] = useState(false);

    const [quickItem, setQuickItem] = useState({ barcode: '', name: '', qty: 1, warehouse: '', location: '', position: '', minStock: 5, note: '', category: '' });

    const fileInputRef = useRef(null);
    const listRef = useRef(null);
    const [editingIndex, setEditingIndex] = useState(null);
    const [editItem, setEditItem] = useState(null);

    useEffect(() => { loadData(); }, []);
    useEffect(() => { localStorage.setItem('inventory_cart', JSON.stringify(batchCart)); }, [batchCart]);
    useEffect(() => { localStorage.setItem('inventory_settings', JSON.stringify(globalSettings)); }, [globalSettings]);
    useEffect(() => { localStorage.setItem('inventory_sort_order', JSON.stringify(customOrder)); }, [customOrder]);

    useEffect(() => {
        if (isTimeManual) return undefined;
        const updateTime = () => {
            const next = getCurrentDateTime();
            setGlobalSettings(prev => (prev.customDate === next ? prev : { ...prev, customDate: next }));
        };
        updateTime();
        const timer = setInterval(updateTime, 30000);
        return () => clearInterval(timer);
    }, [isTimeManual]);

    useEffect(() => {
        if (page === 'list' && viewMode === 'card' && listRef.current && !search && inventory.length > 0) {
            const sortable = new Sortable(listRef.current, {
                animation: 250, handle: '.drag-handle', ghostClass: 'sortable-ghost', dragClass: 'sortable-drag', delay: 100, delayOnTouchOnly: true,
                onEnd: (evt) => {
                    const newOrder = Array.from(listRef.current.children).map(child => child.getAttribute('data-id')).filter(Boolean);
                    setCustomOrder(newOrder);
                }
            });
            return () => sortable.destroy();
        }
    }, [page, viewMode, search, inventory]);

    const uniqueOptions = useMemo(() => {
        const invWarehouses = inventory.map(i => i.倉庫).filter(Boolean);
        const customWarehouses = Object.keys(rackLayouts).filter(k => !rackLayouts[k]?.deleted).map(k => k.split('__')[0]).filter(Boolean);
        const warehouses = [...new Set([...invWarehouses, ...customWarehouses])];

        // 位置預設提供「左、中、右」並合併既有資料中的位置
        const defaultPositions = ['左', '中', '右'];
        const invPositions = inventory.map(i => i.位置).filter(Boolean);
        const positions = [...new Set([...defaultPositions, ...invPositions])];

        const names = [...new Set(inventory.map(i => i.品名).filter(Boolean))];
        const allTags = inventory.flatMap(i => parseTags(i.分類));
        const logTags = logs.flatMap(l => parseTags(l.分類));
        const uniqueCategories = [...new Set([...allTags, ...logTags])].sort();
        return { warehouses, positions, names, categories: uniqueCategories };
    }, [inventory, logs, rackLayouts]);

    const groupedInventory = useMemo(() => {
        const grouped = {};
        inventory.forEach(item => {
            const key = item.品名;
            if (!grouped[key]) {
                grouped[key] = {
                    品名: item.品名,
                    總數量: 0,
                    警戒值: parseInt(item.警戒值 || 0),
                    分類: item.分類 || '',
                    details: []
                };
            }
            grouped[key].總數量 += parseInt(item.數量 || 0);
            if (item.分類 && item.分類.length > grouped[key].分類.length) {
                grouped[key].分類 = item.分類;
            }
            grouped[key].details.push(item);
        });
        let result = Object.values(grouped);
        if (customOrder.length > 0) {
            result.sort((a, b) => {
                const indexA = customOrder.indexOf(a.品名);
                const indexB = customOrder.indexOf(b.品名);
                if (indexA === -1 && indexB === -1) return 0;
                if (indexA === -1) return 1;
                if (indexB === -1) return -1;
                return indexA - indexB;
            });
        }
        return result;
    }, [inventory, customOrder]);

    const inventoryTagsMap = useMemo(() => {
        const map = {};
        groupedInventory.forEach(g => {
            map[g.品名] = parseTags(g.分類);
        });
        return map;
    }, [groupedInventory]);

    const loadData = async (forceUpdate = false) => {
        const cachedInventory = localStorage.getItem('inventory_cache');
        if (cachedInventory && !forceUpdate) {
            setInventory(JSON.parse(cachedInventory));
            setSyncStatus('syncing');
        } else {
            setLoading(true);
        }
        try {
            const json = await getInventory();
            if (json.status === 'success') {
                setInventory(json.data);
                localStorage.setItem('inventory_cache', JSON.stringify(json.data));
                setSyncStatus('synced');
                setTimeout(() => setSyncStatus('idle'), 3000);
            } else { setSyncStatus('error'); }
        } catch (e) {
            setSyncStatus('error');
            if (!cachedInventory) Swal.fire("連線錯誤", "無法讀取資料", "error");
        }
        setLoading(false);
    };

    const loadLogs = async () => {
        setLoading(true);
        setSyncStatus('syncing');
        try {
            const json = await getLogs();
            if (json.status === 'success') {
                 setLogs(json.data);
                 setSyncStatus('synced'); setTimeout(() => setSyncStatus('idle'), 3000);
            } else { setSyncStatus('error'); }
        } catch (e) { setSyncStatus('error'); }
        setLoading(false);
    };

    const handleRefreshLogs = () => { setLogFilter({ keyword: '', date: '', type: '', category: '' }); loadLogs(); };

    const handleRefreshInventory = () => {
        setSearch('');
        setCategoryFilter('');
        loadData(true);
    };

    // 從 3D 層架儲位點擊快速跳轉到出入庫作業並自動帶入欄位
    const handleQuickNavigateToForm = (actionType, item) => {
        setGlobalSettings(prev => ({ ...prev, type: actionType }));
        setQuickItem({
            barcode: '',
            name: item.品名 || '',
            qty: 1,
            warehouse: item.倉庫 || '',
            location: item.地點 || '',
            position: item.位置 || '',
            minStock: item.警戒值 || 5,
            note: '',
            category: item.分類 || ''
        });
        setPage('form');
    };

    const countSerials = (str) => !str ? 1 : (str.split(/[\n,]+/).filter(s => s.trim() !== "").length || 1);

    const handleFileImport = (e) => {
        const file = e.target.files[0]; if(!file) return;
        const reader = new FileReader();
        reader.onload = async (evt) => {
            const XLSX = await import('xlsx');
                    const wb = XLSX.read(evt.target.result, { type: 'binary' });
            const data = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
            if(data.length) Swal.fire({ title: '確認匯入', text: `共 ${data.length} 筆`, showCancelButton: true }).then(r => r.isConfirmed && (async () => {
                setLoading(true);
                const formatted = data.map(r => ({ name: r['品名'], qty: r['數量'], warehouse: r['倉庫'], location: r['地點'], position: r['位置'], barcode: r['序號'], note: r['備註'], minStock: r['警戒值'], category: r['分類'], type: 'IN', qtyChange: r['數量'] }));
                try {
                    await postBatchUpdate({ modifier: '匯入作業', customDate: getCurrentDateTime(), batchData: formatted });
                    Swal.fire('成功', `已匯入 ${formatted.length} 筆`, 'success');
                    loadData(true);
                } catch (e) {
                    Swal.fire('匯入失敗', e.message || '後端處理失敗', 'error');
                }
                setLoading(false);
            })());
        };
        reader.readAsBinaryString(file);
    };

    const handleCameraScan = (code) => {
        setQuickItem(prev => {
            const newBarcode = prev.barcode ? `${prev.barcode},${code}` : code;
            let updateData = {};
            if (!prev.name) {
                const item = inventory.find(i => { const serials = i.序號 ? String(i.序號).split(',') : []; return serials.includes(code); });
                if (item) updateData = { name: item.品名, warehouse: item.倉庫, location: item.地點, position: item.位置, minStock: item.警戒值, category: item.分類 };
            }
            return { ...prev, barcode: newBarcode, qty: countSerials(newBarcode), ...updateData };
        });
    };

    const handleFetchCloudScans = async () => {
        setLoading(true);
        try {
            const json = await getTempScans();
            if (json.status === 'success' && json.data && json.data.length > 0) {
                const codes = [...new Set(json.data.map(c => String(c).trim()).filter(Boolean))];
                setQuickItem(prev => {
                    const existing = prev.barcode ? prev.barcode.split(',').map(c => c.trim()).filter(Boolean) : [];
                    const combined = [...new Set([...existing, ...codes])].join(',');
                    let updateData = {};
                    if (!prev.name) {
                        const item = inventory.find(i => {
                            const serials = i.序號 ? String(i.序號).split(',').map(x => x.trim()) : [];
                            return codes.some(c => serials.includes(c));
                        });
                        if (item) updateData = { name: item.品名, warehouse: item.倉庫, location: item.地點, position: item.位置, minStock: item.警戒值, category: item.分類 };
                    }
                    return { ...prev, barcode: combined, qty: countSerials(combined), ...updateData };
                });
                Swal.fire('成功', `已匯入 ${codes.length} 筆 QRbot 掃描序號，試算表暫存已清除`, 'success');
            } else { Swal.fire('提示', 'TempScan 目前沒有待匯入的 QRbot 掃描資料', 'info'); }
        } catch (e) { Swal.fire('錯誤', '無法抓取雲端資料', 'error'); }
        setLoading(false);
    };

    const handleQuickInputNameChange = (val) => {
        const matched = inventory.filter(i => i.品名 === val);
        let update = { name: val };
        if(matched.length > 0) {
            update = { ...update, warehouse: matched[0].倉庫, location: matched[0].地點, position: matched[0].位置, minStock: matched[0].警戒值, category: matched[0].分類 };
        }
        setQuickItem(prev => ({...prev, ...update}));
    };

    const handleAddQuickItemToCart = () => {
        if(!quickItem.name && !quickItem.barcode) return Swal.fire('提示', '請輸入名稱或條碼', 'info');
        if (globalSettings.type === 'SET' && !quickItem.name && !quickItem.barcode) return Swal.fire('錯誤', '盤點模式必須輸入品名或序號', 'warning');
        setBatchCart(prev => [{ ...quickItem, name: quickItem.name || '', qty: globalSettings.type === 'SET' ? (quickItem.qty ?? 0) : (quickItem.qty || 1), warehouse: quickItem.warehouse || '', minStock: quickItem.minStock ?? 5, category: quickItem.category || '' }, ...prev]);
        setQuickItem({ barcode: '', name: '', qty: 1, warehouse: '', location: '', position: '', minStock: 5, note: '', category: '' });
    };

    const handleRemoveItem = (i) => setBatchCart(p => p.filter((_, idx) => idx !== i));
    const handleEditItem = (i) => { setEditingIndex(i); setEditItem({ ...batchCart[i] }); };
    const handleSaveEdit = () => { setBatchCart(p => { const n=[...p]; n[editingIndex]=editItem; return n; }); setEditingIndex(null); };

    const onEditNameChange = (val) => {
        const matched = inventory.filter(i => i.品名 === val);
        let update = { name: val };
        if(matched.length > 0) update = { ...update, warehouse: matched[0].倉庫, location: matched[0].地點, position: matched[0].位置, minStock: matched[0].警戒值, category: matched[0].分類 };
        setEditItem({...editItem, ...update});
    };

    const handleBatchSubmit = async () => {
        if (batchCart.length === 0) return;
        setLoading(true);
        setSyncStatus('syncing');
        const payload = batchCart.map(item => ({ ...item, type: globalSettings.type, qtyChange: globalSettings.type === 'IN' ? item.qty : (globalSettings.type === 'OUT' ? -item.qty : item.qty), qty: item.qty }));
        try {
            await postBatchUpdate({ modifier: globalSettings.modifier, customDate: globalSettings.customDate, batchData: payload });
            Swal.fire({ icon: 'success', title: '完成', timer: 1500, showConfirmButton: false });
            setBatchCart([]);
            loadData(true);
        } catch (e) {
            Swal.fire('錯誤', e.message || '連線失敗，購物車已保留', 'error');
            setSyncStatus('error');
        }
        setLoading(false);
    };

    const exportData = (data, title) => {
        if (!data.length) return Swal.fire("無資料可匯出");
        const header = Object.keys(data[0]).join(",");
        const rows = data.map(obj => Object.values(obj).map(v => `"${v}"`).join(","));
        const csv = "\uFEFF" + [header, ...rows].join("\n");
        const a = document.createElement('a'); a.href = 'data:text/csv;charset=utf-8,' + encodeURI(csv); a.download = `${title}.csv`; a.click();
    };

    const filteredGroupedInventory = groupedInventory.filter(g => {
        const itemTags = parseTags(g.分類);
        const dummyItem = {
            品名: g.品名,
            分類: g.分類,
            數量: g.總數量,
            警戒值: g.警戒值,
            序號: g.details.map(d => d.序號).join(' '),
            倉庫: g.details.map(d => d.倉庫).join(' '),
            地點: g.details.map(d => d.地點).join(' '),
            位置: g.details.map(d => d.位置).join(' '),
            備註: g.details.map(d => d.備註).join(' ')
        };
        return (!search.trim() || fuzzyMatchItem(dummyItem, '', search)) && (!categoryFilter || itemTags.includes(categoryFilter));
    });

    // 告警以每一列（倉庫/地點）為單位，避免同品名其他地點庫存把低庫存蓋掉
    const lowStockItems = inventory.filter(i => parseInt(i.數量 || 0) < parseInt(i.警戒值 || 0));
    const lowStockGroups = lowStockItems.map(i => ({
        品名: i.品名, 總數量: parseInt(i.數量 || 0), 警戒值: parseInt(i.警戒值 || 0),
        分類: i.分類 || '', details: [i]
    }));
    const lowStockItemsForExport = lowStockItems;

    const processedLogs = useMemo(() => {
        return logs.map(log => {
            const displayTags = inventoryTagsMap[log.品名] || parseTags(log.分類);
            return { ...log, displayTags };
        });
    }, [logs, inventoryTagsMap]);

    const filteredLogs = processedLogs.filter(log => {
        const sn = log.序號 || log.相關序號 || '';
        const matchKeyword = !logFilter.keyword.trim() || fuzzyMatchItem({ 品名: log.品名, 序號: sn }, '', logFilter.keyword);
        const logDateStr = new Date(log.時間).toISOString().slice(0, 10);
        const matchDate = !logFilter.date || logDateStr === logFilter.date;
        const matchType = !logFilter.type || log.類型 === logFilter.type;
        const matchCategory = !logFilter.category || log.displayTags.includes(logFilter.category);
        return matchKeyword && matchDate && matchType && matchCategory;
    });

    const navItems = [
        { id: 'list', icon: 'fa-cubes', label: '3D 倉庫' },
        { id: 'alert', icon: 'fa-triangle-exclamation', label: '庫存告警' },
        { id: 'form', icon: 'fa-pen-to-square', label: '出入庫作業' },
        { id: 'history', icon: 'fa-clock-rotate-left', label: '異動紀錄' }
    ];

    return (
        <div className="min-h-screen bg-gray-50 flex flex-col md:flex-row text-gray-800">

            {/* 桌面側邊欄 */}
            <aside className="hidden md:flex flex-col w-60 bg-slate-900 text-white h-screen sticky top-0 shadow-2xl z-40 flex-shrink-0 border-r border-slate-800">
                <div className="p-5 border-b border-slate-800 flex items-center gap-3">
                    <div className="bg-amber-500 text-slate-950 p-2 rounded-xl shadow">
                        <i className="fa-solid fa-boxes-stacked text-lg"></i>
                    </div>
                    <div>
                        <h1 className="text-lg font-bold tracking-tight">3D 庫存系統</h1>
                        <span className="text-[10px] font-mono-code text-amber-400">WEBGL WAREHOUSE</span>
                    </div>
                </div>
                <nav className="flex-1 p-3.5 space-y-2">
                    {navItems.map(item => (
                        <button key={item.id} onClick={() => { setPage(item.id); if(item.id === 'history') loadLogs(); }} className={`w-full flex items-center p-3 rounded-xl transition-all ${page === item.id ? 'bg-amber-500 text-slate-950 font-bold shadow-lg' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>
                            <i className={`fa-solid ${item.icon} w-6 text-center text-base`}></i>
                            <span className="ml-2.5 text-sm">{item.label}</span>
                            {item.id === 'alert' && lowStockGroups.length > 0 && (
                                <span className={`ml-auto text-[10px] px-2 py-0.5 rounded-full font-bold ${page === item.id ? 'bg-slate-950 text-amber-400' : 'bg-red-500 text-white'}`}>
                                    {lowStockGroups.length}
                                </span>
                            )}
                        </button>
                    ))}
                </nav>
                <div className="p-5 border-t border-slate-800 text-center">
                    <div className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-[10px] uppercase tracking-widest ${syncStatus === 'synced' ? 'bg-green-500/10 text-green-500' : 'bg-amber-500/10 text-amber-400'}`}>
                        <span className={`w-2 h-2 rounded-full ${syncStatus === 'synced' ? 'bg-green-500' : 'bg-amber-400 animate-pulse'}`}></span>
                        {syncStatus === 'synced' ? 'Google Sheets 已同步' : '雲端連線就緒'}
                    </div>
                </div>
            </aside>

            {/* 主內容區 */}
            <main className="flex-1 flex flex-col min-w-0 bg-slate-100 relative h-screen overflow-hidden">

                {/* 手機版 Header */}
                <div className="md:hidden bg-slate-900 text-white p-3.5 sticky top-0 z-20 shadow flex justify-between items-center flex-none border-b border-slate-800">
                    <h1 className="font-bold text-base flex items-center gap-2">
                        <span className="bg-amber-500 text-slate-950 px-1.5 py-0.5 rounded text-xs font-black">3D</span>
                        <span>倉庫庫存系統</span>
                        {syncStatus !== 'idle' && (
                            <span className="ml-2 sync-indicator text-slate-300">
                                <span className={`sync-dot ${syncStatus}`}></span>
                            </span>
                        )}
                    </h1>
                    {loading && <div className="loader"></div>}
                </div>

                {/* 桌面版 Topbar */}
                <div className="hidden md:flex bg-slate-900 text-white px-6 py-3 shadow-sm justify-between items-center border-b border-slate-800 flex-none">
                    <div className="font-bold text-base flex items-center gap-2">
                        <span>{page === 'list' ? '3D 倉庫層架空間視覺化' : page === 'alert' ? '低庫存安全告警' : page === 'form' ? '批量出入庫作業' : '雲端異動紀錄'}</span>
                        <span className="text-[10px] font-mono-code bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1.5 py-0.5 rounded">LIVE SYNC</span>
                    </div>
                    <div className="flex items-center gap-4">
                        {loading && <div className="loader"></div>}
                        <div className="text-xs font-mono-code text-slate-400">{getCurrentDateTime().replace('T', ' ')}</div>
                    </div>
                </div>

                {/* 內容區域 */}
                <div className={`flex-1 overflow-y-auto flex flex-col relative ${page === 'list' && viewMode === '3d' ? 'p-2 md:p-4 pb-24 md:pb-4' : 'p-3 md:p-6 pb-28 md:pb-6'}`}>

                    {scanning && <Suspense fallback={null}><Scanner onScan={handleCameraScan} onClose={() => { setScanning(false); setPage('form'); }} /></Suspense>}
                    <input type="file" ref={fileInputRef} onChange={handleFileImport} className="hidden" accept=".xlsx,.xls,.csv" />

                    {editingIndex !== null && editItem && (
                        <div className="fixed inset-0 bg-black bg-opacity-50 z-[60] flex items-center justify-center p-4">
                            <div className="bg-white rounded-xl w-full max-w-sm p-5 space-y-4 shadow-xl">
                                <h3 className="font-bold text-lg border-b pb-2">編輯項目</h3>
                                <div><label className="text-xs font-bold text-gray-500">品名</label><input list="list-names" className="w-full p-2 border rounded" value={editItem.name} onChange={e => onEditNameChange(e.target.value)} /></div>

                                {globalSettings.type !== 'OUT' && (
                                    <div><label className="text-xs font-bold text-gray-500">分類標籤</label><TagEditor tagsString={editItem.category} onChange={val => setEditItem({...editItem, category: val})} /></div>
                                )}

                                <div><label className="text-xs font-bold text-gray-500">序號</label><textarea rows="2" className="w-full p-2 border rounded text-sm font-mono" value={editItem.barcode} onChange={e => setEditItem({...editItem, barcode: e.target.value, qty: countSerials(e.target.value) })}></textarea></div>
                                <div className="flex gap-2"><div className="flex-1"><label className="text-xs font-bold text-gray-500">數量</label><input type="number" className="w-full p-2 border rounded text-center font-bold" value={editItem.qty} onChange={e => setEditItem({...editItem, qty: parseInt(e.target.value)||0})} /></div><div className="flex-1"><label className="text-xs font-bold text-gray-500">警戒值</label><input type="number" className="w-full p-2 border rounded text-center" value={editItem.minStock} onChange={e => setEditItem({...editItem, minStock: parseInt(e.target.value)||0})} /></div></div>
                                <div className="grid grid-cols-3 gap-2 text-sm">
                                    <div><input list="list-warehouses" placeholder="倉庫" className="w-full p-2 border rounded" value={editItem.warehouse} onChange={e => setEditItem({...editItem, warehouse: e.target.value})} /></div>
                                    <div><input type="text" placeholder="地點 (如 A架)" className="w-full p-2 border rounded" value={editItem.location} onChange={e => setEditItem({...editItem, location: e.target.value})} /></div>
                                    <div><input list="list-positions" placeholder="位置" className="w-full p-2 border rounded" value={editItem.position} onChange={e => setEditItem({...editItem, position: e.target.value})} /></div>
                                </div>
                                <input placeholder={globalSettings.type === 'OUT' ? "使用地點" : "備註"} className="w-full p-2 border rounded text-sm" value={editItem.note} onChange={e => setEditItem({...editItem, note: e.target.value})} />
                                <div className="flex gap-3 pt-2"><button onClick={() => setEditingIndex(null)} className="flex-1 py-2 bg-gray-100 hover:bg-gray-200 rounded-lg text-gray-700 font-bold">取消</button><button onClick={handleSaveEdit} className="flex-1 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg shadow font-bold">確定儲存</button></div>
                            </div>
                        </div>
                    )}

                    <datalist id="list-names">{uniqueOptions.names.map((v, i) => <option key={i} value={v} />)}</datalist>
                    <datalist id="list-warehouses">{uniqueOptions.warehouses.map((v, i) => <option key={i} value={v} />)}</datalist>
                    <datalist id="list-positions">{uniqueOptions.positions.map((v, i) => <option key={i} value={v} />)}</datalist>
                    <datalist id="list-categories">{uniqueOptions.categories.map((v, i) => <option key={i} value={v} />)}</datalist>

                    {page === 'list' && (
                        <div className="space-y-2.5 flex-1 flex flex-col">
                            {/* 頂部模糊搜尋與視圖切換列 */}
                            <div className="flex flex-wrap gap-2 items-center bg-slate-900 p-2 rounded-2xl shadow-md border border-slate-800">
                                <div className="relative flex-1 min-w-[200px]">
                                    <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-2.5 text-amber-400 text-sm"></i>
                                    <input
                                        type="text"
                                        placeholder="模糊搜尋品名、序號、地點或層架儲位..."
                                        className="w-full pl-9 pr-8 py-1.5 bg-slate-950 border border-slate-700 rounded-xl text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none focus:border-amber-500"
                                        value={search}
                                        onChange={e => setSearch(e.target.value)}
                                    />
                                    {search && (
                                        <button onClick={() => setSearch('')} className="absolute right-2.5 top-2 text-slate-400 hover:text-white text-xs">
                                            <i className="fa-solid fa-circle-xmark"></i>
                                        </button>
                                    )}
                                </div>

                                <select className="py-1.5 px-2.5 border border-slate-700 rounded-xl bg-slate-950 font-medium text-slate-200 text-xs sm:text-sm hidden sm:block" value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}>
                                    <option value="">所有標籤</option>
                                    {uniqueOptions.categories.map((c, i) => <option key={i} value={c}>{c}</option>)}
                                </select>

                                {/* 3D 層架 / 卡片清單 切換開關 */}
                                <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800">
                                    <button
                                        onClick={() => setViewMode('3d')}
                                        className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${viewMode === '3d' ? 'bg-amber-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        <i className="fa-solid fa-cube"></i> 3D層架
                                    </button>
                                    <button
                                        onClick={() => setViewMode('card')}
                                        className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${viewMode === 'card' ? 'bg-blue-600 text-white shadow' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        <i className="fa-solid fa-grip"></i> 清單
                                    </button>
                                </div>

                                <button onClick={handleRefreshInventory} className="bg-slate-800 border border-slate-700 text-slate-200 px-3 py-1.5 rounded-xl hover:bg-slate-700 transition text-xs" title="重整並清空搜尋"><i className="fa-solid fa-rotate-right"></i></button>
                                <button onClick={() => fileInputRef.current.click()} className="bg-purple-600 text-white px-3 py-1.5 rounded-xl shadow hover:bg-purple-700 text-xs font-bold flex items-center gap-1.5" title="匯入 Excel / CSV"><i className="fa-solid fa-file-import"></i><span>匯入</span></button>
                                <button onClick={() => exportData(inventory, '庫存')} className="bg-emerald-600 text-white px-3 py-1.5 rounded-xl shadow hover:bg-emerald-700 text-xs" title="匯出"><i className="fa-solid fa-file-export"></i></button>
                            </div>

                            <select className="w-full p-2 border rounded-xl shadow-sm bg-white font-medium text-gray-700 text-xs sm:hidden" value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}>
                                <option value="">所有標籤過濾</option>
                                {uniqueOptions.categories.map((c, i) => <option key={i} value={c}>{c}</option>)}
                            </select>

                            {/* 模式一：3D 層架視覺化模式 */}
                            {viewMode === '3d' && (
                                <Suspense fallback={<div className="flex-1 min-h-[480px] flex items-center justify-center text-slate-500 font-bold">載入 3D 檢視器…</div>}>
                                <Warehouse3DViewer
                                    inventory={inventory}
                                    search={search}
                                    setSearch={setSearch}
                                    categoryFilter={categoryFilter}
                                    onQuickNavigateToForm={handleQuickNavigateToForm}
                                    rackLayouts={rackLayouts}
                                    setRackLayouts={setRackLayouts}
                                    onInventoryChanged={loadData}
                                    crateLayouts={crateLayouts}
                                    setCrateLayouts={setCrateLayouts}
                                    wallLayouts={wallLayouts}
                                    setWallLayouts={setWallLayouts}
                                />
                                </Suspense>
                            )}

                            {/* 模式二：傳統卡片清單模式 */}
                            {viewMode === 'card' && (
                                <>
                                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4" ref={listRef}>
                                        {filteredGroupedInventory.map((group, idx) => {
                                            const tags = parseTags(group.分類);
                                            return (
                                            <div key={group.品名} data-id={group.品名} className="bg-white p-4 rounded-xl shadow-sm border relative overflow-hidden flex flex-col hover:border-blue-300 transition-colors">
                                                <div className="flex justify-between items-start border-b pb-2 mb-2">
                                                    <div className="flex items-center gap-2">
                                                        {!search && <i className="fa-solid fa-grip-lines text-gray-300 cursor-grab drag-handle py-2"></i>}
                                                        <div>
                                                            <h3 className="font-bold text-gray-800 text-lg line-clamp-2">{group.品名}</h3>
                                                            {tags.length > 0 && (
                                                                <div className="flex flex-wrap gap-1 mt-1">
                                                                    {tags.map(t => <span key={t} className="text-[10px] bg-indigo-50 text-indigo-600 px-2 py-0.5 rounded border border-indigo-100 font-bold">{t}</span>)}
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                    <div className="text-right flex-shrink-0 ml-2">
                                                        <div className={`text-3xl font-bold ${group.總數量 < group.警戒值 ? 'text-red-600' : 'text-blue-600'}`}>{group.總數量}</div>
                                                        {group.總數量 < group.警戒值 && <span className="text-xs bg-red-100 text-red-600 px-1 rounded font-bold">低於: {group.警戒值}</span>}
                                                    </div>
                                                </div>
                                                <div className="space-y-2 flex-1 overflow-y-auto max-h-48 custom-scrollbar">
                                                    {group.details.map((detail, dIdx) => (
                                                        <div key={dIdx} className="text-sm text-gray-600 bg-gray-50 p-2 rounded border border-gray-100">
                                                            <div className="flex justify-between items-start">
                                                                <div className="flex items-start gap-2"><i className="fa-solid fa-map-pin text-gray-400 mt-1"></i><span className="font-medium break-all">{[detail.倉庫, detail.地點, detail.位置].filter(Boolean).join(' / ') || '未指定位置'}</span></div>
                                                                <span className="font-bold bg-white px-2 rounded border border-gray-200 text-gray-700 flex-shrink-0">x{detail.數量}</span>
                                                            </div>
                                                            {detail.序號 && <div className="text-xs text-gray-500 mt-1 ml-5 break-all font-mono"><i className="fa-solid fa-barcode mr-1"></i>{detail.序號}</div>}
                                                            {detail.備註 && <div className="text-xs text-gray-400 mt-1 ml-5 break-all"><i className="fa-solid fa-comment mr-1"></i>{detail.備註}</div>}
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )})}
                                    </div>
                                    {filteredGroupedInventory.length === 0 && <div className="text-center text-gray-400 mt-20"><i className="fa-solid fa-box-open text-4xl mb-3 block text-gray-300"></i>無匹配庫存項目</div>}
                                </>
                            )}
                        </div>
                    )}

                    {page === 'alert' && (
                        <div className="space-y-4 max-w-5xl mx-auto w-full flex-1">
                            <div className="flex justify-between items-center p-4 bg-red-50 rounded-xl border border-red-100 shadow-sm">
                                <h2 className="font-bold text-red-700 text-lg flex items-center"><i className="fa-solid fa-triangle-exclamation mr-3 text-2xl"></i> 低庫存警示 ({lowStockGroups.length} 項)</h2>
                                <div className="flex gap-2">
                                    <button onClick={handleRefreshInventory} className="bg-white text-red-600 border border-red-200 px-4 py-2 rounded-lg hover:bg-red-50 shadow-sm" title="重整"><i className="fa-solid fa-rotate-right"></i></button>
                                    <button onClick={() => exportData(lowStockItemsForExport, '低庫存報表')} className="bg-red-600 text-white px-4 py-2 rounded-lg shadow hover:bg-red-700 font-bold" title="匯出"><i className="fa-solid fa-file-export mr-2"></i></button>
                                </div>
                            </div>
                            {lowStockGroups.length === 0 && (
                                <div className="text-center py-10 bg-white rounded-xl border border-dashed border-gray-300 text-gray-500 font-bold">
                                    目前沒有低於警戒值的品項
                                </div>
                            )}
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                {lowStockGroups.map((group, idx) => {
                                    const tags = parseTags(group.分類);
                                    return (
                                    <div key={idx} className="bg-white p-4 rounded-xl shadow-sm border-l-4 border-red-500 flex flex-col">
                                        <div className="flex justify-between items-center mb-2 pb-2 border-b border-gray-100">
                                            <div>
                                                <h3 className="font-bold text-gray-800 text-lg">{group.品名}</h3>
                                                {tags.length > 0 && <div className="flex gap-1 mt-1">{tags.map(t=><span key={t} className="inline-block text-[10px] bg-red-50 text-red-600 px-2 py-0.5 rounded border border-red-100 font-bold">{t}</span>)}</div>}
                                            </div>
                                            <div className="text-right"><span className="text-3xl font-black text-red-600">{group.總數量}</span><div className="text-xs text-gray-400 font-bold">警戒: {group.警戒值}</div></div>
                                        </div>
                                        <div className="space-y-1 flex-1 overflow-y-auto max-h-40 custom-scrollbar">
                                            {group.details.map((detail, dIdx) => (
                                                <div key={dIdx} className="text-sm text-gray-600 flex justify-between bg-red-50 p-2 rounded"><span className="font-medium">{[detail.倉庫, detail.地點, detail.位置].filter(Boolean).join(' / ')}</span><span className="font-bold">x{detail.數量}</span></div>
                                            ))}
                                        </div>
                                    </div>
                                )})}
                            </div>
                        </div>
                    )}

                    {page === 'form' && (
                        <div className="flex flex-col flex-1 max-w-3xl mx-auto w-full relative">
                            {/* 上方表單 */}
                            <div className="bg-white p-3 md:p-8 rounded-xl shadow-sm border border-gray-100 space-y-3 md:space-y-4 mb-3 md:mb-5 flex-none">

                                {/* 電腦版模式選擇 */}
                                <div className="hidden md:flex gap-4">
                                    {['IN', 'OUT', 'SET'].map(t => (
                                        <button key={t} onClick={() => setGlobalSettings({...globalSettings, type: t})} className={`flex-1 py-3 rounded-lg font-bold text-sm transition-all flex items-center justify-center gap-2 ${globalSettings.type === t ? (t==='IN'?'bg-blue-600 text-white':t==='OUT'?'bg-orange-600 text-white':'bg-purple-600 text-white') + ' shadow-lg scale-105' : 'text-gray-400 hover:bg-gray-100'}`}>
                                            <i className={`fa-solid ${t==='IN'?'fa-arrow-right-to-bracket':t==='OUT'?'fa-arrow-right-from-bracket':'fa-list-check'}`}></i>{t==='IN'?'入庫':t==='OUT'?'出庫':'盤點'}
                                        </button>
                                    ))}
                                </div>

                                {/* 手機版模式選擇 */}
                                <div className="md:hidden grid grid-cols-3 gap-2 p-1 bg-gray-100 rounded-lg">
                                    <button onClick={() => setGlobalSettings({...globalSettings, type: 'IN'})} className={`py-2 rounded-md font-bold text-sm ${globalSettings.type === 'IN' ? 'bg-blue-600 text-white shadow' : 'text-gray-500'}`}>入庫</button>
                                    <button onClick={() => setGlobalSettings({...globalSettings, type: 'OUT'})} className={`py-2 rounded-md font-bold text-sm ${globalSettings.type === 'OUT' ? 'bg-orange-600 text-white shadow' : 'text-gray-500'}`}>出庫</button>
                                    <button onClick={() => setGlobalSettings({...globalSettings, type: 'SET'})} className={`py-2 rounded-md font-bold text-sm ${globalSettings.type === 'SET' ? 'bg-purple-600 text-white shadow' : 'text-gray-500'}`}>盤點</button>
                                </div>

                                {/* 日期選擇 (獨立一排) */}
                                <div className="flex gap-1 w-full">
                                    <input type="datetime-local" className="flex-1 p-2 md:p-3 border rounded-lg bg-gray-50 text-xs md:text-sm min-w-0" value={globalSettings.customDate} onChange={e => { setIsTimeManual(true); setGlobalSettings({...globalSettings, customDate: e.target.value}); }} />
                                    <button onClick={() => { setIsTimeManual(false); setGlobalSettings({...globalSettings, customDate: getCurrentDateTime()}); }} className="px-3 bg-gray-200 rounded-lg text-gray-600 hover:bg-gray-300" title="重設為現在時間"><i className="fa-solid fa-rotate-left"></i></button>
                                </div>

                                {/* 異動者 (獨立一排) */}
                                <input type="text" placeholder="異動者 (操作人員)" className="w-full p-2 md:p-3 border rounded-lg bg-gray-50 text-xs md:text-sm" value={globalSettings.modifier} onChange={e => setGlobalSettings({...globalSettings, modifier: e.target.value})} />

                                {/* 快速輸入區 */}
                                <div className="p-3 md:p-4 bg-slate-50 rounded-lg border border-slate-200 space-y-2 md:space-y-3">
                                    <div className="flex gap-2">
                                        <div className="relative flex-1 flex">
                                            <textarea rows="1" placeholder="掃描或輸入序號..." className="w-full p-2 md:p-3 border rounded-l-lg text-xs md:text-sm font-mono focus:ring-2 focus:ring-blue-500 outline-none resize-none overflow-hidden h-[36px] md:h-11 leading-[20px] md:leading-5" value={quickItem.barcode} onChange={e => setQuickItem({...quickItem, barcode: e.target.value, qty: countSerials(e.target.value)})} onInput={(e) => { e.target.style.height = 'auto'; e.target.style.height = (e.target.scrollHeight) + 'px'; }}></textarea>
                                            <button onClick={handleFetchCloudScans} className="px-2.5 md:px-3 bg-sky-600 text-white rounded-r-lg hover:bg-sky-700 transition flex items-center justify-center gap-1.5 shadow-sm text-xs font-bold whitespace-nowrap" title="匯入 QRbot 掃描到 TempScan 的序號（匯入後自動刪除暫存）"><i className="fa-solid fa-cloud-arrow-down"></i><span>QRbot 匯入</span></button>
                                        </div>
                                        <input type="number" className="w-14 md:w-16 p-2 border rounded-lg text-center font-bold text-sm md:text-lg bg-white" value={quickItem.qty} onChange={e => setQuickItem({...quickItem, qty: parseInt(e.target.value)||0})} />
                                    </div>

                                    <div className="flex gap-2">
                                        <input list="list-names" placeholder="品名 (輸入或選單)" className="flex-1 p-2 border rounded-lg text-xs md:text-sm bg-white" value={quickItem.name} onChange={e => handleQuickInputNameChange(e.target.value)} />
                                        {globalSettings.type === 'IN' && <input type="number" placeholder="警戒" className="w-16 md:w-20 p-2 border rounded-lg text-xs md:text-sm text-center bg-white" value={quickItem.minStock} onChange={e => setQuickItem({...quickItem, minStock: parseInt(e.target.value)||0})} />}
                                    </div>

                                    {globalSettings.type !== 'OUT' && (
                                        <TagEditor tagsString={quickItem.category} onChange={val => setQuickItem({...quickItem, category: val})} />
                                    )}

                                    <div className="grid grid-cols-3 gap-2">
                                        <input list="list-warehouses" placeholder="倉庫" className="p-2 border rounded text-xs md:text-sm bg-white" value={quickItem.warehouse} onChange={e => setQuickItem({...quickItem, warehouse: e.target.value})} />
                                        <input type="text" placeholder="地點 (如 A架)" className="p-2 border rounded text-xs md:text-sm bg-white" value={quickItem.location} onChange={e => setQuickItem({...quickItem, location: e.target.value})} />
                                        <input list="list-positions" placeholder="位置 (如 3層-左)" className="p-2 border rounded text-xs md:text-sm bg-white" value={quickItem.position} onChange={e => setQuickItem({...quickItem, position: e.target.value})} />
                                    </div>
                                    <div>
                                        <input placeholder={globalSettings.type === 'OUT' ? "使用地點" : "備註"} className="w-full p-2 border rounded text-xs md:text-sm bg-white" value={quickItem.note} onChange={e => setQuickItem({...quickItem, note: e.target.value})} />
                                    </div>
                                    <button onClick={handleAddQuickItemToCart} className="w-full py-2 bg-blue-600 text-white rounded-lg font-bold shadow hover:bg-blue-700 transition text-sm md:text-base"><i className="fa-solid fa-plus mr-2"></i>加入清單</button>
                                </div>
                            </div>

                            {/* 下方清單 */}
                            <div className="flex-1 overflow-y-auto pb-24 space-y-2 min-h-[250px] custom-scrollbar pr-1">
                                {batchCart.map((item, idx) => {
                                    const tags = parseTags(item.category);
                                    return (
                                    <div key={idx} className="bg-white p-2.5 md:p-3 rounded-lg shadow-sm border border-gray-100 flex items-center justify-between group hover:border-blue-300 transition-colors cursor-pointer" onClick={() => handleEditItem(idx)}>
                                        <div className="flex-1 mr-3 min-w-0">
                                            <div className="font-bold text-gray-800 text-sm md:text-base flex flex-wrap items-center gap-1 mb-1 truncate">
                                                {item.name || <span className="text-red-400 italic">未輸入名稱</span>}
                                                {tags.map(t => <span key={t} className="text-[10px] bg-indigo-50 text-indigo-600 px-1.5 py-0.5 rounded border border-indigo-100">{t}</span>)}
                                            </div>
                                            <div className="text-[11px] md:text-xs text-gray-500 truncate font-mono">{item.barcode}</div>
                                            <div className="text-[11px] md:text-xs text-gray-400 mt-0.5 truncate">{[item.warehouse, item.location, item.position].filter(Boolean).join(' / ')}</div>
                                            {item.note && <div className="text-[11px] md:text-xs text-gray-500 mt-1 truncate"><i className={`fa-solid ${globalSettings.type === 'OUT' ? 'fa-location-dot' : 'fa-comment'} mr-1`}></i>{item.note}</div>}
                                        </div>
                                        <div className="flex items-center gap-2 md:gap-3 flex-shrink-0">
                                            <div className={`text-lg md:text-xl font-bold ${globalSettings.type === 'IN' ? 'text-blue-600' : globalSettings.type === 'OUT' ? 'text-orange-600' : 'text-purple-600'}`}>{globalSettings.type === 'SET' ? '盤:' : 'x'}{item.qty}</div>
                                            <button onClick={(e) => { e.stopPropagation(); handleRemoveItem(idx); }} className="w-7 h-7 md:w-8 md:h-8 rounded-full bg-gray-100 text-gray-400 hover:bg-red-100 hover:text-red-500 flex items-center justify-center transition"><i className="fa-solid fa-trash text-xs"></i></button>
                                        </div>
                                    </div>
                                )})}
                                {batchCart.length === 0 && <div className="text-center text-gray-300 py-6 md:py-10"><i className="fa-solid fa-basket-shopping text-5xl md:text-6xl mb-3 block"></i>清單是空的</div>}
                            </div>

                            {batchCart.length > 0 && (
                                <div className="fixed bottom-20 md:bottom-8 left-4 right-4 md:left-60 md:right-8 md:w-96 z-20 flex justify-center">
                                    <button onClick={handleBatchSubmit} className={`w-full max-w-lg py-3.5 md:py-4 rounded-xl text-white font-bold shadow-2xl text-base md:text-lg flex items-center justify-center gap-3 transition transform active:scale-95 ${globalSettings.type === 'IN' ? 'bg-gradient-to-r from-blue-600 to-blue-500' : globalSettings.type === 'OUT' ? 'bg-gradient-to-r from-orange-600 to-orange-500' : 'bg-gradient-to-r from-purple-600 to-purple-500'}`}><i className="fa-solid fa-paper-plane"></i> 確認送出 ({batchCart.length} 筆)</button>
                                </div>
                            )}
                        </div>
                    )}

                    {page === 'history' && (
                        <div className="p-2 md:p-4 space-y-4 max-w-5xl mx-auto w-full pb-20 flex-1">
                            <div className="bg-white p-3 md:p-4 rounded-xl shadow-sm mb-4 space-y-3">
                                <div className="flex items-center justify-between">
                                    <h2 className="font-bold text-gray-700 text-lg">異動紀錄</h2>
                                    <div className="flex gap-2">
                                        <button onClick={handleRefreshLogs} className="w-8 h-8 md:w-9 md:h-9 bg-blue-100 text-blue-600 rounded-lg flex items-center justify-center hover:bg-blue-200"><i className="fa-solid fa-rotate-right"></i></button>
                                        <button onClick={() => exportData(logs, '紀錄')} className="w-8 h-8 md:w-9 md:h-9 bg-green-100 text-green-600 rounded-lg flex items-center justify-center hover:bg-green-200"><i className="fa-solid fa-file-export"></i></button>
                                    </div>
                                </div>
                                <div className="flex gap-2">
                                    <div className="relative flex-1">
                                        <i className="fa-solid fa-magnifying-glass absolute left-3 top-2.5 md:top-3 text-gray-400 text-sm"></i>
                                        <input type="text" placeholder="品名或序號..." className="pl-8 w-full p-2 border rounded-lg text-xs md:text-sm bg-gray-50" value={logFilter.keyword} onChange={e => setLogFilter({...logFilter, keyword: e.target.value})} />
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                                    <select className="p-2 border rounded-lg text-xs md:text-sm bg-gray-50 font-medium text-gray-700 col-span-2 md:col-span-1" value={logFilter.category} onChange={e => setLogFilter({...logFilter, category: e.target.value})}>
                                        <option value="">所有標籤</option>
                                        {uniqueOptions.categories.map((c, i) => <option key={i} value={c}>{c}</option>)}
                                    </select>
                                    <select className="p-2 border rounded-lg text-xs md:text-sm bg-gray-50" value={logFilter.type} onChange={e => setLogFilter({...logFilter, type: e.target.value})}>
                                        <option value="">全部類型</option><option value="IN">入庫</option><option value="OUT">出庫</option><option value="SET">盤點</option>
                                    </select>
                                    <input type="date" className="p-2 border rounded-lg text-xs md:text-sm bg-gray-50" value={logFilter.date} onChange={e => setLogFilter({...logFilter, date: e.target.value})} />
                                </div>
                            </div>

                            <div className="space-y-3">{filteredLogs.map((log, idx) => (
                                <div key={idx} className={`bg-white p-3 rounded-lg shadow-sm border-l-4 ${log.類型 === 'IN' ? 'border-blue-500' : log.類型 === 'OUT' ? 'border-orange-500' : 'border-purple-500'} flex flex-col gap-1`}>
                                    <div className="flex justify-between items-start">
                                        <div className="flex-1 min-w-0 mr-2">
                                            <div className="font-bold text-sm md:text-lg text-gray-800 break-words flex items-center flex-wrap gap-1">
                                                {log.品名}
                                                {log.displayTags.map(t => <span key={t} className="text-[10px] bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded border border-slate-200 font-normal">{t}</span>)}
                                            </div>
                                            <div className="text-[11px] md:text-xs text-gray-500 mt-1">{new Date(log.時間).toLocaleString()}</div>
                                        </div>
                                        <div className="text-right flex-shrink-0">
                                            <span className={`block font-bold text-base md:text-lg ${log.類型 === 'IN' ? 'text-blue-600' : log.類型 === 'OUT' ? 'text-orange-600' : 'text-purple-600'}`}>{log.變動數量 > 0 ? '+' : ''}{log.變動數量}</span>
                                            <span className="text-[10px] md:text-xs text-gray-400">餘 {log.結餘}</span>
                                        </div>
                                    </div>
                                    <div className="text-[11px] md:text-sm text-gray-600 bg-gray-50 p-1.5 rounded mt-1 flex justify-between items-center">
                                        <span><i className="fa-solid fa-user mr-1 text-gray-400"></i> {log.異動者 || '未填寫'}</span>
                                        <span className={`px-2 py-0.5 rounded text-[10px] md:text-xs font-bold ${log.類型 === 'IN' ? 'bg-blue-100 text-blue-600' : log.類型 === 'OUT' ? 'bg-orange-100 text-orange-600' : 'bg-purple-100 text-purple-600'}`}>
                                            {log.類型.includes('盤點') ? '盤點' : log.類型 === 'IN' ? '入庫' : '出庫'}
                                        </span>
                                    </div>
                                    {(log.倉庫 || log.地點 || log.位置) && (<div className="text-[11px] md:text-xs text-gray-500 flex items-center gap-1 mt-1 truncate"><i className="fa-solid fa-map-pin text-gray-400"></i>{[log.倉庫, log.地點, log.位置].filter(Boolean).join(' / ')}</div>)}
                                    {(log.序號 || log.相關序號) && (<div className="text-[11px] md:text-xs text-gray-500 mt-1 border-t pt-1 border-dashed border-gray-200 break-all font-mono"><i className="fa-solid fa-barcode mr-1 text-gray-400"></i>SN: {log.序號 || log.相關序號}</div>)}
                                    {(log.類型 !== 'OUT' && log.備註) && (<div className="text-[11px] md:text-xs text-gray-500 mt-1 flex items-start gap-1 bg-gray-50 p-1.5 rounded break-words"><i className="fa-solid fa-circle-info text-blue-400 mr-1 mt-0.5 flex-shrink-0"></i><span className="font-semibold mr-1 flex-shrink-0">備註:</span><span>{log.備註}</span></div>)}
                                    {(log.類型 === 'OUT' && log.使用地點) && (<div className="text-[11px] md:text-xs text-gray-500 mt-1 flex items-start gap-1 bg-gray-50 p-1.5 rounded break-words"><i className="fa-solid fa-location-dot text-orange-400 mr-1 mt-0.5 flex-shrink-0"></i><span className="font-semibold mr-1 flex-shrink-0">使用地點:</span><span>{log.使用地點}</span></div>)}
                                </div>
                            ))}
                            {filteredLogs.length === 0 && <div className="text-center text-gray-400 mt-10"><i className="fa-regular fa-folder-open text-4xl mb-3 block text-gray-300"></i>無符合條件的紀錄</div>}
                            </div>
                        </div>
                    )}

                </div>

                <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-slate-900 border-t border-slate-800 flex justify-around py-2.5 text-[10px] font-black text-slate-400 z-[50] shadow-[0_-10px_20px_-5px_rgba(0,0,0,0.25)] pb-5">
                    {navItems.map(item => (
                        <button key={item.id} onClick={() => { setPage(item.id); if(item.id === 'history') loadLogs(); }} className={`flex flex-col items-center transition-all ${page === item.id ? 'text-amber-400 scale-105' : 'text-slate-400'}`}>
                            <div className={`w-8 h-8 rounded-xl flex items-center justify-center mb-1 ${page === item.id ? 'bg-amber-500 text-slate-950 shadow-lg' : 'bg-slate-800'}`}>
                                <i className={`fa-solid ${item.icon} text-sm`}></i>
                            </div>
                            <span>{item.label}</span>
                        </button>
                    ))}
                </nav>
            </main>
        </div>
    );
};

export default App;
