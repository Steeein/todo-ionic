import { CUENTA } from '../support/e2e';

/**
 * Ciclo completo de la agenda sobre la interfaz real.
 *
 * Es la prueba de extremo a extremo que la rúbrica pide para la parte central
 * del examen: crear un evento, verlo en la lista, comprobar que quedó cifrado
 * en el dispositivo, que sus recordatorios se anotan, y que una segunda cuenta
 * no ve nada de la primera.
 *
 * Igual que en la Unidad 3, la navegación se hace siempre por el menú: la
 * clave de cifrado vive sólo en memoria y una recarga completa manda a la
 * pantalla de acceso.
 */
describe('Agenda de eventos', () => {
  beforeEach(() => {
    cy.crearCuenta();
  });

  it('aterriza en la agenda, vacía, con el resumen en cero', () => {
    cy.location('pathname').should('eq', '/eventos');
    cy.get('[data-test="estado-vacio"]').should('be.visible');
    cy.get('[data-test="cifra-proximos"]').should('have.text', '0');
    cy.get('[data-test="cifra-pendientes"]').should('have.text', '0');
  });

  it('crea el primer evento y lo muestra en la lista', () => {
    cy.agregarEvento('Defensa de título', { descripcion: 'Llevar el informe impreso' });

    cy.get('[data-test="estado-vacio"]').should('not.exist');
    cy.get('[data-test="tarjeta-evento"]').should('have.length', 1);
    cy.get('[data-test="cifra-proximos"]').should('have.text', '1');
    // Recién creado todavía no está en ningún calendario externo.
    cy.get('[data-test="insignia-sync"]').should('contain.text', 'sólo en el teléfono');
  });

  it('el distintivo de estado dice el estado con palabras, no sólo con color', () => {
    // WCAG 1.4.1: la información no puede transmitirse únicamente por color.
    cy.agregarEvento('Taller de Angular');

    cy.get('[data-test="insignia-estado"]').should('contain.text', 'programado');
  });

  it('edita un evento ya creado', () => {
    cy.agregarEvento('Título original');

    cy.get('[data-test="boton-acciones"]').first().click();
    cy.pulsarAccion('Editar');
    cy.get('ion-modal [data-test="campo-titulo"] input').clear().type('Título corregido', {
      delay: 0,
    });
    cy.get('ion-modal [data-test="guardar-evento"]').click();

    cy.get('[data-test="titulo-evento"]').should('contain.text', 'Título corregido');
    cy.get('[data-test="tarjeta-evento"]').should('have.length', 1);
  });

  it('el formulario explica por qué no deja guardar', () => {
    // Deshabilitar el botón sin decir qué falta deja al usuario pulsando algo
    // que no reacciona.
    cy.get('[data-test="boton-nuevo"]').click();
    cy.get('ion-modal [data-test="campo-titulo"] input').clear().type('ab', { delay: 0 });

    cy.get('ion-modal [data-test="mensaje-validacion"]').should('contain.text', '3 caracteres');
    cy.get('ion-modal [data-test="guardar-evento"]').should('have.attr', 'disabled');
  });

  it('cancelar un evento lo conserva en la lista, marcado', () => {
    cy.agregarEvento('Reunión que se cae');

    cy.get('[data-test="boton-acciones"]').first().click();
    cy.pulsarAccion('Cancelar el evento');
    cy.get('ion-alert').should('contain.text', 'no se elimina');
    cy.pulsarAlerta('Cancelar el evento');

    cy.get('[data-test="tarjeta-evento"]').should('have.length', 1);
    cy.get('[data-test="insignia-estado"]').should('contain.text', 'cancelado');
  });

  it('elimina un evento pidiendo confirmación', () => {
    cy.agregarEvento('Evento desechable');

    cy.get('[data-test="boton-acciones"]').first().click();
    cy.pulsarAccion('Eliminar');
    cy.get('ion-alert').should('contain.text', 'Evento desechable');
    cy.pulsarAlerta('Eliminar');

    cy.get('[data-test="estado-vacio"]').should('be.visible');
  });

  it('filtra entre próximos, hoy, pasados y todos', () => {
    cy.agregarEvento('Evento de la próxima hora');

    cy.get('[data-test="filtro-pasados"]').click();
    cy.get('[data-test="estado-vacio"]').should('be.visible');

    cy.get('[data-test="filtro-todos"]').click();
    cy.get('[data-test="tarjeta-evento"]').should('have.length', 1);

    cy.get('[data-test="filtro-proximos"]').click();
    cy.get('[data-test="tarjeta-evento"]').should('have.length', 1);
  });

  it('busca por título dentro de la agenda', () => {
    cy.agregarEvento('Clase de cálculo');
    cy.agregarEvento('Cena familiar');

    cy.get('[data-test="buscador"] input').type('cálculo', { delay: 0 });

    cy.get('[data-test="tarjeta-evento"]').should('have.length', 1);
    cy.get('[data-test="titulo-evento"]').should('contain.text', 'Clase de cálculo');
  });

  it('cambia los recordatorios de un evento', () => {
    cy.agregarEvento('Evento con avisos');

    cy.get('[data-test="boton-acciones"]').first().click();
    cy.pulsarAccion('Cambiar recordatorios');
    cy.get('ion-alert').should('contain.text', 'Recordarme');
    cy.pulsarAlerta('Guardar');

    cy.get('ion-toast').should('exist');
  });

  it('guarda los eventos cifrados: el título no aparece en el almacenamiento', () => {
    cy.agregarEvento('Cita médica reservada');

    cy.window().then((win) => {
      const claves = Object.keys(win.localStorage).filter((clave) => clave.includes('eventos'));
      expect(claves, 'debe existir el registro de eventos del usuario').to.have.length(1);

      const crudo = win.localStorage.getItem(claves[0]) ?? '';
      expect(crudo, 'contenido cifrado').not.to.contain('Cita médica reservada');
      expect(crudo).to.contain('AES-GCM-256');

      // Y en todo el volcado, no sólo en esa clave.
      const volcado = Object.values(win.localStorage).join('|');
      expect(volcado).not.to.contain('Cita médica reservada');
    });
  });

  it('al recargar exige la contraseña otra vez y luego devuelve los eventos', () => {
    cy.agregarEvento('Sobrevive a la recarga');

    cy.reload();

    cy.location('pathname').should('eq', '/login');

    cy.entrar();
    cy.location('pathname', { timeout: 20_000 }).should('eq', '/eventos');
    cy.get('[data-test="titulo-evento"]').should('contain.text', 'Sobrevive a la recarga');
  });

  it('no deja que una segunda cuenta vea la agenda de la primera', () => {
    cy.agregarEvento('Privado de Diego');
    cy.salir();

    cy.get('[data-test="modo-crear"]').click();
    cy.escribir('campo-nombre', 'Claudio Pruebas');
    cy.escribir('campo-correo', 'segundo.examen@correo.cl');
    cy.escribir('campo-contrasena', 'Otra-Clave-Examen-2026!');
    cy.get('[data-test="boton-enviar"]').click();
    cy.location('pathname', { timeout: 20_000 }).should('eq', '/eventos');

    cy.get('[data-test="estado-vacio"]').should('be.visible');

    // Y al volver la primera cuenta, su agenda sigue ahí.
    cy.salir();
    cy.entrar(CUENTA.correo, CUENTA.contrasena);
    cy.location('pathname', { timeout: 20_000 }).should('eq', '/eventos');
    cy.get('[data-test="titulo-evento"]').should('contain.text', 'Privado de Diego');
  });

  it('el menú muestra la cuenta activa y permite salir', () => {
    cy.abrirMenu();
    cy.get('[data-test="usuario-activo"]').should('contain.text', CUENTA.correo);

    cy.get('[data-test="cerrar-sesion"]').click();
    cy.pulsarAlerta('Cerrar sesión');
    cy.location('pathname').should('eq', '/login');
  });
});
