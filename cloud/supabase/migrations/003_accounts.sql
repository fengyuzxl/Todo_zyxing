begin;
create extension if not exists pgcrypto with schema extensions;

create table if not exists shiyan_private.accounts (
    username text primary key,
    password_hash text not null,
    notebook_secret text not null unique
);
create table if not exists shiyan_private.device_sessions (
    digest text primary key,
    username text not null references shiyan_private.accounts on delete cascade,
    expires_at timestamptz not null
);
create table if not exists shiyan_private.login_limits (
    bucket text primary key, started timestamptz not null, attempts integer not null
);
alter table shiyan_private.accounts enable row level security;
alter table shiyan_private.device_sessions enable row level security;
alter table shiyan_private.login_limits enable row level security;
revoke all on shiyan_private.accounts, shiyan_private.device_sessions, shiyan_private.login_limits from public, anon, authenticated;

create or replace function shiyan_private.take_attempt(k text, maximum integer, period interval)
returns boolean language sql set search_path='' as $$
    insert into shiyan_private.login_limits as l values(k,now(),1)
    on conflict(bucket) do update set
        started=case when l.started+period<=now() then now() else l.started end,
        attempts=case when l.started+period<=now() then 1 else l.attempts+1 end
    returning attempts<=maximum
$$;
revoke all on function shiyan_private.take_attempt(text,integer,interval) from public, anon, authenticated;

create or replace function public.shiyan_account(request jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    action text := request->>'action';
    name text := lower(trim(request->>'username'));
    pass text := request->>'password';
    h jsonb := current_setting('request.headers',true)::jsonb;
    origin_hash text := encode(sha256(convert_to(coalesce(nullif(h->>'cf-connecting-ip',''),split_part(h->>'x-forwarded-for',',',1),'unknown'),'UTF8')),'hex');
    token text; stored_hash text; secret text;
begin
    if action='logout' then
        delete from shiyan_private.device_sessions where digest=encode(sha256(convert_to(h->>'x-shiyan-session','UTF8')),'hex');
        return '{"ok":true}'::jsonb;
    end if;
    if action is null or action not in ('register','login') or name is null or name !~ '^[a-z0-9_]{3,32}$'
       or pass is null or length(pass)<8 or octet_length(pass)>72 then
        return '{"error":"账号需为 3–32 位字母、数字或下划线；密码至少 8 位，最多 72 字节"}'::jsonb;
    end if;
    delete from shiyan_private.login_limits where started < now()-interval '2 hours';
    if not shiyan_private.take_attempt('ip:'||origin_hash,90,interval '10 minutes') then
        return '{"error":"尝试次数较多，请稍后再试"}'::jsonb;
    end if;
    if action='register' then
        if not shiyan_private.take_attempt('signup:'||origin_hash,8,interval '1 hour')
           or not shiyan_private.take_attempt('all-signups',120,interval '1 hour') then
            return '{"error":"注册次数较多，请稍后再试"}'::jsonb;
        end if;
        secret := 'm1:'||encode(extensions.gen_random_bytes(32),'hex');
        insert into shiyan_private.accounts values(name,extensions.crypt(pass,extensions.gen_salt('bf',11)),secret)
            on conflict(username) do nothing;
        if not found then return '{"error":"这个账号名已被使用"}'::jsonb; end if;
        insert into shiyan_private.notebooks(key_hash) values(encode(sha256(convert_to(secret,'UTF8')),'hex'));
    else
        if not shiyan_private.take_attempt('name:'||name,15,interval '10 minutes') then
            return '{"error":"尝试次数较多，请稍后再试"}'::jsonb;
        end if;
        select password_hash into stored_hash from shiyan_private.accounts where username=name;
        if extensions.crypt(pass,coalesce(stored_hash,'$2a$11$abcdefghijklmnopqrstuu')) is distinct from stored_hash then
            return '{"error":"账号或密码不正确"}'::jsonb;
        end if;
        delete from shiyan_private.login_limits where bucket='name:'||name;
    end if;
    token := 'a1:'||encode(extensions.gen_random_bytes(32),'hex');
    delete from shiyan_private.device_sessions where expires_at<=now();
    insert into shiyan_private.device_sessions values(encode(sha256(convert_to(token,'UTF8')),'hex'),name,now()+interval '90 days');
    return jsonb_build_object('username',name,'session',token);
end;
$$;

create or replace function public.shiyan_account_sync(request jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    h jsonb := current_setting('request.headers',true)::jsonb;
    token text := h->>'x-shiyan-session'; secret text;
begin
    if token ~ '^a1:[a-f0-9]{64}$' then
        select a.notebook_secret into secret from shiyan_private.device_sessions d
        join shiyan_private.accounts a using(username)
        where d.digest=encode(sha256(convert_to(token,'UTF8')),'hex') and d.expires_at>now();
    end if;
    if secret is null then raise insufficient_privilege using message='Session expired'; end if;
    perform set_config('request.headers',jsonb_build_object('x-shiyan-key',secret)::text,true);
    return public.shiyan_pair_sync(request);
end;
$$;
revoke all on function public.shiyan_account(jsonb),public.shiyan_account_sync(jsonb) from public;
grant execute on function public.shiyan_account(jsonb),public.shiyan_account_sync(jsonb) to anon,authenticated;
commit;
