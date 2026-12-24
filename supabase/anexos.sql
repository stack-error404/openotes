-- Openotes · anexos. Rode no SQL Editor do Supabase.
-- Cria um armazenamento privado "openotes"; não altera nada de outros apps.

insert into storage.buckets (id, name, public, file_size_limit)
values ('openotes', 'openotes', false, 10485760)  -- 10 MB por arquivo
on conflict (id) do nothing;

-- Cada usuário só lê e envia arquivos dentro da própria pasta (<id do usuário>/...).
drop policy if exists openotes_files_select on storage.objects;
create policy openotes_files_select on storage.objects
  for select to authenticated
  using (bucket_id = 'openotes' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists openotes_files_insert on storage.objects;
create policy openotes_files_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'openotes' and (storage.foldername(name))[1] = auth.uid()::text);

-- Sem update nem delete: um anexo nunca é sobrescrito.
