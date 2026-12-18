import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { AccesibilidadService } from './accesibilidad.service';
import { bodega, dobles, reiniciarPlugins } from '../testing/plugins';
import { silenciarConsola } from '../testing/consola';

vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

/**
 * Pruebas de los ajustes de accesibilidad.
 *
 * Dos comportamientos se prueban porque son promesas explícitas de la
 * aplicación y no detalles de implementación:
 *
 *  - los ajustes se guardan **sin cifrar**, para que puedan aplicarse antes de
 *    iniciar sesión: quien necesita el texto al 180 % lo necesita también para
 *    leer el formulario de acceso;
 *  - `anunciar()` vacía la región y vuelve a escribir en el siguiente ciclo,
 *    porque un lector de pantalla sólo lee lo que cambia y repetir el mismo
 *    texto pasaría en silencio.
 */
describe('AccesibilidadService (ajustes y anuncios)', () => {
  let restaurarConsola: () => void;
  let servicio: AccesibilidadService;

  beforeEach(() => {
    restaurarConsola = silenciarConsola();
    reiniciarPlugins();
    document.documentElement.className = '';
    document.documentElement.style.removeProperty('--escala-texto');
    document.getElementById(AccesibilidadService.ID_REGION)?.remove();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    servicio = TestBed.inject(AccesibilidadService);
  });

  afterEach(() => {
    document.documentElement.className = '';
    document.getElementById(AccesibilidadService.ID_REGION)?.remove();
    restaurarConsola();
    vi.useRealTimers();
  });

  describe('carga y guardado', () => {
    it('parte de los valores iniciales cuando no hay nada guardado', async () => {
      const preferencias = await servicio.inicializar();

      expect(preferencias).toMatchObject({
        escalaTexto: 1,
        altoContraste: false,
        anunciosDeVoz: true,
      });
    });

    it('guarda bajo una clave global, no por usuario', async () => {
      // A propósito: tiene que poder leerse antes de que exista una sesión.
      await servicio.guardar({ escalaTexto: 1.5 });

      expect(bodega.has(AccesibilidadService.CLAVE)).toBe(true);
    });

    it('guarda en claro, no cifrado', async () => {
      // Las claves de cifrado sólo existen tras escribir la contraseña, y
      // estos ajustes no son datos personales: describen cómo se dibuja la
      // interfaz, no qué hace el usuario con ella.
      await servicio.guardar({ escalaTexto: 1.5 });

      expect(bodega.get(AccesibilidadService.CLAVE)).toContain('1.5');
    });

    it('recupera lo guardado al volver a iniciar', async () => {
      await servicio.guardar({ escalaTexto: 1.4, altoContraste: true });

      TestBed.resetTestingModule();
      TestBed.configureTestingModule({});
      const otro = TestBed.inject(AccesibilidadService);

      expect(await otro.inicializar()).toMatchObject({ escalaTexto: 1.4, altoContraste: true });
    });

    it('un contenido ilegible no impide arrancar', async () => {
      bodega.set(AccesibilidadService.CLAVE, '{esto no es json');

      expect((await servicio.inicializar()).escalaTexto).toBe(1);
    });

    it('un fallo al guardar no propaga la excepción', async () => {
      dobles.prefGuardar.mockRejectedValueOnce(new Error('disco lleno'));

      await expect(servicio.guardar({ escalaTexto: 1.2 })).resolves.toMatchObject({
        escalaTexto: 1.2,
      });
    });

    it('restablecer vuelve a los valores iniciales', async () => {
      await servicio.guardar({ escalaTexto: 2, altoContraste: true, subrayarEnlaces: true });

      const preferencias = await servicio.restablecer();

      expect(preferencias).toMatchObject({
        escalaTexto: 1,
        altoContraste: false,
        subrayarEnlaces: false,
      });
    });

    it('hereda la preferencia de movimiento del sistema operativo', async () => {
      const original = window.matchMedia;
      window.matchMedia = ((consulta: string) => ({
        matches: consulta.includes('prefers-reduced-motion'),
        media: consulta,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      })) as unknown as typeof window.matchMedia;

      // Quien ya activó "reducir movimiento" en los ajustes de su teléfono no
      // debería tener que volver a activarlo aquí.
      expect((await servicio.inicializar()).menosMovimiento).toBe(true);

      window.matchMedia = original;
    });

    it('lo guardado manda sobre lo que declara el sistema', async () => {
      const original = window.matchMedia;
      window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
      bodega.set(AccesibilidadService.CLAVE, JSON.stringify({ menosMovimiento: false }));

      expect((await servicio.inicializar()).menosMovimiento).toBe(false);

      window.matchMedia = original;
    });
  });

  describe('normalización', () => {
    it('acota la escala al rango de WCAG 1.4.4', async () => {
      expect((await servicio.guardar({ escalaTexto: 5 })).escalaTexto).toBe(2);
      expect((await servicio.guardar({ escalaTexto: 0.3 })).escalaTexto).toBe(1);
    });

    it('una escala no numérica vuelve a 1', async () => {
      expect((await servicio.guardar({ escalaTexto: Number.NaN })).escalaTexto).toBe(1);
    });

    it('los anuncios de voz están activos salvo que se apaguen', async () => {
      expect((await servicio.guardar({})).anunciosDeVoz).toBe(true);
      expect((await servicio.guardar({ anunciosDeVoz: false })).anunciosDeVoz).toBe(false);
    });
  });

  describe('aplicación al documento', () => {
    it('escribe la escala como variable CSS', async () => {
      await servicio.guardar({ escalaTexto: 1.6 });

      expect(document.documentElement.style.getPropertyValue('--escala-texto')).toBe('1.6');
    });

    it('activa y desactiva la clase de alto contraste', async () => {
      await servicio.guardar({ altoContraste: true });
      expect(servicio.clasesActivas()).toContain('alto-contraste');

      await servicio.guardar({ altoContraste: false });
      expect(servicio.clasesActivas()).not.toContain('alto-contraste');
    });

    it('activa las clases de menos movimiento y subrayado', async () => {
      await servicio.guardar({ menosMovimiento: true, subrayarEnlaces: true });

      expect(servicio.clasesActivas()).toEqual(
        expect.arrayContaining(['menos-movimiento', 'subrayar-enlaces']),
      );
    });

    it('declara el idioma del documento si falta (WCAG 3.1.1)', () => {
      document.documentElement.removeAttribute('lang');

      servicio.aplicar(servicio.preferencias());

      expect(document.documentElement.getAttribute('lang')).toBe('es');
    });

    it('respeta un idioma ya declarado', () => {
      document.documentElement.setAttribute('lang', 'es-CL');

      servicio.aplicar(servicio.preferencias());

      expect(document.documentElement.getAttribute('lang')).toBe('es-CL');
    });

    it('aplicar no guarda: es la vista previa en vivo', async () => {
      bodega.clear();

      servicio.aplicar({ ...servicio.preferencias(), escalaTexto: 1.8 });

      expect(bodega.has(AccesibilidadService.CLAVE)).toBe(false);
      expect(document.documentElement.style.getPropertyValue('--escala-texto')).toBe('1.8');
    });
  });

  describe('anuncios para lectores de pantalla', () => {
    it('la región existe desde el arranque, antes del primer mensaje', async () => {
      // Un lector de pantalla sólo lee los cambios de una región que ya estaba
      // en el documento cuando empezó a observar. Si se creara con el primer
      // aviso, ese primer aviso no se leería.
      document.getElementById(AccesibilidadService.ID_REGION)?.remove();

      await servicio.inicializar();

      const region = document.getElementById(AccesibilidadService.ID_REGION);
      expect(region).not.toBeNull();
      expect(region?.getAttribute('aria-live')).toBe('polite');
      expect(region?.textContent).toBe('');
    });

    it('crea una región aria-live fuera de pantalla', () => {
      vi.useFakeTimers();

      servicio.anunciar('Evento guardado');
      vi.advanceTimersByTime(60);

      const region = document.getElementById(AccesibilidadService.ID_REGION);
      expect(region).not.toBeNull();
      expect(region?.getAttribute('role')).toBe('status');
      expect(region?.getAttribute('aria-live')).toBe('polite');
      expect(region?.className).toBe('solo-lectores');
      expect(region?.textContent).toBe('Evento guardado');
    });

    it('vacía la región antes de escribir, para que el mensaje repetido se lea', () => {
      // Un lector sólo anuncia lo que cambia: sin el vaciado, el segundo
      // "Evento guardado" pasaría en silencio.
      vi.useFakeTimers();

      servicio.anunciar('Evento guardado');
      vi.advanceTimersByTime(60);
      servicio.anunciar('Evento guardado');

      const region = document.getElementById(AccesibilidadService.ID_REGION);
      expect(region?.textContent).toBe('');

      vi.advanceTimersByTime(60);
      expect(region?.textContent).toBe('Evento guardado');
    });

    it('usa assertive sólo para lo urgente', () => {
      vi.useFakeTimers();

      servicio.anunciar('No se pudo guardar', true);
      vi.advanceTimersByTime(60);

      expect(
        document.getElementById(AccesibilidadService.ID_REGION)?.getAttribute('aria-live'),
      ).toBe('assertive');
    });

    it('reutiliza la misma región en anuncios sucesivos', () => {
      vi.useFakeTimers();

      servicio.anunciar('Uno');
      vi.advanceTimersByTime(60);
      servicio.anunciar('Dos');
      vi.advanceTimersByTime(60);

      expect(document.querySelectorAll(`#${AccesibilidadService.ID_REGION}`)).toHaveLength(1);
    });

    it('no anuncia nada si el usuario apagó los anuncios', async () => {
      vi.useFakeTimers();
      await servicio.guardar({ anunciosDeVoz: false });

      servicio.anunciar('Evento guardado');
      vi.advanceTimersByTime(60);

      expect(document.getElementById(AccesibilidadService.ID_REGION)).toBeNull();
    });

    it('vuelve a crear la región si alguien la quitó del documento', () => {
      vi.useFakeTimers();

      servicio.anunciar('Uno');
      vi.advanceTimersByTime(60);
      document.getElementById(AccesibilidadService.ID_REGION)!.remove();
      servicio.anunciar('Dos');
      vi.advanceTimersByTime(60);

      expect(document.getElementById(AccesibilidadService.ID_REGION)?.textContent).toBe('Dos');
    });
  });
});
