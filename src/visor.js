// Visor a pantalla completa de las hojas del PDF: deslizar para cambiar de hoja, pellizcar o doble
// toque para ampliar, arrastrar para mover la imagen ampliada. Teclado: flechas, +/-, Esc.
// Los botones de accion (girar, editar, quitar) los pone app.js a traves de las devoluciones.

const MAX_ZOOM = 6;

export class Visor {
  /**
   * @param {HTMLDialogElement} dialogo
   * @param {{ hojas: () => Array<{url: string}>, alCambiar?: (i: number) => void }} opciones
   */
  constructor(dialogo, opciones) {
    this.d = dialogo;
    this.op = opciones;
    this.img = dialogo.querySelector(".visor-img");
    this.zona = dialogo.querySelector(".visor-zona");
    this.i = 0;
    this.escala = 1;
    this.x = 0;
    this.y = 0;
    this.punteros = new Map();
    this.gesto = null;
    this.ultimoToque = 0;

    dialogo.querySelector(".visor-cerrar").addEventListener("click", () => this.cerrar());
    dialogo.querySelector(".visor-ant").addEventListener("click", () => this.ir(this.i - 1));
    dialogo.querySelector(".visor-sig").addEventListener("click", () => this.ir(this.i + 1));
    dialogo.addEventListener("keydown", (e) => this.tecla(e));
    dialogo.addEventListener("close", () => { this.punteros.clear(); this.gesto = null; });

    const z = this.zona;
    z.addEventListener("pointerdown", (e) => this.abajo(e));
    z.addEventListener("pointermove", (e) => this.mover(e));
    z.addEventListener("pointerup", (e) => this.arriba(e));
    z.addEventListener("pointercancel", (e) => this.arriba(e, true));
    z.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.ampliar(this.escala * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
    }, { passive: false });
    window.addEventListener("resize", () => this.d.open && this.limitar());
  }

  get abierto() { return this.d.open; }
  get indice() { return this.i; }

  abrir(i) {
    if (!this.d.open) this.d.showModal();
    this.ir(i);
  }

  cerrar() { if (this.d.open) this.d.close(); }

  /** Muestra la hoja i (o cierra el visor si ya no quedan hojas). */
  ir(i) {
    const hojas = this.op.hojas();
    if (!hojas.length) return this.cerrar();
    this.i = Math.max(0, Math.min(hojas.length - 1, i));
    this.img.src = hojas[this.i].url;
    this.img.alt = `Hoja ${this.i + 1}`;
    this.d.querySelector(".visor-titulo").textContent = `Hoja ${this.i + 1} de ${hojas.length}`;
    this.d.querySelector(".visor-ant").disabled = this.i === 0;
    this.d.querySelector(".visor-sig").disabled = this.i === hojas.length - 1;
    this.reiniciar();
    this.op.alCambiar?.(this.i);
  }

  /** Vuelve a pintar la hoja actual (por ejemplo, tras girarla). */
  refrescar() { this.ir(this.i); }

  reiniciar() {
    this.escala = 1;
    this.x = this.y = 0;
    this.aplicar(false);
  }

  aplicar(animar = true) {
    this.img.classList.toggle("animar", animar);
    this.img.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.escala})`;
    this.zona.classList.toggle("ampliada", this.escala > 1.01);
  }

  /** Amplia a la escala s manteniendo quieto el punto de pantalla (cx, cy). */
  ampliar(s, cx, cy, animar = false) {
    s = Math.max(1, Math.min(MAX_ZOOM, s));
    const r = this.zona.getBoundingClientRect();
    const px = cx - (r.left + r.width / 2);
    const py = cy - (r.top + r.height / 2);
    const k = s / this.escala;
    this.x = px - (px - this.x) * k;
    this.y = py - (py - this.y) * k;
    this.escala = s;
    this.limitar(animar);
  }

  /** Evita que la imagen ampliada se salga dejando huecos. */
  limitar(animar = false) {
    if (this.escala <= 1.01) { this.escala = 1; this.x = this.y = 0; return this.aplicar(animar); }
    const r = this.zona.getBoundingClientRect();
    const w = this.img.offsetWidth * this.escala;
    const h = this.img.offsetHeight * this.escala;
    const mx = Math.max(0, (w - r.width) / 2);
    const my = Math.max(0, (h - r.height) / 2);
    this.x = Math.max(-mx, Math.min(mx, this.x));
    this.y = Math.max(-my, Math.min(my, this.y));
    this.aplicar(animar);
  }

  abajo(e) {
    this.zona.setPointerCapture(e.pointerId);
    this.punteros.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.punteros.size === 2) {
      const [a, b] = [...this.punteros.values()];
      this.gesto = {
        tipo: "pellizco", d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, s0: this.escala,
        x0: this.x, y0: this.y, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2,
      };
    } else if (this.punteros.size === 1) {
      this.gesto = { tipo: "arrastre", sx: e.clientX, sy: e.clientY, x0: this.x, y0: this.y, t: performance.now() };
    }
  }

  mover(e) {
    if (!this.punteros.has(e.pointerId)) return;
    this.punteros.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = this.gesto;
    if (!g) return;
    if (g.tipo === "pellizco" && this.punteros.size >= 2) {
      const [a, b] = [...this.punteros.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      // Vuelve al estado del inicio del gesto y amplia alrededor del centro inicial.
      this.escala = g.s0; this.x = g.x0; this.y = g.y0;
      this.ampliar(g.s0 * (d / g.d0), g.cx, g.cy);
      this.x += (a.x + b.x) / 2 - g.cx;
      this.y += (a.y + b.y) / 2 - g.cy;
      this.limitar();
    } else if (g.tipo === "arrastre") {
      const dx = e.clientX - g.sx;
      const dy = e.clientY - g.sy;
      if (this.escala > 1.01) {
        this.x = g.x0 + dx; this.y = g.y0 + dy;
        this.limitar();
      } else {
        // Sin ampliar: la imagen sigue al dedo en horizontal para indicar que se puede deslizar.
        this.x = dx * 0.6;
        this.aplicar(false);
      }
    }
  }

  arriba(e, cancelado = false) {
    if (!this.punteros.has(e.pointerId)) return;
    this.punteros.delete(e.pointerId);
    const g = this.gesto;
    if (g?.tipo === "pellizco") {
      // Al levantar un dedo del pellizco, el que queda continua como arrastre.
      if (this.punteros.size === 1) {
        const [p] = [...this.punteros.values()];
        this.gesto = { tipo: "arrastre", sx: p.x, sy: p.y, x0: this.x, y0: this.y, t: 0 };
      } else this.gesto = null;
      return;
    }
    this.gesto = null;
    if (cancelado || g?.tipo !== "arrastre") return this.limitar(true);
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;
    const quieto = Math.hypot(dx, dy) < 10;
    if (quieto && performance.now() - g.t < 300) {
      const ahora = performance.now();
      if (ahora - this.ultimoToque < 320) {
        this.ultimoToque = 0;
        if (this.escala > 1.01) { this.escala = 1; this.limitar(true); }
        else this.ampliar(2.5, e.clientX, e.clientY, true);
        return;
      }
      this.ultimoToque = ahora;
    }
    if (this.escala <= 1.01) {
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) {
        const destino = this.i + (dx < 0 ? 1 : -1);
        if (destino >= 0 && destino < this.op.hojas().length) return this.ir(destino);
      }
      this.x = 0;
      this.aplicar(true);
    }
  }

  tecla(e) {
    if (e.target.closest?.("button") && (e.key === "Enter" || e.key === " ")) return;
    const r = this.zona.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    if (e.key === "ArrowLeft" && this.escala <= 1.01) this.ir(this.i - 1);
    else if (e.key === "ArrowRight" && this.escala <= 1.01) this.ir(this.i + 1);
    else if (e.key === "+" || e.key === "=") this.ampliar(this.escala * 1.5, cx, cy, true);
    else if (e.key === "-") this.ampliar(this.escala / 1.5, cx, cy, true);
    else if (e.key === "0") { this.escala = 1; this.limitar(true); }
    else return;
    e.preventDefault();
  }
}
