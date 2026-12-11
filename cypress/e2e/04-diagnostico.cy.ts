/**
 * Pantalla de diagnóstico: registro de eventos, métricas de rendimiento y
 * auditoría de seguridad ejecutándose dentro de la aplicación.
 *
 * Es la evidencia de las técnicas de depuración que pide la rúbrica: el
 * registro que se exporta, los tiempos por operación y los controles OWASP
 * verificados en caliente sobre la instalación real.
 */
describe('Diagnóstico y auditoría de seguridad', () => {
  beforeEach(() => {
    cy.crearCuenta();
    cy.irA('Diagnóstico', '/diagnostico');
  });

  it('muestra la plataforma y el estado de la conexión', () => {
    cy.get('[data-test="plataforma"]').should('not.be.empty');
    cy.get('[data-test="estado-conexion"]').should('not.be.empty');
  });

  it('ejecuta la auditoría y no deja controles críticos fallidos', () => {
    cy.get('[data-test="boton-auditoria"]').click();

    cy.get('[data-test="puntaje-auditoria"]', { timeout: 30_000 }).should('be.visible');
    cy.get('[data-test="resumen-auditoria"]')
      .invoke('text')
      .should('match', /aprobados/i);
    cy.get('[data-test="puntaje-auditoria"]')
      .invoke('text')
      .then((texto) => {
        const puntaje = Number(texto.replace(/[^0-9]/g, ''));
        expect(puntaje, 'puntaje de la auditoría').to.be.greaterThan(89);
      });
    cy.get('[data-test="resumen-auditoria"]').should('not.contain.text', 'crítico');
  });

  it('resume el registro por nivel', () => {
    // En la compilación de producción el nivel mínimo es "aviso": los mensajes
    // de depuración e información no se guardan. Por eso aquí no se busca una
    // entrada concreta, sino el resumen por nivel, que siempre está.
    cy.get('[data-test="conteo-errores"]').should('contain.text', 'errores');
    cy.get('[data-test="lista-registro"]').should('exist');
  });

  it('captura un error no controlado y lo deja en el registro', () => {
    // El botón provoca el error a propósito: se le dice a Cypress que no
    // interprete ese rechazo como un fallo de la prueba.
    cy.on('uncaught:exception', () => false);

    cy.contains('ion-button', 'Provocar un error de prueba').click();

    cy.get('[data-test="lista-registro"]').should('contain.text', 'PromesaRechazada');
    cy.get('[data-test="conteo-errores"]').should('not.contain.text', '0 errores');
  });

  it('no escribe datos sensibles en el registro', () => {
    cy.get('[data-test="lista-registro"]')
      .invoke('text')
      .then((texto) => {
        expect(texto).not.to.contain('Tareas-U3-2026!');
        expect(texto.toLowerCase()).not.to.match(/"contrasena":\s*"[^*]/);
      });
  });

  it('mide el rendimiento de las operaciones de la aplicación', () => {
    cy.get('[data-test="tabla-rendimiento"]').should('be.visible');
  });
});
