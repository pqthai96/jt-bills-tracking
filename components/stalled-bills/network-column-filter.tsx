"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Filter, Search } from 'lucide-react';

interface Props {
    options: string[];
    counts: Record<string, number>;
    selected: string[];
    onChange: (next: string[]) => void;
}

const WIDTH = 256;

export default function NetworkColumnFilter({ options, counts, selected, onChange }: Props) {
    const [open, setOpen] = useState(false);
    const [keyword, setKeyword] = useState('');
    const [pos, setPos] = useState({ top: 0, left: 0 });
    const buttonRef = useRef<HTMLButtonElement>(null);
    const popupRef = useRef<HTMLDivElement>(null);

    const selectedSet = new Set(selected);
    const visible = options.filter(o => o.toLowerCase().includes(keyword.trim().toLowerCase()));
    const isFiltering = options.some(o => !selectedSet.has(o));

    // Dùng position: fixed + portal để popup không bị khung cuộn của bảng cắt mất
    const updatePosition = () => {
        const rect = buttonRef.current?.getBoundingClientRect();
        if (!rect) return;
        const top = rect.bottom + 6;
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - WIDTH - 8));
        setPos(prev => (prev.top === top && prev.left === left ? prev : { top, left }));
    };

    // Chạy sau mỗi lần render: lọc xong bố cục có thể đổi, popup phải bám theo nút
    useLayoutEffect(() => {
        if (open) updatePosition();
    });

    useEffect(() => {
        if (!open) return;
        const onPointerDown = (e: MouseEvent) => {
            const target = e.target as Node;
            if (popupRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
            setOpen(false);
        };
        const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('mousedown', onPointerDown);
        document.addEventListener('keydown', onKeyDown);
        window.addEventListener('resize', updatePosition);
        window.addEventListener('scroll', updatePosition, true);
        return () => {
            document.removeEventListener('mousedown', onPointerDown);
            document.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('resize', updatePosition);
            window.removeEventListener('scroll', updatePosition, true);
        };
    }, [open]);

    const toggle = (value: string) =>
        onChange(selectedSet.has(value) ? selected.filter(v => v !== value) : [...selected, value]);

    // "Tất cả" / "Bỏ chọn" chỉ tác động lên kết quả đang tìm
    const selectVisible = () => onChange(Array.from(new Set([...selected, ...visible])));
    const deselectVisible = () => onChange(selected.filter(v => !visible.includes(v)));

    return (
        <>
            <button
                ref={buttonRef}
                type="button"
                onClick={() => { setKeyword(''); setOpen(v => !v); }}
                title="Lọc theo BC thao tác"
                aria-expanded={open}
                className={`p-1 rounded-md border transition-colors ${
                    isFiltering
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-400 border-slate-200 hover:text-indigo-600 hover:border-indigo-300'
                }`}
            >
                <Filter className="w-3.5 h-3.5" />
            </button>

            {open && createPortal(
                <div
                    ref={popupRef}
                    style={{ top: pos.top, left: pos.left, width: WIDTH }}
                    className="fixed z-50 bg-white border border-slate-200 rounded-xl shadow-xl p-3"
                >
                    <div className="relative mb-2">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                            autoFocus
                            value={keyword}
                            onChange={e => setKeyword(e.target.value)}
                            placeholder="Tìm mã BC..."
                            className="w-full border border-slate-200 rounded-lg pl-8 pr-2 py-1.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-400/40"
                        />
                    </div>
                    <div className="flex justify-between text-xs font-semibold mb-1 px-1">
                        <button type="button" onClick={selectVisible} className="text-indigo-600 hover:text-indigo-800">Chọn tất cả</button>
                        <button type="button" onClick={deselectVisible} className="text-slate-400 hover:text-slate-600">Bỏ chọn</button>
                    </div>
                    <div className="max-h-60 overflow-y-auto">
                        {visible.map(option => (
                            <div key={option} className="group flex items-center gap-2 px-1 rounded-md hover:bg-slate-50">
                                <label className="flex flex-1 items-center gap-2 py-1.5 cursor-pointer text-xs text-slate-700">
                                    <input
                                        type="checkbox"
                                        checked={selectedSet.has(option)}
                                        onChange={() => toggle(option)}
                                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                                    />
                                    <span className="font-semibold">{option}</span>
                                    <span className="text-slate-400">({counts[option] || 0})</span>
                                </label>
                                <button
                                    type="button"
                                    onClick={() => onChange([option])}
                                    className="text-xs font-semibold text-indigo-500 opacity-0 group-hover:opacity-100 focus:opacity-100"
                                >
                                    Chỉ BC này
                                </button>
                            </div>
                        ))}
                        {visible.length === 0 && (
                            <p className="text-xs text-slate-400 text-center py-4">Không có BC phù hợp</p>
                        )}
                    </div>
                </div>,
                document.body
            )}
        </>
    );
}