-- Proplync.mx · 038 · WebListo Tienda goes on sale: its own renewal notices
-- A shop month can end while the page goes on (bought on top of a longer plan), so mini_reminders needs
-- two more kinds. Idempotent.
alter table mini_reminders drop constraint if exists mini_reminders_kind_check;
alter table mini_reminders add constraint mini_reminders_kind_check
  check (kind in ('d10', 'd3', 'd0', 'pro_d3', 'pro_d0'));
