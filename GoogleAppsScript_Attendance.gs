/**
 * ==============================================================================
 * كود Google Apps Script — نظام تسجيل الحضور والغياب المتطور
 * الميزات:
 * 1. شيت رئيسي ("الحضور والغياب") + تبويب مستقل تلقائي لكل معلم.
 * 2. منع تكرار تسجيل نفس الطالب لنفس المعلم في نفس اليوم (مع تطبيع الأسماء العربية).
 * 3. ترتيب تلقائي ذكي: التاريخ (الأحدث أولاً) -> الفئة الدراسية -> الصف (بما فيها تأسيس).
 * 4. تلوين تلقائي لحالة الحضور (أخضر فاتح للحاضر / أحمر فاتح للغائب).
 * 5. معالجة دقيقة لكائنات التاريخ والوقت عند القراءة (doGet) وتزامن التعديل والحذف.
 * ==============================================================================
 */
/* global SpreadsheetApp, Utilities, LockService, ContentService */

var ATT_SHEET_NAME = "الحضور والغياب";
var ATT_HEADERS    = [
    "رقم السجل", "اسم الطالب", "المعلم",
    "الفئة الدراسية", "الصف الدراسي",
    "التاريخ", "الوقت", "الحالة", "ملاحظة", "وقت التسجيل"
];

// أوزان الترتيب للفئة الدراسية (العمود D)
var CATEGORY_ORDER = {
    "ابتدائي": 1,
    "ابتدائي لغات": 2,
    "اعدادي": 3,
    "إعدادي": 3,
    "اعدادي لغات": 4,
    "إعدادي لغات": 4,
    "ثانوي": 5,
    "ثانوي لغات": 6
};

// أوزان الترتيب للصفوف الدراسية (العمود E) شاملاً صف "تأسيس"
var GRADE_ORDER = {
    "تأسيس": 0, "تاسيس": 0,
    "الأول": 1, "الاول": 1, 1: 1,
    "الثاني": 2, "الثانى": 2, 2: 2,
    "الثالث": 3, 3: 3,
    "الرابع": 4, 4: 4,
    "الخامس": 5, 5: 5,
    "السادس": 6, 6: 6
};

// ===================================================================
// doPost — إضافة / تعديل / حذف
// ===================================================================
function doPost(e) {
    var _secData = {};
    try { _secData = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (_secErr) {}
    if (!verifyApiToken_(e, _secData)) return unauthorizedResponse_();
    var lock = LockService.getScriptLock();
    var hasLock = false;
    try {
        hasLock = lock.tryLock(15000);
        if (!hasLock) {
            return responseJSON({ status: "error", message: "الخادم مشغول حالياً، يرجى إعادة المحاولة." });
        }

        if (!e || !e.postData || !e.postData.contents) {
            return responseJSON({ status: "error", message: "لا توجد بيانات مرسلة." });
        }

        var ss     = SpreadsheetApp.getActiveSpreadsheet();
        var tz     = ss.getSpreadsheetTimeZone() || "GMT+2";
        var sheet  = getOrCreateAttSheet(ss, ATT_SHEET_NAME);
        var data   = JSON.parse(e.postData.contents);
        var action = (data.action || "").toString().trim();

        // ─────────────────────────────────────────────
        // 1. إضافة سجل حضور جديد (مع منع التكرار في نفس اليوم)
        // ─────────────────────────────────────────────
        if (action === "addAttendance") {
            var sName = (data.studentName || "").toString().trim();
            var tName = (data.teacher     || "").toString().trim();
            var cat   = (data.category    || "").toString().trim();
            var grd   = (data.grade       || "").toString().trim();
            var dtStr = (data.date        || Utilities.formatDate(new Date(), tz, "yyyy-MM-dd")).toString().trim();
            var tmStr = (data.time        || "").toString().trim();
            var stat  = (data.status      || "حاضر").toString().trim();
            var note  = (data.note        || "").toString().trim();

            if (!sName || !tName) {
                return responseJSON({ status: "error", message: "اسم الطالب والمعلم مطلوبان." });
            }

            // فحص منع تكرار تسجيل نفس الطالب لنفس المعلم في نفس اليوم
            if (isDuplicateAttendanceToday(sheet, sName, tName, dtStr, tz)) {
                return responseJSON({
                    status: "success",
                    message: "تم تسجيل حضور الطالب (" + sName + ") مسبقاً اليوم لدى أ/ " + tName + ".",
                    duplicatePrevented: true
                });
            }

            var newId = generateId(tz);
            var nowFormatted = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd HH:mm:ss");
            var rowData = [newId, sName, tName, cat, grd, dtStr, tmStr, stat, note, nowFormatted];

            // إدراج سريع ومرتب في الشيت الرئيسي بدون إعادة بناء الشيت بالكامل
            insertAttendanceRowFast(sheet, rowData, tz);

            // ترحيل سريع ومرتب لتبويب المعلم
            var safeTeacherTab = sanitizeSheetName(tName);
            if (safeTeacherTab && safeTeacherTab !== ATT_SHEET_NAME) {
                var teacherSheet = getOrCreateAttSheet(ss, safeTeacherTab);
                insertAttendanceRowFast(teacherSheet, rowData, tz);
            }

            return responseJSON({
                status:  "success",
                message: "تم حفظ سجل الحضور بنجاح.",
                rowId:   newId
            });
        }

        // ─────────────────────────────────────────────
        // 2. تعديل سجل موجود بواسطة rowId (مع دعم تغيير المعلم)
        // ─────────────────────────────────────────────
        if (action === "updateAttendance") {
            var rowId   = (data.rowId || "").toString().trim();
            var newTeacher = (data.teacher || "").toString().trim();
            var oldTeacher = findTeacherByRowId(sheet, rowId);

            var updated = updateRowInSheet(sheet, rowId, data, tz);
            if (updated) {
                sortAndStyleSheet(sheet, tz);
            }

            var safeOldTab = sanitizeSheetName(oldTeacher);
            var safeNewTab = sanitizeSheetName(newTeacher);

            // إذا تغيّر المعلم: نحذف السجل من تبويب المعلم القديم ونضيفه للجديد
            if (safeOldTab && safeOldTab !== safeNewTab && safeOldTab !== ATT_SHEET_NAME) {
                var oldSheet = ss.getSheetByName(safeOldTab);
                if (oldSheet) deleteRowFromSheet(oldSheet, rowId);
            }

            if (safeNewTab && safeNewTab !== ATT_SHEET_NAME) {
                var targetTeacherSheet = getOrCreateAttSheet(ss, safeNewTab);
                var updatedInTeacher = updateRowInSheet(targetTeacherSheet, rowId, data, tz);
                if (!updatedInTeacher) {
                    var nowFmt = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd HH:mm:ss");
                    targetTeacherSheet.appendRow([
                        rowId,
                        (data.studentName || "").toString().trim(),
                        newTeacher,
                        (data.category    || "").toString().trim(),
                        (data.grade       || "").toString().trim(),
                        (data.date        || "").toString().trim(),
                        (data.time        || "").toString().trim(),
                        (data.status      || "حاضر").toString().trim(),
                        (data.note        || "").toString().trim(),
                        nowFmt
                    ]);
                }
                sortAndStyleSheet(targetTeacherSheet, tz);
            }

            return responseJSON({
                status:  updated ? "success" : "error",
                message: updated ? "تم تعديل السجل بنجاح." : "لم يُعثر على السجل."
            });
        }

        // ─────────────────────────────────────────────
        // 3. حذف سجل بواسطة rowId من الشيت الرئيسي وشيتات المعلمين
        // ─────────────────────────────────────────────
        if (action === "deleteAttendance") {
            var delRowId = (data.rowId || "").toString().trim();
            var deleted  = deleteRowFromSheet(sheet, delRowId);

            var sheets = ss.getSheets();
            for (var s = 0; s < sheets.length; s++) {
                if (sheets[s].getName() !== ATT_SHEET_NAME) {
                    deleteRowFromSheet(sheets[s], delRowId);
                }
            }

            return responseJSON({
                status:  deleted ? "success" : "error",
                message: deleted ? "تم حذف السجل بنجاح." : "لم يُعثر على السجل."
            });
        }

        return responseJSON({ status: "error", message: "إجراء غير معروف: " + action });

    } catch (err) {
        return responseJSON({ status: "error", message: err.toString() });
    } finally {
        if (hasLock) {
            try { lock.releaseLock(); } catch (e) {}
        }
    }
}

// ===================================================================
// doGet — جلب كل سجلات الحضور بتنسيق تاريخ ووقت مضبوط
// ===================================================================
function doGet(e) {
    if (!verifyApiToken_(e, null)) return unauthorizedResponse_();
    try {
        var action = (e && e.parameter && e.parameter.action) ? e.parameter.action : "getAttendance";

        if (action === "getAttendance") {
            var ss    = SpreadsheetApp.getActiveSpreadsheet();
            var tz    = ss.getSpreadsheetTimeZone() || "GMT+2";
            var sheet = ss.getSheetByName(ATT_SHEET_NAME);

            if (!sheet || sheet.getLastRow() <= 1) {
                return responseJSON({ status: "success", records: [] });
            }

            var values  = sheet.getDataRange().getValues();
            var records = [];

            for (var i = 1; i < values.length; i++) {
                var row = values[i];
                if (!row[0]) continue;

                records.push({
                    rowId:       row[0] ? row[0].toString().trim() : "",
                    studentName: row[1] ? row[1].toString().trim() : "",
                    teacher:     row[2] ? row[2].toString().trim() : "",
                    category:    row[3] ? row[3].toString().trim() : "",
                    grade:       row[4] ? row[4].toString().trim() : "",
                    date:        formatDateCell(row[5], tz),
                    time:        formatTimeCell(row[6], tz),
                    status:      row[7] ? row[7].toString().trim() : "",
                    note:        row[8] ? row[8].toString().trim() : "",
                    timestamp:   formatTimestampCell(row[9], tz)
                });
            }

            return responseJSON({ status: "success", records: records });
        }

        return responseJSON({ status: "success", records: [] });

    } catch (err) {
        return responseJSON({ status: "error", message: err.toString() });
    }
}

// ===================================================================
// دوال الترتيب، التنسيق، ومنع التكرار
// ===================================================================

function getAttRowSortWeight(cat, grade) {
    var c = (cat || "").toString().trim();
    var g = (grade || "").toString().trim();
    var wCat = CATEGORY_ORDER[c] || 99;
    var wGrd = (GRADE_ORDER[g] !== undefined) ? GRADE_ORDER[g] : 99;
    return wCat * 1000 + wGrd;
}

/**
 * إدراج سريع ومرتب لسجل حضور واحد دون إعادة فرز وتنسيق الشيت بالكامل
 */
function insertAttendanceRowFast(sheet, rowData, tz) {
    if (!sheet || !rowData) return;
    var lastRow = sheet.getLastRow();
    var cols = rowData.length;
    var statusVal = (rowData[7] || "").toString().trim();
    var rowBg = (statusVal === "غائب") ? "#fef2f2" : ((statusVal === "حاضر") ? "#f0fdf4" : "#ffffff");

    if (lastRow <= 1) {
        var r1 = sheet.getRange(2, 1, 1, cols);
        r1.setValues([rowData]);
        r1.setBackground(rowBg)
          .setFontColor("#0f172a")
          .setFontWeight("normal")
          .setHorizontalAlignment("center")
          .setVerticalAlignment("middle")
          .setWrap(true);
        return;
    }

    var targetDate = formatDateCell(rowData[5], tz);
    var targetWeight = getAttRowSortWeight(rowData[3], rowData[4]);

    // قراءة أعمدة الفئة والصف والتاريخ فقط لتحديد موقع الإدراج الدقيق
    var existingMeta = sheet.getRange(2, 4, lastRow - 1, 3).getValues(); // col D=0, E=1, F=2
    var insertOffset = existingMeta.length; // افتراضياً نهاية الشيت

    for (var i = 0; i < existingMeta.length; i++) {
        var rDate = formatDateCell(existingMeta[i][2], tz);
        if (rDate < targetDate) {
            insertOffset = i;
            break;
        }
        if (rDate === targetDate) {
            var rWeight = getAttRowSortWeight(existingMeta[i][0], existingMeta[i][1]);
            if (targetWeight < rWeight) {
                insertOffset = i;
                break;
            }
        }
    }

    var targetSheetRow = 2 + insertOffset;
    var didInsert = false;
    if (targetSheetRow <= lastRow) {
        sheet.insertRowBefore(targetSheetRow);
        didInsert = true;
    }

    var writeRng = sheet.getRange(targetSheetRow, 1, 1, cols);
    writeRng.setValues([rowData]);
    writeRng.setBackground(rowBg);
    if (!didInsert || targetSheetRow === 2) {
        writeRng.setFontColor("#0f172a")
                .setFontWeight("normal")
                .setHorizontalAlignment("center")
                .setVerticalAlignment("middle")
                .setWrap(true);
    }
}

/**
 * فرز وتلوين الشيت:
 * 1) التاريخ (الأحدث أولاً)
 * 2) الفئة الدراسية (العمود D)
 * 3) الصف الدراسي (العمود E شاملاً تأسيس)
 */
function sortAndStyleSheet(sheet, tz) {
    var lastRow = sheet.getLastRow();
    if (lastRow <= 1) return;

    var lastCol = Math.max(sheet.getLastColumn(), ATT_HEADERS.length);
    var range   = sheet.getRange(2, 1, lastRow - 1, lastCol);
    var values  = range.getValues();

    values.sort(function(a, b) {
        var dateA = formatDateCell(a[5], tz);
        var dateB = formatDateCell(b[5], tz);
        if (dateA !== dateB) {
            return dateA > dateB ? -1 : 1; // الأحدث أولاً
        }

        var catA = (a[3] || "").toString().trim();
        var catB = (b[3] || "").toString().trim();
        var weightCatA = CATEGORY_ORDER[catA] || 99;
        var weightCatB = CATEGORY_ORDER[catB] || 99;
        if (weightCatA !== weightCatB) {
            return weightCatA - weightCatB;
        }

        var gradeA = (a[4] || "").toString().trim();
        var gradeB = (b[4] || "").toString().trim();
        var weightGradeA = (GRADE_ORDER[gradeA] !== undefined) ? GRADE_ORDER[gradeA] : 99;
        var weightGradeB = (GRADE_ORDER[gradeB] !== undefined) ? GRADE_ORDER[gradeB] : 99;
        return weightGradeA - weightGradeB;
    });

    range.setValues(values);

    // تلوين الصفوف حسب الحالة (حاضر / غائب)
    var bgColors = [];
    for (var r = 0; r < values.length; r++) {
        var statusVal = (values[r][7] || "").toString().trim();
        var rowBg = (statusVal === "غائب") ? "#fef2f2" : ((statusVal === "حاضر") ? "#f0fdf4" : "#ffffff");
        var rowCols = [];
        for (var c = 0; c < lastCol; c++) rowCols.push(rowBg);
        bgColors.push(rowCols);
    }

    range.setBackgrounds(bgColors);
    range.setHorizontalAlignment("center");
    range.setVerticalAlignment("middle");
    range.setWrap(true);
}

/**
 * التحقق من عدم تسجيل نفس الطالب لنفس المعلم في نفس اليوم
 */
function isDuplicateAttendanceToday(sheet, studentName, teacherName, dateStr, tz) {
    if (!sheet || sheet.getLastRow() <= 1 || !studentName || !teacherName || !dateStr) return false;
    var normTargetStudent = normalizeArabic(studentName);
    var normTargetTeacher = normalizeArabic(teacherName);
    var targetDate = formatDateCell(dateStr, tz);

    var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 6).getValues();
    for (var i = 0; i < values.length; i++) {
        var rStudent = normalizeArabic(values[i][1]);
        var rTeacher = normalizeArabic(values[i][2]);
        if (rStudent === normTargetStudent && rTeacher === normTargetTeacher) {
            var rDate = formatDateCell(values[i][5], tz);
            if (rDate === targetDate) {
                return true;
            }
        }
    }
    return false;
}

function findTeacherByRowId(sheet, rowId) {
    if (!sheet || sheet.getLastRow() <= 1 || !rowId) return "";
    var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues();
    for (var i = 0; i < values.length; i++) {
        if (values[i][0].toString().trim() === rowId) {
            return (values[i][2] || "").toString().trim();
        }
    }
    return "";
}

function updateRowInSheet(sheet, rowId, data, tz) {
    if (!sheet || sheet.getLastRow() <= 1) return false;
    var values = sheet.getDataRange().getValues();
    var nowFmt = Utilities.formatDate(new Date(), tz || "GMT+2", "yyyy-MM-dd HH:mm:ss");
    for (var i = 1; i < values.length; i++) {
        if (values[i][0].toString().trim() === rowId) {
            sheet.getRange(i + 1, 1, 1, 10).setValues([[
                rowId,
                (data.studentName || "").toString().trim(),
                (data.teacher     || "").toString().trim(),
                (data.category    || "").toString().trim(),
                (data.grade       || "").toString().trim(),
                (data.date        || "").toString().trim(),
                (data.time        || "").toString().trim(),
                (data.status      || "حاضر").toString().trim(),
                (data.note        || "").toString().trim(),
                nowFmt
            ]]);
            return true;
        }
    }
    return false;
}

function deleteRowFromSheet(sheet, rowId) {
    if (!sheet || sheet.getLastRow() <= 1) return false;
    var values = sheet.getDataRange().getValues();
    for (var i = values.length - 1; i >= 1; i--) {
        if (values[i][0].toString().trim() === rowId) {
            sheet.deleteRow(i + 1);
            return true;
        }
    }
    return false;
}

function getOrCreateAttSheet(ss, sheetName) {
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
        sheet = ss.insertSheet(sheetName);
        sheet.setRightToLeft(true);
        sheet.appendRow(ATT_HEADERS);

        var headerRange = sheet.getRange(1, 1, 1, ATT_HEADERS.length);
        headerRange.setBackground("#7c3aed");
        headerRange.setFontColor("#ffffff");
        headerRange.setFontWeight("bold");
        headerRange.setFontSize(11);
        headerRange.setHorizontalAlignment("center");
        headerRange.setVerticalAlignment("middle");
        sheet.setFrozenRows(1);
        sheet.setRowHeight(1, 38);

        var widths = [145, 190, 155, 125, 120, 110, 90, 90, 180, 160];
        widths.forEach(function(w, c) { sheet.setColumnWidth(c + 1, w); });
    }
    return sheet;
}

// ===================================================================
// دوال المساعدة والتنسيق والتطبيع
// ===================================================================

function sanitizeSheetName(name) {
    if (!name) return "";
    return name.toString().trim().replace(/[\\\/\?\*\[\]:]/g, " ").replace(/\s+/g, " ").substring(0, 95);
}

function normalizeArabic(text) {
    if (!text) return "";
    var s = text.toString().trim();
    s = s.replace(/[\u064B-\u065F\u0640]/g, "");
    s = s.replace(/\bعبد\s+([\u0621-\u064A])/g, "عبد$1");
    s = s.replace(/\b(أبو|ابو|أبي|ابي|أبا|ابا)\s+([\u0621-\u064A])/g, "$1$2");
    s = s.replace(/\bابن\s+/g, "بن ");
    s = s.replace(/[إأآٱ]/g, "ا");
    s = s.replace(/ة\b/g, "ه");
    s = s.replace(/[ىي]/g, "ى");
    return s.replace(/\s+/g, " ").trim();
}

function formatDateCell(val, tz) {
    if (!val) return "";
    if (val instanceof Date && !isNaN(val.getTime())) {
        return Utilities.formatDate(val, tz || "GMT+2", "yyyy-MM-dd");
    }
    return val.toString().trim();
}

function formatTimeCell(val, tz) {
    if (!val) return "";
    if (val instanceof Date && !isNaN(val.getTime())) {
        return Utilities.formatDate(val, tz || "GMT+2", "HH:mm");
    }
    return val.toString().trim();
}

function formatTimestampCell(val, tz) {
    if (!val) return "";
    if (val instanceof Date && !isNaN(val.getTime())) {
        return Utilities.formatDate(val, tz || "GMT+2", "yyyy-MM-dd HH:mm:ss");
    }
    return val.toString().trim();
}

function generateId(tz) {
    var dStr = Utilities.formatDate(new Date(), tz || "GMT+2", "yyyyMMdd-HHmmss");
    var rand = Math.floor(Math.random() * 900 + 100);
    return "ATT-" + dStr + "-" + rand;
}

function responseJSON(data) {
    return ContentService.createTextOutput(JSON.stringify(data))
        .setMimeType(ContentService.MimeType.JSON);
}


/**
 * ==============================================================================
 * كود الحماية بالتوكن السري لجميع مشاريع Google Apps Script (الـ 6 Web Apps!)
 * 1. main (الرئيسية)
 * 2. pending (العمليات المعلقة)
 * 3. students (قاعدة الطلاب)
 * 4. teachers (بوابة المعلمين)
 * 5. attendance (الحضور والغياب)
 * 6. expenses (المصروفات)
 * ==============================================================================
 */

var ENFORCE_API_TOKEN = true; // مفعّل لإغلاق جميع الدوال أمام أي طلب بدون توكن

function constantTimeEquals_(a, b) {
    a = String(a || "");
    b = String(b || "");
    if (a.length !== b.length) return false;
    var diff = 0;
    for (var i = 0; i < a.length; i++) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
}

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

    return constantTimeEquals_(received, expected);
}

function unauthorizedResponse_() {
    return ContentService
        .createTextOutput(JSON.stringify({ status: "error", error: "unauthorized" }))
        .setMimeType(ContentService.MimeType.JSON);
}

/*
أول سطر داخل doGet(e):
    if (!verifyApiToken_(e, null)) return unauthorizedResponse_();

أول سطر داخل doPost(e):
    var data = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (!verifyApiToken_(e, data)) return unauthorizedResponse_();
*/

