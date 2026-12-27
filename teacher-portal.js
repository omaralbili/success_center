/* ===================================================
   teacher-portal.js — منصة المعلمين لإدارة الدرجات والتقارير
   =================================================== */
const STUDENTS_DB_URL = "https://script.google.com/macros/s/AKfycbx35GjixD83S6R69c2mnA9KvgG93I0PX-yrIDdokwLRzaTTkd9fRR3fwuyHRWLUJDK5/exec";
const DEFAULT_TEACHERS_PORTAL_URL = "https://script.google.com/macros/s/AKfycbxK1cxFZPPVveYQLUqNSoELW-utx3gIYJYXaB2DLz2yvvpglpEyWUiDcCu25Ulxiv6GIw/exec";
const PORTAL_URL_STORAGE_KEY = "center_teachers_portal_url";
const TEACHER_SESSION_KEY = "center_teacher_portal_session";

function getTeachersPortalUrl() {
    return (localStorage.getItem(PORTAL_URL_STORAGE_KEY) || DEFAULT_TEACHERS_PORTAL_URL || "").trim();
}

const TP_GRADES_DATA = {
    "ابتدائي":        ["تأسيس", "الثالث", "الرابع", "الخامس", "السادس"],
    "ابتدائي لغات":   ["تأسيس", "الثالث", "الرابع", "الخامس", "السادس"],
    "اعدادي":         ["الأول", "الثاني", "الثالث"],
    "اعدادي لغات":    ["الأول", "الثاني", "الثالث"],
    "ثانوي":          ["الأول", "الثاني", "الثالث"],
    "ثانوي لغات":     ["الأول", "الثاني", "الثالث"]
};

let currentTeacherAccount = null;
let teacherStudents = [];
let teacherReports = [];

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

function escapeHtml(s) {
    return String(s || '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function showTpToast(msg, type = "info") {
    const box = document.getElementById("tpToastContainer");
    if (!box) return;
    const t = document.createElement("div");
    t.className = `tp-toast ${type}`;
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => t.remove(), 3500);
}

function initTpTheme() {
    const theme = localStorage.getItem("theme") || "light";
    document.documentElement.setAttribute("data-theme", theme);
}

function toggleTpTheme() {
    const cur = document.documentElement.getAttribute("data-theme") || "light";
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("theme", next);
}

function initDefaultMonths() {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const mf = document.getElementById("tpMonthFilter");
    const rf = document.getElementById("tpRepMonth");
    if (mf && !mf.value) mf.value = ym;
    if (rf && !rf.value) rf.value = ym;
}

const TP_LOGIN_GUARD_KEY = "center_teacher_login_guard";

function hasTpInjectionPayload(str) {
    if (!str || typeof str !== "string") return false;
    if (str.length > 48) return true;
    return /([<>'"`;\\\0]|--|\/\*|\*\/|<script|javascript:|on\w+\s*=|eval\s*\(|alert\s*\(|document\.|window\.)/i.test(str);
}

function getTpLoginGuard() {
    try {
        const raw = localStorage.getItem(TP_LOGIN_GUARD_KEY);
        if (raw) return JSON.parse(raw);
    } catch (_) {}
    return { fails: 0, lockedUntil: 0 };
}

function saveTpLoginGuard(state) {
    try { localStorage.setItem(TP_LOGIN_GUARD_KEY, JSON.stringify(state)); } catch (_) {}
}

async function handleTeacherLogin(e) {
    e.preventDefault();

    const guard = getTpLoginGuard();
    if (guard.lockedUntil && Date.now() < guard.lockedUntil) {
        const secs = Math.ceil((guard.lockedUntil - Date.now()) / 1000);
        showTpToast(`⛔ تم قفل الدخول مؤقتاً لكثرة المحاولات الخاطئة. انتظر ${secs} ثانية.`, "danger");
        return;
    }

    const userEl = document.getElementById("tpLoginUser");
    const passEl = document.getElementById("tpLoginPass");
    const username = (userEl?.value || "").trim();
    const password = (passEl?.value || "").trim();
    const portalUrl = getTeachersPortalUrl();

    if (hasTpInjectionPayload(username) || hasTpInjectionPayload(password) || !/^[a-zA-Z0-9_.\-\u0621-\u064A]{2,32}$/.test(username)) {
        if (userEl) userEl.value = "";
        if (passEl) passEl.value = "";
        showTpToast("⚠️ إدخال غير صالح أو رموز محظورة! تم رفض الطلب.", "danger");
        return;
    }

    if (!portalUrl) {
        showTpToast("يرجى ربط رابط منصة المعلمين (Google Apps Script) من لوحة الإدارة العليا أولاً.", "warning");
        return;
    }

    const btn = document.getElementById("tpLoginBtn");
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> جاري التحقق...';
    }

    try {
        const res = await fetch(portalUrl, {
            method: "POST",
            body: JSON.stringify({ action: "teacherLogin", username, password })
        });
        const data = await res.json();
        if (data && data.status === "success" && data.account) {
            saveTpLoginGuard({ fails: 0, lockedUntil: 0 });
            currentTeacherAccount = data.account;
            localStorage.setItem(TEACHER_SESSION_KEY, JSON.stringify({
                account: data.account,
                exp: Date.now() + (14 * 24 * 60 * 60 * 1000)
            }));
            enterTeacherWorkspace();
            showTpToast(`مرحباً أ/ ${data.account.teacherName}`, "success");
        } else {
            const nextFails = (guard.fails || 0) + 1;
            const lockedUntil = nextFails >= 5 ? (Date.now() + 60000) : 0;
            saveTpLoginGuard({ fails: lockedUntil ? 0 : nextFails, lockedUntil });
            if (passEl) passEl.value = "";
            showTpToast(lockedUntil
                ? "⛔ تم تجاوز 5 محاولات خاطئة! تم قفل الدخول لمدة 60 ثانية."
                : ((data && data.message) || "بيانات الدخول غير صحيحة."), "danger");
        }
    } catch (err) {
        showTpToast("تعذر الاتصال بالخادم، يرجى المحاولة مرة أخرى.", "danger");
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-right-to-bracket"></i> <span>دخول إلى لوحة المعلم</span>';
        }
    }
}

function teacherLogout() {
    localStorage.removeItem(TEACHER_SESSION_KEY);
    currentTeacherAccount = null;
    document.getElementById("teacherDashboardView").style.display = "none";
    document.getElementById("teacherLoginView").style.display = "flex";
}

function enterTeacherWorkspace() {
    if (!currentTeacherAccount) return;
    document.getElementById("teacherLoginView").style.display = "none";
    document.getElementById("teacherDashboardView").style.display = "block";
    document.getElementById("tpWelcomeTeacher").textContent = `أهلاً بك، أ/ ${currentTeacherAccount.teacherName}`;
    initDefaultMonths();
    refreshTeacherData();
}

async function refreshTeacherData() {
    if (!currentTeacherAccount) return;
    const normT = normalizeAr(currentTeacherAccount.teacherName);
    const portalUrl = getTeachersPortalUrl();

    // 1. تحميل طلاب المعلم من قاعدة بيانات الطلاب
    try {
        const cachedSt = localStorage.getItem("center_students_db_cache");
        if (cachedSt) {
            const parsed = JSON.parse(cachedSt);
            if (Array.isArray(parsed)) {
                teacherStudents = parsed.filter(s => normalizeAr(s.teacherName || s.teacher) === normT);
                renderTeacherWorkspace();
            }
        }
    } catch (_) {}

    const pStudents = fetch(STUDENTS_DB_URL.includes("?") ? `${STUDENTS_DB_URL}&t=${Date.now()}` : `${STUDENTS_DB_URL}?t=${Date.now()}`)
        .then(r => r.json())
        .then(data => {
            if (Array.isArray(data)) {
                teacherStudents = data.map((item, idx) => ({
                    id: item.id || idx + 1,
                    studentName: (item.studentName || item.name || "").trim(),
                    teacherName: (item.teacherName || item.teacher || "").trim(),
                    category: (item.category || "").trim(),
                    grade: (item.grade || "").trim()
                })).filter(s => s.studentName && normalizeAr(s.teacherName) === normT);
            }
        }).catch(() => {});

    const cachedRepKey = `center_tp_reports_${normT}`;
    try {
        const cachedRep = localStorage.getItem(cachedRepKey);
        if (cachedRep) {
            const parsedRep = JSON.parse(cachedRep);
            if (Array.isArray(parsedRep)) {
                teacherReports = parsedRep;
                renderTeacherWorkspace();
            }
        }
    } catch (_) {}

    const pReports = portalUrl
        ? fetch(`${portalUrl}?action=getStudentReports&teacher=${encodeURIComponent(currentTeacherAccount.teacherName)}&t=${Date.now()}`)
            .then(r => r.json())
            .then(d => {
                if (d && Array.isArray(d.reports)) {
                    teacherReports = d.reports;
                    try { localStorage.setItem(cachedRepKey, JSON.stringify(teacherReports)); } catch (_) {}
                }
            }).catch(() => {})
        : Promise.resolve();

    await Promise.all([pStudents, pReports]);
    renderTeacherWorkspace();
}

function extractYMTeacher(raw) {
    if (!raw) return "";
    const str = String(raw).trim();
    const m1 = str.match(/(\d{4})[-\/](\d{1,2})/);
    if (m1) return `${m1[1]}-${String(m1[2]).padStart(2, '0')}`;
    const d = new Date(str);
    if (!isNaN(d.getTime())) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }
    return str;
}

function renderTeacherWorkspace() {
    const groupsMap = new Map();
    const catsSet = new Set();
    teacherStudents.forEach(s => {
        const label = `${s.category || "غير محدد"} — ${s.grade || "عام"}`;
        groupsMap.set(label, (groupsMap.get(label) || 0) + 1);
        if (s.category) catsSet.add(s.category);
    });

    const monthFilter = document.getElementById("tpMonthFilter")?.value || "";
    const monthReports = monthFilter
        ? teacherReports.filter(r => (extractYMTeacher(r.month) || r.month) === monthFilter)
        : teacherReports;

    document.getElementById("tpKpiGroups").textContent = groupsMap.size;
    document.getElementById("tpKpiStudents").textContent = teacherStudents.length;
    document.getElementById("tpKpiReports").textContent = monthReports.length;

    // تعبئة القائمة المنسدلة للمراحل الدراسية حسب طلاب المعلم
    const catSel = document.getElementById("tpFilterCategory");
    if (catSel) {
        const prevCat = catSel.value;
        catSel.innerHTML = '<option value="">-- كل المراحل --</option>';
        Array.from(catsSet).sort((a, b) => a.localeCompare(b, 'ar')).forEach(c => {
            catSel.add(new Option(c, c));
        });
        if (prevCat && catsSet.has(prevCat)) catSel.value = prevCat;
    }

    populateTpFilterGrades();
    renderStudentsList();
    renderReportsTable(monthReports);
}

function populateTpFilterGrades() {
    const catVal = document.getElementById("tpFilterCategory")?.value || "";
    const grdSel = document.getElementById("tpFilterGrade");
    if (!grdSel) return;
    const prevGrd = grdSel.value;
    grdSel.innerHTML = '<option value="">-- كل الصفوف --</option>';

    const gradesSet = new Set();
    if (catVal && TP_GRADES_DATA[catVal]) {
        TP_GRADES_DATA[catVal].forEach(g => gradesSet.add(g));
    } else {
        teacherStudents.forEach(s => {
            if (!catVal || normalizeAr(s.category) === normalizeAr(catVal)) {
                if (s.grade) gradesSet.add(s.grade);
            }
        });
    }
    gradesSet.forEach(g => grdSel.add(new Option(g, g)));
    if (prevGrd && gradesSet.has(prevGrd)) grdSel.value = prevGrd;
}

function onTpFilterCategoryChange() {
    populateTpFilterGrades();
    renderStudentsList();
}

function resetTeacherFilters() {
    const c = document.getElementById("tpFilterCategory");
    const g = document.getElementById("tpFilterGrade");
    const st = document.getElementById("tpFilterReportStatus");
    const q = document.getElementById("tpStudentSearch");
    if (c) c.value = "";
    if (g) g.value = "";
    if (st) st.value = "";
    if (q) q.value = "";
    populateTpFilterGrades();
    renderStudentsList();
}

function onTpFormCategoryChange(presetGrade = "") {
    const cat = document.getElementById("tpRepCategory")?.value || "";
    const sel = document.getElementById("tpRepGrade");
    if (!sel) return;
    sel.innerHTML = '<option value="">-- اختر الصف --</option>';
    (TP_GRADES_DATA[cat] || []).forEach(g => sel.add(new Option(g, g)));
    if (presetGrade) {
        if (!Array.from(sel.options).some(o => o.value === presetGrade)) {
            sel.add(new Option(presetGrade, presetGrade));
        }
        sel.value = presetGrade;
    }
}

function onTpStudentSelectChange(idxStr) {
    if (idxStr === "") return;
    const s = window._tpFilteredStudents && window._tpFilteredStudents[parseInt(idxStr, 10)];
    if (!s) return;
    pickStudentForReport(0, s.studentName, s.category, s.grade);
}

function renderStudentsList() {
    const box = document.getElementById("tpStudentsList");
    const badge = document.getElementById("tpStudentsBadge");
    const stuSelect = document.getElementById("tpRepStudentSelect");
    if (!box) return;

    const catFilter = normalizeAr(document.getElementById("tpFilterCategory")?.value || "");
    const grdFilter = normalizeAr(document.getElementById("tpFilterGrade")?.value || "");
    const statusFilter = document.getElementById("tpFilterReportStatus")?.value || "";
    const q = normalizeAr(document.getElementById("tpStudentSearch")?.value || "");
    const monthFilter = document.getElementById("tpMonthFilter")?.value || "";

    // خريطة الطلاب الذين لديهم تقرير في الشهر المختار
    const gradedMap = new Map();
    teacherReports.forEach(r => {
        const rM = extractYMTeacher(r.month) || r.month;
        if (monthFilter && rM !== monthFilter) return;
        const k = normalizeAr(r.studentName);
        if (!gradedMap.has(k)) gradedMap.set(k, r);
    });

    const list = teacherStudents.filter(s => {
        if (catFilter && normalizeAr(s.category) !== catFilter) return false;
        if (grdFilter && normalizeAr(s.grade) !== grdFilter) return false;
        if (q && !normalizeAr(s.studentName).includes(q)) return false;
        const isDone = gradedMap.has(normalizeAr(s.studentName));
        if (statusFilter === "done" && !isDone) return false;
        if (statusFilter === "pending" && isDone) return false;
        return true;
    }).sort((a, b) => a.studentName.localeCompare(b.studentName, 'ar'));

    window._tpFilteredStudents = list;

    if (stuSelect) {
        stuSelect.innerHTML = '<option value="">-- اختر طالباً من القائمة --</option>';
        list.forEach((s, idx) => {
            stuSelect.add(new Option(`${s.studentName} (${s.category || '-'} - ${s.grade || '-'})`, String(idx)));
        });
    }

    if (badge) badge.textContent = `${list.length} طالب`;

    if (list.length === 0) {
        box.innerHTML = `<div style="text-align:center;padding:24px;color:var(--tp-muted);font-size:13.5px;">لا يوجد طلاب مطابقون للتصفية المختارة.</div>`;
        return;
    }

    box.innerHTML = list.map((s, idx) => {
        const rep = gradedMap.get(normalizeAr(s.studentName));
        const statusHtml = rep
            ? `<span class="tp-status-pill done"><i class="fa-solid fa-check"></i> ${escapeHtml(rep.score)}/${escapeHtml(rep.maxScore || '100')}</span>`
            : `<span class="tp-status-pill pending"><i class="fa-solid fa-clock"></i> لم يُقيّم</span>`;

        return `
            <div class="tp-student-row" onclick="pickStudentForReport(${idx}, '${escapeHtml(s.studentName).replace(/'/g, "\\'")}', '${escapeHtml(s.category).replace(/'/g, "\\'")}', '${escapeHtml(s.grade).replace(/'/g, "\\'")}')">
                <div style="min-width:0;">
                    <div style="font-weight:800;font-size:14px;">${idx + 1}. ${escapeHtml(s.studentName)}</div>
                    <div style="font-size:12px;color:var(--tp-muted);">${escapeHtml(s.category || "-")} • ${escapeHtml(s.grade || "-")}</div>
                </div>
                <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                    ${statusHtml}
                    <span style="font-size:12px;font-weight:800;color:var(--tp-teal);"><i class="fa-solid fa-pen-to-square"></i></span>
                </div>
            </div>
        `;
    }).join("");
}

function pickStudentForReport(idx, name, category, grade) {
    document.getElementById("tpRepStudentName").value = name;
    const catSel = document.getElementById("tpRepCategory");
    if (catSel) {
        if (category && !Array.from(catSel.options).some(o => o.value === category)) {
            catSel.add(new Option(category, category));
        }
        catSel.value = category || "";
    }
    onTpFormCategoryChange(grade || "");
    if (!document.getElementById("tpRepGroup").value && category) {
        document.getElementById("tpRepGroup").value = `${category} - ${grade}`;
    }
    document.getElementById("tpRepExamTitle").focus();
}

async function saveTeacherStudentReport(e) {
    e.preventDefault();
    if (!currentTeacherAccount) return;
    const portalUrl = getTeachersPortalUrl();
    if (!portalUrl) {
        showTpToast("رابط قاعدة بيانات التقارير غير مضبوط.", "danger");
        return;
    }

    const payload = {
        action: "saveStudentReport",
        reportId: document.getElementById("tpEditReportId").value.trim(),
        studentName: document.getElementById("tpRepStudentName").value.trim(),
        teacherName: currentTeacherAccount.teacherName,
        category: document.getElementById("tpRepCategory").value.trim(),
        grade: document.getElementById("tpRepGrade").value.trim(),
        groupName: document.getElementById("tpRepGroup").value.trim(),
        month: document.getElementById("tpRepMonth").value,
        examTitle: document.getElementById("tpRepExamTitle").value.trim(),
        score: document.getElementById("tpRepScore").value.trim(),
        maxScore: document.getElementById("tpRepMaxScore").value.trim(),
        level: document.getElementById("tpRepLevel").value,
        notes: document.getElementById("tpRepNotes").value.trim()
    };

    const btn = document.getElementById("tpSaveReportBtn");
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> جاري الحفظ...';
    }

    try {
        const res = await fetch(portalUrl, { method: "POST", body: JSON.stringify(payload) });
        const data = await res.json();
        if (data && data.status === "success") {
            const savedId = data.reportId || payload.reportId;
            const localCopy = { ...payload, reportId: savedId };
            const existingIdx = teacherReports.findIndex(r => r.reportId === savedId);
            if (existingIdx !== -1) {
                teacherReports[existingIdx] = localCopy;
            } else {
                teacherReports.unshift(localCopy);
            }
            const mf = document.getElementById("tpMonthFilter");
            if (mf && mf.value && mf.value !== payload.month) {
                mf.value = payload.month;
            }
            renderTeacherWorkspace();
            showTpToast(data.message || "تم حفظ التقرير بنجاح!", "success");
            resetReportForm();
            refreshTeacherData();
        } else {
            showTpToast((data && data.message) || "تعذر حفظ التقرير.", "danger");
        }
    } catch (_) {
        showTpToast("حدث خطأ أثناء الاتصال بالخادم.", "danger");
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> <span>حفظ التقرير والدرجة</span>';
        }
    }
}

function resetReportForm() {
    document.getElementById("tpEditReportId").value = "";
    document.getElementById("tpRepExamTitle").value = "";
    document.getElementById("tpRepScore").value = "";
    document.getElementById("tpRepNotes").value = "";
    document.getElementById("tpFormTitle").innerHTML = '<i class="fa-solid fa-award" style="color: var(--tp-teal);"></i> إضافة تقرير ودرجة امتحان';
    document.getElementById("tpCancelEditBtn").style.display = "none";
}

function showAllTeacherMonths() {
    const mf = document.getElementById("tpMonthFilter");
    if (mf) mf.value = "";
    renderTeacherWorkspace();
}

function editTeacherReport(reportId) {
    const r = teacherReports.find(x => x.reportId === reportId);
    if (!r) return;
    document.getElementById("tpEditReportId").value = r.reportId;
    document.getElementById("tpRepStudentName").value = r.studentName;
    const catSel = document.getElementById("tpRepCategory");
    if (catSel) {
        if (r.category && !Array.from(catSel.options).some(o => o.value === r.category)) {
            catSel.add(new Option(r.category, r.category));
        }
        catSel.value = r.category || "";
    }
    onTpFormCategoryChange(r.grade || "");
    document.getElementById("tpRepGroup").value = r.groupName;
    document.getElementById("tpRepMonth").value = extractYMTeacher(r.month) || r.month;
    document.getElementById("tpRepExamTitle").value = r.examTitle;
    document.getElementById("tpRepScore").value = r.score;
    document.getElementById("tpRepMaxScore").value = r.maxScore || "50";
    document.getElementById("tpRepLevel").value = r.level || "ممتاز 🌟";
    document.getElementById("tpRepNotes").value = r.notes || "";
    document.getElementById("tpFormTitle").innerHTML = '<i class="fa-solid fa-pen-to-square" style="color: var(--tp-amber);"></i> تعديل تقرير الطالب';
    document.getElementById("tpCancelEditBtn").style.display = "inline-flex";
    window.scrollTo({ top: 0, behavior: "smooth" });
}

async function deleteTeacherReport(reportId) {
    if (!confirm("هل أنت متأكد من حذف هذا التقرير؟")) return;
    const portalUrl = getTeachersPortalUrl();
    if (!portalUrl) return;
    try {
        const res = await fetch(portalUrl, {
            method: "POST",
            body: JSON.stringify({ action: "deleteStudentReport", reportId })
        });
        const data = await res.json();
        if (data && data.status === "success") {
            showTpToast("تم حذف التقرير بنجاح.", "success");
            teacherReports = teacherReports.filter(r => r.reportId !== reportId);
            renderTeacherWorkspace();
        } else {
            showTpToast((data && data.message) || "تعذر الحذف.", "danger");
        }
    } catch (_) {
        showTpToast("حدث خطأ أثناء الحذف.", "danger");
    }
}

function sendReportViaWhatsApp(reportId = "") {
    let r = null;
    if (reportId) {
        r = teacherReports.find(x => x.reportId === reportId) || null;
    }

    const studentName = (r ? r.studentName : document.getElementById("tpRepStudentName")?.value || "").trim();
    if (!studentName) {
        showTpToast("يرجى اختيار أو كتابة اسم الطالب أولاً!", "warning");
        return;
    }

    const level     = (r ? r.level : document.getElementById("tpRepLevel")?.value || "").trim();
    const examTitle = (r ? r.examTitle : document.getElementById("tpRepExamTitle")?.value || "").trim();
    const score     = (r ? r.score : document.getElementById("tpRepScore")?.value || "").trim();
    const maxScore  = (r ? r.maxScore : document.getElementById("tpRepMaxScore")?.value || "100").trim();
    const month     = (r ? (extractYMTeacher(r.month) || r.month) : document.getElementById("tpRepMonth")?.value || "").trim();
    const notes     = (r ? r.notes : document.getElementById("tpRepNotes")?.value || "").trim();
    const teacher   = currentTeacherAccount ? currentTeacherAccount.teacherName : "";

    const reportParts = [];
    if (level) reportParts.push(level);
    if (examTitle) reportParts.push(`الامتحان: ${examTitle}`);
    if (score !== "") reportParts.push(`الدرجة: ${score}/${maxScore || "100"}`);
    if (month) reportParts.push(`الشهر: ${month}`);
    if (notes) reportParts.push(`ملاحظات: ${notes}`);
    if (teacher) reportParts.push(`مع تحيات أ/ ${teacher}`);

    const reportSummary = reportParts.length ? reportParts.join(" — ") : "جيد";
    const message = `عزيزي ولي امر الطالب (${studentName}) احيطكم علما بمستوي الطالب/هـ في هذا الشهر وهو (${reportSummary})`;

    const waUrl = `https://wa.me/?text=${encodeURIComponent(message)}`;
    window.open(waUrl, "_blank", "noopener");
}

function renderReportsTable(list) {
    const tbody = document.getElementById("tpReportsTableBody");
    const badge = document.getElementById("tpReportsCountBadge");
    if (!tbody) return;
    if (badge) badge.textContent = `${list.length} تقرير`;

    if (list.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" style="padding:24px;color:var(--tp-muted);">لا توجد تقارير مسجلة لهذا الشهر بعد.</td></tr>`;
        return;
    }

    tbody.innerHTML = list.map((r, i) => `
        <tr>
            <td>${i + 1}</td>
            <td style="font-weight:800;">${escapeHtml(r.studentName)}</td>
            <td>${escapeHtml(r.category || "-")} (${escapeHtml(r.grade || "-")})</td>
            <td>${escapeHtml(extractYMTeacher(r.month) || r.month)}</td>
            <td style="font-weight:700;">${escapeHtml(r.examTitle)}</td>
            <td><span class="tp-score-pill">${escapeHtml(r.score)} / ${escapeHtml(r.maxScore || "100")}</span></td>
            <td>${escapeHtml(r.level || "-")}</td>
            <td style="font-size:12.5px;color:var(--tp-muted);">${escapeHtml(r.notes || "—")}</td>
            <td>
                <div style="display:flex;gap:6px;justify-content:center;">
                    <button type="button" class="tp-btn" style="padding:5px 9px;font-size:12px;background:#16a34a;color:#fff;" onclick="sendReportViaWhatsApp('${escapeHtml(r.reportId)}')" title="إرسال التقرير على الواتساب"><i class="fa-brands fa-whatsapp"></i></button>
                    <button type="button" class="tp-btn tp-btn-ghost" style="padding:5px 9px;font-size:12px;" onclick="editTeacherReport('${escapeHtml(r.reportId)}')" title="تعديل"><i class="fa-solid fa-pen"></i></button>
                    <button type="button" class="tp-btn tp-btn-danger" style="padding:5px 9px;font-size:12px;" onclick="deleteTeacherReport('${escapeHtml(r.reportId)}')" title="حذف"><i class="fa-solid fa-trash"></i></button>
                </div>
            </td>
        </tr>
    `).join("");
}

document.addEventListener("DOMContentLoaded", () => {
    initTpTheme();
    try {
        const raw = localStorage.getItem(TEACHER_SESSION_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && parsed.account && parsed.exp && Date.now() < parsed.exp) {
                currentTeacherAccount = parsed.account;
                enterTeacherWorkspace();
                return;
            }
        }
    } catch (_) {}
});
