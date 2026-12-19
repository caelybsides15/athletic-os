// Camera barcode scanner. iOS Safari has no native BarcodeDetector, so frames are decoded with
// zxing-wasm (MIT), whose .wasm file is bundled and cached offline. Manual digit entry is always available.
import { useEffect, useRef, useState } from 'react';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

let prepared: Promise<typeof import('zxing-wasm/reader')> | null = null;
function reader() {
  if (!prepared) {
    prepared = import('zxing-wasm/reader').then((m) => {
      m.prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } });
      return m;
    });
  }
  return prepared;
}

export function Scanner({ onCode }: { onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<'starting' | 'scanning' | 'denied' | 'unavailable'>('starting');
  const [manual, setManual] = useState('');
  const done = useRef(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer = 0;
    let cancelled = false;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setStatus('unavailable'); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      } catch (e) {
        setStatus((e as Error).name === 'NotAllowedError' ? 'denied' : 'unavailable');
        return;
      }
      if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
      const v = video.current!;
      v.srcObject = stream;
      v.setAttribute('playsinline', 'true'); // required on iOS to avoid fullscreen
      await v.play().catch(() => {});
      setStatus('scanning');
      const m = await reader();
      const tick = async () => {
        if (cancelled || done.current) return;
        if (v.videoWidth && ctx) {
          // decode the central band only: faster, and matches where the user aims
          const w = v.videoWidth, h = v.videoHeight;
          const bw = Math.floor(w * 0.9), bh = Math.floor(h * 0.5);
          canvas.width = bw; canvas.height = bh;
          ctx.drawImage(v, (w - bw) / 2, (h - bh) / 2, bw, bh, 0, 0, bw, bh);
          try {
            const res = await m.readBarcodes(ctx.getImageData(0, 0, bw, bh), { formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE'], tryHarder: true, maxNumberOfSymbols: 1 });
            const hit = res.find((r) => r.isValid && r.text);
            if (hit && !done.current) {
              done.current = true;
              navigator.vibrate?.(40);
              // UPC-A is EAN-13 with a leading 0; Open Food Facts stores both forms, prefer 13 digits
              onCode(hit.format === 'UPCA' && hit.text.length === 12 ? `0${hit.text}` : hit.text);
              return;
            }
          } catch { /* keep scanning */ }
        }
        timer = window.setTimeout(tick, 120);
      };
      tick();
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode]);

  return (
    <div className="scanner">
      {(status === 'starting' || status === 'scanning') && <video ref={video} muted playsInline />}
      {status === 'starting' && <p className="small muted">Starting camera…</p>}
      {status === 'scanning' && <p className="small muted">Aim at the barcode, held horizontally in the middle.</p>}
      {status === 'denied' && <p className="small warn">Camera permission was denied. Allow it in Settings → Safari → Camera (or for this home-screen app), or type the digits below.</p>}
      {status === 'unavailable' && <p className="small warn">Camera is not available here. Type the digits below.</p>}
      <div className="row" style={{ marginTop: 8 }}>
        <input inputMode="numeric" placeholder="Or type barcode digits" value={manual} onChange={(e) => setManual(e.target.value.replace(/\D/g, ''))} />
        <button className="primary" disabled={manual.length < 6} onClick={() => { done.current = true; onCode(manual); }}>Look up</button>
      </div>
    </div>
  );
}
