import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as db from '../src/db.js';
import { cambiaSerie } from '../src/sedute.js';
import { cambiaSerie as cambiaSerieAltraVista } from '../src/sedute.js?altra-vista';
const serie = {id:'serie-fittizia',seduta_id:'seduta-fittizia',esercizio_id:'esercizio-fittizio',peso:25,ripetizioni:8,stato:'da_fare',rev:4,base_rev:4,sync:'pulito',eliminata:false};
beforeEach(async()=>db.svuotaTutto());
const seed = (r=serie)=>db.salva('serie',r,{segna:false});
test('due code indipendenti conservano carico e spunta senza perdere revisioni',async()=>{
  await seed();
  await Promise.all([cambiaSerie(serie.id,{peso:30}),cambiaSerieAltraVista(serie.id,{stato:'fatta'})]);
  const r=await db.prendi('serie',serie.id);
  assert.equal(r.peso,30);assert.equal(r.stato,'fatta');assert.equal(r.rev,6);assert.equal(r.base_rev,4);assert.equal(r.sync,'da_salvare');
});
test('la cronologia di ogni modifica indipendente riceve la riga precedente effettiva', async()=>{
  await seed();
  const eventi=[];const opzioni={onSalvata:(prima,dopo)=>eventi.push([prima.rev,dopo.rev])};
  await Promise.all([cambiaSerie(serie.id,{peso:32},opzioni),cambiaSerieAltraVista(serie.id,{ripetizioni:9},opzioni)]);
  assert.deepEqual(eventi.sort((a,b)=>a[0]-b[0]),[[4,5],[5,6]]);
});
test('la modifica rifiuta una serie eliminata e non chiama la cronologia',async()=>{
  await seed({...serie,eliminata:true});const prima=await db.prendi('serie',serie.id);let n=0;
  await assert.rejects(cambiaSerie(serie.id,{peso:50},{onSalvata:()=>n++}),e=>e.codice==='serie_inesistente');
  assert.equal(n,0);assert.deepEqual(await db.prendi('serie',serie.id),prima);
});
test('una serie mancante non viene ricreata',async()=>{
  await assert.rejects(cambiaSerie(serie.id,{peso:50}),e=>e.codice==='serie_inesistente');
  assert.equal(await db.prendi('serie',serie.id),null);
});
test('una modifica locale conserva la base server e azzera errori precedenti',async()=>{
  await seed({...serie,sync:'errore',ultimo_errore:'errore fittizio',tentativi:3});
  const r=await cambiaSerie(serie.id,{peso:28}); assert.equal(r.rev,5);assert.equal(r.base_rev,4);assert.equal(r.sync,'da_salvare');assert.equal(r.ultimo_errore,null);assert.equal(r.tentativi,0);
});
