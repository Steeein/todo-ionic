import { defineConfig } from 'cypress';

/**
 * Configuración de las pruebas de extremo a extremo en navegador.
 *
 * Reparto de responsabilidades entre las tres capas de pruebas del proyecto:
 *
 *  - Vitest cubre la lógica (servicios, guardias, páginas) con dobles.
 *  - Cypress cubre los recorridos completos de la interfaz sobre la aplicación
 *    real servida por `ng serve`: registro, inicio de sesión, CRUD, cifrado
 *    visible en el almacenamiento, sincronización y auditoría.
 *  - Appium cubre lo que sólo existe en el dispositivo: cámara, GPS y permisos
 *    del sistema operativo, sobre el APK instalado en el emulador.
 */
export default defineConfig({
  e2e: {
    baseUrl: 'http://localhost:8201',
    specPattern: 'cypress/e2e/**/*.cy.ts',
    supportFile: 'cypress/support/e2e.ts',
    // Los componentes de Ionic usan shadow DOM: sin esto no se alcanza el
    // <input> nativo que hay dentro de <ion-input>.
    includeShadowDom: true,
    viewportWidth: 414,
    viewportHeight: 896,
    video: false,
    screenshotsFolder: 'cypress/capturas',
    // La derivación PBKDF2 con 210.000 iteraciones tarda a propósito: hay que
    // dar aire a los comandos que esperan por ella.
    defaultCommandTimeout: 15_000,
    // Antes de pulsar, Cypress desplaza el elemento al borde superior del
    // contenedor, que es justo donde lo tapa la barra de título fija de Ionic.
    // Centrarlo lo deja siempre despejado.
    scrollBehavior: 'center',
    retries: { runMode: 1, openMode: 0 },
  },
});
