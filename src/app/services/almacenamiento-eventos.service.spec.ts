import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { AlmacenamientoEventosService } from './almacenamiento-eventos.service';
import { AuthService } from '../core/auth.service';
import { crearEvento, crearLugar, crearRecordatorio, crearUbicacion } from '../testing/fabricas';
import { bodega, reiniciarPlugins } from '../testing/plugins';
import { silenciarConsola } from '../testing/consola';

vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

const CONTRASENA = 'Cordillera2026';

/**
 * Pruebas del repositorio de eventos.
 *
 * Son de integración a propósito, igual que las del almacenamiento de tareas:
 * se usan el `AuthService` y el `CifradoService` reales sobre el almacén en
 * memoria. Probar el cifrado con un doble no demostraría lo único que de
 * verdad importa, que es que en el dispositivo no quede texto legible.
 *
 * El otro bloque grande es `normalizar()`. Lo guardado en un teléfono puede
 * venir de una versión anterior de la aplicación, de una escritura
 * interrumpida o de alguien que tocó el archivo, así que cada caso raro tiene
 * aquí su prueba: es lo que permite que la aplicación abra sin perder los
 * datos buenos por culpa de uno malo.
 */
describe('AlmacenamientoEventosService (repositorio cifrado)', () => {
  let restaurarConsola: () => void;
  let servicio: AlmacenamientoEventosService;
  let auth: AuthService;

  beforeEach(async () => {
    restaurarConsola = silenciarConsola();
    reiniciarPlugins();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    servicio = TestBed.inject(AlmacenamientoEventosService);
    auth = TestBed.inject(AuthService);

    await auth.registrar('diego@miseventos.cl', CONTRASENA, 'Diego');
  });

  afterEach(() => {
    restaurarConsola();
  });

  describe('persistencia', () => {
    it('guarda bajo una clave propia del usuario', async () => {
      await servicio.guardar([crearEvento()]);

      const claves = [...bodega.keys()];
      expect(claves.some((clave) => clave.startsWith('eventos:'))).toBe(true);
      expect(claves).not.toContain('eventos');
    });

    it('lo que queda en el dispositivo es un paquete cifrado', async () => {
      await servicio.guardar([
        crearEvento({
          titulo: 'Defensa de título',
          descripcion: 'Llevar el informe impreso',
          lugar: crearLugar({
            coordenadas: crearUbicacion({ latitud: -33.447487, longitud: -70.673676 }),
          }),
        }),
      ]);

      const crudo = await servicio.leerCrudo();

      expect(crudo).toContain('AES-GCM-256');
      expect(crudo).not.toContain('Defensa de título');
      expect(crudo).not.toContain('informe impreso');
      expect(crudo).not.toContain('-33.447487');
      expect(crudo).not.toContain('titulo');
    });

    it('recupera el evento íntegro, con lugar, foto y recordatorios', async () => {
      const evento = crearEvento({
        titulo: 'Defensa de título',
        lugar: crearLugar(),
        foto: { src: 'data:image/jpeg;base64,/9j/prueba', formato: 'jpeg', capturadaEn: new Date().toISOString() },
        recordatorios: [crearRecordatorio()],
        etiquetas: ['titulación', 'ipss'],
        asistentes: ['claudio@ipss.cl'],
      });

      await servicio.guardar([evento]);
      const [recuperado] = await servicio.cargar();

      expect(recuperado).toEqual(evento);
    });

    it('sin sesión abierta no escribe nada', async () => {
      await auth.cerrarSesion();

      // Perder el dato es preferible a dejarlo en claro en el dispositivo.
      expect(await servicio.guardar([crearEvento()])).toBe(false);
    });

    it('sin sesión abierta lee la lista vacía', async () => {
      await servicio.guardar([crearEvento()]);
      await auth.cerrarSesion();

      expect(await servicio.cargar()).toEqual([]);
    });

    it('otro usuario no ve los eventos del primero', async () => {
      await servicio.guardar([crearEvento({ titulo: 'Privado' })]);
      await auth.cerrarSesion();
      await auth.registrar('claudio@miseventos.cl', CONTRASENA, 'Claudio');

      expect(await servicio.cargar()).toEqual([]);
    });

    it('limpiar borra la bodega del usuario', async () => {
      await servicio.guardar([crearEvento()]);

      await servicio.limpiar();

      expect(await servicio.cargar()).toEqual([]);
    });

    it('un contenido alterado no se devuelve a medias', async () => {
      await servicio.guardar([crearEvento({ titulo: 'Original' })]);
      const clave = [...bodega.keys()].find((item) => item.startsWith('eventos:'))!;
      bodega.set(clave, JSON.stringify({ algoritmo: 'AES-GCM-256', iv: 'AAAA', datos: 'BBBB' }));

      // AES-GCM que no valida significa clave equivocada o contenido tocado:
      // en ninguno de los dos casos conviene seguir con esos bytes.
      expect(await servicio.cargar()).toEqual([]);
    });

    it('descarta un contenido guardado sin cifrar', async () => {
      const clave = `eventos:${auth.sesionActual()!.id}`;
      bodega.set(clave, JSON.stringify([crearEvento()]));

      expect(await servicio.cargar()).toEqual([]);
    });
  });

  describe('normalización de lo guardado', () => {
    it('descarta un registro que no es un objeto', () => {
      expect(servicio.normalizar(null)).toBeNull();
      expect(servicio.normalizar('evento')).toBeNull();
      expect(servicio.normalizar(42)).toBeNull();
    });

    it('descarta un evento sin título', () => {
      expect(servicio.normalizar({ titulo: '   ', inicio: '2026-03-15T19:00:00Z' })).toBeNull();
    });

    it('descarta un evento sin instante de inicio válido', () => {
      expect(servicio.normalizar({ titulo: 'Sin fecha' })).toBeNull();
      expect(servicio.normalizar({ titulo: 'Rara', inicio: 'el martes' })).toBeNull();
    });

    it('corrige un fin anterior al inicio', () => {
      // Una duración negativa hace que Google Calendar rechace el evento
      // entero al exportarlo, y el usuario no entendería por qué.
      const normalizado = servicio.normalizar({
        titulo: 'Al revés',
        inicio: '2026-03-15T19:00:00Z',
        fin: '2026-03-15T18:00:00Z',
      });

      expect(normalizado?.fin).toBe('2026-03-15T20:00:00.000Z');
    });

    it('inventa un fin cuando falta', () => {
      const normalizado = servicio.normalizar({
        titulo: 'Sin fin',
        inicio: '2026-03-15T19:00:00Z',
      });

      expect(normalizado?.fin).toBe('2026-03-15T20:00:00.000Z');
    });

    it('repone un identificador ausente', () => {
      const normalizado = servicio.normalizar({
        titulo: 'Sin id',
        inicio: '2026-03-15T19:00:00Z',
      });

      expect(normalizado?.id).toBeTruthy();
    });

    it('repone un estado desconocido con programado', () => {
      const normalizado = servicio.normalizar({
        titulo: 'Estado raro',
        inicio: '2026-03-15T19:00:00Z',
        estado: 'en-el-limbo',
      });

      expect(normalizado?.estado).toBe('programado');
    });

    it('repone un origen desconocido con local', () => {
      const normalizado = servicio.normalizar({
        titulo: 'Origen raro',
        inicio: '2026-03-15T19:00:00Z',
        origen: 'apple',
      });

      expect(normalizado?.origen).toBe('local');
    });

    it('repone un estado de sincronización desconocido', () => {
      const normalizado = servicio.normalizar({
        titulo: 'Sync raro',
        inicio: '2026-03-15T19:00:00Z',
        estadoSync: 'a-medias',
      });

      expect(normalizado?.estadoSync).toBe('local');
    });

    it('filtra los elementos no textuales de las listas', () => {
      // Basta un `null` en `asistentes` para que la exportación falle con un
      // error que no dice nada.
      const normalizado = servicio.normalizar({
        titulo: 'Con invitados',
        inicio: '2026-03-15T19:00:00Z',
        asistentes: ['claudio@ipss.cl', null, 42, '  ', { correo: 'x' }],
        etiquetas: ['taller', ''],
      });

      expect(normalizado?.asistentes).toEqual(['claudio@ipss.cl']);
      expect(normalizado?.etiquetas).toEqual(['taller']);
    });

    it('descarta coordenadas fuera de rango', () => {
      const normalizado = servicio.normalizar({
        titulo: 'Con lugar',
        inicio: '2026-03-15T19:00:00Z',
        lugar: { nombre: 'Sala 204', coordenadas: { latitud: 120, longitud: -70 } },
      });

      expect(normalizado?.lugar?.nombre).toBe('Sala 204');
      expect(normalizado?.lugar?.coordenadas).toBeNull();
    });

    it('descarta una longitud fuera de rango', () => {
      const normalizado = servicio.normalizar({
        titulo: 'Con lugar',
        inicio: '2026-03-15T19:00:00Z',
        lugar: { nombre: 'Sala', coordenadas: { latitud: -33, longitud: 500 } },
      });

      expect(normalizado?.lugar?.coordenadas).toBeNull();
    });

    it('conserva unas coordenadas válidas', () => {
      const normalizado = servicio.normalizar({
        titulo: 'Con lugar',
        inicio: '2026-03-15T19:00:00Z',
        lugar: {
          nombre: 'Sala 204',
          coordenadas: { latitud: -33.447487, longitud: -70.673676, precisionMetros: 12 },
        },
      });

      expect(normalizado?.lugar?.coordenadas).toMatchObject({
        latitud: -33.447487,
        longitud: -70.673676,
        precisionMetros: 12,
      });
    });

    it('descarta un lugar completamente vacío', () => {
      const normalizado = servicio.normalizar({
        titulo: 'Sin lugar útil',
        inicio: '2026-03-15T19:00:00Z',
        lugar: { nombre: '', direccion: '  ' },
      });

      expect(normalizado?.lugar).toBeNull();
    });

    it('descarta una foto sin contenido', () => {
      const normalizado = servicio.normalizar({
        titulo: 'Sin foto real',
        inicio: '2026-03-15T19:00:00Z',
        foto: { formato: 'jpeg' },
      });

      expect(normalizado?.foto).toBeNull();
    });

    it('descarta recordatorios mal formados y conserva los buenos', () => {
      const normalizado = servicio.normalizar({
        titulo: 'Con recordatorios',
        inicio: '2026-03-15T19:00:00Z',
        recordatorios: [
          { id: 'r1', minutosAntes: 60, programadoPara: '2026-03-15T18:00:00Z', idNotificacion: 7 },
          { minutosAntes: -5, programadoPara: '2026-03-15T18:00:00Z' },
          { minutosAntes: 30 },
          null,
        ],
      });

      expect(normalizado?.recordatorios).toHaveLength(1);
      expect(normalizado?.recordatorios[0]).toMatchObject({ minutosAntes: 60, idNotificacion: 7 });
    });

    it('la versión nunca baja de 1', () => {
      expect(
        servicio.normalizar({ titulo: 'A', inicio: '2026-03-15T19:00:00Z', version: 0 })?.version,
      ).toBe(1);
      expect(
        servicio.normalizar({ titulo: 'A', inicio: '2026-03-15T19:00:00Z', version: 'muchas' })
          ?.version,
      ).toBe(1);
      expect(
        servicio.normalizar({ titulo: 'A', inicio: '2026-03-15T19:00:00Z', version: 7 })?.version,
      ).toBe(7);
    });

    it('al cargar descarta los registros irrecuperables sin perder los buenos', async () => {
      // Es lo que evita que un solo registro corrupto deje al usuario con la
      // agenda vacía.
      const bueno = crearEvento({ titulo: 'Bueno' });
      await servicio.guardar([bueno, { titulo: '' } as never, null as never]);

      const cargados = await servicio.cargar();

      expect(cargados).toHaveLength(1);
      expect(cargados[0].titulo).toBe('Bueno');
    });
  });
});
