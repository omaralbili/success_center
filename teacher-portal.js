/* ===================================================
   teacher-portal.js — منصة المعلمين لإدارة الدرجات والتقارير
   =================================================== */
const STUDENTS_DB_URL = "/api/data?target=students";
const ATTENDANCE_DB_URL = "/api/data?target=attendance";
const DEFAULT_TEACHERS_PORTAL_URL = "/api/data?target=teachers";
const TEACHER_SESSION_KEY = "center_teacher_portal_session";
const AI_PROXY_ENDPOINT = "/api/gemini";

function getTeachersPortalUrl() {
    return DEFAULT_TEACHERS_PORTAL_URL;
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
let teacherAttendance = [];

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

let tpLockoutInterval = null;
function startTpLockoutTimer(lockedUntil) {
    if (tpLockoutInterval) clearInterval(tpLockoutInterval);
    const btn = document.getElementById("tpLoginBtn");
    const form = btn ? btn.closest("form") : document.querySelector("#teacherLoginView form");
    if (!form) return;

    let box = document.getElementById("tpLoginLockoutBox");
    if (!box) {
        box = document.createElement("div");
        box.id = "tpLoginLockoutBox";
        box.style.cssText = "margin:10px 0;padding:10px 12px;border-radius:10px;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;font-size:13px;font-weight:700;text-align:center;";
        if (btn && btn.parentNode) btn.parentNode.insertBefore(box, btn);
        else form.appendChild(box);
    }

    const tick = () => {
        const remaining = Math.ceil((lockedUntil - Date.now()) / 1000);
        if (remaining <= 0) {
            clearInterval(tpLockoutInterval);
            tpLockoutInterval = null;
            box.style.display = "none";
            if (btn) btn.disabled = false;
            return;
        }
        box.style.display = "block";
        box.textContent = `⛔ تم تجاوز 5 محاولات خاطئة — يرجى الانتظار ${remaining} ثانية قبل المحاولة مجدداً.`;
        if (btn) btn.disabled = true;
    };
    tick();
    tpLockoutInterval = setInterval(tick, 1000);
}

async function handleTeacherLogin(e) {
    e.preventDefault();

    const guard = getTpLoginGuard();
    if (guard.lockedUntil && Date.now() < guard.lockedUntil) {
        const secs = Math.ceil((guard.lockedUntil - Date.now()) / 1000);
        startTpLockoutTimer(guard.lockedUntil);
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
            const lockedUntil = nextFails >= 5 ? (Date.now() + 30000) : 0;
            saveTpLoginGuard({ fails: lockedUntil ? 0 : nextFails, lockedUntil });
            if (lockedUntil) startTpLockoutTimer(lockedUntil);
            if (passEl) passEl.value = "";
            showTpToast(lockedUntil
                ? "⛔ تم تجاوز 5 محاولات خاطئة! تم قفل الدخول لمدة 30 ثانية."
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
    if (typeof loadRemedialLessons === "function") loadRemedialLessons();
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
        ? fetch(`${portalUrl}&action=getStudentReports&teacher=${encodeURIComponent(currentTeacherAccount.teacherName)}&t=${Date.now()}`)
            .then(r => r.json())
            .then(d => {
                if (d && Array.isArray(d.reports)) {
                    teacherReports = d.reports;
                    try { localStorage.setItem(cachedRepKey, JSON.stringify(teacherReports)); } catch (_) {}
                }
            }).catch(() => {})
        : Promise.resolve();

    const pAttendance = fetch(`${ATTENDANCE_DB_URL}&action=getAttendance&t=${Date.now()}`)
        .then(r => r.json())
        .then(d => {
            if (d && Array.isArray(d.records)) {
                teacherAttendance = d.records.filter(rec => normalizeAr(rec.teacher) === normT);
            }
        }).catch(() => {});

    await Promise.all([pStudents, pReports, pAttendance]);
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
    if (typeof updateTpNotificationBadge === "function") updateTpNotificationBadge();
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

async function deleteAllTeacherReports() {
    if (!teacherReports || teacherReports.length === 0) {
        showTpToast("لا توجد تقارير لحذفها.", "warning");
        return;
    }
    const portalUrl = getTeachersPortalUrl();
    if (!portalUrl) {
        showTpToast("رابط قاعدة بيانات التقارير غير مضبوط.", "danger");
        return;
    }

    const total = teacherReports.length;
    if (!confirm(`⚠️ تحذير: سيتم حذف جميع التقارير والدرجات (${total} تقرير) نهائياً من قاعدة البيانات!\n\nهل أنت متأكد؟`)) return;
    if (!confirm("تأكيد أخير: لا يمكن التراجع عن هذا الإجراء. هل تريد المتابعة؟")) return;

    const btn = document.getElementById("tpDeleteAllReportsBtn");
    const ids = teacherReports.map(r => r.reportId).filter(Boolean);
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> جاري الحذف (0/${ids.length})...`;
    }

    let deletedCount = 0;
    let failedCount = 0;
    const deletedIds = new Set();

    for (let i = 0; i < ids.length; i++) {
        const rid = ids[i];
        try {
            const res = await fetch(portalUrl, {
                method: "POST",
                body: JSON.stringify({ action: "deleteStudentReport", reportId: rid })
            });
            const data = await res.json();
            if (data && data.status === "success") {
                deletedCount++;
                deletedIds.add(rid);
            } else {
                failedCount++;
            }
        } catch (_) {
            failedCount++;
        }
        if (btn) {
            btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> جاري الحذف (${i + 1}/${ids.length})...`;
        }
    }

    teacherReports = teacherReports.filter(r => !deletedIds.has(r.reportId));
    renderTeacherWorkspace();

    if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-trash"></i> حذف الكل';
    }

    if (deletedCount > 0) {
        showTpToast(`تم حذف ${deletedCount} تقرير نهائياً${failedCount ? ` (فشل ${failedCount})` : ""}.`, failedCount ? "warning" : "success");
        refreshTeacherData();
    } else {
        showTpToast("تعذر حذف التقارير من قاعدة البيانات.", "danger");
    }
}

function printTeacherReportsSorted() {
    if (!teacherReports || teacherReports.length === 0) {
        showTpToast("لا توجد تقارير للطباعة.", "warning");
        return;
    }

    const catOrder = ["ابتدائي", "ابتدائي لغات", "اعدادي", "اعدادي لغات", "ثانوي", "ثانوي لغات"];
    const getCatIdx = (c) => {
        const i = catOrder.indexOf((c || "").trim());
        return i === -1 ? 99 : i;
    };
    const getGradeIdx = (c, g) => {
        const list = TP_GRADES_DATA[(c || "").trim()] || [];
        const i = list.indexOf((g || "").trim());
        return i === -1 ? 99 : i;
    };

    const sorted = [...teacherReports].sort((a, b) => {
        const ca = getCatIdx(a.category), cb = getCatIdx(b.category);
        if (ca !== cb) return ca - cb;
        const ga = getGradeIdx(a.category, a.grade), gb = getGradeIdx(b.category, b.grade);
        if (ga !== gb) return ga - gb;
        return String(a.studentName || "").localeCompare(String(b.studentName || ""), "ar");
    });

    const teacherName = currentTeacherAccount?.teacherName || "";
    const todayStr = new Date().toLocaleDateString("ar-EG");
    const rowsHtml = sorted.map((r, idx) => `
        <tr>
            <td>${idx + 1}</td>
            <td>${escapeHtml(r.studentName || "")}</td>
            <td>${escapeHtml(r.category || "-")}</td>
            <td>${escapeHtml(r.grade || "-")}</td>
            <td>${escapeHtml(r.month || "-")}</td>
            <td>${escapeHtml(r.examTitle || "-")}</td>
            <td>${escapeHtml(String(r.score ?? "-"))} / ${escapeHtml(String(r.maxScore ?? "-"))}</td>
            <td>${escapeHtml(r.level || "-")}</td>
            <td>${escapeHtml(r.notes || "")}</td>
        </tr>
    `).join("");

    const win = window.open("", "_blank");
    if (!win) {
        showTpToast("يرجى السماح بالنوافذ المنبثقة لفتح صفحة الطباعة.", "warning");
        return;
    }

    win.document.write(`<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<title>تقرير الطلاب - ${escapeHtml(teacherName)}</title>
<style>
  body { font-family: Tahoma, Arial, sans-serif; margin: 20px; color: #0f172a; direction: rtl; }
  h2 { margin: 0 0 6px; text-align: center; }
  .meta { text-align: center; color: #475569; font-size: 13px; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th, td { border: 1px solid #cbd5e1; padding: 7px 8px; text-align: center; }
  th { background: #f1f5f9; font-weight: bold; }
  @media print { body { margin: 8px; } }
</style>
</head>
<body>
  <h2>كشف تقارير ودرجات الطلاب</h2>
  <div class="meta">المعلم: ${escapeHtml(teacherName)} • التاريخ: ${todayStr} • الإجمالي: ${sorted.length} تقرير (مرتب حسب المرحلة والصف)</div>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>اسم الطالب</th>
        <th>المرحلة</th>
        <th>الصف</th>
        <th>الشهر</th>
        <th>الامتحان</th>
        <th>الدرجة</th>
        <th>المستوى</th>
        <th>الملاحظات</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <script>window.onload = function(){ window.print(); };</script>
</body>
</html>`);
    win.document.close();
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

function pickTpReportSuggestion(name) {
    const inp = document.getElementById("tpReportsSearchInput");
    const box = document.getElementById("tpReportsSuggestBox");
    if (inp) inp.value = name;
    if (box) box.style.display = "none";
    filterTpReportsTable(true);
}

function onTpRepFilterCatChange() {
    const cat = (document.getElementById("tpRepFilterCat")?.value || "").trim();
    const sel = document.getElementById("tpRepFilterGrade");
    if (sel) {
        sel.innerHTML = '<option value="">كل الصفوف</option>';
        const normCat = normalizeAr(cat);
        let gradesList = [];
        if (cat) {
            const matchedKey = Object.keys(TP_GRADES_DATA).find(k => normalizeAr(k) === normCat);
            if (matchedKey) gradesList = TP_GRADES_DATA[matchedKey];
        } else {
            gradesList = [...new Set((teacherReports || []).map(r => (r.grade || "").trim()).filter(Boolean))];
        }
        gradesList.forEach(g => sel.add(new Option(g, g)));
    }
    filterTpReportsTable(true);
}

function resetTpRepFilters() {
    const catEl = document.getElementById("tpRepFilterCat");
    const grdEl = document.getElementById("tpRepFilterGrade");
    const monEl = document.getElementById("tpRepFilterMonth");
    const srcEl = document.getElementById("tpReportsSearchInput");
    if (catEl) catEl.value = "";
    if (grdEl) {
        grdEl.innerHTML = '<option value="">كل الصفوف</option>';
        [...new Set((teacherReports || []).map(r => (r.grade || "").trim()).filter(Boolean))]
            .forEach(g => grdEl.add(new Option(g, g)));
    }
    if (monEl) monEl.value = "";
    if (srcEl) srcEl.value = "";
    filterTpReportsTable(true);
}

function filterTpReportsTable(hideSuggestions = false) {
    const baseList = Array.isArray(teacherReports) ? teacherReports : [];
    const queryRaw = (document.getElementById("tpReportsSearchInput")?.value || "").trim();
    const catFilter = (document.getElementById("tpRepFilterCat")?.value || "").trim();
    const gradeFilter = (document.getElementById("tpRepFilterGrade")?.value || "").trim();
    const monthFilter = (document.getElementById("tpRepFilterMonth")?.value || "").trim();
    const box = document.getElementById("tpReportsSuggestBox");

    let filtered = baseList;
    if (catFilter) {
        const nc = normalizeAr(catFilter);
        filtered = filtered.filter(r => normalizeAr(r.category || "") === nc);
    }
    if (gradeFilter) {
        const ng = normalizeAr(gradeFilter);
        filtered = filtered.filter(r => normalizeAr(r.grade || "") === ng);
    }
    if (monthFilter) {
        filtered = filtered.filter(r => extractYMTeacher(r.month || "") === monthFilter);
    }

    if (!queryRaw) {
        if (box) box.style.display = "none";
        renderReportsTable(filtered, true);
        return;
    }

    const q = normalizeAr(queryRaw);
    filtered = filtered.filter(r => normalizeAr(r.studentName || "").includes(q));

    if (box) {
        if (hideSuggestions) {
            box.style.display = "none";
        } else {
            const matches = [...new Set(filtered.map(r => (r.studentName || "").trim()).filter(Boolean))].slice(0, 6);
            if (matches.length === 0 || (matches.length === 1 && normalizeAr(matches[0]) === q)) {
                box.style.display = "none";
            } else {
                box.innerHTML = matches.map(n => `
                    <div onmousedown="pickTpReportSuggestion('${escapeHtml(n)}')" style="padding:8px 12px;font-size:12.5px;font-weight:600;cursor:pointer;border-bottom:1px solid var(--tp-border);color:var(--tp-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" onmouseover="this.style.background='var(--tp-soft)'" onmouseout="this.style.background='transparent'">${escapeHtml(n)}</div>
                `).join("");
                box.style.display = "block";
            }
        }
    }

    renderReportsTable(filtered, true);
}

function renderReportsTable(list, isFiltered = false) {
    if (!isFiltered) {
        window._tpLastReportsList = list;
        const activeQuery = (document.getElementById("tpReportsSearchInput")?.value || "").trim();
        if (activeQuery) {
            const q = normalizeAr(activeQuery);
            list = list.filter(r => normalizeAr(r.studentName || "").includes(q));
        }
    }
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
            <td style="font-weight:800;">${escapeHtml(r.studentName)}${isStudentInImprovement(r.studentName) ? ' <span title="في مرحلة معالجة وتحسين لحين إضافة درجة الشهر التالي" style="display:inline-flex;align-items:center;gap:4px;margin-right:6px;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:800;background:#dcfce7;color:#15803d;border:1px solid #86efac;"><i class="fa-solid fa-arrow-trend-up"></i> تحسين</span>' : ''}</td>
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

/* ===================================================
   المساعد الذكي AI لتصحيح الاختبارات + إشعارات تحليل الأداء الشهري
   =================================================== */
let tpAiSelectedImage = null; // { mimeType, base64, dataUrl, name }
let tpAiSelectedAudio = null; // { mimeType, base64, objectUrl }
let tpAiMediaRecorder = null;
let tpAiAudioChunks = [];
let tpAiHistory = [];

async function callGeminiApi(contents) {
    const res = await fetch(AI_PROXY_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents })
    });
    let data = null;
    try {
        data = await res.json();
    } catch (_) {
        throw new Error(`استجابة غير متوقعة من الخادم (${res.status}).`);
    }
    if (!res.ok || data?.status !== "success" || !data?.text) {
        throw new Error(data?.message || `تعذر الاتصال بخدمة الذكاء الاصطناعي (${res.status}).`);
    }
    return data.text;
}

function toggleTpAiAssistant(forceState) {
    const wrap = document.getElementById("tpAiAssistantWrap");
    if (!wrap) return;
    const willOpen = typeof forceState === "boolean" ? forceState : !wrap.classList.contains("open");
    wrap.classList.toggle("open", willOpen);
    wrap.setAttribute("aria-hidden", willOpen ? "false" : "true");
}

function onTpAiImageSelected(event) {
    const file = event?.target?.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
        showTpToast("يرجى اختيار ملف صورة صالح (JPG / PNG).", "warning");
        return;
    }
    const reader = new FileReader();
    reader.onload = () => {
        const dataUrl = String(reader.result || "");
        const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
        tpAiSelectedImage = {
            mimeType: file.type || "image/jpeg",
            base64,
            dataUrl,
            name: file.name || "صورة الاختبار"
        };
        const previewWrap = document.getElementById("tpAiImagePreviewWrap");
        const previewImg = document.getElementById("tpAiImagePreviewImg");
        const previewName = document.getElementById("tpAiImageName");
        if (previewImg) previewImg.src = dataUrl;
        if (previewName) previewName.textContent = tpAiSelectedImage.name;
        if (previewWrap) previewWrap.classList.add("active");
    };
    reader.readAsDataURL(file);
}

function clearTpAiSelectedImage() {
    tpAiSelectedImage = null;
    const input = document.getElementById("tpAiImageInput");
    if (input) input.value = "";
    const previewWrap = document.getElementById("tpAiImagePreviewWrap");
    if (previewWrap) previewWrap.classList.remove("active");
}

function appendTpAiMessage(role, text, imageDataUrl = "") {
    const box = document.getElementById("tpAiChatMessages");
    if (!box) return null;
    const div = document.createElement("div");
    div.className = `tp-ai-msg ${role}`;
    if (imageDataUrl) {
        const img = document.createElement("img");
        img.src = imageDataUrl;
        img.className = "tp-ai-msg-img";
        img.alt = "صورة الاختبار";
        div.appendChild(img);
    }
    const span = document.createElement("span");
    span.textContent = text;
    div.appendChild(span);
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
    return div;
}

function clearTpAiSelectedAudio() {
    if (tpAiSelectedAudio?.objectUrl) {
        try { URL.revokeObjectURL(tpAiSelectedAudio.objectUrl); } catch (_) {}
    }
    tpAiSelectedAudio = null;
    const wrap = document.getElementById("tpAiAudioPreviewWrap");
    const player = document.getElementById("tpAiAudioPreviewPlayer");
    if (player) player.src = "";
    if (wrap) wrap.classList.remove("active");
}

async function toggleTpAiVoiceRecord() {
    const micBtn = document.getElementById("tpAiMicBtn");
    if (tpAiMediaRecorder && tpAiMediaRecorder.state === "recording") {
        tpAiMediaRecorder.stop();
        return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showTpToast("متصفحك لا يدعم تسجيل الصوت مباشرة.", "warning");
        return;
    }
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        tpAiAudioChunks = [];
        const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
            ? "audio/webm;codecs=opus"
            : (MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4" : "audio/webm");
        tpAiMediaRecorder = new MediaRecorder(stream, { mimeType: preferredMime });

        tpAiMediaRecorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) tpAiAudioChunks.push(ev.data);
        };
        tpAiMediaRecorder.onstop = () => {
            stream.getTracks().forEach(t => t.stop());
            if (micBtn) {
                micBtn.classList.remove("recording");
                micBtn.innerHTML = `<i class="fa-solid fa-microphone"></i>`;
            }
            const blob = new Blob(tpAiAudioChunks, { type: tpAiMediaRecorder.mimeType || "audio/webm" });
            const reader = new FileReader();
            reader.onload = () => {
                const dataUrl = String(reader.result || "");
                const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
                clearTpAiSelectedAudio();
                const objectUrl = URL.createObjectURL(blob);
                tpAiSelectedAudio = {
                    mimeType: (blob.type || "audio/webm").split(";")[0],
                    base64,
                    objectUrl
                };
                const wrap = document.getElementById("tpAiAudioPreviewWrap");
                const player = document.getElementById("tpAiAudioPreviewPlayer");
                if (player) player.src = objectUrl;
                if (wrap) wrap.classList.add("active");
            };
            reader.readAsDataURL(blob);
        };

        tpAiMediaRecorder.start();
        if (micBtn) {
            micBtn.classList.add("recording");
            micBtn.innerHTML = `<i class="fa-solid fa-stop"></i>`;
        }
        showTpToast("جاري التسجيل الصوتي... اضغط مرة أخرى للإيقاف.", "info");
    } catch (_) {
        showTpToast("يرجى السماح بالوصول إلى الميكروفون لتسجيل الرسالة الصوتية.", "warning");
    }
}

function clearTpAiChat() {
    tpAiHistory = [];
    clearTpAiSelectedImage();
    clearTpAiSelectedAudio();
    const box = document.getElementById("tpAiChatMessages");
    if (box) {
        box.innerHTML = `<div class="tp-ai-msg bot">أهلاً بك يا أستاذ 👋 أنا مساعدك الذكي للسنتر.
يمكنك:
• إرسال رسالة نصية وسأجيبك بشكل منظم وتعداد نقطي وإجابة كاملة.
• إرسال ريكورد صوتي من زر الميكروفون بالأسفل.
• رفع صورة ورقة الاختبار (مع أو بدون الإجابات الصحيحة) وسأصححها فوراً!</div>`;
    }
}

async function sendTpAiChatMessage() {
    const inputEl = document.getElementById("tpAiChatInput");
    const sendBtn = document.getElementById("tpAiSendBtn");
    const userText = (inputEl?.value || "").trim();
    const imgObj = tpAiSelectedImage;
    const audioObj = tpAiSelectedAudio;

    if (!userText && !imgObj && !audioObj) {
        showTpToast("اكتب رسالتك أو ارفع صورة أو سجّل رسالة صوتية أولاً.", "warning");
        return;
    }

    const displayMsg = userText
        || (audioObj ? "🎙️ تم إرسال رسالة صوتية" : "")
        || (imgObj ? "تم إرسال صورة الاختبار للتصحيح" : "");
    appendTpAiMessage("user", displayMsg, imgObj ? imgObj.dataUrl : "");

    if (inputEl) inputEl.value = "";
    clearTpAiSelectedImage();
    clearTpAiSelectedAudio();
    if (sendBtn) sendBtn.disabled = true;

    const thinkingEl = appendTpAiMessage("bot", audioObj
        ? "جاري الاستماع للرسالة الصوتية وتجهيز إجابة كاملة ومنظمة... ⏳"
        : "جاري التحليل وتجهيز إجابة كاملة ومنظمة... ⏳");

    try {
        const parts = [];
        let prompt = "";
        const formatRule = `
التزم بالتالي في ردك:
• اكتب إجابة كاملة وواضحة ومفصلة بدون اختصار مخل.
• نظّم الرد باستخدام عناوين قصيرة وتعداد نقطي (•) وخطوات مرتبة.
• حافظ على لغة عربية احترافية ومباشرة ومناسبة للمعلم.`;

        if (audioObj) {
            prompt = `أنت "مساعدك الذكي للسنتر." في منصة سنتر النجاح.
استمع جيداً إلى الرسالة الصوتية المرفقة من المعلم، ثم نفّذ طلبه بالكامل وأجب عليه${userText ? ` مع مراعاة هذه الملاحظة النصية: "${userText}"` : ""}.${formatRule}`;
        } else if (imgObj && userText) {
            prompt = `أنت "مساعدك الذكي للسنتر." متخصص في مساعدة المعلم وتصحيح الاختبارات بدقة.
المعلم أرفق صورة ورقة إجابة الطالب مع التعليمات أو الإجابات الصحيحة التالية:
"${userText}"
المطلوب:
• استخرج إجابات الطالب وقارنها بالإجابات الصحيحة المرفقة.
• صحح كل سؤال مع توضيح (السؤال — إجابة الطالب — الإجابة الصحيحة — ✅ أو ❌).
• احسب الدرجة النهائية والنسبة المئوية.
• قدّم توصيات عملية للمعلم لتحسين مستوى الطالب.${formatRule}`;
        } else if (imgObj) {
            prompt = `أنت "مساعدك الذكي للسنتر." متخصص في مساعدة المعلم وتصحيح الاختبارات بدقة.
المعلم أرفق صورة ورقة اختبار فقط بدون نموذج إجابة مكتوب.
المطلوب:
• اقرأ الأسئلة وإجابات الطالب المكتوبة أو المظللة في الصورة.
• صحح كل سؤال بدقة واذكر الإجابة الصحيحة لأي خطأ.
• احسب الدرجة التقديرية النهائية والنسبة المئوية.
• نبّه المعلم إذا كان أي خط غير واضح.${formatRule}`;
        } else {
            prompt = `أنت "مساعدك الذكي للسنتر." في منصة سنتر النجاح. نفّذ طلب المعلم التالي بالكامل:\n${userText}${formatRule}`;
        }

        parts.push({ text: prompt });
        if (imgObj) {
            parts.push({ inlineData: { mimeType: imgObj.mimeType, data: imgObj.base64 } });
        }
        if (audioObj) {
            parts.push({ inlineData: { mimeType: audioObj.mimeType, data: audioObj.base64 } });
        }

        const contents = [...tpAiHistory.slice(-4), { role: "user", parts }];
        const reply = await callGeminiApi(contents);

        if (thinkingEl) thinkingEl.remove();
        appendTpAiMessage("bot", reply);

        tpAiHistory.push({ role: "user", parts: [{ text: userText || (audioObj ? "[رسالة صوتية]" : "[صورة ورقة اختبار]") }] });
        tpAiHistory.push({ role: "model", parts: [{ text: reply }] });
    } catch (err) {
        if (thinkingEl) thinkingEl.remove();
        appendTpAiMessage("bot", `⚠️ تعذر إتمام الطلب حالياً: ${err.message}`);
    } finally {
        if (sendBtn) sendBtn.disabled = false;
    }
}

/* ===================================================
   دروس التقوية والملفات التعليمية (Supabase)
   =================================================== */
const DEFAULT_SUPABASE_URL = "https://txucyiwtjznoftwaevlu.supabase.co";
const DEFAULT_SUPABASE_ANON_KEY = "sb_publishable_YF8hMb7qIoipTSqdMUQCpg_kOIjv-ED";
const SUPABASE_URL_KEY = "center_supabase_url";
const SUPABASE_ANON_KEY_NAME = "center_supabase_anon_key";
const SUPABASE_STORAGE_BUCKET = "lesson-materials";

function getTpSupabaseConfig() {
    let url = DEFAULT_SUPABASE_URL;
    let anonKey = DEFAULT_SUPABASE_ANON_KEY;
    try {
        url = (localStorage.getItem(SUPABASE_URL_KEY) || url || "").trim().replace(/\/+$/, "");
        anonKey = (localStorage.getItem(SUPABASE_ANON_KEY_NAME) || anonKey || "").trim();
    } catch (_) {}
    return { url, anonKey };
}

function toggleSupabaseSettingsBox() {
    const box = document.getElementById("tpSupabaseConfigBox");
    if (!box) return;
    const willOpen = box.style.display === "none";
    box.style.display = willOpen ? "block" : "none";
    if (willOpen) {
        const cfg = getTpSupabaseConfig();
        const uEl = document.getElementById("tpSupabaseUrl");
        const kEl = document.getElementById("tpSupabaseAnonKey");
        if (uEl) uEl.value = cfg.url;
        if (kEl) kEl.value = cfg.anonKey;
    }
}

function saveSupabaseConfig() {
    const u = (document.getElementById("tpSupabaseUrl")?.value || "").trim().replace(/\/+$/, "");
    const k = (document.getElementById("tpSupabaseAnonKey")?.value || "").trim();
    if (!u || !k) {
        showTpToast("يرجى إدخال Supabase URL و Anon Key.", "warning");
        return;
    }
    try {
        localStorage.setItem(SUPABASE_URL_KEY, u);
        localStorage.setItem(SUPABASE_ANON_KEY_NAME, k);
    } catch (_) {}
    document.getElementById("tpSupabaseConfigBox").style.display = "none";
    showTpToast("تم حفظ إعدادات Supabase بنجاح ✅", "success");
    loadRemedialLessons();
}

function onTpLessonTypeChange() {
    const type = document.getElementById("tpLessonType")?.value || "video";
    const vWrap = document.getElementById("tpLessonVideoWrap");
    const fWrap = document.getElementById("tpLessonFileWrap");
    if (vWrap) vWrap.style.display = type === "video" ? "block" : "none";
    if (fWrap) fWrap.style.display = type === "file" ? "block" : "none";
}

function buildLessonShareUrl(lessonId) {
    const url = new URL("lesson-view.html", window.location.href);
    url.searchParams.set("id", lessonId);
    return url.href;
}

async function uploadLessonFileToSupabase(file, cfg) {
    const cleanName = (file.name || "material").replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = `${Date.now()}_${cleanName}`;
    const res = await fetch(`${cfg.url}/storage/v1/object/${SUPABASE_STORAGE_BUCKET}/${path}`, {
        method: "POST",
        headers: {
            "apikey": cfg.anonKey,
            "Authorization": `Bearer ${cfg.anonKey}`,
            "Content-Type": file.type || "application/octet-stream",
            "x-upsert": "true"
        },
        body: file
    });
    if (!res.ok) {
        const errTxt = await res.text().catch(() => "");
        throw new Error(`فشل رفع الملف (${res.status}): ${errTxt || "تأكد من إنشاء bucket lesson-materials"}`);
    }
    return `${cfg.url}/storage/v1/object/public/${SUPABASE_STORAGE_BUCKET}/${path}`;
}

async function publishRemedialLesson(e) {
    e.preventDefault();
    const cfg = getTpSupabaseConfig();
    if (!cfg.url || !cfg.anonKey) {
        toggleSupabaseSettingsBox();
        showTpToast("يرجى إعداد Supabase أولاً (URL و Anon Key).", "warning");
        return;
    }

    const type = document.getElementById("tpLessonType")?.value || "video";
    const title = (document.getElementById("tpLessonTitle")?.value || "").trim();
    const studentName = (document.getElementById("tpLessonStudent")?.value || "").trim();
    const grade = (document.getElementById("tpLessonGrade")?.value || "").trim();
    const description = (document.getElementById("tpLessonDesc")?.value || "").trim();
    const btn = document.getElementById("tpPublishLessonBtn");

    let contentUrl = "";
    let fileName = "";

    if (btn) btn.disabled = true;
    try {
        if (type === "video") {
            contentUrl = (document.getElementById("tpLessonVideoUrl")?.value || "").trim();
            if (!contentUrl) {
                showTpToast("يرجى إدخال رابط الفيديو.", "warning");
                return;
            }
        } else {
            const fileInput = document.getElementById("tpLessonFileInput");
            const file = fileInput?.files?.[0];
            const directUrl = (document.getElementById("tpLessonFileUrl")?.value || "").trim();
            if (file) {
                showTpToast("جاري رفع الملف...", "info");
                contentUrl = await uploadLessonFileToSupabase(file, cfg);
                fileName = file.name || "";
            } else if (directUrl) {
                contentUrl = directUrl;
            } else {
                showTpToast("يرجى اختيار ملف للرفع أو إدخال رابط مباشر.", "warning");
                return;
            }
        }

        const payload = {
            title,
            description,
            teacher_name: currentTeacherAccount?.teacherName || "المعلم",
            student_name: studentName,
            grade,
            content_type: type,
            content_url: contentUrl,
            file_name: fileName
        };

        const res = await fetch(`${cfg.url}/rest/v1/remedial_lessons`, {
            method: "POST",
            headers: {
                "apikey": cfg.anonKey,
                "Authorization": `Bearer ${cfg.anonKey}`,
                "Content-Type": "application/json",
                "Prefer": "return=representation"
            },
            body: JSON.stringify(payload)
        });

        if (!res.ok) {
            const errTxt = await res.text().catch(() => "");
            throw new Error(`تعذر حفظ الدرس (${res.status}): ${errTxt}`);
        }

        const created = await res.json();
        const lesson = Array.isArray(created) ? created[0] : created;
        showTpToast("تم حفظ المحتوى وتوليد الرابط المخصص ✅", "success");

        document.getElementById("tpLessonTitle").value = "";
        document.getElementById("tpLessonStudent").value = "";
        document.getElementById("tpLessonGrade").value = "";
        document.getElementById("tpLessonDesc").value = "";
        document.getElementById("tpLessonVideoUrl").value = "";
        document.getElementById("tpLessonFileUrl").value = "";
        const fi = document.getElementById("tpLessonFileInput");
        if (fi) fi.value = "";

        if (lesson && lesson.id) {
            copyLessonLink(lesson.id, true);
        }
        loadRemedialLessons();
    } catch (err) {
        showTpToast(err.message || "حدث خطأ أثناء حفظ الدرس.", "danger");
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function loadRemedialLessons() {
    const listEl = document.getElementById("tpRemedialLessonsList");
    const badgeEl = document.getElementById("tpLessonsCountBadge");
    if (!listEl) return;

    const cfg = getTpSupabaseConfig();
    if (!cfg.url || !cfg.anonKey) {
        if (badgeEl) badgeEl.textContent = "0 درس";
        listEl.innerHTML = `<div style="text-align:center;padding:28px 12px;font-size:13px;opacity:0.78;">جاري تهيئة قاعدة البيانات...</div>`;
        return;
    }

    try {
        const teacherName = currentTeacherAccount?.teacherName || "";
        const url = `${cfg.url}/rest/v1/remedial_lessons?teacher_name=eq.${encodeURIComponent(teacherName)}&order=created_at.desc&limit=50`;
        const res = await fetch(url, {
            headers: {
                "apikey": cfg.anonKey,
                "Authorization": `Bearer ${cfg.anonKey}`
            }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const lessons = await res.json();

        if (badgeEl) badgeEl.textContent = `${lessons.length} درس`;
        if (!Array.isArray(lessons) || lessons.length === 0) {
            listEl.innerHTML = `<div style="text-align:center;padding:28px 12px;font-size:13px;opacity:0.78;">لم ترسل أي دروس أو ملفات تقوية بعد.</div>`;
            return;
        }

        const grouped = new Map();
        lessons.forEach(l => {
            const key = (l.grade || "").trim() || "عام / غير محدد";
            if (!grouped.has(key)) grouped.set(key, []);
            grouped.get(key).push(l);
        });

        const sortedKeys = Array.from(grouped.keys()).sort((a, b) => a.localeCompare(b, "ar"));

        listEl.innerHTML = sortedKeys.map(stage => {
            const items = grouped.get(stage);
            const itemsHtml = items.map(l => {
                const isVideo = l.content_type === "video";
                const shareUrl = buildLessonShareUrl(l.id);
                const icon = isVideo ? "fa-circle-play" : "fa-file-lines";
                return `
                    <div class="tp-lesson-item">
                        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                            <div>
                                <div style="font-weight:800;font-size:14px;"><i class="fa-solid ${icon}" style="color:#556B2F;margin-left:5px;"></i>${escapeHtml(l.title)}</div>
                                <div style="font-size:12px;opacity:0.78;margin-top:2px;">
                                    ${isVideo ? "فيديو تقوية" : "ملف مذاكرة"}
                                    ${l.student_name ? ` • للطالب: ${escapeHtml(l.student_name)}` : ""}
                                </div>
                            </div>
                            <button type="button" class="tp-btn tp-btn-danger" style="padding:4px 8px;font-size:11.5px;" onclick="deleteRemedialLesson('${escapeHtml(l.id)}','${escapeHtml(l.content_url || "").replace(/'/g, "")}')" title="حذف الدرس والملف"><i class="fa-solid fa-trash"></i></button>
                        </div>
                        <div style="display:flex;align-items:center;gap:6px;">
                            <input type="text" readonly value="${escapeHtml(shareUrl)}" dir="ltr" onclick="this.select()" style="flex:1;min-width:0;padding:6px 9px;font-size:11.5px;border-radius:8px;border:1px solid #DDD2BC;background:#FFFDF9;color:#2B331F;">
                            <button type="button" class="tp-btn" style="padding:6px 12px;font-size:12px;background:#16a34a;color:#fff;white-space:nowrap;" onclick="sendLessonViaWhatsApp('${escapeHtml(l.id)}','${escapeHtml(l.title).replace(/'/g, "")}','${escapeHtml(l.student_name || "").replace(/'/g, "")}')" title="إرسال مباشر على الواتساب"><i class="fa-brands fa-whatsapp" style="font-size:15px;"></i><span>إرسال واتساب</span></button>
                        </div>
                        <div class="tp-lesson-actions">
                            <button type="button" class="tp-btn tp-btn-olive" style="padding:5px 10px;font-size:12px;" onclick="copyLessonLink('${escapeHtml(l.id)}')"><i class="fa-solid fa-link"></i><span>نسخ الرابط</span></button>
                            <a href="${escapeHtml(shareUrl)}" target="_blank" class="tp-btn tp-btn-beige" style="padding:5px 10px;font-size:12px;text-decoration:none;"><i class="fa-solid fa-eye"></i><span>معاينة</span></a>
                        </div>
                    </div>
                `;
            }).join("");

            return `
                <details open style="border:1px solid #DDD2BC;border-radius:12px;background:rgba(255,253,249,0.55);padding:8px 10px;margin-bottom:8px;">
                    <summary style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;font-weight:800;font-size:13.5px;color:#3E4F22;padding:4px 2px;list-style:none;">
                        <span><i class="fa-solid fa-layer-group" style="margin-left:6px;color:#556B2F;"></i>${escapeHtml(stage)}</span>
                        <span style="font-size:11.5px;background:#E9EFE0;color:#3E4F22;padding:2px 9px;border-radius:999px;border:1px solid #CFD9BE;">${items.length}</span>
                    </summary>
                    <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px;">
                        ${itemsHtml}
                    </div>
                </details>
            `;
        }).join("");
    } catch (_) {
        listEl.innerHTML = `<div style="text-align:center;padding:24px 12px;font-size:13px;color:#b91c1c;">تعذر جلب الدروس. تأكد من تنفيذ ملف supabase_lessons_schema.sql وصحة بيانات Supabase.</div>`;
    }
}

function copyLessonLink(lessonId, silent = false) {
    const link = buildLessonShareUrl(lessonId);
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(link).then(() => {
            showTpToast(silent ? "تم حفظ الدرس ونسخ الرابط المخصص للحافظة 📋" : "تم نسخ الرابط المخصص للطالب 📋", "success");
        }).catch(() => {});
    } else {
        prompt("انسخ هذا الرابط وأرسله للطالب:", link);
    }
}

function sendLessonViaWhatsApp(lessonId, title, studentName) {
    const link = buildLessonShareUrl(lessonId);
    const greet = studentName ? `عزيزي الطالب/ة ${studentName}،` : "عزيزي الطالب/ة،";
    const msg = `${greet}\nأرسل لك أ/ ${currentTeacherAccount?.teacherName || ""} محتوى تقوية مخصص لك:\n📌 ${title}\n\n🔗 افتح المحتوى من هنا:\n${link}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank");
}

async function deleteFileFromSupabaseStorage(contentUrl, cfg) {
    const marker = `/storage/v1/object/public/${SUPABASE_STORAGE_BUCKET}/`;
    if (!contentUrl || !contentUrl.includes(marker)) return;
    const filePath = decodeURIComponent(contentUrl.split(marker)[1].split("?")[0]);
    if (!filePath) return;
    try {
        await fetch(`${cfg.url}/storage/v1/object/${SUPABASE_STORAGE_BUCKET}/${filePath}`, {
            method: "DELETE",
            headers: {
                "apikey": cfg.anonKey,
                "Authorization": `Bearer ${cfg.anonKey}`
            }
        });
    } catch (_) {}
}

async function deleteRemedialLesson(lessonId, contentUrl = "") {
    if (!confirm("هل تريد حذف هذا الدرس والملف المرفوع نهائياً؟")) return;
    const cfg = getTpSupabaseConfig();
    if (!cfg.url || !cfg.anonKey) return;
    try {
        await deleteFileFromSupabaseStorage(contentUrl, cfg);
        const res = await fetch(`${cfg.url}/rest/v1/remedial_lessons?id=eq.${encodeURIComponent(lessonId)}`, {
            method: "DELETE",
            headers: {
                "apikey": cfg.anonKey,
                "Authorization": `Bearer ${cfg.anonKey}`
            }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        showTpToast("تم حذف المحتوى والملف المرفوع بنجاح ✅", "success");
        loadRemedialLessons();
    } catch (_) {
        showTpToast("تعذر حذف المحتوى.", "danger");
    }
}

async function deleteAllRemedialLessons() {
    const cfg = getTpSupabaseConfig();
    if (!cfg.url || !cfg.anonKey) return;
    if (!confirm("هل أنت متأكد من حذف جميع الدروس والملفات المرفوعة لتوفير مساحة قاعدة البيانات؟ لا يمكن التراجع.")) return;

    const teacherName = currentTeacherAccount?.teacherName || "";
    try {
        const listRes = await fetch(`${cfg.url}/rest/v1/remedial_lessons?teacher_name=eq.${encodeURIComponent(teacherName)}&select=id,content_url`, {
            headers: {
                "apikey": cfg.anonKey,
                "Authorization": `Bearer ${cfg.anonKey}`
            }
        });
        if (!listRes.ok) throw new Error(`HTTP ${listRes.status}`);
        const lessons = await listRes.json();
        if (!Array.isArray(lessons) || lessons.length === 0) {
            showTpToast("لا توجد دروس أو ملفات لحذفها.", "info");
            return;
        }

        await Promise.all(lessons.map(l => deleteFileFromSupabaseStorage(l.content_url, cfg)));

        const delRes = await fetch(`${cfg.url}/rest/v1/remedial_lessons?teacher_name=eq.${encodeURIComponent(teacherName)}`, {
            method: "DELETE",
            headers: {
                "apikey": cfg.anonKey,
                "Authorization": `Bearer ${cfg.anonKey}`
            }
        });
        if (!delRes.ok) throw new Error(`HTTP ${delRes.status}`);
        showTpToast(`تم حذف ${lessons.length} درس وملفاتها بنجاح وتوفير المساحة ✅`, "success");
        loadRemedialLessons();
    } catch (_) {
        showTpToast("تعذر حذف جميع المحتويات.", "danger");
    }
}

/* ===================================================
   إشعارات الأداء والغياب الشهري وتحليل الطلاب بالـ AI
   =================================================== */
function getMonthAnalysisData() {
    const monthFilter = document.getElementById("tpMonthFilter")?.value || "";
    const monthReports = monthFilter
        ? teacherReports.filter(r => (extractYMTeacher(r.month) || r.month) === monthFilter)
        : teacherReports;

    const monthAtt = monthFilter
        ? teacherAttendance.filter(a => (extractYMTeacher(a.date) || "") === monthFilter)
        : teacherAttendance;

    const studentMap = new Map();
    const ensureEntry = (name) => {
        const norm = normalizeAr(name);
        if (!norm) return null;
        if (!studentMap.has(norm)) {
            studentMap.set(norm, {
                studentName: name,
                scores: [],
                notes: [],
                levels: [],
                absentCount: 0,
                presentCount: 0
            });
        }
        return studentMap.get(norm);
    };

    monthReports.forEach(r => {
        const entry = ensureEntry(r.studentName);
        if (!entry) return;
        const sc = parseFloat(r.score);
        const mx = parseFloat(r.maxScore || 100);
        if (!isNaN(sc) && !isNaN(mx) && mx > 0) {
            entry.scores.push({ title: r.examTitle, pct: Math.round((sc / mx) * 100), raw: `${sc}/${mx}` });
        }
        if (r.level) entry.levels.push(r.level);
        if (r.notes) entry.notes.push(r.notes);
    });

    monthAtt.forEach(a => {
        const entry = ensureEntry(a.studentName);
        if (!entry) return;
        const st = (a.status || "").trim();
        if (st.includes("غائب")) entry.absentCount++;
        else entry.presentCount++;
        if (a.note) entry.notes.push(a.note);
    });

    const alerts = [];
    const weakNoteRegex = /(ضعيف|متأخر|لم يحل|اهمال|إهمال|يحتاج|ضعف|مقصّر|مقصر|تراجع)/i;
    const absentNoteRegex = /(غياب|غائب|متغيب|لا يحضر|كثير الغياب)/i;

    studentMap.forEach(st => {
        const avgPct = st.scores.length
            ? Math.round(st.scores.reduce((s, x) => s + x.pct, 0) / st.scores.length)
            : null;
        const notesJoined = st.notes.join(" | ");
        const isLowScore = avgPct !== null && avgPct < 60;
        const isWeakLevel = st.levels.some(l => l.includes("يحتاج متابعة") || l.includes("مقبول"));
        const hasWeakNote = weakNoteRegex.test(notesJoined);
        const isFrequentAbsent = st.absentCount >= 2 || absentNoteRegex.test(notesJoined);

        if (isLowScore || isWeakLevel || hasWeakNote || isFrequentAbsent) {
            const reasons = [];
            if (isLowScore) reasons.push(`متوسط الدرجات منخفض (${avgPct}%)`);
            else if (isWeakLevel) reasons.push(`تقييم المستوى يحتاج متابعة`);
            if (hasWeakNote) reasons.push(`ملاحظة سلبية مسجلة`);
            if (isFrequentAbsent) reasons.push(st.absentCount >= 2 ? `كثير الغياب (${st.absentCount} مرات)` : `إشارة غياب في الملاحظات`);

            alerts.push({
                studentName: st.studentName,
                type: isFrequentAbsent && !(isLowScore || isWeakLevel || hasWeakNote) ? "absent" : "weak",
                reasons,
                avgPct,
                absentCount: st.absentCount,
                notes: notesJoined
            });
        }
    });

    return { monthFilter, alerts, studentMap, monthReports, monthAtt };
}

const TP_NOTIF_SEEN_KEY = "center_tp_notif_seen_v1";
const TP_NOTIF_TTL_MS = 4 * 60 * 60 * 1000; // 4 ساعات

function getVisibleAlerts(alerts) {
    const now = Date.now();
    let seenMap = {};
    try { seenMap = JSON.parse(localStorage.getItem(TP_NOTIF_SEEN_KEY) || "{}") || {}; } catch (_) {}
    let changed = false;

    const visible = alerts.filter(a => {
        if (isStudentInImprovement(a.studentName)) return false;
        const key = normalizeAr(a.studentName || "");
        if (!seenMap[key]) {
            seenMap[key] = now;
            changed = true;
        }
        return (now - seenMap[key]) < TP_NOTIF_TTL_MS;
    });

    if (changed) {
        try { localStorage.setItem(TP_NOTIF_SEEN_KEY, JSON.stringify(seenMap)); } catch (_) {}
    }
    return visible;
}

function updateTpNotificationBadge() {
    const badge = document.getElementById("tpNotifBadge");
    if (!badge) return;
    const { alerts } = getMonthAnalysisData();
    const visible = getVisibleAlerts(alerts);
    badge.textContent = visible.length;
    badge.classList.toggle("has-items", visible.length > 0);
}

/* ===================================================
   تتبع مرحلة المعالجة والتحسين للطلاب (لحين درجة الشهر التالي)
   =================================================== */
const TP_IMPROVEMENT_KEY = "center_tp_improvement_v1";

function getImprovementMap() {
    try {
        return JSON.parse(localStorage.getItem(TP_IMPROVEMENT_KEY) || "{}") || {};
    } catch (_) {
        return {};
    }
}

function saveImprovementMap(map) {
    try {
        localStorage.setItem(TP_IMPROVEMENT_KEY, JSON.stringify(map || {}));
    } catch (_) {}
}

function isStudentInImprovement(studentName) {
    const key = normalizeAr(studentName || "");
    if (!key) return false;
    const map = getImprovementMap();
    const entry = map[key];
    if (!entry) return false;

    // إذا أُضيفت درجة للامتحان في شهر تالٍ، تُزال علامة التحسين تلقائياً
    const baseMonth = entry.month || "";
    if (baseMonth && Array.isArray(teacherReports)) {
        const hasNextMonthGrade = teacherReports.some(r => {
            if (normalizeAr(r.studentName || "") !== key) return false;
            const rm = extractYMTeacher(r.month || "");
            return rm && rm > baseMonth;
        });
        if (hasNextMonthGrade) {
            delete map[key];
            saveImprovementMap(map);
            return false;
        }
    }
    return true;
}

function toggleStudentImprovement(studentName, monthStr) {
    const key = normalizeAr(studentName || "");
    if (!key) return;
    const map = getImprovementMap();
    if (map[key]) {
        delete map[key];
        showTpToast(`تم إنهاء مرحلة التحسين للطالب (${studentName}).`, "info");
    } else {
        const m = monthStr || document.getElementById("tpMonthFilter")?.value || new Date().toISOString().slice(0, 7);
        map[key] = { studentName, month: m, at: Date.now() };
        showTpToast(`تم وضع الطالب (${studentName}) في مرحلة معالجة وتحسين ✅`, "success");
    }
    saveImprovementMap(map);
    openTpNotificationsModal();
    renderTeacherWorkspace();
}

function openTpNotificationsModal() {
    const modal = document.getElementById("tpNotifModal");
    if (!modal) return;
    const { monthFilter, alerts } = getMonthAnalysisData();
    const labelEl = document.getElementById("tpNotifMonthLabel");
    if (labelEl) {
        labelEl.textContent = monthFilter ? `تحليل شهر: ${monthFilter}` : "تحليل كل الشهور المسجلة";
    }

    const listEl = document.getElementById("tpNotifAlertsList");
    if (listEl) {
        const visibleAlerts = getVisibleAlerts(alerts);
        if (!visibleAlerts.length) {
            listEl.innerHTML = `<div class="tp-alert-item"><span>✅ لا توجد تنبيهات ضعف مستوى أو غياب متكرر نشطة حالياً. يمكنك الضغط على "تحليل شامل بالـ AI" لقراءة التقرير الكامل.</span></div>`;
        } else {
            listEl.innerHTML = visibleAlerts.map(a => {
                const improving = isStudentInImprovement(a.studentName);
                return `
                <div class="tp-alert-item ${a.type === "absent" ? "is-absent" : "is-weak"}">
                    <div>
                        <div style="font-weight:800;font-size:14px;color:var(--tp-ink);display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                            <span>${escapeHtml(a.studentName)}</span>
                            ${improving ? '<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:800;background:#dcfce7;color:#15803d;border:1px solid #86efac;"><i class="fa-solid fa-arrow-trend-up"></i> قيد المعالجة والتحسين</span>' : ''}
                        </div>
                        <div style="font-size:12.5px;color:var(--tp-muted);margin-top:4px;">${a.reasons.map(escapeHtml).join(" • ")}</div>
                        ${a.notes ? `<div style="font-size:12px;color:var(--tp-ink);margin-top:4px;opacity:0.85;">ملاحظة: ${escapeHtml(a.notes)}</div>` : ""}
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                        <button type="button" onclick="toggleStudentImprovement('${escapeHtml(a.studentName)}', '${escapeHtml(monthFilter || "")}')" title="${improving ? 'إلغاء مرحلة التحسين' : 'وضع الطالب في مرحلة معالجة وتحسين'}" style="width:32px;height:32px;border-radius:8px;border:1px solid ${improving ? '#16a34a' : 'var(--tp-border)'};background:${improving ? '#16a34a' : 'var(--tp-surface)'};color:${improving ? '#fff' : '#16a34a'};cursor:pointer;display:inline-flex;align-items:center;justify-content:center;font-size:14px;">
                            <i class="fa-solid fa-check"></i>
                        </button>
                        <span class="tp-score-pill" style="${a.type === "absent" ? "background:var(--tp-amber-soft);color:var(--tp-amber);" : "background:var(--tp-coral-soft);color:var(--tp-coral);"}">
                            ${a.type === "absent" ? "غياب متكرر" : "يحتاج متابعة"}
                        </span>
                    </div>
                </div>
            `;
            }).join("");
        }
    }

    modal.classList.add("open");
}

function closeTpNotificationsModal() {
    const modal = document.getElementById("tpNotifModal");
    if (modal) modal.classList.remove("open");
}

async function runAiStudentPerformanceAnalysis() {
    const btn = document.getElementById("tpRunAiNotifBtn");
    const outBox = document.getElementById("tpAiPerformanceResult");
    if (!outBox) return;

    const { monthFilter, studentMap } = getMonthAnalysisData();
    if (studentMap.size === 0) {
        outBox.style.display = "block";
        outBox.textContent = "لا توجد درجات أو سجلات حضور مسجلة لهذا الشهر لتحليلها بعد.";
        return;
    }

    if (btn) btn.disabled = true;
    outBox.style.display = "block";
    outBox.textContent = "جاري تحليل درجات وملاحظات وغياب الطلاب بالذكاء الاصطناعي... ⏳";

    try {
        const summaryLines = [];
        studentMap.forEach(st => {
            const scoresTxt = st.scores.map(s => `${s.title}: ${s.raw} (${s.pct}%)`).join("، ") || "لا توجد درجات";
            const notesTxt = st.notes.join(" / ") || "لا توجد ملاحظات";
            summaryLines.push(`- ${st.studentName} | الدرجات: ${scoresTxt} | المستوى: ${st.levels.join("، ") || "غير محدد"} | الحضور: ${st.presentCount} | الغياب: ${st.absentCount} | الملاحظات: ${notesTxt}`);
        });

        const prompt = `أنت مستشار تربوي ذكي للمعلم أ/ ${currentTeacherAccount?.teacherName || ""} في سنتر النجاح.
فيما يلي بيانات الطلاب لشهر (${monthFilter || "كل الشهور"}) شاملة الدرجات والملاحظات وسجل الغياب:
${summaryLines.slice(0, 60).join("\n")}

المطلوب تقرير تحليلي عملي ومختصر باللغة العربية يتضمن:
1. قائمة الطلاب الضعاف دراسياً أو المتراجعين (مع ذكر السبب من الدرجات والملاحظات).
2. قائمة الطلاب كثيري الغياب أو غير المنتظمين.
3. توصيات سريعة وعملية للمعلم للتعامل مع هؤلاء الطلاب وإشراك ولي الأمر.`;

        const analysis = await callGeminiApi([{ role: "user", parts: [{ text: prompt }] }]);
        outBox.textContent = analysis;
    } catch (err) {
        outBox.textContent = `⚠️ تعذر تشغيل التحليل الذكي: ${err.message}`;
    } finally {
        if (btn) btn.disabled = false;
    }
}

/* ===================================================
   الإدخال الجماعي الذكي للدرجات والتقييم بالـ AI
   =================================================== */
let aiBulkImagePayload = null;
let aiBulkParsedRows = [];

function onAiBulkCategoryChange(presetGrade = "") {
    const cat = document.getElementById("aiBulkCategory")?.value || "";
    const sel = document.getElementById("aiBulkGrade");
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

function openAiBulkGradesModal() {
    const modal = document.getElementById("aiBulkGradesModal");
    if (!modal) return;
    const examInput = document.getElementById("aiBulkExamTitle");
    const mainExam = document.getElementById("tpRepExamTitle")?.value?.trim();
    if (examInput && !examInput.value && mainExam) examInput.value = mainExam;
    const catEl = document.getElementById("aiBulkCategory");
    const mainCat = document.getElementById("tpRepCategory")?.value || "";
    const mainGrade = document.getElementById("tpRepGrade")?.value || "";
    if (catEl && !catEl.value && mainCat) {
        catEl.value = mainCat;
        onAiBulkCategoryChange(mainGrade);
    }
    modal.style.display = "flex";
}

function closeAiBulkGradesModal() {
    const modal = document.getElementById("aiBulkGradesModal");
    if (modal) modal.style.display = "none";
}

function onAiBulkImageSelected(event) {
    const file = event?.target?.files?.[0];
    const lbl = document.getElementById("aiBulkImageLabel");
    if (!file) {
        aiBulkImagePayload = null;
        if (lbl) lbl.textContent = "رفع صورة كشف الدرجات (اختياري)";
        return;
    }
    const reader = new FileReader();
    reader.onload = () => {
        const parts = String(reader.result || "").split(",");
        aiBulkImagePayload = {
            mimeType: file.type || "image/jpeg",
            data: parts[1] || ""
        };
        if (lbl) lbl.textContent = `تم اختيار: ${file.name}`;
    };
    reader.readAsDataURL(file);
}

function renderAiBulkPreview() {
    const wrap = document.getElementById("aiBulkPreviewWrap");
    const body = document.getElementById("aiBulkPreviewBody");
    const countEl = document.getElementById("aiBulkPreviewCount");
    if (!wrap || !body) return;

    if (!aiBulkParsedRows.length) {
        wrap.style.display = "none";
        body.innerHTML = "";
        return;
    }
    wrap.style.display = "block";
    if (countEl) countEl.textContent = `تم استخراج ${aiBulkParsedRows.length} طالب — راجع البيانات قبل الحفظ:`;

    body.innerHTML = aiBulkParsedRows.map((row, idx) => `
        <tr>
            <td style="padding:6px;border:1px solid var(--tp-border);">
                <input type="text" value="${escapeHtml(row.studentName || "")}" onchange="aiBulkParsedRows[${idx}].studentName=this.value.trim()" style="width:100%;padding:6px;border-radius:6px;border:1px solid var(--tp-border);background:var(--tp-surface);color:var(--tp-ink);">
            </td>
            <td style="padding:6px;border:1px solid var(--tp-border);">
                <input type="text" value="${escapeHtml(String(row.score ?? ""))}" onchange="aiBulkParsedRows[${idx}].score=this.value.trim()" style="width:100%;padding:6px;border-radius:6px;border:1px solid var(--tp-border);background:var(--tp-surface);color:var(--tp-ink);text-align:center;">
            </td>
            <td style="padding:6px;border:1px solid var(--tp-border);">
                <input type="text" value="${escapeHtml(String(row.maxScore ?? ""))}" onchange="aiBulkParsedRows[${idx}].maxScore=this.value.trim()" style="width:100%;padding:6px;border-radius:6px;border:1px solid var(--tp-border);background:var(--tp-surface);color:var(--tp-ink);text-align:center;">
            </td>
            <td style="padding:6px;border:1px solid var(--tp-border);">
                <select onchange="aiBulkParsedRows[${idx}].level=this.value" style="width:100%;padding:6px;border-radius:6px;border:1px solid var(--tp-border);background:var(--tp-surface);color:var(--tp-ink);">
                    ${["ممتاز", "جيد جداً", "جيد", "متوسط", "يحتاج متابعة"].map(lvl => `<option value="${lvl}" ${row.level === lvl ? "selected" : ""}>${lvl}</option>`).join("")}
                </select>
            </td>
            <td style="padding:6px;border:1px solid var(--tp-border);">
                <input type="text" value="${escapeHtml(row.notes || "")}" onchange="aiBulkParsedRows[${idx}].notes=this.value.trim()" style="width:100%;padding:6px;border-radius:6px;border:1px solid var(--tp-border);background:var(--tp-surface);color:var(--tp-ink);">
            </td>
            <td style="padding:6px;border:1px solid var(--tp-border);text-align:center;">
                <button type="button" onclick="aiBulkParsedRows.splice(${idx},1);renderAiBulkPreview();" style="background:none;border:none;color:#e11d48;cursor:pointer;font-size:15px;" title="حذف">
                    <i class="fa-solid fa-trash"></i>
                </button>
            </td>
        </tr>
    `).join("");
}

async function analyzeBulkGradesWithAi() {
    const rawText = (document.getElementById("aiBulkInputText")?.value || "").trim();
    const defaultMax = (document.getElementById("aiBulkMaxScore")?.value || "50").trim();
    const btn = document.getElementById("aiBulkAnalyzeBtn");

    if (!rawText && !aiBulkImagePayload) {
        showTpToast("يرجى كتابة أسماء الطلاب ودرجاتهم أو رفع صورة كشف الدرجات أولاً.", "warning");
        return;
    }

    const prompt = `استخرج جميع أسماء الطلاب ودرجاتهم من النص أو الصورة المرفقة، وأرجع النتيجة بصيغة JSON Array فقط بدون أي نص أو شرح إضافي أو markdown.
كل عنصر في المصفوفة يجب أن يكون بهذا الشكل الدقيق:
{"studentName":"الاسم","score":"الدرجة","maxScore":"${defaultMax}","level":"ممتاز أو جيد جداً أو جيد أو متوسط أو يحتاج متابعة","notes":"ملاحظة تربوية مختصرة مناسبة للدرجة"}
قواعد التقييم:
- 90% فأكثر: ممتاز
- 80% إلى 89%: جيد جداً
- 65% إلى 79%: جيد
- 50% إلى 64%: متوسط
- أقل من 50%: يحتاج متابعة
${rawText ? "النص:\n" + rawText : ""}`;

    const parts = [{ text: prompt }];
    if (aiBulkImagePayload && aiBulkImagePayload.data) {
        parts.push({ inlineData: aiBulkImagePayload });
    }

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> جاري التحليل...';
    }

    try {
        const reply = await callGeminiApi([{ role: "user", parts }]);
        const cleaned = String(reply || "").replace(/```json/gi, "").replace(/```/g, "").trim();
        const start = cleaned.indexOf("[");
        const end = cleaned.lastIndexOf("]");
        if (start === -1 || end === -1) {
            throw new Error("لم يرجع الذكاء الاصطناعي قائمة صالحة.");
        }
        const parsed = JSON.parse(cleaned.slice(start, end + 1));
        if (!Array.isArray(parsed) || parsed.length === 0) {
            throw new Error("لم يتم العثور على طلاب في البيانات المدخلة.");
        }
        aiBulkParsedRows = parsed.map(r => ({
            studentName: String(r.studentName || "").trim(),
            score: String(r.score ?? "").trim(),
            maxScore: String(r.maxScore ?? defaultMax).trim(),
            level: String(r.level || "جيد").trim(),
            notes: String(r.notes || "").trim()
        })).filter(r => r.studentName);
        renderAiBulkPreview();
        showTpToast(`تم تحليل ${aiBulkParsedRows.length} طالب بنجاح — راجع ثم اضغط حفظ الكل.`, "success");
    } catch (err) {
        showTpToast(`تعذر تحليل البيانات: ${err.message}`, "danger");
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-sparkles"></i> <span>تحليل وتقييم بالـ AI</span>';
        }
    }
}

async function saveAllAiBulkReports() {
    if (!currentTeacherAccount) return;
    const portalUrl = getTeachersPortalUrl();
    if (!portalUrl) {
        showTpToast("رابط قاعدة بيانات التقارير غير مضبوط.", "danger");
        return;
    }
    const validRows = aiBulkParsedRows.filter(r => r.studentName && r.studentName.trim());
    if (!validRows.length) {
        showTpToast("لا توجد صفوف صالحة للحفظ.", "warning");
        return;
    }

    const examTitle = (document.getElementById("aiBulkExamTitle")?.value || document.getElementById("tpRepExamTitle")?.value || "تقييم").trim();
    const category = (document.getElementById("aiBulkCategory")?.value || document.getElementById("tpRepCategory")?.value || "").trim();
    const grade = (document.getElementById("aiBulkGrade")?.value || document.getElementById("tpRepGrade")?.value || "").trim();
    const groupName = (document.getElementById("tpRepGroup")?.value || "").trim();
    const month = document.getElementById("tpRepMonth")?.value || "";
    const btn = document.getElementById("aiBulkSaveAllBtn");

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> جاري الحفظ (0/${validRows.length})...`;
    }

    let savedCount = 0;
    let failedCount = 0;

    for (let i = 0; i < validRows.length; i++) {
        const r = validRows[i];
        const payload = {
            action: "saveStudentReport",
            reportId: "",
            studentName: r.studentName,
            teacherName: currentTeacherAccount.teacherName,
            category,
            grade,
            groupName,
            month,
            examTitle,
            score: r.score,
            maxScore: r.maxScore,
            level: r.level,
            notes: r.notes
        };
        try {
            const res = await fetch(portalUrl, { method: "POST", body: JSON.stringify(payload) });
            const data = await res.json();
            if (data && data.status === "success") {
                savedCount++;
                teacherReports.unshift({ ...payload, reportId: data.reportId || "" });
            } else {
                failedCount++;
            }
        } catch (_) {
            failedCount++;
        }
        if (btn) {
            btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> جاري الحفظ (${i + 1}/${validRows.length})...`;
        }
    }

    renderTeacherWorkspace();
    if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> <span>اعتماد وحفظ الكل</span>';
    }

    if (savedCount > 0) {
        showTpToast(`تم حفظ ${savedCount} تقرير بنجاح${failedCount ? ` (فشل ${failedCount})` : ""}!`, failedCount ? "warning" : "success");
        aiBulkParsedRows = [];
        aiBulkImagePayload = null;
        document.getElementById("aiBulkInputText").value = "";
        document.getElementById("aiBulkImageLabel").textContent = "رفع صورة كشف الدرجات (اختياري)";
        renderAiBulkPreview();
        closeAiBulkGradesModal();
        refreshTeacherData();
    } else {
        showTpToast("تعذر حفظ التقارير، يرجى التحقق من الاتصال.", "danger");
    }
}
