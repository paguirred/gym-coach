// Voz grabada del entrenador: reproduce frases desde /audio/voz.mp3 con Web
// Audio, para que la música de otras apps baje y siga (ver sonido.js).
// El archivo y su índice los genera herramientas/voz/generar.py.

import { contextoAudio, contextoListo } from "./sonido.js";
import { piezas } from "./voz-texto.js";

const PAUSA_CORTA = 0.04;  // entre piezas de una misma frase (s)
const PAUSA_LARGA = 0.22;  // en comas y puntos (s)
// Márgenes al recortar cada pieza del archivo (s). El del final es mayor
// porque algunos decodificadores de MP3 desplazan el audio ~50 ms.
const MARGEN_INICIO = 0.03;
const MARGEN_FIN = 0.08;

let indice = null;   // { clave: [inicio, duración] }
let buffer = null;   // AudioBuffer con todas las piezas
let bufferCtx = null; // contexto con que se decodificó
let bytes = null;    // copia del MP3, por si hay que decodificar en un contexto nuevo
let carga = null;    // promesa de carga en curso
let sonando = [];    // fuentes en reproducción (para poder callar)
let fin = null;      // temporizador del aviso de término
let generacion = 0;  // sube al callar: lo anterior ya no avisa que terminó

// Descarga y decodifica la voz una sola vez (queda en caché para usar sin señal).
export function precargarVoz() {
  if (carga) return carga;
  carga = (async () => {
    const c = contextoAudio();
    if (!c) throw new Error("sin Web Audio");
    const [idx, datos] = await Promise.all([
      fetch("/audio/voz.json").then((r) => { if (!r.ok) throw new Error("voz.json " + r.status); return r.json(); }),
      fetch("/audio/voz.mp3").then((r) => { if (!r.ok) throw new Error("voz.mp3 " + r.status); return r.arrayBuffer(); }),
    ]);
    bytes = datos.slice(0);
    buffer = await decodificar(c, datos);
    bufferCtx = c;
    indice = idx.piezas;
    return true;
  })().catch((e) => { console.warn("Voz grabada no disponible:", e); carga = null; return false; });
  return carga;
}

function decodificar(c, datos) {
  return new Promise((ok, mal) => c.decodeAudioData(datos, ok, mal));
}

export function callarGrabado() {
  generacion++;
  for (const s of sonando) { try { s.stop(); } catch (_) {} }
  sonando = [];
  if (fin) { clearTimeout(fin); fin = null; }
}

// Intenta decir `texto` con la voz grabada. Llama `alTerminar` al final (no
// si otra frase la interrumpe). `vigente()` dice si todavía corresponde
// hablar: mientras se carga el audio puede haber llegado otra frase.
// Devuelve una promesa: true si lo dijo (o ya no corresponde), false si no
// se puede (sin audio o con palabras no grabadas) y hay que usar otra voz.
export async function hablarGrabado(texto, alTerminar, vigente = () => true) {
  const listo = indice ? true : await precargarVoz();
  if (!vigente()) return true;
  if (!listo || !buffer) return false;
  const plan = piezas(texto, indice);
  if (!plan || !plan.length) {
    console.warn("Frase sin grabar, se usa la voz del sistema:", texto);
    return false;
  }
  // Audio despierto y con el reloj andando (si no, se usa la otra voz).
  const c = await contextoListo();
  if (!vigente()) return true;
  if (!c) return false;
  if (c !== bufferCtx) {
    // Se reinició el audio: se decodifica de nuevo para el contexto nuevo.
    try { buffer = await decodificar(c, bytes.slice(0)); bufferCtx = c; } catch (_) { return false; }
    if (!vigente()) return true;
  }

  callarGrabado();
  const miGeneracion = generacion;
  let t = c.currentTime + 0.05;
  let ultima = null;
  const mias = [];
  for (const p of plan) {
    if (p.pausa) { t += PAUSA_LARGA - PAUSA_CORTA; continue; }
    const [ini, dur] = indice[p.clave];
    const desde = Math.max(0, ini - MARGEN_INICIO);
    const largo = dur + MARGEN_INICIO + MARGEN_FIN;
    const fuente = c.createBufferSource();
    fuente.buffer = buffer;
    fuente.connect(c.destination);
    fuente.start(t, desde, largo);
    sonando.push(fuente);
    mias.push(fuente);
    ultima = fuente;
    t += largo + PAUSA_CORTA;
  }
  const total = t - c.currentTime;
  let avisado = false;
  const terminar = (porTiempo) => {
    if (avisado) return;
    avisado = true;
    // Si se acabó el tiempo sin que terminara, el audio se trabó: se cancela
    // lo pendiente para que no suene todo junto cuando se destrabe.
    if (porTiempo) for (const f of mias) { try { f.stop(); } catch (_) {} }
    if (miGeneracion !== generacion) return; // la interrumpió otra frase
    sonando = [];
    fin = null;
    alTerminar?.();
  };
  if (ultima) ultima.onended = () => terminar(false);
  fin = setTimeout(() => terminar(true), total * 1000 + 600); // respaldo si onended no llega
  return true;
}
