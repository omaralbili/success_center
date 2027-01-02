/* ===================================================
   Vercel Serverless Proxy for Google Apps Script (api/data.js)
   يخفي التوكن السري (APPS_SCRIPT_TOKEN) عن المتصفح تماماً
   مع CORS مقفول على دومين السنتر + Rate Limit أساسي لكل IP
   =================================================== */

const ALLOWED_ORIGINS = [
    "https://successcenter.vercel.app",
    "http://localhost:3000",
    "http://localhost:5500",
    "http://127.0.0.1:5500"
];

// Rate limit بسيط في الذاكرة (60 طلب / دقيقة لكل IP)
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_REQ = 60;
const ipHits = new Map();

function checkRateLimit(ip) {
    const now = Date.now();
    const rec = ipHits.get(ip);
    if (!rec || now - rec.start > RATE_WINDOW_MS) {
        ipHits.set(ip, { start: now, count: 1 });
        return true;
    }
    rec.count += 1;
    return rec.count <= RATE_MAX_REQ;
}

function getTargetUrl(target) {
    const map = {
        main: process.env.GAS_MAIN_URL,
        pending: process.env.GAS_PENDING_URL,
        students: process.env.GAS_STUDENTS_URL,
        attendance: process.env.GAS_ATTENDANCE_URL,
        teachers: process.env.GAS_TEACHERS_URL,
        expenses: process.env.GAS_EXPENSES_URL
    };
    return (map[target] || "").trim();
}

const ALLOWED_ACTIONS = {
    main: ["getTransactions", "getSettings", "getTeachers", "getTeacherAccounts", "addTeacher", "deleteTeacher", "addTransaction", "addTransactionsBulk", "deleteTransaction", "saveSettings", "clearDues", "confirmPendingTransaction"],
    pending: ["getPendingTransactions", "addPendingTransaction", "removePendingTransaction", "rejectPendingTransaction"],
    students: ["getStudents", "addStudent", "updateStudent", "deleteStudent"],
    attendance: ["getAttendance", "addAttendance", "updateAttendance", "deleteAttendance"],
    teachers: ["getTeacherAccounts", "createTeacherAccount", "deleteTeacherAccount", "teacherLogin", "getStudentReports", "saveStudentReport", "deleteStudentReport"],
    expenses: ["getExpenses", "addExpense", "updateExpense", "deleteExpense"]
};

function isOriginAllowed(req) {
    const origin = (req.headers.origin || "").toLowerCase();
    const referer = (req.headers.referer || "").toLowerCase();
    const host = (req.headers.host || "").toLowerCase();
    if (origin && ALLOWED_ORIGINS.some(o => origin.startsWith(o))) return true;
    if (referer && ALLOWED_ORIGINS.some(o => referer.startsWith(o))) return true;
    if (!origin && !referer && host && (host.includes("successcenter.vercel.app") || host.includes("localhost") || host.includes("127.0.0.1"))) return true;
    return false;
}

export default async function handler(req, res) {
    const origin = req.headers.origin || "";
    if (origin && ALLOWED_ORIGINS.includes(origin)) {
        res.setHeader("Access-Control-Allow-Origin", origin);
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") {
        return res.status(204).end();
    }

    if (!isOriginAllowed(req)) {
        return res.status(403).json({ status: "error", message: "مصدر الطلب غير مصرح به." });
    }

    const ip = (req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
    if (!checkRateLimit(ip)) {
        return res.status(429).json({ status: "error", message: "تم تجاوز الحد المسموح للطلبات، حاول بعد دقيقة." });
    }

    const token = (process.env.APPS_SCRIPT_TOKEN || "").trim();
    if (!token) {
        return res.status(500).json({ status: "error", message: "إعداد الأمان (APPS_SCRIPT_TOKEN) غير مضبوط على السيرفر." });
    }

    const target = String(req.query?.target || (req.body && req.body.target) || "").trim().toLowerCase();
    const baseUrl = getTargetUrl(target);
    if (!baseUrl) {
        return res.status(400).json({ status: "error", message: "الهدف المطلوب غير صالح أو غير مضبوط على السيرفر." });
    }

    try {
        if (req.method === "GET") {
            const url = new URL(baseUrl);
            Object.entries(req.query || {}).forEach(([k, v]) => {
                if (k !== "target" && k !== "token") {
                    url.searchParams.set(k, String(v));
                }
            });
            url.searchParams.set("token", token);

            const upstream = await fetch(url.toString(), { redirect: "follow" });
            const text = await upstream.text();
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            return res.status(upstream.status).send(text);
        }

        if (req.method === "POST") {
            let rawBody = req.body;
            if (Buffer.isBuffer(rawBody)) {
                rawBody = rawBody.toString("utf8");
            }
            const body = typeof rawBody === "string"
                ? (rawBody.trim() ? JSON.parse(rawBody) : {})
                : { ...(rawBody || {}) };

            delete body.target;
            body.token = token;

            const upstream = await fetch(baseUrl, {
                method: "POST",
                headers: { "Content-Type": "text/plain;charset=utf-8" },
                body: JSON.stringify(body),
                redirect: "follow"
            });
            const text = await upstream.text();
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            return res.status(upstream.status).send(text);
        }

        res.setHeader("Allow", "GET, POST, OPTIONS");
        return res.status(405).json({ status: "error", message: "Method Not Allowed" });
    } catch (err) {
        return res.status(502).json({ status: "error", message: "تعذر الاتصال بقاعدة البيانات." });
    }
}
