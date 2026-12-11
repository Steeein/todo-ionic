import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { EstadoPermiso } from '../models/periferico.model';
import { PermisosService } from './permisos.service';
import { dobles, reiniciarPlugins } from '../testing/plugins';
import { UbicacionService } from './ubicacion.service';

/**
 * Pruebas automatizadas del periférico GPS.
 *
 * El plugin @capacitor/geolocation se reemplaza por un doble de prueba, de modo
 * que los casos se ejecutan sin hardware y de forma determinista: posición
 * válida, coordenadas fuera de rango, precisión insuficiente, permiso denegado,
 * tiempo agotado y ausencia de señal.
 */
vi.mock('@capacitor/camera', () => import('../testing/plugins').then((m) => m.camara()));
vi.mock('@capacitor/geolocation', () => import('../testing/plugins').then((m) => m.geolocalizacion()));
vi.mock('@capacitor/motion', () => import('../testing/plugins').then((m) => m.movimiento()));
vi.mock('@capacitor/filesystem', () => import('../testing/plugins').then((m) => m.sistemaDeArchivos()));
vi.mock('@capacitor/network', () => import('../testing/plugins').then((m) => m.red()));
vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

function posicion(coords: Partial<GeolocationCoordinates>) {
  return {
    timestamp: Date.parse('2026-11-20T12:00:00.000Z'),
    coords: {
      latitude: -33.447487,
      longitude: -70.673676,
      accuracy: 12.4,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
      ...coords,
    },
  };
}

/**
 * El servicio de permisos se sustituye por un doble inyectado en lugar de
 * conducirlo indirectamente a través del plugin.
 *
 * El motivo es de fiabilidad de la propia suite: la gestión de permisos ya
 * tiene sus pruebas en `permisos.service.spec.ts`, y hacerla pasar aquí por el
 * mismo plugin dejaba estas pruebas a merced de qué archivo registraba primero
 * el doble de `@capacitor/geolocation`, con fallos que aparecían y
 * desaparecían según el orden de ejecución. Inyectando el colaborador, cada
 * prueba controla exactamente la condición que quiere verificar.
 */
const permisos = {
  asegurarUbicacion: vi.fn<() => Promise<EstadoPermiso>>(),
  mensajeDeRechazo: vi.fn((_periferico: string, estado: string) =>
    estado === 'bloqueado'
      ? 'Permiso de ubicación bloqueado. Actívalo en los ajustes del sistema.'
      : 'Permiso de ubicación denegado por el usuario.',
  ),
};

describe('UbicacionService (periférico GPS)', () => {
  let servicio: UbicacionService;

  beforeEach(() => {
    reiniciarPlugins();
    dobles.gpsVerificarPermisos.mockResolvedValue({ location: 'granted', coarseLocation: 'granted' });
    permisos.asegurarUbicacion.mockResolvedValue('concedido');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: PermisosService, useValue: permisos }],
    });
    servicio = TestBed.inject(UbicacionService);
  });

  it('entrega una ubicación validada y redondeada cuando el GPS responde', async () => {
    dobles.gpsPosicionActual.mockResolvedValue(posicion({}));

    const resultado = await servicio.obtenerActual();

    expect(resultado.ok).toBe(true);
    if (resultado.ok) {
      expect(resultado.datos.latitud).toBe(-33.447487);
      expect(resultado.datos.longitud).toBe(-70.673676);
      expect(resultado.datos.precisionMetros).toBe(12);
      expect(resultado.datos.obtenidaEn).toBe('2026-11-20T12:00:00.000Z');
      expect(resultado.duracionMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('pide alta precisión y limita el tiempo de espera', async () => {
    dobles.gpsPosicionActual.mockResolvedValue(posicion({}));

    await servicio.obtenerActual();

    expect(dobles.gpsPosicionActual).toHaveBeenCalledWith(
      expect.objectContaining({ enableHighAccuracy: true, timeout: 10_000 }),
    );
  });

  it('rechaza coordenadas fuera de rango en lugar de guardarlas', async () => {
    dobles.gpsPosicionActual.mockResolvedValue(posicion({ latitude: 120 }));

    const resultado = await servicio.obtenerActual();

    expect(resultado.ok).toBe(false);
    if (!resultado.ok) {
      expect(resultado.motivo).toBe('datos-invalidos');
    }
  });

  it('rechaza lecturas sin precisión confiable', async () => {
    dobles.gpsPosicionActual.mockResolvedValue(posicion({ accuracy: 9_999 }));

    const resultado = await servicio.obtenerActual();

    expect(resultado.ok).toBe(false);
    if (!resultado.ok) {
      expect(resultado.motivo).toBe('datos-invalidos');
    }
  });

  it('rechaza valores no numéricos entregados por el sistema', async () => {
    dobles.gpsPosicionActual.mockResolvedValue(posicion({ longitude: Number.NaN }));

    const resultado = await servicio.obtenerActual();

    expect(resultado.ok).toBe(false);
  });

  it('no consulta el GPS si el permiso está bloqueado', async () => {
    permisos.asegurarUbicacion.mockResolvedValue('bloqueado');

    const resultado = await servicio.obtenerActual();

    expect(dobles.gpsPosicionActual).not.toHaveBeenCalled();
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) {
      expect(resultado.motivo).toBe('permiso-bloqueado');
      expect(resultado.mensaje).toContain('ajustes del sistema');
    }
  });

  it('pide el permiso antes de consultar el GPS, una sola vez', async () => {
    dobles.gpsPosicionActual.mockResolvedValue(posicion({}));

    const resultado = await servicio.obtenerActual();

    expect(permisos.asegurarUbicacion).toHaveBeenCalledTimes(1);
    expect(resultado.ok).toBe(true);
  });

  it('informa permiso denegado cuando el usuario rechaza la solicitud', async () => {
    permisos.asegurarUbicacion.mockResolvedValue('denegado');

    const resultado = await servicio.obtenerActual();

    expect(resultado.ok).toBe(false);
    if (!resultado.ok) {
      expect(resultado.motivo).toBe('permiso-denegado');
    }
  });

  it('traduce el código 3 del sistema a "tiempo-agotado"', async () => {
    dobles.gpsPosicionActual.mockRejectedValue({ code: 3, message: 'Timeout expired' });

    const resultado = await servicio.obtenerActual();

    expect(resultado.ok).toBe(false);
    if (!resultado.ok) {
      expect(resultado.motivo).toBe('tiempo-agotado');
    }
  });

  it('traduce el código 2 del sistema a "no-disponible"', async () => {
    dobles.gpsPosicionActual.mockRejectedValue({ code: 2, message: 'Position unavailable' });

    const resultado = await servicio.obtenerActual();

    expect(resultado.ok).toBe(false);
    if (!resultado.ok) {
      expect(resultado.motivo).toBe('no-disponible');
    }
  });

  it('informa que el periférico no existe cuando el plugin no está disponible', async () => {
    dobles.pluginDisponible.mockReturnValue(false);

    const resultado = await servicio.obtenerActual();

    expect(resultado.ok).toBe(false);
    if (!resultado.ok) {
      expect(resultado.motivo).toBe('no-disponible');
    }
  });
});
