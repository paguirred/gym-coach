// Audio propio de la app (voz grabada y pitidos), compartido por todos.
//
// En iPhone, la voz del sistema (speechSynthesis) DETIENE la música de otras
// apps. El audio que reproduce la app misma con Web Audio, en cambio, obedece
// navigator.audioSession: con "transient" la música baja y sigue sonando.
// Por eso todo sonido de la app pasa por este contexto.

let ctx = null;

// Pide al teléfono compartir el audio con la música (Safari 16.4+).
// Hay que fijarlo ANTES de crear el contexto de audio.
export function compartirAudioConMusica() {
  try {
    if (navigator.audioSession && navigator.audioSession.type !== "transient") {
      navigator.audioSession.type = "transient";
    }
  } catch (_) { /* sin soporte: queda el comportamiento del sistema */ }
}

export function contextoAudio() {
  compartirAudioConMusica();
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  return ctx;
}

const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ¿Avanza de verdad el reloj del audio? En iPhone a veces queda "running"
// pero CONGELADO: lo que se programa no suena y, cuando el reloj vuelve a
// andar, suena todo junto. Se mide en el momento (0,15 s) contra el reloj real.
async function relojAvanza(c) {
  const t0 = c.currentTime, p0 = performance.now();
  await espera(150);
  return c.currentTime - t0 > ((performance.now() - p0) / 1000) * 0.5;
}

async function despierto(c) {
  if (c.state !== "running") await Promise.race([c.resume().catch(() => {}), espera(400)]);
  return c.state === "running" && (await relojAvanza(c));
}

// Devuelve un contexto que de verdad suena, o null si no se pudo (entonces
// quien llama usa otra voz para no quedar en silencio).
let revisando = null;
export function contextoListo() {
  if (revisando) return revisando;
  revisando = (async () => {
    let c = contextoAudio();
    if (!c) return null;
    if (await despierto(c)) return c;
    // 1) Pausar y reanudar suele destrabarlo.
    try { await Promise.race([c.suspend(), espera(300)]); } catch (_) {}
    if (await despierto(c)) return c;
    // 2) Si no, un contexto nuevo.
    try { c.close(); } catch (_) {}
    ctx = null;
    c = contextoAudio();
    if (c && (await despierto(c))) return c;
    return null;
  })().finally(() => { revisando = null; });
  return revisando;
}

// iPhone solo deja sonar el audio después de un toque del usuario: cada toque
// (y volver a la app) despierta el audio y revisa que el reloj ande.
let ultimoToque = 0;
function despertar() {
  const c = contextoAudio();
  if (c && c.state !== "running") c.resume().catch(() => {});
  if (performance.now() - ultimoToque > 2000) { ultimoToque = performance.now(); contextoListo(); }
}
for (const ev of ["pointerdown", "touchend", "keydown"]) {
  window.addEventListener(ev, despertar, { passive: true, capture: true });
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && ctx) contextoListo();
});
