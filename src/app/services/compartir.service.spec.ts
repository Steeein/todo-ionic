import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { CompartirService, REDES, RedSocial } from './compartir.service';
import { crearEvento, crearLugar, crearUbicacion } from '../testing/fabricas';
import { dobles, reiniciarPlugins } from '../testing/plugins';
import { silenciarConsola } from '../testing/consola';

vi.mock('@capacitor/share', () => import('../testing/plugins').then((m) => m.compartirPlugin()));
vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

/**
 * Pruebas de compartir eventos.
 *
 * Dos cosas importan aquí por encima del resto. La primera es la **cadena de
 * alternativas**: hoja nativa, hoja del navegador, enlace de intención y
 * portapapeles. Cada eslabón se prueba por separado, porque el único escenario
 * inaceptable es que el botón no haga nada.
 *
 * La segunda es **qué sale del teléfono**. El servicio promete no incluir la
 * fotografía ni las coordenadas exactas; eso es una promesa de privacidad y
 * aquí se verifica, no se confía.
 */
describe('CompartirService (redes sociales)', () => {
  let restaurarConsola: () => void;
  let servicio: CompartirService;

  /** Guarda lo que haya en `navigator`/`window` para restaurarlo después. */
  const original = {
    share: undefined as unknown,
    clipboard: undefined as unknown,
    open: undefined as unknown,
  };

  function ponerShare(implementacion: ((datos: unknown) => Promise<void>) | undefined): void {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      writable: true,
      value: implementacion,
    });
  }

  function ponerPortapapeles(escribir: ((texto: string) => Promise<void>) | null): void {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      writable: true,
      value: escribir ? { writeText: escribir } : undefined,
    });
  }

  beforeEach(() => {
    restaurarConsola = silenciarConsola();
    reiniciarPlugins();
    original.share = (navigator as { share?: unknown }).share;
    original.clipboard = (navigator as { clipboard?: unknown }).clipboard;
    original.open = window.open;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    servicio = TestBed.inject(CompartirService);
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      writable: true,
      value: original.share,
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      writable: true,
      value: original.clipboard,
    });
    window.open = original.open as typeof window.open;
    restaurarConsola();
  });

  describe('texto del mensaje', () => {
    it('incluye el título y una fecha legible', () => {
      const texto = servicio.textoDe(crearEvento({ titulo: 'Defensa de título' }));

      expect(texto).toContain('Defensa de título');
      expect(texto).toContain('🕒');
    });

    it('incluye el nombre y la dirección del lugar', () => {
      const texto = servicio.textoDe(
        crearEvento({ lugar: crearLugar({ nombre: 'Sala 204', direccion: 'Lord Cochrane 325' }) }),
      );

      expect(texto).toContain('Sala 204');
      expect(texto).toContain('Lord Cochrane 325');
    });

    it('NO incluye las coordenadas exactas', () => {
      // La promesa de privacidad del servicio: compartir un evento no revela
      // dónde estaba el usuario con precisión de metros.
      const texto = servicio.textoDe(
        crearEvento({
          lugar: crearLugar({
            coordenadas: crearUbicacion({ latitud: -33.447487, longitud: -70.673676 }),
          }),
        }),
      );

      expect(texto).not.toContain('-33.447487');
      expect(texto).not.toContain('-70.673676');
    });

    it('NO incluye la fotografía', () => {
      const texto = servicio.textoDe(
        crearEvento({ foto: { src: 'data:image/jpeg;base64,/9j/secreto', formato: 'jpeg', capturadaEn: '' } }),
      );

      expect(texto).not.toContain('base64');
    });

    it('recorta una descripción muy larga', () => {
      const texto = servicio.textoDe(crearEvento({ descripcion: 'a'.repeat(400) }));

      expect(texto).toContain('…');
      expect(texto.length).toBeLessThan(400);
    });

    it('marca los eventos de todo el día', () => {
      expect(servicio.textoDe(crearEvento({ todoElDia: true }))).toContain('todo el día');
    });

    it('omite la línea del lugar cuando no hay lugar', () => {
      expect(servicio.textoDe(crearEvento({ lugar: null }))).not.toContain('📍');
    });
  });

  describe('hoja de compartir', () => {
    it('usa la hoja nativa en un dispositivo', async () => {
      const resultado = await servicio.compartir(crearEvento({ titulo: 'Taller' }));

      expect(resultado.via).toBe('nativa');
      expect(resultado.ok).toBe(true);
      expect(dobles.compartir).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Taller' }),
      );
    });

    it('informa sin alarmar cuando el usuario cancela la hoja nativa', async () => {
      dobles.compartir.mockRejectedValueOnce(new Error('Share canceled'));

      const resultado = await servicio.compartir(crearEvento());

      expect(resultado.ok).toBe(false);
      expect(resultado.mensaje).toContain('cancel');
    });

    it('cae al navegador cuando la hoja nativa falla de verdad', async () => {
      dobles.esPlataformaNativa.mockReturnValue(true);
      dobles.compartir.mockRejectedValueOnce(new Error('plugin roto'));
      const compartirWeb = vi.fn().mockResolvedValue(undefined);
      ponerShare(compartirWeb);

      const resultado = await servicio.compartir(crearEvento());

      expect(resultado.via).toBe('navegador');
      expect(compartirWeb).toHaveBeenCalled();
    });

    it('usa navigator.share en el navegador', async () => {
      dobles.esPlataformaNativa.mockReturnValue(false);
      const compartirWeb = vi.fn().mockResolvedValue(undefined);
      ponerShare(compartirWeb);

      expect((await servicio.compartir(crearEvento())).via).toBe('navegador');
      expect(dobles.compartir).not.toHaveBeenCalled();
    });

    it('copia al portapapeles cuando no hay ninguna hoja', async () => {
      dobles.esPlataformaNativa.mockReturnValue(false);
      ponerShare(undefined);
      const escribir = vi.fn().mockResolvedValue(undefined);
      ponerPortapapeles(escribir);

      const resultado = await servicio.compartir(crearEvento({ titulo: 'Taller' }));

      expect(resultado.via).toBe('portapapeles');
      expect(escribir).toHaveBeenCalledWith(expect.stringContaining('Taller'));
    });

    it('avisa cuando no hay ninguna vía disponible', async () => {
      dobles.esPlataformaNativa.mockReturnValue(false);
      ponerShare(undefined);
      ponerPortapapeles(null);

      const resultado = await servicio.compartir(crearEvento());

      expect(resultado.ok).toBe(false);
      expect(resultado.via).toBe('ninguna');
      // Lo importante: el usuario recibe un mensaje, no un botón mudo.
      expect(resultado.mensaje.length).toBeGreaterThan(10);
    });

    it('declara la hoja disponible en un dispositivo nativo', () => {
      expect(servicio.hojaDisponible()).toBe(true);
    });

    it('declara la hoja disponible si el navegador la trae', () => {
      dobles.esPlataformaNativa.mockReturnValue(false);
      ponerShare(vi.fn());
      expect(servicio.hojaDisponible()).toBe(true);
    });

    it('declara la hoja no disponible en un escritorio sin soporte', () => {
      dobles.esPlataformaNativa.mockReturnValue(false);
      ponerShare(undefined);
      expect(servicio.hojaDisponible()).toBe(false);
    });
  });

  describe('enlaces de intención', () => {
    const evento = () => crearEvento({ titulo: 'Reunión & revisión #3' });

    it('todas las redes del catálogo generan un enlace', () => {
      for (const red of REDES) {
        expect(servicio.enlaceDe(red.id, evento())).toMatch(/^(https:|mailto:)/);
      }
    });

    it('codifica los caracteres que romperían la URL', () => {
      const enlace = servicio.enlaceDe('whatsapp', evento());

      expect(enlace).not.toContain('& revisión');
      expect(enlace).toContain('%26');
      expect(enlace).toContain('%23');
    });

    it('cada red apunta a su propio dominio', () => {
      const esperado: Record<RedSocial, string> = {
        whatsapp: 'wa.me',
        telegram: 't.me',
        x: 'x.com',
        facebook: 'facebook.com',
        correo: 'mailto:',
      };

      for (const [red, dominio] of Object.entries(esperado)) {
        expect(servicio.enlaceDe(red as RedSocial, evento())).toContain(dominio);
      }
    });

    it('abre la red en otra pestaña sin acceso a la nuestra', async () => {
      const abrir = vi.fn();
      window.open = abrir as unknown as typeof window.open;

      const resultado = await servicio.compartirEn('telegram', evento());

      expect(resultado.via).toBe('red');
      expect(abrir).toHaveBeenCalledWith(
        expect.stringContaining('t.me'),
        '_blank',
        'noopener,noreferrer',
      );
    });

    it('copia al portapapeles si no se puede abrir la pestaña', async () => {
      window.open = (() => {
        throw new Error('bloqueado por el navegador');
      }) as unknown as typeof window.open;
      const escribir = vi.fn().mockResolvedValue(undefined);
      ponerPortapapeles(escribir);

      expect((await servicio.compartirEn('x', evento())).via).toBe('portapapeles');
    });
  });
});
