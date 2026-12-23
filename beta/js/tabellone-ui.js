// tabellone-ui.js
// Disegna il tabellone a spirale e manda avanti la partita in un ciclo
// continuo. Prima però mostra una lobby: aspetta che i giocatori si
// colleghino dai loro telefoni, e parte solo quando l'organizzatore
// preme "Inizia partita". Le prove "vincolo" restano in sospeso finché
// non torna il turno di chi le ha pescate. Chi ha scelto la modalità
// junior in fase di iscrizione pesca Conoscenza da un mazzo separato,
// fatto solo di domande a scelta multipla segnate come tali — previa
// conferma del gruppo, chiesta sul tabellone appena arriva la richiesta.

import { CONFIG, unisciConfig, configPerModalita } from './config.js';
import { creaStatoIniziale, giocatoreDiTurno, partitaFinita } from './stato.js';
import { tiraDado, muoviGiocatore, risolviCasellaDiArrivo, saltoAttivaArrivo, applicaRispostaConoscenza, applicaEsitoProva, impostaProvaInSospeso, risolviProvaInSospeso, passaTurno, etichettaPosizione } from './regole.js';
import { creaMazzo, pesca, creaMazzoARotazione, peschaARotazione } from './mazzi.js';
import { leggiMemoriaRotazione, numeroNuovaPartita, segnaDomandaUscita } from './rotazione-domande.js';
import { mostraCarta, nascondiCarta, mostraCartaEAspettaScelta, chiediEsitoProvaVincolo, chiediConfermaJunior, DURATA_FINESTRA_CAMBIA_S, impostaProtagonista, avviaTempoRisposta } from './carta-ui.js';
import { testoSpostamento } from './carta-logica.js';
import { annuncia } from './annuncio-ui.js';
import { cambiDaAnnunciare } from './identita-telefono.js';
import { avviaDimensioneTesto } from './dimensione-testo.js';
import { mostraCelebrazione } from './vittoria-ui.js';
import { esci } from './accesso.js';
import { avviaMusica, alternaAudio, audioAttivo, riproduciEffetto, fermaMusica, fermaEffetti } from './audio-ui.js';
import { valutaRisposta, mostraVerdetto } from './risposta-ui.js';
import { linkDaUsare } from './link-approfondimento.js';
import { animaDado } from './dado-ui.js';
import { PALETTE } from './colori.js';
import { testoSicuro, numeroSicuro, coloreSicuro } from './testo-sicuro.js';
import {
  generaCodicePartita,
  iniziaLobby,
  ascoltaLobby,
  leggiLobbyUnaVolta,
  pubblicaStato,
  aspettaIntenzioneDado,
  aspettaIntenzioneRisposta,
  leggiMazzoDaFirebase,
  leggiConfigDaFirebase,
  aggiungiRispostaACarta,
  rifiutaJuniorInLobby,
  ascoltaPresenza,
  ascoltaTelefoni,
  ascoltaAbbandoni,
  registraEsitoConoscenza,
  registraPartitaConclusa,
  annunciaTabellonePresente,
  aggiornaGiocatoriTabellone,
  ascoltaRiepilogoTabelloniAttivi,
  leggiStatoUnaVolta,
  tabellonePresente,
  oraServer
} from './sincronizzazione.js';

const DURATA_SALTO_MS = 300;
// BETA: chiave diversa da quella del gioco vero, cosi' i due non si scambiano la partita da riprendere.
const CHIAVE_PARTITA_ATTIVA = 'corsa-cristiana-beta-partita-attiva';
const DURATA_COUNTDOWN_RIPRESA_S = 15;
// Quando la ripresa e' chiesta di proposito scrivendo il codice (vedi preparaRipresaDaCodice), la pagina si ricarica:
// questo segno (valido solo per questa scheda) dice alla pagina nuova che la persona ha gia' confermato.
const CHIAVE_RIPRESA_CONFERMATA = 'corsa-cristiana-beta-ripresa-confermata';
// Oltre questa eta' dall'ultima mossa pubblicata, una partita interrotta si
// considera troppo vecchia per riproporla: non ha senso chiedere di
// riprendere una partita di ieri sera. Punto unico da cambiare per
// aggiustare la soglia.
const LIMITE_RIPRESA_MS = 20 * 60 * 1000; // 20 minuti

// La spirale del percorso: due giri lungo i bordi della tavola (6 righe x 14 colonne = 64 posti per
// 63 caselle). Al centro restano libere 2 righe x 10 colonne, dove va il riquadro del turno.
const RIGHE_TABELLONE = 6;
const COLONNE_TABELLONE = 14;

let percorso = [];
let configPartita = CONFIG;
let stato = null;
let mazzoConoscenza, mazzoImprevisto, mazzoProva;
let mazzoConoscenzaJunior = null;
let codicePartita = '';
// Il numero di QUESTA partita su questo tabellone, per la rotazione delle
// domande: ogni domanda che esce viene segnata con questo numero. Il
// tabellone si ricarica a ogni nuova partita, quindi ce n'e' uno per
// partita. Si imposta in avvia().
let numeroPartita = 0;
const pedineDom = new Map();
const richiesteJuniorGestite = new Set();
let presenzaGiocatori = {};
const abbandoniGestiti = new Set();
// COLLABORIAMO! (Salmo 133:1): il modulo della prova si carica "a parte". Se non
// si carica, o si rompe, il gioco va avanti normalmente senza la prova.
let salmoModulo = null;
// Il sorteggio dell'ordine di gioco e' un modulo a parte, caricato subito in sottofondo:
// se non si carica (o ci mette troppo), si gioca nell'ordine di ingresso in lobby, come sempre.
const ATTESA_MODULO_ORDINE_MS = 3000;
const moduloOrdine = import('./ordine-gioco.js').catch(errore => {
  console.warn("Sorteggio dell'ordine non disponibile, si gioca nell'ordine di ingresso", errore);
  return null;
});
let ordineCaricato = null;

function pausa(ms) {
  return new Promise(risolvi => setTimeout(risolvi, ms));
}

function generaSpirale(righe, colonne) {
  const coordinate = [];
  let rigaMin = 0, rigaMax = righe - 1;
  let colMin = 0, colMax = colonne - 1;

  while (rigaMin <= rigaMax && colMin <= colMax) {
    for (let c = colMin; c <= colMax; c++) coordinate.push({ riga: rigaMax, colonna: c });
    for (let r = rigaMax - 1; r >= rigaMin; r--) coordinate.push({ riga: r, colonna: colMax });
    if (rigaMin < rigaMax) {
      for (let c = colMax - 1; c >= colMin; c--) coordinate.push({ riga: rigaMin, colonna: c });
    }
    if (colMin < colMax) {
      for (let r = rigaMin + 1; r <= rigaMax - 1; r++) coordinate.push({ riga: r, colonna: colMin });
    }
    rigaMin++; rigaMax--; colMin++; colMax--;
  }

  return coordinate;
}

async function caricaJSON(url) {
  const risposta = await fetch(url);
  if (!risposta.ok) throw new Error(`Impossibile caricare ${url} (${risposta.status})`);
  return risposta.json();
}

function disegnaTabellone(coordinate) {
  const contenitore = document.getElementById('tabellone');
  contenitore.innerHTML = '';
  percorso.forEach((cella, indice) => {
    const { riga, colonna } = coordinate[indice];
    const el = document.createElement('div');
    el.className = `casella casella-${cella.tipo}`;
    el.dataset.numero = cella.numero;
    el.style.gridRow = riga + 1;
    el.style.gridColumn = colonna + 1;
    el.innerHTML = `<span class="numero">${etichettaPosizione(cella.numero)}</span><div class="pedine" id="pedine-${cella.numero}"></div>`;
    contenitore.appendChild(el);
  });
  // il riquadro del turno sta dentro la griglia, nello spazio libero al centro della spirale (vedi tabellone.css)
  const pannelloTurno = document.getElementById('pannello-turno');
  if (pannelloTurno) contenitore.appendChild(pannelloTurno);
}

// Il riquadro del turno, al centro del tabellone: la pedina di chi gioca, "Tocca a ...", cosa deve
// fare e una nota piccola. Il nome arriva dai telefoni: entra sempre come testo semplice.
function mostraTurno(giocatore, azione, nota) {
  const info = document.getElementById('turno-info');
  if (!info) return;
  info.textContent = '';
  const pedina = document.createElement('div');
  pedina.className = 'turno-pedina';
  pedina.style.backgroundColor = PALETTE[giocatore.colore] || coloreSicuro(giocatore.colore);
  pedina.textContent = (giocatore.nome || '?')[0];
  const testi = document.createElement('div');
  testi.className = 'turno-testi';
  const chi = document.createElement('div');
  chi.className = 'turno-chi';
  chi.append('Tocca a ');
  const nome = document.createElement('strong');
  nome.textContent = giocatore.nome;
  chi.appendChild(nome);
  const cosa = document.createElement('div');
  cosa.className = 'turno-azione';
  cosa.textContent = azione;
  testi.append(chi, cosa);
  if (nota) {
    const piccola = document.createElement('div');
    piccola.className = 'turno-nota';
    piccola.textContent = nota;
    testi.appendChild(piccola);
  }
  info.append(pedina, testi);
}

function creaPedine() {
  stato.giocatori.forEach(g => {
    const pedina = document.createElement('div');
    pedina.className = 'pedina';
    pedina.style.backgroundColor = PALETTE[g.colore] || g.colore;
    pedina.title = g.nome;
    pedina.textContent = g.nome[0];
    pedineDom.set(g.id, pedina);
    spostaPedinaSuCasella(g.id, g.posizione);
  });
}

function spostaPedinaSuCasella(giocatoreId, numeroCasella) {
  const pedina = pedineDom.get(giocatoreId);
  const contenitore = document.getElementById(`pedine-${numeroCasella}`);
  if (pedina && contenitore) contenitore.appendChild(pedina);
}

// Sposta la pedina e intanto annuncia in grande quanto si e' mossa ("Anna avanza di 3 caselle").
// Se la pedina non si muove, l'annuncio dice dove resta (solo se "anchePerFermo").
async function muoviEAnnuncia(giocatore, da, a, { anchePerFermo = false } = {}) {
  if (da === a && !anchePerFermo) return;
  const { testo, verso } = testoSpostamento(giocatore.nome, da, a, etichettaPosizione);
  const finito = annuncia(testo, verso);
  if (da !== a) {
    await pausa(200);
    await animaSpostamento(giocatore.id, da, a);
  }
  mostraTurno(giocatore, testo, '');
  await finito;
}

function facciaBalzare(giocatoreId) {
  const pedina = pedineDom.get(giocatoreId);
  if (!pedina) return;
  pedina.classList.remove('salta');
  void pedina.offsetWidth;
  pedina.classList.add('salta');
}

function evidenziaCasella(numeroCasella) {
  const cella = document.querySelector(`.casella[data-numero="${numeroCasella}"]`);
  if (!cella) return;
  cella.classList.remove('evidenziata');
  void cella.offsetWidth;
  cella.classList.add('evidenziata');
}

async function animaSpostamento(giocatoreId, posizioneIniziale, posizioneFinale) {
  const passo = posizioneFinale > posizioneIniziale ? 1 : -1;
  let pos = posizioneIniziale;
  while (pos !== posizioneFinale) {
    pos += passo;
    spostaPedinaSuCasella(giocatoreId, pos);
    facciaBalzare(giocatoreId);
    await pausa(DURATA_SALTO_MS);
  }
  evidenziaCasella(posizioneFinale);
}

// ---------- COLLABORIAMO! (Salmo 133:1) ----------

async function avviaSalmo() {
  salmoModulo = null;
  try {
    const modulo = await import('./salmo/tabellone-salmo.js');
    modulo.inizializza({
      codicePartita,
      configSalmo: configPartita.salmo,
      ultimaCasella: percorso.length,
      getStato: () => stato,
      setStato: nuovo => { stato = nuovo; },
      pubblica: nuovo => pubblicaStato(codicePartita, nuovo),
      presente: id => presenzaGiocatori[id] !== false,
      animaSpostamento
    });
    salmoModulo = modulo;
  } catch (errore) {
    console.warn('COLLABORIAMO! non disponibile, si gioca normalmente', errore);
  }
}

// Dopo ogni passaggio di turno: se e' il momento della prova, parte qui.
async function salmoDopoPassaggioDiTurno() {
  if (!salmoModulo) return;
  try {
    await salmoModulo.dopoPassaggioDiTurno();
  } catch (errore) {
    console.warn('COLLABORIAMO!: errore ignorato', errore);
    if (stato && stato.salmoInCorso) {
      stato = { ...stato };
      delete stato.salmoInCorso;
    }
  }
}

// Chi ha una prova in sospeso ha una ⏳ sulla pedina (il testo della prova si legge sui telefoni).
function aggiornaProveInSospeso() {
  stato.giocatori.forEach(g => {
    const pedina = pedineDom.get(g.id);
    if (!pedina) return;
    const inSospeso = !!g.provaInSospeso;
    pedina.classList.toggle('pedina-in-sospeso', inSospeso);
    pedina.title = inSospeso ? `${g.nome} — prova in sospeso` : g.nome;
  });
}

async function risolviProvaVincoloDiTurno(giocatore) {
  const provaInSospeso = stato.giocatori[giocatore.id].provaInSospeso;
  const posizionePrima = stato.giocatori[giocatore.id].posizione;

  impostaProtagonista({ nome: giocatore.nome, colore: PALETTE[giocatore.colore] || coloreSicuro(giocatore.colore) });
  const superata = await chiediEsitoProvaVincolo(giocatore.nome, provaInSospeso);

  stato = risolviProvaInSospeso(stato, giocatore.id);
  const r = applicaEsitoProva(stato, percorso, superata, configPartita);
  stato = r.stato;
  aggiornaProveInSospeso();

  const posizioneDopo = stato.giocatori[giocatore.id].posizione;
  await muoviEAnnuncia(giocatore, posizionePrima, posizioneDopo, { anchePerFermo: true });

  await pubblicaStato(codicePartita, stato);
}

// Tutto quello che succede dopo che una pedina e' arrivata su una casella: l'eventuale spostamento
// (imprevisto, salto), le carte da mostrare e, per Conoscenza e Prova, la domanda o la prova con il suo esito.
// "posizioneAtterrata" e' la casella su cui la pedina si trova sullo schermo in questo momento.
// Restituisce il risultato finale ({ stato, evento }) nello stesso formato del motore.
async function gestisciEffettoCasella(giocatore, r, posizioneAtterrata) {
  // Prima si mostra la carta (Imprevisto, Salto...), poi la pedina si sposta: cosi' si legge il
  // perche' e subito dopo si vede, con l'annuncio grande, quanto ci si e' mossi.
  const posizioneDopoEffetto = stato.giocatori[giocatore.id].posizione;
  const spostamentoDaEffetto = posizioneDopoEffetto !== posizioneAtterrata && r.evento.tipo !== 'IN_ATTESA';

  if (r.evento.tipo === 'IMPREVISTO') {
    const pescata = pesca(mazzoImprevisto);
    mazzoImprevisto = pescata.mazzo;

    stato.ultimoEvento = { tipo: 'IMPREVISTO', giocatoreId: giocatore.id, id: Date.now() };
    await pubblicaStato(codicePartita, stato);

    await mostraCartaEAspettaScelta('IMPREVISTO', pescata.carta, [{ etichetta: 'Continua', valore: null }], true);
  }

  if (r.evento.tipo === 'FERMO') {
    const cartaFermo = { testo: `Ti sei scoraggiato! Fermo un turno.\n\n${r.evento.testo || ''}`, riferimento: r.evento.riferimento || '' };
    await mostraCartaEAspettaScelta('FERMO', cartaFermo, [{ etichetta: 'Continua', valore: null }], true);
  }

  if (r.evento.tipo === 'SALTO') {
    const cartaSalto = { testo: `${r.evento.nomeEvento}! Una carica in più nella tua corsa cristiana: salti direttamente alla casella ${etichettaPosizione(r.evento.destinazione)}.` };
    await mostraCartaEAspettaScelta('SALTO', cartaSalto, [{ etichetta: 'Continua', valore: null }], true);
  }

  if (spostamentoDaEffetto) await muoviEAnnuncia(giocatore, posizioneAtterrata, posizioneDopoEffetto);

  if (r.evento.tipo === 'IN_ATTESA') {
    const posizionePrimaEsito = stato.giocatori[giocatore.id].posizione;

    if (r.evento.casella === 'CONOSCENZA') {
      const usaMazzoJunior = !!giocatore.junior && mazzoConoscenzaJunior !== null;

      let carta;
      const pescaProssimaCarta = () => {
        const pescata = usaMazzoJunior ? peschaARotazione(mazzoConoscenzaJunior) : peschaARotazione(mazzoConoscenza);
        if (usaMazzoJunior) mazzoConoscenzaJunior = pescata.mazzo;
        else mazzoConoscenza = pescata.mazzo;
        carta = pescata.carta;
        // Segna subito che la domanda e' uscita in questa partita, anche se
        // poi viene cambiata con "Cambia domanda": i giocatori l'hanno vista
        // comunque, e nella partita dopo non deve riapparire per prima.
        if (carta._chiave) segnaDomandaUscita(carta._chiave, numeroPartita);
      };
      pescaProssimaCarta();

      let corretta;
      let correzioneManuale = false;
      let ultimeRisposteDate = [];
      while (true) {
        let cambiaRichiesta = false;

        // Avvisa il telefono che una domanda sta per arrivare, con lo
        // stesso tempo della finestra "Cambia domanda" — così chi deve
        // rispondere vede un countdown vero invece di pensare che il
        // gioco si sia bloccato.
        const scadenzaCambio = oraServer() + DURATA_FINESTRA_CAMBIA_S * 1000;
        stato.conoscenzaInArrivo = { giocatoreId: giocatore.id, scadenza: scadenzaCambio };
        await pubblicaStato(codicePartita, stato);

        await mostraCarta('CONOSCENZA', carta, () => { cambiaRichiesta = true; }, scadenzaCambio);

        if (cambiaRichiesta) {
          pescaProssimaCarta();
          continue;
        }

        stato.conoscenzaInArrivo = null;
        const richiesta = { id: Date.now(), giocatoreId: giocatore.id, domanda: carta.domanda, tipo: carta.tipo, scadenza: oraServer() + configPartita.timeout.rispostaMs };
        if (carta.minimoRichiesto) richiesta.minimoRichiesto = carta.minimoRichiesto;
        if (carta.opzioni) richiesta.opzioni = carta.opzioni;
        stato.richiestaConoscenza = richiesta;
        avviaTempoRisposta(richiesta.scadenza);
        // Ricordiamo anche dentro lo stato (quindi su Firebase) quali
        // domande Conoscenza sono già uscite in questa partita: così,
        // se il tabellone si riavvia, questa memoria non si perde.
        stato.conoscenzaChieste = [...new Set([...(stato.conoscenzaChieste || []), carta._chiave])];
        await pubblicaStato(codicePartita, stato);

        const risposteDate = await aspettaIntenzioneRisposta(codicePartita, giocatore.id, configPartita.timeout.rispostaMs);
        ultimeRisposteDate = risposteDate;

        stato.richiestaConoscenza = null;
        // la carta resta aperta: l'esito compare sopra la domanda (vedi mostraVerdetto)

        corretta = valutaRisposta(carta, risposteDate);

        stato.ultimoVerdetto = { giocatoreId: giocatore.id, corretta, id: Date.now() };
        // Il link "Approfondisci" della domanda, se c'è ed è buono, viaggia
        // solo qui, nel verdetto: cioè dopo che il giocatore ha risposto. Mai
        // nella richiesta della domanda (sopra), così nessuno lo trova prima.
        // Se non c'è un link buono il campo non esiste proprio: a Firebase non
        // si manda mai un valore "undefined".
        const linkApprofondimento = linkDaUsare(carta.linkApprofondimento);
        if (linkApprofondimento) stato.ultimoVerdetto.linkApprofondimento = linkApprofondimento;
        await pubblicaStato(codicePartita, stato);

        const esito = await mostraVerdetto(carta, corretta, risposteDate);

        if (esito.nuovaRispostaDaAggiungere) {
          correzioneManuale = true;
          await aggiungiRispostaACarta(carta, esito.nuovaRispostaDaAggiungere);
          await esci();
        }
        corretta = esito.corretta;

        if (esito.accettata) break;
      }

      let indiceOpzioneSbagliata = null;
      if (!corretta && carta.tipo === 'scelta') {
        const indice = carta.opzioni.indexOf(ultimeRisposteDate[0]);
        if (indice !== -1) indiceOpzioneSbagliata = indice;
      }
      if (carta._chiave) {
        registraEsitoConoscenza(carta._chiave, { corretta, correzioneManuale, indiceOpzioneSbagliata });
      }

      // Contatori personali per la classifica di fine partita — scritti
      // sul giocatore dentro lo stato ATTUALE (mai sull'oggetto "giocatore"
      // catturato a inizio turno, che a questo punto potrebbe essere
      // una copia già superata: il motore clona lo stato a ogni passo).
      const giocatoreAttuale = stato.giocatori[giocatore.id];
      giocatoreAttuale.conoscenzaTotali = (giocatoreAttuale.conoscenzaTotali || 0) + 1;
      if (corretta) giocatoreAttuale.conoscenzaCorrette = (giocatoreAttuale.conoscenzaCorrette || 0) + 1;

      if (!giocatoreAttuale.rispostoStorico) giocatoreAttuale.rispostoStorico = [];
      giocatoreAttuale.rispostoStorico.push({ domanda: carta.domanda, corretta });
      r = applicaRispostaConoscenza(stato, percorso, corretta, configPartita);
    } else {
      const pescata = pesca(mazzoProva);
      mazzoProva = pescata.mazzo;
      const carta = pescata.carta;

      if (carta.vincolo) {
        await mostraCartaEAspettaScelta('PROVA', carta, [{ etichetta: 'Continua', valore: null }], true);
        stato = impostaProvaInSospeso(stato, giocatore.id, carta);
        aggiornaProveInSospeso();
        annuncia(`${giocatore.nome}: prova in sospeso fino al prossimo turno ⏳`, 'info');
        r = { stato, evento: { tipo: 'PROVA_VINCOLO' } };
      } else {
        const superata = await mostraCartaEAspettaScelta('PROVA', carta, [
          { etichetta: '✅ Prova superata', valore: true },
          { etichetta: '❌ Prova fallita', valore: false }
        ], true);
        r = applicaEsitoProva(stato, percorso, superata, configPartita);
      }
    }
    stato = r.stato;

    const posizioneDopoEsito = stato.giocatori[giocatore.id].posizione;
    if (r.evento.tipo !== 'PROVA_VINCOLO') {
      await muoviEAnnuncia(giocatore, posizionePrimaEsito, posizioneDopoEsito, { anchePerFermo: true });
    }
  }

  return r;
}

async function giocaTurno() {
  let giocatore = giocatoreDiTurno(stato);

  if (stato.giocatori[giocatore.id].provaInSospeso) {
    await risolviProvaVincoloDiTurno(giocatore);
    if (partitaFinita(stato)) return;
    giocatore = giocatoreDiTurno(stato);
  }

  impostaProtagonista({ nome: giocatore.nome, colore: PALETTE[giocatore.colore] || coloreSicuro(giocatore.colore) });
  const sembraDisconnesso = presenzaGiocatori[giocatore.id] === false;
  const secondiDado = Math.round(configPartita.timeout.dadoMs / 1000);
  mostraTurno(giocatore, '🎲 Tira il dado dal telefono',
    sembraDisconnesso ? '⚠️ Il suo telefono sembra disconnesso.' : `Se non risponde entro ${secondiDado} secondi, si procede comunque.`);
  await aspettaIntenzioneDado(codicePartita, giocatore.id, configPartita.timeout.dadoMs);
  stato.turnoInCorso = true;

  const posizionePrima = giocatore.posizione;
  const dado = tiraDado(configPartita);
  await animaDado(dado);
  mostraTurno(giocatore, `🎲 Ha fatto ${dado}!`, '');

  const posizioneAtterrata = Math.min(posizionePrima + dado, percorso.length);
  await animaSpostamento(giocatore.id, posizionePrima, posizioneAtterrata);

  let r = muoviGiocatore(stato, percorso, dado, configPartita);
  stato = r.stato;
  r = await gestisciEffettoCasella(giocatore, r, posizioneAtterrata);

  // Con la regola "il salto attiva la casella di arrivo" (nella partita veloce e' accesa di base) dopo
  // un salto scatta anche la casella su cui si e' arrivati, come se ci si fosse atterrati con il dado.
  // Il limite di salti di fila evita che un percorso strano giri all'infinito.
  let salti = 0;
  while (!partitaFinita(stato) && saltoAttivaArrivo(r.evento, configPartita, salti)) {
    salti++;
    const posizioneArrivo = stato.giocatori[giocatore.id].posizione;
    r = risolviCasellaDiArrivo(stato, percorso, configPartita);
    stato = r.stato;
    r = await gestisciEffettoCasella(giocatore, r, posizioneArrivo);
  }

  if (!partitaFinita(stato)) {
    stato = passaTurno(stato);
    await salmoDopoPassaggioDiTurno();   // COLLABORIAMO!, se e' il momento
  }
  stato.turnoInCorso = false;

  await pubblicaStato(codicePartita, stato);
}

async function cicloDiGioco() {
  while (!partitaFinita(stato)) {
    await giocaTurno();
  }
  mostraVittoria();
}

function mostraVittoria() {
  localStorage.removeItem(CHIAVE_PARTITA_ATTIVA);
  // Le statistiche globali (scheda Statistiche in admin) si aggiornano solo
  // da qui: e' l'unico punto in cui una partita risulta davvero conclusa.
  registraPartitaConclusa(stato.giocatori.length);

  document.getElementById('vittoria-bottoni').classList.remove('nascosta');
  document.getElementById('vittoria-statistiche-vista').classList.add('nascosta');
  document.getElementById('vittoria-overlay').classList.remove('vittoria-con-statistiche');
  // La festa a tutto schermo (js/vittoria-ui.js): pedina con la corona, nome in oro, coriandoli,
  // fuochi d'artificio, versetto e podio. Se qualcosa va storto, almeno il nome del vincitore c'e'.
  try {
    mostraCelebrazione({
      giocatori: stato.giocatori,
      vincitoreId: stato.vincitore,
      coloreDi: g => PALETTE[g.colore] || coloreSicuro(g.colore)
    });
  } catch (errore) {
    console.warn('Festa di fine partita non riuscita', errore);
    const scena = document.getElementById('vittoria-scena');
    if (scena) scena.textContent = `🏆 Ha vinto ${stato.giocatori[stato.vincitore].nome}!`;
    document.getElementById('vittoria-overlay').classList.remove('nascosta');
  }

  fermaMusica();
  fermaEffetti();
  riproduciEffetto('vittoria');
  if (schermoAcceso) { try { schermoAcceso.spegni(); } catch (errore) { /* pazienza */ } }   // partita finita: lo schermo torna a spegnersi da solo

}

function disegnaClassificaConoscenza() {
  const contenitore = document.getElementById('vittoria-statistiche-lista');

  const classifica = stato.giocatori.map(g => {
    const totali = numeroSicuro(g.conoscenzaTotali);
    const corrette = numeroSicuro(g.conoscenzaCorrette);
    const percentuale = totali > 0 ? Math.round((corrette / totali) * 100) : 0;
    return { nome: g.nome, colore: g.colore, corrette, totali, percentuale, storico: g.rispostoStorico || [] };
  });

  classifica.sort((a, b) => b.percentuale - a.percentuale);

  contenitore.innerHTML = classifica.map((g, indice) => {
    const idDettaglio = `classifica-dettaglio-${indice}`;

    const righeDettaglio = g.storico.length > 0
      ? g.storico.map(r => `
          <div class="dettaglio-domanda-riga ${r.corretta ? 'dettaglio-corretta' : 'dettaglio-errata'}">
            <span>${r.corretta ? '✅' : '❌'}</span> <span>${testoSicuro(r.domanda)}</span>
          </div>
        `).join('')
      : '<p class="dettaglio-vuoto">Nessuna domanda Conoscenza risposta.</p>';

    return `
      <div class="classifica-riga classifica-cliccabile" data-target="${idDettaglio}">
        <span class="classifica-posizione">${indice + 1}°</span>
        <span class="pallino-lista" style="background:${coloreSicuro(g.colore)}"></span>
        <span class="classifica-nome">${testoSicuro(g.nome)}</span>
        <span class="classifica-percentuale">${g.totali > 0 ? `${g.corrette}/${g.totali} (${g.percentuale}%)` : 'nessuna Conoscenza risposta'}</span>
        <span class="classifica-freccia">▾</span>
      </div>
      <div id="${idDettaglio}" class="classifica-dettaglio nascosta">${righeDettaglio}</div>
    `;
  }).join('');

  contenitore.querySelectorAll('.classifica-cliccabile').forEach(riga => {
    riga.addEventListener('click', () => {
      document.getElementById(riga.dataset.target).classList.toggle('nascosta');
      riga.classList.toggle('classifica-aperta');
    });
  });
}

document.getElementById('vittoria-btn-nuova').addEventListener('click', () => location.reload());

document.getElementById('vittoria-btn-chiudi').addEventListener('click', () => {
  window.location.href = 'index.html';
});

document.getElementById('vittoria-btn-statistiche').addEventListener('click', () => {
  disegnaClassificaConoscenza();
  document.getElementById('vittoria-overlay').classList.add('vittoria-con-statistiche');
  document.getElementById('vittoria-bottoni').classList.add('nascosta');
  document.getElementById('vittoria-statistiche-vista').classList.remove('nascosta');
});

document.getElementById('vittoria-btn-indietro').addEventListener('click', () => {
  document.getElementById('vittoria-statistiche-vista').classList.add('nascosta');
  document.getElementById('vittoria-overlay').classList.remove('vittoria-con-statistiche');
  document.getElementById('vittoria-bottoni').classList.remove('nascosta');
});

async function gestisciRichiestaJunior(nome) {
  const accettata = await chiediConfermaJunior(nome);
  if (!accettata) {
    await rifiutaJuniorInLobby(codicePartita, nome);
  }
}

// Il QR per entrare nella partita (in alto a sinistra della lobby) si disegna "a parte", in js/qr-lobby.js.
// Se non si carica, la lobby funziona come sempre, con il codice scritto in grande.
function mostraQrLobby(codice) {
  import('./qr-lobby.js')
    .then(modulo => modulo.mostraQrLobby(codice))
    .catch(errore => console.warn('Il QR della lobby non e\' disponibile', errore));
}

// Riprendere una partita gia' iniziata scrivendo il suo codice: serve quando il tabellone si e' spento, o si e'
// chiusa la pagina per sbaglio, o si vuole continuare su un altro schermo. I telefoni non devono fare niente.
// Il pulsante si vede solo finche' nessuno e' entrato nella partita nuova. Chi decide se la partita si puo'
// riprendere e' js/ripresa-da-codice.js (caricato "a parte": se non si carica, la lobby funziona come sempre).
// Restituisce la funzione da chiamare a ogni cambiamento della lobby.
function preparaRipresaDaCodice() {
  const contenitore = document.getElementById('lobby-ripresa');
  const bottoneApri = document.getElementById('lobby-ripresa-apri');
  const modulo = document.getElementById('lobby-ripresa-form');
  const campo = document.getElementById('lobby-ripresa-codice');
  const bottoneVai = document.getElementById('lobby-ripresa-vai');
  const bottoneAnnulla = document.getElementById('lobby-ripresa-annulla');
  const messaggio = document.getElementById('lobby-ripresa-messaggio');
  if (!contenitore || !bottoneApri || !modulo || !campo || !bottoneVai || !bottoneAnnulla || !messaggio) return () => {};

  const chiudi = () => {
    modulo.classList.add('nascosta');
    bottoneApri.classList.remove('nascosta');
    messaggio.textContent = '';
    campo.value = '';
  };

  bottoneApri.addEventListener('click', () => {
    bottoneApri.classList.add('nascosta');
    modulo.classList.remove('nascosta');
    campo.focus();
  });
  bottoneAnnulla.addEventListener('click', chiudi);

  modulo.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    bottoneVai.disabled = true;
    messaggio.textContent = 'Controllo la partita...';
    try {
      const { controllaRipresaDaCodice } = await import('./ripresa-da-codice.js');
      const esito = await controllaRipresaDaCodice(campo.value, { leggiStato: leggiStatoUnaVolta, tabellonePresente });
      if (!esito.ok) {
        messaggio.textContent = '❌ ' + esito.messaggio;
        return;
      }
      messaggio.textContent = '✅ Trovata! Riprendo la partita...';
      localStorage.setItem(CHIAVE_PARTITA_ATTIVA, esito.codice);
      try { sessionStorage.setItem(CHIAVE_RIPRESA_CONFERMATA, esito.codice); } catch (errore) { /* pazienza */ }
      location.reload();
    } catch (errore) {
      console.warn('La ripresa con il codice non e\' riuscita', errore);
      messaggio.textContent = '❌ Non riesco a controllare la partita in questo momento. Riprova tra poco.';
    } finally {
      bottoneVai.disabled = false;
    }
  });

  return (numeroGiocatori) => {
    const qualcunoEntrato = numeroGiocatori > 0;
    contenitore.classList.toggle('nascosta', qualcunoEntrato);
    if (qualcunoEntrato) chiudi();
  };
}

function avviaVistaLobby() {
  const listaEl = document.getElementById('lista-lobby');
  const bottoneInizia = document.getElementById('btn-inizia-partita');
  const conteggioEl = document.getElementById('conteggio-lobby');
  const aggiornaRipresa = preparaRipresaDaCodice();

  ascoltaLobby(codicePartita, (lobby) => {
    aggiornaRipresa(lobby.length);
    listaEl.innerHTML = lobby.map(g =>
      `<li><span class="pallino-lista" style="background:${coloreSicuro(g.colore)}"></span>${testoSicuro(g.nome)}${g.junior ? ' 🟢' : ''}</li>`
    ).join('');
    conteggioEl.textContent = `${lobby.length} (minimo ${configPartita.giocatori.minimo}, massimo ${configPartita.giocatori.massimo})`;
    bottoneInizia.disabled = lobby.length < configPartita.giocatori.minimo || lobby.length > configPartita.giocatori.massimo;
    aggiornaGiocatoriTabellone(codicePartita, lobby.length);

    lobby.forEach(g => {
      if (g.junior && !richiesteJuniorGestite.has(g.nome)) {
        richiesteJuniorGestite.add(g.nome);
        gestisciRichiestaJunior(g.nome);
      }
    });
  });

  ascoltaRiepilogoTabelloniAttivi(({ numeroPartite, numeroGiocatori }) => {
    document.getElementById('riepilogo-tabelloni').textContent =
      `🌍 ${numeroPartite} partit${numeroPartite === 1 ? 'a' : 'e'} in corso, ${numeroGiocatori} giocator${numeroGiocatori === 1 ? 'e' : 'i'} online`;
  });

  // Scelta della modalita' (Normale / Veloce). Se i bottoni non ci sono, si gioca in modalita' normale.
  let modalitaScelta = 'normale';
  const bottoniModalita = document.querySelectorAll('#lobby-modalita .btn-modalita');
  bottoniModalita.forEach(bottone => {
    bottone.addEventListener('click', () => {
      modalitaScelta = bottone.dataset.modalita === 'veloce' ? 'veloce' : 'normale';
      bottoniModalita.forEach(altro => {
        const attivo = altro.dataset.modalita === modalitaScelta;
        altro.classList.toggle('attiva', attivo);
        altro.setAttribute('aria-pressed', String(attivo));
      });
    });
  });

  bottoneInizia.addEventListener('click', async () => {
    avviaMusica(); // secondo tentativo, garantito: questo è un clic vero sulla pagina
    bottoneInizia.disabled = true;
    const lobbyFinale = await leggiLobbyUnaVolta(codicePartita);
    iniziaPartitaVera(lobbyFinale, modalitaScelta);
  });
}

function configuraAscoltatoriDiPartita() {
  ascoltaPresenza(codicePartita, (presenza) => { presenzaGiocatori = presenza; });

  // "Un giocatore, un telefono" (identita-telefono.js): quando qualcuno comincia a giocare da un telefono
  // che non e' il suo, lo si dice a tutti. Chi rientra dal proprio telefono non viene annunciato. La prima
  // lettura serve solo a sapere com'erano le cose (anche quando il tabellone riprende una partita).
  let telefoniVisti = null;
  ascoltaTelefoni(codicePartita, (telefoni) => {
    if (telefoniVisti !== null) {
      cambiDaAnnunciare(telefoniVisti, telefoni).forEach(id => {
        const giocatore = stato && stato.giocatori[Number(id)];
        if (giocatore && !giocatore.abbandonato) annuncia(`📱 ${giocatore.nome} ora gioca da un altro telefono`, 'info');
      });
    }
    telefoniVisti = telefoni;
  });

  ascoltaAbbandoni(codicePartita, (abbandoni) => {
    let cambiato = false;
    Object.keys(abbandoni).forEach(idTesto => {
      const id = Number(idTesto);
      if (abbandoni[idTesto] && !abbandoniGestiti.has(id) && stato.giocatori[id]) {
        abbandoniGestiti.add(id);
        stato.giocatori[id].abbandonato = true;
        cambiato = true;
      }
    });
    if (cambiato) pubblicaStato(codicePartita, stato);
  });
}

// ---------- Ordine di gioco sorteggiato ----------

// Sorteggia l'ordine dei giocatori. Se il modulo non c'e' o qualcosa va storto restituisce
// l'elenco com'e' (ordine di ingresso): la partita parte comunque.
async function sorteggiaOrdineDiGioco(giocatoriInfo) {
  try {
    ordineCaricato = await Promise.race([moduloOrdine, pausa(ATTESA_MODULO_ORDINE_MS).then(() => null)]);
    if (ordineCaricato) return ordineCaricato.sorteggiaOrdine(giocatoriInfo);
    console.warn("Sorteggio dell'ordine non disponibile all'avvio, si gioca nell'ordine di ingresso");
  } catch (errore) {
    console.warn("Sorteggio dell'ordine non riuscito, si gioca nell'ordine di ingresso", errore);
  }
  return giocatoriInfo;
}

// Mostra per qualche secondo l'ordine sorteggiato. Non blocca il gioco.
function annunciaOrdineSorteggiato() {
  try {
    if (ordineCaricato) ordineCaricato.annunciaOrdine(stato.giocatori);
  } catch (errore) {
    console.warn("Annuncio dell'ordine non riuscito (si gioca lo stesso)", errore);
  }
}

// Mostra (o toglie) la scritta "Partita veloce" accanto al codice, nella scena di gioco.
function mostraBadgeModalita(modalita) {
  const badge = document.getElementById('modalita-badge');
  if (badge) badge.classList.toggle('nascosta', modalita !== 'veloce');
}

// La presentazione animata di inizio partita (js/introduzione.js): premessa, "E' la prima volta?" e,
// se serve, le regole. Si carica a parte: se non si carica o si rompe, la partita parte lo stesso.
// Non si mostra quando si riprende una partita interrotta.
const LIMITE_INTRODUZIONE_MS = 15 * 60 * 1000;
async function mostraIntroduzioneSicura(modalita) {
  try {
    const { mostraIntroduzione } = await import('./introduzione.js');
    await Promise.race([
      mostraIntroduzione({ config: configPartita, modalita }),
      pausa(LIMITE_INTRODUZIONE_MS)
    ]);
  } catch (errore) {
    console.warn('Introduzione non disponibile, si parte subito', errore);
  }
}

async function iniziaPartitaVera(giocatoriInfo, modalita = 'normale') {
  // La partita veloce cambia solo pochi numeri (vedi "veloce" in config.js): da qui in poi tutto il
  // gioco usa la configurazione della modalita' scelta.
  const modalitaPartita = modalita === 'veloce' ? 'veloce' : 'normale';
  configPartita = configPerModalita(configPartita, modalitaPartita);

  document.getElementById('vista-lobby').classList.add('nascosta');
  document.getElementById('vista-gioco').classList.remove('nascosta');

  const coordinate = generaSpirale(RIGHE_TABELLONE, COLONNE_TABELLONE);
  disegnaTabellone(coordinate);

  document.getElementById('codice-partita-gioco').textContent = codicePartita;

  // L'ordine di gioco si sorteggia qui, PRIMA di creare lo stato: da questo momento i numeri
  // dei giocatori, i turni e i telefoni nascono gia' dall'ordine sorteggiato.
  stato = creaStatoIniziale(await sorteggiaOrdineDiGioco(giocatoriInfo));
  stato.modalita = modalitaPartita;      // i telefoni la leggono dallo stato (targhetta "Partita veloce")
  mostraBadgeModalita(stato.modalita);
  creaPedine();

  // La presentazione di inizio partita (saltabile): il gioco aspetta che finisca.
  await mostraIntroduzioneSicura(modalitaPartita);

  localStorage.setItem(CHIAVE_PARTITA_ATTIVA, codicePartita);
  configuraAscoltatoriDiPartita();
  await avviaSalmo();

  await pubblicaStato(codicePartita, stato);
  annunciaOrdineSorteggiato();
  cicloDiGioco();
}

// Ricostruisce la scena da uno stato vero già esistente su Firebase,
// invece di crearne uno nuovo — usata quando il tabellone riprende una
// partita dopo un riavvio. Il turno in corso e un'eventuale richiesta
// Conoscenza a metà vengono azzerati apposta: quel turno specifico
// riparte pulito da capo, non si tenta di indovinare a che punto esatto
// si era fermato. Tutto il resto (posizioni, punteggi, prove in sospeso)
// resta esattamente com'era.
async function riprendiPartitaEsistente(statoEsistente) {
  stato = statoEsistente;
  stato.turnoInCorso = false;
  stato.richiestaConoscenza = null;
  // Una partita iniziata veloce resta veloce anche dopo la ripresa (le partite di prima non hanno
  // nessuna modalita': sono normali).
  configPartita = configPerModalita(configPartita, stato.modalita);
  mostraBadgeModalita(stato.modalita);
  delete stato.salmoInCorso;   // una prova (COLLABORIAMO!) rimasta a meta' non esiste piu'
  if (stato.vincitore === undefined) stato.vincitore = null;

  // Ripristina anche la memoria di quali domande Conoscenza sono già
  // state chieste in questa partita, altrimenti dopo la ripresa si
  // rischia di riproporne una già fatta poco prima del riavvio.
  const conoscenzaGiaChieste = new Set(stato.conoscenzaChieste || []);
  mazzoConoscenza = { ...mazzoConoscenza, visteInQuestaPartita: new Set([...mazzoConoscenza.visteInQuestaPartita, ...conoscenzaGiaChieste]) };
  if (mazzoConoscenzaJunior) {
    mazzoConoscenzaJunior = { ...mazzoConoscenzaJunior, visteInQuestaPartita: new Set([...mazzoConoscenzaJunior.visteInQuestaPartita, ...conoscenzaGiaChieste]) };
  }

  document.getElementById('vista-lobby').classList.add('nascosta');
  document.getElementById('vista-gioco').classList.remove('nascosta');

  const coordinate = generaSpirale(RIGHE_TABELLONE, COLONNE_TABELLONE);
  disegnaTabellone(coordinate);

  document.getElementById('codice-partita-gioco').textContent = codicePartita;

  creaPedine();
  aggiornaProveInSospeso();

  configuraAscoltatoriDiPartita();
  annunciaTabellonePresente(codicePartita);
  await avviaSalmo();
  if (salmoModulo) salmoModulo.pulisciInRipresa(stato);   // toglie anche i resti da Firebase

  await pubblicaStato(codicePartita, stato);
  cicloDiGioco();
}

// Chiede se riprendere una partita trovata già in corso, con un
// countdown — se nessuno risponde in tempo, si riprende da soli
// (coerente con tutto il resto del gioco: mai una domanda che resta
// appesa senza risposta).
function chiediRipresaPartita(codice) {
  return new Promise(risolvi => {
    const overlay = document.getElementById('ripresa-overlay');
    const elCodice = document.getElementById('ripresa-codice');
    const elConto = document.getElementById('ripresa-countdown');
    const bottoneRiprendi = document.getElementById('ripresa-btn-riprendi');
    const bottoneNuova = document.getElementById('ripresa-btn-nuova');

    elCodice.textContent = codice;
    overlay.classList.remove('nascosta');

    let secondiRimasti = DURATA_COUNTDOWN_RIPRESA_S;
    elConto.textContent = `Riprendo automaticamente tra ${secondiRimasti}s`;

    let concluso = false;
    const concludi = risultato => {
      if (concluso) return;
      concluso = true;
      clearInterval(timer);
      overlay.classList.add('nascosta');
      bottoneRiprendi.removeEventListener('click', alRiprendi);
      bottoneNuova.removeEventListener('click', allaNuova);
      risolvi(risultato);
    };

    const timer = setInterval(() => {
      secondiRimasti--;
      elConto.textContent = `Riprendo automaticamente tra ${secondiRimasti}s`;
      if (secondiRimasti <= 0) concludi(true);
    }, 1000);

    const alRiprendi = () => concludi(true);
    const allaNuova = () => concludi(false);
    bottoneRiprendi.addEventListener('click', alRiprendi);
    bottoneNuova.addEventListener('click', allaNuova);
  });
}

async function avvia() {
  percorso = (await caricaJSON('dati/percorso.json')).celle;

  const override = await leggiConfigDaFirebase();
  configPartita = unisciConfig(CONFIG, override);

  const tutteLeCarteConoscenza = await leggiMazzoDaFirebase('conoscenza');
  const carteConoscenzaNormali = tutteLeCarteConoscenza.filter(c => !c.junior);
  const carteConoscenzaJunior = tutteLeCarteConoscenza.filter(c => c.junior);
  const memoriaRotazione = leggiMemoriaRotazione();

  const carteImprevisto = await leggiMazzoDaFirebase('imprevisto');
  const carteProva = await leggiMazzoDaFirebase('prova');

  numeroPartita = numeroNuovaPartita(memoriaRotazione);
  mazzoConoscenza = creaMazzoARotazione(carteConoscenzaNormali, memoriaRotazione);
  mazzoConoscenzaJunior = carteConoscenzaJunior.length > 0 ? creaMazzoARotazione(carteConoscenzaJunior, memoriaRotazione) : null;
  mazzoImprevisto = creaMazzo(carteImprevisto);
  mazzoProva = creaMazzo(carteProva);

  const codiceSalvato = localStorage.getItem(CHIAVE_PARTITA_ATTIVA);
  if (codiceSalvato) {
    // La persona ha scritto il codice di proposito (preparaRipresaDaCodice): niente domanda, e un limite di tempo piu' largo.
    let ripresaConfermata = false;
    try {
      ripresaConfermata = sessionStorage.getItem(CHIAVE_RIPRESA_CONFERMATA) === codiceSalvato;
      sessionStorage.removeItem(CHIAVE_RIPRESA_CONFERMATA);
    } catch (errore) { /* pazienza */ }
    let limiteRipresaMs = LIMITE_RIPRESA_MS;
    if (ripresaConfermata) {
      try {
        limiteRipresaMs = (await import('./ripresa-da-codice.js')).LIMITE_RIPRESA_DA_CODICE_MS;
      } catch (errore) { /* pazienza: resta il limite di sempre */ }
    }

    const statoSalvato = await leggiStatoUnaVolta(codiceSalvato);
    // Senza timestamp (partite salvate prima di questa modifica) la si tratta
    // come vecchia per prudenza, invece di riproporla alla cieca.
    const eta = statoSalvato ? Date.now() - (statoSalvato.ultimoAggiornamento || 0) : Infinity;
    const troppoVecchia = eta > limiteRipresaMs;
    if (statoSalvato && statoSalvato.vincitore == null && !troppoVecchia) {
      const giaAttivaAltrove = await tabellonePresente(codiceSalvato);
      if (!giaAttivaAltrove) {
        const vuoleRiprendere = ripresaConfermata ? true : await chiediRipresaPartita(codiceSalvato);
        if (vuoleRiprendere) {
          codicePartita = codiceSalvato;
          await riprendiPartitaEsistente(statoSalvato);
          return;
        }
      }
    }
    localStorage.removeItem(CHIAVE_PARTITA_ATTIVA);
  }

  codicePartita = generaCodicePartita();
  document.getElementById('codice-partita').textContent = codicePartita;
  mostraQrLobby(codicePartita);
  await iniziaLobby(codicePartita);

  annunciaTabellonePresente(codicePartita);

  avviaVistaLobby();
}

// Lo schermo del tabellone resta acceso finche' dura la partita (un tablet o un portatile lasciato fermo si
// spegne, e con lui si ferma la partita). E' lo stesso aiuto dei telefoni (salmo/schermo-acceso.js), caricato
// "a parte": se manca o il dispositivo non lo permette, il tabellone funziona come sempre.
let schermoAcceso = null;
import('./salmo/schermo-acceso.js')
  .then(modulo => {
    schermoAcceso = modulo.creaSchermoAcceso();
    schermoAcceso.accendi();
    // un tocco o un tasto sono occasioni per (ri)chiedere lo schermo acceso: alcuni dispositivi accettano solo cosi'
    const riprova = () => { try { schermoAcceso.riprova(); } catch (errore) { /* pazienza */ } };
    document.addEventListener('pointerdown', riprova, { passive: true });
    document.addEventListener('keydown', riprova);
  })
  .catch(errore => console.warn('Lo schermo sempre acceso non e\' disponibile', errore));

// L'avviso "nessuna connessione" (compare solo se il collegamento manca per qualche secondo). Moduli caricati "a parte".
Promise.all([import('./avviso-connessione.js'), import('./connessione.js')])
  .then(([avviso, connessione]) => avviso.avviaAvvisoConnessione({
    elemento: document.getElementById('avviso-connessione'),
    ascolta: connessione.ascoltaConnessione
  }))
  .catch(errore => console.warn('L\'avviso di connessione non e\' disponibile', errore));

avvia();
try { avviaDimensioneTesto(); } catch (errore) { console.warn('Pulsante A-/A+ non disponibile', errore); }
avviaMusica(); // primo tentativo, appena si apre la pagina — funziona solo per chi ha già familiarità col sito

const bottoneAudio = document.getElementById('btn-audio-toggle');
bottoneAudio.textContent = audioAttivo() ? '🔊' : '🔇';
bottoneAudio.addEventListener('click', () => {
  const attivo = alternaAudio();
  bottoneAudio.textContent = attivo ? '🔊' : '🔇';
});