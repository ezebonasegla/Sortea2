# Sortea2 — Sorteo futbolero

Sorteador tipo pinball sobre una cancha de fútbol: las **pelotas (A)** salen de un cañón, pasan por el arquero, atraviesan la mitad de la cancha llena de puntitos, barreras, conos y monitores del VAR (que las teletransportan arriba; cada VAR se usa una sola vez y cada pelota puede usar hasta 2), pasan por una fila de hélices y entran en uno de los **arcos (B)** de abajo. Cada gol abre una ventana con la combinación que salió y más datos.

## Uso

Abrí `index.html` en el navegador (no requiere instalar nada ni servidor).

- **La cancha ocupa toda la pantalla.** Arriba hay un marcador (pelotas, ronda, arcos) y tres botones que abren paneles: **Opciones**, **Ajustes** e **Historial**. Se cierran con la ✕, tocando afuera o con `Esc`.
- **Patear (botón único o `Espacio`):**
  1. Arriba de la cancha corre una cinta de nombres que revela quién patea. Con más de una pelota por tiro (Ajustes), elige a todos rápido, uno atrás de otro. Se saltea tocándola o con `Enter`.
  2. Se elige la **fuerza** de 5 % a 100 % (de a 5 %, con el deslizador, `−`/`+` o las flechas) o **Aleatoria** (`R`, cada pelota con su propia fuerza al azar).
  3. **¡Disparar!** (`Espacio`): el **cañón de la derecha** dispara las pelotas una atrás de otra y desde ahí es física pura.
  En Ajustes se puede poner la fuerza en **Siempre aleatoria** para que el juego decida solo.
- **Goles permanentes:** cada pelota que entra queda para siempre en su arco con el nombre de quien la pateó (hasta *Reiniciar* o limpiar el historial).
- **Mezclar arcos:** botón junto a Patear que reordena al azar los arcos de abajo (entre rondas).
- **Lista original:** viene cargada al abrir (24 personas y 24 equipos del ascenso inglés, eliminando A y B, 1 pelota por tiro). Se recarga desde Opciones → *Lista original*.
- **Escudos:** cada equipo muestra su escudo oficial (los 24; tocando el escudo de un equipo en Opciones se puede subir cualquier imagen) (en `assets/crests/`, bajados de Wikipedia para uso privado entre amigos). Si falta alguno, se dibuja uno con los colores del club y sus siglas.
- **Agregar opciones (panel Opciones):** escribí y presioná `Enter`; si pegás una lista (líneas, comas o `;`) se agregan todas. El botón de carga masiva permite pegar listas largas o generar números con prefijo.
- **Ajustes:**
  - Eliminar pelota sorteada (la A no vuelve a salir).
  - Cerrar arco con gol: el arco recibe una tarjeta roja (puerta corrediza) y las pelotas que choquen rebotan hacia arriba. *Restaurar eliminados* los vuelve a abrir.
  - Velocidad de caída (0.25× a 3×).
  - Pelotas por tiro (1 a 20).
- **Historial:** copiar, exportar CSV, limpiar y **descargar una imagen** con quién quedó con qué equipo (escudo y número, ordenada por número). En el celular se abre para compartir directo. Todo se guarda en `localStorage`.
- **Reiniciar** (arriba, y en Opciones): pide un segundo clic y deja el sorteo en cero: historial vacío, todos los arcos abiertos, todas las pelotas en juego y la ronda en curso cancelada. Las listas de nombres se conservan.

La cancha es cuadrada y tiene la misma forma en celular y en computadora (se escala al espacio disponible). Al señalar o tocar un arco aparece su escudo y nombre en grande.

## Justicia del sorteo

El arco de destino de cada pelota se sortea de forma uniforme con `crypto.getRandomValues` entre los arcos abiertos. **La fuerza la elige el jugador; la puntería del cañón la decide el juego:** antes de cada disparo se simulan en secreto cientos de ángulos (con esa fuerza) hasta encontrar uno cuya trayectoria física termina en el arco sorteado. La simulación es determinista (paso fijo y azar propio de cada pelota), así que el disparo real repite exactamente esa trayectoria: no hay ninguna fuerza invisible empujando la pelota. Si hay varias pelotas en juego y los arcos se cierran, también se verifica que el cierre de un arco no altere a las demás.

Así nadie puede "apuntar" con la fuerza, y la fuerza igual cambia cómo vuela la pelota. Probado en simulación headless: la pelota real cae siempre en el arco simulado y la distribución es pareja.

## Rendimiento

La búsqueda de la puntería corre en un Web Worker (`js/sim-worker.js`) para no trabar la animación; si el navegador no lo permite (por ejemplo, abriendo el archivo local), se hace en el hilo principal de a ratos cortos. Todo lo fijo (cancha, arcos, escudos, goles, puntitos, hinchada) se dibuja una sola vez en una capa aparte.

## Estructura

- `index.html` — maquetado
- `css/styles.css` — estilos (tema futbolero, responsive)
- `js/board.js` — motor de física y dibujo de la cancha (canvas)
- `js/sim-worker.js` — búsqueda de la puntería en segundo plano
- `js/crests.js`, `js/crests-data.js`, `assets/crests/` — escudos de los equipos
- `vercel.json` — configuración para publicar en Vercel (sitio estático, sin build)
- `js/app.js` — listas, ajustes, sorteo, paneles, modales e historial
