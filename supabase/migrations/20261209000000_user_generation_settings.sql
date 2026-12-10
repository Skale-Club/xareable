create table if not exists public.user_generation_settings (
    user_id uuid primary key references public.profiles(id) on delete cascade,
    provider text not null default 'default' check (provider in ('default', 'openai')),
    openai_key_ciphertext text not null check (openai_key_ciphertext like 'enc:v1:%')
);

alter table public.user_generation_settings enable row level security;
revoke all on public.user_generation_settings from public, anon, authenticated;
grant select, insert, update, delete on public.user_generation_settings to service_role;
