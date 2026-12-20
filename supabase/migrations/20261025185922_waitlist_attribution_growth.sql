-- Only reduced, self-reported submission-touch categories. Legacy NULL means unknown.
ALTER TABLE public.waitlist
  ADD COLUMN attribution_source text CHECK (attribution_source IN ('github','google','bing','duckduckgo','reddit','hacker_news','x','linkedin','facebook','youtube','other','unknown')),
  ADD COLUMN attribution_method text CHECK (attribution_method IN ('utm','referrer','unknown')),
  ADD COLUMN referrer_domain text CHECK (referrer_domain IN ('github.com','google.com','google.com.hk','google.co.uk','bing.com','duckduckgo.com','reddit.com','news.ycombinator.com','twitter.com','x.com','t.co','linkedin.com','lnkd.in','facebook.com','youtube.com','other'));

CREATE INDEX IF NOT EXISTS waitlist_created_at_idx ON public.waitlist (created_at);

CREATE FUNCTION public.growth_waitlist_stats(p_since date, p_until date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE result jsonb;
BEGIN
  IF p_since IS NULL OR p_until IS NULL OR p_since >= p_until
    OR p_until > (now() AT TIME ZONE 'UTC')::date OR p_until - p_since > 1826 THEN
    RAISE EXCEPTION 'Invalid growth reporting date range';
  END IF;
  WITH counts AS (
    SELECT (created_at AT TIME ZONE 'UTC')::date AS day,
      coalesce(attribution_source, 'unknown') AS source, count(*) AS registrations
    FROM public.waitlist
    WHERE created_at >= p_since::timestamp AT TIME ZONE 'UTC'
      AND created_at < p_until::timestamp AT TIME ZONE 'UTC'
    GROUP BY 1, 2
  ), daily AS (
    SELECT day, sum(registrations) AS total, jsonb_object_agg(source, registrations) AS channels
    FROM counts GROUP BY day
  ), calendar AS (
    SELECT (p_since + n)::date AS day FROM generate_series(0, p_until-p_since-1) AS n
  ), enriched AS (
    SELECT calendar.day, coalesce(daily.total,0) AS registrations, coalesce(daily.channels,'{}'::jsonb) AS channels,
      sum(coalesce(daily.total,0)) OVER (ORDER BY calendar.day) +
      (SELECT count(*) FROM public.waitlist WHERE created_at < p_since::timestamp AT TIME ZONE 'UTC') AS cumulative_total
    FROM calendar LEFT JOIN daily USING (day)
  )
  SELECT jsonb_build_object(
    'as_of', now(), 'since', p_since, 'until', p_until,
    'total', (SELECT count(*) FROM public.waitlist),
    'days', jsonb_agg(jsonb_build_object('day', day, 'total', registrations, 'cumulative_total', cumulative_total, 'channels', channels) ORDER BY day)
  ) INTO result FROM enriched;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.growth_waitlist_stats(date,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.growth_waitlist_stats(date,date) TO service_role;
