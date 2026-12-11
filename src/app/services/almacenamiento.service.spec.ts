import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { AlmacenamientoService } from './almacenamiento.service';
import { AuthService } from '../core/auth.service';
import { crearFoto, crearTarea, crearUbicacion } from '../testing/fabricas';
import { silenciarConsola } from '../testing/consola';
import { bodega, dobles, reiniciarPlugins } from '../testing/plugins';

/**
 * Pruebas del almacenamiento cifrado por usuario.
 *
 * Son pruebas de integración deliberadas: se usan el `AuthService` y el
 * `CifradoService` reales sobre un almacén en memoria que reemplaza a
 * `@capacitor/preferences`. Probar el cifrado con un doble no demostraría
 * nada; lo que interesa verificar es justamente que al final del camino, en el
 * dispositivo, no queda texto legible.
 */
vi.mock('@capacitor/camera', () => import('../testing/plugins').then((m) => m.camara()));
vi.mock('@capacitor/geolocation', () => import('../testing/plugins').then((m) => m.geolocalizacion()));
vi.mock('@capacitor/motion', () => import('../testing/plugins').then((m) => m.movimiento()));
vi.mock('@capacitor/filesystem', () => import('../testing/plugins').then((m) => m.sistemaDeArchivos()));
vi.mock('@capacitor/network', () => import('../testing/plugins').then((m) => m.red()));
vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

const CONTRASENA = 'Cordillera2026';

describe('AlmacenamientoService (persistencia cifrada)', () => {
  let restaurarConsola: () => void;
  let servicio: AlmacenamientoService;
  let auth: AuthService;

  const TAREA = crearTarea({
    id: 'abc',
    titulo: 'Estudiar periféricos',
    descripcion: 'Repasar cámara y GPS',
    foto: crearFoto(),
    ubicacion: crearUbicacion({ latitud: -33.44, longitud: -70.67, precisionMetros: 10 }),
  });

  beforeEach(async () => {
    restaurarConsola = silenciarConsola();
    reiniciarPlugins();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    servicio = TestBed.inject(AlmacenamientoService);
    auth = TestBed.inject(AuthService);

    await auth.registrar('diego@mistareas.cl', CONTRASENA, 'Diego');
  });

  afterEach(() => {
    restaurarConsola();
  });

  it('guarda bajo una clave propia del usuario, no bajo una global', async () => {
    await servicio.guardar([TAREA]);

    const claves = [...bodega.keys()];
    expect(claves.some((clave) => clave.startsWith('tareas:'))).toBe(true);
    expect(claves).not.toContain('tareas');
  });

  it('lo que queda en el dispositivo es un paquete cifrado, no JSON legible', async () => {
    await servicio.guardar([TAREA]);

    const crudo = await servicio.leerCrudo();

    expect(crudo).toBeTruthy();
    expect(crudo).toContain('AES-GCM-256');
    expect(crudo).not.toContain('Estudiar periféricos');
    expect(crudo).not.toContain('Repasar cámara');
    expect(crudo).not.toContain('-33.44');
    expect(crudo).not.toContain('titulo');
  });

  it('recupera las tareas íntegras, con foto y ubicación', async () => {
    await servicio.guardar([TAREA]);

    const tareas = await servicio.cargar();

    expect(tareas).toHaveLength(1);
    expect(tareas[0].titulo).toBe('Estudiar periféricos');
    expect(tareas[0].foto?.src).toBe(TAREA.foto?.src);
    expect(tareas[0].ubicacion?.latitud).toBe(-33.44);
  });

  it('devuelve una lista vacía la primera vez que se abre la aplicación', async () => {
    expect(await servicio.cargar()).toEqual([]);
  });

  it('no guarda nada si no hay sesión abierta', async () => {
    auth.cerrarSesion();
    dobles.prefGuardar.mockClear();

    await servicio.guardar([TAREA]);

    expect(dobles.prefGuardar).not.toHaveBeenCalled();
  });

  it('no devuelve tareas si no hay sesión abierta', async () => {
    await servicio.guardar([TAREA]);
    auth.cerrarSesion();

    expect(await servicio.cargar()).toEqual([]);
  });

  it('un segundo usuario no puede leer las tareas del primero', async () => {
    await servicio.guardar([TAREA]);
    auth.cerrarSesion();

    await auth.registrar('claudio@mistareas.cl', CONTRASENA, 'Claudio');

    expect(await servicio.cargar()).toEqual([]);
  });

  it('no se cae si el contenido guardado está corrupto', async () => {
    await servicio.guardar([TAREA]);
    const claveReal = [...bodega.keys()].find((k) => k.startsWith('tareas:'))!;
    bodega.set(claveReal, '{esto no es json');

    expect(await servicio.cargar()).toEqual([]);
  });

  it('descarta un paquete cifrado que fue alterado', async () => {
    await servicio.guardar([TAREA]);
    const claveReal = [...bodega.keys()].find((k) => k.startsWith('tareas:'))!;
    const paquete = JSON.parse(bodega.get(claveReal)!);
    paquete.datos = paquete.datos.slice(0, -4) + 'AAAA';
    bodega.set(claveReal, JSON.stringify(paquete));

    // No devuelve datos corruptos: AES-GCM detecta la manipulación.
    expect(await servicio.cargar()).toEqual([]);
  });

  it('descarta contenido guardado sin cifrar', async () => {
    const sesion = auth.sesionActual()!;
    bodega.set(`tareas:${sesion.id}`, JSON.stringify([TAREA]));

    expect(await servicio.cargar()).toEqual([]);
  });

  it('descarta registros sin título en lugar de mostrar tareas vacías', async () => {
    await servicio.guardar([crearTarea({ titulo: '' }), TAREA]);

    const tareas = await servicio.cargar();

    expect(tareas).toHaveLength(1);
    expect(tareas[0].titulo).toBe(TAREA.titulo);
  });

  it('migra a cifrado las tareas sin cifrar de la Unidad 2', async () => {
    bodega.set(
      'tareas',
      JSON.stringify([
        { id: 1, titulo: 'Tarea antigua', descripcion: 'de la unidad 2', completada: true },
      ]),
    );

    const tareas = await servicio.cargar();

    expect(tareas).toHaveLength(1);
    expect(tareas[0].titulo).toBe('Tarea antigua');
    expect(tareas[0].completada).toBe(true);
    // Los campos nuevos quedan con valores neutros.
    expect(tareas[0].estadoSync).toBe('local');
    expect(tareas[0].idRemoto).toBeNull();
    // Y la bodega antigua, sin cifrar, desaparece del dispositivo.
    expect(bodega.has('tareas')).toBe(false);
  });

  it('borra la bodega del usuario al limpiar', async () => {
    await servicio.guardar([TAREA]);

    await servicio.limpiar();

    expect(await servicio.leerCrudo()).toBeNull();
  });
});
