-- Natale Walrus 2026 — F2: Telegram a Nico anche quando un pacco viene RIMBORSATO.
--
-- LOCAL BUILD ONLY — NOT APPLIED TO REMOTE. Apply = decisione di Eros (`db push --linked`), dopo
-- 20261130120000_kitchen_natale_telegram_notify_v1.sql. Richiede la Edge Function
-- `natale-notify-telegram` aggiornata (F2) che legge il campo `event` del body.
--
-- COSA CAMBIA rispetto alla v1
--   La funzione trigger e il trigger vengono sostituiti: oltre al passaggio a 'paid' scattano anche
--   sul passaggio a 'refunded' (lo scrive solo `kitchen_payment_refund_confirm`, rimborso intero,
--   20260830120000). Il body verso la Edge Function diventa { order_id, event: 'paid' | 'refunded' }.
--   Stesso URL, stesso Vault secret `kitchen_push_webhook_secret` (solo il NOME compare qui).
--
-- ORDINE DI DEPLOY (nessuno dei due ordini rompe qualcosa)
--   Consigliato: prima `functions deploy natale-notify-telegram`, poi `db push`.
--   - Function nuova + trigger v1: il body non ha `event` -> la funzione lo tratta come 'paid'.
--   - Function vecchia + trigger v2: sul rimborso la funzione rilegge l'ordine, non e' 'paid' ->
--     "skipped_not_notifiable", nessun messaggio sbagliato.
--
-- INVARIANTE (invariata): la notifica e' un side effect, MAI source of truth. Segreto mancante o
-- pg_net in errore -> WARNING e RETURN NEW: l'UPDATE del pagamento/rimborso committa comunque.
--
-- UNA SOLA VOLTA PER EVENTO
--   'paid':     NEW = 'paid'     AND OLD IS DISTINCT FROM 'paid'     (webhook + reconcile: un messaggio).
--   'refunded': NEW = 'refunded' AND OLD IS DISTINCT FROM 'refunded' (refund_confirm ripetuto: un messaggio).
--   Ordini di altri venue: ignorati (WHEN del motore + ricontrollo nella funzione).
--
-- ROLLBACK (migration dedicata, gate di Eros): ricreare funzione e trigger come in
-- 20261130120000_kitchen_natale_telegram_notify_v1.sql (solo 'paid', body senza `event`).

CREATE EXTENSION IF NOT EXISTS pg_net;

CREATE OR REPLACE FUNCTION public.kitchen_natale_telegram_notify_dispatch()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_secret             text;
  v_event              text;
  v_edge_function_url  text := 'https://pcrqfdzipotprqtuemso.supabase.co/functions/v1/natale-notify-telegram';
BEGIN
  -- Difesa in profondita': stessa condizione della WHEN del trigger.
  IF NEW.venue_id IS DISTINCT FROM 'walrus-natale' THEN
    RETURN NEW;
  END IF;

  IF NEW.payment_status = 'paid' AND OLD.payment_status IS DISTINCT FROM 'paid' THEN
    v_event := 'paid';
  ELSIF NEW.payment_status = 'refunded' AND OLD.payment_status IS DISTINCT FROM 'refunded' THEN
    v_event := 'refunded';
  ELSE
    RETURN NEW;
  END IF;

  BEGIN
    SELECT decrypted_secret INTO v_secret
      FROM vault.decrypted_secrets
     WHERE name = 'kitchen_push_webhook_secret';
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'kitchen_natale_telegram_notify_dispatch: lettura Vault fallita per ordine %: %', NEW.id, SQLERRM;
    RETURN NEW;
  END;

  IF v_secret IS NULL THEN
    -- Una notifica mancata non deve mai far fallire il pagamento o il rimborso.
    RAISE WARNING 'kitchen_natale_telegram_notify_dispatch: secret kitchen_push_webhook_secret assente in Vault, notifica saltata per ordine %', NEW.id;
    RETURN NEW;
  END IF;

  BEGIN
    PERFORM net.http_post(
      url := v_edge_function_url,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_secret
      ),
      body := jsonb_build_object('order_id', NEW.id, 'event', v_event),
      timeout_milliseconds := 15000
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'kitchen_natale_telegram_notify_dispatch: net.http_post fallita per ordine %: %', NEW.id, SQLERRM;
  END;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.kitchen_natale_telegram_notify_dispatch() FROM PUBLIC;

DROP TRIGGER IF EXISTS kitchen_natale_telegram_notify_trg ON public.kitchen_orders;
CREATE TRIGGER kitchen_natale_telegram_notify_trg
  AFTER UPDATE ON public.kitchen_orders
  FOR EACH ROW
  WHEN (
    NEW.venue_id = 'walrus-natale'
    AND (
      (NEW.payment_status = 'paid' AND OLD.payment_status IS DISTINCT FROM 'paid')
      OR (NEW.payment_status = 'refunded' AND OLD.payment_status IS DISTINCT FROM 'refunded')
    )
  )
  EXECUTE FUNCTION public.kitchen_natale_telegram_notify_dispatch();
