// identita-telefono.js
// "Un giocatore, un telefono". Serve a non perdere il rientro in partita (chi chiude la pagina per
// sbaglio deve poter tornare dentro con un tocco) senza che qualcuno possa entrare come un altro
// giocatore per rispondere al posto suo.
//
// Le regole:
//  1. Il telefono si ricorda chi sei (nel browser, localStorage): riaprendo il link rientri da solo,
//     senza lista. Chi esce e rientra torna sempre se stesso.
//  2. Nella lista "Chi sei?" (che compare solo a un telefono che non si ricorda nessuno: un altro
//     browser, la navigazione privata, un telefono nuovo) non si puo' scegliere un giocatore che sta
//     gia' giocando collegato da un altro telefono.
//  3. Un giocatore gioca da un telefono solo: se entra da un altro, il vecchio si ferma. Il telefono
//     con cui ci si e' registrati ("il suo telefono") puo' sempre riprendersi il posto.
//  4. Il tabellone dice a tutti quando qualcuno passa a un altro telefono.
//
// Questo file non tocca ne' la pagina ne' Firebase: riceve i dati e decide. Cosi' si puo' provare con
// i test, senza aprire nessun browser.
//
// I dati su Firebase, per ogni giocatore: partite/<codice>/telefoni/<id> =
//   { proprietario: il telefono con cui si e' registrato, dispositivo: quello che sta giocando adesso,
//     sessione: la pagina (scheda) che sta giocando adesso, quando }
// Limite onesto: e' una protezione contro chi usa il gioco normalmente (aprire il link, scegliere un
// nome). Chi sa smontare una pagina web ha comunque altri modi per fare il furbo.

// BETA: chiave diversa da quella del gioco vero, cosi' i due non si scambiano la memoria del telefono.
export const CHIAVE_MEMORIA = 'corsa-cristiana-beta-telefono';
export const MASSIMO_PARTITE_RICORDATE = 10;
export const DURATA_RICORDO_MS = 3 * 24 * 60 * 60 * 1000;   // dopo 3 giorni una partita si dimentica

// ---------- codici a caso ----------

const LETTERE = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function codiceCasuale(lunghezza = 16) {
  let numeri;
  try {
    numeri = globalThis.crypto.getRandomValues(new Uint32Array(lunghezza));
  } catch (errore) {
    numeri = Array.from({ length: lunghezza }, () => Math.floor(Math.random() * 2 ** 32));
  }
  return Array.from(numeri, n => LETTERE[n % LETTERE.length]).join('');
}

// ---------- la memoria del telefono ----------
// { dispositivo: 'codice del telefono', partite: { ABCD: { quando, giocatori: [{ nome, id?, registrato? }] } } }
// registrato: true solo per il giocatore che si e' iscritto da QUESTO telefono (il suo telefono).
// Un giocatore preso dalla lista "Chi sei?" si ricorda (per rientrare da solo), ma senza registrato.

function memoriaVuota() {
  return { dispositivo: null, partite: {} };
}

export function leggiMemoria(archivio) {
  try {
    const grezza = JSON.parse(archivio.getItem(CHIAVE_MEMORIA));
    if (!grezza || typeof grezza !== 'object') return memoriaVuota();
    const dispositivo = typeof grezza.dispositivo === 'string' && /^[a-z0-9]{8,64}$/.test(grezza.dispositivo) ? grezza.dispositivo : null;
    const partite = {};
    if (grezza.partite && typeof grezza.partite === 'object') {
      for (const [codice, voce] of Object.entries(grezza.partite)) {
        if (!voce || !Array.isArray(voce.giocatori)) continue;
        const giocatori = voce.giocatori
          .filter(g => g && typeof g.nome === 'string' && g.nome !== '')
          .map(g => ({
            nome: g.nome,
            ...(g.id !== undefined && g.id !== null && String(g.id) !== '' ? { id: String(g.id) } : {}),
            ...(g.registrato === true ? { registrato: true } : {})
          }));
        partite[codice] = { quando: Number(voce.quando) || 0, giocatori };
      }
    }
    return { dispositivo, partite };
  } catch (errore) {
    return memoriaVuota();      // niente memoria (navigazione privata, dati cancellati...): si va avanti senza
  }
}

function salvaMemoria(archivio, memoria) {
  try {
    archivio.setItem(CHIAVE_MEMORIA, JSON.stringify(memoria));
  } catch (errore) { /* memoria piena o bloccata: pazienza, si va avanti senza */ }
}

// Il codice di questo telefono: lo stesso finche' il browser non viene ripulito.
export function identitaDispositivo(archivio) {
  const memoria = leggiMemoria(archivio);
  if (memoria.dispositivo) return memoria.dispositivo;
  memoria.dispositivo = codiceCasuale();
  salvaMemoria(archivio, memoria);
  return memoria.dispositivo;
}

// Tiene solo le partite recenti, al massimo MASSIMO_PARTITE_RICORDATE.
function sfoltisci(partite, adesso) {
  const recenti = Object.entries(partite)
    .filter(([, voce]) => adesso - voce.quando < DURATA_RICORDO_MS)
    .sort((a, b) => b[1].quando - a[1].quando)
    .slice(0, MASSIMO_PARTITE_RICORDATE);
  return Object.fromEntries(recenti);
}

// Ricorda che questo telefono gioca come { nome, id? } nella partita `codice`.
// registrato: true se ci si e' appena iscritti da qui. Un giocatore gia' ricordato si aggiorna (l'id
// arriva quando la partita comincia), senza mai perdere il segno "registrato".
export function ricordaGiocatore(archivio, codice, { nome, id, registrato }, adesso = Date.now()) {
  if (!codice || typeof nome !== 'string' || nome === '') return;
  const memoria = leggiMemoria(archivio);
  if (!memoria.dispositivo) memoria.dispositivo = codiceCasuale();
  const voce = memoria.partite[codice] || { quando: adesso, giocatori: [] };
  const idTesto = id !== undefined && id !== null ? String(id) : undefined;
  const gia = voce.giocatori.find(g => (idTesto !== undefined && g.id === idTesto) || g.nome === nome);
  if (gia) {
    gia.nome = nome;
    if (idTesto !== undefined) gia.id = idTesto;
    if (registrato === true) gia.registrato = true;
  } else {
    voce.giocatori.push({ nome, ...(idTesto !== undefined ? { id: idTesto } : {}), ...(registrato === true ? { registrato: true } : {}) });
  }
  voce.quando = adesso;
  memoria.partite[codice] = voce;
  memoria.partite = sfoltisci(memoria.partite, adesso);
  salvaMemoria(archivio, memoria);
}

export function giocatoriRicordati(archivio, codice) {
  const voce = leggiMemoria(archivio).partite[codice];
  return voce ? voce.giocatori : [];
}

// Dopo "Abbandona partita": questo telefono non e' piu' quel giocatore.
export function dimenticaGiocatore(archivio, codice, { nome, id }) {
  const memoria = leggiMemoria(archivio);
  const voce = memoria.partite[codice];
  if (!voce) return;
  const idTesto = id !== undefined && id !== null ? String(id) : undefined;
  voce.giocatori = voce.giocatori.filter(g => !((idTesto !== undefined && g.id === idTesto) || g.nome === nome));
  if (voce.giocatori.length === 0) delete memoria.partite[codice];
  salvaMemoria(archivio, memoria);
}

// ---------- le decisioni ----------

// Il giocatore della partita corrisponde a quello ricordato? Per id se lo conosciamo, se no per nome
// (i nomi in una partita sono tutti diversi: il tabellone non ne accetta due uguali).
function corrisponde(ricordato, giocatore) {
  if (ricordato.id !== undefined) return ricordato.id === String(giocatore.id);
  return ricordato.nome === giocatore.nome;
}

// Firebase puo' restituire un elenco al posto di un oggetto (quando gli id sono 0, 1, 2...): qui
// si legge allo stesso modo.
function voceDi(raccolta, id) {
  if (!raccolta || typeof raccolta !== 'object') return undefined;
  const voce = raccolta[id];
  return voce === null ? undefined : voce;
}

// Questo telefono puo' entrare come quel giocatore?
//   dispositivo:   il codice di questo telefono
//   registratoQui: ci si e' iscritti con quel giocatore proprio da questo telefono
//   telefono:      partite/<codice>/telefoni/<id> (o niente, se nessuno l'ha ancora preso)
//   presente:      quel giocatore risulta collegato adesso (da un telefono qualunque)
// Restituisce { ok: true, diventaProprietario } oppure { ok: false, motivo }.
export function puoEntrareCome({ dispositivo, registratoQui, telefono, presente, abbandonato }) {
  if (abbandonato) return { ok: false, motivo: 'abbandonato' };
  const proprietario = telefono && typeof telefono.proprietario === 'string' ? telefono.proprietario : null;
  // Il suo telefono: puo' sempre tornare, anche se qualcuno sta giocando al posto suo.
  if (proprietario && proprietario === dispositivo) return { ok: true, diventaProprietario: false };
  if (!proprietario && registratoQui) return { ok: true, diventaProprietario: true };
  // Lo stesso telefono che lo stava gia' usando (una scheda riaperta).
  if (telefono && telefono.dispositivo === dispositivo) return { ok: true, diventaProprietario: false };
  // Un altro telefono: solo se quel giocatore adesso non e' collegato.
  if (presente) return { ok: false, motivo: 'gia-collegato' };
  return { ok: true, diventaProprietario: false };
}

// Che cosa mostrare a un telefono che rientra in una partita gia' cominciata.
// Restituisce { automatico, voci }:
//   automatico: il giocatore con cui rientrare subito (il telefono se ne ricorda uno solo), o null;
//   voci: la lista "Chi sei?" — [{ giocatore, disponibile, motivo }], da mostrare se non c'e'
//         automatico o se il rientro automatico non riesce. Un telefono che si ricorda qualcuno vede
//         solo i suoi (uno, o piu' se due persone giocano dallo stesso telefono), non tutti.
export function sceltaRientro({ giocatori, ricordati, telefoni, presenza, dispositivo }) {
  const elenco = Array.isArray(giocatori) ? giocatori.filter(Boolean) : [];
  const miei = elenco.filter(g => !g.abbandonato && (ricordati || []).some(r => corrisponde(r, g)));
  const daMostrare = miei.length > 0 ? miei : elenco;
  const voci = daMostrare.map(giocatore => {
    const esito = valutaPerGiocatore({ giocatore, ricordati, telefoni, presenza, dispositivo });
    return { giocatore, disponibile: esito.ok, motivo: esito.ok ? null : esito.motivo };
  });
  return { automatico: miei.length === 1 ? miei[0] : null, voci };
}

// puoEntrareCome, partendo dai dati come arrivano (la memoria del telefono e i nodi di Firebase).
export function valutaPerGiocatore({ giocatore, ricordati, telefoni, presenza, dispositivo }) {
  const registratoQui = (ricordati || []).some(r => r.registrato === true && corrisponde(r, giocatore));
  return puoEntrareCome({
    dispositivo,
    registratoQui,
    telefono: voceDi(telefoni, giocatore.id),
    presente: voceDi(presenza, giocatore.id) === true,
    abbandonato: giocatore.abbandonato === true
  });
}

// Questa pagina e' ancora quella che gioca? (Se no, un altro telefono, o un'altra scheda, ha preso il posto.)
export function sonoAncoraIo(telefono, sessione) {
  return !telefono || typeof telefono.sessione !== 'string' || telefono.sessione === sessione;
}

// Per il tabellone: quali giocatori sono appena passati a un telefono che NON e' il loro.
// prima/dopo: partite/<codice>/telefoni in due momenti. Restituisce gli id (come testo).
// Rientrare dal proprio telefono, o riaprire la pagina sullo stesso telefono, non si annuncia.
export function cambiDaAnnunciare(prima, dopo) {
  if (!dopo || typeof dopo !== 'object') return [];
  const ids = [];
  for (const id of Object.keys(dopo)) {
    const nuovo = voceDi(dopo, id);
    if (!nuovo || typeof nuovo.dispositivo !== 'string') continue;
    const vecchio = voceDi(prima, id);
    if (vecchio && vecchio.dispositivo === nuovo.dispositivo) continue;   // stesso telefono di prima
    if (nuovo.dispositivo === nuovo.proprietario) continue;              // e' tornato sul suo telefono
    ids.push(String(id));
  }
  return ids;
}
