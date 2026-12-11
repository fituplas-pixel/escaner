"""Genera los iconos de la PWA (diseño propio): hoja blanca con la esquina doblada, renglones y
cuatro marcas de recorte en ambar. Se dibuja a 4x y se reduce para suavizar los bordes.
Uso: .venv\\Scripts\\python.exe -I web\\herramientas\\generar_iconos.py"""
from pathlib import Path
import cv2
import numpy as np

FONDO, PAPEL, TINTA, ACENTO = (26, 23, 22), (250, 250, 250), (70, 66, 64), (32, 176, 255)  # BGR
SALIDA = Path(__file__).resolve().parent.parent / "iconos"


def icono(lado, zona_segura):
    """zona_segura: fraccion del lado que ocupa el dibujo (maskable necesita ~0,8 o menos)."""
    s = 4 * lado
    img = np.full((s, s, 3), FONDO, np.uint8)
    u = s * zona_segura / 100.0
    cx = cy = s / 2
    P = lambda x, y: (int(round(cx + x * u)), int(round(cy + y * u)))  # coordenadas en -50..50
    # Hoja con la esquina superior derecha doblada.
    hoja = np.array([P(-26, -36), P(12, -36), P(26, -22), P(26, 36), P(-26, 36)], np.int32)
    cv2.fillPoly(img, [hoja], PAPEL, cv2.LINE_AA)
    cv2.fillPoly(img, [np.array([P(12, -36), P(12, -22), P(26, -22)], np.int32)], (205, 205, 205), cv2.LINE_AA)
    g = max(1, int(round(3.2 * u)))
    for y, x1 in ((-14, 14), (-4, 16), (6, 16), (16, 8)):
        cv2.line(img, P(-16, y), P(x1, y), TINTA, g, cv2.LINE_AA)
    # Marcas de recorte en las cuatro esquinas, algo fuera de la hoja.
    a, L, t = 40, 13, max(1, int(round(5 * u)))
    for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        esq = P(sx * a * 0.85, sy * a)
        cv2.line(img, esq, P(sx * a * 0.85 - sx * L, sy * a), ACENTO, t, cv2.LINE_AA)
        cv2.line(img, esq, P(sx * a * 0.85, sy * a - sy * L), ACENTO, t, cv2.LINE_AA)
    return cv2.resize(img, (lado, lado), interpolation=cv2.INTER_AREA)


if __name__ == "__main__":
    SALIDA.mkdir(exist_ok=True)
    for nombre, lado, zona in (("icono-192.png", 192, 1.0), ("icono-512.png", 512, 1.0),
                               ("icono-mascara-512.png", 512, 0.78), ("apple-touch-icon.png", 180, 0.9)):
        cv2.imwrite(str(SALIDA / nombre), icono(lado, zona))
        print("escrito", nombre)
