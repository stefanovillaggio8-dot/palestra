import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as db from '../src/db.js';
import { secondiDiAllenamento, chiudiSeduta } from '../src/sedute.js';
import { formattaDurata, formattaCronometro, formattaNumero } from '../src/numeri.js';

const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
const read=(a,b)=>{const x=app.indexOf(a),y=app.indexOf(b,x+a.length);assert.ok(x>=0&&y>x);return app.slice(x,y);};
const close=read('async function finisceAllenamento(', '/**\n * Il nome leggibile di un esercizio');
const vista=read('async function vistaSeduta(', 'function riassuntoTesto(');
const tStart=vista.indexOf('  const aggiorna = () => {');
const tEnd=vista.indexOf('  // Quante serie hai spuntato',tStart);
assert.ok(tStart>=0&&tEnd>tStart);
const tick=vista.slice(tStart,tEnd);
const now='2026-10-04T12:00:00.900Z';
class Ora extends Date { constructor(...args){super(...(args.length?args:[now]));} static now(){return new Date(now).getTime();} }
const row=(start)=>({id:'s',scheda_id:'test',versione_id:'v',stato:'in_corso',ora_inizio:start,ora_fine:null,note:'nota fittizia'});
beforeEach(async()=>db.svuotaTutto());
const tree=(start)=> {
  const elements={'cronometro':{},'totale-sedute':{}};
  const ctx=vm.createContext({s:row(start),Date:Ora,document:{visibilityState:'visible',getElementById:id=>elements[id]},formattaDurata,formattaCronometro,secondiDiAllenamento,inizioRecuperoSerie:null,scriviAvanzamento:()=>{}});
  vm.runInContext(tick+'\naggiorna()',ctx);
  return elements;
};
async function finish(start,{confirm=true,newStart,staleEnd=null}={}){
  const s={...row(start),ora_fine:staleEnd};
  await db.salva('sedute',s,{segna:false});
  const prompts=[],routes=[];
  const ctx=vm.createContext({Date:Ora,db,secondiDiAllenamento,formattaDurata,formattaNumero,formattaAura:formattaNumero,timerSeduta:null,clearInterval(){},
    async chiediConferma(title,text){prompts.push(text);if(newStart!==undefined){const stored=await db.prendi('sedute','s');await db.salva('sedute',{...stored,ora_inizio:newStart},{segna:false});}return confirm;},
    aspettaSalvataggi:async()=>{},mappaRank:()=>({}),V:{esercizi:[],sedute:[]},serieMie:()=>[],seduteMie:()=>[],
    ricaricaTutto:async()=>{},assegnaRicompense:async()=>[],aggiornaSfideAutomatiche:async()=>{},
    registraVoceCronologia:async()=>{},annunciaFineSeduta(){},suona(){},vai:r=>routes.push(r),
    proponiAggiornamentoScheda:async()=>{},riassuntoFinaleAllenamento:()=>({}),profiloAttivo:()=>({}),mostraFinaleCinematico(){},
    console:{warn(){throw Error('unexpected optional error in close fixture');}}
  });
  await vm.runInContext(close+'\nfinisceAllenamento',ctx)(s);
  return {saved:await db.prendi('sedute','s'),prompts,routes};
}
for(const [title,start] of [['null',null],['invalid','non-data'],['future','2026-10-04T12:03:00.000Z']]){
  test('live timer uses zero for '+title+' start instead of an invented duration',()=>{
    const x=tree(start);
    assert.equal(x.cronometro.textContent,'00:00');
    assert.match(x['totale-sedute'].textContent,/^Durata totale: 0s ·/);
  });
  test('actual Finish confirms and persists zero for '+title+' start',async()=>{
    const x=await finish(start);
    assert.match(x.prompts[0],/^Durata totale: 0s\./);
    assert.equal(x.saved.durata_secondi,0);
    assert.equal(x.saved.stato,'completata');
    assert.equal(x.saved.ora_fine,now);
    assert.equal(x.saved.note,'nota fittizia');
    assert.deepEqual(x.routes,['/storico/s']);
  });
}
test('normal live finish floors whole seconds, matches clock, preserves the saved note',async()=>{
  const start='2026-10-04T11:57:00.000Z';
  const clock=tree(start);
  assert.equal(clock.cronometro.textContent,'03:00');
  const x=await finish(start);
  assert.match(x.prompts[0],/^Durata totale: 3m 00s\./);
  assert.equal(x.saved.durata_secondi,180);
  assert.equal(x.saved.note,'nota fittizia');
});
test('Finish calculates from fresh database start not stale rendering',async()=>{
  const x=await finish(null,{newStart:'2026-10-04T11:59:00.000Z'});
  assert.equal(x.saved.durata_secondi,60);
});
test('Finish uses current close clock even if an active imported row has stale end',async()=>{
  const x=await finish('2026-10-04T11:59:00.000Z',{staleEnd:'2026-10-04T11:59:15.000Z'});
  assert.equal(x.saved.durata_secondi,60);
  assert.equal(x.saved.ora_fine,now);
});
test('cancel Finish keeps active state and saved note',async()=>{
  const x=await finish('2026-10-04T11:59:00Z',{confirm:false});
  assert.equal(x.saved.stato,'in_corso');
  assert.equal(x.saved.ora_fine,null);
  assert.equal(x.saved.note,'nota fittizia');
  assert.deepEqual(x.routes,[]);
});
test('domain elapsed helper rejects invalid start and end, preserves nearest-second calculation',()=>{
  const t=new Date(now);
  assert.equal(secondiDiAllenamento(row('invalid'),t),0);
  assert.equal(secondiDiAllenamento({...row('2026-10-04T11:59:00.000Z'),ora_fine:'invalid'},t),0);
  assert.equal(secondiDiAllenamento(row('2026-10-04T11:59:00.000Z'),t),61);
});
test('domain close saves finite zero duration for invalid imported start',async()=>{
  await db.salva('sedute',row('invalid'),{segna:false});
  const closed=await chiudiSeduta('s',new Date(now));
  assert.equal(closed.durata_secondi,0);assert.equal(closed.stato,'completata');
  const loaded=await db.prendi('sedute','s');assert.equal(loaded.durata_secondi,0);
});
