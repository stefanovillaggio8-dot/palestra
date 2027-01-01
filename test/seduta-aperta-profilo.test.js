import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as db from '../src/db.js';
import { apriSeduta } from '../src/sedute.js';

// Node has neither IndexedDB nor localStorage; the production memory engine
// therefore uses a fresh in-memory Map, containing only synthetic records.
const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const read = (a,b) => {
  const x = app.indexOf(a), y = app.indexOf(b,x+a.length);
  assert.ok(x>=0 && y>x);
  return app.slice(x,y);
};
const home = read('function vistaHome(', 'function ultimaSedutaDelGiorno(');
const start = read('async function iniziaAllenamento(', '/* ===================== il nome del muscolo');
const day = {id:'test-day',nome:'Giorno fittizio',esercizi:[]};
const current = {id:'a-current',scheda_id:'A',numero:2,snapshot:{giorni:[]}};
const old = {id:'a-old',scheda_id:'A',numero:1,snapshot:{giorni:[]}};
const foreign = {id:'b-current',scheda_id:'B',numero:3,snapshot:{giorni:[]}};
const row = (id, versione_id, scheda_id, more={}) => ({
  id, versione_id, scheda_id, stato:'in_corso', ora_inizio:'2026-01-02T10:00:00Z',
  data:'2026-01-02',nome_giorno:'Test',...more,
});
beforeEach(async()=>{
  await db.svuotaTutto();
  for (const v of [current,old,foreign]) await db.salva('versioni',v,{segna:false});
});
async function save(s) { await db.salva('sedute',s,{segna:false}); }
async function ui(source, {accept=true, owner='A', switchAfterQuery=false, switchAfterConfirm=false}={}) {
  let activeOwner=owner;
  const routes=[], notices=[], buttons=[], elements=new Map();
  function el(tag, attrs={}, kids=[]) {
    const n={tag,attrs,children:kids.filter(Boolean),appendChild(x){this.children.push(x);return x;}};
    if(attrs.id)elements.set(attrs.id,n);
    return n;
  }
  const ctx=vm.createContext({
    db:{...db,sedutaInCorso:async(...args)=>{
      const found=await db.sedutaInCorso(...args);
      if(switchAfterQuery)activeOwner='B';
      return found;
    }}, apriSeduta, versioneCorrente:()=>current, schedaAttivaId:()=>activeOwner,
    chiediConferma:async(...a)=>{notices.push(a);if(switchAfterConfirm)activeOwner='B';return accept;},
    vai:r=>routes.push(r), ricaricaTutto:async()=>{},
    el, bottone:(label,opts)=>{buttons.push({label,opts});return el('button',{testo:label});},
    document:{getElementById:id=>elements.get(id)},
    indiceProssimoGiorno:()=>-1, seduteDellaPersona:()=>[], versioniDellaPersona:()=>[current,old],
    profiloAttivo:()=>({}), scheda:()=>({nome:'Test A'}), V:{serie:[]},
    dataLeggibile:x=>x, oraLocale:x=>x, eFatta:()=>false, svuota:n=>{n.children=[];return n;},
  });
  const result=vm.runInContext(source+(source===home?'\nvistaHome':'\niniziaAllenamento'),ctx);
  await result(source===home?el('main'):day);
  await new Promise(resolve=>setImmediate(resolve));
  return {routes,notices,buttons,setOwner:v=>{activeOwner=v;}};
}
const startModule = () => apriSeduta({scheda_id:'A',versione:current,giorno:day,oraInizio:new Date('2026-01-03T10:00:00Z')});
test('Home offers Resume for an open workout of the previous version', async()=>{
  await save(row('pinned','a-old','A'));
  await save(row('other','b-current','B',{ora_inizio:'2026-01-02T12:00:00Z'}));
  const rendered=await ui(home);
  const resume=rendered.buttons.find(x=>x.label==='Riprendi');
  assert.ok(resume,'old workout should not disappear from Home');
  resume.opts.onClick();
  assert.deepEqual(rendered.routes,['/seduta/pinned']);
});
test('start button resumes prior own workout rather than creating duplicate', async()=>{
  await save(row('pinned','a-old','A'));
  const r=await ui(start);
  assert.equal(r.notices.length,1);
  assert.deepEqual(r.routes,['/seduta/pinned']);
  assert.deepEqual((await db.tutti('sedute')).map(s=>s.id),['pinned']);
});
test('cancel leaves the prior own workout unchanged', async()=>{
  await save(row('pinned','a-old','A'));
  const r=await ui(start,{accept:false});
  assert.equal(r.notices.length,1);
  assert.deepEqual(r.routes,[]);
  assert.deepEqual((await db.tutti('sedute')).map(s=>s.id),['pinned']);
});
test('domain start guard blocks prior own active version even without UI', async()=>{
  await save(row('pinned','a-old','A'));
  await assert.rejects(startModule(),e=>e.codice==='seduta_aperta');
  assert.deepEqual((await db.tutti('sedute')).map(s=>s.id),['pinned']);
});
test('legacy workout belongs only to a known prior version of this scheme', async()=>{
  await save(row('legacy','a-old',undefined));
  await save(row('unknown','missing',undefined,{ora_inizio:'2026-01-02T12:00:00Z'}));
  const r=await ui(start);
  assert.deepEqual(r.routes,['/seduta/legacy']);
  assert.equal((await db.tutti('sedute')).length,2);
});
test('explicit scheme still resumes even if the pinned old version is missing', async()=>{
  await save(row('missing-version','removed','A'));
  const r=await ui(start);
  assert.deepEqual(r.routes,['/seduta/missing-version']);
  assert.equal((await db.tutti('sedute')).length,1);
});
test('foreign explicit owner wins over a conflicting current version ID', async()=>{
  await save(row('foreign','a-current','B'));
  const r=await ui(start);
  assert.equal(r.notices.length,0);
  assert.equal((await db.tutti('sedute')).length,2);
  assert.ok(!r.routes.includes('/seduta/foreign'));
});
test('other profile and unknown legacy do not block opening a workout', async()=>{
  await save(row('foreign','b-current','B'));
  await save(row('foreign-legacy','b-current',undefined));
  await save(row('unknown','missing',undefined));
  const created=await startModule();
  assert.equal(created.scheda_id,'A');
  assert.equal(created.versione_id,'a-current');
  assert.equal((await db.tutti('sedute')).length,4);
});
test('most recent own active workout is chosen, not most recent foreign', async()=>{
  await save(row('old','a-current','A'));
  await save(row('newest-own','a-old','A',{ora_inizio:'2026-01-02T11:00:00Z'}));
  await save(row('newer-foreign','b-current','B',{ora_inizio:'2026-01-02T12:00:00Z'}));
  await save(row('deleted','a-old','A',{ora_inizio:'2026-01-02T13:00:00Z',eliminata:true}));
  const r=await ui(start);
  assert.deepEqual(r.routes,['/seduta/newest-own']);
});
test('parallel taps create one new workout and leave race guard recoverable', async()=>{
  const results=await Promise.allSettled([startModule(),startModule()]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(results.filter(x=>x.status==='rejected'&&x.reason.codice==='seduta_aperta').length,1);
  const [created]=await db.tutti('sedute');
  await db.salva('sedute',{...created,stato:'completata'},{segna:false});
  assert.equal((await startModule()).stato,'in_corso');
  assert.equal((await db.tutti('sedute')).length,2);
});

test('absent scheme and version cannot return a globally open workout', async()=>{
  await save(row('foreign','b-current','B'));
  assert.equal(await db.sedutaInCorso(null),null);
});
test('Home and start without an active scheme do not expose or create workouts', async()=>{
  await save(row('current','a-current','A'));
  assert.equal((await ui(home,{owner:null})).buttons.some(x=>x.label==='Riprendi'),false);
  const started=await ui(start,{owner:null});
  assert.deepEqual(started.routes,[]);assert.equal(started.notices.length,0);
  assert.deepEqual((await db.tutti('sedute')).map(s=>s.id),['current']);
});
test('domain start without an active scheme rejects before writing', async()=>{
  await assert.rejects(apriSeduta({scheda_id:null,versione:current,giorno:day}),/scheda/i);
  assert.equal((await db.tutti('sedute')).length,0);
});
test('late Home result after a profile switch does not expose a stale Resume button', async()=>{
  await save(row('current','a-current','A'));
  const r=await ui(home,{switchAfterQuery:true});
  assert.equal(r.buttons.some(x=>x.label==='Riprendi'),false);
});
test('start after a profile switch during lookup does not open a workout', async()=>{
  const r=await ui(start,{switchAfterQuery:true});
  assert.deepEqual(r.routes,[]);assert.equal((await db.tutti('sedute')).length,0);
});
test('switch during Resume confirmation cannot navigate to previous owner workout',async()=>{
  await save(row('current','a-current','A'));
  const r=await ui(start,{switchAfterConfirm:true});
  assert.equal(r.notices.length,1);assert.deepEqual(r.routes,[]);
});
test('stale Home Resume button does not navigate after a profile switch',async()=>{
  await save(row('current','a-current','A'));
  const r=await ui(home);
  const resume=r.buttons.find(x=>x.label==='Riprendi');assert.ok(resume);
  r.setOwner('B');resume.opts.onClick();assert.deepEqual(r.routes,[]);
});
