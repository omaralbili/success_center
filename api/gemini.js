/* ===================================================
   Vercel Serverless Proxy for Gemini API
   يحمي مفتاح Gemini API في متغيرات بيئة السيرفر (Environment Variables)
   ويمنع ظهوره نهائياً في GitHub أو متصفح المستخدم
   =================================================== */

const ALLOWED_MODELS = ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.8-flash"];

function isAllowedOrigin(req) {
    const origin = (req.headers.origin || req.headers.referer || "").toLowerCase();
    if (!origin) return true; // يسمح بطلبات نفس النطاق أو الاختبار المباشر إذا لم يُرسل Origin
    return (
        origin.includes("successcenter.vercel.app") ||
        origin.includes(".vercel.app") ||
        origin.includes("localhost") ||
        origin.includes("127.0.0.1")
    );
}

export default async function handler(req, res) {
    if (req.method !== "POST") {
        res.setHeader("Allow", "POST");
        return res.status(405).json({ status: "error", message: "Method Not Allowed" });
    }

    if (!isAllowedOrigin(req)) {
        return res.status(403).json({ status: "error", message: "مصدر الطلب غير مصرح به." });
    }

    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    if (!apiKey) {
        return res.status(500).json({
            status: "error",
            message: "مفتاح الذكاء الاصطناعي غير مضبوط على السيرفر (GEMINI_API_KEY)."
        });
    }

    try {
        const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
        const contents = body.contents;

        if (!Array.isArray(contents) || contents.length === 0 || contents.length > 10) {
            return res.status(400).json({ status: "error", message: "صيغة الطلب غير صالحة." });
        }

        const payloadStr = JSON.stringify({ contents });
        if (payloadStr.length > 12 * 1024 * 1024) {
            return res.status(413).json({ status: "error", message: "حجم الصورة أو التسجيل الصوتي أكبر من الحد المسموح." });
        }

        let lastError = "تعذر الاتصال بخدمة الذكاء الاصطناعي.";

        for (const model of ALLOWED_MODELS) {
            try {
                const upstream = await fetch(
                    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
                    {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "x-goog-api-key": apiKey
                        },
                        body: payloadStr
                    }
                );

                const data = await upstream.json();
                if (!upstream.ok) {
                    lastError = data?.error?.message || `HTTP ${upstream.status}`;
                    continue;
                }

                const parts = data?.candidates?.[0]?.content?.parts || [];
                const text = parts.map(p => p.text || "").join("\n").trim();
                if (text) {
                    return res.status(200).json({ status: "success", text, model });
                }
                lastError = "لم يرجع الذكاء الاصطناعي رداً نصياً.";
            } catch (err) {
                lastError = err.message || "خطأ في الاتصال بالخادم.";
            }
        }

        return res.status(502).json({ status: "error", message: lastError });
    } catch (_) {
        return res.status(400).json({ status: "error", message: "بيانات الطلب غير صالحة." });
    }
}
