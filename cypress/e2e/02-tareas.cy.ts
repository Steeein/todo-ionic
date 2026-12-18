import { CUENTA } from '../support/e2e';

/**
 * Ciclo completo de la tarea sobre la interfaz, incluyendo lo que la rúbrica
 * pide demostrar: que los datos quedan cifrados en el dispositivo y que un
 * usuario no puede ver las tareas de otro.
 */
describe('Gestión de tareas', () => {
  beforeEach(() => {
    cy.crearCuenta();
    // Tras entrar se aterriza en la agenda; las tareas están en el menú.
    cy.irATareas();
  });

  it('parte sin tareas y agrega la primera', () => {
    cy.get('[data-test="estado-vacio"]').should('be.visible');

    cy.agregarTarea('Estudiar emuladores', 'Matriz API 30, 34 y 36');

    cy.get('[data-test="estado-vacio"]').should('not.exist');
    cy.get('[data-test="item-tarea"]').should('have.length', 1);
    cy.get('[data-test="insignia-sync"]').should('contain.text', 'pendiente');
  });

  it('edita el título de una tarea existente', () => {
    cy.agregarTarea('Titulo original');

    cy.get('[data-test="boton-editar"]').first().click();
    cy.escribir('campo-titulo', 'Titulo corregido');
    cy.get('[data-test="boton-guardar"]').click();

    cy.get('[data-test="titulo-tarea"]').should('contain.text', 'Titulo corregido');
    cy.get('[data-test="item-tarea"]').should('have.length', 1);
  });

  it('marca la tarea como completada', () => {
    cy.agregarTarea('Revisar Logcat');

    cy.get('[data-test="check-tarea"]').click();

    cy.get('[data-test="titulo-tarea"]').should('have.class', 'completada');
  });

  it('elimina la tarea pidiendo confirmación', () => {
    cy.agregarTarea('Tarea desechable');

    cy.get('[data-test="boton-eliminar"]').first().click();
    cy.get('ion-alert').should('contain.text', 'Tarea desechable');
    cy.get('ion-alert button').contains('Eliminar').click();

    cy.get('[data-test="estado-vacio"]').should('be.visible');
  });

  it('al recargar exige la contraseña otra vez y luego devuelve las tareas', () => {
    cy.agregarTarea('Sobrevive a la recarga');

    cy.reload();

    // La clave de cifrado sólo vive en memoria: una recarga la borra y la
    // guardia manda a la pantalla de acceso. Ese es el comportamiento
    // buscado, no un fallo.
    cy.location('pathname').should('eq', '/login');

    cy.entrar();
    cy.location('pathname', { timeout: 20_000 }).should('eq', '/eventos');
    cy.irATareas();
    cy.get('[data-test="titulo-tarea"]').should('contain.text', 'Sobrevive a la recarga');
  });

  it('guarda las tareas cifradas: el título no aparece en el almacenamiento', () => {
    cy.agregarTarea('Secreto industrial');

    cy.window().then((win) => {
      const claves = Object.keys(win.localStorage).filter((c) => c.includes('tareas'));
      expect(claves, 'debe existir el registro de tareas del usuario').to.have.length(1);

      const crudo = win.localStorage.getItem(claves[0]) ?? '';
      expect(crudo, 'contenido cifrado').not.to.contain('Secreto industrial');
      expect(crudo).to.contain('AES-GCM-256');

      // Todo el volcado del almacenamiento, no sólo esa clave.
      const volcado = Object.values(win.localStorage).join('|');
      expect(volcado).not.to.contain('Secreto industrial');
    });
  });

  it('no deja que una segunda cuenta vea las tareas de la primera', () => {
    cy.agregarTarea('Privada de Diego');
    cy.salir();

    cy.get('[data-test="modo-crear"]').click();
    cy.escribir('campo-nombre', 'Claudio Pruebas');
    cy.escribir('campo-correo', 'segundo.u3@correo.cl');
    cy.escribir('campo-contrasena', 'Otra-Clave-U3-2026!');
    cy.get('[data-test="boton-enviar"]').click();
    cy.location('pathname', { timeout: 20_000 }).should('eq', '/eventos');
    cy.irATareas();

    cy.get('[data-test="estado-vacio"]').should('be.visible');

    // Y al volver la primera cuenta, sus tareas siguen ahí.
    cy.salir();
    cy.entrar(CUENTA.correo, CUENTA.contrasena);
    cy.location('pathname', { timeout: 20_000 }).should('eq', '/eventos');
    cy.irATareas();
    cy.get('[data-test="titulo-tarea"]').should('contain.text', 'Privada de Diego');
  });
});
