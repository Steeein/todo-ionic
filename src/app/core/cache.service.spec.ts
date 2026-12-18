import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { CacheService } from './cache.service';
import { silenciarConsola } from '../testing/consola';

/**
 * Pruebas de la caché de peticiones.
 *
 * Lo que de verdad hay que demostrar aquí no es que guarda —eso es un `Map`—
 * sino las dos propiedades que justifican su existencia: que **no vuelve a
 * salir a la red** dentro de la vigencia, y que dos peticiones idénticas en
 * paralelo se convierten en **una sola** llamada. Ambas se comprueban
 * contando las invocaciones de la función productora, que es la que
 * representaría la red.
 */
describe('CacheService (optimización de la red)', () => {
  let restaurarConsola: () => void;
  let cache: CacheService;

  beforeEach(() => {
    restaurarConsola = silenciarConsola();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    cache = TestBed.inject(CacheService);
  });

  afterEach(() => {
    restaurarConsola();
    vi.useRealTimers();
  });

  it('la primera petición llama al productor', async () => {
    const productor = vi.fn().mockResolvedValue('respuesta');

    expect(await cache.obtener('clave', productor)).toBe('respuesta');
    expect(productor).toHaveBeenCalledTimes(1);
  });

  it('la segunda petición dentro de la vigencia no llama al productor', async () => {
    const productor = vi.fn().mockResolvedValue('respuesta');

    await cache.obtener('clave', productor);
    const segunda = await cache.obtener('clave', productor);

    expect(segunda).toBe('respuesta');
    expect(productor).toHaveBeenCalledTimes(1);
  });

  it('vuelve a llamar al productor cuando la entrada venció', async () => {
    const productor = vi.fn().mockResolvedValue('respuesta');

    await cache.obtener('clave', productor, 10);
    // 11 ms después la entrada está vencida.
    await new Promise((resolver) => setTimeout(resolver, 11));
    await cache.obtener('clave', productor, 10);

    expect(productor).toHaveBeenCalledTimes(2);
  });

  it('fusiona dos peticiones idénticas lanzadas a la vez', async () => {
    let resolver: (valor: string) => void = () => undefined;
    const productor = vi.fn(
      () => new Promise<string>((cumplir) => (resolver = cumplir)),
    );

    // Las dos salen antes de que la primera responda: es el escenario real de
    // varias tarjetas de la lista pidiendo el mismo lugar al dibujarse.
    const primera = cache.obtener('clave', productor);
    const segunda = cache.obtener('clave', productor);
    resolver('respuesta');

    expect(await primera).toBe('respuesta');
    expect(await segunda).toBe('respuesta');
    expect(productor).toHaveBeenCalledTimes(1);
    expect(cache.estadisticas().fusionadas).toBe(1);
  });

  it('con vigencia cero no guarda, pero sigue fusionando', async () => {
    let resolver: (valor: string) => void = () => undefined;
    const productor = vi.fn(() => new Promise<string>((cumplir) => (resolver = cumplir)));

    const primera = cache.obtener('clave', productor, 0);
    const segunda = cache.obtener('clave', productor, 0);
    resolver('respuesta');
    await Promise.all([primera, segunda]);

    expect(productor).toHaveBeenCalledTimes(1);
    expect(cache.leer('clave')).toBeUndefined();
  });

  it('un fallo del productor no queda guardado', async () => {
    const productor = vi
      .fn()
      .mockRejectedValueOnce(new Error('sin red'))
      .mockResolvedValueOnce('respuesta');

    await expect(cache.obtener('clave', productor)).rejects.toThrow('sin red');
    // El segundo intento tiene que volver a salir: condenar al usuario a
    // repetir el fallo durante toda la vigencia sería lo peor posible.
    expect(await cache.obtener('clave', productor)).toBe('respuesta');
    expect(productor).toHaveBeenCalledTimes(2);
  });

  it('invalida por prefijo sin tocar lo demás', () => {
    cache.guardar('google:eventos', 1);
    cache.guardar('google:calendarios', 2);
    cache.guardar('outlook:eventos', 3);

    expect(cache.invalidar('google:')).toBe(2);
    expect(cache.leer('google:eventos')).toBeUndefined();
    expect(cache.leer('outlook:eventos')).toBe(3);
  });

  it('invalida todo cuando no se da prefijo', () => {
    cache.guardar('a', 1);
    cache.guardar('b', 2);

    expect(cache.invalidar()).toBe(2);
    expect(cache.estadisticas().entradas).toBe(0);
  });

  it('leer una entrada vencida la elimina y devuelve undefined', async () => {
    cache.guardar('clave', 'valor', 5);
    await new Promise((resolver) => setTimeout(resolver, 6));

    expect(cache.leer('clave')).toBeUndefined();
    expect(cache.estadisticas().entradas).toBe(0);
  });

  it('depurar quita sólo lo vencido', async () => {
    cache.guardar('corta', 'a', 5);
    cache.guardar('larga', 'b', 60_000);
    await new Promise((resolver) => setTimeout(resolver, 6));

    expect(cache.depurar()).toBe(1);
    expect(cache.leer('larga')).toBe('b');
  });

  it('informa la tasa de acierto', async () => {
    const productor = vi.fn().mockResolvedValue('respuesta');

    await cache.obtener('a', productor);
    await cache.obtener('a', productor);
    await cache.obtener('a', productor);

    // Un fallo y dos aciertos: 67 %.
    expect(cache.estadisticas().tasaDeAcierto).toBe(67);
  });

  it('la tasa de acierto es cero cuando nunca se pidió nada', () => {
    expect(cache.estadisticas().tasaDeAcierto).toBe(0);
  });
});
