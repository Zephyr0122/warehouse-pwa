import React, { useState, useEffect, useRef } from 'react';
import Swal from 'sweetalert2';
import { Html5Qrcode } from 'html5-qrcode';

// === 掃描器元件 ===
const Scanner = ({ onScan, onClose }) => {
    const [lastScanned, setLastScanned] = useState(null);
    const scannerRef = useRef(null);
    const onScanRef = useRef(onScan);

    useEffect(() => { onScanRef.current = onScan; }, [onScan]);

    useEffect(() => {
        const html5QrCode = new Html5Qrcode("reader");
        scannerRef.current = html5QrCode;
        const config = { fps: 10, qrbox: { width: 250, height: 150 }, aspectRatio: 1.0 };

        const startCamera = async () => {
            try {
                await html5QrCode.start({ facingMode: "environment" }, config, (decodedText) => {
                    html5QrCode.pause();
                    setLastScanned(decodedText);
                    if (onScanRef.current) onScanRef.current(decodedText);
                    setTimeout(() => html5QrCode.resume(), 1000);
                }, () => {});
            } catch (err) {
                try {
                    await html5QrCode.start({}, config, (decodedText) => {
                        html5QrCode.pause();
                        setLastScanned(decodedText);
                        if (onScanRef.current) onScanRef.current(decodedText);
                        setTimeout(() => html5QrCode.resume(), 1000);
                    }, () => {});
                } catch (err2) {
                    Swal.fire({ icon: 'error', title: '無法啟動相機', text: '請確認瀏覽器權限。' });
                }
            }
        };
        startCamera();
        return () => {
            if (scannerRef.current && scannerRef.current.isScanning) {
                scannerRef.current.stop().then(() => scannerRef.current.clear()).catch(()=>{});
            }
        };
    }, []);

    return (
        <div className="fixed inset-0 bg-black bg-opacity-95 z-[100] flex flex-col items-center justify-center">
            <div className="relative w-full max-w-md p-4 text-center">
                <h3 className="text-white mb-4 font-bold text-lg">條碼掃描中</h3>
                <div className="relative rounded-lg overflow-hidden shadow-2xl border border-gray-700 bg-black mx-auto">
                    <div id="reader" className="w-full h-72"></div>
                    <div className="scan-line"></div>
                    {lastScanned && (
                        <div className="absolute bottom-0 left-0 right-0 bg-green-600 p-2 text-white font-bold animate-pulse">
                            成功讀取: {lastScanned}
                        </div>
                    )}
                </div>
                <button onClick={onClose} className="mt-8 px-8 py-3 bg-red-600 text-white rounded-full font-bold shadow-lg">關閉掃描儀</button>
            </div>
        </div>
    );
};

export default Scanner;
