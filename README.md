# Sortea2 — Sorteo futbolero

Sorteador tipo pinball sobre una cancha de fútbol: las **pelotas (A)** caen rebotando entre jugadores, molinetes, un arquero que va y viene, barreras, conos y monitores del VAR (que teletransportan la pelota arriba), hasta entrar en uno de los **arcos (B)** de abajo. Cada gol abre una ventana con la combinación que salió y más datos.

## Uso

Abrí `index.html` en el navegador (no requiere instalar nada ni servidor).

- **La cancha ocupa toda la pantalla.** Arriba hay un marcador (pelotas, ronda, arcos) y tres botones que abren paneles: **Opciones**, **Ajustes** e **Historial**. Se cierran con la ✕, tocando afuera o con `Esc`.
- **Sortear pelota (`S`):** en el medio de la cancha aparece una cinta de nombres que corre, frena pasándose un poco, vuelve y elige; una por cada pelota del tiro. Se saltea tocando la cinta o con `Enter`. **Patear (`Espacio`)** suelta exactamente esas; si pateás sin sortear antes, se eligen al azar en el momento.
- **Ejemplo 24 × 24:** viene cargado al abrir (24 nombres y 24 puestos, eliminando A y B, 4 por tiro). Se recarga desde Opciones.
- **Agregar opciones (panel Opciones):** escribí y presioná `Enter`; si pegás una lista (líneas, comas o `;`) se agregan todas. El botón de carga masiva permite pegar listas largas o generar números con prefijo.
- **Ajustes:**
  - Eliminar pelota sorteada (la A no vuelve a salir).
  - Cerrar arco con gol: el arco recibe una tarjeta roja (puerta corrediza) y las pelotas que choquen rebotan hacia arriba. *Restaurar eliminados* los vuelve a abrir.
  - Velocidad de caída (0.25× a 3×).
  - Pelotas por tiro (1 a 20).
- **Historial:** copiar, exportar CSV, limpiar. Todo se guarda en `localStorage`.

El tablero se adapta a la forma de la pantalla para que arcos y pelotas se vean lo más grandes posible. En el celular conviene ponerlo horizontal cuando hay muchos arcos.

## Justicia del sorteo

Al patear cada pelota se sortea su arco de destino de forma uniforme con `crypto.getRandomValues` entre los arcos abiertos, y la física la lleva hacia él sin un "viento" visible: sale desde una zona amplia alrededor del arco y, en cada choque con un puntito, el lado del rebote es una moneda cargada según cuánto le falta y cuántas filas quedan. El rebote en sí es físico (reflejo real), así que zigzaguea como un pinball. Cuál pelota (A) cae también se elige con `crypto`. Probado en simulación headless con distintas formas de pantalla: distribución uniforme, sin pelotas trabadas (hay un vigilante que las destraba y, como último recurso, a los 14 s la pelota va directo a su arco).

## Estructura

- `index.html` — maquetado
- `css/styles.css` — estilos (tema futbolero, responsive)
- `js/board.js` — motor de física y dibujo de la cancha (canvas)
- `js/app.js` — listas, ajustes, sorteo, paneles, modales e historial
