/**
 * ==============================================================================
 * كود الحماية بالتوكن السري لجميع مشاريع Google Apps Script (الـ 4 Web Apps)
 * ==============================================================================
 * خطوات التفعيل الآمن (بالترتيب حتى لا يتوقف الموقع):
 * 1. في كل مشروع Apps Script:
 *    Project Settings (الترس) -> Script Properties -> Add script property
 *    - Property: API_TOKEN
 *    - Value:    نفس القيمة السرية التي ستضعها في Vercel كـ APPS_SCRIPT_TOKEN
 * 2. الصق هذا الكود في كل مشروع (من غير تفعيل أولاً: ENFORCE_API_TOKEN = false).
 * 3. أضف المتغيرات في Vercel (Settings -> Environments -> Production):
 *    - APPS_SCRIPT_TOKEN = نفس القيمة السرية
 *    - GAS_MAIN_URL       = رابط Web App الرئيسي
 *    - GAS_STUDENTS_URL   = رابط Web App الطلاب
 *    - GAS_ATTENDANCE_URL = رابط Web App الحضور
 *    - GAS_TEACHERS_URL   = رابط Web App المعلمين
 * 4. ارفع التحديث على GitHub / Vercel وتأكد أن كل الصفحات تعمل.
 * 5. بعد التأكد: غيّر ENFORCE_API_TOKEN إلى true في كل مشروع وأعد النشر (New version).
 */

var ENFORCE_API_TOKEN = false; // اجعلها true بعد ربط الواجهة بـ /api/data

function verifyApiToken_(e, body) {
    if (!ENFORCE_API_TOKEN) return true;
    var expected = PropertiesService.getScriptProperties().getProperty("API_TOKEN") || "";
    if (!expected) return false;

    var received = "";
    if (body && body.token) {
        received = String(body.token).trim();
    } else if (e && e.parameter && e.parameter.token) {
        received = String(e.parameter.token).trim();
    }

    return received === expected;
}

function unauthorizedResponse_() {
    return ContentService
        .createTextOutput(JSON.stringify({ status: "error", message: "Unauthorized: invalid API token" }))
        .setMimeType(ContentService.MimeType.JSON);
}

/*
مثال الاستخدام داخل doGet(e):
function doGet(e) {
    if (!verifyApiToken_(e, null)) return unauthorizedResponse_();
    ... باقي الكود ...
}

مثال الاستخدام داخل doPost(e):
function doPost(e) {
    var data = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (!verifyApiToken_(e, data)) return unauthorizedResponse_();
    ... باقي الكود ...
}
*/
