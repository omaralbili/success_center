/**
 * ==============================================================================
 * Google Apps Script نظام التحصيل والمعلمين
 * ==============================================================================
 */
/* global SpreadsheetApp, DriveApp, Utilities, LockService, ContentService, PropertiesService */

// المعرف الخاص بمجلد حفظ إيصالات الدفع على Google Drive
var FOLDER_ID = "1lgmAFHgA3CcCjsHizYNAn3WgfTJXsKac";
var MONTH_SEPARATOR_PREFIX = "📅 شهر:";

// قائمة الفئات الدراسية المسموح بها بترتيبها المطلوب للتنسيق
var VALID_CATEGORIES = [
  "ابتدائي",
  "ابتدائي لغات",
  "اعدادي",
  "اعدادي لغات",
  "ثانوي",
  "ثانوي لغات"
];

// ترتيب الصفوف الخاص بكل مرحلة دراسية
var GRADE_ORDERS = {
  "ابتدائي": ["تأسيس", "الثالث", "الرابع", "الخامس", "السادس"],
  "ابتدائي لغات": ["تأسيس", "الثالث", "الرابع", "الخامس", "السادس"],
  "اعدادي": ["الأول", "الثاني", "الثالث"],
  "اعدادي لغات": ["الأول", "الثاني", "الثالث"],
  "ثانوي": ["الأول", "الثاني", "الثالث"],
  "ثانوي لغات": ["الأول", "الثاني", "الثالث"]
};

// =========================================================
// دالة doPost — معالجة جميع طلبات الكتابة (POST)
// =========================================================
function doPost(e) {
    var _secData = {};
    try { _secData = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (_secErr) {}
    if (!verifyApiToken_(e, _secData)) return unauthorizedResponse_();
  let lock = LockService.getScriptLock();
  let hasLock = false;
  
  try {
    hasLock = lock.tryLock(8000);
    if (!hasLock) {
      return createResponse({
        status: "error",
        message: "الخادم مشغول حالياً بمعالجة طلبات أخرى، يرجى المحاولة مجدداً بعد لحظات."
      });
    }

    if (!e || !e.postData || !e.postData.contents) {
      return createResponse({ status: "error", message: "لا توجد بيانات مرسلة في الطلب." });
    }

    let data;
    try {
      data = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return createResponse({ status: "error", message: "تنسيق البيانات المرسلة غير صالح (Invalid JSON)." });
    }

    let action = data.action;
    let ss = SpreadsheetApp.getActiveSpreadsheet();

    // التحقق من مفتاح عدم التكرار (Idempotency) لمنع إعادة التنفيذ أو التكرار الوهمي عند بطء الشبكة
    let clientTxId = (data.clientTxId || "").toString().trim();
    if (clientTxId && (action === "addTransaction" || action === "addTransactionsBulk" || action === "addPendingTransaction")) {
      try {
        let cachedRes = CacheService.getScriptCache().get("TX_" + clientTxId);
        if (cachedRes) {
          return ContentService.createTextOutput(cachedRes).setMimeType(ContentService.MimeType.JSON);
        }
      } catch (cacheErr) {}
    }

    // ---------------------------------------------------------
    // 1. إضافة معلم جديد وإنشاء صفحته الخاصة
    // ---------------------------------------------------------
    if (action === "addTeacher") {
      let teacherName = (data.teacherName || "").toString().trim();
      if (!teacherName) {
        return createResponse({ status: "error", message: "اسم المعلم مطلوب." });
      }

      let teacherSheet = ss.getSheetByName("Teachers");
      if (!teacherSheet) {
        teacherSheet = ss.insertSheet("Teachers");
        teacherSheet.setRightToLeft(true);
        teacherSheet.appendRow(["المعلم"]);
        formatHeaderRow(teacherSheet, 1);
      }

      let existingTeachers = [];
      if (teacherSheet.getLastRow() > 1) {
        let tVals = teacherSheet.getRange(2, 1, teacherSheet.getLastRow() - 1, 1).getValues();
        for (let t = 0; t < tVals.length; t++) {
          if (tVals[t][0]) existingTeachers.push(tVals[t][0].toString().trim());
        }
      }

      if (existingTeachers.indexOf(teacherName) === -1) {
        teacherSheet.appendRow([teacherName]);
        formatSheetCells(teacherSheet);
      }

      let personalSheet = ss.getSheetByName(teacherName);
      if (!personalSheet) {
        personalSheet = ss.insertSheet(teacherName);
        personalSheet.setRightToLeft(true);
        personalSheet.appendRow(["التاريخ", "اسم الطالب", "الفئة", "الصف", "المبلغ", "رابط الإيصال"]);
        formatHeaderRow(personalSheet, 6);
      }

      return createResponse({ status: "success", message: "تم إضافة المعلم بنجاح." });
    }

    // ---------------------------------------------------------
    // 2. إضافة تحصيل فردي ورفع الإيصال
    // ---------------------------------------------------------
    if (action === "addTransaction") {
      let studentName = (data.studentName || "").toString().trim();
      let teacherName = (data.teacherName || "").toString().trim();
      let category    = (data.category || "").toString().trim();
      let grade       = (data.grade || "").toString().trim();
      let amount      = (data.amount != null ? data.amount : "0").toString().trim();
      let date        = (data.date || new Date().toLocaleString('ar-EG')).toString().trim();

      if (!studentName || !teacherName) {
        return createResponse({ status: "error", message: "بيانات الطالب والمعلم مطلوبة." });
      }

      let transSheet = getOrCreateTransactionsSheet(ss);
      let txIndex = buildExistingPaymentIndex(transSheet);
      let dupCheck = checkDuplicateInIndex(txIndex, studentName, teacherName, date, category, grade);
      if (dupCheck.isDuplicate) {
        return saveIdempotentResponse(clientTxId, {
          status: "duplicate",
          message: "تنبيه: الطالب (" + studentName + ") مسجل له دفع مسبقاً لدى الأستاذ/ (" + teacherName + ") لشهر (" + dupCheck.month + ") بتاريخ (" + dupCheck.existingDate + "). تم منع تسجيل المعاملة المكررة."
        });
      }

      let fileUrl = uploadTempReceiptSafely(data.fileBase64, data.mimeType, data.fileName, studentName);

      // إدراج سريع مرتب في شيت المعاملات العام بدون إعادة بناء الشيت بالكامل
      insertRowsOrganizedFast(transSheet, [[date, studentName, teacherName, category, grade, amount, fileUrl]], 4, 5);

      // إدراج سريع مرتب في شيت المعلم الفردي
      let tSheet = getOrCreateTeacherSheet(ss, teacherName);
      insertRowsOrganizedFast(tSheet, [[date, studentName, category, grade, amount, fileUrl]], 3, 4);

      return saveIdempotentResponse(clientTxId, { status: "success", message: "تم حفظ بيانات التحصيل بنجاح.", fileUrl: fileUrl });
    }

    // ---------------------------------------------------------
    // 3. إضافة تحصيل مجمع لعدة معلمين (Bulk Transactions)
    // ---------------------------------------------------------
    if (action === "addTransactionsBulk") {
      let transactions = Array.isArray(data.transactions) ? data.transactions : [];
      if (transactions.length === 0) {
        return createResponse({ status: "error", message: "لا توجد معاملات مرسلة لتسجيلها." });
      }

      let transSheet = getOrCreateTransactionsSheet(ss);
      let txIndex = buildExistingPaymentIndex(transSheet);
      let seenInBatch = {};
      let allowedTransactions = [];
      let skippedDuplicates = [];

      for (let b = 0; b < transactions.length; b++) {
        let bTx = transactions[b];
        if (!bTx) continue;
        let bStudent = (bTx.studentName || "").toString().trim();
        let bTeacher = (bTx.teacherName || "").toString().trim();
        let bDate    = (bTx.date || new Date().toLocaleString('ar-EG')).toString().trim();

        if (bStudent && bTeacher) {
          let bCat = (bTx.category || "").toString().trim();
          let bGrd = (bTx.grade || "").toString().trim();
          let bMonth = extractYearMonth(bDate, true);
          let batchKey = normalizeArabic(bStudent) + "|||" + normalizeArabic(bTeacher) + "|||" + normalizeArabic(bCat) + "|||" + normalizeGradeForDup(bGrd) + "|||" + bMonth;
          if (seenInBatch[batchKey]) {
            skippedDuplicates.push("المعلم: " + bTeacher + " (مكرر في نفس الطلب لشهر " + bMonth + ")");
            continue;
          }
          let bDup = checkDuplicateInIndex(txIndex, bStudent, bTeacher, bDate, bCat, bGrd);
          if (bDup.isDuplicate) {
            skippedDuplicates.push("المعلم: " + bTeacher + " (مدفوع مسبقاً لشهر " + bDup.month + ")");
            continue;
          }
          seenInBatch[batchKey] = true;
        }
        allowedTransactions.push(bTx);
      }

      if (allowedTransactions.length === 0) {
        return saveIdempotentResponse(clientTxId, {
          status: "duplicate",
          message: "تنبيه: جميع المعلمين المحددين مدفوع لهم مسبقاً في هذا الشهر:\n" + skippedDuplicates.join("\n") + "\nتم منع التسجيل المكرر."
        });
      }

      let defaultStudent = (allowedTransactions[0] && allowedTransactions[0].studentName) ? allowedTransactions[0].studentName : "Bulk";
      let fileUrl = (data.fileUrl && data.fileUrl.toString().trim()) ? data.fileUrl.toString().trim() : "";
      if (!fileUrl && data.fileBase64) {
        fileUrl = uploadReceiptSafely(data.fileBase64, data.mimeType, data.fileName, defaultStudent);
      }
      if (!fileUrl) {
        fileUrl = "لا يوجد إيصال";
      }

      let newTransRows = [];
      let teacherRowsMap = {};

      for (let i = 0; i < allowedTransactions.length; i++) {
        let tx = allowedTransactions[i];
        if (!tx) continue;

        let sName = (tx.studentName || "").toString().trim();
        let tName = (tx.teacherName || "").toString().trim();
        let cat   = (tx.category || "").toString().trim();
        let grd   = (tx.grade || "").toString().trim();
        let amt   = (tx.amount != null ? tx.amount : "0").toString().trim();
        let dt    = (tx.date || new Date().toLocaleString('ar-EG')).toString().trim();

        if (!sName || !tName) continue;

        newTransRows.push([dt, sName, tName, cat, grd, amt, fileUrl]);

        if (!teacherRowsMap[tName]) teacherRowsMap[tName] = [];
        teacherRowsMap[tName].push([dt, sName, cat, grd, amt, fileUrl]);
      }

      // إدراج سريع مرتب للشيت العام
      if (newTransRows.length > 0) {
        insertRowsOrganizedFast(transSheet, newTransRows, 4, 5);
      }

      // إدراج سريع مرتب لكل شيت معلم
      for (let tKey in teacherRowsMap) {
        let tSheet = getOrCreateTeacherSheet(ss, tKey);
        insertRowsOrganizedFast(tSheet, teacherRowsMap[tKey], 3, 4);
      }

      let successMsg = "تم حفظ التحصيلات بنجاح (" + allowedTransactions.length + " معلمين)";
      if (skippedDuplicates.length > 0) {
        successMsg += "\n(تم تخطي " + skippedDuplicates.length + " معلمين لوجود دفع مسبق في نفس الشهر).";
      }

      return saveIdempotentResponse(clientTxId, {
        status: "success",
        message: successMsg,
        count: allowedTransactions.length,
        skippedCount: skippedDuplicates.length,
        fileUrl: fileUrl
      });
    }

    // ---------------------------------------------------------
    // 3.ب. إضافة طلب دفع إلى العمليات المعلقة (Pending Transactions)
    // ---------------------------------------------------------
    if (action === "addPendingTransaction") {
      let studentName = (data.studentName || "").toString().trim();
      let teachersStr = (data.teachers || "").toString().trim();
      let category    = (data.category || "").toString().trim();
      let grade       = (data.grade || "").toString().trim();
      let totalAmount = (data.totalAmount !== undefined ? data.totalAmount : "0").toString().trim();
      let dateStr     = (data.date || new Date().toLocaleString('ar-EG')).toString().trim();
      let items       = data.items || [];

      if (!studentName) {
        return createResponse({ status: "error", message: "اسم الطالب مطلوب لتقديم الطلب." });
      }

      let fileUrl = uploadReceiptSafely(data.fileBase64, data.mimeType, data.fileName, studentName);

      let pendingSheet = getOrCreatePendingSheet(ss);
      let reqId = "REQ_" + new Date().getTime() + "_" + Math.floor(Math.random() * 1000);
      let itemsJson = JSON.stringify(items);

      pendingSheet.appendRow([
        reqId,
        dateStr,
        studentName,
        teachersStr,
        category,
        grade,
        totalAmount,
        fileUrl,
        "معلق",
        itemsJson
      ]);
      // تم إزالة sortSheetData و formatSheetCells الكاملة هنا لأنها تبطئ إضافة الطلبات المعلقة جداً

      return saveIdempotentResponse(clientTxId, {
        status: "success",
        message: "تم تسجيل طلب الدفع بنجاح وهو قيد مراجعة وتأكيد الإدارة.",
        requestId: reqId,
        fileUrl: fileUrl
      });
    }

    // ---------------------------------------------------------
    // 3.ج. تأكيد طلب دفع معلق (نقل للتحصيل الفعلي وتحديث الحالة لمؤكد)
    // ---------------------------------------------------------
    if (action === "confirmPendingTransaction") {
      let requestId = (data.requestId || "").toString().trim();
      if (!requestId) {
        return createResponse({ status: "error", message: "معرف الطلب مطلوب للتأكيد." });
      }

      let pendingSheet = getOrCreatePendingSheet(ss);
      if (pendingSheet.getLastRow() <= 1) {
        return createResponse({ status: "error", message: "لا توجد طلبات معلقة." });
      }

      let pRange = pendingSheet.getRange(2, 1, pendingSheet.getLastRow() - 1, pendingSheet.getLastColumn());
      let pValues = pRange.getValues();
      let foundRow = -1;
      let targetData = null;

      for (let r = 0; r < pValues.length; r++) {
        if ((pValues[r][0] || "").toString().trim() === requestId) {
          foundRow = r + 2;
          targetData = pValues[r];
          break;
        }
      }

      if (foundRow === -1 || !targetData) {
        return createResponse({ status: "error", message: "لم يتم العثور على طلب الدفع المعلق." });
      }

      let currentStatus = (targetData[8] || "").toString().trim();
      if (currentStatus === "مؤكد") {
        return createResponse({ status: "warning", message: "هذا الطلب تم تأكيده بالفعل مسبقاً." });
      }

      let reqDate         = targetData[1];
      let sName           = targetData[2];
      let fallbackTeacher = targetData[3];
      let cat             = targetData[4];
      let grd             = targetData[5];
      let totAmt          = targetData[6];
      let fileUrl         = targetData[7];
      let itemsJson       = targetData[9];

      let items = [];
      try {
        if (itemsJson) items = JSON.parse(itemsJson);
      } catch(e) {}

      if (!items || items.length === 0) {
        items = [{
          studentName: sName,
          teacherName: fallbackTeacher,
          category: cat,
          grade: grd,
          amount: totAmt,
          date: reqDate
        }];
      }

      let transSheet = getOrCreateTransactionsSheet(ss);
      let txIndex = buildExistingPaymentIndex(transSheet);
      let seenInConfirm = {};
      let newTransRows = [];
      let teacherRowsMap = {};
      let recordedCount = 0;
      let skippedCount = 0;

      for (let k = 0; k < items.length; k++) {
        let itm = items[k];
        if (!itm) continue;
        let itemStudent = (itm.studentName || sName || "").toString().trim();
        let itemTeacher = (itm.teacherName || fallbackTeacher || "").toString().trim();
        let itemCat     = (itm.category || cat || "").toString().trim();
        let itemGrd     = (itm.grade || grd || "").toString().trim();
        let itemAmt     = (itm.amount !== undefined ? itm.amount : totAmt).toString().trim();
        let itemDt      = (itm.date || reqDate || new Date().toLocaleString('ar-EG')).toString().trim();

        if (!itemStudent || !itemTeacher) continue;

        let cMonth = extractYearMonth(itemDt, true);
        let cKey = normalizeArabic(itemStudent) + "|||" + normalizeArabic(itemTeacher) + "|||" + normalizeArabic(itemCat) + "|||" + normalizeGradeForDup(itemGrd) + "|||" + cMonth;
        if (seenInConfirm[cKey]) {
          skippedCount++;
          continue;
        }
        let kDup = checkDuplicateInIndex(txIndex, itemStudent, itemTeacher, itemDt, itemCat, itemGrd);
        if (kDup.isDuplicate) {
          skippedCount++;
          continue;
        }
        seenInConfirm[cKey] = true;

        newTransRows.push([itemDt, itemStudent, itemTeacher, itemCat, itemGrd, itemAmt, fileUrl]);
        if (!teacherRowsMap[itemTeacher]) teacherRowsMap[itemTeacher] = [];
        teacherRowsMap[itemTeacher].push([itemDt, itemStudent, itemCat, itemGrd, itemAmt, fileUrl]);
        recordedCount++;
      }

      if (newTransRows.length > 0) {
        insertRowsOrganizedFast(transSheet, newTransRows, 4, 5);
      }
      for (let tKey in teacherRowsMap) {
        if (teacherRowsMap.hasOwnProperty(tKey)) {
          let tSheet = getOrCreateTeacherSheet(ss, tKey);
          insertRowsOrganizedFast(tSheet, teacherRowsMap[tKey], 3, 4);
        }
      }

      pendingSheet.deleteRow(foundRow);
      logAuditAction(ss, "تأكيد طلب دفع", "الطالب: " + sName + " | المعلمون: " + fallbackTeacher + " | المبلغ: " + totAmt + " | مسجل: " + recordedCount);

      let confirmMsg = recordedCount > 0
        ? "تم تأكيد طلب الدفع بنجاح وترحيله إلى سجلات التحصيل (" + recordedCount + " معاملات)."
        : "تم فحص الطلب: المعاملات مسجلة مسبقاً في هذا الشهر وتم منع التكرار.";
      if (skippedCount > 0 && recordedCount > 0) {
        confirmMsg += " (تم تخطي " + skippedCount + " معاملات لوجود دفع مسبق).";
      }

      return createResponse({
        status: "success",
        message: confirmMsg,
        recordedCount: recordedCount,
        skippedCount: skippedCount
      });
    }

    // ---------------------------------------------------------
    // 3.د. رفض طلب دفع معلق
    // ---------------------------------------------------------
    if (action === "rejectPendingTransaction") {
      let requestId = (data.requestId || "").toString().trim();
      let reason    = (data.reason || "رفض من قبل الإدارة").toString().trim();
      if (!requestId) {
        return createResponse({ status: "error", message: "معرف الطلب مطلوب للرفض." });
      }

      let pendingSheet = getOrCreatePendingSheet(ss);
      if (pendingSheet.getLastRow() <= 1) {
        return createResponse({ status: "error", message: "لا توجد طلبات معلقة." });
      }

      let pRange = pendingSheet.getRange(2, 1, pendingSheet.getLastRow() - 1, pendingSheet.getLastColumn());
      let pValues = pRange.getValues();
      let foundRow = -1;

      for (let r = 0; r < pValues.length; r++) {
        if ((pValues[r][0] || "").toString().trim() === requestId) {
          foundRow = r + 2;
          break;
        }
      }

      if (foundRow === -1) {
        return createResponse({ status: "error", message: "لم يتم العثور على طلب الدفع المعلق." });
      }

      let pFileUrl = (pValues[foundRow - 2][7] || "").toString().trim();
      deleteReceiptFileSafely(pFileUrl);
      pendingSheet.deleteRow(foundRow);

      return createResponse({
        status: "success",
        message: "تم رفض عملية الدفع بنجاح وتحديث حالتها في الشيت."
      });
    }

    // ---------------------------------------------------------
    // 4. تصفية حساب معلم (تصفير مبالغ فرقة/فرق متعددة وشهر معين)
    // ---------------------------------------------------------
    if (action === "clearDues") {
      let teacherName = (data.teacherName || "").toString().trim();
      let category    = (data.category || "").toString().trim();
      let grade       = (data.grade || "").toString().trim();
      let gradesArr   = Array.isArray(data.grades) ? data.grades : [];
      let targetsArr  = Array.isArray(data.targets) ? data.targets : [];
      let targetMonth = (data.month || "").toString().trim(); // YYYY-MM

      // بناء قائمة الأهداف المطلوب تصفيتها (يدعم: مصفوفة targets أو مصفوفة grades أو صف فردي)
      let normalizedTargets = [];
      if (targetsArr.length > 0) {
        for (let t = 0; t < targetsArr.length; t++) {
          let item = targetsArr[t];
          if (!item || !item.category || !item.grade) continue;
          normalizedTargets.push({
            rawCat: item.category.toString().trim(),
            rawGrd: item.grade.toString().trim(),
            normCat: normalizeArabic(item.category),
            normGrd: normalizeGradeForDup(item.grade)
          });
        }
      } else if (category && gradesArr.length > 0) {
        for (let g = 0; g < gradesArr.length; g++) {
          let gVal = (gradesArr[g] || "").toString().trim();
          if (!gVal) continue;
          normalizedTargets.push({
            rawCat: category,
            rawGrd: gVal,
            normCat: normalizeArabic(category),
            normGrd: normalizeGradeForDup(gVal)
          });
        }
      } else if (category && grade) {
        normalizedTargets.push({
          rawCat: category,
          rawGrd: grade,
          normCat: normalizeArabic(category),
          normGrd: normalizeGradeForDup(grade)
        });
      }

      if (!teacherName || normalizedTargets.length === 0) {
        return createResponse({ status: "error", message: "يجب تحديد المعلم وصف واحد على الأقل لإتمام التصفية." });
      }

      let normTeacher = normalizeArabic(teacherName);
      function isTargetMatch(rCat, rGrd) {
        let nc = normalizeArabic(rCat || "");
        let ng = normalizeGradeForDup(rGrd || "");
        for (let x = 0; x < normalizedTargets.length; x++) {
          if (normalizedTargets[x].normCat === nc && normalizedTargets[x].normGrd === ng) {
            return true;
          }
        }
        return false;
      }

      let clearedCount = 0;
      let transSheet = ss.getSheetByName("Transactions");
      if (transSheet && transSheet.getLastRow() > 1) {
        let tRange = transSheet.getRange(2, 1, transSheet.getLastRow() - 1, transSheet.getLastColumn());
        let tData = tRange.getValues();
        let changedTrans = false;

        for (let i = 0; i < tData.length; i++) {
          if (isMonthSeparatorRow(tData[i])) continue;
          let rowDate     = tData[i][0];
          let rowTeacher  = normalizeArabic(tData[i][2] || "");
          let rowCategory = (tData[i][3] || "").toString().trim();
          let rowGrade    = (tData[i][4] || "").toString().trim();

          if (rowTeacher === normTeacher && isTargetMatch(rowCategory, rowGrade)) {
            if (targetMonth && extractYearMonth(rowDate, false) !== targetMonth) continue;
            let rawAmtNum = parseFloat(tData[i][5]);
            if (!isNaN(rawAmtNum) && rawAmtNum !== 0) {
              tData[i][5] = 0;
              clearedCount++;
              changedTrans = true;
            }
          }
        }

        if (changedTrans) {
          tRange.setValues(tData);
        }
      }

      let teacherPersonalSheet = ss.getSheetByName(teacherName);
      if (teacherPersonalSheet && teacherPersonalSheet.getLastRow() > 1) {
        let pRange = teacherPersonalSheet.getRange(2, 1, teacherPersonalSheet.getLastRow() - 1, teacherPersonalSheet.getLastColumn());
        let pData = pRange.getValues();
        let changedPersonal = false;

        for (let j = 0; j < pData.length; j++) {
          if (isMonthSeparatorRow(pData[j])) continue;
          let pDate     = pData[j][0];
          let pCategory = (pData[j][2] || "").toString().trim();
          let pGrade    = (pData[j][3] || "").toString().trim();

          if (isTargetMatch(pCategory, pGrade)) {
            if (targetMonth && extractYearMonth(pDate, false) !== targetMonth) continue;
            let rawPAmtNum = parseFloat(pData[j][4]);
            if (!isNaN(rawPAmtNum) && rawPAmtNum !== 0) {
              pData[j][4] = 0;
              changedPersonal = true;
            }
          }
        }

        if (changedPersonal) {
          pRange.setValues(pData);
        }
      }

      let summaryLabel = normalizedTargets.map(function(t) { return t.rawCat + " (" + t.rawGrd + ")"; }).join("، ");
      let monthLabel = targetMonth ? (" لشهر " + targetMonth) : " (كل الشهور)";
      logAuditAction(ss, "تصفية حساب معلم", "المعلم: " + teacherName + " | الفرق: " + summaryLabel + monthLabel + " | السجلات المصفّرة: " + clearedCount);

      return createResponse({
        status: "success",
        clearedCount: clearedCount,
        message: "تم تصفية حساب أستاذ/ " + teacherName + " (" + normalizedTargets.length + " صفوف)" + monthLabel + " — " + clearedCount + " سجل تم تصفيره."
      });
    }

    // ---------------------------------------------------------
    // 5. حذف المعلم نهائياً
    // ---------------------------------------------------------
    if (action === "deleteTeacher") {
      let teacherName = (data.teacherName || "").toString().trim();
      if (!teacherName) {
        return createResponse({ status: "error", message: "اسم المعلم مطلوب لإتمام الحذف." });
      }

      let teacherListSheet = ss.getSheetByName("Teachers");
      if (teacherListSheet && teacherListSheet.getLastRow() > 1) {
        let tListData = teacherListSheet.getRange(1, 1, teacherListSheet.getLastRow(), 1).getValues();
        for (let i = tListData.length - 1; i >= 1; i--) {
          if ((tListData[i][0] || "").toString().trim() === teacherName) {
            teacherListSheet.deleteRow(i + 1);
          }
        }
      }

      let transSheet = ss.getSheetByName("Transactions");
      if (transSheet && transSheet.getLastRow() > 1) {
        let transData = transSheet.getRange(1, 1, transSheet.getLastRow(), transSheet.getLastColumn()).getValues();
        for (let j = transData.length - 1; j >= 1; j--) {
          if ((transData[j][2] || "").toString().trim() === teacherName) {
            transSheet.deleteRow(j + 1);
          }
        }
      }

      let personalSheet = ss.getSheetByName(teacherName);
      if (personalSheet) {
        ss.deleteSheet(personalSheet);
      }

      logAuditAction(ss, "حذف معلم", "تم حذف المعلم: " + teacherName + " وكافة معاملاته وصفحته");
      return createResponse({ status: "success", message: "تم حذف المعلم وكل بياناته بنجاح." });
    }

    // ---------------------------------------------------------
    // 6. حذف دفعة تحصيل محددة (معكوسة في Transactions وشيت المدرس)
    // ---------------------------------------------------------
    if (action === "deleteTransaction") {
      let studentName = (data.studentName || "").toString().trim();
      let teacherName = (data.teacherName || "").toString().trim();
      let category    = (data.category || "").toString().trim();
      let grade       = (data.grade || "").toString().trim();
      let dateStr     = (data.date || "").toString().trim();
      let targetAmt   = parseFloat(data.amount);

      if (!studentName || !teacherName) {
        return createResponse({ status: "error", message: "بيانات الطالب والمعلم مطلوبة لإتمام الحذف." });
      }

      let normStudent = normalizeArabic(studentName);
      let normTeacher = normalizeArabic(teacherName);

      let deletedFromTrans = false;
      let deletedFromTeacher = false;

      let transSheet = ss.getSheetByName("Transactions");
      if (transSheet && transSheet.getLastRow() > 1) {
        let transRange = transSheet.getRange(1, 1, transSheet.getLastRow(), transSheet.getLastColumn());
        let transValues = transRange.getValues();

        for (let i = transValues.length - 1; i >= 1; i--) {
          if (isMonthSeparatorRow(transValues[i])) continue;
          let rDateVal = transValues[i][0];
          let rStudent = normalizeArabic(transValues[i][1]);
          let rTeacher = normalizeArabic(transValues[i][2]);
          let rCat     = (transValues[i][3] || "").toString().trim();
          let rGrade   = (transValues[i][4] || "").toString().trim();
          let rAmt     = parseFloat(transValues[i][5]);

          let matchStudent = (rStudent === normStudent);
          let matchTeacher = (rTeacher === normTeacher);
          let matchAmount  = (isNaN(targetAmt) || rAmt === targetAmt);
          let matchCat     = (!category || rCat === category);
          let matchGrade   = (!grade || rGrade === grade);
          let matchDate    = true;

          if (dateStr && rDateVal) {
            matchDate = compareDatesFlexible(rDateVal, dateStr);
          }

          if (matchStudent && matchTeacher && matchAmount && matchCat && matchGrade && matchDate) {
            transSheet.deleteRow(i + 1);
            deletedFromTrans = true;
            break;
          }
        }
      }

      let personalSheet = ss.getSheetByName(teacherName);
      if (personalSheet && personalSheet.getLastRow() > 1) {
        let pRange = personalSheet.getRange(1, 1, personalSheet.getLastRow(), personalSheet.getLastColumn());
        let pValues = pRange.getValues();

        for (let j = pValues.length - 1; j >= 1; j--) {
          if (isMonthSeparatorRow(pValues[j])) continue;
          let pDateVal = pValues[j][0];
          let pStudent = normalizeArabic(pValues[j][1]);
          let pCat     = (pValues[j][2] || "").toString().trim();
          let pGrade   = (pValues[j][3] || "").toString().trim();
          let pAmt     = parseFloat(pValues[j][4]);

          let pMatchStudent = (pStudent === normStudent);
          let pMatchAmount  = (isNaN(targetAmt) || pAmt === targetAmt);
          let pMatchCat     = (!category || pCat === category);
          let pMatchGrade   = (!grade || pGrade === grade);
          let pMatchDate    = true;

          if (dateStr && pDateVal) {
            pMatchDate = compareDatesFlexible(pDateVal, dateStr);
          }

          if (pMatchStudent && pMatchAmount && pMatchCat && pMatchGrade && pMatchDate) {
            personalSheet.deleteRow(j + 1);
            deletedFromTeacher = true;
            break;
          }
        }
      }

      if (deletedFromTrans || deletedFromTeacher) {
        if (deletedFromTrans && transSheet) organizeSheetByMonths(transSheet, 4, 5, 6);
        if (deletedFromTeacher && personalSheet) organizeSheetByMonths(personalSheet, 3, 4, 5);
        logAuditAction(ss, "حذف دفعة تحصيل", "الطالب: " + studentName + " | المعلم: " + teacherName + " | المبلغ: " + (isNaN(targetAmt) ? "-" : targetAmt) + " | التاريخ: " + (dateStr || "-"));
        return createResponse({
          status: "success",
          message: "تم حذف معاملة التحصيل بنجاح من الشيت العام ومن صفحة المعلم.",
          deletedFromTransactions: deletedFromTrans,
          deletedFromTeacherSheet: deletedFromTeacher
        });
      } else {
        return createResponse({
          status: "warning",
          message: "لم يتم العثور على سجل مطابق تماماً للحذف، يرجى تحديث البيانات."
        });
      }
    }

    // ---------------------------------------------------------
    // 7. حفظ إعدادات ونسب السنتر للمعلمين (مزامنة عبر الأجهزة)
    // ---------------------------------------------------------
    if (action === "saveSettings") {
      let settingsSheet = getOrCreateSettingsSheet(ss);
      let defaultPctVal = (data.defaultPct !== undefined && data.defaultPct !== null) ? Number(data.defaultPct) : 20;
      let teacherPctsObj = (data.teacherPcts && typeof data.teacherPcts === "object") ? data.teacherPcts : {};

      saveSettingKey(settingsSheet, "defaultCenterPct", String(defaultPctVal));
      saveSettingKey(settingsSheet, "teacherCustomPcts", JSON.stringify(teacherPctsObj));

      return createResponse({ status: "success", message: "تم حفظ الإعدادات والنسب في الشيت بنجاح." });
    }

    return createResponse({ status: "error", message: "إجراء غير معروف: " + action });

  } catch (error) {
    return createResponse({ status: "error", message: error.toString() });
  } finally {
    if (hasLock) {
      try {
        lock.releaseLock();
      } catch (e) {}
    }
  }
}

// =========================================================
// دالة doGet — جلب قائمة المعلمين أو جلب سجلات التحصيل
// =========================================================
function doGet(e) {
    if (!verifyApiToken_(e, null)) return unauthorizedResponse_();
  try {
    let ss = SpreadsheetApp.getActiveSpreadsheet();
    let action = (e && e.parameter && e.parameter.action) ? e.parameter.action : "";

    if (action === "getPendingTransactions") {
      let pendingSheet = ss.getSheetByName("العمليات المعلقة");
      if (!pendingSheet || pendingSheet.getLastRow() <= 1) {
        return createResponse({ status: "success", pendingList: [] });
      }

      let pVals = pendingSheet.getRange(2, 1, pendingSheet.getLastRow() - 1, pendingSheet.getLastColumn()).getValues();
      let list = [];
      let tzPending = ss.getSpreadsheetTimeZone() || "GMT+2";

      for (let p = 0; p < pVals.length; p++) {
        let row = pVals[p];
        if (!row[0]) continue;

        let rawPendDate = row[1];
        let pendDateStr = "";
        if (rawPendDate instanceof Date && !isNaN(rawPendDate.getTime())) {
          pendDateStr = Utilities.formatDate(rawPendDate, tzPending, "yyyy-MM-dd HH:mm");
        } else if (rawPendDate !== null && rawPendDate !== undefined) {
          pendDateStr = rawPendDate.toString().trim();
        }

        let reqStatus = (row[8] || "").toString().trim();
        let parsedItems = [];
        try {
          if (row[9]) parsedItems = JSON.parse(row[9]);
        } catch(e) {}

        list.push({
          requestId: row[0] ? row[0].toString().trim() : "",
          date: pendDateStr,
          studentName: row[2] ? row[2].toString().trim() : "",
          teachers: row[3] ? row[3].toString().trim() : "",
          category: row[4] ? row[4].toString().trim() : "",
          grade: row[5] ? row[5].toString().trim() : "",
          totalAmount: (row[6] !== undefined && row[6] !== null) ? row[6].toString().trim() : "0",
          receiptLink: row[7] ? row[7].toString().trim() : "",
          status: reqStatus || "معلق",
          items: parsedItems
        });
      }

      return createResponse({ status: "success", pendingList: list });
    }

    if (action === "getTransactions") {
      let transSheet = ss.getSheetByName("Transactions");
      if (!transSheet || transSheet.getLastRow() <= 1) {
        return createResponse({ status: "success", transactions: [], totalCount: 0 });
      }

      let lastRow = transSheet.getLastRow();
      let lastCol = Math.max(transSheet.getLastColumn(), 7);
      let values = transSheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
      let transactions = [];
      let tz = ss.getSpreadsheetTimeZone() || "GMT+2";

      for (let i = 0; i < values.length; i++) {
        let row = values[i];
        if (isMonthSeparatorRow(row)) continue;
        let sName = row[1] ? row[1].toString().trim() : "";
        let tName = row[2] ? row[2].toString().trim() : "";
        if (!sName && !tName) continue;

        let rawDate = row[0];
        let dateStr = "";
        if (rawDate instanceof Date && !isNaN(rawDate.getTime())) {
          dateStr = Utilities.formatDate(rawDate, tz, "yyyy-MM-dd HH:mm");
        } else if (rawDate !== null && rawDate !== undefined) {
          dateStr = rawDate.toString().trim();
        }

        let rawAmt = row[5];
        let amtStr = (rawAmt !== undefined && rawAmt !== null) ? rawAmt.toString().trim() : "0";

        transactions.push({
          date: dateStr,
          studentName: sName,
          teacherName: tName,
          category: row[3] ? row[3].toString().trim() : "",
          grade: row[4] ? row[4].toString().trim() : "",
          amount: amtStr,
          fileLink: row[6] ? row[6].toString().trim() : ""
        });
      }

      return createResponse({ status: "success", transactions: transactions, totalCount: transactions.length });
    }

    if (action === "getSettings") {
      let settingsSheet = ss.getSheetByName("Settings");
      if (!settingsSheet || settingsSheet.getLastRow() <= 1) {
        return createResponse({ status: "success", defaultPct: 20, teacherPcts: {} });
      }
      let sVals = settingsSheet.getRange(2, 1, settingsSheet.getLastRow() - 1, 2).getValues();
      let defaultPctOut = 20;
      let teacherPctsOut = {};
      for (let s = 0; s < sVals.length; s++) {
        let k = (sVals[s][0] || "").toString().trim();
        let v = (sVals[s][1] !== undefined && sVals[s][1] !== null) ? sVals[s][1].toString().trim() : "";
        if (k === "defaultCenterPct" && v !== "" && !isNaN(Number(v))) {
          defaultPctOut = Number(v);
        } else if (k === "teacherCustomPcts" && v) {
          try {
            let parsed = JSON.parse(v);
            if (parsed && typeof parsed === "object") teacherPctsOut = parsed;
          } catch (pe) {}
        }
      }
      return createResponse({ status: "success", defaultPct: defaultPctOut, teacherPcts: teacherPctsOut });
    }

    let sheet = ss.getSheetByName("Teachers");
    if (!sheet || sheet.getLastRow() <= 1) {
      return createResponse([]);
    }

    let data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
    let teachers = [];
    for (let j = 0; j < data.length; j++) {
      if (data[j] && data[j][0]) {
        let name = data[j][0].toString().trim();
        if (name !== "" && teachers.indexOf(name) === -1) {
          teachers.push(name);
        }
      }
    }
    return createResponse(teachers);

  } catch (err) {
    return createResponse({ status: "error", message: err.toString() });
  }
}

// =========================================================
// مشغل تلقائي عند التعديل اليدوي داخل الشيت (onEdit)
// =========================================================
function onEdit(e) {
  if (!e || !e.range) return;
  let sheet = e.range.getSheet();
  let sheetName = sheet.getName();
  let editedRow = e.range.getRow();
  let editedCol = e.range.getColumn();

  // تجاهل صف العناوين أو شيت قائمة المعلمين
  if (editedRow <= 1 || sheetName === "Teachers") return;

  if (sheetName === "Transactions") {
    // عمود الفئة (4) أو عمود الصف (5)
    if (editedCol === 4 || editedCol === 5) {
      sortSheetData(sheet, 4, 5);
    }
  } else if (sheetName === "العمليات المعلقة") {
    // عمود الفئة (5) أو عمود الصف (6)
    if (editedCol === 5 || editedCol === 6) {
      sortSheetData(sheet, 5, 6);
    }
  } else {
    // شيتات المعلمين الفردية: عمود الفئة (3) أو عمود الصف (4)
    if (editedCol === 3 || editedCol === 4) {
      sortSheetData(sheet, 3, 4);
    }
  }
}

// =========================================================
// دوال المساعدة والمعمارية (Helper Functions)
// =========================================================

function getOrCreatePendingSheet(ss) {
  var sheetName = "العمليات المعلقة";
  var sheet = ss.getSheetByName(sheetName);
  
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.setRightToLeft(true);

    var headers = [
      "معرف الطلب",
      "التاريخ",
      "اسم الطالب",
      "المعلم/المعلمين",
      "الفئة",
      "الصف",
      "إجمالي المبلغ",
      "رابط الإيصال",
      "الحالة",
      "تفاصيل المعاملات"
    ];

    sheet.appendRow(headers);
    formatHeaderRow(sheet, headers.length, "#854d0e");

    var columnWidths = {
      1: 160,
      2: 165,
      3: 220,
      4: 240,
      5: 125,
      6: 120,
      7: 130,
      8: 260,
      9: 110,
      10: 320
    };

    for (var colIndex in columnWidths) {
      sheet.setColumnWidth(parseInt(colIndex, 10), columnWidths[colIndex]);
    }

    try {
      var maxRows = sheet.getMaxRows();
      if (maxRows > 1) {
        var dataRange = sheet.getRange(2, 1, maxRows - 1, headers.length);
        dataRange.setVerticalAlignment("middle");

        sheet.getRange(2, 1, maxRows - 1, 2).setHorizontalAlignment("center");
        sheet.getRange(2, 5, maxRows - 1, 2).setHorizontalAlignment("center");
        sheet.getRange(2, 7, maxRows - 1, 1).setHorizontalAlignment("center").setNumberFormat("#,##0.00");
        sheet.getRange(2, 9, maxRows - 1, 1).setHorizontalAlignment("center");

        sheet.getRange(2, 4, maxRows - 1, 1).setWrap(true);
        sheet.getRange(2, 10, maxRows - 1, 1).setWrap(true);

        var statusRule = SpreadsheetApp.newDataValidation()
          .requireValueInList(["معلق", "مؤكد", "مرفوض"], true)
          .setAllowInvalid(true)
          .build();
        sheet.getRange(2, 9, maxRows - 1, 1).setDataValidation(statusRule);
      }
    } catch(fmtErr) {}
  }
  
  return sheet;
}

function getOrCreateTransactionsSheet(ss) {
  var sheet = ss.getSheetByName("Transactions");
  if (!sheet) {
    sheet = ss.insertSheet("Transactions");
    sheet.setRightToLeft(true);
    sheet.appendRow(["التاريخ", "اسم الطالب", "المعلم", "الفئة", "الصف", "المبلغ", "رابط الإيصال"]);
    formatHeaderRow(sheet, 7);
  }
  return sheet;
}

function getOrCreateTeacherSheet(ss, teacherName) {
  var sheet = ss.getSheetByName(teacherName);
  if (!sheet) {
    sheet = ss.insertSheet(teacherName);
    sheet.setRightToLeft(true);
    sheet.appendRow(["التاريخ", "اسم الطالب", "الفئة", "الصف", "المبلغ", "رابط الإيصال"]);
    formatHeaderRow(sheet, 6);
  }
  return sheet;
}

var _cachedTempFolder = null;
function getOrCreateTempReceiptsFolder() {
  if (_cachedTempFolder) return _cachedTempFolder;
  try {
    var props = PropertiesService.getScriptProperties();
    var cachedId = props.getProperty("MAIN_RECEIPTS_FOLDER_ID");
    if (cachedId) {
      try {
        _cachedTempFolder = DriveApp.getFolderById(cachedId);
        return _cachedTempFolder;
      } catch(e) {}
    }

    var folder = DriveApp.getFolderById(FOLDER_ID);
    try {
      folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch(e) {}

    props.setProperty("MAIN_RECEIPTS_FOLDER_ID", folder.getId());
    _cachedTempFolder = folder;
    return _cachedTempFolder;
  } catch(err) {
    return null;
  }
}

function uploadTempReceiptSafely(base64Data, mimeType, fileName, studentName) {
  if (!base64Data) {
    return "لا يوجد إيصال";
  }
  try {
    var folder = getOrCreateTempReceiptsFolder();
    if (!folder) {
      return uploadReceiptSafely(base64Data, mimeType, fileName, studentName);
    }
    var decoded = Utilities.base64Decode(base64Data);
    var safeMime = mimeType || "image/jpeg";
    var safeName = fileName || ("temp_receipt_" + (studentName ? studentName.replace(/\s+/g, '_') : "student") + "_" + new Date().getTime() + ".jpg");
    var blob = Utilities.newBlob(decoded, safeMime, safeName);
    var file = folder.createFile(blob);
    try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch(e){}
    return file.getUrl();
  } catch (err) {
    return "فشل رفع الإيصال: " + err.message;
  }
}

function deleteReceiptFileSafely(fileUrl) {
  if (!fileUrl || typeof fileUrl !== 'string' || fileUrl.indexOf('drive.google.com') === -1) return;
  try {
    var fileId = "";
    var m1 = fileUrl.match(/[-\w]{25,}/);
    if (m1) fileId = m1[0];
    if (fileId) {
      var file = DriveApp.getFileById(fileId);
      file.setTrashed(true);
    }
  } catch(e) {}
}

function uploadReceiptSafely(base64Data, mimeType, fileName, studentName) {
  if (!base64Data) {
    return "لا يوجد إيصال";
  }
  try {
    var folder = getOrCreateTempReceiptsFolder() || DriveApp.getFolderById(FOLDER_ID);
    var decoded = Utilities.base64Decode(base64Data);
    var safeMime = mimeType || "image/jpeg";
    var safeName = fileName || ("receipt_" + (studentName ? studentName.replace(/\s+/g, '_') : "student") + "_" + new Date().getTime() + ".jpg");
    var blob = Utilities.newBlob(decoded, safeMime, safeName);
    var file = folder.createFile(blob);
    try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch(e){}
    return file.getUrl();
  } catch (err) {
    return "فشل رفع الإيصال: " + err.message;
  }
}

function isMonthSeparatorRow(row) {
  if (!row || !row[0]) return false;
  return row[0].toString().indexOf(MONTH_SEPARATOR_PREFIX) === 0;
}

function getArabicMonthName(ym) {
  var monthsAr = {
    "01": "يناير", "02": "فبراير", "03": "مارس", "04": "أبريل",
    "05": "مايو", "06": "يونيو", "07": "يوليو", "08": "أغسطس",
    "09": "سبتمبر", "10": "أكتوبر", "11": "نوفمبر", "12": "ديسمبر"
  };
  var parts = (ym || "").split("-");
  if (parts.length === 2 && monthsAr[parts[1]]) {
    return monthsAr[parts[1]] + " " + parts[0];
  }
  return ym;
}

/**
 * فصل الشهور داخل الشيت (المجمع أو شيت المعلم) باستخدام فاصل لوني فقط بدون أي نصوص
 * مع تلوين متناوب للشهور وترتيب كل شهر حسب الفئة والصف
 */
function organizeSheetByMonths(sheet, catCol, gradeCol) {
  if (!sheet) return;
  var lastRow = sheet.getLastRow();
  if (lastRow <= 1) return;

  var lastCol = sheet.getLastColumn();
  if (lastCol < 1 || catCol > lastCol || gradeCol > lastCol) return;

  var range = sheet.getRange(2, 1, lastRow - 1, lastCol);
  var rawValues = range.getValues();

  // 1. استبعاد صفوف الفواصل القديمة (النصية أو الفارغة)
  var dataRows = [];
  for (var i = 0; i < rawValues.length; i++) {
    var r = rawValues[i];
    if (isMonthSeparatorRow(r)) continue;
    if (!r[0] && !r[1]) continue;
    dataRows.push(r);
  }

  if (dataRows.length === 0) {
    if (lastRow > 1) {
      sheet.deleteRows(2, lastRow - 1);
    }
    return;
  }

  // 2. تجميع الصفوف حسب الشهر (YYYY-MM)
  var monthGroups = {};
  for (var j = 0; j < dataRows.length; j++) {
    var row = dataRows[j];
    var ym = extractYearMonth(row[0], false) || "غير محدد";
    if (!monthGroups[ym]) monthGroups[ym] = [];
    monthGroups[ym].push(row);
  }

  // 3. ترتيب الشهور من الأحدث للأقدم
  var monthKeys = Object.keys(monthGroups).sort().reverse();

  // ألوان خلفية هادئة متناوبة لتمييز كل شهر عن الآخر
  var monthBgPalette = ["#ffffff", "#eff6ff", "#f0fdf4", "#fefce8"];

  // 4. بناء المصفوفة النهائية مع صف فاصل لوني فارغ بين الشهور
  var finalRows = [];
  var rowColors = [];
  var separatorSheetRows = [];

  for (var m = 0; m < monthKeys.length; m++) {
    var mk = monthKeys[m];
    var groupRows = monthGroups[mk];
    var bgColor = monthBgPalette[m % monthBgPalette.length];

    // ترتيب صفوف الشهر حسب الفئة والصف
    groupRows.sort(function(a, b) {
      var catA = (a[catCol - 1] || "").toString().trim();
      var catB = (b[catCol - 1] || "").toString().trim();
      var indexA = VALID_CATEGORIES.indexOf(catA);
      var indexB = VALID_CATEGORIES.indexOf(catB);
      if (indexA === -1) indexA = 999;
      if (indexB === -1) indexB = 999;
      if (indexA !== indexB) return indexA - indexB;

      var gradeA = (a[gradeCol - 1] || "").toString().trim();
      var gradeB = (b[gradeCol - 1] || "").toString().trim();
      var gradeOrderList = GRADE_ORDERS[catA] || [];
      var gradeIndexA = gradeOrderList.indexOf(gradeA);
      var gradeIndexB = gradeOrderList.indexOf(gradeB);
      if (gradeIndexA === -1) gradeIndexA = 999;
      if (gradeIndexB === -1) gradeIndexB = 999;
      return gradeIndexA - gradeIndexB;
    });

    // إضافة صف فاصل لوني فارغ تماماً بين الشهور (بدءاً من الشهر الثاني)
    if (m > 0) {
      var sepRow = [];
      var sepColorRow = [];
      for (var c = 0; c < lastCol; c++) {
        sepRow.push("");
        sepColorRow.push("#1e3a8a"); // شريط فاصل لوني واضح بين الشهور
      }
      finalRows.push(sepRow);
      rowColors.push(sepColorRow);
      separatorSheetRows.push(finalRows.length + 1);
    }

    for (var g = 0; g < groupRows.length; g++) {
      finalRows.push(groupRows[g]);
      var dataColorRow = [];
      for (var dc = 0; dc < lastCol; dc++) dataColorRow.push(bgColor);
      rowColors.push(dataColorRow);
    }
  }

  // 5. كتابة البيانات وتنظيف أي صفوف زائدة
  var oldDataRowsCount = lastRow - 1;
  if (oldDataRowsCount > finalRows.length) {
    sheet.deleteRows(2 + finalRows.length, oldDataRowsCount - finalRows.length);
  }

  var writeRange = sheet.getRange(2, 1, finalRows.length, lastCol);
  writeRange.setValues(finalRows);
  writeRange.setBackgrounds(rowColors);
  writeRange.setFontColor("#0f172a");
  writeRange.setFontWeight("normal");
  writeRange.setWrap(true);
  writeRange.setHorizontalAlignment("center");
  writeRange.setVerticalAlignment("middle");

  // ضبط ارتفاع الصفوف: البيانات عادي والفاصل اللوني شريط رفيع أنيق
  sheet.setRowHeights(2, finalRows.length, 26);
  for (var s = 0; s < separatorSheetRows.length; s++) {
    sheet.setRowHeight(separatorSheetRows[s], 10);
  }
}

/**
 * دالة الترتيب المخصصة حسب الفئة والصف مع حماية الحدود
 */
function sortSheetData(sheet, catCol, gradeCol) {
  var lastRow = sheet.getLastRow();
  if (lastRow <= 2) return;

  var lastCol = sheet.getLastColumn();
  if (lastCol < 1 || catCol > lastCol || gradeCol > lastCol) return;

  var range = sheet.getRange(2, 1, lastRow - 1, lastCol);
  var values = range.getValues();

  values.sort(function(a, b) {
    var catA = (a[catCol - 1] || "").toString().trim();
    var catB = (b[catCol - 1] || "").toString().trim();

    var indexA = VALID_CATEGORIES.indexOf(catA);
    var indexB = VALID_CATEGORIES.indexOf(catB);

    if (indexA === -1) indexA = 999;
    if (indexB === -1) indexB = 999;

    if (indexA !== indexB) {
      return indexA - indexB;
    }

    var gradeA = (a[gradeCol - 1] || "").toString().trim();
    var gradeB = (b[gradeCol - 1] || "").toString().trim();

    var gradeOrderList = GRADE_ORDERS[catA] || [];
    var gradeIndexA = gradeOrderList.indexOf(gradeA);
    var gradeIndexB = gradeOrderList.indexOf(gradeB);

    if (gradeIndexA === -1) gradeIndexA = 999;
    if (gradeIndexB === -1) gradeIndexB = 999;

    return gradeIndexA - gradeIndexB;
  });

  range.setValues(values);
}

function formatHeaderRow(sheet, cols, bgColor) {
  bgColor = bgColor || "#1e3a8a";
  var headerRange = sheet.getRange(1, 1, 1, cols);
  headerRange.setBackground(bgColor);
  headerRange.setFontColor("#ffffff");
  headerRange.setFontWeight("bold");
  headerRange.setFontSize(11);
  headerRange.setHorizontalAlignment("center");
  headerRange.setVerticalAlignment("middle");
  headerRange.setWrap(true);
  sheet.setFrozenRows(1);
  sheet.setRowHeight(1, 35);
  for (var col = 1; col <= cols; col++) {
    sheet.setColumnWidth(col, 160);
  }
}

function formatSheetCells(sheet) {
  if (!sheet) return;
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow <= 1 || lastCol < 1) return;

  var range = sheet.getRange(2, 1, lastRow - 1, lastCol);
  range.setWrap(true);
  range.setHorizontalAlignment("center");
  range.setVerticalAlignment("middle");
}

function createResponse(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

function normalizeArabic(text) {
  if (!text) return "";
  var s = text.toString().trim();
  s = s.replace(/[\u064B-\u065F\u0640]/g, '');
  s = s.replace(/\bعبد\s+([\u0621-\u064A])/g, 'عبد$1');
  s = s.replace(/\b(أبو|ابو|أبي|ابي|أبا|ابا)\s+([\u0621-\u064A])/g, '$1$2');
  s = s.replace(/\bابن\s+/g, 'بن ');
  s = s.replace(/[إأآٱ]/g, 'ا');
  s = s.replace(/ة\b/g, 'ه');
  s = s.replace(/[ىي]/g, 'ى');
  return s.replace(/\s+/g, ' ').trim();
}

function extractYearMonth(rawDate, fallbackToCurrent) {
  if (!rawDate) {
    if (fallbackToCurrent) {
      return Utilities.formatDate(new Date(), "GMT+2", "yyyy-MM");
    }
    return "";
  }
  if (Object.prototype.toString.call(rawDate) === '[object Date]' && !isNaN(rawDate.getTime())) {
    return Utilities.formatDate(rawDate, "GMT+2", "yyyy-MM");
  }
  var str = rawDate.toString()
    .replace(/[\u200E\u200F\u202A-\u202E\u061C]/g, '')
    .replace(/[\u0660-\u0669]/g, function(d) { return String(d.charCodeAt(0) - 1632); })
    .replace(/[\u06F0-\u06F9]/g, function(d) { return String(d.charCodeAt(0) - 1776); })
    .replace(/\([^\)]*\)/g, '')
    .trim();

  var m1 = str.match(/(\d{4})[-\/](\d{1,2})/);
  if (m1) {
    var mStr = ("0" + m1[2]).slice(-2);
    return m1[1] + "-" + mStr;
  }
  var m2 = str.match(/(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})/);
  if (m2) {
    var dNum = parseInt(m2[1], 10);
    var mNum = parseInt(m2[2], 10);
    if (mNum > 12 && dNum <= 12) {
      mNum = dNum;
    }
    var mStr2 = ("0" + mNum).slice(-2);
    return m2[3] + "-" + mStr2;
  }
  try {
    var d = new Date(str);
    if (!isNaN(d.getTime())) {
      return Utilities.formatDate(d, "GMT+2", "yyyy-MM");
    }
  } catch(e) {}

  if (fallbackToCurrent) {
    return Utilities.formatDate(new Date(), "GMT+2", "yyyy-MM");
  }
  return "";
}

function saveIdempotentResponse(clientTxId, payloadObj) {
  var jsonStr = JSON.stringify(payloadObj);
  if (clientTxId) {
    try {
      CacheService.getScriptCache().put("TX_" + clientTxId, jsonStr, 600);
    } catch (e) {}
  }
  return ContentService
    .createTextOutput(jsonStr)
    .setMimeType(ContentService.MimeType.JSON);
}

function getRowSortScore(cat, grade) {
  var c = (cat || "").toString().trim();
  var g = (grade || "").toString().trim();
  var cIdx = VALID_CATEGORIES.indexOf(c);
  if (cIdx === -1) cIdx = 999;
  var gList = GRADE_ORDERS[c] || [];
  var gIdx = gList.indexOf(g);
  if (gIdx === -1) gIdx = 999;
  return cIdx * 1000 + gIdx;
}

/**
 * إدراج سريع ومرتب داخل الشهر المناسب دون إعادة بناء أو تنسيق الشيت بالكامل
 * يقلص زمن الحفظ من 25-40 ثانية إلى أقل من ثانية واحدة
 */
function insertRowsOrganizedFast(sheet, newRows, catCol, gradeCol) {
  if (!sheet || !newRows || newRows.length === 0) return;

  var lastRow = sheet.getLastRow();
  var cols = newRows[0].length;

  // إذا كان الشيت فارغاً تماماً (ترويسة فقط)
  if (lastRow <= 1) {
    if (newRows.length === 1) {
      var r1 = sheet.getRange(2, 1, 1, cols);
      r1.setValues(newRows);
      r1.setBackground("#ffffff");
      r1.setFontColor("#0f172a");
      r1.setFontWeight("normal");
      r1.setWrap(true);
      r1.setHorizontalAlignment("center");
      r1.setVerticalAlignment("middle");
      sheet.setRowHeight(2, 26);
      return;
    }
    var startR = 2;
    sheet.getRange(startR, 1, newRows.length, cols).setValues(newRows);
    organizeSheetByMonths(sheet, catCol, gradeCol);
    return;
  }

  // التحقق من أن جميع الصفوف الجديدة تنتمي لنفس الشهر الموجود بالفعل في الشيت
  var firstYm = extractYearMonth(newRows[0][0], true);
  var singleMonthBatch = true;
  for (var n = 1; n < newRows.length; n++) {
    if (extractYearMonth(newRows[n][0], true) !== firstYm) {
      singleMonthBatch = false;
      break;
    }
  }

  if (!singleMonthBatch) {
    sheet.getRange(lastRow + 1, 1, newRows.length, cols).setValues(newRows);
    organizeSheetByMonths(sheet, catCol, gradeCol);
    return;
  }

  // قراءة عمود التاريخ والفئة والصف فقط (بدون getBackgrounds الثقيلة على كامل الشيت إلا عند الحاجة)
  var readCols = Math.max(catCol, gradeCol);
  var existingVals = sheet.getRange(2, 1, lastRow - 1, readCols).getValues();

  var blockStart = -1;
  var blockEnd = -1;
  var blockBg = "#ffffff";

  for (var i = 0; i < existingVals.length; i++) {
    var row = existingVals[i];
    if (isMonthSeparatorRow(row) || (!row[0] && !row[1])) {
      if (blockStart !== -1) break;
      continue;
    }
    var rowYm = extractYearMonth(row[0], false);
    if (rowYm === firstYm) {
      if (blockStart === -1) {
        blockStart = i;
      }
      blockEnd = i;
    } else if (blockStart !== -1) {
      break;
    }
  }

  // إذا لم يكن الشهر موجوداً بعد في الشيت، نضيف الصفوف فوراً بدون إعادة بناء الشيت بالكامل لتجنب البطء
  if (blockStart === -1) {
    var appendRng = sheet.getRange(lastRow + 1, 1, newRows.length, cols);
    appendRng.setValues(newRows);
    appendRng.setBackground("#ffffff")
             .setFontColor("#0f172a")
             .setFontWeight("normal")
             .setWrap(true)
             .setHorizontalAlignment("center")
             .setVerticalAlignment("middle");
    sheet.setRowHeights(lastRow + 1, newRows.length, 26);
    return;
  }

  // قراءة لون الخلفية من صف واحد فقط بدلاً من قراءة كامل الشيت
  try {
    blockBg = sheet.getRange(2 + blockStart, 1).getBackground() || "#ffffff";
  } catch (bgErr) {
    blockBg = "#ffffff";
  }

  // دمج الإدراج في عملية مجمعة واحدة لكل موقع متشابه لتقليل استدعاءات Sheets RPC
  var groups = {};
  for (var k = 0; k < newRows.length; k++) {
    var newRow = newRows[k];
    var newScore = getRowSortScore(newRow[catCol - 1], newRow[gradeCol - 1]);
    var insertOffset = blockEnd + 1;

    for (var idx = blockStart; idx <= blockEnd; idx++) {
      var curScore = getRowSortScore(existingVals[idx][catCol - 1], existingVals[idx][gradeCol - 1]);
      if (newScore < curScore) {
        insertOffset = idx;
        break;
      }
    }

    if (!groups[insertOffset]) groups[insertOffset] = [];
    groups[insertOffset].push(newRow);
  }

  // الإدراج من الأسفل للأعلى للحفاظ على صحة الإزاحات (offsets) بدون أي تعارض
  var offsets = Object.keys(groups).map(function(x) { return parseInt(x, 10); }).sort(function(a, b) { return b - a; });
  for (var g = 0; g < offsets.length; g++) {
    var off = offsets[g];
    var batch = groups[off];
    var targetSheetRow = 2 + off;
    var curLastRow = sheet.getLastRow();
    var didInsert = false;
    if (targetSheetRow <= curLastRow) {
      sheet.insertRowsBefore(targetSheetRow, batch.length);
      didInsert = true;
    }

    var writeRng = sheet.getRange(targetSheetRow, 1, batch.length, cols);
    writeRng.setValues(batch);
    writeRng.setBackground(blockBg);
    if (!didInsert || targetSheetRow === 2) {
      writeRng.setFontColor("#0f172a")
              .setFontWeight("normal")
              .setWrap(true)
              .setHorizontalAlignment("center")
              .setVerticalAlignment("middle");
      sheet.setRowHeights(targetSheetRow, batch.length, 26);
    }
  }
}

function normalizeGradeForDup(g) {
  if (!g) return "";
  var s = normalizeArabic(g.toString().replace(/^(الصف|صف)\s+/g, '')).replace(/^ال/, '');
  s = s.replace(/^(اولى|اولي)$/, 'اول')
       .replace(/^(ثانىه|تانىه|ثانى|تانى)$/, 'ثانى')
       .replace(/^(ثالثه|تالته|ثالث|تالت)$/, 'ثالث')
       .replace(/^(رابعه)$/, 'رابع')
       .replace(/^(خامسه)$/, 'خامس')
       .replace(/^(سادسه)$/, 'سادس');
  return s;
}

function buildExistingPaymentIndex(transSheet) {
  var index = {};
  if (!transSheet || transSheet.getLastRow() <= 1) return index;

  var vals = transSheet.getRange(2, 1, transSheet.getLastRow() - 1, 5).getValues();
  for (var i = 0; i < vals.length; i++) {
    if (isMonthSeparatorRow(vals[i])) continue;
    var rowDate = vals[i][0];
    var rowStudent = vals[i][1];
    var rowTeacher = vals[i][2];
    if (!rowStudent || !rowTeacher) continue;

    var rowMonth = extractYearMonth(rowDate, false);
    if (!rowMonth) continue;

    var key = normalizeArabic(rowStudent) + "|||" + normalizeArabic(rowTeacher) + "|||" + rowMonth;
    if (!index[key]) index[key] = [];
    index[key].push({
      category: normalizeArabic(vals[i][3] || ""),
      grade: normalizeGradeForDup(vals[i][4] || ""),
      existingDate: (rowDate instanceof Date ? Utilities.formatDate(rowDate, "GMT+2", "yyyy-MM-dd") : (rowDate ? rowDate.toString() : rowMonth))
    });
  }
  return index;
}

function checkDuplicateInIndex(txIndex, studentName, teacherName, dateStr, category, grade) {
  var targetMonth = extractYearMonth(dateStr, true);
  var key = normalizeArabic(studentName) + "|||" + normalizeArabic(teacherName) + "|||" + targetMonth;
  var matches = txIndex[key];
  if (!matches || matches.length === 0) {
    return { isDuplicate: false };
  }

  var normCat = normalizeArabic(category || "");
  var normGrd = normalizeGradeForDup(grade || "");
  for (var i = 0; i < matches.length; i++) {
    var m = matches[i];
    if (normCat && m.category && m.category !== normCat) continue;
    if (normGrd && m.grade && m.grade !== normGrd) continue;
    return {
      isDuplicate: true,
      month: targetMonth,
      existingDate: m.existingDate
    };
  }
  return { isDuplicate: false };
}

function checkExistingPayment(ss, studentName, teacherName, dateStr, category, grade) {
  var transSheet = ss.getSheetByName("Transactions");
  if (!transSheet || transSheet.getLastRow() <= 1) {
    return { isDuplicate: false };
  }
  var txIndex = buildExistingPaymentIndex(transSheet);
  return checkDuplicateInIndex(txIndex, studentName, teacherName, dateStr, category, grade);
}

function extractYMDForGas(rawDate) {
  if (!rawDate) return "";
  if (Object.prototype.toString.call(rawDate) === '[object Date]' && !isNaN(rawDate.getTime())) {
    return Utilities.formatDate(rawDate, "GMT+2", "yyyy-MM-dd");
  }
  var str = rawDate.toString()
    .replace(/[\u200E\u200F\u202A-\u202E\u061C]/g, '')
    .replace(/[\u0660-\u0669]/g, function(d) { return String(d.charCodeAt(0) - 1632); })
    .replace(/[\u06F0-\u06F9]/g, function(d) { return String(d.charCodeAt(0) - 1776); })
    .replace(/\([^\)]*\)/g, '')
    .trim();

  var mIso = str.match(/(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
  if (mIso) {
    return mIso[1] + "-" + ("0" + mIso[2]).slice(-2) + "-" + ("0" + mIso[3]).slice(-2);
  }
  var mDMY = str.match(/(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})/);
  if (mDMY) {
    var dNum = parseInt(mDMY[1], 10);
    var mNum = parseInt(mDMY[2], 10);
    if (mNum > 12 && dNum <= 12) {
      var tmp = dNum; dNum = mNum; mNum = tmp;
    }
    return mDMY[3] + "-" + ("0" + mNum).slice(-2) + "-" + ("0" + dNum).slice(-2);
  }
  try {
    var d = new Date(str);
    if (!isNaN(d.getTime())) {
      return Utilities.formatDate(d, "GMT+2", "yyyy-MM-dd");
    }
  } catch(e) {}
  return "";
}

function compareDatesFlexible(sheetDate, targetDateStr) {
  if (!sheetDate || !targetDateStr) return true;
  var ymd1 = extractYMDForGas(sheetDate);
  var ymd2 = extractYMDForGas(targetDateStr);
  if (ymd1 && ymd2) {
    return ymd1 === ymd2;
  }
  var sDate = sheetDate.toString().trim();
  var tDate = targetDateStr.toString().trim();
  return sDate.indexOf(tDate) !== -1 || tDate.indexOf(sDate) !== -1;
}

// =========================================================
// دوال الإعدادات وسجل التدقيق (Settings & Audit Log)
// =========================================================
function getOrCreateSettingsSheet(ss) {
  var sheet = ss.getSheetByName("Settings");
  if (!sheet) {
    sheet = ss.insertSheet("Settings");
    sheet.setRightToLeft(true);
    sheet.appendRow(["المفتاح", "القيمة"]);
    formatHeaderRow(sheet, 2, "#4f46e5");
  }
  return sheet;
}

function saveSettingKey(sheet, key, value) {
  var lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    var vals = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
    for (var i = 0; i < vals.length; i++) {
      if ((vals[i][0] || "").toString().trim() === key) {
        sheet.getRange(i + 2, 2).setValue(value);
        return;
      }
    }
  }
  sheet.appendRow([key, value]);
}

function logAuditAction(ss, actionType, details) {
  try {
    var sheet = ss.getSheetByName("سجل التدقيق");
    if (!sheet) {
      sheet = ss.insertSheet("سجل التدقيق");
      sheet.setRightToLeft(true);
      sheet.appendRow(["التاريخ والوقت", "نوع العملية", "التفاصيل"]);
      formatHeaderRow(sheet, 3, "#0f172a");
    }
    var tz = ss.getSpreadsheetTimeZone() || "GMT+2";
    var nowStr = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd HH:mm:ss");
    sheet.appendRow([nowStr, actionType, details]);
  } catch (e) {}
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

