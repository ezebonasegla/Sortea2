# Sortea2 — Sorteo futbolero

Sorteador tipo pinball sobre una cancha de fútbol: las **pelotas (A)** caen rebotando entre jugadores, molinetes, un arquero que va y viene, barreras, conos y monitores del VAR (que teletransportan la pelota arriba), hasta entrar en uno de los **arcos (B)** de abajo. Cada gol abre una ventana con la combinación que salió y más datos.

## Uso

Abrí `index.html` en el navegador (no requiere instalar nada ni servidor).

- **La cancha ocupa toda la pantalla.** Arriba hay un marcador (pelotas, ronda, arcos) y tres botones que abren paneles: **Opciones**, **Ajustes** e **Historial**. Se cierran con la ✕, tocando afuera o con `Esc`.
- **Patear (botón único o `Espacio`):**
  1. Arriba de la cancha corre una cinta de nombres que revela quién patea, **turno por turno** (se saltea tocándola o con `Enter`). Medio segundo después aparece su fuerza.
  2. Para cada pateador aparece su turno: **"Patea NOMBRE"** con la **fuerza** de 5 % a 100 % (de a 5 %, con el deslizador, `−`/`+` o las flechas) o **Aleatoria** (`R`), que hace girar el medidor y frena en un valor al azar.
  3. **¡Disparar!** (`Espacio`): la pelota sale del **cañón de la derecha** y desde ahí es física pura. La cinta del siguiente pateador arranca enseguida, mientras la pelota vuela.
  En Ajustes se puede poner la fuerza en **Siempre aleatoria** para que el juego decida solo.
- **Mezclar arcos:** botón junto a Patear que reordena al azar los arcos de abajo (entre rondas).
- **Lista original:** viene cargada al abrir (24 personas y 24 equipos del ascenso inglés, eliminando A y B, 1 pelota por tiro). Se recarga desde Opciones → *Lista original*.
- **Escudos:** cada equipo muestra su escudo oficial (22 de 24; Wrexham y Lincoln usan el dibujado) (en `assets/crests/`, bajados de Wikipedia para uso privado entre amigos). Si falta alguno, se dibuja uno con los colores del club y sus siglas.
- **Agregar opciones (panel Opciones):** escribí y presioná `Enter`; si pegás una lista (líneas, comas o `;`) se agregan todas. El botón de carga masiva permite pegar listas largas o generar números con prefijo.
- **Ajustes:**
  - Eliminar pelota sorteada (la A no vuelve a salir).
  - Cerrar arco con gol: el arco recibe una tarjeta roja (puerta corrediza) y las pelotas que choquen rebotan hacia arriba. *Restaurar eliminados* los vuelve a abrir.
  - Velocidad de caída (0.25× a 3×).
  - Pelotas por tiro (1 a 20).
- **Historial:** copiar, exportar CSV, limpiar. Todo se guarda en `localStorage`.
- **Reiniciar** (arriba, y en Opciones): pide un segundo clic y deja el sorteo en cero: historial vacío, todos los arcos abiertos, todas las pelotas en juego y la ronda en curso cancelada. Las listas de nombres se conservan.

El tablero se adapta a la forma de la pantalla para que arcos y pelotas se vean lo más grandes posible. En el celular conviene ponerlo horizontal cuando hay muchos arcos.

## Justicia del sorteo

El arco de destino de cada pelota se sortea de forma uniforme con `crypto.getRandomValues` entre los arcos abiertos. **La fuerza la elige el jugador; la puntería del cañón la decide el juego:** antes de cada disparo se simulan en secreto cientos de ángulos (con esa fuerza) hasta encontrar uno cuya trayectoria física termina en el arco sorteado. La simulación es determinista (paso fijo y azar propio de cada pelota), así que el disparo real repite exactamente esa trayectoria: no hay ninguna fuerza invisible empujando la pelota. Si hay varias pelotas en juego y los arcos se cierran, también se verifica que el cierre de un arco no altere a las demás.

Así nadie puede "apuntar" con la fuerza, y la fuerza igual cambia cómo vuela la pelota. Probado en simulación headless: la pelota real cae siempre en el arco simulado y la distribución es pareja.

## Estructura

- `index.html` — maquetado
- `css/styles.css` — estilos (tema futbolero, responsive)
- `js/board.js` — motor de física y dibujo de la cancha (canvas)
- `js/crests.js`, `js/crests-data.js`, `assets/crests/` — escudos de los equipos
- `vercel.json` — configuración para publicar en Vercel (sitio estático, sin build)
- `js/app.js` — listas, ajustes, sorteo, paneles, modales e historial
