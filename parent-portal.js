/* ===================================================
   parent-portal.js — بوابة متابعة ولي الأمر
   =================================================== */
const STUDENTS_DB_URL = "https://script.google.com/macros/s/AKfycbx35GjixD83S6R69c2mnA9KvgG93I0PX-yrIDdokwLRzaTTkd9fRR3fwuyHRWLUJDK5/exec";
const ATTENDANCE_URL  = "https://script.google.com/macros/s/AKfycbwqGlBz-aIG9uqyHOB5Y30Io7GnIkRzKWbejh-nHMl2nhVXEUNkNPAG9S4IvXRObd-N/exec";
const DEFAULT_TEACHERS_PORTAL_URL = "https://script.google.com/macros/s/AKfycbxK1cxFZPPVveYQLUqNSoELW-utx3gIYJYXaB2DLz2yvvpglpEyWUiDcCu25Ulxiv6GIw/exec";
const PORTAL_URL_STORAGE_KEY = "center_teachers_portal_url";

function getTeachersPortalUrl() {
    return (localStorage.getItem(PORTAL_URL_STORAGE_KEY) || DEFAULT_TEACHERS_PORTAL_URL || "").trim();
}

let ppStudents = [];
let ppReports = [];
let ppAttendance = [];
let ppSelectedStudent = null;
let ppSelectedMonth = "";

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

function extractYM(rawDate) {
    if (!rawDate) return "";
    const str = String(rawDate).trim();
    const m1 = str.match(/(\d{4})[-\/](\d{1,2})/);
    if (m1) return `${m1[1]}-${String(m1[2]).padStart(2, '0')}`;
    const m2 = str.match(/(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})/);
    if (m2) {
        let dNum = parseInt(m2[1], 10);
        let mNum = parseInt(m2[2], 10);
        if (mNum > 12 && dNum <= 12) mNum = dNum;
        return `${m2[3]}-${String(mNum).padStart(2, '0')}`;
    }
    const d = new Date(str);
    if (!isNaN(d.getTime())) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }
    return "";
}

function initPpTheme() {
    document.documentElement.setAttribute("data-theme", localStorage.getItem("theme") || "light");
}

function togglePpTheme() {
    const cur = document.documentElement.getAttribute("data-theme") || "light";
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("theme", next);
}

function initPpMonth() {
    const now = new Date();
    ppSelectedMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const inp = document.getElementById("ppMonthInput");
    if (inp) inp.value = ppSelectedMonth;
    updatePpMonthButtons(0);
}

function updatePpMonthButtons(mode) {
    [["ppBtnThisMonth", 0], ["ppBtnLastMonth", -1], ["ppBtnAllMonths", "all"]].forEach(([id, k]) => {
        const b = document.getElementById(id);
        if (b) b.classList.toggle("active", k === mode);
    });
}

function onPpMonthChange(val) {
    ppSelectedMonth = val || "";
    updatePpMonthButtons(ppSelectedMonth ? null : "all");
    if (ppSelectedStudent) {
        selectParentStudent(ppSelectedStudent.name, ppSelectedStudent.category, ppSelectedStudent.grade);
    }
}

function selectPpQuickMonth(mode) {
    const inp = document.getElementById("ppMonthInput");
    if (mode === "all") {
        ppSelectedMonth = "";
        if (inp) inp.value = "";
        updatePpMonthButtons("all");
    } else {
        const d = new Date();
        d.setDate(1);
        d.setMonth(d.getMonth() + mode);
        ppSelectedMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        if (inp) inp.value = ppSelectedMonth;
        updatePpMonthButtons(mode);
    }
    if (ppSelectedStudent) {
        selectParentStudent(ppSelectedStudent.name, ppSelectedStudent.category, ppSelectedStudent.grade);
    }
}

async function loadParentPortalData(force = false) {
    try {
        const cSt = localStorage.getItem("center_students_db_cache");
        if (cSt && !force) ppStudents = JSON.parse(cSt) || [];
        const cAtt = localStorage.getItem("center_att_cache");
        if (cAtt && !force) ppAttendance = JSON.parse(cAtt) || [];
        const cRep = localStorage.getItem("center_parent_reports_cache");
        if (cRep && !force) ppReports = JSON.parse(cRep) || [];
    } catch (_) {}

    const portalUrl = getTeachersPortalUrl();
    const p1 = fetch(STUDENTS_DB_URL.includes("?") ? `${STUDENTS_DB_URL}&t=${Date.now()}` : `${STUDENTS_DB_URL}?t=${Date.now()}`)
        .then(r => r.json())
        .then(d => {
            if (Array.isArray(d)) {
                ppStudents = d.map((item, idx) => ({
                    id: item.id || idx + 1,
                    studentName: (item.studentName || item.name || "").trim(),
                    teacherName: (item.teacherName || item.teacher || "").trim(),
                    category: (item.category || "").trim(),
                    grade: (item.grade || "").trim()
                })).filter(s => s.studentName);
                try { localStorage.setItem("center_students_db_cache", JSON.stringify(ppStudents)); } catch (_) {}
            }
        }).catch(() => {});

    const p2 = fetch(`${ATTENDANCE_URL}?action=getAttendance&t=${Date.now()}`)
        .then(r => r.json())
        .then(d => {
            const recs = Array.isArray(d) ? d : (d && Array.isArray(d.records) ? d.records : []);
            if (recs.length) ppAttendance = recs;
        }).catch(() => {});

    const p3 = portalUrl
        ? fetch(`${portalUrl}?action=getStudentReports&t=${Date.now()}`)
            .then(r => r.json())
            .then(d => {
                if (d && Array.isArray(d.reports)) {
                    ppReports = d.reports;
                    try { localStorage.setItem("center_parent_reports_cache", JSON.stringify(ppReports)); } catch (_) {}
                }
            }).catch(() => {})
        : Promise.resolve();

    await Promise.all([p1, p2, p3]);
    if (ppSelectedStudent) {
        selectParentStudent(ppSelectedStudent.name, ppSelectedStudent.category, ppSelectedStudent.grade);
    }
}

function setupParentAutocomplete() {
    const input = document.getElementById("ppStudentInput");
    const dd = document.getElementById("ppDropdown");
    if (!input || !dd) return;

    function renderDD() {
        const q = normalizeAr(input.value);
        if (!q) {
            dd.style.display = "none";
            dd.innerHTML = "";
            return;
        }

        const uniqueMap = new Map();
        ppStudents.forEach(s => {
            const ns = normalizeAr(s.studentName);
            if (!ns.includes(q)) return;
            const key = `${ns}|||${normalizeAr(s.category)}|||${normalizeAr(s.grade)}`;
            if (!uniqueMap.has(key)) {
                uniqueMap.set(key, {
                    name: s.studentName,
                    category: s.category,
                    grade: s.grade,
                    teachers: new Set()
                });
            }
            if (s.teacherName) uniqueMap.get(key).teachers.add(s.teacherName);
        });

        const matches = Array.from(uniqueMap.values()).slice(0, 10);
        if (matches.length === 0) {
            dd.style.display = "none";
            dd.innerHTML = "";
            return;
        }

        dd.innerHTML = matches.map((m, idx) => `
            <div class="pp-dd-item" data-idx="${idx}">
                <strong style="font-size:14.5px;">${escapeHtml(m.name)}</strong>
                <span style="font-size:12px;color:var(--pp-muted);">${escapeHtml(m.category || "-")} (${escapeHtml(m.grade || "-")}) • ${m.teachers.size} معلم</span>
            </div>
        `).join("");
        dd.style.display = "block";

        dd.querySelectorAll(".pp-dd-item").forEach(el => {
            const pick = (ev) => {
                ev.preventDefault();
                const sel = matches[parseInt(el.dataset.idx, 10)];
                if (!sel) return;
                input.value = sel.name;
                dd.style.display = "none";
                selectParentStudent(sel.name, sel.category, sel.grade);
            };
            el.addEventListener("pointerdown", pick);
            el.addEventListener("click", pick);
        });
    }

    input.addEventListener("input", renderDD);
    input.addEventListener("focus", renderDD);
    document.addEventListener("click", e => {
        if (!input.contains(e.target) && !dd.contains(e.target)) dd.style.display = "none";
    });
}

function selectParentStudent(name, targetCat = "", targetGrade = "") {
    ppSelectedStudent = { name, category: targetCat, grade: targetGrade };
    const normName = normalizeAr(name);
    const normCat = normalizeAr(targetCat);
    const normGrd = normalizeAr(targetGrade);

    document.getElementById("ppEmptyState").style.display = "none";
    document.getElementById("ppResultSection").style.display = "block";
    document.getElementById("ppCardName").textContent = name;
    document.getElementById("ppCardSub").textContent = `${targetCat || ""}${targetGrade ? " (" + targetGrade + ")" : ""} • ${ppSelectedMonth ? "شهر " + ppSelectedMonth : "جميع الشهور"}`;

    const regs = ppStudents.filter(s => {
        if (normalizeAr(s.studentName) !== normName) return false;
        if (normCat && s.category && normalizeAr(s.category) !== normCat) return false;
        if (normGrd && s.grade && normalizeAr(s.grade) !== normGrd) return false;
        return true;
    });

    const reps = ppReports.filter(r => {
        if (normalizeAr(r.studentName) !== normName) return false;
        if (normCat && r.category && normalizeAr(r.category) !== normCat) return false;
        if (normGrd && r.grade && normalizeAr(r.grade) !== normGrd) return false;
        const rMonth = extractYM(r.month) || r.month;
        if (ppSelectedMonth && rMonth !== ppSelectedMonth) return false;
        return true;
    });

    const atts = ppAttendance.filter(a => {
        if (normalizeAr(a.studentName) !== normName) return false;
        if (normCat && a.category && normalizeAr(a.category) !== normCat) return false;
        if (normGrd && a.grade && normalizeAr(a.grade) !== normGrd) return false;
        if (ppSelectedMonth && extractYM(a.date) !== ppSelectedMonth) return false;
        return true;
    });

    const teachersMap = new Map();
    regs.forEach(r => {
        const key = normalizeAr(r.teacherName);
        if (!teachersMap.has(key)) {
            teachersMap.set(key, {
                teacherName: r.teacherName,
                category: r.category || targetCat,
                grade: r.grade || targetGrade,
                reports: [],
                present: 0,
                absent: 0
            });
        }
    });

    reps.forEach(r => {
        const key = normalizeAr(r.teacherName);
        if (!teachersMap.has(key)) {
            teachersMap.set(key, {
                teacherName: r.teacherName,
                category: r.category || targetCat,
                grade: r.grade || targetGrade,
                reports: [],
                present: 0,
                absent: 0
            });
        }
        teachersMap.get(key).reports.push(r);
    });

    let totalAbsent = 0;
    atts.forEach(a => {
        const key = normalizeAr(a.teacher || a.teacherName);
        if (!teachersMap.has(key)) return;
        if (a.status === "حاضر") teachersMap.get(key).present++;
        else if (a.status === "غائب") {
            teachersMap.get(key).absent++;
            totalAbsent++;
        }
    });

    document.getElementById("ppStatTeachers").textContent = teachersMap.size;
    document.getElementById("ppStatReports").textContent = reps.length;
    document.getElementById("ppStatAbsent").textContent = totalAbsent;

    const grid = document.getElementById("ppTeachersGrid");
    if (teachersMap.size === 0) {
        grid.innerHTML = `<div class="pp-empty-box" style="grid-column:1/-1;">لا توجد بيانات مسجلة لهذا الطالب حالياً.</div>`;
        return;
    }

    grid.innerHTML = Array.from(teachersMap.values()).map(t => {
        const repsHtml = t.reports.length === 0
            ? `<div style="padding:12px;text-align:center;color:var(--pp-muted);font-size:13px;background:var(--pp-soft);border-radius:10px;">لم يُضف المعلم تقارير أو درجات امتحانات لهذه الفترة بعد.</div>`
            : t.reports.map(r => `
                <div class="pp-report-item">
                    <div class="pp-report-top">
                        <strong style="font-size:14px;">${escapeHtml(r.examTitle)}</strong>
                        <span class="pp-score-chip">${escapeHtml(r.score)} / ${escapeHtml(r.maxScore || "100")}</span>
                    </div>
                    <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;font-size:12.5px;color:var(--pp-muted);font-weight:700;">
                        <span>التقييم: <b style="color:var(--pp-ink);">${escapeHtml(r.level || "-")}</b></span>
                        <span>الشهر: ${escapeHtml(extractYM(r.month) || r.month)}</span>
                    </div>
                    ${r.notes ? `<div style="font-size:12.5px;color:var(--pp-ink);padding-top:4px;border-top:1px dashed var(--pp-border);"><i class="fa-regular fa-comment-dots" style="color:var(--pp-navy);"></i> ${escapeHtml(r.notes)}</div>` : ""}
                </div>
            `).join("");

        return `
            <div class="pp-teacher-card">
                <div class="pp-teacher-head">
                    <div>
                        <h3 style="margin:0 0 2px;font-size:16px;font-weight:900;">أ/ ${escapeHtml(t.teacherName)}</h3>
                        <span style="font-size:12px;color:var(--pp-muted);font-weight:700;">${escapeHtml(t.category || "-")} (${escapeHtml(t.grade || "-")})</span>
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        <span class="pp-att-badge" style="background:var(--pp-teal-soft);color:var(--pp-teal);">حضور: ${t.present}</span>
                        <span class="pp-att-badge" style="background:${t.absent > 0 ? 'var(--pp-coral-soft)' : 'var(--pp-soft)'};color:${t.absent > 0 ? 'var(--pp-coral)' : 'var(--pp-muted)'};">غياب: ${t.absent}</span>
                    </div>
                </div>
                <div style="display:flex;flex-direction:column;gap:8px;">
                    ${repsHtml}
                </div>
            </div>
        `;
    }).join("");
}

document.addEventListener("DOMContentLoaded", () => {
    initPpTheme();
    initPpMonth();
    setupParentAutocomplete();
    loadParentPortalData();
});
