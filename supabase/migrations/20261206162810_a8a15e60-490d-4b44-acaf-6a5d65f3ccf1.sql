CREATE OR REPLACE FUNCTION public.start_session(
  p_visitor uuid,
  p_secret text,
  p_route uuid,
  p_lat double precision,
  p_lng double precision,
  p_accuracy double precision,
  p_target_group uuid DEFAULT NULL::uuid
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  v visitors;
  uid uuid := auth.uid();
  sid uuid;
  gid uuid;
  g bus_groups;
  match text := 'new_group';
  dist double precision;
  route_dist double precision;
  old record;
  max_c int := get_setting('max_contributors')::int;
  join_r numeric := get_setting('group_join_radius_m');
  timeout_s numeric := get_setting('session_timeout_s');
begin
  if not verify_visitor(p_visitor, p_secret) then raise exception 'INVALID_VISITOR'; end if;
  select * into v from visitors where id = p_visitor;
  if not exists (select 1 from routes where id = p_route and status = 'published') then raise exception 'ROUTE_UNAVAILABLE'; end if;
  if p_lat is null or p_lng is null or p_accuracy is null or p_accuracy <= 0 or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'INVALID_COORDS'; end if;
  if not in_service_area(p_lat, p_lng) then raise exception 'OUT_OF_AREA'; end if;
  if p_accuracy > get_setting('max_accuracy_m') then raise exception 'LOW_ACCURACY'; end if;
  if (select count(*) from location_sessions where visitor_id = p_visitor and started_at > now() - interval '10 minutes')
     >= get_setting('max_sessions_per_10min') then raise exception 'RATE_LIMIT'; end if;

  perform expire_stale();

  -- one active session per device
  for old in update location_sessions set status = 'ended', ended_at = now(), end_reason = 'substituida'
             where visitor_id = p_visitor and status = 'active' returning id, group_id loop
    perform finalize_session(old.id); perform recompute_group(old.group_id);
  end loop;

  route_dist := distance_to_route(p_route, p_lat, p_lng);

  if p_target_group is not null then
    select * into g from bus_groups where id = p_target_group and route_id = p_route for update;
    if found then
      dist := haversine_m(g.lat, g.lng, p_lat, p_lng);
      if g.status <> 'active' then
        select public.haversine_m(e.lat, e.lng, p_lat, p_lng) into dist from public.group_estimate(g.id, now()) e;
        if dist is null then dist := public.haversine_m(g.lat, g.lng, p_lat, p_lng); end if;
      end if;
      if g.status = 'active' then
        if g.active_contributors >= max_c then raise exception 'GROUP_FULL'; end if;
        if dist <= join_r + least(p_accuracy, 100) + g.accuracy_m then gid := g.id; match := 'joined_active';
        else match := 'target_mismatch'; end if;
      else
        if dist <= get_setting('stale_join_radius_m') + least(p_accuracy, 100)
           and (route_dist is null or route_dist <= get_setting('route_max_distance_m') + least(p_accuracy, 100)) then
          gid := g.id; match := 'joined_stale';
        else match := 'target_mismatch'; end if;
      end if;
    else match := 'target_mismatch'; end if;
  end if;

  if gid is null and match <> 'target_mismatch' then
    select * into g from bus_groups where route_id = p_route and status = 'active'
      and haversine_m(lat, lng, p_lat, p_lng) <= join_r + least(p_accuracy, 100) + accuracy_m
      order by haversine_m(lat, lng, p_lat, p_lng) limit 1 for update;
    if found then
      if g.active_contributors >= max_c then raise exception 'GROUP_FULL'; end if;
      gid := g.id; match := 'joined_active';
    end if;
  end if;

  if gid is null and match <> 'target_mismatch' and route_dist <= get_setting('route_max_distance_m') + least(p_accuracy, 100) then
    select candidate.id into gid from public.bus_groups candidate cross join lateral public.group_estimate(candidate.id, now()) e
      where candidate.route_id = p_route and candidate.status <> 'active' and public.haversine_m(e.lat, e.lng, p_lat, p_lng) <= get_setting('stale_join_radius_m') + least(p_accuracy, 100)
      order by public.haversine_m(e.lat, e.lng, p_lat, p_lng) limit 1 for update of candidate;
    if gid is not null then match := 'joined_stale'; end if;
  end if;

  if gid is null then
    insert into bus_groups(route_id, lat, lng, accuracy_m, active_contributors, status, last_update)
      values (p_route, p_lat, p_lng, p_accuracy, 0, 'active', now()) returning id into gid;
    if match <> 'target_mismatch' then match := 'new_group'; end if;
  end if;

  -- Only attribute to the currently authenticated user (never inherit another account's visitor.user_id).
  insert into location_sessions(visitor_id, user_id, route_id, group_id, update_count, accepted_count,
     first_accepted_at, last_accepted_at, last_lat, last_lng, last_accuracy)
    values (p_visitor, uid, p_route, gid, 1, 1, now(), now(), p_lat, p_lng, p_accuracy) returning id into sid;
  insert into gps_updates(session_id, lat, lng, accuracy_m, accepted) values (sid, p_lat, p_lng, p_accuracy, true);
  update visitors set last_seen_at = now() where id = p_visitor;
  perform recompute_group(gid);

  return json_build_object('session_id', sid, 'group_id', gid, 'match', match,
    'off_route', coalesce(route_dist > get_setting('route_max_distance_m'), false),
    'update_interval_s', get_setting('update_interval_s'), 'timeout_s', timeout_s,
    'contributors', (select active_contributors from bus_groups where id = gid));
end $function$;

CREATE OR REPLACE FUNCTION public.claim_visitor(p_visitor uuid, p_secret text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
declare
  uid uuid := auth.uid();
  v visitors;
  r record;
  claimed_n int := 0;
  credited_n int := 0;
  credited_xp int := 0;
  before_xp int := 0;
  after_xp int := 0;
  has_active boolean := false;
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  if not verify_visitor(p_visitor, p_secret) then raise exception 'INVALID_VISITOR'; end if;

  select * into v from visitors where id = p_visitor for update;
  if v.user_id is not null and v.user_id <> uid then raise exception 'ALREADY_LINKED'; end if;

  -- Attach only unowned anonymous sessions belonging to this verified device visitor
  update location_sessions
     set user_id = uid
   where visitor_id = p_visitor
     and user_id is null;
  get diagnostics claimed_n = row_count;

  select coalesce(xp, 0) into before_xp from profiles where id = uid;

  for r in
    select id
      from location_sessions
     where visitor_id = p_visitor
       and user_id = uid
       and validation = 'valid'
       and not xp_credited
  loop
    perform credit_session(r.id);
    credited_n := credited_n + 1;
  end loop;

  select coalesce(xp, 0) into after_xp from profiles where id = uid;
  credited_xp := greatest(0, after_xp - before_xp);

  select exists (
    select 1 from location_sessions where visitor_id = p_visitor and status = 'active'
  ) into has_active;

  -- Retire the anonymous visitor secret when no session is currently active so it can never be claimed again
  if has_active then
    update visitors set user_id = uid where id = p_visitor;
  else
    update visitors
       set user_id = uid,
           secret_hash = 'claimed:' || encode(extensions.gen_random_bytes(16), 'hex')
     where id = p_visitor;
  end if;

  return json_build_object(
    'linked', true,
    'claimed_sessions', claimed_n,
    'credited_sessions', credited_n,
    'credited_xp', credited_xp,
    'retired', not has_active
  );
end $function$;