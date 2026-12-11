// Web Worker de la deteccion automatica del documento (deteccion.js), fuera del hilo principal.
import { detectarDocumento } from "./deteccion.js";

self.onmessage = ({ data: { id, imagen } }) => {
  try {
    self.postMessage({ id, ...detectarDocumento(imagen) });
  } catch (e) {
    self.postMessage({ id, error: e.message });
  }
};
