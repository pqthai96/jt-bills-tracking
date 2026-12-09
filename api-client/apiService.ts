import {
    API_ENDPOINTS,
    API_CONFIG
} from "@/lib/constants";
import {
    chunkArray,
    delay,
    parseTerminalDispatchCode,
    processBatchesConcurrently,
    retryApiCall
} from "@/utils/utils";

const axios = require('axios');

export interface BillData {
    billCode: string;

    [key: string]: any;
}

export interface BillWithStatus extends BillData {
    scanTime: string;
    scanTypeName: string;
    scanNetworkCode: string;
    scanByName: string;
    waybillTrackingContent: string;
    // true = không lấy được status của đơn này (đơn vẫn được giữ lại để hiển thị)
    statusMissing?: boolean;
}

export interface BillWithTerminalCode extends BillWithStatus {
    terminalDispatchCode: string;
    terminalPrefix: string;
    terminalRemaining: string;
}

// ─── Progress callback: (đã xong, tổng số) ──────────────────────────────────
export type ProgressCallback = (done: number, total: number) => void;

// Các vòng gọi lại cho mã bị thiếu: batch nhỏ dần, vòng cuối gọi từng mã một
const STATUS_RETRY_ROUNDS = [20, 10, 5, 1];

// ─── API chỉ cho phân trang tối đa 10.000 bản ghi / 1 truy vấn ──────────────
// → chia khoảng thời gian thành nhiều cửa sổ nhỏ, mỗi cửa sổ < 10.000 đơn.
const MAX_WINDOW_RECORDS = 10000;
const MIN_SPLIT_SECONDS  = 60; // cửa sổ nhỏ hơn mức này thì không chia nữa

export interface TimeWindow {
    timeStart: string; // 'YYYY-MM-DD HH:mm:ss'
    timeEnd: string;
    count: number;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

function formatDateTime(d: Date): string {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
        `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function parseDateTime(s: string): Date {
    const [datePart, timePart] = s.split(' ');
    const [y, m, d] = datePart.split('-').map(Number);
    const [hh, mm, ss] = timePart.split(':').map(Number);
    return new Date(y, m - 1, d, hh, mm, ss);
}

export class ApiService {
    private authToken: string;

    constructor(authToken: string) {
        this.authToken = authToken;
    }

    private getHeaders() {
        return {
            authToken: this.authToken,
            lang: 'VN',
            langType: 'VN',
        };
    }

    // Headers riêng cho request dạng form-urlencoded (SUM_DATA, DETAIL_DATA)
    private getFormHeaders() {
        return {
            ...this.getHeaders(),
            'Content-Type': 'application/x-www-form-urlencoded',
        };
    }

    // Build form-urlencoded params, tự bỏ qua field undefined/null
    private buildFormParams(fields: Record<string, string | number | undefined>): URLSearchParams {
        const params = new URLSearchParams();
        Object.entries(fields).forEach(([key, value]) => {
            if (value !== undefined && value !== null) {
                params.append(key, String(value));
            }
        });
        return params;
    }

    // Đếm số đơn trong 1 khoảng thời gian chính xác tới giây
    private async getSumDataRange(timeStart: string, timeEnd: string, agentCode: string): Promise<number> {
        const formParams = this.buildFormParams({
            current: 1,
            size: 20,
            pickFinanceCode: agentCode,
            timeStart,
            timeEnd,
            inputTimeStart: timeStart,
            inputTimeEnd: timeEnd,
            searchTimeType: 1,
            waybillNos: "",
            customerCodes: "",
        });

        const response = await retryApiCall(async () => {
            return await axios.post(API_ENDPOINTS.SUM_DATA, formParams, {
                headers: this.getFormHeaders(),
                timeout: API_CONFIG.REQUEST_TIMEOUT
            });
        });
        return Number(response.data?.data) || 0;
    }

    // Giữ lại để tương thích code cũ
    async getSumData(startTime: string, endTime: string, agentCode: string): Promise<number> {
        return this.getSumDataRange(`${startTime} 00:00:00`, `${endTime} 23:59:59`, agentCode);
    }

    // Chia khoảng thời gian thành các cửa sổ, mỗi cửa sổ < 10.000 đơn
    private async planWindows(timeStart: string, timeEnd: string, agentCode: string): Promise<TimeWindow[]> {
        const count = await this.getSumDataRange(timeStart, timeEnd, agentCode);
        if (count === 0) return [];

        const s = parseDateTime(timeStart);
        const e = parseDateTime(timeEnd);
        const spanSec = Math.floor((e.getTime() - s.getTime()) / 1000);

        // >= MAX: có thể API đã bị cắt ở 10.000 nên coi như chưa đủ, phải chia tiếp
        if (count < MAX_WINDOW_RECORDS || spanSec <= MIN_SPLIT_SECONDS) {
            if (count >= MAX_WINDOW_RECORDS) {
                console.warn(`Cửa sổ ${timeStart} → ${timeEnd} có ${count} đơn nhưng không chia nhỏ hơn được nữa`);
            }
            return [{ timeStart, timeEnd, count }];
        }

        const mid        = new Date(s.getTime() + Math.floor(spanSec / 2) * 1000);
        const rightStart = new Date(mid.getTime() + 1000);

        console.log(`Cửa sổ ${timeStart} → ${timeEnd} có ${count} đơn, chia đôi tại ${formatDateTime(mid)}`);
        const left  = await this.planWindows(timeStart, formatDateTime(mid), agentCode);
        const right = await this.planWindows(formatDateTime(rightStart), timeEnd, agentCode);
        return [...left, ...right];
    }

    // Lấy toàn bộ đơn của các cửa sổ thời gian (mỗi cửa sổ < 10.000 đơn nên phân trang an toàn).
    // API giới hạn cứng 100 bản ghi/lần gọi (tham số `size`) nên phải chia trang.
    async getAllBills(
        windows: TimeWindow[],
        agentCode: string,
        onProgress?: (fetched: number) => void
    ): Promise<BillData[]> {
        const PAGE_SIZE = 100;
        const allBills: BillData[] = [];
        const seen = new Set<string>();

        for (const win of windows) {
            const fetchPage = async (page: number): Promise<BillData[]> => {
                const formParams = this.buildFormParams({
                    current: page,
                    size: PAGE_SIZE,
                    pickFinanceCode: agentCode,
                    timeStart: win.timeStart,
                    timeEnd: win.timeEnd,
                    inputTimeStart: win.timeStart,
                    inputTimeEnd: win.timeEnd,
                    waybillNos: "",
                    customerCodes: "",
                });

                const response = await retryApiCall(async () => {
                    return await axios.post(API_ENDPOINTS.DETAIL_DATA, formParams, {
                        headers: this.getFormHeaders(),
                        timeout: API_CONFIG.REQUEST_TIMEOUT
                    });
                });

                return response.data?.data || [];
            };

            // Gọi tuần tự từng trang để tránh bị rate-limit.
            // CHỈ dừng khi trang rỗng (trang ít hơn PAGE_SIZE chưa chắc là trang cuối).
            const maxPages = Math.ceil(win.count / PAGE_SIZE) + 2;
            for (let page = 1; page <= maxPages; page++) {
                const pageData = await fetchPage(page);
                if (pageData.length === 0) break;

                for (const bill of pageData) {
                    const key = bill.waybillNo;
                    if (key && seen.has(key)) continue;
                    if (key) seen.add(key);
                    allBills.push(bill);
                }
                onProgress?.(allBills.length);

                if (pageData.length < PAGE_SIZE) {
                    console.warn(`getAllBills: cửa sổ ${win.timeStart} trang ${page} chỉ có ${pageData.length}/${PAGE_SIZE} bản ghi`);
                }
            }
        }

        console.log(`getAllBills: fetched ${allBills.length} bills từ ${windows.length} cửa sổ thời gian`);
        return allBills;
    }

    // Gọi STATUS_DATA cho 1 nhóm mã. Lỗi (timeout...) thì chia đôi rồi gọi lại,
    // tới khi nhóm <= STATUS_MIN_SPLIT_SIZE mà vẫn lỗi thì bỏ cuộc (mã sẽ được gọi lại ở vòng bù).
    private async fetchStatusChunk(codes: string[]): Promise<BillWithStatus[]> {
        if (codes.length === 0) return [];

        try {
            const response = await retryApiCall(async () => {
                return await axios.post(API_ENDPOINTS.STATUS_DATA, {
                    current: 1,
                    size: codes.length,
                    billNoList: codes,
                    countryId: "1"
                }, {
                    headers: this.getHeaders(),
                    timeout: API_CONFIG.STATUS_TIMEOUT
                });
            });
            return response.data?.data?.records || [];
        } catch (error) {
            if (codes.length <= API_CONFIG.STATUS_MIN_SPLIT_SIZE) {
                console.error(`Status chunk failed (${codes.length} codes):`, error);
                return [];
            }

            const mid = Math.ceil(codes.length / 2);
            console.warn(`Status chunk of ${codes.length} failed, splitting into ${mid} + ${codes.length - mid}`);
            const left  = await this.fetchStatusChunk(codes.slice(0, mid));
            const right = await this.fetchStatusChunk(codes.slice(mid));
            return [...left, ...right];
        }
    }

    // Lấy status cho TẤT CẢ bill. Kết quả LUÔN có đúng 1 phần tử cho mỗi bill trong billsData
    // (cùng thứ tự). Bill nào không lấy được status thì được điền giá trị rỗng và statusMissing = true.
    // onBatchDone: gọi sau mỗi batch của vòng 1 với số lượng item vừa xong
    async getBillsWithStatus(billsData: BillData[], onBatchDone?: (count: number) => void): Promise<BillWithStatus[]> {
        // Bỏ trùng theo waybillNo nhưng không bỏ bill nào khác
        const uniqueBills: BillData[] = [];
        const seenCodes = new Set<string>();
        for (const bill of billsData) {
            const code = bill.waybillNo;
            if (code) {
                if (seenCodes.has(code)) continue;
                seenCodes.add(code);
            }
            uniqueBills.push(bill);
        }

        const billCodes: string[] = uniqueBills.map(b => b.waybillNo).filter(Boolean);
        console.log('Total bill codes to process:', billCodes.length);

        const resultMap = new Map<string, BillWithStatus>();
        const collect = (records: BillWithStatus[]) => {
            for (const r of records) {
                const key = r?.billCode || (r as any)?.waybillNo;
                if (key) resultMap.set(key, r);
            }
        };

        // ── Vòng 1 ──
        const round1 = async (batch: string[], batchIndex: number): Promise<BillWithStatus[]> => {
            const records = await this.fetchStatusChunk(batch);
            collect(records);
            console.log(`Status batch ${batchIndex + 1}: gửi ${batch.length} mã, nhận ${records.length} record`);
            onBatchDone?.(batch.length);
            return records;
        };

        const firstResults = await processBatchesConcurrently(
            billCodes,
            API_CONFIG.STATUS_BATCH_SIZE,
            round1,
            API_CONFIG.STATUS_CONCURRENT_BATCH,
            API_CONFIG.BATCH_DELAY
        );

        if (firstResults.length > 0 && resultMap.size === 0) {
            console.error('Status records không có field billCode! Mẫu record:', firstResults[0]);
        }
        console.log(`Sau vòng 1: ${resultMap.size}/${billCodes.length} mã có status`);

        // ── Các vòng bù cho mã bị thiếu ──
        for (let r = 0; r < STATUS_RETRY_ROUNDS.length; r++) {
            const missing = billCodes.filter(c => !resultMap.has(c));
            if (missing.length === 0) break;

            const chunkSize = STATUS_RETRY_ROUNDS[r];
            console.warn(`Vòng bù ${r + 1}: còn thiếu ${missing.length} mã, gọi lại với batch ${chunkSize}`);

            await processBatchesConcurrently(
                missing,
                chunkSize,
                async (batch: string[]) => {
                    const records = await this.fetchStatusChunk(batch);
                    collect(records);
                    return records;
                },
                API_CONFIG.STATUS_CONCURRENT_BATCH,
                API_CONFIG.BATCH_DELAY
            );
        }

        const stillMissing = billCodes.filter(c => !resultMap.has(c));
        if (stillMissing.length > 0) {
            console.warn(`⚠ Cuối cùng vẫn thiếu status của ${stillMissing.length} mã (vẫn hiển thị trong bảng):`, stillMissing);
        }
        console.log(`Total status results: ${resultMap.size}/${billCodes.length}`);

        // ── Ghép: mỗi bill gốc đều có 1 dòng kết quả, không bỏ sót ──
        return uniqueBills.map((bill): BillWithStatus => {
            const code = bill.waybillNo || '';
            const rec = code ? resultMap.get(code) : undefined;
            if (rec) {
                return { ...bill, ...rec, billCode: code, statusMissing: false };
            }
            return {
                ...bill,
                billCode: code,
                scanTime: '',
                scanTypeName: '',
                scanNetworkCode: '',
                scanByName: '',
                waybillTrackingContent: '',
                statusMissing: true
            };
        });
    }

    // Get terminal codes with optimized concurrent processing
    // onBatchDone: gọi sau mỗi batch xử lý xong với số lượng item vừa xong
    async getBillsWithTerminalCodes(billsWithStatus: BillWithStatus[], onBatchDone?: (count: number) => void): Promise<BillWithTerminalCode[]> {
        console.log('Getting terminal codes for', billsWithStatus.length, 'bills');

        const processor = async (batch: BillWithStatus[], batchIndex: number): Promise<BillWithTerminalCode[]> => {
            const batchPromises = batch.map(async (bill): Promise<BillWithTerminalCode> => {
                try {
                    const response = await retryApiCall(async () => {
                        return await axios.post(API_ENDPOINTS.ORDER_DETAIL, {
                            waybillNo: bill.billCode,
                            countryId: "1"
                        }, {
                            headers: this.getHeaders(),
                            timeout: API_CONFIG.REQUEST_TIMEOUT
                        });
                    });

                    const terminalDispatchCode = response.data?.data?.details?.terminalDispatchCode || '';
                    const parsed = parseTerminalDispatchCode(terminalDispatchCode);

                    return {
                        ...bill,
                        terminalDispatchCode,
                        terminalPrefix: parsed.prefix,
                        terminalRemaining: parsed.remaining
                    };
                } catch (error) {
                    console.error(`Error loading terminal code for ${bill.billCode}:`, error);
                    return {
                        ...bill,
                        terminalDispatchCode: '',
                        terminalPrefix: '',
                        terminalRemaining: ''
                    };
                }
            });

            const batchResults = await Promise.all(batchPromises);
            console.log(`Terminal codes batch ${batchIndex + 1} completed`);
            onBatchDone?.(batchResults.length);
            return batchResults;
        };

        const results = await processBatchesConcurrently(
            billsWithStatus,
            API_CONFIG.CONCURRENT_BATCH_SIZE,
            processor,
            5,
            API_CONFIG.BATCH_DELAY * 2
        );

        console.log('Total terminal code results:', results.length);
        return results;
    }

    // Main method to get all data with optimized performance
    async getAllBillsData(
        startTime: string,
        endTime: string,
        agentCode: string,
        onProgress?: ProgressCallback
    ): Promise<{
        allBills: BillData[];
        billsWithStatus: BillWithStatus[];
        billsWithTerminalCodes: BillWithTerminalCode[];
    }> {
        try {
            // Step 1: Chia khoảng thời gian thành các cửa sổ < 10.000 đơn
            console.log('Step 1: Planning time windows...');
            const windows = await this.planWindows(`${startTime} 00:00:00`, `${endTime} 23:59:59`, agentCode);
            const takingTotal = windows.reduce((sum, w) => sum + w.count, 0);
            console.log(`Total bills to process: ${takingTotal} (${windows.length} windows)`);

            const totalUnits = Math.max(takingTotal, 1) * 3;
            let doneUnits = 0;
            onProgress?.(0, totalUnits);

            // Step 2: Get all bills
            console.log('Step 2: Getting all bills...');
            const allBills = await this.getAllBills(windows, agentCode, (fetched) => {
                onProgress?.(fetched, totalUnits);
            });
            doneUnits = allBills.length;
            console.log('Retrieved bills:', allBills.length);
            onProgress?.(doneUnits, totalUnits);

            // Step 3: Get status for all bills (luôn trả đủ số dòng như allBills)
            console.log('Step 3: Getting bill statuses...');
            const billsWithStatus = await this.getBillsWithStatus(allBills, (count) => {
                doneUnits += count;
                onProgress?.(doneUnits, totalUnits);
            });
            console.log('Bills with status:', billsWithStatus.length);

            // Step 4: Get terminal codes
            console.log('Step 4: Getting terminal codes...');
            const billsWithTerminalCodes = await this.getBillsWithTerminalCodes(billsWithStatus, (count) => {
                doneUnits += count;
                onProgress?.(doneUnits, totalUnits);
            });
            console.log('Bills with terminal codes:', billsWithTerminalCodes.length);

            return {
                allBills,
                billsWithStatus,
                billsWithTerminalCodes
            };
        } catch (error) {
            console.error('Error in getAllBillsData:', error);
            throw error;
        }
    }
}

// Export a factory function to create API service
export const createApiService = (authToken: string): ApiService => {
    return new ApiService(authToken);
};