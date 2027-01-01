import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as db from '../src/db.js';
import { secondiDiAllenamento, chiudiSeduta } from '../src/sedute.js';
import { formattaDurata, formattaNumero } from '../src/numeri.js';

const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
const read=(a,b)=>{const x=app.indexOf(a),y=app.indexOf(b,x+a.length);assert.ok(x>=0&&y>x);return app.slice(x,y);};
const note=read('async function aggiornaNotaSeduta(', 'function ultimaSedutaConEsercizio(');
const close=read('async function finisceAllenamento(', '/**\n * Il nome leggibile di un esercizio');
const now='2026-10-04T12:05:00.900Z';
class Ora extends Date { constructor(...args){super(...(args.length?args:[now]));} static now(){return new Date(now).getTime();} }
const active = {
  id:'s',scheda_id:'test',versione_id:'v',giorno_id:'g',stato:'in_corso',
  ora_inizio:'2026-10-04T12:00:00.000Z',ora_fine:null,durata_secondi:null,
  note:'prima',eliminata:false,rev:4,base_rev:4,sync:'pulito',
};
const closed={...active,stato:'completata',ora_fine:'2026-10-04T12:04:00.000Z',durata_secondi:240,rev:7,base_rev:7,note:'salvata'};
beforeEach(async()=>db.svuotaTutto());
const seed = r=>db.salva('sedute',r,{segna:false});
function editor(s={...active},dbApi=db) {
  const V={sedute:[s]};
  const f=vm.runInContext(note+'\naggiornaNotaSeduta',vm.createContext({V,db:dbApi}));
  return {s,edit:text=>f('s',text)};
}
function closer({s={...active},dbApi=db}={}) {
  let rewards=0;const alerts=[],routes=[];
  const ctx=vm.createContext({Date:Ora,db:dbApi,secondiDiAllenamento,formattaDurata,formattaNumero,formattaAura:formattaNumero,timerSeduta:null,clearInterval(){},
    chiediConferma:async()=>true,aspettaSalvataggi:async()=>{},mappaRank:()=>({}),V:{esercizi:[],sedute:[]},
    serieMie:()=>[],seduteMie:()=>[],ricaricaTutto:async()=>{},assegnaRicompense:async()=>{rewards++;return [];},aggiornaSfideAutomatiche:async()=>{},
    registraVoceCronologia:async()=>{},annunciaFineSeduta(){},suona(){},vai:r=>routes.push(r),avviso:(...x)=>alerts.push(x),
    proponiAggiornamentoScheda:async()=>{},riassuntoFinaleAllenamento:()=>({}),profiloAttivo:()=>({}),mostraFinaleCinematico(){},
    console:{warn(){throw Error('unexpected optional error in close fixture');}}
  });
  const f=vm.runInContext(close+'\nfinisceAllenamento',ctx);
  return {finish:()=>f(s),get rewards(){return rewards;},alerts,routes};
}
test('late note on stale rendered active workout never reopens completed DB row',async()=>{
  await seed({...closed,ultimo_errore:'errore vecchio',tentativi:3});
  const e=editor();await e.edit('nuova');
  const r=await db.prendi('sedute','s');
  assert.equal(r.stato,'completata');
  assert.equal(r.ora_fine,closed.ora_fine);assert.equal(r.durata_secondi,240);
  assert.equal(r.note,'nuova');assert.equal(e.s.note,'nuova');
  assert.equal(r.rev,8);assert.equal(r.base_rev,7);assert.equal(r.sync,'da_salvare');
  assert.equal(r.ultimo_errore,null);assert.equal(r.tentativi,0);
});
test('late note cannot restore a session deleted while editor was open',async()=>{
  await seed({...closed,eliminata:true});
  const before=await db.prendi('sedute','s');
  const e=editor();await e.edit('nota in ritardo');
  assert.deepEqual(await db.prendi('sedute','s'),before);assert.equal(e.s.note,'prima');
});
test('late note cannot create a session missing from persistent storage',async()=>{
  const e=editor();await e.edit('nota in ritardo');
  assert.equal(await db.prendi('sedute','s'),null);assert.equal(e.s.note,'prima');
});
test('normal note updates only note and advances synchronization revision',async()=>{
  await seed(active);
  const e=editor();await e.edit('nuova');
  const r=await db.prendi('sedute','s');
  assert.equal(r.note,'nuova');assert.equal(e.s.note,'nuova');assert.equal(r.stato,'in_corso');
  assert.equal(r.rev,5);assert.equal(r.base_rev,4);assert.equal(r.sync,'da_salvare');
});
test('a note entered just before the close mutation persists in completed session',async()=>{
  await seed(active);const e=editor();
  const api={...db,
    salva:async(t,r,...o)=>{if(t==='sedute'&&r.stato==='completata')await e.edit('ultima nota');return db.salva(t,r,...o);},
    modificaSeduta:async(...a)=>{await e.edit('ultima nota');return db.modificaSeduta(...a);}
  };
  const c=closer({dbApi:api});await c.finish();
  const saved=await db.prendi('sedute','s');
  assert.equal(saved.stato,'completata');assert.equal(saved.note,'ultima nota');
  assert.equal(saved.durata_secondi,300);assert.equal(saved.ora_fine,now);assert.equal(saved.rev,6);
  assert.equal(c.rewards,1);
});
test('closing a workout already completed by the time confirmation returns has no duplicate effects',async()=>{
  await seed(closed);const before=await db.prendi('sedute','s');
  const c=closer();await c.finish();
  assert.deepEqual(await db.prendi('sedute','s'),before);assert.equal(c.rewards,0);
});
test('closed after deletion during confirmation does not restore session or add rewards',async()=>{
  await seed({...active,eliminata:true});
  const before=await db.prendi('sedute','s');
  const c=closer();await c.finish();
  assert.deepEqual(await db.prendi('sedute','s'),before);assert.equal(c.rewards,0);
});
test('closing a physically missing session does not recreate it',async()=>{
  const c=closer();await c.finish();
  assert.equal(await db.prendi('sedute','s'),null);assert.equal(c.rewards,0);
});
test('parallel finish calls grant only one completion and preserve first finish',async()=>{
  await seed(active);
  const c=closer();await Promise.all([c.finish(),c.finish()]);
  const r=await db.prendi('sedute','s');
  assert.equal(r.rev,5);assert.equal(r.stato,'completata');assert.equal(c.rewards,1);
});
test('direct domain close does not rewrite a previously completed timestamp',async()=>{
  await seed(closed);
  const prior=await db.prendi('sedute','s');
  await chiudiSeduta('s',new Date(now));
  assert.deepEqual(await db.prendi('sedute','s'),prior);
});

test('invalid end date rejects before domain close mutates a session',async()=>{
  await seed(active);
  const prior=await db.prendi('sedute','s');
  await assert.rejects(chiudiSeduta('s',new Date('invalid')),RangeError);
  assert.deepEqual(await db.prendi('sedute','s'),prior);
});
