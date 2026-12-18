/**
 * Accesibilidad y usabilidad sobre la aplicación en marcha.
 *
 * Esta es la prueba que responde al encargo de "auditorías de accesibilidad
 * periódicas": no comprueba una función aislada, sino la aplicación dibujada,
 * con su menú, su barra superior y su enlace de salto. Se verifica:
 *
 *  - que la auditoría interna pase sobre las pantallas reales;
 *  - que el enlace "Saltar al contenido" exista y funcione con el teclado;
 *  - que los ajustes del usuario (tamaño del texto, alto contraste) se apliquen
 *    de verdad al documento y sobrevivan a una recarga;
 *  - que el contraste declarado de la paleta se cumpla.
 *
 * No sustituye a la revisión manual con un lector de pantalla —ninguna
 * herramienta automática lo hace— pero cubre los incumplimientos que se cuelan
 * al escribir código.
 */
describe('Accesibilidad', () => {
  beforeEach(() => {
    cy.crearCuenta();
  });

  describe('estructura de la página', () => {
    it('el documento declara el idioma español (WCAG 3.1.1)', () => {
      cy.get('html').should('have.attr', 'lang', 'es');
    });

    it('permite ampliar el texto: no bloquea el zoom (WCAG 1.4.4)', () => {
      // `user-scalable=no` es un incumplimiento clásico de las plantillas de
      // Ionic y hay que haberlo quitado a mano.
      cy.get('meta[name="viewport"]')
        .should('have.attr', 'content')
        .and('not.contain', 'user-scalable=no');
      cy.get('meta[name="viewport"]')
        .should('have.attr', 'content')
        .and('not.contain', 'maximum-scale=1');
    });

    it('existe el enlace para saltar al contenido (WCAG 2.4.1)', () => {
      cy.get('[data-salto-contenido]').should('exist');
    });

    it('el enlace de salto lleva el foco al contenido principal', () => {
      cy.get('[data-salto-contenido]').focus().should('be.focused');
      cy.get('[data-salto-contenido]').click({ force: true });
      cy.focused().should('not.have.attr', 'data-salto-contenido');
    });

    it('el menú lateral se anuncia como navegación', () => {
      cy.get('nav[aria-label]').should('exist');
    });

    it('existe una región para anunciar los cambios (WCAG 4.1.3)', () => {
      // Tiene que estar desde el arranque, sin que nadie la provoque: un
      // lector de pantalla sólo lee los cambios de una región que ya estaba
      // en el documento cuando él empezó a observar.
      cy.get('#anuncios-accesibilidad')
        .should('exist')
        .and('have.attr', 'aria-live', 'polite');
    });

    it('el aviso de prueba llega a esa región', () => {
      cy.irA('Accesibilidad', '/accesibilidad');
      cy.get('[data-test="boton-probar-anuncio"]').click();

      cy.get('#anuncios-accesibilidad').should('not.have.text', '');
    });

    it('la pantalla marca cuál es la sección activa', () => {
      cy.abrirMenu();
      cy.get('[aria-current="page"]').should('exist');
    });
  });

  describe('ajustes del usuario', () => {
    beforeEach(() => {
      cy.irA('Accesibilidad', '/accesibilidad');
    });

    it('el alto contraste se aplica al documento al instante', () => {
      cy.get('[data-test="toggle-contraste"]').click();

      cy.get('html').should('have.class', 'alto-contraste');
    });

    it('reducir el movimiento se aplica al documento', () => {
      cy.get('[data-test="toggle-movimiento"]').click();

      cy.get('html').should('have.class', 'menos-movimiento');
    });

    it('subrayar los enlaces se aplica al documento', () => {
      cy.get('[data-test="toggle-enlaces"]').click();

      cy.get('html').should('have.class', 'subrayar-enlaces');
    });

    it('los ajustes sobreviven a una recarga, que además cierra la sesión', () => {
      // Es el motivo por el que estas preferencias no van cifradas: quien
      // necesita alto contraste lo necesita también para leer el formulario de
      // acceso, y las claves sólo existen después de escribir la contraseña.
      // La recarga borra la clave de cifrado, pero no el ajuste.
      cy.get('[data-test="toggle-contraste"]').click();
      cy.get('html').should('have.class', 'alto-contraste');

      cy.reload();

      // La pantalla de accesibilidad no tiene guardia, así que la recarga no
      // echa de aquí; pero la sesión sí se perdió.
      cy.location('pathname').should('eq', '/accesibilidad');
      cy.get('html').should('have.class', 'alto-contraste');

      // La sesión sí se perdió: la clave de cifrado sólo vive en memoria. Se
      // comprueba yendo a una ruta protegida, no por el menú: sin sesión la
      // pantalla de accesibilidad no dibuja la barra con el botón de menú.
      cy.visit('/eventos');
      cy.location('pathname').should('eq', '/login');
    });

    it('restablecer devuelve el documento a su estado inicial', () => {
      cy.get('[data-test="toggle-contraste"]').click();
      cy.get('html').should('have.class', 'alto-contraste');

      cy.get('[data-test="boton-restablecer"]').click();

      cy.get('html').should('not.have.class', 'alto-contraste');
    });

    it('la pantalla de accesibilidad se abre sin sesión iniciada', () => {
      // A propósito no está protegida por la guardia: los ajustes tienen que
      // poder cambiarse antes de poder leer el formulario de acceso.
      cy.clearAllLocalStorage();
      cy.visit('/accesibilidad');

      cy.location('pathname').should('eq', '/accesibilidad');
      cy.get('[data-test="control-escala"]').should('be.visible');
    });
  });

  describe('auditoría automática', () => {
    beforeEach(() => {
      cy.irA('Accesibilidad', '/accesibilidad');
    });

    it('ejecuta la auditoría y reporta el cumplimiento', () => {
      cy.get('[data-test="boton-auditar"]').click();

      cy.get('[data-test="resultado-auditoria"]', { timeout: 20_000 }).should('be.visible');
      cy.get('[data-test="cumplimiento"]').should('contain.text', '%');
      cy.get('[data-test="lista-comprobaciones"] ion-item').should('have.length.greaterThan', 5);
    });

    it('la aplicación no tiene incumplimientos automáticos', () => {
      cy.get('[data-test="boton-auditar"]').click();

      // Si esta prueba falla, hay un botón sin nombre, una imagen sin `alt` o
      // un encabezado que salta de nivel en alguna pantalla.
      cy.get('[data-test="fallidas"]', { timeout: 20_000 }).should('contain.text', '0 fallidas');
      cy.get('[data-test="cumplimiento"]').should('contain.text', '100%');
    });

    it('toda la paleta del tema cumple su mínimo de contraste', () => {
      cy.get('[data-test="lista-contraste"] ion-item').should('have.length.greaterThan', 5);
      cy.get('[data-test="lista-contraste"]').should('not.contain.text', 'no cumple');
    });

    it('copia el informe para pegarlo en la documentación', () => {
      cy.get('[data-test="boton-auditar"]').click();
      cy.get('[data-test="resultado-auditoria"]', { timeout: 20_000 }).should('be.visible');

      cy.get('[data-test="boton-copiar-informe"]').click();

      cy.get('ion-toast').should('exist');
    });
  });

  describe('auditoría sobre las demás pantallas', () => {
    /**
     * La auditoría analiza el documento completo, así que basta con navegar a
     * cada pantalla y volver a lanzarla. Es exactamente lo que haría una
     * revisión periódica, y lo que detectaría una regresión introducida en
     * cualquier plantilla.
     */
    const pantallas: [string, string][] = [
      ['Mis Eventos', '/eventos'],
      ['Calendarios', '/calendario'],
      ['Mi perfil', '/perfil'],
      ['Mis Tareas', '/home'],
      ['Diagnóstico', '/diagnostico'],
    ];

    for (const [titulo, ruta] of pantallas) {
      it(`${titulo} no introduce incumplimientos`, () => {
        cy.irA(titulo, ruta);
        cy.irA('Accesibilidad', '/accesibilidad');

        cy.get('[data-test="boton-auditar"]').click();
        cy.get('[data-test="fallidas"]', { timeout: 20_000 }).should('contain.text', '0 fallidas');
      });
    }
  });

  describe('navegación con teclado', () => {
    it('se puede recorrer la agenda sin tocar la pantalla', () => {
      cy.agregarEvento('Evento accesible');

      // Ningún control del recorrido puede quedar fuera del orden natural:
      // un `tabindex` positivo lo rompería, y la auditoría lo denuncia.
      // El foco se pone sobre el <button> que Ionic esconde en su shadow DOM:
      // el host <ion-button> no es focusable por sí mismo.
      cy.get('[data-test="boton-acciones"]')
        .first()
        .shadow()
        .find('button')
        .focus()
        .should('be.focused');
      cy.focused().should('not.have.attr', 'tabindex', '1');
    });

    it('la tarjeta del evento lleva un resumen hablado completo', () => {
      cy.agregarEvento('Evento con descripción');

      // Un solo resumen por tarjeta: sin él, el lector recita cada distintivo
      // por separado y la lista se vuelve ilegible de oído.
      cy.get('[data-test="tarjeta-evento"]')
        .first()
        .find('.solo-lectores')
        .should('contain.text', 'Evento con descripción')
        .and('contain.text', 'programado');
    });

    it('los iconos decorativos quedan ocultos al lector de pantalla', () => {
      cy.abrirMenu();
      cy.get('ion-menu ion-icon[aria-hidden="true"]').should('exist');
    });
  });
});
