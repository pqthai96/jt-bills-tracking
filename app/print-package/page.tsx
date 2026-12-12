"use client";

import React, {memo, useCallback, useDeferredValue, useEffect, useMemo, useState} from "react";
import axios from "axios";
import {useRouter} from "next/navigation";
import {ArrowLeft, Package, Plus, Loader2, Copy, Check, Search, RotateCcw} from "lucide-react";
import {PACKAGE_CODES} from "@/lib/packageCode";

const API_URL = "https://jmsgw.jtexpress.vn/esscustomer/printPackage/print";
const STORAGE_KEY = "BAG_CODES";
const TOKEN_KEY = "YL_TOKEN";

type Bag = (typeof PACKAGE_CODES)[number];
type Codes = Record<string, string[]>;

// Chưa có response mẫu: chỉnh lại hàm này theo cấu trúc thật.
function extractCode(body: any): string | null {
    const data = body?.data;
    const first = Array.isArray(data) ? data[0] : Array.isArray(data?.list) ? data.list[0] : data;
    if (typeof first === "string") return first.startsWith("http") ? null : first;
    return first?.packageCode || first?.packageNo || first?.packageNumber || first?.billCode || null;
}

async function requestCode(bag: Bag): Promise<string> {
    const {data} = await axios.post(API_URL, bag.payload, {
        headers: {authToken: localStorage.getItem(TOKEN_KEY) || "", lang: "VN", langType: "VN"},
    });
    const code = extractCode(data);
    if (!code) {
        console.log("printPackage response:", data);
        throw new Error(`Không đọc được mã: ${JSON.stringify(data).slice(0, 300)}`);
    }
    return String(code);
}

async function copyText(text: string) {
    if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return;
    }
    // Dự phòng khi tool chạy qua http nội bộ
    const el = document.createElement("textarea");
    el.value = text;
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    el.remove();
    if (!ok) throw new Error("copy failed");
}

type BagRowProps = {
    bag: Bag;
    codes?: string[];
    loading: boolean;
    error?: string;
    onGenerate: (bag: Bag) => void;
};

// memo: chỉ hàng có dữ liệu thay đổi mới render lại
const BagRow = memo(function BagRow({bag, codes, loading, error, onGenerate}: BagRowProps) {
    const [copied, setCopied] = useState(-1);

    const handleCopy = async (index: number, code: string) => {
        try {
            await copyText(code);
            setCopied(index);
            setTimeout(() => setCopied((c) => (c === index ? -1 : c)), 1500);
        } catch {
            alert("Không sao chép được, hãy bôi đen mã để copy.");
        }
    };

    return (
        <div className="px-5 py-4 flex items-start gap-4">
            <span className="w-12 shrink-0 text-lg font-extrabold text-slate-800 leading-9">{bag.packageCode}</span>

            <button onClick={() => onGenerate(bag)} disabled={loading}
                    className="h-9 w-28 shrink-0 flex items-center justify-center gap-1.5 bg-slate-700 hover:bg-slate-800 disabled:opacity-40 text-white rounded-xl font-semibold text-sm">
                {loading
                    ? <Loader2 className="w-4 h-4 animate-spin"/>
                    : <>Generate</>}
            </button>

            <div className="flex-1 min-w-0 flex flex-wrap items-center gap-2">
                {codes?.map((code, i) => (
                    <span key={i}
                          className="h-9 flex items-center gap-1 pl-3 pr-1 bg-slate-50 border border-slate-200 rounded-xl font-mono text-sm font-bold text-slate-700">
                        {code}
                        <button onClick={() => handleCopy(i, code)} aria-label={`Sao chép ${code}`} title="Sao chép"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50">
                            {copied === i
                                ? <Check className="w-4 h-4 text-emerald-600"/>
                                : <Copy className="w-4 h-4"/>}
                        </button>
                    </span>
                ))}
                {error && <span className="text-xs text-red-600 break-all">{error}</span>}
            </div>
        </div>
    );
});

export default function PackageCodePage() {
    const router = useRouter();
    const [codes, setCodes] = useState<Codes | null>(null); // null = chưa đọc localStorage
    const [loading, setLoading] = useState<Record<string, boolean>>({});
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [query, setQuery] = useState("");
    const deferredQuery = useDeferredValue(query);

    useEffect(() => {
        if (!localStorage.getItem(TOKEN_KEY)) {
            router.push("/");
            return;
        }
        try {
            setCodes(JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"));
        } catch {
            // Dữ liệu lưu bị hỏng thì bắt đầu trống
            setCodes({});
        }
    }, [router]);

    useEffect(() => {
        if (codes) localStorage.setItem(STORAGE_KEY, JSON.stringify(codes));
    }, [codes]);

    const filteredBags = useMemo(() => {
        const q = deferredQuery.trim().toLowerCase();
        if (!q) return PACKAGE_CODES;
        return PACKAGE_CODES.filter((bag) => String(bag.packageCode).toLowerCase().includes(q));
    }, [deferredQuery]);

    const handleGenerate = useCallback(async (bag: Bag) => {
        const key = String(bag.packageCode);
        setLoading((p) => ({...p, [key]: true}));
        setErrors((p) => ({...p, [key]: ""}));
        try {
            const code = await requestCode(bag);
            setCodes((p) => ({...p, [key]: [...(p?.[key] || []), code]}));
        } catch (e) {
            setErrors((p) => ({...p, [key]: e instanceof Error ? e.message : "Lỗi không xác định"}));
        } finally {
            setLoading((p) => ({...p, [key]: false}));
        }
    }, []);

    const busy = Object.values(loading).some(Boolean);

    const handleReset = () => {
        const hasCodes = Object.keys(codes || {}).length > 0;
        if (hasCodes && !window.confirm("Xóa toàn bộ mã đã tạo?")) return;
        setQuery("");
        setCodes({});
        setErrors({});
    };

    return (
        <div className="min-h-screen bg-slate-50" style={{fontFamily: "Nunito, 'Segoe UI', Arial, sans-serif"}}>
            <style>{`@import url('https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;700;800&display=swap');`}</style>

            <div className="bg-white border-b border-slate-200 sticky top-0 z-20">
                <div className="max-w-5xl mx-auto px-5 h-14 flex items-center gap-3">
                    <button onClick={() => router.push("/")}
                            className="flex items-center gap-1.5 text-slate-400 hover:text-slate-700 text-sm font-semibold">
                        <ArrowLeft className="w-4 h-4"/>Quay lại
                    </button>
                    <div className="w-px h-5 bg-slate-200"/>
                    <div className="w-7 h-7 bg-rose-100 rounded-lg flex items-center justify-center">
                        <Package className="w-3.5 h-3.5 text-rose-600"/>
                    </div>
                    <span className="font-bold text-slate-800 text-sm">Mã bao</span>
                </div>
            </div>

            <div className="max-w-5xl mx-auto px-5 py-8">
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm divide-y divide-slate-100">
                    {/* Hàng tìm kiếm, dính dưới header khi cuộn */}
                    <div className="sticky top-14 z-10 bg-white rounded-t-2xl px-5 py-3 flex items-center gap-3">
                        <div className="relative flex-1">
                            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"/>
                            <input value={query} onChange={(e) => setQuery(e.target.value)}
                                   placeholder="Tìm mã bao..." aria-label="Tìm mã bao"
                                   className="w-full h-9 pl-9 pr-3 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-700 outline-none focus:border-slate-400"/>
                        </div>
                        <button onClick={handleReset} disabled={busy}
                                className="h-9 px-4 shrink-0 flex items-center gap-1.5 border border-slate-200 rounded-xl text-sm font-semibold text-slate-600 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-40">
                            <RotateCcw className="w-4 h-4"/>Reset
                        </button>
                    </div>

                    {filteredBags.map((bag) => {
                        const key = String(bag.packageCode);
                        return (
                            <BagRow key={key} bag={bag} codes={codes?.[key]} loading={!!loading[key]}
                                    error={errors[key]} onGenerate={handleGenerate}/>
                        );
                    })}

                    {filteredBags.length === 0 && (
                        <p className="px-5 py-8 text-center text-sm text-slate-400">
                            Không tìm thấy mã bao “{query.trim()}”.
                        </p>
                    )}
                </div>
            </div>
        </div>
    );
}