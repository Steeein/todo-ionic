import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { RegistroService } from './registro.service';

/**
 * Pruebas del registro estructurado.
 *
 * Se comprueban las tres propiedades de las que depende la depuración: que el
 * filtro por nivel funcione, que el búfer no crezca sin límite y, sobre todo,
 * que no se escapen secretos por la consola.
 */
describe('RegistroService (depuración)', () => {
  let servicio: RegistroService;
  /**
   * Los espías se guardan uno a uno y se restauran uno a uno. No se usa
   * `vi.restoreAllMocks()` porque la suite de Angular compila todos los
   * archivos de prueba en un mismo contexto y esa llamada deja sin
   * implementación a los dobles declarados con `vi.mock` en los demás
   * archivos, lo que produce fallos que dependen del orden de ejecución.
   */
  let espias: { mockRestore: () => void }[] = [];

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    servicio = TestBed.inject(RegistroService);
    espias = [
      vi.spyOn(console, 'debug').mockImplementation(() => undefined),
      vi.spyOn(console, 'info').mockImplementation(() => undefined),
      vi.spyOn(console, 'warn').mockImplementation(() => undefined),
      vi.spyOn(console, 'error').mockImplementation(() => undefined),
    ];
  });

  afterEach(() => {
    espias.forEach((espia) => espia.mockRestore());
  });

  it('guarda las entradas con nivel, origen y momento', () => {
    servicio.info('Prueba', 'Mensaje de ejemplo');

    const entradas = servicio.listar();
    expect(entradas).toHaveLength(1);
    expect(entradas[0].nivel).toBe('info');
    expect(entradas[0].origen).toBe('Prueba');
    expect(Number.isFinite(Date.parse(entradas[0].momento))).toBe(true);
  });

  it('emite a la consola con el prefijo que se usa para filtrar en Logcat', () => {
    servicio.error('Prueba', 'Algo falló');

    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining(RegistroService.ETIQUETA),
      expect.anything(),
    );
  });

  it('descarta los mensajes por debajo del nivel configurado', () => {
    servicio.configurarNivel('aviso');

    servicio.debug('Prueba', 'no debería quedar');
    servicio.info('Prueba', 'tampoco');
    servicio.aviso('Prueba', 'sí queda');
    servicio.error('Prueba', 'también');

    expect(servicio.listar()).toHaveLength(2);
    expect(console.debug).not.toHaveBeenCalled();
  });

  it('filtra por nivel mínimo al consultar', () => {
    servicio.debug('A', 'uno');
    servicio.aviso('B', 'dos');
    servicio.error('C', 'tres');

    expect(servicio.filtrar('aviso')).toHaveLength(2);
    expect(servicio.filtrar('error')).toHaveLength(1);
  });

  it('cuenta las entradas por nivel', () => {
    servicio.debug('A', 'uno');
    servicio.debug('A', 'dos');
    servicio.error('B', 'tres');

    expect(servicio.contarPorNivel()).toEqual({ debug: 2, info: 0, aviso: 0, error: 1 });
  });

  it('oculta los campos sensibles y conserva los de diagnóstico', () => {
    servicio.info('Auth', 'Intento', {
      contrasena: 'Cordillera2026',
      token: 'abc.def.ghi',
      usuarioId: 'u-1',
    });

    const datos = servicio.listar()[0].datos;
    expect(datos?.['contrasena']).toBe('***');
    expect(datos?.['token']).toBe('***');
    expect(datos?.['usuarioId']).toBe('u-1');
  });

  it('no deja crecer el búfer sin límite', () => {
    for (let i = 0; i < 400; i++) {
      servicio.debug('Carga', `entrada ${i}`);
    }

    const entradas = servicio.listar();
    expect(entradas.length).toBeLessThanOrEqual(300);
    // Se conservan las últimas, que son las que importan al depurar.
    expect(entradas.at(-1)?.mensaje).toBe('entrada 399');
  });

  it('exporta el registro como texto plano legible', () => {
    servicio.aviso('Api', 'Reintento', { espera: 400 });

    const texto = servicio.exportar();
    expect(texto).toContain('AVISO');
    expect(texto).toContain('Api: Reintento');
    expect(texto).toContain('400');
  });

  it('captura los errores que nadie atrapó', () => {
    const manejadores = new Map<string, (evento: unknown) => void>();
    const ventanaFalsa = {
      addEventListener: (tipo: string, manejador: (evento: unknown) => void) => {
        manejadores.set(tipo, manejador);
      },
    } as unknown as Window;

    servicio.capturarErroresGlobales(ventanaFalsa);
    manejadores.get('error')?.({ message: 'Fallo suelto', filename: 'a.js', lineno: 3, colno: 7 });

    const ultima = servicio.listar().at(-1);
    expect(ultima?.nivel).toBe('error');
    expect(ultima?.mensaje).toBe('Fallo suelto');
  });

  it('no engancha dos veces los manejadores globales', () => {
    let registrados = 0;
    const ventanaFalsa = {
      addEventListener: () => {
        registrados++;
      },
    } as unknown as Window;

    servicio.capturarErroresGlobales(ventanaFalsa);
    servicio.capturarErroresGlobales(ventanaFalsa);

    expect(registrados).toBe(2); // 'error' y 'unhandledrejection', una sola vez
  });

  it('limpia el búfer cuando se le pide', () => {
    servicio.info('A', 'uno');
    servicio.limpiar();

    expect(servicio.listar()).toEqual([]);
  });
});
