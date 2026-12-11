/**
 * ==============================================================================
 * daily-reports.js — التقارير اليومية للمدفوعات والتحصيل
 * نظام إدارة السنتر
 * ==============================================================================
 */

const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbxazZen_peC1JAwtTJ-eScQmuCWpsPYvqeubzj0ZL1NdBVOxV4hJjixFYQ_LkU_rSvs/exec";
const STUDENTS_DB_URL = "https://script.google.com/macros/s/AKfycbx35GjixD83S6R69c2mnA9KvgG93I0PX-yrIDdokwLRzaTTkd9fRR3fwuyHRWLUJDK5/exec";
const STORAGE_KEY = "center_txs_cache";
const STUDENTS_CACHE_KEY = "center_students_db_cache";

const GRADES_DATA = {
    "ابتدائي":        ["تأسيس", "الثالث", "الرابع", "الخامس", "السادس"],
    "ابتدائي لغات":   ["تأسيس", "الثالث", "الرابع", "الخامس", "السادس"],
    "اعدادي":         ["الأول", "الثاني", "الثالث"],
    "اعدادي لغات":    ["الأول", "الثاني", "الثالث"],
    "ثانوي":          ["الأول", "الثاني", "الثالث"],
    "ثانوي لغات":     ["الأول", "الثاني", "الثالث"]
};

// المتغيرات العامة
let allTransactions = [];
let filteredTransactions = [];
let allStudentsRoster = [];
let currentUnpaidList = [];
let currentSelectedDate = "";
let currentSelectedMonth = "";
let currentDashboardTab = "daily"; // 'daily' | 'monthly' | 'unpaid'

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
}

/* ===================================================
   توحيد وتطبيع الأسماء العربية
   =================================================== */
function normalizeArabicName(name) {
    if (!name || typeof name !== 'string') return '';
    return name
        .trim()
        .toLowerCase()
        .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // التشكيل والتطويل
        .replace(/\bعبد\s+([\u0621-\u064A])/g, 'عبد$1')
        .replace(/\b(أبو|ابو|أبي|ابي|أبا|ابا)\s+([\u0621-\u064A])/g, '$1$2')
        .replace(/\bابن\s+/g, 'بن ')
        .replace(/[إأآٱ]/g, 'ا')
        .replace(/[ىي]/g, 'ى')
        .replace(/ة\b/g, 'ه')
        .replace(/\s+/g, ' ')
        .trim();
}

function displayNormalizedName(name) {
    if (!name || typeof name !== 'string') return '';
    let n = name.trim().replace(/\s+/g, ' ');
    n = n.replace(/عبد\s+/g, 'عبد');
    n = n.replace(/ابو\s+/g, 'أبو');
    return n;
}

/* ===================================================
   تطبيع التواريخ والأوقات
   =================================================== */
function normalizeToYMD(dateStr) {
    if (!dateStr) return '';
    const cleanStr = String(dateStr)
        .replace(/[\u200E\u200F\u202A-\u202E\u061C]/g, '')
        .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 1632))
        .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 1776))
        .replace(/\([^\)]*\)/g, '')
        .trim();

    // أولوية لصيغ YYYY-MM-DD و DD/MM/YYYY قبل new Date() لتفادي قلب اليوم والشهر
    const mIso = cleanStr.match(/(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
    if (mIso) return `${mIso[1]}-${mIso[2].padStart(2, '0')}-${mIso[3].padStart(2, '0')}`;

    const mSlash = cleanStr.match(/(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})/);
    if (mSlash) {
        let dNum = parseInt(mSlash[1], 10);
        let mNum = parseInt(mSlash[2], 10);
        if (mNum > 12 && dNum <= 12) {
            const tmp = dNum; dNum = mNum; mNum = tmp;
        }
        return `${mSlash[3]}-${String(mNum).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
    }

    const d = new Date(cleanStr);
    if (!isNaN(d.getTime())) {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }
    return '';
}

function formatDisplayTime(dateStr) {
    if (!dateStr) return '--:--';
    try {
        const cleanStr = String(dateStr).replace(/\([^\)]*\)/g, '').trim();
        const d = new Date(cleanStr);
        if (!isNaN(d.getTime())) {
            let hours = d.getHours();
            const minutes = String(d.getMinutes()).padStart(2, '0');
            const ampm = hours >= 12 ? 'م' : 'ص';
            hours = hours % 12;
            hours = hours ? hours : 12;
            return `${hours}:${minutes} ${ampm}`;
        }
    } catch (_) {}
    return '--:--';
}

function normalizeGradeKey(g) {
    if (!g) return '';
    let s = normalizeArabicName(String(g).replace(/^(الصف|صف)\s+/g, ''))
        .replace(/\b(الابتدائى|الاعدادي|الاعداى|الثانوى|لغات)\b/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^ال/, '');
    s = s.replace(/^(اولى|اولي)$/, 'اول')
         .replace(/^(ثانىه|تانىه|ثانى|تانى)$/, 'ثانى')
         .replace(/^(ثالثه|تالته|ثالث|تالت)$/, 'ثالث')
         .replace(/^(رابعه)$/, 'رابع')
         .replace(/^(خامسه)$/, 'خامس')
         .replace(/^(سادسه)$/, 'سادس');
    return s;
}

function extractYearMonth(rawDate) {
    const ymd = normalizeToYMD(rawDate);
    if (ymd && ymd.length >= 7) return ymd.slice(0, 7);
    const str = String(rawDate || '');
    const m1 = str.match(/(\d{4})[-\/](\d{1,2})/);
    if (m1) return `${m1[1]}-${String(m1[2]).padStart(2, '0')}`;
    return '';
}

function formatArabicMonth(ym) {
    if (!ym) return '';
    const months = {
        "01": "يناير", "02": "فبراير", "03": "مارس", "04": "أبريل",
        "05": "مايو", "06": "يونيو", "07": "يوليو", "08": "أغسطس",
        "09": "سبتمبر", "10": "أكتوبر", "11": "نوفمبر", "12": "ديسمبر"
    };
    const parts = ym.split('-');
    if (parts.length === 2 && months[parts[1]]) {
        return `${months[parts[1]]} ${parts[0]}`;
    }
    return ym;
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatFullArabicDate(ymd) {
    if (!ymd) return '';
    try {
        const parts = ymd.split('-');
        if (parts.length === 3) {
            const d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
            const days = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
            const months = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
            return `${days[d.getDay()]}، ${parseInt(parts[2], 10)} ${months[d.getMonth()]} ${parts[0]}`;
        }
    } catch (_) {}
    return ymd;
}

/* ===================================================
   تحميل المعاملات من الكاش والخادم
   =================================================== */
async function loadTransactionsData(forceRefresh = false) {
    // 1. القراءة الفورية من الكاش أولاً للسرعة القصوى بدون شاشة تحميل حاجبة
    let hasCached = false;
    const cached = localStorage.getItem(STORAGE_KEY);
    if (cached && !forceRefresh) {
        try {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0) {
                processRawTransactions(parsed);
                populateTeachersDropdown();
                renderReport();
                updateUnpaidBadgeAndView();
                hasCached = true;
            }
        } catch (_) {}
    }

    if (!hasCached) {
        showLoading(true);
    }

    // 2. الجلب الحي من Google Sheet
    try {
        const url = `${SCRIPT_URL}?action=getTransactions&t=${Date.now()}`;
        const res = await fetch(url, { redirect: 'follow' });
        const data = await res.json();

        let list = [];
        if (Array.isArray(data)) {
            list = data;
        } else if (data && Array.isArray(data.transactions)) {
            list = data.transactions;
        }

        if (list.length > 0) {
            processRawTransactions(list);
            localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
            populateTeachersDropdown();
            renderReport();
            updateUnpaidBadgeAndView();
        } else if (!cached) {
            allTransactions = [];
            renderReport();
            updateUnpaidBadgeAndView();
        }
    } catch (err) {
        console.warn("Could not fetch fresh transactions:", err);
        if (!cached || allTransactions.length === 0) {
            showToast("تعذر الاتصال بالخادم، يرجى التحقق من اتصال الإنترنت.", "warning");
        }
    }

    showLoading(false);
}

async function loadStudentsRosterData(forceRefresh = false) {
    const cached = localStorage.getItem(STUDENTS_CACHE_KEY);
    if (cached && !forceRefresh) {
        try {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0) {
                processRawStudentsRoster(parsed);
                populateTeachersDropdown();
                updateUnpaidBadgeAndView();
            }
        } catch (_) {}
    }

    try {
        const fetchUrl = STUDENTS_DB_URL.includes('?') ? `${STUDENTS_DB_URL}&t=${Date.now()}` : `${STUDENTS_DB_URL}?t=${Date.now()}`;
        const res = await fetch(fetchUrl, { redirect: 'follow' });
        const data = await res.json();
        if (Array.isArray(data)) {
            processRawStudentsRoster(data);
            localStorage.setItem(STUDENTS_CACHE_KEY, JSON.stringify(allStudentsRoster));
            populateTeachersDropdown();
            updateUnpaidBadgeAndView();
        }
    } catch (err) {
        console.warn("Could not fetch students roster:", err);
    }
}

function processRawStudentsRoster(rawList) {
    const seen = new Set();
    const cleaned = [];
    rawList.forEach((item, idx) => {
        const sName = (item.studentName || item.name || '').toString().trim();
        const tName = (item.teacherName || item.teacher || '').toString().trim();
        const cat = (item.category || '').toString().trim();
        const grd = (item.grade || '').toString().trim();
        if (!sName || !tName) return;

        const key = `${normalizeArabicName(sName)}|||${normalizeArabicName(tName)}|||${normalizeArabicName(cat)}|||${normalizeGradeKey(grd)}`;
        if (seen.has(key)) return;
        seen.add(key);

        cleaned.push({
            id: item.id || idx + 1,
            studentName: sName,
            normStudentName: normalizeArabicName(sName),
            teacherName: tName,
            normTeacherName: normalizeArabicName(tName),
            category: cat,
            normCategory: normalizeArabicName(cat),
            grade: grd,
            normGrade: normalizeGradeKey(grd)
        });
    });
    allStudentsRoster = cleaned;
}

function processRawTransactions(rawList) {
    allTransactions = rawList.map((t, idx) => {
        const sName = (t.studentName || t['اسم الطالب'] || '').toString().trim();
        const tName = (t.teacherName || t['المعلم'] || '').toString().trim();
        const cat = (t.category || t['الفئة'] || '').toString().trim();
        const grd = (t.grade || t['الصف'] || '').toString().trim();
        const amt = parseFloat(t.amount || t['المبلغ'] || '0') || 0;
        const dRaw = (t.date || t['التاريخ'] || '').toString().trim();
        const fLink = (t.fileLink || t['رابط الإيصال'] || '').toString().trim();
        const ymd = normalizeToYMD(dRaw);

        return {
            id: idx + 1,
            studentName: sName,
            normStudentName: normalizeArabicName(sName),
            teacherName: tName,
            normTeacherName: normalizeArabicName(tName),
            category: cat,
            normCategory: normalizeArabicName(cat),
            grade: grd,
            normGrade: normalizeGradeKey(grd),
            amount: amt,
            rawDate: dRaw,
            dateYMD: ymd,
            monthYM: (ymd && ymd.length >= 7) ? ymd.slice(0, 7) : extractYearMonth(dRaw),
            timeStr: formatDisplayTime(dRaw),
            fileLink: fLink
        };
    });
}

/* ===================================================
   إدارة التاريخ والتصفية
   =================================================== */
function initDatePicker() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    currentSelectedDate = `${y}-${m}-${d}`;
    currentSelectedMonth = `${y}-${m}`;

    const input = document.getElementById("reportDateInput");
    if (input) input.value = currentSelectedDate;

    const monthInput = document.getElementById("reportMonthInput");
    if (monthInput) monthInput.value = currentSelectedMonth;

    const unpaidMonthInput = document.getElementById("unpaidMonthInput");
    if (unpaidMonthInput && !unpaidMonthInput.value) unpaidMonthInput.value = currentSelectedMonth;

    updateQuickButtonsState(0);
    updateQuickMonthButtonsState(0);
}

function switchDashboardTab(tab) {
    currentDashboardTab = tab;

    const tabDaily = document.getElementById("tabBtnDaily");
    const tabMonthly = document.getElementById("tabBtnMonthly");
    const tabUnpaid = document.getElementById("tabBtnUnpaid");
    if (tabDaily) tabDaily.classList.toggle("active", tab === "daily");
    if (tabMonthly) tabMonthly.classList.toggle("active", tab === "monthly");
    if (tabUnpaid) tabUnpaid.classList.toggle("active", tab === "unpaid");

    const paymentsSec = document.getElementById("paymentsDashboardSection");
    const unpaidSec = document.getElementById("unpaidDashboardSection");
    const dailyCtrl = document.getElementById("dailyDateControls");
    const monthlyCtrl = document.getElementById("monthlyDateControls");

    if (tab === "unpaid") {
        if (paymentsSec) paymentsSec.style.display = "none";
        if (unpaidSec) unpaidSec.style.display = "block";
        renderUnpaidDashboard();
    } else {
        if (paymentsSec) paymentsSec.style.display = "block";
        if (unpaidSec) unpaidSec.style.display = "none";
        if (dailyCtrl) dailyCtrl.style.display = (tab === "daily") ? "flex" : "none";
        if (monthlyCtrl) monthlyCtrl.style.display = (tab === "monthly") ? "flex" : "none";

        const kpiLabel = document.getElementById("kpiTotalRevenueLabel");
        if (kpiLabel) kpiLabel.textContent = (tab === "monthly") ? "إجمالي التحصيل الشهري" : "إجمالي التحصيل اليومي";

        const timeHeader = document.getElementById("timeColHeader");
        if (timeHeader) timeHeader.textContent = (tab === "monthly") ? "التاريخ والوقت" : "وقت الدفع";

        const emptyTitle = document.getElementById("emptyReportTitle");
        if (emptyTitle) emptyTitle.textContent = (tab === "monthly") ? "لا توجد عمليات دفع مسجلة في هذا الشهر" : "لا توجد عمليات دفع مسجلة في هذا التاريخ";

        renderReport();
    }
}

function onMonthChange(newVal) {
    if (!newVal) return;
    currentSelectedMonth = newVal;
    updateQuickMonthButtonsState(null);
    renderReport();
}

function selectQuickMonth(monthOffset) {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() + monthOffset);
    currentSelectedMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const monthInput = document.getElementById("reportMonthInput");
    if (monthInput) monthInput.value = currentSelectedMonth;
    updateQuickMonthButtonsState(monthOffset);
    renderReport();
}

function updateQuickMonthButtonsState(offset) {
    const btnThis = document.getElementById("btnThisMonth");
    const btnLast = document.getElementById("btnLastMonth");
    if (btnThis) btnThis.classList.toggle("active", offset === 0);
    if (btnLast) btnLast.classList.toggle("active", offset === -1);
}

function onDateChange(newVal) {
    if (!newVal) return;
    currentSelectedDate = newVal;
    checkAndHighlightQuickButton();
    renderReport();
}

function shiftDay(offset) {
    if (!currentSelectedDate) return;
    const parts = currentSelectedDate.split('-');
    const cur = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
    cur.setDate(cur.getDate() + offset);

    const y = cur.getFullYear();
    const m = String(cur.getMonth() + 1).padStart(2, '0');
    const d = String(cur.getDate()).padStart(2, '0');
    currentSelectedDate = `${y}-${m}-${d}`;

    const input = document.getElementById("reportDateInput");
    if (input) input.value = currentSelectedDate;

    checkAndHighlightQuickButton();
    renderReport();
}

function selectQuickDate(dayOffset) {
    const cur = new Date();
    cur.setDate(cur.getDate() + dayOffset);

    const y = cur.getFullYear();
    const m = String(cur.getMonth() + 1).padStart(2, '0');
    const d = String(cur.getDate()).padStart(2, '0');
    currentSelectedDate = `${y}-${m}-${d}`;

    const input = document.getElementById("reportDateInput");
    if (input) input.value = currentSelectedDate;

    updateQuickButtonsState(dayOffset);
    renderReport();
}

function updateQuickButtonsState(offset) {
    const btnToday = document.getElementById("btnToday");
    const btnYest = document.getElementById("btnYesterday");
    const btnTwo = document.getElementById("btnTwoDaysAgo");

    if (btnToday) btnToday.classList.toggle("active", offset === 0);
    if (btnYest) btnYest.classList.toggle("active", offset === -1);
    if (btnTwo) btnTwo.classList.toggle("active", offset === -2);
}

function checkAndHighlightQuickButton() {
    const now = new Date();
    const todayYMD = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    
    const yest = new Date();
    yest.setDate(yest.getDate() - 1);
    const yestYMD = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(yest.getDate()).padStart(2, '0')}`;

    const two = new Date();
    two.setDate(two.getDate() - 2);
    const twoYMD = `${two.getFullYear()}-${String(two.getMonth() + 1).padStart(2, '0')}-${String(two.getDate()).padStart(2, '0')}`;

    let offset = null;
    if (currentSelectedDate === todayYMD) offset = 0;
    else if (currentSelectedDate === yestYMD) offset = -1;
    else if (currentSelectedDate === twoYMD) offset = -2;

    updateQuickButtonsState(offset);
}

function populateTeachersDropdown() {
    const teachersSet = new Set();
    allTransactions.forEach(t => { if (t.teacherName) teachersSet.add(t.teacherName); });
    allStudentsRoster.forEach(s => { if (s.teacherName) teachersSet.add(s.teacherName); });
    const sortedTeachers = Array.from(teachersSet).sort((a, b) => a.localeCompare(b, 'ar'));

    ["teacherFilterSelect", "unpaidTeacherFilter"].forEach(selId => {
        const select = document.getElementById(selId);
        if (!select) return;
        const currentVal = select.value;
        let html = '<option value="">-- جميع المعلمين --</option>';
        sortedTeachers.forEach(t => {
            html += `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`;
        });
        select.innerHTML = html;
        if (currentVal && teachersSet.has(currentVal)) {
            select.value = currentVal;
        }
    });
}

function debounce(fn, wait = 200) {
    let timeout;
    return function (...args) {
        clearTimeout(timeout);
        timeout = setTimeout(() => fn.apply(this, args), wait);
    };
}

const applyFilters = debounce(function() {
    renderReport();
}, 180);

function resetFilters() {
    const tSel = document.getElementById("teacherFilterSelect");
    const cSel = document.getElementById("categoryFilterSelect");
    const sInput = document.getElementById("searchInput");

    if (tSel) tSel.value = "";
    if (cSel) cSel.value = "";
    if (sInput) sInput.value = "";

    renderReport();
}

function refreshDailyData() {
    loadTransactionsData(true);
}

function refreshAllDashboardData() {
    Promise.all([loadTransactionsData(true), loadStudentsRosterData(true)]);
}

/* ===================================================
   توليد ورسم التقرير (يومي / شهري)
   =================================================== */
function renderReport() {
    if (currentDashboardTab === "monthly" && !currentSelectedMonth) return;
    if (currentDashboardTab === "daily" && !currentSelectedDate) return;

    const teacherFilter = document.getElementById("teacherFilterSelect") ? document.getElementById("teacherFilterSelect").value.trim() : "";
    const categoryFilter = document.getElementById("categoryFilterSelect") ? document.getElementById("categoryFilterSelect").value.trim() : "";
    const searchRaw = document.getElementById("searchInput") ? document.getElementById("searchInput").value.trim() : "";
    const normSearch = normalizeArabicName(searchRaw);

    // تصفية المعاملات حسب اليوم أو الشهر المختار والفلاتر
    filteredTransactions = allTransactions.filter(t => {
        if (currentDashboardTab === "monthly") {
            if (t.monthYM !== currentSelectedMonth) return false;
        } else {
            if (t.dateYMD !== currentSelectedDate) return false;
        }

        // فلتر المعلم
        if (teacherFilter && normalizeArabicName(t.teacherName) !== normalizeArabicName(teacherFilter)) return false;

        // فلتر الفئة / المرحلة
        if (categoryFilter && normalizeArabicName(t.category) !== normalizeArabicName(categoryFilter)) return false;

        // فلتر البحث بالاسم
        if (normSearch) {
            const matchStudent = t.normStudentName.includes(normSearch);
            const matchTeacher = normalizeArabicName(t.teacherName).includes(normSearch);
            if (!matchStudent && !matchTeacher) return false;
        }

        return true;
    });

    // تحديث إحصائيات الـ KPIs
    updateKpis();

    // تحديث بطاقات توزيع إيراد المدرسين
    renderTeachersBreakdown();

    // تحديث جدول المعاملات
    renderTable();

    // تحديث الترويسة المطبوعة
    updatePrintHeaders();
}

function updateKpis() {
    let totalRevenue = 0;
    const distinctStudents = new Set();
    const activeTeachers = new Set();

    filteredTransactions.forEach(t => {
        totalRevenue += t.amount;
        if (t.normStudentName) distinctStudents.add(t.normStudentName);
        if (t.teacherName) activeTeachers.add(t.teacherName);
    });

    const elTotal = document.getElementById("kpiTotalRevenue");
    const elTxs = document.getElementById("kpiTotalTransactions");
    const elStudents = document.getElementById("kpiDistinctStudents");
    const elTeachers = document.getElementById("kpiActiveTeachers");
    const elBadge = document.getElementById("tableCountBadge");

    if (elTotal) elTotal.textContent = `${totalRevenue.toLocaleString('en-US')} ج.م`;
    if (elTxs) elTxs.textContent = filteredTransactions.length;
    if (elStudents) elStudents.textContent = distinctStudents.size;
    if (elTeachers) elTeachers.textContent = activeTeachers.size;
    if (elBadge) elBadge.textContent = `${filteredTransactions.length} عملية دفع`;
}

function renderTeachersBreakdown() {
    const container = document.getElementById("teachersChipsContainer");
    const summarySpan = document.getElementById("teachersCountSummary");
    const section = document.getElementById("teachersBreakdownSection");
    if (!container) return;

    if (filteredTransactions.length === 0) {
        if (section) section.style.display = "none";
        return;
    }

    if (section) section.style.display = "block";

    // تجميع المبالغ حسب كل معلم
    const teachersMap = new Map();
    filteredTransactions.forEach(t => {
        const name = t.teacherName || "غير محدد";
        if (!teachersMap.has(name)) {
            teachersMap.set(name, { count: 0, amount: 0 });
        }
        const obj = teachersMap.get(name);
        obj.count += 1;
        obj.amount += t.amount;
    });

    // ترتيب المعلمين حسب الإيراد تنازلياً
    const sorted = Array.from(teachersMap.entries()).sort((a, b) => b[1].amount - a[1].amount);

    if (summarySpan) {
        summarySpan.textContent = `(${sorted.length} معلمين)`;
    }

    let html = "";
    sorted.forEach(([tName, data]) => {
        html += `
        <div class="teacher-revenue-chip" onclick="filterByTeacherDirect('${tName.replace(/'/g, "\\'")}')" style="cursor: pointer;" title="انقر لتصفية الجدول لهذا المعلم فقط">
            <i class="fa-solid fa-chalkboard-user" style="color: var(--cyan-primary);"></i>
            <span class="teacher-name-txt">${tName}</span>
            <span class="teacher-amount-badge">${data.amount.toLocaleString('en-US')} ج.م</span>
            <span class="teacher-count-badge">${data.count} طلاب</span>
        </div>
        `;
    });

    container.innerHTML = html;
}

function filterByTeacherDirect(teacherName) {
    const sel = document.getElementById("teacherFilterSelect");
    if (sel) {
        sel.value = teacherName;
        applyFilters();
    }
}

function renderTable() {
    const tbody = document.getElementById("reportTableBody");
    const emptyState = document.getElementById("emptyReportState");
    const table = document.getElementById("dailyReportTable");
    if (!tbody) return;

    if (filteredTransactions.length === 0) {
        tbody.innerHTML = "";
        if (table) table.style.display = "none";
        if (emptyState) emptyState.style.display = "block";
        return;
    }

    if (table) table.style.display = "table";
    if (emptyState) emptyState.style.display = "none";

    let html = "";
    filteredTransactions.forEach((t, idx) => {
        const hasReceipt = t.fileLink && t.fileLink !== "لا يوجد إيصال" && t.fileLink.startsWith("http");
        let receiptHtml = `<span style="color: var(--text-muted); font-size: 11px;">بدون إيصال</span>`;
        if (hasReceipt) {
            receiptHtml = `
            <button type="button" class="btn-view-receipt-mini" onclick="openReceiptModal('${t.fileLink}')" title="معاينة إيصال الدفع">
                <i class="fa-solid fa-image"></i>
                <span>عرض</span>
            </button>
            `;
        }

        const timeDisplay = (currentDashboardTab === "monthly")
            ? `${t.dateYMD || '-'} • ${t.timeStr}`
            : t.timeStr;

        html += `
        <tr>
            <td style="font-weight: 700; color: var(--text-muted);">${idx + 1}</td>
            <td class="table-time-cell"><i class="fa-regular fa-clock" style="color: var(--cyan-primary);"></i> ${timeDisplay}</td>
            <td style="font-weight: 700;">${displayNormalizedName(t.studentName)}</td>
            <td><span style="font-weight: 600; color: #4338ca;"><i class="fa-solid fa-user-tie" style="font-size: 11px;"></i> ${t.teacherName || '-'}</span></td>
            <td>${t.category || '-'}</td>
            <td>${t.grade || '-'}</td>
            <td class="table-amount-cell">${t.amount.toLocaleString('en-US')} ج.م</td>
            <td class="hide-on-print" style="text-align: center;">${receiptHtml}</td>
        </tr>
        `;
    });

    tbody.innerHTML = html;
}

function updatePrintHeaders() {
    const printDate = document.getElementById("printReportDateTxt");
    const printTime = document.getElementById("printGeneratedTimeTxt");
    const printTotal = document.getElementById("printTotalAmountTxt");
    const printSubtitle = document.getElementById("printHeaderSubtitle");

    let total = 0;
    filteredTransactions.forEach(t => total += t.amount);

    if (printSubtitle) {
        printSubtitle.textContent = (currentDashboardTab === "monthly")
            ? "تقرير التحصيل والمدفوعات الشهري المعتمد"
            : "تقرير التحصيل والمدفوعات اليومي المعتمد";
    }
    if (printDate) {
        printDate.textContent = (currentDashboardTab === "monthly")
            ? `شهر ${formatArabicMonth(currentSelectedMonth)}`
            : formatFullArabicDate(currentSelectedDate);
    }
    if (printTime) {
        const now = new Date();
        const dStr = `${now.getFullYear()}/${now.getMonth() + 1}/${now.getDate()}`;
        const tStr = formatDisplayTime(now);
        printTime.textContent = `${dStr} - ${tStr}`;
    }
    if (printTotal) printTotal.textContent = `${total.toLocaleString('en-US')} ج.م (${filteredTransactions.length} معاملة)`;
}

/* ===================================================
   الطباعة وتصدير الإكسيل
   =================================================== */
function printActiveReport() {
    if (currentDashboardTab === "unpaid") {
        exportUnpaidPDF();
    } else {
        printReport();
    }
}

function exportActiveCsv() {
    if (currentDashboardTab === "unpaid") {
        exportUnpaidCsv();
    } else {
        exportToCsv();
    }
}

function printReport() {
    updatePrintHeaders();
    window.print();
}

function exportToCsv() {
    if (filteredTransactions.length === 0) {
        showToast("لا توجد بيانات لتصديرها في هذه الفترة!", "warning");
        return;
    }

    const headers = ["م", "التاريخ/الوقت", "اسم الطالب", "المعلم", "المرحلة", "الصف", "المبلغ", "رابط الإيصال"];
    const rows = filteredTransactions.map((t, idx) => [
        idx + 1,
        `"${currentDashboardTab === 'monthly' ? (t.dateYMD + ' ' + t.timeStr) : t.timeStr}"`,
        `"${displayNormalizedName(t.studentName)}"`,
        `"${t.teacherName}"`,
        `"${t.category}"`,
        `"${t.grade}"`,
        t.amount,
        `"${t.fileLink || ''}"`
    ]);

    let csvContent = "\uFEFF"; // UTF-8 BOM لضمان قراءة الحروف العربية بدقة في Excel
    csvContent += headers.join(",") + "\r\n";
    rows.forEach(r => {
        csvContent += r.join(",") + "\r\n";
    });

    const periodTag = (currentDashboardTab === "monthly") ? currentSelectedMonth : currentSelectedDate;
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `تقرير_مدفوعات_${periodTag}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast("تم تصدير ملف Excel بنجاح!", "success");
}

/* ===================================================
   نافذة معاينة الإيصال (Modal)
   =================================================== */
function extractDriveFileId(url) {
    if (!url || typeof url !== 'string') return '';
    const m = url.match(/[-\w]{25,}/);
    return (m && m[0]) ? m[0] : '';
}

function openReceiptModal(url) {
    if (!url) return;
    const modal = document.getElementById("receiptPreviewModal");
    const img = document.getElementById("modalReceiptImg");
    const fallback = document.getElementById("modalReceiptFallback");
    const fallbackLink = document.getElementById("modalFallbackLink");
    const externalLink = document.getElementById("modalExternalLink");

    if (modal) {
        const fileId = extractDriveFileId(url);

        if (fallback) fallback.style.display = "none";
        if (img) {
            img.style.display = "block";
            img.src = fileId ? `https://lh3.googleusercontent.com/d/${fileId}=s1600` : url;
        }

        if (fallbackLink) fallbackLink.href = url;
        if (externalLink) externalLink.href = url;

        modal.style.display = "flex";
        document.body.style.overflow = "hidden";
    }
}

function onReceiptImgError() {
    const img = document.getElementById("modalReceiptImg");
    const fallback = document.getElementById("modalReceiptFallback");
    if (img) img.style.display = "none";
    if (fallback) fallback.style.display = "block";
}

function closeReceiptModal(e) {
    const modal = document.getElementById("receiptPreviewModal");
    if (modal && (!e || e.target === modal)) {
        closeReceiptModalDirect();
    }
}

function closeReceiptModalDirect() {
    const modal = document.getElementById("receiptPreviewModal");
    if (modal) {
        modal.style.display = "none";
        document.body.style.overflow = "";
        const img = document.getElementById("modalReceiptImg");
        if (img) img.src = "";
    }
}

document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeReceiptModalDirect();
});

/* ===================================================
   إشعارات التوست وشاشة التحميل
   =================================================== */
function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    
    let iconClass = 'fa-circle-info';
    if (type === 'success') iconClass = 'fa-circle-check';
    if (type === 'warning') iconClass = 'fa-triangle-exclamation';
    if (type === 'danger')  iconClass = 'fa-circle-xmark';

    toast.innerHTML = `
        <i class="fa-solid ${iconClass}"></i>
        <div class="toast-message">${message}</div>
    `;

    container.appendChild(toast);
    setTimeout(() => {
        toast.style.animation = 'toastOut 0.4s ease forwards';
        setTimeout(() => toast.remove(), 400);
    }, 4000);
}

function showLoading(show) {
    const overlay = document.getElementById("loadingOverlay");
    if (overlay) {
        overlay.style.display = show ? "flex" : "none";
    }
}

/* ===================================================
   متابعة الطلاب غير المسددين (العلاقة بين كشف الأسماء وشيت الدفع)
   =================================================== */
function onUnpaidMonthChange(val) {
    const btnThis = document.getElementById("btnUnpaidThisMonth");
    const btnLast = document.getElementById("btnUnpaidLastMonth");
    if (btnThis) btnThis.classList.remove("active");
    if (btnLast) btnLast.classList.remove("active");
    renderUnpaidDashboard();
}

function selectUnpaidQuickMonth(monthOffset) {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() + monthOffset);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const inp = document.getElementById("unpaidMonthInput");
    if (inp) inp.value = ym;

    const btnThis = document.getElementById("btnUnpaidThisMonth");
    const btnLast = document.getElementById("btnUnpaidLastMonth");
    if (btnThis) btnThis.classList.toggle("active", monthOffset === 0);
    if (btnLast) btnLast.classList.toggle("active", monthOffset === -1);

    renderUnpaidDashboard();
}

function onUnpaidCategoryChange() {
    const cat = document.getElementById("unpaidCategoryFilter")?.value || "";
    const grdSel = document.getElementById("unpaidGradeFilter");
    if (grdSel) {
        grdSel.innerHTML = '<option value="">-- جميع الصفوف --</option>';
        if (cat && GRADES_DATA[cat]) {
            GRADES_DATA[cat].forEach(g => {
                grdSel.appendChild(new Option(g, g));
            });
        }
    }
    renderUnpaidDashboard();
}

function resetUnpaidFilters() {
    const tSel = document.getElementById("unpaidTeacherFilter");
    const cSel = document.getElementById("unpaidCategoryFilter");
    const gSel = document.getElementById("unpaidGradeFilter");
    const sInp = document.getElementById("unpaidSearchInput");
    if (tSel) tSel.value = "";
    if (cSel) cSel.value = "";
    if (gSel) gSel.innerHTML = '<option value="">-- جميع الصفوف --</option>';
    if (sInp) sInp.value = "";
    renderUnpaidDashboard();
}

function computeUnpaidStatusForMonth(monthYM, categoryFilter = "", gradeFilter = "") {
    const paidExactKeys = new Set();
    const paidBaseKeys = new Set();
    const paidPartialKeys = new Set(); // معاملات تفتقد الفئة أو الصف

    allTransactions.forEach(tx => {
        if (tx.monthYM !== monthYM) return;
        if (!tx.normStudentName || !tx.normTeacherName) return;
        const base = `${tx.normStudentName}|||${tx.normTeacherName}`;
        paidBaseKeys.add(base);
        if (!tx.normCategory || !tx.normGrade) {
            paidPartialKeys.add(base);
        }
        paidExactKeys.add(`${base}|||${tx.normCategory}|||${tx.normGrade}`);
    });

    const normCatFilter = normalizeArabicName(categoryFilter);
    const normGrdFilter = normalizeGradeKey(gradeFilter);

    const teacherStatsMap = new Map();
    const unpaidRows = [];
    let scopedTotal = 0;
    let scopedPaid = 0;

    allStudentsRoster.forEach(st => {
        if (normCatFilter && st.normCategory !== normCatFilter) return;
        if (normGrdFilter && st.normGrade !== normGrdFilter) return;

        const base = `${st.normStudentName}|||${st.normTeacherName}`;
        const hasExact = paidExactKeys.has(`${base}|||${st.normCategory}|||${st.normGrade}`);
        // مطابقة متماثلة: إذا كانت الفئة أو الصف ناقصة في الكشف أو في المعاملة نفسها
        const hasBaseFallback = ((!st.normCategory || !st.normGrade) && paidBaseKeys.has(base)) || paidPartialKeys.has(base);
        const isPaid = hasExact || hasBaseFallback;

        scopedTotal++;
        if (isPaid) scopedPaid++;

        const tKey = st.normTeacherName || normalizeArabicName(st.teacherName);
        if (!teacherStatsMap.has(tKey)) {
            teacherStatsMap.set(tKey, { teacherName: st.teacherName, total: 0, paid: 0, unpaid: 0 });
        }
        const tStat = teacherStatsMap.get(tKey);
        tStat.total++;
        if (isPaid) {
            tStat.paid++;
        } else {
            tStat.unpaid++;
            unpaidRows.push(st);
        }
    });

    return { teacherStatsMap, unpaidRows, scopedTotal, scopedPaid };
}

function updateUnpaidBadgeAndView() {
    const monthInput = document.getElementById("unpaidMonthInput");
    const monthYM = (monthInput && monthInput.value) ? monthInput.value : currentSelectedMonth;
    if (!monthYM) return;

    const { unpaidRows } = computeUnpaidStatusForMonth(monthYM, "", "");
    const badge = document.getElementById("unpaidTabBadge");
    if (badge) badge.textContent = unpaidRows.length;

    if (currentDashboardTab === "unpaid") {
        renderUnpaidDashboard();
    }
}

function renderUnpaidDashboard() {
    const monthInput = document.getElementById("unpaidMonthInput");
    const monthYM = (monthInput && monthInput.value) ? monthInput.value : currentSelectedMonth;
    if (!monthYM) return;

    const teacherFilter = document.getElementById("unpaidTeacherFilter")?.value.trim() || "";
    const categoryFilter = document.getElementById("unpaidCategoryFilter")?.value.trim() || "";
    const gradeFilter = document.getElementById("unpaidGradeFilter")?.value.trim() || "";
    const searchRaw = document.getElementById("unpaidSearchInput")?.value.trim() || "";
    const normSearch = normalizeArabicName(searchRaw);
    const normTeacherFilter = normalizeArabicName(teacherFilter);

    const { teacherStatsMap, unpaidRows, scopedTotal, scopedPaid } = computeUnpaidStatusForMonth(monthYM, categoryFilter, gradeFilter);

    // تحديث شارة التبويب الإجمالية للشهر بدون فلاتر إضافية إذا لم تكن مفعلة
    if (!categoryFilter && !gradeFilter) {
        const tabBadge = document.getElementById("unpaidTabBadge");
        if (tabBadge) tabBadge.textContent = unpaidRows.length;
    }

    // تطبيق فلتر المعلم والبحث على قائمة غير المسددين
    currentUnpaidList = unpaidRows.filter(st => {
        if (normTeacherFilter && st.normTeacherName !== normTeacherFilter) return false;
        if (normSearch) {
            const matchSt = st.normStudentName.includes(normSearch);
            const matchTc = st.normTeacherName.includes(normSearch);
            if (!matchSt && !matchTc) return false;
        }
        return true;
    });

    // ترتيب احترافي: المعلم -> المرحلة -> الصف -> اسم الطالب
    currentUnpaidList.sort((a, b) => {
        const tCmp = a.teacherName.localeCompare(b.teacherName, 'ar');
        if (tCmp !== 0) return tCmp;
        const cCmp = a.category.localeCompare(b.category, 'ar');
        if (cCmp !== 0) return cCmp;
        const gCmp = a.grade.localeCompare(b.grade, 'ar');
        if (gCmp !== 0) return gCmp;
        return a.studentName.localeCompare(b.studentName, 'ar');
    });

    // حساب KPIs حسب فلتر المعلم المختار (إن وُجد) أو للكل
    let kpiTotal = scopedTotal;
    let kpiPaid = scopedPaid;
    if (normTeacherFilter) {
        kpiTotal = 0;
        kpiPaid = 0;
        teacherStatsMap.forEach(v => {
            if (normalizeArabicName(v.teacherName) === normTeacherFilter) {
                kpiTotal += v.total;
                kpiPaid += v.paid;
            }
        });
    }
    const kpiRemaining = Math.max(0, kpiTotal - kpiPaid);
    const kpiRate = kpiTotal > 0 ? Math.round((kpiPaid / kpiTotal) * 100) : 0;

    const elTot = document.getElementById("unpaidKpiTotalRoster");
    const elPaid = document.getElementById("unpaidKpiPaidCount");
    const elRem = document.getElementById("unpaidKpiRemainingCount");
    const elPct = document.getElementById("unpaidKpiRatePct");
    const elTableBadge = document.getElementById("unpaidTableCountBadge");

    if (elTot) elTot.textContent = kpiTotal;
    if (elPaid) elPaid.textContent = kpiPaid;
    if (elRem) elRem.textContent = kpiRemaining;
    if (elPct) elPct.textContent = `${kpiRate}%`;
    if (elTableBadge) elTableBadge.textContent = `${currentUnpaidList.length} طالب غير مسدد`;

    // رسم كروت تقدم المعلمين
    const progressGrid = document.getElementById("unpaidTeachersProgressGrid");
    const teachersMeta = document.getElementById("unpaidTeachersMeta");
    const sortedStats = Array.from(teacherStatsMap.values()).sort((a, b) => b.unpaid - a.unpaid || a.teacherName.localeCompare(b.teacherName, 'ar'));
    if (teachersMeta) teachersMeta.textContent = `(${sortedStats.length} معلمين في الكشف)`;

    if (progressGrid) {
        if (sortedStats.length === 0) {
            progressGrid.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:var(--text-muted);padding:16px;">لا توجد بيانات طلاب مسجلة في كشف الأسماء حالياً.</div>`;
        } else {
            progressGrid.innerHTML = sortedStats.map(st => {
                const pct = st.total > 0 ? Math.round((st.paid / st.total) * 100) : 0;
                const isSelected = normTeacherFilter && normalizeArabicName(st.teacherName) === normTeacherFilter;
                return `
                    <div class="unpaid-teacher-card ${isSelected ? 'selected' : ''}" onclick="filterUnpaidByTeacher('${escapeHtml(st.teacherName).replace(/'/g, "\\'")}')">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                            <span style="font-weight:800;font-size:14px;color:var(--text-color);"><i class="fa-solid fa-chalkboard-user" style="color:#e11d48;"></i> أ/ ${escapeHtml(st.teacherName)}</span>
                            <span style="font-size:12px;font-weight:800;color:${st.unpaid > 0 ? '#e11d48' : '#10b981'};">${st.unpaid > 0 ? `${st.unpaid} لم يسدد` : 'مكتمل ✅'}</span>
                        </div>
                        <div class="unpaid-progress-track">
                            <div class="unpaid-progress-fill" style="width:${pct}%;"></div>
                        </div>
                        <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-muted);font-weight:700;">
                            <span>المسددون: ${st.paid} / ${st.total}</span>
                            <span>${pct}%</span>
                        </div>
                    </div>
                `;
            }).join('');
        }
    }

    // رسم جدول الطلاب غير المسددين
    const tbody = document.getElementById("unpaidTableBody");
    const tableEl = document.getElementById("unpaidReportTable");
    const emptyEl = document.getElementById("emptyUnpaidState");
    if (!tbody) return;

    if (currentUnpaidList.length === 0) {
        tbody.innerHTML = "";
        if (tableEl) tableEl.style.display = "none";
        if (emptyEl) emptyEl.style.display = "block";
        return;
    }

    if (tableEl) tableEl.style.display = "table";
    if (emptyEl) emptyEl.style.display = "none";

    const monthLabel = formatArabicMonth(monthYM);
    tbody.innerHTML = currentUnpaidList.map((st, idx) => `
        <tr>
            <td style="font-weight:700;color:var(--text-muted);">${idx + 1}</td>
            <td style="font-weight:800;">${escapeHtml(displayNormalizedName(st.studentName))}</td>
            <td><span style="font-weight:700;color:#4338ca;"><i class="fa-solid fa-user-tie" style="font-size:11px;"></i> أ/ ${escapeHtml(st.teacherName)}</span></td>
            <td>${escapeHtml(st.category || '-')}</td>
            <td>${escapeHtml(st.grade || '-')}</td>
            <td><span class="status-unpaid-pill"><i class="fa-solid fa-clock"></i> لم يسدد (${escapeHtml(monthLabel)})</span></td>
            <td class="hide-on-print" style="text-align:center;">
                <button type="button" class="btn-day-chip" style="padding:5px 10px;font-size:12px;" onclick="copyStudentNameForPayment('${escapeHtml(displayNormalizedName(st.studentName)).replace(/'/g, "\\'")}')" title="نسخ اسم الطالب لتسجيل الدفع">
                    <i class="fa-regular fa-copy"></i> نسخ
                </button>
            </td>
        </tr>
    `).join('');
}

function copyStudentNameForPayment(studentName) {
    if (!studentName) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(studentName).then(() => {
            showToast(`تم نسخ اسم الطالب: ${studentName}`, "success");
        }).catch(() => {
            showToast(`اسم الطالب: ${studentName}`, "info");
        });
    } else {
        showToast(`اسم الطالب: ${studentName}`, "info");
    }
}

function copyUnpaidWhatsApp() {
    if (!currentUnpaidList || currentUnpaidList.length === 0) {
        showToast("لا يوجد طلاب غير مسددين لنسخهم!", "info");
        return;
    }
    const monthInput = document.getElementById("unpaidMonthInput");
    const monthYM = (monthInput && monthInput.value) ? monthInput.value : currentSelectedMonth;
    const monthLabel = formatArabicMonth(monthYM);

    // تجميع حسب المعلم (بالمفتاح الموحد لتجنب انقسام الاسم)
    const byTeacher = new Map();
    currentUnpaidList.forEach(st => {
        const key = st.normTeacherName || normalizeArabicName(st.teacherName);
        if (!byTeacher.has(key)) byTeacher.set(key, { displayName: st.teacherName, students: [] });
        byTeacher.get(key).students.push(st);
    });

    let lines = [
        `📋 *كشف الطلاب غير المسددين - سنتر النجاح*`,
        `🗓️ الشهر: *${monthLabel}*`,
        `👥 الإجمالي: *${currentUnpaidList.length}* طالب`,
        ``
    ];

    byTeacher.forEach(({ displayName, students }) => {
        lines.push(`👨‍🏫 *أ/ ${displayName}* (${students.length} طلاب):`);
        students.forEach((st, i) => {
            lines.push(`${i + 1}. ${displayNormalizedName(st.studentName)} (${st.category || '-'} - ${st.grade || '-'})`);
        });
        lines.push(``);
    });

    const text = lines.join('\n').trim();
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => {
            showToast("تم نسخ كشف غير المسددين بصيغة واتساب! يمكنك لصقه وإرساله للمعلم مباشرة.", "success");
        }).catch(() => {
            showToast("تعذر النسخ التلقائي، يرجى استخدام زر تنزيل PDF.", "warning");
        });
    } else {
        showToast("المتصفح لا يدعم النسخ التلقائي، يرجى استخدام زر تنزيل PDF.", "warning");
    }
}

function filterUnpaidByTeacher(teacherName) {
    const sel = document.getElementById("unpaidTeacherFilter");
    if (!sel) return;
    sel.value = (sel.value === teacherName) ? "" : teacherName;
    renderUnpaidDashboard();
}

function exportUnpaidPDF() {
    const monthInput = document.getElementById("unpaidMonthInput");
    const monthYM = (monthInput && monthInput.value) ? monthInput.value : currentSelectedMonth;
    const monthLabel = formatArabicMonth(monthYM);

    if (!currentUnpaidList || currentUnpaidList.length === 0) {
        showToast("لا يوجد طلاب غير مسددين لتصديرهم في هذا الشهر حسب الفلتر المختار!", "info");
        return;
    }

    const teacherFilter = document.getElementById("unpaidTeacherFilter")?.value.trim() || "جميع المعلمين";
    const categoryFilter = document.getElementById("unpaidCategoryFilter")?.value.trim() || "جميع المراحل";
    const gradeFilter = document.getElementById("unpaidGradeFilter")?.value.trim() || "جميع الصفوف";
    const printDate = new Date().toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' });

    const totalRosterTxt = document.getElementById("unpaidKpiTotalRoster")?.textContent || "0";
    const paidTxt = document.getElementById("unpaidKpiPaidCount")?.textContent || "0";
    const remTxt = document.getElementById("unpaidKpiRemainingCount")?.textContent || String(currentUnpaidList.length);
    const rateTxt = document.getElementById("unpaidKpiRatePct")?.textContent || "0%";

    let lastTeacherKeyInPdf = null;
    const showGroupHeaders = (teacherFilter === "جميع المعلمين");
    const rowsHtml = currentUnpaidList.map((st, idx) => {
        let groupHeaderRow = '';
        const tKey = st.normTeacherName || normalizeArabicName(st.teacherName);
        if (showGroupHeaders && tKey !== lastTeacherKeyInPdf) {
            lastTeacherKeyInPdf = tKey;
            const teacherCount = currentUnpaidList.filter(x => (x.normTeacherName || normalizeArabicName(x.teacherName)) === tKey).length;
            groupHeaderRow = `
                <tr>
                    <td colspan="6" style="background:#fff1f2;color:#be123c;font-weight:900;text-align:right;font-size:13px;padding:8px 12px;">
                        👨‍🏫 أ/ ${escapeHtml(st.teacherName)} — (${teacherCount} طلاب غير مسددين)
                    </td>
                </tr>
            `;
        }
        return `${groupHeaderRow}
        <tr>
            <td>${idx + 1}</td>
            <td style="text-align:right;font-weight:800;">${escapeHtml(displayNormalizedName(st.studentName))}</td>
            <td>أ/ ${escapeHtml(st.teacherName)}</td>
            <td>${escapeHtml(st.category || '-')}</td>
            <td>${escapeHtml(st.grade || '-')}</td>
            <td style="color:#be123c;font-weight:800;">لم يسدد (${escapeHtml(monthLabel)})</td>
        </tr>`;
    }).join('');

    const win = window.open('', '_blank', 'width=940,height=760');
    if (!win) {
        showToast("يرجى السماح بالنوافذ المنبثقة لحفظ أو طباعة ملف الـ PDF.", "warning");
        return;
    }

    win.document.write(`<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<title>كشف الطلاب غير المسددين - ${escapeHtml(teacherFilter)} (${escapeHtml(monthLabel)})</title>
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif; color: #0f172a; background: #fff; margin: 0; padding: 18px; }
  .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2.5px solid #be123c; padding-bottom: 12px; margin-bottom: 16px; }
  .header h1 { margin: 0; font-size: 20px; color: #be123c; }
  .header p { margin: 3px 0 0; font-size: 13px; color: #475569; font-weight: 700; }
  .meta-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; background: #fff1f2; border: 1px solid #fecdd3; border-radius: 10px; padding: 12px; margin-bottom: 16px; font-size: 12.5px; }
  .kpi-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
  .kpi-box { border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px; text-align: center; background: #f8fafc; }
  .kpi-box .val { font-size: 18px; font-weight: 900; color: #0f172a; }
  .kpi-box .lbl { font-size: 11.5px; color: #475569; font-weight: 700; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: center; }
  th { background: #be123c; color: #fff; font-weight: 800; }
  tr:nth-child(even) td { background: #f8fafc; }
  .footer { margin-top: 22px; text-align: center; font-size: 11.5px; color: #64748b; border-top: 1px dashed #cbd5e1; padding-top: 10px; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <h1>سنتر النجاح التعليمي — كشف الطلاب غير المسددين</h1>
      <p>مقارنة كشف أسماء المعلمين بسجل التحصيل لشهر: ${escapeHtml(monthLabel)}</p>
    </div>
    <div style="text-align:left;font-size:12px;color:#475569;">
      <div>تاريخ الاستخراج: <b>${escapeHtml(printDate)}</b></div>
      <div>الشهر: <b>${escapeHtml(monthYM)}</b></div>
    </div>
  </div>
  <div class="meta-grid">
    <div>المعلم: <b>${escapeHtml(teacherFilter)}</b></div>
    <div>المرحلة: <b>${escapeHtml(categoryFilter)}</b></div>
    <div>الصف: <b>${escapeHtml(gradeFilter)}</b></div>
    <div>إجمالي غير المسددين: <b style="color:#be123c;">${currentUnpaidList.length}</b></div>
  </div>
  <div class="kpi-row">
    <div class="kpi-box"><div class="val">${escapeHtml(totalRosterTxt)}</div><div class="lbl">إجمالي طلاب الكشف</div></div>
    <div class="kpi-box"><div class="val" style="color:#059669;">${escapeHtml(paidTxt)}</div><div class="lbl">المسددون</div></div>
    <div class="kpi-box"><div class="val" style="color:#be123c;">${escapeHtml(remTxt)}</div><div class="lbl">غير المسددين</div></div>
    <div class="kpi-box"><div class="val">${escapeHtml(rateTxt)}</div><div class="lbl">نسبة التحصيل</div></div>
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:45px;">م</th>
        <th>اسم الطالب</th>
        <th>المعلم</th>
        <th>المرحلة</th>
        <th>الصف</th>
        <th>الحالة</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="footer">تم استخراج الكشف آلياً بواسطة نظام إدارة سنتر النجاح التعليمي &copy; 2026</div>
  <script>window.onload = function(){ setTimeout(function(){ window.print(); }, 250); };<\/script>
</body>
</html>`);
    win.document.close();
}

function exportUnpaidCsv() {
    if (!currentUnpaidList || currentUnpaidList.length === 0) {
        showToast("لا يوجد طلاب غير مسددين لتصديرهم!", "info");
        return;
    }
    const monthInput = document.getElementById("unpaidMonthInput");
    const monthYM = (monthInput && monthInput.value) ? monthInput.value : currentSelectedMonth;
    const monthLabel = formatArabicMonth(monthYM);

    const headers = ["م", "اسم الطالب", "المعلم", "المرحلة الدراسية", "الصف الدراسي", "الحالة"];
    const rows = currentUnpaidList.map((st, idx) => [
        idx + 1,
        `"${displayNormalizedName(st.studentName)}"`,
        `"${st.teacherName}"`,
        `"${st.category || ''}"`,
        `"${st.grade || ''}"`,
        `"لم يسدد (${monthLabel})"`
    ]);

    let csvContent = "\uFEFF";
    csvContent += headers.join(",") + "\r\n";
    rows.forEach(r => { csvContent += r.join(",") + "\r\n"; });

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `غير_المسددين_${monthYM}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast("تم تصدير كشف غير المسددين Excel بنجاح!", "success");
}

/* ===================================================
   البدء عند تشغيل الصفحة
   =================================================== */
document.addEventListener("DOMContentLoaded", () => {
    initTheme();
    initDatePicker();
    loadTransactionsData();
    loadStudentsRosterData();
});

