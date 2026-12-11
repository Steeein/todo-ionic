import { webcrypto } from 'node:crypto';

/**
 * Preparación del entorno de pruebas bajo jsdom.
 *
 * jsdom no implementa todo lo que sí ofrece un WebView real, así que aquí se
 * rellenan las piezas que la aplicación da por disponibles. Es deliberado que
 * sean rellenos mínimos y no simulaciones completas: cuanto menos difiera el
 * entorno de pruebas del real, menos probable es que una prueba pase mientras
 * la aplicación falla en el emulador.
 */

// Ionic consulta `window.matchMedia` en componentes como ion-menu y
// ion-split-pane; jsdom no lo implementa.
if (!window.matchMedia) {
  window.matchMedia = (query: string): MediaQueryList =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// jsdom no expone `crypto.subtle`. Se usa la implementación de Node, que es la
// misma especificación Web Crypto que ofrece el navegador: las pruebas de
// cifrado ejercitan el algoritmo de verdad, no un sustituto.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true,
    writable: true,
  });
}

// `randomUUID` existe en el WebView moderno y en Node, pero no siempre en el
// objeto que jsdom instala.
if (typeof globalThis.crypto.randomUUID !== 'function') {
  Object.defineProperty(globalThis.crypto, 'randomUUID', {
    value: () => webcrypto.randomUUID(),
    configurable: true,
  });
}
