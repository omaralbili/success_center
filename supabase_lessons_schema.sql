-- ==============================================================================
-- Supabase SQL Schema: دروس التقوية والملفات التعليمية (سنتر النجاح)
-- نفّذ هذا السكريبت داخل: Supabase Dashboard -> SQL Editor -> New Query
-- ==============================================================================

-- 1. إنشاء جدول دروس التقوية
create table if not exists public.remedial_lessons (
    id uuid primary key default gen_random_uuid(),
    title text not null,
    description text default '',
    teacher_name text not null,
    student_name text default '',
    category text default '',
    grade text default '',
    content_type text not null check (content_type in ('video', 'file')),
    content_url text not null,
    file_name text default '',
    created_at timestamptz not null default now()
);

-- 2. فهارس لتسريع البحث
create index if not exists idx_remedial_lessons_teacher
    on public.remedial_lessons (teacher_name, created_at desc);

-- 3. تفعيل Row Level Security (RLS)
alter table public.remedial_lessons enable row level security;

-- 4. صلاحيات الوصول لـ Data API (anon / authenticated)
grant select, insert, delete on public.remedial_lessons to anon, authenticated;

-- 5. سياسات RLS
-- السماح بعرض الدرس عبر الرابط المخصص (id) أو قائمة دروس المعلم
drop policy if exists "Allow read remedial_lessons" on public.remedial_lessons;
create policy "Allow read remedial_lessons"
    on public.remedial_lessons
    for select
    to anon, authenticated
    using (true);

-- السماح بإضافة درس جديد من منصة المعلمين
drop policy if exists "Allow insert remedial_lessons" on public.remedial_lessons;
create policy "Allow insert remedial_lessons"
    on public.remedial_lessons
    for insert
    to anon, authenticated
    with check (
        length(trim(title)) > 0
        and length(trim(teacher_name)) > 0
        and length(trim(content_url)) > 0
        and content_type in ('video', 'file')
    );

-- السماح بحذف درس
drop policy if exists "Allow delete remedial_lessons" on public.remedial_lessons;
create policy "Allow delete remedial_lessons"
    on public.remedial_lessons
    for delete
    to anon, authenticated
    using (true);

-- 6. إنشاء Storage Bucket لملفات المذاكرة والفيديوهات المرفوعة (اختياري لرفع الملفات مباشرة)
insert into storage.buckets (id, name, public)
values ('lesson-materials', 'lesson-materials', true)
on conflict (id) do nothing;

-- سياسات Storage لرفع وقراءة الملفات من bucket lesson-materials
drop policy if exists "Public read lesson materials" on storage.objects;
create policy "Public read lesson materials"
    on storage.objects
    for select
    to anon, authenticated
    using (bucket_id = 'lesson-materials');

drop policy if exists "Public insert lesson materials" on storage.objects;
create policy "Public insert lesson materials"
    on storage.objects
    for insert
    to anon, authenticated
    with check (bucket_id = 'lesson-materials');

drop policy if exists "Public delete lesson materials" on storage.objects;
create policy "Public delete lesson materials"
    on storage.objects
    for delete
    to anon, authenticated
    using (bucket_id = 'lesson-materials');
