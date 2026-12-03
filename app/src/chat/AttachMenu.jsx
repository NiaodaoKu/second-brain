import React, { useEffect, useRef, useState } from 'react';

const OPTIONS = [
  { id: 'camera', label: '相機', accept: 'image/*', capture: 'environment' },
  { id: 'gallery', label: '相簿', accept: 'image/*' },
  { id: 'file', label: '檔案', accept: 'image/*,application/pdf' },
];

export default function AttachMenu({ disabled, onPick }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const inputRef = useRef(null);
  const [opt, setOpt] = useState(OPTIONS[1]);

  useEffect(() => {
    if (!open) return undefined;
    const close = e => { if (!rootRef.current?.contains(e.target)) setOpen(false); };
    const esc = e => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  const choose = option => {
    setOpt(option);
    setOpen(false);
    setTimeout(() => inputRef.current?.click(), 0);
  };

  return (
    <div className="attach" ref={rootRef}>
      <button type="button" className="attach-btn" aria-label="加入附件" aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen(o => !o)}>
        <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
      </button>
      {open && (
        <div className="attach-menu" role="menu">
          {OPTIONS.map(o => (
            <button key={o.id} type="button" role="menuitem" className="attach-item" onClick={() => choose(o)}>{o.label}</button>
          ))}
        </div>
      )}
      <input
        ref={inputRef} type="file" className="attach-input" tabIndex={-1} aria-hidden="true"
        accept={opt.accept} capture={opt.capture}
        onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) onPick(file); }}
      />
    </div>
  );
}
