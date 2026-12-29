/**
 * ==============================================================================
 * dashboard.js — لوحة التحكم والإحصائيات الشاملة وحسابات المعلمين والأرباح
 * سنتر النجاح
 * ==============================================================================
 */

// روابط السكربتات المعتمدة في النظام
const MAIN_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbxazZen_peC1JAwtTJ-eScQmuCWpsPYvqeubzj0ZL1NdBVOxV4hJjixFYQ_LkU_rSvs/exec";
const EXPENSES_SCRIPT_URL = "https://script.google.com/macros/s/AKfycby8rseGsfAQYgSe-6L8xIYOjU4sjwVoxteagXsae_P0LGYhAGk_M9CPmy1_GnZmGUtX/exec";
const STUDENTS_DB_URL = "https://script.google.com/macros/s/AKfycbx35GjixD83S6R69c2mnA9KvgG93I0PX-yrIDdokwLRzaTTkd9fRR3fwuyHRWLUJDK5/exec";
const PENDING_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbxb0IS8xfC3oSGv4ObldRMnFjgFIYeW4Lh8iFCJtO9UZQskk0VqhdBrUq3ZWg9LiFOzlA/exec";

// مفاتيح التخزين المحلي
const STORAGE_DEFAULT_PCT = "center_default_share_pct";
const STORAGE_TEACHER_PCTS = "center_teacher_share_pcts";

// المتغيرات العامة
let allTransactions = [];
let allExpenses = [];
let allStudents = [];
let allPending = [];
let allTeachers = [];

let currentCalculatedRows = [];
let currentTotals = { totalRevenue: 0, totalCenterShare: 0, totalTeachersDues: 0 };

let teachersChartInstance = null;
let financialChartInstance = null;
let monthlyTrendChartInstance = null;
let _settingsSaveTimer = null;

let teacherCustomPcts = {}; // { "اسم المعلم": 20 }
let defaultCenterPct = 20;

/* ===================================================
   إدارة الثيم (ليلي / نهاري)
   =================================================== */
function initTheme() {
    const savedTheme = localStorage.getItem('theme');
    const systemPrefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const theme = savedTheme || (systemPrefersDark ? 'dark' : 'light');
    applyTheme(theme);
}

function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
    
    document.querySelectorAll('.theme-toggle-btn').forEach(btn => {
        const icon = btn.querySelector('i');
        const text = btn.querySelector('span');
        if (icon && text) {
            if (theme === 'dark') {
                icon.className = 'fa-solid fa-sun';
                icon.style.color = '#f59e0b';
                text.textContent = 'الوضع النهاري';
            } else {
                icon.className = 'fa-solid fa-moon';
                icon.style.color = '';
                text.textContent = 'الوضع الليلي';
            }
        }
    });
}

function toggleTheme() {
    const currentTheme = document.documentElement.getAttribute('data-theme') || 'light';
    const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
    applyTheme(newTheme);
    // تحديث ألوان الرسوم البيانية فوراً لتناسب الوضع الجديد
    if (typeof applyFiltersAndCalculate === 'function' && (allTransactions.length || allTeachers.length)) {
        applyFiltersAndCalculate();
    }
}

/* ===================================================
   مؤشر التحميل والتنبيهات
   =================================================== */
function showLoading(show, text = "جاري تجميع وتحليل البيانات المالية...", title = "جاري استخراج البيانات المالية") {
    const overlay = document.getElementById("loadingOverlay");
    const loadingText = document.getElementById("loadingText");
    const loadingTitle = document.getElementById("loadingTitle");
    if (overlay) {
        if (show) {
            overlay.classList.add("active");
            overlay.style.display = "flex";
        } else {
            overlay.classList.remove("active");
            setTimeout(() => {
                if (!overlay.classList.contains("active")) {
                    overlay.style.display = "none";
                }
            }, 300);
        }
    }
    if (loadingText && text) loadingText.textContent = text;
    if (loadingTitle && title) loadingTitle.textContent = title;
}

function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) { alert(message); return; }

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    let iconClass = 'fa-circle-info';
    if (type === 'success') iconClass = 'fa-circle-check';
    if (type === 'danger') iconClass = 'fa-circle-xmark';
    if (type === 'warning') iconClass = 'fa-triangle-exclamation';

    toast.innerHTML = `<i class="fa-solid ${iconClass}"></i><span>${message}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
        toast.classList.add('fade-out');
        setTimeout(() => toast.remove(), 300);
    }, 3800);
}

/* ===================================================
   استخراج وتطبيع التاريخ بصيغة YYYY-MM و YYYY-MM-DD بدقة
   يدعم الأرقام العربية، وعلامات الاتجاه الخفية، وصيغ DD/MM/YYYY و YYYY-MM-DD
   =================================================== */
function cleanDateString(rawDate) {
    if (!rawDate) return '';
    return String(rawDate)
        .replace(/[\u200E\u200F\u202A-\u202E\u061C]/g, '') // إزالة علامات الاتجاه الخفية
        .replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 1632) // أرقام عربية
        .replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 1776) // أرقام فارسية
        .replace(/\([^\)]*\)/g, '')
        .trim();
}

function parseAmountSafe(rawVal) {
    if (rawVal === null || rawVal === undefined || rawVal === '') return 0;
    if (typeof rawVal === 'number') return isNaN(rawVal) ? 0 : rawVal;
    const cleaned = String(rawVal)
        .replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 1632)
        .replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 1776)
        .replace(/[,٬\s]/g, '');
    const m = cleaned.match(/-?\d+(?:\.\d+)?/);
    if (!m) return 0;
    const num = parseFloat(m[0]);
    return isNaN(num) ? 0 : num;
}

function extractYMD(rawDate) {
    const cleanStr = cleanDateString(rawDate);
    if (!cleanStr) return '';

    // 1. صيغة YYYY-MM-DD أو YYYY/MM/DD (مثل 2026-11-28 أو 2026-11-28T19:45)
    const mIso = cleanStr.match(/(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
    if (mIso) {
        return `${mIso[1]}-${String(mIso[2]).padStart(2, '0')}-${String(mIso[3]).padStart(2, '0')}`;
    }

    // 2. صيغة مصر/العربية DD/MM/YYYY أو DD-MM-YYYY (مثل 28/11/2026)
    const mDMY = cleanStr.match(/(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})/);
    if (mDMY) {
        let day = parseInt(mDMY[1], 10);
        let month = parseInt(mDMY[2], 10);
        const year = mDMY[3];
        // لو الرقم الثاني > 12 فالتنسيق MM/DD/YYYY
        if (month > 12 && day <= 12) {
            const tmp = day; day = month; month = tmp;
        }
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }

    // 3. صيغة Date.toString() مثل "Sat Nov 28 2026 ..."
    const d = new Date(cleanStr);
    if (!isNaN(d.getTime())) {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }
    return '';
}

function extractYearMonth(rawDate) {
    const ymd = extractYMD(rawDate);
    if (ymd) return ymd.slice(0, 7);

    const cleanStr = cleanDateString(rawDate);
    if (!cleanStr) return '';
    const mYM = cleanStr.match(/(\d{4})[-\/](\d{1,2})/);
    if (mYM) return `${mYM[1]}-${String(mYM[2]).padStart(2, '0')}`;
    return '';
}

function normalizeArabic(text) {
    if (!text) return "";
    return text.toString().trim()
        .replace(/[\u064B-\u065F\u0640]/g, '')
        .replace(/\bعبد\s+([\u0621-\u064A])/g, 'عبد$1')
        .replace(/\b(أبو|ابو|أبي|ابي|أبا|ابا)\s+([\u0621-\u064A])/g, '$1$2')
        .replace(/\bابن\s+/g, 'بن ')
        .replace(/[إأآٱ]/g, 'ا')
        .replace(/ة\b/g, 'ه')
        .replace(/[ىي]/g, 'ى')
        .replace(/\s+/g, ' ');
}

function matchesCategoryFilter(rawCat, selectedCategory) {
    if (!selectedCategory) return true;
    const normCat = normalizeArabic(rawCat || "");
    if (!normCat) return false;
    if (selectedCategory.startsWith("group:")) {
        const base = normalizeArabic(selectedCategory.slice(6));
        return normCat === base || normCat === `${base} لغات` || normCat.startsWith(base);
    }
    return normCat === normalizeArabic(selectedCategory);
}

/* ===================================================
   تحميل نسب المكان المحفوظة
   =================================================== */
function loadSavedPercentages() {
    const savedDefault = localStorage.getItem(STORAGE_DEFAULT_PCT);
    if (savedDefault !== null) {
        defaultCenterPct = parseFloat(savedDefault) || 20;
    }
    const defInput = document.getElementById("defaultCenterPct");
    if (defInput) defInput.value = defaultCenterPct;

    const savedTeachers = localStorage.getItem(STORAGE_TEACHER_PCTS);
    if (savedTeachers) {
        try {
            teacherCustomPcts = JSON.parse(savedTeachers) || {};
        } catch (_) {
            teacherCustomPcts = {};
        }
    }
}

function syncSettingsToServer() {
    clearTimeout(_settingsSaveTimer);
    _settingsSaveTimer = setTimeout(() => {
        fetch(MAIN_SCRIPT_URL, {
            method: "POST",
            body: JSON.stringify({
                action: "saveSettings",
                defaultPct: defaultCenterPct,
                teacherPcts: teacherCustomPcts
            })
        }).catch(err => console.warn("Settings sync failed:", err));
    }, 600);
}

function onDefaultPctChange(val) {
    let p = parseFloat(val);
    if (isNaN(p) || p < 0) p = 0;
    if (p > 100) p = 100;
    defaultCenterPct = p;
    localStorage.setItem(STORAGE_DEFAULT_PCT, defaultCenterPct.toString());
    syncSettingsToServer();
    showToast(`تم تحديث نسبة المكان الافتراضية إلى ${defaultCenterPct}%`, 'info');
    applyFiltersAndCalculate();
}

function getTeacherPct(teacherName) {
    if (!teacherName) return defaultCenterPct;
    if (teacherCustomPcts[teacherName] !== undefined) return teacherCustomPcts[teacherName];
    const normTarget = normalizeArabic(teacherName);
    for (const key in teacherCustomPcts) {
        if (Object.prototype.hasOwnProperty.call(teacherCustomPcts, key) && normalizeArabic(key) === normTarget) {
            return teacherCustomPcts[key];
        }
    }
    return defaultCenterPct;
}

function onTeacherPctChange(teacherName, val) {
    let p = parseFloat(val);
    if (isNaN(p) || p < 0) p = 0;
    if (p > 100) p = 100;

    // توحيد الحفظ وإزالة أي مفتاح قديم مطابق بالاسم المطبّع
    const normTarget = normalizeArabic(teacherName);
    for (const key in teacherCustomPcts) {
        if (Object.prototype.hasOwnProperty.call(teacherCustomPcts, key) && normalizeArabic(key) === normTarget && key !== teacherName) {
            delete teacherCustomPcts[key];
        }
    }
    teacherCustomPcts[teacherName] = p;
    localStorage.setItem(STORAGE_TEACHER_PCTS, JSON.stringify(teacherCustomPcts));
    syncSettingsToServer();
    applyFiltersAndCalculate();
}

/* ===================================================
   تغيير فلتر الفترة الزمنية
   =================================================== */
function onPeriodChange() {
    const periodSelect = document.getElementById("periodFilter");
    const customDiv = document.getElementById("customMonthSelector");
    if (periodSelect && customDiv) {
        if (periodSelect.value === "custom_month") {
            customDiv.style.display = "inline-flex";
            const customInput = document.getElementById("customMonthInput");
            if (customInput && !customInput.value) {
                const now = new Date();
                const m = String(now.getMonth() + 1).padStart(2, '0');
                customInput.value = `${now.getFullYear()}-${m}`;
            }
        } else {
            customDiv.style.display = "none";
        }
    }
    applyFiltersAndCalculate();
}

function hydrateDashboardFromCache() {
    let hasAnyCache = false;
    try {
        const txsRaw = localStorage.getItem("center_txs_cache");
        if (txsRaw) {
            const parsed = JSON.parse(txsRaw);
            if (Array.isArray(parsed) && parsed.length > 0) {
                allTransactions = parsed;
                hasAnyCache = true;
            }
        }
    } catch (_) {}
    try {
        const expRaw = localStorage.getItem("center_expenses_records") || localStorage.getItem("center_expenses_cache");
        if (expRaw) {
            const parsed = JSON.parse(expRaw);
            if (Array.isArray(parsed)) allExpenses = parsed;
        }
    } catch (_) {}
    try {
        const stdRaw = localStorage.getItem("center_students_db_cache");
        if (stdRaw) {
            const parsed = JSON.parse(stdRaw);
            if (Array.isArray(parsed)) allStudents = parsed;
        }
    } catch (_) {}
    try {
        const pendRaw = localStorage.getItem("center_pending_cache_v1");
        if (pendRaw) {
            const parsed = JSON.parse(pendRaw);
            if (Array.isArray(parsed)) allPending = parsed;
        }
    } catch (_) {}
    try {
        const tchRaw = localStorage.getItem("center_teachers_cache");
        if (tchRaw) {
            const parsed = JSON.parse(tchRaw);
            if (Array.isArray(parsed)) allTeachers = parsed;
        }
    } catch (_) {}

    if (hasAnyCache) {
        populateTeachersFilter();
        applyFiltersAndCalculate();
    }
    return hasAnyCache;
}

/* ===================================================
   جلب البيانات من كافة الإسكربتات بالتوازي
   =================================================== */
async function refreshDashboardData(forceRefresh = false) {
    const hasCached = !forceRefresh && hydrateDashboardFromCache();
    if (!hasCached) {
        showLoading(true, "جاري جلب كافة المعاملات والمصروفات والطلاب من السيرفر...");
    }

    try {
        const fetchTxsPromise = fetch(`${MAIN_SCRIPT_URL}?action=getTransactions&t=${Date.now()}`)
            .then(r => r.json())
            .then(d => (d && Array.isArray(d.transactions)) ? d.transactions : (Array.isArray(d) ? d : null))
            .catch(err => { console.warn("Txs fetch failed:", err); return null; });

        const fetchExpensesPromise = fetch(`${EXPENSES_SCRIPT_URL}?action=getExpenses&t=${Date.now()}`)
            .then(r => r.json())
            .then(d => (d && Array.isArray(d.records)) ? d.records : (Array.isArray(d) ? d : null))
            .catch(err => { console.warn("Expenses fetch failed:", err); return null; });

        const fetchStudentsPromise = fetch(STUDENTS_DB_URL.includes('?') ? `${STUDENTS_DB_URL}&t=${Date.now()}` : `${STUDENTS_DB_URL}?t=${Date.now()}`)
            .then(r => r.json())
            .then(d => Array.isArray(d) ? d : null)
            .catch(err => { console.warn("Students fetch failed:", err); return null; });

        const fetchPendingPromise = fetch(`${PENDING_SCRIPT_URL}?action=getPendingTransactions&t=${Date.now()}`)
            .then(r => r.json())
            .then(d => (d && Array.isArray(d.pendingList)) ? d.pendingList : null)
            .catch(err => { console.warn("Pending fetch failed:", err); return null; });

        const fetchTeachersPromise = fetch(`${MAIN_SCRIPT_URL}?t=${Date.now()}`)
            .then(r => r.json())
            .then(d => Array.isArray(d) ? d : null)
            .catch(err => { console.warn("Teachers fetch failed:", err); return null; });

        const fetchSettingsPromise = fetch(`${MAIN_SCRIPT_URL}?action=getSettings&t=${Date.now()}`)
            .then(r => r.json())
            .catch(() => null);

        const [txs, exp, stds, pend, tchs, settingsRes] = await Promise.all([
            fetchTxsPromise,
            fetchExpensesPromise,
            fetchStudentsPromise,
            fetchPendingPromise,
            fetchTeachersPromise,
            fetchSettingsPromise
        ]);

        if (settingsRes && settingsRes.status === "success") {
            if (typeof settingsRes.defaultPct === "number" && !isNaN(settingsRes.defaultPct)) {
                defaultCenterPct = settingsRes.defaultPct;
                localStorage.setItem(STORAGE_DEFAULT_PCT, String(defaultCenterPct));
                const defInput = document.getElementById("defaultCenterPct");
                if (defInput) defInput.value = defaultCenterPct;
            }
            if (settingsRes.teacherPcts && typeof settingsRes.teacherPcts === "object" && Object.keys(settingsRes.teacherPcts).length > 0) {
                teacherCustomPcts = { ...teacherCustomPcts, ...settingsRes.teacherPcts };
                localStorage.setItem(STORAGE_TEACHER_PCTS, JSON.stringify(teacherCustomPcts));
            }
        }

        if (Array.isArray(txs)) allTransactions = txs;
        if (Array.isArray(exp)) allExpenses = exp;
        if (Array.isArray(stds)) allStudents = stds;
        if (Array.isArray(pend)) allPending = pend;
        if (Array.isArray(tchs)) allTeachers = tchs;

        // تحديث الكاش المحلي لكافة الصفحات للفتح الفوري مستقبلاً فقط عند نجاح الجلب
        try {
            if (Array.isArray(txs)) localStorage.setItem("center_txs_cache", JSON.stringify(txs));
            if (Array.isArray(exp)) localStorage.setItem("center_expenses_records", JSON.stringify(exp));
            if (Array.isArray(stds)) localStorage.setItem("center_students_db_cache", JSON.stringify(stds));
            if (Array.isArray(pend)) localStorage.setItem("center_pending_cache_v1", JSON.stringify(pend));
            if (Array.isArray(tchs) && tchs.length > 0) localStorage.setItem("center_teachers_cache", JSON.stringify(tchs));
        } catch (_) {}

        populateTeachersFilter();
        applyFiltersAndCalculate();

        if (forceRefresh || !hasCached) {
            showToast("تم تحديث كافة البيانات المالية بنجاح!", "success");
        }
    } catch (e) {
        console.error("Dashboard refresh error:", e);
        showToast("حدث خطأ أثناء جلب بعض البيانات، جاري استخدام البيانات المحلية.", "warning");
        applyFiltersAndCalculate();
    } finally {
        showLoading(false);
    }
}

/* ===================================================
   تعبئة قائمة اختيار المدرسين
   =================================================== */
function populateTeachersFilter() {
    const sel = document.getElementById("teacherFilter");
    if (!sel) return;

    const currentVal = sel.value;
    const tMap = new Map();
    const addTeacher = (rawName) => {
        const clean = (rawName || '').toString().trim().replace(/\s+/g, ' ');
        if (!clean) return;
        const norm = normalizeArabic(clean);
        if (!tMap.has(norm)) tMap.set(norm, clean);
    };

    allTeachers.forEach(addTeacher);
    allTransactions.forEach(t => addTeacher(t.teacherName || t['المعلم']));

    const sorted = Array.from(tMap.values()).sort();
    let opts = '<option value="">-- كل المدرسين --</option>';
    sorted.forEach(t => {
        opts += `<option value="${t}">${t}</option>`;
    });
    sel.innerHTML = opts;
    if (currentVal) {
        const normCurrent = normalizeArabic(currentVal);
        const match = sorted.find(t => normalizeArabic(t) === normCurrent);
        if (match) sel.value = match;
    }
}

/* ===================================================
   تطبيق الفلاتر وحساب الأرقام والنسب وجدول المعلمين
   =================================================== */
function applyFiltersAndCalculate() {
    const period = document.getElementById("periodFilter").value;
    const selectedTeacher = (document.getElementById("teacherFilter").value || "").trim();
    const selectedCategory = (document.getElementById("categoryFilter")?.value || "").trim();
    const customMonthVal = document.getElementById("customMonthInput") ? document.getElementById("customMonthInput").value : "";

    const now = new Date();
    const currentYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const todayYMD = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    // حساب الشهر الماضي
    const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastYM = `${lastMonthDate.getFullYear()}-${String(lastMonthDate.getMonth() + 1).padStart(2, '0')}`;

    // 1. تصفية المعاملات (الإيرادات)
    const filteredTxs = allTransactions.filter(tx => {
        const rawDate = tx.date || tx['التاريخ'] || '';
        const txYM = extractYearMonth(rawDate);
        const txYMD = extractYMD(rawDate);
        const tName = (tx.teacherName || tx['المعلم'] || '').trim();
        const txCategory = (tx.category || tx['الفئة'] || tx['المرحلة'] || '').trim();

        // فلتر المدرس (مع مراعاة التطبيع لتجنب فوارق الهمزات)
        if (selectedTeacher && normalizeArabic(tName) !== normalizeArabic(selectedTeacher)) {
            return false;
        }

        // فلتر الفئة الدراسية
        if (selectedCategory && !matchesCategoryFilter(txCategory, selectedCategory)) {
            return false;
        }

        // فلتر الفترة
        if (period === "current_month") {
            return txYM === currentYM;
        } else if (period === "today") {
            return txYMD === todayYMD;
        } else if (period === "last_month") {
            return txYM === lastYM;
        } else if (period === "custom_month") {
            return customMonthVal ? txYM === customMonthVal : true;
        }
        return true; // "all"
    });

    // 2. تصفية المصروفات
    const filteredExpenses = allExpenses.filter(exp => {
        const rawDate = exp.date || exp['التاريخ'] || '';
        const expYM = extractYearMonth(rawDate);
        const expYMD = extractYMD(rawDate);

        if (period === "current_month") {
            return expYM === currentYM;
        } else if (period === "today") {
            return expYMD === todayYMD;
        } else if (period === "last_month") {
            return expYM === lastYM;
        } else if (period === "custom_month") {
            return customMonthVal ? expYM === customMonthVal : true;
        }
        return true;
    });

    // 3. تجميع الإيرادات لكل معلم (باستخدام الاسم المطبّع كمفتاح لمنع تكرار المعلم)
    const teachersSummaryMap = new Map();

    filteredTxs.forEach(tx => {
        const tName = (tx.teacherName || tx['المعلم'] || 'غير محدد').trim().replace(/\s+/g, ' ');
        const tKey = normalizeArabic(tName) || 'غير محدد';
        const amt = parseAmountSafe(tx.amount !== undefined ? tx.amount : tx['المبلغ']);
        const sName = (tx.studentName || tx['اسم الطالب'] || '').trim();

        if (!teachersSummaryMap.has(tKey)) {
            teachersSummaryMap.set(tKey, {
                teacherName: tName,
                totalRevenue: 0,
                studentsCount: 0,
                studentsSet: new Set()
            });
        }

        const tEntry = teachersSummaryMap.get(tKey);
        tEntry.totalRevenue += amt;
        if (sName) tEntry.studentsSet.add(normalizeArabic(sName));
    });

    // إضافة المعلمين النشطين حتى لو تحصيلهم 0 في الفترة
    // عند اختيار فئة دراسية محددة: نضيف فقط المعلمين المسجل لهم طلاب ضمن تلك الفئة
    if (!selectedTeacher) {
        if (!selectedCategory && allTeachers.length > 0) {
            allTeachers.forEach(t => {
                const cleanT = (t || '').toString().trim().replace(/\s+/g, ' ');
                const tKey = normalizeArabic(cleanT);
                if (cleanT && !teachersSummaryMap.has(tKey)) {
                    teachersSummaryMap.set(tKey, {
                        teacherName: cleanT,
                        totalRevenue: 0,
                        studentsCount: 0,
                        studentsSet: new Set()
                    });
                }
            });
        } else if (selectedCategory && allStudents.length > 0) {
            allStudents.forEach(s => {
                const sCat = (s.category || s['الفئة'] || '').trim();
                const tName = (s.teacherName || s.teacher || s['المعلم'] || '').trim().replace(/\s+/g, ' ');
                const tKey = normalizeArabic(tName);
                if (tName && matchesCategoryFilter(sCat, selectedCategory) && !teachersSummaryMap.has(tKey)) {
                    teachersSummaryMap.set(tKey, {
                        teacherName: tName,
                        totalRevenue: 0,
                        studentsCount: 0,
                        studentsSet: new Set()
                    });
                }
            });
        }
    }

    // 4. الحسابات المالية الإجمالية
    let totalRevenue = 0;
    let totalCenterShare = 0;
    let totalTeachersDues = 0;

    const teacherRows = [];

    teachersSummaryMap.forEach(tData => {
        const rev = tData.totalRevenue;
        totalRevenue += rev;

        // نسبة المعلم
        const pct = getTeacherPct(tData.teacherName);

        const centerShare = (rev * pct) / 100;
        const teacherDues = rev - centerShare;

        totalCenterShare += centerShare;
        totalTeachersDues += teacherDues;

        teacherRows.push({
            teacherName: tData.teacherName,
            studentsCount: tData.studentsSet.size,
            revenue: rev,
            pct: pct,
            centerShare: centerShare,
            teacherDues: teacherDues
        });
    });

    // حساب المصروفات
    let totalExpensesAmount = 0;
    filteredExpenses.forEach(exp => {
        totalExpensesAmount += parseAmountSafe(exp.amount !== undefined ? exp.amount : exp['المبلغ']);
    });

    // صافي الربح الفعلي للإدارة (نصيب السنتر - المصروفات)
    const netProfit = totalCenterShare - totalExpensesAmount;

    // 5. تحديث كروت الإحصائيات في الشاشة
    updateStatCards({
        totalRevenue,
        txsCount: filteredTxs.length,
        totalTeachersDues,
        totalCenterShare,
        totalExpensesAmount,
        expensesCount: filteredExpenses.length,
        netProfit,
        teachersCount: teacherRows.length,
        isCategoryFiltered: Boolean(selectedCategory)
    });

    // 6. رسم جدول المعلمين
    currentCalculatedRows = teacherRows;
    currentTotals = {
        totalRevenue,
        totalCenterShare,
        totalTeachersDues
    };

    filterTeachersTable();

    // 7. رسم الرسوم البيانية التفاعلية (Chart.js)
    renderCharts(teacherRows, {
        totalTeachersDues,
        totalCenterShare,
        totalExpensesAmount
    });

    // 8. تحديث الأرقام التشغيلية
    updateOperationalStats(selectedCategory);
}

/* ===================================================
   البحث والتصفية في جدول المعلمين
   =================================================== */
function filterTeachersTable() {
    const input = document.getElementById("teacherSearchInput");
    const query = input ? normalizeArabic(input.value.trim()) : "";

    let filtered = currentCalculatedRows;
    if (query) {
        filtered = currentCalculatedRows.filter(r => normalizeArabic(r.teacherName).includes(query));
    }

    renderTeachersTable(filtered, currentTotals);
}

/* ===================================================
   تصدير كشف حسابات المعلمين إلى ملف CSV / Excel
   =================================================== */
function exportTeachersToCSV() {
    if (!currentCalculatedRows || currentCalculatedRows.length === 0) {
        showToast("لا توجد بيانات متاحة للتصدير حالياً.", "warning");
        return;
    }

    const catSelect = document.getElementById("categoryFilter");
    const selectedCatLabel = (catSelect && catSelect.value && catSelect.selectedIndex >= 0)
        ? catSelect.options[catSelect.selectedIndex].text.trim()
        : "كل الفئات";

    const headers = ["م", "اسم المعلم", "الفئة", "عدد الطلاب", "إجمالي التحصيل (ج.م)", "نسبة المكان (%)", "نصيب السنتر (ج.م)", "صافي مستحق المعلم (ج.م)"];
    const rowsData = currentCalculatedRows.map((r, i) => [
        i + 1,
        `"${r.teacherName.replace(/"/g, '""')}"`,
        `"${selectedCatLabel.replace(/"/g, '""')}"`,
        r.studentsCount,
        r.revenue.toFixed(2),
        r.pct + "%",
        r.centerShare.toFixed(2),
        r.teacherDues.toFixed(2)
    ]);

    rowsData.push([
        "",
        "الإجمالي الكلي",
        "",
        "",
        currentTotals.totalRevenue.toFixed(2),
        "-",
        currentTotals.totalCenterShare.toFixed(2),
        currentTotals.totalTeachersDues.toFixed(2)
    ]);

    const csvContent = "\uFEFF" + [headers.join(",")].concat(rowsData.map(e => e.join(","))).join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const period = document.getElementById("periodFilter").value;
    const categoryVal = (document.getElementById("categoryFilter")?.value || "").replace(/^group:/, '');
    const catSuffix = categoryVal ? `_${categoryVal}` : '';
    link.setAttribute("href", url);
    link.setAttribute("download", `تقرير_أرباح_ومستحقات_المعلمين_${period}${catSuffix}_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast("تم تصدير كشف الحساب بنجاح!", "success");
}

/* ===================================================
   رسم الرسوم البيانية التفاعلية (Charts)
   =================================================== */
function renderCharts(teachersRows, finTotals) {
    if (typeof Chart === 'undefined') return;

    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const textColor = isDark ? '#cbd5e1' : '#334155';
    const gridColor = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.07)';
    const borderDoughnut = isDark ? '#1e293b' : '#ffffff';

    // 1. رسم بياني لأعلى المعلمين تحصيلاً
    const topTeachers = [...teachersRows].filter(t => t.revenue > 0).sort((a, b) => b.revenue - a.revenue).slice(0, 8);
    const ctx1 = document.getElementById('teachersRevenueChart');
    if (ctx1) {
        if (teachersChartInstance) teachersChartInstance.destroy();

        const labels1 = topTeachers.map(t => t.teacherName);
        const data1 = topTeachers.map(t => t.revenue);
        const centerShare1 = topTeachers.map(t => t.centerShare);

        teachersChartInstance = new Chart(ctx1, {
            type: 'bar',
            data: {
                labels: labels1.length ? labels1 : ['لا توجد بيانات'],
                datasets: [
                    {
                        label: 'إجمالي التحصيل',
                        data: data1.length ? data1 : [0],
                        backgroundColor: 'rgba(99, 102, 241, 0.85)',
                        borderRadius: 8
                    },
                    {
                        label: 'نصيب السنتر',
                        data: centerShare1.length ? centerShare1 : [0],
                        backgroundColor: 'rgba(2, 132, 199, 0.85)',
                        borderRadius: 8
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'top', labels: { color: textColor, font: { family: 'Cairo', weight: '700' } } },
                    tooltip: {
                        callbacks: {
                            label: function(c) {
                                return ` ${c.dataset.label}: ${c.raw.toLocaleString('en-US')} ج.م`;
                            }
                        }
                    }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        grid: { color: gridColor },
                        ticks: { color: textColor, font: { family: 'Cairo' } }
                    },
                    x: {
                        grid: { display: false },
                        ticks: { color: textColor, font: { family: 'Cairo', weight: '600' } }
                    }
                }
            }
        });
    }

    // 2. رسم بياني دائري لتوزيع المبالغ المالية
    const ctx2 = document.getElementById('financialDistributionChart');
    if (ctx2) {
        if (financialChartInstance) financialChartInstance.destroy();

        const dataPie = [
            finTotals.totalTeachersDues || 0,
            finTotals.totalCenterShare || 0,
            finTotals.totalExpensesAmount || 0
        ];

        financialChartInstance = new Chart(ctx2, {
            type: 'doughnut',
            data: {
                labels: ['مستحقات المعلمين', 'نصيب السنتر', 'المصروفات والمخرجات'],
                datasets: [{
                    data: dataPie,
                    backgroundColor: [
                        '#10b981', // أخضر للمستحقات
                        '#6366f1', // بنفسجي لنصيب السنتر
                        '#ef4444'  // أحمر للمصروفات
                    ],
                    borderColor: borderDoughnut,
                    borderWidth: 3,
                    hoverOffset: 6
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'bottom', labels: { color: textColor, font: { family: 'Cairo', weight: '700' } } },
                    tooltip: {
                        callbacks: {
                            label: function(c) {
                                const val = c.raw || 0;
                                return ` ${c.label}: ${val.toLocaleString('en-US')} ج.م`;
                            }
                        }
                    }
                },
                cutout: '62%'
            }
        });
    }

    // 3. رسم بياني لمقارنة أداء السنتر الشهري (آخر 6 أشهر)
    renderMonthlyTrendChart(textColor, gridColor);
}

function renderMonthlyTrendChart(textColor, gridColor) {
    const ctx3 = document.getElementById('monthlyTrendChart');
    if (!ctx3) return;
    if (monthlyTrendChartInstance) monthlyTrendChartInstance.destroy();

    const monthsList = [];
    const monthNamesAr = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        monthsList.push({ ym, label: `${monthNamesAr[d.getMonth()]} ${d.getFullYear()}` });
    }

    const revByMonth = {};
    const centerByMonth = {};
    const expByMonth = {};
    monthsList.forEach(m => { revByMonth[m.ym] = 0; centerByMonth[m.ym] = 0; expByMonth[m.ym] = 0; });

    const selectedTeacher = (document.getElementById("teacherFilter")?.value || "").trim();
    const selectedCategory = (document.getElementById("categoryFilter")?.value || "").trim();

    allTransactions.forEach(tx => {
        const ym = extractYearMonth(tx.date || tx['التاريخ'] || '');
        if (!revByMonth.hasOwnProperty(ym)) return;
        const tName = (tx.teacherName || tx['المعلم'] || '').trim();
        const txCat = (tx.category || tx['الفئة'] || tx['المرحلة'] || '').trim();
        if (selectedTeacher && normalizeArabic(tName) !== normalizeArabic(selectedTeacher)) return;
        if (selectedCategory && !matchesCategoryFilter(txCat, selectedCategory)) return;

        const amt = parseAmountSafe(tx.amount !== undefined ? tx.amount : tx['المبلغ']);
        const pct = getTeacherPct(tName);
        revByMonth[ym] += amt;
        centerByMonth[ym] += (amt * pct) / 100;
    });

    allExpenses.forEach(exp => {
        const ym = extractYearMonth(exp.date || exp['التاريخ'] || '');
        if (!expByMonth.hasOwnProperty(ym)) return;
        expByMonth[ym] += parseAmountSafe(exp.amount !== undefined ? exp.amount : exp['المبلغ']);
    });

    const labels = monthsList.map(m => m.label);
    const revData = monthsList.map(m => Math.round(revByMonth[m.ym]));
    const expData = monthsList.map(m => Math.round(expByMonth[m.ym]));
    const profitData = monthsList.map(m => Math.round(centerByMonth[m.ym] - expByMonth[m.ym]));

    monthlyTrendChartInstance = new Chart(ctx3, {
        type: 'line',
        data: {
            labels,
            datasets: [
                {
                    label: 'إجمالي التحصيل',
                    data: revData,
                    borderColor: '#6366f1',
                    backgroundColor: 'rgba(99, 102, 241, 0.1)',
                    tension: 0.35,
                    fill: true,
                    borderWidth: 2.5
                },
                {
                    label: 'المصروفات',
                    data: expData,
                    borderColor: '#ef4444',
                    backgroundColor: 'rgba(239, 68, 68, 0.06)',
                    tension: 0.35,
                    fill: false,
                    borderWidth: 2.5
                },
                {
                    label: 'صافي ربح السنتر',
                    data: profitData,
                    borderColor: '#10b981',
                    backgroundColor: 'rgba(16, 185, 129, 0.12)',
                    tension: 0.35,
                    fill: true,
                    borderWidth: 3
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'top', labels: { color: textColor, font: { family: 'Cairo', weight: '700' } } },
                tooltip: {
                    callbacks: {
                        label: (c) => ` ${c.dataset.label}: ${c.raw.toLocaleString('en-US')} ج.م`
                    }
                }
            },
            scales: {
                y: { grid: { color: gridColor }, ticks: { color: textColor, font: { family: 'Cairo' } } },
                x: { grid: { display: false }, ticks: { color: textColor, font: { family: 'Cairo', weight: '600' } } }
            }
        }
    });
}

/* ===================================================
   تحديث أرقام الكروت في الواجهة
   =================================================== */
function updateStatCards(data) {
    const elRev = document.getElementById("statTotalRevenue");
    const elTxsCount = document.getElementById("statTxsCountSub");
    const elTeachersDues = document.getElementById("statTotalTeachersDues");
    const elCenterShare = document.getElementById("statTotalCenterShare");
    const elExpenses = document.getElementById("statTotalExpenses");
    const elExpensesCount = document.getElementById("statExpensesCountSub");
    const elNetProfit = document.getElementById("statNetProfit");
    const elTeachersBadge = document.getElementById("teachersCountBadge");

    if (elRev) elRev.textContent = data.totalRevenue.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    if (elTxsCount) elTxsCount.textContent = `عدد المعاملات: ${data.txsCount} عملية تحصيل`;

    if (elTeachersDues) elTeachersDues.textContent = data.totalTeachersDues.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    if (elCenterShare) elCenterShare.textContent = data.totalCenterShare.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    if (elExpenses) elExpenses.textContent = data.totalExpensesAmount.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    if (elExpensesCount) {
        elExpensesCount.textContent = data.isCategoryFiltered
            ? `عدد قيود المصروفات: ${data.expensesCount} (عامة على السنتر)`
            : `عدد قيود المصروفات: ${data.expensesCount}`;
    }

    if (elNetProfit) {
        elNetProfit.textContent = data.netProfit.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
        if (data.netProfit < 0) {
            elNetProfit.style.color = "#ef4444";
        } else {
            elNetProfit.style.color = "#d97706";
        }
    }

    if (elTeachersBadge) {
        elTeachersBadge.textContent = `${data.teachersCount} معلمين مسجلين`;
    }
}

/* ===================================================
   رسم جدول المعلمين والنسب
   =================================================== */
function renderTeachersTable(rows, totals) {
    const tbody = document.getElementById("teachersCalcTableBody");
    const tfoot = document.getElementById("teachersCalcTableFoot");
    if (!tbody) return;

    if (rows.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="9" style="padding: 30px; color: var(--text-muted);">
                    <i class="fa-solid fa-folder-open" style="font-size: 28px; opacity: 0.5; margin-bottom: 8px; display: block;"></i>
                    لا توجد بيانات أو معاملات مسجلة في الفترة الزمنية المختارة.
                </td>
            </tr>
        `;
        if (tfoot) tfoot.innerHTML = "";
        return;
    }

    // ترتيب المعلمين حسب الأعلى تحصيلاً
    rows.sort((a, b) => b.revenue - a.revenue);

    let html = "";
    rows.forEach((r, idx) => {
        const isCustomPct = (teacherCustomPcts[r.teacherName] !== undefined);
        const statusBadge = r.revenue > 0
            ? `<span style="background: rgba(16, 185, 129, 0.12); color: #059669; padding: 4px 8px; border-radius: 6px; font-size: 11.5px; font-weight: 700;">نشط بالتحصيل</span>`
            : `<span style="background: rgba(148, 163, 184, 0.15); color: var(--text-muted); padding: 4px 8px; border-radius: 6px; font-size: 11.5px;">بدون تحصيل</span>`;

        html += `
            <tr>
                <td style="color: var(--text-muted); font-size: 13px;">${idx + 1}</td>
                <td style="text-align: right; font-weight: 800;">
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <span style="width: 32px; height: 32px; border-radius: 10px; background: rgba(99, 102, 241, 0.12); color: #6366f1; display: inline-flex; align-items: center; justify-content: center; font-size: 14px;">
                            <i class="fa-solid fa-chalkboard-user"></i>
                        </span>
                        <span style="font-size: 14.5px;">${r.teacherName}</span>
                    </div>
                </td>
                <td>
                    <span style="background: rgba(99, 102, 241, 0.08); color: var(--text-main); padding: 5px 12px; border-radius: 10px; font-weight: 800; font-size: 13px; display: inline-block;">
                        ${r.studentsCount} طالب
                    </span>
                </td>
                <td style="font-weight: 900; font-size: 14.5px; color: var(--text-main);">
                    ${r.revenue.toLocaleString('en-US')} <small style="font-size: 11px; color: var(--text-muted);">ج.م</small>
                </td>
                <td>
                    <div style="display: inline-flex; align-items: center; gap: 6px; background: var(--bg-main); padding: 3px 8px; border-radius: 12px; border: 1.5px solid var(--border-color);">
                        <input type="number" 
                               class="teacher-pct-badge-input" 
                               min="0" max="100" step="0.5" 
                               value="${r.pct}" 
                               title="تغيير نسبة خصم المكان لهذا المدرس"
                               onchange="onTeacherPctChange('${escapeHtml(r.teacherName)}', this.value)">
                        <span style="font-weight: 900; color: #6366f1; font-size: 14px;">%</span>
                    </div>
                </td>
                <td style="color: #0284c7; font-weight: 900; font-size: 14.5px;">
                    ${r.centerShare.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 })} <small style="font-size: 11px; color: var(--text-muted);">ج.م</small>
                </td>
                <td style="color: #059669; font-weight: 900; font-size: 14.5px;">
                    ${r.teacherDues.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 })} <small style="font-size: 11px; color: var(--text-muted);">ج.م</small>
                </td>
                <td>${statusBadge}</td>
                <td>
                    <button type="button" class="btn-modern btn-modern-ghost" style="padding: 5px 10px; min-height: 32px; font-size: 12px;" onclick="printTeacherStatement('${escapeHtml(r.teacherName)}')" title="طباعة كشف حساب / مخالصة للمعلم">
                        <i class="fa-solid fa-print" style="color: #6366f1;"></i>
                        <span>مخالصة</span>
                    </button>
                </td>
            </tr>
        `;
    });

    tbody.innerHTML = html;

    // صف الإجماليات
    if (tfoot) {
        tfoot.innerHTML = `
            <tr style="background: rgba(99, 102, 241, 0.08); font-size: 14px;">
                <td colspan="3" style="text-align: right; padding: 14px; font-weight: 900; color: var(--text-main);">
                    <i class="fa-solid fa-calculator" style="margin-left: 6px; color: #6366f1;"></i>
                    إجمالي كافة المعلمين (${rows.length}):
                </td>
                <td style="color: #6366f1; font-weight: 900; font-size: 15px;">
                    ${totals.totalRevenue.toLocaleString('en-US')} ج.م
                </td>
                <td>-</td>
                <td style="color: #4f46e5; font-weight: 900; font-size: 15px;">
                    ${totals.totalCenterShare.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 })} ج.م
                </td>
                <td style="color: #059669; font-weight: 900; font-size: 15px;">
                    ${totals.totalTeachersDues.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 })} ج.م
                </td>
                <td colspan="2">-</td>
            </tr>
        `;
    }
}

/* ===================================================
   طباعة كشف حساب / مخالصة رسمية لمعلم
   =================================================== */
function printTeacherStatement(teacherName) {
    const row = currentCalculatedRows.find(r => r.teacherName === teacherName);
    if (!row) return;

    const periodSel = document.getElementById("periodFilter");
    const periodLabel = periodSel ? periodSel.options[periodSel.selectedIndex].text : "الفترة المختارة";
    const catSel = document.getElementById("categoryFilter");
    const catLabel = (catSel && catSel.value) ? catSel.options[catSel.selectedIndex].text : "كل الفئات";
    const printDate = new Date().toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" });

    const statementHtml = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<title>كشف حساب - أ/ ${row.teacherName}</title>
<style>
  body { font-family: 'IBM Plex Sans Arabic', 'Cairo', 'Segoe UI', Tahoma, sans-serif; padding: 30px; color: #0f172a; background: #fff; margin: 0; }
  .box { border: 2px solid #cbd5e1; border-radius: 12px; padding: 28px; max-width: 660px; margin: auto; }
  .head { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #e2e8f0; padding-bottom: 14px; margin-bottom: 20px; }
  .head h1 { margin: 0; font-size: 22px; color: #102A56; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; background: #f8fafc; padding: 14px; border-radius: 10px; margin-bottom: 20px; font-size: 14px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 24px; }
  th, td { border: 1px solid #cbd5e1; padding: 12px; text-align: center; font-size: 14.5px; }
  th { background: #f1f5f9; font-weight: 800; }
  .net { background: #ecfdf5; color: #059669; font-weight: 900; font-size: 17px; }
  .sigs { display: flex; justify-content: space-between; margin-top: 40px; font-weight: 700; font-size: 14px; }
  @media print { body { padding: 12px; } }
</style>
</head>
<body>
  <div class="box">
    <div class="head">
      <div>
        <h1>سنتر النجاح التعليمي</h1>
        <div style="color:#64748b;font-size:13px;font-weight:700;">كشف حساب ومخالصة مالية للمعلم</div>
      </div>
      <div style="font-size:12.5px;color:#475569;">تاريخ الطباعة: ${printDate}</div>
    </div>
    <div class="meta">
      <div><strong>اسم المعلم:</strong> أ/ ${row.teacherName}</div>
      <div><strong>الفترة:</strong> ${periodLabel}</div>
      <div><strong>الفئة الدراسية:</strong> ${catLabel}</div>
      <div><strong>عدد الطلاب المسددين:</strong> ${row.studentsCount} طالب</div>
    </div>
    <table>
      <thead>
        <tr>
          <th>إجمالي التحصيل</th>
          <th>نسبة المكان (%)</th>
          <th>نصيب السنتر</th>
          <th>صافي مستحق المعلم</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td><strong>${row.revenue.toLocaleString('en-US')} ج.م</strong></td>
          <td>${row.pct}%</td>
          <td>${row.centerShare.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 })} ج.م</td>
          <td class="net">${row.teacherDues.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 })} ج.م</td>
        </tr>
      </tbody>
    </table>
    <div class="sigs">
      <div>توقيع الإدارة: ..............................</div>
      <div>توقيع المعلم بالاستلام: ..............................</div>
    </div>
  </div>
</body>
</html>`;

    const oldFrame = document.getElementById("statementPrintFrame");
    if (oldFrame) oldFrame.remove();

    const frame = document.createElement("iframe");
    frame.id = "statementPrintFrame";
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;";
    document.body.appendChild(frame);

    const doc = frame.contentWindow ? frame.contentWindow.document : frame.contentDocument;
    doc.open();
    doc.write(statementHtml);
    doc.close();

    setTimeout(() => {
        try {
            frame.contentWindow.focus();
            frame.contentWindow.print();
        } catch (_) {
            showToast("تعذر فتح نافذة الطباعة في هذا المتصفح.", "warning");
        }
    }, 180);
}

/* ===================================================
   تحديث الأرقام التشغيلية العامة
   =================================================== */
function updateOperationalStats(selectedCategory = "") {
    const elStd = document.getElementById("opTotalStudents");
    const elPend = document.getElementById("opPendingCount");
    const elExp = document.getElementById("opExpensesCount");

    if (elStd) {
        let studentsList = allStudents;
        if (selectedCategory) {
            studentsList = allStudents.filter(s => matchesCategoryFilter(s.category || s['الفئة'] || '', selectedCategory));
        }
        elStd.textContent = studentsList.length ? studentsList.length.toLocaleString('en-US') : "0";
    }
    if (elPend) elPend.textContent = allPending.length ? allPending.length.toLocaleString('en-US') : "0";
    if (elExp) elExp.textContent = allExpenses.length ? allExpenses.length.toLocaleString('en-US') : "0";
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/'/g, "\\'");
}

/* ===================================================
   بدء تشغيل الصفحة عند التحميل
   =================================================== */
document.addEventListener("DOMContentLoaded", () => {
    initTheme();
    loadSavedPercentages();

    // القراءة من الكاش المحلي أولاً للظهور الفوري
    const cachedTxs = localStorage.getItem("center_txs_cache");
    if (cachedTxs) {
        try {
            allTransactions = JSON.parse(cachedTxs);
            applyFiltersAndCalculate();
        } catch (_) {}
    }

    // ثم جلب أحدث البيانات الحية من السيرفر
    refreshDashboardData();
});
