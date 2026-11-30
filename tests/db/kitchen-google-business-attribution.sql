\set ON_ERROR_STOP 1
-- Run against the local DB after tests/db/apply-migrations.sh.
\ir kitchen-payments/00_fc_test_base.sql
\ir kitchen-payments/00_kp_helpers.sql
BEGIN;

DO $$
DECLARE
  u uuid := fc_test.new_user();
  staff uuid := fc_test.new_staff();
  attrs jsonb := jsonb_build_object('utm_source','google','utm_medium','organic',
    'utm_campaign','google_business_profile','utm_content','website','notice_version','google-business-v1');
  menu_attrs jsonb := attrs || '{"utm_content":"menu"}';
  invalid_attrs jsonb := attrs || '{"utm_source":"other"}';
  items jsonb := '[{"item_id":"item-009","quantity":1}]';
  request_id uuid := gen_random_uuid();
  online_order public.kitchen_orders;
  counter_order public.kitchen_orders;
  unpaid public.kitchen_orders;
  old_order public.kitchen_orders;
  attempt public.kitchen_payments;
  event_count bigint;
  old_month date := (date_trunc('month', now() AT TIME ZONE 'Europe/Rome') - interval '4 months')::date;
  old_paid_count bigint;
  retention_command text;
BEGIN
  ASSERT NOT has_schema_privilege('anon', 'kitchen_attribution', 'USAGE');
  ASSERT NOT has_schema_privilege('authenticated', 'kitchen_attribution', 'USAGE');
  ASSERT NOT has_table_privilege('authenticated', 'kitchen_attribution.google_business_counts', 'SELECT, UPDATE, DELETE, INSERT');
  ASSERT NOT has_table_privilege('anon', 'kitchen_attribution.google_business_orders', 'SELECT, UPDATE, DELETE, INSERT');
  ASSERT NOT has_function_privilege('anon', 'public.kitchen_customer_create_attributed_order(text,text,text,jsonb,text,text,uuid,text,jsonb)', 'EXECUTE');
  RAISE NOTICE 'PASS records accepted through narrow event RPC, analytics tables private';

  ASSERT NOT public.kitchen_google_business_enabled(), 'switch off by default';
  SET LOCAL ROLE anon;
  PERFORM public.kitchen_google_business_record_event(attrs, 'visit');
  RESET ROLE;
  ASSERT NOT EXISTS (SELECT FROM kitchen_attribution.google_business_counts);
  UPDATE kitchen_attribution.google_business_control SET enabled = true WHERE singleton;

  SET LOCAL ROLE anon;
  PERFORM public.kitchen_google_business_record_event(attrs, 'visit');
  PERFORM public.kitchen_google_business_record_event(attrs, 'begin_checkout');
  PERFORM public.kitchen_google_business_record_event(menu_attrs, 'visit');
  PERFORM public.kitchen_google_business_record_event(invalid_attrs, 'visit');
  PERFORM public.kitchen_google_business_record_event(attrs - 'notice_version', 'visit');
  PERFORM public.kitchen_google_business_record_event(attrs, 'paid');
  RESET ROLE;
  SELECT sum(c.event_count) INTO event_count FROM kitchen_attribution.google_business_counts c;
  ASSERT event_count = 3, 'two visits and one checkout';
  RAISE NOTICE 'PASS default off, anonymous aggregate counting, invalid UTM/notice and forged paid rejected';

  PERFORM fc_test.as_user(u);
  SET LOCAL ROLE authenticated;
  online_order := public.kitchen_customer_create_attributed_order('walrus-main', 'Test', NULL,
    items, 'eat_here', 'online', request_id, NULL, attrs);
  ASSERT (public.kitchen_customer_create_attributed_order('walrus-main', 'Test', NULL,
    items, 'eat_here', 'online', request_id, NULL, menu_attrs)).id = online_order.id;
  RESET ROLE;
  ASSERT (SELECT placement FROM kitchen_attribution.google_business_orders WHERE order_id = online_order.id) = 'website';
  counter_order := public.kitchen_customer_create_attributed_order('walrus-main', 'Test', NULL,
    items, 'eat_here', 'counter', gen_random_uuid(), NULL, menu_attrs);
  unpaid := public.kitchen_customer_create_attributed_order('walrus-main', 'Test', NULL,
    items, 'eat_here', 'online', gen_random_uuid(), NULL, attrs);
  old_order := public.kitchen_customer_create_order_v2('walrus-main', 'Test', NULL,
    items, 'eat_here', 'counter', gen_random_uuid());
  PERFORM public.kitchen_customer_create_attributed_order('walrus-main', 'Test', NULL,
    items, 'eat_here', 'counter', old_order.client_request_id, NULL, attrs);
  ASSERT NOT EXISTS (SELECT FROM kitchen_attribution.google_business_orders WHERE order_id = old_order.id),
    'a legacy retry must not acquire attribution';
  old_order := public.kitchen_customer_create_attributed_order('walrus-main', 'Test', NULL,
    items, 'eat_here', 'counter', gen_random_uuid(), NULL, invalid_attrs);
  ASSERT NOT EXISTS (SELECT FROM kitchen_attribution.google_business_orders WHERE order_id = old_order.id),
    'invalid UTM still creates untracked order';
  RAISE NOTICE 'PASS order attribution atomic, retry first wins, legacy and invalid UTM';

  ASSERT (SELECT sum(paid_orders) FROM kitchen_attribution.google_business_daily) = 0;
  attempt := fc_test.start_online(unpaid.id);
  PERFORM kp_test.fail(attempt.id, 'FAILED');
  ASSERT (SELECT sum(paid_orders) FROM kitchen_attribution.google_business_daily) = 0;
  PERFORM fc_test.cancel(unpaid.id, staff);
  ASSERT (SELECT status FROM public.kitchen_orders WHERE id = unpaid.id) = 'cancelled';
  ASSERT (SELECT sum(paid_orders) FROM kitchen_attribution.google_business_daily) = 0;
  ASSERT NOT EXISTS (SELECT FROM public.kitchen_orders WHERE id = unpaid.id AND paid_at IS NOT NULL);
  RAISE NOTICE 'PASS pending, failed and cancelled unpaid orders excluded';

  attempt := fc_test.start_online(online_order.id);
  PERFORM kp_test.confirm(attempt.id);
  PERFORM kp_test.confirm(attempt.id);
  PERFORM fc_test.pay_counter(counter_order.id, staff);
  ASSERT (SELECT sum(paid_orders) FROM kitchen_attribution.google_business_daily) = 2;
  ASSERT (SELECT sum(revenue_eur) FROM kitchen_attribution.google_business_daily) = online_order.total + counter_order.total;
  ASSERT (SELECT sum(revenue_eur) FROM kitchen_attribution.google_business_daily WHERE placement = 'website') = online_order.total;
  ASSERT (SELECT sum(revenue_eur) FROM kitchen_attribution.google_business_daily WHERE placement = 'menu') = counter_order.total;
  RAISE NOTICE 'PASS simulated SumUp and counter, duplicate notification, exact EUR totals per placement';

  UPDATE kitchen_attribution.google_business_control SET enabled = false WHERE singleton;
  PERFORM public.kitchen_google_business_record_event(attrs, 'visit');
  PERFORM fc_test.as_user(u);
  old_order := public.kitchen_customer_create_attributed_order('walrus-main', 'Test', NULL,
    items, 'eat_here', 'counter', gen_random_uuid(), NULL, attrs);
  ASSERT old_order.id IS NOT NULL;
  ASSERT NOT EXISTS (SELECT FROM kitchen_attribution.google_business_orders WHERE order_id = old_order.id);
  ASSERT (SELECT sum(c.event_count) FROM kitchen_attribution.google_business_counts c) = 3;
  UPDATE kitchen_attribution.google_business_control SET enabled = true WHERE singleton;
  RAISE NOTICE 'PASS administrator switch stops analytics and preserves ordering';

  -- Force the analytics write to fail and verify normal creation and payment.
  ALTER TABLE kitchen_attribution.google_business_orders ADD CONSTRAINT test_analytics_down CHECK (false) NOT VALID;
  PERFORM fc_test.as_user(u);
  old_order := public.kitchen_customer_create_attributed_order('walrus-main', 'Test', NULL,
    items, 'eat_here', 'counter', gen_random_uuid(), NULL, attrs);
  ASSERT old_order.id IS NOT NULL;
  ASSERT NOT EXISTS (SELECT FROM kitchen_attribution.google_business_orders WHERE order_id = old_order.id);
  PERFORM fc_test.pay_counter(old_order.id, staff);
  ASSERT (SELECT payment_status FROM public.kitchen_orders WHERE id = old_order.id) = 'paid';
  ASSERT (SELECT sum(paid_orders) FROM kitchen_attribution.google_business_daily) = 2;
  RAISE NOTICE 'PASS analytics write failure leaves order creation and payment functional';
  ALTER TABLE kitchen_attribution.google_business_orders DROP CONSTRAINT test_analytics_down;
  SELECT command INTO retention_command FROM cron.job
  WHERE jobname = 'kitchen-google-business-retention' AND active AND schedule = '27 * * * *';
  ASSERT retention_command = 'SELECT kitchen_attribution.expire_google_business()';
  SELECT count(*) INTO old_paid_count FROM public.kitchen_orders WHERE payment_status = 'paid';
  -- Expire two attributions. Historical paid values fall into an open staging
  -- month and must be accumulated once; the month report is only for closed periods.
  UPDATE kitchen_attribution.google_business_orders SET expires_at = now() WHERE order_id IN (online_order.id, counter_order.id);
  EXECUTE retention_command;
  EXECUTE retention_command;
  ASSERT (SELECT sum(paid_orders) FROM kitchen_attribution.google_business_monthly_pending) = 2;
  ASSERT NOT EXISTS (SELECT FROM kitchen_attribution.google_business_orders WHERE order_id IN (online_order.id, counter_order.id));
  ASSERT (SELECT count(*) FROM public.kitchen_orders WHERE payment_status = 'paid') = old_paid_count;

  INSERT INTO kitchen_attribution.google_business_monthly_pending VALUES
    (old_month, 'website', 7, 232.50), (old_month, 'menu', 1, 12.50);
  INSERT INTO kitchen_attribution.google_business_counts VALUES
    (old_month, 'website', 'visit', 13), (old_month, 'website', 'begin_checkout', 4);
  INSERT INTO kitchen_attribution.google_business_monthly VALUES
    ((date_trunc('month', now() AT TIME ZONE 'Europe/Rome') - interval '25 months')::date, 'menu', 5, 5, 5, 50);
  EXECUTE retention_command;
  EXECUTE retention_command;
  ASSERT (SELECT count(*) FROM kitchen_attribution.google_business_monthly) = 1;
  ASSERT EXISTS (
    SELECT FROM kitchen_attribution.google_business_monthly
    WHERE month = old_month AND placement = 'website'
      AND visits_band_from = 10 AND checkout_band_from IS NULL
      AND paid_orders_band_from = 5 AND revenue_band_from_eur = 200
  );
  ASSERT NOT EXISTS (SELECT FROM kitchen_attribution.google_business_monthly_pending WHERE month = old_month);
  ASSERT NOT EXISTS (SELECT FROM kitchen_attribution.google_business_counts WHERE day = old_month);
  RAISE NOTICE 'PASS expiry idempotent, books untouched, sparse cells suppressed and 24-month history deleted';
END $$;
ROLLBACK;
