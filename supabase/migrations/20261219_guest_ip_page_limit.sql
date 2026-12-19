-- Guest extraction allowance: 2 pages per IP in a rolling 24-hour window.
-- Store only an HMAC-SHA256 digest of the client IP, never the raw address.
create table if not exists public.guest_extraction_usage (
  job_id text primary key,
  ip_hash text not null,
  pages integer not null check (pages between 1 and 2),
  status text not null default 'reserved' check (status in ('reserved', 'completed', 'refunded')),
  created_at timestamptz not null default now()
);

create index if not exists guest_extraction_usage_ip_created_idx
  on public.guest_extraction_usage (ip_hash, created_at desc);

alter table public.guest_extraction_usage enable row level security;
revoke all on public.guest_extraction_usage from anon, authenticated;
grant all on public.guest_extraction_usage to service_role;

create or replace function public.reserve_guest_extraction_pages(
  p_ip_hash text,
  p_pages integer,
  p_job_id text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  used_pages integer;
  remaining integer;
  oldest_expiry timestamptz;
  retry_seconds integer;
begin
  if p_ip_hash is null or length(p_ip_hash) <> 64
     or p_pages is null or p_pages < 1 or p_pages > 2
     or p_job_id is null or length(p_job_id) > 64 then
    raise exception 'Invalid guest usage reservation';
  end if;

  -- Serialize concurrent requests from the same IP digest.
  perform pg_advisory_xact_lock(hashtextextended(p_ip_hash, 0));

  if exists (select 1 from guest_extraction_usage where job_id = p_job_id) then
    select greatest(0, 2 - coalesce(sum(pages), 0))::integer into remaining
    from guest_extraction_usage
    where ip_hash = p_ip_hash
      and ((status = 'completed' and created_at > now() - interval '24 hours')
        or (status = 'reserved' and created_at > now() - interval '30 minutes'));
    return jsonb_build_object('allowed', true, 'remaining_pages', coalesce(remaining, 2));
  end if;

  select coalesce(sum(pages), 0)::integer,
         min(case when status = 'completed' then created_at + interval '24 hours'
                  when status = 'reserved' then created_at + interval '30 minutes' end)
    into used_pages, oldest_expiry
  from guest_extraction_usage
  where ip_hash = p_ip_hash
    and ((status = 'completed' and created_at > now() - interval '24 hours')
      or (status = 'reserved' and created_at > now() - interval '30 minutes'));

  remaining := greatest(0, 2 - used_pages);
  if p_pages > remaining then
    retry_seconds := greatest(1, ceil(extract(epoch from (coalesce(oldest_expiry, now() + interval '24 hours') - now())))::integer);
    return jsonb_build_object('allowed', false, 'remaining_pages', remaining, 'retry_after_seconds', retry_seconds);
  end if;

  insert into guest_extraction_usage(job_id, ip_hash, pages, status)
  values (p_job_id, p_ip_hash, p_pages, 'reserved');

  return jsonb_build_object('allowed', true, 'remaining_pages', remaining - p_pages);
end;
$$;

create or replace function public.finalize_guest_extraction_pages(
  p_job_id text,
  p_final_status text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_final_status not in ('completed', 'refunded') then
    raise exception 'Invalid guest usage final status';
  end if;

  update guest_extraction_usage
     set status = p_final_status
   where job_id = p_job_id and status = 'reserved';
end;
$$;

revoke all on function public.reserve_guest_extraction_pages(text, integer, text) from public, anon, authenticated;
revoke all on function public.finalize_guest_extraction_pages(text, text) from public, anon, authenticated;
grant execute on function public.reserve_guest_extraction_pages(text, integer, text) to service_role;
grant execute on function public.finalize_guest_extraction_pages(text, text) to service_role;
