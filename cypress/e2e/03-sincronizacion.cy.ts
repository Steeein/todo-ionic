/**
 * Sincronización con el servicio web.
 *
 * Las respuestas de la API se interceptan: una suite que depende de internet
 * falla por motivos ajenos al código y deja de ser útil como red de seguridad.
 * Con `cy.intercept` se puede además simular el corte de red, que es
 * precisamente el caso difícil de reproducir a mano.
 */
const API = 'https://jsonplaceholder.typicode.com';

describe('Sincronización e importación', () => {
  beforeEach(() => {
    cy.crearCuenta();
    // Tras entrar se aterriza en la agenda; la sincronización de tareas vive
    // en la pantalla de tareas.
    cy.irATareas();
  });

  it('importa tareas desde la API externa y las marca como importadas', () => {
    cy.intercept('GET', `${API}/todos*`, {
      statusCode: 200,
      body: [
        { id: 101, userId: 1, title: 'Tarea remota uno', completed: false },
        { id: 102, userId: 1, title: 'Tarea remota dos', completed: true },
      ],
    }).as('importar');

    cy.get('[data-test="boton-importar"]').click();
    cy.wait('@importar');

    cy.get('[data-test="item-tarea"]').should('have.length', 2);
    cy.get('[data-test="titulo-tarea"]').should('contain.text', 'Tarea remota uno');
    cy.get('[data-test="insignia-sync"]').first().should('contain.text', 'importada');
  });

  it('no duplica las tareas al importar dos veces', () => {
    cy.intercept('GET', `${API}/todos*`, {
      statusCode: 200,
      body: [{ id: 101, userId: 1, title: 'Tarea remota uno', completed: false }],
    }).as('importar');

    cy.get('[data-test="boton-importar"]').click();
    cy.wait('@importar');
    cy.get('[data-test="boton-importar"]').click();
    cy.wait('@importar');

    cy.get('[data-test="item-tarea"]').should('have.length', 1);
  });

  it('envía las tareas pendientes y actualiza la insignia', () => {
    cy.intercept('POST', `${API}/todos`, (peticion) => {
      // Requisito de privacidad: al servidor sólo van título y estado.
      expect(Object.keys(peticion.body as object).sort()).to.deep.equal(['completed', 'title']);
      peticion.reply({ statusCode: 201, body: { id: 201, ...(peticion.body as object) } });
    }).as('crear');

    cy.agregarTarea('Tarea que viaja', 'Sin foto ni coordenadas');
    cy.get('[data-test="chip-pendientes"]').should('contain.text', '1 por enviar');

    cy.get('[data-test="boton-sincronizar"]').click();
    cy.wait('@crear');

    cy.get('[data-test="insignia-sync"]').should('contain.text', 'sincronizada');
    cy.get('[data-test="chip-pendientes"]').should('contain.text', '0 por enviar');
  });

  it('conserva la tarea como pendiente cuando la red falla', () => {
    cy.intercept('POST', `${API}/todos`, { forceNetworkError: true }).as('caida');

    cy.agregarTarea('Tarea sin red');
    cy.get('[data-test="boton-sincronizar"]').click();

    cy.get('[data-test="insignia-sync"]').should('contain.text', 'pendiente');
    cy.get('[data-test="chip-pendientes"]').should('contain.text', '1 por enviar');
  });

  it('avisa cuando el servicio responde con error y no pierde la tarea', () => {
    cy.intercept('GET', `${API}/todos*`, { statusCode: 500, body: 'boom' }).as('error');

    cy.agregarTarea('Tarea a salvo');
    cy.get('[data-test="boton-importar"]').click();
    cy.wait('@error');

    cy.get('ion-toast').should('exist');
    cy.get('[data-test="item-tarea"]').should('have.length', 1);
  });
});
