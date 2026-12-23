// test-identita-telefono.mjs
// Prove di "un giocatore, un telefono" (js/identita-telefono.js): il rientro in partita resta comodo per
// chi chiude la pagina per sbaglio, ma nessuno puo' entrare come un altro giocatore che sta giocando.
// Si lancia con:
//   node test-identita-telefono.mjs

import assert from 'node:assert/strict';
import {
  CHIAVE_MEMORIA, MASSIMO_PARTITE_RICORDATE, DURATA_RICORDO_MS,
  codiceCasuale, leggiMemoria, identitaDispositivo, ricordaGiocatore, giocatoriRicordati, dimenticaGiocatore,
  puoEntrareCome, sceltaRientro, valutaPerGiocatore, sonoAncoraIo, cambiDaAnnunciare
} from './js/identita-telefono.js';

let provati = 0;
const falliti = [];
function prova(nome, fn) {
  provati++;
  try { fn(); } catch (e) { falliti.push({ nome, e }); console.log(`  FAIL  ${nome}\n        ${e.message}`); }
}

// Un localStorage finto (uno per "telefono").
function nuovoArchivio() {
  const dati = new Map();
  return { getItem: k => (dati.has(k) ? dati.get(k) : null), setItem: (k, v) => dati.set(k, String(v)), dati };
}

const giocatori = [
  { id: 0, nome: 'Mario', colore: 'rosso' },
  { id: 1, nome: 'Monello', colore: 'blu' },
  { id: 2, nome: 'Sara', colore: 'verde' }
];

// ---------- memoria del telefono ----------

prova('la chiave della memoria e\' quella della beta', () => {
  assert.equal(CHIAVE_MEMORIA, 'corsa-cristiana-beta-telefono');
});

prova('codici a caso: lunghezza giusta, solo lettere e cifre, diversi tra loro', () => {
  const a = codiceCasuale();
  assert.match(a, /^[a-z0-9]{16}$/);
  assert.notEqual(a, codiceCasuale());
  assert.match(codiceCasuale(24), /^[a-z0-9]{24}$/);
});

prova('il telefono ha sempre lo stesso codice finche\' il browser non viene ripulito', () => {
  const archivio = nuovoArchivio();
  const primo = identitaDispositivo(archivio);
  assert.equal(identitaDispositivo(archivio), primo);
  assert.notEqual(identitaDispositivo(nuovoArchivio()), primo);
});

prova('ricorda chi si e\' iscritto da qui, poi aggiunge l\'id senza perdere "registrato"', () => {
  const archivio = nuovoArchivio();
  const disp = identitaDispositivo(archivio);
  ricordaGiocatore(archivio, 'ABCD', { nome: 'Mario', registrato: true }, 1000);
  assert.deepEqual(giocatoriRicordati(archivio, 'ABCD'), [{ nome: 'Mario', registrato: true }]);
  ricordaGiocatore(archivio, 'ABCD', { nome: 'Mario', id: 0 }, 2000);
  assert.deepEqual(giocatoriRicordati(archivio, 'ABCD'), [{ nome: 'Mario', id: '0', registrato: true }]);
  assert.equal(identitaDispositivo(archivio), disp, 'il codice del telefono non cambia');
  assert.deepEqual(giocatoriRicordati(archivio, 'ZZZZ'), []);
});

prova('un giocatore preso dalla lista si ricorda, ma non come "registrato"', () => {
  const archivio = nuovoArchivio();
  ricordaGiocatore(archivio, 'ABCD', { nome: 'Sara', id: 2 });
  assert.deepEqual(giocatoriRicordati(archivio, 'ABCD'), [{ nome: 'Sara', id: '2' }]);
});

prova('dopo "Abbandona partita" il telefono dimentica quel giocatore', () => {
  const archivio = nuovoArchivio();
  ricordaGiocatore(archivio, 'ABCD', { nome: 'Mario', id: 0, registrato: true });
  ricordaGiocatore(archivio, 'ABCD', { nome: 'Sara', id: 2, registrato: true });
  dimenticaGiocatore(archivio, 'ABCD', { nome: 'Mario', id: 0 });
  assert.deepEqual(giocatoriRicordati(archivio, 'ABCD').map(g => g.nome), ['Sara']);
  dimenticaGiocatore(archivio, 'ABCD', { nome: 'Sara', id: 2 });
  assert.deepEqual(giocatoriRicordati(archivio, 'ABCD'), []);
  assert.equal(leggiMemoria(archivio).partite.ABCD, undefined);
});

prova('tiene solo le partite recenti, al massimo ' + MASSIMO_PARTITE_RICORDATE, () => {
  const archivio = nuovoArchivio();
  const inizio = 10 * DURATA_RICORDO_MS;
  ricordaGiocatore(archivio, 'VECC', { nome: 'X' }, inizio - DURATA_RICORDO_MS - 1);
  for (let i = 0; i < MASSIMO_PARTITE_RICORDATE + 3; i++) ricordaGiocatore(archivio, 'P' + String(i).padStart(3, '0'), { nome: 'X' }, inizio + i);
  const codici = Object.keys(leggiMemoria(archivio).partite);
  assert.equal(codici.length, MASSIMO_PARTITE_RICORDATE);
  assert.ok(!codici.includes('VECC'), 'la partita di piu\' di 3 giorni fa e\' dimenticata');
  assert.ok(codici.includes('P012') && !codici.includes('P000'), 'restano le piu\' recenti');
});

prova('memoria rovinata o browser che non la permette: si va avanti senza', () => {
  const rovinata = nuovoArchivio();
  rovinata.setItem(CHIAVE_MEMORIA, '{non e\' json');
  assert.deepEqual(leggiMemoria(rovinata), { dispositivo: null, partite: {} });
  rovinata.setItem(CHIAVE_MEMORIA, JSON.stringify({ dispositivo: '<script>', partite: { A: { giocatori: [null, { nome: '' }, { nome: 'Ok', registrato: 'si' }] } } }));
  assert.deepEqual(leggiMemoria(rovinata), { dispositivo: null, partite: { A: { quando: 0, giocatori: [{ nome: 'Ok' }] } } });
  const bloccato = { getItem() { throw new Error('bloccato'); }, setItem() { throw new Error('bloccato'); } };
  assert.match(identitaDispositivo(bloccato), /^[a-z0-9]{16}$/);
  assert.doesNotThrow(() => ricordaGiocatore(bloccato, 'ABCD', { nome: 'Mario' }));
  assert.deepEqual(giocatoriRicordati(bloccato, 'ABCD'), []);
});

// ---------- chi puo' entrare come chi ----------

prova('il proprio telefono rientra sempre, anche se qualcuno sta giocando al posto suo', () => {
  const telefono = { proprietario: 'telMario', dispositivo: 'telAltro', sessione: 's2' };
  assert.deepEqual(puoEntrareCome({ dispositivo: 'telMario', telefono, presente: true }), { ok: true, diventaProprietario: false });
});

prova('IL MONELLO: non puo\' entrare come chi sta giocando da un altro telefono', () => {
  const telefono = { proprietario: 'telMario', dispositivo: 'telMario', sessione: 's1' };
  assert.deepEqual(puoEntrareCome({ dispositivo: 'telMonello', telefono, presente: true }), { ok: false, motivo: 'gia-collegato' });
  // neanche in navigazione privata (telefono "nuovo", nessuna memoria)
  assert.deepEqual(puoEntrareCome({ dispositivo: 'telPrivato', registratoQui: false, telefono, presente: true }), { ok: false, motivo: 'gia-collegato' });
});

prova('chi ha cambiato telefono rientra, se il vecchio non e\' piu\' collegato', () => {
  const telefono = { proprietario: 'telMario', dispositivo: 'telMario', sessione: 's1' };
  assert.deepEqual(puoEntrareCome({ dispositivo: 'telNuovo', telefono, presente: false }), { ok: true, diventaProprietario: false });
});

prova('il telefono dell\'iscrizione diventa "il suo telefono" se nessuno lo e\' ancora', () => {
  assert.deepEqual(puoEntrareCome({ dispositivo: 'telMario', registratoQui: true, telefono: undefined, presente: false }), { ok: true, diventaProprietario: true });
  // ...anche se nel frattempo un estraneo aveva preso quel giocatore (che non si era ancora collegato)
  const preso = { dispositivo: 'telEstraneo', sessione: 'sx' };
  assert.deepEqual(puoEntrareCome({ dispositivo: 'telMario', registratoQui: true, telefono: preso, presente: true }), { ok: true, diventaProprietario: true });
});

prova('lo stesso telefono che lo stava usando (scheda riaperta) rientra', () => {
  const telefono = { proprietario: 'telMario', dispositivo: 'telNuovo', sessione: 'vecchia' };
  assert.deepEqual(puoEntrareCome({ dispositivo: 'telNuovo', telefono, presente: true }), { ok: true, diventaProprietario: false });
});

prova('nessuno rientra come chi ha abbandonato', () => {
  assert.deepEqual(puoEntrareCome({ dispositivo: 'telMario', telefono: { proprietario: 'telMario' }, abbandonato: true }), { ok: false, motivo: 'abbandonato' });
});

prova('un estraneo non diventa mai "proprietario", neanche prendendo un giocatore libero', () => {
  assert.deepEqual(puoEntrareCome({ dispositivo: 'telEstraneo', registratoQui: false, telefono: undefined, presente: false }), { ok: true, diventaProprietario: false });
});

// ---------- cosa vede un telefono che rientra ----------

const telefoniPartita = {
  0: { proprietario: 'telMario', dispositivo: 'telMario', sessione: 'sM' },
  1: { proprietario: 'telMonello', dispositivo: 'telMonello', sessione: 'sN' },
  2: { proprietario: 'telSara', dispositivo: 'telSara', sessione: 'sS' }
};
const tuttiCollegati = { 0: true, 1: true, 2: true };

prova('IL MONELLO esce e rientra dal suo telefono: torna se stesso, nessuna lista', () => {
  const ricordati = [{ nome: 'Monello', id: '1', registrato: true }];
  const scelta = sceltaRientro({ giocatori, ricordati, telefoni: telefoniPartita, presenza: { 0: true, 1: false, 2: true }, dispositivo: 'telMonello' });
  assert.equal(scelta.automatico.nome, 'Monello');
  assert.deepEqual(scelta.voci.map(v => v.giocatore.nome), ['Monello'], 'non vede gli altri giocatori');
});

prova('telefono senza memoria (navigazione privata): chi e\' collegato non si puo\' scegliere', () => {
  const scelta = sceltaRientro({ giocatori, ricordati: [], telefoni: telefoniPartita, presenza: { 0: true, 1: false, 2: true }, dispositivo: 'telPrivato' });
  assert.equal(scelta.automatico, null);
  assert.deepEqual(scelta.voci.map(v => [v.giocatore.nome, v.disponibile, v.motivo]), [
    ['Mario', false, 'gia-collegato'],
    ['Monello', true, null],
    ['Sara', false, 'gia-collegato']
  ]);
});

prova('Firebase restituisce un elenco al posto di un oggetto: funziona uguale', () => {
  const scelta = sceltaRientro({
    giocatori, ricordati: [],
    telefoni: [telefoniPartita[0], telefoniPartita[1], null],
    presenza: [true, false],
    dispositivo: 'telPrivato'
  });
  assert.deepEqual(scelta.voci.map(v => v.disponibile), [false, true, true]);
});

prova('due persone sullo stesso telefono: la lista mostra solo loro due', () => {
  const ricordati = [{ nome: 'Mario', id: '0', registrato: true }, { nome: 'Sara', id: '2', registrato: true }];
  const scelta = sceltaRientro({ giocatori, ricordati, telefoni: {}, presenza: {}, dispositivo: 'telFamiglia' });
  assert.equal(scelta.automatico, null);
  assert.deepEqual(scelta.voci.map(v => v.giocatore.nome), ['Mario', 'Sara']);
});

prova('iscritto da qui ma la partita e\' cominciata a pagina chiusa: si riconosce per nome', () => {
  const ricordati = [{ nome: 'Sara', registrato: true }];
  const scelta = sceltaRientro({ giocatori, ricordati, telefoni: {}, presenza: {}, dispositivo: 'telSara' });
  assert.equal(scelta.automatico.nome, 'Sara');
  const esito = valutaPerGiocatore({ giocatore: giocatori[2], ricordati, telefoni: {}, presenza: {}, dispositivo: 'telSara' });
  assert.deepEqual(esito, { ok: true, diventaProprietario: true });
});

prova('chi ha abbandonato non compare tra i "miei" e non si puo\' scegliere', () => {
  const conAbbandono = giocatori.map(g => (g.id === 1 ? { ...g, abbandonato: true } : g));
  const scelta = sceltaRientro({ giocatori: conAbbandono, ricordati: [{ nome: 'Monello', id: '1', registrato: true }], telefoni: {}, presenza: {}, dispositivo: 'telMonello' });
  assert.equal(scelta.automatico, null);
  assert.deepEqual(scelta.voci.find(v => v.giocatore.nome === 'Monello'), { giocatore: conAbbandono[1], disponibile: false, motivo: 'abbandonato' });
});

prova('il rientro automatico bloccato lascia comunque la voce (bloccata) con il motivo', () => {
  const ricordati = [{ nome: 'Mario', id: '0' }];   // preso dalla lista, non e' il suo telefono
  const scelta = sceltaRientro({ giocatori, ricordati, telefoni: telefoniPartita, presenza: tuttiCollegati, dispositivo: 'telVecchio' });
  assert.equal(scelta.automatico.nome, 'Mario');
  assert.deepEqual(scelta.voci.map(v => [v.giocatore.nome, v.disponibile]), [['Mario', false]]);
});

// ---------- un giocatore, una pagina ----------

prova('una pagina capisce quando un altro telefono ha preso il suo posto', () => {
  assert.equal(sonoAncoraIo({ sessione: 'mia' }, 'mia'), true);
  assert.equal(sonoAncoraIo({ sessione: 'altra' }, 'mia'), false);
  assert.equal(sonoAncoraIo(null, 'mia'), true, 'niente dati: nessuno ha preso il posto');
  assert.equal(sonoAncoraIo({}, 'mia'), true);
});

// ---------- gli annunci sul tabellone ----------

prova('il tabellone annuncia chi passa a un telefono che non e\' il suo', () => {
  const prima = { 0: { proprietario: 'telMario', dispositivo: 'telMario', sessione: 'a' } };
  const dopo = { 0: { proprietario: 'telMario', dispositivo: 'telMonello', sessione: 'b' } };
  assert.deepEqual(cambiDaAnnunciare(prima, dopo), ['0']);
});

prova('nessun annuncio per chi rientra dal proprio telefono o riapre la pagina sullo stesso telefono', () => {
  const sulSuo = { 0: { proprietario: 'telMario', dispositivo: 'telMario', sessione: 'a' } };
  assert.deepEqual(cambiDaAnnunciare(sulSuo, { 0: { ...sulSuo[0], sessione: 'b' } }), [], 'stessa persona, pagina riaperta');
  assert.deepEqual(cambiDaAnnunciare({}, sulSuo), [], 'inizio partita: tutti sul proprio telefono');
  const altrove = { 0: { proprietario: 'telMario', dispositivo: 'telNuovo', sessione: 'a' } };
  assert.deepEqual(cambiDaAnnunciare(altrove, { 0: { ...altrove[0], sessione: 'b' } }), [], 'stesso telefono nuovo, pagina riaperta');
  assert.deepEqual(cambiDaAnnunciare(altrove, sulSuo), [], 'e\' tornato sul suo telefono');
});

prova('annuncia anche chi viene preso da un estraneo prima di essersi mai collegato', () => {
  assert.deepEqual(cambiDaAnnunciare({}, { 2: { dispositivo: 'telEstraneo', sessione: 'x' } }), ['2']);
});

prova('dati strani da Firebase: nessun errore', () => {
  assert.deepEqual(cambiDaAnnunciare(null, null), []);
  assert.deepEqual(cambiDaAnnunciare(null, [null, { dispositivo: 'a', proprietario: 'a' }, { dispositivo: 'b', proprietario: 'a' }]), ['2']);
  assert.deepEqual(cambiDaAnnunciare({}, { 0: 'testo', 1: { sessione: 'x' } }), []);
});

console.log(`Un giocatore, un telefono: ${provati - falliti.length}/${provati} ok`);
if (falliti.length) { console.log('❌ Qualche verifica non e\' passata'); process.exit(1); }
console.log('✅ Tutte le verifiche passate');
