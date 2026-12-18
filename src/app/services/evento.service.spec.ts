import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { ApiService, RespuestaApi } from './api.service';
import { EventoService } from './evento.service';
import { NotificacionesService } from './notificaciones.service';
import { PerfilService } from './perfil.service';
import { AuthService } from '../core/auth.service';
import { DatosEvento } from '../models/evento.model';
import { crearEventoExterno, crearLugar } from '../testing/fabricas';
import { dobles, reiniciarPlugins } from '../testing/plugins';
import { silenciarConsola } from '../testing/consola';

vi.mock('@capacitor/push-notifications', () => import('../testing/plugins').then((m) => m.push()));
vi.mock('@capacitor/local-notifications', () => import('../testing/plugins').then((m) => m.locales()));
vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/network', () => import('../testing/plugins').then((m) => m.red()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

const CONTRASENA = 'Cordillera2026';

/**
 * Pruebas del servicio que coordina la agenda.
 *
 * Es la prueba de integración más amplia de la suite: aquí se usan de verdad
 * el almacenamiento cifrado, las notificaciones, el calendario y el canal en
 * vivo, y sólo se sustituye `ApiService`, porque es lo único que saldría a la
 * red. Esa decisión es deliberada: los errores que importan en un orquestador
 * no están en cada pieza —esas ya tienen sus propias pruebas— sino en cómo se
 * combinan. El evento que se guarda pero se queda sin aviso, el importado que
 * se duplica, el cancelado que sigue avisando.
 */
describe('EventoService (agenda)', () => {
  let restaurarConsola: () => void;
  let servicio: EventoService;
  let auth: AuthService;

  const api = {
    peticion: vi.fn<(...args: unknown[]) => Promise<RespuestaApi<unknown>>>(),
  };

  function datos(parcial: Partial<DatosEvento> = {}): DatosEvento {
    const inicio = new Date(Date.now() + 4 * 3_600_000);
    return {
      titulo: 'Defensa de título',
      descripcion: 'Llevar el informe impreso',
      inicio: inicio.toISOString(),
      fin: new Date(inicio.getTime() + 3_600_000).toISOString(),
      todoElDia: false,
      lugar: null,
      foto: null,
      asistentes: [],
      etiquetas: [],
      minutosRecordatorio: [60],
      ...parcial,
    };
  }

  beforeEach(async () => {
    restaurarConsola = silenciarConsola();
    reiniciarPlugins();
    api.peticion.mockReset();
    api.peticion.mockResolvedValue({
      ok: true,
      codigo: 'ok',
      mensaje: 'ok',
      datos: { items: [] },
      duracionMs: 5,
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: api }],
    });
    servicio = TestBed.inject(EventoService);
    auth = TestBed.inject(AuthService);

    await auth.registrar('diego@miseventos.cl', CONTRASENA, 'Diego');
    await servicio.inicializar();

    // Se anula la franja de silencio del usuario. Por omisión va de 23:00 a
    // 07:00, así que sin esto media suite pasaría o fallaría según la hora a la
    // que se ejecute: un evento creado "dentro de cuatro horas" cae dentro de
    // la franja si son las ocho de la tarde. El comportamiento de la franja ya
    // tiene sus propias pruebas en `notificaciones.service.spec.ts`.
    await TestBed.inject(PerfilService).guardarPreferencias({
      silencioDesde: '00:00',
      silencioHasta: '00:00',
    });
  });

  afterEach(() => {
    servicio.olvidar();
    restaurarConsola();
  });

  describe('alta de eventos', () => {
    it('crea el evento y lo deja pendiente de sincronizar', async () => {
      const evento = await servicio.agregar(datos());

      expect(evento.titulo).toBe('Defensa de título');
      expect(evento.estadoSync).toBe('pendiente');
      expect(evento.version).toBe(1);
      expect(servicio.listar()).toHaveLength(1);
    });

    it('guardar no depende de la red', async () => {
      // El criterio de la Unidad 3: ninguna escritura necesita conexión.
      dobles.redEstado.mockResolvedValue({ connected: false, connectionType: 'none' });

      await servicio.agregar(datos());

      expect(servicio.listar()).toHaveLength(1);
    });

    it('programa los recordatorios pedidos', async () => {
      const evento = await servicio.agregar(datos({ minutosRecordatorio: [120, 30] }));

      expect(evento.recordatorios.map((item) => item.minutosAntes)).toEqual([120, 30]);
      expect(dobles.localProgramar).toHaveBeenCalled();
    });

    it('recorta los espacios del título y la descripción', async () => {
      const evento = await servicio.agregar(
        datos({ titulo: '  Taller  ', descripcion: '  Notas  ' }),
      );

      expect(evento.titulo).toBe('Taller');
      expect(evento.descripcion).toBe('Notas');
    });

    it('descarta correos inválidos y repetidos', async () => {
      const evento = await servicio.agregar(
        datos({ asistentes: ['Claudio@ipss.cl', 'claudio@ipss.cl', 'sin-arroba', ''] }),
      );

      expect(evento.asistentes).toEqual(['claudio@ipss.cl']);
    });

    it('limita las etiquetas a seis y descarta las larguísimas', async () => {
      const evento = await servicio.agregar(
        datos({ etiquetas: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'x'.repeat(40)] }),
      );

      expect(evento.etiquetas).toHaveLength(6);
    });

    it('corrige un rango de fechas invertido', async () => {
      // Google Calendar devuelve 400 ante una duración negativa y el usuario
      // sólo vería "no se pudo exportar".
      const inicio = new Date(Date.now() + 4 * 3_600_000).toISOString();
      const evento = await servicio.agregar(
        datos({ inicio, fin: new Date(Date.now() + 3_600_000).toISOString() }),
      );

      expect(Date.parse(evento.fin)).toBeGreaterThan(Date.parse(evento.inicio));
    });

    it('persiste cifrado y se recupera tras volver a entrar', async () => {
      await servicio.agregar(datos({ titulo: 'Persistente' }));

      servicio.olvidar();
      await servicio.inicializar();

      expect(servicio.listar()[0].titulo).toBe('Persistente');
    });

    it('un evento futuro nace programado', async () => {
      expect((await servicio.agregar(datos())).estado).toBe('programado');
    });

    it('un evento ya terminado nace finalizado', async () => {
      const evento = await servicio.agregar(
        datos({ inicio: '2020-01-01T10:00:00.000Z', fin: '2020-01-01T11:00:00.000Z' }),
      );

      expect(evento.estado).toBe('finalizado');
    });
  });

  describe('modificación', () => {
    it('sube la versión en cada escritura', async () => {
      const evento = await servicio.agregar(datos());

      const actualizado = await servicio.actualizar(evento.id, datos({ titulo: 'Otro título' }));

      expect(actualizado?.version).toBe(2);
      expect(actualizado?.titulo).toBe('Otro título');
    });

    it('vuelve a dejarlo pendiente tras editar', async () => {
      const evento = await servicio.agregar(datos());

      expect((await servicio.actualizar(evento.id, datos({ titulo: 'X' })))?.estadoSync).toBe(
        'pendiente',
      );
    });

    it('avisa al usuario cuando cambia la hora', async () => {
      const notificaciones = TestBed.inject(NotificacionesService);
      const evento = await servicio.agregar(datos());
      notificaciones.limpiarAvisos();

      await servicio.actualizar(
        evento.id,
        datos({
          inicio: new Date(Date.now() + 8 * 3_600_000).toISOString(),
          fin: new Date(Date.now() + 9 * 3_600_000).toISOString(),
        }),
      );

      // Es el caso de "cambios en el estado del evento" que pide el enunciado.
      expect(notificaciones.avisos()[0]).toMatchObject({
        titulo: 'Cambió la hora de un evento',
        eventoId: evento.id,
      });
    });

    it('no avisa del cambio de hora si el usuario desactivó esos avisos', async () => {
      const notificaciones = TestBed.inject(NotificacionesService);
      await TestBed.inject(PerfilService).guardarPreferencias({ cambiosDeEvento: false });
      const evento = await servicio.agregar(datos());
      notificaciones.limpiarAvisos();

      await servicio.actualizar(
        evento.id,
        datos({
          inicio: new Date(Date.now() + 8 * 3_600_000).toISOString(),
          fin: new Date(Date.now() + 9 * 3_600_000).toISOString(),
        }),
      );

      expect(notificaciones.avisos()).toHaveLength(0);
    });

    it('editar sin tocar la hora no genera aviso', async () => {
      const notificaciones = TestBed.inject(NotificacionesService);
      const base = datos();
      const evento = await servicio.agregar(base);
      notificaciones.limpiarAvisos();

      await servicio.actualizar(evento.id, { ...base, titulo: 'Otro título' });

      expect(notificaciones.avisos()).toHaveLength(0);
    });

    it('actualizar un evento inexistente devuelve null', async () => {
      expect(await servicio.actualizar('no-existe', datos())).toBeNull();
    });

    it('alternar asistencia quita los recordatorios', async () => {
      const evento = await servicio.agregar(datos({ minutosRecordatorio: [60] }));

      await servicio.alternarAsistencia(evento.id);

      const despues = servicio.buscar(evento.id)!;
      expect(despues.asistire).toBe(false);
      expect(despues.recordatorios).toEqual([]);
      expect(dobles.localCancelar).toHaveBeenCalled();
    });

    it('volver a asistir reprograma los recordatorios', async () => {
      const evento = await servicio.agregar(datos());
      await servicio.alternarAsistencia(evento.id);

      await servicio.alternarAsistencia(evento.id);

      const despues = servicio.buscar(evento.id)!;
      expect(despues.asistire).toBe(true);
      expect(despues.recordatorios.length).toBeGreaterThan(0);
    });

    it('cambiar las anticipaciones reprograma sin tocar lo demás', async () => {
      const evento = await servicio.agregar(datos({ minutosRecordatorio: [60] }));

      const despues = await servicio.cambiarRecordatorios(evento.id, [180, 15]);

      expect(despues?.recordatorios.map((item) => item.minutosAntes)).toEqual([180, 15]);
      expect(despues?.titulo).toBe(evento.titulo);
    });

    it('anota el detalle del lugar que devolvió la API externa', async () => {
      const evento = await servicio.agregar(datos({ lugar: crearLugar({ detalle: null }) }));

      await servicio.anotarDetalleDeLugar(evento.id, 'Lord Cochrane, Santiago Centro, Santiago');

      expect(servicio.buscar(evento.id)?.lugar?.detalle).toContain('Santiago Centro');
    });

    it('no anota detalle en un evento sin lugar', async () => {
      const evento = await servicio.agregar(datos({ lugar: null }));

      await servicio.anotarDetalleDeLugar(evento.id, 'Algo');

      expect(servicio.buscar(evento.id)?.lugar).toBeNull();
    });
  });

  describe('cancelar y eliminar', () => {
    it('cancelar conserva el evento en la lista', async () => {
      // Al usuario le sirve saber que el evento existía y se cayó.
      const evento = await servicio.agregar(datos());

      await servicio.cancelar(evento.id, 'El profesor no puede');

      expect(servicio.listar()).toHaveLength(1);
      expect(servicio.buscar(evento.id)?.estado).toBe('cancelado');
    });

    it('cancelar quita los recordatorios del sistema', async () => {
      const evento = await servicio.agregar(datos({ minutosRecordatorio: [60] }));

      await servicio.cancelar(evento.id);

      expect(servicio.buscar(evento.id)?.recordatorios).toEqual([]);
      expect(dobles.localCancelar).toHaveBeenCalled();
    });

    it('cancelar avisa al usuario', async () => {
      const notificaciones = TestBed.inject(NotificacionesService);
      const evento = await servicio.agregar(datos());
      notificaciones.limpiarAvisos();

      await servicio.cancelar(evento.id, 'El profesor no puede');

      expect(notificaciones.avisos()[0]).toMatchObject({
        titulo: 'Evento cancelado',
        eventoId: evento.id,
      });
      expect(notificaciones.avisos()[0].cuerpo).toContain('El profesor no puede');
    });

    it('cancelar dos veces no vuelve a avisar', async () => {
      const evento = await servicio.agregar(datos());
      await servicio.cancelar(evento.id);
      const versionTrasCancelar = servicio.buscar(evento.id)!.version;

      await servicio.cancelar(evento.id);

      expect(servicio.buscar(evento.id)?.version).toBe(versionTrasCancelar);
    });

    it('eliminar lo saca de la lista y del dispositivo', async () => {
      const evento = await servicio.agregar(datos());

      await servicio.eliminar(evento.id);
      servicio.olvidar();
      await servicio.inicializar();

      expect(servicio.listar()).toHaveLength(0);
    });

    it('eliminar un evento inexistente no hace nada', async () => {
      await servicio.agregar(datos());

      await servicio.eliminar('no-existe');

      expect(servicio.listar()).toHaveLength(1);
    });
  });

  describe('consultas y filtros', () => {
    beforeEach(async () => {
      await servicio.agregar(
        datos({ titulo: 'Taller de Angular', etiquetas: ['estudio'], minutosRecordatorio: [] }),
      );
      await servicio.agregar(
        datos({
          titulo: 'Cena familiar',
          inicio: '2020-01-01T10:00:00.000Z',
          fin: '2020-01-01T11:00:00.000Z',
          minutosRecordatorio: [],
        }),
      );
    });

    it('filtra los próximos y los pasados', () => {
      expect(servicio.filtrar('proximos').map((e) => e.titulo)).toEqual(['Taller de Angular']);
      expect(servicio.filtrar('pasados').map((e) => e.titulo)).toEqual(['Cena familiar']);
    });

    it('devuelve todos cuando no se filtra', () => {
      expect(servicio.filtrar('todos')).toHaveLength(2);
    });

    it('busca por título, descripción, etiqueta y lugar', () => {
      expect(servicio.filtrar('todos', 'angular')).toHaveLength(1);
      expect(servicio.filtrar('todos', 'informe')).toHaveLength(2);
      expect(servicio.filtrar('todos', 'estudio')).toHaveLength(1);
      expect(servicio.filtrar('todos', 'no existe nada así')).toHaveLength(0);
    });

    it('la búsqueda ignora mayúsculas y espacios sobrantes', () => {
      expect(servicio.filtrar('todos', '  ANGULAR  ')).toHaveLength(1);
    });

    it('los próximos se ordenan de más cercano a más lejano', async () => {
      await servicio.agregar(
        datos({
          titulo: 'Mañana',
          inicio: new Date(Date.now() + 26 * 3_600_000).toISOString(),
          fin: new Date(Date.now() + 27 * 3_600_000).toISOString(),
          minutosRecordatorio: [],
        }),
      );

      const proximos = servicio.filtrar('proximos');

      expect(proximos[0].titulo).toBe('Taller de Angular');
      expect(proximos[1].titulo).toBe('Mañana');
    });

    it('los pasados se ordenan del más reciente al más antiguo', async () => {
      await servicio.agregar(
        datos({
          titulo: 'Muy antiguo',
          inicio: '2019-01-01T10:00:00.000Z',
          fin: '2019-01-01T11:00:00.000Z',
          minutosRecordatorio: [],
        }),
      );

      // De un historial interesa lo último que ocurrió.
      expect(servicio.filtrar('pasados')[0].titulo).toBe('Cena familiar');
    });

    it('resume la agenda para los distintivos', () => {
      const resumen = servicio.resumen();

      expect(resumen.total).toBe(2);
      expect(resumen.proximos).toBe(1);
      expect(resumen.pendientesDeSincronizar).toBe(2);
    });

    it('un evento cancelado no cuenta entre los próximos', async () => {
      const [proximo] = servicio.filtrar('proximos');

      await servicio.cancelar(proximo.id);

      expect(servicio.resumen().proximos).toBe(0);
    });

    it('lista los pendientes de enviar al calendario', () => {
      expect(servicio.pendientes()).toHaveLength(2);
    });
  });

  describe('importación desde calendarios', () => {
    it('importa desde un archivo .ics', async () => {
      const contenido = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:evento-ics-1',
        'DTSTART:20260315T190000Z',
        'DTEND:20260315T200000Z',
        'SUMMARY:Clase de cálculo',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');

      const resultado = await servicio.importarDeCalendario('ics', contenido);

      expect(resultado.ok).toBe(true);
      expect(resultado.importados).toBe(1);
      expect(servicio.listar()[0]).toMatchObject({
        titulo: 'Clase de cálculo',
        origen: 'ics',
        estadoSync: 'importado',
        etiquetas: ['importado'],
      });
    });

    it('no duplica un evento ya importado del mismo proveedor', async () => {
      const contenido = [
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT',
        'UID:evento-ics-1',
        'DTSTART:20260315T190000Z',
        'SUMMARY:Clase de cálculo',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');

      await servicio.importarDeCalendario('ics', contenido);
      const segunda = await servicio.importarDeCalendario('ics', contenido);

      expect(segunda.importados).toBe(0);
      expect(segunda.omitidos).toBe(1);
      expect(servicio.listar()).toHaveLength(1);
    });

    it('un .ics ilegible informa el error y no agrega nada', async () => {
      const resultado = await servicio.importarDeCalendario('ics', 'esto no es un calendario');

      expect(resultado.ok).toBe(false);
      expect(servicio.listar()).toHaveLength(0);
    });

    it('sin conexión no intenta sincronizar con Google', async () => {
      dobles.redEstado.mockResolvedValue({ connected: false, connectionType: 'none' });

      const resultado = await servicio.importarDeCalendario('google');

      expect(resultado.ok).toBe(false);
      expect(resultado.codigo).toBe('sin-conexion');
      expect(api.peticion).not.toHaveBeenCalled();
    });

    it('sin credencial informa que no hay cuenta conectada', async () => {
      const resultado = await servicio.importarDeCalendario('google');

      expect(resultado.ok).toBe(false);
      expect(resultado.codigo).toBe('sin-credencial');
    });

    it('los eventos importados también reciben recordatorios', async () => {
      // Si no, parecería que la importación "no hizo nada".
      const contenido = [
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT',
        'UID:futuro-1',
        `DTSTART:${new Date(Date.now() + 5 * 3_600_000).toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
        'SUMMARY:Evento futuro',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');

      await servicio.importarDeCalendario('ics', contenido);

      expect(servicio.listar()[0].recordatorios.length).toBeGreaterThan(0);
    });

    it('un .ics sin UID no se considera duplicado de nada', async () => {
      const contenido = [
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT',
        'DTSTART:20260315T190000Z',
        'SUMMARY:Sin identificador',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');

      await servicio.importarDeCalendario('ics', contenido);
      await servicio.importarDeCalendario('ics', contenido);

      expect(servicio.listar()).toHaveLength(2);
    });
  });

  describe('exportación hacia calendarios', () => {
    async function conectarGoogle(): Promise<void> {
      const calendario = TestBed.inject(
        (await import('./calendario.service')).CalendarioService,
      );
      await calendario.conectar({
        proveedor: 'google',
        token: 'ya29.token',
        expiraEn: null,
        calendario: 'primary',
        cuenta: 'diego@ipss.cl',
      });
    }

    it('sin conexión avisa y no pierde nada', async () => {
      await servicio.agregar(datos());
      dobles.redEstado.mockResolvedValue({ connected: false, connectionType: 'none' });

      const resultado = await servicio.exportarACalendario('google');

      expect(resultado.ok).toBe(false);
      expect(resultado.codigo).toBe('sin-conexion');
      expect(servicio.pendientes()).toHaveLength(1);
    });

    it('marca como sincronizado lo que el proveedor aceptó', async () => {
      await conectarGoogle();
      await servicio.agregar(datos());
      api.peticion.mockResolvedValue({
        ok: true,
        codigo: 'ok',
        mensaje: 'ok',
        datos: { id: 'id-en-google' },
        duracionMs: 5,
      });

      const resultado = await servicio.exportarACalendario('google');

      expect(resultado.enviados).toBe(1);
      expect(servicio.listar()[0]).toMatchObject({
        estadoSync: 'sincronizado',
        idExterno: 'id-en-google',
        calendarioExterno: 'google',
      });
    });

    it('lo que falla sigue pendiente y se puede reintentar', async () => {
      await conectarGoogle();
      await servicio.agregar(datos());
      api.peticion.mockResolvedValue({
        ok: false,
        codigo: 'error-servidor',
        mensaje: 'fallo',
        datos: null,
        duracionMs: 5,
      });

      const resultado = await servicio.exportarACalendario('google');

      expect(resultado.fallidos).toBe(1);
      expect(resultado.ok).toBe(false);
      // Nunca se marca como enviado "por si acaso".
      expect(servicio.pendientes()).toHaveLength(1);
    });

    it('no reenvía un evento que vino de ese mismo proveedor', async () => {
      await conectarGoogle();
      const contenido = [
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT',
        'UID:x',
        'DTSTART:20260315T190000Z',
        'SUMMARY:Importado',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');
      await servicio.importarDeCalendario('ics', contenido);

      const resultado = await servicio.exportarACalendario('google');

      expect(resultado.enviados).toBe(0);
      expect(resultado.mensaje).toContain('No hay eventos nuevos');
    });

    it('no exporta eventos cancelados', async () => {
      await conectarGoogle();
      const evento = await servicio.agregar(datos());
      await servicio.cancelar(evento.id);

      expect((await servicio.exportarACalendario('google')).enviados).toBe(0);
    });

    it('un .ics se descarga, no se envía', async () => {
      const resultado = await servicio.exportarACalendario('ics');

      expect(resultado.ok).toBe(false);
      expect(resultado.mensaje).toContain('se descarga');
    });

    it('exporta la agenda completa a un archivo .ics', async () => {
      await servicio.agregar(datos({ titulo: 'Para el archivo' }));

      const contenido = servicio.exportarIcs();

      expect(contenido).toContain('BEGIN:VCALENDAR');
      expect(contenido).toContain('SUMMARY:Para el archivo');
    });

    it('exporta un solo evento cuando se pide por identificador', async () => {
      const uno = await servicio.agregar(datos({ titulo: 'Uno' }));
      await servicio.agregar(datos({ titulo: 'Dos' }));

      const contenido = servicio.exportarIcs(uno.id);

      expect(contenido).toContain('SUMMARY:Uno');
      expect(contenido).not.toContain('SUMMARY:Dos');
    });

    it('el archivo completo omite los cancelados', async () => {
      const evento = await servicio.agregar(datos({ titulo: 'Cancelado' }));
      await servicio.cancelar(evento.id);

      expect(servicio.exportarIcs()).not.toContain('SUMMARY:Cancelado');
    });

    it('traduce el proveedor a un nombre legible', () => {
      expect(servicio.nombreProveedor('google')).toBe('Google Calendar');
      expect(servicio.nombreProveedor('ics')).toBe('Archivo .ics');
    });
  });

  describe('sincronización en vivo', () => {
    it('aplica un alta que llega de otra sesión', async () => {
      const tiempoReal = TestBed.inject((await import('./tiempo-real.service')).TiempoRealService);
      const ajeno = crearEventoExterno();

      tiempoReal.simularRecepcion({
        tipo: 'alta',
        eventoId: 'de-otra-sesion',
        evento: {
          ...(await servicio.agregar(datos({ titulo: 'Base' }))),
          id: 'de-otra-sesion',
          titulo: 'Creado en otra pestaña',
          version: 1,
        },
        version: 1,
        emitidoEn: ajeno.inicio,
        origen: 'otra-sesion',
      });

      expect(servicio.buscar('de-otra-sesion')?.titulo).toBe('Creado en otra pestaña');
    });

    it('aplica una baja que llega de otra sesión', async () => {
      const tiempoReal = TestBed.inject((await import('./tiempo-real.service')).TiempoRealService);
      const evento = await servicio.agregar(datos());

      tiempoReal.simularRecepcion({
        tipo: 'baja',
        eventoId: evento.id,
        evento: null,
        version: evento.version + 1,
        emitidoEn: new Date().toISOString(),
        origen: 'otra-sesion',
      });

      expect(servicio.buscar(evento.id)).toBeUndefined();
    });

    it('ignora el eco de sus propios cambios', async () => {
      const tiempoReal = TestBed.inject((await import('./tiempo-real.service')).TiempoRealService);
      const evento = await servicio.agregar(datos({ titulo: 'Mío' }));

      tiempoReal.simularRecepcion({
        tipo: 'edicion',
        eventoId: evento.id,
        evento: { ...evento, titulo: 'Eco', version: 99 },
        version: 99,
        emitidoEn: new Date().toISOString(),
        origen: tiempoReal.idSesion,
      });

      expect(servicio.buscar(evento.id)?.titulo).toBe('Mío');
    });
  });

  describe('ciclo de vida', () => {
    it('sin sesión la agenda queda vacía', async () => {
      await servicio.agregar(datos());
      await auth.cerrarSesion();

      await servicio.inicializar();

      expect(servicio.listar()).toEqual([]);
    });

    it('otro usuario no ve la agenda del primero', async () => {
      await servicio.agregar(datos({ titulo: 'Privado' }));
      servicio.olvidar();
      await auth.cerrarSesion();
      await auth.registrar('claudio@miseventos.cl', CONTRASENA, 'Claudio');

      await servicio.inicializar();

      expect(servicio.listar()).toEqual([]);
    });

    it('reprograma los recordatorios al volver a entrar', async () => {
      // Android borra las alarmas pendientes al reiniciar el teléfono: sin
      // este paso el usuario dejaría de recibir avisos sin enterarse.
      await servicio.agregar(datos({ minutosRecordatorio: [60] }));
      servicio.olvidar();
      dobles.localProgramar.mockClear();

      await servicio.inicializar();

      expect(dobles.localProgramar).toHaveBeenCalled();
    });

    it('no reprograma los eventos pasados', async () => {
      await servicio.agregar(
        datos({
          inicio: '2020-01-01T10:00:00.000Z',
          fin: '2020-01-01T11:00:00.000Z',
          minutosRecordatorio: [],
        }),
      );
      servicio.olvidar();
      dobles.localProgramar.mockClear();

      expect(await servicio.inicializar().then(() => servicio.reprogramarTodos())).toBe(0);
    });

    it('recalcula el estado de los eventos al cargarlos', async () => {
      const evento = await servicio.agregar(
        datos({
          inicio: new Date(Date.now() + 1_000).toISOString(),
          fin: new Date(Date.now() + 2_000).toISOString(),
          minutosRecordatorio: [],
        }),
      );
      expect(evento.estado).toBe('programado');

      await new Promise((resolver) => setTimeout(resolver, 2_100));
      servicio.olvidar();
      await servicio.inicializar();

      expect(servicio.buscar(evento.id)?.estado).toBe('finalizado');
    });
  });
});
