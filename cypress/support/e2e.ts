/// <reference types="cypress" />

/**
 * Comandos propios de la suite.
 *
 * Se definen aquí, y no copiados en cada prueba, para que un cambio en la
 * pantalla de acceso (por ejemplo un campo nuevo) se arregle en un solo sitio.
 */

/** Credenciales de la cuenta de prueba: cumplen la política de contraseñas. */
export const CUENTA = {
  nombre: 'Diego Pruebas',
  correo: 'pruebas.u3@correo.cl',
  contrasena: 'Tareas-U3-2026!',
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Cypress {
    interface Chainable {
      /** Escribe en un `ion-input` identificado por su `data-test`. */
      escribir(hook: string, texto: string): Chainable<void>;
      /** Crea la cuenta de prueba desde la interfaz y queda dentro. */
      crearCuenta(cuenta?: typeof CUENTA): Chainable<void>;
      /** Inicia sesión con una cuenta ya existente. */
      entrar(correo?: string, contrasena?: string): Chainable<void>;
      /** Cierra la sesión desde el menú lateral y confirma el aviso. */
      salir(): Chainable<void>;
      /** Abre el menú lateral y espera a que termine de desplegarse. */
      abrirMenu(): Chainable<void>;
      /** Navega por el menú lateral, sin recargar la página. */
      irA(titulo: string, ruta: string): Chainable<void>;
      /** Va a la pantalla de tareas, que ya no es la de aterrizaje. */
      irATareas(): Chainable<void>;
      /** Agrega una tarea con el formulario de la pantalla de tareas. */
      agregarTarea(titulo: string, descripcion?: string): Chainable<void>;
      /** Devuelve la tarjeta de un proveedor, ya desplazada a la vista. */
      proveedor(nombre: string): Chainable<JQuery<HTMLElement>>;
      /** Pulsa un botón de la hoja de acciones por su texto. */
      pulsarAccion(texto: string): Chainable<void>;
      /** Pulsa un botón del diálogo por su texto. */
      pulsarAlerta(texto: string): Chainable<void>;
      /** Crea un evento con el formulario modal de la agenda. */
      agregarEvento(titulo: string, opciones?: { descripcion?: string }): Chainable<void>;
      /** Devuelve el contenido crudo del almacenamiento de Capacitor. */
      almacenamiento(clave: string): Chainable<string | null>;
    }
  }
}

Cypress.Commands.add('escribir', (hook: string, texto: string) => {
  cy.get(`[data-test="${hook}"] input`).clear().type(texto, { delay: 0 });
});

Cypress.Commands.add('crearCuenta', (cuenta = CUENTA) => {
  cy.visit('/login');
  cy.get('[data-test="modo-crear"]').click();
  cy.escribir('campo-nombre', cuenta.nombre);
  cy.escribir('campo-correo', cuenta.correo);
  cy.escribir('campo-contrasena', cuenta.contrasena);
  // Ojo: `should('not.have.attr', ...)` devuelve el valor del atributo, no el
  // elemento, así que no se puede encadenar `click()` detrás.
  cy.get('[data-test="boton-enviar"]').should('not.have.attr', 'disabled');
  cy.get('[data-test="boton-enviar"]').click();
  // La pantalla de aterrizaje es la agenda: es la razón de ser de la
  // aplicación. La lista de tareas quedó accesible desde el menú.
  cy.location('pathname', { timeout: 20_000 }).should('eq', '/eventos');
});

Cypress.Commands.add('entrar', (correo = CUENTA.correo, contrasena = CUENTA.contrasena) => {
  cy.visit('/login');
  cy.get('[data-test="modo-entrar"]').click();
  cy.escribir('campo-correo', correo);
  cy.escribir('campo-contrasena', contrasena);
  cy.get('[data-test="boton-enviar"]').click();
});

/**
 * La navegación se hace SIEMPRE por el menú, nunca con `cy.visit()`.
 *
 * La clave de cifrado de las tareas vive sólo en memoria: una recarga completa
 * de la página la borra y la guardia devuelve al usuario a la pantalla de
 * acceso. Es el comportamiento buscado (quien roba el teléfono no abre las
 * tareas), pero obliga a que las pruebas naveguen como lo hace una persona.
 */
Cypress.Commands.add('abrirMenu', () => {
  // Durante la transición Ionic mantiene en el árbol la página saliente y la
  // entrante a la vez, así que hay dos `ion-menu-button`: hay que quedarse con
  // el visible o `click()` protesta por recibir dos elementos.
  cy.get('ion-menu-button').filter(':visible').first().click();
  cy.get('ion-menu').should('have.class', 'show-menu');
});

Cypress.Commands.add('irA', (titulo: string, ruta: string) => {
  cy.abrirMenu();
  cy.contains('ion-menu ion-item', titulo).click();
  cy.get('ion-menu').should('not.have.class', 'show-menu');
  cy.location('pathname').should('eq', ruta);
  // Y se espera a que la transición termine. Mientras cruza, Ionic mantiene en
  // el árbol la página que sale y la que entra, de modo que un `data-test`
  // presente en las dos —`estado-vacio` lo está— devolvería dos elementos y la
  // prueba miraría la equivocada. Esperar aquí, una sola vez, evita tener que
  // acordarse en cada aserción.
  cy.get('ion-router-outlet > .ion-page:not(.ion-page-hidden)').should('have.length', 1);
});

Cypress.Commands.add('salir', () => {
  cy.abrirMenu();
  cy.get('[data-test="cerrar-sesion"]').click();
  cy.get('ion-alert button').contains('Cerrar sesión').click();
  cy.location('pathname').should('eq', '/login');
});

Cypress.Commands.add('irATareas', () => {
  cy.irA('Tareas', '/home');
  cy.get('[data-test="campo-titulo"]', { timeout: 20_000 }).should('be.visible');
});

/**
 * El contenido de Ionic se desplaza dentro de un contenedor `position: fixed`,
 * y Cypress considera "no visible" todo lo que queda fuera de él. En una
 * pantalla de 414×896 las tarjetas de proveedor no caben las tres, así que hay
 * que traerlas a la vista antes de mirarlas o pulsarlas.
 */
Cypress.Commands.add('proveedor', (nombre: string) =>
  cy
    .contains('[data-test="tarjeta-proveedor"]', nombre)
.scrollIntoView(),
);

/**
 * Con `includeShadowDom` activo, `cy.get('... button').contains(texto)` baja
 * hasta el `<span>` interior de la etiqueta, que lleva `pointer-events: none`
 * y no se puede pulsar. `cy.contains(selector, texto)` devuelve el elemento
 * que cumple el selector, que es el botón.
 */
Cypress.Commands.add('pulsarAccion', (texto: string) => {
  cy.contains('ion-action-sheet button', texto).click();
  cy.get('ion-action-sheet').should('not.exist');
});

Cypress.Commands.add('pulsarAlerta', (texto: string) => {
  cy.contains('ion-alert button', texto).click();
  // Se espera a que el diálogo desaparezca: si no, el siguiente `cy.get` de
  // un campo lo encontraría dos veces, en el que se va y en el que llega.
  cy.get('ion-alert').should('not.exist');
});

Cypress.Commands.add('agregarEvento', (titulo: string, opciones = {}) => {
  cy.get('[data-test="boton-nuevo"]').click();
  cy.get('ion-modal [data-test="campo-titulo"]', { timeout: 20_000 }).should('be.visible');
  cy.get('ion-modal [data-test="campo-titulo"] input').clear().type(titulo, { delay: 0 });
  if (opciones.descripcion) {
    cy.get('ion-modal [data-test="campo-descripcion"] textarea')
      .clear()
      .type(opciones.descripcion, { delay: 0 });
  }
  // El botón está deshabilitado mientras el formulario no sea válido: esperar
  // a que deje de estarlo es, además, la comprobación de que la validación
  // reaccionó a lo que se escribió.
  cy.get('ion-modal [data-test="guardar-evento"]').should('not.have.attr', 'disabled');
  cy.get('ion-modal [data-test="guardar-evento"]').click();
  cy.get('ion-modal').should('not.exist');
  cy.contains('[data-test="titulo-evento"]', titulo, { timeout: 20_000 }).should('be.visible');
});

Cypress.Commands.add('agregarTarea', (titulo: string, descripcion = 'Creada por Cypress') => {
  cy.escribir('campo-titulo', titulo);
  cy.escribir('campo-descripcion', descripcion);
  cy.get('[data-test="boton-guardar"]').should('not.have.attr', 'disabled');
  cy.get('[data-test="boton-guardar"]').click();
  cy.get('[data-test="lista-tareas"]').contains('[data-test="titulo-tarea"]', titulo);
});

Cypress.Commands.add('almacenamiento', (clave: string) => {
  // El plugin Preferences guarda en localStorage con este prefijo cuando la
  // aplicación corre en navegador.
  cy.window().then((win) => win.localStorage.getItem(`CapacitorStorage.${clave}`));
});

/**
 * Cada prueba parte de un dispositivo limpio: sin cuentas y sin tareas.
 * Así el orden de ejecución no puede influir en el resultado.
 */
beforeEach(() => {
  cy.clearAllLocalStorage();
  cy.clearAllSessionStorage();
});
