import { CUENTA } from '../support/e2e';

/**
 * Recorrido de autenticación sobre la aplicación real.
 *
 * Lo que se comprueba aquí no se puede comprobar con pruebas unitarias: que la
 * política de contraseñas llegue a la pantalla, que las guardias de ruta
 * bloqueen de verdad la navegación y que el bloqueo por intentos fallidos
 * funcione de punta a punta.
 */
describe('Autenticación y control de acceso', () => {
  it('no deja crear una cuenta con una contraseña débil', () => {
    cy.visit('/login');
    cy.get('[data-test="modo-crear"]').click();
    cy.escribir('campo-nombre', CUENTA.nombre);
    cy.escribir('campo-correo', CUENTA.correo);
    cy.escribir('campo-contrasena', '123456');

    cy.get('[data-test="politica-contrasena"]').should('be.visible');
    cy.get('[data-test="boton-enviar"]').should('have.attr', 'disabled');
    cy.location('pathname').should('eq', '/login');
  });

  it('crea la cuenta, entra y muestra al usuario en el menú', () => {
    cy.crearCuenta();

    cy.get('ion-menu-button').click();
    cy.get('[data-test="usuario-activo"]').should('contain.text', CUENTA.nombre);
    cy.get('[data-test="usuario-activo"]').should('contain.text', CUENTA.correo);
  });

  it('protege las rutas privadas cuando no hay sesión', () => {
    cy.visit('/home');
    cy.location('pathname').should('eq', '/login');

    cy.visit('/diagnostico');
    cy.location('pathname').should('eq', '/login');
  });

  it('rechaza credenciales incorrectas con el mismo mensaje para usuario y contraseña', () => {
    cy.crearCuenta();
    cy.salir();

    // Contraseña equivocada.
    cy.entrar(CUENTA.correo, 'Contrasena-Mala-9!');
    cy.get('[data-test="mensaje-error"]').should('have.text', 'Correo o contraseña incorrectos.');

    // Usuario inexistente: el mensaje no debe revelar que la cuenta no existe.
    cy.entrar('nadie@correo.cl', 'Contrasena-Mala-9!');
    cy.get('[data-test="mensaje-error"]').should('have.text', 'Correo o contraseña incorrectos.');
    cy.location('pathname').should('eq', '/login');
  });

  it('bloquea la cuenta tras cinco intentos fallidos', () => {
    cy.crearCuenta();
    cy.salir();

    for (let intento = 1; intento <= 5; intento += 1) {
      cy.entrar(CUENTA.correo, `Clave-Erronea-${intento}!`);
      cy.get('[data-test="mensaje-error"]').should('be.visible');
    }

    // El sexto intento, incluso con la contraseña correcta, queda bloqueado.
    cy.entrar();
    cy.get('[data-test="mensaje-error"]').should('contain.text', 'Demasiados intentos fallidos');
    cy.location('pathname').should('eq', '/login');
  });

  it('nunca guarda la contraseña en el dispositivo', () => {
    cy.crearCuenta();

    cy.almacenamiento('usuarios').then((crudo) => {
      expect(crudo, 'registro de usuarios').to.be.a('string');
      expect(crudo).not.to.contain(CUENTA.contrasena);
      expect(crudo).to.contain('PBKDF2-SHA256');
      expect(crudo).to.contain('210000');
    });
  });
});
