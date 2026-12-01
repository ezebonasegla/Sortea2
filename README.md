# Sortea2 — Sorteo pinball

Sorteador visual tipo pinball: las **pelotitas (A)** caen rebotando por bumpers, molinetes giratorios y pegs hasta caer en una de las **casillas (B)** de abajo. Cada vez que una pelotita entra en una casilla se abre un modal con la combinación y más datos.

## Uso

Abrí `index.html` en el navegador (no requiere instalar nada ni servidor).

- **Agregar opciones rápido:** escribí y presioná `Enter`. Si pegás una lista (líneas, comas o `;`) se agregan todas.
- **Carga masiva:** botón ☰ en cada lista → textarea, generador de números con prefijo (p. ej. `Mesa 1…12`), ignorar duplicados, reemplazar la lista.
- **Configuración:**
  - Eliminar pelotita sorteada (la A no vuelve a salir).
  - Eliminar casilla ocupada (la B se cierra con una tapa y desaparece al terminar la ronda).
  - Velocidad de caída (0.25× a 3×).
  - Pelotitas por lanzamiento (1 a 20, caen escalonadas).
- **Lanzar:** botón o tecla `Espacio`. En el modal, `Enter` pasa al siguiente resultado.
- **Historial:** copiar, exportar CSV, limpiar. Todo se guarda en `localStorage`.
- **Restaurar eliminados:** vuelve a habilitar todo lo eliminado.

## Justicia del sorteo

Un tablero de pegs puro favorece las casillas del centro (distribución binomial). Por eso, al soltar cada pelotita se sortea su casilla destino de forma uniforme con `crypto.getRandomValues` entre las casillas abiertas, y la física la guía sutilmente hacia ella. Cuál pelotita (A) cae también se elige con `crypto`. Probado en simulación headless: distribución uniforme (χ² dentro de lo esperado) con 2, 6, 12 y 40 casillas.

## Estructura

- `index.html` — maquetado
- `css/styles.css` — estilos (tema oscuro, responsive)
- `js/board.js` — motor de física y render del tablero (canvas)
- `js/app.js` — listas, configuración, sorteo, modales e historial
