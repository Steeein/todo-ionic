import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { ApiService, RespuestaApi } from './api.service';
import { LugarService } from './lugar.service';
import { crearEvento, crearLugar, crearUbicacion } from '../testing/fabricas';
import { silenciarConsola } from '../testing/consola';

vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/network', () => import('../testing/plugins').then((m) => m.red()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

/**
 * Pruebas de la información de lugares y de las recomendaciones.
 *
 * El servicio tiene dos mitades con naturalezas opuestas y se prueban de forma
 * distinta a propósito: la consulta a Nominatim se prueba con un doble de
 * `ApiService` —nunca se sale a la red en una prueba de unidad— y las
 * recomendaciones, que son cálculo puro sobre la agenda del usuario, se prueban
 * con eventos literales.
 */
describe('LugarService (API externa y recomendaciones)', () => {
  let restaurarConsola: () => void;
  let servicio: LugarService;

  const api = {
    peticion: vi.fn<(...args: unknown[]) => Promise<RespuestaApi<unknown>>>(),
  };

  function respuesta<T>(datos: T, ok = true): RespuestaApi<T> {
    return {
      ok,
      codigo: ok ? 'ok' : 'sin-conexion',
      mensaje: ok ? 'ok' : 'Sin conexión',
      datos: ok ? datos : null,
      duracionMs: 10,
    };
  }

  beforeEach(() => {
    restaurarConsola = silenciarConsola();
    api.peticion.mockReset();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: api }],
    });
    servicio = TestBed.inject(LugarService);
  });

  afterEach(() => {
    restaurarConsola();
  });

  describe('describir unas coordenadas', () => {
    it('arma una dirección corta con los niveles útiles', async () => {
      api.peticion.mockResolvedValue(
        respuesta({
          address: {
            road: 'Lord Cochrane',
            suburb: 'Santiago Centro',
            city: 'Santiago',
            state: 'Región Metropolitana',
            country: 'Chile',
            postcode: '8330000',
          },
          display_name: 'Lord Cochrane 325, Santiago Centro, Santiago, Región Metropolitana, Chile',
        }),
      );

      const resultado = await servicio.describir(crearUbicacion());

      expect(resultado.ok).toBe(true);
      // Tres niveles como mucho: el país y el código postal sobran en una
      // tarjeta de teléfono.
      expect(resultado.datos).toBe('Lord Cochrane, Santiago Centro, Santiago');
      expect(resultado.datos).not.toContain('Chile');
    });

    it('usa display_name cuando no hay dirección estructurada', async () => {
      api.peticion.mockResolvedValue(
        respuesta({ display_name: 'Parque Forestal, Santiago, Chile, Sudamérica' }),
      );

      expect((await servicio.describir(crearUbicacion())).datos).toBe(
        'Parque Forestal, Santiago, Chile',
      );
    });

    it('consulta por HTTPS y en español', async () => {
      api.peticion.mockResolvedValue(respuesta({ display_name: 'Un lugar' }));

      await servicio.describir(crearUbicacion());
      const url = String(api.peticion.mock.calls[0][1]);

      expect(url.startsWith('https://nominatim.openstreetmap.org/reverse')).toBe(true);
      expect(url).toContain('accept-language=es');
    });

    it('redondea las coordenadas a cinco decimales', async () => {
      api.peticion.mockResolvedValue(respuesta({ display_name: 'Un lugar' }));

      await servicio.describir(
        crearUbicacion({ latitud: -33.4474871234, longitud: -70.6736764321 }),
      );
      const url = String(api.peticion.mock.calls[0][1]);

      // Cinco decimales son poco más de un metro: por debajo de lo que
      // distingue el GPS de un teléfono, y suficiente para que dos lecturas
      // del mismo sitio compartan clave de caché.
      expect(url).toContain('lat=-33.44749');
      expect(url).toContain('lon=-70.67368');
    });

    it('pide que la respuesta se guarde en caché', async () => {
      api.peticion.mockResolvedValue(respuesta({ display_name: 'Un lugar' }));

      await servicio.describir(crearUbicacion());

      expect(api.peticion.mock.calls[0][3]).toMatchObject({
        cacheMs: LugarService.CACHE_MS,
      });
    });

    it('informa el fallo sin romper cuando no hay red', async () => {
      api.peticion.mockResolvedValue(respuesta(null, false));

      const resultado = await servicio.describir(crearUbicacion());

      expect(resultado.ok).toBe(false);
      expect(resultado.datos).toBeNull();
    });

    it('informa cuando el servicio no reconoce el punto', async () => {
      api.peticion.mockResolvedValue(respuesta({ error: 'Unable to geocode' }));

      const resultado = await servicio.describir(crearUbicacion());

      expect(resultado.ok).toBe(false);
      expect(resultado.mensaje).toContain('no reconoció');
    });
  });

  describe('buscar lugares por nombre', () => {
    it('no sale a la red con menos de tres letras', async () => {
      const resultado = await servicio.buscar('ip');

      expect(resultado.ok).toBe(false);
      expect(api.peticion).not.toHaveBeenCalled();
    });

    it('tampoco sale a la red con espacios en blanco', async () => {
      await servicio.buscar('   ');
      expect(api.peticion).not.toHaveBeenCalled();
    });

    it('convierte la respuesta en sugerencias', async () => {
      api.peticion.mockResolvedValue(
        respuesta([
          {
            name: 'Instituto Profesional San Sebastián',
            display_name: 'Instituto Profesional San Sebastián, Lord Cochrane 325, Santiago',
            lat: '-33.447487',
            lon: '-70.673676',
            type: 'university',
          },
        ]),
      );

      const resultado = await servicio.buscar('san sebastián');

      expect(resultado.ok).toBe(true);
      expect(resultado.datos[0]).toMatchObject({
        nombre: 'Instituto Profesional San Sebastián',
        latitud: -33.447487,
        categoria: 'university',
      });
    });

    it('descarta los resultados sin coordenadas utilizables', async () => {
      api.peticion.mockResolvedValue(
        respuesta([
          { display_name: 'Bueno', lat: '-33.4', lon: '-70.6' },
          { display_name: 'Malo', lat: 'por ahí', lon: '-70.6' },
          { lat: '-33.4', lon: '-70.6' },
          'texto suelto',
        ]),
      );

      expect((await servicio.buscar('algo')).datos).toHaveLength(1);
    });

    it('pide como mucho cinco resultados', async () => {
      api.peticion.mockResolvedValue(respuesta([]));

      await servicio.buscar('santiago');

      expect(String(api.peticion.mock.calls[0][1])).toContain('limit=5');
    });

    it('devuelve una lista vacía cuando la respuesta no es una lista', async () => {
      api.peticion.mockResolvedValue(respuesta({ inesperado: true }));

      const resultado = await servicio.buscar('santiago');

      expect(resultado.ok).toBe(false);
      expect(resultado.datos).toEqual([]);
    });
  });

  describe('distancia entre dos puntos', () => {
    it('un punto contra sí mismo da cero', () => {
      const punto = crearUbicacion();
      expect(servicio.distanciaMetros(punto, punto)).toBe(0);
    });

    it('calcula una distancia conocida con error menor al 1 %', () => {
      // Santiago (-33.4489, -70.6693) a Valparaíso (-33.0472, -71.6127):
      // unos 99,5 km en línea recta.
      const metros = servicio.distanciaMetros(
        crearUbicacion({ latitud: -33.4489, longitud: -70.6693 }),
        crearUbicacion({ latitud: -33.0472, longitud: -71.6127 }),
      );

      expect(metros).toBeGreaterThan(98_000);
      expect(metros).toBeLessThan(101_000);
    });

    it('un grado de latitud son unos 111 km', () => {
      const metros = servicio.distanciaMetros(
        crearUbicacion({ latitud: 0, longitud: 0 }),
        crearUbicacion({ latitud: 1, longitud: 0 }),
      );

      expect(metros).toBeGreaterThan(110_000);
      expect(metros).toBeLessThan(112_000);
    });
  });

  describe('recomendaciones de eventos similares', () => {
    it('propone un evento con etiquetas en común', () => {
      const referencia = crearEvento({ id: 'ref', etiquetas: ['taller', 'angular'] });
      const parecido = crearEvento({ id: 'otro', etiquetas: ['taller', 'angular'] });

      const sugerencias = servicio.recomendarSimilares(referencia, [parecido]);

      expect(sugerencias).toHaveLength(1);
      expect(sugerencias[0].evento.id).toBe('otro');
      expect(sugerencias[0].motivo).toContain('taller');
    });

    it('no se propone a sí mismo', () => {
      const referencia = crearEvento({ id: 'ref', etiquetas: ['taller', 'angular'] });

      expect(servicio.recomendarSimilares(referencia, [referencia])).toHaveLength(0);
    });

    it('descarta los eventos cancelados', () => {
      const referencia = crearEvento({ id: 'ref', etiquetas: ['taller', 'angular'] });
      const cancelado = crearEvento({
        id: 'otro',
        etiquetas: ['taller', 'angular'],
        estado: 'cancelado',
      });

      expect(servicio.recomendarSimilares(referencia, [cancelado])).toHaveLength(0);
    });

    it('no propone nada cuando no hay nada en común', () => {
      const referencia = crearEvento({ id: 'ref', titulo: 'Clase de yoga', etiquetas: ['salud'] });
      const ajeno = crearEvento({ id: 'otro', titulo: 'Revisión del contrato', etiquetas: ['legal'] });

      expect(servicio.recomendarSimilares(referencia, [ajeno])).toHaveLength(0);
    });

    it('una sola palabra del título no basta para recomendar', () => {
      // Diez puntos quedan por debajo del umbral de 20: una recomendación
      // floja cuesta más confianza de la que gana una buena.
      const referencia = crearEvento({ id: 'ref', titulo: 'Taller de cocina', etiquetas: [] });
      const flojo = crearEvento({ id: 'otro', titulo: 'Taller mecánico', etiquetas: [] });

      expect(servicio.recomendarSimilares(referencia, [flojo])).toHaveLength(0);
    });

    it('las palabras vacías no emparejan títulos', () => {
      const referencia = crearEvento({ id: 'ref', titulo: 'Cena de la familia', etiquetas: [] });
      const ajeno = crearEvento({ id: 'otro', titulo: 'Control de la asignatura', etiquetas: [] });

      expect(servicio.recomendarSimilares(referencia, [ajeno])).toHaveLength(0);
    });

    it('las tildes no impiden emparejar', () => {
      const referencia = crearEvento({
        id: 'ref',
        titulo: 'Reunión de coordinación',
        etiquetas: ['trabajo'],
      });
      const parecido = crearEvento({
        id: 'otro',
        titulo: 'Reunion de coordinacion',
        etiquetas: ['trabajo'],
      });

      expect(servicio.recomendarSimilares(referencia, [parecido])[0].afinidad).toBeGreaterThan(20);
    });

    it('la cercanía geográfica suma afinidad', () => {
      const coordenadas = crearUbicacion({ latitud: -33.4474, longitud: -70.6736 });
      const referencia = crearEvento({
        id: 'ref',
        titulo: 'Clase de cálculo',
        etiquetas: ['estudio'],
        lugar: crearLugar({ coordenadas }),
      });
      const cerca = crearEvento({
        id: 'cerca',
        titulo: 'Clase de cálculo',
        etiquetas: ['estudio'],
        lugar: crearLugar({ coordenadas }),
      });
      const lejos = crearEvento({
        id: 'lejos',
        titulo: 'Clase de cálculo',
        etiquetas: ['estudio'],
        lugar: crearLugar({
          coordenadas: crearUbicacion({ latitud: -53.1638, longitud: -70.9171 }),
        }),
      });

      const sugerencias = servicio.recomendarSimilares(referencia, [lejos, cerca]);

      expect(sugerencias[0].evento.id).toBe('cerca');
      expect(sugerencias[0].motivo).toContain('mismo lugar');
    });

    it('ordena de mayor a menor afinidad', () => {
      const referencia = crearEvento({
        id: 'ref',
        titulo: 'Taller de Angular',
        etiquetas: ['taller', 'angular'],
      });
      const mucho = crearEvento({
        id: 'mucho',
        titulo: 'Taller de Angular avanzado',
        etiquetas: ['taller', 'angular'],
      });
      const poco = crearEvento({ id: 'poco', titulo: 'Taller de Angular', etiquetas: ['taller'] });

      const sugerencias = servicio.recomendarSimilares(referencia, [poco, mucho]);

      expect(sugerencias[0].evento.id).toBe('mucho');
      expect(sugerencias[0].afinidad).toBeGreaterThanOrEqual(sugerencias[1].afinidad);
    });

    it('respeta el máximo pedido', () => {
      const referencia = crearEvento({ id: 'ref', etiquetas: ['taller', 'angular'] });
      const agenda = Array.from({ length: 6 }, (_, i) =>
        crearEvento({ id: `e${i}`, etiquetas: ['taller', 'angular'] }),
      );

      expect(servicio.recomendarSimilares(referencia, agenda, 2)).toHaveLength(2);
      expect(servicio.recomendarSimilares(referencia, agenda)).toHaveLength(3);
    });

    it('la afinidad nunca pasa de 100', () => {
      const coordenadas = crearUbicacion();
      const referencia = crearEvento({
        id: 'ref',
        titulo: 'Taller de Angular avanzado',
        etiquetas: ['taller', 'angular', 'ionic'],
        lugar: crearLugar({ coordenadas }),
      });
      const gemelo = crearEvento({
        id: 'gemelo',
        titulo: 'Taller de Angular avanzado',
        etiquetas: ['taller', 'angular', 'ionic'],
        lugar: crearLugar({ coordenadas }),
      });

      expect(servicio.recomendarSimilares(referencia, [gemelo])[0].afinidad).toBeLessThanOrEqual(100);
    });

    it('no sale a la red para recomendar', () => {
      // La decisión de calcularlas en el dispositivo es lo que evita mandar la
      // agenda del usuario a un tercero; si algún día se rompiera, esta
      // prueba lo diría.
      const referencia = crearEvento({ id: 'ref', etiquetas: ['taller'] });
      servicio.recomendarSimilares(referencia, [crearEvento({ etiquetas: ['taller'] })]);

      expect(api.peticion).not.toHaveBeenCalled();
    });
  });
});
