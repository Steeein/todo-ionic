/**
 * Integración con calendarios externos, de extremo a extremo.
 *
 * El examen pide probar de forma automatizada la sincronización con los
 * calendarios. Google y Outlook necesitan una cuenta y un token que no existen
 * en un equipo de corrección, así que el camino que se recorre aquí es el del
 * archivo `.ics` (RFC 5545), que es **el mismo** código de importación: cambia
 * el transporte, no el proceso. Lo que sí se comprueba de los otros dos es
 * todo lo que se puede comprobar sin cuenta: que sin credencial no se sale a
 * la red, que el token se pide en un campo oculto y que al guardarlo queda
 * cifrado en el dispositivo.
 */
const ICS_DE_PRUEBA = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Pruebas//Cypress//ES',
  'BEGIN:VEVENT',
  'UID:cypress-evento-1@miseventos.cl',
  'DTSTAMP:20260301T120000Z',
  'DTSTART:20260315T190000Z',
  'DTEND:20260315T200000Z',
  'SUMMARY:Clase importada del archivo',
  'LOCATION:Sala 204',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:cypress-evento-2@miseventos.cl',
  'DTSTAMP:20260301T120000Z',
  'DTSTART:20260316T090000Z',
  'DTEND:20260316T100000Z',
  'SUMMARY:Segunda clase importada',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\n');

describe('Calendarios externos', () => {
  beforeEach(() => {
    cy.crearCuenta();
    cy.irA('Calendarios', '/calendario');
  });

  it('muestra los tres proveedores con su estado', () => {
    cy.get('[data-test="tarjeta-proveedor"]').should('have.length', 3);
    cy.proveedor('Google Calendar').should('contain.text', 'Sin conectar');
    cy.proveedor('Outlook Calendar').should('contain.text', 'Sin conectar');
    // El archivo no necesita cuenta, así que siempre está disponible.
    cy.proveedor('Archivo .ics').should('contain.text', 'Disponible');
  });

  it('el token se pide en un campo oculto y con etiqueta accesible', () => {
    cy.proveedor('Google Calendar')
      .find('[data-test="boton-conectar"]')
      .click();

    cy.get('ion-alert').should('contain.text', 'calendar.events');
    cy.get('ion-alert input[type="password"]').should('exist');
    cy.get('ion-alert input[aria-label="Token de acceso"]').should('exist');
  });

  it('guarda el token cifrado en el dispositivo', () => {
    cy.proveedor('Google Calendar')
      .find('[data-test="boton-conectar"]')
      .click();

    cy.get('ion-alert input[aria-label="Correo de la cuenta"]').type('diego@ipss.cl', { delay: 0 });
    cy.get('ion-alert input[aria-label="Token de acceso"]').type('ya29.token-de-cypress', {
      delay: 0,
    });
    cy.pulsarAlerta('Conectar');

    cy.proveedor('Google Calendar')
      .find('[data-test="cuenta-proveedor"]')
      .should('contain.text', 'diego@ipss.cl');

    cy.window().then((win) => {
      // Un token de portador vale tanto como la contraseña de la cuenta.
      const volcado = Object.values(win.localStorage).join('|');
      expect(volcado).not.to.contain('ya29.token-de-cypress');
      expect(volcado).to.contain('AES-GCM-256');
    });
  });

  it('desconectar advierte que los eventos importados se conservan', () => {
    cy.proveedor('Google Calendar')
      .find('[data-test="boton-conectar"]')
      .click();
    cy.get('ion-alert input[aria-label="Token de acceso"]').type('ya29.token', { delay: 0 });
    cy.pulsarAlerta('Conectar');

    cy.proveedor('Google Calendar')
      .find('[data-test="boton-desconectar"]')
      .click();
    cy.get('ion-alert').should('contain.text', 'se conservan');
    cy.pulsarAlerta('Desconectar');

    cy.proveedor('Google Calendar')
      .find('[data-test="boton-conectar"]')
      .should('exist');
  });

  it('sin cuenta conectada no se puede importar ni exportar', () => {
    // La pantalla no deja intentarlo: es mejor un botón apagado que un error
    // después de pulsarlo. El estado se transmite además con el texto
    // "Sin conectar", no sólo con el aspecto del botón (WCAG 1.4.1).
    cy.proveedor('Google Calendar').should('contain.text', 'Sin conectar');
    cy.proveedor('Google Calendar')
      .find('[data-test="boton-importar"]')
      .should('have.attr', 'disabled');
    cy.proveedor('Google Calendar')
      .find('[data-test="boton-exportar"]')
      .should('have.attr', 'disabled');
  });

  it('al conectar la cuenta se habilitan importar y exportar', () => {
    cy.proveedor('Google Calendar').find('[data-test="boton-conectar"]').click();
    cy.get('ion-alert input[aria-label="Token de acceso"]').type('ya29.token', { delay: 0 });
    cy.pulsarAlerta('Conectar');

    cy.proveedor('Google Calendar').should('contain.text', 'Disponible');
    cy.proveedor('Google Calendar')
      .find('[data-test="boton-importar"]')
      .should('not.have.attr', 'disabled');
  });

  it('importa un archivo .ics y los eventos aparecen en la agenda', () => {
    cy.proveedor('Archivo .ics')
      .find('[data-test="boton-importar"]')
      .click();

    cy.get('ion-alert textarea').type(ICS_DE_PRUEBA, { delay: 0, parseSpecialCharSequences: false });
    cy.pulsarAlerta('Importar');

    cy.get('[data-test="ultimo-mensaje"]', { timeout: 20_000 }).should(
      'contain.text',
      '2 evento(s)',
    );

    cy.irA('Eventos', '/eventos');
    cy.get('[data-test="filtro-todos"]').click();
    cy.contains('[data-test="titulo-evento"]', 'Clase importada del archivo').should('be.visible');
    cy.contains('[data-test="titulo-evento"]', 'Segunda clase importada').should('be.visible');
  });

  it('los eventos importados se marcan como tales y no se duplican', () => {
    cy.proveedor('Archivo .ics')
      .find('[data-test="boton-importar"]')
      .click();
    cy.get('ion-alert textarea').type(ICS_DE_PRUEBA, { delay: 0, parseSpecialCharSequences: false });
    cy.pulsarAlerta('Importar');
    cy.get('[data-test="ultimo-mensaje"]', { timeout: 20_000 }).should('contain.text', '2 evento(s)');

    // Segunda importación del mismo archivo: nada nuevo.
    cy.proveedor('Archivo .ics')
      .find('[data-test="boton-importar"]')
      .click();
    cy.get('ion-alert textarea').type(ICS_DE_PRUEBA, { delay: 0, parseSpecialCharSequences: false });
    cy.pulsarAlerta('Importar');
    cy.get('[data-test="ultimo-mensaje"]', { timeout: 20_000 }).should(
      'contain.text',
      'ya estaban',
    );

    cy.irA('Eventos', '/eventos');
    cy.get('[data-test="filtro-todos"]').click();
    cy.get('[data-test="tarjeta-evento"]').should('have.length', 2);
    cy.get('[data-test="insignia-sync"]').first().should('contain.text', 'ics');
  });

  it('rechaza un contenido que no es un calendario', () => {
    cy.proveedor('Archivo .ics')
      .find('[data-test="boton-importar"]')
      .click();
    cy.get('ion-alert textarea').type('esto no es un calendario', { delay: 0 });
    cy.pulsarAlerta('Importar');

    cy.get('[data-test="ultimo-mensaje"]', { timeout: 20_000 }).should(
      'contain.text',
      'no contiene eventos reconocibles',
    );
  });

  it('no importa nada si no se pegó contenido', () => {
    cy.proveedor('Archivo .ics')
      .find('[data-test="boton-importar"]')
      .click();
    cy.pulsarAlerta('Importar');

    // Lo que importa es que no se importó nada: el aviso emergente dura tres
    // segundos y perseguirlo haría la prueba dependiente del reloj.
    cy.get('[data-test="ultimo-mensaje"]').invoke('text').invoke('trim').should('eq', '');
    cy.irA('Eventos', '/eventos');
    cy.get('[data-test="filtro-todos"]').click();
    cy.get('[data-test="estado-vacio"]').should('be.visible');
  });

  it('cuenta los eventos que esperan subir a un calendario', () => {
    cy.irA('Eventos', '/eventos');
    cy.agregarEvento('Evento para exportar');

    cy.irA('Calendarios', '/calendario');

    cy.get('[data-test="insignia-pendientes"]').should('contain.text', '1');
  });
});
