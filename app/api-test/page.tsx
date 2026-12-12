"use client";

import React, {useEffect, useState} from "react";
import axios from "axios";
import {useRouter} from "next/navigation";
import {ArrowLeft, Package, Plus, Loader2, Copy, Check} from "lucide-react";

const API_URL = "https://jmsgw.jtexpress.vn/esscustomer/printPackage/print";
const STORAGE_KEY = "BAG_CODES";

// ─── Danh sách mã bao: packageCode để hiển thị, payload là body gửi lên API ──
const BAGS = [
    {
        packageCode: "410",
        payload: {
            printNum: 1,
            eleType: 1,
            isSameDay: false,
            transportType: "T",
            desSite: "221GW0",
            firstCode: "410",
            packSite: "028M08",
            countryId: "1",
        },
    },
    {
        packageCode: "806",
        payload: {
            printNum: 1,
            eleType: 1,
            isSameDay: false,
            transportType: "T",
            desSite: "028GW6",
            firstCode: "806",
            packSite: "028M08",
            countryId: "1",
        },
    },
];

type Bag = (typeof BAGS)[number];

// Chưa có response mẫu: chỉnh lại hàm này theo cấu trúc thật.
function extractCode(body: any): string | null {
    const data = body?.data;
    const first = Array.isArray(data) ? data[0] : Array.isArray(data?.list) ? data.list[0] : data;
    if (typeof first === "string") return first.startsWith("http") ? null : first;
    return first?.packageCode || first?.packageNo || first?.packageNumber || first?.billCode || null;
}

async function requestCode(bag: Bag): Promise<string> {
    const res = await axios.post(API_URL, bag.payload, {
        headers: {authToken: localStorage.getItem("YL_TOKEN") || "", lang: "VN", langType: "VN"},
    });
    const code = extractCode(res.data);
    if (!code) {
        console.log("printPackage response:", res.data);
        throw new Error(`Không đọc được mã: ${JSON.stringify(res.data).slice(0, 300)}`);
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

export default function PackageCodePage() {
    const router = useRouter();
    const [codes, setCodes] = useState<Record<string, string[]>>({});
    const [loading, setLoading] = useState<Record<string, boolean>>({});
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [copied, setCopied] = useState("");

    useEffect(() => {
        if (!localStorage.getItem("YL_TOKEN")) {
            router.push("/");
            return;
        }
        try {
            setCodes(JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"));
        } catch {
            // Dữ liệu lưu bị hỏng thì bắt đầu trống
        }
    }, [router]);

    const handleGenerate = async (bag: Bag) => {
        const key = bag.packageCode;
        setLoading((p) => ({...p, [key]: true}));
        setErrors((p) => ({...p, [key]: ""}));
        try {
            const code = await requestCode(bag);
            setCodes((p) => {
                const next = {...p, [key]: [...(p[key] || []), code]};
                localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
                return next;
            });
        } catch (e: any) {
            setErrors((p) => ({...p, [key]: e?.message || "Lỗi không xác định"}));
        } finally {
            setLoading((p) => ({...p, [key]: false}));
        }
    };

    const handleCopy = async (id: string, code: string) => {
        try {
            await copyText(code);
            setCopied(id);
            setTimeout(() => setCopied((c) => (c === id ? "" : c)), 1500);
        } catch {
            alert("Không sao chép được, hãy bôi đen mã để copy.");
        }
    };

    return (
        <div className="min-h-screen bg-slate-50" style={{fontFamily: "Nunito, 'Segoe UI', Arial, sans-serif"}}>
            <style>{`@import url('https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;700;800&display=swap');`}</style>

            <div className="bg-white border-b border-slate-200 sticky top-0 z-10">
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
                    {BAGS.map((bag) => {
                        const key = bag.packageCode;
                        return (
                            <div key={key} className="px-5 py-4 flex items-start gap-4">
                                <span className="w-12 shrink-0 text-lg font-extrabold text-slate-800 leading-9">{key}</span>

                                <button onClick={() => handleGenerate(bag)} disabled={loading[key]}
                                        className="h-9 w-28 shrink-0 flex items-center justify-center gap-1.5 bg-slate-700 hover:bg-slate-800 disabled:opacity-40 text-white rounded-xl font-semibold text-sm">
                                    {loading[key]
                                        ? <Loader2 className="w-4 h-4 animate-spin"/>
                                        : <><Plus className="w-4 h-4"/>Generate</>}
                                </button>

                                <div className="flex-1 min-w-0 flex flex-wrap items-center gap-2">
                                    {(codes[key] || []).map((code, i) => {
                                        const id = `${key}-${i}`;
                                        return (
                                            <span key={id}
                                                  className="h-9 flex items-center gap-1 pl-3 pr-1 bg-slate-50 border border-slate-200 rounded-xl font-mono text-sm font-bold text-slate-700">
                                                {code}
                                                <button onClick={() => handleCopy(id, code)} aria-label={`Sao chép ${code}`}
                                                        title="Sao chép"
                                                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50">
                                                    {copied === id
                                                        ? <Check className="w-4 h-4 text-emerald-600"/>
                                                        : <Copy className="w-4 h-4"/>}
                                                </button>
                                            </span>
                                        );
                                    })}
                                    {errors[key] && <span className="text-xs text-red-600 break-all">{errors[key]}</span>}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}