/* ===================================================
   privacy-mask.js — إخفاء الأرقام المالية بشكل ***** مع أيقونة عين للإظهار/الإخفاء
   =================================================== */
(function () {
    const PRIVACY_KEY = "center_financial_masked";
    if (sessionStorage.getItem(PRIVACY_KEY) === null) {
        sessionStorage.setItem(PRIVACY_KEY, "1"); // مخفي افتراضياً لحماية الخصوصية
    }

    const FINANCIAL_IDS = new Set([
        "statTotalRevenue", "statTotalTeachersDues", "statTotalCenterShare",
        "statTotalExpenses", "statNetProfit", "kpiTotalRevenue",
        "cardTotalPaid", "totalExpensesAmount", "monthExpensesAmount",
        "todayExpensesAmount", "multiPaymentTotalBadge", "requiredAmountValue"
    ]);

    const FINANCIAL_SELECTORS = [
        ".kpi-num",
        ".table-amount-cell",
        ".teacher-amount-badge",
        ".month-amount",
        ".money-val"
    ];

    let _observer = null;
    let _isApplying = false;

    function isAdminActive() {
        if (sessionStorage.getItem("userRole") === "admin") return true;
        try {
            const raw = localStorage.getItem("center_admin_session");
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.role === "admin" && (!parsed.exp || Date.now() < parsed.exp)) {
                    return true;
                }
            }
        } catch (_) {}
        return false;
    }

    function isMainWelcomeVisible() {
        const welcome = document.getElementById("welcomeScreen");
        return !!(welcome && welcome.style.display !== "none");
    }

    function shouldActivatePrivacyUI() {
        return isAdminActive() && !isMainWelcomeVisible();
    }

    function isMasked() {
        return shouldActivatePrivacyUI() && sessionStorage.getItem(PRIVACY_KEY) !== "0";
    }

    function shouldMaskTextNode(node) {
        if (!node || node.nodeType !== 3) return false;
        const parent = node.parentElement;
        if (!parent) return false;
        const tag = parent.tagName;
        if (tag === "SCRIPT" || tag === "STYLE" || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "OPTION") {
            return false;
        }
        if (parent.closest && parent.closest("#privacyMaskToggleBtn, .enterprise-top-nav")) {
            return false;
        }

        const txt = node.nodeValue || "";
        if (!txt.trim() || txt.trim() === "*****") return !!node._realMoney;

        if (FINANCIAL_IDS.has(parent.id)) return /\d/.test(txt);
        for (let i = 0; i < FINANCIAL_SELECTORS.length; i++) {
            if (parent.matches && parent.matches(FINANCIAL_SELECTORS[i])) {
                return /\d/.test(txt);
            }
        }
        // أي نص يحتوي على رقم متبوعاً بـ ج.م أو جنيه
        if (/\d[\d,.\s]*(ج\.م|جنيه)/.test(txt)) {
            return true;
        }
        return false;
    }

    function applyMaskToTree(root) {
        if (!root || _isApplying) return;
        _isApplying = true;
        const masked = isMasked();

        try {
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
            let node;
            while ((node = walker.nextNode())) {
                if (masked) {
                    if (shouldMaskTextNode(node)) {
                        const cur = node.nodeValue;
                        if (cur !== "*****" && /\d/.test(cur)) {
                            node._realMoney = cur;
                            node.nodeValue = cur.replace(/[\d,]+(\.\d+)?(\s*(?:ج\.م|جنيه))?/g, "*****");
                            if (node.nodeValue === cur) node.nodeValue = "*****";
                        }
                    }
                } else {
                    if (node._realMoney !== undefined) {
                        node.nodeValue = node._realMoney;
                        delete node._realMoney;
                    }
                }
            }
        } finally {
            _isApplying = false;
        }
    }

    function updateEyeButtonUI() {
        const btn = document.getElementById("privacyMaskToggleBtn");
        if (!btn) return;
        const masked = isMasked();
        btn.innerHTML = masked
            ? '<i class="fa-solid fa-eye-slash"></i> <span>إظهار الأرقام</span>'
            : '<i class="fa-solid fa-eye"></i> <span>إخفاء الأرقام</span>';
        btn.title = masked ? "إظهار الأرقام المالية" : "إخفاء الأرقام المالية";
        btn.style.background = masked ? "rgba(220, 38, 38, 0.1)" : "rgba(15, 118, 110, 0.12)";
        btn.style.color = masked ? "#dc2626" : "#0f766e";
        btn.style.borderColor = masked ? "rgba(220, 38, 38, 0.3)" : "rgba(15, 118, 110, 0.3)";
    }

    function toggleFinancialPrivacy() {
        sessionStorage.setItem(PRIVACY_KEY, isMasked() ? "0" : "1");
        updateEyeButtonUI();
        applyMaskToTree(document.body);
    }

    function injectPrivacyButton() {
        const existingBtn = document.getElementById("privacyMaskToggleBtn");
        if (!shouldActivatePrivacyUI()) {
            if (existingBtn) existingBtn.remove();
            return;
        }

        const nav = document.getElementById("enterpriseTopNav");
        if (!nav) {
            // نعرض الأيقونة داخل شريط الإدارة العلوي فقط حتى لا تطفو بشكل مزعج
            if (existingBtn) existingBtn.remove();
            return;
        }

        if (existingBtn) {
            updateEyeButtonUI();
            return;
        }

        const btn = document.createElement("button");
        btn.id = "privacyMaskToggleBtn";
        btn.type = "button";
        btn.className = "hide-on-print";
        btn.onclick = toggleFinancialPrivacy;
        btn.style.cssText = "width:auto !important;min-height:auto !important;margin:0 !important;flex-shrink:0;display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:8px;border:1px solid;font-family:inherit;font-size:12.5px;font-weight:800;cursor:pointer;white-space:nowrap;";

        nav.appendChild(btn);
        updateEyeButtonUI();
    }

    function refreshFinancialPrivacyUI() {
        if (!document.body) return;
        injectPrivacyButton();
        applyMaskToTree(document.body);
    }

    function startPrivacyObserver() {
        if (!document.body) return;
        refreshFinancialPrivacyUI();

        if (_observer) _observer.disconnect();
        _observer = new MutationObserver(() => {
            if (_isApplying) return;
            const nav = document.getElementById("enterpriseTopNav");
            const btn = document.getElementById("privacyMaskToggleBtn");
            if (shouldActivatePrivacyUI() && nav && !btn) {
                injectPrivacyButton();
            } else if (!shouldActivatePrivacyUI() && btn) {
                btn.remove();
            }
            if (isMasked()) {
                applyMaskToTree(document.body);
            }
        });
        _observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    }

    window.toggleFinancialPrivacy = toggleFinancialPrivacy;
    window.refreshFinancialPrivacyUI = refreshFinancialPrivacyUI;

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", startPrivacyObserver);
    } else {
        startPrivacyObserver();
    }
})();
