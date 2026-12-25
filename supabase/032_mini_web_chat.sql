-- Proplync.mx · 032 · WebListo: the chat on each customer's page
-- -----------------------------------------------------------------------------
-- WHY THIS EXISTS
-- Visitors of a customer's page ask the same things again and again. The page
-- now has its own chat, apart from WhatsApp: ready questions with the owner's
-- answers, free text answered by the assistant, and "leave your details" when
-- it doesn't know. Nothing to connect: the owner turns it on in the panel.
--
-- WHY contact_mode ON mini_bot
-- The chat uses the same training as the assistant. 'whatsapp' (the default,
-- so no existing page changes) = no chat; 'both' = chat and WhatsApp;
-- 'chat' = chat only, and the server stops sending the number to the page.
--
-- WHY mini_inquiries
-- Without WhatsApp the visitor has to leave a way to be answered. Only the
-- owner reads these; the public endpoint writes with the service role.
--
-- Idempotent: safe to run twice.
-- -----------------------------------------------------------------------------

alter table mini_bot add column if not exists contact_mode text not null default 'whatsapp'
  check (contact_mode in ('whatsapp', 'both', 'chat'));

create table if not exists mini_inquiries (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references agencies(id) on delete cascade,
  name text not null check (length(name) <= 120),
  -- A phone number or an email, as the visitor typed it.
  contact text not null check (length(contact) <= 160),
  question text not null check (length(question) <= 1000),
  status text not null default 'new' check (status in ('new', 'done')),
  created_at timestamptz not null default now()
);

create index if not exists mini_inquiries_agency_idx on mini_inquiries (agency_id, created_at desc);

alter table mini_inquiries enable row level security;
drop policy if exists mini_inquiries_select_own on mini_inquiries;
create policy mini_inquiries_select_own on mini_inquiries for select using (agency_id = get_my_agency_id());
