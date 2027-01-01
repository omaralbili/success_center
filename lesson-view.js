/* ===================================================
   lesson-view.js — عارض محتوى التقوية المخصص للطالب فقط
   يعرض فيديو واحداً أو ملفاً واحداً مرتبطاً بالـ id الموجود في الرابط
   =================================================== */

const DEFAULT_SUPABASE_URL = "https://txucyiwtjznoftwaevlu.supabase.co";
const DEFAULT_SUPABASE_ANON_KEY = "sb_publishable_YF8hMb7qIoipTSqdMUQCpg_kOIjv-ED";

function getSupabaseConfig() {
    let url = DEFAULT_SUPABASE_URL;
    let anonKey = DEFAULT_SUPABASE_ANON_KEY;
    try {
        url = (localStorage.getItem("center_supabase_url") || url || "").trim().replace(/\/+$/, "");
        anonKey = (localStorage.getItem("center_supabase_anon_key") || anonKey || "").trim();
    } catch (_) {}
    return { url, anonKey };
}

function escapeHtml(s) {
    return String(s || "")
        .replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function getYouTubeEmbedUrl(url) {
    try {
        const u = new URL(url);
        const host = u.hostname.replace("www.", "");
        if (host === "youtu.be") {
            const id = u.pathname.replace("/", "").trim();
            return id ? `https://www.youtube.com/embed/${id}?rel=0` : null;
        }
        if (host === "youtube.com" || host === "m.youtube.com") {
            const v = u.searchParams.get("v");
            if (v) return `https://www.youtube.com/embed/${v}?rel=0`;
            const shorts = u.pathname.match(/\/shorts\/([^/?]+)/);
            if (shorts) return `https://www.youtube.com/embed/${shorts[1]}?rel=0`;
            const embed = u.pathname.match(/\/embed\/([^/?]+)/);
            if (embed) return `https://www.youtube.com/embed/${embed[1]}?rel=0`;
        }
    } catch (_) {}
    return null;
}

function getGoogleDriveEmbedUrl(url) {
    const m = String(url || "").match(/\/d\/([a-zA-Z0-9_-]+)/);
    if (m && url.includes("drive.google.com")) {
        return `https://drive.google.com/file/d/${m[1]}/preview`;
    }
    return null;
}

function getVimeoEmbedUrl(url) {
    const m = String(url || "").match(/vimeo\.com\/(\d+)/);
    return m ? `https://player.vimeo.com/video/${m[1]}` : null;
}

function renderState(icon, title, message) {
    const card = document.getElementById("lvContentCard");
    if (!card) return;
    card.innerHTML = `
        <div class="lv-state">
            <i class="${icon}"></i>
            <h2>${escapeHtml(title)}</h2>
            <p>${escapeHtml(message)}</p>
        </div>
    `;
}

function renderLesson(lesson) {
    const card = document.getElementById("lvContentCard");
    const badge = document.getElementById("lvTypeBadge");
    if (!card) return;

    const isVideo = lesson.content_type === "video";
    document.title = `${lesson.title || "درس تقوية"} — سنتر النجاح`;

    if (badge) {
        badge.innerHTML = isVideo
            ? `<i class="fa-solid fa-circle-play"></i><span>فيديو تقوية</span>`
            : `<i class="fa-solid fa-file-lines"></i><span>ملف للمذاكرة</span>`;
    }

    const url = String(lesson.content_url || "").trim();
    const dateStr = lesson.created_at
        ? new Date(lesson.created_at).toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" })
        : "";

    let mediaHtml = "";

    if (isVideo) {
        const yt = getYouTubeEmbedUrl(url);
        const vimeo = getVimeoEmbedUrl(url);
        const drive = getGoogleDriveEmbedUrl(url);

        if (yt) {
            mediaHtml = `<div class="lv-media-wrap"><iframe class="lv-video-frame" src="${escapeHtml(yt)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div>`;
        } else if (vimeo) {
            mediaHtml = `<div class="lv-media-wrap"><iframe class="lv-video-frame" src="${escapeHtml(vimeo)}" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe></div>`;
        } else if (drive) {
            mediaHtml = `<div class="lv-media-wrap"><iframe class="lv-video-frame" src="${escapeHtml(drive)}" allow="autoplay" allowfullscreen></iframe></div>`;
        } else {
            mediaHtml = `<div class="lv-media-wrap"><video class="lv-video-player" src="${escapeHtml(url)}" controls playsinline preload="metadata"></video></div>`;
        }
        mediaHtml += `
            <div class="lv-actions">
                <a href="${escapeHtml(url)}" target="_blank" rel="noopener" class="lv-btn lv-btn-beige">
                    <i class="fa-solid fa-arrow-up-right-from-square"></i>
                    <span>فتح الفيديو في نافذة جديدة</span>
                </a>
            </div>
        `;
    } else {
        const lowerUrl = url.toLowerCase();
        const isPdf = lowerUrl.includes(".pdf") || (lesson.file_name || "").toLowerCase().endsWith(".pdf");
        const isImage = /\.(png|jpe?g|webp|gif)(\?|$)/i.test(lowerUrl);
        const drive = getGoogleDriveEmbedUrl(url);

        if (drive) {
            mediaHtml = `<iframe class="lv-file-frame" src="${escapeHtml(drive)}"></iframe>`;
        } else if (isPdf) {
            mediaHtml = `<iframe class="lv-file-frame" src="${escapeHtml(url)}"></iframe>`;
        } else if (isImage) {
            mediaHtml = `<div style="text-align:center;"><img src="${escapeHtml(url)}" alt="${escapeHtml(lesson.title)}" style="max-width:100%;border-radius:12px;border:1px solid var(--lv-border);"></div>`;
        } else {
            mediaHtml = `
                <div class="lv-file-card">
                    <i class="fa-solid fa-file-arrow-down big-icon"></i>
                    <div style="font-weight:700;font-size:16px;color:var(--lv-olive-dark);margin-bottom:6px;">${escapeHtml(lesson.file_name || lesson.title)}</div>
                    <div style="font-size:13.5px;color:var(--lv-muted);">اضغط بالأسفل لفتح الملف أو تحميله للمذاكرة.</div>
                </div>
            `;
        }

        mediaHtml += `
            <div class="lv-actions">
                <a href="${escapeHtml(url)}" target="_blank" rel="noopener" class="lv-btn lv-btn-olive">
                    <i class="fa-solid fa-download"></i>
                    <span>تحميل / فتح الملف للمذاكرة</span>
                </a>
            </div>
        `;
    }

    card.innerHTML = `
        <div class="lv-header">
            <h1>${escapeHtml(lesson.title || "محتوى تقوية")}</h1>
            <div class="lv-meta-row">
                <span><i class="fa-solid fa-chalkboard-user"></i> أ/ ${escapeHtml(lesson.teacher_name || "المعلم")}</span>
                ${lesson.student_name ? `<span><i class="fa-solid fa-user-graduate"></i> مخصص للطالب: ${escapeHtml(lesson.student_name)}</span>` : ""}
                ${(lesson.category || lesson.grade) ? `<span><i class="fa-solid fa-layer-group"></i> ${escapeHtml(lesson.category || "")} ${lesson.grade ? `(${escapeHtml(lesson.grade)})` : ""}</span>` : ""}
                ${dateStr ? `<span><i class="fa-regular fa-calendar"></i> ${escapeHtml(dateStr)}</span>` : ""}
            </div>
        </div>
        <div class="lv-body">
            ${lesson.description ? `<div class="lv-desc">${escapeHtml(lesson.description)}</div>` : ""}
            ${mediaHtml}
        </div>
    `;
}

async function initLessonViewer() {
    const params = new URLSearchParams(window.location.search);
    const id = (params.get("id") || "").trim();

    if (!id) {
        renderState("fa-solid fa-link-slash", "الرابط غير مكتمل", "يرجى فتح الرابط المرسل من معلمك مباشرة لعرض الفيديو أو الملف المخصص لك.");
        return;
    }

    const { url, anonKey } = getSupabaseConfig();
    if (!url || !anonKey) {
        renderState("fa-solid fa-database", "قاعدة البيانات غير مهيأة بعد", "يرجى إعداد رابط ومفتاح Supabase (URL & Anon Key) من لوحة المعلمين.");
        return;
    }

    try {
        const apiUrl = `${url}/rest/v1/remedial_lessons?id=eq.${encodeURIComponent(id)}&select=id,title,description,teacher_name,student_name,category,grade,content_type,content_url,file_name,created_at&limit=1`;
        const res = await fetch(apiUrl, {
            headers: {
                "apikey": anonKey,
                "Authorization": `Bearer ${anonKey}`,
                "Accept": "application/json"
            }
        });

        if (!res.ok) {
            renderState("fa-solid fa-triangle-exclamation", "تعذر تحميل المحتوى", "تأكد من صحة رابط Supabase وسياسات الجدول (RLS).");
            return;
        }

        const rows = await res.json();
        if (!Array.isArray(rows) || rows.length === 0) {
            renderState("fa-regular fa-folder-open", "المحتوى غير موجود", "ربما تم حذف هذا الدرس أو أن الرابط غير صحيح.");
            return;
        }

        renderLesson(rows[0]);
    } catch (_) {
        renderState("fa-solid fa-wifi", "تعذر الاتصال بالخادم", "تحقق من اتصال الإنترنت ثم أعد المحاولة.");
    }
}

document.addEventListener("DOMContentLoaded", initLessonViewer);
