function minutesAgo(minutes) {
  return new Date(Date.now() - minutes * 60 * 1000).toISOString();
}

export const kitchenOrderStatuses = {
  received: { label: 'Ricevuto', color: '#f59e0b' },
  preparing: { label: 'In preparazione', color: '#3b82f6' },
  ready: { label: 'Pronto', color: '#10b981' },
  delivered: { label: 'Consegnato', color: '#6b7280' },
  cancelled: { label: 'Annullato', color: '#ef4444' },
  pending_counter_payment: { label: 'In attesa pagamento', color: '#c8960a' },
};

export const kitchenMenuItems = [
  // nuovi panini V2
  {
    id: 'item-012',
    name: 'Crudo Vero',
    category: 'panini',
    description: 'Non deve piacere a tutti. Per fortuna.',
    price: 8.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/panini/panino_carne_cruda.webp',
    available: true,
    ingredients: 'Carne cruda, rucola, senape in grani, raspadura, olio e limone.',
    allergens: ['glutine', 'latte', 'senape'],
  },
  {
    id: 'item-013',
    name: 'Orto Cattivo',
    category: 'panini',
    description: 'Panino vegetariano con verdure di stagione.',
    price: 8.0,
    points: null,
    tags: ['veg', 'v2'],
    image: '/assets/kitchen/menu/panini/panino_orto_cattivo.webp',
    available: true,
    ingredients: 'Pomodoro, zucchine e melanzane grigliate, maionese al basilico, stracciatella.',
    allergens: ['glutine', 'latte', 'uova'],
  },
  {
    id: 'item-014',
    name: 'Crudo Ma Educato',
    category: 'panini',
    description: 'Delicato solo in apparenza.',
    price: 8.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/panini/panino_crudo.webp',
    available: true,
    ingredients: 'Crudo, pomodoro, songino e maionese.',
    allergens: ['glutine', 'uova'],
  },
  {
    id: 'item-015',
    name: 'Specktacolo',
    category: 'panini',
    description: 'Cremoso, saporito. Nessuna timidezza.',
    price: 8.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/panini/panino_speck.webp',
    available: true,
    ingredients: 'Speck, boscaiola, taleggio, zucchine.',
    allergens: ['glutine', 'latte'],
  },
  {
    id: 'item-016',
    name: 'Wraptor',
    category: 'panini',
    description: 'Sembra quello tranquillo. Sembra.',
    price: 8.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/panini/chicken_wrap.webp',
    available: true,
    ingredients: 'Piadina, pollo, bacon, lattuga, raspadura, salsa Caesar.',
    allergens: ['glutine', 'latte', 'uova', 'pesce', 'senape'],
  },
  {
    id: 'item-017',
    name: 'Mortazza Classe Alta',
    category: 'panini',
    description: 'Cremoso, ricco, arrogante il giusto.',
    price: 8.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/panini/panino_mortazza_piatto.webp',
    available: true,
    ingredients: 'Mortadella, pesto di pistacchi, stracciatella e pomodoro confit.',
    allergens: ['glutine', 'latte', 'frutta_secca'],
  },
  {
    id: 'item-032',
    name: 'Porca Figura',
    category: 'panini',
    description: 'Quando la fame smette di essere educata.',
    price: 8.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/panini/panino_porchetta.webp',
    available: true,
    ingredients: 'Porchetta, peperoni, melanzane, scamorza, salsa BBQ.',
    allergens: ['glutine', 'latte'],
  },
  // BIRRE — BEER SPRINT V1 (2026-09-14, ai-ops/current/BEER_SPRINT_V1.md §2/§3).
  // Dati confermati (prezzo/formato): 6 bottiglie, tutte disponibili tutto il giorno
  // (`availability: 'all_day'`). `choiceLabel`/`tasteSignals` sono copy di prodotto
  // per la choice architecture (decisione Eros §3), non dati di business: modificabili
  // senza migration. Asset fotografici reali in `public/assets/kitchen/beers/`
  // (BEER_SPRINT_V1, wiring 2026-09-14).
  //
  // MENU POLISH & STORYTELLING SPRINT (2026-09-16): aggiunto il campo `story` —
  // copy approvato da Eros, mostrato solo nello stato EXPANDED della card
  // (BirreSection.jsx). Puramente descrittivo/sensoriale: nessun dato tecnico
  // (ABV, IBU, birrificio, stile ufficiale) perché non confermato da nessuna fonte.
  // `format`, `price`, `availability` e `allergens` restano i dati reali di servizio
  // e non sono stati toccati.
  {
    id: 'item-051',
    name: 'Keiler Helles',
    category: 'birre',
    description: 'Bionda classica, morbida e facile da bere. Non delude mai.',
    price: 6.0,
    points: null,
    tags: ['drink', 'v2', 'birre-v1'],
    image: '/assets/kitchen/beers/keiler-helles.png',
    available: true,
    format: '50 cl',
    choiceLabel: 'VAI SUL SICURO',
    story: 'Morbida, pulita, facile da bere. La bionda che non deve dimostrare niente.',
    tasteSignals: ['Morbida', 'Fresca'],
    availability: 'all_day',
    ingredients: 'Birra in bottiglia, 50 cl.',
    allergens: ['glutine'],
  },
  {
    id: 'item-052',
    name: 'Keiler Land-Pils',
    category: 'birre',
    description: 'Pils più secca, per chi non cerca la via morbida.',
    price: 6.0,
    points: null,
    tags: ['drink', 'v2', 'birre-v1'],
    image: '/assets/kitchen/beers/keiler-land-pils.png',
    available: true,
    format: '50 cl',
    choiceLabel: 'PIÙ SECCA',
    story: 'Più secca e più dritta. Finale amaro pulito.',
    tasteSignals: ['Secca', 'Pulita'],
    availability: 'all_day',
    ingredients: 'Birra in bottiglia, 50 cl.',
    allergens: ['glutine'],
  },
  {
    id: 'item-053',
    name: 'Keiler Kellerbier',
    category: 'birre',
    description: 'Non filtrata, grezza il giusto.',
    price: 6.0,
    points: null,
    tags: ['drink', 'v2', 'birre-v1'],
    image: '/assets/kitchen/beers/keiler-kellerbier.png',
    available: true,
    format: '50 cl',
    choiceLabel: 'NON FILTRATA',
    story: 'Rustica, maltata, da pub. Pane e carattere.',
    tasteSignals: ['Non filtrata', 'Rustica'],
    availability: 'all_day',
    ingredients: 'Birra in bottiglia, 50 cl.',
    allergens: ['glutine'],
  },
  {
    id: 'item-054',
    name: 'Keiler Weisse',
    category: 'birre',
    description: 'Frutta in superficie, niente di tecnico.',
    price: 6.0,
    points: null,
    tags: ['drink', 'v2', 'birre-v1'],
    image: '/assets/kitchen/beers/keiler-weisse.png',
    available: true,
    format: '50 cl',
    choiceLabel: 'FRUTTATA',
    story: 'Morbida e aromatica, tipica birra di frumento.',
    tasteSignals: ['Fruttata', 'Leggera'],
    availability: 'all_day',
    ingredients: 'Birra in bottiglia, 50 cl.',
    allergens: ['glutine'],
  },
  {
    id: 'item-055',
    name: 'Keiler Dunkel Weisse',
    category: 'birre',
    description: 'Scura e corposa. Non per un assaggio veloce.',
    price: 6.0,
    points: null,
    tags: ['drink', 'v2', 'birre-v1'],
    image: '/assets/kitchen/beers/keiler-dunkel-weisse.png',
    available: true,
    format: '50 cl',
    choiceLabel: 'SCURA & CORPOSA',
    story: 'Più maltata e profonda, ma ancora facile da bere.',
    tasteSignals: ['Scura', 'Corposa'],
    availability: 'all_day',
    ingredients: 'Birra in bottiglia, 50 cl.',
    allergens: ['glutine'],
  },
  {
    id: 'item-056',
    name: 'Lupulus',
    category: 'birre',
    description: 'Intensa, luppolata, senza sconti.',
    price: 6.0,
    points: null,
    tags: ['drink', 'v2', 'birre-v1'],
    image: '/assets/kitchen/beers/lupulus-blonde.png',
    available: true,
    format: '33 cl',
    choiceLabel: 'INTENSA',
    story: 'Belga, profumata e più intensa. Parte elegante, poi si fa sentire.',
    tasteSignals: ['Intensa', 'Luppolata'],
    availability: 'all_day',
    ingredients: 'Birra in bottiglia, 33 cl.',
    allergens: ['glutine'],
  },
  // AMERICAN BBQ (remapped da special)
  {
    id: 'item-009',
    name: 'Pulled Pork',
    category: 'bbq',
    description: 'Disordinato, esagerato, meravigliosamente fuori controllo.',
    price: 13.9,
    points: null,
    tags: ['special', 'v2'],
    image: '/assets/kitchen/photo-pulled-pork-special.webp',
    available: true,
    ingredients: 'Carne · coleslaw · anelli di cipolla · salsa cheddar · maionese al pepe',
    allergens: ['uova', 'latte', 'glutine', 'senape'],
  },
  {
    id: 'item-010',
    name: 'Pastrami',
    category: 'bbq',
    description: 'Affumicato, dolce, acido. Si fa ricordare.',
    price: 14.5,
    points: null,
    tags: ['special', 'v2'],
    image: '/assets/kitchen/photo-pastrami-special.webp',
    available: true,
    ingredients: 'Carne · cetriolo sott’aceto · cheddar · honey mustard',
    allergens: ['latte', 'senape', 'glutine', 'solfiti'],
  },
  {
    id: 'item-011',
    name: 'Brisket',
    category: 'bbq',
    description: 'Fumo, sostanza e cattive intenzioni.',
    price: 15.0,
    points: null,
    tags: ['special', 'v2'],
    image: '/assets/kitchen/photo-brisket-special.webp',
    available: true,
    ingredients: 'Brisket · provola affumicata · coleslaw · cetrioli sott’aceto · salsa BBQ',
    allergens: ['latte', 'uova', 'glutine', 'solfiti'],
  },
  // Garpez (item-059, panino stagionale dei 15 anni) tolto dal menu il 2026-11-06 (decisione Eros).
  // BOX (standalone speciale, categoria bbq). Si vende SOLO, senza MENU (decisione Eros
  // 2026-10-30): il menu Pulled Pork (item-040/060) sta sul panino item-009.
  // MENU POLISH SPRINT (2026-09-16, decisione Eros): resta dentro PESI MASSIMI ma non va
  // MAI chiamato panino. `detailCtaLabel`/`priceNote` sono override di copy opzionali letti
  // da PesiMassimiSection.jsx: assenti sugli altri item bbq → fallback "VEDI IL PANINO" /
  // "SOLO PANINO" invariato. Nessun id hardcoded nel componente.
  {
    id: 'item-018',
    name: 'Box Pulled Pork',
    category: 'bbq',
    description: 'Pulled Pork in box take away.',
    price: 11.5,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/box/box-pulled-pork.webp',
    available: true,
    detailCtaLabel: 'VEDI IL BOX',
    priceNote: 'SOLO BOX',
    ingredients: 'Pulled pork senza pane · patate al forno · anelli di cipolla · salsa coleslaw · salsa cheddar · maionese al pepe',
    // Allergeni confermati da Eros il 2026-10-31: uguali al panino Pulled Pork (item-009).
    // Tolto `allergensVerified: false`: cliente e staff vedono la lista come verificata.
    allergens: ['uova', 'latte', 'glutine', 'senape'],
  },
  // TARTARE
  {
    id: 'item-020',
    name: 'Cruda e Contenta',
    category: 'tartare',
    description: 'Cruda, cremosa e senza bisogno di presentazioni.',
    price: 12.5,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/tartare/tartare_1.webp',
    available: true,
    ingredients: 'Carne, maionese al basilico, stracciatella, pomodoro confit.',
    allergens: ['latte', 'uova'],
  },
  {
    id: 'item-021',
    name: 'Dolce ma Cruda',
    category: 'tartare',
    description: 'Pochi fronzoli. La carne parla da sola.',
    price: 10.5,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/tartare/tartare_2.webp',
    available: true,
    // FINAL UX POLISH (2026-09-16, correzione Eros): la "maionese al miele" non esiste in
    // carta — le uniche due salse reali sono senape al miele e maionese al basilico.
    // `senape` aggiunta agli allergeni di conseguenza; `uova` resta in attesa di conferma
    // di Eros sulla ricetta reale della senape al miele (over-declaration prudenziale).
    ingredients: 'Carne, senape al miele, rucola, raspadura.',
    allergens: ['latte', 'uova', 'senape'],
  },
  // CICCHETTI
  {
    id: 'item-034',
    name: 'Mortazza',
    category: 'cicchetti',
    description: 'Morbido. Cremoso. Pericolosamente buono.',
    price: 5.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/cicchetti/cicchetto_mortazza.webp',
    available: true,
    ingredients: 'Pane, mortadella, stracciatella, pomodoro confit.',
    allergens: ['glutine', 'latte', 'frutta_secca'],
  },
  {
    id: 'item-035',
    name: 'Lardo & Noci',
    category: 'cicchetti',
    description: 'Pochi ingredienti. Tanto carattere.',
    price: 5.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/cicchetti/cicchetto_lardo_noci.webp',
    available: true,
    ingredients: 'Pane, lardo, noci, miele.',
    allergens: ['glutine', 'frutta_secca'],
  },
  {
    id: 'item-036',
    name: 'Scamorza & Cipolle',
    category: 'cicchetti',
    description: 'Dolce, affumicato, irresistibile.',
    price: 6.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/cicchetti/cicchetto_scamorza_cipolle_v2.webp',
    available: true,
    ingredients: 'Pane, scamorza, speck, marmellata di cipolle rosse.',
    allergens: ['glutine', 'latte'],
  },
  {
    id: 'item-037',
    name: 'Cicchetto Veg',
    category: 'cicchetti',
    description: 'Vegano sì, ma con grinta.',
    price: 5.0,
    points: null,
    tags: ['veg', 'v2'],
    image: '/assets/kitchen/menu/cicchetti/cicchetto_ciappi_veg.webp',
    available: true,
    ingredients: 'Pane, zucchine, melanzane, tofu, peperoni, teriyaki.',
    allergens: ['glutine', 'soia'],
  },
  // INSALATONE
  {
    id: 'item-024',
    name: 'Caesar',
    category: 'insalatone',
    description: 'Il grande classico. Sempre una scelta giusta.',
    price: 10.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/insalatone/insalatona_caesar.webp',
    available: true,
    ingredients: 'Lattughino, pollo, bacon, raspadura, crostini di pane, salsa Caesar.',
    allergens: ['glutine', 'latte', 'uova', 'pesce', 'senape'],
  },
  {
    id: 'item-025',
    name: 'Salmon',
    category: 'insalatone',
    description: 'Fresca, leggera, con il giusto twist.',
    price: 12.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/insalatone/insalatona_salmon.webp',
    available: true,
    ingredients: 'Songino, salmone, avocado, pomodoro, salsa yogurt, sesamo.',
    allergens: ['pesce', 'latte', 'sesamo'],
  },
  {
    id: 'item-027',
    name: 'Veggy',
    category: 'insalatone',
    description: 'Colorata, vegetale, per niente triste.',
    price: 10.0,
    points: null,
    tags: ['veg', 'v2'],
    image: '/assets/kitchen/menu/insalatone/insalatona_veggy.webp',
    available: true,
    ingredients: 'Songino, lattughino, pomodoro, zucchine, melanzane, tofu, teriyaki.',
    allergens: ['soia', 'glutine'],
  },
  {
    id: 'item-038',
    name: 'Acqua',
    category: 'bevande',
    description: 'Acqua naturale o frizzante, 0,5L.',
    price: 1.0,
    points: null,
    tags: ['drink'],
    image: '/assets/kitchen/menu/bevande/item-038-acqua.webp',
    format: '0,5 L',
    available: true,
    ingredients: 'Acqua.',
    allergens: [],
  },
  // TAGLIERI — 1 sola categoria/tab cliente ('tagliere', decisione Eros 2026-09-10: niente tab
  // separate), 3 voci raggruppate insieme in MENU_CATEGORIES (CustomerKitchenMenu.jsx).
  // MENU POLISH & STORYTELLING SPRINT (2026-09-16): `description` sostituita con il copy
  // approvato da Eros, mostrato nello stato EXPANDED di TagliereSection.jsx. `ingredients`,
  // `price`, `image` e `allergens` invariati — `ingredients` resta la riga tecnica completa
  // (include miele/marmellata di cipolle, che il copy non nomina).
  {
    id: 'item-043',
    name: 'Salumi Serissimi',
    category: 'tagliere',
    description: 'Crudo, lardo, mortadella e speck. Serissimi solo nel nome: questo è il tagliere da mettere in mezzo e far sparire.',
    price: 8.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/tagliere/tagliere_salumi_serissimi.webp',
    available: true,
    ingredients: 'Crudo, lardo, mortadella, speck.',
    // Allergeni compilati 2026-10-29 (approvazione Eros): DEDOTTI, non da etichette. La
    // mortadella e' dichiarata con latte/frutta secca nelle altre voci (item-017, item-034,
    // item-045): frutta_secca (pistacchio) e latte qui. Restano da confermare con l'etichetta
    // dei salumi serviti: `allergensVerified: false` mantiene l'avviso ALLERGENI NON VERIFICATI.
    allergens: ['frutta_secca', 'latte'],
    allergensVerified: false,
  },
  {
    id: 'item-044',
    name: 'Formaggi Discutibili',
    category: 'tagliere',
    description: 'Taleggio, pecorino, scamorza e raspadura. Quattro caratteri diversi, nessuna intenzione di mettersi d’accordo.',
    price: 8.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/tagliere/tagliere_formaggi_discutibili.webp',
    available: true,
    ingredients: 'Taleggio, pecorino, scamorza, raspadura, stracciatella, servito con miele e marmellata di cipolle.',
    allergens: ['latte'],
  },
  {
    id: 'item-045',
    name: 'Pace Fatta',
    category: 'tagliere',
    description: 'Salumi e formaggi nello stesso tagliere, pensato per due. Quando discutere non serve più: si ordina tutto.',
    price: 10.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/tagliere/tagliere_pace_fatta.webp',
    available: true,
    ingredients: 'Crudo, lardo, mortadella, speck, taleggio, pecorino, scamorza, raspadura, stracciatella, servito con miele e marmellata di cipolle.',
    allergens: ['latte', 'frutta_secca'],
  },
  // BEVANDE — categoria esposta in MENU_CATEGORIES; voci senza prezzo restano non
  // ordinabili (PREZZO IN ARRIVO), nessun prezzo/marca inventati.
  //
  // MENU POLISH SPRINT (2026-09-16) — WIRING ASSET COMPLETATO.
  // Il batch fotografico è arrivato: i 6 file reali sono in
  // public/assets/kitchen/menu/bevande/ (512×512 .webp, spec nel README della cartella)
  // e `image` punta ora al path definitivo di ciascuno. Il campo ponte `imagePending`,
  // che teneva il path dichiarato finché i file non esistevano, è stato rimosso: non
  // serve più e lasciarlo sarebbe dato morto. Nessun hotlink a marchi terzi, nessun
  // placeholder generato — le foto sono scatti sui prodotti reali del locale.
  //
  // `format` = riga formato della card cliente (BevandeSection.jsx). Valorizzato SOLO dove
  // il dato è confermato da una fonte nel repo: Acqua (`description` + README asset) e
  // Pepsi 33cl (il formato è nel nome). Per Pepsi Zero / Seven Up / Schweppes il formato
  // non è confermato da nessuna fonte: resta assente e la riga non viene renderizzata —
  // stessa regola già applicata a Krombacher (`format: null`, nessun cl inventato).
  // `displayName` è un override di sola UI menu: il nome reale (usato da carrello, ordine
  // e staff) resta `name`. Serve solo a Pepsi 33cl, che altrimenti ripeterebbe "33cl"
  // nel titolo e nella riga formato subito sotto.
  {
    id: 'item-046',
    name: 'Pepsi 33cl',
    displayName: 'Pepsi',
    category: 'bevande',
    description: 'Bibita analcolica gassata.',
    price: 4.0,
    points: null,
    tags: ['drink'],
    image: '/assets/kitchen/menu/bevande/item-046-pepsi.webp',
    format: '33 cl',
    available: true,
    ingredients: 'Bibita analcolica gassata.',
    allergens: [],
  },
  {
    id: 'item-047',
    name: 'Pepsi Zero',
    category: 'bevande',
    description: 'Bibita analcolica gassata.',
    price: 4.0,
    points: null,
    tags: ['drink'],
    image: '/assets/kitchen/menu/bevande/item-047-pepsi-zero.webp',
    available: true,
    ingredients: 'Bibita analcolica gassata.',
    allergens: [],
  },
  {
    id: 'item-048',
    name: 'Seven Up',
    category: 'bevande',
    description: 'Bibita analcolica gassata.',
    price: 4.0,
    points: null,
    tags: ['drink'],
    image: '/assets/kitchen/menu/bevande/item-048-seven-up.webp',
    available: true,
    ingredients: 'Bibita analcolica gassata.',
    allergens: [],
  },
  // MENU OTTOBRE (2026-10-28, decisione Eros): via Schweppes Lemon/Tonica (item-049/050, tolte
  // anche dal catalogo server), dentro Fanta, Sprite, Estathé Pesca e Limone in lattina a €4.
  // Foto consegnate 2026-10-30. Formato non
  // confermato: nessun `format`, stessa regola delle altre bibite.
  {
    id: 'item-063',
    name: 'Fanta',
    category: 'bevande',
    description: 'Bibita analcolica gassata.',
    price: 4.0,
    points: null,
    tags: ['drink'],
    image: '/assets/kitchen/menu/bevande/item-063-fanta.webp',
    available: true,
    ingredients: 'Bibita analcolica gassata.',
    allergens: [],
  },
  {
    id: 'item-064',
    name: 'Sprite',
    category: 'bevande',
    description: 'Bibita analcolica gassata.',
    price: 4.0,
    points: null,
    tags: ['drink'],
    image: '/assets/kitchen/menu/bevande/item-064-sprite.webp',
    available: true,
    ingredients: 'Bibita analcolica gassata.',
    allergens: [],
  },
  {
    id: 'item-065',
    name: 'Estathé Pesca',
    category: 'bevande',
    description: 'Tè freddo alla pesca, in lattina.',
    price: 4.0,
    points: null,
    tags: ['drink'],
    image: '/assets/kitchen/menu/bevande/item-065-estathe-pesca.webp',
    available: true,
    ingredients: 'Tè freddo alla pesca, in lattina.',
    allergens: [],
  },
  {
    id: 'item-066',
    name: 'Estathé Limone',
    category: 'bevande',
    description: 'Tè freddo al limone, in lattina.',
    price: 4.0,
    points: null,
    tags: ['drink'],
    image: '/assets/kitchen/menu/bevande/item-066-estathe-limone.webp',
    available: true,
    ingredients: 'Tè freddo al limone, in lattina.',
    allergens: [],
  },
  // CONTORNI — MENU CLEANUP + PRICE SPRINT (2026-09-15, prezzo confermato da Eros).
  // Asset fotografico consegnato e cablato (2026-09-19): `contorno_patate_al_forno.webp`
  // in `public/assets/kitchen/menu/contorni/`, stessa convenzione delle altre categorie
  // (1254×1254 .webp). Il fallback SVG di categoria resta come ramo `item.image` falsy.
  //
  // FALLO PESANTE V2 (2026-09-19, decisione Eros): la categoria `contorni` è ora esposta
  // in `MENU_CATEGORIES` (CustomerKitchenMenu.jsx) — Patate al Forno è ordinabile come
  // item singolo a €5,00. È anche il contorno incluso nel combo FALLO PESANTE: se va in
  // ESAURITO, il combo non è più ordinabile (vedi FALLO_PESANTE_INCLUDED_SIDE_ID).
  // Prezzo €5 già allineato nel catalogo server (20260916120000), nessuna divergenza.
  {
    id: 'item-058',
    name: 'Patate al Forno',
    category: 'contorni',
    description: 'Patate al forno, standalone.',
    price: 5.0,
    points: null,
    tags: ['veg', 'v2'],
    image: '/assets/kitchen/menu/contorni/contorno_patate_al_forno.webp',
    available: true,
    ingredients: 'Patate al forno.',
    allergens: [],
  },
  // ── SPECIAL / DOLCI / CONTORNI nuovi (2026-12-03, decisione Eros: dati, prezzi e foto) ─────────
  // Allergeni dedotti da Claude dagli ingredienti e accettati da Eros (2026-12-03): niente flag
  // `allergensVerified: false`, la UI li mostra come normali.
  // Nessun menu "Fallo Pesante" per questi item (non sono in `kitchenPesiMassimiCombos`).
  // SPECIAL (categoria `special`, grafica rossa = variante di PesiMassimiSection).
  {
    id: 'item-067',
    name: 'Box Cotechino',
    category: 'special',
    description: 'Cotechino a fette su un letto di lenticchie. Il Capodanno non aspetta.',
    price: 8.0,
    points: null,
    tags: ['special', 'v2'],
    image: '/assets/kitchen/photo-box-cotechino-special.webp',
    available: true,
    detailCtaLabel: 'VEDI IL BOX',
    priceNote: 'SOLO BOX',
    ingredients: 'Cotechino · lenticchie',
    allergens: ['solfiti'],
  },
  {
    id: 'item-068',
    name: 'Cotechino Sfacciato',
    category: 'special',
    description: 'Cotechino nel panino. Lenticchie in maionese, perché la fortuna va spalmata.',
    price: 10.0,
    points: null,
    tags: ['special', 'v2'],
    image: '/assets/kitchen/photo-cotechino-sfacciato-special.webp',
    available: true,
    ingredients: 'Cotechino · rösti di patate · maionese alle lenticchie',
    allergens: ['glutine', 'uova', 'solfiti', 'senape'],
  },
  {
    id: 'item-069',
    name: 'Hot Dog Indiavolato',
    category: 'special',
    description: 'Salsiccia, bacon e cheddar sotto tortillas piccanti. Brucia, e se ne vanta.',
    price: 12.0,
    points: null,
    tags: ['special', 'v2'],
    image: '/assets/kitchen/photo-hot-dog-indiavolato-special.webp',
    available: true,
    priceNote: 'SOLO HOT DOG', // il pulsante dice "AGGIUNGI HOT DOG", non panino
    ingredients: 'Salsiccia · bacon · cheddar · crauti · ketchup · tortillas piccanti sbriciolate',
    allergens: ['glutine', 'latte', 'solfiti'],
  },
  // DOLCI (categoria `dolci`): le 3 brioche farcite.
  {
    id: 'item-070',
    name: 'Brioche Nocciola',
    category: 'dolci',
    description: 'Brioche, crema di nocciola e riccioli di cioccolato. Zero rimorsi.',
    price: 5.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/dolci/dolce_brioche_nocciola_cioccolato.webp',
    available: true,
    ingredients: 'Brioche · crema di nocciola · riccioli di cioccolato',
    allergens: ['glutine', 'uova', 'latte', 'frutta_secca', 'soia'],
  },
  {
    id: 'item-071',
    name: 'Brioche Arachidi',
    category: 'dolci',
    description: 'Brioche, burro d’arachidi e granella di zucchero. Si appiccica, ed è il bello.',
    price: 5.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/dolci/dolce_brioche_arachidi_zucchero.webp',
    available: true,
    ingredients: 'Brioche · burro d’arachidi · granella di zucchero',
    allergens: ['glutine', 'uova', 'latte', 'arachidi'],
  },
  {
    id: 'item-072',
    name: 'Brioche Pistacchio',
    category: 'dolci',
    description: 'Brioche, crema di pistacchio e granella di pistacchio. Costa di più e se la tira.',
    price: 7.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/dolci/dolce_brioche_pistacchio.webp',
    available: true,
    ingredients: 'Brioche · crema di pistacchio · granella di pistacchio',
    allergens: ['glutine', 'uova', 'latte', 'frutta_secca'],
  },
  // CONTORNI nuovi (accanto a Patate al Forno item-058, invariata).
  {
    id: 'item-073',
    name: 'Patate Indecenti',
    category: 'contorni',
    description: 'Patate, cheddar fuso e bacon croccante. Nessuna dignità.',
    price: 6.0,
    points: null,
    tags: ['v2'],
    image: '/assets/kitchen/menu/contorni/contorno_patate_cheddar_bacon.webp',
    available: true,
    ingredients: 'Patate al forno · salsa cheddar · bacon croccante',
    allergens: ['latte'],
  },
  {
    id: 'item-074',
    name: 'Patate Arrabbiate',
    category: 'contorni',
    description: 'Patate con paprika e jalapeño. Hanno un carattere.',
    price: 6.0,
    points: null,
    tags: ['veg', 'v2'],
    image: '/assets/kitchen/menu/contorni/contorno_patate_jalapeno_paprika.webp',
    available: true,
    ingredients: 'Patate al forno · paprika · jalapeño · rosmarino',
    // Nessun allergene negli ingredienti (come Patate al Forno item-058).
    allergens: [],
  },
];

// ── PESI MASSIMI — combo "FALLO PESANTE" ────────────────────────────────
// NON fanno parte di `kitchenMenuItems`: non devono mai comparire come prodotto
// standalone nel catalogo/menu. Sono ordinabili solo dalla CTA FALLO PESANTE del
// relativo Peso Massimo (PesiMassimiSection), tramite lo stesso addItem/payload ordine.
//
// FALLO PESANTE — regola corretta dopo rimozione Krombacher (correzione Eros 2026-09-22):
// il combo resta `panino scelto + Patate al Forno + 1 birra a scelta` tra le 6 bottiglie
// rimaste (item-051→056, Krombacher esclusa). Le birre selezionabili si leggono da
// `falloPesanteBeerOptions()` (kitchenAllergens.js), filtro per tag `birre-v1`, non per id
// fisso: seguono da sole se il catalogo birre cambia.
//
// MENU OTTOBRE (2026-10-28, decisione Eros): due prezzi per menu, con birra o con bibita.
// La variante birra resta sull'id storico (`id`/`price`), la variante bibita ha un id di
// catalogo proprio (`softDrink.id`/`softDrink.price`) perche' il server prezza per item_id.
// Il menu Pulled Pork sta sul PANINO (item-009, come prima del 28/10; decisione Eros 2026-10-30).
// Il Box Pulled Pork (item-018) si vende solo, senza menu. `includesSide: false` resta supportato
// dal codice (combo senza contorno a parte) ma oggi nessun combo lo usa.
export const FALLO_PESANTE_INCLUDED_SIDE_ID = 'item-058';

export const kitchenPesiMassimiCombos = {
  'item-009': {
    id: 'item-040',
    name: 'Pulled Pork — Fallo Pesante',
    subtitle: 'PANINO + DA BERE + PATATE AL FORNO',
    price: 19,
    image: '/assets/kitchen/photo-pulled-pork-special.webp',
    includesSide: true,
    softDrink: { id: 'item-060', name: 'Pulled Pork — Menu Bibita', price: 19 },
  },
  'item-010': {
    id: 'item-041',
    name: 'Pastrami — Fallo Pesante',
    subtitle: 'PANINO + DA BERE + PATATE AL FORNO',
    price: 20,
    image: '/assets/kitchen/photo-pastrami-special.webp',
    includesSide: true,
    softDrink: { id: 'item-061', name: 'Pastrami — Menu Bibita', price: 20 },
  },
  'item-011': {
    id: 'item-042',
    name: 'Brisket — Fallo Pesante',
    subtitle: 'PANINO + DA BERE + PATATE AL FORNO',
    price: 20,
    image: '/assets/kitchen/photo-brisket-special.webp',
    includesSide: true,
    softDrink: { id: 'item-062', name: 'Brisket — Menu Bibita', price: 20 },
  },
};

export const demoKitchenOrders = [
  {
    id: 'order-001',
    orderCode: 'W40',
    nickname: 'Gamba Lunga',
    items: [
      { itemId: 'item-018', name: 'Box Pulled Pork', quantity: 2, price: 11.5 },
    ],
    total: 23.0,
    status: 'preparing',
    createdAt: minutesAgo(40),
    note: 'Senza cipolla sul panino, per favore.',
  },
  {
    id: 'order-002',
    orderCode: 'W41',
    nickname: 'Sabrina87',
    items: [
      { itemId: 'item-016', name: 'Wraptor', quantity: 1, price: 8.0 },
      { itemId: 'item-051', name: 'Keiler Helles', quantity: 2, price: 6.0 },
    ],
    total: 20.0,
    status: 'ready',
    readyAt: minutesAgo(12),
    createdAt: minutesAgo(55),
    note: '',
  },
  {
    id: 'order-003',
    orderCode: 'W43',
    nickname: 'IlCapo',
    items: [
      { itemId: 'item-015', name: 'Specktacolo', quantity: 1, price: 8.0 },
      { itemId: 'item-052', name: 'Keiler Land-Pils', quantity: 1, price: 6.0 },
    ],
    total: 14.0,
    status: 'received',
    createdAt: minutesAgo(18),
    note: 'Patatine extra croccanti se possibile.',
    staffNote: 'Cliente ha confermato allergia al latte — preparare separato.',
  },
  {
    id: 'order-004',
    orderCode: 'W42',
    nickname: 'MarcoCavallo',
    items: [
      { itemId: 'item-032', name: 'Porca Figura', quantity: 1, price: 8.0 },
      { itemId: 'item-058', name: 'Patate al Forno', quantity: 1, price: 5.0 },
    ],
    total: 13.0,
    status: 'ready',
    paymentStatus: 'paid',
    paymentMethod: 'counter',
    paidAt: minutesAgo(68),
    readyAt: minutesAgo(55),
    createdAt: minutesAgo(70),
    note: '',
  },
  {
    id: 'order-005',
    orderCode: 'W44',
    nickname: 'FuriosaDelBanco',
    items: [
      { itemId: 'item-018', name: 'Box Pulled Pork', quantity: 1, price: 11.5 },
      { itemId: 'item-058', name: 'Patate al Forno', quantity: 1, price: 5.0 },
    ],
    total: 16.5,
    status: 'delivered',
    paymentStatus: 'paid',
    paymentMethod: 'counter',
    createdAt: minutesAgo(95),
    readyAt: minutesAgo(80),
    paidAt: minutesAgo(82),
    note: '',
  },
  {
    id: 'order-006',
    orderCode: 'W45',
    nickname: 'SpartatoViaSubito',
    items: [
      { itemId: 'item-032', name: 'Porca Figura', quantity: 1, price: 8.0 },
      { itemId: 'item-051', name: 'Keiler Helles', quantity: 1, price: 6.0 },
    ],
    total: 14.0,
    status: 'cancelled',
    createdAt: minutesAgo(115),
    note: 'Cliente se ne è andato prima di pagare.',
  },
];

export const kitchenCategoryPromos = {
  // Legacy hero baked "COMBO PORCHERIA SERIA — €14,90" (item/prezzo inesistenti oggi) — rimossa,
  // niente asset sostitutivo coerente disponibile senza generare nuove immagini.
  panini: null,
  patatine: {
    image: '/assets/kitchen/07_fries_promo_fritto_terapeutico.webp',
    alt: 'Fritto terapeutico',
  },
  combo: null,
  // bbq resta null: la categoria PESI MASSIMI ha già il proprio hero in
  // PesiMassimiSection e CustomerKitchenMenu esclude esplicitamente `bbq`
  // dalla promo hero card — una entry qui sarebbe dato morto.
  bbq: null,
  box: null,
  tartare: null,
  tagliere: null,
  bevande: null,
  // contorni: categoria esposta al cliente dal 2026-09-19, nessun hero dedicato — la promo
  // `patatine` qui sopra è di un'altra categoria (legacy) e non va riusata a caso.
  contorni: null,
  insalatone: null,
  bruschette: null,
  cicchetti: null,
};

// AUTO-SELLING V1 — BEER SPRINT V1 (ai-ops/current/BEER_SPRINT_V1.md §5/§7-D).
// Matrice configurabile food/categoria → birra consigliata. "1 contesto → 1
// suggerimento principale": nessun motore di raccomandazione, nessuna lista di
// alternative. Priorità di lookup: `byItem[itemId]` (override puntuale) prima di
// `byCategory[category]` (default). I pairing sono un'ipotesi prodotto iniziale
// (§5 missione), non verità immutabile — cambiabili qui senza toccare la logica
// che li legge (CustomerKitchenMenu.jsx).
//
// Pairing ripristinato (2026-09-22): tutte le 6 bottiglie visibili, nessuna birra unica.
// Ogni categoria punta a Keiler Helles (item-051, `all_day`). Un pairing differenziato
// per categoria va deciso da Eros se necessario.
export const kitchenBeerPairing = {
  byItem: {},
  byCategory: {
    panini: 'item-051',
    cicchetti: 'item-051',
    bbq: 'item-051',
    tagliere: 'item-051',
    insalatone: 'item-051',
    tartare: 'item-051',
  },
};
