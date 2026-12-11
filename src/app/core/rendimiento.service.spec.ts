import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { RegistroService } from './registro.service';
import { RendimientoService } from './rendimiento.service';
import { silenciarConsola } from '../testing/consola';

/**
 * Pruebas de la instrumentación de rendimiento.
 *
 * Interesa sobre todo que el percentil 95 y la comparación contra umbral sean
 * correctos: son los dos números con los que se decide si una operación se
 * degradó, y una estadística mal calculada haría pasar por buena una
 * regresión.
 */
describe('RendimientoService (perfilado)', () => {
  let restaurarConsola: () => void;
  let servicio: RendimientoService;
  let registro: RegistroService;

  beforeEach(() => {
    restaurarConsola = silenciarConsola();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    servicio = TestBed.inject(RendimientoService);
    registro = TestBed.inject(RegistroService);
  });

  afterEach(() => {
    restaurarConsola();
    servicio.limpiar();
  });

  it('devuelve el resultado de la operación medida', async () => {
    const valor = await servicio.medir('prueba', async () => 42);

    expect(valor).toBe(42);
  });

  it('mide también las operaciones que fallan', async () => {
    await expect(
      servicio.medir('fallo', async () => {
        throw new Error('error esperado');
      }),
    ).rejects.toThrow('error esperado');

    expect(servicio.resumir('fallo')?.muestras).toBe(1);
  });

  it('calcula mínimo, promedio, máximo y percentil 95', () => {
    [10, 20, 30, 40, 50, 60, 70, 80, 90, 1000].forEach((ms) => servicio.anotar('carga', ms));

    const resumen = servicio.resumir('carga');

    expect(resumen?.muestras).toBe(10);
    expect(resumen?.minimoMs).toBe(10);
    expect(resumen?.maximoMs).toBe(1000);
    expect(resumen?.promedioMs).toBe(145);
    // El p95 de diez muestras ordenadas es la décima: delata el valor atípico.
    expect(resumen?.p95Ms).toBe(1000);
  });

  it('marca la operación cuyo p95 supera el umbral', () => {
    servicio.definirUmbral('lenta', 100);
    [150, 160, 170].forEach((ms) => servicio.anotar('lenta', ms));

    expect(servicio.resumir('lenta')?.excedeUmbral).toBe(true);
  });

  it('no marca la operación que se mantiene dentro del umbral', () => {
    servicio.definirUmbral('rapida', 100);
    [10, 20, 30].forEach((ms) => servicio.anotar('rapida', ms));

    expect(servicio.resumir('rapida')?.excedeUmbral).toBe(false);
  });

  it('deja un aviso en el registro cuando una operación se pasa del umbral', () => {
    servicio.definirUmbral('lenta', 50);
    servicio.anotar('lenta', 500);

    const ultima = registro.listar().at(-1);
    expect(ultima?.nivel).toBe('aviso');
    expect(ultima?.mensaje).toContain('lenta');
  });

  it('ordena el resumen de la operación más lenta a la más rápida', () => {
    servicio.anotar('rapida', 5);
    servicio.anotar('lenta', 500);
    servicio.anotar('media', 50);

    expect(servicio.resumirTodo().map((r) => r.nombre)).toEqual(['lenta', 'media', 'rapida']);
  });

  it('devuelve null para una operación que nunca se midió', () => {
    expect(servicio.resumir('inexistente')).toBeNull();
  });

  it('informa null cuando la plataforma no expone el uso de memoria', () => {
    // jsdom no implementa performance.memory, igual que Safari o Firefox.
    expect(servicio.muestrearMemoria()).toBeNull();
  });
});
