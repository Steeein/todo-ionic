import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { AuthService } from './auth.service';
import { bodega, dobles, reiniciarPlugins } from '../testing/plugins';

/**
 * Pruebas de autenticación.
 *
 * El almacenamiento nativo se sustituye por un almacén en memoria, de modo que
 * cada prueba arranca con un dispositivo limpio. La criptografía, en cambio,
 * es la real: el objetivo es comprobar el comportamiento de seguridad de
 * extremo a extremo, no la fontanería.
 */
vi.mock('@capacitor/camera', () => import('../testing/plugins').then((m) => m.camara()));
vi.mock('@capacitor/geolocation', () => import('../testing/plugins').then((m) => m.geolocalizacion()));
vi.mock('@capacitor/motion', () => import('../testing/plugins').then((m) => m.movimiento()));
vi.mock('@capacitor/filesystem', () => import('../testing/plugins').then((m) => m.sistemaDeArchivos()));
vi.mock('@capacitor/network', () => import('../testing/plugins').then((m) => m.red()));
vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

const CORREO = 'diego@mistareas.cl';
const CONTRASENA = 'Cordillera2026';

describe('AuthService (autenticación y sesión)', () => {
  let servicio: AuthService;

  beforeEach(() => {
    reiniciarPlugins();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    servicio = TestBed.inject(AuthService);
  });

  describe('política de contraseñas', () => {
    it('acepta una contraseña que cumple todas las reglas', () => {
      expect(servicio.evaluarContrasena(CONTRASENA).valida).toBe(true);
    });

    it.each([
      ['Corta1A', 'demasiado corta'],
      ['todominusculas1', 'sin mayúscula'],
      ['TODOMAYUSCULAS1', 'sin minúscula'],
      ['SinNumerosAqui', 'sin número'],
      ['contrasena1', 'demasiado común'],
    ])('rechaza "%s" (%s)', (contrasena) => {
      const evaluacion = servicio.evaluarContrasena(contrasena);

      expect(evaluacion.valida).toBe(false);
      expect(evaluacion.problemas.length).toBeGreaterThan(0);
    });

    it('informa todos los problemas de una vez, no sólo el primero', () => {
      const evaluacion = servicio.evaluarContrasena('abc');

      expect(evaluacion.problemas.length).toBeGreaterThanOrEqual(3);
    });
  });

  describe('registro', () => {
    it('crea la cuenta y deja la sesión iniciada', async () => {
      const resultado = await servicio.registrar(CORREO, CONTRASENA, 'Diego');

      expect(resultado.ok).toBe(true);
      expect(resultado.sesion?.correo).toBe(CORREO);
      expect(servicio.estaAutenticado()).toBe(true);
    });

    it('no guarda la contraseña en ninguna parte del registro', async () => {
      await servicio.registrar(CORREO, CONTRASENA, 'Diego');

      const crudo = await servicio.leerRegistroCrudo();

      expect(crudo).toBeTruthy();
      expect(crudo).not.toContain(CONTRASENA);
      expect(crudo).toContain('PBKDF2-SHA256');
    });

    it('rechaza un correo mal formado', async () => {
      const resultado = await servicio.registrar('no-es-correo', CONTRASENA, 'Diego');

      expect(resultado.codigo).toBe('correo-invalido');
      expect(servicio.estaAutenticado()).toBe(false);
    });

    it('rechaza una contraseña que no cumple la política', async () => {
      const resultado = await servicio.registrar(CORREO, '123', 'Diego');

      expect(resultado.codigo).toBe('contrasena-debil');
    });

    it('no permite dos cuentas con el mismo correo, ni cambiando mayúsculas', async () => {
      await servicio.registrar(CORREO, CONTRASENA, 'Diego');
      servicio.cerrarSesion();

      const repetido = await servicio.registrar('  DIEGO@MisTareas.cl ', CONTRASENA, 'Otro');

      expect(repetido.codigo).toBe('correo-en-uso');
      expect(await servicio.contarUsuarios()).toBe(1);
    });

    it('usa la parte local del correo como nombre si no se indica uno', async () => {
      const resultado = await servicio.registrar(CORREO, CONTRASENA, '   ');

      expect(resultado.sesion?.nombre).toBe('diego');
    });
  });

  describe('inicio de sesión', () => {
    beforeEach(async () => {
      await servicio.registrar(CORREO, CONTRASENA, 'Diego');
      servicio.cerrarSesion();
    });

    it('entra con las credenciales correctas', async () => {
      const resultado = await servicio.iniciarSesion(CORREO, CONTRASENA);

      expect(resultado.ok).toBe(true);
      expect(servicio.claveDeDatos()).not.toBeNull();
    });

    it('normaliza el correo antes de buscarlo', async () => {
      const resultado = await servicio.iniciarSesion('  DIEGO@MISTAREAS.CL  ', CONTRASENA);

      expect(resultado.ok).toBe(true);
    });

    it('rechaza la contraseña incorrecta', async () => {
      const resultado = await servicio.iniciarSesion(CORREO, 'Incorrecta2026');

      expect(resultado.ok).toBe(false);
      expect(resultado.codigo).toBe('credenciales-invalidas');
      expect(servicio.claveDeDatos()).toBeNull();
    });

    it('da el mismo mensaje para usuario inexistente que para contraseña errada', async () => {
      const sinUsuario = await servicio.iniciarSesion('nadie@mistareas.cl', CONTRASENA);
      const malaClave = await servicio.iniciarSesion(CORREO, 'Incorrecta2026');

      // Si los mensajes difirieran, se podría averiguar qué correos existen.
      expect(sinUsuario.mensaje).toBe(malaClave.mensaje);
      expect(sinUsuario.codigo).toBe(malaClave.codigo);
    });

    it('bloquea la cuenta tras cinco intentos fallidos', async () => {
      for (let i = 0; i < 5; i++) {
        await servicio.iniciarSesion(CORREO, 'Incorrecta2026');
      }

      const sexto = await servicio.iniciarSesion(CORREO, CONTRASENA);

      expect(sexto.codigo).toBe('cuenta-bloqueada');
      expect(sexto.mensaje).toContain('minuto');
    });

    it('reinicia el contador de intentos tras un acceso correcto', async () => {
      await servicio.iniciarSesion(CORREO, 'Incorrecta2026');
      await servicio.iniciarSesion(CORREO, 'Incorrecta2026');
      await servicio.iniciarSesion(CORREO, CONTRASENA);
      servicio.cerrarSesion();

      for (let i = 0; i < 4; i++) {
        await servicio.iniciarSesion(CORREO, 'Incorrecta2026');
      }

      // Con el contador reiniciado, al cuarto fallo todavía no debe bloquear.
      const resultado = await servicio.iniciarSesion(CORREO, CONTRASENA);
      expect(resultado.ok).toBe(true);
    });

    it('registra la fecha del último acceso', async () => {
      await servicio.iniciarSesion(CORREO, CONTRASENA);

      const crudo = await servicio.leerRegistroCrudo();

      expect(crudo).toContain('ultimoAccesoEn');
      expect(crudo).not.toContain('"ultimoAccesoEn":null');
    });
  });

  describe('sesión', () => {
    beforeEach(async () => {
      await servicio.registrar(CORREO, CONTRASENA, 'Diego');
    });

    it('entrega la clave de cifrado mientras la sesión está abierta', () => {
      expect(servicio.claveDeDatos()).not.toBeNull();
    });

    it('descarta la clave al cerrar sesión', () => {
      servicio.cerrarSesion();

      expect(servicio.claveDeDatos()).toBeNull();
      expect(servicio.sesionActual()).toBeNull();
    });

    it('deriva claves distintas para usuarios distintos', async () => {
      const primera = servicio.claveDeDatos();
      servicio.cerrarSesion();

      await servicio.registrar('otro@mistareas.cl', CONTRASENA, 'Otro');
      const segunda = servicio.claveDeDatos();

      expect(primera).not.toBe(segunda);
    });

    it('caduca la sesión pasado el tiempo de inactividad', () => {
      const original = Date.now;
      try {
        // 31 minutos después: la ventana es de 30.
        Date.now = () => original() + 31 * 60_000;
        expect(servicio.sesionActual()).toBeNull();
        expect(servicio.claveDeDatos()).toBeNull();
      } finally {
        Date.now = original;
      }
    });

    it('renueva la expiración cuando hay actividad', () => {
      const antes = servicio.sesionActual()?.expiraEn;
      const original = Date.now;
      try {
        Date.now = () => original() + 60_000;
        servicio.renovarSesion();
        expect(servicio.sesionActual()?.expiraEn).not.toBe(antes);
      } finally {
        Date.now = original;
      }
    });
  });

  it('no se cae si el archivo de usuarios está corrupto', async () => {
    bodega.set('usuarios', '{ esto no es json');

    const resultado = await servicio.iniciarSesion(CORREO, CONTRASENA);

    expect(resultado.ok).toBe(false);
    expect(await servicio.contarUsuarios()).toBe(0);
  });
});
