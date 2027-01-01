// db.js -- il database locale del dispositivo.
//
// Due motori dietro la stessa interfaccia:
//  - IndexedDB, quando cÈ (e' il modo normale)
//  - memoria nel browser (localStorage), se IndexedDB È bloccata o non esiste
// Non importa quale dei due sia: l'app non se ne accorge e non si blocca mai.
//
// Tutto viene scritto qui per primo, subito, anche senza rete. Il sync verso
// il database online legge da qui e non cancella niente prima della conferma.

import { nuovoId, segnaDaSalvare, adesso } from './sincronizzazione.js';

export const TABELLE = ['esercizi', 'schede', 'versioni', 'sedute', 'serie', 'note', 'conflitti',
  'profili', 'missioni', 'ricompense', 'pesi', 'appreso'];
const INDICI = {
  sedute: ['giorno_id', 'data', 'stato', 'scheda_id'],
  serie: ['seduta_id', 'esercizio_id'],
  note: ['esercizio_id', 'seduta_id', 'serie_id'],
  versioni: ['scheda_id'],
  conflitti: ['stato'],
  profili: ['username'],
  missioni: ['account_id', 'categoria', 'settimana', 'data'],
  ricompense: ['account_id', 'tipo', 'fonte'],
  // lo storico dei pesi corporei: serve per sapere quanto pesavi il giorno
  // in cui hai fatto una certa performance
  pesi: ['data'],
  // cio' che l'app ha imparato da Ste: correzioni sui livelli e parole nuove
  appreso: ['account_id', 'tipo'],
};
export const MOTORE_SCELTO = { tipo: 'non-aperto' };

/* ---------- roba sicura: niente storage può farci cadere ---------- */

function archivioSicuro() {
  try {
    const t = '__prova';
    localStorage.setItem(t, '1');
    localStorage.removeItem(t);
    return localStorage;
  } catch {
    const memoria = new Map();
    return {
      getItem: (k) => (memoria.has(k) ? memoria.get(k) : null),
      setItem: (k, v) => memoria.set(k, String(v)),
      removeItem: (k) => memoria.delete(k),
    };
  }
}

const archivio = archivioSicuro();

function uuid() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch { /* si prosegue con il metodo di riserva */ }
  const b = new Uint8Array(16);
  try {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(b);
    else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  } catch { for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256); }
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

let idDispositivoSalvato = null;
export function idDispositivo() {
  if (idDispositivoSalvato) return idDispositivoSalvato;
  try { idDispositivoSalvato = archivio.getItem('palestra-dispositivo'); } catch { idDispositivoSalvato = null; }
  if (!idDispositivoSalvato) {
    idDispositivoSalvato = 'disp-' + uuid();
    try { archivio.setItem('palestra-dispositivo', idDispositivoSalvato); } catch { /* pazienza */ }
  }
  return idDispositivoSalvato;
}

/* ---------- motore 1: IndexedDB ---------- */

/**
 * La versione del database si calcola da sola partendo dalle tabelle.
 *
 * Prima era scritta a mano (2) e non si alzava quando aggiungevo 'pesi',
 * 'profili' e così via: il gioco apriva la versione 2, non scattava nessun
 * upgrade, la tabella nuova non veniva mai creata e sul telefono compariva
 * "One of the specificied object stores was not found": l'app intera non
 * partiva più. Ora basta aggiungere una tabella alla lista e la versione sale
 * da sola, quindi le tabelle nuove vengono davvero create senza perdere i dati
 * già salvati.
 */
export const VERSIONE_IDB = 1 + TABELLE.length;

function apriIdb() {
  return new Promise((risolvi, rifiuta) => {
    const richiesta = indexedDB.open('palestra', VERSIONE_IDB);
    richiesta.onupgradeneeded = () => {
      const db = richiesta.result;
      for (const t of TABELLE.concat(['meta'])) {
        if (db.objectStoreNames.contains(t)) continue;
        const store = db.createObjectStore(t, { keyPath: t === 'meta' ? 'chiave' : 'id' });
        for (const idx of (INDICI[t] || [])) store.createIndex(idx, idx, { unique: false });
      }
    };
    richiesta.onsuccess = () => risolvi(richiesta.result);
    richiesta.onerror = () => rifiuta(new Error('IndexedDB non si e\' aperto'));
    richiesta.onblocked = () => rifiuta(new Error('IndexedDB bloccato da un\'altra scheda aperta'));
    setTimeout(() => rifiuta(new Error('IndexedDB non ha risposto in tempo')), 8000);
  });
}

function motoreIdb(db) {
  const esegui = (nomi, modo, corpo) => new Promise((risolvi, rifiuta) => {
    let risultato;
    let erroreRichiesta = null;
    try {
      const trans = db.transaction(nomi, modo);
      // Gli errori delle singole richieste IndexedDB risalgono alla transazione.
      // Il target dell'evento sulla transazione non espone necessariamente .error:
      // conserviamo quindi l'errore originale della richiesta per non nascondere
      // DataError, DataCloneError, ConstraintError o QuotaExceededError.
      trans.addEventListener('error', (ev) => {
        if (ev.target && ev.target !== trans && ev.target.error) erroreRichiesta = ev.target.error;
      }, true);
      risultato = corpo(trans);
      trans.oncomplete = () => risolvi(risultato && risultato.result !== undefined ? risultato.result : risultato);
      trans.onerror = () => {
        const errore = erroreRichiesta || trans.error;
        rifiuta(new Error('IndexedDB: transazione fallita (' + modo + ', ' + nomi.join(', ') + ')' +
          (errore ? ' — ' + (errore.name || 'Errore') + ': ' + (errore.message || String(errore)) : ' — causa non esposta dal browser')));
      };
      trans.onabort = () => {
        const errore = erroreRichiesta || trans.error;
        rifiuta(new Error('IndexedDB: transazione annullata (' + modo + ', ' + nomi.join(', ') + ')' +
          (errore ? ' — ' + (errore.name || 'Errore') + ': ' + (errore.message || String(errore)) : ' — causa non esposta dal browser')));
      };
    } catch (e) { rifiuta(e); }
  });
  const chiedi = (req) => new Promise((risolvi, rifiuta) => {
    req.onsuccess = () => risolvi(req.result);
    req.onerror = () => rifiuta(req.error || new Error('lettura fallita'));
  });
  return {
    tipo: 'IndexedDB',
    async prendi(store, id) { return esegui([store], 'readonly', (t) => chiedi(t.objectStore(store).get(id))); },
    async tutti(store) { return esegui([store], 'readonly', (t) => chiedi(t.objectStore(store).getAll())) || []; },
    async perIndice(store, indice, valore) {
      return esegui([store], 'readonly', (t) => chiedi(t.objectStore(store).index(indice).getAll(valore))) || [];
    },
    async scrivi(store, riga) { return esegui([store], 'readwrite', (t) => { t.objectStore(store).put(riga); return riga; }); },
    async aggiornaSe(store, id, verifica, trasforma) {
      return esegui([store], 'readwrite', (t) => {
        const tabella = t.objectStore(store);
        const richiesta = tabella.get(id);
        const esito = { result: false };
        richiesta.onsuccess = () => {
          const attuale = richiesta.result || null;
          if (!verifica(attuale)) return;
          const nuova = trasforma(attuale);
          if (nuova !== null && nuova !== undefined) {
            tabella.put(nuova);
            esito.result = true;
          }
        };
        return esito;
      });
    },
    async svuota(store) { return esegui([store], 'readwrite', (t) => { t.objectStore(store).clear(); }); },
  };
}

/* ---------- motore 2: memoria nel browser ---------- */

const CHIAVE_MEM = 'palestra-mem-';

function motoreMemoria() {
  const leggi = (store) => {
    try {
      const grezzo = archivio.getItem(CHIAVE_MEM + store);
      const v = grezzo ? JSON.parse(grezzo) : [];
      return Array.isArray(v) ? v : [];
    } catch { return []; }
  };
  const scrivi = (store, righe) => {
    try { archivio.setItem(CHIAVE_MEM + store, JSON.stringify(righe)); return true; }
    catch { return false; }
  };
  return {
    tipo: 'memoria del browser',
    async prendi(store, id) { return leggi(store).find((r) => r.id === id || r.chiave === id) || null; },
    async tutti(store) { return leggi(store); },
    async perIndice(store, indice, valore) { return leggi(store).filter((r) => r[indice] === valore); },
    async aggiornaSe(store, id, verifica, trasforma) {
      const righe = leggi(store);
      const i = righe.findIndex((r) => r.id === id || r.chiave === id);
      const attuale = i >= 0 ? righe[i] : null;
      if (!verifica(attuale)) return false;
      const nuova = trasforma(attuale);
      if (nuova === null || nuova === undefined) return false;
      if (i >= 0) righe[i] = nuova;
      else righe.push(nuova);
      if (!scrivi(store, righe)) throw new Error('spazio nel browser esaurito: esporta un backup e libera spazio');
      return true;
    },
    async scrivi(store, riga) {
      const righe = leggi(store);
      const chiave = riga.id || riga.chiave;
      const i = righe.findIndex((r) => (r.id || r.chiave) === chiave);
      if (i >= 0) righe[i] = riga; else righe.push(riga);
      if (!scrivi(store, righe)) throw new Error('spazio nel browser esaurito: esporta un backup e libera spazio');
      return riga;
    },
    async svuota(store) { scrivi(store, []); },
  };
}

/* ---------- scelta del motore ---------- */

let promessaMotore = null;

export function apriDb() {
  if (promessaMotore) return promessaMotore;
  promessaMotore = (async () => {
    let idb = null;
    try {
      if (typeof indexedDB !== 'undefined' && indexedDB) idb = motoreIdb(await apriIdb());
    } catch (e) {
      console.warn('IndexedDB non disponibile, passo alla memoria del browser:', e);
      idb = null;
    }
    if (idb) {
      // una prova vera e propria: se questa fallisce, non mi fido
      try {
        await idb.scrivi('meta', { chiave: '_prova', valore: '1' });
        MOTORE_SCELTO.tipo = idb.tipo;
        return idb;
      } catch (e) {
        console.warn('IndexedDB aperto ma non scrivibile, passo alla memoria del browser:', e);
      }
    }
    const memoria = motoreMemoria();
    // e qui faccio la prova anche sulla memoria
    await memoria.scrivi('meta', { chiave: '_prova', valore: '1' });
    MOTORE_SCELTO.tipo = memoria.tipo;
    return memoria;
  })();
  return promessaMotore;
}

/* ---------- API usata dall'app ---------- */

/**
 * Scrive una riga e la mette in coda per il sync.
 *
 * @param segna   metti in coda per la sincronizzazione (di solito sì)
 * @param seguiErrore  NON azzerare gli errori di sync già registrati.
 *
 * PERCHE' ESISTE `seguiErrore` (08/10/2026): senza, `salva` azzerava SEMPRE
 * `ultimo_errore` e `tentativi`, quindi quando la sync provava a scrivere
 * `sync: 'errore'` con il suo messaggio, la riga veniva riscritta subito con
 * `sync: 'da_salvare'`, `ultimo_errore: null`, `tentativi: 0`.
 *
 * Le conseguenze non erano visibili ma erano vere: la barra in alto non mostrava
 * MAI "Errore (N)", e una riga in conflitto veniva ritentata ogni 45 secondi per
 * sempre, e a ogni giro nasceva un record di conflitto nuovo: la lista dei conflitti
 * da scegliere cresceva senza mai fermarsi.
 *
 * Ora chi chiama la sync passa `seguiErrore: true` e l'errore resta scritto.
 */
export async function salva(tabella, riga, { segna = true, seguiErrore = false } = {}) {
  const m = await apriDb();
  const base = riga.id || uuid();
  const esistente = await m.prendi(tabella, base);
  return m.scrivi(tabella, preparaSalvataggio(riga, base, esistente, { segna, seguiErrore }));
}

// La stessa composizione/revisione serve anche quando modifica e lettura
// devono stare nella medesima transazione, senza sovrascrivere una riga fresca.
function preparaSalvataggio(riga, base, esistente, { segna, seguiErrore }) {
  const completa = {
    ...esistente,
    ...riga,
    id: base,
    // Una modifica LOCALE ha sempre un timestamp nuovo, anche quando
    // ...riga porta quello del vecchio salvataggio. Altrimenti il pull
    // incrementale non vede la modifica su un altro dispositivo.
    // I download (segna:false) devono invece conservare la data del server.
    updated_at: segna ? adesso() : (riga.updated_at || adesso()),
    device_id: riga.device_id || idDispositivo(),
  };
  if (segna) {
    const segnata = segnaDaSalvare(esistente || completa);
    completa.rev = segnata.rev;
    completa.base_rev = Number((esistente && esistente.base_rev) || 0);
    // SE IL CHIAMANTE DICE UNO STATO DI SINCRONIZZAZIONE, QUELLO VINCE.
    //
    // Prima qui finiva sempre `sync = 'da_salvare'`, comunque il chiamante avesse
    // scritto qualcos'altro. Il risultato era che la sincronizzazione non poteva
    // registrare NULLA di quello che stava facendo: `sync.manda()` scriveva
    // `in_corso` con `tentativi: N+1` e diventava subito `da_salvare` con
    // `tentativi: 0`. L'errore non si vedeva perchÈ nessuno leggeva quei campi,
    // ma il contatore dei tentativi ripartiva da zero a ogni giro, quindi il
    // ritentativo non poteva mai decidere di aspettare.
    //
    // La regola adesso È semplice: se il chiamante ha passato uno stato di
    // sincronizzazione esplicito, quello vale; altrimenti la riga si mette in coda
    // come prima. E gli errori si azzerano solo se il chiamante NON li sta scrivendo.
    const statoEsplicito = riga.sync;
    // Copiare ...riga da IndexedDB porta anche il VECCHIO sync='pulito' o
    // 'in_corso'. Non e' un ordine esplicito: una modifica utente deve
    // essere SEMPRE messa in coda. Soltanto il retry (da_salvare), oppure
    // una transizione amministrativa seguiErrore, può conservare uno stato.
    const hoStato = statoEsplicito === 'da_salvare'
      || (seguiErrore && ['errore','in_corso','conflitto'].includes(statoEsplicito));
    completa.sync = hoStato ? statoEsplicito : 'da_salvare';
    if (!seguiErrore && !hoStato) {
      completa.ultimo_errore = null;
      completa.tentativi = 0;
    } else {
      if (riga.ultimo_errore !== undefined) completa.ultimo_errore = riga.ultimo_errore;
      if (riga.tentativi !== undefined) completa.tentativi = Number(riga.tentativi) || 0;
    }
  } else {
    completa.rev = Number(riga.rev || 1);
    completa.sync = riga.sync || 'pulito';
    completa.base_rev = Number(riga.base_rev || completa.rev);
  }
  return completa;
}

/** Cambia solo i campi indicati di una seduta già esistente e non eliminata.
 * Legge, compone e scrive dentro la stessa transazione; nessuna ricreazione
 * da una copia obsoleta dell'interfaccia. La funzione può rifiutare con null.
 */
export async function modificaSeduta(id, trasforma) {
  let salvata = null;
  const ok = await aggiornaSe('sedute', id,
    (attuale) => !!attuale && !attuale.eliminata,
    (attuale) => {
      const campi = trasforma(attuale);
      if (!campi) return null;
      salvata = preparaSalvataggio(campi, id, attuale, { segna: true, seguiErrore: false });
      return salvata;
    });
  return ok ? salvata : null;
}

/** Aggiornamento atomico dei campi di una serie esistente e non eliminata.
 * Restituisce la coppia prima/dopo della stessa transazione per la cronologia.
 */
export async function modificaSerie(id, campi) {
  let prima = null;
  let dopo = null;
  const ok = await aggiornaSe('serie', id,
    (attuale) => !!attuale && !attuale.eliminata,
    (attuale) => {
      prima = attuale;
      dopo = preparaSalvataggio({ ...campi, sync: undefined, updated_at: undefined },
        id, attuale, { segna: true, seguiErrore: false });
      return dopo;
    });
  return ok ? { prima, dopo } : null;
}

export async function prendi(tabella, id) {
  const m = await apriDb();
  return (await m.prendi(tabella, id)) || null;
}

/** Aggiorna una riga solo se è ancora nello stato letto dal chiamante. */
export async function aggiornaSe(tabella, id, verifica, trasforma, opzioni = {}) {
  const m = await apriDb();
  return m.aggiornaSe(tabella, id, verifica, trasforma, opzioni);
}

export async function tutti(tabella, { includiEliminati = false } = {}) {
  const m = await apriDb();
  const righe = (await m.tutti(tabella)) || [];
  const vivi = righe.filter((r) => includiEliminati || !r.eliminata);
  return vivi.sort((a, b) => String(a.ordine ?? '').localeCompare(String(b.ordine ?? '')));
}

export async function perIndice(tabella, indice, valore) {
  const m = await apriDb();
  const righe = (await m.perIndice(tabella, indice, valore)) || [];
  return righe.filter((r) => !r.eliminata);
}

/** Cancella davvero ma passando dal cestino: si può sempre recuperare. */
export async function cestino(tabella, id) {
  const riga = await prendi(tabella, id);
  if (!riga) return null;
  // Una riga letta dal database porta sync:'pulito'/'in_corso' e updated_at
  // vecchio. Non copiarli nel nuovo salvataggio: altrimenti il tombstone
  // non entra nella coda di invio e la seduta/ricompensa ricompare sul PC.
  return salva(tabella, {
    ...riga, sync: undefined, updated_at: undefined,
    eliminata: true, eliminata_il: adesso(),
  });
}

export async function recupera(tabella, id) {
  const riga = await prendi(tabella, id);
  if (!riga) return null;
  // Anche il recupero e' una nuova modifica da sincronizzare.
  return salva(tabella, {
    ...riga, sync: undefined, updated_at: undefined,
    eliminata: false, eliminata_il: null,
  });
}

/**
 * Le tabelle che NON vanno online, e perchÈ.
 *
 * Sono scelte, non dimenticanze, quindi stanno qui scritte per nome: se un giorno
 * aggiungi una tabella e ti dimentichi di questa lista, il test di coerenza in
 * sincronizzazione.test.js te lo dice.
 */
export const TABELLE_SOLO_LOCALI = {
  // nasce da una scelta fra due versioni della stessa riga: scaricare i conflitti
  // da un altro dispositivo non ha nessun senso
  conflitti: 'scelta locale',
  // le correzioni che Ste ha insegnato all'app, e le parole nuove che gli ha
  // insegnato. NON esistono in schema.sql: spedirle faceva fallire la richiesta a
  // Supabase, la coda non si svuotava più e la barra in alto restava su
  // "Salvataggio... (N)" per sempre. Il giorno in cui si vuole la sincronizzazione
  // anche di queste, si crea la tabella lato server e si toglie da qui.
  appreso: 'tabella che non esiste su Supabase',
};

/** Tutto quello che aspetta di essere mandato online. */
export async function codaDiInvio() {
  const out = [];
  for (const t of TABELLE) {
    if (Object.prototype.hasOwnProperty.call(TABELLE_SOLO_LOCALI, t)) continue;
    const righe = await tutti(t, { includiEliminati: true });
    for (const r of righe) {
      if (r.sync === 'da_salvare' || r.sync === 'errore') out.push({ tabella: t, riga: r });
    }
  }
  return out;
}

export async function contaErrori() {
  let n = 0;
  for (const t of TABELLE) {
    if (t === 'conflitti') continue;
    const righe = await tutti(t, { includiEliminati: true });
    n += righe.filter((r) => r.sync === 'errore').length;
  }
  return n;
}

export async function leggiMeta(chiave, default_ = null) {
  const m = await apriDb();
  const r = await m.prendi('meta', chiave);
  return r ? r.valore : default_;
}

export async function scriviMeta(chiave, valore) {
  const m = await apriDb();
  return m.scrivi('meta', { chiave, valore });
}

export async function esportaTutto() {
  const out = {};
  for (const t of TABELLE) out[t] = await tutti(t, { includiEliminati: true });
  return out;
}

export async function svuotaTutto() {
  const m = await apriDb();
  for (const t of TABELLE.concat(['meta'])) {
    try { await m.svuota(t); } catch { /* prossima volta */ }
  }
  try { archivio.removeItem('palestra-ultimo-pull'); } catch { /* pazienza */ }
}

/** La seduta attiva: massimo una, garantito dal database sul lato online. */
/**
 * La seduta aperta di UNA persona.
 *
 * Se è nota la scheda, cerchiamo tutte le sue versioni: una seduta aperta
 * prima di un aggiornamento deve rimanere riprendibile. Il suo scheda_id
 * esplicito è prioritario; per le righe storiche senza scheda_id usiamo solo
 * versioni che appartengono alla scheda. Il filtro versioneId resta compatibile
 * per i chiamanti che non specificano la scheda.
 *
 * Se ci sono più sedute aperte (può succedere con due tocchi veloci), restituisce
 * la PIÙ RECENTE e non una a caso: altrimenti l'app ti mostrava un allenamento
 * vecchio mentre quello che hai davanti è un altro.
 */
export async function sedutaInCorso(versioneId = null, schedaId = null) {
  if (!schedaId && !versioneId) return null;
  const righe = await perIndice('sedute', 'stato', 'in_corso');
  let mie;
  if (schedaId) {
    const versioni = new Set(righe.some((s) => !s.scheda_id)
      ? (await perIndice('versioni', 'scheda_id', schedaId)).map((v) => v.id)
      : []);
    mie = righe.filter((s) => s.scheda_id === schedaId ||
      (!s.scheda_id && versioni.has(s.versione_id)));
  } else {
    mie = righe.filter((s) => s.versione_id === versioneId);
  }
  if (!mie.length) return null;
  return mie
    .slice()
    .sort((a, b) => String(b.ora_inizio || '').localeCompare(String(a.ora_inizio || '')))[0];
}
