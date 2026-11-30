-- Natale Walrus 2026 — notifica Telegram a ogni pacco pagato.
--
-- LOCAL BUILD ONLY — NOT APPLIED TO REMOTE. Apply = decisione di Eros (`db push --linked`), dopo
-- 20261129120000_kitchen_natale_pacco_v1.sql. Richiede la Edge Function `natale-notify-telegram`.
--
-- Stesso schema della push "ordine pronto" (20260924130000 / 20261028192100): trigger AFTER UPDATE
-- -> pg_net `net.http_post` -> Edge Function. Segreto di autenticazione: lo STESSO Vault secret
-- `kitchen_push_webhook_secret` del ready-push (la funzione lo confronta con la env
-- KITCHEN_PUSH_WEBHOOK_SECRET, gia' presente sul progetto): nessun segreto DB nuovo da creare.
-- Nessun valore segreto compare qui, solo il NOME.
--
-- INVARIANTE: la notifica e' un side effect, MAI source of truth. Se il segreto manca o pg_net
-- fallisce, la funzione trigger emette WARNING e ritorna NEW: lo UPDATE del pagamento committa
-- comunque (stessa posizione del ready-push).
--
-- QUANDO SCATTA (una sola volta per pacco)
--   Solo sul PASSAGGIO a paid: NEW.venue_id = 'walrus-natale' AND NEW.payment_status = 'paid' AND
--   OLD.payment_status IS DISTINCT FROM 'paid'. Webhook SumUp e reconcile scrivono entrambi 'paid':
--   il secondo trova OLD gia' paid -> nessun secondo messaggio. Ordini di altri venue: ignorati
--   (la WHEN e' valutata dal motore, la funzione ricontrolla per difesa). Annullo/rimborso dopo il
--   pagamento: NEW.payment_status non e' 'paid' (oppure e' invariato) -> nessun messaggio.
--
-- PERCHE' BASTA AFTER UPDATE (niente trigger INSERT)
--   Un ordine online nasce con payment_status NULL e status 'pending_online_payment'
--   (kitchen_customer_create_order_v2, 20261012100000: "POP nasce con payment_status NULL"; il
--   trigger I2 di 20261009140000 vieta anche paid + pending_online_payment). Il pagamento e'
--   sempre un UPDATE (kitchen_payment_confirm_*). Un INSERT gia' paid non e' raggiungibile dalla RPC
--   natale (corsia fissa 'online').
--
-- ROLLBACK (migration dedicata, gate di Eros)
--   DROP TRIGGER IF EXISTS kitchen_natale_telegram_notify_trg ON public.kitchen_orders;
--   DROP FUNCTION IF EXISTS public.kitchen_natale_telegram_notify_dispatch();

CREATE EXTENSION IF NOT EXISTS pg_net;

CREATE OR REPLACE FUNCTION public.kitchen_natale_telegram_notify_dispatch()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_secret             text;
  v_edge_function_url  text := 'https://pcrqfdzipotprqtuemso.supabase.co/functions/v1/natale-notify-telegram';
BEGIN
  -- Difesa in profondita': stessa condizione della WHEN del trigger.
  IF NEW.venue_id IS DISTINCT FROM 'walrus-natale'
     OR NEW.payment_status IS DISTINCT FROM 'paid'
     OR OLD.payment_status IS NOT DISTINCT FROM 'paid' THEN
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
    -- Una notifica mancata non deve mai far fallire il pagamento.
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
      body := jsonb_build_object('order_id', NEW.id),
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
    AND NEW.payment_status = 'paid'
    AND OLD.payment_status IS DISTINCT FROM 'paid'
  )
  EXECUTE FUNCTION public.kitchen_natale_telegram_notify_dispatch();
