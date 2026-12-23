// giocatore-ui.js
// La pagina del telefono: entra in una partita con un codice. Se la
// partita non è ancora iniziata, scrivi il tuo nome, scegli un colore ed
// eventualmente la modalità junior. Se invece è già in corso (per
// esempio dopo un refresh accidentale della pagina), ti viene chiesto
// semplicemente chi sei tra i giocatori già dentro — nessuna nuova
// registrazione, rientri direttamente dove eri rimasto.
// "Un giocatore, un telefono" (identita-telefono.js): il telefono si ricorda
// chi sei e ti fa rientrare da solo; nella lista "Chi sei?" chi sta già
// giocando da un altro telefono non si può scegliere; e se un giocatore
// passa a un altro telefono, questo si ferma.

import { raccogliRisposta } from './risposta-ui.js';
import { proveSospeseDegliAltri } from './prove-sospese.js';
import { PALETTE, NOMI_COLORI } from './colori.js';
import { mostraVerdettoSulTelefono, chiudiAvvisoSeAperto } from './verdetto-telefono-ui.js';
import { codiceDalLink } from './link-partita.js';
import { testoSicuro, coloreSicuro } from './testo-sicuro.js';
import { etichettaPosizione } from './regole.js';
import {
  identitaDispositivo,
  codiceCasuale,
  ricordaGiocatore,
  giocatoriRicordati,
  dimenticaGiocatore,
  sceltaRientro,
  valutaPerGiocatore,
  sonoAncoraIo
} from './identita-telefono.js';

import {
  verificaPartitaEsiste,
  leggiLobbyUnaVolta,
  leggiStatoUnaVolta,
  ascoltaLobby,
  unisciti,
  ascoltaStato,
  inviaIntenzioneDado,
  inviaIntenzioneRisposta,
  impostaPresenza,
  ascoltaPresenza,
  leggiTelefoniEPresenza,
  occupaGiocatore,
  ascoltaTelefono,
  ascoltaTelefoni,
  richiediAbbandono,
  tabellonePresente,
  oraServer
} from './sincronizzazione.js';

let codicePartita = null;
let mioNome = null;
let mioId = null;
let ultimoEventoVisto = null;
let ultimoVerdettoVisto = null;
let richiestaIdGestita = null;
let richiestaIdCorrente = null;
let annullaRispostaCorrente = null;
let inArrivoScadenzaGestita = null;
let timerInArrivo = null;
// COLLABORIAMO! (Salmo 133:1): il modulo della prova si carica "a parte". Se
// non si carica, o si rompe, il telefono funziona come sempre.
let salmoTelefono = null;
let ultimoStatoRicevuto = null;

// "Un giocatore, un telefono": il codice di questo telefono (resta lo stesso finche' il browser non
// viene ripulito), quello di questa pagina (cambia a ogni apertura), e come smettere di ascoltare
// quando un altro telefono prende il posto di questo giocatore.
const archivio = archivioDelTelefono();
const dispositivo = identitaDispositivo(archivio);
const sessione = codiceCasuale();
let mioGiocatore = null;
let fermaPresenza = null;
let fermaStato = null;
let fermaControlloTelefono = null;
let fermaListaRientro = null;
let rientroInCorso = false;

// localStorage, se il browser lo permette; se no una memoria che dura finche' la pagina resta aperta.
function archivioDelTelefono() {
  try {
    if (globalThis.localStorage) return globalThis.localStorage;
  } catch (errore) { /* bloccato dal browser */ }
  const finta = new Map();
  return { getItem: chiave => (finta.has(chiave) ? finta.get(chiave) : null), setItem: (chiave, valore) => finta.set(chiave, String(valore)) };
}

async function avviaSalmoTelefono() {
  if (salmoTelefono) return;
  try {
    const modulo = await import('./salmo/telefono-salmo.js');
    modulo.inizializza({ codicePartita, mioId });
    salmoTelefono = modulo;
    if (ultimoStatoRicevuto) modulo.aggiorna(ultimoStatoRicevuto);
  } catch (errore) {
    console.warn('COLLABORIAMO! non disponibile su questo telefono', errore);
  }
}

// Recensione di fine partita (stelline + commento): il modulo si carica "a parte", solo quando la partita
// e' finita. Se non si carica, o si rompe, il telefono funziona come sempre.
let recensioneAvviata = false;
let haAbbandonato = false;

function avviaRecensione(stato) {
  if (recensioneAvviata || haAbbandonato) return;
  recensioneAvviata = true;
  import('./recensioni.js')
    .then(modulo => modulo.proponiRecensione({ codicePartita, stato, mioId }))
    .catch(errore => console.warn('La recensione di fine partita non e\' disponibile', errore));
}

// Il suono dell'avviso (il file audio/avviso-marimba.mp3, breve, quando tocca a te o devi rispondere). Il modulo si
// carica "a parte" appena si apre la pagina: cosi' sblocca l'audio e scarica il file gia' ai primi tocchi (cerca
// partita, entra...) e, quando serve, e' pronto.
// Se non si carica, o si rompe, il telefono funziona come sempre (restano il lampeggio e la vibrazione).
// Questa promessa non fallisce mai: se il suono non c'e' vale null.
const suonoPronto = import('./suono-avviso.js')
  .then(modulo => {
    const suono = modulo.suonoDellaPagina();
    modulo.collegaPulsanteSuono(document.getElementById('btn-avviso-sonoro'), suono);
    return suono;
  })
  .catch(errore => {
    console.warn('Il suono dell\'avviso non e\' disponibile', errore);
    return null;
  });

// Comodita' del telefono: lo schermo resta acceso per tutta la partita e, quando tocca a te, il telefono
// vibra, il riquadro dello stato lampeggia e si sente un breve suono. Il modulo si carica "a parte": se non si
// carica, o si rompe, il telefono funziona come sempre.
let comodita = null;
let comoditaInCaricamento = false;
let partitaFinita = false;

async function avviaComodita() {
  if (comodita || comoditaInCaricamento || haAbbandonato || partitaFinita) return;
  comoditaInCaricamento = true;
  try {
    const modulo = await import('./comodita-telefono.js');
    const suono = await suonoPronto;
    if (haAbbandonato || partitaFinita) return;       // nel frattempo la partita e' finita o si e' abbandonata
    const nuova = modulo.creaComoditaTelefono({ suono });
    nuova.entraInPartita();
    comodita = nuova;
    if (ultimoStatoRicevuto && mioId !== null) nuova.aggiorna(ultimoStatoRicevuto, mioId);
    // ogni tocco e' un'occasione per (ri)chiedere di tenere acceso lo schermo (alcuni telefoni accettano solo cosi')
    document.addEventListener('pointerdown', () => { try { nuova.riprova(); } catch (errore) { /* pazienza */ } }, { passive: true });
  } catch (errore) {
    console.warn('Le comodita\' del telefono non sono disponibili', errore);
  } finally {
    comoditaInCaricamento = false;
  }
}

// Il codice della partita, in piccolo: serve se il tabellone va riavviato (si riprende scrivendo il codice).
function mostraCodicePartita() {
  const riga = document.getElementById('mio-codice');
  const valore = document.getElementById('mio-codice-valore');
  if (!riga || !valore) return;
  valore.textContent = codicePartita;
  riga.classList.remove('nascosta');
}

// L'avviso "nessuna connessione" (compare solo se il collegamento manca per qualche secondo). Moduli caricati "a parte".
Promise.all([import('./avviso-connessione.js'), import('./connessione.js')])
  .then(([avviso, connessione]) => avviso.avviaAvvisoConnessione({
    elemento: document.getElementById('avviso-connessione'),
    ascolta: connessione.ascoltaConnessione
  }))
  .catch(errore => console.warn('L\'avviso di connessione non e\' disponibile', errore));

document.getElementById('btn-cerca').addEventListener('click', cercaPartita);

async function cercaPartita() {
  const codice = document.getElementById('input-codice').value.trim().toUpperCase();
  const messaggio = document.getElementById('messaggio-ingresso');

  if (!codice) {
    messaggio.textContent = 'Scrivi prima il codice.';
    return;
  }

  messaggio.textContent = 'Cerco la partita...';
  const esiste = await verificaPartitaEsiste(codice);

  if (!esiste) {
    messaggio.textContent = '❌ Nessuna partita trovata con questo codice.';
    return;
  }

  const presente = await tabellonePresente(codice);
  if (!presente) {
    messaggio.textContent = '❌ Questa partita non è più attiva. Chiedi all\'organizzatore il codice aggiornato.';
    return;
  }

  const statoAttuale = await leggiStatoUnaVolta(codice);
  messaggio.textContent = '';
  codicePartita = codice;

  if (statoAttuale) {
    await mostraRientro(statoAttuale);
  } else {
    const lobby = await leggiLobbyUnaVolta(codice);
    // Iscritto da questo telefono e la partita non e' ancora cominciata (la pagina si e' chiusa in sala
    // d'attesa): si torna ad aspettare, senza iscriversi di nuovo.
    const iscritto = giocatoriRicordati(archivio, codice).find(r => r.registrato && lobby.some(g => g && g.nome === r.nome));
    if (iscritto) {
      mioNome = iscritto.nome;
      document.getElementById('passo-codice').classList.add('nascosta');
      entraInAttesa();
    } else {
      mostraModuloRegistrazione(lobby);
    }
  }
}

// La partita e' gia' cominciata. Se questo telefono si ricorda chi e', rientra da solo, senza lista.
// Se no chiede "Chi sei?", ma chi sta gia' giocando da un altro telefono non si puo' scegliere.
async function mostraRientro(statoAttuale) {
  document.getElementById('passo-codice').classList.add('nascosta');
  const { telefoni, presenza } = await leggiTelefoniEPresenza(codicePartita);
  const scelta = sceltaRientro({
    giocatori: statoAttuale.giocatori, ricordati: giocatoriRicordati(archivio, codicePartita), telefoni, presenza, dispositivo
  });
  if (scelta.automatico && await tentaRientro(scelta.automatico)) return;
  mostraSchermataRientro(statoAttuale);
}

// La lista "Chi sei?". Resta aggiornata da sola: quando un giocatore si scollega dal suo telefono
// (pagina chiusa, telefono spento), il suo nome si sblocca senza dover ricaricare.
function mostraSchermataRientro(statoAttuale) {
  document.getElementById('passo-codice').classList.add('nascosta');
  document.getElementById('passo-rientro').classList.remove('nascosta');
  if (fermaListaRientro) fermaListaRientro();

  let telefoni = {};
  let presenza = {};
  const disegna = () => {
    const { voci } = sceltaRientro({
      giocatori: statoAttuale.giocatori, ricordati: giocatoriRicordati(archivio, codicePartita), telefoni, presenza, dispositivo
    });
    const contenitore = document.getElementById('lista-rientro');
    contenitore.innerHTML = '';
    voci.forEach(({ giocatore: g, disponibile, motivo }) => {
      const bottone = document.createElement('button');
      bottone.type = 'button';
      bottone.className = 'bottone-rientro';
      bottone.innerHTML = `<span class="pallino-lista" style="background:${coloreSicuro(g.colore)}"></span><span>${testoSicuro(g.nome)}</span>`;
      if (disponibile) {
        bottone.addEventListener('click', () => sceltoDallaLista(g));
      } else {
        bottone.disabled = true;
        bottone.classList.add('bottone-rientro-occupato');
        const nota = document.createElement('span');
        nota.className = 'bottone-rientro-nota';
        nota.textContent = motivo === 'abbandonato' ? 'ha lasciato la partita' : '📱 sta già giocando da un altro telefono';
        bottone.appendChild(nota);
      }
      contenitore.appendChild(bottone);
    });
    const spiegazione = document.getElementById('nota-rientro');
    if (spiegazione) spiegazione.classList.toggle('nascosta', !voci.some(v => v.motivo === 'gia-collegato'));
  };

  const staccaTelefoni = ascoltaTelefoni(codicePartita, valore => { telefoni = valore; disegna(); });
  const staccaPresenza = ascoltaPresenza(codicePartita, valore => { presenza = valore; disegna(); });
  fermaListaRientro = () => { staccaTelefoni(); staccaPresenza(); fermaListaRientro = null; };
}

function mostraMessaggioRientro(testo) {
  const messaggio = document.getElementById('messaggio-rientro');
  if (messaggio) messaggio.textContent = testo;
}

async function sceltoDallaLista(giocatore) {
  mostraMessaggioRientro('');
  await tentaRientro(giocatore);
}

// Controlla (con i dati freschi di Firebase) che questo telefono possa entrare come quel giocatore, e se
// si' lo "occupa": da adesso il giocatore gioca da qui. Restituisce true se e' entrato.
async function tentaRientro(giocatore) {
  if (rientroInCorso) return false;
  rientroInCorso = true;
  try {
    const { telefoni, presenza } = await leggiTelefoniEPresenza(codicePartita);
    const esito = valutaPerGiocatore({ giocatore, ricordati: giocatoriRicordati(archivio, codicePartita), telefoni, presenza, dispositivo });
    if (!esito.ok) {
      mostraMessaggioRientro(esito.motivo === 'abbandonato'
        ? `${giocatore.nome} ha lasciato la partita.`
        : `📱 ${giocatore.nome} sta già giocando da un altro telefono.`);
      return false;
    }
    await occupaGiocatore(codicePartita, giocatore.id, { dispositivo, sessione, diventaProprietario: esito.diventaProprietario });
    ricordaGiocatore(archivio, codicePartita, { nome: giocatore.nome, id: giocatore.id });
    if (fermaListaRientro) fermaListaRientro();
    rientraComeGiocatore(giocatore);
    return true;
  } catch (errore) {
    console.warn('Rientro non riuscito', errore);
    mostraMessaggioRientro('❌ Qualcosa è andato storto, riprova.');
    return false;
  } finally {
    rientroInCorso = false;
  }
}

function rientraComeGiocatore(giocatore) {
  mioNome = giocatore.nome;
  mioId = giocatore.id;
  mioGiocatore = giocatore;
  richiestaIdGestita = null;   // se c'era una domanda a meta' (telefono ripreso dopo un cambio), si ripropone

  mostraMessaggioRientro('');
  document.getElementById('passo-rientro').classList.add('nascosta');
  document.getElementById('vista-altro-telefono').classList.add('nascosta');
  document.getElementById('gioco').classList.remove('nascosta');
  document.getElementById('mio-nome').textContent = mioNome;
  avviaPresenzaEControllo();
  avviaSalmoTelefono();
  mostraCodicePartita();
  avviaComodita();
  if (comodita) { try { comodita.entraInPartita(); } catch (errore) { /* pazienza */ } }

  if (fermaStato) fermaStato();
  fermaStato = ascoltaStato(codicePartita, aggiornaSchermo);
}

// "Sono qui" per il tabellone, e il controllo che nessun altro telefono abbia preso il posto di questo.
function avviaPresenzaEControllo() {
  if (fermaPresenza) fermaPresenza();
  fermaPresenza = impostaPresenza(codicePartita, mioId);
  if (fermaControlloTelefono) fermaControlloTelefono();
  fermaControlloTelefono = ascoltaTelefono(codicePartita, mioId, telefono => {
    if (!sonoAncoraIo(telefono, sessione)) passatoAunAltroTelefono(telefono);
  });
}

// Questo giocatore adesso gioca da un altro telefono (o da un'altra scheda): da qui non si gioca piu'.
// Se questo e' il suo telefono (quello con cui e' iniziata la partita) puo' riprendersi il posto.
function passatoAunAltroTelefono(telefono) {
  [fermaPresenza, fermaControlloTelefono, fermaStato].forEach(ferma => { if (ferma) ferma(); });
  fermaPresenza = null;
  fermaControlloTelefono = null;
  fermaStato = null;
  if (annullaRispostaCorrente) annullaRispostaCorrente();
  if (comodita) { try { comodita.esciDallaPartita(); } catch (errore) { /* pazienza */ } }

  const stessoTelefono = telefono && telefono.dispositivo === dispositivo;     // un'altra pagina aperta qui
  const eIlSuoTelefono = telefono && telefono.proprietario === dispositivo;
  const tornatoSulSuo = telefono && telefono.dispositivo === telefono.proprietario;
  document.getElementById('altro-telefono-titolo').textContent = stessoTelefono
    ? `📱 ${mioNome} è aperto in un'altra pagina di questo telefono`
    : `📱 ${mioNome} adesso gioca da un altro telefono`;
  document.getElementById('altro-telefono-testo').textContent = stessoTelefono
    ? 'Si gioca da una pagina sola: usa l\'altra, oppure tocca il pulsante per giocare da questa.'
    : eIlSuoTelefono
      ? 'Questo è il telefono con cui è iniziata la tua partita: se non hai cambiato telefono tu, tocca il pulsante e torni subito in gioco da qui (l\'altro si ferma).'
      : tornatoSulSuo
        ? `${mioNome} ha ripreso a giocare dal proprio telefono: da qui non si può più giocare.`
        : 'Da qui non si può più giocare.';
  const bottone = document.getElementById('btn-gioca-da-qui');
  bottone.textContent = stessoTelefono ? '📱 Gioca da questa pagina' : '📱 Gioca da questo telefono';
  bottone.classList.toggle('nascosta', !(eIlSuoTelefono || stessoTelefono));
  bottone.disabled = false;
  bottone.onclick = async () => {
    bottone.disabled = true;
    const rientrato = await tentaRientro(mioGiocatore);
    if (!rientrato) bottone.disabled = false;
  };
  document.getElementById('gioco').classList.add('nascosta');
  document.getElementById('vista-altro-telefono').classList.remove('nascosta');
}

function mostraModuloRegistrazione(lobby) {
  document.getElementById('passo-codice').classList.add('nascosta');
  document.getElementById('passo-registrazione').classList.remove('nascosta');

  const coloriPresi = new Set(lobby.map(g => g.colore));
  const contenitore = document.getElementById('scelta-colore');
  contenitore.innerHTML = '';
  let coloreScelto = null;

  NOMI_COLORI.forEach(colore => {
    const bottone = document.createElement('button');
    bottone.type = 'button';
    bottone.className = 'pallino-colore';
    bottone.style.backgroundColor = PALETTE[colore];
    bottone.title = colore;
    if (coloriPresi.has(colore)) {
      bottone.disabled = true;
      bottone.classList.add('colore-preso');
    } else {
      bottone.addEventListener('click', () => {
        document.querySelectorAll('.pallino-colore').forEach(b => b.classList.remove('selezionato'));
        bottone.classList.add('selezionato');
        coloreScelto = colore;
      });
    }
    contenitore.appendChild(bottone);
  });

  document.getElementById('btn-conferma-registrazione').onclick = async () => {
    const nome = document.getElementById('input-nome').value.trim();
    const junior = document.getElementById('input-junior').checked;
    const messaggioReg = document.getElementById('messaggio-registrazione');

    if (!nome) { messaggioReg.textContent = 'Scrivi il tuo nome.'; return; }
    if (!coloreScelto) { messaggioReg.textContent = 'Scegli un colore.'; return; }

    messaggioReg.textContent = '';
    const risultato = await unisciti(codicePartita, nome, coloreScelto, junior);

    if (!risultato.ok) {
      if (risultato.motivo === 'nome-preso') {
        messaggioReg.textContent = '❌ Questo nome è già stato scelto da qualcun altro. Provane un altro.';
      } else if (risultato.motivo === 'colore-preso') {
        messaggioReg.textContent = '❌ Qualcuno ha scelto questo colore un attimo prima di te. Scegline un altro.';
        const lobbyAggiornata = await leggiLobbyUnaVolta(codicePartita);
        mostraModuloRegistrazione(lobbyAggiornata);
      } else {
        messaggioReg.textContent = '❌ Qualcosa è andato storto, riprova.';
      }
      return;
    }

    mioNome = nome;
    ricordaGiocatore(archivio, codicePartita, { nome, registrato: true });   // questo e' il suo telefono
    entraInAttesa();
  };
}

function entraInAttesa() {
  document.getElementById('passo-registrazione').classList.add('nascosta');
  document.getElementById('vista-attesa').classList.remove('nascosta');
  document.getElementById('nome-in-attesa').textContent = mioNome;
  avviaComodita();      // anche in sala d'attesa: lo schermo spento farebbe uscire il telefono dalla partita

  ascoltaLobby(codicePartita, (lobby) => {
    document.getElementById('lista-attesa').innerHTML = lobby.map(g => `<li>${testoSicuro(g.nome)}</li>`).join('');
  });

  fermaStato = ascoltaStato(codicePartita, (stato) => {
    if (!stato) return;

    if (mioId === null) {
      const io = stato.giocatori.find(g => g && g.nome === mioNome);
      if (!io) return;
      mioId = io.id;
      mioGiocatore = io;
      // La partita comincia: questo telefono (quello dell'iscrizione) diventa "il suo telefono".
      ricordaGiocatore(archivio, codicePartita, { nome: mioNome, id: io.id, registrato: true });
      occupaGiocatore(codicePartita, mioId, { dispositivo, sessione, diventaProprietario: true })
        .catch(errore => console.warn('Non sono riuscito a segnare il telefono del giocatore', errore));
      document.getElementById('vista-attesa').classList.add('nascosta');
      document.getElementById('gioco').classList.remove('nascosta');
      document.getElementById('mio-nome').textContent = mioNome;
      avviaPresenzaEControllo();
      avviaSalmoTelefono();
      mostraCodicePartita();
    }

    aggiornaSchermo(stato);
  });
}

// "⏳ In sospeso": le prove ancora aperte degli altri giocatori, da tenere d'occhio. Compare solo se
// ce n'e' almeno una. I nomi e i testi entrano come testo semplice, mai come HTML.
function mostraProveDegliAltri(stato) {
  const contenitore = document.getElementById('altre-prove-sospese');
  if (!contenitore) return;
  const prove = proveSospeseDegliAltri(stato, mioId);
  contenitore.textContent = '';
  contenitore.classList.toggle('nascosta', prove.length === 0);
  if (prove.length === 0) return;
  const titolo = document.createElement('div');
  titolo.className = 'altre-prove-titolo';
  titolo.textContent = '⏳ In sospeso — tenete d\'occhio:';
  contenitore.appendChild(titolo);
  prove.forEach(({ nome, testo }) => {
    const riga = document.createElement('div');
    riga.className = 'altre-prove-riga';
    const chi = document.createElement('strong');
    chi.textContent = nome;
    riga.appendChild(chi);
    if (testo) riga.appendChild(document.createTextNode(`: ${testo}`));
    contenitore.appendChild(riga);
  });
}

function aggiornaSchermo(stato) {
  // COLLABORIAMO!: se c'e' una prova in corso, la sua schermata copre tutto.
  ultimoStatoRicevuto = stato;
  if (salmoTelefono) {
    try {
      salmoTelefono.aggiorna(stato);
    } catch (errore) {
      console.warn('COLLABORIAMO!: errore ignorato', errore);
    }
  }

  // Comodita': avvisa (vibrazione e lampeggio) quando la partita comincia a chiedere qualcosa a me.
  if (comodita) {
    try {
      comodita.aggiorna(stato, mioId);
    } catch (errore) {
      console.warn('Comodita del telefono: errore ignorato', errore);
    }
  }

  const bottoneDado = document.getElementById('btn-tira-dado');
  const statoTurno = document.getElementById('stato-turno');
  const notifica = document.getElementById('notifica-evento');
  const giocatoreDiTurno = stato.giocatori[stato.turnoDi];

  document.getElementById('mia-posizione').textContent = `Sei sulla casella ${etichettaPosizione(stato.giocatori[mioId].posizione)}`;

  // Targhetta "Partita veloce" (le partite di prima, o senza modalita', non hanno la targhetta)
  const elModalita = document.getElementById('mia-modalita');
  if (elModalita) elModalita.classList.toggle('nascosta', stato.modalita !== 'veloce');

  const elProvaSospesa = document.getElementById('mia-prova-sospesa');
  const mioProvaSospesa = stato.giocatori[mioId].provaInSospeso;
  if (mioProvaSospesa) {
    elProvaSospesa.textContent = `⏳ Prova in corso: ${mioProvaSospesa.testo}`;
    elProvaSospesa.classList.remove('nascosta');
  } else {
    elProvaSospesa.classList.add('nascosta');
  }

  mostraProveDegliAltri(stato);

  if (stato.vincitore != null) {
    const vincitore = stato.giocatori[stato.vincitore];
    statoTurno.textContent = `🏆 Ha vinto ${vincitore.nome}!`;
    bottoneDado.classList.add('nascosta');
    partitaFinita = true;
    if (comodita) { try { comodita.esciDallaPartita(); } catch (errore) { /* pazienza */ } }   // lo schermo torna a spegnersi da solo
    avviaRecensione(stato);
    return;
  }

  const richiesta = stato.richiestaConoscenza;
  const staRispondendoIo = richiesta && richiesta.giocatoreId === mioId;

  if (richiestaIdCorrente !== null && (!richiesta || richiesta.id !== richiestaIdCorrente) && annullaRispostaCorrente) {
    annullaRispostaCorrente();
  }

  const inArrivo = stato.conoscenzaInArrivo;
  gestisciConoscenzaInArrivo(inArrivo && inArrivo.giocatoreId === mioId ? inArrivo : null);

  if (staRispondendoIo) {
    bottoneDado.classList.add('nascosta');
    statoTurno.textContent = '';
    gestisciRichiestaConoscenza(richiesta);
  } else if (stato.turnoDi === mioId && stato.giocatori[mioId].provaInSospeso) {
    statoTurno.textContent = '⏳ Hai una prova in sospeso — aspetta che venga risolta sul tabellone...';
    bottoneDado.classList.add('nascosta');
  } else if (stato.turnoDi === mioId && stato.turnoInCorso) {
    statoTurno.textContent = '';
    bottoneDado.classList.add('nascosta');
  } else if (stato.turnoDi === mioId) {
    statoTurno.textContent = '🎲 Tocca a te!';
    bottoneDado.classList.remove('nascosta');
    chiudiAvvisoSeAperto();
  } else {
    statoTurno.textContent = `In attesa di ${giocatoreDiTurno.nome}...`;
    bottoneDado.classList.add('nascosta');
  }

  const evento = stato.ultimoEvento;
  if (evento && evento.giocatoreId === mioId && evento.id !== ultimoEventoVisto) {
    ultimoEventoVisto = evento.id;
    if (evento.tipo === 'IMPREVISTO') {
      notifica.textContent = '⚡ Hai pescato un Imprevisto!';
      setTimeout(() => { notifica.textContent = ''; }, 4000);
    }
  }

  const verdetto = stato.ultimoVerdetto;
  if (verdetto && verdetto.giocatoreId === mioId && verdetto.id !== ultimoVerdettoVisto) {
    ultimoVerdettoVisto = verdetto.id;
    // Il pannello del verdetto (con l'eventuale pulsante Approfondisci) vive
    // in verdetto-telefono-ui.js.
    mostraVerdettoSulTelefono(verdetto.corretta, verdetto.linkApprofondimento);
  }
}

function gestisciConoscenzaInArrivo(inArrivo) {
  const chiave = inArrivo ? inArrivo.scadenza : null;
  if (chiave === inArrivoScadenzaGestita) return;
  inArrivoScadenzaGestita = chiave;

  if (timerInArrivo) {
    clearInterval(timerInArrivo);
    timerInArrivo = null;
  }

  const area = document.getElementById('area-conoscenza-in-arrivo');
  if (!inArrivo) {
    area.classList.add('nascosta');
    return;
  }

  const elConto = document.getElementById('conoscenza-in-arrivo-countdown');
  const aggiorna = () => {
    const restanti = Math.max(0, Math.round((inArrivo.scadenza - oraServer()) / 1000));
    elConto.textContent = `👀 Preparati a rispondere tra: ${restanti}s`;
    if (restanti <= 0 && timerInArrivo) {
      clearInterval(timerInArrivo);
      timerInArrivo = null;
    }
  };
  aggiorna();
  timerInArrivo = setInterval(aggiorna, 1000);
  area.classList.remove('nascosta');
}

function gestisciRichiestaConoscenza(richiesta) {
  if (richiesta.id === richiestaIdGestita) return;
  richiestaIdGestita = richiesta.id;
  chiudiAvvisoSeAperto();
  rispondiAConoscenza(richiesta);
}

async function rispondiAConoscenza(richiesta) {
  richiestaIdCorrente = richiesta.id;

  document.getElementById('domanda-conoscenza').textContent = richiesta.domanda;
  document.getElementById('area-domanda-conoscenza').classList.remove('nascosta');

  const elConto = document.getElementById('conoscenza-countdown');
  let timerConto = null;

  if (richiesta.scadenza) {
    const aggiornaConto = () => {
      const restanti = Math.max(0, Math.round((richiesta.scadenza - oraServer()) / 1000));
      elConto.textContent = `⏱️ ${restanti}s per rispondere`;
      elConto.classList.toggle('conoscenza-countdown-urgente', restanti <= 15);
    };
    aggiornaConto();
    timerConto = setInterval(aggiornaConto, 1000);
  }

  const cartaFinta = { tipo: richiesta.tipo, minimoRichiesto: richiesta.minimoRichiesto, opzioni: richiesta.opzioni };

  const rispostaUtente = raccogliRisposta(cartaFinta);
  const scaduta = new Promise(risolvi => {
    annullaRispostaCorrente = () => risolvi('__SCADUTA__');
  });

  const risultato = await Promise.race([rispostaUtente, scaduta]);

  if (timerConto) clearInterval(timerConto);
  document.getElementById('area-domanda-conoscenza').classList.add('nascosta');
  document.getElementById('risposta-area').classList.add('nascosta');
  annullaRispostaCorrente = null;
  richiestaIdCorrente = null;

  if (risultato === '__SCADUTA__') {
    return;
  }

  document.getElementById('stato-turno').textContent = 'Risposta inviata! In attesa del tabellone...';
  inviaIntenzioneRisposta(codicePartita, mioId, risultato);
}

document.getElementById('btn-tira-dado').addEventListener('click', () => {
  document.getElementById('btn-tira-dado').classList.add('nascosta');
  document.getElementById('stato-turno').textContent = 'Tirato! In attesa del tabellone...';
  inviaIntenzioneDado(codicePartita, mioId);
});


document.getElementById('btn-abbandona').addEventListener('click', async () => {
  const conferma = confirm('Sei sicuro di voler abbandonare la partita? Non potrai più giocare in questa partita.');
  if (!conferma) return;

  await richiediAbbandono(codicePartita, mioId);
  haAbbandonato = true;   // chi ha lasciato la partita non riceve la richiesta di recensione
  dimenticaGiocatore(archivio, codicePartita, { nome: mioNome, id: mioId });   // questo telefono non e' piu' quel giocatore
  if (fermaControlloTelefono) { fermaControlloTelefono(); fermaControlloTelefono = null; }
  if (comodita) { try { comodita.esciDallaPartita(); } catch (errore) { /* pazienza */ } }

  document.getElementById('gioco').classList.add('nascosta');
  document.getElementById('messaggio-abbandonato').classList.remove('nascosta');
});

// Pagina aperta dal QR del tabellone (o da un link con ?codice=ABCD): il codice e' gia' scritto e la
// ricerca parte da sola. Se il link non ha un codice valido non cambia niente: si scrive a mano come sempre.
const codiceDelLink = codiceDalLink(location.search);
if (codiceDelLink) {
  document.getElementById('input-codice').value = codiceDelLink;
  cercaPartita();
}
