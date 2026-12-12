-- ROLLBACK S4a (RPC di pagamento server-only) — NON applicare se tutto funziona.
-- Ripristina i grant di PRIMA di S4a (stato atteso dopo la Fase 0, da confermare col precheck di S4A_RILASCIO.md):
--   * le 6 funzioni del blocco A tornano eseguibili da authenticated (anon e PUBLIC restano chiusi, come dopo la Fase 0);
--   * le 4 del blocco B erano gia' solo service_role prima di S4a: nessun grant da ripristinare.
--   * service_role non si tocca (aveva EXECUTE prima e lo mantiene).
-- Se il precheck avesse mostrato uno stato diverso (es. una delle 4 del blocco B eseguibile da authenticated),
-- aggiungere qui la riga GRANT corrispondente PRIMA di usare questo file.
-- Uso preferito: copiarlo in una nuova migration `supabase/migrations/<ts>_s4a_rollback.sql` e fare
-- `npx supabase db push --linked` (gate di Eros), cosi' il ledger resta allineato.
-- Emergenza durante il servizio: incollare nel SQL Editor della dashboard, poi registrare la stessa migration.

BEGIN;

GRANT EXECUTE ON FUNCTION
  public.kitchen_payment_webhook_ingest(text, text, boolean, jsonb),
  public.kitchen_payment_attempt_claim_checkout(uuid),
  public.kitchen_payment_attempt_set_provider_ref(uuid, text),
  public.kitchen_payment_refund_claim_provider_call(uuid),
  public.kitchen_payment_refund_confirm(uuid, text, jsonb),
  public.kitchen_payment_refund_fail(uuid, text, jsonb)
TO authenticated;

COMMIT;
-- Dopo il rollback rieseguire il postcheck di S4A_RILASCIO.md: atteso lo stato "PRIMA".
