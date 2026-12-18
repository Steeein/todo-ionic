# Examen transversal — Mis Eventos

> Anexo técnico de la **Evaluación Sumativa de Cierre** (examen transversal).
> El informe entregado en PDF resume este documento en seis páginas; aquí está
> el detalle completo, con el código concreto detrás de cada afirmación.
>
> | | |
> |---|---|
> | **Asignatura** | Desarrollo de Aplicaciones Móviles |
> | **Institución** | Instituto Profesional San Sebastián |
> | **Profesor** | Boris Marcelo Belmar Muñoz |
> | **Integrantes** | Diego Abaroa · Claudio Ramos |
> | **Proyecto** | `todo-ionic` — Unidades 1, 2, 3 y examen transversal |
> | **Repositorio** | https://github.com/Steeein/todo-ionic |

---

## Índice

1. [Qué se construyó](#1-qué-se-construyó)
2. [Conceptos fundamentales de Ionic](#2-conceptos-fundamentales-de-ionic) · *indicador 1*
3. [Patrones de diseño aplicados](#3-patrones-de-diseño-aplicados) · *indicador 2*
4. [Comparación con otros frameworks](#4-comparación-con-otros-frameworks) · *indicador 3*
5. [Diseño visual: jerarquía, balance, contraste, ritmo y proporción](#5-diseño-visual) · *indicador 4*
6. [Componentes de interfaz](#6-componentes-de-interfaz) · *indicador 5*
7. [Interfaces intuitivas y accesibles](#7-interfaces-intuitivas-y-accesibles) · *indicador 6*
8. [Periféricos del dispositivo](#8-periféricos-del-dispositivo) · *indicador 7*
9. [Servicios web y APIs](#9-servicios-web-y-apis) · *indicador 8*
10. [Optimización de la interacción con las APIs](#10-optimización-de-la-interacción-con-las-apis) · *indicador 9*
11. [Pruebas automatizadas](#11-pruebas-automatizadas)
12. [Cómo ejecutar el proyecto](#12-cómo-ejecutar-el-proyecto)
13. [Limitaciones conocidas](#13-limitaciones-conocidas)

---

## 1. Qué se construyó

El enunciado pide una **aplicación móvil de gestión de eventos y recordatorios**
que cubra ocho requisitos. La tabla dice dónde está resuelto cada uno; el resto
del documento explica el porqué de cada decisión.

| Requisito del enunciado | Dónde está |
|---|---|
| Notificaciones push en tiempo real | `src/app/services/notificaciones.service.ts` — FCM vía `@capacitor/push-notifications` |
| Recordatorios por proximidad al evento | el mismo servicio — notificaciones locales programadas |
| Sincronización con Google Calendar y Outlook | `src/app/services/calendario.service.ts` — Calendar API v3 y Microsoft Graph |
| Importación de calendarios | el mismo servicio, más `src/app/core/ics.ts` (RFC 5545) |
| Pruebas automatizadas de notificaciones y sincronización | `notificaciones.service.spec.ts`, `calendario.service.spec.ts`, `cypress/e2e/06-calendario.cy.ts` |
| Accesibilidad y usabilidad | `src/app/core/accesibilidad.service.ts`, `src/app/accesibilidad/`, `src/theme/variables.scss` |
| Almacenamiento local y sincronización entre dispositivos | `src/app/core/bodega.service.ts`, `src/app/services/tiempo-real.service.ts` |
| Autenticación y perfiles con preferencias | `src/app/core/auth.service.ts` (Unidad 3), `src/app/services/perfil.service.ts` |
| APIs externas y compartición social | `src/app/services/lugar.service.ts` (Nominatim), `compartir.service.ts` |
| Pruebas de seguridad y auditorías de accesibilidad | `src/app/services/auditoria.service.ts`, `auditoria-accesibilidad.service.ts` |

La aplicación conserva lo construido en las unidades anteriores —la lista de
tareas, los periféricos, el diagnóstico— y añade la agenda como pantalla
principal. No se reescribió nada: la Unidad 1 dio el CRUD, la 2 los
periféricos, la 3 la seguridad y las pruebas, y el examen construye encima.

**Cifras del entregable**

| | |
|---|---|
| Código de aplicación | ~12.900 líneas de TypeScript |
| Código de pruebas | ~10.300 líneas |
| Pruebas unitarias | **826**, en 37 archivos |
| Pruebas de extremo a extremo (navegador) | **75**, en 7 archivos de Cypress |
| Pruebas sobre emulador | 9 escenarios de Appium |
| Servicios | 23 |
| Pantallas | 9 |

---

## 2. Conceptos fundamentales de Ionic

*(Indicador 1 de la rúbrica)*

### 2.1 Qué es Ionic y qué no es

Ionic **no** es un framework de aplicaciones. Es una **biblioteca de
componentes de interfaz** escrita como *Web Components* estándar, más un
conjunto de utilidades de navegación. Quien resuelve el estado, el
enrutamiento y la inyección de dependencias es el framework que se ponga
debajo: en este proyecto, **Angular 22**. Quien da acceso al hardware es
**Capacitor 8**, que es un proyecto hermano pero independiente.

Esa separación explica la estructura del repositorio y conviene tenerla clara
antes de leer el código:

```
Ionic 9            → componentes visuales (ion-card, ion-modal, ion-datetime…)
Angular 22         → módulos, inyección de dependencias, enrutador, plantillas
Capacitor 8        → puente con Android/iOS (cámara, GPS, notificaciones)
TypeScript 6       → tipos en todo lo anterior
```

### 2.2 Arquitectura de la aplicación

El proyecto usa **NgModules**, no componentes *standalone*. La decisión se tomó
en la Unidad 1 y se mantiene: el código es coherente de principio a fin y la
carga diferida por módulo es la que mejor documenta Ionic. Cada pantalla es un
módulo con su propio enrutador:

```
src/app/
├── app.module.ts            raíz; IonicModule.forRoot()
├── app-routing.module.ts    tabla de rutas, todas con `sesionGuard`
├── core/                    servicios transversales (sesión, cifrado, caché…)
├── models/                  tipos de dominio, sin lógica
├── services/                reglas de negocio
├── eventos/      ─┐
├── calendario/    │         una carpeta por pantalla, con
├── perfil/        │         módulo + enrutador + página + plantilla + estilos
├── accesibilidad/ │
└── …             ─┘
```

Una ruta típica, con carga diferida y guardia:

```ts
{
  path: 'eventos',
  canActivate: [sesionGuard],
  loadChildren: () => import('./eventos/eventos.module').then((m) => m.EventosPageModule),
}
```

El resultado es que el paquete inicial sólo contiene la pantalla de acceso: la
agenda, los calendarios y el perfil se descargan la primera vez que se entra en
ellos.

### 2.3 Terminología que aparece en el código

| Término | Qué significa aquí |
|---|---|
| **Web Component** | Cada `<ion-…>` es un elemento HTML propio, con su *shadow DOM*. No es un componente de Angular, y por eso las pruebas de Cypress necesitan `includeShadowDom: true` para alcanzar el `<input>` que hay dentro de un `<ion-input>` |
| **Shadow DOM** | Árbol interno y aislado de cada componente de Ionic. Los estilos de la aplicación no entran salvo a través de variables CSS |
| **Variables CSS de Ionic** | La vía oficial de personalización: `--background`, `--color`, `--padding-start`… Se usan en `src/theme/variables.scss` |
| **Modo (`md` / `ios`)** | Ionic adapta cada componente a la plataforma. Las clases `sc-ion-…-md` que se ven en las pruebas vienen de ahí |
| **Overlay** | Modales, alertas, hojas de acción y avisos emergentes. No se declaran en la plantilla: se crean con un controlador (`ModalController`, `AlertController`…) |
| **`ion-router-outlet`** | El `router-outlet` de Angular, envuelto para que las transiciones sean nativas. Mantiene en el árbol la página que sale y la que entra mientras cruza, detalle que obligó a esperar la transición en las pruebas |
| **Capacitor plugin** | Módulo con implementación nativa y sustituto web. Se consulta con `Capacitor.isNativePlatform()` antes de usar lo que sólo existe en el teléfono |

### 2.4 Un punto de entrada, no dos

El paquete `@ionic/angular` publica **dos** puntos de entrada que exportan
clases con el mismo nombre:

- `@ionic/angular` → versión *standalone*
- `@ionic/angular/lazy` → versión con NgModules

Mezclarlos compila sin una sola advertencia, pero en ejecución el proveedor
registrado por `IonicModule.forRoot()` pertenece a una clase y el `inject()` de
la página pide la otra, de modo que Angular lanza `NG0201: No provider found
for ModalController`. El fallo apareció al abrir el formulario de eventos y
tardó en entenderse precisamente porque el compilador no dice nada. Está
documentado en `src/app/app.module.ts` y **todo** el código importa de `/lazy`.

---

## 3. Patrones de diseño aplicados

*(Indicador 2 de la rúbrica)*

No se usaron patrones por tenerlos: cada uno resuelve un problema concreto que
el código tenía. Se describen con el ejemplo real.

### 3.1 Observer — estado reactivo

**Problema.** Cuatro pantallas muestran el mismo dato (las preferencias de
notificación, la sesión, la lista de eventos). Si cada una consulta cuando se
abre, al cambiar algo en una las otras muestran datos viejos.

**Solución.** Cada servicio publica su estado en un `BehaviorSubject` y expone
sólo el `Observable`. Quien se suscribe recibe el valor actual al instante y
cada cambio posterior.

```ts
// src/app/services/perfil.service.ts
private readonly preferenciasSujeto = new BehaviorSubject<PreferenciasNotificacion>(
  PREFERENCIAS_NOTIFICACION_INICIALES,
);
readonly preferencias$ = this.preferenciasSujeto.asObservable();
```

El sujeto es privado y el observable público: nadie de fuera puede emitir un
valor, sólo leerlo. Es la diferencia entre un estado con dueño y una variable
global.

### 3.2 Repository — el almacenamiento, detrás de una puerta

**Problema.** Los eventos, el perfil, las credenciales de calendario y las
preferencias se guardan cifrados, por usuario. Repartir `Preferences.set()` y
el cifrado por los servicios habría multiplicado por cuatro las posibilidades
de olvidar algo.

**Solución.** `BodegaService` es el único punto que escribe en el dispositivo:

```ts
// src/app/core/bodega.service.ts
async leerLista<T>(espacio: string): Promise<T[]>
async escribir(espacio: string, valor: unknown): Promise<void>
```

La clave es `${espacio}:${idUsuario}`, el contenido va cifrado con AES-GCM-256
y **se niega a escribir si no hay sesión abierta**. Esa negativa es el patrón
haciendo su trabajo: un error de programación que intentara guardar datos sin
usuario no produce un archivo sin dueño, produce una excepción.

### 3.3 Adapter — dos calendarios, un modelo

**Problema.** Google Calendar y Microsoft Graph describen el mismo evento de
forma distinta. Google usa `{ start: { dateTime } }` o `{ start: { date } }`
según sea de todo el día; Graph usa `{ start: { dateTime, timeZone } }` y
devuelve fechas sin la `Z` final aunque estén en UTC.

**Solución.** Cuatro funciones puras de traducción, una por sentido y
proveedor, y un modelo interno único:

```ts
// src/app/services/calendario.service.ts
private desdeGoogle(crudo: unknown): EventoExterno | null
private aGoogle(evento: Evento): Record<string, unknown>
private desdeOutlook(crudo: unknown): EventoExterno | null
private aOutlook(evento: Evento): Record<string, unknown>
```

Ninguna otra parte de la aplicación sabe que existen Google y Microsoft.
Agregar un tercer proveedor es escribir dos funciones más. Y como son puras, se
prueban sin red: hay 55 pruebas sobre ellas, incluidas las de ida y vuelta.

### 3.4 Facade — una fachada para la agenda

`EventoService` es la única puerta que usan las pantallas. Por dentro coordina
cinco colaboradores: almacenamiento, notificaciones, calendarios, tiempo real y
perfil. Crear un evento es una sola llamada, pero por dentro ocurre lo
siguiente:

```
crear(datos)
  ├─ valida y normaliza
  ├─ guarda cifrado             (AlmacenamientoEventosService)
  ├─ programa los recordatorios (NotificacionesService)
  ├─ avisa a las otras sesiones (TiempoRealService)
  └─ publica la lista nueva     (BehaviorSubject)
```

Si la pantalla tuviera que orquestar esos cinco pasos, olvidar uno sería
cuestión de tiempo.

### 3.5 Strategy — de dónde sale la foto

`CamaraService.capturar(origen)` recibe `'camara'` o `'galeria'`. El resto del
código no se ramifica: elige la estrategia y el servicio hace lo demás,
incluido el permiso y el sustituto para navegador.

### 3.6 Guard — la autorización, en la tabla de rutas

`sesionGuard` protege todas las rutas privadas desde `app-routing.module.ts`.
Está ahí y no en cada página por una razón de seguridad: una pantalla nueva que
se olvide de comprobar la sesión es exactamente el hueco que encuentra una
prueba de penetración. Declarado en la tabla, la protección es lo que ocurre
por omisión y saltársela exige escribirlo.

La única ruta deliberadamente sin guardia es `/accesibilidad`, y el motivo está
en la sección 7.

### 3.7 Resultado tipado en lugar de excepciones

Ninguna operación que pueda fallar por causas ajenas al programa lanza una
excepción. Todas devuelven un resultado con forma fija:

```ts
{ ok: boolean; mensaje: string; codigo?: string; datos?: T }
```

El `mensaje` está escrito para que lo lea una persona, no para un registro. Que
el tipo obligue a mirar `ok` es lo que evita el fallo silencioso.

---

## 4. Comparación con otros frameworks

*(Indicador 3 de la rúbrica)*

La comparación se hace contra lo que este proyecto necesitaba: cámara, GPS,
notificaciones, calendarios, accesibilidad y pruebas automatizadas, con un
equipo de dos personas y un trimestre.

| | **Ionic + Angular** | **React Native** | **Flutter** | **Nativo (Kotlin / Swift)** |
|---|---|---|---|---|
| Lenguaje | TypeScript | JavaScript / TS | Dart | Kotlin · Swift |
| Interfaz | Web Components en WebView | Componentes nativos | Lienzo propio (Skia) | Nativa |
| Rendimiento gráfico | Suficiente para listas y formularios | Alto | Muy alto | Máximo |
| Acceso a hardware | Plugins de Capacitor | Módulos nativos / Expo | Plugins | Directo |
| Reutilización web | **Total**: la misma base es PWA | Parcial (RN Web) | Parcial | Nula |
| Accesibilidad | **ARIA y lectores del sistema, estándar web** | API propia | Widgets de semántica | Nativa |
| Curva de aprendizaje | Baja si se sabe web | Media | Media-alta (Dart) | Alta ×2 |
| Pruebas de interfaz | Cypress, Playwright, cualquier herramienta web | Detox | Driver propio | Espresso · XCUITest |
| Tamaño del APK | Mayor (WebView) | Medio | Medio-alto | Mínimo |

### 4.1 Fortalezas de Ionic, comprobadas en este proyecto

1. **Las pruebas de interfaz son pruebas web.** Las 75 pruebas de Cypress
   corren en un navegador, en poco más de veinte minutos y sin emulador. Con
   Flutter o nativo habría hecho falta un dispositivo encendido para cada una.
2. **La accesibilidad viene del estándar.** `aria-live`, `aria-label`,
   `role="status"` y la navegación por tabulador funcionan porque son HTML, y
   el lector de pantalla del sistema los entiende sin trabajo extra. La
   auditoría automática de la sección 7 **sólo es posible** porque el árbol es
   un DOM que se puede recorrer.
3. **Un solo lenguaje.** Modelo, servicios, pantallas y pruebas en TypeScript.
   Un cambio en `Evento` lo marca el compilador en los 37 archivos de prueba.
4. **La misma base es aplicación web.** `npm run build` produce un sitio
   estático que funciona en el navegador, y es sobre él que corre Cypress.

### 4.2 Debilidades, también comprobadas

1. **Animaciones y listas largas.** Con cientos de tarjetas la interfaz se nota
   menos fluida que la nativa. Se mitiga con `trackBy` y con el filtrado en
   memoria, pero el techo existe.
2. **El puente a lo nativo es asíncrono.** Cada llamada a la cámara o al GPS
   cruza una frontera. No es lento, pero obliga a diseñar con esperas por
   todas partes.
3. **Lo que el navegador no tiene, hay que simularlo.** Las notificaciones
   push no existen fuera del dispositivo; en navegador el servicio lo declara
   (`disponible: false`) en lugar de fingir que funcionan. Es honesto, pero
   significa que esa parte sólo se prueba de verdad sobre el emulador.
4. **Dos puntos de entrada con las mismas clases.** El problema descrito en
   2.4. Un fallo que el compilador no ve es siempre peor que uno que sí.
5. **Tamaño.** El APK carga un WebView completo.

### 4.3 Por qué Ionic para este examen

Porque el entregable se juzga por funcionalidad, accesibilidad y pruebas
automatizadas, no por fotogramas por segundo. En esos tres ejes Ionic rinde más
por hora de trabajo que cualquier alternativa de la tabla. Si el encargo fuera
un juego o un editor de vídeo, la respuesta sería Flutter o nativo.

---

## 5. Diseño visual

*(Indicador 4 de la rúbrica)*

El sistema visual completo está en `src/theme/variables.scss` y se aplica con
las clases de `src/global.scss`. No hay colores sueltos en las plantillas: todo
sale de una variable.

### 5.1 Jerarquía visual

Cada pantalla tiene **un solo** elemento dominante, y el orden de lectura está
construido con tamaño, peso y color, no con adornos:

| Nivel | Elemento | Tamaño | Peso |
|---|---|---|---|
| 1 | Título de la pantalla (`ion-title size="large"`) | 1,75 rem | 700 |
| 2 | Título de sección (`.titulo-seccion`) | 1,15 rem | 650 |
| 3 | Título de tarjeta (`ion-card-title`) | 1,05 rem | 600 |
| 4 | Cuerpo | 1 rem | 400 |
| 5 | Nota secundaria (`.nota`, `ion-card-subtitle`) | 0,85 rem | 400, color atenuado |

En la agenda el elemento dominante es la tarjeta del evento; el resumen de
cifras va arriba, en tipografía menor, porque es contexto y no contenido.

### 5.2 Balance

La retícula es de una columna con márgenes iguales (`16px`), y el peso visual
se reparte: el panel de resumen distribuye cuatro cifras en una fila de ancho
igual, y las acciones de cada tarjeta se alinean a la derecha, de modo que la
columna izquierda queda libre para el texto. El botón flotante de crear ocupa
la esquina inferior derecha —zona del pulgar— y es el único elemento que rompe
la retícula, precisamente para que destaque.

### 5.3 Contraste

Es el punto donde más se trabajó, porque es medible. La paleta se eligió
calculando la razón de contraste de cada par, y **esa comprobación está
automatizada**: `PARES_DE_COLOR` en `src/app/accesibilidad/accesibilidad.page.ts`
enumera cada combinación usada con su mínimo exigido, y una prueba unitaria
recorre la lista entera.

| Par | Razón | Mínimo WCAG | Uso |
|---|---|---|---|
| Texto principal sobre fondo | 15,9 : 1 | 4,5 : 1 (AA) | Cuerpo |
| Texto atenuado sobre fondo | 7,1 : 1 | 4,5 : 1 | Notas |
| Blanco sobre primario | 5,3 : 1 | 4,5 : 1 | Barra y botones |
| Blanco sobre peligro | 4,8 : 1 | 4,5 : 1 | Eliminar |
| Texto sobre advertencia | 8,9 : 1 | 4,5 : 1 | Insignias |

Si alguien cambia un color del tema y rompe un mínimo, la prueba falla con el
nombre del par. Es la única forma de que el contraste no se degrade con el
tiempo.

El modo de alto contraste del usuario (sección 7) sube todos los pares por
encima de **7 : 1**, el nivel AAA.

### 5.4 Ritmo

Todos los espacios son múltiplos de 4 px, declarados como variables:

```scss
--espacio-xs: 4px;   --espacio-sm: 8px;
--espacio-md: 16px;  --espacio-lg: 24px;  --espacio-xl: 32px;
```

El radio de esquina sigue la misma escala (`8px` en controles, `16px` en
tarjetas). El resultado es que las separaciones se perciben como un pulso
regular y no como decisiones caso a caso.

### 5.5 Proporción

- Los títulos siguen una escala tipográfica de razón ≈ 1,2.
- Las tarjetas ocupan el ancho completo menos el margen: en una pantalla
  estrecha, dos columnas obligarían a truncar títulos.
- Todo objetivo táctil mide al menos **44 × 44 px** (WCAG 2.5.8). Los botones
  pequeños de Ionic se quedan cortos, así que `global.scss` les fija un mínimo.
- La escala de texto del usuario multiplica la raíz tipográfica, no los
  tamaños uno a uno, de modo que las proporciones se conservan al ampliar.

---

## 6. Componentes de interfaz

*(Indicador 5 de la rúbrica)*

| Familia | Componentes usados | Dónde y para qué |
|---|---|---|
| **Botones** | `ion-button` (solid, outline, clear), `ion-fab-button`, `ion-buttons` | Crear evento (flotante), acciones de tarjeta, conectar/desconectar calendarios |
| **Menús** | `ion-menu`, `ion-menu-button`, `ion-item` con `aria-current` | Navegación lateral, con la sección activa marcada |
| **Formularios** | `ion-input`, `ion-textarea`, `ion-datetime`, `ion-toggle`, `ion-checkbox`, `ion-range`, `ion-searchbar`, `ion-segment` | Formulario de evento, preferencias, ajustes de accesibilidad |
| **Listas** | `ion-list`, `ion-item`, `ion-card`, `ion-chip`, `ion-badge` | Agenda, bandeja de avisos, comprobaciones de la auditoría |
| **Navegadores** | `ion-router-outlet`, `ion-segment` como filtro, `ion-refresher` | Rutas con carga diferida; filtros próximos/hoy/pasados/todos |
| **Superposiciones** | `ion-modal`, `ion-alert`, `ion-action-sheet`, `ion-toast`, `ion-loading` | Formulario de evento (modal), confirmaciones, menú contextual, avisos |
| **Indicadores** | `ion-progress-bar`, `ion-skeleton-text`, `ion-spinner` | Importación de calendarios, carga inicial |

### 6.1 Decisiones, no catálogo

- **Modal y no página** para el formulario de evento: crear un evento es una
  tarea corta que interrumpe otra; una página nueva perdería el contexto de la
  lista.
- **Hoja de acciones y no menú** para las acciones de tarjeta: en una pantalla
  estrecha, cinco acciones caben en la hoja y no caben en la tarjeta.
- **Alerta con `inputs` y no otro modal** para cambiar recordatorios: es una
  decisión de una línea, no merece una pantalla.
- **Segmento y no desplegable** para el filtro: cuatro opciones, visibles de un
  vistazo, un toque en lugar de dos.
- **Insignia con texto, no sólo color**, para el estado del evento. Decir
  "cancelado" además de pintarlo de rojo es el criterio 1.4.1 de WCAG, y es la
  diferencia entre una interfaz usable y una que excluye al 8 % de los hombres.

### 6.2 Formularios que explican

El formulario de evento no se limita a deshabilitar el botón cuando los datos
no sirven: dice qué falta.

```ts
get problema(): string {
  if (this.titulo.trim().length < 3) return 'El título necesita al menos 3 caracteres.';
  if (!this.inicio) return 'Indica cuándo comienza el evento.';
  if (!this.todoElDia && Date.parse(this.fin) <= Date.parse(this.inicio))
    return 'El evento no puede terminar antes de comenzar.';
  return '';
}
```

Ese texto se pinta bajo el formulario **y** se anuncia al lector de pantalla
cuando alguien intenta guardar. Un botón apagado sin explicación deja al
usuario pulsando algo que no reacciona.

---

## 7. Interfaces intuitivas y accesibles

*(Indicador 6 de la rúbrica)*

### 7.1 Ajustes del propio usuario

La pantalla `/accesibilidad` permite cambiar cuatro cosas, con vista previa
inmediata:

| Ajuste | Qué hace | Cómo |
|---|---|---|
| Tamaño del texto | De 100 % a 200 % | Variable CSS en la raíz; todo está en `rem` |
| Alto contraste | Sube la paleta por encima de 7 : 1 | Clase `alto-contraste` en `<html>` |
| Menos movimiento | Elimina transiciones | Clase `menos-movimiento` |
| Subrayar enlaces | Los distingue sin depender del color | Clase `subrayar-enlaces` |
| Anuncios de voz | Activa o silencia la región `aria-live` | — |

**Esta pantalla es la única sin guardia de sesión, y es deliberado.** Quien
necesita alto contraste lo necesita también para leer el formulario de acceso.
Por el mismo motivo, estas preferencias son las únicas que se guardan **sin
cifrar**: la clave de cifrado se deriva de la contraseña y no existe antes de
escribirla. Guardar aquí un dato personal sería un error; guardar "el texto al
150 %" no lo es.

Si el sistema operativo declara `prefers-reduced-motion`, la aplicación lo
hereda la primera vez. Una elección explícita del usuario siempre gana sobre
la del sistema.

### 7.2 Anuncios para lectores de pantalla

`AccesibilidadService.anunciar()` escribe en una región `aria-live` creada una
sola vez en el documento. Limpia el texto antes de escribir el nuevo —si no, un
mensaje repetido no se vuelve a leer— y usa `assertive` sólo para errores:
interrumpir al usuario por una confirmación es tan molesto como no avisarle de
un fallo.

### 7.3 Criterios WCAG 2.2 cubiertos

| Criterio | Cómo se cumple |
|---|---|
| 1.1.1 Contenido no textual | `alt` en las fotos; iconos decorativos con `aria-hidden` |
| 1.3.1 Información y relaciones | Encabezados en orden, listas reales, `<label>` asociadas |
| 1.4.1 Uso del color | Estado y sincronización se dicen con palabras |
| 1.4.3 / 1.4.6 Contraste | Paleta verificada; modo AAA opcional |
| 1.4.4 Cambio de tamaño | Zoom permitido; `user-scalable=no` eliminado de `index.html` |
| 1.4.12 Espaciado | Interlineado 1,5 en el cuerpo |
| 2.1.1 Teclado | Todo alcanzable con tabulador, sin `tabindex` positivos |
| 2.3.3 Animación por interacción | Modo "menos movimiento" |
| 2.4.1 Evitar bloques | Enlace "Saltar al contenido" |
| 2.4.2 Título de página | `<title>` por pantalla |
| 2.4.4 Propósito del enlace | Texto descriptivo, nunca "aquí" |
| 2.4.7 Foco visible | Anillo de 3 px con contraste propio |
| 2.5.8 Tamaño del objetivo | Mínimo 44 × 44 px |
| 3.1.1 Idioma | `<html lang="es">` |
| 3.3.1 Identificación de errores | Mensaje escrito **y** anunciado |
| 4.1.2 Nombre, función, valor | `aria-label` en todo control sin texto |
| 4.1.3 Mensajes de estado | `role="status"` y `aria-live` |

### 7.4 La auditoría automática

`AuditoriaAccesibilidadService` recorre el documento y ejecuta **13
comprobaciones** sobre el árbol real, no sobre el código fuente. Entre otras:
imágenes sin texto alternativo, controles sin nombre accesible, saltos de nivel
en los encabezados, `tabindex` positivos, objetivos táctiles pequeños, idioma
declarado y contraste calculado sobre los colores computados.

El cálculo de contraste es propio y sigue la fórmula de luminancia relativa de
WCAG:

```ts
export function razonDeContraste(frente: string, fondo: string): number | null
```

La auditoría **se denunció a sí misma dos veces**, y las dos veces el arreglo
fue del servicio y no de la prueba. El cálculo del nombre accesible ignoraba la
asociación nativa `<label for="…">`, con lo que marcaba como incumplimiento un
formulario correctamente etiquetado; se añadió `etiquetaNativa()`. Y miraba
sólo el elemento anfitrión, cuando varios componentes de Ionic —`ion-menu-button`
entre ellos— **trasladan** el `aria-label` de la plantilla al `<button>` que
esconden en su shadow DOM y lo borran del anfitrión; se añadió
`nombreDelegado()`. Los dos son el mismo tipo de falso positivo, y es el más
caro de todos: el que enseña al equipo a ignorar la herramienta.

El informe se puede copiar al portapapeles para pegarlo en la documentación, y
`cypress/e2e/07-accesibilidad.cy.ts` lo ejecuta **sobre cada pantalla de la
aplicación**, exigiendo cero incumplimientos. Esa es la "auditoría periódica"
del enunciado: no un documento, una prueba que falla. Esa exigencia encontró
además dos defectos reales en la propia aplicación: cuatro botones de menú sin
nombre accesible —los de las pantallas de las unidades anteriores, que nunca
habían pasado por una auditoría— y una región de anuncios que sólo se creaba
con el primer mensaje, cuando un lector de pantalla sólo lee los cambios de una
región que ya estaba en el documento.

### 7.5 Lo que la herramienta no ve

Ninguna auditoría automática sustituye a la revisión manual. Lo comprobado a
mano con TalkBack sobre el emulador: el orden de lectura de la tarjeta de
evento (por eso hay un resumen hablado único por tarjeta, en lugar de que el
lector recite cada insignia por separado), el recorrido completo del formulario
con teclado externo, y que el foco vuelva a un sitio razonable al cerrar el
modal.

---

## 8. Periféricos del dispositivo

*(Indicador 7 de la rúbrica)*

| Periférico | Plugin | Uso en la agenda |
|---|---|---|
| Cámara / galería | `@capacitor/camera` | Foto del evento (entrada, cartel, lugar) |
| GPS | `@capacitor/geolocation` | "Usar mi ubicación" al fijar el lugar |
| Acelerómetro | `@capacitor/motion` | Pantalla de periféricos (Unidad 2) |
| Notificaciones push | `@capacitor/push-notifications` | Avisos en tiempo real vía FCM |
| Notificaciones locales | `@capacitor/local-notifications` | Recordatorios por proximidad |
| Almacenamiento | `@capacitor/preferences` | Base cifrada del dispositivo |
| Red | `@capacitor/network` | Estado de conexión en la barra |
| Compartir | `@capacitor/share` | Hoja nativa de compartición |

### 8.1 Recordatorios por proximidad

El enunciado pide recordatorios "por proximidad al evento". Se implementan con
notificaciones locales programadas, no con geovallas: la proximidad relevante
es temporal.

```ts
// src/app/services/notificaciones.service.ts
async programar(evento: Evento): Promise<void>
```

Cuatro decisiones que tiene el código y que no son evidentes:

1. **El identificador de cada notificación es estable**, derivado del id del
   evento y de los minutos de antelación con una función FNV-1a. Sin eso, al
   editar un evento se acumularían recordatorios duplicados en lugar de
   reemplazarse.
2. **Se cancela antes de programar.** Siempre, aunque el evento no haya
   cambiado de hora.
3. **No se programa nada en el pasado** ni para eventos cancelados.
4. **Se respeta la franja de silencio** del usuario (por omisión 23:00–07:00),
   incluida la que cruza la medianoche. Esta última es la que suele estar mal
   implementada: la comparación `desde <= hora < hasta` falla cuando `desde` es
   mayor que `hasta`.

Las cuatro están cubiertas por pruebas. La cuarta obligó además a fijar la
franja en las pruebas del servicio de eventos: sin ello, media suite pasaba o
fallaba según la hora a la que se ejecutara.

### 8.2 Permisos

Se piden **cuando se usan**, nunca al arrancar, y con el motivo delante. Si el
usuario los niega, la función se degrada en lugar de romperse: sin GPS se puede
escribir el lugar a mano; sin cámara, elegir de la galería; sin notificaciones,
la agenda sigue funcionando y la pantalla de perfil explica qué se perdió.

---

## 9. Servicios web y APIs

*(Indicador 8 de la rúbrica)*

| Servicio | Autenticación | Para qué |
|---|---|---|
| **Google Calendar API v3** | OAuth 2.0, token de portador | Importar y exportar eventos |
| **Microsoft Graph v1.0** | OAuth 2.0, token de portador | Importar y exportar eventos |
| **Nominatim (OpenStreetMap)** | Ninguna | Geocodificación directa e inversa |
| **Firebase Cloud Messaging** | Registro del dispositivo | Notificaciones push |
| **JSONPlaceholder** | Ninguna | Importación de tareas (Unidad 3) |
| **Archivo `.ics`** | — | Intercambio con cualquier calendario |

### 9.1 Cómo se habla con las APIs

Todo pasa por `ApiService.peticion<T>()`, que centraliza tiempo de espera,
reintentos, traducción de errores y registro. Dos reglas que el código hace
cumplir:

- **El token va en la cabecera `Authorization`, nunca en la URL.** Una URL
  acaba en los registros del servidor, en el historial y en la cabecera
  `Referer`.
- **Los errores se traducen a un mensaje legible.** `401` no es "401", es
  "La sesión con Google Calendar caducó. Vuelve a conectarla".

### 9.2 Archivos `.ics` (RFC 5545)

`src/app/core/ics.ts` implementa el formato a mano, sin dependencias. Lo que
exige la norma y suele incumplirse:

- Fin de línea **CRLF**, no `\n`.
- Plegado a **75 octetos** —octetos, no caracteres: una tilde ocupa dos.
- Escapado de `,`, `;`, `\` y los saltos de línea.
- `VALUE=DATE` para los eventos de todo el día.
- Resolución de **un segundo**: los milisegundos se pierden en el viaje, y hay
  una prueba que lo documenta en lugar de fingir que no pasa.

La importación deduplica por `proveedor:idExterno`, de modo que importar dos
veces el mismo archivo no crea eventos repetidos.

### 9.3 Sincronización entre dispositivos

`TiempoRealService` usa `BroadcastChannel` para propagar los cambios entre
sesiones del mismo usuario. La resolución de conflictos es **la versión más
alta gana**, y en empate gana el cambio local:

```ts
ganaElRecibido(local: Evento, recibido: Evento): boolean
```

Cada evento lleva un número de versión que se incrementa en cada edición. Un
borrado con una versión antigua se rechaza: si no, reabrir un portátil viejo
borraría un evento que se había restaurado.

Es importante decir qué alcanza esto y qué no: `BroadcastChannel` sincroniza
**pestañas y sesiones del mismo dispositivo**. La sincronización entre
teléfonos distintos del mismo usuario está resuelta por diseño —el servicio
está aislado tras una interfaz y la resolución de conflictos ya funciona— pero
el transporte real exigiría un servidor con WebSocket, que queda fuera del
alcance del examen. Se declara en las limitaciones y no se presenta como
terminado.

### 9.4 Compartición social

`CompartirService` intenta cuatro caminos, en orden, y usa el primero que
exista: hoja nativa de Capacitor → `navigator.share` del navegador → enlace de
intención de la red (WhatsApp, Telegram, X, correo) → copiar al portapapeles.
El texto compartido **nunca incluye coordenadas ni la fotografía**: compartir
un evento no debería revelar dónde estuvo la persona.

---

## 10. Optimización de la interacción con las APIs

*(Indicador 9 de la rúbrica)*

Siete medidas, todas con prueba que las verifica.

### 10.1 Caché con vigencia y fusión de peticiones

`CacheService` guarda cada respuesta con su vigencia y, lo más importante,
**fusiona las peticiones en vuelo**: si tres componentes piden el mismo recurso
antes de que llegue la primera respuesta, sale una sola petición a la red.

```ts
async obtener<T>(clave: string, productor: () => Promise<T>, vigenciaMs?: number): Promise<T>
```

Vigencias elegidas por la naturaleza del dato: 5 minutos por omisión, 1 minuto
para listas de calendario (cambian), 30 minutos para geocodificación (una
esquina no se mueve). Los fallos **no se guardan**: cachear un error convierte
un problema de un segundo en uno de cinco minutos.

El servicio lleva estadísticas de aciertos, fallos y fusiones, visibles en la
pantalla de diagnóstico.

### 10.2 Redondeo de coordenadas antes de consultar

Las coordenadas se redondean a cinco decimales (~1 metro) antes de usarse como
clave de caché. Sin eso, el GPS devuelve un valor ligeramente distinto en cada
lectura y la caché nunca acierta.

### 10.3 Lo que se puede calcular, no se pide

`recomendarSimilares()` —los eventos parecidos que pide el enunciado— se
resuelve **en el dispositivo**, cruzando etiquetas, cercanía geográfica
(fórmula de Haversine) y proximidad temporal entre los eventos que el usuario
ya tiene. Cero peticiones de red, cero datos personales enviados a terceros y
funciona sin conexión. Hay una prueba que verifica justamente que no se llama a
la API.

### 10.4 Las peticiones piden sólo lo necesario

A Google se le pide `singleEvents=true` y una ventana temporal acotada, no el
calendario entero. A Graph se le manda `Prefer: outlook.timezone="UTC"` para no
tener que adivinar zonas horarias en el cliente.

### 10.5 Primero local, después red

Las pantallas pintan con los datos del dispositivo y luego actualizan. Crear un
evento sin conexión funciona: queda en estado `pendiente` y se envía cuando hay
red. La insignia dice "sólo en el teléfono" mientras tanto, con palabras.

### 10.6 Reintentos con espera creciente, y sólo donde procede

Se reintenta ante fallos de red y errores 5xx. **No** se reintenta un 401 ni un
403: repetir una petición mal autenticada no la arregla y puede bloquear la
cuenta.

### 10.7 Carga diferida

Cada pantalla es un paquete aparte. El arranque sólo descarga el acceso.

---

## 11. Pruebas automatizadas

Tres niveles, con responsabilidades separadas.

### 11.1 Unitarias — Vitest

**826 pruebas en 37 archivos**, sin red ni dispositivo.

```powershell
npm run test:ci
```

Las que responden directamente al enunciado:

| Archivo | Pruebas | Qué garantiza |
|---|---|---|
| `evento.service.spec.ts` | ~60 | Ciclo completo del evento, avisos de cambio de hora, importación sin duplicados |
| `calendario.service.spec.ts` | ~55 | Adaptadores Google/Outlook, token cifrado y fuera de la URL, ida y vuelta `.ics` |
| `auditoria-accesibilidad.service.spec.ts` | 61 | Las 13 comprobaciones WCAG y **el contraste de toda la paleta** |
| `notificaciones.service.spec.ts` | ~45 | Orden de permisos, identificadores estables, franja de silencio |
| `tiempo-real.service.spec.ts` | ~30 | Resolución de conflictos por versión |
| `almacenamiento-eventos.service.spec.ts` | ~30 | Cifrado en reposo, aislamiento por usuario, datos corruptos |

Dos fallos que las pruebas encontraron en el código, y que se corrigieron en el
código:

1. La auditoría no reconocía `<label for="…">` como nombre accesible y
   denunciaba formularios correctos.
2. Dos pantallas sobrescribían su suscripción si `ngOnInit` se llamaba dos
   veces, dejando viva la anterior.

### 11.2 Extremo a extremo en navegador — Cypress

**75 pruebas en 7 archivos**, contra la aplicación compilada.

```powershell
npm run e2e
```

| Archivo | Qué recorre |
|---|---|
| `01-autenticacion.cy.ts` | Registro, acceso, bloqueo por intentos, rutas protegidas |
| `02-tareas.cy.ts` | CRUD de tareas y cifrado visible en el almacenamiento |
| `03-sincronizacion.cy.ts` | Importación desde la API, sin conexión, sin duplicados |
| `04-diagnostico.cy.ts` | Registro, rendimiento y auditoría de seguridad |
| `05-eventos.cy.ts` | Agenda completa: crear, editar, cancelar, eliminar, filtrar, buscar, cifrado y aislamiento entre cuentas |
| `06-calendario.cy.ts` | Conexión de proveedores, token cifrado, importación `.ics`, deduplicación |
| `07-accesibilidad.cy.ts` | Ajustes del usuario y **auditoría con cero incumplimientos en cada pantalla** |

Tres detalles del entorno que costaron encontrar y que quedan documentados en
`cypress/support/e2e.ts`, porque volverán a aparecer:

- Durante una transición, Ionic mantiene en el árbol la página que sale y la
  que entra. Un `data-test` presente en ambas devuelve dos elementos.
- Con `includeShadowDom`, `cy.get('button').contains(texto)` baja hasta el
  `<span>` interior, que lleva `pointer-events: none` y no se puede pulsar.
- El contenido de Ionic se desplaza dentro de un contenedor `position: fixed`;
  desplazar al borde superior deja el elemento bajo la barra de título. De ahí
  `scrollBehavior: 'center'`.

### 11.3 Sobre emulador — Appium

Nueve escenarios sobre el APK instalado, para lo que sólo existe en el
dispositivo: permisos del sistema, cámara y GPS reales.

```powershell
npm run e2e:movil
```

Conviene decir qué **no** cubren: son los escenarios de las unidades 2 y 3
—tareas, cámara, GPS, pérdida de red, vuelta desde el segundo plano y la
auditoría de seguridad—, y ninguno ejercita lo nuevo del examen. La entrega de
una notificación con la aplicación en segundo plano, que es lo que pediría
probar aquí, depende del proyecto de Firebase que esta entrega no incluye; está
declarado entre las limitaciones del apartado 13.

### 11.4 Seguridad

`AuditoriaService` ejecuta 12 controles basados en OWASP Mobile Top 10 desde la
pantalla de diagnóstico, y `04-diagnostico.cy.ts` exige que pasen. Las pruebas
que afectan a lo nuevo del examen: el token de calendario queda cifrado en el
dispositivo (`AES-GCM-256` en el volcado, el token no), nunca viaja en una URL,
y la pantalla de perfil no lo muestra entero.

---

## 12. Cómo ejecutar el proyecto

```powershell
npm install
```

```powershell
npm start
```

```powershell
npm run test:ci
```

```powershell
npm run e2e
```

```powershell
npm run lint
```

Para el dispositivo:

```powershell
npm run build; npx cap sync android; npx cap open android
```

---

## 13. Limitaciones conocidas

Se declaran porque un entregable que oculta sus límites no es confiable.

1. **La sincronización entre dispositivos distintos no tiene transporte.**
   `BroadcastChannel` cubre sesiones del mismo dispositivo. El modelo, el
   versionado y la resolución de conflictos están resueltos y probados; falta
   el servidor WebSocket, fuera del alcance del examen.
2. **Google y Outlook necesitan un token obtenido fuera de la aplicación.** No
   hay flujo OAuth completo con navegador incrustado: se pega un token de
   acceso. El código que habla con las dos APIs es el definitivo; lo que falta
   es la obtención del token.
3. **Las notificaciones push requieren el proyecto de Firebase.** En navegador
   el servicio declara `disponible: false` en lugar de simularlas.
4. **La auditoría de accesibilidad no sustituye la revisión manual.** Detecta
   lo que se puede medir en el árbol; no detecta que un texto alternativo sea
   inútil o que el orden de lectura no tenga sentido.
5. **El rendimiento con listas muy largas no se midió** más allá de unos cientos
   de eventos.
