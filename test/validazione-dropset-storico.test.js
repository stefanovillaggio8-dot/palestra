import { test } from 'node:test';
import assert from 'node:assert/strict';
import { valutaCampiSerieInsoliti } from '../src/validazione-serie.js';

const g=(peso,ripetizioni)=>({peso,ripetizioni});
const d=(...giri_extra)=>({dropset:true,giri_extra});
const warn=(c,h,complete=true)=>valutaCampiSerieInsoliti(c,{},h,{alCompletamento:complete}).some(x=>x.tipo==='da_confermare');
const cases=[
  ['peso sproporzionato',d(g(220,8)),[d(g(20,8)),d(g(25,8))],true],
  ['ripetizioni sproporzionate',d(g(20,60)),[d(g(20,8)),d(g(20,10))],true],
  ['incremento normale',d(g(30,8)),[d(g(24,8))],false],
  ['storico dropset disattivato',d(g(100,8)),[{...d(g(20,8)),dropset:false}],false],
  ['giro diverso',d(g(null,null),g(100,8)),[d(g(20,8))],false],
  ['storico legacy senza flag',d(g(100,8)),[{giri_extra:[g(20,8)]}],false],
  ['prima serie con valore estremo',d(g(420,8)),[],true],
  ['bozze senza nuovi avvisi',d(g(100,8)),[d(g(20,8))],false,false],
  ['dropset corrente disattivato',{...d(g(100,8)),dropset:false},[d(g(20,8))],false],
  ['dropset corrente legacy senza flag',{giri_extra:[g(100,8)]},[d(g(20,8))],false],
];
for(const [name,c,h,expected,complete] of cases) test(name,()=>assert.equal(warn(c,h,complete),expected));
