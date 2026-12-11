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
      /** Navega por el menú lateral, sin recargar la página. */
      irA(titulo: string, ruta: string): Chainable<void>;
      /** Agrega una tarea con el formulario de la pantalla principal. */
      agregarTarea(titulo: string, descripcion?: string): Chainable<void>;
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
  cy.location('pathname', { timeout: 20_000 }).should('eq', '/home');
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
Cypress.Commands.add('irA', (titulo: string, ruta: string) => {
  cy.get('ion-menu-button').click();
  cy.contains('ion-item', titulo).click();
  cy.location('pathname').should('eq', ruta);
});

Cypress.Commands.add('salir', () => {
  cy.get('ion-menu-button').click();
  cy.get('[data-test="cerrar-sesion"]').click();
  cy.get('ion-alert button').contains('Cerrar sesión').click();
  cy.location('pathname').should('eq', '/login');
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
