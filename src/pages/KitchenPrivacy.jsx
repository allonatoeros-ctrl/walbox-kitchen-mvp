import './KitchenPrivacy.css';

// Informativa privacy cliente (GDPR art. 13) — Fase 1 privacy, 2026-10-30. Pagina statica, nessuna
// chiamata di rete. Dati del titolare (2026-10-31): da Virgilio/Pagine Gialle, email scelta da Eros; nessuna
// visura. Testo da far rivedere a un consulente privacy prima della pubblicazione definitiva.
// 2026-12-02 (F3): aggiunti pacchi di Natale, Telegram, trasferimenti fuori UE e portabilità.
const PRIVACY_EMAIL = 'thewalrus.melegnano@gmail.com';
const EmailLink = () => <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>;

export default function KitchenPrivacy() {
  return (
    <main className="kpv" data-testid="kitchen-privacy">
      <div className="kpv-wrap">
        <a className="kpv-back" href="/kitchen">← Torna al menu</a>
        <h1>INFORMATIVA PRIVACY</h1>
        <p className="kpv-updated">Ordini dal telefono · The Walrus Pub · aggiornata al 2 dicembre 2026</p>

        <h2>CHI TRATTA I TUOI DATI</h2>
        <p>
          Il titolare del trattamento è il locale: Ci.Na. S.n.c. di Nanni Marco &amp; C., P.IVA 07521420963,
          Via Monte Grappa 5/7, 20077 Melegnano (MI), email <EmailLink />.
        </p>

        <h2>QUALI DATI USIAMO</h2>
        <ul>
          <li><strong>Nome o nickname</strong> che scrivi nel checkout: serve per chiamarti quando l'ordine è pronto e compare sulla TV del locale.</li>
          <li><strong>Note per la cucina</strong>, se le scrivi.</li>
          <li><strong>Allergie e intolleranze</strong> che scegli di scrivere nelle note: sono dati relativi alla salute, facoltativi e forniti da te. Li usiamo solo per preparare il tuo ordine, li vede solo la cucina/lo staff e vengono cancellati con le note dopo 30 giorni. Nel dubbio avvisa anche il personale.</li>
          <li><strong>Ordine e importi</strong>: piatti, quantità, totale, orario di ritiro, stato del pagamento.</li>
          <li><strong>Pagamento online</strong>: lo gestisce SumUp. Il locale non vede né conserva i dati della tua carta, riceve solo l'esito del pagamento.</li>
          <li><strong>Sessione anonima</strong>: un identificativo tecnico, senza email né password, che ci permette di collegare l'ordine al tuo telefono.</li>
          <li><strong>Notifiche push</strong>, solo se le attivi: l'indirizzo tecnico del tuo browser per avvisarti quando l'ordine è pronto.</li>
          <li><strong>Memoria del browser</strong> (localStorage): ricorda il tuo carrello e i tuoi ordini su questo telefono. Non è un cookie di tracciamento.</li>
        </ul>

        <h2>PACCHI DI NATALE</h2>
        <p>
          Se ordini un pacco di Natale ci dai anche il <strong>numero di telefono</strong> e, se vuoi, un
          <strong> biglietto regalo</strong>. Li usiamo solo per preparare il pacco e scriverti su WhatsApp per il
          ritiro. Nome, telefono e biglietto arrivano allo staff che prepara i pacchi con un messaggio Telegram
          interno. Nome, telefono e biglietto vengono cancellati in automatico dopo 30 giorni dall'ordine.
        </p>

        <h2>PERCHÉ E CON QUALE BASE</h2>
        <ul>
          <li>Prendere e preparare il tuo ordine, e farti pagare: esecuzione del servizio che chiedi (contratto).</li>
          <li>Obblighi fiscali e contabili sui pagamenti: obbligo di legge.</li>
          <li>Sicurezza e prevenzione degli abusi (ordini falsi, spam): interesse legittimo del locale.</li>
          <li>Avviso quando l'ordine è pronto: solo con il tuo consenso, che puoi ritirare quando vuoi.</li>
          <li>Allergie e intolleranze scritte nelle note: solo per preparare il tuo ordine, sulla base del tuo consenso esplicito, che dai quando le scrivi (art. 9.2.a GDPR).</li>
        </ul>

        <h2>CHI RICEVE I DATI</h2>
        <p>
          Per far funzionare il servizio ci appoggiamo a fornitori che trattano i dati per nostro conto:
          Supabase (database e accesso), Vercel (hosting del sito), SumUp (pagamenti) e, solo per i pacchi di
          Natale, Telegram (avviso interno allo staff). Il personale del locale vede ordini, nomi e note per
          prepararli. Non vendiamo i tuoi dati.
        </p>
        <p>
          Alcuni fornitori possono trattare i dati anche fuori dall'Unione Europea (per esempio negli Stati
          Uniti): in quel caso il trasferimento avviene con le garanzie previste dal GDPR (decisione di
          adeguatezza o clausole contrattuali standard).
        </p>

        <h2>PER QUANTO TEMPO</h2>
        <ul>
          <li>Nickname e note: 30 giorni.</li>
          <li>Pacchi di Natale: telefono e biglietto regalo, 30 giorni.</li>
          <li>Dati contabili dei pagamenti: secondo la legge (10 anni), nei sistemi fiscali del locale.</li>
          <li>Notifiche push: finché non le disattivi, e comunque al massimo 180 giorni.</li>
        </ul>

        <h2>COOKIE E PROFILAZIONE</h2>
        <p>
          Nessun cookie di tracciamento, nessuna pubblicità, nessuna profilazione. Usiamo solo la memoria
          tecnica del browser descritta sopra, necessaria per far funzionare l'ordine.
        </p>

        <h2>I TUOI DIRITTI</h2>
        <p>
          Puoi chiedere di accedere ai tuoi dati, correggerli, cancellarli, limitarne l'uso, opporti,
          riceverli in un formato leggibile (portabilità) e ritirare il consenso alle notifiche. Scrivi a <EmailLink /> indicando
          il codice ordine e il nome usato. Se pensi che i tuoi dati non siano trattati correttamente puoi
          fare reclamo al Garante per la protezione dei dati personali: <a href="https://www.garanteprivacy.it" target="_blank" rel="noopener noreferrer">garanteprivacy.it</a>.
        </p>

        <h2>ETÀ MINIMA</h2>
        <p>Il servizio è pensato per chi ha almeno 14 anni.</p>

        <a className="kpv-back" href="/kitchen">← Torna al menu</a>
      </div>
    </main>
  );
}
