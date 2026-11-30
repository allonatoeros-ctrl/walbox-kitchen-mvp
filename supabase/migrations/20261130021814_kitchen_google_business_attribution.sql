-- Proposed migration. Validated locally only.
CREATE SCHEMA IF NOT EXISTS kitchen_attribution;
REVOKE ALL ON SCHEMA kitchen_attribution FROM PUBLIC, anon, authenticated;

CREATE TABLE kitchen_attribution.google_business_events (
  event_name text NOT NULL CHECK (event_name IN ('visit', 'begin_checkout')),
  event_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  placement text NOT NULL CHECK (placement IN ('website', 'menu')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_name, event_id)
);

CREATE TABLE kitchen_attribution.google_business_orders (
  order_id text PRIMARY KEY REFERENCES public.kitchen_orders(id) ON DELETE CASCADE,
  visit_id uuid NOT NULL,
  placement text NOT NULL CHECK (placement IN ('website', 'menu'))
);

ALTER TABLE kitchen_attribution.google_business_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitchen_attribution.google_business_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA kitchen_attribution FROM PUBLIC, anon, authenticated;

-- Source, medium and campaign are fixed for this integration. Only validated
-- placement and pseudorandom identifiers are written to the analytics tables.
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
    AND p_attribution->>'visit_id' ~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$',
    false
  );
$$;

CREATE FUNCTION public.kitchen_google_business_record_event(
  p_attribution jsonb, p_event text, p_event_id uuid
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
AS $$
DECLARE
  v_visit_id uuid;
BEGIN
  IF NOT kitchen_attribution.valid_google_business(p_attribution)
     OR p_event IS NULL OR p_event NOT IN ('visit', 'begin_checkout')
     OR p_event_id IS NULL THEN
    RETURN;
  END IF;

  v_visit_id := (p_attribution->>'visit_id')::uuid;
  INSERT INTO kitchen_attribution.google_business_events (event_name, event_id, visit_id, placement)
  VALUES
    ('visit', v_visit_id, v_visit_id, p_attribution->>'utm_content'),
    (p_event, CASE WHEN p_event = 'visit' THEN v_visit_id ELSE p_event_id END,
     v_visit_id, p_attribution->>'utm_content')
  ON CONFLICT DO NOTHING;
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
    IF kitchen_attribution.valid_google_business(v_attribution) THEN
      LOCK TABLE kitchen_attribution.google_business_orders IN ROW EXCLUSIVE MODE NOWAIT;
      INSERT INTO kitchen_attribution.google_business_orders (order_id, visit_id, placement)
      VALUES (NEW.id, (v_attribution->>'visit_id')::uuid, v_attribution->>'utm_content');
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
    IF p_venue_id = 'walrus-main' AND kitchen_attribution.valid_google_business(p_attribution) THEN
      PERFORM set_config('walbox.google_business_attribution', jsonb_build_object(
        'utm_source', 'google', 'utm_medium', 'organic', 'utm_campaign', 'google_business_profile',
        'utm_content', p_attribution->>'utm_content', 'visit_id', p_attribution->>'visit_id'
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

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA kitchen_attribution FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kitchen_google_business_record_event(jsonb, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kitchen_google_business_record_event(jsonb, text, uuid) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.kitchen_customer_create_attributed_order(text, text, text, jsonb, text, text, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kitchen_customer_create_attributed_order(text, text, text, jsonb, text, text, uuid, text, jsonb) TO authenticated;

-- One row per day and placement in Rome local time. Revenue is the order
-- total in EUR for orders currently confirmed paid. No payment payloads
-- or customer data are copied. Daily paid metrics use paid_at.
CREATE VIEW kitchen_attribution.google_business_daily
WITH (security_invoker = true) AS
WITH metrics AS (
  SELECT (created_at AT TIME ZONE 'Europe/Rome')::date AS day, placement,
    count(*) FILTER (WHERE event_name = 'visit') AS visits,
    count(*) FILTER (WHERE event_name = 'begin_checkout') AS checkout_starts,
    0::bigint AS paid_orders, 0::numeric AS revenue_eur
  FROM kitchen_attribution.google_business_events
  GROUP BY 1, 2
  UNION ALL
  SELECT (o.paid_at AT TIME ZONE 'Europe/Rome')::date, a.placement,
    0::bigint, 0::bigint, count(*), sum(o.total)
  FROM kitchen_attribution.google_business_orders a
  JOIN public.kitchen_orders o ON o.id = a.order_id
  WHERE o.payment_status = 'paid' AND o.paid_at IS NOT NULL
  GROUP BY 1, 2
)
SELECT day, placement, sum(visits)::bigint AS visits,
  sum(checkout_starts)::bigint AS checkout_starts, sum(paid_orders)::bigint AS paid_orders,
  sum(revenue_eur) AS revenue_eur
FROM metrics
GROUP BY day, placement;

REVOKE ALL ON kitchen_attribution.google_business_daily FROM PUBLIC, anon, authenticated;
