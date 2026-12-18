import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { take } from 'rxjs/operators';
import { vi } from 'vitest';

import { CambioEnVivo, TiempoRealService } from './tiempo-real.service';
import { crearEvento } from '../testing/fabricas';
import { silenciarConsola } from '../testing/consola';

vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

/**
 * Pruebas de la sincronización en vivo entre sesiones.
 *
 * El valor de estas pruebas está en `aplicar()` y `ganaElRecibido()`, que son
 * funciones puras: toda la resolución de conflictos se puede comprobar con
 * listas literales, sin abrir canales ni segundas ventanas. Es exactamente la
 * razón por la que esa lógica se separó del transporte.
 */
describe('TiempoRealService (sincronización entre sesiones)', () => {
  let restaurarConsola: () => void;
  let servicio: TiempoRealService;

  function cambio(parcial: Partial<CambioEnVivo> = {}): CambioEnVivo {
    return {
      tipo: 'edicion',
      eventoId: 'evento-x',
      evento: null,
      version: 1,
      emitidoEn: new Date().toISOString(),
      origen: 'otra-sesion',
      ...parcial,
    };
  }

  beforeEach(() => {
    restaurarConsola = silenciarConsola();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    servicio = TestBed.inject(TiempoRealService);
  });

  afterEach(() => {
    servicio.desconectar();
    restaurarConsola();
  });

  describe('canal', () => {
    it('empieza desconectado', () => {
      expect(servicio.estado()).toBe('desconectado');
    });

    it('conectar abre el canal del usuario', () => {
      expect(servicio.conectar('usuario-1')).toBe('conectado');
      expect(servicio.estado()).toBe('conectado');
    });

    it('conectar dos veces no abre un segundo canal', () => {
      servicio.conectar('usuario-1');
      expect(servicio.conectar('usuario-1')).toBe('conectado');
      expect(servicio.estado()).toBe('conectado');
    });

    it('desconectar vuelve al estado inicial', () => {
      servicio.conectar('usuario-1');
      servicio.desconectar();
      expect(servicio.estado()).toBe('desconectado');
    });

    it('cada sesión tiene un identificador distinto', () => {
      const otro = TestBed.runInInjectionContext(() => new TiempoRealService());
      expect(servicio.idSesion).not.toBe(otro.idSesion);
    });

    it('publicar sin canal abierto no revienta', () => {
      expect(() => servicio.publicar('alta', crearEvento())).not.toThrow();
      expect(servicio.estadisticas().emitidos).toBe(0);
    });

    it('publicar con el canal abierto cuenta el mensaje', () => {
      servicio.conectar('usuario-1');
      servicio.publicar('alta', crearEvento());
      expect(servicio.estadisticas().emitidos).toBe(1);
    });
  });

  describe('recepción', () => {
    it('entrega a los suscriptores un cambio ajeno', async () => {
      const esperado = firstValueFrom(servicio.cambios$.pipe(take(1)));
      servicio.simularRecepcion(cambio({ eventoId: 'evento-7' }));

      expect((await esperado).eventoId).toBe('evento-7');
      expect(servicio.estadisticas().recibidos).toBe(1);
    });

    it('ignora el eco del propio mensaje', () => {
      const visto = vi.fn();
      servicio.cambios$.subscribe(visto);

      servicio.simularRecepcion(cambio({ origen: servicio.idSesion }));

      expect(visto).not.toHaveBeenCalled();
      expect(servicio.estadisticas().recibidos).toBe(0);
    });

    it('descarta un mensaje con tipo desconocido', () => {
      const visto = vi.fn();
      servicio.cambios$.subscribe(visto);

      servicio.simularRecepcion({ tipo: 'inventado', eventoId: 'x', origen: 'o' } as never);

      expect(visto).not.toHaveBeenCalled();
    });

    it('descarta un mensaje sin identificador de evento', () => {
      const visto = vi.fn();
      servicio.cambios$.subscribe(visto);

      servicio.simularRecepcion({ tipo: 'alta', eventoId: '', origen: 'o' } as never);

      expect(visto).not.toHaveBeenCalled();
    });

    it('descarta cualquier cosa que no sea un objeto', () => {
      const visto = vi.fn();
      servicio.cambios$.subscribe(visto);

      servicio.simularRecepcion('hola' as never);
      servicio.simularRecepcion(null as never);

      expect(visto).not.toHaveBeenCalled();
    });

    it('repone una versión no numérica con 1', async () => {
      const esperado = firstValueFrom(servicio.cambios$.pipe(take(1)));
      servicio.simularRecepcion({
        tipo: 'alta',
        eventoId: 'evento-1',
        origen: 'otra',
        version: 'muchas',
      } as never);

      expect((await esperado).version).toBe(1);
    });
  });

  describe('aplicar un cambio sobre la lista', () => {
    it('añade un evento que no estaba', () => {
      const nuevo = crearEvento({ id: 'nuevo' });

      const resultado = servicio.aplicar([], cambio({ tipo: 'alta', eventoId: 'nuevo', evento: nuevo }));

      expect(resultado).toHaveLength(1);
      expect(resultado[0].id).toBe('nuevo');
    });

    it('reemplaza un evento cuando llega con versión más alta', () => {
      const local = crearEvento({ id: 'e1', titulo: 'Antiguo', version: 2 });
      const recibido = { ...local, titulo: 'Nuevo', version: 3 };

      const [resultado] = servicio.aplicar(
        [local],
        cambio({ eventoId: 'e1', evento: recibido, version: 3 }),
      );

      expect(resultado.titulo).toBe('Nuevo');
    });

    it('ignora un evento que llega con versión más baja', () => {
      const local = crearEvento({ id: 'e1', titulo: 'Local', version: 5 });
      const recibido = { ...local, titulo: 'Viejo', version: 2 };

      const [resultado] = servicio.aplicar(
        [local],
        cambio({ eventoId: 'e1', evento: recibido, version: 2 }),
      );

      expect(resultado.titulo).toBe('Local');
    });

    it('elimina el evento cuando la baja no es más vieja', () => {
      const local = crearEvento({ id: 'e1', version: 3 });

      const resultado = servicio.aplicar(
        [local],
        cambio({ tipo: 'baja', eventoId: 'e1', version: 3 }),
      );

      expect(resultado).toHaveLength(0);
    });

    it('no elimina el evento si la baja llega con versión vieja', () => {
      // El caso que más duele: otra sesión borró el evento antes de que
      // llegara la edición hecha aquí. Perder la edición sería perder trabajo
      // del usuario sin que nadie lo pidiera.
      const local = crearEvento({ id: 'e1', version: 9 });

      const resultado = servicio.aplicar(
        [local],
        cambio({ tipo: 'baja', eventoId: 'e1', version: 4 }),
      );

      expect(resultado).toHaveLength(1);
    });

    it('una baja de un evento que no está no cambia nada', () => {
      const lista = [crearEvento({ id: 'otro' })];

      expect(servicio.aplicar(lista, cambio({ tipo: 'baja', eventoId: 'e1' }))).toBe(lista);
    });

    it('un cambio sin contenido no toca la lista', () => {
      const lista = [crearEvento({ id: 'e1' })];

      expect(servicio.aplicar(lista, cambio({ eventoId: 'e1', evento: null }))).toBe(lista);
    });

    it('el eco propio no reescribe nada', () => {
      const lista = [crearEvento({ id: 'e1', titulo: 'Local' })];
      const recibido = { ...lista[0], titulo: 'Eco', version: 99 };

      const resultado = servicio.aplicar(
        lista,
        cambio({ eventoId: 'e1', evento: recibido, version: 99, origen: servicio.idSesion }),
      );

      expect(resultado).toBe(lista);
    });

    it('no muta la lista que recibe', () => {
      const lista = [crearEvento({ id: 'e1', version: 1 })];
      const copia = [...lista];

      servicio.aplicar(lista, cambio({ tipo: 'alta', eventoId: 'e2', evento: crearEvento({ id: 'e2' }) }));

      expect(lista).toEqual(copia);
    });
  });

  describe('desempate', () => {
    it('gana la versión más alta aunque la fecha sea anterior', () => {
      const local = crearEvento({ version: 1, actualizadoEn: '2026-05-01T10:00:00.000Z' });
      const recibido = crearEvento({ version: 2, actualizadoEn: '2026-01-01T10:00:00.000Z' });

      expect(servicio.ganaElRecibido(local, recibido)).toBe(true);
    });

    it('con la misma versión gana la fecha más reciente', () => {
      const local = crearEvento({ version: 4, actualizadoEn: '2026-05-01T10:00:00.000Z' });
      const recibido = crearEvento({ version: 4, actualizadoEn: '2026-05-01T11:00:00.000Z' });

      expect(servicio.ganaElRecibido(local, recibido)).toBe(true);
    });

    it('ante empate completo se conserva lo local', () => {
      const marca = '2026-05-01T10:00:00.000Z';
      const local = crearEvento({ version: 4, actualizadoEn: marca });
      const recibido = crearEvento({ version: 4, actualizadoEn: marca });

      expect(servicio.ganaElRecibido(local, recibido)).toBe(false);
    });

    it('con una fecha ilegible se conserva lo local', () => {
      const local = crearEvento({ version: 4, actualizadoEn: '2026-05-01T10:00:00.000Z' });
      const recibido = crearEvento({ version: 4, actualizadoEn: 'ayer por la tarde' });

      expect(servicio.ganaElRecibido(local, recibido)).toBe(false);
    });
  });
});
