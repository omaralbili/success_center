/**
 * ==============================================================================
 * Google Apps Script — منصة المعلمين وتقارير درجات الطلاب وأولياء الأمور
 * سنتر النجاح التعليمي
 * ==============================================================================
 * يحتوي على ورقتين (Sheets):
 *   1. "حسابات المعلمين"       — تُنشأ وتُدار من الإدارة العليا (Master)
 *   2. "تقارير ودرجات الطلاب" — يسجلها كل مدرس لطلابه وتظهر لولي الأمر
 */
/* global SpreadsheetApp, Utilities, LockService, ContentService */

var ACCOUNTS_SHEET_NAME = "حسابات المعلمين";
var REPORTS_SHEET_NAME  = "تقارير ودرجات الطلاب";

var ACCOUNT_HEADERS = [
  "معرف الحساب", "اسم المعلم", "اسم المستخدم", "كلمة المرور", "الحالة", "تاريخ الإنشاء"
];

var REPORT_HEADERS = [
  "رقم التقرير", "اسم الطالب", "المعلم", "الفئة الدراسية", "الصف الدراسي",
  "المجموعة", "الشهر", "اسم الامتحان / التقييم", "الدرجة", "الدرجة النهائية",
  "التقييم العام", "ملاحظات المعلم", "تاريخ التحديث"
];

function doPost(e) {
    var _secData = {};
    try { _secData = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (_secErr) {}
    if (!verifyApiToken_(e, _secData)) return unauthorizedResponse_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    return jsonOut({ status: "error", message: "الخادم مشغول حالياً، يرجى المحاولة بعد لحظات." });
  }

  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonOut({ status: "error", message: "لا توجد بيانات مرسلة." });
    }

    var data = JSON.parse(e.postData.contents);
    var action = (data.action || "").toString().trim();
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var tz = ss.getSpreadsheetTimeZone() || "GMT+2";

    // ---------------------------------------------------------
    // 1. إنشاء أو تعديل حساب معلم (من الإدارة العليا Master)
    // ---------------------------------------------------------
    if (action === "createTeacherAccount") {
      var teacherName = (data.teacherName || "").toString().trim();
      var username    = (data.username || "").toString().trim();
      var password    = (data.password || "").toString().trim();
      var statusVal   = (data.status || "نشط").toString().trim();

      if (!teacherName || !username || !password) {
        return jsonOut({ status: "error", message: "اسم المعلم واسم المستخدم وكلمة المرور مطلوبة." });
      }

      var accSheet = getOrCreateAccountsSheet(ss);
      var vals = accSheet.getLastRow() > 1
        ? accSheet.getRange(2, 1, accSheet.getLastRow() - 1, ACCOUNT_HEADERS.length).getValues()
        : [];

      var normUser = username.toLowerCase();
      var normTeacher = normalizeAr(teacherName);

      for (var i = 0; i < vals.length; i++) {
        if ((vals[i][2] || "").toString().trim().toLowerCase() === normUser && normalizeAr(vals[i][1]) !== normTeacher) {
          return jsonOut({ status: "error", message: "اسم المستخدم (" + username + ") مستخدم بالفعل لمعلم آخر." });
        }
      }

      // إذا كان لنفس المعلم حساب مسبق يتم تحديثه
      for (var j = 0; j < vals.length; j++) {
        if (normalizeAr(vals[j][1]) === normTeacher) {
          var rowNum = j + 2;
          accSheet.getRange(rowNum, 2, 1, 4).setValues([[teacherName, username, password, statusVal]]);
          return jsonOut({
            status: "success",
            message: "تم تحديث بيانات دخول أ/ " + teacherName + " بنجاح.",
            accountId: vals[j][0].toString().trim(),
            account: {
              accountId: vals[j][0].toString().trim(),
              teacherName: teacherName,
              username: username,
              password: password,
              status: statusVal
            }
          });
        }
      }

      var newId = "TCH-" + new Date().getTime();
      var nowStr = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd HH:mm");
      accSheet.appendRow([newId, teacherName, username, password, statusVal, nowStr]);

      return jsonOut({
        status: "success",
        message: "تم إنشاء حساب أ/ " + teacherName + " وحفظه في الشيت بنجاح.",
        accountId: newId,
        account: {
          accountId: newId,
          teacherName: teacherName,
          username: username,
          password: password,
          status: statusVal,
          createdAt: nowStr
        }
      });
    }

    // ---------------------------------------------------------
    // 2. حذف حساب معلم (مع خيار حذف تقاريره ودرجاته)
    // ---------------------------------------------------------
    if (action === "deleteTeacherAccount") {
      var accountId     = (data.accountId || "").toString().trim();
      var targetTeacher = (data.teacherName || "").toString().trim();
      var deleteReports = !!data.deleteReports;
      if (!accountId && !targetTeacher) return jsonOut({ status: "error", message: "معرف الحساب مطلوب." });

      var accSheet = getOrCreateAccountsSheet(ss);
      var deletedAccount = false;
      var resolvedTeacherName = targetTeacher;

      if (accSheet.getLastRow() > 1) {
        var vals = accSheet.getRange(2, 1, accSheet.getLastRow() - 1, 2).getValues();
        for (var i = vals.length - 1; i >= 0; i--) {
          var rowId = vals[i][0].toString().trim();
          var rowTName = vals[i][1].toString().trim();
          if ((accountId && rowId === accountId) || (targetTeacher && normalizeAr(rowTName) === normalizeAr(targetTeacher))) {
            if (!resolvedTeacherName) resolvedTeacherName = rowTName;
            accSheet.deleteRow(i + 2);
            deletedAccount = true;
            break;
          }
        }
      }

      var deletedReportsCount = 0;
      if (deleteReports && resolvedTeacherName) {
        var repSheet = getOrCreateReportsSheet(ss);
        if (repSheet.getLastRow() > 1) {
          var normDelTeacher = normalizeAr(resolvedTeacherName);
          var rVals = repSheet.getRange(2, 1, repSheet.getLastRow() - 1, 3).getValues();
          for (var r = rVals.length - 1; r >= 0; r--) {
            if (normalizeAr(rVals[r][2]) === normDelTeacher) {
              repSheet.deleteRow(r + 2);
              deletedReportsCount++;
            }
          }
        }
      }

      if (deletedAccount) {
        var msg = "تم حذف حساب المعلم بنجاح.";
        if (deleteReports) msg += " (تم حذف " + deletedReportsCount + " تقرير/درجة).";
        return jsonOut({ status: "success", message: msg, deletedReportsCount: deletedReportsCount });
      }
      return jsonOut({ status: "error", message: "لم يتم العثور على الحساب." });
    }

    // ---------------------------------------------------------
    // 3. تسجيل دخول المعلم (مع حماية ضد التخمين والأكواد الضارة)
    // ---------------------------------------------------------
    if (action === "teacherLogin") {
      var rawLoginUser = (data.username || "").toString().trim();
      var loginPass    = (data.password || "").toString().trim();
      if (!rawLoginUser || !loginPass) {
        return jsonOut({ status: "error", message: "يرجى إدخال اسم المستخدم وكلمة المرور." });
      }
      if (hasServerInjection(rawLoginUser) || hasServerInjection(loginPass)) {
        return jsonOut({ status: "error", message: "مدخلات غير صالحة أو تحتوي على رموز محظورة." });
      }

      var loginUser = rawLoginUser.toLowerCase();
      var cache = CacheService.getScriptCache();
      var failKey = "TLOGIN_FAIL_" + loginUser;
      var failCount = parseInt(cache.get(failKey) || "0", 10);
      if (failCount >= 5) {
        return jsonOut({ status: "error", message: "تم إيقاف محاولات الدخول لهذا الحساب لمدة دقيقتين لحمايته." });
      }

      var accSheet = getOrCreateAccountsSheet(ss);
      if (accSheet.getLastRow() <= 1) {
        return jsonOut({ status: "error", message: "لا توجد حسابات معلمين مسجلة بعد." });
      }

      var vals = accSheet.getRange(2, 1, accSheet.getLastRow() - 1, ACCOUNT_HEADERS.length).getValues();
      for (var i = 0; i < vals.length; i++) {
        var u = (vals[i][2] || "").toString().trim().toLowerCase();
        var p = (vals[i][3] || "").toString().trim();
        var st = (vals[i][4] || "نشط").toString().trim();
        if (u === loginUser && p === loginPass) {
          if (st === "موقوف" || st === "معطل") {
            return jsonOut({ status: "error", message: "تم إيقاف هذا الحساب مؤقتاً من قبل الإدارة." });
          }
          try { cache.remove(failKey); } catch (ce) {}
          return jsonOut({
            status: "success",
            account: {
              accountId: vals[i][0].toString().trim(),
              teacherName: vals[i][1].toString().trim(),
              username: vals[i][2].toString().trim(),
              status: st
            }
          });
        }
      }
      try { cache.put(failKey, String(failCount + 1), 120); } catch (ce2) {}
      return jsonOut({ status: "error", message: "اسم المستخدم أو كلمة المرور غير صحيحة." });
    }

    // ---------------------------------------------------------
    // 4. حفظ أو تحديث تقرير ودرجة طالب (من المعلم)
    // ---------------------------------------------------------
    if (action === "saveStudentReport") {
      var reportId    = (data.reportId || "").toString().trim();
      var studentName = (data.studentName || "").toString().trim();
      var teacherName = (data.teacherName || "").toString().trim();
      var category    = (data.category || "").toString().trim();
      var grade       = (data.grade || "").toString().trim();
      var groupName   = (data.groupName || "").toString().trim();
      var month       = (data.month || "").toString().trim();
      var examTitle   = (data.examTitle || "").toString().trim();
      var score       = (data.score != null ? data.score : "").toString().trim();
      var maxScore    = (data.maxScore != null ? data.maxScore : "100").toString().trim();
      var level       = (data.level || "").toString().trim();
      var notes       = (data.notes || "").toString().trim();

      if (!studentName || !teacherName || !month || !examTitle) {
        return jsonOut({ status: "error", message: "اسم الطالب والمعلم والشهر واسم الامتحان مطلوبة." });
      }

      var repSheet = getOrCreateReportsSheet(ss);
      var nowStr = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd HH:mm");

      var monthText = "'" + month;
      if (reportId && repSheet.getLastRow() > 1) {
        var rVals = repSheet.getRange(2, 1, repSheet.getLastRow() - 1, 1).getValues();
        for (var i = 0; i < rVals.length; i++) {
          if (rVals[i][0].toString().trim() === reportId) {
            repSheet.getRange(i + 2, 1, 1, REPORT_HEADERS.length).setValues([[
              reportId, studentName, teacherName, category, grade, groupName,
              monthText, examTitle, score, maxScore, level, notes, nowStr
            ]]);
            return jsonOut({ status: "success", message: "تم تحديث تقرير الطالب بنجاح.", reportId: reportId });
          }
        }
      }

      var newRepId = "REP-" + new Date().getTime() + "-" + Math.floor(Math.random() * 900 + 100);
      repSheet.appendRow([
        newRepId, studentName, teacherName, category, grade, groupName,
        monthText, examTitle, score, maxScore, level, notes, nowStr
      ]);

      return jsonOut({ status: "success", message: "تم حفظ التقرير والدرجة بنجاح.", reportId: newRepId });
    }

    // ---------------------------------------------------------
    // 5. حذف تقرير طالب
    // ---------------------------------------------------------
    if (action === "deleteStudentReport") {
      var reportId = (data.reportId || "").toString().trim();
      if (!reportId) return jsonOut({ status: "error", message: "رقم التقرير مطلوب." });

      var repSheet = getOrCreateReportsSheet(ss);
      if (repSheet.getLastRow() > 1) {
        var vals = repSheet.getRange(2, 1, repSheet.getLastRow() - 1, 1).getValues();
        for (var i = vals.length - 1; i >= 0; i--) {
          if (vals[i][0].toString().trim() === reportId) {
            repSheet.deleteRow(i + 2);
            return jsonOut({ status: "success", message: "تم حذف التقرير بنجاح." });
          }
        }
      }
      return jsonOut({ status: "error", message: "لم يتم العثور على التقرير." });
    }

    return jsonOut({ status: "error", message: "إجراء غير معروف." });
  } catch (err) {
    return jsonOut({ status: "error", message: err.toString() });
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
    if (!verifyApiToken_(e, null)) return unauthorizedResponse_();
  try {
    var action = (e && e.parameter && e.parameter.action) ? e.parameter.action : "getStudentReports";
    var ss = SpreadsheetApp.getActiveSpreadsheet();

    if (action === "getTeacherAccounts") {
      var accSheet = getOrCreateAccountsSheet(ss);
      if (accSheet.getLastRow() <= 1) return jsonOut({ status: "success", accounts: [] });
      var vals = accSheet.getRange(2, 1, accSheet.getLastRow() - 1, ACCOUNT_HEADERS.length).getValues();
      var list = [];
      for (var i = 0; i < vals.length; i++) {
        if (!vals[i][0]) continue;
        list.push({
          accountId:   vals[i][0].toString().trim(),
          teacherName: vals[i][1].toString().trim(),
          username:    vals[i][2].toString().trim(),
          password:    vals[i][3].toString().trim(),
          status:      (vals[i][4] || "نشط").toString().trim(),
          createdAt:   vals[i][5] ? vals[i][5].toString().trim() : ""
        });
      }
      return jsonOut({ status: "success", accounts: list });
    }

    if (action === "getStudentReports") {
      var repSheet = getOrCreateReportsSheet(ss);
      if (repSheet.getLastRow() <= 1) return jsonOut({ status: "success", reports: [] });

      var filterTeacher = (e && e.parameter && e.parameter.teacher) ? normalizeAr(e.parameter.teacher) : "";
      var filterStudent = (e && e.parameter && e.parameter.student) ? normalizeAr(e.parameter.student) : "";

      var vals = repSheet.getRange(2, 1, repSheet.getLastRow() - 1, REPORT_HEADERS.length).getValues();
      var reports = [];
      for (var i = 0; i < vals.length; i++) {
        var r = vals[i];
        if (!r[0]) continue;
        var tName = (r[2] || "").toString().trim();
        var sName = (r[1] || "").toString().trim();

        if (filterTeacher && normalizeAr(tName) !== filterTeacher) continue;
        if (filterStudent && normalizeAr(sName) !== filterStudent) continue;

        var tz = ss.getSpreadsheetTimeZone() || "GMT+2";
        var rawMonth = r[6];
        var monthStr = (rawMonth instanceof Date && !isNaN(rawMonth.getTime()))
          ? Utilities.formatDate(rawMonth, tz, "yyyy-MM")
          : (rawMonth || "").toString().trim();

        reports.push({
          reportId:    r[0].toString().trim(),
          studentName: sName,
          teacherName: tName,
          category:    (r[3] || "").toString().trim(),
          grade:       (r[4] || "").toString().trim(),
          groupName:   (r[5] || "").toString().trim(),
          month:       monthStr,
          examTitle:   (r[7] || "").toString().trim(),
          score:       (r[8] !== undefined && r[8] !== null) ? r[8].toString().trim() : "",
          maxScore:    (r[9] !== undefined && r[9] !== null) ? r[9].toString().trim() : "100",
          level:       (r[10] || "").toString().trim(),
          notes:       (r[11] || "").toString().trim(),
          updatedAt:   r[12] ? r[12].toString().trim() : ""
        });
      }
      return jsonOut({ status: "success", reports: reports });
    }

    return jsonOut({ status: "success", reports: [] });
  } catch (err) {
    return jsonOut({ status: "error", message: err.toString() });
  }
}

function getOrCreateAccountsSheet(ss) {
  var sheet = ss.getSheetByName(ACCOUNTS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(ACCOUNTS_SHEET_NAME);
    sheet.setRightToLeft(true);
    sheet.appendRow(ACCOUNT_HEADERS);
    var hr = sheet.getRange(1, 1, 1, ACCOUNT_HEADERS.length);
    hr.setBackground("#1e3a8a").setFontColor("#ffffff").setFontWeight("bold").setHorizontalAlignment("center");
    sheet.setFrozenRows(1);
    [150, 200, 160, 160, 100, 150].forEach(function(w, idx) { sheet.setColumnWidth(idx + 1, w); });
  }
  return sheet;
}

function getOrCreateReportsSheet(ss) {
  var sheet = ss.getSheetByName(REPORTS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(REPORTS_SHEET_NAME);
    sheet.setRightToLeft(true);
    sheet.appendRow(REPORT_HEADERS);
    var hr = sheet.getRange(1, 1, 1, REPORT_HEADERS.length);
    hr.setBackground("#0f766e").setFontColor("#ffffff").setFontWeight("bold").setHorizontalAlignment("center");
    sheet.setFrozenRows(1);
    [150, 190, 170, 120, 110, 130, 100, 180, 90, 100, 120, 250, 150].forEach(function(w, idx) { sheet.setColumnWidth(idx + 1, w); });
  }
  return sheet;
}

function normalizeAr(text) {
  if (!text) return "";
  return text.toString().trim().toLowerCase()
    .replace(/[\u064B-\u065F\u0640]/g, '')
    .replace(/\bعبد\s+([\u0621-\u064A])/g, 'عبد$1')
    .replace(/\b(أبو|ابو|أبي|ابي|أبا|ابا)\s+([\u0621-\u064A])/g, '$1$2')
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ة\b/g, 'ه')
    .replace(/[ىي]/g, 'ى')
    .replace(/\s+/g, ' ').trim();
}

function hasServerInjection(str) {
  if (!str) return false;
  var s = str.toString();
  if (s.length > 64) return true;
  return /([<>'"`;\\\0]|--|\/\*|\*\/|<script|javascript:|on\w+\s*=|eval\s*\()/i.test(s);
}

function sanitizeSheetCell(val) {
  if (val == null) return "";
  var s = val.toString().trim();
  // منع حقن معادلات Google Sheets (Formula Injection)
  if (/^[=+\-@]/.test(s)) {
    return "'" + s;
  }
  return s;
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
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

