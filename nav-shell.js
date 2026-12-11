/* ===================================================
   nav-shell.js — شريط التنقل العلوي الموحد للنظام (Enterprise Shell)
   يظهر للإدارة فقط في الصفحات الإدارية ويختفي تماماً عند الطباعة أو في وضع الطالب
   =================================================== */
(function () {
    const NAV_ITEMS = [
        { href: "index.html", icon: "fa-solid fa-cash-register", label: "التحصيل" },
        { href: "dashboard.html", icon: "fa-solid fa-chart-pie", label: "لوحة التحكم" },
        { href: "daily-reports.html", icon: "fa-solid fa-file-invoice-dollar", label: "التقارير والمتابعة" },
        { href: "pending-payments.html", icon: "fa-solid fa-hourglass-half", label: "العمليات المعلقة" },
        { href: "students.html", icon: "fa-solid fa-user-graduate", label: "الطلاب" },
        { href: "attendance.html", icon: "fa-solid fa-clipboard-user", label: "الحضور والغياب" },
        { href: "expenses.html", icon: "fa-solid fa-wallet", label: "المصروفات" },
        { href: "student-inquiry.html", icon: "fa-solid fa-magnifying-glass", label: "الاستعلام" }
    ];

    function isAdminSessionActive() {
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

    function getCurrentFileName() {
        const path = window.location.pathname || "";
        const file = path.split("/").pop() || "index.html";
        return file.toLowerCase();
    }

    function renderEnterpriseTopNav() {
        const existing = document.getElementById("enterpriseTopNav");
        if (!isAdminSessionActive()) {
            if (existing) existing.remove();
            return;
        }

        // على index.html لا نظهر الشريط إلا بعد دخول لوحة التحصيل (وليس على شاشة الترحيب)
        const curFile = getCurrentFileName();
        if (curFile === "index.html" || curFile === "") {
            const mainApp = document.getElementById("mainAppScreen");
            if (mainApp && mainApp.style.display === "none") {
                if (existing) existing.remove();
                return;
            }
        }

        if (existing) return;

        const nav = document.createElement("nav");
        nav.id = "enterpriseTopNav";
        nav.className = "enterprise-top-nav hide-on-print";
        nav.setAttribute("aria-label", "التنقل الرئيسي");

        const linksHtml = NAV_ITEMS.map(item => {
            const isActive = (curFile === item.href.toLowerCase()) || ((curFile === "" || curFile === "/") && item.href === "index.html");
            return `<a href="${item.href}" class="enterprise-nav-link ${isActive ? "active" : ""}">
                <i class="${item.icon}"></i>
                <span>${item.label}</span>
            </a>`;
        }).join("");

        nav.innerHTML = `
            <div class="enterprise-nav-header">
                <div class="enterprise-nav-brand">
                    <img src="logo.png" alt="سنتر النجاح">
                    <span>سنتر النجاح</span>
                </div>
                <button type="button" id="enterpriseNavToggle" class="enterprise-nav-toggle" aria-expanded="false" aria-label="تبديل قائمة التنقل">
                    <i class="fa-solid fa-bars"></i>
                    <span>القائمة</span>
                </button>
            </div>
            <div class="enterprise-nav-links" id="enterpriseNavLinks">
                ${linksHtml}
            </div>
        `;

        document.body.insertBefore(nav, document.body.firstChild);

        const toggleBtn = document.getElementById("enterpriseNavToggle");
        if (toggleBtn) {
            toggleBtn.addEventListener("click", () => {
                const isOpen = nav.classList.toggle("open");
                toggleBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");
                const icon = toggleBtn.querySelector("i");
                if (icon) icon.className = isOpen ? "fa-solid fa-xmark" : "fa-solid fa-bars";
            });
        }
    }

    window.renderEnterpriseTopNav = renderEnterpriseTopNav;

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", renderEnterpriseTopNav);
    } else {
        renderEnterpriseTopNav();
    }
})();
