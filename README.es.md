# ASCII Pond para OpenCode Desktop

**Koi, tiburones, wallpapers y superficies translúcidas detrás del shell de OpenCode — un plugin GUI, sin parchear `app.asar`.**

ASCII Pond es un plugin GUI nativo para OpenCode Desktop 2.4.1. Dibuja un estanque detrás de `#root`
(los koi y tiburones nunca pasan sobre el texto ni los controles), vuelve translúcidas las superficies
de la app con bordes de cristal, y puede reemplazar el wordmark de nueva sesión por el tuyo. Todo vive
en la carpeta del plugin y se retira limpio al desactivarlo.

No es un tema ni un fork: habla con la app a través de la API experimental `@opencode/plugin/gui`, y
cada selector del DOM del que depende está listado abajo, para que un cambio de versión sea un arreglo
de un solo archivo.

## Qué hace

- **Koi y tiburones.** Tres razas de koi y ocho especies de tiburón de los motores MIT `ascii-pond` y
  `ascii-sharks`, dibujados en un Web Worker sobre OffscreenCanvas a 60 fps como máximo, con vuelta
  al hilo principal si el worker falla.
- **Wallpapers.** Elige una imagen local, vívela detrás del shell y consérvala entre reinicios; los
  archivos que pasan el presupuesto de tamaño se rechazan con un aviso en vez de llenar el store.
- **Superficies translúcidas.** Cinco controles independientes (barra lateral y superior, conversación,
  compositor, panel lateral, menús) más desenfoque del fondo y bordes de cristal, con presets.
- **Tu propio wordmark.** Bloques (rejilla de 6 unidades como el logo de OpenCode), sans, mono, serif
  o heavy, dos tonos, encima del logo o reemplazándolo.

## Controles

| Acción | Cómo |
| --- | --- |
| Abrir o cerrar el panel | `Ctrl+Alt+P`, o el botón **ASCII pond** de la barra de título |
| Más o menos brillo | `Ctrl+Alt+↑` / `Ctrl+Alt+↓` |
| Cerrar el panel | `Escape` |
| Ajustes | Settings › ASCII Pond, o Settings › Extensions › Plugins |

Modos: **Koi Pond**, **Sharks Mix** (8 especies), **Wallpaper**, **Off**.

## Superficies

Los valores son "cuánto fondo se ve", de 0 a 100:

- **Presets:** Sutil, Equilibrado, Cristal y Sólido, como punto de partida.
- **Desenfoque del fondo:** esmerila el wallpaper o los peces detrás de toda la app.
- **Bordes de cristal:** bordes de luz, sombras y brillo de foco.
- **Barra lateral y superior:** tinte solo en la barra izquierda y la superior, incluida la zona de
  minimizar/maximizar/cerrar. El runtime lo recorta en forma de L según el layout real, así nunca
  oscurece lo que se ve a través de los paneles.
- **Conversación:** el panel del medio (máximo 70 por legibilidad).
- **Compositor.**
- **Panel lateral:** tareas, revisión, navegador y terminal inferior.
- **Menús y diálogos** (máximo 50).

El contenido con texto usa un material más opaco que el marco, el desenfoque protege el contraste,
los overlays quedan casi sólidos y, si el sistema pide `prefers-reduced-transparency`, todas las
superficies se vuelven sólidas. Con **Off** el plugin no toca ningún fondo.

El wallpaper y los peces se dibujan **detrás de `#root`**: nunca pasan por encima del texto ni de los
controles. Las preferencias viven en el store global de OpenCode y el wallpaper en `localStorage`,
sincronizado entre ventanas. No se sube nada a ningún servidor.

### Título de nueva sesión

- **Texto** libre, hasta 40 caracteres.
- **Posición:** encima del logo (máximo 70% del tamaño de sus letras, siempre más pequeño) o
  reemplazándolo (hasta 100%; sin texto, oculta el logo).
- **Tipografía:** Bloques reproduce la rejilla del logo de OpenCode (celdas de 6 u, letras 4×5 más
  ascendente y descendente, sombreado de huecos, dos tonos `--icon-base` y `--icon-strong-base`);
  también Sans, Mono, Serif y Heavy.
- **Tamaño**, **intensidad** (16% iguala al logo) y **dos tonos**.

Resiste actualizaciones: `app.asar` nunca se modifica. El título se monta junto a
`[data-component="new-session-wordmark"]` cuando existe, y el logo original solo se oculta después de
montar el reemplazo. Si una versión futura cambia ese DOM, el plugin no hace nada y OpenCode queda
intacto.

Los botones de plugins del pie de la barra lateral se muestran como iconos fantasma en fila, con su
nombre como tooltip.

## Instalación

1. Clona el repo fuera de la instalación de OpenCode y compílalo:

   ```powershell
   git clone https://github.com/anak1n-twelf/opencode-pond-desktop.git D:\Opencode\opencode-pond-desktop
   cd D:\Opencode\opencode-pond-desktop
   npm install
   npm run build
   ```

2. Añade la carpeta a `opencode.jsonc`:

   ```jsonc
   "plugins": ["D:/Opencode/opencode-pond-desktop"]
   ```

3. Activa **ASCII Pond** en Settings › Extensions › Plugins y recarga la app.

Al estar fuera de la instalación, las actualizaciones de Desktop no lo reemplazan.
`dist/gui-experimental.cjs` está en el repo, así que un clon funciona sin compilar; reconstruye desde
`src/` cuando cambies algo.

Requisitos: OpenCode Desktop 2.4.1 (API experimental de plugins GUI) y Node 20+ para desarrollo.

## Desarrollo

```powershell
npm install
npm run typecheck
npm run build
npm run watch
```

`npm run watch` reconstruye `dist/gui-experimental.cjs` en cada cambio y las ventanas abiertas
recargan la parte GUI sin reiniciar la app.

No hay tests automáticos: el plugin se verifica cargándolo y mirándolo. `dev/e2e.tsx` es un arnés
manual para los controles de la región lateral; no entra en el bundle y `tsconfig` no lo compila.

## Arquitectura

```text
src/gui.tsx            Plugin.define, stores, wallpaper, slot del panel, página de Settings, comandos, titlebar item
src/ui.tsx             una sola definición de los ajustes, renderizada como panel rápido y como página de Settings
src/i18n.ts            textos en inglés y español
src/runtime.ts         motores, capas de fondo (wallpaper, peces, tinte del marco) y variables CSS
src/pond-worker.ts     koi y tiburones en un Web Worker (OffscreenCanvas), a 60 fps como máximo
src/worker-engine.ts   lado de la página del worker: puntero, clics, tamaño y visibilidad
                       (si el worker falla, los motores vuelven al hilo principal)
src/prefs.ts           schema, valores por defecto, presets y límites de legibilidad
src/styles.css         capas, superficies, glass, pills de la barra lateral y controles
src/title.ts           el renderizador del wordmark
src/side-controls.tsx  controles de split y maximizar de la región lateral
vendor/                los motores ascii-pond y ascii-sharks (MIT)
dev/e2e.tsx            arnés manual de los controles laterales, fuera del bundle
dist/                  el bundle CJS que carga OpenCode Desktop
```

`./gui-experimental` es un único CJS construido con el preset oficial `@opencode/plugin/gui/vite`.

### Selectores de OpenCode 2.4.1

| Superficie | Selector |
| --- | --- |
| Compositor | `[data-component="composer"]` |
| Marco | capa propia `#oc-pond-tint`; `#root > div`, `[data-slot="titlebar-v2"]` y `[data-slot="vertical-tabs-mount"]` quedan transparentes |
| Conversación | `[data-slot="session-chat-panel"] > div`, `[data-slot="home-panel"]` |
| Pantalla nueva | `[data-component="new-session"]` |
| Panel derecho | `[data-slot="session-side-pane"]`, `#bottom-panel` |
| Pills del pie | `[data-slot="vertical-tabs-footer"] > [data-slot="titlebar-update"]` |
| Menús | `[data-component="menu-v2-content"]` |
| Diálogos | `[data-slot="dialog-container"]` |
| Ajustes | `.settings-screen` |

Si una actualización cambia el DOM, estos selectores están centralizados en `src/runtime.ts` y
`src/styles.css`.

## Limpieza y recarga

`setup()` devuelve una limpieza completa que destruye los koi y tiburones, cancela los temporizadores,
desconecta observadores, elimina listeners y quita el panel, los canvases, la clase Glass y las
variables CSS, para que el plugin se pueda montar de nuevo sin duplicados.

El elemento `<ascii-pond>` opcional de `vendor/pond.js` está protegido para no ejecutarse en el
proceso principal de Electron.

## Limitaciones

- La API GUI de OpenCode es experimental y puede cambiar entre versiones.
- Las superficies transparentes dependen de los selectores del DOM de la 2.4.1.
- Los diálogos nativos del *top layer* del navegador pueden quedar por encima de la capa de fondo.
- El wallpaper se guarda como data URL JPEG en el store global; imágenes muy grandes pueden ocupar
  espacio.

## Créditos

- [ascii-pond](https://github.com/stqfdyr/ascii-pond) — stqfdyr, MIT. Ver `vendor/LICENSE`.
- [ascii-sharks](https://github.com/stackedlol/ascii-sharks) — drewdi, MIT. Ver
  `vendor/LICENSE.ascii-sharks`.
- Diseño original del estanque: `t3code-pond` de T3 Code.

## Licencia

MIT. Ver [LICENSE](LICENSE).