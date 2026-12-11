// Editor de recorte: muestra la foto con el cuadrilatero del documento y deja ajustarlo con
// 4 asas de esquina y 4 asas de lado (el lado se mueve en paralelo y sus esquinas se deslizan por
// los lados vecinos). Lupa durante el arrastre, teclado (flechas; Mayus = x10) y tactil.
import { esConvexo, marcoCompleto, medioLado, moverEsquina, moverLado } from "./geometria.js";

const SVG = "http://www.w3.org/2000/svg";
const NOMBRES_ESQUINA = ["superior izquierda", "superior derecha", "inferior derecha", "inferior izquierda"];
const NOMBRES_LADO = ["superior", "derecho", "inferior", "izquierdo"];
const LUPA_LADO = 132;   // px de pantalla
const LUPA_ZOOM = 3;     // aumento respecto a la vista

/**
 * Recorta la ventana de origen (sx, sy, sw, sh) a una imagen de ancho x alto. Devuelve la parte
 * valida y su desplazamiento (dx, dy) dentro de la ventana, en px de imagen; null si no hay nada.
 */
export function recorteFuente(sx, sy, sw, sh, ancho, alto) {
  const x0 = Math.max(0, sx), y0 = Math.max(0, sy);
  const x1 = Math.min(ancho, sx + sw), y1 = Math.min(alto, sy + sh);
  if (x1 <= x0 || y1 <= y0) return null;
  return { sx: x0, sy: y0, sw: x1 - x0, sh: y1 - y0, dx: x0 - sx, dy: y0 - sy };
}

function nodo(tipo, atributos = {}, padre = null) {
  const n = document.createElementNS(SVG, tipo);
  for (const [k, v] of Object.entries(atributos)) n.setAttribute(k, v);
  if (padre) padre.appendChild(n);
  return n;
}

export class EditorRecorte {
  /**
   * @param {HTMLElement} contenedor  elemento con tamano definido (el editor lo ocupa entero)
   * @param {{onCambio?: (esquinas:number[][]) => void}} opciones
   */
  constructor(contenedor, opciones = {}) {
    this.contenedor = contenedor;
    this.onCambio = opciones.onCambio || (() => {});
    this.imagen = null;
    this.esquinas = null;
    this.escala = 1;
    this.desplazamiento = [0, 0];

    contenedor.classList.add("editor-recorte");
    this.lienzo = document.createElement("canvas");
    this.lienzo.className = "editor-foto";
    this.lienzo.setAttribute("aria-hidden", "true");
    this.svg = nodo("svg", { class: "editor-capa" });
    this.lupa = document.createElement("canvas");
    this.lupa.className = "editor-lupa";
    this.lupa.setAttribute("aria-hidden", "true");
    contenedor.append(this.lienzo, this.svg, this.lupa);

    this.sombra = nodo("path", { class: "editor-sombra", "fill-rule": "evenodd" }, this.svg);
    this.contorno = nodo("polygon", { class: "editor-contorno" }, this.svg);
    this.asas = [];
    for (let i = 0; i < 4; i++) this.asas.push(this.#crearAsa("lado", i));
    for (let i = 0; i < 4; i++) this.asas.push(this.#crearAsa("esquina", i));

    this.observador = new ResizeObserver(() => this.#maquetar());
    this.observador.observe(contenedor);
  }

  /** @param {CanvasImageSource & {width:number,height:number}} imagen  @param {number[][]=} esquinas */
  cargar(imagen, esquinas) {
    this.imagen = imagen;
    this.ancho = imagen.naturalWidth || imagen.width;
    this.alto = imagen.naturalHeight || imagen.height;
    this.establecer(esquinas || marcoCompleto(this.ancho, this.alto));
    this.#maquetar();
  }

  /** Pone unas esquinas (p. ej. las de la deteccion automatica o toda la imagen). */
  establecer(esquinas) {
    const q = esquinas.map(([x, y]) => [
      Math.min(this.ancho - 1, Math.max(0, x)), Math.min(this.alto - 1, Math.max(0, y)),
    ]);
    this.esquinas = esConvexo(q) ? q : marcoCompleto(this.ancho, this.alto);
    this.#dibujarCapa();
    this.onCambio(this.obtener());
  }

  obtener() {
    return this.esquinas.map((p) => [...p]);
  }

  destruir() {
    this.observador.disconnect();
    this.contenedor.replaceChildren();
  }

  // ------------------------------------------------------------------ maquetacion y dibujo

  #maquetar() {
    if (!this.imagen) return;
    const { clientWidth: cw, clientHeight: ch } = this.contenedor;
    if (!cw || !ch) return;
    const margen = 24; // deja sitio a las asas en el borde de la foto
    this.escala = Math.min((cw - 2 * margen) / this.ancho, (ch - 2 * margen) / this.alto);
    const vw = this.ancho * this.escala, vh = this.alto * this.escala;
    this.desplazamiento = [(cw - vw) / 2, (ch - vh) / 2];
    const dpr = window.devicePixelRatio || 1;
    Object.assign(this.lienzo.style, {
      left: `${this.desplazamiento[0]}px`, top: `${this.desplazamiento[1]}px`,
      width: `${vw}px`, height: `${vh}px`,
    });
    this.lienzo.width = Math.round(vw * dpr);
    this.lienzo.height = Math.round(vh * dpr);
    const ctx = this.lienzo.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(this.imagen, 0, 0, this.lienzo.width, this.lienzo.height);
    this.svg.setAttribute("width", cw);
    this.svg.setAttribute("height", ch);
    this.svg.setAttribute("viewBox", `0 0 ${cw} ${ch}`);
    this.#dibujarCapa();
  }

  #aPantalla([x, y]) {
    return [this.desplazamiento[0] + x * this.escala, this.desplazamiento[1] + y * this.escala];
  }

  #dibujarCapa() {
    if (!this.esquinas || !this.escala) return;
    const p = this.esquinas.map((e) => this.#aPantalla(e));
    const [ox, oy] = this.#aPantalla([0, 0]);
    const [fx, fy] = this.#aPantalla([this.ancho - 1, this.alto - 1]);
    const poligono = p.map((q) => q.join(",")).join(" ");
    this.contorno.setAttribute("points", poligono);
    this.sombra.setAttribute(
      "d",
      `M${ox},${oy}H${fx}V${fy}H${ox}Z M${p.map((q) => q.join(",")).join("L")}Z`,
    );
    for (const asa of this.asas) {
      const { tipo, indice } = asa.dataset;
      const i = Number(indice);
      const [x, y] = tipo === "esquina" ? p[i] : this.#aPantalla(medioLado(this.esquinas, i));
      let giro = 0;
      if (tipo === "lado") {
        const a = p[i], b = p[(i + 1) % 4];
        giro = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
      }
      asa.setAttribute("transform", `translate(${x} ${y}) rotate(${giro})`);
      const [ix, iy] = tipo === "esquina" ? this.esquinas[i] : medioLado(this.esquinas, i);
      asa.setAttribute("aria-valuetext", `x ${Math.round(ix)}, y ${Math.round(iy)}`);
    }
  }

  // ------------------------------------------------------------------ asas

  #crearAsa(tipo, i) {
    const g = nodo("g", {
      class: `editor-asa editor-asa-${tipo}`,
      tabindex: "0",
      role: "slider",
      "aria-label": tipo === "esquina" ? `Esquina ${NOMBRES_ESQUINA[i]}` : `Lado ${NOMBRES_LADO[i]}`,
      "data-tipo": tipo,
      "data-indice": String(i),
    }, this.svg);
    nodo("circle", { class: "editor-asa-zona", r: 24 }, g); // zona tactil de 48 px
    if (tipo === "esquina") {
      nodo("circle", { class: "editor-asa-marca", r: 10 }, g);
    } else {
      nodo("rect", { class: "editor-asa-marca", x: -16, y: -5, width: 32, height: 10, rx: 5 }, g);
    }
    g.addEventListener("pointerdown", (ev) => this.#empezar(ev, g));
    g.addEventListener("keydown", (ev) => this.#tecla(ev, g));
    return g;
  }

  #mover(tipo, i, dx, dy, base) {
    const q = tipo === "esquina"
      ? moverEsquina(base, i, base[i][0] + dx, base[i][1] + dy, this.ancho, this.alto)
      : moverLado(base, i, dx, dy, this.ancho, this.alto);
    if (q) {
      this.esquinas = q;
      this.#dibujarCapa();
      this.onCambio(this.obtener());
    }
    return Boolean(q);
  }

  #empezar(ev, asa) {
    if (!this.imagen || (ev.pointerType === "mouse" && ev.button !== 0)) return;
    ev.preventDefault();
    asa.setPointerCapture(ev.pointerId);
    asa.classList.add("activa");
    asa.focus({ preventScroll: true });
    const tipo = asa.dataset.tipo, i = Number(asa.dataset.indice);
    const base = this.obtener();
    const inicio = [ev.clientX, ev.clientY];
    const mover = (e) => {
      const dx = (e.clientX - inicio[0]) / this.escala, dy = (e.clientY - inicio[1]) / this.escala;
      this.#mover(tipo, i, dx, dy, base);
      this.#mostrarLupa(tipo, i, e);
    };
    const terminar = () => {
      asa.classList.remove("activa");
      this.lupa.classList.remove("visible");
      asa.removeEventListener("pointermove", mover);
      asa.removeEventListener("pointerup", terminar);
      asa.removeEventListener("pointercancel", terminar);
      asa.removeEventListener("lostpointercapture", terminar);
    };
    asa.addEventListener("pointermove", mover);
    asa.addEventListener("pointerup", terminar);
    asa.addEventListener("pointercancel", terminar);
    asa.addEventListener("lostpointercapture", terminar); // el navegador cancelo el arrastre
    this.#mostrarLupa(tipo, i, ev);
  }

  #tecla(ev, asa) {
    const pasos = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const d = pasos[ev.key];
    if (!d || !this.imagen) return;
    ev.preventDefault();
    const k = (ev.shiftKey ? 10 : 1) / this.escala; // 1 px de pantalla (10 con Mayus)
    this.#mover(asa.dataset.tipo, Number(asa.dataset.indice), d[0] * k, d[1] * k, this.obtener());
  }

  // ------------------------------------------------------------------ lupa

  #mostrarLupa(tipo, i, ev) {
    const punto = tipo === "esquina" ? this.esquinas[i] : medioLado(this.esquinas, i);
    const dpr = window.devicePixelRatio || 1;
    const lado = LUPA_LADO;
    this.lupa.width = lado * dpr;
    this.lupa.height = lado * dpr;
    // Se coloca en la esquina superior opuesta al dedo, para que no la tape.
    const caja = this.contenedor.getBoundingClientRect();
    const izquierda = ev.clientX - caja.left > caja.width / 2;
    Object.assign(this.lupa.style, {
      width: `${lado}px`, height: `${lado}px`,
      left: izquierda ? "12px" : `${caja.width - lado - 12}px`, top: "12px",
    });
    const ctx = this.lupa.getContext("2d");
    const ventana = lado / (this.escala * LUPA_ZOOM); // px de imagen que caben en la lupa
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#111";
    ctx.fillRect(0, 0, lado, lado);
    ctx.imageSmoothingQuality = "high";
    const f = lado / ventana;
    // Junto al borde de la foto la ventana se sale de la imagen. Safari (iPhone) no recorta bien un
    // origen fuera de la imagen en drawImage: estira la parte valida a toda la lupa y la desplaza
    // respecto a la cruz. Por eso se recorta aqui y se dibuja solo la parte que existe.
    const r = recorteFuente(punto[0] - ventana / 2, punto[1] - ventana / 2, ventana, ventana, this.ancho, this.alto);
    if (r) ctx.drawImage(this.imagen, r.sx, r.sy, r.sw, r.sh, r.dx * f, r.dy * f, r.sw * f, r.sh * f);
    // Contorno del recorte dentro de la lupa.
    const local = this.esquinas.map(([x, y]) => [(x - punto[0]) * f + lado / 2, (y - punto[1]) * f + lado / 2]);
    ctx.strokeStyle = getComputedStyle(this.contenedor).getPropertyValue("--recorte-acento") || "#ffb020";
    ctx.lineWidth = 2;
    ctx.beginPath();
    local.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.stroke();
    // Cruz en el punto exacto.
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(lado / 2 - 8, lado / 2); ctx.lineTo(lado / 2 + 8, lado / 2);
    ctx.moveTo(lado / 2, lado / 2 - 8); ctx.lineTo(lado / 2, lado / 2 + 8);
    ctx.stroke();
    ctx.restore();
    this.lupa.classList.add("visible");
  }
}
