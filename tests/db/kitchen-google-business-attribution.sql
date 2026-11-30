\set ON_ERROR_STOP 1
-- Run against the local DB after tests/db/apply-migrations.sh.
\ir kitchen-payments/00_fc_test_base.sql
\ir kitchen-payments/00_kp_helpers.sql
BEGIN;

SET LOCAL ROLE anon;
SELECT public.kitchen_google_business_record_event(
  '{"utm_source":"google","utm_medium":"organic","utm_campaign":"google_business_profile","utm_content":"website","visit_id":"88888888-8888-4888-8888-888888888888"}',
  'visit', '88888888-8888-4888-8888-888888888888');
RESET ROLE;

DO $$
DECLARE
  u uuid := fc_test.new_user();
  staff uuid := fc_test.new_staff();
  visit_id uuid := '88888888-8888-4888-8888-888888888888';
  checkout_id uuid := gen_random_uuid();
  attrs jsonb := jsonb_build_object('utm_source','google','utm_medium','organic',
    'utm_campaign','google_business_profile','utm_content','website','visit_id',visit_id);
  menu_attrs jsonb := attrs || jsonb_build_object('utm_content','menu','visit_id',gen_random_uuid());
  invalid_attrs jsonb := attrs || '{"utm_source":"other"}';
  items jsonb := '[{"item_id":"item-009","quantity":1}]';
  request_id uuid := gen_random_uuid();
  online_order public.kitchen_orders;
  counter_order public.kitchen_orders;
  unpaid public.kitchen_orders;
  old_order public.kitchen_orders;
  attempt public.kitchen_payments;
  event_count bigint;
BEGIN
  ASSERT NOT has_schema_privilege('anon', 'kitchen_attribution', 'USAGE');
  ASSERT NOT has_schema_privilege('authenticated', 'kitchen_attribution', 'USAGE');
  ASSERT NOT has_table_privilege('authenticated', 'kitchen_attribution.google_business_events', 'SELECT, UPDATE, DELETE, INSERT');
  ASSERT NOT has_table_privilege('anon', 'kitchen_attribution.google_business_orders', 'SELECT, UPDATE, DELETE, INSERT');
  ASSERT NOT has_function_privilege('anon', 'public.kitchen_customer_create_attributed_order(text,text,text,jsonb,text,text,uuid,text,jsonb)', 'EXECUTE');
  RAISE NOTICE 'PASS records accepted through narrow event RPC, analytics tables private';

  PERFORM public.kitchen_google_business_record_event(attrs, 'visit', visit_id);
  PERFORM public.kitchen_google_business_record_event(attrs, 'begin_checkout', checkout_id);
  PERFORM public.kitchen_google_business_record_event(attrs, 'begin_checkout', checkout_id);
  PERFORM public.kitchen_google_business_record_event(menu_attrs, 'visit', (menu_attrs->>'visit_id')::uuid);
  PERFORM public.kitchen_google_business_record_event(invalid_attrs, 'visit', gen_random_uuid());
  PERFORM public.kitchen_google_business_record_event(attrs, 'paid', gen_random_uuid());
  SELECT count(*) INTO event_count FROM kitchen_attribution.google_business_events;
  ASSERT event_count = 3, 'two visits and one checkout';
  RAISE NOTICE 'PASS placement, invalid UTM, checkout, deduplication, forged paid rejected';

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
END $$;
ROLLBACK;
