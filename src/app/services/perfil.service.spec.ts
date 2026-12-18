import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { PerfilService } from './perfil.service';
import { AuthService } from '../core/auth.service';
import { bodega, reiniciarPlugins } from '../testing/plugins';
import { silenciarConsola } from '../testing/consola';

vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

const CONTRASENA = 'Cordillera2026';

/**
 * Pruebas del perfil y las preferencias de notificación.
 *
 * Lo que más importa comprobar es que las preferencias se **normalizan antes
 * de usarse**: el resto de la aplicación las consume sin volver a validarlas,
 * así que una hora mal escrita o una lista de anticipaciones vacía tiene que
 * quedar arreglada aquí y no reventar al programar un recordatorio.
 */
describe('PerfilService (perfil y preferencias)', () => {
  let restaurarConsola: () => void;
  let servicio: PerfilService;
  let auth: AuthService;

  beforeEach(async () => {
    restaurarConsola = silenciarConsola();
    reiniciarPlugins();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    servicio = TestBed.inject(PerfilService);
    auth = TestBed.inject(AuthService);

    await auth.registrar('diego@miseventos.cl', CONTRASENA, 'Diego');
    await servicio.inicializar();
  });

  afterEach(() => {
    restaurarConsola();
  });

  describe('carga inicial', () => {
    it('parte del nombre con que se registró el usuario', () => {
      expect(servicio.perfil().nombre).toBe('Diego');
    });

    it('expone el correo de la cuenta, que no es editable', () => {
      expect(servicio.correo()).toBe('diego@miseventos.cl');
    });

    it('parte de las preferencias iniciales', () => {
      expect(servicio.preferencias()).toMatchObject({
        activas: true,
        recordatorios: true,
        minutosPorOmision: [60, 10],
      });
    });

    it('inicializar dos veces no vuelve a leer del dispositivo', async () => {
      await servicio.guardarPerfil({ presentacion: 'Estudiante de informática' });

      await servicio.inicializar();

      expect(servicio.perfil().presentacion).toBe('Estudiante de informática');
    });

    it('sin sesión deja los valores iniciales', async () => {
      await auth.cerrarSesion();

      await servicio.inicializar();

      expect(servicio.perfil().nombre).toBe('');
    });
  });

  describe('guardar el perfil', () => {
    it('conserva los cambios tras recargar', async () => {
      await servicio.guardarPerfil({ presentacion: 'Estudiante de informática' });

      servicio.olvidar();
      await servicio.inicializar();

      expect(servicio.perfil().presentacion).toBe('Estudiante de informática');
    });

    it('el perfil se guarda cifrado', async () => {
      await servicio.guardarPerfil({ presentacion: 'Vivo en Santiago' });

      const guardado = [...bodega.values()].join('|');

      expect(guardado).not.toContain('Vivo en Santiago');
    });

    it('recorta un nombre demasiado largo', async () => {
      await servicio.guardarPerfil({ nombre: 'a'.repeat(200) });

      expect(servicio.perfil().nombre).toHaveLength(60);
    });

    it('recorta una presentación demasiado larga', async () => {
      await servicio.guardarPerfil({ presentacion: 'b'.repeat(400) });

      expect(servicio.perfil().presentacion).toHaveLength(160);
    });

    it('un nombre vacío vuelve al de la sesión', async () => {
      await servicio.guardarPerfil({ nombre: '   ' });

      expect(servicio.perfil().nombre).toBe('Diego');
    });

    it('una zona horaria vacía vuelve a la de por omisión', async () => {
      await servicio.guardarPerfil({ zonaHoraria: '' });

      expect(servicio.perfil().zonaHoraria).toBe('America/Santiago');
    });

    it('descarta un recordatorio favorito absurdo', async () => {
      await servicio.guardarPerfil({ recordatorioFavorito: -10 });
      expect(servicio.perfil().recordatorioFavorito).toBe(60);

      await servicio.guardarPerfil({ recordatorioFavorito: 99_999 });
      expect(servicio.perfil().recordatorioFavorito).toBe(60);
    });

    it('acepta un recordatorio favorito razonable', async () => {
      await servicio.guardarPerfil({ recordatorioFavorito: 15 });

      expect(servicio.perfil().recordatorioFavorito).toBe(15);
    });

    it('sin sesión no se guarda', async () => {
      await auth.cerrarSesion();

      expect(await servicio.guardarPerfil({ nombre: 'Nadie' })).toBe(false);
    });
  });

  describe('preferencias de notificación', () => {
    it('guarda y recupera un cambio', async () => {
      await servicio.guardarPreferencias({ resumenDiario: true, horaResumen: '09:30' });

      servicio.olvidar();
      await servicio.inicializar();

      expect(servicio.preferencias()).toMatchObject({ resumenDiario: true, horaResumen: '09:30' });
    });

    it('publica el valor vigente a quien esté suscrito', async () => {
      const vistos: boolean[] = [];
      servicio.preferencias$.subscribe((p) => vistos.push(p.activas));

      await servicio.guardarPreferencias({ activas: false });

      // Quien programa recordatorios necesita el valor de ahora, no el que
      // había al abrir la pantalla.
      expect(vistos.at(-1)).toBe(false);
    });

    it('ordena las anticipaciones de mayor a menor y quita duplicados', async () => {
      await servicio.guardarPreferencias({ minutosPorOmision: [10, 60, 10, 30] });

      expect(servicio.preferencias().minutosPorOmision).toEqual([60, 30, 10]);
    });

    it('descarta anticipaciones imposibles', async () => {
      await servicio.guardarPreferencias({ minutosPorOmision: [-1, 30, 99_999] });

      expect(servicio.preferencias().minutosPorOmision).toEqual([30]);
    });

    it('nunca deja la lista de anticipaciones vacía', async () => {
      // Dejarla vacía significaría eventos sin ningún aviso sin que el usuario
      // lo hubiera pedido.
      await servicio.guardarPreferencias({ minutosPorOmision: [] });

      expect(servicio.preferencias().minutosPorOmision).toEqual([60, 10]);
    });

    it('repone una hora mal escrita', async () => {
      await servicio.guardarPreferencias({
        horaResumen: '25:00',
        silencioDesde: 'noche',
        silencioHasta: '7',
      });

      expect(servicio.preferencias()).toMatchObject({
        horaResumen: '08:00',
        silencioDesde: '23:00',
        silencioHasta: '07:00',
      });
    });

    it('acepta las horas válidas tal cual', async () => {
      await servicio.guardarPreferencias({ silencioDesde: '22:15', silencioHasta: '06:45' });

      expect(servicio.preferencias()).toMatchObject({
        silencioDesde: '22:15',
        silencioHasta: '06:45',
      });
    });

    it('las preferencias se guardan cifradas', async () => {
      await servicio.guardarPreferencias({ horaResumen: '09:30' });

      const guardado = [...bodega.values()].join('|');

      expect(guardado).toContain('AES-GCM-256');
      expect(guardado).not.toContain('09:30');
    });

    it('otro usuario no hereda las preferencias del primero', async () => {
      await servicio.guardarPreferencias({ activas: false });
      await auth.cerrarSesion();
      servicio.olvidar();
      await auth.registrar('claudio@miseventos.cl', CONTRASENA, 'Claudio');

      await servicio.inicializar();

      expect(servicio.preferencias().activas).toBe(true);
      expect(servicio.perfil().nombre).toBe('Claudio');
    });
  });

  describe('cierre de sesión', () => {
    it('olvidar vacía el perfil en memoria', async () => {
      await servicio.guardarPerfil({ presentacion: 'Algo privado' });

      servicio.olvidar();

      expect(servicio.perfil().presentacion).toBe('');
    });

    it('olvidar no borra lo guardado en el dispositivo', async () => {
      await servicio.guardarPerfil({ presentacion: 'Algo privado' });

      servicio.olvidar();
      await servicio.inicializar();

      expect(servicio.perfil().presentacion).toBe('Algo privado');
    });
  });
});
