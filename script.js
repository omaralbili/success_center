const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbxazZen_peC1JAwtTJ-eScQmuCWpsPYvqeubzj0ZL1NdBVOxV4hJjixFYQ_LkU_rSvs/exec";
const PENDING_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbxb0IS8xfC3oSGv4ObldRMnFjgFIYeW4Lh8iFCJtO9UZQskk0VqhdBrUq3ZWg9LiFOzlA/exec";
const STUDENTS_DB_URL = "https://script.google.com/macros/s/AKfycbx35GjixD83S6R69c2mnA9KvgG93I0PX-yrIDdokwLRzaTTkd9fRR3fwuyHRWLUJDK5/exec";
const gradesData = {
    "ابتدائي":        ["تأسيس", "الثالث", "الرابع", "الخامس", "السادس"],
    "ابتدائي لغات":   ["تأسيس", "الثالث", "الرابع", "الخامس", "السادس"],
    "اعدادي":         ["الأول", "الثاني", "الثالث"],
    "اعدادي لغات":    ["الأول", "الثاني", "الثالث"],
    "ثانوي":          ["الأول", "الثاني", "الثالث"],
    "ثانوي لغات":     ["الأول", "الثاني", "الثالث"]
};

/* ===================================================
   تحويل الأرقام العربية/الشرقية إلى أرقام إنجليزية
   يدعم: ٠١٢٣٤٥٦٧٨٩ (عربي) + ۰۱۲۳۴۵۶۷۸۹ (فارسي)
   =================================================== */
function toEnglishNumerals(str) {
    if (!str) return '';
    return str
        .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 1632) // عربي شرقي
        .replace(/[۰-۹]/g, d => d.charCodeAt(0) - 1776) // فارسي
        .replace(/[^\d.]/g, '');                          // احذف أي حرف غير رقمي
}

/**
   توحيد الأسماء المركبة (عبد الله -> عبدالله)
*/
function normalizeArabicName(name) {
    if (!name) return "";
    let str = name.toString().trim().replace(/[\u064B-\u065F\u0640]/g, '');
    str = str.replace(/\bعبد\s+([\u0621-\u064A])/g, 'عبد$1');
    str = str.replace(/\b(أبو|ابو|أبي|ابي|أبا|ابا)\s+([\u0621-\u064A])/g, '$1$2');
    str = str.replace(/\bابن\s+/g, 'بن ');
    str = str.replace(/[إأآٱ]/g, 'ا').replace(/ة\b/g, 'ه').replace(/[ىي]/g, 'ى');
    return str.replace(/\s+/g, ' ').trim();
}

function displayNormalizedName(name) {
    if (!name) return "";
    let str = name.toString().trim().replace(/\s+/g, ' ');
    str = str.replace(/\bعبد\s+([\u0621-\u064A])/g, 'عبد$1');
    str = str.replace(/\b(أبو|ابو|أبي|ابي|أبا|ابا)\s+([\u0621-\u064A])/g, '$1$2');
    return str;
}

/**
 * بيتحول المبلغ مباشرةً وهو بيكتب
 * @param {HTMLInputElement} input
 */
function convertAmountToEnglish(input) {
    var pos = input.selectionStart;
    var converted = toEnglishNumerals(input.value);
    input.value = converted;
    // المحافظة على موضع cursor بعد التحويل
    try { input.setSelectionRange(pos, pos); } catch(_) {}
}

/**
 * دالة Debounce العامة لتحسين الأداء ومنع إرهاق المتصفح في عمليات البحث والإدخال
 */
function debounce(fn, wait = 250) {
    let timeout;
    return function (...args) {
        clearTimeout(timeout);
        timeout = setTimeout(() => fn.apply(this, args), wait);
    };
}
const _txQueue = { pending: [], running: false };

function enqueueTransaction(fn) {
    return new Promise((resolve, reject) => {
        _txQueue.pending.push({ fn, resolve, reject });
        if (!_txQueue.running) _drainTxQueue();
    });
}

async function _drainTxQueue() {
    if (_txQueue.running || _txQueue.pending.length === 0) return;
    _txQueue.running = true;
    const { fn, resolve, reject } = _txQueue.pending.shift();
    try {
        resolve(await fn());
    } catch (err) {
        reject(err);
    } finally {
        _txQueue.running = false;
        _drainTxQueue();
    }
}

/**
 * يرسل طلب fetch مع إعادة المحاولة تلقائياً عند الفشل
 * المحاولات: 3  –  الانتظار بين المحاولات: 1 ث / 2 ث / 4 ث
 */
/**
 * يرسل طلب fetch فائق السرعة مع Timeout ذكي لمنع التعليق
 */
async function fetchWithRetry(url, options = {}, maxRetries = 2, timeoutMs = 12000) {
    let lastError;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

        try {
            const fetchOpts = { ...options, signal: controller.signal };
            const response = await fetch(url, fetchOpts);
            clearTimeout(timeoutId);

            if (response.status === 429 || response.status === 503) {
                throw new Error(`HTTP ${response.status}`);
            }
            return response;
        } catch (err) {
            clearTimeout(timeoutId);
            lastError = err;
            if (attempt < maxRetries) {
                await new Promise(r => setTimeout(r, 600)); // محاولة ثانية سريعة
            }
        }
    }
    throw lastError;
}

/* ===================================================
   إدارة الوضع الليلي / النهاري (Dark / Light Mode)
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

// تفعيل الثيم تلقائياً
initTheme();

/* ===================================================
   نظام الإشعارات الحديث (Toast Notifications)
   =================================================== */
function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) {
        alert(message);
        return;
    }

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;

    let iconClass = 'fa-circle-info';
    if (type === 'success') iconClass = 'fa-circle-check';
    if (type === 'danger') iconClass = 'fa-circle-xmark';
    if (type === 'warning') iconClass = 'fa-triangle-exclamation';

    toast.innerHTML = `
        <i class="fa-solid ${iconClass}"></i>
        <span>${message}</span>
    `;

    container.appendChild(toast);

    setTimeout(() => {
        toast.classList.add('fade-out');
        setTimeout(() => toast.remove(), 300);
    }, 3800);
}

/* ===================================================
   إدارة شاشات الدخول والصلاحيات (طالب / إدارة)
   =================================================== */
function checkCurrentSession() {
    const urlParams = new URLSearchParams(window.location.search);
    const authParam = urlParams.get('auth');
    const authRequired = (authParam === 'required' || authParam === 'master');
    const role = sessionStorage.getItem('userRole');
    const tier = sessionStorage.getItem('adminTier') || 'secretary';

    if (role === 'admin') {
        enterDashboard('admin', tier);
        if (authParam === 'master' && tier !== 'master') {
            showToast("⚠️ هذه الصفحة مخصصة للإدارة العليا (Master) فقط.", "warning");
        }
        return;
    }

    // استعادة جلسة الإدارة إذا كانت سارية ولم يقم بالخروج
    try {
        const rawAdmin = localStorage.getItem('center_admin_session');
        if (rawAdmin) {
            const parsed = JSON.parse(rawAdmin);
            if (parsed && parsed.role === 'admin' && parsed.exp && Date.now() < parsed.exp && role !== 'student') {
                const restoredTier = parsed.tier || 'secretary';
                sessionStorage.setItem('userRole', 'admin');
                sessionStorage.setItem('adminTier', restoredTier);
                enterDashboard('admin', restoredTier);
                if (authParam === 'master' && restoredTier !== 'master') {
                    showToast("⚠️ هذه الصفحة مخصصة للإدارة العليا (Master) فقط.", "warning");
                }
                return;
            }
        }
    } catch (_) {}

    if (role === 'student' && !authRequired) {
        enterDashboard('student');
    } else {
        showWelcomeScreen();
        if (authRequired) {
            openAdminLoginModal();
            showToast(authParam === 'master'
                ? "يجب تسجيل دخول الإدارة العليا (Master) للوصول إلى هذه الصفحة."
                : "يجب تسجيل دخول الإدارة أولاً للوصول إلى هذه الصفحة.", "warning");
        }
    }
}

function showWelcomeScreen() {
    const welcome = document.getElementById('welcomeScreen');
    const mainApp = document.getElementById('mainAppScreen');
    const modal = document.getElementById('adminLoginModal');
    
    if (welcome) welcome.style.display = 'block';
    if (mainApp) mainApp.style.display = 'none';
    if (modal) modal.style.display = 'none';
}

function loginAsStudent() {
    sessionStorage.setItem('userRole', 'student');
    enterDashboard('student');
    showToast("مرحباً بك! تم الدخول كطالب لدفع المصروفات.", "info");
}

function openAdminLoginModal() {
    // إذا كانت جلسة الـ 14 يوم لا تزال سارية، يدخل مباشرة بدون إعادة طلب كلمة المرور
    try {
        const rawAdmin = localStorage.getItem('center_admin_session');
        if (rawAdmin) {
            const parsed = JSON.parse(rawAdmin);
            if (parsed && parsed.role === 'admin' && parsed.exp && Date.now() < parsed.exp) {
                const restoredTier = parsed.tier || 'secretary';
                sessionStorage.setItem('userRole', 'admin');
                sessionStorage.setItem('adminTier', restoredTier);
                enterDashboard('admin', restoredTier);
                showToast(restoredTier === 'master'
                    ? "مرحباً بعودتك! تم استعادة جلسة الإدارة العليا تلقائياً."
                    : "مرحباً بعودتك! تم استعادة جلسة السكرتارية تلقائياً.", "success");
                return;
            }
        }
    } catch (_) {}

    const modal = document.getElementById('adminLoginModal');
    if (modal) {
        modal.style.display = 'flex';
        const userInput = document.getElementById('adminUsername');
        if (userInput) userInput.focus();
    }
}

function closeAdminLoginModal() {
    const modal = document.getElementById('adminLoginModal');
    if (modal) modal.style.display = 'none';
    const pwdInput = document.getElementById('adminPassword');
    if (pwdInput) pwdInput.value = '';
}

/* ===================================================
   إدارة نوافذ الدفع الإلكتروني (انستا باي وفودافون كاش)
   =================================================== */
function calculateCurrentRequiredTotal() {
    if (isMultiTeacherMode) {
        let total = 0;
        currentStudentTeachers.forEach((_, idx) => {
            const check = document.getElementById(`teacherCheck_${idx}`);
            const amountInput = document.getElementById(`teacherAmount_${idx}`);
            if (check && check.checked && amountInput && amountInput.value) {
                const amt = parseFloat(toEnglishNumerals(amountInput.value));
                if (!isNaN(amt)) total += amt;
            }
        });
        return total;
    } else {
        const amtInput = document.getElementById("amount");
        if (amtInput && amtInput.value) {
            const amt = parseFloat(toEnglishNumerals(amtInput.value));
            return isNaN(amt) ? 0 : amt;
        }
        return 0;
    }
}

function openInstapayModal() {
    const modal = document.getElementById('instapayModal');
    if (modal) {
        const reqEl = document.getElementById('instapayRequiredAmount');
        if (reqEl) {
            const total = calculateCurrentRequiredTotal();
            reqEl.textContent = total > 0 ? `${total.toLocaleString('en-US')} ج.م` : "غير محدد بعد";
        }
        modal.style.display = 'flex';
    }
}

function closeInstapayModal() {
    const modal = document.getElementById('instapayModal');
    if (modal) modal.style.display = 'none';
}

function copyInstapayValue(val, iconId, textId, label) {
    navigator.clipboard.writeText(val).then(() => {
        const copyIcon = document.getElementById(iconId);
        const copyText = document.getElementById(textId);
        if (copyIcon && copyText) {
            copyIcon.className = 'fa-solid fa-check';
            copyText.textContent = 'تم النسخ';
            setTimeout(() => {
                copyIcon.className = 'fa-solid fa-copy';
                copyText.textContent = 'نسخ';
            }, 2500);
        }
        showToast(`تم نسخ ${label} بنجاح!`, "success");
    }).catch(() => {
        showToast(`${label}: ${val}`, "info");
    });
}

function confirmInstapayAndClose() {
    closeInstapayModal();
    showToast("تم تأكيد الدفع عبر انستا باي! يرجى رفع صورة إيصال التحويل لحفظ المعاملة.", "info");
    const receiptInput = document.getElementById('receiptFile');
    if (receiptInput) {
        receiptInput.focus();
        receiptInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
}

function openVodafoneModal() {
    const modal = document.getElementById('vodafoneModal');
    if (modal) {
        // تحديث إجمالي المبلغ المطلوب دفعه في النافذة
        const reqEl = document.getElementById('vodafoneRequiredAmount');
        if (reqEl) {
            const total = calculateCurrentRequiredTotal();
            reqEl.textContent = total > 0 ? `${total.toLocaleString('en-US')} ج.م` : "غير محدد بعد";
        }
        modal.style.display = 'flex';
    }
}

function closeVodafoneModal() {
    const modal = document.getElementById('vodafoneModal');
    if (modal) modal.style.display = 'none';
}

function copyVodafoneNumber() {
    const num = "01010692410";
    navigator.clipboard.writeText(num).then(() => {
        const copyIcon = document.getElementById('copyIcon');
        const copyText = document.getElementById('copyText');
        if (copyIcon && copyText) {
            copyIcon.className = 'fa-solid fa-check';
            copyText.textContent = 'تم النسخ';
            setTimeout(() => {
                copyIcon.className = 'fa-solid fa-copy';
                copyText.textContent = 'نسخ';
            }, 2500);
        }
        showToast("تم نسخ رقم فودافون كاش بنجاح!", "success");
    }).catch(() => {
        showToast("رقم التحويل: 01010692410", "info");
    });
}

function confirmPaymentAndClose() {
    closeVodafoneModal();
    showToast("تم تأكيد الدفع! يرجى رفع صورة إيصال التحويل لحفظ المعاملة.", "info");
    const receiptInput = document.getElementById('receiptFile');
    if (receiptInput) {
        receiptInput.focus();
        receiptInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
}

function handleModalOverlayClick(e, modalId) {
    if (e.target && e.target.id === modalId) {
        document.getElementById(modalId).style.display = 'none';
    }
}

function togglePasswordVisibility() {
    const pwdInput = document.getElementById('adminPassword');
    const icon = document.getElementById('pwdToggleIcon');
    if (pwdInput && icon) {
        if (pwdInput.type === 'password') {
            pwdInput.type = 'text';
            icon.className = 'fa-solid fa-eye-slash';
        } else {
            pwdInput.type = 'password';
            icon.className = 'fa-solid fa-eye';
        }
    }
}

const ADMIN_LOCKOUT_KEY = "center_admin_login_guard";
const _AUTH_HASHES = {
    master: "f56edbc2f0abda4516890c500e22d9cf5759a6d3d8f429699d456cb2b764accb",
    secretary: "6fb568d34923ff6aed85b2b11d55b5e8afafc927787d301279b401bf7a10498f"
};

function hasInjectionPayload(str) {
    if (!str || typeof str !== 'string') return false;
    if (str.length > 48) return true;
    const dangerous = /([<>'"`;\\\0]|--|\/\*|\*\/|<script|javascript:|on\w+\s*=|eval\s*\(|alert\s*\(|document\.|window\.)/i;
    return dangerous.test(str);
}

async function sha256Hex(text) {
    const data = new TextEncoder().encode(text);
    const buf = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function getAdminLoginGuard() {
    try {
        const raw = localStorage.getItem(ADMIN_LOCKOUT_KEY);
        if (raw) return JSON.parse(raw);
    } catch (_) {}
    return { fails: 0, lockedUntil: 0 };
}

function saveAdminLoginGuard(state) {
    try { localStorage.setItem(ADMIN_LOCKOUT_KEY, JSON.stringify(state)); } catch (_) {}
}

let adminLockoutInterval = null;
function startAdminLockoutTimer(lockedUntil) {
    if (adminLockoutInterval) clearInterval(adminLockoutInterval);
    const modalCard = document.getElementById("adminModalCard");
    if (!modalCard) return;

    let box = document.getElementById("adminLoginLockoutBox");
    if (!box) {
        box = document.createElement("div");
        box.id = "adminLoginLockoutBox";
        box.style.cssText = "margin:10px 0;padding:10px 12px;border-radius:10px;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;font-size:13px;font-weight:700;text-align:center;";
        const btn = modalCard.querySelector('button[type="submit"], .btn-admin, .btn-indigo, .btn-primary');
        if (btn && btn.parentNode) btn.parentNode.insertBefore(box, btn);
        else modalCard.appendChild(box);
    }

    const submitBtn = modalCard.querySelector('button[type="submit"], .btn-admin, .btn-indigo, .btn-primary');
    const tick = () => {
        const remaining = Math.ceil((lockedUntil - Date.now()) / 1000);
        if (remaining <= 0) {
            clearInterval(adminLockoutInterval);
            adminLockoutInterval = null;
            box.style.display = "none";
            if (submitBtn) submitBtn.disabled = false;
            return;
        }
        box.style.display = "block";
        box.textContent = `⛔ تم تجاوز 5 محاولات خاطئة — يرجى الانتظار ${remaining} ثانية قبل المحاولة مجدداً.`;
        if (submitBtn) submitBtn.disabled = true;
    };
    tick();
    adminLockoutInterval = setInterval(tick, 1000);
}

async function handleAdminLogin(event) {
    if (event) event.preventDefault();

    const guard = getAdminLoginGuard();
    if (guard.lockedUntil && Date.now() < guard.lockedUntil) {
        const secs = Math.ceil((guard.lockedUntil - Date.now()) / 1000);
        showToast(`⛔ تم قفل الدخول مؤقتاً لكثرة المحاولات الخاطئة. انتظر ${secs} ثانية.`, "danger");
        return;
    }

    const userInput = document.getElementById('adminUsername');
    const pwdInput = document.getElementById('adminPassword');
    const username = userInput ? userInput.value.trim() : '';
    const password = pwdInput ? pwdInput.value.trim() : '';

    if (hasInjectionPayload(username) || hasInjectionPayload(password) || !/^[a-zA-Z0-9_.\-]{2,32}$/.test(username)) {
        if (userInput) userInput.value = '';
        if (pwdInput) pwdInput.value = '';
        showToast("⚠️ محاولة إدخال غير صالحة أو رموز محظورة! تم رفض الطلب.", "danger");
        return;
    }

    const uname = username.toLowerCase();
    let tier = null;
    try {
        const pwdHash = await sha256Hex(password);
        if (uname === 'master' && pwdHash === _AUTH_HASHES.master) {
            tier = 'master';
        } else if (uname === 'student' && pwdHash === _AUTH_HASHES.secretary) {
            tier = 'secretary';
        }
    } catch (_) {
        showToast("⚠️ المتصفح لا يدعم التشفير الآمن المطلوب لتسجيل الدخول.", "danger");
        return;
    }

    if (tier) {
        saveAdminLoginGuard({ fails: 0, lockedUntil: 0 });
        const remember14El = document.getElementById('rememberAdmin14Days');
        const remember14 = remember14El ? remember14El.checked : false;
        const durationMs = remember14 ? (14 * 24 * 60 * 60 * 1000) : (12 * 60 * 60 * 1000);

        closeAdminLoginModal();
        sessionStorage.setItem('userRole', 'admin');
        sessionStorage.setItem('adminTier', tier);
        localStorage.setItem('center_admin_session', JSON.stringify({
            role: 'admin',
            tier: tier,
            remembered: remember14,
            exp: Date.now() + durationMs
        }));
        enterDashboard('admin', tier);
        const roleTitle = tier === 'master' ? 'الإدارة العليا (Master)' : 'السكرتارية';
        showToast(remember14 ? `تم تسجيل الدخول بنجاح كـ ${roleTitle}! سيتم تذكرك لمدة 14 يوم.` : `تم تسجيل الدخول بنجاح! مرحباً بـ ${roleTitle}.`, "success");
    } else {
        const nextFails = (guard.fails || 0) + 1;
        const lockedUntil = nextFails >= 5 ? (Date.now() + 30000) : 0;
        saveAdminLoginGuard({ fails: lockedUntil ? 0 : nextFails, lockedUntil });
        if (lockedUntil) startAdminLockoutTimer(lockedUntil);

        const modalCard = document.getElementById('adminModalCard');
        if (modalCard) {
            modalCard.classList.remove('shake');
            void modalCard.offsetWidth; // إعادة تشغيل الأنيميشن
            modalCard.classList.add('shake');
        }
        showToast(lockedUntil
            ? "⛔ تم تجاوز 5 محاولات خاطئة! تم حظر الدخول لمدة 30 ثانية."
            : `خطأ: اسم المستخدم أو كلمة المرور غير صحيحة! (المتبقي ${5 - nextFails} محاولات)`, "danger");
        if (pwdInput) {
            pwdInput.value = '';
            pwdInput.focus();
        }
    }
}

function enterDashboard(role, adminTier = null) {
    const welcome = document.getElementById('welcomeScreen');
    const mainApp = document.getElementById('mainAppScreen');
    const roleBadge = document.getElementById('userRoleBadge');

    if (welcome) welcome.style.display = 'none';
    if (mainApp) mainApp.style.display = 'block';

    const effectiveTier = adminTier || sessionStorage.getItem('adminTier') || 'secretary';
    const adminSections = document.querySelectorAll('.admin-only');
    const masterSections = document.querySelectorAll('.master-only');
    const receiptBadge = document.getElementById('receiptRequiredBadge');
    const receiptInput = document.getElementById('receiptFile');

    if (role === 'student') {
        adminSections.forEach(sec => sec.style.display = 'none');

        if (roleBadge) {
            roleBadge.innerHTML = '<span class="user-role-badge badge-student"><i class="fa-solid fa-user-graduate"></i> وضع الطالب</span>';
        }
    } else if (role === 'admin') {
        adminSections.forEach(sec => {
            if (sec.classList.contains('flex-row')) {
                sec.style.display = 'flex';
            } else {
                sec.style.display = 'block';
            }
        });

        // إخفاء أقسام الإدارة العليا عن السكرتارية
        if (effectiveTier !== 'master') {
            masterSections.forEach(sec => sec.style.display = 'none');
        }

        if (roleBadge) {
            roleBadge.innerHTML = effectiveTier === 'master'
                ? '<span class="user-role-badge badge-admin"><i class="fa-solid fa-crown"></i> الإدارة العليا (Master)</span>'
                : '<span class="user-role-badge badge-admin"><i class="fa-solid fa-user-shield"></i> لوحة السكرتارية</span>';
        }
    }

    // رفع صورة الإيصال متطلب أساسي للجميع (طالب وإدارة)
    if (receiptBadge) {
        receiptBadge.textContent = '(مطلوب - إجباري)';
        receiptBadge.style.color = '#ef4444';
    }
    if (receiptInput) {
        receiptInput.required = true;
    }

    // تحميل المعلمين والطلاب من الشيت وتعيين الوقت الحالي
    loadTeachers();
    loadStudentsDatabase();
    preloadTransactionsCache();
    if (role === 'student') {
        preloadPendingCache();
    }
    initStudentAutocomplete();
    setDefaultDateTime();
    if (role === 'admin' && effectiveTier === 'master') {
        initMasterTeachersPortalSection();
    }
    if (typeof window.renderEnterpriseTopNav === 'function') window.renderEnterpriseTopNav();
    if (typeof window.refreshFinancialPrivacyUI === 'function') window.refreshFinancialPrivacyUI();
}

function logout() {
    sessionStorage.removeItem('userRole');
    sessionStorage.removeItem('adminTier');
    localStorage.removeItem('center_admin_session');
    if (typeof window.renderEnterpriseTopNav === 'function') window.renderEnterpriseTopNav();
    showWelcomeScreen();
    if (typeof window.refreshFinancialPrivacyUI === 'function') window.refreshFinancialPrivacyUI();
    showToast("تم تسجيل الخروج بنجاح والعودة للرئيسية.", "info");
}

/* ===================================================
   دوال الواجهة ومعالجة البيانات
   =================================================== */
function showLoading(show) {
    const overlay = document.getElementById("loadingOverlay");
    if (overlay) {
        overlay.style.display = show ? "flex" : "none";
    }
}

// ضبط الوقت والتاريخ الحاليين تلقائياً عند فتح الصفحة
function setDefaultDateTime() {
    const dateInput = document.getElementById("dateTime");
    if (dateInput && !dateInput.value) {
        const now = new Date();
        now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
        dateInput.value = now.toISOString().slice(0, 16);
    }
    const clearMonthEl = document.getElementById("clearMonthInput");
    if (clearMonthEl && !clearMonthEl.value) {
        const now = new Date();
        clearMonthEl.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    }
}

function updateGrades(catId, gradeId) {
    const cat = document.getElementById(catId).value;
    const select = document.getElementById(gradeId);
    select.innerHTML = '<option value="">-- اختر الصف أولاً --</option>';
    if (cat && gradesData[cat]) {
        gradesData[cat].forEach(g => {
            select.appendChild(new Option(g, g));
        });
    }
}

let allTeachersList = [];
let allStudentsList = [];
// هياكل بيانات وفهارس سريعة O(1) للبحث اللحظي
let _studentsMetaIndex = new Map(); // key: normName_cat_grade -> [items]
let _studentsNormList = []; // [ { ...item, normName: string } ]

function rebuildStudentsIndex() {
    _studentsMetaIndex.clear();
    _studentsNormList = [];

    for (let i = 0; i < allStudentsList.length; i++) {
        const item = allStudentsList[i];
        const norm = normalizeArabicName(item.studentName);
        const cat = (item.category || '').trim();
        const grd = (item.grade || '').trim();

        _studentsNormList.push({
            ...item,
            normName: norm
        });

        const key = `${norm}___${cat}___${grd}`;
        if (!_studentsMetaIndex.has(key)) {
            _studentsMetaIndex.set(key, []);
        }
        _studentsMetaIndex.get(key).push(item);
    }
}

function populateTeacherSelects(list) {
    const selects = [
        document.getElementById("teacherSelect"),
        document.getElementById("clearTeacherSelect"),
        document.getElementById("deleteTeacherSelect"),
        document.getElementById("portalTeacherSelect")
    ];
    selects.forEach(s => {
        if (s) {
            const currentVal = s.value;
            s.innerHTML = '<option value="">-- اختر المعلم --</option>';
            list.forEach(t => s.add(new Option(t, t)));
            if (currentVal && list.includes(currentVal)) s.value = currentVal;
        }
    });
}

async function loadTeachers(forceRefresh = false) {
    // 1. استخدام الكاش المحلي فوراً (0 ثانية انتظار)
    const cached = localStorage.getItem('center_teachers_cache');
    if (cached) {
        try {
            allTeachersList = JSON.parse(cached);
            populateTeacherSelects(allTeachersList);
        } catch(_) {}
    }

    // إذا لم تكن البيانات بالكاش أو طُلب التحديث الصريح، نظهر مؤشر خفيف
    const needSpinner = (!cached || forceRefresh) && allTeachersList.length === 0;
    if (needSpinner) showLoading(true);

    try {
        const res = await fetch(`${SCRIPT_URL}?t=${Date.now()}`);
        const teachers = await res.json();
        if (Array.isArray(teachers) && teachers.length > 0) {
            allTeachersList = teachers;
            localStorage.setItem('center_teachers_cache', JSON.stringify(allTeachersList));
            populateTeacherSelects(allTeachersList);
        }
    } catch (e) {
        if (allTeachersList.length === 0) {
            showToast("تعذر جلب قائمة المعلمين حالياً، جاري استخدام البيانات المحفوظة.", "warning");
        }
    } finally {
        if (needSpinner) showLoading(false);
    }
}

/* ===================================================
   تحميل قاعدة بيانات الطلاب للإكمال التلقائي
   =================================================== */
async function loadStudentsDatabase(forceRefresh = false) {
    // محاولة جلبها من التخزين المؤقت المحلي أولاً لسرعة الاستجابة
    const cached = localStorage.getItem('center_students_db_cache');
    if (cached) {
        try {
            allStudentsList = JSON.parse(cached);
            rebuildStudentsIndex();
        } catch(_) {}
    }

    try {
        const cacheBuster = forceRefresh ? `&t=${Date.now()}` : `?t=${Date.now()}`;
        const fetchUrl = STUDENTS_DB_URL.includes('?') ? `${STUDENTS_DB_URL}&t=${Date.now()}` : `${STUDENTS_DB_URL}?t=${Date.now()}`;
        const res = await fetch(fetchUrl);
        const data = await res.json();
        if (Array.isArray(data)) {
            allStudentsList = data.map((item, idx) => ({
                id: item.id || idx,
                studentName: (item.studentName || item.name || '').trim(),
                teacherName: (item.teacherName || item.teacher || '').trim(),
                category: (item.category || '').trim(),
                grade: (item.grade || '').trim()
            })).filter(s => s.studentName);

            rebuildStudentsIndex();
            localStorage.setItem('center_students_db_cache', JSON.stringify(allStudentsList));
        }
    } catch (e) {
        console.warn("Could not fetch remote students database, using cached/local if available", e);
    }
}

/* ===================================================
   إدارة واجهة تحصيل الطلاب المتعددين للمعلمين (Multi-Teacher Payment Logic)
   =================================================== */
let currentStudentTeachers = []; // قائمة مدرسي الطالب المختار
let isMultiTeacherMode = false;  // حالة تفعيل التحصيل المجمع
let currentSelectedStudentMeta = null; // بيانات الطالب المختار المحددة بدقة { studentName, category, grade }

/**
 * جلب جميع المدرسين المسجلين لطالب معين بدقة:
 * المطابقة تتم بناءً على: (اسم الطالب + الفئة الدراسية + الصف الدراسي)
 * لمنع تداخل الطلاب المتشابهين في الأسماء عبر المراحل والصفوف المختلفة
 */
function getTeachersForStudent(studentName, category, grade) {
    if (!studentName) return [];
    const norm = normalizeArabicName(studentName);
    const normCat = (category || '').trim();
    const normGrd = (grade || '').trim();

    // فحص الفهرس المباشر O(1) لو البيانات محددة
    if (normCat && normGrd) {
        const key = `${norm}___${normCat}___${normGrd}`;
        if (_studentsMetaIndex.has(key)) {
            const list = _studentsMetaIndex.get(key);
            const uniqueMap = new Map();
            for (let i = 0; i < list.length; i++) {
                const item = list[i];
                const t = (item.teacherName || '').trim();
                if (t && !uniqueMap.has(t)) {
                    uniqueMap.set(t, item);
                }
            }
            return Array.from(uniqueMap.values());
        }
    }

    // بحث سريع عبر الفهرس المطبع _studentsNormList
    const targetList = _studentsNormList.length ? _studentsNormList : allStudentsList;
    const uniqueMap = new Map();

    for (let i = 0; i < targetList.length; i++) {
        const s = targetList[i];
        const sNorm = s.normName || normalizeArabicName(s.studentName);
        if (sNorm !== norm) continue;
        if (normCat && (s.category || '').trim() !== normCat) continue;
        if (normGrd && (s.grade || '').trim() !== normGrd) continue;

        const t = (s.teacherName || '').trim();
        if (t && !uniqueMap.has(t)) {
            uniqueMap.set(t, s);
        }
    }
    return Array.from(uniqueMap.values());
}

/**
 * عرض كروت المدرسين التفاعلية عند اختيار الطالب المحدد (اسماً وفئةً وصفاً)
 */
function setupStudentTeachersUI(studentName, category, grade) {
    const multiContainer = document.getElementById("multiTeachersContainer");
    const singleSection = document.getElementById("singleTeacherSection");
    const manualSwitchRow = document.getElementById("manualSwitchBackRow");
    const countBadge = document.getElementById("multiTeacherCountBadge");
    const listEl = document.getElementById("multiTeachersList");
    
    if (!multiContainer || !listEl) return;

    currentSelectedStudentMeta = { studentName, category, grade };
    currentStudentTeachers = getTeachersForStudent(studentName, category, grade);

    // إذا كان الطالب مسجلاً لدى أكثر من مدرس في هذه المرحلة والصف
    if (currentStudentTeachers.length > 1) {
        isMultiTeacherMode = true;
        multiContainer.style.display = "block";
        if (singleSection) singleSection.style.display = "none";
        if (manualSwitchRow) manualSwitchRow.style.display = "none";
        if (countBadge) countBadge.textContent = `${currentStudentTeachers.length} معلمين • (${category} - ${grade})`;

        // رسم كروت المعلمين
        renderMultiTeacherCards(currentStudentTeachers);
        updateMultiPaymentSummary();
    } else if (currentStudentTeachers.length === 1) {
        // إذا كان مسجلاً لدى مدرس واحد فقط: تفعيل النمط الفردي وتعبئة بياناته تلقائياً
        isMultiTeacherMode = false;
        multiContainer.style.display = "none";
        if (singleSection) singleSection.style.display = "block";
        if (manualSwitchRow) manualSwitchRow.style.display = "none";

        const single = currentStudentTeachers[0];
        fillSingleTeacherFields(single.teacherName, single.category || category, single.grade || grade);
    } else {
        // طالب غير مسجل مسبقاً (زائر): الاعتماد على النمط الفردي
        isMultiTeacherMode = false;
        multiContainer.style.display = "none";
        if (singleSection) singleSection.style.display = "block";
        if (manualSwitchRow) manualSwitchRow.style.display = "none";

        if (category || grade) {
            fillSingleTeacherFields("", category, grade);
        }
    }
}

/**
 * إلغاء الدفع الجماعي والرجوع فوراً للدفع الفردي مع تعبئة بيانات الطالب والمدرس الأول
 */
function cancelMultiAndReturnToSingle() {
    isMultiTeacherMode = false;
    const multiContainer = document.getElementById("multiTeachersContainer");
    const singleSection = document.getElementById("singleTeacherSection");
    const manualSwitchRow = document.getElementById("manualSwitchBackRow");
    const backCount = document.getElementById("backToTeachersCount");

    if (multiContainer) multiContainer.style.display = "none";
    if (singleSection) singleSection.style.display = "block";
    
    // إتاحة زر الرجوع للدفع الجماعي إن رغب
    if (manualSwitchRow) {
        manualSwitchRow.style.display = "flex";
        if (backCount) backCount.textContent = currentStudentTeachers.length;
    }

    // تعبئة الفئة والصف الدراسي للطالب تلقائياً في القسم الفردي
    if (currentSelectedStudentMeta) {
        fillSingleTeacherFields(
            (currentStudentTeachers.length > 0 ? currentStudentTeachers[0].teacherName : ""),
            currentSelectedStudentMeta.category,
            currentSelectedStudentMeta.grade
        );
    }

    showToast("تم إلغاء الدفع الجماعي والتحويل للدفع الفردي.", "info");
}

/**
 * تعبئة حقول المعلم الفردي
 */
function fillSingleTeacherFields(teacherName, category, grade) {
    if (teacherName) {
        const teacherSel = document.getElementById("teacherSelect");
        if (teacherSel) {
            let found = Array.from(teacherSel.options).some(o => o.value === teacherName);
            if (!found) {
                teacherSel.add(new Option(teacherName, teacherName));
            }
            teacherSel.value = teacherName;
        }
    }

    if (category) {
        const catSel = document.getElementById("categorySelect");
        if (catSel) {
            catSel.value = category;
            updateGrades('categorySelect', 'gradeSelect');
        }
    }

    if (grade) {
        const gradeSel = document.getElementById("gradeSelect");
        if (gradeSel) {
            gradeSel.value = grade;
        }
    }
}

function getPaymentMonthStatusForTeacher(studentName, teacherName, category, grade, dateStr, checkPendingToo = false) {
    const normStudent = normalizeArabicName(studentName || "");
    const normTeacher = normalizeArabicName(teacherName || "");
    if (!normStudent || !normTeacher) return null;

    const normCat = normalizeArabicName(category || "");
    const normGrd = normalizeGradeClient(grade || "");
    const targetMonth = extractYearMonthClient(dateStr, true);

    const txs = _txCache.data;
    if (Array.isArray(txs)) {
        for (let i = 0; i < txs.length; i++) {
            const row = txs[i];
            const rStudent = normalizeArabicName(row.studentName || row['اسم الطالب'] || "");
            const rTeacher = normalizeArabicName(row.teacherName || row['المعلم'] || "");
            if (rStudent !== normStudent || rTeacher !== normTeacher) continue;

            const rCat = normalizeArabicName(row.category || row['الفئة'] || "");
            const rGrd = normalizeGradeClient(row.grade || row['الصف'] || "");
            if (normCat && rCat && rCat !== normCat) continue;
            if (normGrd && rGrd && rGrd !== normGrd) continue;

            const rMonth = extractYearMonthClient(row.date || row['التاريخ'] || "", false);
            if (rMonth && rMonth === targetMonth) {
                return { type: "paid", month: targetMonth };
            }
        }
    }

    if (checkPendingToo && Array.isArray(_pendingCache.data)) {
        for (let j = 0; j < _pendingCache.data.length; j++) {
            const p = _pendingCache.data[j];
            const pStatus = (p.status || "معلق").trim();
            if (pStatus !== "معلق" && pStatus !== "") continue;
            if (normalizeArabicName(p.studentName || "") !== normStudent) continue;

            const pCat = normalizeArabicName(p.category || "");
            const pGrd = normalizeGradeClient(p.grade || "");
            if (normCat && pCat && pCat !== normCat) continue;
            if (normGrd && pGrd && pGrd !== normGrd) continue;

            const pMonth = extractYearMonthClient(p.date || "", false);
            if (!pMonth || pMonth !== targetMonth) continue;

            const pTeachers = [];
            if (Array.isArray(p.items) && p.items.length > 0) {
                p.items.forEach(it => { if (it && it.teacherName) pTeachers.push(normalizeArabicName(it.teacherName)); });
            } else if (p.teachers) {
                p.teachers.split(/[،,]/).forEach(t => { if (t && t.trim()) pTeachers.push(normalizeArabicName(t)); });
            }
            if (pTeachers.includes(normTeacher)) {
                return { type: "pending", month: targetMonth };
            }
        }
    }

    return null;
}

/**
 * رسم بطاقات المعلمين بالـ HTML مع تمييز وحماية المعلمين المدفوع لهم مسبقاً في نفس الشهر
 */
function renderMultiTeacherCards(teachers) {
    const listEl = document.getElementById("multiTeachersList");
    if (!listEl) return;

    const studentName = displayNormalizedName((document.getElementById("studentName")?.value || "").trim());
    const dateVal = document.getElementById("dateTime")?.value || "";
    const isStudentRole = (sessionStorage.getItem('userRole') || 'student') === 'student';

    let alreadyPaidCount = 0;

    listEl.innerHTML = teachers.map((item, idx) => {
        const payStatus = getPaymentMonthStatusForTeacher(
            studentName,
            item.teacherName,
            item.category || '',
            item.grade || '',
            dateVal,
            isStudentRole
        );
        const isLocked = !!payStatus;
        if (isLocked) alreadyPaidCount++;

        const badgeHtml = payStatus
            ? (payStatus.type === 'paid'
                ? `<span style="display:inline-block;margin-right:6px;padding:2px 8px;border-radius:999px;font-size:0.75rem;font-weight:700;background:#dcfce7;color:#15803d;">✅ مدفوع لشهر ${payStatus.month}</span>`
                : `<span style="display:inline-block;margin-right:6px;padding:2px 8px;border-radius:999px;font-size:0.75rem;font-weight:700;background:#fef3c7;color:#b45309;">⏳ طلب معلق لشهر ${payStatus.month}</span>`)
            : '';

        return `
        <div class="teacher-pay-card ${isLocked ? '' : 'active'}" id="teacherCard_${idx}" style="${isLocked ? 'opacity:0.65;background:rgba(148,163,184,0.12);' : ''}">
            <div class="teacher-pay-info">
                <input type="checkbox" id="teacherCheck_${idx}" class="teacher-check-input" ${isLocked ? 'disabled' : 'checked'} onchange="handleTeacherCheckChange(${idx})">
                <div class="teacher-details">
                    <span class="teacher-name-txt"><i class="fa-solid fa-chalkboard-user"></i> أ/ ${item.teacherName} ${badgeHtml}</span>
                    <span class="teacher-grade-tag"><b>${item.category || 'غير محدد'}</b> • (${item.grade || 'غير محدد'})</span>
                </div>
            </div>
            <div class="teacher-pay-amount-box">
                <input type="text" id="teacherAmount_${idx}" placeholder="${isLocked ? 'مدفوع' : 'المبلغ'}" value="" inputmode="numeric" ${isLocked ? 'disabled' : ''}
                       data-teacher="${item.teacherName}" 
                       data-category="${item.category || ''}" 
                       data-grade="${item.grade || ''}"
                       oninput="convertAmountToEnglish(this); updateMultiPaymentSummary();">
                <span class="currency-label">جنيه</span>
            </div>
        </div>
    `;
    }).join('');

    if (typeof updateMultiPaymentSummary === 'function') {
        updateMultiPaymentSummary();
    }

    if (alreadyPaidCount === teachers.length && teachers.length > 0) {
        showToast("⚠️ هذا الطالب مسجل له دفع بالفعل لجميع المعلمين في هذا الشهر!", "warning");
    } else {
        const quickAmount = document.getElementById("quickUnifiedAmount");
        if (quickAmount) quickAmount.focus();
    }
}

/**
 * عند تغيير حالة الـ Checkbox لمعلم
 */
function handleTeacherCheckChange(idx) {
    const check = document.getElementById(`teacherCheck_${idx}`);
    const card = document.getElementById(`teacherCard_${idx}`);
    const amountInput = document.getElementById(`teacherAmount_${idx}`);

    if (check && card) {
        if (check.checked) {
            card.classList.add('active');
            if (amountInput) amountInput.disabled = false;
        } else {
            card.classList.remove('active');
            if (amountInput) {
                amountInput.disabled = true;
            }
        }
    }
    updateMultiPaymentSummary();
}

/**
 * تحديد أو إلغاء تحديد جميع المدرسين
 */
function toggleSelectAllTeachers(select) {
    currentStudentTeachers.forEach((_, idx) => {
        const check = document.getElementById(`teacherCheck_${idx}`);
        const card = document.getElementById(`teacherCard_${idx}`);
        const amountInput = document.getElementById(`teacherAmount_${idx}`);
        if (check && !check.disabled) {
            check.checked = select;
            if (card) {
                if (select) card.classList.add('active');
                else card.classList.remove('active');
            }
            if (amountInput) amountInput.disabled = !select;
        }
    });
    updateMultiPaymentSummary();
}

/**
 * تطبيق مبلغ موحد على جميع المدرسين المحددين بنقرة واحدة
 */
function applyUnifiedAmountToSelected() {
    const unifiedInput = document.getElementById("quickUnifiedAmount");
    const val = unifiedInput ? unifiedInput.value.trim() : "";
    if (!val || isNaN(val) || Number(val) <= 0) {
        showToast("يرجى إدخال مبلغ صحيح لتطبيقه على المعلمين!", "warning");
        if (unifiedInput) unifiedInput.focus();
        return;
    }

    let appliedCount = 0;
    currentStudentTeachers.forEach((_, idx) => {
        const check = document.getElementById(`teacherCheck_${idx}`);
        const amountInput = document.getElementById(`teacherAmount_${idx}`);
        if (check && check.checked && amountInput) {
            amountInput.value = val;
            appliedCount++;
        }
    });

    updateMultiPaymentSummary();
    showToast(`تم تطبيق مبلغ ${val} جنيه على (${appliedCount}) معلمين بنجاح.`, "info");
}

/**
 * تحديث شريط الملخص المالي اللحظي
 */
function updateMultiPaymentSummary() {
    let total = 0;
    let selectedCount = 0;

    currentStudentTeachers.forEach((_, idx) => {
        const check = document.getElementById(`teacherCheck_${idx}`);
        const amountInput = document.getElementById(`teacherAmount_${idx}`);
        if (check && check.checked) {
            selectedCount++;
            if (amountInput && amountInput.value) {
                const amt = parseFloat(toEnglishNumerals(amountInput.value));
                if (!isNaN(amt)) total += amt;
            }
        }
    });

    const countEl = document.getElementById("summarySelectedCount");
    const totalEl = document.getElementById("summaryTotalAmount");
    if (countEl) countEl.textContent = selectedCount;
    if (totalEl) totalEl.textContent = total.toLocaleString('en-US');
}

/**
 * التبديل اليدوي لاختيار مدرس فردي من القائمة العامة
 */
function switchToManualSingleTeacher() {
    isMultiTeacherMode = false;
    const multiContainer = document.getElementById("multiTeachersContainer");
    const singleSection = document.getElementById("singleTeacherSection");
    const manualSwitchRow = document.getElementById("manualSwitchBackRow");
    const backCount = document.getElementById("backToTeachersCount");

    if (multiContainer) multiContainer.style.display = "none";
    if (singleSection) singleSection.style.display = "block";
    if (manualSwitchRow) {
        manualSwitchRow.style.display = "flex";
        if (backCount) backCount.textContent = currentStudentTeachers.length;
    }
}

/**
 * العودة لقسم المعلمين المتعددين
 */
function reopenMultiTeachersSection() {
    if (currentStudentTeachers.length > 1) {
        isMultiTeacherMode = true;
        const multiContainer = document.getElementById("multiTeachersContainer");
        const singleSection = document.getElementById("singleTeacherSection");
        const manualSwitchRow = document.getElementById("manualSwitchBackRow");

        if (multiContainer) multiContainer.style.display = "block";
        if (singleSection) singleSection.style.display = "none";
        if (manualSwitchRow) manualSwitchRow.style.display = "none";
    }
}

/* ===================================================
   تفعيل نظام الإكمال التلقائي الذكي لاسم الطالب
   يفصل بين الطلاب المتشابهين في الاسم حسب الفئة والصف الدراسي
   =================================================== */
function initStudentAutocomplete() {
    const input = document.getElementById("studentName");
    const dropdown = document.getElementById("studentNameDropdown");
    if (!input || !dropdown) return;

    input.addEventListener("input", function() {
        const query = this.value.trim().toLowerCase();
        if (!query) {
            dropdown.style.display = "none";
            dropdown.innerHTML = "";
            return;
        }

        // تصفية الطلاب المطابقين لكلمة البحث بذكاء مع دعم الأسماء المركبة
        const normQuery = normalizeArabicName(query);
        
        // تجميع النتائج حسب المفتاح الفريد: (اسم الطالب + الفئة الدراسية + الصف الدراسي)
        // مع استخدام الفهرس المجهز مسبقاً لأعلى كفاءة وسرعة
        const studentsGroupMap = new Map();
        const targetList = _studentsNormList.length ? _studentsNormList : allStudentsList;

        for (let i = 0; i < targetList.length; i++) {
            const item = targetList[i];
            const normStudent = item.normName || normalizeArabicName(item.studentName);
            if (normStudent.includes(normQuery)) {
                const cat = (item.category || '').trim();
                const grd = (item.grade || '').trim();
                const uniqueStudentKey = `${normStudent}___${cat}___${grd}`;

                if (!studentsGroupMap.has(uniqueStudentKey)) {
                    studentsGroupMap.set(uniqueStudentKey, {
                        displayName: displayNormalizedName(item.studentName),
                        category: cat,
                        grade: grd,
                        records: []
                    });
                }
                studentsGroupMap.get(uniqueStudentKey).records.push(item);
            }
        }

        const groups = Array.from(studentsGroupMap.values());

        if (groups.length === 0) {
            dropdown.style.display = "none";
            dropdown.innerHTML = "";
            return;
        }

        // عرض أول 8 اقتراحات كحد أقصى لمنع ازدحام القائمة
        const topMatches = groups.slice(0, 8);
        dropdown.innerHTML = topMatches.map((group, idx) => {
            // المعلمون المسجلون مع هذا الطالب في هذه المرحلة والصف فقط
            const teachersText = group.records.map(r => r.teacherName).filter(Boolean).slice(0, 3).join('، ');
            const moreText = group.records.length > 3 ? '...' : '';
            const count = group.records.length;

            return `
            <div class="autocomplete-item" data-idx="${idx}">
                <div class="autocomplete-item-info">
                    <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                        <strong><i class="fa-solid fa-user-check" style="color: #10b981; margin-left: 6px;"></i>${highlightMatch(group.displayName, query)}</strong>
                        <span style="background: rgba(99,102,241,0.12); color: #6366f1; padding: 2px 8px; border-radius: 12px; font-weight: 700; font-size: 11px;">
                            ${count > 1 ? `<i class="fa-solid fa-users"></i> ${count} معلمين` : '<i class="fa-solid fa-user"></i> معلم واحد'}
                        </span>
                    </div>
                    <div style="display: flex; align-items: center; justify-content: space-between; margin-top: 3px; font-size: 12px;">
                        <span style="color: var(--text-muted);"><i class="fa-solid fa-chalkboard-user"></i> معلموه: <b style="color: var(--text-title);">${teachersText}${moreText}</b></span>
                        <span style="background: rgba(16,185,129,0.12); color: #059669; padding: 2px 8px; border-radius: 8px; font-weight: 700; font-size: 11.5px;">
                            <i class="fa-solid fa-graduation-cap"></i> ${group.category} - ${group.grade}
                        </span>
                    </div>
                </div>
                <i class="fa-solid fa-arrow-turn-down-left" style="color: #6366f1; font-size: 11px;"></i>
            </div>
            `;
        }).join('');

        dropdown.style.display = "block";

        // إضافة أحداث النقر لاختيار الطالب المحدد بمرحلته وصفه
        dropdown.querySelectorAll(".autocomplete-item").forEach(item => {
            item.addEventListener("click", function() {
                const selectedGroup = topMatches[parseInt(this.getAttribute("data-idx"))];
                if (!selectedGroup) return;

                input.value = selectedGroup.displayName;
                dropdown.style.display = "none";

                // تجهيز واجهة المعلمين للطالب المختار حصرًا في مرحلته وصفه الدراسي!
                setupStudentTeachersUI(selectedGroup.displayName, selectedGroup.category, selectedGroup.grade);
            });
        });
    });

    // إغلاق القائمة عند النقر خارجها
    document.addEventListener("click", function(e) {
        if (!input.contains(e.target) && !dropdown.contains(e.target)) {
            dropdown.style.display = "none";
        }
    });
}

function highlightMatch(text, query) {
    if (!query) return text;
    const regex = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
    return text.replace(regex, '<span style="color: #6366f1; text-decoration: underline; font-weight: 800;">$1</span>');
}

async function addTeacher() {
    const input = document.getElementById("newTeacherName");
    const name = input ? input.value.trim() : "";
    if (!name) {
        showToast("يرجى كتابة اسم المعلم أولاً!", "warning");
        if (input) input.focus();
        return;
    }
    showLoading(true);
    try {
        await fetch(SCRIPT_URL, {
            method: 'POST',
            body: JSON.stringify({ action: "addTeacher", teacherName: name })
        });
        showToast(`تمت إضافة الأستاذ/ ${name} بنجاح!`, "success");
        if (input) input.value = "";
        await loadTeachers();
    } catch (e) {
        showToast("حدث خطأ أثناء إضافة المعلم.", "danger");
    }
    showLoading(false);
}

// دالة حذف المعلم
async function deleteTeacher() {
    const select = document.getElementById("deleteTeacherSelect");
    const name = select ? select.value : "";
    if (!name) {
        showToast("يرجى اختيار المعلم المراد حذفه!", "warning");
        return;
    }

    if (confirm(`⚠️ تحذير خطير!\nهل أنت متأكد من حذف الأستاذ/ ${name} نهائياً؟\nسيتم مسح اسمه، وكل معاملاته، والصفحة الخاصة به من جوجل شيت.`)) {
        showLoading(true);
        try {
            await fetch(SCRIPT_URL, {
                method: 'POST',
                body: JSON.stringify({ action: "deleteTeacher", teacherName: name })
            });
            showToast(`تم حذف المعلم ${name} وجميع بياناته بنجاح!`, "success");
            await loadTeachers();
        } catch (e) {
            showToast("حدث خطأ أثناء محاولة الحذف.", "danger");
        }
        showLoading(false);
    }
}

/**
 * ضغط وتطبيع صورة الإيصال لتحويلها إلى JPEG خفيف (أقل من 250KB)
 * يضمن سرعة الرفع الفائقة بنسبة 100% ومنع أخطاء مهلة الخادم وحجم الحمولة
 */
/**
 * ضغط وتطبيع صورة الإيصال لتحويلها إلى JPEG خفيف وسريع جداً (80-120KB)
 * يضمن سرعة الرفع الفائقة في أقل من نصف ثانية
 */
function compressReceiptImage(file, maxDimension = 900, quality = 0.65) {
    return new Promise((resolve) => {
        if (!file) return resolve({ base64: "", mimeType: "", fileName: "" });

        const reader = new FileReader();
        reader.onerror = () => resolve({ base64: "", mimeType: "", fileName: "" });
        reader.onload = (e) => {
            const img = new Image();
            img.onerror = () => {
                const parts = (e.target.result || "").split(",");
                resolve({ base64: parts[1] || "", mimeType: file.type || "image/jpeg", fileName: file.name || "receipt.jpg" });
            };
            img.onload = () => {
                try {
                    let width = img.width;
                    let height = img.height;

                    if (width > maxDimension || height > maxDimension) {
                        if (width > height) {
                            height = Math.round((height * maxDimension) / width);
                            width = maxDimension;
                        } else {
                            width = Math.round((width * maxDimension) / height);
                            height = maxDimension;
                        }
                    }

                    const canvas = document.createElement("canvas");
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext("2d");
                    ctx.drawImage(img, 0, 0, width, height);

                    const dataUrl = canvas.toDataURL("image/jpeg", quality);
                    const base64 = dataUrl.split(",")[1];
                    const safeName = (file.name || "receipt.jpg").replace(/\.[^/.]+$/, "") + ".jpg";

                    resolve({ base64, mimeType: "image/jpeg", fileName: safeName });
                } catch (_) {
                    resolve({ base64: "", mimeType: "", fileName: "" });
                }
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    });
}

function extractYearMonthClient(rawDate, fallbackToCurrent = false) {
    if (!rawDate) {
        if (!fallbackToCurrent) return "";
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    }
    const str = String(rawDate)
        .replace(/[\u200E\u200F\u202A-\u202E\u061C]/g, '')
        .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 1632))
        .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 1776))
        .replace(/\([^\)]*\)/g, '')
        .trim();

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

    if (!fallbackToCurrent) return "";
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function normalizeGradeClient(g) {
    if (!g) return "";
    let s = normalizeArabicName(String(g).replace(/^(الصف|صف)\s+/g, '')).replace(/^ال/, '');
    s = s.replace(/^(اولى|اولي)$/, 'اول')
         .replace(/^(ثانىه|تانىه|ثانى|تانى)$/, 'ثانى')
         .replace(/^(ثالثه|تالته|ثالث|تالت)$/, 'ثالث')
         .replace(/^(رابعه)$/, 'رابع')
         .replace(/^(خامسه)$/, 'خامس')
         .replace(/^(سادسه)$/, 'سادس');
    return s;
}

// كاش سريع للمعاملات لتجنب إعادة تحميل الشيت بالكامل عند كل عملية تحصيل
const TX_LOCAL_CACHE_KEY = "center_txs_cache_v1";
let _txCache = { data: null, fetchedAt: 0, promise: null };
let _pendingCache = { data: null, fetchedAt: 0, promise: null };
let _isSubmittingTransaction = false;

(function hydrateTxCacheFromStorage() {
    try {
        const raw = localStorage.getItem(TX_LOCAL_CACHE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && Array.isArray(parsed.data)) {
                _txCache.data = parsed.data;
                _txCache.fetchedAt = parsed.fetchedAt || 0;
            }
        }
    } catch (_) {}
})();

function saveTxCacheToStorage(list) {
    try {
        if (!Array.isArray(list)) return;
        // حفظ آخر 2000 سجل فقط لتفادي امتلاء localStorage
        const trimmed = list.length > 2000 ? list.slice(-2000) : list;
        localStorage.setItem(TX_LOCAL_CACHE_KEY, JSON.stringify({ data: trimmed, fetchedAt: Date.now() }));
    } catch (_) {}
}

function preloadTransactionsCache(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && _txCache.data && (now - _txCache.fetchedAt) < 45000) {
        return Promise.resolve(_txCache.data);
    }
    if (_txCache.promise) return _txCache.promise;
    _txCache.promise = fetch(`${SCRIPT_URL}?action=getTransactions&t=${now}`)
        .then(r => r.json())
        .then(d => {
            const list = (d && Array.isArray(d.transactions)) ? d.transactions : (Array.isArray(d) ? d : null);
            if (Array.isArray(list)) {
                _txCache.data = list;
                _txCache.fetchedAt = Date.now();
                saveTxCacheToStorage(list);
            }
            return _txCache.data;
        })
        .catch(() => _txCache.data)
        .finally(() => { _txCache.promise = null; });
    return _txCache.promise;
}

function preloadPendingCache(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && _pendingCache.data && (now - _pendingCache.fetchedAt) < 30000) {
        return Promise.resolve(_pendingCache.data);
    }
    if (_pendingCache.promise) return _pendingCache.promise;
    _pendingCache.promise = fetch(`${PENDING_SCRIPT_URL}?action=getPendingTransactions&t=${now}`)
        .then(r => r.json())
        .then(d => {
            const list = (d && Array.isArray(d.pendingList)) ? d.pendingList : null;
            if (Array.isArray(list)) {
                _pendingCache.data = list;
                _pendingCache.fetchedAt = Date.now();
            }
            return _pendingCache.data;
        })
        .catch(() => _pendingCache.data)
        .finally(() => { _pendingCache.promise = null; });
    return _pendingCache.promise;
}

function appendToLocalTxCache(txItems) {
    if (!Array.isArray(_txCache.data) || !Array.isArray(txItems)) return;
    txItems.forEach(t => {
        if (t && t.studentName && t.teacherName) {
            _txCache.data.push({
                date: t.date || "",
                studentName: t.studentName,
                teacherName: t.teacherName,
                category: t.category || "",
                grade: t.grade || "",
                amount: t.amount || "0"
            });
        }
    });
    _txCache.fetchedAt = Date.now();
    saveTxCacheToStorage(_txCache.data);
}

function appendToLocalPendingCache(pendingItem) {
    if (!Array.isArray(_pendingCache.data) || !pendingItem) return;
    _pendingCache.data.push(pendingItem);
    _pendingCache.fetchedAt = Date.now();
}

/**
 * فحص التكرار الشهري بدقة ضد شيت التحصيل الأساسي (والطلبات المعلقة عند الطالب)
 * المفتاح الفريد: الطالب + المعلم + الفئة + الصف + الشهر
 */
async function filterAllowedTransactionsBeforeSubmit(txList, checkPendingToo = false) {
    try {
        const [existingTxs, pendingList] = await Promise.all([
            preloadTransactionsCache(false),
            checkPendingToo ? preloadPendingCache(false) : Promise.resolve([])
        ]);

        if (!Array.isArray(existingTxs)) {
            return { allowed: txList, duplicates: [] };
        }

        const allowed = [];
        const duplicates = [];

        for (const tx of txList) {
            const normStudent = normalizeArabicName(tx.studentName);
            const normTeacher = normalizeArabicName(tx.teacherName);
            const normCat = normalizeArabicName(tx.category || "");
            const normGrd = normalizeGradeClient(tx.grade || "");
            const targetMonth = extractYearMonthClient(tx.date, true);

            let dupReason = null;

            // 1) فحص شيت التحصيل الأساسي
            for (let i = 0; i < existingTxs.length; i++) {
                const row = existingTxs[i];
                const rStudent = normalizeArabicName(row.studentName || row['اسم الطالب'] || "");
                const rTeacher = normalizeArabicName(row.teacherName || row['المعلم'] || "");
                if (!rStudent || !rTeacher) continue;
                if (rStudent !== normStudent || rTeacher !== normTeacher) continue;

                const rCat = normalizeArabicName(row.category || row['الفئة'] || "");
                const rGrd = normalizeGradeClient(row.grade || row['الصف'] || "");
                if (normCat && rCat && rCat !== normCat) continue;
                if (normGrd && rGrd && rGrd !== normGrd) continue;

                const rMonth = extractYearMonthClient(row.date || row['التاريخ'] || "", false);
                if (rMonth && rMonth === targetMonth) {
                    dupReason = `الأستاذ/ ${tx.teacherName} (مدفوع مسبقاً لشهر ${targetMonth})`;
                    break;
                }
            }

            // 2) فحص الطلبات المعلقة (في وضع الطالب)
            if (!dupReason && checkPendingToo && Array.isArray(pendingList)) {
                for (let j = 0; j < pendingList.length; j++) {
                    const p = pendingList[j];
                    const pStatus = (p.status || "معلق").trim();
                    if (pStatus !== "معلق" && pStatus !== "") continue;
                    const pStudent = normalizeArabicName(p.studentName || "");
                    if (!pStudent || pStudent !== normStudent) continue;

                    const pCat = normalizeArabicName(p.category || "");
                    const pGrd = normalizeGradeClient(p.grade || "");
                    if (normCat && pCat && pCat !== normCat) continue;
                    if (normGrd && pGrd && pGrd !== normGrd) continue;

                    const pMonth = extractYearMonthClient(p.date || "", false);
                    if (!pMonth || pMonth !== targetMonth) continue;

                    const pTeachers = [];
                    if (Array.isArray(p.items) && p.items.length > 0) {
                        p.items.forEach(it => { if (it && it.teacherName) pTeachers.push(normalizeArabicName(it.teacherName)); });
                    } else if (p.teachers) {
                        p.teachers.split(/[،,]/).forEach(t => { if (t && t.trim()) pTeachers.push(normalizeArabicName(t)); });
                    }

                    if (pTeachers.includes(normTeacher)) {
                        dupReason = `الأستاذ/ ${tx.teacherName} (يوجد طلب معلق قيد المراجعة لشهر ${targetMonth})`;
                        break;
                    }
                }
            }

            if (dupReason) {
                duplicates.push(dupReason);
            } else {
                allowed.push(tx);
            }
        }

        return { allowed, duplicates };
    } catch (e) {
        return { allowed: txList, duplicates: [] };
    }
}

async function addTransaction() {
    if (_isSubmittingTransaction) {
        showToast("⏳ جاري تسجيل المعاملة الحالية، يرجى الانتظار لحظة...", "info");
        return;
    }

    let sName = document.getElementById("studentName").value.trim();
    // توحيد الأسماء المركبة مثل عبد الله -> عبدالله
    sName = displayNormalizedName(sName);
    const date = document.getElementById("dateTime").value;
    const file = document.getElementById("receiptFile").files[0];
    const userRole = sessionStorage.getItem('userRole') || 'student';
    const isStudent = (userRole === 'student');

    if (!sName || !date) {
        showToast("يرجى كتابة اسم الطالب وتحديد تاريخ التحصيل!", "warning");
        return;
    }

    // إلزام الجميع (طالب وإدارة) برفع صورة الإيصال كمتطلب أساسي للتسجيل
    if (!file) {
        showToast("⚠️ يجب رفع صورة إيصال الدفع أولاً لإتمام التسجيل!", "warning");
        const receiptEl = document.getElementById("receiptFile");
        if (receiptEl) {
            receiptEl.scrollIntoView({ behavior: "smooth", block: "center" });
            receiptEl.focus();
        }
        return;
    }
    const isImageType = file.type && file.type.startsWith("image/");
    const isImageExt = /\.(jpe?g|png|gif|webp|bmp|heic|heif)$/i.test(file.name || "");
    if (!isImageType && !isImageExt) {
        showToast("⚠️ يرجى اختيار ملف صورة صالح لإيصال الدفع!", "warning");
        return;
    }

    // =========================================================
    // 1. حالة التحصيل المجمع لأكثر من معلم (Multi-Teacher Mode)
    // =========================================================
    if (isMultiTeacherMode) {
        const transactionsToPay = [];
        let missingAmount = false;

        currentStudentTeachers.forEach((item, idx) => {
            const check = document.getElementById(`teacherCheck_${idx}`);
            const amountInput = document.getElementById(`teacherAmount_${idx}`);

            if (check && check.checked) {
                const amt = amountInput ? toEnglishNumerals(amountInput.value.trim()) : "";
                if (!amt || isNaN(amt) || Number(amt) <= 0) {
                    missingAmount = true;
                } else {
                    transactionsToPay.push({
                        studentName: sName,
                        teacherName: item.teacherName,
                        category: item.category || '',
                        grade: item.grade || '',
                        amount: amt,
                        date: date
                    });
                }
            }
        });

        if (transactionsToPay.length === 0) {
            showToast("يرجى تحديد معلم واحد على الأقل للدفع له!", "warning");
            return;
        }

        if (missingAmount) {
            showToast("يرجى إدخال مبلغ صحيح لكل معلم تم تحديده!", "warning");
            return;
        }

        _isSubmittingTransaction = true;
        showLoading(true);
        const clientTxId = `TX_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

        try {
            // فحص التكرار الشهري الجذري قبل الرفع (ضد شيت التحصيل الأساسي + الطلبات المعلقة)
            const dupCheckRes = await filterAllowedTransactionsBeforeSubmit(transactionsToPay, isStudent);
            if (dupCheckRes.allowed.length === 0) {
                showToast(`⚠️ جميع المعلمين المحددين مدفوع لهم مسبقاً في هذا الشهر:\n${dupCheckRes.duplicates.join(' • ')}`, "warning");
                return;
            }
            if (dupCheckRes.duplicates.length > 0) {
                showToast(`تنبيه: تم استبعاد (${dupCheckRes.duplicates.length}) معلمين لوجود دفع/طلب مسبق في نفس الشهر.`, "warning");
                transactionsToPay.splice(0, transactionsToPay.length, ...dupCheckRes.allowed);
            }

            // ضغط وتجهيز صورة الإيصال تلقائياً لسرعة الإرسال ومنع الـ Timeout
            const imgData = await compressReceiptImage(file);
            if (!imgData || !imgData.base64) {
                showToast("⚠️ تعذر قراءة صورة الإيصال، يرجى اختيار صورة أخرى صالحة.", "danger");
                return;
            }

            if (isStudent) {
                // وضع الطالب: إرسال الطلب لشيت العمليات المعلقة في انتظار تأكيد الإدارة
                const teacherNames = transactionsToPay.map(t => t.teacherName).join('، ');
                let totalVal = 0;
                transactionsToPay.forEach(t => { totalVal += (parseFloat(t.amount) || 0); });

                const pendingPayload = {
                    action: "addPendingTransaction",
                    clientTxId: clientTxId,
                    studentName: sName,
                    teachers: teacherNames,
                    category: transactionsToPay[0].category || '',
                    grade: transactionsToPay[0].grade || '',
                    totalAmount: totalVal,
                    date: date,
                    items: transactionsToPay,
                    fileBase64: imgData.base64,
                    mimeType: imgData.mimeType,
                    fileName: imgData.fileName
                };

                const res = await enqueueTransaction(() =>
                    fetchWithRetry(PENDING_SCRIPT_URL, {
                        method: 'POST',
                        body: JSON.stringify(pendingPayload)
                    }, 1, 45000)
                );

                const resJson = await res.json().catch(() => null);
                if (!resJson) {
                    showToast("⚠️ لم يصل رد واضح من الخادم، يرجى مراجعة قائمة العمليات المعلقة قبل إعادة المحاولة.", "warning");
                    return;
                }
                if (resJson.status === "duplicate") {
                    showToast(resJson.message, "warning");
                    return;
                }
                if (resJson.status === "error") {
                    showToast(resJson.message || "حدث خطأ أثناء تسجيل طلب الدفع.", "danger");
                } else {
                    appendToLocalPendingCache({
                        studentName: sName,
                        teachers: teacherNames,
                        category: pendingPayload.category,
                        grade: pendingPayload.grade,
                        date: date,
                        status: "معلق",
                        items: transactionsToPay
                    });
                    showToast(`تم إرسال طلب الدفع بنجاح (${transactionsToPay.length} معلمين) وهو قيد مراجعة وتأكيد الإدارة.`, "success");
                    resetPaymentForm();
                }
            } else {
                // وضع الإدارة: حفظ مباشر في الشيت العام وشيتات المعلمين فوراً
                const res = await enqueueTransaction(() =>
                    fetchWithRetry(SCRIPT_URL, {
                        method: 'POST',
                        body: JSON.stringify({
                            action: "addTransactionsBulk",
                            clientTxId: clientTxId,
                            transactions: transactionsToPay,
                            fileBase64: imgData.base64,
                            mimeType: imgData.mimeType,
                            fileName: imgData.fileName
                        })
                    }, 1, 45000)
                );
                const resJson = await res.json().catch(() => null);
                if (!resJson) {
                    showToast("⚠️ لم يصل رد واضح من الخادم، يرجى تحديث الصفحة للتأكد من حالة التسجيل.", "warning");
                    return;
                }
                if (resJson.status === "duplicate") {
                    showToast(resJson.message, "warning");
                    return;
                }
                if (resJson.status === "error") {
                    showToast(resJson.message || "حدث خطأ أثناء حفظ المعاملة.", "danger");
                    return;
                }
                appendToLocalTxCache(transactionsToPay);
                if (resJson.skippedCount && resJson.skippedCount > 0) {
                    showToast(resJson.message, "warning");
                } else {
                    showToast(`تم بنجاح حفظ تحصيل (${resJson.count || transactionsToPay.length}) معلمين في الشيت!`, "success");
                }
                resetPaymentForm();
                return;
            }
        } catch (e) {
            console.error("Submission error:", e);
            showToast("حدث خطأ أثناء إرسال المعاملة، يرجى المحاولة مرة أخرى.", "danger");
        } finally {
            _isSubmittingTransaction = false;
            showLoading(false);
        }
        return;
    }

    // =========================================================
    // 2. حالة التحصيل الفردي الكلاسيكية (Single-Teacher Mode)
    // =========================================================
    const tName = document.getElementById("teacherSelect").value;
    const cat = document.getElementById("categorySelect").value;
    const grade = document.getElementById("gradeSelect").value;
    const rawAmount = document.getElementById("amount").value;
    const amount = toEnglishNumerals(rawAmount ? rawAmount.trim() : "");

    if (!tName || !cat || !grade || !amount || isNaN(amount) || Number(amount) <= 0) {
        showToast("يرجى إكمال جميع البيانات المطلوبة وإدخال مبلغ صحيح للتحصيل!", "warning");
        return;
    }

    _isSubmittingTransaction = true;
    showLoading(true);
    const singleClientTxId = `TX_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    try {
        const singleTxObj = {
            studentName: sName,
            teacherName: tName,
            category: cat,
            grade: grade,
            amount: amount,
            date: date
        };

        // فحص التكرار الشهري الجذري قبل الرفع (ضد شيت التحصيل الأساسي + الطلبات المعلقة)
        const singleDupRes = await filterAllowedTransactionsBeforeSubmit([singleTxObj], isStudent);

        if (singleDupRes.allowed.length === 0) {
            showToast(`⚠️ تنبيه: ${singleDupRes.duplicates[0] || "هذا الطالب مدفوع له مسبقاً لهذا المعلم في نفس الشهر"} — تم منع التكرار.`, "warning");
            return;
        }

        const imgData = await compressReceiptImage(file);
        if (!imgData || !imgData.base64) {
            showToast("⚠️ تعذر قراءة صورة الإيصال، يرجى اختيار صورة أخرى صالحة.", "danger");
            return;
        }

        if (isStudent) {
            // وضع الطالب: إرسال الطلب لشيت العمليات المعلقة
            const res = await enqueueTransaction(() =>
                fetchWithRetry(PENDING_SCRIPT_URL, {
                    method: 'POST',
                    body: JSON.stringify({
                        action: "addPendingTransaction",
                        clientTxId: singleClientTxId,
                        studentName: sName,
                        teachers: tName,
                        category: cat,
                        grade: grade,
                        totalAmount: amount,
                        date: date,
                        items: [singleTxObj],
                        fileBase64: imgData.base64,
                        mimeType: imgData.mimeType,
                        fileName: imgData.fileName
                    })
                }, 1, 45000)
            );

            const resJson = await res.json().catch(() => null);
            if (!resJson) {
                showToast("⚠️ لم يصل رد واضح من الخادم، يرجى مراجعة قائمة العمليات المعلقة قبل إعادة المحاولة.", "warning");
                return;
            }
            if (resJson.status === "duplicate") {
                showToast(resJson.message, "warning");
                return;
            }
            if (resJson.status === "error") {
                showToast(resJson.message || "حدث خطأ أثناء تسجيل طلب الدفع.", "danger");
            } else {
                appendToLocalPendingCache({
                    studentName: sName,
                    teachers: tName,
                    category: cat,
                    grade: grade,
                    date: date,
                    status: "معلق",
                    items: [singleTxObj]
                });
                showToast("تم إرسال طلب الدفع بنجاح وهو قيد مراجعة وتأكيد الإدارة.", "success");
                resetPaymentForm();
            }
        } else {
            // وضع الإدارة: حفظ مباشر في الشيت العام وشيت المدرس
            const res = await enqueueTransaction(() =>
                fetchWithRetry(SCRIPT_URL, {
                    method: 'POST',
                    body: JSON.stringify({
                        action: "addTransaction",
                        clientTxId: singleClientTxId,
                        studentName: sName,
                        teacherName: tName,
                        category: cat,
                        grade: grade,
                        amount: amount,
                        date: date,
                        fileBase64: imgData.base64,
                        mimeType: imgData.mimeType,
                        fileName: imgData.fileName
                    })
                }, 1, 45000)
            );

            const resJson = await res.json().catch(() => null);
            if (!resJson) {
                showToast("⚠️ لم يصل رد واضح من الخادم، يرجى تحديث الصفحة للتأكد من حالة التسجيل.", "warning");
                return;
            }
            if (resJson.status === "duplicate") {
                showToast(resJson.message, "warning");
                return;
            }
            if (resJson.status === "error") {
                showToast(resJson.message || "حدث خطأ أثناء حفظ المعاملة.", "danger");
            } else {
                appendToLocalTxCache([singleTxObj]);
                showToast("تم حفظ بيانات التحصيل بنجاح في الشيت!", "success");
                resetPaymentForm();
            }
        }
    } catch (e) {
        console.error("Submission error:", e);
        showToast("حدث خطأ أثناء إرسال المعاملة، يرجى المحاولة مرة أخرى.", "danger");
    } finally {
        _isSubmittingTransaction = false;
        showLoading(false);
    }
}

function resetPaymentForm() {
    ["studentName", "amount", "receiptFile", "categorySelect", "teacherSelect", "quickUnifiedAmount"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = "";
    });

    // إخفاء حاوية المدرسين المتعددين
    const multiContainer = document.getElementById("multiTeachersContainer");
    const singleSection = document.getElementById("singleTeacherSection");
    const manualSwitchRow = document.getElementById("manualSwitchBackRow");

    if (multiContainer) multiContainer.style.display = "none";
    if (singleSection) singleSection.style.display = "block";
    if (manualSwitchRow) manualSwitchRow.style.display = "none";

    currentStudentTeachers = [];
    isMultiTeacherMode = false;

    setDefaultDateTime();
    updateGrades('categorySelect', 'gradeSelect');

    const clearMonthEl = document.getElementById("clearMonthInput");
    if (clearMonthEl && !clearMonthEl.value) {
        const now = new Date();
        clearMonthEl.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    }
}

async function renderClearDuesGradesUI() {
    const tName = document.getElementById("clearTeacherSelect")?.value || "";
    const monthVal = document.getElementById("clearMonthInput")?.value || "";
    const catVal = document.getElementById("clearCategorySelect")?.value || "__ALL__";
    const wrapper = document.getElementById("clearGradesWrapper");
    const container = document.getElementById("clearGradesCheckboxesContainer");
    const summaryEl = document.getElementById("clearDuesLiveSummary");

    if (!wrapper || !container) return;
    if (!tName || !monthVal) {
        wrapper.style.display = "none";
        if (summaryEl) summaryEl.style.display = "none";
        return;
    }

    wrapper.style.display = "block";
    if (tName && !Array.isArray(_txCache.data)) {
        container.innerHTML = `<div style="grid-column:1/-1;padding:12px;text-align:center;color:var(--text-muted);font-size:13px;"><i class="fa-solid fa-spinner fa-spin"></i> جاري حساب مستحقات المعلم...</div>`;
        await preloadTransactionsCache(false);
    }

    const normTeacher = normalizeArabicName(tName);
    const statsMap = {}; // key: normCat|||normGrd -> { category, grade, count, total }
    const teacherCategories = new Set();

    if (tName && Array.isArray(_txCache.data)) {
        for (let i = 0; i < _txCache.data.length; i++) {
            const row = _txCache.data[i];
            const rTeacher = normalizeArabicName(row.teacherName || row['المعلم'] || "");
            if (rTeacher !== normTeacher) continue;

            const rCat = (row.category || row['الفئة'] || "").trim();
            if (rCat) teacherCategories.add(rCat);

            const rMonth = extractYearMonthClient(row.date || row['التاريخ'] || "", false);
            if (monthVal && rMonth !== monthVal) continue;

            const amt = parseFloat(toEnglishNumerals(String(row.amount || "0"))) || 0;
            if (amt <= 0) continue;

            const rGrd = (row.grade || row['الصف'] || "").trim();
            if (!rCat || !rGrd) continue;

            const key = `${normalizeArabicName(rCat)}|||${normalizeGradeClient(rGrd)}`;
            if (!statsMap[key]) {
                statsMap[key] = { category: rCat, grade: rGrd, count: 0, total: 0 };
            }
            statsMap[key].count++;
            statsMap[key].total += amt;
        }
    }

    // إضافة الفئات المسجلة للمعلم في قاعدة بيانات الطلاب أيضاً لضمان ظهور جميع صفوفه دائماً
    if (tName && Array.isArray(allStudentsList)) {
        for (let s = 0; s < allStudentsList.length; s++) {
            const st = allStudentsList[s];
            if (normalizeArabicName(st.teacherName || "") === normTeacher && st.category) {
                teacherCategories.add(st.category.trim());
            }
        }
    }

    let itemsToShow = [];
    if (catVal === "__ALL__") {
        // إظهار كل الصفوف الخاصة بفئات هذا المعلم (سواء لها مبالغ أو مصفّرة) ليتمكن من اختيار صف وترك صف
        const addedKeys = new Set();
        teacherCategories.forEach(catName => {
            const matchedCatKey = Object.keys(gradesData).find(k => normalizeArabicName(k) === normalizeArabicName(catName)) || catName;
            const gradeList = gradesData[matchedCatKey] || [];
            gradeList.forEach(g => {
                const key = `${normalizeArabicName(matchedCatKey)}|||${normalizeGradeClient(g)}`;
                if (addedKeys.has(key)) return;
                addedKeys.add(key);
                const st = statsMap[key];
                itemsToShow.push({
                    category: matchedCatKey,
                    grade: g,
                    count: st ? st.count : 0,
                    total: st ? st.total : 0
                });
            });
        });
        // إضافة أي صفوف إضافية ظهرت في statsMap ولم تكن ضمن القائمة القياسية
        Object.keys(statsMap).forEach(k => {
            if (!addedKeys.has(k)) {
                addedKeys.add(k);
                itemsToShow.push(statsMap[k]);
            }
        });
    } else if (gradesData[catVal]) {
        const normSelectedCat = normalizeArabicName(catVal);
        itemsToShow = gradesData[catVal].map(g => {
            const key = `${normSelectedCat}|||${normalizeGradeClient(g)}`;
            const st = statsMap[key];
            return {
                category: catVal,
                grade: g,
                count: st ? st.count : 0,
                total: st ? st.total : 0
            };
        });
    }

    if (itemsToShow.length === 0) {
        container.innerHTML = `<div style="grid-column:1/-1;padding:12px 14px;border-radius:10px;background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.35);color:#047857;font-weight:700;font-size:13.5px;"><i class="fa-solid fa-circle-check"></i> لا توجد مبالغ غير مصفّرة للأستاذ/ ${tName} في شهر (${monthVal}).</div>`;
        if (summaryEl) summaryEl.style.display = "none";
        return;
    }

    container.innerHTML = itemsToShow.map((it, idx) => {
        const hasDues = it.total > 0;
        const checkedAttr = hasDues ? "checked" : "";
        const badgeText = hasDues
            ? `${it.count} طالب • ${it.total.toLocaleString('en-US')} ج.م`
            : `0 ج.م (مصفّر)`;
        const badgeColor = hasDues ? "#b45309" : "#64748b";
        const cardBg = hasDues ? "rgba(245,158,11,0.08)" : "rgba(148,163,184,0.08)";
        const borderCol = hasDues ? "rgba(245,158,11,0.4)" : "rgba(148,163,184,0.25)";

        return `
            <label style="display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:10px;border:1.5px solid ${borderCol};background:${cardBg};cursor:pointer;margin:0;transition:0.15s;">
                <input type="checkbox" class="clear-grade-checkbox" ${checkedAttr}
                       data-category="${it.category}"
                       data-grade="${it.grade}"
                       data-count="${it.count}"
                       data-total="${it.total}"
                       onchange="updateClearDuesLiveSummary()"
                       style="width:18px;height:18px;margin-top:2px;accent-color:#f59e0b;cursor:pointer;">
                <div style="display:flex;flex-direction:column;gap:2px;">
                    <span style="font-weight:800;font-size:13.5px;">${catVal === "__ALL__" ? `${it.category} — ` : ""}${it.grade}</span>
                    <span style="font-size:12px;font-weight:700;color:${badgeColor};">${badgeText}</span>
                </div>
            </label>
        `;
    }).join('');

    updateClearDuesLiveSummary();
}

function toggleAllClearGrades(selectAll) {
    document.querySelectorAll(".clear-grade-checkbox").forEach(cb => {
        cb.checked = !!selectAll;
    });
    updateClearDuesLiveSummary();
}

function updateClearDuesLiveSummary() {
    const summaryEl = document.getElementById("clearDuesLiveSummary");
    if (!summaryEl) return;
    const checked = Array.from(document.querySelectorAll(".clear-grade-checkbox:checked"));
    if (checked.length === 0) {
        summaryEl.style.display = "none";
        return;
    }
    let totalStudents = 0;
    let totalAmount = 0;
    checked.forEach(cb => {
        totalStudents += parseInt(cb.dataset.count || "0", 10);
        totalAmount += parseFloat(cb.dataset.total || "0");
    });
    summaryEl.style.display = "block";
    summaryEl.innerHTML = `<i class="fa-solid fa-coins" style="color:#d97706;"></i> المحدد للتصفية: <b>${checked.length}</b> صفوف • <b>${totalStudents}</b> عملية تحصيل • الإجمالي: <b>${totalAmount.toLocaleString('en-US')} ج.م</b>`;
}

async function clearTeacherDues() {
    const tName = document.getElementById("clearTeacherSelect")?.value || "";
    const monthVal = document.getElementById("clearMonthInput")?.value || "";
    const checkedBoxes = Array.from(document.querySelectorAll(".clear-grade-checkbox:checked"));

    if (!tName || !monthVal) {
        showToast("يرجى تحديد المعلم وشهر التصفية أولاً!", "warning");
        return;
    }
    if (checkedBoxes.length === 0) {
        showToast("يرجى تحديد صف دراسي واحد على الأقل للتصفية!", "warning");
        return;
    }

    const targets = checkedBoxes.map(cb => ({
        category: cb.dataset.category,
        grade: cb.dataset.grade
    }));
    let totalAmount = 0;
    checkedBoxes.forEach(cb => { totalAmount += parseFloat(cb.dataset.total || "0"); });

    const gradesSummary = targets.map(t => `${t.category} (${t.grade})`).join('، ');
    const confirmMsg = `تصفير حساب أستاذ/ ${tName} لشهر (${monthVal})\n• الصفوف المحددة (${targets.length}): ${gradesSummary}\n• إجمالي المبالغ المصفّرة: ${totalAmount.toLocaleString('en-US')} ج.م\n\nهل أنت متأكد من إتمام التصفية؟`;

    if (confirm(confirmMsg)) {
        showLoading(true);
        try {
            const res = await fetch(SCRIPT_URL, {
                method: 'POST',
                body: JSON.stringify({
                    action: "clearDues",
                    teacherName: tName,
                    month: monthVal,
                    targets: targets
                })
            });
            const resJson = await res.json().catch(() => null);
            if (!resJson || resJson.status === "error") {
                showToast((resJson && resJson.message) || "حدث خطأ أثناء تصفية الحساب.", "danger");
            } else {
                // تحديث الكاش المحلي فوراً لتصفير المبالغ بدون انتظار إعادة التحميل
                if (Array.isArray(_txCache.data)) {
                    const normT = normalizeArabicName(tName);
                    const targetSet = new Set(targets.map(t => `${normalizeArabicName(t.category)}|||${normalizeGradeClient(t.grade)}`));
                    _txCache.data.forEach(row => {
                        if (normalizeArabicName(row.teacherName || row['المعلم'] || "") !== normT) return;
                        if (extractYearMonthClient(row.date || row['التاريخ'] || "", false) !== monthVal) return;
                        const k = `${normalizeArabicName(row.category || row['الفئة'] || "")}|||${normalizeGradeClient(row.grade || row['الصف'] || "")}`;
                        if (targetSet.has(k)) row.amount = "0";
                    });
                    saveTxCacheToStorage(_txCache.data);
                }

                showToast((resJson && resJson.message) ? resJson.message : `تم تصفير حساب أستاذ/ ${tName} لشهر ${monthVal}!`, "success");
                await renderClearDuesGradesUI();
            }
        } catch (e) {
            showToast("حدث خطأ أثناء تصفية الحساب.", "danger");
        }
        showLoading(false);
    }
}

/* ===================================================
   ماسح كود الحضور والغياب للطلاب عبر الكاميرا (QR Scanner)
   =================================================== */
let _html5QrCode = null;
let _currentCameraFacing = "environment"; // الكاميرا الخلفية افتراضياً
let _availableCameras = [];
let _currentCameraIndex = 0;

function playBeepSound() {
    try {
        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, audioCtx.currentTime); // 880 Hz
        gain.gain.setValueAtTime(0.2, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.15);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + 0.15);
    } catch (_) {}
}

let _qrLibPromise = null;
function ensureHtml5QrcodeLoaded() {
    if (typeof Html5Qrcode !== "undefined") return Promise.resolve(true);
    if (_qrLibPromise) return _qrLibPromise;
    _qrLibPromise = new Promise((resolve) => {
        const s = document.createElement("script");
        s.src = "https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js";
        s.async = true;
        s.onload = () => resolve(typeof Html5Qrcode !== "undefined");
        s.onerror = () => { _qrLibPromise = null; resolve(false); };
        document.head.appendChild(s);
    });
    return _qrLibPromise;
}

async function openStudentQrScannerModal() {
    const modal = document.getElementById("studentQrScannerModal");
    if (!modal) return;
    modal.style.display = "flex";

    const loading = document.getElementById("qrCameraLoading");
    const status = document.getElementById("qrScannerStatus");
    if (loading) loading.style.display = "flex";
    if (status) status.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> <span>جاري تجهيز وتشغيل الكاميرا...</span>';

    await ensureHtml5QrcodeLoaded();
    setTimeout(() => {
        startStudentQrCamera();
    }, 150);
}

function closeStudentQrScannerModal() {
    stopStudentQrCamera();
    const modal = document.getElementById("studentQrScannerModal");
    if (modal) modal.style.display = "none";
}

async function startStudentQrCamera() {
    const loading = document.getElementById("qrCameraLoading");
    const status = document.getElementById("qrScannerStatus");

    // التأكد من تحميل مكتبة Html5Qrcode
    if (typeof Html5Qrcode === "undefined") {
        if (loading) loading.style.display = "none";
        if (status) status.innerHTML = '<i class="fa-solid fa-triangle-exclamation" style="color:#ef4444;"></i> <span>تعذر تحميل مكتبة الكاميرا، اضغط بالأسفل للتسجيل المباشر</span>';
        return;
    }

    try {
        if (!_html5QrCode) {
            _html5QrCode = new Html5Qrcode("qrCameraReader");
        }

        // جلب قائمة الكاميرات
        try {
            _availableCameras = await Html5Qrcode.getCameras();
        } catch (_) {
            _availableCameras = [];
        }

        const config = {
            fps: 15,
            qrbox: { width: 230, height: 230 },
            aspectRatio: 1.0
        };

        const cameraIdOrConfig = (_availableCameras.length > 0 && _availableCameras[_currentCameraIndex]?.id) 
            ? _availableCameras[_currentCameraIndex].id 
            : { facingMode: _currentCameraFacing };

        await _html5QrCode.start(
            cameraIdOrConfig,
            config,
            (decodedText) => {
                handleQrScanResult(decodedText);
            },
            () => {
                // خطأ أثناء المسح المستمر (يمكن تجاهله)
            }
        );

        if (loading) loading.style.display = "none";
        if (status) status.innerHTML = '<i class="fa-solid fa-circle-check" style="color:#10b981;"></i> <span>الكاميرا تعمل بنجاح، وجّه الهاتف نحو الرمز</span>';

    } catch (err) {
        console.warn("Camera start error:", err);
        if (loading) loading.style.display = "none";
        let errMsg = "تعذر فتح الكاميرا. يرجى التأكد من منح الإذن للمتصفح.";
        if (err.name === "NotAllowedError") {
            errMsg = "تم رفض إذن الوصول للكاميرا، يرجى تفعيله من إعدادات المتصفح.";
        }
        if (status) {
            status.innerHTML = `<i class="fa-solid fa-circle-exclamation" style="color:#ef4444;"></i> <span>${errMsg}</span>`;
        }
    }
}

async function stopStudentQrCamera() {
    if (_html5QrCode) {
        try {
            if (_html5QrCode.isScanning) {
                await _html5QrCode.stop();
            }
            _html5QrCode.clear();
        } catch (_) {}
        _html5QrCode = null;
    }
}

async function switchQrCamera() {
    await stopStudentQrCamera();
    if (_availableCameras.length > 1) {
        _currentCameraIndex = (_currentCameraIndex + 1) % _availableCameras.length;
    } else {
        _currentCameraFacing = (_currentCameraFacing === "environment") ? "user" : "environment";
    }
    const loading = document.getElementById("qrCameraLoading");
    if (loading) loading.style.display = "flex";
    await startStudentQrCamera();
}

async function handleQrFileScan(input) {
    if (!input.files || input.files.length === 0) return;
    const file = input.files[0];
    const status = document.getElementById("qrScannerStatus");
    if (status) status.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> <span>جاري فحص الصورة...</span>';

    try {
        const html5QrCode = new Html5Qrcode("qrCameraReader");
        const decodedText = await html5QrCode.scanFile(file, true);
        handleQrScanResult(decodedText);
    } catch (err) {
        if (status) status.innerHTML = '<i class="fa-solid fa-circle-xmark" style="color:#ef4444;"></i> <span>لم يتم العثور على رمز QR صالح في هذه الصورة</span>';
    }
    input.value = "";
}

function handleQrScanResult(decodedText) {
    if (!decodedText) return;
    playBeepSound();

    const status = document.getElementById("qrScannerStatus");
    if (status) {
        status.innerHTML = '<i class="fa-solid fa-circle-check" style="color:#10b981;"></i> <span>تم قراءة الرمز بنجاح! جاري تحويلك...</span>';
    }

    stopStudentQrCamera();

    // استخراج التوكن وتمريره عبر sessionStorage بدون كشفه في رابط الـ URL
    setTimeout(() => {
        closeStudentQrScannerModal();
        let extractedToken = "";
        let extractedTs = "";

        try {
            if (decodedText.includes("?")) {
                const parsedUrl = new URL(decodedText, window.location.origin);
                extractedToken = parsedUrl.searchParams.get("token") || "";
                extractedTs = parsedUrl.searchParams.get("t") || parsedUrl.searchParams.get("ts") || "";
            } else if (!decodedText.startsWith("http://") && !decodedText.startsWith("https://")) {
                extractedToken = decodedText;
            }
        } catch (_) {
            extractedToken = decodedText;
        }

        if (extractedToken) {
            sessionStorage.setItem("qr_pending_token", extractedToken);
            if (extractedTs) sessionStorage.setItem("qr_pending_ts", extractedTs);
            window.location.href = "student-attendance.html";
            return;
        }

        if (decodedText.startsWith("http://") || decodedText.startsWith("https://")) {
            window.location.href = decodedText;
        } else {
            window.location.href = "student-attendance.html";
        }
    }, 350);
}

// تشغيل فوري عند جاهزية الصفحة
document.addEventListener("DOMContentLoaded", function() {
    checkCurrentSession();
    // تحديث أيقونة ونص الثيم
    const savedTheme = localStorage.getItem('theme') || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    applyTheme(savedTheme);
});

/* ===================================================
   إدارة حسابات المعلمين ومنصة أولياء الأمور (Master Admin)
   =================================================== */
const TEACHERS_PORTAL_URL_KEY = "center_teachers_portal_url";
const DEFAULT_TEACHERS_PORTAL_URL = "https://script.google.com/macros/s/AKfycbxK1cxFZPPVveYQLUqNSoELW-utx3gIYJYXaB2DLz2yvvpglpEyWUiDcCu25Ulxiv6GIw/exec";

function getSavedTeachersPortalUrl() {
    return (localStorage.getItem(TEACHERS_PORTAL_URL_KEY) || DEFAULT_TEACHERS_PORTAL_URL || "").trim();
}

function initMasterTeachersPortalSection() {
    const inp = document.getElementById("teachersPortalScriptUrlInput");
    const saved = getSavedTeachersPortalUrl();
    if (inp && saved) inp.value = saved;
    if (saved) loadTeacherPortalAccounts();
}

function saveTeachersPortalUrl() {
    const inp = document.getElementById("teachersPortalScriptUrlInput");
    const val = inp ? inp.value.trim() : "";
    if (!val || !val.startsWith("http")) {
        showToast("يرجى إدخال رابط Google Apps Script صحيح!", "warning");
        return;
    }
    localStorage.setItem(TEACHERS_PORTAL_URL_KEY, val);
    showToast("تم حفظ رابط منصة المعلمين بنجاح!", "success");
    loadTeacherPortalAccounts();
}

function copyParentPortalLink() {
    const url = new URL("parent-portal.html", window.location.href).href;
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(() => {
            showToast("تم نسخ رابط بوابة ولي الأمر! يمكنك إرساله لأولياء الأمور الآن.", "success");
        }).catch(() => showToast(`رابط ولي الأمر: ${url}`, "info"));
    } else {
        showToast(`رابط ولي الأمر: ${url}`, "info");
    }
}

const PORTAL_ACCOUNTS_CACHE_KEY = "center_portal_accounts_cache";
let _portalAccountsList = [];

function renderTeacherPortalAccountsList(list) {
    const box = document.getElementById("portalAccountsListBox");
    if (!box) return;
    if (!Array.isArray(list) || list.length === 0) {
        box.innerHTML = `<div style="font-size:13px;color:var(--text-muted);padding:10px;">لا توجد حسابات معلمين مسجلة بعد.</div>`;
        return;
    }
    box.innerHTML = `
        <div style="font-size:13px;font-weight:800;margin-bottom:8px;color:var(--text-heading);">حسابات المعلمين المسجلة (${list.length}):</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:10px;">
            ${list.map(acc => `
                <div style="padding:10px 12px;border-radius:10px;border:1px solid var(--border-color);background:var(--bg-secondary);display:flex;justify-content:space-between;align-items:center;gap:8px;">
                    <div style="min-width:0;">
                        <div style="font-weight:800;font-size:13.5px;">أ/ ${acc.teacherName}</div>
                        <div style="font-size:12px;color:var(--text-muted);" dir="ltr">${acc.username} • ${acc.password}</div>
                    </div>
                    <button type="button" onclick="deleteTeacherPortalAccount('${acc.accountId}', '${(acc.teacherName || '').replace(/'/g, "\\'")}')" class="btn-danger" style="margin:0;padding:6px 10px;font-size:12px;width:auto;min-height:auto;flex-shrink:0;" title="حذف حساب المعلم">
                        <i class="fa-solid fa-trash"></i> حذف
                    </button>
                </div>
            `).join("")}
        </div>
    `;
}

async function createTeacherPortalAccount() {
    const portalUrl = getSavedTeachersPortalUrl();
    if (!portalUrl) {
        showToast("يرجى حفظ رابط Google Apps Script لمنصة المعلمين أولاً.", "warning");
        return;
    }
    const teacherName = (document.getElementById("portalTeacherSelect")?.value || "").trim();
    const username = (document.getElementById("portalTeacherUsername")?.value || "").trim();
    const password = (document.getElementById("portalTeacherPassword")?.value || "").trim();
    if (!teacherName || !username || !password) {
        showToast("يرجى اختيار المعلم وإدخال اسم المستخدم وكلمة المرور!", "warning");
        return;
    }

    const saveBtn = document.querySelector('#sectionTeachersPortalAdmin button[onclick="createTeacherPortalAccount()"]');
    const origHtml = saveBtn ? saveBtn.innerHTML : "";
    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> جاري الحفظ...';
    }

    try {
        const res = await fetch(portalUrl, {
            method: "POST",
            body: JSON.stringify({ action: "createTeacherAccount", teacherName, username, password })
        });
        const data = await res.json();
        if (data && data.status === "success") {
            const newAcc = data.account || {
                accountId: data.accountId || ("TCH-" + Date.now()),
                teacherName,
                username,
                password,
                status: "نشط"
            };
            const existingIdx = _portalAccountsList.findIndex(a => normalizeArabicName(a.teacherName) === normalizeArabicName(teacherName));
            if (existingIdx !== -1) _portalAccountsList[existingIdx] = newAcc;
            else _portalAccountsList.push(newAcc);
            try { localStorage.setItem(PORTAL_ACCOUNTS_CACHE_KEY, JSON.stringify(_portalAccountsList)); } catch (_) {}
            renderTeacherPortalAccountsList(_portalAccountsList);

            showToast(data.message || "تم حفظ حساب المعلم بنجاح!", "success");
            document.getElementById("portalTeacherUsername").value = "";
            document.getElementById("portalTeacherPassword").value = "";
        } else {
            showToast((data && data.message) || "حدث خطأ أثناء حفظ الحساب.", "danger");
        }
    } catch (_) {
        showToast("تعذر الاتصال برابط منصة المعلمين.", "danger");
    } finally {
        if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.innerHTML = origHtml;
        }
    }
}

async function loadTeacherPortalAccounts() {
    const box = document.getElementById("portalAccountsListBox");
    const portalUrl = getSavedTeachersPortalUrl();
    if (!box || !portalUrl) return;

    try {
        const cached = localStorage.getItem(PORTAL_ACCOUNTS_CACHE_KEY);
        if (cached) {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed)) {
                _portalAccountsList = parsed;
                renderTeacherPortalAccountsList(_portalAccountsList);
            }
        }
    } catch (_) {}

    try {
        const res = await fetch(`${portalUrl}?action=getTeacherAccounts&t=${Date.now()}`);
        const data = await res.json();
        const list = (data && Array.isArray(data.accounts)) ? data.accounts : [];
        _portalAccountsList = list;
        try { localStorage.setItem(PORTAL_ACCOUNTS_CACHE_KEY, JSON.stringify(list)); } catch (_) {}
        renderTeacherPortalAccountsList(list);
    } catch (_) {
        if (_portalAccountsList.length === 0) {
            box.innerHTML = `<div style="font-size:13px;color:#dc2626;padding:10px;">تعذر جلب حسابات المعلمين، اضغط تحديث للمحاولة مرة أخرى.</div>`;
        }
    }
}

async function deleteTeacherPortalAccount(accountId, teacherName = "") {
    const label = teacherName ? `أ/ ${teacherName}` : "هذا المعلم";
    if (!confirm(`هل أنت متأكد من حذف حساب ${label} من منصة المعلمين؟`)) return;
    const deleteReports = confirm(`هل تريد أيضاً حذف جميع تقارير ودرجات ${label} من سجل أولياء الأمور؟\n\n(موافق = حذف الحساب والتقارير | إلغاء = حذف الحساب فقط)`);

    const portalUrl = getSavedTeachersPortalUrl();
    if (!portalUrl) {
        showToast("رابط منصة المعلمين غير مضبوط.", "warning");
        return;
    }

    // حذف متفائل فوري من الواجهة والكاش
    const prevList = _portalAccountsList.slice();
    _portalAccountsList = _portalAccountsList.filter(a => a.accountId !== accountId);
    renderTeacherPortalAccountsList(_portalAccountsList);

    try {
        const res = await fetch(portalUrl, {
            method: "POST",
            body: JSON.stringify({
                action: "deleteTeacherAccount",
                accountId,
                teacherName,
                deleteReports
            })
        });
        const data = await res.json();
        if (data && data.status === "success") {
            try { localStorage.setItem(PORTAL_ACCOUNTS_CACHE_KEY, JSON.stringify(_portalAccountsList)); } catch (_) {}
            showToast(data.message || "تم حذف الحساب بنجاح.", "success");
        } else {
            _portalAccountsList = prevList;
            renderTeacherPortalAccountsList(_portalAccountsList);
            showToast((data && data.message) || "تعذر حذف الحساب.", "danger");
        }
    } catch (_) {
        _portalAccountsList = prevList;
        renderTeacherPortalAccountsList(_portalAccountsList);
        showToast("حدث خطأ أثناء الاتصال بالخادم لحذف الحساب.", "danger");
    }
}
