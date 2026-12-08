begin;

-- The Realtime publication contains only version notices. Task content stays
-- outside the exposed API schemas and is read through the authenticated RPC.
create schema if not exists shiyan_private;
revoke all on schema shiyan_private from public, anon, authenticated;

create table if not exists shiyan_private.snapshots (
    owner_id uuid primary key references auth.users(id) on delete cascade,
    revision bigint not null default 0,
    data jsonb not null default '{"tasks":[],"lists":[]}'::jsonb
);
revoke all on shiyan_private.snapshots from public, anon, authenticated;

create table if not exists public.shiyan_versions (
    owner_id uuid primary key references auth.users(id) on delete cascade,
    revision bigint not null
);
alter table public.shiyan_versions enable row level security;
revoke all on public.shiyan_versions from public, anon, authenticated;
grant select on public.shiyan_versions to authenticated;
drop policy if exists shiyan_read_own_version on public.shiyan_versions;
create policy shiyan_read_own_version on public.shiyan_versions
    for select to authenticated using (owner_id = (select auth.uid()));

create or replace function public.shiyan_sync(request jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    owner uuid := auth.uid();
    snapshot jsonb;
    next_revision bigint;
    expected bigint;
begin
    if owner is null then
        raise insufficient_privilege using message = 'Sign in to sync';
    end if;
    if request->>'op' = 'read' then
        select jsonb_build_object('revision', s.revision, 'data', s.data)
          into snapshot from shiyan_private.snapshots s where s.owner_id = owner;
        return coalesce(snapshot, '{"revision":0,"data":{"tasks":[],"lists":[]}}'::jsonb);
    end if;
    if (request->>'op') is distinct from 'write'
       or jsonb_typeof(request->'revision') is distinct from 'number'
       or (request->>'revision') !~ '^[0-9]{1,16}$'
       or jsonb_typeof(request->'data'->'tasks') is distinct from 'array'
       or jsonb_typeof(request->'data'->'lists') is distinct from 'array'
       or octet_length((request->'data')::text) > 20971520 then
        raise invalid_parameter_value using message = 'Invalid sync request';
    end if;
    expected := (request->>'revision')::bigint;
    insert into shiyan_private.snapshots(owner_id) values(owner)
        on conflict (owner_id) do nothing;
    update shiyan_private.snapshots s
       set data = request->'data', revision = s.revision + 1
     where s.owner_id = owner and s.revision = expected
     returning s.revision into next_revision;
    if not found then return '{"retry":true}'::jsonb; end if;
    insert into public.shiyan_versions(owner_id,revision) values(owner,next_revision)
        on conflict (owner_id) do update set revision = excluded.revision;
    return jsonb_build_object('revision',next_revision);
end;
$$;
revoke all on function public.shiyan_sync(jsonb) from public, anon, authenticated;
grant execute on function public.shiyan_sync(jsonb) to authenticated;

do $$
begin
    if not exists (select 1 from pg_publication_tables
        where pubname='supabase_realtime' and schemaname='public' and tablename='shiyan_versions') then
        alter publication supabase_realtime add table public.shiyan_versions;
    end if;
end;
$$;
commit;
