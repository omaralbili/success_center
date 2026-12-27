/* ===================================================
   nav-shell.js — شريط التنقل العلوي الموحد للنظام (Enterprise Shell)
   يظهر للإدارة فقط في الصفحات الإدارية ويختفي تماماً عند الطباعة أو في وضع الطالب
   =================================================== */
(function () {
    const NAV_ITEMS = [
        { href: "index.html", icon: "fa-solid fa-cash-register", label: "التحصيل" },
        { href: "dashboard.html", icon: "fa-solid fa-chart-pie", label: "لوحة التحكم", masterOnly: true },
        { href: "daily-reports.html", icon: "fa-solid fa-file-invoice-dollar", label: "التقارير والمتابعة", masterOnly: true },
        { href: "pending-payments.html", icon: "fa-solid fa-hourglass-half", label: "العمليات المعلقة", masterOnly: true },
        { href: "students.html", icon: "fa-solid fa-user-graduate", label: "الطلاب" },
        { href: "attendance.html", icon: "fa-solid fa-clipboard-user", label: "الحضور والغياب" },
        { href: "expenses.html", icon: "fa-solid fa-wallet", label: "المصروفات" },
        { href: "student-inquiry.html", icon: "fa-solid fa-magnifying-glass", label: "الاستعلام" }
    ];

    function getAdminTier() {
        if (sessionStorage.getItem("userRole") === "admin") {
            const t = sessionStorage.getItem("adminTier");
            if (t) return t;
        }
        try {
            const raw = localStorage.getItem("center_admin_session");
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.role === "admin" && (!parsed.exp || Date.now() < parsed.exp)) {
                    return parsed.tier || "secretary";
                }
            }
        } catch (_) {}
        return null;
    }

    function isAdminSessionActive() {
        return getAdminTier() !== null;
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

        if (existing) existing.remove();

        const nav = document.createElement("nav");
        nav.id = "enterpriseTopNav";
        nav.className = "enterprise-top-nav hide-on-print";
        nav.setAttribute("aria-label", "التنقل الرئيسي");

        const activeTier = getAdminTier();
        const visibleItems = NAV_ITEMS.filter(item => !item.masterOnly || activeTier === "master");

        const linksHtml = visibleItems.map(item => {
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

    function setupScrollAndReveals() {
        const nav = document.getElementById("enterpriseTopNav");
        if (nav) {
            const onScroll = () => {
                nav.classList.toggle("is-scrolled", window.scrollY > 12);
            };
            window.addEventListener("scroll", onScroll, { passive: true });
            onScroll();
        }

        const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const targets = document.querySelectorAll(".section, .kpi-card, .kpi-card-rep, .chart-card-box, .table-panel-card");
        if (reduceMotion || typeof IntersectionObserver === "undefined") {
            targets.forEach(el => el.classList.add("is-visible"));
            return;
        }

        const obs = new IntersectionObserver((entries) => {
            entries.forEach((entry, i) => {
                if (entry.isIntersecting) {
                    entry.target.style.transitionDelay = `${Math.min(i * 45, 220)}ms`;
                    entry.target.classList.add("is-visible");
                    obs.unobserve(entry.target);
                }
            });
        }, { threshold: 0.06 });

        targets.forEach(el => {
            el.classList.add("sc-reveal");
            obs.observe(el);
        });
    }

    window.renderEnterpriseTopNav = renderEnterpriseTopNav;

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => {
            renderEnterpriseTopNav();
            setupScrollAndReveals();
        });
    } else {
        renderEnterpriseTopNav();
        setupScrollAndReveals();
    }
})();
