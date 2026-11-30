-- Proposed migration. Validated locally only.
CREATE SCHEMA IF NOT EXISTS kitchen_attribution;
REVOKE ALL ON SCHEMA kitchen_attribution FROM PUBLIC, anon, authenticated;

CREATE TABLE kitchen_attribution.google_business_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO kitchen_attribution.google_business_control DEFAULT VALUES;

CREATE TABLE kitchen_attribution.google_business_counts (
  day date NOT NULL,
  placement text NOT NULL CHECK (placement IN ('website', 'menu')),
  event_name text NOT NULL CHECK (event_name IN ('visit', 'begin_checkout')),
  event_count bigint NOT NULL DEFAULT 1 CHECK (event_count > 0),
  PRIMARY KEY (day, placement, event_name)
);

CREATE TABLE kitchen_attribution.google_business_orders (
  order_id text PRIMARY KEY REFERENCES public.kitchen_orders(id) ON DELETE CASCADE,
  placement text NOT NULL CHECK (placement IN ('website', 'menu')),
  notice_version text NOT NULL CHECK (notice_version = 'google-business-v1'),
  expires_at timestamptz NOT NULL
);
CREATE INDEX google_business_orders_expiry_idx ON kitchen_attribution.google_business_orders(expires_at);

CREATE TABLE kitchen_attribution.google_business_monthly_pending (
  month date NOT NULL,
  placement text NOT NULL CHECK (placement IN ('website', 'menu')),
  paid_orders bigint NOT NULL,
  revenue_eur numeric NOT NULL,
  PRIMARY KEY (month, placement)
);

CREATE TABLE kitchen_attribution.google_business_monthly (
  month date NOT NULL,
  placement text NOT NULL CHECK (placement IN ('website', 'menu')),
  visits_band_from bigint,
  checkout_band_from bigint,
  paid_orders_band_from bigint,
  revenue_band_from_eur numeric,
  PRIMARY KEY (month, placement)
);

ALTER TABLE kitchen_attribution.google_business_control ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitchen_attribution.google_business_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitchen_attribution.google_business_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitchen_attribution.google_business_monthly_pending ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitchen_attribution.google_business_monthly ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA kitchen_attribution FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.kitchen_google_business_enabled()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $$
  SELECT coalesce((SELECT enabled FROM kitchen_attribution.google_business_control WHERE singleton), false);
$$;

-- Source, medium and campaign are fixed for this integration. Only validated
-- placement is carried to the commercial statistics.
CREATE FUNCTION kitchen_attribution.valid_google_business(p_attribution jsonb)
RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path TO pg_catalog
AS $$
  SELECT coalesce(
    p_attribution->>'utm_source' = 'google'
    AND p_attribution->>'utm_medium' = 'organic'
    AND p_attribution->>'utm_campaign' = 'google_business_profile'
    AND p_attribution->>'utm_content' IN ('website', 'menu')
    AND p_attribution->>'notice_version' = 'google-business-v1',
    false
  );
$$;

CREATE FUNCTION public.kitchen_google_business_record_event(p_attribution jsonb, p_event text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $$
BEGIN
  IF NOT public.kitchen_google_business_enabled()
     OR NOT kitchen_attribution.valid_google_business(p_attribution)
     OR p_event IS NULL OR p_event NOT IN ('visit', 'begin_checkout') THEN
    RETURN;
  END IF;

  INSERT INTO kitchen_attribution.google_business_counts AS counts (day, placement, event_name)
  VALUES ((now() AT TIME ZONE 'Europe/Rome')::date, p_attribution->>'utm_content', p_event)
  ON CONFLICT (day, placement, event_name)
  DO UPDATE SET event_count = counts.event_count + 1;
END;
$$;

CREATE FUNCTION kitchen_attribution.capture_google_business_order()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $$
DECLARE
  v_attribution jsonb;
BEGIN
  IF NEW.venue_id = 'walrus-main' AND auth.uid() IS NOT NULL AND NEW.customer_id = auth.uid() THEN
    v_attribution := nullif(current_setting('walbox.google_business_attribution', true), '')::jsonb;
    IF v_attribution IS NOT NULL AND public.kitchen_google_business_enabled()
       AND kitchen_attribution.valid_google_business(v_attribution) THEN
      LOCK TABLE kitchen_attribution.google_business_orders IN ROW EXCLUSIVE MODE NOWAIT;
      INSERT INTO kitchen_attribution.google_business_orders (order_id, placement, notice_version, expires_at)
      VALUES (NEW.id, v_attribution->>'utm_content', v_attribution->>'notice_version', NEW.created_at + interval '720 hours');
    END IF;
  END IF;
  RETURN NEW;
EXCEPTION
  WHEN OTHERS THEN
    -- The analytics write is rolled back independently of order creation.
    RETURN NEW;
END;
$$;

CREATE TRIGGER kitchen_google_business_order_insert
AFTER INSERT ON public.kitchen_orders
FOR EACH ROW EXECUTE FUNCTION kitchen_attribution.capture_google_business_order();

CREATE FUNCTION public.kitchen_customer_create_attributed_order(
  p_venue_id text, p_nickname text, p_customer_note text, p_items jsonb,
  p_fulfillment_type text, p_payment_lane text, p_client_request_id uuid,
  p_pickup_slot text, p_attribution jsonb
)
RETURNS public.kitchen_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $$
DECLARE
  v_order public.kitchen_orders;
  v_previous text := coalesce(current_setting('walbox.google_business_attribution', true), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'customer_session_required';
  END IF;

  BEGIN
    IF p_venue_id = 'walrus-main' AND public.kitchen_google_business_enabled()
       AND kitchen_attribution.valid_google_business(p_attribution) THEN
      PERFORM set_config('walbox.google_business_attribution', jsonb_build_object(
        'utm_source', 'google', 'utm_medium', 'organic', 'utm_campaign', 'google_business_profile',
        'utm_content', p_attribution->>'utm_content', 'notice_version', p_attribution->>'notice_version'
      )::text, true);
    END IF;
  EXCEPTION
    WHEN OTHERS THEN
      NULL;
  END;

  -- The existing RPC owns validation, pickup and idempotency. The trigger
  -- runs only for a new INSERT, so a retry cannot relabel a previous order.
  IF p_pickup_slot IS NULL THEN
    v_order := public.kitchen_customer_create_order_v2(p_venue_id, p_nickname,
      p_customer_note, p_items, p_fulfillment_type, p_payment_lane, p_client_request_id);
  ELSE
    v_order := public.kitchen_customer_create_order_v3(p_venue_id, p_nickname,
      p_customer_note, p_items, p_fulfillment_type, p_payment_lane, p_client_request_id, p_pickup_slot);
  END IF;
  PERFORM set_config('walbox.google_business_attribution', v_previous, true);
  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.kitchen_google_business_enabled() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.kitchen_google_business_enabled() TO anon, authenticated;
REVOKE ALL ON FUNCTION public.kitchen_google_business_record_event(jsonb, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.kitchen_google_business_record_event(jsonb, text) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.kitchen_customer_create_attributed_order(text, text, text, jsonb, text, text, uuid, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.kitchen_customer_create_attributed_order(text, text, text, jsonb, text, text, uuid, text, jsonb) TO authenticated;

-- One row per day and placement in Rome local time. Revenue is the order
-- total in EUR for orders currently confirmed paid. No payment payloads
-- or customer data are copied. Daily paid metrics use paid_at.
CREATE VIEW kitchen_attribution.google_business_daily
WITH (security_invoker = true) AS
WITH metrics AS (
  SELECT day, placement,
    coalesce(sum(event_count) FILTER (WHERE event_name = 'visit'), 0) AS visits,
    coalesce(sum(event_count) FILTER (WHERE event_name = 'begin_checkout'), 0) AS checkout_starts,
    0::bigint AS paid_orders, 0::numeric AS revenue_eur
  FROM kitchen_attribution.google_business_counts
  GROUP BY 1, 2
  UNION ALL
  SELECT (o.paid_at AT TIME ZONE 'Europe/Rome')::date, a.placement,
    0::bigint, 0::bigint, count(*), sum(o.total)
  FROM kitchen_attribution.google_business_orders a
  JOIN public.kitchen_orders o ON o.id = a.order_id
  WHERE o.payment_status = 'paid' AND o.paid_at IS NOT NULL AND a.expires_at > now()
  GROUP BY 1, 2
)
SELECT day, placement, sum(visits)::bigint AS visits,
  sum(checkout_starts)::bigint AS checkout_starts, sum(paid_orders)::bigint AS paid_orders,
  sum(revenue_eur) AS revenue_eur
FROM metrics
GROUP BY day, placement;

REVOKE ALL ON kitchen_attribution.google_business_daily FROM PUBLIC, anon, authenticated, service_role;

-- This operation is deliberately unavailable to API roles. It writes only
-- analytics tables, with deletion and accumulation in the same transaction.
CREATE FUNCTION kitchen_attribution.expire_google_business()
RETURNS void
LANGUAGE plpgsql
SET search_path TO pg_catalog, pg_temp
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Europe/Rome')::date;
  v_closed_before date := date_trunc('month', v_today - 31)::date;
BEGIN
  IF NOT pg_try_advisory_xact_lock(129420783, 1) THEN
    RETURN;
  END IF;

  WITH expired AS (
    DELETE FROM kitchen_attribution.google_business_orders
    WHERE expires_at <= now()
    RETURNING order_id, placement, expires_at
  )
  INSERT INTO kitchen_attribution.google_business_monthly_pending AS pending
    (month, placement, paid_orders, revenue_eur)
  SELECT date_trunc('month', o.paid_at AT TIME ZONE 'Europe/Rome')::date,
    e.placement, count(*), sum(o.total)
  FROM expired e
  JOIN public.kitchen_orders o ON o.id = e.order_id
  WHERE o.payment_status = 'paid' AND o.paid_at <= e.expires_at
  GROUP BY 1, 2
  ON CONFLICT (month, placement) DO UPDATE SET
    paid_orders = pending.paid_orders + excluded.paid_orders,
    revenue_eur = pending.revenue_eur + excluded.revenue_eur;

  WITH traffic AS (
    SELECT date_trunc('month', day)::date AS month, placement,
      sum(event_count) FILTER (WHERE event_name = 'visit') AS visits,
      sum(event_count) FILTER (WHERE event_name = 'begin_checkout') AS checkouts
    FROM kitchen_attribution.google_business_counts
    WHERE day < v_closed_before
    GROUP BY 1, 2
  )
  INSERT INTO kitchen_attribution.google_business_monthly
  SELECT coalesce(t.month, p.month), coalesce(t.placement, p.placement),
    CASE WHEN t.visits >= 5 THEN floor(t.visits / 5) * 5 END,
    CASE WHEN t.checkouts >= 5 THEN floor(t.checkouts / 5) * 5 END,
    CASE WHEN p.paid_orders >= 5 THEN (p.paid_orders / 5) * 5 END,
    CASE WHEN p.paid_orders >= 5 THEN floor(p.revenue_eur / 50) * 50 END
  FROM traffic t
  FULL JOIN kitchen_attribution.google_business_monthly_pending p USING (month, placement)
  WHERE coalesce(t.month, p.month) < v_closed_before
    AND (t.visits >= 5 OR t.checkouts >= 5 OR p.paid_orders >= 5)
  ON CONFLICT (month, placement) DO NOTHING;

  DELETE FROM kitchen_attribution.google_business_counts WHERE day < v_closed_before;
  DELETE FROM kitchen_attribution.google_business_monthly_pending WHERE month < v_closed_before;
  DELETE FROM kitchen_attribution.google_business_monthly
    WHERE month <= (date_trunc('month', v_today) - interval '24 months')::date;
END;
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA kitchen_attribution FROM PUBLIC, anon, authenticated, service_role;

SELECT cron.schedule(
  'kitchen-google-business-retention',
  '27 * * * *',
  $$SELECT kitchen_attribution.expire_google_business()$$
);
