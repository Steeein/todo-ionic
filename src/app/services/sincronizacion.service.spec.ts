import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { ApiService, RespuestaApi, TareaRemota } from './api.service';
import { SincronizacionService } from './sincronizacion.service';
import { crearFoto, crearTarea, crearUbicacion } from '../testing/fabricas';
import { dobles, reiniciarPlugins } from '../testing/plugins';
import { silenciarConsola } from '../testing/consola';

/**
 * Pruebas de la sincronización.
 *
 * El escenario más importante no es el feliz, sino el degradado: sin red, con
 * errores parciales y con importaciones repetidas. Son los casos que en el
 * emulador se provocan cortando los datos o poniendo el perfil de red en GPRS,
 * y los que deciden si la aplicación pierde trabajo del usuario o no.
 */
vi.mock('@capacitor/camera', () => import('../testing/plugins').then((m) => m.camara()));
vi.mock('@capacitor/geolocation', () => import('../testing/plugins').then((m) => m.geolocalizacion()));
vi.mock('@capacitor/motion', () => import('../testing/plugins').then((m) => m.movimiento()));
vi.mock('@capacitor/filesystem', () => import('../testing/plugins').then((m) => m.sistemaDeArchivos()));
vi.mock('@capacitor/network', () => import('../testing/plugins').then((m) => m.red()));
vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

function respuesta<T>(datos: T, ok = true): RespuestaApi<T> {
  return {
    ok,
    codigo: ok ? 'ok' : 'error-servidor',
    mensaje: ok ? 'ok' : 'error',
    datos: ok ? datos : null,
    duracionMs: 12,
  };
}

describe('SincronizacionService (servicio web)', () => {
  let restaurarConsola: () => void;
  let servicio: SincronizacionService;

  const api = {
    listarRemotas: vi.fn<(limite?: number) => Promise<RespuestaApi<TareaRemota[]>>>(),
    crearRemota: vi.fn<(t: TareaRemota) => Promise<RespuestaApi<TareaRemota>>>(),
    actualizarRemota: vi.fn<(id: string, t: TareaRemota) => Promise<RespuestaApi<TareaRemota>>>(),
    eliminarRemota: vi.fn(),
  };

  beforeEach(() => {
    restaurarConsola = silenciarConsola();
    reiniciarPlugins();
    // Los dobles de la API son propios de este archivo, así que se limpian
    // aparte: `reiniciarPlugins()` sólo toca los de Capacitor.
    Object.values(api).forEach((doble) => doble.mockReset());
    dobles.redEstado.mockResolvedValue({ connected: true, connectionType: 'wifi' });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: api }],
    });
    servicio = TestBed.inject(SincronizacionService);
  });

  afterEach(() => {
    restaurarConsola();
  });

  describe('estado de conexión', () => {
    it('informa el tipo de red cuando hay conexión', async () => {
      expect(await servicio.estadoConexion()).toEqual({ enLinea: true, tipo: 'wifi' });
    });

    it('informa sin conexión cuando el plugin lo dice', async () => {
      dobles.redEstado.mockResolvedValue({ connected: false, connectionType: 'none' });

      expect((await servicio.estadoConexion()).enLinea).toBe(false);
    });

    it('no se cae si el plugin de red no está disponible', async () => {
      dobles.redEstado.mockRejectedValue(new Error('plugin ausente'));

      expect(await servicio.estadoConexion()).toHaveProperty('enLinea');
    });
  });

  describe('envío de pendientes', () => {
    it('no intenta nada sin conexión y conserva las tareas intactas', async () => {
      dobles.redEstado.mockResolvedValue({ connected: false, connectionType: 'none' });
      const tareas = [crearTarea({ estadoSync: 'pendiente' })];

      const resultado = await servicio.sincronizar(tareas);

      expect(resultado.ok).toBe(false);
      expect(resultado.mensaje).toContain('Sin conexión');
      expect(resultado.tareas).toBe(tareas);
      expect(api.crearRemota).not.toHaveBeenCalled();
    });

    it('envía las tareas pendientes y las marca como sincronizadas', async () => {
      api.crearRemota.mockResolvedValue(respuesta({ id: 55, title: 'X', completed: false }));
      const tareas = [crearTarea({ estadoSync: 'pendiente' })];

      const resultado = await servicio.sincronizar(tareas);

      expect(resultado.enviadas).toBe(1);
      expect(resultado.tareas[0].estadoSync).toBe('sincronizada');
      expect(resultado.tareas[0].idRemoto).toBe('55');
      expect(resultado.tareas[0].sincronizadaEn).not.toBeNull();
    });

    it('actualiza en vez de crear cuando la tarea ya tiene identificador remoto', async () => {
      api.actualizarRemota.mockResolvedValue(respuesta({ id: 7, title: 'X', completed: true }));
      const tareas = [crearTarea({ estadoSync: 'pendiente', idRemoto: '7' })];

      await servicio.sincronizar(tareas);

      expect(api.actualizarRemota).toHaveBeenCalledWith('7', expect.anything());
      expect(api.crearRemota).not.toHaveBeenCalled();
    });

    it('deja pendientes las que fallaron y envía el resto', async () => {
      api.crearRemota
        .mockResolvedValueOnce(respuesta({ id: 1, title: 'A', completed: false }))
        .mockResolvedValueOnce(respuesta<TareaRemota>({} as TareaRemota, false));

      const tareas = [
        crearTarea({ id: 'a', estadoSync: 'pendiente' }),
        crearTarea({ id: 'b', estadoSync: 'pendiente' }),
      ];

      const resultado = await servicio.sincronizar(tareas);

      expect(resultado.enviadas).toBe(1);
      expect(resultado.fallidas).toBe(1);
      expect(resultado.ok).toBe(false);
      expect(resultado.tareas.find((t) => t.id === 'b')?.estadoSync).toBe('pendiente');
    });

    it('no llama a la API cuando no hay nada pendiente', async () => {
      const tareas = [crearTarea({ estadoSync: 'sincronizada' })];

      const resultado = await servicio.sincronizar(tareas);

      expect(resultado.ok).toBe(true);
      expect(resultado.enviadas).toBe(0);
      expect(api.crearRemota).not.toHaveBeenCalled();
    });

    it('no envía la fotografía ni las coordenadas al servicio remoto', async () => {
      api.crearRemota.mockResolvedValue(respuesta({ id: 1, title: 'X', completed: false }));
      const tareas = [
        crearTarea({
          estadoSync: 'pendiente',
          titulo: 'Con datos personales',
          foto: crearFoto(),
          ubicacion: crearUbicacion(),
        }),
      ];

      await servicio.sincronizar(tareas);

      const enviado = JSON.stringify(api.crearRemota.mock.calls[0][0]);
      expect(enviado).not.toContain('base64');
      expect(enviado).not.toContain('latitud');
      expect(enviado).not.toContain('-33.44');
      expect(api.crearRemota.mock.calls[0][0]).toEqual({
        title: 'Con datos personales',
        completed: false,
      });
    });

    it('publica el estado "sincronizando" y lo baja al terminar', async () => {
      api.crearRemota.mockResolvedValue(respuesta({ id: 1, title: 'X', completed: false }));
      const estados: boolean[] = [];
      servicio.sincronizando$.subscribe((valor) => estados.push(valor));

      await servicio.sincronizar([crearTarea({ estadoSync: 'pendiente' })]);

      expect(estados).toContain(true);
      expect(estados.at(-1)).toBe(false);
    });
  });

  describe('importación desde la API externa', () => {
    it('convierte las tareas remotas al modelo local', async () => {
      api.listarRemotas.mockResolvedValue(
        respuesta([
          { id: 1, title: 'Comprar pan', completed: false },
          { id: 2, title: 'Pagar cuentas', completed: true },
        ]),
      );

      const resultado = await servicio.importar([]);

      expect(resultado.importadas).toBe(2);
      expect(resultado.tareas[0].titulo).toBe('Comprar pan');
      expect(resultado.tareas[0].estadoSync).toBe('importada');
      expect(resultado.tareas[1].completada).toBe(true);
    });

    it('no duplica las tareas que ya se habían importado', async () => {
      api.listarRemotas.mockResolvedValue(
        respuesta([
          { id: 1, title: 'Comprar pan', completed: false },
          { id: 2, title: 'Pagar cuentas', completed: true },
        ]),
      );
      const existentes = [crearTarea({ idRemoto: '1', estadoSync: 'importada' })];

      const resultado = await servicio.importar(existentes);

      expect(resultado.importadas).toBe(1);
      expect(resultado.omitidas).toBe(1);
      expect(resultado.tareas).toHaveLength(2);
    });

    it('no importa nada sin conexión', async () => {
      dobles.redEstado.mockResolvedValue({ connected: false, connectionType: 'none' });

      const resultado = await servicio.importar([]);

      expect(resultado.ok).toBe(false);
      expect(api.listarRemotas).not.toHaveBeenCalled();
    });

    it('informa el fallo cuando la API responde con error', async () => {
      api.listarRemotas.mockResolvedValue(respuesta<TareaRemota[]>([], false));

      const resultado = await servicio.importar([]);

      expect(resultado.ok).toBe(false);
      expect(resultado.importadas).toBe(0);
    });
  });

  describe('resolución de conflictos', () => {
    it('gana la versión remota si es más reciente', () => {
      const local = crearTarea({ actualizadaEn: '2026-12-01T10:00:00.000Z' });

      expect(servicio.resolverConflicto(local, '2026-12-02T10:00:00.000Z')).toBe('remota');
    });

    it('gana la versión local si es más reciente', () => {
      const local = crearTarea({ actualizadaEn: '2026-12-03T10:00:00.000Z' });

      expect(servicio.resolverConflicto(local, '2026-12-02T10:00:00.000Z')).toBe('local');
    });

    it('ante empate exacto conserva la local, que es la que el usuario ve', () => {
      const momento = '2026-12-02T10:00:00.000Z';
      const local = crearTarea({ actualizadaEn: momento });

      expect(servicio.resolverConflicto(local, momento)).toBe('local');
    });

    it('conserva la local si la marca remota es inválida o falta', () => {
      const local = crearTarea({ actualizadaEn: '2026-12-02T10:00:00.000Z' });

      expect(servicio.resolverConflicto(local, null)).toBe('local');
      expect(servicio.resolverConflicto(local, 'no-es-fecha')).toBe('local');
    });
  });
});
