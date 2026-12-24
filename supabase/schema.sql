-- Openotes · tabela de notas. Rode no SQL Editor do Supabase.
-- Só cria objetos novos com o prefixo "openotes_"; não altera outras tabelas.

create table if not exists public.openotes_notes (
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id          text not null,
  title       text not null,
  folder      text not null default '',
  body        text not null default '',
  created_at  bigint not null,
  updated_at  bigint not null,
  deleted_at  bigint,
  -- controle de conflito: o app só sobrescreve a versão que ele conhece
  version     bigint not null default 1,
  synced_at   timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists openotes_notes_synced_idx
  on public.openotes_notes (user_id, synced_at);

create or replace function public.openotes_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.version := old.version + 1;
  else
    new.version := 1;
  end if;
  new.synced_at := now();
  return new;
end;
$$;

drop trigger if exists openotes_notes_touch on public.openotes_notes;
create trigger openotes_notes_touch
  before insert or update on public.openotes_notes
  for each row execute function public.openotes_touch();

-- Cada usuário só enxerga e altera as próprias notas.
alter table public.openotes_notes enable row level security;

drop policy if exists openotes_select_own on public.openotes_notes;
create policy openotes_select_own on public.openotes_notes
  for select using (auth.uid() = user_id);

drop policy if exists openotes_insert_own on public.openotes_notes;
create policy openotes_insert_own on public.openotes_notes
  for insert with check (auth.uid() = user_id);

drop policy if exists openotes_update_own on public.openotes_notes;
create policy openotes_update_own on public.openotes_notes
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Sem DELETE: a exclusão é lógica (deleted_at), para propagar aos outros aparelhos.
revoke all on public.openotes_notes from anon, authenticated;
grant select, insert, update on public.openotes_notes to authenticated;
