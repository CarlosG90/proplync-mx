-- Proplync.mx · 033 · WebListo: the owner's own appointments and blocked hours
-- -----------------------------------------------------------------------------
-- WHY THIS EXISTS
-- A calendar that only knows what came through the page offers hours that are
-- already taken: the appointment agreed by phone, lunch, a holiday. The owner
-- now records those in the panel (mini/api/panel.js ?resource=agenda), and they
-- take the hour off the public page like any request.
--
-- source: 'page' a client asked for it · 'manual' the owner wrote it down ·
--         'block' hours nobody can book (client_name holds the owner's label).
-- client_phone is optional for what the owner writes down. A block can last a
-- whole day, so minutes now reaches 1440.
--
-- Idempotent: safe to run twice.
-- -----------------------------------------------------------------------------

alter table mini_appointments add column if not exists source text not null default 'page';
alter table mini_appointments drop constraint if exists mini_appointments_source_check;
alter table mini_appointments add constraint mini_appointments_source_check check (source in ('page', 'manual', 'block'));

alter table mini_appointments alter column client_phone drop not null;

alter table mini_appointments drop constraint if exists mini_appointments_minutes_check;
alter table mini_appointments add constraint mini_appointments_minutes_check check (minutes between 10 and 1440);
