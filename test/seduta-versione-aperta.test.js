import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { secondiDiAllenamento } from '../src/sedute.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const start = src.indexOf('async function vistaSeduta(');
const end = src.indexOf('\nfunction riassuntoTesto(', start);
assert.ok(start >= 0 && end > start);
const vistaSource = src.slice(start, end);
const versionStart = src.indexOf('function versioniDellaPersona()');
const versionEnd = src.indexOf('\n}',versionStart)+2;
assert.ok(versionStart >= 0 && versionEnd > versionStart);
const versionSource = src.slice(versionStart, versionEnd);

const day = (...ids) => ({id:'day', esercizi:ids.map(esercizio_id => ({esercizio_id}))});
const version = (id, ...giorni) => ({id, scheda_id:'plan', snapshot:{giorni}});
const row = (id, exercise, more={}) => ({id, seduta_id:'session', esercizio_id:exercise, ordine:1, stato:'da_fare', ...more});

async function render({current, pinned, rows, includePinned=true}) {
  const elements = new Map(), renderedRows = [], headings = [], messages = [];
  let writes = 0, addSeriesButtons = 0;
  function el(tag, attrs={}, children=[]) {
    const node = {
      tag, attrs, children:[], hidden:false, textContent:attrs.testo || '',
      classList:{add(){},remove(){},toggle(){}},
      appendChild(child) { if(child != null) this.children.push(child); return child; },
      append(...nodes) { nodes.forEach(n=>this.appendChild(n)); },
      setAttribute(){},
      get lastChild(){return this.children.at(-1);},
    };
    if(attrs.id) elements.set(attrs.id,node);
    if(tag==='h2') headings.push(attrs.testo);
    if(tag==='p' && attrs.testo) messages.push(attrs.testo);
    node.append(...children);
    return node;
  }
  const session={id:'session', scheda_id:'plan', versione_id:'v-old', giorno_id:'day', stato:'in_corso', ora_inizio:'2027-01-01T10:00:00Z'};
  const versions=[current,...(includePinned && pinned ? [pinned]:[])];
  const ctx=vm.createContext({
    V:{sedute:[session], serie:rows, versi:versions, note:[]},
    timerSeduta:null, inizioRecuperoSerie:null,
    document:{visibilityState:'visible',getElementById:id=>elements.get(id)||null},
    localStorage:{getItem:()=>null}, clearInterval(){}, setInterval:()=>1,
    db:{tutti:async()=>rows, salva:async()=>{writes++;throw new Error('unexpected write');}},
    el, bottone:label=>{if(label==='+ Aggiungi serie') addSeriesButtons++; return el('button',{testo:label});}, campoTesto:()=>el('textarea'),
    oraLocale:()=>'', formattaCronometro:()=>'', formattaDurata:()=>'', secondiDiAllenamento, eFatta:r=>r.stato==='fatta',
    svuota:n=>{n.children.length=0;}, ghostAttivoPerAccount:()=>false, conRitardo:f=>f,
    versioneCorrente:()=>current, schedaAttivaId:()=> 'plan',
    esercizioPerId:id=>({id,nome:id,convenzione:'macchina'}), ultimaSedutaConEsercizio:()=>null,
    confrontaEsercizio:()=>({disponibile:true,righe:[]}), miniaturaEsercizio:()=>null, nomeConMuscolo:e=>e.nome,
    ETICHETTE_CONVENZIONE:{macchina:'kg'}, regolazioniMie:()=>null,
    rigaSerie:r=>{renderedRows.push(r.id);return el('div');},
  });
  const zona=el('main');
  const before=JSON.stringify(rows);
  await vm.runInContext(versionSource+'\n'+vistaSource+'\nvistaSeduta',ctx)(zona,session.id);
  assert.equal(writes,0,'opening a workout must not write');
  assert.equal(JSON.stringify(rows),before,'rendering must not mutate series');
  return {headings,renderedRows,messages,addSeriesButtons};
}

test('the open workout keeps its original exercises if active plan changes',async()=>{
  const r=await render({current:version('v-new',day('new')),pinned:version('v-old',day('old2','old1')),rows:[row('a','old1'),row('b','old2')]});
  assert.deepEqual(r.headings,['old2','old1']);
  assert.deepEqual(r.renderedRows,['b','a']);
});
test('removing the day from a new version cannot hide the open workout',async()=>{
  const r=await render({current:version('v-new',{id:'different',esercizi:[]}),pinned:version('v-old',day('old')),rows:[row('a','old')]});
  assert.deepEqual(r.headings,['old']);
  assert.deepEqual(r.renderedRows,['a']);
});
test('when the original version is unavailable, existing rows remain accessible without adding current plan exercises',async()=>{
  const r=await render({current:version('v-new',day('new')),includePinned:false,rows:[row('b','old',{ordine:2}),row('a','old'),row('gone','deleted',{eliminata:true}),row('foreign','outside',{seduta_id:'different'})]});
  assert.deepEqual(r.headings,['old']);
  assert.deepEqual(r.renderedRows,['a','b']);
});
test('planned exercise with no rows retains its add-series control',async()=>{
  const r=await render({current:version('v-new',day('new')),pinned:version('v-old',day('old','empty')),rows:[row('a','old')]});
  assert.deepEqual(r.headings,['old','empty']);
  assert.deepEqual(r.renderedRows,['a']);
  assert.equal(r.addSeriesButtons,2);
});
test('a same-version workout continues rendering normally',async()=>{
  const pinned=version('v-old',day('old'));
  const r=await render({current:pinned,pinned,rows:[row('a','old')]});
  assert.deepEqual(r.headings,['old']);
  assert.deepEqual(r.renderedRows,['a']);
});
test('if both original plan and rows are missing the view does not invent an exercise',async()=>{
  const r=await render({current:version('v-new',day('new')),includePinned:false,rows:[]});
  assert.deepEqual(r.headings,[]);
  assert.deepEqual(r.renderedRows,[]);
  assert.ok(r.messages.includes('Non trovo il giorno di questa seduta.'));
});
test('a pinned version lacking the day uses the saved rows, not a newer plan',async()=>{
  const r=await render({current:version('v-new',day('new')),pinned:version('v-old',{id:'other',esercizi:[]}),rows:[row('a','old')]});
  assert.deepEqual(r.headings,['old']);
  assert.deepEqual(r.renderedRows,['a']);
  assert.ok(r.messages.includes('Versione originale non disponibile: mostro solo gli esercizi con serie salvate.'));
});

test('a same-ID version belonging to another plan cannot provide a workout template',async()=>{
  const unrelated={...version('v-old',day('foreign')),scheda_id:'foreign-plan'};
  const r=await render({current:version('v-new',day('new')),pinned:unrelated,rows:[row('a','old')]});
  assert.deepEqual(r.headings,['old']);
  assert.deepEqual(r.renderedRows,['a']);
});
