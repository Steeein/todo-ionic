import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { AlmacenamientoService } from './almacenamiento.service';
import { ApiService } from './api.service';
import { CamaraService } from './camara.service';
import {
  ResultadoImportacion,
  ResultadoSincronizacion,
  SincronizacionService,
} from './sincronizacion.service';
import { TareaService } from './tarea.service';
import { AuthService } from '../core/auth.service';
import { DatosTarea, Tarea } from '../models/tarea.model';
import { crearTarea } from '../testing/fabricas';
import { silenciarConsola } from '../testing/consola';

/**
 * Pruebas del CRUD de tareas y de su integración con la sincronización.
 *
 * Las dependencias se sustituyen por dobles para aislar la lógica del
 * servicio: alta, edición, borrado, estado de completada, publicación por el
 * observable, guardado tras cada cambio y, nuevo en la Unidad 3, el marcado
 * como pendiente de envío y el aislamiento entre usuarios.
 */
const almacen = {
  cargar: vi.fn<() => Promise<Tarea[]>>(),
  guardar: vi.fn<(tareas: Tarea[]) => Promise<void>>(),
  limpiar: vi.fn(),
  leerCrudo: vi.fn(),
};

const camara = { eliminar: vi.fn() };

const api = { eliminarRemota: vi.fn() };

const sincronizacion = {
  pendientes: vi.fn((tareas: Tarea[]) =>
    tareas.filter((t) => t.estadoSync === 'pendiente' || t.estadoSync === 'local'),
  ),
  sincronizar: vi.fn<(tareas: Tarea[]) => Promise<ResultadoSincronizacion>>(),
  importar: vi.fn<(tareas: Tarea[], limite?: number) => Promise<ResultadoImportacion>>(),
};

const auth = {
  sesionActual: vi.fn(() => ({
    id: 'u-1',
    correo: 'diego@mistareas.cl',
    nombre: 'Diego',
    iniciadaEn: '2026-12-10T10:00:00.000Z',
    expiraEn: '2099-12-10T10:00:00.000Z',
  })),
};

function datos(titulo = 'Nueva tarea'): DatosTarea {
  return { titulo, descripcion: '  con espacios  ', foto: null, ubicacion: null };
}

describe('TareaService (CRUD + persistencia + sincronización)', () => {
  let restaurarConsola: () => void;
  let servicio: TareaService;

  beforeEach(() => {
    restaurarConsola = silenciarConsola();
    vi.clearAllMocks();
    almacen.cargar.mockResolvedValue([]);
    almacen.guardar.mockResolvedValue(undefined);
    camara.eliminar.mockResolvedValue(undefined);
    api.eliminarRemota.mockResolvedValue({ ok: true });
    auth.sesionActual.mockReturnValue({
      id: 'u-1',
      correo: 'diego@mistareas.cl',
      nombre: 'Diego',
      iniciadaEn: '2026-12-10T10:00:00.000Z',
      expiraEn: '2099-12-10T10:00:00.000Z',
    });

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AlmacenamientoService, useValue: almacen },
        { provide: CamaraService, useValue: camara },
        { provide: ApiService, useValue: api },
        { provide: SincronizacionService, useValue: sincronizacion },
        { provide: AuthService, useValue: auth },
      ],
    });
    servicio = TestBed.inject(TareaService);
  });

  afterEach(() => {
    restaurarConsola();
  });

  describe('carga inicial', () => {
    it('carga las tareas guardadas al inicializar', async () => {
      almacen.cargar.mockResolvedValue([crearTarea({ titulo: 'Guardada' })]);

      await servicio.inicializar();

      expect(servicio.listar()).toHaveLength(1);
    });

    it('no vuelve a leer el almacenamiento para el mismo usuario', async () => {
      await servicio.inicializar();
      await servicio.inicializar();

      expect(almacen.cargar).toHaveBeenCalledTimes(1);
    });

    it('vuelve a leer cuando cambia el usuario de la sesión', async () => {
      await servicio.inicializar();

      auth.sesionActual.mockReturnValue({
        id: 'u-2',
        correo: 'claudio@mistareas.cl',
        nombre: 'Claudio',
        iniciadaEn: '2026-12-10T10:00:00.000Z',
        expiraEn: '2099-12-10T10:00:00.000Z',
      });
      await servicio.inicializar();

      expect(almacen.cargar).toHaveBeenCalledTimes(2);
    });

    it('deja la lista vacía si no hay sesión', async () => {
      auth.sesionActual.mockReturnValue(null as never);

      await servicio.inicializar();

      expect(servicio.listar()).toEqual([]);
      expect(almacen.cargar).not.toHaveBeenCalled();
    });

    it('olvida las tareas en memoria al cerrar sesión', async () => {
      almacen.cargar.mockResolvedValue([crearTarea()]);
      await servicio.inicializar();

      servicio.olvidar();

      expect(servicio.listar()).toEqual([]);
    });
  });

  describe('operaciones sobre la lista', () => {
    it('agrega una tarea, recorta los textos y la guarda en el dispositivo', async () => {
      const tarea = await servicio.agregar(datos('  Comprar pan  '));

      expect(tarea.titulo).toBe('Comprar pan');
      expect(tarea.descripcion).toBe('con espacios');
      expect(tarea.completada).toBe(false);
      expect(almacen.guardar).toHaveBeenCalledTimes(1);
    });

    it('marca la tarea nueva como pendiente de enviar al servicio remoto', async () => {
      const tarea = await servicio.agregar(datos());

      expect(tarea.estadoSync).toBe('pendiente');
      expect(tarea.idRemoto).toBeNull();
      expect(tarea.sincronizadaEn).toBeNull();
    });

    it('publica la lista actualizada en el observable', async () => {
      const emisiones: Tarea[][] = [];
      servicio.tareas$.subscribe((tareas) => emisiones.push(tareas));

      await servicio.agregar(datos());

      expect(emisiones.at(-1)).toHaveLength(1);
    });

    it('asigna identificadores únicos', async () => {
      const a = await servicio.agregar(datos('A'));
      const b = await servicio.agregar(datos('B'));

      expect(a.id).not.toBe(b.id);
    });

    it('actualiza una tarea existente conservando su id', async () => {
      const tarea = await servicio.agregar(datos('Original'));

      await servicio.actualizar(tarea.id, { ...datos('Editada'), descripcion: 'nueva' });

      expect(servicio.buscar(tarea.id)?.titulo).toBe('Editada');
      expect(servicio.listar()).toHaveLength(1);
    });

    it('devuelve a pendiente una tarea ya sincronizada que se edita', async () => {
      almacen.cargar.mockResolvedValue([
        crearTarea({ id: 'x', estadoSync: 'sincronizada', idRemoto: '5' }),
      ]);
      await servicio.inicializar();

      await servicio.actualizar('x', datos('Cambiada'));

      expect(servicio.buscar('x')?.estadoSync).toBe('pendiente');
      expect(servicio.buscar('x')?.idRemoto).toBe('5');
    });

    it('borra del dispositivo la foto reemplazada al editar', async () => {
      const foto = { src: 'file://a.jpeg', uri: '/a.jpeg', formato: 'jpeg', capturadaEn: 'x' };
      const tarea = await servicio.agregar({ ...datos(), foto });

      await servicio.actualizar(tarea.id, { ...datos(), foto: null });

      expect(camara.eliminar).toHaveBeenCalledWith(foto);
    });

    it('alterna el estado de completada y lo deja pendiente de enviar', async () => {
      const tarea = await servicio.agregar(datos());

      await servicio.alternarCompletada(tarea.id);
      expect(servicio.buscar(tarea.id)?.completada).toBe(true);
      expect(servicio.buscar(tarea.id)?.estadoSync).toBe('pendiente');

      await servicio.alternarCompletada(tarea.id);
      expect(servicio.buscar(tarea.id)?.completada).toBe(false);
    });

    it('elimina la tarea junto con su foto', async () => {
      const foto = { src: 'file://a.jpeg', uri: '/a.jpeg', formato: 'jpeg', capturadaEn: 'x' };
      const tarea = await servicio.agregar({ ...datos(), foto });

      await servicio.eliminar(tarea.id);

      expect(servicio.listar()).toHaveLength(0);
      expect(camara.eliminar).toHaveBeenCalledWith(foto);
    });

    it('avisa al servicio remoto al eliminar una tarea ya sincronizada', async () => {
      almacen.cargar.mockResolvedValue([crearTarea({ id: 'x', idRemoto: '9' })]);
      await servicio.inicializar();

      await servicio.eliminar('x');

      expect(api.eliminarRemota).toHaveBeenCalledWith('9');
    });

    it('elimina igualmente aunque el borrado remoto falle', async () => {
      api.eliminarRemota.mockRejectedValue(new Error('sin red'));
      almacen.cargar.mockResolvedValue([crearTarea({ id: 'x', idRemoto: '9' })]);
      await servicio.inicializar();

      await servicio.eliminar('x');

      expect(servicio.listar()).toEqual([]);
    });

    it('ignora operaciones sobre identificadores inexistentes', async () => {
      await servicio.actualizar('no-existe', datos());
      await servicio.eliminar('no-existe');

      expect(servicio.listar()).toEqual([]);
    });

    it('guarda en el almacenamiento después de cada cambio', async () => {
      const tarea = await servicio.agregar(datos());
      await servicio.alternarCompletada(tarea.id);
      await servicio.eliminar(tarea.id);

      expect(almacen.guardar).toHaveBeenCalledTimes(3);
    });
  });

  describe('integración con el servicio remoto', () => {
    it('resume cuántas tareas están pendientes y cuántas sincronizadas', async () => {
      almacen.cargar.mockResolvedValue([
        crearTarea({ estadoSync: 'pendiente' }),
        crearTarea({ estadoSync: 'sincronizada' }),
        crearTarea({ estadoSync: 'sincronizada' }),
      ]);
      await servicio.inicializar();

      expect(servicio.resumenSincronizacion()).toEqual({
        total: 3,
        pendientes: 1,
        sincronizadas: 2,
      });
    });

    it('persiste la lista que devuelve la sincronización', async () => {
      const sincronizadas = [crearTarea({ estadoSync: 'sincronizada', idRemoto: '1' })];
      sincronizacion.sincronizar.mockResolvedValue({
        ok: true,
        mensaje: 'listo',
        enviadas: 1,
        fallidas: 0,
        tareas: sincronizadas,
      });

      const resultado = await servicio.sincronizar();

      expect(resultado.enviadas).toBe(1);
      expect(servicio.listar()[0].estadoSync).toBe('sincronizada');
      expect(almacen.guardar).toHaveBeenCalledWith(sincronizadas);
    });

    it('persiste las tareas importadas desde la API', async () => {
      const importadas = [crearTarea({ estadoSync: 'importada', idRemoto: '7' })];
      sincronizacion.importar.mockResolvedValue({
        ok: true,
        mensaje: 'listo',
        importadas: 1,
        omitidas: 0,
        tareas: importadas,
      });

      await servicio.importarDesdeApi();

      expect(servicio.listar()).toHaveLength(1);
      expect(almacen.guardar).toHaveBeenCalledWith(importadas);
    });

    it('no vuelve a guardar si la importación no trajo nada nuevo', async () => {
      sincronizacion.importar.mockResolvedValue({
        ok: true,
        mensaje: 'nada nuevo',
        importadas: 0,
        omitidas: 3,
        tareas: [],
      });

      await servicio.importarDesdeApi();

      expect(almacen.guardar).not.toHaveBeenCalled();
    });
  });
});
