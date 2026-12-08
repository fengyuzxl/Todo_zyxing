begin;

-- Only provisioned 256-bit pairing credentials can access a notebook.
-- Realtime carries an invalidation event, never a title, key or snapshot.
create table if not exists shiyan_private.notebooks (
    key_hash text primary key,
    room uuid not null unique default gen_random_uuid(),
    revision bigint not null default 0,
    data jsonb not null default '{"tasks":[],"lists":[]}'::jsonb
);
alter table shiyan_private.notebooks enable row level security;
revoke all on shiyan_private.notebooks from public, anon, authenticated;

create or replace function public.shiyan_pair_sync(request jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    pair text := current_setting('request.headers',true)::jsonb->>'x-shiyan-key';
    fingerprint text;
    result jsonb;
    changed_room uuid;
    next_revision bigint;
begin
    if pair is null or pair !~ '^m1:[0-9a-f]{64}$' then
        raise insufficient_privilege using message='Invalid pairing';
    end if;
    fingerprint := encode(sha256(convert_to(pair,'UTF8')),'hex');
    select jsonb_build_object('revision',n.revision,'data',n.data,'room',n.room)
        into result from shiyan_private.notebooks n where n.key_hash=fingerprint;
    if not found then raise insufficient_privilege using message='Invalid pairing'; end if;
    if request->>'op'='read' then return result; end if;
    if request->>'op' is distinct from 'write'
       or jsonb_typeof(request->'revision') is distinct from 'number'
       or (request->>'revision') !~ '^[0-9]{1,16}$'
       or jsonb_typeof(request->'data'->'tasks') is distinct from 'array'
       or jsonb_typeof(request->'data'->'lists') is distinct from 'array'
       or octet_length((request->'data')::text)>20971520 then
        raise invalid_parameter_value using message='Invalid sync request';
    end if;
    update shiyan_private.notebooks n set data=request->'data',revision=n.revision+1
      where n.key_hash=fingerprint and n.revision=(request->>'revision')::bigint
      returning n.room,n.revision into changed_room,next_revision;
    if not found then return '{"retry":true}'::jsonb; end if;
    perform realtime.send('{}'::jsonb,'changed','shiyan-'||changed_room::text,false);
    return jsonb_build_object('revision',next_revision);
end;
$$;
revoke all on function public.shiyan_pair_sync(jsonb) from public;
grant execute on function public.shiyan_pair_sync(jsonb) to anon,authenticated;
commit;
