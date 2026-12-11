# Unidad 3 — Emuladores, depuración y pruebas automatizadas

> Anexo técnico de la Evaluación Sumativa de la Unidad 3. El informe entregado
> en PDF resume este documento en seis páginas; aquí está el detalle completo,
> con los comandos exactos y las decisiones que hay detrás de cada uno.
>
> | | |
> |---|---|
> | **Asignatura** | Desarrollo de Aplicaciones Móviles |
> | **Institución** | Instituto Profesional San Sebastián |
> | **Profesor** | Boris Marcelo Belmar Muñoz |
> | **Integrantes** | Diego Abaroa · Claudio Ramos |
> | **Proyecto** | `todo-ionic` — continuación de las Unidades 1 y 2 |

---

## 1. Qué se agregó en esta unidad

La aplicación ya existía. Lo que se construyó aquí es lo que permite confiar en
ella: una matriz de emuladores, instrumentos de depuración dentro de la propia
aplicación y tres niveles de pruebas que se ejecutan sin intervención. A eso se
sumaron los requisitos funcionales de la evaluación.

| Requisito de la evaluación | Dónde está resuelto |
|---|---|
| Autenticación robusta | `src/app/services/auth.service.ts` — PBKDF2-SHA256, 210.000 iteraciones |
| Cifrado de datos sensibles | `src/app/services/cifrado.service.ts` — AES-GCM-256 con clave derivada de la contraseña |
| Sincronización con servicio web | `src/app/services/sincronizacion.service.ts` y `api.service.ts` |
| Importación desde una API externa | JSONPlaceholder, sin credenciales |
| Auditoría / prueba de penetración | `src/app/services/auditoria.service.ts` — 12 controles OWASP Mobile Top 10 |
| Pruebas automatizadas de cámara y GPS | `*.spec.ts`, `cypress/e2e/` y `e2e-movil/pruebas-appium.mjs` |
| Emuladores | `scripts/emuladores/crear-avds.ps1` y `scripts/matriz-movil.mjs` |

---

## 2. Emuladores

### 2.1 Los dispositivos virtuales

| AVD | Nivel | Android | Perfil | Pantalla | Para qué |
|---|---|---|---|---|---|
| `MisTareas_API30_Pixel4` | 30 | 11 | Pixel 4 | 1080×2280 · 440 dpi | Equipo antiguo todavía en uso |
| `MisTareas_API34_Pixel6` | 34 | 14 | Pixel 6 | 1080×2400 · 420 dpi | Parque actual, dispositivo de referencia |
| `MisTareas_API36_Pixel7` | 36 | 16 | Pixel 7 | 1080×2400 · 420 dpi | Versión más reciente |
| `MisTareas_API36_Tablet` | 36 | 16 | Medium tablet | 2560×1600 · 320 dpi | Pantalla ancha |

Se crean con un solo comando:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/emuladores/crear-avds.ps1
```

El script descarga la imagen de sistema que falte, crea el AVD con
`avdmanager` y **reescribe `config.ini`**: `avdmanager` deja el dispositivo con
poca memoria y sin cámara emulada, y con eso no se puede probar la fotografía.
Los valores que se fijan son la resolución y densidad del perfil, 2 GB de RAM,
10 GB de partición de datos y la cámara trasera emulada.

### 2.2 La matriz

```powershell
npm run appium        # en una terminal: servidor de automatización
npm run e2e:matriz    # en otra: los cuatro emuladores, uno detrás de otro
```

`scripts/matriz-movil.mjs` arranca cada emulador, espera a que termine de
iniciar leyendo `sys.boot_completed` (no basta con `adb wait-for-device`:
responde antes de que el sistema esté utilizable), instala el APK, ejecuta la
suite, guarda las capturas y el Logcat en `e2e-movil/capturas/<etiqueta>/` y lo
apaga antes de pasar al siguiente. Nunca hay dos emuladores encendidos: con la
CPU repartida, los tiempos de espera se vuelven impredecibles y las pruebas
empiezan a fallar por motivos que no están en el código.

### 2.3 Resultado de la matriz

| Emulador | Casos | Resultado |
|---|---|---|
| `MisTareas_API30_Pixel4` (Android 11) | 0/9 | La aplicación no dibuja: WebView anterior al soporte de Angular |
| `MisTareas_API34_Pixel6` (Android 14) | 9/9 | Todo verde; dispositivo de referencia |
| `MisTareas_API36_Pixel7` (Android 16) | 4/9 | Falla la automatización de la hoja de acción de la cámara |
| `MisTareas_API36_Tablet` (Android 16) | 5/9 | Igual que el anterior; la auditoría sí pasa |

Los dos casos de Android 16 merecen una aclaración, porque el resultado no
dice lo que parece. La aplicación funciona: las capturas muestran la hoja
«Adjuntar imagen a la tarea» dibujada sobre el formulario, con sus tres
opciones. Lo que ocurre es que en Android 16 esa hoja —que el WebView dibuja
dentro de la página, no como diálogo nativo— no aparece en el árbol de
accesibilidad, así que la prueba no encuentra el texto «Tomar foto» y no puede
tocarlo; los tres casos que vienen después dependen de ese paso. Se probó con
`enableMultiWindows`, `allowInvisibleElements` e `ignoreUnimportantViews` sin
cambio. Es una limitación de la automatización en esa versión, no un fallo de
la aplicación, y por eso el dispositivo de referencia de la suite es Android
14.

---

## 3. Técnicas de depuración

| Instrumento | Para qué sirvió |
|---|---|
| **Logcat filtrado** | `adb -s emulator-5554 logcat -d` guardado en cada corrida, con las líneas de la aplicación, de Capacitor y del WebView |
| **Pantalla de Diagnóstico** | Plataforma, conexión, registro con niveles, tabla de rendimiento y auditoría, todo exportable al portapapeles |
| **Registro con niveles** | `registro.service.ts`: `debug` en desarrollo, `aviso` en producción; la aplicación captura errores globales y rechazos de promesa |
| **Medición de tiempos** | `rendimiento.service.ts` mide cada operación y marca la fila cuando el percentil 95 supera el umbral |
| **Árbol de accesibilidad** | `adb exec-out uiautomator dump`, y el mismo árbol desde Appium, para ver qué publica el WebView |
| **Repetición de la suite** | `scripts/estabilidad.sh` ejecuta las pruebas N veces y cuenta cuántas corridas fallan |

### 3.1 Cinco fallas reales y cómo se encontraron

**Suite intermitente (3 de cada 10 corridas).** El fallo cambiaba de archivo
cada vez, señal de que dependía del orden y no del código. `scripts/estabilidad.sh 10`
lo confirmó. La causa está en el constructor de pruebas de Angular: la opción
`isolate` viene en `false` «para parecerse a Karma», de modo que todos los
`*.spec.ts` comparten el registro de módulos y el estado de los dobles se filtra
entre archivos. Con `"isolate": true` en `angular.json`, doce corridas seguidas
sin un solo fallo.

**`NG01052: formGroup expects a FormGroup instance`.** El formulario de acceso se
construía después de un `await` dentro de `ngOnInit`, así que el primer dibujado
ocurría sin formulario. Se corrigió construyéndolo en el constructor.

**Un botón que no respondía en el emulador.** Las pruebas móviles tocaban
«Agregar tarea» y no pasaba nada, sin error ni rastro en el registro. El árbol de
accesibilidad mostró el motivo: el WebView publica cada botón **dos veces**, como
`android.widget.Button` con las coordenadas reales y como `android.widget.TextView`
con el mismo texto pero otra posición. Medido sobre el botón de guardar:
`[70,999][1010,1099]` contra `[65,406][1015,471]`, casi 600 píxeles de diferencia.
El toque caía sobre otro control. La suite ahora busca el nodo `Button`, espera a
que sus límites dejen de moverse y toca su centro con `mobile: clickGesture`.

**La auditoría se auditó a sí misma.** En el emulador el control M8-01 («el
registro no filtra secretos») daba fallido, y el saneamiento estaba bien: sus
pruebas unitarias pasaban. El control escribía su entrada de prueba a nivel
`debug` y en producción el registro descarta ese nivel, así que después no
encontraba su propia entrada. Ahora la escribe como `aviso` y la busca por
mensaje, no por posición; la regresión quedó cubierta por una prueba que fija
el nivel de producción.

**Estilos ausentes con `ng serve`.** Las pruebas de Cypress fallaban porque los
componentes de Ionic aparecían sin estilos: `ion-toolbar` se dibujaba como texto
plano. Comparando la salida del servidor de desarrollo con la compilación de
producción se comprobó que el CSS de los componentes sí está en la compilación.
Desde entonces las pruebas web corren contra `www/` servido de forma estática
(`scripts/servidor-estatico.mjs`), que además es exactamente lo que se instala en
el teléfono.

**Una prueba que fallaba una vez de cada doce.** La repetición de la suite
volvió a pagar: en la corrida número seis falló `cifrado.service.spec.ts`, la
prueba que comprueba que un paquete alterado no se puede descifrar. Alteraba un
carácter del texto en base64, y los últimos caracteres de una cadena con
relleno llevan bits que no se usan: a veces el cambio decodificaba exactamente
los mismos bytes, el descifrado funcionaba y la prueba —que esperaba un fallo—
se ponía roja. Ahora altera un byte del contenido decodificado, con lo que el
resultado es siempre el mismo.

**Pantalla en blanco en Android 11.** La aplicación instala y abre, pero no
dibuja nada. El proyecto declara en `.browserslistrc` el soporte oficial de
Angular (Chrome ≥ 107) y el WebView que trae la imagen `google_apis` de API 30 es
anterior; como esa imagen no incluye Play Store, tampoco puede actualizarse. En
un teléfono real con Android 11 el WebView sí se actualiza por Play Store. Queda
documentado con capturas y Logcat en `e2e-movil/capturas/android-11-api30-pixel4/`.

---

## 4. Pruebas automatizadas

| Nivel | Herramienta | Alcance | Orden |
|---|---|---|---|
| Unitarias e integración | Vitest (constructor de Angular) | 244 pruebas en 20 archivos | `npm run test:ci` |
| Extremo a extremo, navegador | Cypress sobre la compilación de producción | 24 pruebas en 4 archivos | `npm run e2e` |
| Extremo a extremo, dispositivo | Appium + UiAutomator2 | 9 casos por emulador | `npm run e2e:matriz` |
| Estabilidad | Repetición de la suite unitaria | 12 corridas seguidas sin fallos | `npm run test:estabilidad` |

### 4.1 Por qué Vitest y no Jest

Angular 22 integra Vitest como corredor oficial a través de
`@angular/build:unit-test`. La forma de escribir las pruebas es la misma que en
Jest —`describe`, `it`, `expect`, dobles y espías—, de modo que lo que la
evaluación pide se cumple igual; usar Jest obligaría a sostener una
configuración paralela que el framework ya no mantiene.

### 4.2 Qué cubre cada nivel

- **Unitarias**: los servicios de cámara, ubicación, almacenamiento cifrado,
  autenticación, sincronización, API, registro, rendimiento y auditoría, con los
  plugins de Capacitor sustituidos por dobles; y las páginas con su lógica de
  presentación.
- **Cypress** (`cypress/e2e/`): autenticación (contraseñas débiles rechazadas,
  rutas protegidas, mismo mensaje para usuario inexistente y contraseña errónea,
  bloqueo tras cinco intentos), ciclo completo de una tarea, que al recargar la
  aplicación vuelva a pedir la contraseña, que el almacenamiento no contenga
  texto legible, importación y envío contra la API, y la pantalla de diagnóstico.
- **Appium** (`e2e-movil/pruebas-appium.mjs`): lo que sólo existe en el
  dispositivo. Arranque, creación de cuenta escribiendo con el teclado del
  sistema, alta de tareas, ubicación informada por el GPS (`setGeoLocation`),
  fotografía con la cámara emulada, guardado con la evidencia adjunta, corte de
  conexión (`mobile: setConnectivity`), regreso desde segundo plano y la
  auditoría de seguridad ejecutada en el propio teléfono.

La suite móvil trabaja en el **contexto nativo**, sobre el árbol de
accesibilidad, y no en el WebView: el contexto WebView exige descargar un
Chromedriver que corresponda a la versión del WebView del emulador, lo que ata
las pruebas a una descarga externa en cada máquina.

---

## 5. Seguridad

| Control | Implementación |
|---|---|
| Contraseñas | PBKDF2-SHA256, 210.000 iteraciones, sal aleatoria de 16 bytes, comparación en tiempo constante |
| Cifrado de datos | AES-GCM-256 con IV de 12 bytes; la clave se deriva de la contraseña y vive sólo en memoria |
| Fuerza bruta | Bloqueo temporal tras cinco intentos fallidos |
| Sesión | Expira por inactividad dentro de una ventana de una hora |
| Privacidad | Al sincronizar sólo viajan el título y el estado; la foto y las coordenadas se quedan cifradas en el dispositivo |
| Transporte | `ApiService` rechaza cualquier origen que no sea HTTPS |

La auditoría (`auditoria.service.ts`) ejecuta doce controles trazados a OWASP
Mobile Top 10 (2024). Tres de ellos son pruebas de penetración en miniatura: uno
lee el almacenamiento como lo vería alguien con acceso al equipo y comprueba que
no haya texto legible, otro ataca una cuenta desechable con contraseñas
incorrectas hasta que el bloqueo responde, y el tercero revisa que el registro no
contenga secretos. Tras corregir el control M8-01 (sección 3.1), la auditoría ejecutada en el
emulador aprueba los doce controles: 100 %, sin hallazgos pendientes.

---

## 6. Limitaciones

- **Android 11 (API 30)**: pantalla en blanco por la versión del WebView de la
  imagen de sistema (sección 3.1). Corregirlo exige bajar el objetivo de
  compilación por debajo del soporte oficial de Angular o declarar Android 12
  como mínimo.
- **iOS**: no verificable. El simulador exige Xcode y macOS; el proyecto conserva
  la configuración de Capacitor, pero ninguna afirmación de este anexo se refiere
  a esa plataforma.
- **Autenticación local**: resuelve el requisito sin depender de claves de
  terceros. El punto de migración a Firebase Authentication es `AuthService`: su
  interfaz ya aísla al resto de la aplicación, de modo que sustituirlo no
  obligaría a tocar las pantallas ni los guardias de ruta.
