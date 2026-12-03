// serie-compatte.test.js -- due richieste di Ste del 07/10/2026.
//
//  1) "rendilo piu' piccolo e meno ingombrante, tipo di quelle dimensioni"
//     (con la foto di un'altra app come riferimento)
//  2) "non c'e' spotter, e comunque non esiste ancora il pulsante dropset che ti
//     avevo detto tempo fa"
//
// Qui non guardo se la riga "c'e'": guardo due cose diverse.
// La prima e' verificabile solo dal CSS (l'altezza la decide il foglio di stile),
// quindi il test lo LEGGE e pretende dei numeri. La seconda la premio davvero.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.localStorage = {
  _v: new Map(),
  getItem(k) { return this._v.has(k) ? this._v.get(k) : null; },
  setItem(k, v) { this._v.set(k, String(v)); },
  removeItem(k) { this._v.delete(k); },
  clear() { this._v.clear(); },
};
delete globalThis.indexedDB;

const { montaDom, pulsante, perClasse, perTesto, trova } = await import('./dom-minimo.js');
const { app } = montaDom();
const { avvia } = await import('../src/app.js');
globalThis.setInterval = () => 0;
globalThis.clearInterval = () => {};

const db = await import('../src/db.js');
const { apriSeduta } = await import('../src/sedute.js');
const { SCHEDA_ID } = await import('../src/dati-iniziali.js');

const CSS = readFileSync(new URL('../stile.css', import.meta.url), 'utf8');

async function attendiChe(condizione, tentativi = 80) {
  for (let i = 0; i < tentativi; i++) {
    if (condizione()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
}

/** Il numero in px di una regola CSS, se c'è: `width: 40px` dentro `.bottone-spunta` */
function pxDi(selettore, proprieta) {
  const regola = new RegExp(selettore.replace(/\./g, '\\.') + '\\s*\\{([^}]*)\\}').exec(CSS);
  assert.ok(regola, `il CSS non ha la regola ${selettore}`);
  const m = new RegExp(proprieta + '\\s*:\\s*(\\d+(?:\\.\\d+)?)px').exec(regola[1]);
  assert.ok(m, `${selettore} non ha ${proprieta} in px`);
  return Number(m[1]);
}

/**
 * I rem dentro un pezzo di CSS: accetta "3rem", ".5rem" e "1.6rem".
 *
 * La regex accettava solo due delle tre e, quando non tornava, restituiva null. E
 * un null non dice niente: il test cadeva con un errore suo invece che con "questa
 * regola non c'e' piu'". Un test che quando sbaglia dice una cosa diversa da
 * quella che voleva verificare fa perdere mezz'ora.
 */
function remDa(css, dove) {
  const m = /font-size:\s*(\d*\.?\d+)rem/.exec(css || '');
  assert.ok(m, `${dove}: non c'è un font-size in rem (${JSON.stringify((css || '').trim())})`);
  return Number(m[1]);
}

/**
 * Il bottone che CONTIENE un testo, dentro uno scope.
 *
 * Serve `Dropset` e non `✓ Dropset`: il pulsante cambia faccia quando lo premi, e
 * un test che cerca la parola esatta troverebbe il pulsante spento e direbbe che
 * quello acceso non c'è. Sarebbe un test che passa mentre la cosa e' sbagliata.
 */
function bottoneCon(scope, testo) {
  return trova(scope, (n) => n.tagName === 'BUTTON' && (n.textContent || '').includes(testo))[0] || null;
}

/** la riga serie col dropset acceso, se c'è */
function rigaConDropsetAcceso() {
  return righeSerie().find((r) => {
    const b = bottoneCon(r, 'Dropset');
    return b && b.classList.contains('attivo');
  }) || null;
}

let sedutaId = null;

before(async () => {
  await attendiChe(() => perClasse(app, 'scheda-giorno').length === 4);
  const v = (await db.tutti('versioni'))[0];
  const giorno = v.snapshot.giorni[0];
  const seduta = await apriSeduta({ scheda_id: SCHEDA_ID, versione: v, giorno });
  sedutaId = seduta.id;
  globalThis.window.location.hash = '#/seduta/' + seduta.id;
  await attendiChe(() => perClasse(app, 'riga-serie').length > 0);
});

// ---------------------------------------------------------------------------
// 1) LE RIGHE COMPATTE
// ---------------------------------------------------------------------------

test('1. la spunta e\' piu\' piccola di com\'era (era 46 px)', () => {
  const lato = pxDi('.bottone-spunta', 'width');
  assert.ok(lato <= 40, `la spunta e\' ancora ingombrante: ${lato} px`);
  assert.ok(lato >= 40, `ma non puo\' scendere sotto i 40 px, altrimenti il dito la sbaglia: ${lato} px`);
});

test('2. i campi dei numeri sono compatti (erano larghi 78 px e alti 46)', () => {
  const larghezza = pxDi('.campo-num', 'width');
  const altezza = pxDi('.campo-num, .campo-testo', 'min-height');
  assert.ok(larghezza <= 70, `il campo dei kg e\' ancora largo: ${larghezza} px`);
  assert.ok(altezza <= 40, `il campo e\' ancora alto: ${altezza} px`);
});

test('3. il numero della serie e\' un badge piccolo, non un mattone (era 30x46)', () => {
  const larghezza = pxDi('.numero-serie', 'width');
  const altezza = pxDi('.numero-serie', 'height');
  assert.ok(altezza <= 36, `il numero e\' ancora un mattone: ${altezza} px`);
  assert.ok(larghezza <= 28, `e largo ${larghezza} px`);
});

test('4. il confronto "prima: 40 kg x 8" NON occupa piu\' una riga tutta sua', () => {
  // nella riga serie deve stare in coda ai numeri. La stessa classe altrove
  // (classifica fra amici) invece ha bisogno della scatoletta: quindi la regola
  // compatta deve essere valida SOLO dentro .riga-serie, e questo test lo impedisce
  assert.ok(/\.riga-serie \.riga-confronto\s*\{[^}]*width:\s*auto/.test(CSS),
    'il confronto dentro la riga serie deve poter stare in coda ai numeri');
  assert.ok(/\.riga-confronto\s*\{[^}]*width:\s*100%/.test(CSS),
    'la regola generale deve restare per gli altri posti che usano la classe');
});

test('5. i pulsanti secondari restano ma sono stretti (40 px, non spariti)', () => {
  const minAltezza = pxDi('.riga-serie .bot.piccolo-b', 'min-height');
  assert.equal(minAltezza, 40, 'nota ed elimina devono restare 40 px: si premono col dito');
});

// ---------------------------------------------------------------------------
// 1b) LA SCRITTA. "E' troppo grosso scritto" (Ste, 07/10/2026)
// ---------------------------------------------------------------------------

test('5b. le etichette KG e RIP sono PICCOLE, non grandi come i numeri', () => {
  const rem = remDa(/\.sotto-campo\s*\{([^}]*)\}/.exec(CSS)[1], '.sotto-campo');
  assert.ok(rem <= 0.55,
    `.sotto-campo e' a ${rem} rem: le etichette devono stare sotto ai numeri, non al pari`);
});

test('5c. sul telefono le etichette NON vengono portate a 16 px', () => {
  // Il colpevole di "troppo grosso scritto": la regola dei 16px (che serve per i
  // campi, sennò iOS zooma) metteva dentro anche .sotto-campo, che e' una SPAN.
  // Le etichette quindi erano grandi come i numeri che descrivono.
  //
  // Qui si guarda il PEZZO DI CSS per intero (selettore + dichiarazioni), non solo
  // le dichiarazioni: il selettore e' la parte dove sta .sotto-campo, e se guardo
  // solo il dentro questo test passerebbe anche con le etichette a 16px.
  //
  // E si controllano TUTTI i blocchi da telefono, non solo il primo: nel foglio ce
  // ne sono due, e controllando solo il primo questo test passava con le etichette
  // a 16 px nell'altro. Un test che guarda la meta' delle regole e' un test che
  // non guarda niente.
  const blocchi = [...CSS.matchAll(/@media \(max-width: 430px\)\s*\{([\s\S]*?)\n\}/g)];
  assert.ok(blocchi.length >= 2,
    `i blocchi da telefono sono ${blocchi.length}: se questo numero scende, riguarda anche i testi qui sotto`);
  for (const [, dentro] of blocchi) {
    for (const regola of dentro.match(/[^{}]+\{[^{}]*\}/g) || []) {
      if (!/font-size:\s*16px/.test(regola)) continue;
      assert.doesNotMatch(regola, /sotto-campo/,
        'le etichette KG/RIP non possono stare nella regola dei 16 px: non sono campi, '
        + 'iOS non zooma su quelle, e cosi\' diventano grandi come i numeri');
    }
  }
});

test('5d. dentro la riga serie i numeri non sono grandi (i campi restano 16 px su iOS)', () => {
  const rem = remDa(/\.campo-num\s*\{([^}]*)\}/.exec(CSS)[1], '.campo-num');
  assert.ok(rem <= 0.95, `il campo dei numeri e\' a ${rem} rem fuori dal telefono`);
  const numero = remDa(/\.numero-serie\s*\{([^}]*)\}/.exec(CSS)[1], '.numero-serie');
  assert.ok(numero <= 0.85, `il badge del numero e\' a ${numero} rem: deve stare in un angolino`);
});

// ---------------------------------------------------------------------------
// 2) IL PULSANTE DROPSET (quello che mancava proprio)
// ---------------------------------------------------------------------------

function righeSerie() {
  return perClasse(app, 'riga-serie');
}

test('6. ogni riga serie ha il pulsante dello spotter e quello del dropset', () => {
  const righe = righeSerie();
  assert.ok(righe.length > 0, 'ci sono righe serie da guardare');
  for (const riga of righe) {
    assert.ok(bottoneCon(riga, 'Spotter'),
      'manca il pulsante dello spotter nella riga: ' + (riga.attributi['data-serie-id'] || '?'));
    assert.ok(bottoneCon(riga, 'Dropset'),
      'manca il pulsante del dropset nella riga: ' + (riga.attributi['data-serie-id'] || '?'));
  }
});

test('7. il dropset parte SPENTO e non occupa spazio (i tre giri sono dietro)', () => {
  const righe = righeSerie();
  assert.equal(perClasse(app, 'dropset').length, 0,
    'prima di accenderlo non deve comparire nessun campo giri');
  for (const riga of righe) {
    const b = bottoneCon(riga, 'Dropset');
    assert.ok(!b.classList.contains('attivo'),
      'il pulsante non deve partire gia\' acceso: il dropset e\' una tecnica, non un dato');
  }
});

test('8. PREMENDO il dropset si accende e compaiono i tre giri', async () => {
  const riga = righeSerie()[0];
  const idSerie = riga.attributi['data-serie-id'];
  bottoneCon(riga, 'Dropset').clickNonAspettando();
  await attendiChe(() => perClasse(app, 'dropset').length > 0);

  const blocco = perClasse(app, 'dropset')[0];
  const giri = perClasse(blocco, 'riga-dropset');
  assert.equal(giri.length, 3, 'i giri sono tre: la serie e\' piu\' 3, come aveva chiesto Ste');
  const numeri = giri.map((g) => {
    const etichetta = perTesto(g, 'giro 2')[0] || perTesto(g, 'giro 3')[0] || perTesto(g, 'giro 4')[0];
    return etichetta ? etichetta.textContent.trim() : '?';
  });
  assert.deepEqual(numeri, ['giro 2', 'giro 3', 'giro 4'], 'i giri si chiamano giro 2, 3 e 4');
  assert.equal(perClasse(giri[0], 'campo-num').length, 2, 'e ognuno ha i suoi due campi');

  // ed e' SALVATO, non solo disegnato: se il pulsante accende la luce e basta,
  // chiudendo l'app il dropset sparisce
  const salvata = await db.prendi('serie', idSerie);
  assert.equal(salvata.dropset, true, 'il dropset deve restare salvato sul serio');
});

test('9. i giri del dropset si possono riempire e il giro si salva', async () => {
  const rigaConDropset = rigaConDropsetAcceso();
  assert.ok(rigaConDropset, 'la riga col dropset acceso dev\'essere ancora li');
  const idSerie = rigaConDropset.attributi['data-serie-id'];
  const giri = perClasse(perClasse(rigaConDropset, 'dropset')[0], 'riga-dropset');
  assert.ok(giri.length === 3, 'il blocco dropset ci deve essere gia\' su questa riga');

  const primoGiro = giri[0];
  const campi = perClasse(primoGiro, 'campo-num');
  assert.equal(campi.length, 2, 'ogni giro ha due campi: kg e ripetizioni');
  campi[0].value = '38';
  campi[0].listeners.get('input')[0]({ type: 'input' });
  await new Promise((r) => setTimeout(r, 450)); // verifica anche a salvataggio concluso

  const salvata = await db.prendi('serie', idSerie);
  const giriSalvati = salvata.giri_extra || [];
  assert.equal(giriSalvati.length, 3, 'nel database restano tre giri');
  assert.equal(Number(giriSalvati[0].peso), 38, 'e il primo giro ha il peso che ho scritto');
});

test('10. spegnendo il dropset i tre campi spariscono e il flag torna a false', async () => {
  const riga = rigaConDropsetAcceso();
  assert.ok(riga, 'c\'e\' una riga col dropset acceso');
  const idSerie = riga.attributi['data-serie-id'];
  bottoneCon(riga, 'Dropset').clickNonAspettando();
  await attendiChe(() => !rigaConDropsetAcceso());
  const salvata = await db.prendi('serie', idSerie);
  assert.equal(salvata.dropset, false, 'sprecgendo il pulsante il flag torna a false');
});
test('Prossima serie porta alla riga non completata e non modifica i dati', async () => {
  const proxima = perClasse(app,'prossima-serie')[0];
  const riga = perClasse(app,'riga-prossima-serie')[0];
  assert.ok(proxima && !proxima.hidden && riga);
  const prima = await db.tutti('serie');
  let scrolled = false;
  riga.scrollIntoView = ({block}) => { scrolled = block === 'center'; };
  proxima.clickNonAspettando();
  assert.equal(scrolled,true);
  assert.deepEqual(await db.tutti('serie'),prima);
  assert.equal(document.getElementById('avanzamento-fine').textContent,'0/'+righeSerie().length);
});

test('la spunta aggiorna la barra in fondo e fa avanzare il salto', async () => {
  const riga = perClasse(app,'riga-prossima-serie')[0];
  const id = riga.dataset.serieId;
  perClasse(riga,'campo-peso')[0].value='20';
  perClasse(riga,'campo-rip')[0].value='8';
  perClasse(riga,'bottone-spunta')[0].clickNonAspettando();
  assert.ok(await attendiChe(()=>document.getElementById('avanzamento-fine')?.textContent?.startsWith('1/')));
  assert.equal((await db.prendi('serie',id)).stato,'fatta');
  assert.notEqual(perClasse(app,'riga-prossima-serie')[0]?.dataset.serieId,id);
  assert.equal(perClasse(app,'progresso-seduta')[0].value,1);
});

test('un doppio tocco su Aggiungi serie inserisce una sola riga', async () => {
  const atte = (await db.tutti('serie')).length;
  const aggiungi = bottoneCon(app,'Aggiungi serie');
  aggiungi.clickNonAspettando();
  aggiungi.clickNonAspettando();
  assert.ok(await attendiChe(()=>righeSerie().length===atte+1));
  assert.equal((await db.tutti('serie')).length,atte+1);
});

test('il punto decimale non moltiplica peso e ripetizioni quando spunti subito', async () => {
  const riga = righeSerie().find(r => !r.classList.contains('serie-fatta') && perClasse(r,'campo-peso').length);
  assert.ok(riga);
  const id = riga.dataset.serieId;
  perClasse(riga,'campo-peso')[0].value = '12.5';
  perClasse(riga,'campo-rip')[0].value = '7.5';
  perClasse(riga,'bottone-spunta')[0].clickNonAspettando();
  assert.ok(await attendiChe(() => righeSerie().some(r => r !== riga && r.dataset.serieId === id && r.classList.contains('serie-fatta'))));
  const salvata = await db.prendi('serie',id);
  assert.equal(salvata.peso,12.5);
  assert.equal(salvata.ripetizioni,7.5);
});

test('Come sopra legge la cifra nuova e non la fa sovrascrivere dalla digitazione precedente', async () => {
  const [prima, seconda] = righeSerie();
  assert.ok(prima && seconda);
  const digita = (riga, valore) => {
    const campo = perClasse(riga,'campo-peso')[0];
    campo.value = valore;
    for (const f of campo.listeners.get('input')) f({type:'input'});
    return campo;
  };
  digita(prima, '23,5');
  const campoSeconda = digita(seconda, '21');
  const copia = bottoneCon(seconda,'come sopra');
  assert.ok(copia);
  copia.clickNonAspettando();
  assert.equal(campoSeconda.value,'23,5');
  await new Promise(r=>setTimeout(r,500));
  assert.equal((await db.prendi('serie',seconda.dataset.serieId)).peso,23.5);
  digita(prima,'0');
  copia.clickNonAspettando();
  assert.equal(campoSeconda.value,'0');
  digita(prima,'');
  copia.clickNonAspettando();
  assert.equal(campoSeconda.value,'0','un campo sorgente vuoto non cancella la destinazione');
});

test('le assistite restano visibili dopo un ridisegno immediato e salvate dopo la spunta', async () => {
  const trovaRiga = (id) => righeSerie().find(r => r.dataset.serieId === id);
  const riga = righeSerie().find(r => !r.classList.contains('serie-fatta') && perClasse(r,'campo-peso').length);
  assert.ok(riga);
  const id = riga.dataset.serieId;
  bottoneCon(riga,'Spotter').clickNonAspettando();
  assert.ok(await attendiChe(() => trovaRiga(id) !== riga && perClasse(trovaRiga(id),'gruppo-assistite')[0]?.querySelector('input')));
  const conSpotter = trovaRiga(id);
  const assistite = perClasse(conSpotter,'gruppo-assistite')[0].querySelector('input');
  for (const [campo, valore] of [[perClasse(conSpotter,'campo-peso')[0],'18,5'],
      [perClasse(conSpotter,'campo-rip')[0],'8'],[assistite,'2']]) {
    campo.value = valore;
    for (const f of campo.listeners.get('input')) f({type:'input'});
  }
  bottoneCon(conSpotter,'Dropset').clickNonAspettando();
  assert.ok(await attendiChe(() => trovaRiga(id) !== conSpotter && perClasse(trovaRiga(id),'dropset').length));
  const conDropset = trovaRiga(id);
  assert.equal(perClasse(conDropset,'gruppo-assistite')[0].querySelector('input').value,'2');
  assert.equal(perClasse(conDropset,'campo-peso')[0].value, '18,5');
  assert.equal(perClasse(conDropset,'campo-rip')[0].value, '8');
  perClasse(conDropset,'bottone-spunta')[0].clickNonAspettando();
  assert.ok(await attendiChe(() => trovaRiga(id) !== conDropset && trovaRiga(id)?.classList.contains('serie-fatta')));
  const salvata = await db.prendi('serie',id);
  assert.equal(salvata.spotter, true);
  assert.equal(salvata.rip_assistite, 2);
  assert.equal(salvata.peso, 18.5);
  assert.equal(salvata.ripetizioni, 8);
  assert.match(perClasse(trovaRiga(id),'badge-spotter')[0].textContent,/2 assistite/);
});

test('i giri di dropset appena digitati non spariscono cambiando Spotter', async () => {
  const riga = righeSerie().find(r => !perClasse(r,'riga-dropset').length && bottoneCon(r,'Dropset'));
  assert.ok(riga);
  const id = riga.dataset.serieId;
  bottoneCon(riga,'Dropset').clickNonAspettando();
  const appenaDisegnata = () => righeSerie().find(r => r.dataset.serieId === id);
  assert.ok(await attendiChe(() => perClasse(appenaDisegnata(),'riga-dropset').length));
  const conDropset = appenaDisegnata();
  const [giro2, giro3] = perClasse(conDropset,'riga-dropset');
  for (const [giro, i, valore] of [[giro2,0,'12,5'],[giro2,1,'6'],[giro3,0,'10']]) {
    const campo = perClasse(giro,'campo-num')[i];
    campo.value = valore;
    for (const f of campo.listeners.get('input')) f({type:'input'});
  }
  bottoneCon(conDropset,'Spotter').clickNonAspettando();
  assert.ok(await attendiChe(() => righeSerie().some(r => r !== conDropset && r.dataset.serieId === id)));
  const nuova = righeSerie().find(r => r.dataset.serieId === id);
  const [nuovo2, nuovo3] = perClasse(nuova,'riga-dropset');
  assert.deepEqual(perClasse(nuovo2,'campo-num').map(c=>c.value),['12,5','6']);
  assert.equal(perClasse(nuovo3,'campo-num')[0].value,'10');
  const salvata = await db.prendi('serie',id);
  assert.deepEqual(salvata.giri_extra.slice(0,2).map(g=>[g.peso,g.ripetizioni]),[[12.5,6],[10,null]]);
});
